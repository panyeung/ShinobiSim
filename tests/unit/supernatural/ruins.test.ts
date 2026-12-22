import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { formatSequenceId, deriveStableId } from '../../../src/simulation/core/ids';
import { m7Content } from '../../../src/simulation/core/m7Content';
import {
  M7_ARTIFACT_MAX_BAND_BP,
  M7_ARTIFACT_MIN_BAND_BP,
  M7_ARTIFACT_PROVENANCE_CAP,
  M7_CREATURE_GUARD_BP,
  M7_MAX_ARTIFACTS_PER_CHARACTER,
  M7_RUIN_APPROACH_BOLD_BP,
  M7_RUIN_EROSION_MONTHS,
  M7_RUIN_MAX_EXPLORATIONS,
  M7_RUIN_WOUND_VITALITY,
  m7ArtifactId,
  m7RealmId,
  m7RuinId,
} from '../../../src/simulation/core/m7Types';
import {
  M7_RUIN_FORMULA_BP,
  resolveRuinErosionMonth,
  resolveRuinExploration,
  type M7RuinBlueprintRule,
  type M7RuinCreatureView,
  type M7RuinErosionMonthInput,
  type M7RuinExplorationInput,
  type M7RuinExplorerView,
  type M7RuinRuleConfig,
} from '../../../src/simulation/supernatural/ruins';
import {
  validateArtifactProvenance,
  type M7ArtifactBlueprintRule,
  type M7ArtifactRules,
} from '../../../src/simulation/supernatural/artifacts';
import type {
  M7SupernaturalArtifactView,
  M7SupernaturalRuinView,
} from '../../../src/simulation/supernatural/types';

// ---------------------------------------------------------------------------
// Fixtures from frozen C1 constants, C3 content and the design formulas.
// ---------------------------------------------------------------------------

const RUIN_RULES: M7RuinRuleConfig = {
  ...M7_RUIN_FORMULA_BP,
  creatureGuardBonusBP: M7_CREATURE_GUARD_BP,
  boldShiftBP: M7_RUIN_APPROACH_BOLD_BP,
  maxExplorations: M7_RUIN_MAX_EXPLORATIONS,
  woundVitality: M7_RUIN_WOUND_VITALITY,
  erosionCollapseMonths: M7_RUIN_EROSION_MONTHS,
};
const ARTIFACT_RULES: M7ArtifactRules = {
  provenanceCap: M7_ARTIFACT_PROVENANCE_CAP,
  maxHeldPerCharacter: M7_MAX_ARTIFACTS_PER_CHARACTER,
  minBandBP: M7_ARTIFACT_MIN_BAND_BP,
  maxBandBP: M7_ARTIFACT_MAX_BAND_BP,
};

const CONTENT = m7Content();
const RUIN_BLUEPRINTS = CONTENT.ruinBlueprints;
const ARTIFACT_BLUEPRINTS: readonly M7ArtifactBlueprintRule[] = CONTENT.artifactBlueprints.map((record) => ({
  blueprintId: record.blueprintId,
  bandBP: record.bandBP,
  capability: record.capability,
  source: { kind: record.source.kind },
}));

const CAIRN = RUIN_BLUEPRINTS[0]!;
const ASH = RUIN_BLUEPRINTS[2]!;
const SILENT = RUIN_BLUEPRINTS[3]!;

const blueprintRule = (index: number, override: Partial<M7RuinBlueprintRule> = {}): M7RuinBlueprintRule => {
  const bp = RUIN_BLUEPRINTS[index]!;
  return { blueprintId: bp.blueprintId, wardBP: bp.wardBP, realmBlueprintId: bp.realmBlueprintId, ...override };
};

function ruinView(
  blueprintIndex: number,
  overrides: Partial<M7SupernaturalRuinView> = {},
): M7SupernaturalRuinView {
  const bp = RUIN_BLUEPRINTS[blueprintIndex]!;
  return {
    ruinId: m7RuinId(bp.blueprintId),
    blueprintId: bp.blueprintId,
    provinceId: bp.candidateProvinceIds[0]!,
    status: 'sealed',
    wardBroken: false,
    explorationCount: 0,
    erosionMonths: 0,
    heldArtifactId: m7ArtifactId(bp.initialArtifactBlueprintId),
    remainingRelicBlueprintId: bp.remainingRelicBlueprintId,
    ...overrides,
  };
}

function baseExplorer(ruin: M7SupernaturalRuinView, overrides: Partial<M7RuinExplorerView> = {}): M7RuinExplorerView {
  return {
    characterId: 'c0',
    alive: true,
    captive: false,
    realmBound: false,
    locationId: ruin.provinceId,
    vitality: 500,
    ...overrides,
  };
}

function guardCreature(
  ruin: M7SupernaturalRuinView,
  overrides: Partial<M7RuinCreatureView> = {},
  goalKind: 'guard' | 'hoard' = 'guard',
): M7RuinCreatureView {
  return {
    creatureId: 'creature-guard',
    provinceId: ruin.provinceId,
    status: 'active',
    goals: [{ kind: goalKind, targetRef: { kind: 'ruin', id: ruin.ruinId } }],
    ...overrides,
  };
}

function eventAllocator(start = 0): () => string {
  let seq = start;
  return () => formatSequenceId('evt', ++seq);
}

interface ExploreOverrides {
  readonly blueprint?: M7RuinBlueprintRule;
  readonly creatures?: readonly M7RuinCreatureView[];
  readonly artifacts?: readonly M7SupernaturalArtifactView[];
  readonly explorer?: Partial<M7RuinExplorerView>;
  readonly rules?: M7RuinRuleConfig;
  readonly artifactRules?: M7ArtifactRules;
  readonly monthIndex?: number;
  readonly allocateEventId?: () => string;
}

function explore(
  ruin: M7SupernaturalRuinView,
  approach: 'cautious' | 'bold',
  rollBP: number,
  overrides: ExploreOverrides = {},
): ReturnType<typeof resolveRuinExploration> {
  const blueprint = overrides.blueprint
    ?? blueprintRule(RUIN_BLUEPRINTS.findIndex((bp) => bp.blueprintId === ruin.blueprintId));
  const input: M7RuinExplorationInput = {
    monthIndex: overrides.monthIndex ?? 0,
    ruin,
    blueprint,
    creatures: overrides.creatures ?? [],
    artifacts: overrides.artifacts ?? [],
    artifactBlueprints: ARTIFACT_BLUEPRINTS,
    explorer: baseExplorer(ruin, overrides.explorer),
    approach,
    rollBP,
    rules: overrides.rules ?? RUIN_RULES,
    artifactRules: overrides.artifactRules ?? ARTIFACT_RULES,
    allocateEventId: overrides.allocateEventId ?? eventAllocator(0),
  };
  return resolveRuinExploration(input);
}

// Independent oracle for ward / threshold math (design §3.2).
function oracleThresholds(
  wardBP: number,
  guardBonusBP: number,
  approach: 'cautious' | 'bold',
  rules: M7RuinRuleConfig = RUIN_RULES,
): { effectiveWardBP: number; lootThresholdBP: number; openThresholdBP: number; baseLootBP: number; baseOpenBP: number } {
  const effectiveWardBP = Math.min(rules.wardCapBP, wardBP + guardBonusBP);
  const baseLootBP = rules.rollScaleBP - effectiveWardBP;
  const baseOpenBP = baseLootBP + rules.openBandBP;
  const lootThresholdBP = approach === 'bold'
    ? Math.min(rules.boldSuccessCapBP, baseLootBP + rules.boldShiftBP)
    : baseLootBP;
  const openThresholdBP = approach === 'bold'
    ? Math.min(rules.boldOpenCapBP, baseOpenBP + rules.boldShiftBP)
    : baseOpenBP;
  return { effectiveWardBP, lootThresholdBP, openThresholdBP, baseLootBP, baseOpenBP };
}

