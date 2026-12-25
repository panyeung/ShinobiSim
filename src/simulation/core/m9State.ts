import { z } from 'zod';

import { canonicalJson, hashCanonical } from './hash';
import { deriveStableId } from './ids';
import { M5_OFFICE_PROVINCE_BY_ID } from './m5State';
import { M7_MAX_UNCLASSIFIED_LEGACY_EVENTS } from './m7Types';
import { findContentRegistry } from './registry';
import { M9_FROZEN_BASE_PACK_IDS, M9_STANDARD_SCENARIO_ID } from './m9Content';
import { currentMonthBudgetCounts, M9_MONTHLY_CLASS_CAPS } from './m9Budget';
import {
  M9_ENGINE_VERSION,
  M9_EVENT_BUDGET_CLASSES,
  M9_EVENT_BUDGET_CLASSES_BY_TYPE,
  M9_EVENT_FORMAT_VERSION,
  M9_EVENT_TYPES,
  M9_MAX_CHARACTER_RECORDS,
  M9_MAX_LIVING_CHARACTERS,
  M9_MAX_MIGRATION_EVENTS,
  M9_MONTH_EVENT_CAP,
  M9_MONTH_ZERO_ENVELOPE,
  M9_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  M9_SCHEMA_VERSION,
  m9OriginSchema,
  m9WorldStateObjectSchema,
  type M9BudgetClass,
  type M9EventType,
  type M9Origin,
  type M9WorldState,
} from './m9Types';
import {
  M9_MAX_METERS_PER_CHARACTER,
  M9_MAX_TRAITS_PER_CHARACTER,
  M9_RULE_MONTHLY_CAP,
  m9MeterDefinitionSchema,
  m9RuleDefinitionSchema,
  m9ScenarioDefinitionSchema,
  m9TraitDefinitionSchema,
  type M9MeterDefinition,
  type M9RuleDefinition,
} from '../rules/types';
import {
  refineM3GoalActivityReferences,
  refineM3InheritedHistory,
  refineM3ParentageReferences,
  refineM3PoliticsReferences,
  refineWorldStateReferences,
} from './types';

export { m9RulesStateSchema, m9WorldStateObjectSchema } from './m9Types';
export type { M9WorldState } from './m9Types';

// ---------------------------------------------------------------------------
// Identity derivation (design §2.1, I-29)
// ---------------------------------------------------------------------------

export interface M9WorldIdInput {
  readonly contentHash: string;
  readonly seed: string;
  readonly origin: M9Origin;
}

export function deriveM9WorldId(input: M9WorldIdInput): string {
  return deriveStableId('world', canonicalJson([
    M9_ENGINE_VERSION, M9_SCHEMA_VERSION, input.contentHash, input.seed, input.origin,
  ]));
}

export function deriveM9ControllerId(worldId: string, seed: string): string {
  return deriveStableId('player', `${M9_ENGINE_VERSION}|${worldId}|controller|${seed}`);
}

// ---------------------------------------------------------------------------
// I-29 .. I-33 state refiners (design §4.1, §4.2)
// ---------------------------------------------------------------------------

type AddIssue = (path: (string | number)[], message: string) => void;

interface M9EventView {
  readonly eventFormatVersion?: number;
  readonly type: string;
  readonly sequence: number;
  readonly monthIndex: number;
  readonly budgetClass?: unknown;
  readonly commandExecutionId?: string | null;
  readonly participants?: readonly { readonly kind: string; readonly id: string }[];
  readonly payload?: Record<string, unknown>;
}

const M9_MONTH_ZERO_CLASSES: readonly M9BudgetClass[] = [
  'initialization', 'migration', 'public_command', 'sandbox', 'player_action',
];
const M9_STATE_KEYS = new Set<string>(Object.keys(m9WorldStateObjectSchema.shape));
const M9_BASE_PACK_IDS = new Set<string>([...M9_FROZEN_BASE_PACK_IDS, 'shinobi-m9']);
// Frozen archive event format literals before the v9 marker (M0 events carry
// no eventFormatVersion; M1–M8 use 1..8). Explicit null/0/negative/future
// values are not legacy formats.
const M9_LEGACY_EVENT_FORMAT_VERSIONS: readonly number[] = [1, 2, 3, 4, 5, 6, 7, 8];

