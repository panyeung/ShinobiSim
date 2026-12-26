import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { canonicalJson, sha256Hex } from '../../src/simulation/core/hash';
import { deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import type { M8WorldState } from '../../src/simulation/core/m8Types';
import { M9_CONTENT_HASH, M9_CONTENT_MANIFEST } from '../../src/simulation/core/m9Content';
import {
  createM9WorldStateSchema,
  deriveM9ControllerId,
  deriveM9WorldId,
  hashM9WorldState,
} from '../../src/simulation/core/m9State';
import {
  M9_CONTENT_PACK_VERSION,
  M9_ENGINE_VERSION,
  M9_EVENT_FORMAT_VERSION,
  M9_MAX_EVENTS,
  M9_SCHEMA_VERSION,
  m9WorldUpgradedEventSchema,
  type M9ArchiveEvent,
  type M9WorldState,
} from '../../src/simulation/core/m9Types';
import { validateM9WorldState } from '../../src/simulation/core/m9Engine';
import {
  M9_INVALID_HISTORICAL_START,
  M9WorldCreationError,
  createM9World,
  m9PrehistoryAdvanceCommandId,
  upgradeM8StateToM9,
} from '../../src/simulation/core/m9WorldCreation';

const SCHEMA = createM9WorldStateSchema();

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

function assertSchemaValid(state: M9WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) throw new Error(issueText(parsed.error.issues));
  expect(validateM9WorldState(state)).toBeNull();
}

function schemaIssues(state: M9WorldState): string {
  const parsed = SCHEMA.safeParse(state);
  if (parsed.success) return '';
  return issueText(parsed.error.issues);
}

interface EventView {
  readonly id: string;
  readonly type: string;
  readonly sequence: number;
  readonly monthIndex: number;
  readonly eventFormatVersion?: number;
  readonly budgetClass?: string;
  readonly commandExecutionId?: string | null;
  readonly participants?: readonly unknown[];
  readonly causalRefs?: readonly unknown[];
  readonly payload: Record<string, unknown>;
}

function view(event: unknown): EventView {
  return event as EventView;
}

const I35_CHANGED_KEYS = new Set([
  'schemaVersion', 'engineVersion', 'worldId', 'controllerId', 'origin', 'content',
  'events', 'eventSequence', 'worldUpgradedSequence', 'diagnostics', 'currentMonthEventCount', 'rules',
]);

function preservedProjection(state: M8WorldState | M9WorldState): Record<string, unknown> {
  const clone = structuredClone(state) as unknown as Record<string, unknown>;
  for (const key of I35_CHANGED_KEYS) delete clone[key];
  return clone;
}

function m8Source(seed: string): M8WorldState {
  return createM8World({ seed });
}

function fcSeed(): fc.Arbitrary<string> {
  return fc.string({ maxLength: 16 }).map((suffix) => `m9-fc-${suffix.replace(/\s+/gu, 'x')}`);
}

// ---------------------------------------------------------------------------
// createM9World (design §2.2, §5.1, I-29, I-30)
// ---------------------------------------------------------------------------

