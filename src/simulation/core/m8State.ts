import { z } from 'zod';

import { canonicalJson, hashCanonical } from './hash';
import { deriveStableId } from './ids';
import { M5_OFFICE_PROVINCE_BY_ID } from './m5State';
import { M7_MAX_UNCLASSIFIED_LEGACY_EVENTS } from './m7Types';
import { currentMonthBudgetCounts, M8_MONTHLY_CLASS_CAPS } from './m8Budget';
import {
  M8_ENGINE_VERSION,
  M8_EVENT_BUDGET_CLASSES,
  M8_EVENT_BUDGET_CLASSES_BY_TYPE,
  M8_EVENT_TYPES,
  M8_MAX_CHARACTER_RECORDS,
  M8_MAX_LIVING_CHARACTERS,
  M8_MAX_MIGRATION_EVENTS,
  M8_MONTH_EVENT_CAP,
  M8_MONTH_ZERO_ENVELOPE,
  M8_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  M8_SCHEMA_VERSION,
  m8WorldStateObjectSchema,
  type M8BudgetClass,
  type M8EventType,
  type M8Origin,
  type M8WorldState,
} from './m8Types';
import {
  refineM3GoalActivityReferences,
  refineM3InheritedHistory,
  refineM3ParentageReferences,
  refineM3PoliticsReferences,
  refineWorldStateReferences,
} from './types';

export { m8WorldStateObjectSchema } from './m8Types';
export type { M8WorldState } from './m8Types';

// ---------------------------------------------------------------------------
// Identity derivation (design §2.1)
// ---------------------------------------------------------------------------

export interface M8WorldIdInput {
  readonly contentHash: string;
  readonly seed: string;
  readonly origin: M8Origin;
}

export function deriveM8WorldId(input: M8WorldIdInput): string {
  return deriveStableId('world', canonicalJson([
    M8_ENGINE_VERSION, M8_SCHEMA_VERSION, input.contentHash, input.seed, input.origin,
  ]));
}

export function deriveM8ControllerId(worldId: string, seed: string): string {
  return deriveStableId('player', `${M8_ENGINE_VERSION}|${worldId}|controller|${seed}`);
}

// ---------------------------------------------------------------------------
// I-17 .. I-22 state refiners (design §4.2)
// ---------------------------------------------------------------------------

type AddIssue = (path: (string | number)[], message: string) => void;

interface M8EventView {
  readonly eventFormatVersion?: number;
  readonly type: string;
  readonly sequence: number;
  readonly monthIndex: number;
  readonly budgetClass?: unknown;
  readonly commandExecutionId?: string | null;
  readonly payload?: Record<string, unknown>;
}

const M8_MONTH_ZERO_CLASSES: readonly M8BudgetClass[] = [
  'initialization', 'migration', 'public_command', 'sandbox', 'player_action',
];
const M8_STATE_KEYS = new Set<string>(Object.keys(m8WorldStateObjectSchema.shape));
// Frozen archive event format literals before the v8 marker (M0 events carry
// no eventFormatVersion; M1–M7 use 1..7). Explicit null/0/negative/future
// values are not legacy formats.
const M8_LEGACY_EVENT_FORMAT_VERSIONS: readonly number[] = [1, 2, 3, 4, 5, 6, 7];

function createAddIssue(context: z.RefinementCtx): AddIssue {
  return (path, message) => context.addIssue({ code: 'custom', path, message });
}

function eventView(event: unknown): M8EventView {
  return event as unknown as M8EventView;
}

/**
 * Narrow legacy unclassified allowance (I-20, architect ruling A): only
 * pre-marker events accepted by the frozen archive union without a
 * `budgetClass`. Marker and suffix events never qualify, and an explicit
 * `null`/unknown class is never treated as missing.
 */
function isUnclassifiedLegacyEvent(event: M8EventView, worldUpgradedSequence: number): boolean {
  if (event.sequence >= worldUpgradedSequence) return false;
  if (event.budgetClass !== undefined) return false;
  return event.eventFormatVersion === undefined
    || M8_LEGACY_EVENT_FORMAT_VERSIONS.includes(event.eventFormatVersion);
}

