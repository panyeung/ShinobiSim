import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { deriveM9ControllerId, deriveM9WorldId, hashM9WorldState } from '../../src/simulation/core/m9State';
import { validateM9WorldState, advanceM9Month, type M9ArchiveBudgetContext } from '../../src/simulation/core/m9Engine';
import { createM9WorldStateSchema } from '../../src/simulation/core/m9State';
import { createM9ContentRegistry, M9_FROZEN_BASE_PACK_IDS, M9_STANDARD_SCENARIO_ID } from '../../src/simulation/core/m9Content';
import {
  M9_CONTENT_PACK_ID,
  M9_CONTENT_PACK_VERSION,
  M9_ENGINE_VERSION,
  M9_EVENT_FORMAT_VERSION,
  M9_LEGENDS_EVENT_TYPES,
  M9_SCHEMA_VERSION,
  type M9ArchiveEvent,
  type M9WorldState,
} from '../../src/simulation/core/m9Types';
import {
  M9_INVALID_HISTORICAL_START,
  M9_SCENARIO_HISTORICAL_UNSUPPORTED,
  M9_SCENARIO_MODS_MISMATCH,
  M9_SCENARIO_NOT_FOUND,
  M9WorldCreationError,
  createM9ScenarioWorld,
  createM9World,
} from '../../src/simulation/core/m9WorldCreation';
import {
  buildM9ContentRegistry,
  resolveM9Scenario,
  type M9InstalledMod,
} from '../../src/modding/m9ModResolution';
import type { M9ModManifest } from '../../src/modding/m9Package';
import type { ContentPack } from '../../src/simulation/core/registry';
import type { M9RuleDefinition, M9ScenarioDefinition } from '../../src/simulation/rules/types';
import * as m8Queries from '../../src/simulation/core/m8Queries';
import type { M8ArchiveEvent, M8WorldState } from '../../src/simulation/core/m8Types';
import {
  buildM9LegendsIndex,
  characterRulesQuery,
  legendsEntryQuery,
  legendsListQuery,
  legendsOverviewQuery,
  listArtifacts,
  listBreakthroughs,
  listCreatures,
  listPacts,
  listRealms,
  listRuins,
  rulesOverviewQuery,
  type M9LegendsHistoryInput,
} from '../../src/simulation/core/m9Queries';
import {
  LEGENDS_ENTRY_NOT_FOUND,
  LEGENDS_HISTORY_GAP_MESSAGE_KEY,
  LEGENDS_KIND_INVALID,
  LEGENDS_KINDS,
  LEGENDS_PAGE_OUT_OF_RANGE,
  LegendsError,
} from '../../src/simulation/history/types';

// ---------------------------------------------------------------------------
// Minimal inline custom-scenario fixture (design §7.3; same shape as §7.3)
// ---------------------------------------------------------------------------

const MOD_ID = 'm9-fixture-cultivation';
const TRAIT_MARK = `${MOD_ID}:trait-awakened-mark`;
const TRAIT_DEFERRED = `${MOD_ID}:trait-awakened-deferred`;
const METER_ENERGY = `${MOD_ID}:meter-spirit-energy`;
const METER_QI = `${MOD_ID}:meter-qi`;
const RULE_QI = `${MOD_ID}:rule-qi-cycle`;
const RULE_BREAK = `${MOD_ID}:rule-spiritual-breakthrough`;
const SCENARIO_ID = `${MOD_ID}:scenario-jade-cultivation`;
const SCENARIO_ORIGIN = `scenario:${MOD_ID}/scenario-jade-cultivation`;

const RULE_QI_DATA: M9RuleDefinition = {
  labelKey: 'm9.fixture.rule.qi.label',
  descriptionKey: 'm9.fixture.rule.qi.description',
  trigger: { kind: 'monthly' },
  appliesTo: 'living_characters',
  capabilities: ['read:frozen', 'write:traits', 'emit:events'],
  conditions: [{ kind: 'character.controlled' }],
  choices: [{
    choiceId: 'gift',
    weights: { needBP: 5_000, costBP: 5_000 },
    effects: [{ kind: 'trait.add', traitId: TRAIT_DEFERRED }],
  }],
  maxFiresPerWorld: 6,
};

const RULE_BREAK_DATA: M9RuleDefinition = {
  labelKey: 'm9.fixture.rule.breakthrough.label',
  descriptionKey: 'm9.fixture.rule.breakthrough.description',
  trigger: { kind: 'monthly' },
  appliesTo: 'controlled_character',
  capabilities: ['write:traits', 'write:meters', 'emit:events'],
  conditions: [],
  needMeterId: METER_ENERGY,
  choices: [{
    choiceId: 'awaken',
    weights: { needBP: 7_000, costBP: 3_000 },
    cost: [{ meterId: METER_ENERGY, amount: 1 }],
    effects: [
      { kind: 'trait.add', traitId: TRAIT_MARK },
      { kind: 'meter.add', meterId: METER_ENERGY, delta: -1 },
    ],
  }],
  maxFiresPerWorld: 6,
};

const SCENARIO_DATA: M9ScenarioDefinition = {
  labelKey: 'm9.fixture.scenario.label',
  descriptionKey: 'm9.fixture.scenario.description',
  modIds: [MOD_ID],
  baseRules: 'exclude',
};