describe('createM9World standard creation (design §2.2, I-29, I-30)', () => {
  it('bootstraps the frozen M8 chain plus one v9 marker with M9 identity and empty rules', () => {
    const seed = 'm9-create-1';
    const left = createM9World({ seed });
    const right = createM9World({ seed });
    assertSchemaValid(left);
    expect(hashM9WorldState(right)).toBe(hashM9WorldState(left));
    expect(canonicalJson(right)).toBe(canonicalJson(left));
    expect(canonicalJson(right.events)).toBe(canonicalJson(left.events));
    expect(left.worldId).toBe(right.worldId);

    expect(left.schemaVersion).toBe(M9_SCHEMA_VERSION);
    expect(left.engineVersion).toBe(M9_ENGINE_VERSION);
    expect(left.origin).toBe('new');
    expect(left.content).toEqual(M9_CONTENT_MANIFEST);
    expect(left.content.hash).toBe(M9_CONTENT_HASH);
    expect(left.worldId).toBe(deriveStableId('world', canonicalJson([
      M9_ENGINE_VERSION, M9_SCHEMA_VERSION, M9_CONTENT_HASH, seed, 'new',
    ])));
    expect(left.controllerId).toBe(deriveStableId('player', `${M9_ENGINE_VERSION}|${left.worldId}|controller|${seed}`));
    expect(left.worldId).toBe(deriveM9WorldId({ contentHash: M9_CONTENT_HASH, seed, origin: 'new' }));
    expect(left.controllerId).toBe(deriveM9ControllerId(left.worldId, seed));
    expect(left.clock.monthIndex).toBe(0);
    expect(left.revision).toBe(0);
    expect(left.rules).toEqual({
      traitIdsByCharacterId: {},
      metersByCharacterId: {},
      ruleFireCounts: {},
    });

    // Frozen M8 bootstrap events are kept verbatim; only the v9 marker is appended.
    const m8 = m8Source(seed);
    expect(left.worldUpgradedSequence).toBe(m8.eventSequence + 1);
    expect(left.eventSequence).toBe(m8.eventSequence + 1);
    expect(canonicalJson(left.events.slice(0, m8.events.length))).toBe(canonicalJson(m8.events));
    expect(left.events).toHaveLength(m8.events.length + 1);
    expect(left.diagnostics.eventsDropped).toBe(left.eventSequence - left.events.length);
    expect(left.currentMonthEventCount).toBe(left.events.filter((event) => event.monthIndex === 0).length);

    const marker = view(left.events.at(-1));
    expect(marker.type).toBe('world_upgraded');
    expect(marker.eventFormatVersion).toBe(M9_EVENT_FORMAT_VERSION);
    expect(marker.sequence).toBe(left.worldUpgradedSequence);
    expect(marker.id).toBe(formatSequenceId('evt', marker.sequence));
    expect(marker.monthIndex).toBe(0);
    expect(marker.budgetClass).toBe('migration');
    expect(marker.commandExecutionId).toBeNull();
    expect(marker.participants).toEqual([]);
    expect(marker.causalRefs).toEqual([]);
    expect(marker.payload).toEqual({
      sourceWorldId: m8.worldId,
      sourceEngineVersion: '0.10.0',
      sourceSchemaVersion: 10,
      sourceArchiveFloorSequence: m8.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m8.legacyEventsUnavailable,
      sourceHistoryDigest: sha256Hex(canonicalJson({
        archiveFloorSequence: m8.archiveFloorSequence,
        legacyEventsUnavailable: m8.legacyEventsUnavailable,
        events: m8.events.filter((event) =>
          event.sequence >= m8.archiveFloorSequence && event.sequence <= m8.eventSequence),
      })),
      targetEngineVersion: M9_ENGINE_VERSION,
      targetSchemaVersion: M9_SCHEMA_VERSION,
      targetOrigin: 'new',
      targetContentVersion: M9_CONTENT_PACK_VERSION,
      targetContentHash: M9_CONTENT_HASH,
      migrationId: sha256Hex(canonicalJson([
        m8.worldId,
        m8.archiveFloorSequence,
        m8.legacyEventsUnavailable,
        sha256Hex(canonicalJson({
          archiveFloorSequence: m8.archiveFloorSequence,
          legacyEventsUnavailable: m8.legacyEventsUnavailable,
          events: m8.events.filter((event) =>
            event.sequence >= m8.archiveFloorSequence && event.sequence <= m8.eventSequence),
        })),
        M9_CONTENT_HASH,
      ])),
    });

    // Format-9 boundary (I-30): exactly one v9 marker at worldUpgradedSequence.
    const v9Markers = left.events.filter((event) => {
      const entry = view(event);
      return entry.eventFormatVersion === M9_EVENT_FORMAT_VERSION && entry.type === 'world_upgraded';
    });
    expect(v9Markers).toHaveLength(1);
    expect(v9Markers[0]!.sequence).toBe(left.worldUpgradedSequence);
    expect(left.events.some((event) => {
      const entry = view(event);
      return entry.sequence < left.worldUpgradedSequence
        && entry.eventFormatVersion === M9_EVENT_FORMAT_VERSION;
    })).toBe(false);
    expect(left.events
      .filter((event) => view(event).sequence > left.worldUpgradedSequence)
      .every((event) => view(event).eventFormatVersion === M9_EVENT_FORMAT_VERSION)).toBe(true);
    expect(left.events.filter((event) => event.type === 'rule_fired')).toHaveLength(0);

    const other = createM9World({ seed: 'm9-create-2' });
    expect(hashM9WorldState(other)).not.toBe(hashM9WorldState(left));
  });

  it('trims whitespace in the seed and rejects empty or over-long seeds', () => {
    const world = createM9World({ seed: '  m9-trim-1  ' });
    expect(world.seed).toBe('m9-trim-1');
    expect(() => createM9World({ seed: '   ' })).toThrow();
    expect(() => createM9World({ seed: 'x'.repeat(129) })).toThrow();
  });

  it('treats historicalStartMonths 0 and the omitted option identically to origin new', () => {
    const seed = 'm9-historical-zero';
    const omitted = createM9World({ seed });
    const explicit = createM9World({ seed, historicalStartMonths: 0 });
    const originNew = createM9World({ seed, origin: 'new' });
    expect(omitted.origin).toBe('new');
    expect(explicit.origin).toBe('new');
    expect(originNew.origin).toBe('new');
    expect(hashM9WorldState(explicit)).toBe(hashM9WorldState(omitted));
    expect(hashM9WorldState(originNew)).toBe(hashM9WorldState(omitted));
    expect(canonicalJson(explicit)).toBe(canonicalJson(omitted));
  });

  it('rejects off-menu historical starts, invalid origins and conflicting selectors with INVALID_HISTORICAL_START', () => {
    const seed = 'm9-historical-invalid';
    const reference = createM9World({ seed });
    const referenceHash = hashM9WorldState(reference);
    const badStarts = [30, 480, -1, 1, 59, 61, 241, 241.5, Number.NaN];
    for (const bad of badStarts) {
      let thrown: unknown;
      try {
        createM9World({ seed, historicalStartMonths: bad as never });
      } catch (error) {
        thrown = error;
      }
      expect(thrown, String(bad)).toBeInstanceOf(M9WorldCreationError);
      expect((thrown as M9WorldCreationError).code).toBe(M9_INVALID_HISTORICAL_START);
      expect((thrown as Error).message).toContain(M9_INVALID_HISTORICAL_START);
    }
    for (const badOrigin of ['historical:30', 'historical:480', 'migrated:' + 'a'.repeat(64), 'scenario:foo/bar', 'new2']) {
      let thrown: unknown;
      try {
        createM9World({ seed, origin: badOrigin as never });
      } catch (error) {
        thrown = error;
      }
      expect(thrown, badOrigin).toBeInstanceOf(M9WorldCreationError);
      expect((thrown as M9WorldCreationError).code).toBe(M9_INVALID_HISTORICAL_START);
    }
    // Competing selectors must agree.
    expect(() => createM9World({ seed, origin: 'historical:60', historicalStartMonths: 120 }))
      .toThrow(M9WorldCreationError);
    expect(createM9World({ seed, origin: 'new', historicalStartMonths: 0 }).origin).toBe('new');
    // Rejecting off-menu starts never mutates or consumes the deterministic default world.
    expect(hashM9WorldState(createM9World({ seed }))).toBe(referenceHash);
  });

  it('runs N>0 prehistory with the single-source m9-prehistory command id (N=60)', { timeout: 1_500_000 }, () => {
    assertHistoricalWorld(60);
  });

  it('runs N>0 prehistory with the single-source m9-prehistory command id (N=120)', { timeout: 2_500_000 }, () => {
    assertHistoricalWorld(120);
  });

  it('runs N>0 prehistory with the single-source m9-prehistory command id (N=180)', { timeout: 3_500_000 }, () => {
    assertHistoricalWorld(180);
  });

  it('runs N>0 prehistory with the single-source m9-prehistory command id (N=240)', { timeout: 4_500_000 }, () => {
    assertHistoricalWorld(240);
  });
});