function startMonthOfOrigin(origin: string): number | null {
  if (origin === 'new') return 0;
  const match = /^historical:(60|120|180|240)$/u.exec(origin);
  return match === null ? null : Number(match[1]);
}

function refineM8Identity(state: M8WorldState, add: AddIssue): void {
  const expectedWorldId = deriveM8WorldId({
    contentHash: state.content.hash,
    seed: state.seed,
    origin: state.origin,
  });
  if (state.worldId !== expectedWorldId) {
    add(['worldId'], '[I-17] M8 world ID must derive from version, content, seed and origin');
  }
  const expectedControllerId = deriveM8ControllerId(state.worldId, state.seed);
  if (state.controllerId !== expectedControllerId) {
    add(['controllerId'], '[I-17] Controller ID must derive from M8 world ID and seed');
  }
  const startMonth = startMonthOfOrigin(state.origin);
  if (startMonth !== null && state.origin !== 'new' && state.clock.monthIndex < startMonth) {
    add(['clock', 'monthIndex'], `[I-17] origin ${state.origin} requires clock.monthIndex >= ${startMonth}`);
  }
}

function refineM8Boundary(state: M8WorldState, add: AddIssue): void {
  const markerSequence = state.worldUpgradedSequence;
  if (markerSequence < state.archiveFloorSequence || markerSequence > state.eventSequence) {
    add(['worldUpgradedSequence'], '[I-18] v8 world upgrade marker must lie inside the complete available archive');
  }
  let v8Markers = 0;
  state.events.forEach((raw, index) => {
    const event = eventView(raw);
    const format = event.eventFormatVersion;
    const isV8 = format === 8;
    if (isV8 && event.type === 'world_upgraded') v8Markers += 1;
    if (event.sequence < markerSequence && isV8) {
      add(['events', index], '[I-18] No v8 event may precede the world upgrade marker');
    }
    if (event.sequence > markerSequence && !isV8) {
      add(['events', index], '[I-18] Every event after the world upgrade marker must be v8');
    }
    if (event.sequence === markerSequence) {
      if (event.type !== 'world_upgraded' || !isV8) {
        add(['events', index], '[I-18] The world upgrade sequence must hold the v8 world_upgraded marker');
        return;
      }
      const payload = event.payload ?? {};
      if (payload.targetOrigin !== state.origin) {
        add(['events', index, 'payload', 'targetOrigin'], '[I-18] Upgrade marker origin must match the world origin');
      }
      if (payload.targetContentHash !== state.content.hash) {
        add(['events', index, 'payload', 'targetContentHash'], '[I-18] Upgrade marker content hash must match the manifest');
      }
    } else if (isV8 && event.type === 'world_upgraded') {
      add(['events', index], '[I-18] Only the pinned v8 world_upgraded marker may use v8 world_upgraded');
    }
    if (event.type === 'historical_start_selected' && !isV8) {
      add(['events', index], '[I-18] historical_start_selected must use the v8 event format');
    }
  });
  if (v8Markers > 1) {
    add(['worldUpgradedSequence'], '[I-18] Exactly one v8 world_upgraded marker is allowed');
  }
}

