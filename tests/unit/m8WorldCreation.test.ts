import { describe, expect, it } from 'vitest';

import { canonicalJson, sha256Hex } from '../../src/simulation/core/hash';
import { deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import {
  M6_MAX_SETTLEMENTS,
  M6_MIN_SETTLEMENTS,
} from '../../src/simulation/core/m6Types';
import { createM8WorldStateSchema, deriveM8ControllerId, deriveM8WorldId, hashM8WorldState } from '../../src/simulation/core/m8State';
import { M8_CONTENT_HASH, M8_CONTENT_MANIFEST, createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import {
  M8_ENGINE_VERSION,
  M8_EVENT_FORMAT_VERSION,
  M8_MAX_CHARACTER_RECORDS,
  M8_MAX_LIVING_CHARACTERS,
  M8_SCHEMA_VERSION,
  M8_CONTENT_PACK_VERSION,
  type M8WorldState,
} from '../../src/simulation/core/m8Types';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { M7_ENGINE_VERSION, M7_SCHEMA_VERSION, type M7WorldState } from '../../src/simulation/core/m7Types';
import { createM8World, upgradeM7StateToM8 } from '../../src/simulation/core/m8WorldCreation';

const REGISTRY = createM8ContentRegistry();
const SCHEMA = createM8WorldStateSchema();

const CHANGED_KEYS = new Set([
  'schemaVersion', 'engineVersion', 'worldId', 'controllerId', 'origin', 'content',
  'events', 'eventSequence', 'worldUpgradedSequence', 'diagnostics', 'currentMonthEventCount',
]);

function issueText(issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[]): string {
  return issues.map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`).join('; ');
}

function assertValid(state: M8WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) throw new Error(issueText(parsed.error.issues));
}

interface EnvelopeView {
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

function envelope(event: unknown): EnvelopeView {
  return event as EnvelopeView;
}

function preservedProjection(state: M7WorldState | M8WorldState): Record<string, unknown> {
  const clone = structuredClone(state) as unknown as Record<string, unknown>;
  for (const key of CHANGED_KEYS) delete clone[key];
  return clone;
}

describe('createM8World (origin new, design §5.1)', () => {
  it('bootstraps month 0 through the frozen M7 chain plus one v8 marker and validates as schema 10', () => {
    const seed = 'm8-create-1';
    const left = createM8World({ seed, registry: REGISTRY });
    const right = createM8World({ seed, registry: REGISTRY });
    assertValid(left);
    expect(hashM8WorldState(left)).toBe(hashM8WorldState(right));
    expect(canonicalJson(left.events)).toBe(canonicalJson(right.events));
    expect(left.worldId).toBe(right.worldId);

    expect(left.schemaVersion).toBe(M8_SCHEMA_VERSION);
    expect(left.engineVersion).toBe(M8_ENGINE_VERSION);
    expect(left.origin).toBe('new');
    expect(left.content).toEqual(M8_CONTENT_MANIFEST);
    expect(left.content.hash).toBe(M8_CONTENT_HASH);
    expect(left.worldId).toBe(deriveStableId('world', canonicalJson([
      M8_ENGINE_VERSION, M8_SCHEMA_VERSION, M8_CONTENT_HASH, seed, 'new',
    ])));
    expect(left.controllerId).toBe(deriveStableId('player', `${M8_ENGINE_VERSION}|${left.worldId}|controller|${seed}`));
    expect(left.worldId).toBe(deriveM8WorldId({ contentHash: M8_CONTENT_HASH, seed, origin: 'new' }));
    expect(left.controllerId).toBe(deriveM8ControllerId(left.worldId, seed));
    expect(left.clock.monthIndex).toBe(0);
    expect(left.economy.settlements.length).toBeGreaterThanOrEqual(M6_MIN_SETTLEMENTS);
    expect(left.economy.settlements.length).toBeLessThanOrEqual(M6_MAX_SETTLEMENTS);
    expect(left.characters.length).toBeLessThanOrEqual(M8_MAX_CHARACTER_RECORDS);
    expect(left.characters.filter((character) => character.status === 'living').length)
      .toBeLessThanOrEqual(M8_MAX_LIVING_CHARACTERS);

    const other = createM8World({ seed: 'm8-create-2', registry: REGISTRY });
    expect(hashM8WorldState(other)).not.toBe(hashM8WorldState(left));
  });

  it('extends the frozen M7 bootstrap chain by exactly one v8 marker and keeps role ids stable', () => {
    const seed = 'm8-create-chain';
    const m7Base: M7WorldState = createM7World({ seed, registry: REGISTRY });
    const world = createM8World({ seed, registry: REGISTRY });
    assertValid(world);

    expect(world.events).toHaveLength(m7Base.events.length + 1);
    expect(world.eventSequence).toBe(m7Base.eventSequence + 1);
    expect(world.worldUpgradedSequence).toBe(m7Base.eventSequence + 1);
    expect(canonicalJson(world.events.slice(0, m7Base.events.length))).toBe(canonicalJson(m7Base.events));

    const marker = envelope(world.events.at(-1));
    expect(marker.type).toBe('world_upgraded');
    expect(marker.eventFormatVersion).toBe(M8_EVENT_FORMAT_VERSION);
    expect(marker.budgetClass).toBe('migration');
    expect(marker.commandExecutionId).toBeNull();
    expect(marker.sequence).toBe(m7Base.eventSequence + 1);
    expect(marker.id).toBe(formatSequenceId('evt', marker.sequence));
    expect(marker.monthIndex).toBe(0);
    expect(marker.participants).toEqual([]);
    expect(marker.causalRefs).toEqual([]);
    const historyEvents = m7Base.events.filter((event) =>
      event.sequence >= m7Base.archiveFloorSequence && event.sequence <= m7Base.eventSequence);
    const sourceHistoryDigest = sha256Hex(canonicalJson({
      archiveFloorSequence: m7Base.archiveFloorSequence,
      legacyEventsUnavailable: m7Base.legacyEventsUnavailable,
      events: historyEvents,
    }));
    const migrationId = sha256Hex(canonicalJson([
      m7Base.worldId,
      m7Base.archiveFloorSequence,
      m7Base.legacyEventsUnavailable,
      sourceHistoryDigest,
      M8_CONTENT_HASH,
    ]));
    expect(marker.payload).toMatchObject({
      sourceWorldId: m7Base.worldId,
      sourceEngineVersion: '0.9.0',
      sourceSchemaVersion: 9,
      sourceArchiveFloorSequence: m7Base.archiveFloorSequence,
      sourceLegacyEventsUnavailable: m7Base.legacyEventsUnavailable,
      sourceHistoryDigest,
      targetEngineVersion: M8_ENGINE_VERSION,
      targetSchemaVersion: M8_SCHEMA_VERSION,
      targetOrigin: 'new',
      targetContentVersion: M8_CONTENT_PACK_VERSION,
      targetContentHash: M8_CONTENT_HASH,
      migrationId,
    });

    // 12 frozen M7 init events stay in the retained tail before the v8 marker.
    const m7InitTail = world.events.slice(-13, -1).map(envelope);
    expect(m7InitTail).toHaveLength(12);
    expect(m7InitTail.every((event) => event.eventFormatVersion === 7)).toBe(true);
    expect(m7InitTail.map((event) => event.type)).toEqual([
      'ruin_discovered', 'ruin_discovered', 'ruin_discovered', 'ruin_discovered',
      'creature_sighted', 'creature_sighted', 'creature_sighted', 'creature_sighted',
      'artifact_recorded', 'artifact_recorded', 'artifact_recorded', 'artifact_recorded',
    ]);

    // Role ids are the base M7 derived strings (unchanged by the M8 upgrade).
    expect(canonicalJson(world.characters)).toBe(canonicalJson(m7Base.characters));
    expect(canonicalJson(world.politics)).toBe(canonicalJson(m7Base.politics));
    expect(canonicalJson(world.supernatural)).toBe(canonicalJson(m7Base.supernatural));
    expect(world.worldId).not.toBe(m7Base.worldId);
    expect(world.diagnostics.eventsDropped).toBe(world.eventSequence - world.events.length);
    expect(world.currentMonthEventCount).toBe(world.events.filter((event) => event.monthIndex === 0).length);
  });

  it('trims whitespace in the seed and rejects empty or over-long seeds', () => {
    const world = createM8World({ seed: '  m8-trim-1  ', registry: REGISTRY });
    expect(world.seed).toBe('m8-trim-1');
    expect(() => createM8World({ seed: '   ', registry: REGISTRY })).toThrow();
    expect(() => createM8World({ seed: 'x'.repeat(129), registry: REGISTRY })).toThrow();
  });
});

describe('upgradeM7StateToM8 (design §2.2, I-22 seed)', () => {
  it('keeps every preserved M7 slice byte-for-byte, appends one v8 marker and re-derives identity', () => {
    const seed = 'm8-upgrade-1';
    const m7Base = createM7World({ seed, registry: REGISTRY });
    const snapshot = structuredClone(m7Base);
    const upgraded = upgradeM7StateToM8(m7Base, { registry: REGISTRY, origin: 'new' });
    assertValid(upgraded);

    // Input untouched.
    expect(canonicalJson(m7Base)).toBe(canonicalJson(snapshot));

    // I-22: every preserved slice is deep-equal to the M7 source.
    expect(canonicalJson(preservedProjection(upgraded))).toBe(canonicalJson(preservedProjection(m7Base)));
    expect(canonicalJson(upgraded.events.slice(0, m7Base.events.length))).toBe(canonicalJson(m7Base.events));
    expect(upgraded.events).toHaveLength(m7Base.events.length + 1);
    expect(upgraded.eventSequence).toBe(m7Base.eventSequence + 1);
    expect(upgraded.worldUpgradedSequence).toBe(m7Base.eventSequence + 1);
    expect(upgraded.diagnostics.eventsDropped).toBe(upgraded.eventSequence - upgraded.events.length);
    expect(upgraded.currentMonthEventCount)
      .toBe(upgraded.events.filter((event) => event.monthIndex === upgraded.clock.monthIndex).length);

    // Only the documented top-level fields change.
    expect(upgraded.schemaVersion).toBe(M8_SCHEMA_VERSION);
    expect(upgraded.engineVersion).toBe(M8_ENGINE_VERSION);
    expect(upgraded.origin).toBe('new');
    expect(upgraded.content).toEqual(M8_CONTENT_MANIFEST);
    expect(upgraded.worldId).toBe(deriveM8WorldId({ contentHash: M8_CONTENT_HASH, seed, origin: 'new' }));
    expect(upgraded.controllerId).toBe(deriveM8ControllerId(upgraded.worldId, seed));
    expect(upgraded.worldId).not.toBe(m7Base.worldId);

    const marker = envelope(upgraded.events.at(-1));
    expect(marker.type).toBe('world_upgraded');
    expect(marker.eventFormatVersion).toBe(M8_EVENT_FORMAT_VERSION);
    expect(marker.budgetClass).toBe('migration');
    expect(marker.commandExecutionId).toBeNull();
    expect(marker.monthIndex).toBe(m7Base.clock.monthIndex);
    expect(marker.payload.sourceWorldId).toBe(m7Base.worldId);
    expect(marker.payload.sourceEngineVersion).toBe(M7_ENGINE_VERSION);
    expect(marker.payload.sourceSchemaVersion).toBe(M7_SCHEMA_VERSION);
    expect(marker.payload.targetOrigin).toBe('new');
    expect(marker.payload.targetContentVersion).toBe(M8_CONTENT_PACK_VERSION);
    expect(marker.payload.targetContentHash).toBe(M8_CONTENT_HASH);

    // Deterministic: upgrading the same source twice yields the exact same state.
    const again = upgradeM7StateToM8(m7Base, { registry: REGISTRY, origin: 'new' });
    expect(hashM8WorldState(again)).toBe(hashM8WorldState(upgraded));
    expect(canonicalJson(again)).toBe(canonicalJson(upgraded));

    // Re-upgrading an already-upgraded (schema-10) state is rejected, never double-marked.
    expect(() => upgradeM7StateToM8(upgraded as unknown as M7WorldState, { registry: REGISTRY, origin: 'new' }))
      .toThrow();
  });

  it('passes historical origins through to the v8 marker and identity (transient prehistory month 0)', () => {
    const seed = 'm8-upgrade-hist';
    const m7Base = createM7World({ seed, registry: REGISTRY });
    const upgraded = upgradeM7StateToM8(m7Base, { registry: REGISTRY, origin: 'historical:60' });
    expect(upgraded.origin).toBe('historical:60');
    expect(upgraded.worldId).toBe(deriveM8WorldId({ contentHash: M8_CONTENT_HASH, seed, origin: 'historical:60' }));
    expect(upgraded.controllerId).toBe(deriveM8ControllerId(upgraded.worldId, seed));
    const marker = envelope(upgraded.events.at(-1));
    expect(marker.payload.targetOrigin).toBe('historical:60');
    expect(marker.payload.sourceWorldId).toBe(m7Base.worldId);
    // Month 0 of a historical:60 world is a transient prehistory state: the
    // only schema-10 violation is the I-17 month bound fixed when month 60 lands.
    const parsed = SCHEMA.safeParse(upgraded);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      expect(parsed.error.issues).toHaveLength(1);
      const issue = parsed.error.issues[0]!;
      expect(issue.path).toEqual(['clock', 'monthIndex']);
      expect(issue.message).toContain('[I-17]');
      expect(issue.message).toContain('historical:60');
    }
  });

  it('derives migrated:<migrationId> for the M7->M8 migration path and honours sourceHistoryDigest', () => {
    const seed = 'm8-upgrade-migrated';
    const m7Base = createM7World({ seed, registry: REGISTRY });
    const migrated = upgradeM7StateToM8(m7Base, { registry: REGISTRY, origin: 'migrated' });
    assertValid(migrated);
    expect(migrated.origin).toMatch(/^migrated:[0-9a-f]{64}$/u);
    const historyEvents = m7Base.events.filter((event) =>
      event.sequence >= m7Base.archiveFloorSequence && event.sequence <= m7Base.eventSequence);
    const sourceHistoryDigest = sha256Hex(canonicalJson({
      archiveFloorSequence: m7Base.archiveFloorSequence,
      legacyEventsUnavailable: m7Base.legacyEventsUnavailable,
      events: historyEvents,
    }));
    const migrationId = sha256Hex(canonicalJson([
      m7Base.worldId,
      m7Base.archiveFloorSequence,
      m7Base.legacyEventsUnavailable,
      sourceHistoryDigest,
      M8_CONTENT_HASH,
    ]));
    expect(migrated.origin).toBe(`migrated:${migrationId}`);
    expect(migrated.worldId).toBe(deriveM8WorldId({
      contentHash: M8_CONTENT_HASH, seed, origin: `migrated:${migrationId}`,
    }));
    const marker = envelope(migrated.events.at(-1));
    expect(marker.payload.migrationId).toBe(migrationId);
    expect(marker.payload.sourceHistoryDigest).toBe(sourceHistoryDigest);
    expect(marker.payload.targetOrigin).toBe(migrated.origin);

    const overrideDigest = 'f'.repeat(64);
    const overridden = upgradeM7StateToM8(m7Base, {
      registry: REGISTRY, origin: 'migrated', sourceHistoryDigest: overrideDigest,
    });
    const overriddenMarker = envelope(overridden.events.at(-1));
    expect(overriddenMarker.payload.sourceHistoryDigest).toBe(overrideDigest);
    expect(overridden.origin).not.toBe(migrated.origin);
    const expectedId = sha256Hex(canonicalJson([
      m7Base.worldId, m7Base.archiveFloorSequence, m7Base.legacyEventsUnavailable, overrideDigest, M8_CONTENT_HASH,
    ]));
    expect(overridden.origin).toBe(`migrated:${expectedId}`);
  });
});