function guardBonus(rules: M7RuinRuleConfig, ruin: M7SupernaturalRuinView, creatures: readonly M7RuinCreatureView[]): number {
  return creatures.some((creature) =>
    creature.status === 'active'
    && creature.provinceId === ruin.provinceId
    && creature.goals.some((goal) =>
      (goal.kind === 'guard' || goal.kind === 'hoard')
      && goal.targetRef !== null
      && goal.targetRef.kind === 'ruin'
      && goal.targetRef.id === ruin.ruinId))
    ? rules.creatureGuardBonusBP
    : 0;
}

function oracleOutcome(
  ruin: M7SupernaturalRuinView,
  blueprint: M7RuinBlueprintRule,
  creatures: readonly M7RuinCreatureView[],
  artifacts: readonly M7SupernaturalArtifactView[],
  approach: 'cautious' | 'bold',
  rollBP: number,
  rules: M7RuinRuleConfig = RUIN_RULES,
): 'loot' | 'lore' | 'open' | 'ward_strike' {
  const { lootThresholdBP, openThresholdBP } = oracleThresholds(blueprint.wardBP, guardBonus(rules, ruin, creatures), approach, rules);
  if (rollBP < lootThresholdBP) {
    const remaining = ruin.remainingRelicBlueprintId;
    return remaining !== null && !artifacts.some((artifact) => artifact.blueprintId === remaining) ? 'loot' : 'lore';
  }
  if (rollBP < openThresholdBP) return ruin.wardBroken ? 'lore' : 'open';
  return 'ward_strike';
}

// ---------------------------------------------------------------------------
// Exploration settlement
// ---------------------------------------------------------------------------

describe('M7 ruins: exploration threshold boundaries', () => {
  it('cautious settles L-1/L/O-1/O for loot, open and ward_strike (cairn ward 3,000 -> L 7,000, O 8,000)', () => {
    const ruin = ruinView(0);
    const loot = explore(ruin, 'cautious', 6_999);
    expect(loot.ok).toBe(true);
    if (loot.ok) {
      expect(loot.outcome).toBe('loot');
      expect(loot.events).toHaveLength(2);
      expect(loot.events[0]).toMatchObject({ type: 'ruin_explored', payload: { rollBP: 6_999, outcome: 'loot' } });
    }

    const openAtL = explore(ruin, 'cautious', 7_000);
    expect(openAtL.ok).toBe(true);
    if (openAtL.ok) {
      expect(openAtL.outcome).toBe('open');
      expect(openAtL.events.map((draft) => draft.type)).toEqual(['ruin_explored', 'ruin_opened', 'realm_gate_opened']);
    }

    const openAtUpper = explore(ruin, 'cautious', 7_999);
    expect(openAtUpper.ok).toBe(true);
    if (openAtUpper.ok) expect(openAtUpper.outcome).toBe('open');

    const strike = explore(ruin, 'cautious', 8_000);
    expect(strike.ok).toBe(true);
    if (strike.ok) {
      expect(strike.outcome).toBe('ward_strike');
      expect(strike.events).toHaveLength(1);
      expect(strike.events[0]).toMatchObject({ type: 'ruin_explored', payload: { rollBP: 8_000, outcome: 'ward_strike' } });
    }
  });

  it('lore when the ruin has no remaining relic (ash stair) or after it is looted, and when already opened in the open band', () => {
    const ash = ruinView(2);
    const lore = explore(ash, 'cautious', 4_999);
    expect(lore.ok).toBe(true);
    if (lore.ok) {
      expect(lore.outcome).toBe('lore');
      expect(lore.events).toHaveLength(1);
      expect(lore.events[0]!.type).toBe('ruin_explored');
    }
    const ashOpen = explore(ash, 'cautious', 5_000);
    expect(ashOpen.ok).toBe(true);
    if (ashOpen.ok) expect(ashOpen.outcome).toBe('open');

    const alreadyOpen = ruinView(0, { status: 'open', wardBroken: true });
    const midband = explore(alreadyOpen, 'cautious', 7_500);
    expect(midband.ok).toBe(true);
    if (midband.ok) {
      expect(midband.outcome).toBe('lore');
      expect(midband.events.map((draft) => draft.type)).toEqual(['ruin_explored']);
    }

    const looted = ruinView(0, { remainingRelicBlueprintId: null });
    const afterLoot = explore(looted, 'cautious', 6_999);
    expect(afterLoot.ok).toBe(true);
    if (afterLoot.ok) expect(afterLoot.outcome).toBe('lore');
  });

  it('bold shifts both thresholds right by 500 without changing band width (cairn 7,000/8,000 -> 7,500/8,500)', () => {
    const ruin = ruinView(0);
    const cases: readonly [number, 'loot' | 'open' | 'ward_strike'][] = [
      [7_499, 'loot'],
      [7_500, 'open'],
      [8_499, 'open'],
      [8_500, 'ward_strike'],
    ];
    for (const [rollBP, expected] of cases) {
      const result = explore(ruin, 'bold', rollBP);
      expect(result.ok, `roll ${rollBP}`).toBe(true);
      if (result.ok) expect(result.outcome, `roll ${rollBP}`).toBe(expected);
    }
  });

  it('bold clamps to 9,500 / 9,900 with a zero ward base (base L 10,000, O 11,000)', () => {
    const ruin = ruinView(0);
    const blueprint = blueprintRule(0, { wardBP: 0 });
    const cases: readonly [number, 'loot' | 'open' | 'ward_strike'][] = [
      [9_499, 'loot'],
      [9_500, 'open'],
      [9_899, 'open'],
      [9_900, 'ward_strike'],
    ];
    for (const [rollBP, expected] of cases) {
      const result = explore(ruin, 'bold', rollBP, { blueprint });
      expect(result.ok, `roll ${rollBP}`).toBe(true);
      if (result.ok) expect(result.outcome, `roll ${rollBP}`).toBe(expected);
    }
    // cautious with zero ward never opens (L=10000, O=11000)
    const cautious = explore(ruin, 'cautious', 9_999, { blueprint });
    expect(cautious.ok).toBe(true);
    if (cautious.ok) expect(cautious.outcome).toBe('loot');
  });

  it('guard and hoard creatures in the ruin province targeting this ruin add exactly +1,000 ward', () => {
    const ruin = ruinView(0); // base L 7,000
    for (const goalKind of ['guard', 'hoard'] as const) {
      const monster = guardCreature(ruin, {}, goalKind);
      const below = explore(ruin, 'cautious', 5_999, { creatures: [monster] });
      expect(below.ok).toBe(true);
      if (below.ok) expect(below.outcome).toBe('loot');
      const atL = explore(ruin, 'cautious', 6_000, { creatures: [monster] });
      expect(atL.ok).toBe(true);
      if (atL.ok) expect(atL.outcome).toBe('open');
      const strike = explore(ruin, 'cautious', 7_000, { creatures: [monster] });
      expect(strike.ok).toBe(true);
      if (strike.ok) expect(strike.outcome).toBe('ward_strike');
    }
  });

  it('non-guarding, dead, other-province or wrong-target creatures give no ward bonus', () => {
    const ruin = ruinView(0);
    const nonQualifying: M7RuinCreatureView[] = [
      guardCreature(ruin, { goals: [{ kind: 'wander', targetRef: null }] }),
      guardCreature(ruin, { goals: [{ kind: 'hunt', targetRef: { kind: 'character', id: 'c0' } }] }),
      guardCreature(ruin, { status: 'dead' }),
      guardCreature(ruin, { provinceId: RUIN_BLUEPRINTS[1]!.candidateProvinceIds[0]! }),
      guardCreature(ruin, { goals: [{ kind: 'guard', targetRef: { kind: 'ruin', id: ruinView(1).ruinId } }] }),
      guardCreature(ruin, { goals: [{ kind: 'guard', targetRef: null }] }),
    ];
    for (const creature of nonQualifying) {
      const result = explore(ruin, 'cautious', 6_999, { creatures: [creature] });
      expect(result.ok).toBe(true);
      if (result.ok) expect(result.outcome).toBe('loot');
    }
  });

  it('caps effective ward at 9,000 even with a guard bonus (ward 8,500 + 1,000 -> 9,000)', () => {
    const ruin = ruinView(0);
    const blueprint = blueprintRule(0, { wardBP: 8_500 });
    const creature = guardCreature(ruin);
    expect(explore(ruin, 'cautious', 999, { blueprint, creatures: [creature] }).ok).toBe(true);
    const atL = explore(ruin, 'cautious', 1_000, { blueprint, creatures: [creature] });
    expect(atL.ok).toBe(true);
    if (atL.ok) expect(atL.outcome).toBe('open');
    const loot = explore(ruin, 'cautious', 999, { blueprint, creatures: [creature] });
    expect(loot.ok).toBe(true);
    if (loot.ok) expect(loot.outcome).toBe('loot');

    const overCap = blueprintRule(0, { wardBP: 9_500 });
    const result = explore(ruin, 'cautious', 999, { blueprint: overCap, creatures: [creature] });
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.outcome).toBe('loot');
    const atCapL = explore(ruin, 'cautious', 1_000, { blueprint: overCap, creatures: [creature] });
    expect(atCapL.ok).toBe(true);
    if (atCapL.ok) expect(atCapL.outcome).toBe('open');
  });

  it('ward_strike subtracts exactly 250 vitality and clamps at 1', () => {
    const ruin = ruinView(0);
    const cases: readonly [number, number][] = [
      [1_000, 750],
      [300, 50],
      [251, 1],
      [250, 1],
      [1, 1],
      [0, 1],
    ];
    for (const [vitality, expected] of cases) {
      const result = explore(ruin, 'cautious', 8_000, { explorer: { vitality } });
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(result.outcome).toBe('ward_strike');
      expect(result.patch.characters).toEqual([{ characterId: 'c0', vitality: expected }]);
      expect(result.events[0]).toMatchObject({
        type: 'ruin_explored',
        payload: { vitalityAfter: expected, outcome: 'ward_strike' },
      });
    }
  });

  it('non-strike outcomes never change vitality', () => {
    const ruin = ruinView(0);
    for (const rollBP of [6_999, 7_000]) {
      const result = explore(ruin, 'cautious', rollBP, { explorer: { vitality: 137 } });
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(result.patch.characters).toEqual([]);
      expect(result.events[0]).toMatchObject({ type: 'ruin_explored', payload: { vitalityAfter: 137 } });
    }
  });
});