const FIXTURE_PACK: ContentPack = {
  id: MOD_ID,
  version: '1.0.0',
  definitions: [
    { id: RULE_QI, kind: 'm9_rule', version: '1.0.0', data: RULE_QI_DATA },
    { id: TRAIT_MARK, kind: 'm9_trait', version: '1.0.0', data: { labelKey: 'm9.fixture.trait.mark.label' } },
    { id: TRAIT_DEFERRED, kind: 'm9_trait', version: '1.0.0', data: { labelKey: 'm9.fixture.trait.deferred.label' } },
    { id: METER_QI, kind: 'm9_meter', version: '1.0.0', data: { labelKey: 'm9.fixture.meter.qi.label', min: 0, max: 10, initial: 5 } },
    { id: METER_ENERGY, kind: 'm9_meter', version: '1.0.0', data: { labelKey: 'm9.fixture.meter.spirit.label', min: 0, max: 10, initial: 10 } },
    { id: RULE_BREAK, kind: 'm9_rule', version: '1.0.0', data: RULE_BREAK_DATA },
    { id: SCENARIO_ID, kind: 'm9_scenario', version: '1.0.0', data: SCENARIO_DATA },
  ],
};

const FIXTURE_MANIFEST: M9ModManifest = {
  id: MOD_ID,
  version: '1.0.0',
  nameKey: `${MOD_ID}:name.label`,
  descriptionKey: `${MOD_ID}:description.label`,
  mode: 'total-conversion',
  compatibleEngineRange: '>=0.11.0 <0.12.0',
  dependencies: [],
  conflicts: [],
  contentPackIds: [MOD_ID],
  capabilities: ['rules', 'traits', 'meters', 'scenarios'],
  overrides: [],
  files: [],
};

const INSTALLED: readonly M9InstalledMod[] = [{
  manifest: FIXTURE_MANIFEST,
  content: { packs: [FIXTURE_PACK] },
}];

const BASE_REGISTRY = createM9ContentRegistry();
const RESOLVED_SCENARIO = resolveM9Scenario(INSTALLED, SCENARIO_ID, BASE_REGISTRY);
const BUILT = buildM9ContentRegistry(BASE_REGISTRY, INSTALLED, RESOLVED_SCENARIO.modIds);
const SCHEMA = createM9WorldStateSchema();
const SCENARIO_SEED = 'm9-scenario-fixture-1';

function assertSchemaValid(state: M9WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.slice(0, 8)
      .map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
  expect(validateM9WorldState(state)).toBeNull();
}

function scenarioRegistryInput() {
  const resolved = resolveM9Scenario(INSTALLED, SCENARIO_ID, BASE_REGISTRY);
  const built = buildM9ContentRegistry(BASE_REGISTRY, INSTALLED, resolved.modIds);
  return { resolved, built };
}

interface ArchiveSource {
  readonly worldId: string;
  readonly revision: number;
  readonly clock: { readonly monthIndex: number };
  readonly contracts: readonly { readonly contractId: string }[];
  readonly economy: { readonly ledger: readonly { readonly monthIndex: number }[] };
}

function nextArchive(state: ArchiveSource): M9ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  const contractFactsById: Record<string, { headRevision: number; terminalSettlement: null; deliveryReceipt: null }> = {};
  for (const contract of state.contracts) {
    contractFactsById[contract.contractId] = {
      headRevision: state.revision,
      terminalSettlement: null,
      deliveryReceipt: null,
    };
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById,
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger
        .filter((entry) => entry.monthIndex >= monthIndex - 1)
        .length,
    },
  };
}

function advanceMonths(initial: M9WorldState, months: number): M9WorldState {
  let state = initial;
  for (let month = 1; month <= months; month += 1) {
    const outcome = advanceM9Month({
      state,
      archive: nextArchive(state),
      interruptionPolicy: 'none',
    });
    if (outcome.result.status === 'rejected') {
      throw new Error(`advanceM9Month rejected: ${outcome.result.code} ${outcome.result.message}`);
    }
    expect(outcome.result.status).toBe('applied');
    state = outcome.state;
    assertSchemaValid(state);
  }
  return state;
}

interface EventView {
  readonly type: string;
  readonly sequence: number;
  readonly monthIndex: number;
  readonly eventFormatVersion: number;
  readonly budgetClass: string;
  readonly commandExecutionId: string | null;
  readonly visibility: string;
  readonly participants: readonly { readonly kind: string; readonly id: string }[];
  readonly payload: Record<string, unknown>;
}

function ev(event: M9ArchiveEvent): EventView {
  return event as unknown as EventView;
}

function historyOf(state: M9WorldState): M9LegendsHistoryInput {
  return {
    events: state.events,
    archiveFloorSequence: state.archiveFloorSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    headSequence: state.eventSequence,
  };
}

let cachedScenarioWorld: M9WorldState | null = null;
function freshScenarioWorld(): M9WorldState {
  if (cachedScenarioWorld !== null) return cachedScenarioWorld;
  const { resolved, built } = scenarioRegistryInput();
  cachedScenarioWorld = createM9ScenarioWorld({
    seed: SCENARIO_SEED,
    scenario: resolved,
    closureRegistry: built.registry,
  });
  return cachedScenarioWorld;
}

let cachedAdvancedWorld: M9WorldState | null = null;
function advancedScenarioWorld(): M9WorldState {
  if (cachedAdvancedWorld !== null) return cachedAdvancedWorld;
  cachedAdvancedWorld = advanceMonths(freshScenarioWorld(), 3);
  return cachedAdvancedWorld;
}

// ---------------------------------------------------------------------------
// createM9ScenarioWorld (design §2.2, §6.3, §7.2–§7.3, M9-AC-10, M9-T-11)
// ---------------------------------------------------------------------------