type HistoricalMenu = 60 | 120 | 180 | 240;
const HISTORICAL_WORLDS = new Map<HistoricalMenu, M9WorldState>();

function historicalWorld(months: HistoricalMenu): M9WorldState {
  const cached = HISTORICAL_WORLDS.get(months);
  if (cached !== undefined) return cached;
  const world = createM9World({ seed: 'm9-historical-series', historicalStartMonths: months });
  HISTORICAL_WORLDS.set(months, world);
  return world;
}

function assertHistoricalWorld(months: HistoricalMenu): void {
  const world = historicalWorld(months);
  assertSchemaValid(world);
  const origin = `historical:${months}` as const;
  expect(world.origin).toBe(origin);
  expect(world.schemaVersion).toBe(M9_SCHEMA_VERSION);
  expect(world.engineVersion).toBe(M9_ENGINE_VERSION);
  expect(world.clock.monthIndex).toBe(months);
  expect(world.revision).toBe(months);
  expect(world.worldId).toBe(deriveM9WorldId({ contentHash: M9_CONTENT_HASH, seed: 'm9-historical-series', origin }));
  expect(world.controllerId).toBe(deriveM9ControllerId(world.worldId, 'm9-historical-series'));

  // The retained archive is a contiguous suffix ending at the marker + prehistory events.
  const events = world.events;
  expect(events.length).toBeGreaterThan(0);
  expect(events.at(-1)!.sequence).toBe(world.eventSequence);
  expect(world.diagnostics.eventsDropped).toBe(world.eventSequence - events.length);
  const v9Markers = events.filter((event) => {
    const entry = view(event);
    return entry.eventFormatVersion === M9_EVENT_FORMAT_VERSION && entry.type === 'world_upgraded';
  });
  // The retained window may have dropped the marker on long prehistories (M8 precedent).
  expect(v9Markers.length).toBeLessThanOrEqual(1);
  if (v9Markers.length === 1) {
    expect(v9Markers[0]!.sequence).toBe(world.worldUpgradedSequence);
    expect(view(v9Markers[0]!).payload.targetOrigin).toBe(origin);
  } else {
    expect(world.diagnostics.eventsDropped).toBeGreaterThan(0);
    expect(events.length).toBe(M9_MAX_EVENTS);
  }
  expect(events.some((event) => {
    const entry = view(event);
    return entry.sequence < world.worldUpgradedSequence
      && entry.eventFormatVersion === M9_EVENT_FORMAT_VERSION;
  })).toBe(false);
  expect(events
    .filter((event) => view(event).sequence > world.worldUpgradedSequence)
    .every((event) => view(event).eventFormatVersion === M9_EVENT_FORMAT_VERSION)).toBe(true);

  // Every prehistory month carries the m9-prehistory derived command id (never m9-month).
  const prehistoryEvents = events.filter((event) => view(event).monthIndex >= 1);
  expect(prehistoryEvents.length).toBeGreaterThan(0);
  expect(prehistoryEvents.every((event) => view(event).commandExecutionId
    === m9PrehistoryAdvanceCommandId(world.worldId, view(event).monthIndex))).toBe(true);
  expect(events.some((event) => view(event).monthIndex === months && view(event).type === 'month_advanced'
    && view(event).commandExecutionId === m9PrehistoryAdvanceCommandId(world.worldId, months))).toBe(true);
  expect(prehistoryEvents.some((event) => view(event).commandExecutionId === null)).toBe(false);

  // The standard scenario pins no mods and keeps an empty rules slice until rules run.
  expect(world.content).toEqual(M9_CONTENT_MANIFEST);
  expect(world.content.packs.every((pack) =>
    ['core', 'shinobi-m1', 'shinobi-m3', 'shinobi-m4', 'shinobi-m5', 'shinobi-m6', 'shinobi-m7', 'shinobi-m8', 'shinobi-m9']
      .includes(pack.id))).toBe(true);
  expect(world.rules.traitIdsByCharacterId).toEqual({});
  expect(world.rules.metersByCharacterId).toEqual({});
  expect(world.rules.ruleFireCounts).toEqual({});
  expect(events.filter((event) => event.type === 'rule_fired')).toHaveLength(0);
}

