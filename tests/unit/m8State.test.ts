import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { compareStableIds, formatSequenceId } from '../../src/simulation/core/ids';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import {
  checkM8WorldInvariants,
  createM8WorldStateSchema,
  deriveM8ControllerId,
  deriveM8WorldId,
  hashM8WorldState,
  m8WorldStateObjectSchema as m8StateObjectSchema,
  type M8WorldState,
} from '../../src/simulation/core/m8State';
import * as M8Types from '../../src/simulation/core/m8Types';

const M6_REGISTRY = createM6ContentRegistry();
const M8_MANIFEST = createM8ContentRegistry().manifest();
const SEED = 'm8-state-fixture';
const SCHEMA = createM8WorldStateSchema();
const MIGRATION_ID = 'a'.repeat(64);
const MIGRATED_ORIGIN = `migrated:${MIGRATION_ID}`;

interface FixtureOptions {
  readonly origin?: M8Types.M8Origin;
  readonly monthIndex?: number;
}

const EMPTY_SUPERNATURAL = {
  nextPactSerial: 1,
  nextBreakthroughSerial: 1,
  ruins: [],
  artifacts: [],
  creatures: [],
  pacts: [],
  realms: [],
  awakened: [],
};

function buildFixture(options: FixtureOptions = {}): M8WorldState {
  const origin = options.origin ?? 'new';
  const monthIndex = options.monthIndex ?? 0;
  const m6 = createM6World({ seed: SEED, registry: M6_REGISTRY });
  const contentHash = M8_MANIFEST.hash;
  const worldId = deriveM8WorldId({ contentHash, seed: SEED, origin });
  const controllerId = deriveM8ControllerId(worldId, SEED);
  const markerSequence = m6.eventSequence + 1;
  const migrationId = origin.startsWith('migrated:') ? origin.slice('migrated:'.length) : 'f'.repeat(64);
  const marker = M8Types.m8EmittedEventSchema.parse({
    eventFormatVersion: M8Types.M8_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', markerSequence),
    monthIndex: m6.clock.monthIndex,
    sequence: markerSequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId: m6.worldId,
      sourceEngineVersion: '0.9.0',
      sourceSchemaVersion: 9,
      sourceArchiveFloorSequence: m6.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m6.legacyEventsUnavailable,
      sourceHistoryDigest: 'e'.repeat(64),
      targetEngineVersion: M8Types.M8_ENGINE_VERSION,
      targetSchemaVersion: M8Types.M8_SCHEMA_VERSION,
      targetOrigin: origin,
      targetContentVersion: M8Types.M8_CONTENT_PACK_VERSION,
      targetContentHash: contentHash,
      migrationId,
    },
  });
  const events = [...(m6.events as unknown as unknown[]), marker];
  const state = {
    ...m6,
    schemaVersion: M8Types.M8_SCHEMA_VERSION,
    engineVersion: M8Types.M8_ENGINE_VERSION,
    clock: { ...m6.clock, monthIndex },
    tickCount: monthIndex,
    worldId,
    controllerId,
    origin,
    content: M8_MANIFEST,
    events,
    eventSequence: markerSequence,
    worldUpgradedSequence: markerSequence,
    diagnostics: { ...m6.diagnostics, eventsDropped: markerSequence - events.length },
    currentMonthEventCount: events.filter((event) =>
      (event as unknown as { monthIndex: number }).monthIndex === monthIndex).length,
    supernatural: EMPTY_SUPERNATURAL,
  } as unknown as M8WorldState;
  return state;
}

const BASE = buildFixture();
const HISTORICAL_BASE = buildFixture({ origin: 'historical:60', monthIndex: 60 });
const MIGRATED_BASE = buildFixture({ origin: MIGRATED_ORIGIN });

interface MarkerView {
  eventFormatVersion: number;
  type: string;
  sequence: number;
  monthIndex: number;
  payload: Record<string, unknown>;
}

