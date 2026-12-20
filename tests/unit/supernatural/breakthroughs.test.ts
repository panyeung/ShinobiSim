import { describe, expect, it } from 'vitest';

import {
  M7_AWAKENED_DECAY_START_MONTHS,
  M7_AWAKENED_END_MONTHS,
  M7_BREAKTHROUGH_BASE_BP,
  M7_BREAKTHROUGH_MONTHLY_CAP,
  M7_MAX_AWAKENED_BEINGS,
  M7_MAX_AWAKENED_PER_CHARACTER,
} from '../../../src/simulation/core/m7Types';
import { formatSequenceId } from '../../../src/simulation/core/ids';
import {
  evaluateBreakthroughPath,
  resolveBreakthroughMonthly,
  type M7BreakthroughArtifactCapabilityContent,
  type M7BreakthroughCharacterView,
  type M7BreakthroughKnowledgeView,
  type M7BreakthroughMonthlyInput,
  type M7BreakthroughPathInput,
  type M7BreakthroughPathRule,
  type M7BreakthroughRngSource,
  type M7BreakthroughRuleConfig,
} from '../../../src/simulation/supernatural/breakthroughs';
import { M7_RNG_STREAMS, type M7RngStreamName } from '../../../src/simulation/supernatural/streams';
import type {
  M7ArtifactCapability,
  M7SupernaturalArtifactView,
  M7SupernaturalAwakenedView,
  M7SupernaturalPactView,
} from '../../../src/simulation/supernatural/types';

const SPIRIT = 'shinobi-m7:path-spirit-awakening';
const BEAST = 'shinobi-m7:path-beast-bond';
const FORBIDDEN = 'shinobi-m7:path-forbidden-insight';
const KNOWLEDGE_12 = 'shinobi-m6:knowledge-12';
const S1 = 'shinobi-m3:settlement-s1';

const C1 = 'character_0001';
const C2 = 'character_0002';
const C3 = 'character_0003';

const PATHS: readonly M7BreakthroughPathRule[] = [
  { pathId: SPIRIT, prerequisite: { kind: 'holds_artifact_capability', capability: 'insight' } },
  { pathId: BEAST, prerequisite: { kind: 'active_pact_partner', pactKind: 'beast_bond' } },
  { pathId: FORBIDDEN, prerequisite: { kind: 'known_knowledge_carrier', knowledgeId: KNOWLEDGE_12 } },
];

const RULES: M7BreakthroughRuleConfig = {
  paths: PATHS,
  breakthroughBaseBP: M7_BREAKTHROUGH_BASE_BP,
  probabilityScaleBP: 10_000,
  maxAwakenedBeings: M7_MAX_AWAKENED_BEINGS,
  maxAwakenedPerCharacter: M7_MAX_AWAKENED_PER_CHARACTER,
  monthlyAchievementCap: M7_BREAKTHROUGH_MONTHLY_CAP,
  decayStartMonths: M7_AWAKENED_DECAY_START_MONTHS,
  endMonths: M7_AWAKENED_END_MONTHS,
};

const ARTIFACT_BLUEPRINTS: readonly M7BreakthroughArtifactCapabilityContent[] = [
  { blueprintId: 'bp-insight-a', capability: 'insight' },
  { blueprintId: 'bp-insight-b', capability: 'insight' },
  { blueprintId: 'bp-warding', capability: 'warding' },
  { blueprintId: 'bp-sealing', capability: 'sealing' },
  { blueprintId: 'bp-binding', capability: 'binding' },
  { blueprintId: 'bp-sustaining', capability: 'sustaining' },
];

const CAPABILITIES: readonly M7ArtifactCapability[] = [
  'sealing', 'warding', 'insight', 'binding', 'sustaining',
];

function someone(id: string = C1): M7BreakthroughCharacterView {
  return { characterId: id, status: 'living' };
}