// ---------------------------------------------------------------------------
// upgradeM8StateToM9 (design §2.2, I-35)
// ---------------------------------------------------------------------------

describe('upgradeM8StateToM9 (design §2.2, I-35)', () => {
  it('maps a frozen M8 world to schema 11 preserving every non-upgraded field byte-for-byte', () => {
    const seed = 'm9-upgrade-1';
    const m8 = m8Source(seed);
    const snapshot = structuredClone(m8);
    const upgraded = upgradeM8StateToM9(m8);
    assertSchemaValid(upgraded);

    // Source untouched.
    expect(canonicalJson(m8)).toBe(canonicalJson(snapshot));

    // I-35: every slice outside the enumerated upgrade fields is deep-equal.
    expect(canonicalJson(preservedProjection(upgraded))).toBe(canonicalJson(preservedProjection(m8)));
    expect(canonicalJson(upgraded.events.slice(0, m8.events.length))).toBe(canonicalJson(m8.events));
    expect(upgraded.events).toHaveLength(m8.events.length + 1);
    expect(upgraded.eventSequence).toBe(m8.eventSequence + 1);
    expect(upgraded.worldUpgradedSequence).toBe(m8.eventSequence + 1);
    expect(upgraded.diagnostics.eventsDropped).toBe(upgraded.eventSequence - upgraded.events.length);
    expect(upgraded.currentMonthEventCount)
      .toBe(upgraded.events.filter((event) => event.monthIndex === upgraded.clock.monthIndex).length);

    const historyEvents = m8.events.filter((event) =>
      event.sequence >= m8.archiveFloorSequence && event.sequence <= m8.eventSequence);
    const sourceHistoryDigest = sha256Hex(canonicalJson({
      archiveFloorSequence: m8.archiveFloorSequence,
      legacyEventsUnavailable: m8.legacyEventsUnavailable,
      events: historyEvents,
    }));
    const migrationId = sha256Hex(canonicalJson([
      m8.worldId,
      m8.archiveFloorSequence,
      m8.legacyEventsUnavailable,
      sourceHistoryDigest,
      M9_CONTENT_HASH,
    ]));

    expect(upgraded.schemaVersion).toBe(M9_SCHEMA_VERSION);
    expect(upgraded.engineVersion).toBe(M9_ENGINE_VERSION);
    expect(upgraded.origin).toBe(`migrated:${migrationId}`);
    expect(upgraded.content).toEqual(M9_CONTENT_MANIFEST);
    expect(upgraded.worldId).toBe(deriveM9WorldId({
      contentHash: M9_CONTENT_HASH, seed, origin: `migrated:${migrationId}`,
    }));
    expect(upgraded.controllerId).toBe(deriveM9ControllerId(upgraded.worldId, seed));
    expect(upgraded.rules).toEqual({
      traitIdsByCharacterId: {},
      metersByCharacterId: {},
      ruleFireCounts: {},
    });

    const marker = view(upgraded.events.at(-1));
    expect(marker.type).toBe('world_upgraded');
    expect(marker.eventFormatVersion).toBe(M9_EVENT_FORMAT_VERSION);
    expect(marker.budgetClass).toBe('migration');
    expect(marker.commandExecutionId).toBeNull();
    expect(marker.monthIndex).toBe(m8.clock.monthIndex);
    expect(marker.sequence).toBe(upgraded.worldUpgradedSequence);
    expect(marker.id).toBe(formatSequenceId('evt', marker.sequence));
    expect(marker.participants).toEqual([]);
    expect(marker.causalRefs).toEqual([]);
    expect(marker.payload).toEqual({
      sourceWorldId: m8.worldId,
      sourceEngineVersion: '0.10.0',
      sourceSchemaVersion: 10,
      sourceArchiveFloorSequence: m8.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m8.legacyEventsUnavailable,
      sourceHistoryDigest,
      targetEngineVersion: M9_ENGINE_VERSION,
      targetSchemaVersion: M9_SCHEMA_VERSION,
      targetOrigin: `migrated:${migrationId}`,
      targetContentVersion: M9_CONTENT_PACK_VERSION,
      targetContentHash: M9_CONTENT_HASH,
      migrationId,
    });

    // Deterministic on the same source and never a double-marked upgrade.
    const again = upgradeM8StateToM9(m8);
    expect(hashM9WorldState(again)).toBe(hashM9WorldState(upgraded));
    expect(canonicalJson(again)).toBe(canonicalJson(upgraded));
    expect(() => upgradeM8StateToM9(upgraded as unknown as M8WorldState)).toThrow();
  });

  it('passes standard origins through and honours sourceHistoryDigest', () => {
    const seed = 'm9-upgrade-origin';
    const m8 = m8Source(seed);
    const asNew = upgradeM8StateToM9(m8, { origin: 'new' });
    assertSchemaValid(asNew);
    expect(asNew.origin).toBe('new');
    expect(asNew.worldId).toBe(deriveM9WorldId({ contentHash: M9_CONTENT_HASH, seed, origin: 'new' }));
    expect(view(asNew.events.at(-1)).payload.targetOrigin).toBe('new');

    const historical = upgradeM8StateToM9(m8, { origin: 'historical:60' });
    // Month 0 of historical:60 is the documented transient prehistory state (I-29 tolerated).
    expect(validateM9WorldState(historical)).toBeNull();
    expect(historical.origin).toBe('historical:60');
    expect(historical.worldId).toBe(deriveM9WorldId({
      contentHash: M9_CONTENT_HASH, seed, origin: 'historical:60',
    }));
    expect(view(historical.events.at(-1)).payload.targetOrigin).toBe('historical:60');
    expect(historical.rules).toEqual({ traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} });

    const overrideDigest = 'f'.repeat(64);
    const overridden = upgradeM8StateToM9(m8, { sourceHistoryDigest: overrideDigest });
    const marker = view(overridden.events.at(-1));
    expect(marker.payload.sourceHistoryDigest).toBe(overrideDigest);
    const expectedId = sha256Hex(canonicalJson([
      m8.worldId, m8.archiveFloorSequence, m8.legacyEventsUnavailable, overrideDigest, M9_CONTENT_HASH,
    ]));
    expect(overridden.origin).toBe(`migrated:${expectedId}`);
  });

  it('rejects non-M8 sources', () => {
    const m8 = m8Source('m9-upgrade-reject');
    const upgraded = upgradeM8StateToM9(m8);
    expect(() => upgradeM8StateToM9(upgraded as unknown as M8WorldState)).toThrow();
    const tampered = { ...m8, engineVersion: '0.9.0' } as unknown as M8WorldState;
    expect(() => upgradeM8StateToM9(tampered)).toThrow();
  });

  it('m9PrehistoryAdvanceCommandId derives from the single-source formula', () => {
    const worldId = deriveM9WorldId({ contentHash: M9_CONTENT_HASH, seed: 'm9-cmd-id', origin: 'historical:60' });
    expect(m9PrehistoryAdvanceCommandId(worldId, 0)).toBe(deriveStableId('cmd', `m9-prehistory|${worldId}|0`));
    expect(m9PrehistoryAdvanceCommandId(worldId, 60)).toBe(deriveStableId('cmd', `m9-prehistory|${worldId}|60`));
    expect(m9PrehistoryAdvanceCommandId(worldId, 60))
      .not.toBe(deriveStableId('cmd', `m9-month|${worldId}|60`));
  });

  it('fast-check: provenance command id and prehistory length stay consistent for arbitrary ids/months', () => {
    fc.assert(fc.property(
      fc.string({ minLength: 1, maxLength: 32 }),
      fc.integer({ min: 0, max: 1000 }),
      (worldId, monthIndex) => {
        const id = m9PrehistoryAdvanceCommandId(worldId, monthIndex);
        expect(id).toBe(deriveStableId('cmd', `m9-prehistory|${worldId}|${monthIndex}`));
        expect(id).not.toBe(deriveStableId('cmd', `m9-month|${worldId}|${monthIndex}`));
        expect(m9PrehistoryAdvanceCommandId(worldId, monthIndex)).toBe(id);
        return true;
      },
    ), { numRuns: 25 });
  });
});