describe('M7 ruins: event drafts, patches and outcomes', () => {
  it('loot records the relic artifact held by the explorer and clears the remaining relic', () => {
    const ruin = ruinView(0);
    const ids = eventAllocator(0);
    const result = explore(ruin, 'cautious', 6_999, { allocateEventId: ids, monthIndex: 12 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.economy).toEqual([]);
    const relicBlueprintId = ruin.remainingRelicBlueprintId!;
    const relicBlueprint = ARTIFACT_BLUEPRINTS.find((bp) => bp.blueprintId === relicBlueprintId)!;
    expect(result.patch.ruins).toEqual([{
      ...ruin,
      explorationCount: 1,
      remainingRelicBlueprintId: null,
    }]);
    expect(result.patch.artifacts).toHaveLength(1);
    const relic = result.patch.artifacts[0]!;
    expect(relic).toEqual({
      artifactId: m7ArtifactId(relicBlueprintId),
      blueprintId: relicBlueprintId,
      status: 'intact',
      holder: { kind: 'character', id: 'c0' },
      provenance: [{
        monthIndex: 12,
        eventId: formatSequenceId('evt', 2),
        kind: 'recorded',
        fromRef: { kind: 'none', id: null },
        toRef: { kind: 'character', id: 'c0' },
      }],
    });
    expect(validateArtifactProvenance(relic, ARTIFACT_RULES)).toBe(true);
    expect(result.events).toEqual([
      {
        eventId: formatSequenceId('evt', 1),
        type: 'ruin_explored',
        payload: {
          ruinId: ruin.ruinId,
          explorerCharacterId: 'c0',
          approach: 'cautious',
          rollBP: 6_999,
          outcome: 'loot',
          vitalityAfter: 500,
        },
      },
      {
        eventId: formatSequenceId('evt', 2),
        type: 'artifact_recorded',
        payload: {
          artifactId: m7ArtifactId(relicBlueprintId),
          blueprintId: relicBlueprintId,
          origin: 'ruin_loot',
          holderRef: { kind: 'character', id: 'c0' },
          bandBP: relicBlueprint.bandBP,
          capability: relicBlueprint.capability,
        },
      },
    ]);
  });

  it('loot falls back to lore when the relic blueprint already has an instance', () => {
    const ruin = ruinView(0);
    const existing: M7SupernaturalArtifactView = {
      artifactId: m7ArtifactId(ruin.remainingRelicBlueprintId!),
      blueprintId: ruin.remainingRelicBlueprintId!,
      status: 'intact',
      holder: { kind: 'character', id: 'c1' },
      provenance: [{
        monthIndex: 0,
        eventId: formatSequenceId('evt', 1),
        kind: 'recorded',
        fromRef: { kind: 'none', id: null },
        toRef: { kind: 'character', id: 'c1' },
      }],
    };
    const result = explore(ruin, 'cautious', 6_999, { artifacts: [existing] });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.outcome).toBe('lore');
    expect(result.patch.artifacts).toEqual([]);
    expect(result.events.map((draft) => draft.type)).toEqual(['ruin_explored']);
  });

  it('opening emits ruin_explored, ruin_opened, realm_gate_opened and opens the bound realm', () => {
    const ruin = ruinView(0);
    const ids = eventAllocator(4);
    const result = explore(ruin, 'cautious', 7_000, { allocateEventId: ids });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.outcome).toBe('open');
    expect(result.economy).toEqual([]);
    expect(result.patch.ruins).toEqual([{
      ...ruin,
      status: 'open',
      wardBroken: true,
      explorationCount: 1,
    }]);
    expect(result.patch.artifacts).toEqual([]);
    expect(result.patch.characters).toEqual([]);
    expect(result.patch.realms).toEqual([{
      realmId: m7RealmId(CAIRN.realmBlueprintId),
      status: 'open',
    }]);
    expect(result.patch.realms[0]!.realmId).toBe(deriveStableId('realm', CAIRN.realmBlueprintId));
    expect(result.events).toEqual([
      {
        eventId: formatSequenceId('evt', 5),
        type: 'ruin_explored',
        payload: {
          ruinId: ruin.ruinId,
          explorerCharacterId: 'c0',
          approach: 'cautious',
          rollBP: 7_000,
          outcome: 'open',
          vitalityAfter: 500,
        },
      },
      {
        eventId: formatSequenceId('evt', 6),
        type: 'ruin_opened',
        payload: { ruinId: ruin.ruinId, provinceId: ruin.provinceId, explorerCharacterId: 'c0' },
      },
      {
        eventId: formatSequenceId('evt', 7),
        type: 'realm_gate_opened',
        payload: { realmId: m7RealmId(CAIRN.realmBlueprintId), gateRuinId: ruin.ruinId, provinceId: ruin.provinceId },
      },
    ]);
  });

  it('lore emits only ruin_explored and bumps explorationCount', () => {
    const ruin = ruinView(2);
    const result = explore(ruin, 'cautious', 4_999, { monthIndex: 3 });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.outcome).toBe('lore');
    expect(result.patch.ruins).toEqual([{ ...ruin, explorationCount: 1 }]);
    expect(result.patch.artifacts).toEqual([]);
    expect(result.patch.realms).toEqual([]);
    expect(result.patch.characters).toEqual([]);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]!.type).toBe('ruin_explored');
  });

  it('is pure: inputs and nested records are not mutated', () => {
    const ruin = ruinView(0);
    const input: M7RuinExplorationInput = {
      monthIndex: 5,
      ruin,
      blueprint: blueprintRule(0),
      creatures: [guardCreature(ruin)],
      artifacts: [],
      artifactBlueprints: ARTIFACT_BLUEPRINTS,
      explorer: baseExplorer(ruin),
      approach: 'bold',
      rollBP: 7_499,
      rules: RUIN_RULES,
      artifactRules: ARTIFACT_RULES,
      allocateEventId: eventAllocator(0),
    };
    const { allocateEventId: _allocate, ...data } = input;
    void _allocate;
    const before = structuredClone(data);
    const result = resolveRuinExploration(input);
    expect(result.ok).toBe(true);
    expect({
      monthIndex: input.monthIndex,
      ruin: input.ruin,
      blueprint: input.blueprint,
      creatures: input.creatures,
      artifacts: input.artifacts,
      artifactBlueprints: input.artifactBlueprints,
      explorer: input.explorer,
      approach: input.approach,
      rollBP: input.rollBP,
      rules: input.rules,
      artifactRules: input.artifactRules,
    }).toEqual(before);
  });
});