describe('createM9ScenarioWorld custom scenario bootstrap (design §2.2, §6.3, §7.2–§7.3)', () => {
  it('pins the closure manifest, derives the scenario origin and keeps identity/rules consistent', () => {
    const { resolved, built } = scenarioRegistryInput();
    const left = createM9ScenarioWorld({
      seed: SCENARIO_SEED,
      scenario: resolved,
      closureRegistry: built.registry,
    });
    const right = createM9ScenarioWorld({
      seed: SCENARIO_SEED,
      scenario: resolved,
      closureRegistry: built.registry,
    });
    assertSchemaValid(left);
    expect(hashM9WorldState(right)).toBe(hashM9WorldState(left));
    expect(canonicalJson(right)).toBe(canonicalJson(left));

    expect(left.schemaVersion).toBe(M9_SCHEMA_VERSION);
    expect(left.engineVersion).toBe(M9_ENGINE_VERSION);
    expect(left.origin).toBe(SCENARIO_ORIGIN);
    expect(left.origin).toBe(`scenario:${MOD_ID}/scenario-jade-cultivation`);
    expect(left.worldId).toBe(deriveM9WorldId({
      contentHash: built.manifestHash,
      seed: SCENARIO_SEED,
      origin: SCENARIO_ORIGIN,
    }));
    expect(left.controllerId).toBe(deriveM9ControllerId(left.worldId, SCENARIO_SEED));
    expect(left.clock.monthIndex).toBe(0);
    expect(left.revision).toBe(0);
    expect(left.rules).toEqual({ traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} });

    // Content = base M9 registry + the closure's mod packs (manifest == rebuilt registry).
    expect(left.content).toEqual(built.manifest);
    expect(left.content.hash).toBe(built.manifestHash);
    expect(built.manifest.packs.map((pack) => pack.id)).toContain(MOD_ID);
    expect(built.manifest.packs.map((pack) => pack.id)).toContain(M9_CONTENT_PACK_ID);
    const modClosure = left.content.packs
      .map((pack) => pack.id)
      .filter((id) => id !== M9_CONTENT_PACK_ID && !(M9_FROZEN_BASE_PACK_IDS as readonly string[]).includes(id))
      .sort(compareStableIds);
    expect(modClosure).toEqual([MOD_ID]);
    expect(resolved.modIds).toEqual([MOD_ID]);
    // header.scenarioId = the pinned m9_scenario definition id derived from origin.
    const [packId, defName] = SCENARIO_ID.split(':') as [string, string];
    expect(left.origin).toBe(`scenario:${packId}/${defName}`);
    const definition = built.registry.get(SCENARIO_ID);
    expect(definition?.kind).toBe('m9_scenario');
    expect(definition?.data).toEqual(SCENARIO_DATA);

    // One v9 marker in the frozen M8 bootstrap chain, targeting the scenario origin/content.
    const marker = ev(left.events.at(-1)!);
    expect(marker.type).toBe('world_upgraded');
    expect(marker.eventFormatVersion).toBe(M9_EVENT_FORMAT_VERSION);
    expect(marker.sequence).toBe(left.worldUpgradedSequence);
    expect(marker.payload.targetOrigin).toBe(SCENARIO_ORIGIN);
    expect(marker.payload.targetContentHash).toBe(built.manifestHash);
    expect(marker.payload.targetContentVersion).toBe(M9_CONTENT_PACK_VERSION);
    expect(marker.payload.sourceEngineVersion).toBe('0.10.0');
    expect(marker.payload.sourceSchemaVersion).toBe(10);
    expect(left.events.filter((event) => {
      const entry = ev(event);
      return entry.eventFormatVersion === M9_EVENT_FORMAT_VERSION && entry.type === 'world_upgraded';
    })).toHaveLength(1);
    expect(left.events.some((event) => {
      const entry = ev(event);
      return entry.sequence < left.worldUpgradedSequence
        && entry.eventFormatVersion === M9_EVENT_FORMAT_VERSION;
    })).toBe(false);
    expect(left.events
      .filter((event) => ev(event).sequence > left.worldUpgradedSequence)
      .every((event) => ev(event).eventFormatVersion === M9_EVENT_FORMAT_VERSION)).toBe(true);
    expect(left.events.filter((event) => event.type === 'rule_fired')).toHaveLength(0);

    // Different seed → different world.
    const other = createM9ScenarioWorld({
      seed: 'm9-scenario-other',
      scenario: resolved,
      closureRegistry: built.registry,
    });
    expect(hashM9WorldState(other)).not.toBe(hashM9WorldState(left));
  });

  it('rejects scenario worlds with a historical start (SCENARIO_HISTORICAL_UNSUPPORTED) but accepts 0/omitted', () => {
    const { resolved, built } = scenarioRegistryInput();
    const base = { seed: SCENARIO_SEED, scenario: resolved, closureRegistry: built.registry };
    const zero = createM9ScenarioWorld({ ...base, historicalStartMonths: 0 });
    expect(zero.origin).toBe(SCENARIO_ORIGIN);
    expect(hashM9WorldState(zero)).toBe(hashM9WorldState(freshScenarioWorld()));
    for (const months of [60, 120, 180, 240] as const) {
      let thrown: unknown;
      try {
        createM9ScenarioWorld({ ...base, historicalStartMonths: months });
      } catch (error) {
        thrown = error;
      }
      expect(thrown, String(months)).toBeInstanceOf(M9WorldCreationError);
      expect((thrown as M9WorldCreationError).code).toBe(M9_SCENARIO_HISTORICAL_UNSUPPORTED);
      expect((thrown as Error).message).toContain(M9_SCENARIO_HISTORICAL_UNSUPPORTED);
    }
    for (const bad of [30, -1, Number.NaN]) {
      let thrown: unknown;
      try {
        createM9ScenarioWorld({ ...base, historicalStartMonths: bad as never });
      } catch (error) {
        thrown = error;
      }
      expect(thrown, String(bad)).toBeInstanceOf(M9WorldCreationError);
      expect((thrown as M9WorldCreationError).code).toBe(M9_INVALID_HISTORICAL_START);
    }
  });

  it('rejects an unknown scenario, a closure mismatch and an un-namespaced scenario with closed codes', () => {
    const { resolved, built } = scenarioRegistryInput();
    const base = { seed: SCENARIO_SEED, closureRegistry: built.registry };

    // Unknown scenario definition.
    let thrown: unknown;
    try {
      createM9ScenarioWorld({
        ...base,
        scenario: { scenarioId: 'm9-missing:scenario-x', scenario: SCENARIO_DATA },
      });
    } catch (error) {
      thrown = error;
    }
    expect(thrown).toBeInstanceOf(M9WorldCreationError);
    expect((thrown as M9WorldCreationError).code).toBe(M9_SCENARIO_NOT_FOUND);

    // Un-namespaced scenario id cannot resolve to a definition.
    let badId: unknown;
    try {
      createM9ScenarioWorld({
        ...base,
        scenario: { scenarioId: 'scenario-jade-cultivation', scenario: SCENARIO_DATA },
      });
    } catch (error) {
      badId = error;
    }
    expect(badId).toBeInstanceOf(M9WorldCreationError);
    expect((badId as M9WorldCreationError).code).toBe(M9_SCENARIO_NOT_FOUND);

    // Scenario modIds differ from the closure pinned by the registry.
    let mismatch: unknown;
    try {
      createM9ScenarioWorld({
        ...base,
        scenario: {
          scenarioId: SCENARIO_ID,
          scenario: { ...SCENARIO_DATA, modIds: ['other-mod'] },
        },
      });
    } catch (error) {
      mismatch = error;
    }
    expect(mismatch).toBeInstanceOf(M9WorldCreationError);
    expect((mismatch as M9WorldCreationError).code).toBe(M9_SCENARIO_MODS_MISMATCH);

    // Scenario modIds omitting its own pack cannot match the closure either.
    let ownPack: unknown;
    try {
      createM9ScenarioWorld({
        ...base,
        scenario: { scenarioId: SCENARIO_ID, scenario: { ...SCENARIO_DATA, modIds: [] } },
      });
    } catch (error) {
      ownPack = error;
    }
    expect(ownPack).toBeInstanceOf(M9WorldCreationError);
    expect((ownPack as M9WorldCreationError).code).toBe(M9_SCENARIO_MODS_MISMATCH);

    // A base registry without the mod pack cannot pin the scenario definition at all.
    let missingPack: unknown;
    try {
      createM9ScenarioWorld({
        seed: SCENARIO_SEED,
        scenario: resolved,
        closureRegistry: BASE_REGISTRY,
      });
    } catch (error) {
      missingPack = error;
    }
    expect(missingPack).toBeInstanceOf(M9WorldCreationError);
    expect((missingPack as M9WorldCreationError).code).toBe(M9_SCENARIO_NOT_FOUND);

    // A registry pinning an extra mod pack that the scenario modIds does not list.
    const overPinned = built.registry.withPacks({ id: 'other-mod', version: '1.0.0', definitions: [] });
    let extraClosure: unknown;
    try {
      createM9ScenarioWorld({
        seed: SCENARIO_SEED,
        scenario: resolved,
        closureRegistry: overPinned,
      });
    } catch (error) {
      extraClosure = error;
    }
    expect(extraClosure).toBeInstanceOf(M9WorldCreationError);
    expect((extraClosure as M9WorldCreationError).code).toBe(M9_SCENARIO_MODS_MISMATCH);

    // Empty seed is rejected before any scenario work.
    expect(() => createM9ScenarioWorld({
      ...base,
      seed: '   ',
      scenario: resolved,
    })).toThrow();
  });
});