// ---------------------------------------------------------------------------
// fast-check properties (I-29, I-30, I-35)
// ---------------------------------------------------------------------------

describe('M9 world creation and upgrade properties (design §4.2 I-29, I-30, I-35)', () => {
  it('I-29/I-30: arbitrary seeds always create a fully derived, single-marker schema-11 world', { timeout: 600_000 }, () => {
    fc.assert(fc.property(fcSeed(), (seed) => {
      const world = createM9World({ seed });
      expect(validateM9WorldState(world)).toBeNull();
      expect(SCHEMA.safeParse(world).success).toBe(true);
      expect(world.origin).toBe('new');
      expect(world.schemaVersion).toBe(M9_SCHEMA_VERSION);
      expect(world.engineVersion).toBe(M9_ENGINE_VERSION);
      expect(world.worldId).toBe(deriveM9WorldId({ contentHash: world.content.hash, seed, origin: 'new' }));
      expect(world.controllerId).toBe(deriveM9ControllerId(world.worldId, seed));
      expect(world.content).toEqual(M9_CONTENT_MANIFEST);
      expect(world.rules).toEqual({ traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} });

      const events = world.events;
      const marker = view(events.at(-1));
      expect(marker.type).toBe('world_upgraded');
      expect(marker.eventFormatVersion).toBe(M9_EVENT_FORMAT_VERSION);
      expect(marker.sequence).toBe(world.worldUpgradedSequence);
      expect(marker.payload.targetOrigin).toBe(world.origin);
      expect(marker.payload.targetContentHash).toBe(world.content.hash);
      expect(marker.payload.targetContentVersion).toBe(M9_CONTENT_PACK_VERSION);
      expect(marker.payload.targetEngineVersion).toBe(M9_ENGINE_VERSION);
      expect(marker.payload.targetSchemaVersion).toBe(M9_SCHEMA_VERSION);
      expect(events.filter((event) => {
        const entry = view(event);
        return entry.eventFormatVersion === M9_EVENT_FORMAT_VERSION && entry.type === 'world_upgraded';
      })).toHaveLength(1);
      expect(events.some((event) => {
        const entry = view(event);
        return entry.sequence < world.worldUpgradedSequence
          && entry.eventFormatVersion === M9_EVENT_FORMAT_VERSION;
      })).toBe(false);
      expect(events
        .filter((event) => view(event).sequence > world.worldUpgradedSequence)
        .every((event) => view(event).eventFormatVersion === M9_EVENT_FORMAT_VERSION)).toBe(true);
      expect(events.length).toBeLessThanOrEqual(M9_MAX_EVENTS);
      return true;
    }), { numRuns: 3 });
  });

  it('I-35: arbitrary M8 sources upgrade byte-faithfully and deterministically', { timeout: 600_000 }, () => {
    fc.assert(fc.property(
      fcSeed(),
      fc.constantFrom<'migrated' | 'new' | 'historical:60'>('migrated', 'new', 'historical:60'),
      (seed, origin) => {
        const m8 = m8Source(seed);
        const snapshot = canonicalJson(m8);
        const upgraded = upgradeM8StateToM9(m8, { origin });
        expect(validateM9WorldState(upgraded)).toBeNull();
        if (origin !== 'historical:60') expect(SCHEMA.safeParse(upgraded).success).toBe(true);
        expect(canonicalJson(m8)).toBe(snapshot);

        expect(canonicalJson(preservedProjection(upgraded))).toBe(canonicalJson(preservedProjection(m8)));
        expect(canonicalJson(upgraded.events.slice(0, m8.events.length))).toBe(canonicalJson(m8.events));
        expect(upgraded.events).toHaveLength(m8.events.length + 1);
        expect(upgraded.eventSequence).toBe(m8.eventSequence + 1);
        expect(upgraded.worldUpgradedSequence).toBe(m8.eventSequence + 1);
        expect(upgraded.diagnostics.eventsDropped).toBe(upgraded.eventSequence - upgraded.events.length);
        expect(upgraded.currentMonthEventCount).toBe(
          upgraded.events.filter((event) => event.monthIndex === upgraded.clock.monthIndex).length,
        );
        expect(upgraded.rules).toEqual({ traitIdsByCharacterId: {}, metersByCharacterId: {}, ruleFireCounts: {} });
        const expectedOrigin = origin === 'migrated' ? upgraded.origin : origin;
        if (origin === 'migrated') expect(upgraded.origin).toMatch(/^migrated:[0-9a-f]{64}$/u);
        else expect(upgraded.origin).toBe(expectedOrigin);
        expect(upgraded.worldId).toBe(deriveM9WorldId({
          contentHash: M9_CONTENT_HASH, seed, origin: upgraded.origin,
        }));
        expect(upgraded.controllerId).toBe(deriveM9ControllerId(upgraded.worldId, seed));

        const marker = view(upgraded.events.at(-1));
        expect(marker.type).toBe('world_upgraded');
        expect(marker.eventFormatVersion).toBe(M9_EVENT_FORMAT_VERSION);
        expect(marker.payload.targetOrigin).toBe(upgraded.origin);
        expect(marker.payload.targetContentHash).toBe(M9_CONTENT_HASH);
        expect(marker.payload.sourceWorldId).toBe(m8.worldId);
        expect(marker.payload.sourceEngineVersion).toBe('0.10.0');
        expect(marker.payload.sourceSchemaVersion).toBe(10);
        expect(upgraded.events.filter((event) => {
          const entry = view(event);
          return entry.eventFormatVersion === M9_EVENT_FORMAT_VERSION && entry.type === 'world_upgraded';
        })).toHaveLength(1);

        const second = upgradeM8StateToM9(m8, { origin });
        expect(hashM9WorldState(second)).toBe(hashM9WorldState(upgraded));
        return true;
      },
    ), { numRuns: 4 });
  });
});