function refineM8Selection(state: M8WorldState, add: AddIssue): void {
  const characterIds = new Set(state.characters.map((character) => character.characterId as string));
  const startMonth = startMonthOfOrigin(state.origin);
  let selectionCount = 0;
  state.events.forEach((raw, index) => {
    const event = eventView(raw);
    if (event.type !== 'historical_start_selected') return;
    selectionCount += 1;
    if (startMonth === null) {
      add(['events', index], '[I-19] historical_start_selected is forbidden in migrated worlds');
      return;
    }
    if (event.monthIndex !== startMonth) {
      add(['events', index, 'monthIndex'], `[I-19] historical_start_selected must appear in start month ${startMonth}`);
    }
    const payload = event.payload ?? {};
    if (payload.prehistoryMonths !== startMonth) {
      add(['events', index, 'payload', 'prehistoryMonths'], `[I-19] prehistoryMonths must equal the start month ${startMonth}`);
    }
    if (event.monthIndex === startMonth) {
      if (state.clock.monthIndex === startMonth
        && payload.nextCharacterId !== state.politics.controlledCharacterId) {
        add(['events', index, 'payload', 'nextCharacterId'], '[I-19] nextCharacterId must equal politics.controlledCharacterId');
      }
      if (typeof payload.nextCharacterId !== 'string' || !characterIds.has(payload.nextCharacterId)) {
        add(['events', index, 'payload', 'nextCharacterId'], '[I-19] nextCharacterId must reference a known character');
      }
    }
    const previous = payload.previousCharacterId;
    if (previous !== null && (typeof previous !== 'string' || !characterIds.has(previous))) {
      add(['events', index, 'payload', 'previousCharacterId'], '[I-19] previousCharacterId must be null or reference a known character');
    }
  });
  if (selectionCount > 1) {
    add(['events'], '[I-19] A world may retain at most one historical_start_selected event');
  }
}

function refineM8BudgetsAndCounters(state: M8WorldState, add: AddIssue): void {
  const retainedCurrentMonth = state.events.filter((event) => event.monthIndex === state.clock.monthIndex);
  if (state.currentMonthEventCount !== retainedCurrentMonth.length) {
    add(['currentMonthEventCount'], '[I-20] currentMonthEventCount must equal the retained current-month event count');
  }
  if (state.currentMonthEventCount > (state.clock.monthIndex === 0 ? M8_MONTH_ZERO_ENVELOPE : M8_MONTH_EVENT_CAP)) {
    add(['currentMonthEventCount'], state.clock.monthIndex === 0
      ? `[I-20] Month 0 event count cannot exceed the ${M8_MONTH_ZERO_ENVELOPE} envelope`
      : `[I-20] currentMonthEventCount cannot exceed ${M8_MONTH_EVENT_CAP}`);
  }
  try {
    const unclassifiedByMonth = new Map<number, number>();
    const classifiedEvents: { readonly monthIndex: number; readonly budgetClass: M8BudgetClass }[] = [];
    state.events.forEach((raw) => {
      const event = eventView(raw);
      if (isUnclassifiedLegacyEvent(event, state.worldUpgradedSequence)) {
        unclassifiedByMonth.set(event.monthIndex, (unclassifiedByMonth.get(event.monthIndex) ?? 0) + 1);
        return;
      }
      classifiedEvents.push({ monthIndex: event.monthIndex, budgetClass: event.budgetClass as M8BudgetClass });
    });
    for (const [monthIndex, count] of unclassifiedByMonth) {
      if (count > M7_MAX_UNCLASSIFIED_LEGACY_EVENTS) {
        add(['events'], `[I-20] Month ${monthIndex} has ${count} unclassified legacy events; the cap is ${M7_MAX_UNCLASSIFIED_LEGACY_EVENTS}`);
      }
    }
    const counts = currentMonthBudgetCounts(classifiedEvents, state.clock.monthIndex);
    const sum = Object.values(counts).reduce((total, value) => total + value, 0);
    const unclassifiedCurrentMonth = unclassifiedByMonth.get(state.clock.monthIndex) ?? 0;
    if (sum + unclassifiedCurrentMonth !== retainedCurrentMonth.length) {
      add(['currentMonthEventCount'], '[I-20] currentMonthBudgetCounts must reconcile with the retained window');
    }
  } catch {
    add(['events'], '[I-20] Retained events contain an unknown M8 budget class');
  }

  const countsByMonth = new Map<number, Map<M8BudgetClass, number>>();
  const totalsByMonth = new Map<number, number>();
  let migrationTotal = 0;
  state.events.forEach((raw, index) => {
    const event = eventView(raw);
    const budgetClass = event.budgetClass;
    if (isUnclassifiedLegacyEvent(event, state.worldUpgradedSequence)) {
      // Unclassified legacy events bypass class counting but still occupy the
      // monthly total envelope (I-20, ruling A).
      totalsByMonth.set(event.monthIndex, (totalsByMonth.get(event.monthIndex) ?? 0) + 1);
      return;
    }
    if (typeof budgetClass !== 'string' || !(M8_EVENT_BUDGET_CLASSES as readonly string[]).includes(budgetClass)) {
      add(['events', index, 'budgetClass'], `[I-20] Unknown M8 budget class: ${String(budgetClass)}`);
      return;
    }
    if (budgetClass === 'migration') migrationTotal += 1;
    if (event.monthIndex === 0 && !M8_MONTH_ZERO_CLASSES.includes(budgetClass as M8BudgetClass)) {
      add(['events', index, 'budgetClass'], `[I-20] Month 0 cannot carry ${budgetClass} events`);
      return;
    }
    const monthCounts = countsByMonth.get(event.monthIndex) ?? new Map<M8BudgetClass, number>();
    countsByMonth.set(event.monthIndex, monthCounts);
    const count = (monthCounts.get(budgetClass as M8BudgetClass) ?? 0) + 1;
    monthCounts.set(budgetClass as M8BudgetClass, count);
    totalsByMonth.set(event.monthIndex, (totalsByMonth.get(event.monthIndex) ?? 0) + 1);
    const cap = budgetClass === 'public_command' && event.monthIndex === 0
      ? M8_PUBLIC_COMMAND_MONTH_ZERO_CAP
      : M8_MONTHLY_CLASS_CAPS[budgetClass as M8BudgetClass];
    if (count > cap) {
      add(['events', index], `[I-20] Month ${event.monthIndex} exceeds the ${budgetClass} cap ${cap}`);
    }
  });
  for (const [monthIndex, total] of totalsByMonth) {
    const envelope = monthIndex === 0 ? M8_MONTH_ZERO_ENVELOPE : M8_MONTH_EVENT_CAP;
    if (total > envelope) {
      add(['events'], `[I-20] Month ${monthIndex} exceeds its M8 event envelope ${envelope}`);
    }
  }
  if (migrationTotal > M8_MAX_MIGRATION_EVENTS) {
    add(['events'], `[I-20] Migration events exceed ${M8_MAX_MIGRATION_EVENTS}`);
  }

  state.events.forEach((raw, index) => {
    const event = eventView(raw);
    if (event.eventFormatVersion !== 8) return;
    if (!(M8_EVENT_TYPES as readonly string[]).includes(event.type)) return;
    const mapping = M8_EVENT_BUDGET_CLASSES_BY_TYPE[event.type as M8EventType];
    if (mapping === undefined || !mapping.includes(event.budgetClass as M8BudgetClass)) {
      add(['events', index, 'budgetClass'], `[I-20] Budget class ${String(event.budgetClass)} is not assigned to ${event.type}`);
    }
    if (event.type === 'historical_start_selected') {
      if (event.budgetClass !== 'public_command') {
        add(['events', index, 'budgetClass'], '[I-20] historical_start_selected must use public_command');
      }
      if (event.commandExecutionId === null || event.commandExecutionId === undefined) {
        add(['events', index, 'commandExecutionId'], '[I-20] historical_start_selected requires a command execution ID');
      }
    }
  });
}