function createAddIssue(context: z.RefinementCtx): AddIssue {
  return (path, message) => context.addIssue({ code: 'custom', path, message });
}

function eventView(raw: unknown): M9EventView | null {
  if (raw === null || typeof raw !== 'object') return null;
  return raw as unknown as M9EventView;
}

function startMonthOfOrigin(origin: string): number | null {
  if (origin === 'new') return 0;
  const match = /^historical:(60|120|180|240)$/u.exec(origin);
  return match === null ? null : Number(match[1]);
}

function scenarioPartsOfOrigin(origin: string): { packId: string; defName: string } | null {
  const match = /^scenario:([a-z][a-z0-9-]*)\/([a-z][a-z0-9._-]*)$/u.exec(origin);
  return match === null ? null : { packId: match[1]!, defName: match[2]! };
}

/**
 * Narrow legacy unclassified allowance (I-33): only pre-marker events accepted
 * by the frozen archive union without a `budgetClass`. Marker and suffix events
 * never qualify, and an explicit `null`/unknown class is never treated as missing.
 */
function isUnclassifiedLegacyEvent(event: M9EventView, worldUpgradedSequence: number): boolean {
  if (event.sequence >= worldUpgradedSequence) return false;
  if (event.budgetClass !== undefined) return false;
  return event.eventFormatVersion === undefined
    || M9_LEGACY_EVENT_FORMAT_VERSIONS.includes(event.eventFormatVersion);
}

interface ActiveDefinitions {
  readonly rules: Map<string, M9RuleDefinition>;
  readonly traits: Set<string>;
  readonly meters: Map<string, M9MeterDefinition>;
}

function readActiveDefinitions(
  registry: ReturnType<typeof findContentRegistry>,
  add: AddIssue,
): ActiveDefinitions {
  const rules = new Map<string, M9RuleDefinition>();
  const traits = new Set<string>();
  const meters = new Map<string, M9MeterDefinition>();
  if (registry === undefined) return { rules, traits, meters };
  for (const definition of registry.definitions()) {
    if (definition.kind === 'm9_rule') {
      const parsed = m9RuleDefinitionSchema.safeParse(definition.data);
      if (parsed.success) rules.set(definition.id, parsed.data);
      else add(['rules'], `[I-31] Pinned m9_rule definition ${definition.id} is invalid`);
    } else if (definition.kind === 'm9_trait') {
      const parsed = m9TraitDefinitionSchema.safeParse(definition.data);
      if (parsed.success) traits.add(definition.id);
      else add(['rules'], `[I-31] Pinned m9_trait definition ${definition.id} is invalid`);
    } else if (definition.kind === 'm9_meter') {
      const parsed = m9MeterDefinitionSchema.safeParse(definition.data);
      if (parsed.success) meters.set(definition.id, parsed.data);
      else add(['rules'], `[I-31] Pinned m9_meter definition ${definition.id} is invalid`);
    }
  }
  return { rules, traits, meters };
}