// ---------------------------------------------------------------------------
// Rule execution through the scenario world (I-30 rule_fired references)
// ---------------------------------------------------------------------------

describe('scenario world rule stage and I-30 rule_fired references', () => {
  it('advances 3 months: rule_fired references declared rules/choices/characters and updates rules within bounds', () => {
    const state = advancedScenarioWorld();
    assertSchemaValid(state);
    expect(state.clock.monthIndex).toBe(3);
    expect(state.revision).toBe(3);

    const actor = state.politics.controlledCharacterId;
    expect(actor).not.toBeNull();
    const controlled = actor as string;

    const ruleFired = state.events.filter((event) => event.type === 'rule_fired').map(ev);
    expect(ruleFired.length).toBeGreaterThan(0);
    expect(ruleFired.every((event) => event.eventFormatVersion === M9_EVENT_FORMAT_VERSION)).toBe(true);
    expect(ruleFired.every((event) => event.budgetClass === 'rule_monthly')).toBe(true);
    expect(ruleFired.every((event) => event.visibility === 'objective')).toBe(true);
    const declaredRules = new Map([RULE_QI, RULE_BREAK].map((ruleId) => {
      const definition = BUILT.registry.get(ruleId);
      return [ruleId, definition?.data as M9RuleDefinition] as const;
    }));
    for (const event of ruleFired) {
      const payload = event.payload as {
        ruleId: string;
        characterId: string;
        choiceId: string;
        scoreBP: number;
        tie: boolean;
      };
      expect(declaredRules.has(payload.ruleId)).toBe(true);
      const definition = declaredRules.get(payload.ruleId)!;
      expect(definition.choices.some((choice) => choice.choiceId === payload.choiceId)).toBe(true);
      expect(payload.characterId).toBe(controlled);
      expect(event.participants).toEqual([{ kind: 'character', id: controlled }]);
      expect(payload.scoreBP).toBeGreaterThanOrEqual(0);
      expect(payload.scoreBP).toBeLessThanOrEqual(10_000);
      expect(typeof payload.tie).toBe('boolean');
      expect(event.commandExecutionId).toBe(
        deriveStableId('cmd', `m9-month|${state.worldId}|${event.monthIndex}`),
      );
      expect(event.monthIndex).toBeGreaterThanOrEqual(1);
      expect(event.monthIndex).toBeLessThanOrEqual(3);
    }

    // Each rule fired once per month for the single controlled character (3 fires, cap 6).
    for (const ruleId of [RULE_QI, RULE_BREAK]) {
      const fires = state.rules.ruleFireCounts[ruleId] ?? 0;
      expect(fires).toBe(3);
      expect(fires).toBeLessThanOrEqual(declaredRules.get(ruleId)!.maxFiresPerWorld);
      expect(ruleFired.filter((event) => event.payload.ruleId === ruleId)).toHaveLength(fires);
    }

    // Effects only wrote the rules slice; values stay in bounds and sorted.
    expect(state.rules.traitIdsByCharacterId[controlled]).toEqual([TRAIT_DEFERRED, TRAIT_MARK]);
    expect(state.rules.metersByCharacterId[controlled]).toEqual({ [METER_ENERGY]: 4 });
    expect(state.rules.metersByCharacterId[controlled]?.[METER_QI]).toBeUndefined();

    // Cross-check the M9 event type is included in the M9 legends closed table.
    expect(M9_LEGENDS_EVENT_TYPES).toContain('rule_fired');
  });
});