function refineM8Shape(state: M8WorldState, add: AddIssue): void {
  if (state.characters.length > M8_MAX_CHARACTER_RECORDS) {
    add(['characters'], `[I-21] M8 keeps the D32 ${M8_MAX_CHARACTER_RECORDS} character-record cap`);
  }
  const living = state.characters.filter((character) => character.status === 'living').length;
  if (living > M8_MAX_LIVING_CHARACTERS) {
    add(['characters'], `[I-21] M8 keeps the D32 ${M8_MAX_LIVING_CHARACTERS} living-character cap`);
  }
}

function refineM8Migration(state: M8WorldState, add: AddIssue): void {
  if (!state.origin.startsWith('migrated:')) return;
  const suffix = state.origin.slice('migrated:'.length);
  const marker = state.events.find((raw) => {
    const event = eventView(raw);
    return event.eventFormatVersion === 8 && event.type === 'world_upgraded'
      && event.sequence === state.worldUpgradedSequence;
  });
  if (marker !== undefined) {
    const payload = eventView(marker).payload ?? {};
    if (payload.migrationId !== suffix) {
      add(['events'], '[I-22] Migrated origin must embed the v8 marker migration ID');
    }
    if (payload.targetOrigin !== state.origin) {
      add(['events'], '[I-22] Migrated marker target origin must match the world origin');
    }
    if (payload.sourceEngineVersion !== '0.9.0' || payload.sourceSchemaVersion !== 9) {
      add(['events'], '[I-22] M8 migration source must be M7 engine 0.9.0 / schema 9');
    }
  }
  if (state.events.some((raw) => eventView(raw).type === 'historical_start_selected')) {
    add(['events'], '[I-22] Migrated worlds cannot contain historical_start_selected');
  }
}