function makeArtifact(
  serial: number,
  blueprintId: string,
  holder: M7SupernaturalArtifactView['holder'],
  status: M7SupernaturalArtifactView['status'] = 'intact',
): M7SupernaturalArtifactView {
  return {
    artifactId: formatSequenceId('artifact', serial),
    blueprintId,
    status,
    holder,
    provenance: [],
  };
}

function makePact(
  serial: number,
  kind: M7SupernaturalPactView['kind'],
  partnerCharacterId: string,
  overrides: Partial<M7SupernaturalPactView> = {},
): M7SupernaturalPactView {
  return {
    pactId: formatSequenceId('pact', serial),
    kind,
    patronRef: kind === 'beast_bond' || kind === 'guardian_ward'
      ? { kind: 'creature', id: formatSequenceId('creature', 1) }
      : kind === 'spirit_covenant'
        ? { kind: 'ruin', id: formatSequenceId('ruin', 1) }
        : { kind: 'realm', id: formatSequenceId('realm', 1) },
    partnerCharacterId,
    settlementId: S1,
    titheResourceId: 'food',
    titheAmount: 2,
    startedMonthIndex: 1,
    termMonths: 12,
    breachCount: 0,
    trigger: 'player',
    ...overrides,
  };
}

function makeAwakened(
  serial: number,
  characterId: string,
  overrides: Partial<M7SupernaturalAwakenedView> = {},
): M7SupernaturalAwakenedView {
  return {
    breakthroughId: formatSequenceId('breakthrough', serial),
    characterId,
    pathId: SPIRIT,
    tier: 1,
    achievedMonthIndex: 0,
    wearMonths: 0,
    status: 'active',
    endedMonthIndex: null,
    endReason: null,
    ...overrides,
  };
}

function knowledge(
  status: M7BreakthroughKnowledgeView['status'],
  carrierIds: readonly string[],
): M7BreakthroughKnowledgeView[] {
  return [{ knowledgeId: KNOWLEDGE_12, status, carrierIds }];
}

function pathInput(overrides: Partial<M7BreakthroughPathInput> & { characterId?: string } = {}): M7BreakthroughPathInput {
  return {
    characterId: overrides.characterId ?? C1,
    rules: RULES,
    characters: overrides.characters ?? [someone(C1), someone(C2)],
    awakened: overrides.awakened ?? [],
    artifacts: overrides.artifacts ?? [],
    pacts: overrides.pacts ?? [],
    knowledge: overrides.knowledge ?? [],
    artifactBlueprints: overrides.artifactBlueprints ?? ARTIFACT_BLUEPRINTS,
  };
}

interface RngCall {
  readonly stream: M7RngStreamName;
  readonly maxExclusive: number;
}

function scriptedRng(rolls: readonly number[]): M7BreakthroughRngSource & { readonly calls: RngCall[] } {
  const calls: RngCall[] = [];
  let index = 0;
  return {
    calls,
    nextInt(stream, maxExclusive) {
      calls.push({ stream, maxExclusive });
      const roll = rolls[index] ?? rolls[rolls.length - 1] ?? 0;
      index += 1;
      if (!Number.isInteger(roll) || roll < 0 || roll >= maxExclusive) {
        throw new Error(`Scripted roll ${String(roll)} is outside [0, ${maxExclusive})`);
      }
      return roll;
    },
  };
}

function monthlyInput(overrides: Partial<M7BreakthroughMonthlyInput> = {}): M7BreakthroughMonthlyInput {
  return {
    monthIndex: overrides.monthIndex ?? 10,
    rules: overrides.rules ?? RULES,
    awakened: overrides.awakened ?? [],
    nextBreakthroughSerial: overrides.nextBreakthroughSerial ?? 1,
    characters: overrides.characters ?? [someone(C1)],
    artifacts: overrides.artifacts ?? [],
    pacts: overrides.pacts ?? [],
    knowledge: overrides.knowledge ?? [],
    artifactBlueprints: overrides.artifactBlueprints ?? ARTIFACT_BLUEPRINTS,
    rng: overrides.rng ?? scriptedRng([0]),
  };
}