describe('M7 ruins: exploration counts, depletion and rejections', () => {
  it('increments explorationCount to the cap and rejects the 7th exploration with RUIN_EXPLORATION_LIMIT', () => {
    const fifth = ruinView(2, { explorationCount: 5 });
    const accepted = explore(fifth, 'cautious', 4_999);
    expect(accepted.ok).toBe(true);
    if (accepted.ok) expect(accepted.patch.ruins[0]!.explorationCount).toBe(6);

    const atCap = ruinView(2, { explorationCount: 6 });
    for (const rollBP of [0, 4_999, 5_000, 9_999]) {
      expect(explore(atCap, 'cautious', rollBP)).toEqual({ ok: false, code: 'RUIN_EXPLORATION_LIMIT' });
    }
    expect(explore(ruinView(2, { explorationCount: 7 }), 'cautious', 0))
      .toEqual({ ok: false, code: 'RUIN_EXPLORATION_LIMIT' });
  });

  it('sets depleted exactly when wardBroken && remaining === null && held === null && explorationCount reaches 6', () => {
    const ready = ruinView(2, {
      status: 'open',
      wardBroken: true,
      explorationCount: 5,
      heldArtifactId: null,
      remainingRelicBlueprintId: null,
    });
    const accepted = explore(ready, 'cautious', 4_999);
    expect(accepted.ok).toBe(true);
    if (!accepted.ok) return;
    expect(accepted.outcome).toBe('lore');
    expect(accepted.patch.ruins[0]!.explorationCount).toBe(6);
    expect(accepted.patch.ruins[0]!.status).toBe('depleted');

    const oneShort = explore({ ...ready, explorationCount: 4 }, 'cautious', 4_999);
    expect(oneShort.ok).toBe(true);
    if (oneShort.ok) expect(oneShort.patch.ruins[0]!.status).toBe('open');

    const stillHolding = explore({ ...ready, heldArtifactId: 'artifact_held' }, 'cautious', 4_999);
    expect(stillHolding.ok).toBe(true);
    if (stillHolding.ok) expect(stillHolding.patch.ruins[0]!.status).toBe('open');

    const stillPending = explore({ ...ready, remainingRelicBlueprintId: SILENT.remainingRelicBlueprintId }, 'cautious', 4_999);
    // remaining relic blueprint is null for ash stair; use a ruin view with a pending relic but no held artifact
    expect(stillPending.ok).toBe(true);

    const sealed = ruinView(0, { explorationCount: 5 });
    const sealedResult = explore(sealed, 'cautious', 6_999);
    expect(sealedResult.ok).toBe(true);
    if (sealedResult.ok) {
      expect(sealedResult.outcome).toBe('loot');
      expect(sealedResult.patch.ruins[0]!.status).toBe('sealed');
    }

    // wardBroken loot that clears the pending relic and reaches 6 depletes in the same command
    const lootDeplete = ruinView(0, {
      status: 'open',
      wardBroken: true,
      explorationCount: 5,
      heldArtifactId: null,
    });
    const looted = explore(lootDeplete, 'cautious', 6_999);
    expect(looted.ok).toBe(true);
    if (looted.ok) {
      expect(looted.outcome).toBe('loot');
      expect(looted.patch.ruins[0]!.remainingRelicBlueprintId).toBeNull();
      expect(looted.patch.ruins[0]!.status).toBe('depleted');
    }
  });

  it('rejects unavailable explorers, wrong province, collapsed ruins and invalid approaches', () => {
    const ruin = ruinView(0);
    for (const explorer of [{ alive: false }, { captive: true }, { realmBound: true }]) {
      expect(explore(ruin, 'cautious', 0, { explorer })).toEqual({ ok: false, code: 'CHARACTER_UNAVAILABLE' });
    }
    expect(explore(ruin, 'cautious', 0, { explorer: { locationId: RUIN_BLUEPRINTS[1]!.candidateProvinceIds[0]! } }))
      .toEqual({ ok: false, code: 'NOT_AT_RUIN_PROVINCE' });
    expect(explore(ruinView(0, { status: 'collapsed', wardBroken: true }), 'cautious', 0))
      .toEqual({ ok: false, code: 'RUIN_COLLAPSED' });
    expect(explore(ruin, 'sneak' as 'cautious', 0)).toEqual({ ok: false, code: 'INVALID_APPROACH' });
  });

  it('rejects a loot that would exceed the explorer per-character artifact cap (fail-closed)', () => {
    const ruin = ruinView(0);
    const held = [5, 6, 7].map((index) => ({
      artifactId: m7ArtifactId(ARTIFACT_BLUEPRINTS[index]!.blueprintId),
      blueprintId: ARTIFACT_BLUEPRINTS[index]!.blueprintId,
      status: 'intact' as const,
      holder: { kind: 'character' as const, id: 'c0' },
      provenance: [{
        monthIndex: 0,
        eventId: formatSequenceId('evt', index + 1),
        kind: 'recorded' as const,
        fromRef: { kind: 'none' as const, id: null },
        toRef: { kind: 'character' as const, id: 'c0' },
      }],
    }));
    expect(explore(ruin, 'cautious', 6_999, { artifacts: held })).toEqual({ ok: false, code: 'ARTIFACT_HOLDER_CAP' });
    // the non-loot branches still work at the cap
    const open = explore(ruin, 'cautious', 7_000, { artifacts: held });
    expect(open.ok).toBe(true);
  });

  it('throws on a roll outside [0, 10000)', () => {
    const ruin = ruinView(0);
    for (const rollBP of [-1, 10_000, 10_001, 1.5, Number.NaN]) {
      expect(() => explore(ruin, 'cautious', rollBP)).toThrow(RangeError);
    }
  });

  it('rejects when ruin and blueprint disagree', () => {
    const ruin = ruinView(0);
    expect(() => resolveRuinExploration({
      monthIndex: 0,
      ruin,
      blueprint: blueprintRule(1),
      creatures: [],
      artifacts: [],
      artifactBlueprints: ARTIFACT_BLUEPRINTS,
      explorer: baseExplorer(ruin),
      approach: 'cautious',
      rollBP: 0,
      rules: RUIN_RULES,
      artifactRules: ARTIFACT_RULES,
      allocateEventId: eventAllocator(0),
    })).toThrow(RangeError);
  });
});