function markerOf(state: M8WorldState): MarkerView {
  const marker = state.events.find((event) => event.sequence === state.worldUpgradedSequence);
  if (marker === undefined) throw new Error('fixture marker missing');
  return marker as unknown as MarkerView;
}

function firstLivingId(state: M8WorldState): string {
  const character = state.characters.find((entry) => entry.status === 'living');
  if (character === undefined) throw new Error('fixture has no living character');
  return character.characterId as string;
}

function secondLivingId(state: M8WorldState): string {
  const first = firstLivingId(state);
  const character = state.characters.find((entry) => entry.status === 'living' && entry.characterId !== first);
  if (character === undefined) throw new Error('fixture needs two living characters');
  return character.characterId as string;
}

function startMonthOf(origin: string): number {
  return origin.startsWith('historical:') ? Number(origin.slice('historical:'.length)) : 0;
}

function selectionRaw(state: M8WorldState, options: {
  monthIndex?: number;
  nextCharacterId?: string;
  previousCharacterId?: string | null;
  prehistoryMonths?: number;
  commandExecutionId?: string | null;
  budgetClass?: string;
  sequence?: number;
} = {}): Record<string, unknown> {
  const next = options.nextCharacterId ?? secondLivingId(state);
  const prev = options.previousCharacterId ?? null;
  const sequence = options.sequence ?? state.eventSequence + 1;
  const monthIndex = options.monthIndex ?? state.clock.monthIndex;
  const prehistoryMonths = options.prehistoryMonths ?? startMonthOf(state.origin);
  const participants = [
    { kind: 'character' as const, id: next },
    ...(prev === null ? [] : [{ kind: 'character' as const, id: prev }]),
  ].sort((left, right) => compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
  return {
    eventFormatVersion: M8Types.M8_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', sequence),
    monthIndex,
    sequence,
    participants,
    causalRefs: [],
    visibility: 'objective',
    budgetClass: options.budgetClass ?? 'public_command',
    commandExecutionId: options.commandExecutionId === undefined ? 'cmd_select_001' : options.commandExecutionId,
    type: 'historical_start_selected',
    payload: { previousCharacterId: prev, nextCharacterId: next, prehistoryMonths },
  };
}

function appendEvent(state: M8WorldState, raw: Record<string, unknown>, setControlled = true): void {
  const parsed = M8Types.m8EmittedEventSchema.parse(raw);
  const sequence = raw.sequence as number;
  (state.events as unknown[]).push(parsed);
  state.eventSequence = sequence;
  if (setControlled && raw.type === 'historical_start_selected') {
    const payload = raw.payload as { nextCharacterId: string };
    state.politics.controlledCharacterId = payload.nextCharacterId as never;
  }
  state.currentMonthEventCount = state.events.filter((event) =>
    event.monthIndex === state.clock.monthIndex).length;
}

function appendSelection(state: M8WorldState, options: Parameters<typeof selectionRaw>[1] = {}, setControlled = true): void {
  appendEvent(state, selectionRaw(state, options), setControlled);
}

function clone(state: M8WorldState = BASE): M8WorldState {
  return structuredClone(state);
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

function issuesOf(state: unknown): string {
  const parsed = SCHEMA.safeParse(state);
  if (parsed.success) return '';
  return issueText(parsed.error.issues);
}

function expectValid(state: unknown, label: string): void {
  expect(SCHEMA.safeParse(state).success, `${label}: ${issuesOf(state)}`).toBe(true);
}

function expectInvalid(state: unknown, label: string, needle: string): string {
  const parsed = SCHEMA.safeParse(state);
  expect(parsed.success, `${label} should be rejected`).toBe(false);
  const issues = parsed.success ? '' : issueText(parsed.error.issues);
  expect(issues, `${label} reason`).toContain(needle);
  return issues;
}

function retaggedRuinOpened(state: M8WorldState, type: 'ruin_opened' | 'ruin_collapsed'): Record<string, unknown> {
  const sequence = state.eventSequence + 1;
  const characterId = firstLivingId(state);
  const provinceId = 'shinobi-m3:province-p4';
  const ruinId = 'ruin_000001';
  if (type === 'ruin_opened') {
    return {
      eventFormatVersion: 8,
      id: formatSequenceId('evt', sequence),
      monthIndex: state.clock.monthIndex,
      sequence,
      participants: [
        { kind: 'character', id: characterId },
        { kind: 'province', id: provinceId },
        { kind: 'ruin', id: ruinId },
      ],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'public_command',
      commandExecutionId: 'cmd_other_001',
      type: 'ruin_opened',
      payload: { ruinId, provinceId, explorerCharacterId: characterId },
    };
  }
  return {
    eventFormatVersion: 8,
    id: formatSequenceId('evt', sequence),
    monthIndex: state.clock.monthIndex,
    sequence,
    participants: [
      { kind: 'province', id: provinceId },
      { kind: 'ruin', id: ruinId },
    ],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'ruin_monthly',
    commandExecutionId: 'cmd_ruin_001',
    type: 'ruin_collapsed',
    payload: { ruinId, provinceId, destroyedArtifactIds: [] },
  };
}

describe('M8 world state fixture, hashing and identity (I-17)', () => {
  it('accepts the fresh fixture, hashes deterministically and reports no invariant problems', () => {
    expectValid(BASE, 'BASE');
    expectValid(MIGRATED_BASE, 'MIGRATED_BASE');
    expectValid(HISTORICAL_BASE, 'HISTORICAL_BASE');
    expect(checkM8WorldInvariants(BASE)).toEqual([]);
    expect(checkM8WorldInvariants(clone())).toEqual([]);
    expect(hashM8WorldState(BASE)).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(hashM8WorldState(clone())).toBe(hashM8WorldState(BASE));
    expect(M8Types.M8_ENGINE_VERSION).toBe('0.10.0');
    expect(M8Types.M8_SCHEMA_VERSION).toBe(10);
    expect(m8StateObjectSchema).toBe(M8Types.m8WorldStateObjectSchema);
  });

  it('I-17 derives world and controller IDs from the M8 formula and origin', () => {
    for (const origin of ['new', 'historical:60', 'historical:120', 'historical:180', 'historical:240', MIGRATED_ORIGIN] as const) {
      const worldId = deriveM8WorldId({ contentHash: M8_MANIFEST.hash, seed: SEED, origin });
      expect(worldId).toMatch(/^world_[0-9a-f]{12}$/u);
      if (origin !== 'new') {
        expect(worldId).not.toBe(deriveM8WorldId({ contentHash: M8_MANIFEST.hash, seed: SEED, origin: 'new' }));
      }
      expect(deriveM8WorldId({ contentHash: M8_MANIFEST.hash, seed: SEED, origin })).toBe(worldId);
      const controllerId = deriveM8ControllerId(worldId, SEED);
      expect(controllerId).toMatch(/^[a-z][a-z0-9]*_[a-z0-9]{3,32}$/u);
    }
    expect(HISTORICAL_BASE.worldId).not.toBe(BASE.worldId);
    expect(HISTORICAL_BASE.worldId).toBe(deriveM8WorldId({
      contentHash: M8_MANIFEST.hash, seed: SEED, origin: 'historical:60',
    }));
  });

  it('I-17 rejects tampered identity, bad versions and impossible historical months', () => {
    const badWorld = clone();
    badWorld.worldId = 'world_000000000000' as never;
    expectInvalid(badWorld, 'tampered worldId', '[I-17]');

    const badController = clone();
    badController.controllerId = 'player_000000000000' as never;
    expectInvalid(badController, 'tampered controllerId', '[I-17]');

    const badSchema = clone() as unknown as Record<string, unknown>;
    badSchema.schemaVersion = 9;
    expect(SCHEMA.safeParse(badSchema).success).toBe(false);

    const badEngine = clone() as unknown as Record<string, unknown>;
    badEngine.engineVersion = '0.9.0';
    expect(SCHEMA.safeParse(badEngine).success).toBe(false);

    const badOrigin = clone() as unknown as Record<string, unknown>;
    badOrigin.origin = 'historical:30';
    expect(SCHEMA.safeParse(badOrigin).success).toBe(false);

    const futureMonth = buildFixture({ origin: 'historical:120', monthIndex: 60 });
    expectInvalid(futureMonth, 'historical:120 at month 60', '[I-17]');

    const exactMonth = buildFixture({ origin: 'historical:120', monthIndex: 120 });
    expectValid(exactMonth, 'historical:120 at month 120');
  });

  it('I-17 holds across generated identity inputs (property)', () => {
    fc.assert(fc.property(
      fc.string({ minLength: 1, maxLength: 32 }),
      fc.constantFrom('new', 'historical:60', 'historical:120', 'historical:180', 'historical:240', MIGRATED_ORIGIN),
      (seed, origin) => {
        const contentHash = M8_MANIFEST.hash;
        const worldId = deriveM8WorldId({ contentHash, seed, origin });
        expect(deriveM8WorldId({ contentHash, seed, origin })).toBe(worldId);
        expect(worldId).toMatch(/^world_[0-9a-f]{12}$/u);
        const controllerId = deriveM8ControllerId(worldId, seed);
        expect(controllerId).not.toBe(controllerId.replace(/[a-z0-9]+$/u, ''));
        const state = clone();
        if (worldId === BASE.worldId) return;
        state.worldId = worldId as never;
        expect(issuesOf(state)).toContain('[I-17]');
      },
    ), { numRuns: 40 });
  });
});

describe('M8 format-8 boundary and v8 world_upgraded marker (I-18)', () => {
  it('accepts the fixture marker and rejects a second marker, a late pre-v8 event or a pre-marker v8 event', () => {
    const twoMarkers = clone();
    const firstMarker = markerOf(twoMarkers);
    const secondSequence = twoMarkers.eventSequence + 1;
    const second = M8Types.m8EmittedEventSchema.parse({
      ...(firstMarker as unknown as Record<string, unknown>),
      id: formatSequenceId('evt', secondSequence),
      sequence: secondSequence,
    });
    (twoMarkers.events as unknown[]).push(second);
    twoMarkers.eventSequence = secondSequence;
    twoMarkers.currentMonthEventCount = twoMarkers.events.filter((event) =>
      event.monthIndex === twoMarkers.clock.monthIndex).length;
    expectInvalid(twoMarkers, 'two v8 markers', '[I-18]');

    const lateOld = clone();
    const oldEvent = lateOld.events[0]!;
    const lateSequence = lateOld.eventSequence + 1;
    const late = {
      ...(oldEvent as unknown as Record<string, unknown>),
      id: formatSequenceId('evt', lateSequence),
      sequence: lateSequence,
    };
    (lateOld.events as unknown[]).push(M8Types.m8ArchiveEventSchema.parse(late));
    lateOld.eventSequence = lateSequence;
    lateOld.currentMonthEventCount = lateOld.events.filter((event) =>
      event.monthIndex === lateOld.clock.monthIndex).length;
    expectInvalid(lateOld, 'old-format event after marker', '[I-18]');

    const earlyV8 = clone();
    const opener = retaggedRuinOpened(earlyV8, 'ruin_opened');
    (earlyV8.events as unknown[]).unshift(M8Types.m8EmittedEventSchema.parse({ ...opener, sequence: 1 }));
    expectInvalid(earlyV8, 'v8 event before marker', '[I-18]');
  });

  it('I-18 rejects wrong marker payload fields with [I-18] and format-7 historical selection', () => {
    const wrongContent = clone();
    markerOf(wrongContent).payload.targetContentHash = `sha256:${'c'.repeat(64)}`;
    expectInvalid(wrongContent, 'marker content hash', '[I-18]');

    const wrongOrigin = clone();
    markerOf(wrongOrigin).payload.targetOrigin = 'historical:60';
    expectInvalid(wrongOrigin, 'marker origin', '[I-18]');

    const wrongContentVersion = clone();
    markerOf(wrongContentVersion).payload.targetContentVersion = 'shinobi-m7@1.0.0';
    expectInvalid(wrongContentVersion, 'marker content version', '[I-18]');

    const wrongSource = clone();
    markerOf(wrongSource).payload.sourceEngineVersion = '0.8.0';
    expectInvalid(wrongSource, 'marker source engine', '[I-18]');

    const format7Selection = clone();
    (format7Selection.events as unknown[]).push({ ...selectionRaw(BASE), eventFormatVersion: 7 });
    format7Selection.eventSequence += 1;
    format7Selection.currentMonthEventCount += 1;
    expectInvalid(format7Selection, 'format-7 historical selection', '[I-18]');
  });

  it('I-18 accepts any marker content version string only when it is the frozen pack (property)', () => {
    fc.assert(fc.property(
      fc.string({ minLength: 0, maxLength: 60 }),
      (version) => {
        const candidate = clone();
        markerOf(candidate).payload.targetContentVersion = version;
        const success = SCHEMA.safeParse(candidate).success;
        expect(success).toBe(version === M8Types.M8_CONTENT_PACK_VERSION);
        if (!success) expect(issuesOf(candidate)).toContain('[I-18]');
      },
    ), { numRuns: 40 });
  });
});

describe('M8 historical selection window (I-19)', () => {
  it('accepts a single selection at the start month for new and historical worlds', () => {
    const fresh = clone();
    const next = secondLivingId(fresh);
    appendSelection(fresh, { nextCharacterId: next, previousCharacterId: null });
    expectValid(fresh, 'new world selection');
    expect(fresh.events.filter((event) => event.type === 'historical_start_selected')).toHaveLength(1);
    expect(fresh.politics.controlledCharacterId).toBe(next);

    const historical = clone(HISTORICAL_BASE);
    appendSelection(historical, {
      nextCharacterId: secondLivingId(historical),
      previousCharacterId: firstLivingId(historical),
    });
    expectValid(historical, 'historical:60 selection');
  });

  it('I-19 rejects duplicates, wrong month, wrong prehistory, next mismatch, unknown previous and migrated worlds', () => {
    const twice = clone(HISTORICAL_BASE);
    appendSelection(twice, { nextCharacterId: secondLivingId(twice), previousCharacterId: null });
    const second = selectionRaw(twice, { nextCharacterId: firstLivingId(twice), previousCharacterId: null });
    appendEvent(twice, second);
    expectInvalid(twice, 'two selection events', '[I-19]');

    const wrongMonth = clone(HISTORICAL_BASE);
    appendSelection(wrongMonth, { monthIndex: 5, nextCharacterId: secondLivingId(wrongMonth), previousCharacterId: null });
    expectInvalid(wrongMonth, 'selection outside start month', '[I-19]');

    const wrongPrehistory = clone(HISTORICAL_BASE);
    appendSelection(wrongPrehistory, {
      nextCharacterId: secondLivingId(wrongPrehistory),
      previousCharacterId: null,
      prehistoryMonths: 120,
    });
    expectInvalid(wrongPrehistory, 'prehistoryMonths mismatch', '[I-19]');

    const nextMismatch = clone();
    const committedControlled = nextMismatch.politics.controlledCharacterId;
    appendSelection(nextMismatch, {
      nextCharacterId: secondLivingId(nextMismatch),
      previousCharacterId: null,
    }, false);
    expect(nextMismatch.politics.controlledCharacterId).toBe(committedControlled);
    expectInvalid(nextMismatch, 'nextCharacterId mismatch', '[I-19]');

    const unknownPrevious = clone();
    appendSelection(unknownPrevious, {
      nextCharacterId: secondLivingId(unknownPrevious),
      previousCharacterId: 'character_zzzz',
    });
    expectInvalid(unknownPrevious, 'unknown previous character', '[I-19]');

    const migrated = clone(MIGRATED_BASE);
    appendSelection(migrated, { nextCharacterId: secondLivingId(migrated), previousCharacterId: null });
    const migratedIssues = issuesOf(migrated);
    expect(migratedIssues).toContain('[I-19]');
    expect(migratedIssues).toContain('[I-22]');
  });

  it('accepts selection after another public-command event in the start month (§5.2/D42 window conditions)', () => {
    const state = clone();
    const opener = M8Types.m8EmittedEventSchema.parse(retaggedRuinOpened(state, 'ruin_opened'));
    (state.events as unknown[]).push(opener);
    state.eventSequence += 1;
    state.currentMonthEventCount = state.events.filter((event) =>
      event.monthIndex === state.clock.monthIndex).length;
    appendSelection(state, { nextCharacterId: secondLivingId(state), previousCharacterId: null });
    expectValid(state, 'selection after another public command');
  });

  it('keeps a historical selection valid after later months and a controlled-character change', () => {
    const state = clone();
    appendSelection(state, { nextCharacterId: secondLivingId(state), previousCharacterId: null });
    expectValid(state, 'selection at month 0');
    state.clock.monthIndex = 1;
    state.tickCount = 1;
    state.politics.controlledCharacterId = firstLivingId(state) as never;
    state.currentMonthEventCount = state.events.filter((event) => event.monthIndex === 1).length;
    expectValid(state, 'selection retained after month advance and succession');
  });

  it('I-19 decision matches the predicate across generated selection shapes (property)', () => {
    const livingIds = BASE.characters.filter((entry) => entry.status === 'living').map((entry) => entry.characterId as string);
    const controlled = BASE.politics.controlledCharacterId as string;
    fc.assert(fc.property(
      fc.constantFrom(0, 1, 5),
      fc.constantFrom(0, 60, 120),
      fc.constantFrom(...livingIds),
      (monthIndex, prehistoryMonths, next) => {
        const state = clone();
        state.politics.controlledCharacterId = controlled as never;
        appendSelection(state, { monthIndex, prehistoryMonths, nextCharacterId: next, previousCharacterId: null }, false);
        const expected = monthIndex === 0 && prehistoryMonths === 0 && next === controlled;
        expect(SCHEMA.safeParse(state).success).toBe(expected);
        if (!expected) expect(issuesOf(state)).toContain('[I-19]');
      },
    ), { numRuns: 40 });
  });
});

describe('M8 budget and counters (I-20)', () => {
  it('I-20 rejects mismatched current-month counts, month-0 over-envelope and misclassified events', () => {
    const wrongCount = clone();
    wrongCount.currentMonthEventCount = BASE.currentMonthEventCount + 1;
    expectInvalid(wrongCount, 'count mismatch', '[I-20]');

    const monthZeroOver = clone();
    monthZeroOver.currentMonthEventCount = 852;
    expectInvalid(monthZeroOver, 'month-0 count 852', '[I-20]');

    const monthZeroClass = clone();
    appendEvent(monthZeroClass, retaggedRuinOpened(monthZeroClass, 'ruin_collapsed'));
    expectInvalid(monthZeroClass, 'ruin_monthly event at month 0', '[I-20]');

    const schemaWrongClass = M8Types.m8EmittedEventSchema.safeParse({
      ...selectionRaw(BASE),
      budgetClass: 'initialization',
      commandExecutionId: null,
    });
    expect(schemaWrongClass.success).toBe(false);
    expect(issueText(schemaWrongClass.success ? [] : schemaWrongClass.error.issues)).toContain('[I-20]');
  });

  it('I-20 accepts the exact 851 month-zero envelope and rejects 852 (property)', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 1_000 }),
      (count) => {
        const state = clone();
        state.currentMonthEventCount = count;
        const retained = state.events.filter((event) => event.monthIndex === 0).length;
        const expected = count === retained && count <= 851;
        expect(SCHEMA.safeParse(state).success).toBe(expected);
        if (!expected) expect(issuesOf(state)).toContain('[I-20]');
      },
    ), { numRuns: 40 });
  });
});