function refineM9Identity(state: M9WorldState, add: AddIssue): void {
  const expectedWorldId = deriveM9WorldId({
    contentHash: state.content.hash,
    seed: state.seed,
    origin: state.origin,
  });
  if (state.worldId !== expectedWorldId) {
    add(['worldId'], '[I-29] M9 world ID must derive from version, content, seed and origin');
  }
  const expectedControllerId = deriveM9ControllerId(state.worldId, state.seed);
  if (state.controllerId !== expectedControllerId) {
    add(['controllerId'], '[I-29] Controller ID must derive from M9 world ID and seed');
  }
  const startMonth = startMonthOfOrigin(state.origin);
  if (startMonth !== null && state.origin !== 'new' && state.clock.monthIndex < startMonth) {
    add(['clock', 'monthIndex'], `[I-29] origin ${state.origin} requires clock.monthIndex >= ${startMonth}`);
  }

  const registry = findContentRegistry(state.content.hash);
  if (registry === undefined) {
    add(['content', 'hash'], '[I-29] Pinned M9 content manifest must resolve to a built registry');
    return;
  }

  const scenarioParts = scenarioPartsOfOrigin(state.origin);
  if (scenarioParts !== null) {
    const definitionId = `${scenarioParts.packId}:${scenarioParts.defName}`;
    const definition = registry.get(definitionId);
    if (definition === undefined || definition.kind !== 'm9_scenario') {
      add(['origin'], `[I-29] Scenario origin ${state.origin} has no pinned m9_scenario definition`);
      return;
    }
    const parsed = m9ScenarioDefinitionSchema.safeParse(definition.data);
    if (!parsed.success) {
      add(['origin'], `[I-29] Pinned scenario ${definitionId} is invalid`);
      return;
    }
    if (!parsed.data.modIds.includes(scenarioParts.packId)) {
      add(['origin'], `[I-29] Scenario ${definitionId} modIds must include its own pack ${scenarioParts.packId}`);
    }
    for (const modId of parsed.data.modIds) {
      if (!state.content.packs.some((pack) => pack.id === modId)) {
        add(['content', 'packs'], `[I-29] Scenario ${definitionId} modId ${modId} is not pinned by the world content`);
      }
    }
    return;
  }

  // Standard origins (new / historical:N / migrated:*) pin the standard scenario and base packs only.
  const standard = registry.get(M9_STANDARD_SCENARIO_ID);
  if (standard === undefined || standard.kind !== 'm9_scenario') {
    add(['content', 'hash'], '[I-29] Pinned content must include the standard m9_scenario definition');
  } else {
    const parsed = m9ScenarioDefinitionSchema.safeParse(standard.data);
    if (!parsed.success || parsed.data.modIds.length !== 0 || parsed.data.baseRules !== 'include') {
      add(['content', 'hash'], '[I-29] Standard scenario must keep modIds [] and baseRules include');
    }
  }
  for (const pack of state.content.packs) {
    if (!M9_BASE_PACK_IDS.has(pack.id)) {
      add(['content', 'packs'], `[I-29] Standard or migrated origin cannot pin mod pack ${pack.id}`);
    }
  }
}

function refineM9Boundary(
  state: M9WorldState,
  add: AddIssue,
  definitions: ActiveDefinitions,
): void {
  const markerSequence = state.worldUpgradedSequence;
  if (markerSequence < state.archiveFloorSequence || markerSequence > state.eventSequence) {
    add(['worldUpgradedSequence'], '[I-30] v9 world upgrade marker must lie inside the complete available archive');
  }
  const characterIds = new Set(state.characters.map((character) => character.characterId as string));
  let v9Markers = 0;
  state.events.forEach((raw, index) => {
    const event = eventView(raw);
    if (event === null) return;
    const format = event.eventFormatVersion;
    const isV9 = format === M9_EVENT_FORMAT_VERSION;
    if (isV9 && event.type === 'world_upgraded') v9Markers += 1;
    if (event.sequence < markerSequence && isV9) {
      add(['events', index], '[I-30] No v9 event may precede the world upgrade marker');
    }
    if (event.sequence > markerSequence && !isV9) {
      add(['events', index], '[I-30] Every event after the world upgrade marker must be v9');
    }
    if (event.sequence === markerSequence) {
      if (event.type !== 'world_upgraded' || !isV9) {
        add(['events', index], '[I-30] The world upgrade sequence must hold the v9 world_upgraded marker');
        return;
      }
      const payload = event.payload ?? {};
      if (payload.targetOrigin !== state.origin) {
        add(['events', index, 'payload', 'targetOrigin'], '[I-30] Upgrade marker origin must match the world origin');
      }
      if (payload.targetContentHash !== state.content.hash) {
        add(['events', index, 'payload', 'targetContentHash'], '[I-30] Upgrade marker content hash must match the manifest');
      }
    } else if (isV9 && event.type === 'world_upgraded') {
      add(['events', index], '[I-30] Only the pinned v9 world_upgraded marker may use v9 world_upgraded');
    }
    if (event.type === 'rule_fired' && !isV9) {
      add(['events', index], '[I-30] rule_fired must use the v9 event format');
    }
    if (isV9 && event.type === 'rule_fired') {
      const payload = event.payload ?? {};
      const ruleId = payload.ruleId;
      const rule = typeof ruleId === 'string' ? definitions.rules.get(ruleId) : undefined;
      if (rule === undefined) {
        add(['events', index, 'payload', 'ruleId'], `[I-30] rule_fired ruleId ${String(ruleId)} is not an active m9_rule`);
      } else {
        const choiceId = payload.choiceId;
        if (typeof choiceId !== 'string' || !rule.choices.some((choice) => choice.choiceId === choiceId)) {
          add(['events', index, 'payload', 'choiceId'], `[I-30] rule_fired choiceId ${String(choiceId)} is not declared by ${ruleId}`);
        }
      }
      const characterId = payload.characterId;
      if (typeof characterId !== 'string' || !characterIds.has(characterId)) {
        add(['events', index, 'payload', 'characterId'], `[I-30] rule_fired characterId ${String(characterId)} does not resolve to a character`);
      }
    }
  });
  if (v9Markers > 1) {
    add(['worldUpgradedSequence'], '[I-30] Exactly one v9 world_upgraded marker is allowed');
  }
}