describe('M7 breakthrough frozen rule constants', () => {
  it('pins the constants single-sourced from m7Types', () => {
    expect(M7_BREAKTHROUGH_BASE_BP).toBe(800);
    expect(M7_MAX_AWAKENED_BEINGS).toBe(6);
    expect(M7_MAX_AWAKENED_PER_CHARACTER).toBe(1);
    expect(M7_BREAKTHROUGH_MONTHLY_CAP).toBe(1);
    expect(M7_AWAKENED_DECAY_START_MONTHS).toBe(60);
    expect(M7_AWAKENED_END_MONTHS).toBe(120);
    expect(RULES.paths.map((path) => path.pathId)).toEqual([SPIRIT, BEAST, FORBIDDEN]);
    expect(M7_RNG_STREAMS.breakthrough).toBe('m7_breakthrough');
    expect(CAPABILITIES).toEqual([...CAPABILITIES]);
  });
});

describe('breakthrough path eligibility (three paths)', () => {
  it('path-spirit-awakening requires a living holder of an intact insight artifact', () => {
    const held = makeArtifact(1, 'bp-insight-a', { kind: 'character', id: C1 });
    expect(evaluateBreakthroughPath(pathInput({ artifacts: [held] }))).toEqual({
      characterId: C1,
      living: true,
      existingBreakthroughId: null,
      satisfiedPathIds: [SPIRIT],
      eligiblePathId: SPIRIT,
    });

    const negatives: Partial<M7BreakthroughPathInput>[] = [
      { artifacts: [] },
      { artifacts: [makeArtifact(1, 'bp-insight-a', { kind: 'character', id: C2 })] },
      { artifacts: [makeArtifact(1, 'bp-insight-a', { kind: 'character', id: C1 }, 'destroyed')] },
      { artifacts: [makeArtifact(1, 'bp-insight-a', { kind: 'ruin', id: formatSequenceId('ruin', 1) })] },
      { artifacts: [makeArtifact(1, 'bp-warding', { kind: 'character', id: C1 })] },
      { artifacts: [held], characters: [{ characterId: C1, status: 'deceased' }] },
      { artifacts: [held], awakened: [makeAwakened(1, C1)] },
      { artifacts: [held], awakened: [makeAwakened(1, C1, { status: 'ended', endedMonthIndex: 5, endReason: 'aged' })] },
    ];
    for (const negative of negatives) {
      const evaluation = evaluateBreakthroughPath(pathInput({ ...negative, characterId: C1 }));
      expect(evaluation.eligiblePathId, JSON.stringify(negative)).toBeNull();
      expect(evaluation.satisfiedPathIds).toEqual([]);
    }
  });

  it('path-beast-bond requires a living partner of an active beast_bond pact', () => {
    const bond = makePact(1, 'beast_bond', C1);
    expect(evaluateBreakthroughPath(pathInput({ pacts: [bond] })).eligiblePathId).toBe(BEAST);

    const negatives: Partial<M7BreakthroughPathInput>[] = [
      { pacts: [] },
      { pacts: [makePact(1, 'beast_bond', C2)] },
      { pacts: [makePact(1, 'guardian_ward', C1)] },
      { pacts: [makePact(1, 'spirit_covenant', C1)] },
      { pacts: [makePact(1, 'forbidden_bargain', C1)] },
      { pacts: [bond], characters: [{ characterId: C1, status: 'deceased' }] },
      { pacts: [bond], awakened: [makeAwakened(1, C1)] },
    ];
    for (const negative of negatives) {
      expect(evaluateBreakthroughPath(pathInput({ ...negative, characterId: C1 })).eligiblePathId).toBeNull();
    }
  });

  it('path-forbidden-insight requires knowledge-12 known and carrier membership', () => {
    expect(evaluateBreakthroughPath(pathInput({ knowledge: knowledge('known', [C1]) })).eligiblePathId)
      .toBe(FORBIDDEN);
    expect(evaluateBreakthroughPath(pathInput({ knowledge: knowledge('known', [C2, C1]) })).eligiblePathId)
      .toBe(FORBIDDEN);

    const negatives: Partial<M7BreakthroughPathInput>[] = [
      { knowledge: [] },
      { knowledge: knowledge('unknown', [C1]) },
      { knowledge: knowledge('lost', [C1]) },
      { knowledge: knowledge('known', [C2]) },
      { knowledge: knowledge('known', []) },
      { knowledge: knowledge('known', [C1]), characters: [{ characterId: C1, status: 'deceased' }] },
      { knowledge: knowledge('known', [C1]), awakened: [makeAwakened(1, C1)] },
    ];
    for (const negative of negatives) {
      expect(evaluateBreakthroughPath(pathInput({ ...negative, characterId: C1 })).eligiblePathId).toBeNull();
    }
  });

  it('picks the first satisfied path in the frozen table order', () => {
    const allFacts: Partial<M7BreakthroughPathInput> = {
      artifacts: [makeArtifact(1, 'bp-insight-a', { kind: 'character', id: C1 })],
      pacts: [makePact(1, 'beast_bond', C1)],
      knowledge: knowledge('known', [C1]),
    };
    expect(evaluateBreakthroughPath(pathInput({ ...allFacts, characterId: C1 }))).toMatchObject({
      satisfiedPathIds: [SPIRIT, BEAST, FORBIDDEN],
      eligiblePathId: SPIRIT,
    });
    expect(evaluateBreakthroughPath(pathInput({
      pacts: [makePact(1, 'beast_bond', C1)],
      knowledge: knowledge('known', [C1]),
      characterId: C1,
    }))).toMatchObject({ satisfiedPathIds: [BEAST, FORBIDDEN], eligiblePathId: BEAST });

    const none = evaluateBreakthroughPath(pathInput({ characterId: C1 }));
    expect(none).toEqual({
      characterId: C1,
      living: true,
      existingBreakthroughId: null,
      satisfiedPathIds: [],
      eligiblePathId: null,
    });
  });

  it('a missing character entry is not living and matches records by exact characterId only', () => {
    const missing = evaluateBreakthroughPath(pathInput({
      characterId: C2,
      characters: [someone(C1)],
    }));
    expect(missing.living).toBe(false);
    expect(missing.eligiblePathId).toBeNull();

    const recordForC1 = makeAwakened(1, C1);
    const c2 = evaluateBreakthroughPath(pathInput({
      characterId: C2,
      characters: [someone(C1), someone(C2)],
      artifacts: [makeArtifact(1, 'bp-insight-a', { kind: 'character', id: C2 })],
      awakened: [recordForC1],
    }));
    expect(c2.existingBreakthroughId).toBeNull();
    expect(c2.eligiblePathId).toBe(SPIRIT);
    const c1 = evaluateBreakthroughPath(pathInput({
      characterId: C1,
      characters: [someone(C1), someone(C2)],
      awakened: [recordForC1],
    }));
    expect(c1.existingBreakthroughId).toBe(recordForC1.breakthroughId);
  });

  it('rejects an unknown artifact blueprint instead of silently ignoring it', () => {
    expect(() => evaluateBreakthroughPath(pathInput({
      artifacts: [makeArtifact(1, 'bp-missing', { kind: 'character', id: C1 })],
    }))).toThrow(/Unknown M7 artifact blueprint/u);
  });
});

