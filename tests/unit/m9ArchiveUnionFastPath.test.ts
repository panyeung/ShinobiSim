import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { z } from 'zod';

import { createM9ContentRegistry } from '../../src/simulation/core/m9Content';
import {
  M8_CONTENT_PACK_VERSION,
  M8_ENGINE_VERSION,
  M8_SCHEMA_VERSION,
  m8ArchiveEventSchema,
} from '../../src/simulation/core/m8Types';
import {
  advanceM9Month,
  validateM9WorldState,
  type M9ArchiveBudgetContext,
} from '../../src/simulation/core/m9Engine';
import {
  checkM9WorldInvariants,
  createM9WorldStateSchema,
  hashM9WorldState,
} from '../../src/simulation/core/m9State';
import {
  M9_CONTENT_PACK_VERSION,
  M9_ENGINE_VERSION,
  M9_EVENT_FORMAT_VERSION,
  M9_SCHEMA_VERSION,
  m9ArchiveEventSchema,
  m9EmittedEventSchema,
  ruleFiredEventSchema,
  type M9ArchiveEvent,
  type M9WorldState,
} from '../../src/simulation/core/m9Types';
import {
  legendsEntryQuery,
  legendsListQuery,
  legendsOverviewQuery,
} from '../../src/simulation/core/m9Queries';
import {
  createM9ScenarioWorld,
  createM9World,
} from '../../src/simulation/core/m9WorldCreation';
import { compareStableIds, formatSequenceId } from '../../src/simulation/core/ids';
import type { ContentPack } from '../../src/simulation/core/registry';
import {
  runM9RuleStage,
  type M9RuleEventPush,
  type M9RuleFiredEventDraft,
  type M9RuleStageResult,
} from '../../src/simulation/rules/monthly';
import type { M9RuleCharacterView } from '../../src/simulation/rules/evaluate';
import type { M9RuleDefinition } from '../../src/simulation/rules/types';

// ---------------------------------------------------------------------------
// Fixed regression seeds (reproducible across runs)
// ---------------------------------------------------------------------------
const FAST_PATH_SEED = 20261225;
const FALLBACK_SEED = 20261226;
const DIFFERENTIAL_SEED = 20261227;
const OUTER_CONTEXT_SEED = 20261228;
const SEMANTIC_SEED = 20261229;

const BASE_REGISTRY = createM9ContentRegistry();
const SCHEMA = createM9WorldStateSchema();

// ---------------------------------------------------------------------------
// Fixed differential oracle: the exact pre-P1 production composition. It is
// reconstructed from the two frozen schemas and never derived from the result.
// ---------------------------------------------------------------------------
const OLD_UNION_ORACLE = z.union([m8ArchiveEventSchema, m9EmittedEventSchema]);

// ---------------------------------------------------------------------------
// Test-side observation of the production dispatch boundary (no production
// test API). `lowerArchiveCalls` counts invocations of the lower/archive
// branch (`m8ArchiveEventSchema`) — the boundary of the original union. The
// helper's own failed `emitted` attempt is tracked separately and never
// conflated with fallback.
// ---------------------------------------------------------------------------
interface InternalZodSchema {
  readonly _zod: { run: (this: unknown, ...args: unknown[]) => unknown };
}

let lowerArchiveCalls = 0;
let emittedCalls = 0;
let restoreLower: (() => void) | undefined;
let restoreEmitted: (() => void) | undefined;

function instrumentRun(schema: unknown, onCall: () => void): () => void {
  const internal = (schema as InternalZodSchema)._zod;
  const original = internal.run;
  internal.run = function counted(this: unknown, ...args: unknown[]): unknown {
    onCall();
    return original.apply(this, args);
  };
  return () => { internal.run = original; };
}

function resetDispatchCounters(): void {
  lowerArchiveCalls = 0;
  emittedCalls = 0;
}

beforeAll(() => {
  restoreLower = instrumentRun(m8ArchiveEventSchema, () => { lowerArchiveCalls += 1; });
  restoreEmitted = instrumentRun(m9EmittedEventSchema, () => { emittedCalls += 1; });
});

afterAll(() => {
  restoreEmitted?.();
  restoreLower?.();
});

// ---------------------------------------------------------------------------
// Input immutability snapshots + parse comparison helpers
// ---------------------------------------------------------------------------
type DescriptorMap = Record<PropertyKey, PropertyDescriptor>;

function snapshotInput(value: unknown, seen: WeakSet<object> = new WeakSet()): unknown {
  if (typeof value !== 'object' || value === null) return value;
  if (seen.has(value)) return { cycle: true };
  seen.add(value);
  const prototype = Object.getPrototypeOf(value);
  const prototypeKind = prototype === null
    ? 'null'
    : prototype === Object.prototype
      ? 'Object'
      : prototype === Array.prototype
        ? 'Array'
        : 'Other';
  const descriptors = Object.getOwnPropertyDescriptors(value as object) as unknown as DescriptorMap;
  const keys = Reflect.ownKeys(value as object).map((key) => String(key)).sort();
  return {
    prototype: prototypeKind,
    properties: keys.map((key) => {
      const descriptor = descriptors[key]!;
      const base = { key, enumerable: descriptor.enumerable, configurable: descriptor.configurable };
      if (descriptor.get !== undefined || descriptor.set !== undefined) {
        return { ...base, accessor: true };
      }
      return { ...base, writable: descriptor.writable, value: snapshotInput(descriptor.value, seen) };
    }),
  };
}

function expectSameParse(
  actual: z.ZodType<unknown>,
  oracle: z.ZodType<unknown>,
  input: unknown,
  label: string,
): boolean {
  const before = snapshotInput(input);
  const actualResult = actual.safeParse(input);
  expect(snapshotInput(input), `${label}: input unchanged after production parse`).toEqual(before);
  const oracleResult = oracle.safeParse(input);
  expect(snapshotInput(input), `${label}: input unchanged after oracle parse`).toEqual(before);
  expect(actualResult.success, `${label}: success`).toBe(oracleResult.success);
  if (actualResult.success && oracleResult.success) {
    expect(actualResult.data, `${label}: data`).toEqual(oracleResult.data);
    expect(JSON.stringify(actualResult.data), `${label}: data JSON order`).toBe(JSON.stringify(oracleResult.data));
  } else if (!actualResult.success && !oracleResult.success) {
    expect(actualResult.error.issues, `${label}: failure issues`).toEqual(oracleResult.error.issues);
    expect(JSON.stringify(actualResult.error.issues), `${label}: failure issues JSON order`)
      .toBe(JSON.stringify(oracleResult.error.issues));
  }
  return actualResult.success;
}

function nestedArchiveProbe(schema: z.ZodType<unknown>): z.ZodType<unknown> {
  return z.object({ events: z.array(schema) }).superRefine((value, ctx) => {
    for (const [index, raw] of value.events.entries()) {
      const event = raw as Record<string, unknown> | null | undefined;
      const view = event !== null && typeof event === 'object'
        ? `v=${String(event.eventFormatVersion)} seq=${String(event.sequence)} id=${String(event.id)} type=${String(event.type)} month=${String(event.monthIndex)} payload=${JSON.stringify(event.payload)}`
        : `value=${String(raw)}`;
      ctx.addIssue({ code: 'custom', path: ['events', index, 'probe'], message: view });
    }
  });
}