function refineM9Rules(
  state: M9WorldState,
  add: AddIssue,
  definitions: ActiveDefinitions,
): void {
  if (state.characters.length > M9_MAX_CHARACTER_RECORDS) {
    add(['characters'], `[I-31] M9 keeps the D32 ${M9_MAX_CHARACTER_RECORDS} character-record cap`);
  }
  const living = state.characters.filter((character) => character.status === 'living').length;
  if (living > M9_MAX_LIVING_CHARACTERS) {
    add(['characters'], `[I-31] M9 keeps the D32 ${M9_MAX_LIVING_CHARACTERS} living-character cap`);
  }
  const characterIds = new Set(state.characters.map((character) => character.characterId as string));

  for (const [characterId, traitIds] of Object.entries(state.rules.traitIdsByCharacterId)) {
    if (!characterIds.has(characterId)) {
      add(['rules', 'traitIdsByCharacterId', characterId], '[I-31] Rule trait key must reference a character record');
    }
    if (traitIds.length < 1 || traitIds.length > M9_MAX_TRAITS_PER_CHARACTER) {
      add(['rules', 'traitIdsByCharacterId', characterId], `[I-31] Rule traits per character must be 1..${M9_MAX_TRAITS_PER_CHARACTER}`);
    }
    if (!traitIds.every((traitId, index) => index === 0 || traitIds[index - 1]! < traitId)) {
      add(['rules', 'traitIdsByCharacterId', characterId], '[I-31] Rule traits must be unique and sorted ascending');
    }
    for (const traitId of traitIds) {
      if (!definitions.traits.has(traitId)) {
        add(['rules', 'traitIdsByCharacterId', characterId], `[I-31] Rule trait ${traitId} is not a declared m9_trait`);
      }
    }
  }

  for (const [characterId, meters] of Object.entries(state.rules.metersByCharacterId)) {
    if (!characterIds.has(characterId)) {
      add(['rules', 'metersByCharacterId', characterId], '[I-31] Rule meter key must reference a character record');
    }
    const meterEntries = Object.entries(meters);
    if (meterEntries.length < 1 || meterEntries.length > M9_MAX_METERS_PER_CHARACTER) {
      add(['rules', 'metersByCharacterId', characterId], `[I-31] Rule meters per character must be 1..${M9_MAX_METERS_PER_CHARACTER}`);
    }
    for (const [meterId, value] of meterEntries) {
      const definition = definitions.meters.get(meterId);
      if (definition === undefined) {
        add(['rules', 'metersByCharacterId', characterId], `[I-31] Rule meter ${meterId} is not a declared m9_meter`);
        continue;
      }
      if (!Number.isInteger(value) || value < definition.min || value > definition.max) {
        add(['rules', 'metersByCharacterId', characterId, meterId], `[I-31] Rule meter ${meterId} value must lie in [${definition.min}, ${definition.max}]`);
      }
    }
  }

  for (const [ruleId, count] of Object.entries(state.rules.ruleFireCounts)) {
    const definition = definitions.rules.get(ruleId);
    if (definition === undefined) {
      add(['rules', 'ruleFireCounts', ruleId], `[I-31] Rule fire count key ${ruleId} is not an active m9_rule`);
      continue;
    }
    if (!Number.isInteger(count) || count < 0 || count > definition.maxFiresPerWorld) {
      add(['rules', 'ruleFireCounts', ruleId], `[I-31] Rule fire count must be an integer 0..${definition.maxFiresPerWorld}`);
    }
  }
}