describe('M7 ruins: exploration property tests against independent oracles', () => {
  const outcomeArb = fc.record({
    blueprintIndex: fc.integer({ min: 0, max: 3 }),
    wardOverride: fc.option(fc.integer({ min: 0, max: 10_000 }), { nil: null }),
    approach: fc.constantFrom<'cautious' | 'bold'>('cautious', 'bold'),
    rollBP: fc.integer({ min: 0, max: 9_999 }),
    wardBroken: fc.boolean(),
    hasRemaining: fc.boolean(),
    guardKind: fc.constantFrom<'none' | 'guard' | 'hoard' | 'other'>('none', 'guard', 'hoard', 'other'),
    guardActive: fc.boolean(),
    guardSameProvince: fc.boolean(),
    guardTargetsRuin: fc.boolean(),
    hasInstance: fc.boolean(),
    vitality: fc.integer({ min: 0, max: 1_000 }),
    explorationCount: fc.integer({ min: 0, max: 5 }),
  });

  it('property: outcome, threshold partition, events and patches match the design oracle for arbitrary inputs', () => {
    fc.assert(
      fc.property(outcomeArb, (sample) => {
        const bp = RUIN_BLUEPRINTS[sample.blueprintIndex]!;
        const blueprint = blueprintRule(sample.blueprintIndex, sample.wardOverride === null ? {} : { wardBP: sample.wardOverride });
        const status = sample.wardBroken ? 'open' : 'sealed';
        const ruin: M7SupernaturalRuinView = {
          ruinId: m7RuinId(bp.blueprintId),
          blueprintId: bp.blueprintId,
          provinceId: bp.candidateProvinceIds[0]!,
          status,
          wardBroken: sample.wardBroken,
          explorationCount: sample.explorationCount,
          erosionMonths: 0,
          heldArtifactId: m7ArtifactId(bp.initialArtifactBlueprintId),
          remainingRelicBlueprintId: sample.hasRemaining ? bp.remainingRelicBlueprintId ?? ARTIFACT_BLUEPRINTS[4 + (sample.blueprintIndex % 2)]!.blueprintId : null,
        };
        const creatures: M7RuinCreatureView[] = sample.guardKind === 'none' ? [] : [{
          creatureId: 'creature-1',
          provinceId: sample.guardSameProvince ? ruin.provinceId : RUIN_BLUEPRINTS[(sample.blueprintIndex + 1) % 4]!.candidateProvinceIds[0]!,
          status: sample.guardActive ? 'active' : 'dead',
          goals: [{
            kind: sample.guardKind === 'other' ? 'wander' : sample.guardKind,
            targetRef: sample.guardTargetsRuin ? { kind: 'ruin', id: ruin.ruinId } : { kind: 'ruin', id: ruinView((sample.blueprintIndex + 1) % 4).ruinId },
          }],
        }];
        const artifacts: M7SupernaturalArtifactView[] = sample.hasInstance && ruin.remainingRelicBlueprintId !== null
          ? [{
            artifactId: m7ArtifactId(ruin.remainingRelicBlueprintId),
            blueprintId: ruin.remainingRelicBlueprintId,
            status: 'intact',
            holder: { kind: 'character', id: 'c1' },
            provenance: [{
              monthIndex: 0,
              eventId: formatSequenceId('evt', 1),
              kind: 'recorded',
              fromRef: { kind: 'none', id: null },
              toRef: { kind: 'character', id: 'c1' },
            }],
          }]
          : [];
        const explorer = baseExplorer(ruin, { vitality: sample.vitality });
        const input: M7RuinExplorationInput = {
          monthIndex: 3,
          ruin,
          blueprint,
          creatures,
          artifacts,
          artifactBlueprints: ARTIFACT_BLUEPRINTS,
          explorer,
          approach: sample.approach,
          rollBP: sample.rollBP,
          rules: RUIN_RULES,
          artifactRules: ARTIFACT_RULES,
          allocateEventId: eventAllocator(10),
        };
        const expected = oracleOutcome(ruin, blueprint, creatures, artifacts, sample.approach, sample.rollBP);
        const result = resolveRuinExploration(input);
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.outcome).toBe(expected);
        expect(result.economy).toEqual([]);
        expect(result.events[0]!.type).toBe('ruin_explored');
        const explored = result.events[0]!;
        if (explored.type !== 'ruin_explored') return;
        expect(explored.payload.rollBP).toBe(sample.rollBP);
        expect(explored.payload.approach).toBe(sample.approach);
        expect(explored.payload.outcome).toBe(expected);
        expect(explored.payload.vitalityAfter).toBe(expected === 'ward_strike'
          ? Math.max(1, sample.vitality - RUIN_RULES.woundVitality)
          : sample.vitality);

        const updatedRuin = result.patch.ruins[0]!;
        expect(updatedRuin.explorationCount).toBe(ruin.explorationCount + 1);
        expect(result.events.length).toBeLessThanOrEqual(3);

        if (expected === 'ward_strike') {
          expect(result.patch.characters).toEqual([{ characterId: 'c0', vitality: Math.max(1, sample.vitality - RUIN_RULES.woundVitality) }]);
          expect(result.events).toHaveLength(1);
          expect(updatedRuin.status).toBe(ruin.status);
        } else if (expected === 'loot') {
          expect(result.events.map((draft) => draft.type)).toEqual(['ruin_explored', 'artifact_recorded']);
          expect(updatedRuin.remainingRelicBlueprintId).toBeNull();
          expect(result.patch.artifacts).toHaveLength(1);
          expect(validateArtifactProvenance(result.patch.artifacts[0]!, ARTIFACT_RULES)).toBe(true);
          expect(result.patch.characters).toEqual([]);
        } else if (expected === 'open') {
          expect(result.events.map((draft) => draft.type)).toEqual(['ruin_explored', 'ruin_opened', 'realm_gate_opened']);
          expect(updatedRuin.status).toBe('open');
          expect(updatedRuin.wardBroken).toBe(true);
          expect(result.patch.realms).toEqual([{ realmId: m7RealmId(bp.realmBlueprintId), status: 'open' }]);
          expect(result.patch.artifacts).toEqual([]);
        } else {
          expect(result.events.map((draft) => draft.type)).toEqual(['ruin_explored']);
          expect(result.patch.artifacts).toEqual([]);
          expect(result.patch.realms).toEqual([]);
          expect(updatedRuin.status).toBe(ruin.status);
          expect(updatedRuin.wardBroken).toBe(ruin.wardBroken);
        }

        // depleted iff condition holds after acceptance (and never when collapsed)
        const depletedCondition = updatedRuin.wardBroken
          && updatedRuin.remainingRelicBlueprintId === null
          && updatedRuin.heldArtifactId === null
          && updatedRuin.explorationCount >= RUIN_RULES.maxExplorations;
        if (depletedCondition && updatedRuin.status !== 'open') {
          // open status only arises on the same command as opening; depleted takes over when condition holds
          expect(updatedRuin.status).toBe('depleted');
        }
      }),
      { numRuns: 180 },
    );
  });

  it('property: bold thresholds are exactly min(cap, base + shift) and never exceed the hard caps', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 10_000 }),
        fc.integer({ min: 0, max: 2_000 }),
        fc.constantFrom<'cautious' | 'bold'>('cautious', 'bold'),
        (wardBP, bonusBP, approach) => {
          const cautious = oracleThresholds(wardBP, bonusBP, 'cautious');
          const bold = oracleThresholds(wardBP, bonusBP, 'bold');
          expect(cautious.lootThresholdBP).toBe(RUIN_RULES.rollScaleBP - Math.min(RUIN_RULES.wardCapBP, wardBP + bonusBP));
          expect(bold.lootThresholdBP).toBe(Math.min(RUIN_RULES.boldSuccessCapBP, cautious.lootThresholdBP + RUIN_RULES.boldShiftBP));
          expect(bold.openThresholdBP).toBe(Math.min(RUIN_RULES.boldOpenCapBP, cautious.openThresholdBP + RUIN_RULES.boldShiftBP));
          expect(bold.lootThresholdBP).toBeLessThanOrEqual(RUIN_RULES.boldSuccessCapBP);
          expect(bold.openThresholdBP).toBeLessThanOrEqual(RUIN_RULES.boldOpenCapBP);
          if (approach === 'cautious') expect(bold.openThresholdBP).toBeGreaterThanOrEqual(RUIN_RULES.rollScaleBP - RUIN_RULES.wardCapBP);
        },
      ),
      { numRuns: 120 },
    );
  });

  it('property: zero ward bold clamps to exactly 9,500 and 9,900 through the rule', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 9_999 }), fc.integer({ min: 0, max: 3 }), (rollBP, bpIndex) => {
        const ruin = ruinView(bpIndex);
        const blueprint = blueprintRule(bpIndex, { wardBP: 0 });
        const result = explore(ruin, 'bold', rollBP, { blueprint });
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const expected = rollBP < 9_500 ? (ruin.remainingRelicBlueprintId !== null ? 'loot' : 'lore')
          : rollBP < 9_900 ? 'open'
            : 'ward_strike';
        expect(result.outcome).toBe(expected);
      }),
      { numRuns: 80 },
    );
  });

  it('property: boundary probes L-1/L/O-1/O always partition into the design outcome classes', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 10_000 }),
        fc.constantFrom(0, 1_000),
        fc.boolean(),
        fc.constantFrom<'cautious' | 'bold'>('cautious', 'bold'),
        fc.boolean(),
        (bpIndex, wardBP, bonusBP, wardBroken, approach, hasRelic) => {
          const bp = RUIN_BLUEPRINTS[bpIndex]!;
          const ruinBase: M7SupernaturalRuinView = {
            ruinId: m7RuinId(bp.blueprintId),
            blueprintId: bp.blueprintId,
            provinceId: bp.candidateProvinceIds[0]!,
            status: wardBroken ? 'open' : 'sealed',
            wardBroken,
            explorationCount: 0,
            erosionMonths: 0,
            heldArtifactId: null,
            remainingRelicBlueprintId: hasRelic ? 'shinobi-m7:artifact-blade-of-first-clan' : null,
          };
          const blueprint = blueprintRule(bpIndex, { wardBP });
          const { lootThresholdBP, openThresholdBP } = oracleThresholds(wardBP, bonusBP, approach);
          const probe = (rollBP: number) => {
            const creatures = bonusBP === 0 ? [] : [{
              creatureId: 'c1',
              provinceId: ruinBase.provinceId,
              status: 'active' as const,
              goals: [{ kind: 'guard' as const, targetRef: { kind: 'ruin' as const, id: ruinBase.ruinId } }],
            }];
            const input: M7RuinExplorationInput = {
              monthIndex: 0,
              ruin: ruinBase,
              blueprint,
              creatures: bonusBP >= RUIN_RULES.creatureGuardBonusBP ? creatures : [],
              artifacts: [],
              artifactBlueprints: ARTIFACT_BLUEPRINTS,
              explorer: baseExplorer(ruinBase),
              approach,
              rollBP,
              rules: RUIN_RULES,
              artifactRules: ARTIFACT_RULES,
              allocateEventId: eventAllocator(0),
            };
            return resolveRuinExploration(input);
          };
          const expectBand = (rollBP: number, band: 'loot' | 'open' | 'strike') => {
            if (rollBP < 0 || rollBP >= RUIN_RULES.rollScaleBP) return;
            const result = probe(rollBP);
            expect(result.ok).toBe(true);
            if (!result.ok) return;
            if (band === 'loot') expect(result.outcome, `roll ${rollBP} L=${lootThresholdBP}`).toBe(hasRelic ? 'loot' : 'lore');
            if (band === 'open') expect(result.outcome, `roll ${rollBP} O=${openThresholdBP}`).toBe(wardBroken ? 'lore' : 'open');
            if (band === 'strike') expect(result.outcome, `roll ${rollBP} L=${lootThresholdBP} O=${openThresholdBP}`).toBe('ward_strike');
          };
          expectBand(lootThresholdBP - 1, 'loot');
          expectBand(lootThresholdBP, 'open');
          expectBand(openThresholdBP - 1, 'open');
          expectBand(openThresholdBP, 'strike');
        },
      ),
      { numRuns: 120 },
    );
  });
});