function issueText(issues: readonly unknown[], prefix = ''): string {
  const parts: string[] = [];
  for (const raw of issues) {
    const issue = raw as {
      path?: (string | number)[];
      message?: string;
      code?: string;
      errors?: unknown[][];
    };
    const path = [prefix, ...(issue.path ?? []).map(String)].filter(Boolean).join('.');
    if (issue.code === 'invalid_union' && Array.isArray(issue.errors)) {
      for (const branch of issue.errors) parts.push(issueText(branch ?? [], path));
    } else if (issue.message) {
      parts.push(`${path}: ${issue.message}`);
    }
  }
  return parts.filter(Boolean).join(' | ');
}

function schemaIssueText(schema: z.ZodType<unknown>, input: unknown): string {
  const parsed = schema.safeParse(input);
  return parsed.success ? '' : issueText(parsed.error.issues);
}

// ---------------------------------------------------------------------------
// Valid legacy fixture events (copied from the frozen contract/portable tests)
// ---------------------------------------------------------------------------
type EventRecord = Record<string, unknown>;

const LEGACY_UNVERSIONED_EVENT: EventRecord = {
  id: 'evt_000001',
  monthIndex: 0,
  sequence: 1,
  type: 'month_advanced',
  payload: { year: 1, month: 1, pulse: 0 },
};

// Real v4 event copied from tests/fixtures/m4-portable-archive.json.
const FORMAT_4_EVENT: EventRecord = {
  eventFormatVersion: 4,
  id: 'evt_00000g',
  monthIndex: 1,
  sequence: 16,
  participants: [{ kind: 'character', id: 'character_36673c2a9279' }],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'inherited_pipeline',
  commandExecutionId: 'cmd_83c2a6e9127b',
  type: 'activity_started',
  payload: {
    characterId: 'character_36673c2a9279',
    goalId: 'goal_be29c63ad870',
    activityId: 'activity_44095e94dc5a',
    kind: 'train',
    targetId: 'genjutsu',
  },
};

const M6_BRIDGE_SAMPLE: EventRecord = {
  eventFormatVersion: 6,
  id: 'evt_00033y',
  monthIndex: 25,
  sequence: 4030,
  participants: [{ kind: 'character', id: 'character_0318b080da44' }],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'inherited_pipeline',
  commandExecutionId: 'cmd_85a60a3a6dc5',
  type: 'activity_started',
  payload: {
    characterId: 'character_0318b080da44',
    goalId: 'goal_cbd1b2c09c99',
    activityId: 'activity_6f9bc2520904',
    kind: 'train',
    targetId: 'ninjutsu',
  },
};

const M7_BRIDGE_SAMPLE: EventRecord = {
  eventFormatVersion: 7,
  id: 'evt_000344',
  monthIndex: 24,
  sequence: 4036,
  participants: [{ kind: 'character', id: 'character_1cc685c8488b' }],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'inherited_pipeline',
  commandExecutionId: 'cmd_63672b391d88',
  type: 'activity_completed',
  payload: {
    characterId: 'character_1cc685c8488b',
    activityId: 'activity_3eedf758d7c9',
    goalId: 'goal_54bce7cfcf8b',
    outcome: 'completed',
  },
};

const M8_WORLD_UPGRADED_V8: EventRecord = {
  eventFormatVersion: 8,
  id: 'evt_000001',
  monthIndex: 0,
  sequence: 1,
  participants: [],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'migration',
  commandExecutionId: null,
  type: 'world_upgraded',
  payload: {
    sourceWorldId: 'world_aaaaaaaaaaaa',
    sourceEngineVersion: '0.9.0',
    sourceSchemaVersion: 9,
    sourceArchiveFloorSequence: 1,
    sourceLegacyEventsUnavailable: 0,
    sourceHistoryDigest: 'e'.repeat(64),
    targetEngineVersion: M8_ENGINE_VERSION,
    targetSchemaVersion: M8_SCHEMA_VERSION,
    targetOrigin: 'new',
    targetContentVersion: M8_CONTENT_PACK_VERSION,
    targetContentHash: `sha256:${'b'.repeat(64)}`,
    migrationId: 'f'.repeat(64),
  },
};

const M8_HISTORICAL_START_SELECTED_V8: EventRecord = {
  eventFormatVersion: 8,
  id: 'evt_000042',
  monthIndex: 60,
  sequence: 42,
  participants: [{ kind: 'character', id: 'character_0001' }],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'public_command',
  commandExecutionId: 'cmd_select_001',
  type: 'historical_start_selected',
  payload: {
    previousCharacterId: null,
    nextCharacterId: 'character_0001',
    prehistoryMonths: 60,
  },
};

// Real v8 bridge event copied from tests/fixtures/m8-portable-archive.json.
const M8_BRIDGE_SAMPLE_V8: EventRecord = {
  eventFormatVersion: 8,
  id: 'evt_00035f',
  monthIndex: 24,
  sequence: 4083,
  participants: [{ kind: 'character', id: 'character_26ecba19ae33' }],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'inherited_pipeline',
  commandExecutionId: 'cmd_f5bcc9aa941c',
  type: 'activity_started',
  payload: {
    characterId: 'character_26ecba19ae33',
    goalId: 'goal_52707010aaee',
    activityId: 'activity_afa52c0721a4',
    kind: 'train',
    targetId: 'ninjutsu',
  },
};

const LEGACY_VALID_SAMPLES: readonly EventRecord[] = [
  LEGACY_UNVERSIONED_EVENT,
  FORMAT_4_EVENT,
  M6_BRIDGE_SAMPLE,
  M7_BRIDGE_SAMPLE,
  M8_WORLD_UPGRADED_V8,
  M8_HISTORICAL_START_SELECTED_V8,
  M8_BRIDGE_SAMPLE_V8,
];

// ---------------------------------------------------------------------------
// Fixed valid v9 samples (used as fast-check examples and regression fixtures)
// ---------------------------------------------------------------------------
const V9_WORLD_UPGRADED_FIXED: EventRecord = {
  eventFormatVersion: M9_EVENT_FORMAT_VERSION,
  id: 'evt_000001',
  monthIndex: 0,
  sequence: 1,
  participants: [],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'migration',
  commandExecutionId: null,
  type: 'world_upgraded',
  payload: {
    sourceWorldId: 'world_aaaaaaaaaaaa',
    sourceEngineVersion: '0.10.0',
    sourceSchemaVersion: 10,
    sourceArchiveFloorSequence: 1,
    sourceLegacyEventsUnavailable: 0,
    sourceHistoryDigest: 'a'.repeat(64),
    targetEngineVersion: M9_ENGINE_VERSION,
    targetSchemaVersion: M9_SCHEMA_VERSION,
    targetOrigin: 'new',
    targetContentVersion: M9_CONTENT_PACK_VERSION,
    targetContentHash: `sha256:${'b'.repeat(64)}`,
    migrationId: 'c'.repeat(64),
  },
};

const V9_RULE_FIRED_FIXED: EventRecord = {
  eventFormatVersion: M9_EVENT_FORMAT_VERSION,
  id: 'evt_000091',
  monthIndex: 1,
  sequence: 91,
  participants: [{ kind: 'character', id: 'character_0001' }],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'rule_monthly',
  commandExecutionId: 'cmd_fast_0001',
  type: 'rule_fired',
  payload: {
    ruleId: 'm9-fastmod:rule-monthly',
    characterId: 'character_0001',
    choiceId: 'act',
    scoreBP: 5_000,
    tie: false,
    outcomes: {
      traitsAdded: ['m9-fastmod:trait-a'],
      traitsRemoved: [],
      meterChanges: [{ meterId: 'm9-fastmod:meter-a', before: 3, after: 2 }],
    },
  },
};