function refineM9RuleExecution(
  state: M9WorldState,
  add: AddIssue,
  definitions: ActiveDefinitions,
): void {
  const currentMonth = state.clock.monthIndex;
  const retainedByRule = new Map<string, number>();
  const currentMonthByRule = new Map<string, number>();
  const executionsByMonth = new Map<number, Set<string>>();
  let currentMonthFires = 0;

  state.events.forEach((raw, index) => {
    const event = eventView(raw);
    if (event === null || event.type !== 'rule_fired') return;
    if (event.monthIndex === currentMonth) currentMonthFires += 1;
    const payload = event.payload ?? {};
    const ruleId = typeof payload.ruleId === 'string' ? payload.ruleId : '';
    if (ruleId.length > 0) {
      retainedByRule.set(ruleId, (retainedByRule.get(ruleId) ?? 0) + 1);
      if (event.monthIndex === currentMonth) {
        currentMonthByRule.set(ruleId, (currentMonthByRule.get(ruleId) ?? 0) + 1);
      }
    }
    if (event.budgetClass !== 'rule_monthly') {
      add(['events', index, 'budgetClass'], '[I-32] rule_fired must use the rule_monthly budget class');
    }
    if (event.commandExecutionId === null || event.commandExecutionId === undefined) {
      add(['events', index, 'commandExecutionId'], '[I-32] rule_fired requires a command execution ID');
    } else {
      const set = executionsByMonth.get(event.monthIndex) ?? new Set<string>();
      set.add(event.commandExecutionId);
      executionsByMonth.set(event.monthIndex, set);
    }
    const participants = event.participants ?? [];
    const characterId = payload.characterId;
    if (participants.length !== 1 || participants[0]?.kind !== 'character' || participants[0]?.id !== characterId) {
      add(['events', index, 'participants'], '[I-32] rule_fired participants must be exactly the fired character');
    }
    if (typeof payload.scoreBP !== 'number' || payload.scoreBP < 0 || payload.scoreBP > 10_000) {
      add(['events', index, 'payload', 'scoreBP'], '[I-32] rule_fired scoreBP must lie in 0..10000');
    }
  });

  if (currentMonthFires > M9_RULE_MONTHLY_CAP) {
    add(['events'], `[I-32] Month ${currentMonth} has ${currentMonthFires} rule_fired events; the cap is ${M9_RULE_MONTHLY_CAP}`);
  }
  for (const [monthIndex, ids] of executionsByMonth) {
    if (ids.size > 1) {
      add(['events'], `[I-32] Month ${monthIndex} rule_fired events must share one advance execution ID`);
    }
  }

  const completeArchive = state.archiveFloorSequence <= 1 && state.diagnostics.eventsDropped === 0;
  const ruleIds = new Set<string>([...retainedByRule.keys(), ...Object.keys(state.rules.ruleFireCounts)]);
  for (const ruleId of ruleIds) {
    if (!definitions.rules.has(ruleId)) continue;
    const recorded = state.rules.ruleFireCounts[ruleId] ?? 0;
    const retained = retainedByRule.get(ruleId) ?? 0;
    const current = currentMonthByRule.get(ruleId) ?? 0;
    if (completeArchive) {
      if (recorded !== retained) {
        add(['rules', 'ruleFireCounts', ruleId], `[I-32] ruleFireCounts ${recorded} must equal the ${retained} retained rule_fired events`);
      }
    } else if (recorded < retained || recorded < current) {
      add(['rules', 'ruleFireCounts', ruleId], '[I-32] ruleFireCounts cannot be lower than the retained or current-month rule_fired count');
    }
  }
}