// ---------------------------------------------------------------------------
// Queries: M8 9 + rules_overview + character_rules (design §8.2, M9-T-24)
// ---------------------------------------------------------------------------

describe('M9 queries: M8 nine pass-through and legends on schema 11', () => {
  it('serves the six frozen list_* queries over M9 worlds', () => {
    const freshStandard = createScenarioWorldWithStandardRegistry();
    for (const state of [freshStandard, freshScenarioWorld(), advancedScenarioWorld()]) {
      const asM8 = state as unknown as M8WorldState;
      expect(canonicalJson(listRuins(state))).toBe(canonicalJson(m8Queries.listRuins(asM8)));
      expect(canonicalJson(listArtifacts(state))).toBe(canonicalJson(m8Queries.listArtifacts(asM8)));
      expect(canonicalJson(listCreatures(state))).toBe(canonicalJson(m8Queries.listCreatures(asM8)));
      expect(canonicalJson(listPacts(state))).toBe(canonicalJson(m8Queries.listPacts(asM8)));
      expect(canonicalJson(listRealms(state))).toBe(canonicalJson(m8Queries.listRealms(asM8)));
      expect(canonicalJson(listBreakthroughs(state))).toBe(canonicalJson(m8Queries.listBreakthroughs(asM8)));
      expect(Array.isArray(listRuins(state))).toBe(true);
      expect(Array.isArray(listArtifacts(state))).toBe(true);
      expect(Array.isArray(listCreatures(state))).toBe(true);
      expect(Array.isArray(listPacts(state))).toBe(true);
      expect(Array.isArray(listRealms(state))).toBe(true);
      expect(typeof listBreakthroughs(state)).toBe('object');
    }
    // Standard worlds expose no mods; scenario worlds pin the closure.
    expect(listRuins(freshStandard).length).toBeGreaterThan(0);
  });

  it('serves legends_overview, legends_list and legends_entry on M9 worlds', () => {
    const state = freshScenarioWorld();
    const history = historyOf(state);
    const overview = legendsOverviewQuery(state, history);
    expect(overview.seed).toBe(SCENARIO_SEED);
    expect(overview.monthIndex).toBe(0);
    expect(overview.historyGap).toBeNull();
    expect(overview.headSequence).toBe(state.eventSequence);
    expect(overview.archiveFloorSequence).toBe(1);
    expect(overview.legacyEventsUnavailable).toBe(0);
    expect(overview.kinds.map((entry) => entry.kind)).toEqual([...LEGENDS_KINDS]);
    for (const summary of overview.kinds) {
      expect(summary.count).toBeGreaterThanOrEqual(0);
      expect(summary.truncated).toBe(false);
    }

    // Every kind lists (possibly empty) without error.
    for (const kind of LEGENDS_KINDS) {
      const page = legendsListQuery(state, history, { kind, page: 0 });
      expect(page.kind).toBe(kind);
      expect(page.page).toBe(0);
      expect(page.entries.length).toBeLessThanOrEqual(page.pageSize);
    }

    // Entry detail + not-found errors follow the frozen legends conventions.
    const people = legendsListQuery(state, history, { kind: 'person', page: 0 });
    expect(people.entries.length).toBeGreaterThan(0);
    const personId = people.entries[0]!.entryId;
    const detail = legendsEntryQuery(state, history, personId);
    expect(detail.entry.entryId).toBe(personId);
    expect(detail.entry.kind).toBe('person');
    expect(Array.isArray(detail.eventRefs)).toBe(true);
    expect(detail.historyGap).toBeNull();
    expect(buildM9LegendsIndex(state, history).headSequence).toBe(state.eventSequence);

    expect(() => legendsListQuery(state, history, { kind: 'unknown', page: 0 }))
      .toThrowError(LegendsError);
    try {
      legendsListQuery(state, history, { kind: 'unknown', page: 0 });
    } catch (error) {
      expect((error as LegendsError).code).toBe(LEGENDS_KIND_INVALID);
    }
    try {
      legendsEntryQuery(state, history, 'entry_missing');
    } catch (error) {
      expect(error).toBeInstanceOf(LegendsError);
      expect((error as LegendsError).code).toBe(LEGENDS_ENTRY_NOT_FOUND);
    }
    const nonEmpty = people.entries.length;
    expect(nonEmpty).toBeGreaterThan(0);
    try {
      legendsListQuery(state, history, { kind: 'person', page: Math.ceil(nonEmpty / 50) + 3 });
    } catch (error) {
      expect(error).toBeInstanceOf(LegendsError);
      expect((error as LegendsError).code).toBe(LEGENDS_PAGE_OUT_OF_RANGE);
    }
  });

  it('includes rule_fired event entries in M9 legends while the frozen M8 event table does not', () => {
    const state = advancedScenarioWorld();
    const history = historyOf(state);
    const m9Events = legendsListQuery(state, history, { kind: 'event', page: 0 });
    expect(m9Events.entries.length).toBeGreaterThan(0);
    expect(m9Events.entries.length).toBeLessThanOrEqual(200);
    const ruleEntries = m9Events.entries.filter((entry) => entry.kind === 'event'
      && entry.typeKey.endsWith('rule_fired'));
    expect(ruleEntries.length).toBeGreaterThan(0);
    for (const entry of ruleEntries) {
      expect(entry.kind).toBe('event');
      if (entry.kind === 'event') {
        expect(entry.eventMonthIndex).toBeGreaterThanOrEqual(1);
        expect(entry.firstMonthIndex).toBe(entry.eventMonthIndex);
      }
    }
    // Frozen M8 legends keeps M8_LEGENDS_EVENT_TYPES (no rule_fired) — the M9 query
    // deliberately rebuilds the projection with M9 constants without editing M8 code.
    const m8Events = m8Queries.legendsListQuery(
      state as unknown as M8WorldState,
      { ...history, events: history.events as unknown as M8ArchiveEvent[] },
      { kind: 'event', page: 0 },
    );
    expect(m8Events.entries.some((entry) => entry.kind === 'event' && entry.typeKey.endsWith('rule_fired')))
      .toBe(false);
    expect(m8Events.entries.length).toBeLessThan(m9Events.entries.length);
  });

  it('discloses historyGap consistently across overview, list and entry', () => {
    const state = freshScenarioWorld();
    const base = historyOf(state);
    expect(legendsOverviewQuery(state, base).historyGap).toBeNull();
    const gapHistory: M9LegendsHistoryInput = {
      ...base,
      archiveFloorSequence: 4,
      legacyEventsUnavailable: 3,
      headSequence: state.eventSequence + 2,
    };
    const gap = {
      floorSequence: 4,
      legacyEventsUnavailable: 3,
      messageKey: LEGENDS_HISTORY_GAP_MESSAGE_KEY,
    };
    const overview = legendsOverviewQuery(state, gapHistory);
    expect(overview.historyGap).toEqual(gap);
    expect(overview.headSequence).toBe(state.eventSequence + 2);
    const people = legendsListQuery(state, gapHistory, { kind: 'person', page: 0 });
    const detail = legendsEntryQuery(state, gapHistory, people.entries[0]!.entryId);
    expect(detail.historyGap).toEqual(gap);
  });
});