const V9_RETAG_HISTORICAL_FIXED: EventRecord = {
  eventFormatVersion: M9_EVENT_FORMAT_VERSION,
  id: 'evt_000092',
  monthIndex: 1,
  sequence: 92,
  participants: [{ kind: 'character', id: 'character_0001' }],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'public_command',
  commandExecutionId: 'cmd_select_001',
  type: 'historical_start_selected',
  payload: { previousCharacterId: null, nextCharacterId: 'character_0001', prehistoryMonths: 0 },
};

const V9_RETAG_MONTH_ADVANCED_FIXED: EventRecord = {
  eventFormatVersion: M9_EVENT_FORMAT_VERSION,
  id: 'evt_000093',
  monthIndex: 1,
  sequence: 93,
  participants: [],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'inherited_pipeline',
  commandExecutionId: 'cmd_advance_001',
  type: 'month_advanced',
  payload: { year: 1, month: 2, pulse: 8685 },
};

const V9_RETAG_ACTIVITY_FIXED: EventRecord = {
  ...M8_BRIDGE_SAMPLE_V8,
  eventFormatVersion: M9_EVENT_FORMAT_VERSION,
  id: 'evt_000094',
  sequence: 94,
  commandExecutionId: 'cmd_fast_0002',
};

const FIXED_V9_SAMPLES: readonly EventRecord[] = [
  V9_WORLD_UPGRADED_FIXED,
  V9_RULE_FIRED_FIXED,
  V9_RETAG_HISTORICAL_FIXED,
  V9_RETAG_MONTH_ADVANCED_FIXED,
  V9_RETAG_ACTIVITY_FIXED,
];

// ---------------------------------------------------------------------------
// fast-check generators for valid plain v9 events across all three emitted
// pipelines: dedicated world_upgraded, dedicated rule_fired, and retagged
// frozen legacy pipeline events.
// ---------------------------------------------------------------------------
const SHA_HEX_POOL = ['a'.repeat(64), '0123456789abcdef'.repeat(4), 'f'.repeat(64)] as const;
const SHA_HASH_POOL = SHA_HEX_POOL.map((hex) => `sha256:${hex}`);
const WORLD_ID_SUFFIX_POOL = ['aaaaaaaaaaaa', '0123456789ab', 'ffffffffffff'] as const;
const ORIGIN_POOL = ['new', 'historical:60', `migrated:${'a'.repeat(64)}`] as const;
const SEQ_ARB = fc.integer({ min: 1, max: 999_999 });
const MONTH_INDEX_ARB = fc.integer({ min: 0, max: 12_000 });
const CHAR_ID_ARB = fc.integer({ min: 1, max: 9_999 }).map((n) => `character_${String(n).padStart(4, '0')}`);

const v9WorldUpgradedArb: fc.Arbitrary<EventRecord> = fc.record({
  sequence: SEQ_ARB,
  monthIndex: MONTH_INDEX_ARB,
  floor: fc.integer({ min: 1, max: 10_000 }),
  sourceWorldSuffix: fc.constantFrom(...WORLD_ID_SUFFIX_POOL),
  digest: fc.constantFrom(...SHA_HEX_POOL),
  migrationId: fc.constantFrom(...SHA_HEX_POOL),
  targetContentHash: fc.constantFrom(...SHA_HASH_POOL),
  targetOrigin: fc.constantFrom(...ORIGIN_POOL),
}).map(({ sequence, monthIndex, floor, sourceWorldSuffix, digest, migrationId, targetContentHash, targetOrigin }) => ({
  eventFormatVersion: M9_EVENT_FORMAT_VERSION,
  id: formatSequenceId('evt', sequence),
  monthIndex,
  sequence,
  participants: [],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'migration',
  commandExecutionId: null,
  type: 'world_upgraded',
  payload: {
    sourceWorldId: `world_${sourceWorldSuffix}`,
    sourceEngineVersion: '0.10.0',
    sourceSchemaVersion: 10,
    sourceArchiveFloorSequence: floor,
    sourceLegacyEventsUnavailable: floor - 1,
    sourceHistoryDigest: digest,
    targetEngineVersion: M9_ENGINE_VERSION,
    targetSchemaVersion: M9_SCHEMA_VERSION,
    targetOrigin,
    targetContentVersion: M9_CONTENT_PACK_VERSION,
    targetContentHash,
    migrationId,
  },
}));

const TRAITS_ADDED_POOL = [
  [],
  ['m9-fastmod:trait-a'],
  ['m9-fastmod:trait-a', 'm9-fastmod:trait-b'],
] as const;
const TRAITS_REMOVED_POOL = [
  [],
  ['m9-fastmod:trait-a'],
  ['m9-fastmod:trait-a', 'm9-fastmod:trait-b'],
] as const;
const METER_CHANGES_POOL = [
  [],
  [{ meterId: 'm9-fastmod:meter-a', before: 0, after: 1 }],
  [
    { meterId: 'm9-fastmod:meter-a', before: 0, after: 1 },
    { meterId: 'm9-fastmod:meter-b', before: 5, after: 4 },
  ],
] as const;

const v9RuleFiredArb: fc.Arbitrary<EventRecord> = fc.record({
  sequence: SEQ_ARB,
  monthIndex: MONTH_INDEX_ARB,
  characterId: CHAR_ID_ARB,
  ruleId: fc.integer({ min: 1, max: 99 }).map((n) => `m9-fastmod:rule-${n}`),
  choiceId: fc.constantFrom('act', 'defer', 'go'),
  scoreBP: fc.integer({ min: 0, max: 10_000 }),
  tie: fc.boolean(),
  traitsAdded: fc.constantFrom(...TRAITS_ADDED_POOL),
  traitsRemoved: fc.constantFrom(...TRAITS_REMOVED_POOL),
  meterChanges: fc.constantFrom(...METER_CHANGES_POOL),
  commandSuffix: fc.integer({ min: 1, max: 9_999 }),
}).map(({
  sequence, monthIndex, characterId, ruleId, choiceId, scoreBP, tie,
  traitsAdded, traitsRemoved, meterChanges, commandSuffix,
}) => ({
  eventFormatVersion: M9_EVENT_FORMAT_VERSION,
  id: formatSequenceId('evt', sequence),
  monthIndex,
  sequence,
  participants: [{ kind: 'character', id: characterId }],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'rule_monthly',
  commandExecutionId: `cmd_fast_${String(commandSuffix).padStart(4, '0')}`,
  type: 'rule_fired',
  payload: {
    ruleId,
    characterId,
    choiceId,
    scoreBP,
    tie,
    outcomes: {
      traitsAdded: structuredClone([...traitsAdded]),
      traitsRemoved: structuredClone([...traitsRemoved]),
      meterChanges: structuredClone([...meterChanges]),
    },
  },
}));

const v9RetagHistoricalArb: fc.Arbitrary<EventRecord> = fc.record({
  sequence: SEQ_ARB,
  monthIndex: MONTH_INDEX_ARB,
  characterId: CHAR_ID_ARB,
  commandSuffix: fc.integer({ min: 1, max: 9_999 }),
  prehistoryMonths: fc.constantFrom(0, 60, 120, 180, 240),
}).map(({ sequence, monthIndex, characterId, commandSuffix, prehistoryMonths }) => ({
  eventFormatVersion: M9_EVENT_FORMAT_VERSION,
  id: formatSequenceId('evt', sequence),
  monthIndex,
  sequence,
  participants: [{ kind: 'character', id: characterId }],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'public_command',
  commandExecutionId: `cmd_sel_${String(commandSuffix).padStart(4, '0')}`,
  type: 'historical_start_selected',
  payload: { previousCharacterId: null, nextCharacterId: characterId, prehistoryMonths },
}));