// ---------------------------------------------------------------------------
// I-29 / I-30 negative cases on schema-11 states
// ---------------------------------------------------------------------------

function validMarker(world: M9WorldState): M9ArchiveEvent {
  return world.events.at(-1)!;
}

function ruleFiredEvent(
  world: M9WorldState,
  sequence: number,
  payload: Record<string, unknown>,
): M9ArchiveEvent {
  const characterId = typeof payload.characterId === 'string' ? payload.characterId : 'ghost';
  return {
    eventFormatVersion: M9_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', sequence),
    monthIndex: world.clock.monthIndex,
    sequence,
    participants: [{ kind: 'character', id: characterId }],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'rule_monthly',
    commandExecutionId: 'cmd_unknown_rule_gate',
    type: 'rule_fired',
    payload: {
      ruleId: 'm9-testmod:rule-unknown',
      characterId,
      choiceId: 'act',
      scoreBP: 5_000,
      tie: false,
      outcomes: { traitsAdded: [], traitsRemoved: [], meterChanges: [] },
      ...payload,
    },
  } as unknown as M9ArchiveEvent;
}

describe('I-29 / I-30 negative examples carry their invariant tag (design §4.2)', () => {
  it('I-29 rejects a tampered worldId, origin, schema version and scenario pin', () => {
    const world = createM9World({ seed: 'm9-neg-identity' });

    const badWorldId = { ...structuredClone(world), worldId: 'world_000000000000' } as M9WorldState;
    expect(schemaIssues(badWorldId)).toContain('[I-29]');

    const badController = { ...structuredClone(world), controllerId: 'player_000000000000' } as M9WorldState;
    expect(schemaIssues(badController)).toContain('[I-29]');

    const badOrigin = { ...structuredClone(world), origin: 'historical:30' } as unknown as M9WorldState;
    expect(schemaIssues(badOrigin)).toContain('[I-29]');

    const badSchema = { ...structuredClone(world), schemaVersion: 10 } as unknown as M9WorldState;
    expect(schemaIssues(badSchema)).toContain('[I-29]');

    const badEngine = { ...structuredClone(world), engineVersion: '0.10.0' } as unknown as M9WorldState;
    expect(schemaIssues(badEngine)).toContain('[I-29]');

    // A scenario origin whose pinned content has no such scenario definition.
    const scenarioOrigin = { ...structuredClone(world), origin: 'scenario:foo/bar' } as unknown as M9WorldState;
    const scenarioIssues = schemaIssues(scenarioOrigin);
    expect(scenarioIssues).toContain('[I-29]');

    // Standard origins cannot pin mod packs (I-29 standard/scenario pin consistency).
    const extraPack = {
      id: 'extra-mod',
      version: '1.0.0',
      hash: world.content.packs[0]!.hash,
    };
    const modPinned = {
      ...structuredClone(world),
      content: {
        ...world.content,
        packs: [...world.content.packs, extraPack],
        hash: world.content.hash,
      },
    } as unknown as M9WorldState;
    expect(schemaIssues(modPinned)).toContain('[I-29]');
  });

  it('I-30 rejects a second v9 marker, an event after the marker with a legacy format and bad rule_fired refs', () => {
    const world = createM9World({ seed: 'm9-neg-boundary' });
    const marker = validMarker(world);

    // 1) Two v9 world_upgraded markers.
    const duplicate = structuredClone(world);
    duplicate.events = [...duplicate.events, structuredClone(marker)];
    const duplicateIssues = schemaIssues(duplicate);
    expect(duplicateIssues).toContain('[I-30]');
    expect(duplicateIssues).toContain('Exactly one v9 world_upgraded marker');

    // 2) A format-8 event after the upgrade marker.
    const m8 = m8Source('m9-neg-boundary');
    const legacyAfter = structuredClone(world);
    const m8Marker = view(m8.events.at(-1));
    const sequence = world.eventSequence + 1;
    legacyAfter.events = [
      ...legacyAfter.events,
      {
        ...structuredClone(m8.events.at(-1)!),
        id: formatSequenceId('evt', sequence),
        sequence,
      } as M9ArchiveEvent,
    ];
    legacyAfter.eventSequence = sequence;
    legacyAfter.currentMonthEventCount += 1;
    expect(m8Marker.eventFormatVersion).toBe(8);
    const legacyIssues = schemaIssues(legacyAfter);
    expect(legacyIssues).toContain('[I-30]');
    expect(legacyIssues).toContain('Every event after the world upgrade marker must be v9');

    // 3) rule_fired referencing an undeclared rule and an unknown character.
    const badRuleFired = structuredClone(world);
    const seq = badRuleFired.eventSequence + 1;
    badRuleFired.events = [
      ...badRuleFired.events,
      ruleFiredEvent(badRuleFired, seq, { ruleId: 'm9-testmod:rule-unknown', characterId: 'ghost_character' }),
    ];
    badRuleFired.eventSequence = seq;
    badRuleFired.currentMonthEventCount += 1;
    const ruleFiredIssues = schemaIssues(badRuleFired);
    expect(ruleFiredIssues).toContain('[I-30]');
    expect(ruleFiredIssues).toContain('rule_fired ruleId');
    expect(ruleFiredIssues).toContain('is not an active m9_rule');
    expect(ruleFiredIssues).toContain('does not resolve to a character');

    // 4) rule_fired with a legacy event format.
    const legacyRuleFired = structuredClone(world);
    const legacySeq = legacyRuleFired.eventSequence + 1;
    legacyRuleFired.events = [
      ...legacyRuleFired.events,
      ruleFiredEvent(legacyRuleFired, legacySeq, {}),
    ];
    legacyRuleFired.eventSequence = legacySeq;
    const legacyEvent = view(legacyRuleFired.events.at(-1));
    (legacyRuleFired.events[legacyRuleFired.events.length - 1] as unknown as Record<string, unknown>).eventFormatVersion = 8;
    expect(legacyEvent.type).toBe('rule_fired');
    expect(schemaIssues(legacyRuleFired)).toContain('[I-30]');
  });

  it('I-30 marker payload must name M9 versions, content and the state origin', () => {
    const base = m9WorldUpgradedEventSchema.parse(validMarker(createM9World({ seed: 'm9-neg-marker' })));
    const wrongContent = m9WorldUpgradedEventSchema.safeParse({
      ...base,
      payload: { ...base.payload, targetContentVersion: 'shinobi-m8@1.0.0' },
    });
    expect(wrongContent.success).toBe(false);
    if (!wrongContent.success) expect(issueText(wrongContent.error.issues)).toContain('[I-30]');

    const world = createM9World({ seed: 'm9-neg-marker-origin' });
    const tampered = structuredClone(world);
    tampered.events = [
      ...tampered.events.slice(0, -1),
      { ...view(tampered.events.at(-1)), payload: { ...view(tampered.events.at(-1)).payload, targetOrigin: 'historical:60' } },
    ] as unknown as M9ArchiveEvent[];
    const text = schemaIssues(tampered);
    expect(text).toContain('[I-30]');
    expect(text).toContain('targetOrigin');
  });
});