describe('rules_overview (design §8.2)', () => {
  it('reports the standard scenario with zero rules and an empty closure', () => {
    const state = createScenarioWorldWithStandardRegistry('m9-standard-overview');
    const overview = rulesOverviewQuery(state);
    expect(overview.scenarioId).toBe(M9_STANDARD_SCENARIO_ID);
    expect(overview.scenarioLabelKey).toBe('m9.scenarios.standard.label');
    expect(overview.baseRules).toBe('include');
    expect(overview.modClosure).toEqual([]);
    expect(overview.ruleCount).toBe(0);
    expect(overview.traitDefinitionCount).toBe(0);
    expect(overview.meterDefinitionCount).toBe(0);
    expect(overview.firesThisMonth).toBe(0);
    expect(overview.fireCounts).toEqual([]);
    expect(overview.activeTraits).toEqual([]);
    expect(overview.historyGap).toBeNull();
  });

  it('reports scenario definitions, sorted fire counts and active traits to date', () => {
    const state = advancedScenarioWorld();
    const overview = rulesOverviewQuery(state);
    expect(overview.scenarioId).toBe(SCENARIO_ID);
    expect(overview.scenarioLabelKey).toBe('m9.fixture.scenario.label');
    expect(overview.baseRules).toBe('exclude');
    expect(overview.modClosure).toEqual([MOD_ID]);
    expect(overview.ruleCount).toBe(2);
    expect(overview.traitDefinitionCount).toBe(2);
    expect(overview.meterDefinitionCount).toBe(2);
    expect(overview.fireCounts.map((row) => row.ruleId)).toEqual([RULE_QI, RULE_BREAK]);
    expect(overview.fireCounts).toEqual([
      { ruleId: RULE_QI, labelKey: 'm9.fixture.rule.qi.label', fires: 3, maxFiresPerWorld: 6 },
      {
        ruleId: RULE_BREAK,
        labelKey: 'm9.fixture.rule.breakthrough.label',
        fires: 3,
        maxFiresPerWorld: 6,
      },
    ]);
    const currentFires = state.events.filter((event) =>
      event.type === 'rule_fired' && event.monthIndex === state.clock.monthIndex);
    expect(overview.firesThisMonth).toBe(currentFires.length);
    expect(overview.firesThisMonth).toBeGreaterThan(0);
    expect(overview.firesThisMonth).toBeLessThanOrEqual(32);
    expect(overview.activeTraits).toEqual([TRAIT_DEFERRED, TRAIT_MARK]);
    expect(overview.historyGap).toBeNull();
    // fireCounts match the persisted counters.
    for (const row of overview.fireCounts) {
      expect(row.fires).toBe(state.rules.ruleFireCounts[row.ruleId] ?? 0);
      expect(row.fires).toBeLessThanOrEqual(row.maxFiresPerWorld);
    }
  });

  it('fresh scenario world reports definitions with zero fires', () => {
    const state = freshScenarioWorld();
    const overview = rulesOverviewQuery(state);
    expect(overview.ruleCount).toBe(2);
    expect(overview.traitDefinitionCount).toBe(2);
    expect(overview.meterDefinitionCount).toBe(2);
    expect(overview.firesThisMonth).toBe(0);
    expect(overview.fireCounts.map((row) => row.fires)).toEqual([0, 0]);
    expect(overview.activeTraits).toEqual([]);
  });

  it('reports historyGap from the archive window fields', () => {
    const state = structuredClone(freshScenarioWorld());
    state.archiveFloorSequence = 3;
    state.legacyEventsUnavailable = 2;
    const overview = rulesOverviewQuery(state);
    expect(overview.historyGap).toEqual({
      floorSequence: 3,
      legacyEventsUnavailable: 2,
      messageKey: LEGENDS_HISTORY_GAP_MESSAGE_KEY,
    });
  });

  it('is a pure read-only payload-free projection (state hash, JSON and events unchanged)', () => {
    const state = advancedScenarioWorld();
    const beforeHash = hashM9WorldState(state);
    const beforeJson = canonicalJson(state);
    const eventsBefore = state.events.length;
    const overview = rulesOverviewQuery(state);
    expect(hashM9WorldState(state)).toBe(beforeHash);
    expect(canonicalJson(state)).toBe(beforeJson);
    expect(state.events.length).toBe(eventsBefore);
    expect(Object.isFrozen(overview)).toBe(true);
    expect(Object.isFrozen(overview.fireCounts)).toBe(true);
    expect(Object.isFrozen(overview.modClosure)).toBe(true);
    expect(Object.isFrozen(overview.activeTraits)).toBe(true);
    // No payload blobs leak into the overview.
    expect(JSON.stringify(overview)).not.toContain('payload');
  });
});