describe('M8 state shape and D32 capacity (I-21)', () => {
  it('rejects unknown top-level state keys with [I-21] and keeps D32 caps', () => {
    for (const forbiddenKey of ['branchId', 'snapshot', 'snapshots', 'legends', 'm8']) {
      const state = { ...clone(), [forbiddenKey]: null };
      const issues = issuesOf(state);
      expect(issues).toContain('[I-21]');
      expect(SCHEMA.safeParse(state).success).toBe(false);
    }
    expect(M8Types.M8_MAX_CHARACTER_RECORDS).toBe(512);
    expect(M8Types.M8_MAX_LIVING_CHARACTERS).toBe(128);
    const missingSupernatural = clone() as unknown as Record<string, unknown>;
    delete missingSupernatural.supernatural;
    expect(SCHEMA.safeParse(missingSupernatural).success).toBe(false);
    const badSupernatural = clone() as unknown as Record<string, unknown>;
    (badSupernatural.supernatural as Record<string, unknown>).unexpected = true;
    expect(SCHEMA.safeParse(badSupernatural).success).toBe(false);
  });

  it('I-21 rejects any generated unknown top-level key (property)', () => {
    const existing = new Set(Object.keys(BASE));
    fc.assert(fc.property(
      fc.stringMatching(/^[a-z][a-zA-Z0-9_]{0,12}$/u).filter((key) => !existing.has(key) && key !== '__proto__'),
      (key) => {
        const state = { ...clone(), [key]: null };
        expect(issuesOf(state)).toContain('[I-21]');
      },
    ), { numRuns: 40 });
  });
});