describe('M7-5 wear and lifecycle', () => {
  it('advances wear by one per month without event before the decay threshold', () => {
    const record = makeAwakened(1, C1, { wearMonths: 10 });
    const rng = scriptedRng([0]);
    const result = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 20,
      awakened: [record],
      nextBreakthroughSerial: 2,
      rng,
    }));
    expect(result.events).toEqual([]);
    expect(result.achieved).toBeNull();
    expect(result.patch.awakened).toEqual([{ ...record, wearMonths: 11 }]);
    expect(result.patch.nextBreakthroughSerial).toBe(2);
    expect(rng.calls).toEqual([]);
  });

  it('emits breakthrough_weakened exactly at wear 60 with effectiveTierBP 0', () => {
    const record = makeAwakened(1, C1, { wearMonths: 59, achievedMonthIndex: 0 });
    const rng = scriptedRng([]);
    const result = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 60,
      awakened: [record],
      nextBreakthroughSerial: 2,
      rng,
    }));
    expect(result.patch.awakened).toEqual([{ ...record, wearMonths: 60 }]);
    expect(result.events).toEqual([{
      type: 'breakthrough_weakened',
      participants: [
        { kind: 'breakthrough', id: record.breakthroughId },
        { kind: 'character', id: C1 },
      ],
      payload: {
        breakthroughId: record.breakthroughId,
        characterId: C1,
        wearMonths: 60,
        effectiveTierBP: 0,
      },
    }]);
    expect(rng.calls).toEqual([]);
  });

  it('stays active with no further weakened event above 60', () => {
    const record = makeAwakened(1, C1, { wearMonths: 60, achievedMonthIndex: 0 });
    const result = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 61,
      awakened: [record],
      nextBreakthroughSerial: 2,
      rng: scriptedRng([]),
    }));
    expect(result.events).toEqual([]);
    expect(result.patch.awakened).toEqual([{ ...record, wearMonths: 61 }]);
  });

  it('ends at wear 120 with reason aged', () => {
    const record = makeAwakened(1, C1, { wearMonths: 119, achievedMonthIndex: 0 });
    const result = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 120,
      awakened: [record],
      nextBreakthroughSerial: 2,
      rng: scriptedRng([]),
    }));
    expect(result.patch.awakened).toEqual([{
      ...record,
      wearMonths: 120,
      status: 'ended',
      endedMonthIndex: 120,
      endReason: 'aged',
    }]);
    expect(result.events).toEqual([{
      type: 'breakthrough_ended',
      participants: [
        { kind: 'breakthrough', id: record.breakthroughId },
        { kind: 'character', id: C1 },
      ],
      payload: {
        breakthroughId: record.breakthroughId,
        characterId: C1,
        reason: 'aged',
        endedMonthIndex: 120,
      },
    }]);
  });

  it('never revives ended records and emits no events for them', () => {
    const aged = makeAwakened(1, C1, {
      wearMonths: 120, achievedMonthIndex: 0, status: 'ended', endedMonthIndex: 120, endReason: 'aged',
    });
    const deceased = makeAwakened(2, C2, {
      wearMonths: 10, achievedMonthIndex: 0, status: 'ended', endedMonthIndex: 20, endReason: 'deceased',
    });
    const result = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 121,
      characters: [{ characterId: C1, status: 'living' }, { characterId: C2, status: 'deceased' }],
      awakened: [deceased, aged],
      nextBreakthroughSerial: 3,
      rng: scriptedRng([]),
    }));
    expect(result.events).toEqual([]);
    expect(result.patch.awakened).toEqual([aged, deceased]);
  });

  it('ends an active record of a deceased character in the same month with reason deceased', () => {
    const record = makeAwakened(1, C1, { wearMonths: 10, achievedMonthIndex: 0 });
    const result = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 20,
      characters: [{ characterId: C1, status: 'deceased' }],
      awakened: [record],
      nextBreakthroughSerial: 2,
      rng: scriptedRng([]),
    }));
    expect(result.patch.awakened).toEqual([{
      ...record,
      wearMonths: 11,
      status: 'ended',
      endedMonthIndex: 20,
      endReason: 'deceased',
    }]);
    expect(result.events).toEqual([{
      type: 'breakthrough_ended',
      participants: [
        { kind: 'breakthrough', id: record.breakthroughId },
        { kind: 'character', id: C1 },
      ],
      payload: {
        breakthroughId: record.breakthroughId,
        characterId: C1,
        reason: 'deceased',
        endedMonthIndex: 20,
      },
    }]);
  });

  it('may emit weakened followed by ended(deceased) when a death month hits wear 60', () => {
    const record = makeAwakened(1, C1, { wearMonths: 59, achievedMonthIndex: 0 });
    const result = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 60,
      characters: [{ characterId: C1, status: 'deceased' }],
      awakened: [record],
      nextBreakthroughSerial: 2,
      rng: scriptedRng([]),
    }));
    expect(result.events.map((event) => event.type)).toEqual(['breakthrough_weakened', 'breakthrough_ended']);
    expect(result.patch.awakened).toEqual([{
      ...record,
      wearMonths: 60,
      status: 'ended',
      endedMonthIndex: 60,
      endReason: 'deceased',
    }]);
  });

  it('orders wear-phase events and the output array by breakthroughId ascending', () => {
    const later = makeAwakened(2, C2, { wearMonths: 119, achievedMonthIndex: 0 });
    const earlier = makeAwakened(1, C1, { wearMonths: 59, achievedMonthIndex: 0 });
    const result = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 120,
      characters: [someone(C1), someone(C2)],
      awakened: [later, earlier],
      nextBreakthroughSerial: 3,
      rng: scriptedRng([]),
    }));
    expect(result.patch.awakened.map((record) => record.breakthroughId)).toEqual([
      earlier.breakthroughId,
      later.breakthroughId,
    ]);
    expect(result.events.map((event) => event.payload.breakthroughId)).toEqual([
      earlier.breakthroughId,
      later.breakthroughId,
    ]);
  });
});