describe('character_rules (design §8.2)', () => {
  it('returns sorted traits and meters for a character with no rules yet', () => {
    const state = createScenarioWorldWithStandardRegistry('m9-character-rules-standard');
    const character = state.characters[0]!.characterId;
    const result = characterRulesQuery(state, character);
    expect('error' in result).toBe(false);
    if ('error' in result) return;
    expect(result).toEqual({ traits: [], meters: [] });
  });

  it('reports a character’s held traits and effective meter values/min/max/initial in id order', () => {
    const state = advancedScenarioWorld();
    const actor = state.politics.controlledCharacterId as string;
    const result = characterRulesQuery(state, actor);
    expect('error' in result).toBe(false);
    if ('error' in result) return;
    expect(result.traits).toEqual([
      { traitId: TRAIT_DEFERRED, labelKey: 'm9.fixture.trait.deferred.label' },
      { traitId: TRAIT_MARK, labelKey: 'm9.fixture.trait.mark.label' },
    ]);
    expect(result.traits.map((row) => row.traitId)).toEqual([...result.traits.map((row) => row.traitId)].sort(compareStableIds));
    expect(result.meters).toEqual([
      { meterId: METER_QI, labelKey: 'm9.fixture.meter.qi.label', value: 5, min: 0, max: 10, initial: 5 },
      { meterId: METER_ENERGY, labelKey: 'm9.fixture.meter.spirit.label', value: 4, min: 0, max: 10, initial: 10 },
    ]);
    expect(result.meters.map((row) => row.meterId))
      .toEqual([...result.meters.map((row) => row.meterId)].sort(compareStableIds));
    for (const row of result.meters) {
      expect(row.value).toBeGreaterThanOrEqual(row.min);
      expect(row.value).toBeLessThanOrEqual(row.max);
      expect(row.initial).toBeGreaterThanOrEqual(row.min);
      expect(row.initial).toBeLessThanOrEqual(row.max);
    }
  });

  it('shows initial meter values for a character with no stored meters', () => {
    const state = advancedScenarioWorld();
    const actor = state.politics.controlledCharacterId as string;
    const other = state.characters.find((character) => character.characterId !== actor)!;
    expect(other.status).toBeDefined();
    const result = characterRulesQuery(state, other.characterId);
    expect('error' in result).toBe(false);
    if ('error' in result) return;
    expect(result.traits).toEqual([]);
    expect(result.meters).toEqual([
      { meterId: METER_QI, labelKey: 'm9.fixture.meter.qi.label', value: 5, min: 0, max: 10, initial: 5 },
      { meterId: METER_ENERGY, labelKey: 'm9.fixture.meter.spirit.label', value: 10, min: 0, max: 10, initial: 10 },
    ]);
  });

  it('returns the M5 inspector not-found error result for an unknown character and stays read-only', () => {
    const state = advancedScenarioWorld();
    const beforeHash = hashM9WorldState(state);
    const beforeJson = canonicalJson(state);
    const missing = characterRulesQuery(state, 'not_a_character');
    expect(missing).toEqual({ error: 'CHARACTER_NOT_FOUND', characterId: 'not_a_character' });
    expect(Object.isFrozen(missing)).toBe(true);
    const actor = state.politics.controlledCharacterId as string;
    const found = characterRulesQuery(state, actor);
    expect(Object.isFrozen(found)).toBe(true);
    if (!('error' in found)) {
      expect(Object.isFrozen(found.traits)).toBe(true);
      expect(Object.isFrozen(found.meters)).toBe(true);
    }
    expect(hashM9WorldState(state)).toBe(beforeHash);
    expect(canonicalJson(state)).toBe(beforeJson);
  });

  it('fast-check: unknown ids always return CHARACTER_NOT_FOUND and known ids keep sorted bounded rows', () => {
    const state = advancedScenarioWorld();
    const known = state.characters.map((character) => String(character.characterId));
    const knownSet = new Set<string>(known);
    fc.assert(fc.property(
      fc.string({ maxLength: 40 }).filter((candidate) => !knownSet.has(candidate)),
      (unknownId) => {
        expect(characterRulesQuery(state, unknownId))
          .toEqual({ error: 'CHARACTER_NOT_FOUND', characterId: unknownId });
        return true;
      },
    ), { numRuns: 15 });
    fc.assert(fc.property(
      fc.constantFrom(...known),
      (characterId) => {
        const result = characterRulesQuery(state, characterId);
        expect('error' in result).toBe(false);
        if ('error' in result) return true;
        const traitIds = result.traits.map((row) => row.traitId);
        expect(traitIds).toEqual([...traitIds].sort(compareStableIds));
        const meterIds = result.meters.map((row) => row.meterId);
        expect(meterIds).toEqual([...meterIds].sort(compareStableIds));
        for (const row of result.meters) {
          expect(row.value).toBeGreaterThanOrEqual(row.min);
          expect(row.value).toBeLessThanOrEqual(row.max);
        }
        return true;
      },
    ), { numRuns: 8 });
  });
});