describe('M8 migration fidelity marker (I-22)', () => {
  it('accepts the migrated fixture and rejects mismatch between origin and v8 marker migrationId', () => {
    expectValid(MIGRATED_BASE, 'migrated base');

    const tampered = clone(MIGRATED_BASE);
    markerOf(tampered).payload.migrationId = 'b'.repeat(64);
    expectInvalid(tampered, 'migrationId mismatch', '[I-22]');

    const tamperedOrigin = clone(MIGRATED_BASE);
    (tamperedOrigin as unknown as Record<string, unknown>).origin = `migrated:${'b'.repeat(64)}`;
    expectInvalid(tamperedOrigin, 'origin worldId mismatch', '[I-17]');

    const tamperedSource = clone(MIGRATED_BASE);
    markerOf(tamperedSource).payload.sourceSchemaVersion = 8;
    expectInvalid(tamperedSource, 'source schema version', '[I-18]');

    const migratedSelection = clone(MIGRATED_BASE);
    appendSelection(migratedSelection, { nextCharacterId: secondLivingId(migratedSelection), previousCharacterId: null });
    expectInvalid(migratedSelection, 'selection inside migrated world', '[I-22]');
  });

  it('I-22 accepts migrated worlds only when the marker migrationId equals the origin suffix (property)', () => {
    fc.assert(fc.property(
      fc.stringMatching(/^[0-9a-f]{64}$/u),
      (migrationId) => {
        const state = clone(MIGRATED_BASE);
        markerOf(state).payload.migrationId = migrationId;
        const success = SCHEMA.safeParse(state).success;
        expect(success).toBe(migrationId === MIGRATION_ID);
        if (!success) expect(issuesOf(state)).toContain('[I-22]');
      },
    ), { numRuns: 30 });
  });
});