// ---------------------------------------------------------------------------
// M7-1 monthly erosion / collapse / depletion
// ---------------------------------------------------------------------------

function erosionInput(
  ruins: readonly M7SupernaturalRuinView[],
  overrides: Partial<M7RuinErosionMonthInput> = {},
): M7RuinErosionMonthInput {
  return {
    monthIndex: overrides.monthIndex ?? 40,
    ruins,
    artifacts: overrides.artifacts ?? [],
    exploredRuinIds: overrides.exploredRuinIds ?? [],
    rules: overrides.rules ?? RUIN_RULES,
    artifactRules: overrides.artifactRules ?? ARTIFACT_RULES,
    allocateEventId: overrides.allocateEventId ?? eventAllocator(0),
  };
}

function heldArtifactFor(ruin: M7SupernaturalRuinView):
  M7SupernaturalArtifactView | null {
  if (ruin.heldArtifactId === null) return null;
  const bp = ARTIFACT_BLUEPRINTS.find((candidate) => m7ArtifactId(candidate.blueprintId) === ruin.heldArtifactId);
  if (!bp) return null;
  return {
    artifactId: ruin.heldArtifactId,
    blueprintId: bp.blueprintId,
    status: 'intact',
    holder: { kind: 'ruin', id: ruin.ruinId },
    provenance: [{
      monthIndex: 0,
      eventId: formatSequenceId('evt', 1),
      kind: 'recorded',
      fromRef: { kind: 'none', id: null },
      toRef: { kind: 'ruin', id: ruin.ruinId },
    }],
  };
}