// ---------------------------------------------------------------------------
// Public schema factory, hashing and invariant helpers
// ---------------------------------------------------------------------------

/**
 * Builds the strict schema-10 M8 world validator (design §4.1, §4.2).
 *
 * It reuses the frozen exported reference refinements (`refineWorldStateReferences`
 * and `refineM3*`), keeps the frozen `m7SupernaturalSchema` slice validator
 * unchanged (I-21), and adds the M8 refiners I-17..I-22:
 *   I-17 identity/origin, I-18 format-8 marker boundary, I-19 historical
 *   selection window, I-20 budgets/counters, I-21 state shape + D32 caps,
 *   I-22 migration marker fidelity.
 *
 * Schema-10 state carries no branch/snapshot/Legends fields; unknown top-level
 * keys are rejected with an explicit `[I-21]` issue before the strict parse.
 *
 * NOTE (I-19 ordering): D42 and §5.2 allow `select_start_character` whenever
 * the start month retains no selection event; the state validator therefore
 * does not forbid another public-command event earlier in the start month.
 */
export function createM8WorldStateSchema() {
  return z.preprocess((input, context) => {
    if (input !== null && typeof input === 'object' && !Array.isArray(input)) {
      for (const key of Object.keys(input as Record<string, unknown>)) {
        if (!M8_STATE_KEYS.has(key)) {
          context.addIssue({
            code: 'custom',
            path: [key],
            message: `[I-21] Unknown M8 state key: ${key}`,
          });
        }
      }
      const events = (input as { readonly events?: unknown }).events;
      if (Array.isArray(events)) {
        events.forEach((raw, index) => {
          const event = eventView(raw);
          if (event.type === 'historical_start_selected' && event.eventFormatVersion !== 8) {
            context.addIssue({
              code: 'custom',
              path: ['events', index],
              message: '[I-18] historical_start_selected must use the v8 event format',
            });
          }
          if (event.eventFormatVersion === 8
            && (typeof event.budgetClass !== 'string'
              || !(M8_EVENT_BUDGET_CLASSES as readonly string[]).includes(event.budgetClass))) {
            context.addIssue({
              code: 'custom',
              path: ['events', index, 'budgetClass'],
              message: `[I-20] Unknown M8 budget class: ${String(event.budgetClass)}`,
            });
          }
        });
      }
    }
    return input;
  }, m8WorldStateObjectSchema.superRefine((state, context) => {
    const add = createAddIssue(context);
    refineM8Identity(state, add);
    refineWorldStateReferences(state, context);
    refineM3ParentageReferences(state, context);
    refineM3InheritedHistory(state, context);
    refineM3GoalActivityReferences(state, context);
    refineM3PoliticsReferences(state, context, {
      officeProvinceById: new Map(Object.entries(M5_OFFICE_PROVINCE_BY_ID)),
    });
    refineM8Boundary(state, add);
    refineM8Selection(state, add);
    refineM8BudgetsAndCounters(state, add);
    refineM8Shape(state, add);
    refineM8Migration(state, add);
  }));
}

const M8_WORLD_STATE_SCHEMA = createM8WorldStateSchema();

export function hashM8WorldState(state: M8WorldState): string {
  return hashCanonical(state);
}

export function checkM8WorldInvariants(state: M8WorldState): string[] {
  const parsed = M8_WORLD_STATE_SCHEMA.safeParse(state);
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
}