function refineM9BudgetCatalog(state: M9WorldState, add: AddIssue): void {
  const retainedCurrentMonth = state.events.filter((event) => event.monthIndex === state.clock.monthIndex);
  if (state.currentMonthEventCount !== retainedCurrentMonth.length) {
    add(['currentMonthEventCount'], '[I-33] currentMonthEventCount must equal the retained current-month event count');
  }
  if (state.currentMonthEventCount > (state.clock.monthIndex === 0 ? M9_MONTH_ZERO_ENVELOPE : M9_MONTH_EVENT_CAP)) {
    add(['currentMonthEventCount'], state.clock.monthIndex === 0
      ? `[I-33] Month 0 event count cannot exceed the ${M9_MONTH_ZERO_ENVELOPE} envelope`
      : `[I-33] currentMonthEventCount cannot exceed ${M9_MONTH_EVENT_CAP}`);
  }
  try {
    const unclassifiedByMonth = new Map<number, number>();
    const classifiedEvents: { readonly monthIndex: number; readonly budgetClass: M9BudgetClass }[] = [];
    state.events.forEach((raw) => {
      const event = eventView(raw);
      if (event === null) return;
      if (isUnclassifiedLegacyEvent(event, state.worldUpgradedSequence)) {
        unclassifiedByMonth.set(event.monthIndex, (unclassifiedByMonth.get(event.monthIndex) ?? 0) + 1);
        return;
      }
      classifiedEvents.push({ monthIndex: event.monthIndex, budgetClass: event.budgetClass as M9BudgetClass });
    });
    for (const [monthIndex, count] of unclassifiedByMonth) {
      if (count > M7_MAX_UNCLASSIFIED_LEGACY_EVENTS) {
        add(['events'], `[I-33] Month ${monthIndex} has ${count} unclassified legacy events; the cap is ${M7_MAX_UNCLASSIFIED_LEGACY_EVENTS}`);
      }
    }
    const counts = currentMonthBudgetCounts(classifiedEvents, state.clock.monthIndex);
    const sum = Object.values(counts).reduce((total, value) => total + value, 0);
    const unclassifiedCurrentMonth = unclassifiedByMonth.get(state.clock.monthIndex) ?? 0;
    if (sum + unclassifiedCurrentMonth !== retainedCurrentMonth.length) {
      add(['currentMonthEventCount'], '[I-33] currentMonthBudgetCounts must reconcile with the retained window');
    }
  } catch {
    add(['events'], '[I-33] Retained events contain an unknown M9 budget class');
  }

  const countsByMonth = new Map<number, Map<M9BudgetClass, number>>();
  const totalsByMonth = new Map<number, number>();
  let migrationTotal = 0;
  state.events.forEach((raw, index) => {
    const event = eventView(raw);
    if (event === null) return;
    const budgetClass = event.budgetClass;
    if (isUnclassifiedLegacyEvent(event, state.worldUpgradedSequence)) {
      totalsByMonth.set(event.monthIndex, (totalsByMonth.get(event.monthIndex) ?? 0) + 1);
      return;
    }
    if (typeof budgetClass !== 'string' || !(M9_EVENT_BUDGET_CLASSES as readonly string[]).includes(budgetClass)) {
      add(['events', index, 'budgetClass'], `[I-33] Unknown M9 budget class: ${String(budgetClass)}`);
      return;
    }
    if (budgetClass === 'migration') migrationTotal += 1;
    if (event.monthIndex === 0 && !M9_MONTH_ZERO_CLASSES.includes(budgetClass as M9BudgetClass)) {
      add(['events', index, 'budgetClass'], `[I-33] Month 0 cannot carry ${budgetClass} events`);
      return;
    }
    const monthCounts = countsByMonth.get(event.monthIndex) ?? new Map<M9BudgetClass, number>();
    countsByMonth.set(event.monthIndex, monthCounts);
    const count = (monthCounts.get(budgetClass as M9BudgetClass) ?? 0) + 1;
    monthCounts.set(budgetClass as M9BudgetClass, count);
    totalsByMonth.set(event.monthIndex, (totalsByMonth.get(event.monthIndex) ?? 0) + 1);
    const cap = budgetClass === 'public_command' && event.monthIndex === 0
      ? M9_PUBLIC_COMMAND_MONTH_ZERO_CAP
      : M9_MONTHLY_CLASS_CAPS[budgetClass as M9BudgetClass];
    if (count > cap) {
      add(['events', index], `[I-33] Month ${event.monthIndex} exceeds the ${budgetClass} cap ${cap}`);
    }
  });
  for (const [monthIndex, total] of totalsByMonth) {
    const envelope = monthIndex === 0 ? M9_MONTH_ZERO_ENVELOPE : M9_MONTH_EVENT_CAP;
    if (total > envelope) {
      add(['events'], `[I-33] Month ${monthIndex} exceeds its M9 event envelope ${envelope}`);
    }
  }
  if (migrationTotal > M9_MAX_MIGRATION_EVENTS) {
    add(['events'], `[I-33] Migration events exceed ${M9_MAX_MIGRATION_EVENTS}`);
  }

  state.events.forEach((raw, index) => {
    const event = eventView(raw);
    if (event === null) return;
    if (event.eventFormatVersion !== M9_EVENT_FORMAT_VERSION) return;
    if (!(M9_EVENT_TYPES as readonly string[]).includes(event.type)) return;
    const mapping = M9_EVENT_BUDGET_CLASSES_BY_TYPE[event.type as M9EventType];
    if (mapping === undefined || !mapping.includes(event.budgetClass as M9BudgetClass)) {
      add(['events', index, 'budgetClass'], `[I-33] Budget class ${String(event.budgetClass)} is not assigned to ${event.type}`);
    }
  });
}