const v9RetagMonthAdvancedArb: fc.Arbitrary<EventRecord> = fc.record({
  sequence: SEQ_ARB,
  monthIndex: MONTH_INDEX_ARB,
  year: fc.integer({ min: 1, max: 100 }),
  month: fc.integer({ min: 1, max: 12 }),
  pulse: fc.integer({ min: 0, max: 9_999 }),
  commandSuffix: fc.integer({ min: 1, max: 9_999 }),
}).map(({ sequence, monthIndex, year, month, pulse, commandSuffix }) => ({
  eventFormatVersion: M9_EVENT_FORMAT_VERSION,
  id: formatSequenceId('evt', sequence),
  monthIndex,
  sequence,
  participants: [],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'inherited_pipeline',
  commandExecutionId: `cmd_adv_${String(commandSuffix).padStart(4, '0')}`,
  type: 'month_advanced',
  payload: { year, month, pulse },
}));

const v9RetagActivityArb: fc.Arbitrary<EventRecord> = fc.record({
  sequence: SEQ_ARB,
  monthIndex: MONTH_INDEX_ARB,
  characterId: CHAR_ID_ARB,
  commandSuffix: fc.integer({ min: 1, max: 9_999 }),
  kind: fc.constantFrom<'train' | 'travel'>('train', 'travel'),
}).map(({ sequence, monthIndex, characterId, commandSuffix, kind }) => ({
  eventFormatVersion: M9_EVENT_FORMAT_VERSION,
  id: formatSequenceId('evt', sequence),
  monthIndex,
  sequence,
  participants: [{ kind: 'character', id: characterId }],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'inherited_pipeline',
  commandExecutionId: `cmd_act_${String(commandSuffix).padStart(4, '0')}`,
  type: 'activity_started',
  payload: {
    characterId,
    goalId: 'goal_52707010aaee',
    activityId: 'activity_afa52c0721a4',
    kind,
    targetId: kind === 'train' ? 'ninjutsu' : 'shinobi-m1:location-river-crossing',
  },
}));

const v9RetagArb: fc.Arbitrary<EventRecord> = fc.oneof(
  { arbitrary: v9RetagHistoricalArb, weight: 1 },
  { arbitrary: v9RetagMonthAdvancedArb, weight: 2 },
  { arbitrary: v9RetagActivityArb, weight: 1 },
);

const v9ValidArbitrary: fc.Arbitrary<EventRecord> = fc.oneof(
  { arbitrary: v9WorldUpgradedArb, weight: 1 },
  { arbitrary: v9RuleFiredArb, weight: 2 },
  { arbitrary: v9RetagArb, weight: 3 },
);

// ---------------------------------------------------------------------------
// Differential candidate generators: valid v9/legacy, mutations, malformed
// versions/types/fields, general JSON, and special object shapes.
// ---------------------------------------------------------------------------
function isPlainEvent(value: unknown): value is EventRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function applyMutations(sample: EventRecord, ops: readonly MutationOp[]): unknown {
  const current: unknown = structuredClone(sample);
  for (const op of ops) {
    if (!isPlainEvent(current)) continue;
    switch (op.kind) {
      case 'set-version':
        if (op.value === undefined) delete current.eventFormatVersion;
        else current.eventFormatVersion = op.value;
        break;
      case 'delete-key':
        delete current[op.key];
        break;
      case 'extra-key':
      case 'set-field':
        current[op.key] = op.value;
        break;
      case 'payload-delete':
      case 'payload-extra':
      case 'payload-set': {
        if (!isPlainEvent(current.payload)) break;
        if (op.kind === 'payload-extra' || op.kind === 'payload-set') {
          current.payload[op.key] = op.value;
        } else {
          const target = op.key === '*' ? Object.keys(current.payload)[0] : op.key;
          if (target !== undefined) delete current.payload[target];
        }
        break;
      }
    }
  }
  return current;
}

type MutationOp =
  | { kind: 'set-version'; value: unknown }
  | { kind: 'delete-key'; key: string }
  | { kind: 'extra-key'; key: string; value: unknown }
  | { kind: 'set-field'; key: string; value: unknown }
  | { kind: 'payload-delete'; key: string }
  | { kind: 'payload-extra'; key: string; value: unknown }
  | { kind: 'payload-set'; key: string; value: unknown };

const VERSION_VALUE_POOL: readonly unknown[] = [
  undefined, null, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 99, -1, 5.5, Number.NaN,
  '5', '8', '9', 'event', true, false, {}, [], [9],
];

const MUTATION_KEYS = [
  'eventFormatVersion', 'id', 'monthIndex', 'sequence', 'participants', 'causalRefs',
  'visibility', 'budgetClass', 'commandExecutionId', 'type', 'payload', 'unexpected',
] as const;

const PAYLOAD_KEYS = [
  '*', 'characterId', 'ruleId', 'choiceId', 'scoreBP', 'tie', 'outcomes',
  'year', 'month', 'pulse', 'nextCharacterId', 'prehistoryMonths',
  'goalId', 'activityId', 'kind', 'targetId',
] as const;

const mutationOpArb: fc.Arbitrary<MutationOp> = fc.oneof(
  fc.record({
    kind: fc.constant('set-version' as const),
    value: fc.constantFrom(...VERSION_VALUE_POOL),
  }),
  fc.record({
    kind: fc.constant('delete-key' as const),
    key: fc.constantFrom(...MUTATION_KEYS),
  }),
  fc.record({
    kind: fc.constant('extra-key' as const),
    key: fc.string({ minLength: 1, maxLength: 10 }),
    value: fc.oneof(fc.jsonValue({ maxDepth: 2 }), fc.constantFrom(...VERSION_VALUE_POOL)),
  }),
  fc.record({
    kind: fc.constant('set-field' as const),
    key: fc.constantFrom(...MUTATION_KEYS),
    value: fc.oneof(fc.jsonValue({ maxDepth: 2 }), fc.constantFrom(...VERSION_VALUE_POOL)),
  }),
  fc.record({
    kind: fc.constant('payload-extra' as const),
    key: fc.constantFrom(...PAYLOAD_KEYS),
    value: fc.jsonValue({ maxDepth: 2 }),
  }),
  fc.record({
    kind: fc.constant('payload-delete' as const),
    key: fc.constantFrom(...PAYLOAD_KEYS),
  }),
  fc.record({
    kind: fc.constant('payload-set' as const),
    key: fc.constantFrom(...PAYLOAD_KEYS),
    value: fc.jsonValue({ maxDepth: 2 }),
  }),
);

const VALID_BASE_POOL: readonly EventRecord[] = [...FIXED_V9_SAMPLES, ...LEGACY_VALID_SAMPLES];

class StableEventClass {
  describe(): string {
    return 'stable event class instance';
  }
}

function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.freeze(value);
    for (const entry of Object.values(value as Record<string, unknown>)) deepFreeze(entry);
  }
  return value;
}

type SpecialWrapper =
  | 'null-prototype'
  | 'class-instance'
  | 'frozen'
  | 'getter-version'
  | 'non-enumerable-version';

function wrapSpecial(sample: EventRecord, wrapper: SpecialWrapper): unknown {
  const cloned = structuredClone(sample);
  if (wrapper === 'null-prototype') {
    return Object.assign(Object.create(null) as EventRecord, cloned);
  }
  if (wrapper === 'class-instance') {
    return Object.assign(new StableEventClass() as unknown as EventRecord, cloned);
  }
  if (wrapper === 'frozen') {
    return deepFreeze(cloned);
  }
  if (wrapper === 'non-enumerable-version') {
    const version = cloned.eventFormatVersion;
    if (version === undefined) return cloned;
    delete cloned.eventFormatVersion;
    Object.defineProperty(cloned, 'eventFormatVersion', {
      value: version, enumerable: false, configurable: true, writable: true,
    });
    return cloned;
  }
  const version = cloned.eventFormatVersion;
  delete cloned.eventFormatVersion;
  Object.defineProperty(cloned, 'eventFormatVersion', {
    enumerable: true,
    configurable: true,
    get: () => version,
  });
  return cloned;
}