describe('M7-5 new achievements', () => {
  const insightHeld = (characterId: string, serial = 1): M7SupernaturalArtifactView =>
    makeArtifact(serial, 'bp-insight-a', { kind: 'character', id: characterId });

  it('succeeds on a roll below 800 and writes the exact record shape', () => {
    const rng = scriptedRng([799]);
    const result = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 7,
      characters: [someone(C1)],
      artifacts: [insightHeld(C1)],
      nextBreakthroughSerial: 3,
      rng,
    }));
    const breakthroughId = formatSequenceId('breakthrough', 3);
    expect(rng.calls).toEqual([{ stream: M7_RNG_STREAMS.breakthrough, maxExclusive: 10_000 }]);
    expect(result.achieved).toEqual({ breakthroughId, characterId: C1, pathId: SPIRIT });
    expect(result.patch.nextBreakthroughSerial).toBe(4);
    expect(result.patch.awakened).toEqual([{
      breakthroughId,
      characterId: C1,
      pathId: SPIRIT,
      tier: 1,
      achievedMonthIndex: 7,
      wearMonths: 0,
      status: 'active',
      endedMonthIndex: null,
      endReason: null,
    }]);
    expect(result.events).toEqual([{
      type: 'breakthrough_achieved',
      participants: [
        { kind: 'breakthrough', id: breakthroughId },
        { kind: 'character', id: C1 },
      ],
      payload: { breakthroughId, characterId: C1, pathId: SPIRIT, achievedMonthIndex: 7 },
    }]);
  });

  it('treats roll 0 as success and roll 800 as failure (reaches the failure class)', () => {
    const zero = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 5,
      artifacts: [insightHeld(C1)],
      rng: scriptedRng([0]),
    }));
    expect(zero.achieved?.characterId).toBe(C1);

    const boundaryFailRng = scriptedRng([800]);
    const failed = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 5,
      artifacts: [insightHeld(C1)],
      rng: boundaryFailRng,
    }));
    expect(failed.achieved).toBeNull();
    expect(failed.patch.awakened).toEqual([]);
    expect(failed.patch.nextBreakthroughSerial).toBe(1);
    expect(failed.events).toEqual([]);
    expect(boundaryFailRng.calls).toHaveLength(1);
  });

  it('blocks any draw once six lifetime records exist (including ended ones)', () => {
    const records = [1, 2, 3, 4, 5].map((serial) => makeAwakened(serial, `character_000${serial}`));
    records.push(makeAwakened(6, C1, {
      status: 'ended', endedMonthIndex: 3, endReason: 'aged', wearMonths: 3,
    }));
    const rng = scriptedRng([799]);
    const result = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 10,
      characters: [someone(C1), someone(C2), someone(C3)],
      artifacts: [insightHeld(C2)],
      awakened: records,
      nextBreakthroughSerial: 7,
      rng,
    }));
    expect(rng.calls).toEqual([]);
    expect(result.achieved).toBeNull();
    expect(result.patch.awakened).toHaveLength(6);
    expect(result.patch.nextBreakthroughSerial).toBe(7);
    expect(result.events.filter((event) => event.type === 'breakthrough_achieved')).toEqual([]);
  });

  it('stops after one achievement in the month, drawing once per eligible candidate', () => {
    const rng = scriptedRng([799, 0, 0]);
    const result = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 10,
      characters: [someone(C1), someone(C2), someone(C3)],
      artifacts: [insightHeld(C1, 1), insightHeld(C2, 2), insightHeld(C3, 3)],
      nextBreakthroughSerial: 1,
      rng,
    }));
    expect(rng.calls).toHaveLength(1);
    expect(result.events.filter((event) => event.type === 'breakthrough_achieved')).toHaveLength(1);
    expect(result.achieved?.characterId).toBe(C1);
  });

  it('evaluates candidates in characterId order rather than array order', () => {
    const firstDrawWins = scriptedRng([799]);
    const sorted = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 10,
      characters: [someone(C2), someone(C1)],
      artifacts: [insightHeld(C1, 1), insightHeld(C2, 2)],
      rng: firstDrawWins,
    }));
    expect(sorted.achieved?.characterId).toBe(C1);

    const secondCandidate = scriptedRng([800, 799]);
    const retry = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 10,
      characters: [someone(C2), someone(C1)],
      artifacts: [insightHeld(C1, 1), insightHeld(C2, 2)],
      rng: secondCandidate,
    }));
    expect(secondCandidate.calls).toHaveLength(2);
    expect(retry.achieved?.characterId).toBe(C2);
    expect(retry.events.filter((event) => event.type === 'breakthrough_achieved')).toHaveLength(1);
  });

  it('does not draw for characters without an eligible path', () => {
    const rng = scriptedRng([799]);
    const result = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 10,
      characters: [someone(C1), someone(C2)],
      artifacts: [insightHeld(C2, 2)],
      rng,
    }));
    expect(rng.calls).toHaveLength(1);
    expect(result.achieved).toEqual({
      breakthroughId: formatSequenceId('breakthrough', 1),
      characterId: C2,
      pathId: SPIRIT,
    });
  });

  it('uses the first eligible path for the achieved record', () => {
    const result = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 4,
      characters: [someone(C1)],
      pacts: [makePact(1, 'beast_bond', C1)],
      knowledge: knowledge('known', [C1]),
      rng: scriptedRng([10]),
    }));
    expect(result.achieved?.pathId).toBe(BEAST);
    expect(result.patch.awakened[0]).toMatchObject({ pathId: BEAST, characterId: C1 });
  });

  it('skips achievement when a record for the month already exists', () => {
    const sameMonth = makeAwakened(1, C1, { achievedMonthIndex: 10, wearMonths: 0 });
    const rng = scriptedRng([799]);
    const result = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 10,
      characters: [someone(C1), someone(C2)],
      artifacts: [insightHeld(C2, 2)],
      awakened: [sameMonth],
      nextBreakthroughSerial: 2,
      rng,
    }));
    expect(rng.calls).toEqual([]);
    expect(result.achieved).toBeNull();
    expect(result.patch.awakened).toHaveLength(1);
    expect(result.events.filter((event) => event.type === 'breakthrough_achieved')).toEqual([]);
  });

  it('keeps a new record undecayed in its achievement month', () => {
    const result = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 33,
      artifacts: [insightHeld(C1)],
      rng: scriptedRng([0]),
    }));
    const [record] = result.patch.awakened;
    expect(record).toMatchObject({
      achievedMonthIndex: 33,
      wearMonths: 0,
      status: 'active',
      endedMonthIndex: null,
      endReason: null,
    });
  });

  it('keeps events within the 13-event breakthrough_monthly cap', () => {
    const characters = [1, 2, 3, 4, 5, 6].map((index) => ({
      characterId: `character_000${index}`,
      status: 'deceased' as const,
    }));
    const records = [1, 2, 3, 4, 5, 6].map((serial) => makeAwakened(serial, `character_000${serial}`, {
      wearMonths: 59,
      achievedMonthIndex: 0,
    }));
    const rng = scriptedRng([799]);
    const result = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 60,
      characters,
      awakened: records,
      nextBreakthroughSerial: 7,
      rng,
    }));
    expect(rng.calls).toEqual([]);
    expect(result.events).toHaveLength(12);
    expect(result.events.filter((event) => event.type === 'breakthrough_weakened')).toHaveLength(6);
    expect(result.events.filter((event) => event.type === 'breakthrough_ended')).toHaveLength(6);
    expect(result.events.length).toBeLessThanOrEqual(13);
  });

  it('does not mutate its inputs', () => {
    const rng = scriptedRng([0]);
    const input = monthlyInput({
      monthIndex: 12,
      characters: [someone(C1), someone(C2)],
      artifacts: [insightHeld(C2, 2)],
      awakened: [makeAwakened(1, C1, { wearMonths: 59, achievedMonthIndex: 0 })],
      nextBreakthroughSerial: 2,
      rng,
    });
    const state = {
      monthIndex: input.monthIndex,
      rules: input.rules,
      awakened: input.awakened,
      nextBreakthroughSerial: input.nextBreakthroughSerial,
      characters: input.characters,
      artifacts: input.artifacts,
      pacts: input.pacts,
      knowledge: input.knowledge,
      artifactBlueprints: input.artifactBlueprints,
    };
    const before = JSON.stringify(state);
    resolveBreakthroughMonthly(input);
    expect(rng.calls).toHaveLength(1);
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe('non-inheritance', () => {
  it('never grants a newborn a record from an awakened parent', () => {
    const parent = makeAwakened(1, C1, { wearMonths: 0, achievedMonthIndex: 0 });
    const newbornId = 'character_9999';

    const eligibility = evaluateBreakthroughPath(pathInput({
      characterId: newbornId,
      characters: [someone(C1), someone(newbornId)],
      awakened: [parent],
    }));
    expect(eligibility.living).toBe(true);
    expect(eligibility.existingBreakthroughId).toBeNull();
    expect(eligibility.eligiblePathId).toBeNull();

    const rng = scriptedRng([799]);
    const result = resolveBreakthroughMonthly(monthlyInput({
      monthIndex: 1,
      characters: [someone(C1), someone(newbornId)],
      awakened: [parent],
      nextBreakthroughSerial: 2,
      rng,
    }));
    expect(rng.calls).toEqual([]);
    expect(result.achieved).toBeNull();
    expect(result.patch.awakened.filter((record) => record.characterId === newbornId)).toEqual([]);
    expect(result.patch.awakened).toHaveLength(1);
  });
});