// ---------------------------------------------------------------------------
// Public schema factory, hashing and invariant helpers
// ---------------------------------------------------------------------------

/**
 * Builds the strict schema-11 M9 world validator (design §4.1, §4.2).
 *
 * It reuses the frozen exported reference refinements (`refineWorldStateReferences`
 * and `refineM3*`), keeps the frozen M7/M8 slice validators unchanged (I-31),
 * and adds the M9 refiners I-29..I-33:
 *   I-29 identity/origin/scenario pin, I-30 format-9 marker boundary and
 *   rule_fired content references, I-31 schema-11 rules slice shape + D32 caps,
 *   I-32 rule execution counters, I-33 budget catalog and month counters.
 *
 * Schema-11 state carries no mod/branch/snapshot/Legends fields; unknown
 * top-level keys are rejected with an explicit `[I-31]` issue before the
 * strict parse.
 */
export function createM9WorldStateSchema() {
  return z.preprocess((input, context) => {
    if (input !== null && typeof input === 'object' && !Array.isArray(input)) {
      const record = input as Record<string, unknown>;
      for (const key of Object.keys(record)) {
        if (!M9_STATE_KEYS.has(key)) {
          context.addIssue({
            code: 'custom',
            path: [key],
            message: `[I-31] Unknown M9 state key: ${key}`,
          });
        }
      }
      if (record.schemaVersion !== undefined && record.schemaVersion !== M9_SCHEMA_VERSION) {
        context.addIssue({ code: 'custom', path: ['schemaVersion'], message: '[I-29] M9 state must use schemaVersion 11' });
      }
      if (record.engineVersion !== undefined && record.engineVersion !== M9_ENGINE_VERSION) {
        context.addIssue({ code: 'custom', path: ['engineVersion'], message: '[I-29] M9 state must use engineVersion 0.11.0' });
      }
      if (record.origin !== undefined && !m9OriginSchema.safeParse(record.origin).success) {
        context.addIssue({ code: 'custom', path: ['origin'], message: '[I-29] Invalid M9 origin' });
      }
      const events = record.events;
      const markerSequence = record.worldUpgradedSequence;
      if (Array.isArray(events)) {
        events.forEach((raw, index) => {
          const event = eventView(raw);
          if (event === null) return;
          const format = event.eventFormatVersion;
          if (format !== undefined && (!Number.isInteger(format) || format < 1 || format > M9_EVENT_FORMAT_VERSION)) {
            context.addIssue({
              code: 'custom',
              path: ['events', index],
              message: `[I-30] Unsupported M9 event format version: ${String(format)}`,
            });
          }
          if (event.type === 'rule_fired' && format !== M9_EVENT_FORMAT_VERSION) {
            context.addIssue({ code: 'custom', path: ['events', index], message: '[I-30] rule_fired must use the v9 event format' });
          }
          if (typeof markerSequence === 'number' && Number.isInteger(markerSequence) && typeof event.sequence === 'number') {
            if (event.sequence > markerSequence && format !== M9_EVENT_FORMAT_VERSION) {
              context.addIssue({ code: 'custom', path: ['events', index], message: '[I-30] Every event after the world upgrade marker must be v9' });
            }
            if (event.sequence < markerSequence && format === M9_EVENT_FORMAT_VERSION) {
              context.addIssue({ code: 'custom', path: ['events', index], message: '[I-30] No v9 event may precede the world upgrade marker' });
            }
            if (event.sequence === markerSequence && (event.type !== 'world_upgraded' || format !== M9_EVENT_FORMAT_VERSION)) {
              context.addIssue({ code: 'custom', path: ['events', index], message: '[I-30] The world upgrade sequence must hold the v9 world_upgraded marker' });
            }
          }
          if (format === M9_EVENT_FORMAT_VERSION) {
            if (event.type !== 'world_upgraded' && !(M9_EVENT_TYPES as readonly string[]).includes(event.type)) {
              context.addIssue({
                code: 'custom',
                path: ['events', index, 'type'],
                message: `[I-30] Unknown M9 v9 event type: ${String(event.type)}`,
              });
            }
            if (typeof event.budgetClass !== 'string'
              || !(M9_EVENT_BUDGET_CLASSES as readonly string[]).includes(event.budgetClass)) {
              context.addIssue({
                code: 'custom',
                path: ['events', index, 'budgetClass'],
                message: `[I-33] Unknown M9 budget class: ${String(event.budgetClass)}`,
              });
            } else if ((M9_EVENT_TYPES as readonly string[]).includes(event.type)) {
              const mapping = M9_EVENT_BUDGET_CLASSES_BY_TYPE[event.type as M9EventType];
              if (mapping === undefined || !mapping.includes(event.budgetClass as M9BudgetClass)) {
                context.addIssue({
                  code: 'custom',
                  path: ['events', index, 'budgetClass'],
                  message: `[I-33] Budget class ${event.budgetClass} is not assigned to ${event.type}`,
                });
              }
            }
          }
        });
      }
    }
    return input;
  }, m9WorldStateObjectSchema.superRefine((state, context) => {
    const add = createAddIssue(context);
    const registry = findContentRegistry(state.content.hash);
    const definitions = readActiveDefinitions(registry, add);
    refineM9Identity(state, add);
    refineWorldStateReferences(state, context);
    refineM3ParentageReferences(state, context);
    refineM3InheritedHistory(state, context);
    refineM3GoalActivityReferences(state, context);
    refineM3PoliticsReferences(state, context, {
      officeProvinceById: new Map(Object.entries(M5_OFFICE_PROVINCE_BY_ID)),
    });
    refineM9Boundary(state, add, definitions);
    refineM9Rules(state, add, definitions);
    refineM9RuleExecution(state, add, definitions);
    refineM9BudgetCatalog(state, add);
  }));
}

const M9_WORLD_STATE_SCHEMA = createM9WorldStateSchema();

export function hashM9WorldState(state: M9WorldState): string {
  return hashCanonical(state);
}

export function checkM9WorldInvariants(state: M9WorldState): string[] {
  const parsed = M9_WORLD_STATE_SCHEMA.safeParse(state);
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
}