const SPECIAL_WRAPPERS: readonly SpecialWrapper[] = [
  'null-prototype', 'class-instance', 'frozen', 'getter-version', 'non-enumerable-version',
];

interface DifferentialCase {
  readonly kind: 'v9-valid' | 'legacy-valid' | 'mutated' | 'special' | 'json';
  readonly input: unknown;
}

const differentialCaseArb: fc.Arbitrary<DifferentialCase> = fc.oneof(
  { arbitrary: v9ValidArbitrary.map((input) => ({ kind: 'v9-valid' as const, input })), weight: 3 },
  {
    arbitrary: fc.constantFrom(...LEGACY_VALID_SAMPLES)
      .map((input) => ({ kind: 'legacy-valid' as const, input: structuredClone(input) })),
    weight: 2,
  },
  {
    arbitrary: fc.tuple(
      fc.constantFrom(...VALID_BASE_POOL),
      fc.array(mutationOpArb, { maxLength: 3 }),
    ).map(([sample, ops]) => ({ kind: 'mutated' as const, input: applyMutations(sample, ops) })),
    weight: 3,
  },
  {
    arbitrary: fc.tuple(
      fc.constantFrom(...FIXED_V9_SAMPLES),
      fc.constantFrom(...SPECIAL_WRAPPERS),
    ).map(([sample, wrapper]) => ({ kind: 'special' as const, input: wrapSpecial(sample, wrapper) })),
    weight: 3,
  },
  {
    arbitrary: fc.jsonValue({ maxDepth: 4 }).map((input) => ({ kind: 'json' as const, input })),
    weight: 2,
  },
);