// ---------------------------------------------------------------------------
// fast-check properties for custom scenario worlds (I-29, I-30)
// ---------------------------------------------------------------------------

function createScenarioWorldWithStandardRegistry(seed = 'm9-standard-through-scenario') {
  // The standard scenario cannot be created as a scenario origin (modIds must include its
  // own pack); use the standard createM9World for standard-world checks.
  return createM9World({ seed });
}

describe('custom scenario world properties (design §4.2 I-29, I-30)', () => {
  it('I-29/I-30: arbitrary seeds create a deterministic scenario world with derived identity and one marker', { timeout: 600_000 }, () => {
    const { resolved, built } = scenarioRegistryInput();
    fc.assert(fc.property(
      fc.string({ maxLength: 12 }).map((suffix) => `m9-sc-fc-${suffix.replace(/\s+/gu, 'x')}`),
      (seed) => {
        const world = createM9ScenarioWorld({
          seed,
          scenario: resolved,
          closureRegistry: built.registry,
        });
        assertSchemaValid(world);
        expect(world.origin).toBe(SCENARIO_ORIGIN);
        expect(world.schemaVersion).toBe(M9_SCHEMA_VERSION);
        expect(world.engineVersion).toBe(M9_ENGINE_VERSION);
        expect(world.content).toEqual(built.manifest);
        expect(world.worldId).toBe(deriveM9WorldId({
          contentHash: built.manifestHash,
          seed,
          origin: SCENARIO_ORIGIN,
        }));
        expect(world.controllerId).toBe(deriveM9ControllerId(world.worldId, seed));
        expect(world.rules).toEqual({ traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} });
        const marker = ev(world.events.at(-1)!);
        expect(marker.type).toBe('world_upgraded');
        expect(marker.eventFormatVersion).toBe(M9_EVENT_FORMAT_VERSION);
        expect(marker.sequence).toBe(world.worldUpgradedSequence);
        expect(marker.payload.targetOrigin).toBe(SCENARIO_ORIGIN);
        expect(marker.payload.targetContentHash).toBe(built.manifestHash);
        expect(world.events.filter((event) => {
          const entry = ev(event);
          return entry.eventFormatVersion === M9_EVENT_FORMAT_VERSION && entry.type === 'world_upgraded';
        })).toHaveLength(1);
        expect(world.events.some((event) => {
          const entry = ev(event);
          return entry.sequence < world.worldUpgradedSequence
            && entry.eventFormatVersion === M9_EVENT_FORMAT_VERSION;
        })).toBe(false);
        expect(world.events
          .filter((event) => ev(event).sequence > world.worldUpgradedSequence)
          .every((event) => ev(event).eventFormatVersion === M9_EVENT_FORMAT_VERSION)).toBe(true);
        const again = createM9ScenarioWorld({ seed, scenario: resolved, closureRegistry: built.registry });
        expect(hashM9WorldState(again)).toBe(hashM9WorldState(world));
        return true;
      },
    ), { numRuns: 3 });
  });

  it('rejects every menu historical start for scenario worlds and every off-menu start generically', () => {
    const { resolved, built } = scenarioRegistryInput();
    const base = { seed: SCENARIO_SEED, scenario: resolved, closureRegistry: built.registry };
    fc.assert(fc.property(
      fc.constantFrom(60, 120, 180, 240),
      (months) => {
        try {
          createM9ScenarioWorld({ ...base, historicalStartMonths: months });
          return false;
        } catch (error) {
          return error instanceof M9WorldCreationError
            && error.code === M9_SCENARIO_HISTORICAL_UNSUPPORTED;
        }
      },
    ), { numRuns: 4 });
    fc.assert(fc.property(
      fc.constantFrom(30, 480, -1, 1, 59, 61, 241, Number.NaN),
      (months) => {
        try {
          createM9ScenarioWorld({ ...base, historicalStartMonths: months as never });
          return false;
        } catch (error) {
          return error instanceof M9WorldCreationError
            && error.code === M9_INVALID_HISTORICAL_START;
        }
      },
    ), { numRuns: 8 });
  });
});