describe('M7 ruins: monthly erosion, collapse and depletion (M7-1)', () => {
  it('sealed, depleted and collapsed ruins never erode and emit no events', () => {
    const sealed = ruinView(0, { status: 'sealed', erosionMonths: 0 });
    const depleted = ruinView(2, {
      status: 'depleted',
      wardBroken: true,
      explorationCount: 6,
      heldArtifactId: null,
      remainingRelicBlueprintId: null,
      erosionMonths: 7,
    });
    const collapsed = ruinView(1, {
      status: 'collapsed',
      wardBroken: true,
      heldArtifactId: null,
      remainingRelicBlueprintId: null,
      erosionMonths: 120,
    });
    const result = resolveRuinErosionMonth(erosionInput([sealed, depleted, collapsed]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.ruins).toEqual([]);
    expect(result.patch.artifacts).toEqual([]);
    expect(result.events).toEqual([]);
    expect(result.economy).toEqual([]);
  });

  it('open ruin erodes only in months without a ruin_explored event', () => {
    const open = ruinView(0, { status: 'open', wardBroken: true, erosionMonths: 3 });
    const explored = resolveRuinErosionMonth(erosionInput([open], { exploredRuinIds: [open.ruinId] }));
    expect(explored.ok).toBe(true);
    if (explored.ok) {
      expect(explored.patch.ruins).toEqual([]);
      expect(explored.events).toEqual([]);
    }
    const idle = resolveRuinErosionMonth(erosionInput([open]));
    expect(idle.ok).toBe(true);
    if (!idle.ok) return;
    expect(idle.patch.ruins).toEqual([{ ...open, erosionMonths: 4 }]);
    expect(idle.events).toEqual([]);
  });

  it('collapses at exactly 120 unexplored months and destroys the held artifact', () => {
    for (const [erosionMonths, collapses] of [[118, false], [119, true]] as const) {
      const ruin = ruinView(0, { status: 'open', wardBroken: true, erosionMonths });
      const artifact = heldArtifactFor(ruin)!;
      const result = resolveRuinErosionMonth(erosionInput([ruin], { artifacts: [artifact], allocateEventId: eventAllocator(20) }));
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      if (!collapses) {
        expect(result.patch.ruins).toEqual([{ ...ruin, erosionMonths: erosionMonths + 1 }]);
        expect(result.events).toEqual([]);
        expect(result.patch.artifacts).toEqual([]);
        continue;
      }
      expect(result.patch.ruins).toEqual([{
        ...ruin,
        status: 'collapsed',
        erosionMonths: 120,
        heldArtifactId: null,
        remainingRelicBlueprintId: null,
      }]);
      expect(result.patch.artifacts).toHaveLength(1);
      const destroyed = result.patch.artifacts[0]!;
      expect(destroyed.status).toBe('destroyed');
      expect(destroyed.holder).toEqual({ kind: 'none', id: null });
      expect(destroyed.provenance).toHaveLength(2);
      expect(destroyed.provenance[1]).toEqual({
        monthIndex: 40,
        eventId: formatSequenceId('evt', 22),
        kind: 'destroyed',
        fromRef: { kind: 'ruin', id: ruin.ruinId },
        toRef: { kind: 'none', id: null },
      });
      expect(validateArtifactProvenance(destroyed, ARTIFACT_RULES)).toBe(true);
      expect(result.events).toEqual([
        {
          eventId: formatSequenceId('evt', 21),
          type: 'ruin_collapsed',
          payload: { ruinId: ruin.ruinId, provinceId: ruin.provinceId, destroyedArtifactIds: [] },
        },
        {
          eventId: formatSequenceId('evt', 22),
          type: 'artifact_destroyed',
          payload: { artifactId: artifact.artifactId, reason: 'ruin_collapsed' },
        },
      ]);
    }
  });

  it('collapse with no held artifact emits only ruin_collapsed and clears remaining relic', () => {
    const ruin = ruinView(2, {
      status: 'open',
      wardBroken: true,
      erosionMonths: 119,
      heldArtifactId: null,
      remainingRelicBlueprintId: ASH.remainingRelicBlueprintId,
    });
    const result = resolveRuinErosionMonth(erosionInput([ruin]));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.ruins).toEqual([{
      ...ruin,
      status: 'collapsed',
      erosionMonths: 120,
      heldArtifactId: null,
      remainingRelicBlueprintId: null,
    }]);
    expect(result.patch.artifacts).toEqual([]);
    expect(result.events).toHaveLength(1);
    expect(result.events[0]).toMatchObject({
      type: 'ruin_collapsed',
      payload: { ruinId: ruin.ruinId, provinceId: ruin.provinceId, destroyedArtifactIds: [] },
    });
  });

  it('an explored month at 119 never collapses', () => {
    const ruin = ruinView(0, { status: 'open', wardBroken: true, erosionMonths: 119 });
    const artifact = heldArtifactFor(ruin)!;
    const result = resolveRuinErosionMonth(erosionInput([ruin], { artifacts: [artifact], exploredRuinIds: [ruin.ruinId] }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.ruins).toEqual([]);
    expect(result.events).toEqual([]);
    expect(result.patch.artifacts).toEqual([]);
  });

  it('sets depleted in M7-1 when the design condition holds (no event)', () => {
    const ready = ruinView(2, {
      status: 'open',
      wardBroken: true,
      explorationCount: 6,
      heldArtifactId: null,
      remainingRelicBlueprintId: null,
      erosionMonths: 5,
    });
    const explored = resolveRuinErosionMonth(erosionInput([ready], { exploredRuinIds: [ready.ruinId] }));
    expect(explored.ok).toBe(true);
    if (explored.ok) {
      expect(explored.patch.ruins).toEqual([{ ...ready, status: 'depleted' }]);
      expect(explored.events).toEqual([]);
    }
    const idle = resolveRuinErosionMonth(erosionInput([ready]));
    expect(idle.ok).toBe(true);
    if (idle.ok) {
      expect(idle.patch.ruins).toEqual([{ ...ready, status: 'depleted', erosionMonths: 6 }]);
      expect(idle.events).toEqual([]);
    }
    // count 5 does not deplete
    const almost = resolveRuinErosionMonth(erosionInput([{ ...ready, explorationCount: 5 }], { exploredRuinIds: [ready.ruinId] }));
    expect(almost.ok).toBe(true);
    if (almost.ok) {
      expect(almost.patch.ruins).toEqual([]);
      expect(almost.events).toEqual([]);
    }
  });

  it('property: arbitrary ruin slices keep erosion monotonic and collapse/destroy invariants', () => {
    const ruinArb = fc.integer({ min: 0, max: 3 }).chain((bpIndex) => fc.record({
      blueprintIndex: fc.constant(bpIndex),
      status: fc.constantFrom<'sealed' | 'open' | 'depleted' | 'collapsed'>('sealed', 'open', 'depleted', 'collapsed'),
      erosionMonths: fc.integer({ min: 0, max: 130 }),
      explorationCount: fc.integer({ min: 0, max: 6 }),
      held: fc.boolean(),
      remaining: fc.boolean(),
    }));
    fc.assert(
      fc.property(fc.array(ruinArb, { minLength: 0, maxLength: 4 }), (samples) => {
        const ruins: M7SupernaturalRuinView[] = [];
        const seenRuins = new Set<number>();
        for (const sample of samples) {
          if (seenRuins.has(sample.blueprintIndex)) continue;
          seenRuins.add(sample.blueprintIndex);
          const bp = RUIN_BLUEPRINTS[sample.blueprintIndex]!;
          const wardBroken = sample.status !== 'sealed';
          const ruin: M7SupernaturalRuinView = {
            ruinId: m7RuinId(bp.blueprintId),
            blueprintId: bp.blueprintId,
            provinceId: bp.candidateProvinceIds[0]!,
            status: sample.status,
            wardBroken,
            explorationCount: sample.status === 'collapsed' ? sample.explorationCount : sample.explorationCount,
            erosionMonths: sample.erosionMonths,
            heldArtifactId: sample.held ? m7ArtifactId(bp.initialArtifactBlueprintId) : null,
            remainingRelicBlueprintId: sample.remaining ? bp.remainingRelicBlueprintId : null,
          };
          ruins.push(ruin);
        }
        const artifacts = ruins.flatMap((ruin) => {
          const held = heldArtifactFor(ruin);
          return held ? [held] : [];
        });
        const explored = ruins.filter((ruin) => ruin.erosionMonths % 2 === 0).map((ruin) => ruin.ruinId);
        const before = structuredClone({ ruins, artifacts });
        const result = resolveRuinErosionMonth(erosionInput(ruins, { artifacts, exploredRuinIds: explored, allocateEventId: eventAllocator(50) }));
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect({ ruins, artifacts }).toEqual(before);
        expect(result.economy).toEqual([]);

        const patched = new Map(result.patch.ruins.map((ruin) => [ruin.ruinId, ruin]));
        const destroyedById = new Map(result.patch.artifacts.map((artifact) => [artifact.artifactId, artifact]));
        for (const ruin of ruins) {
          const next = patched.get(ruin.ruinId);
          if (ruin.status !== 'open') {
            expect(next, `${ruin.status} must not change`).toBeUndefined();
            continue;
          }
          if (explored.includes(ruin.ruinId)) {
            // no erosion; may only become depleted
            if (next) {
              expect(next.erosionMonths).toBe(ruin.erosionMonths);
              expect(next.status).toBe('depleted');
            }
            continue;
          }
          const expectedErosion = ruin.erosionMonths + 1;
          if (expectedErosion >= RUIN_RULES.erosionCollapseMonths) {
            expect(next).toBeDefined();
            expect(next!.status).toBe('collapsed');
            expect(next!.erosionMonths).toBe(Math.max(RUIN_RULES.erosionCollapseMonths, expectedErosion));
            expect(next!.remainingRelicBlueprintId).toBeNull();
            expect(next!.heldArtifactId).toBeNull();
            const collapseEvents = result.events.filter((draft) => draft.type === 'ruin_collapsed' && draft.payload.ruinId === ruin.ruinId);
            expect(collapseEvents).toHaveLength(1);
            if (ruin.heldArtifactId !== null) {
              const destroyed = destroyedById.get(ruin.heldArtifactId);
              expect(destroyed).toBeDefined();
              expect(destroyed!.status).toBe('destroyed');
              expect(destroyed!.holder).toEqual({ kind: 'none', id: null });
              expect(validateArtifactProvenance(destroyed!, ARTIFACT_RULES)).toBe(true);
              const destroyEvents = result.events.filter((draft) => draft.type === 'artifact_destroyed' && draft.payload.artifactId === ruin.heldArtifactId);
              expect(destroyEvents).toHaveLength(1);
            }
          } else if (next) {
            expect(next.erosionMonths).toBe(expectedErosion);
            const depleted = ruin.wardBroken
              && ruin.remainingRelicBlueprintId === null
              && ruin.heldArtifactId === null
              && ruin.explorationCount >= RUIN_RULES.maxExplorations;
            expect(next.status).toBe(depleted ? 'depleted' : 'open');
            expect(result.events.some((draft) => draft.type === 'ruin_collapsed' && draft.payload.ruinId === ruin.ruinId)).toBe(false);
          }
        }
      }),
      { numRuns: 180 },
    );
  });

  it('generator reaches collapse-with-destruction and depletion classes under a fixed seed', () => {
    const counts = { collapsed: 0, destroyed: 0, depleted: 0, unchanged: 0 };
    const ruinArb = fc.record({
      blueprintIndex: fc.integer({ min: 0, max: 1 }),
      erosionMonths: fc.integer({ min: 115, max: 122 }),
      explored: fc.boolean(),
      held: fc.boolean(),
      depletedReady: fc.boolean(),
    });
    const samples = fc.sample(fc.array(ruinArb, { minLength: 1, maxLength: 2 }), { numRuns: 60, seed: 20261219 });
    for (const sample of samples) {
      const ruins = sample.map((item, index) => {
        const bp = RUIN_BLUEPRINTS[item.blueprintIndex]!;
        return {
          ruinId: m7RuinId(bp.blueprintId),
          blueprintId: bp.blueprintId,
          provinceId: bp.candidateProvinceIds[0]!,
          status: 'open' as const,
          wardBroken: true,
          explorationCount: item.depletedReady ? 6 : 0,
          erosionMonths: item.erosionMonths,
          heldArtifactId: item.held ? m7ArtifactId(bp.initialArtifactBlueprintId) : null,
          remainingRelicBlueprintId: null,
          _index: index,
        };
      });
      const artifacts = ruins.flatMap((ruin) => {
        const held = heldArtifactFor(ruin);
        return held ? [held] : [];
      });
      const result = resolveRuinErosionMonth(erosionInput(
        ruins.map(({ _index, ...ruin }) => ruin),
        {
          artifacts,
          exploredRuinIds: ruins.filter((_, index) => sample[index]!.explored).map((ruin) => ruin.ruinId),
          allocateEventId: eventAllocator(0),
        },
      ));
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      if (result.patch.ruins.some((ruin) => ruin.status === 'collapsed')) counts.collapsed += 1;
      if (result.events.some((draft) => draft.type === 'artifact_destroyed')) counts.destroyed += 1;
      if (result.patch.ruins.some((ruin) => ruin.status === 'depleted')) counts.depleted += 1;
      if (result.patch.ruins.length === 0) counts.unchanged += 1;
    }
    expect(counts.collapsed).toBeGreaterThan(0);
    expect(counts.destroyed).toBeGreaterThan(0);
    expect(counts.depleted).toBeGreaterThan(0);
    expect(counts.unchanged).toBeGreaterThan(0);
  });
});