// ---------------------------------------------------------------------------
// 1. RED main property: valid plain own-data format-9 events accepted by the
//    emitted schema must bypass the lower/archive fallback. On the pre-P1 bare
//    union every parse enters the original union (lowerArchiveCalls === 1).
// ---------------------------------------------------------------------------
describe('M9 archive union version fast path at the production m9ArchiveEventSchema boundary', () => {
  it('property: valid plain own-data format-9 events accepted by emitted never enter the lower/archive fallback', () => {
    const coverage = { worldUpgraded: 0, ruleFired: 0, retag: 0 };
    fc.assert(fc.property(v9ValidArbitrary, (event) => {
      expect(m9EmittedEventSchema.safeParse(event).success, `${String(event.type)} is accepted by emitted`).toBe(true);
      resetDispatchCounters();
      const result = m9ArchiveEventSchema.safeParse(event);
      expect(result.success, `${String(event.type)} accepted by archive`).toBe(true);
      expect(
        lowerArchiveCalls,
        `${String(event.type)} must not enter the lower/archive fallback`,
      ).toBe(0);
      expect(emittedCalls, `${String(event.type)} uses exactly one emitted fast-path parse`).toBe(1);
      if (event.type === 'world_upgraded') coverage.worldUpgraded += 1;
      else if (event.type === 'rule_fired') coverage.ruleFired += 1;
      else coverage.retag += 1;
    }), {
      seed: FAST_PATH_SEED,
      numRuns: 60,
      examples: [
        [V9_WORLD_UPGRADED_FIXED],
        [V9_RULE_FIRED_FIXED],
        [V9_RETAG_HISTORICAL_FIXED],
        [V9_RETAG_MONTH_ADVANCED_FIXED],
        [V9_RETAG_ACTIVITY_FIXED],
      ],
    });
    // Non-vacuity: all three v9 pipelines were generated and exercised.
    expect(coverage.worldUpgraded, 'world_upgraded samples').toBeGreaterThan(0);
    expect(coverage.ruleFired, 'rule_fired samples').toBeGreaterThan(0);
    expect(coverage.retag, 'retagged samples').toBeGreaterThan(0);
  });

  it('property: non-9, unsafe-identification and direct-emitted-failure inputs still call the original fallback once', () => {
    interface FallbackCase {
      readonly kind: 'non9' | 'unsafe' | 'direct-fail';
      readonly input: unknown;
    }

    const directFailArb = fc.tuple(
      v9ValidArbitrary,
      fc.constantFrom('unknown-type', 'missing-participants', 'bad-payload', 'extra-key', 'missing-payload'),
    ).map(([event, mode]): FallbackCase => {
      const copy = structuredClone(event);
      if (mode === 'unknown-type') copy.type = 'm9_unknown_event';
      else if (mode === 'missing-participants') delete copy.participants;
      else if (mode === 'bad-payload') copy.payload = { unexpected: true };
      else if (mode === 'extra-key') copy.unexpectedTopLevel = true;
      else delete copy.payload;
      return { kind: 'direct-fail', input: copy };
    });
    const non9Arb = fc.constantFrom(...LEGACY_VALID_SAMPLES).map((sample): FallbackCase => ({
      kind: 'non9',
      input: structuredClone(sample),
    }));
    const unsafeArb = fc.tuple(
      fc.constantFrom(...FIXED_V9_SAMPLES),
      fc.constantFrom<'class-instance' | 'getter-version' | 'array-prototype'>(
        'class-instance', 'getter-version', 'array-prototype',
      ),
    ).map(([sample, kind]): FallbackCase => {
      const cloned = structuredClone(sample);
      if (kind === 'class-instance') {
        return { kind: 'unsafe', input: Object.assign(new StableEventClass() as unknown as EventRecord, cloned) };
      }
      if (kind === 'getter-version') {
        const version = cloned.eventFormatVersion;
        delete cloned.eventFormatVersion;
        Object.defineProperty(cloned, 'eventFormatVersion', {
          enumerable: true, configurable: true, get: () => version,
        });
        return { kind: 'unsafe', input: cloned };
      }
      return { kind: 'unsafe', input: Object.assign([] as unknown[], cloned) };
    });
    const fallbackCaseArb = fc.oneof(
      { arbitrary: directFailArb, weight: 2 },
      { arbitrary: non9Arb, weight: 1 },
      { arbitrary: unsafeArb, weight: 1 },
    );

    const coverage = { non9: 0, unsafe: 0, directFail: 0 };
    fc.assert(fc.property(fallbackCaseArb, (testCase) => {
      if (testCase.kind === 'direct-fail') {
        expect(m9EmittedEventSchema.safeParse(testCase.input).success, 'direct-fail sample must fail emitted').toBe(false);
      }
      resetDispatchCounters();
      m9ArchiveEventSchema.safeParse(testCase.input);
      const lowerCalls = lowerArchiveCalls;
      // The original union boundary is hit exactly once for every route that
      // is not a safe successful fast path. The helper's failed emitted attempt
      // is deliberately not counted as fallback.
      expect(lowerCalls, `${testCase.kind}: original fallback invoked once`).toBe(1);
      if (testCase.kind === 'direct-fail') coverage.directFail += 1;
      else coverage[testCase.kind] += 1;
      // The observed route must still match the fixed old oracle.
      expectSameParse(m9ArchiveEventSchema, OLD_UNION_ORACLE, testCase.input, `${testCase.kind} fallback`);
    }), {
      seed: FALLBACK_SEED,
      numRuns: 60,
      examples: [
        [{ kind: 'non9', input: structuredClone(M8_BRIDGE_SAMPLE_V8) }],
        [{ kind: 'unsafe', input: Object.assign(new StableEventClass() as unknown as EventRecord, structuredClone(V9_WORLD_UPGRADED_FIXED)) }],
        [{
          kind: 'direct-fail',
          input: { ...structuredClone(V9_WORLD_UPGRADED_FIXED), type: 'm9_unknown_event' },
        }],
      ],
    });
    expect(coverage.non9, 'non-9 fallback samples').toBeGreaterThan(0);
    expect(coverage.unsafe, 'unsafe-identification fallback samples').toBeGreaterThan(0);
    expect(coverage.directFail, 'direct-emitted-failure fallback samples').toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 2. Differential oracle property: production archive vs fixed old union
// ---------------------------------------------------------------------------
describe('M9 archive union differential oracle (old z.union is the oracle)', () => {
  it('property: matches success, data, failure issues and input immutability across generated inputs', () => {
    const coverage = {
      total: 0, success: 0, failure: 0,
      v9Valid: 0, legacyValid: 0, mutated: 0, special: 0, json: 0,
    };
    fc.assert(fc.property(differentialCaseArb, (testCase) => {
      const success = expectSameParse(
        m9ArchiveEventSchema,
        OLD_UNION_ORACLE,
        testCase.input,
        `${testCase.kind} differential`,
      );
      coverage.total += 1;
      if (success) coverage.success += 1;
      else coverage.failure += 1;
      if (testCase.kind === 'v9-valid') coverage.v9Valid += 1;
      else if (testCase.kind === 'legacy-valid') coverage.legacyValid += 1;
      else if (testCase.kind === 'mutated') coverage.mutated += 1;
      else if (testCase.kind === 'special') coverage.special += 1;
      else coverage.json += 1;
    }), {
      seed: DIFFERENTIAL_SEED,
      numRuns: 120,
      examples: [
        [{ kind: 'v9-valid', input: structuredClone(V9_WORLD_UPGRADED_FIXED) }],
        [{ kind: 'v9-valid', input: structuredClone(V9_RULE_FIRED_FIXED) }],
        [{ kind: 'v9-valid', input: structuredClone(V9_RETAG_MONTH_ADVANCED_FIXED) }],
        [{ kind: 'legacy-valid', input: structuredClone(M8_WORLD_UPGRADED_V8) }],
        [{ kind: 'legacy-valid', input: structuredClone(FORMAT_4_EVENT) }],
        [{
          kind: 'mutated',
          input: { ...structuredClone(V9_RULE_FIRED_FIXED), eventFormatVersion: 8 },
        }],
        [{
          kind: 'mutated',
          input: { ...structuredClone(V9_RULE_FIRED_FIXED), type: 'm9_unknown_event' },
        }],
        [{
          kind: 'mutated',
          input: { ...structuredClone(V9_RETAG_MONTH_ADVANCED_FIXED), unexpectedTopLevel: true },
        }],
        [{
          kind: 'special',
          input: wrapSpecial(V9_WORLD_UPGRADED_FIXED, 'class-instance'),
        }],
        [{
          kind: 'special',
          input: wrapSpecial(V9_RULE_FIRED_FIXED, 'getter-version'),
        }],
        [{
          kind: 'special',
          input: wrapSpecial(V9_WORLD_UPGRADED_FIXED, 'null-prototype'),
        }],
        [{
          kind: 'special',
          input: wrapSpecial(V9_WORLD_UPGRADED_FIXED, 'frozen'),
        }],
      ],
    });
    // Non-vacuity: successes and failures plus every generator family observed.
    expect(coverage.total).toBeGreaterThan(0);
    expect(coverage.success, 'accepted samples').toBeGreaterThan(0);
    expect(coverage.failure, 'rejected samples').toBeGreaterThan(0);
    expect(coverage.v9Valid, 'generated valid v9 samples').toBeGreaterThan(0);
    expect(coverage.legacyValid, 'valid legacy samples').toBeGreaterThan(0);
    expect(coverage.mutated, 'mutated samples').toBeGreaterThan(0);
    expect(coverage.special, 'special object samples').toBeGreaterThan(0);
    expect(coverage.json, 'general JSON samples').toBeGreaterThan(0);
  });

  it('property: outer object/array/superRefine contexts preserve partial values and refinement calls', () => {
    const coverage = { success: 0, failure: 0, partialNonAborting: 0 };
    const outerCaseArb = fc.oneof(
      { arbitrary: v9ValidArbitrary.map((input) => ({ kind: 'v9-valid', input })), weight: 2 },
      {
        arbitrary: fc.tuple(
          fc.constantFrom(...VALID_BASE_POOL),
          fc.array(mutationOpArb, { maxLength: 2 }),
        ).map(([sample, ops]) => ({ kind: 'mutated', input: applyMutations(sample, ops) })),
        weight: 3,
      },
      {
        arbitrary: fc.constantFrom(...FIXED_V9_SAMPLES).map((sample) => ({
          kind: 'payload-failure',
          input: { ...structuredClone(sample), payload: { unexpected: true } },
        })),
        weight: 1,
      },
    );

    fc.assert(fc.property(outerCaseArb, (testCase) => {
      expectSameParse(
        nestedArchiveProbe(m9ArchiveEventSchema),
        nestedArchiveProbe(OLD_UNION_ORACLE),
        { events: [testCase.input] },
        `${testCase.kind} nested superRefine`,
      );
      expectSameParse(
        z.object({ event: m9ArchiveEventSchema }),
        z.object({ event: OLD_UNION_ORACLE }),
        { event: testCase.input },
        `${testCase.kind} object context`,
      );
      expectSameParse(
        z.array(m9ArchiveEventSchema),
        z.array(OLD_UNION_ORACLE),
        [testCase.input],
        `${testCase.kind} array context`,
      );
      // Nested probes intentionally add issues for every element; track the
      // underlying event acceptance separately so the property is non-vacuous.
      const raw = m9ArchiveEventSchema.safeParse(testCase.input);
      if (raw.success) coverage.success += 1;
      else coverage.failure += 1;
      if (!raw.success) {
        const singleNonAborting = raw.error.issues.length === 1 && raw.error.issues[0]!.code !== 'invalid_union';
        if (singleNonAborting) coverage.partialNonAborting += 1;
      }
    }), {
      seed: OUTER_CONTEXT_SEED,
      numRuns: 60,
      examples: [
        [{ kind: 'payload-failure', input: { ...structuredClone(V9_RETAG_MONTH_ADVANCED_FIXED), payload: {} } }],
        [{ kind: 'payload-failure', input: { ...structuredClone(V9_RULE_FIRED_FIXED), payload: { ...structuredClone(V9_RULE_FIRED_FIXED.payload as EventRecord), scoreBP: 10_001 } } }],
        [{ kind: 'v9-valid', input: structuredClone(V9_WORLD_UPGRADED_FIXED) }],
      ],
    });
    expect(coverage.success, 'nested probe accepted samples').toBeGreaterThan(0);
    expect(coverage.failure, 'nested probe rejected samples').toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// 3. Semantic preservation: hash/event/timeline determinism, repeated tick
//    determinism, rules stage RNG isolation, I-29..I-33 positive/negative.
// ---------------------------------------------------------------------------
const RULE_MOD_ID = 'm9-fastmod';
const RULE_TRAIT_ID = `${RULE_MOD_ID}:trait-a`;
const RULE_ID = `${RULE_MOD_ID}:rule-monthly`;
const SCENARIO_ID = `${RULE_MOD_ID}:scenario-fast`;

const RULE_DATA: M9RuleDefinition = {
  labelKey: 'm9.fast.rule.label',
  descriptionKey: 'm9.fast.rule.description',
  trigger: { kind: 'monthly' },
  appliesTo: 'controlled_character',
  capabilities: ['read:frozen', 'write:traits', 'emit:events'],
  conditions: [{ kind: 'character.living' }],
  choices: [{
    choiceId: 'act',
    weights: { needBP: 5_000, costBP: 5_000 },
    effects: [{ kind: 'trait.add', traitId: RULE_TRAIT_ID }],
  }],
  maxFiresPerWorld: 1_000,
};

const SCENARIO_DATA = {
  labelKey: 'm9.fast.scenario.label',
  descriptionKey: 'm9.fast.scenario.description',
  modIds: [RULE_MOD_ID],
  baseRules: 'exclude' as const,
};

const RULED_PACK: ContentPack = {
  id: RULE_MOD_ID,
  version: '1.0.0',
  definitions: [
    { id: RULE_TRAIT_ID, kind: 'm9_trait', version: '1.0.0', data: { labelKey: 'm9.fast.trait.a' } },
    { id: RULE_ID, kind: 'm9_rule', version: '1.0.0', data: RULE_DATA },
    { id: SCENARIO_ID, kind: 'm9_scenario', version: '1.0.0', data: SCENARIO_DATA },
  ],
};

const RULED_REGISTRY = createM9ContentRegistry().withPacks(RULED_PACK);

function createRuledWorld(seed: string): M9WorldState {
  return createM9ScenarioWorld({
    seed,
    scenario: { scenarioId: SCENARIO_ID, scenario: SCENARIO_DATA },
    closureRegistry: RULED_REGISTRY,
  });
}

function nextArchiveFor(state: M9WorldState): M9ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  const contractFactsById: Record<string, {
    headRevision: number;
    terminalSettlement: null;
    deliveryReceipt: null;
  }> = {};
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
      activeContractIdsAtMonthEntry: state.contracts
        .map((contract) => contract.contractId)
        .sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger
        .filter((entry) => entry.monthIndex >= monthIndex - 1)
        .length,
    },
  };
}

function advanceOneMonth(state: M9WorldState): { state: M9WorldState; events: M9ArchiveEvent[] } {
  const outcome = advanceM9Month({
    state,
    archive: nextArchiveFor(state),
    interruptionPolicy: 'none',
  });
  expect(outcome.result.status, 'monthly advance must apply').toBe('applied');
  if (outcome.result.status === 'rejected') throw new Error(`unexpected rejection ${outcome.result.code}`);
  if (outcome.result.status !== 'applied') throw new Error(`unexpected status ${outcome.result.status}`);
  return { state: outcome.state, events: outcome.result.events };
}

function historyOf(state: M9WorldState): {
  events: readonly M9ArchiveEvent[];
  archiveFloorSequence: number;
  legacyEventsUnavailable: number;
  headSequence: number;
} {
  return {
    events: state.events,
    archiveFloorSequence: state.archiveFloorSequence,
    legacyEventsUnavailable: state.legacyEventsUnavailable,
    headSequence: state.eventSequence,
  };
}

function runSeedMonths(seed: string, months: number): {
  state: M9WorldState;
  hashes: string[];
  events: M9ArchiveEvent[];
} {
  let state = createM9World({ seed, registry: BASE_REGISTRY });
  expect(SCHEMA.safeParse(state).success).toBe(true);
  expect(validateM9WorldState(state)).toBeNull();
  const hashes = [hashM9WorldState(state)];
  const events: M9ArchiveEvent[] = [];
  for (let index = 0; index < months; index += 1) {
    const next = advanceOneMonth(state);
    events.push(...next.events);
    state = next.state;
    expect(SCHEMA.safeParse(state).success).toBe(true);
    expect(validateM9WorldState(state)).toBeNull();
    hashes.push(hashM9WorldState(state));
  }
  return { state, hashes, events };
}

describe('M9 archive union semantic preservation after the version fast path', () => {
  it('property: same seed and month sequence preserve hashes, event stream and legends timeline', () => {
    const coverage = { runs: 0, months: 0, events: 0 };
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 2 }),
      (seedInt) => {
        const seed = `m9-fastpath-semantic-${seedInt}`;
        const months = 2;
        const left = runSeedMonths(seed, months);
        const right = runSeedMonths(seed, months);
        expect(left.hashes).toEqual(right.hashes);
        expect(left.hashes).toHaveLength(months + 1);
        expect(left.state).toEqual(right.state);
        expect(left.state.events).toEqual(right.state.events);
        expect(left.events).toEqual(right.events);
        expect(JSON.stringify(left.events)).toBe(JSON.stringify(right.events));
        expect(left.state.clock.monthIndex).toBe(months);
        expect(left.events.length).toBeGreaterThan(0);

        const leftHistory = historyOf(left.state);
        const rightHistory = historyOf(right.state);
        expect(legendsOverviewQuery(left.state, leftHistory))
          .toEqual(legendsOverviewQuery(right.state, rightHistory));
        const leftPeople = legendsListQuery(left.state, leftHistory, { kind: 'person', page: 0 });
        const rightPeople = legendsListQuery(right.state, rightHistory, { kind: 'person', page: 0 });
        expect(leftPeople).toEqual(rightPeople);
        expect(leftPeople.entries.length).toBeGreaterThan(0);
        expect(legendsEntryQuery(left.state, leftHistory, leftPeople.entries[0]!.entryId))
          .toEqual(legendsEntryQuery(right.state, rightHistory, rightPeople.entries[0]!.entryId));

        coverage.runs += 1;
        coverage.months += months;
        coverage.events += left.events.length;
      },
    ), { seed: SEMANTIC_SEED, numRuns: 3 });
    expect(coverage.runs).toBe(3);
    expect(coverage.months).toBe(6);
    expect(coverage.events).toBeGreaterThan(0);
  }, 120_000);

  it('repeated ticks from identical input states are deterministic', () => {
    const base = createM9World({ seed: 'm9-fastpath-repeat-tick', registry: BASE_REGISTRY });
    const first = advanceOneMonth(base);
    const start = first.state;
    const snapshotBefore = snapshotInput(start);
    const tickA = advanceOneMonth(start);
    const tickB = advanceOneMonth(structuredClone(start));
    expect(snapshotInput(start), 'tick input state unchanged').toEqual(snapshotBefore);
    expect(tickA.state).toEqual(tickB.state);
    expect(hashM9WorldState(tickA.state)).toBe(hashM9WorldState(tickB.state));
    expect(tickA.events).toEqual(tickB.events);
    expect(JSON.stringify(tickA.events)).toBe(JSON.stringify(tickB.events));
    expect(tickA.state.clock.monthIndex).toBe(2);
    expect(tickA.events.length).toBeGreaterThan(0);
  }, 120_000);

  it('the M9 rule stage does not consume RNG and emits only rule_fired + rules writes (I-38)', () => {
    const rng = { state: '0123456789abcdef', streams: { 'character.ai': 'fedcba9876543210' } };
    const draft = {
      clock: { monthIndex: 12 },
      characters: [{
        characterId: 'character_0001',
        status: 'living',
        ageMonths: 24,
        bloodlineId: 'shinobi-m5:bloodline-1',
        locationId: 'shinobi-m1:location-hidden-leaf',
        skills: {},
      } satisfies M9RuleCharacterView],
      politics: { controlledCharacterId: 'character_0001', memberships: [] },
      civics: { knowledge: [] },
      supernatural: { artifacts: [], awakened: [] },
      rules: { traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} },
      rng,
      economy: { balances: { 'shinobi-m3:settlement-s1': { food: 42 } } },
      healthByCharacterId: { character_0001: { vitality: 100 } },
      relationships: [{ relationshipId: 'rel_000001' }],
      commandLog: [{ commandId: 'cmd_advance_000', revision: 9 }],
      revision: 9,
      eventSequence: 120,
    };
    const before = structuredClone(draft);
    const pushed: M9RuleFiredEventDraft[] = [];
    const push: M9RuleEventPush = (_type, event) => { pushed.push(event); };
    const result: M9RuleStageResult = runM9RuleStage({
      draft,
      monthIndex: 12,
      monthlyId: 'cmd_fast_rule_001',
      retainedMonthEvents: [],
      ruleSet: { rules: [{ ruleId: RULE_ID, definition: RULE_DATA }] },
      registry: RULED_REGISTRY,
      push,
    });
    expect(result.status).toBe('ok');
    expect(result.firedCount).toBe(1);
    expect(pushed).toHaveLength(1);
    expect(JSON.stringify(draft.rng)).toBe(JSON.stringify(before.rng));
    expect(draft.rng).toEqual(before.rng);
    expect(draft.commandLog).toEqual(before.commandLog);
    expect(draft.clock).toEqual(before.clock);
    expect(draft.revision).toBe(before.revision);
    expect(draft.eventSequence).toBe(before.eventSequence);
    expect(draft.rules.ruleFireCounts).toEqual({ [RULE_ID]: 1 });
    expect(draft.rules.traitIdsByCharacterId).toEqual({ character_0001: [RULE_TRAIT_ID] });
    const parsed = ruleFiredEventSchema.safeParse({
      ...pushed[0]!,
      eventFormatVersion: M9_EVENT_FORMAT_VERSION,
      id: formatSequenceId('evt', 1),
      sequence: 1,
    });
    expect(parsed.success).toBe(true);
  });

  it('keeps I-29..I-33 positive and negative examples valid at the state entry point', () => {
    const base = createM9World({ seed: 'm9-fastpath-invariants', registry: BASE_REGISTRY });
    expect(SCHEMA.safeParse(base).success).toBe(true);
    expect(checkM9WorldInvariants(base)).toEqual([]);
    expect(validateM9WorldState(base)).toBeNull();

    // I-29 positive/negative.
    const brokenIdentity = structuredClone(base) as M9WorldState;
    brokenIdentity.worldId = 'world_000000000000' as M9WorldState['worldId'];
    expect(schemaIssueText(SCHEMA, brokenIdentity)).toContain('[I-29]');

    // I-30 positive marker + negative post-marker legacy format and duplicate marker.
    const marker = base.events.find((event) => event.sequence === base.worldUpgradedSequence);
    expect(marker).toBeDefined();
    expect((marker as unknown as { readonly eventFormatVersion: number }).eventFormatVersion)
      .toBe(M9_EVENT_FORMAT_VERSION);
    expect(m9ArchiveEventSchema.safeParse(V9_RETAG_MONTH_ADVANCED_FIXED).success).toBe(true);
    expect(m9ArchiveEventSchema.safeParse(V9_RETAG_ACTIVITY_FIXED).success).toBe(true);
    const legacyAfterMarker = structuredClone(base) as unknown as {
      events: unknown[];
      eventSequence: number;
      currentMonthEventCount: number;
    };
    const legacyEvent = {
      ...structuredClone(M8_BRIDGE_SAMPLE_V8),
      id: formatSequenceId('evt', base.eventSequence + 1),
      sequence: base.eventSequence + 1,
      monthIndex: base.clock.monthIndex,
    };
    legacyAfterMarker.events.push(legacyEvent);
    legacyAfterMarker.eventSequence = base.eventSequence + 1;
    legacyAfterMarker.currentMonthEventCount += 1;
    expect(schemaIssueText(SCHEMA, legacyAfterMarker)).toContain('[I-30]');

    const duplicateMarker = structuredClone(base) as unknown as {
      events: unknown[];
      eventSequence: number;
      currentMonthEventCount: number;
    };
    const markerCopy = structuredClone(V9_WORLD_UPGRADED_FIXED);
    markerCopy.id = formatSequenceId('evt', base.eventSequence + 1);
    markerCopy.sequence = base.eventSequence + 1;
    markerCopy.monthIndex = base.clock.monthIndex;
    markerCopy.payload = {
      ...(markerCopy.payload as EventRecord),
      targetContentHash: base.content.hash,
      targetOrigin: base.origin,
    };
    duplicateMarker.events.push(markerCopy);
    duplicateMarker.eventSequence = base.eventSequence + 1;
    duplicateMarker.currentMonthEventCount += 1;
    expect(schemaIssueText(SCHEMA, duplicateMarker)).toContain('[I-30]');

    // I-31 positive shape / negative unknown top-level key.
    const extraKey = { ...structuredClone(base), mods: null };
    expect(schemaIssueText(SCHEMA, extraKey)).toContain('[I-31]');

    // I-32 positive rule_fired + negative budget class, causal refs and state counters.
    expect(ruleFiredEventSchema.safeParse(structuredClone(V9_RULE_FIRED_FIXED)).success).toBe(true);
    const wrongClass = ruleFiredEventSchema.safeParse({
      ...structuredClone(V9_RULE_FIRED_FIXED),
      budgetClass: 'public_command',
    });
    expect(wrongClass.success).toBe(false);
    expect(wrongClass.success ? '' : issueText(wrongClass.error.issues)).toContain('[I-32]');
    const withCausal = ruleFiredEventSchema.safeParse({
      ...structuredClone(V9_RULE_FIRED_FIXED),
      causalRefs: ['evt_000001'],
    });
    expect(withCausal.success).toBe(false);
    expect(withCausal.success ? '' : issueText(withCausal.error.issues)).toContain('[I-32]');
    const outOfRangeScore = ruleFiredEventSchema.safeParse({
      ...structuredClone(V9_RULE_FIRED_FIXED),
      payload: { ...(V9_RULE_FIRED_FIXED.payload as EventRecord), scoreBP: 10_001 },
    });
    expect(outOfRangeScore.success).toBe(false);
    expect(ruleFiredEventSchema.safeParse(V9_RULE_FIRED_FIXED).success).toBe(true);

    const ruled = createRuledWorld('m9-fastpath-ruled');
    const afterRuleMonth = advanceOneMonth(ruled).state;
    expect(SCHEMA.safeParse(afterRuleMonth).success).toBe(true);
    expect(afterRuleMonth.rules.ruleFireCounts).toEqual({ [RULE_ID]: 1 });
    expect(afterRuleMonth.events.filter((event) => event.type === 'rule_fired')).toHaveLength(1);
    const badRuleCount = structuredClone(afterRuleMonth);
    badRuleCount.rules.ruleFireCounts[RULE_ID] = 2;
    expect(schemaIssueText(SCHEMA, badRuleCount)).toContain('[I-32]');
    const nonV9RuleFired = structuredClone(afterRuleMonth) as unknown as { events: unknown[] };
    const ruleEvent = nonV9RuleFired.events.find((event) =>
      (event as { readonly type?: string }).type === 'rule_fired') as EventRecord;
    ruleEvent.eventFormatVersion = 8;
    expect(schemaIssueText(SCHEMA, nonV9RuleFired)).toContain('[I-30]');

    // I-33 positive budget class and negative unknown class / month counter.
    expect(m9ArchiveEventSchema.safeParse(V9_RETAG_MONTH_ADVANCED_FIXED).success).toBe(true);
    expect(m9ArchiveEventSchema.safeParse({
      ...structuredClone(V9_RETAG_MONTH_ADVANCED_FIXED),
      budgetClass: 'm9_monthly',
    }).success).toBe(false);
    const wrongCount = structuredClone(base);
    wrongCount.currentMonthEventCount += 1;
    expect(schemaIssueText(SCHEMA, wrongCount)).toContain('[I-33]');
  }, 120_000);
});
