import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { executeCommand } from '../../src/simulation/core/engine';
import { assertWorldInvariants } from '../../src/simulation/core/invariants';
import { createWorld, hashWorldState } from '../../src/simulation/core/state';
import type { WorldState } from '../../src/simulation/core/types';
import {
  ArchiveError,
  MAX_ARCHIVE_BYTES,
  createArchive,
  createPortableArchive,
  parseArchive,
  parsePortableArchive,
  serializeArchive,
  serializePortableArchive,
  validateArchive,
} from '../../src/persistence/archive';
import { createM1TestWorld } from '../fixtures/m1Content';

function advance(state: WorldState, commandId: string, months: number): WorldState {
  const outcome = executeCommand(state, {
    commandId,
    actorId: state.controllerId,
    expectedRevision: state.revision,
    kind: 'advance',
    payload: { months, interruptionPolicy: 'none' },
  });
  if (outcome.result.status === 'rejected') throw new Error(outcome.result.code);
  return outcome.state;
}

function codeOf(fn: () => unknown): string | undefined {
  try {
    fn();
    return undefined;
  } catch (error) {
    return error instanceof ArchiveError ? error.code : 'NOT_ARCHIVE_ERROR';
  }
}

describe('portable JSON archives', () => {
  it('[M2-ARCH-02][M2-PROP-02] rejects state projections with dangling durable event references', () => {
    for (const projection of ['completedTeaching', 'memory', 'mentorLink', 'relationship'] as const) {
      fc.assert(fc.property(fc.integer({ min: 0, max: 0xffff_ffff }), (suffix) => {
        const world = createM1TestWorld('dangling-projection-reference');
        const [first, second] = world.characters;
        if (!first || !second) throw new Error('Expected the M1 test roster');

        const archivedIds = new Set(world.events.map((event) => event.id));
        let eventId = `evt_dangling${suffix.toString(36)}`;
        while (archivedIds.has(eventId)) eventId += 'x';
        const state = structuredClone(world);
        if (projection === 'completedTeaching') {
          state.completedTeachings.push({ teacherId: first.characterId, learnerId: second.characterId, eventId, completedMonthIndex: 0 });
        } else if (projection === 'memory') {
          state.memories.push({ ownerId: first.characterId, eventId, salience: 1, confidence: 10_000, recordedMonthIndex: 0 });
        } else if (projection === 'mentorLink') {
          state.mentorLinks.push({ teacherId: first.characterId, learnerId: second.characterId, establishedMonthIndex: 0, educationEventId: eventId });
        } else {
          state.relationships.push({
            fromId: first.characterId,
            toId: second.characterId,
            trust: 0,
            affection: 0,
            rivalry: 0,
            fear: 0,
            obligation: 0,
            updatedMonthIndex: 0,
            lastEventId: eventId,
          });
        }

        expect(() => createPortableArchive(state, 1_700_000_000_000, world.events)).toThrow(/event reference/i);
      }), { seed: 20261130, numRuns: 5 });
    }
  });

  it('[M2-ARCH-02][M2-PROP-02] rejects memories linked to event types that do not create memories', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 0xffff_ffff }), (seed) => {
      const initial = createM1TestWorld(`invalid-memory-event-${seed}`);
      const first = initial.characters[0]!;
      const targetId = initial.focusCharacterId === first.characterId
        ? initial.characters[1]!.characterId
        : first.characterId;
      const focused = executeCommand(initial, {
        commandId: `set-focus-${seed}`,
        actorId: initial.controllerId,
        expectedRevision: initial.revision,
        kind: 'set_focus',
        payload: { characterId: targetId },
      });
      if (focused.result.status !== 'applied') throw new Error('Expected focus command to apply');
      const event = focused.state.events.find((candidate) => candidate.type === 'legacy_focus_changed')!;
      const state = structuredClone(focused.state);
      state.memories.push({
        ownerId: targetId,
        eventId: event.id,
        salience: 2_500,
        confidence: 10_000,
        recordedMonthIndex: event.monthIndex,
      });
      expect(() => createPortableArchive(state, 1_700_000_000_000, state.events)).toThrow(/event reference/i);
    }), { seed: 20261130, numRuns: 10 });
  });

  it('creates a checksum-bound archive and round-trips it', () => {
    const state = advance(createWorld({ seed: 'archive-seed' }), 'cmd-1', 3);
    const archive = createArchive(state, 1_700_000_000_000);
    expect(archive.format).toBe('shinobi-chronicles-save');
    expect(archive.formatVersion).toBe(1);
    expect(archive.checksum).toBe(hashWorldState(state));

    const text = serializeArchive(archive);
    const parsed = parseArchive(text);
    expect(parsed.worldId).toBe(state.worldId);
    expect(parsed.revision).toBe(3);
    expect(hashWorldState(parsed)).toBe(hashWorldState(state));
  });

  it('[M2-ARCH-03] round-trips complete portable history with a clock-independent checksum', () => {
    const state = advance(createWorld({ seed: 'portable-history-seed' }), 'portable-history-advance', 3);
    const first = createPortableArchive(state, 1_700_000_000_000, state.events);
    const second = createPortableArchive(state, 1_700_000_000_001, state.events);
    expect(first.objectiveHistory.checksum).toBe(second.objectiveHistory.checksum);

    const parsed = parsePortableArchive(serializeArchive(first));
    expect(parsed.state.worldId).toBe(state.worldId);
    expect(parsed.objectiveEvents).toEqual(state.events);

    const tampered = structuredClone(first);
    tampered.objectiveHistory.events[0]!.monthIndex += 1;
    expect(codeOf(() => parsePortableArchive(JSON.stringify(tampered)))).toBe('IMPORT_CHECKSUM_MISMATCH');
  });

  it('[M2-ARCH-03] accepts exactly the UTF-8 byte limit and rejects one byte over', () => {
    const state = createWorld({ seed: 'portable-byte-boundary' });
    const archive = createPortableArchive(state, 1_700_000_000_000, state.events);
    const baseText = serializePortableArchive(archive);
    const baseBytes = new TextEncoder().encode(baseText).byteLength;
    const paddedEmpty = JSON.stringify({ ...archive, padding: '' });
    const paddingOverhead = new TextEncoder().encode(paddedEmpty).byteLength - baseBytes;
    const paddingLength = MAX_ARCHIVE_BYTES - baseBytes - paddingOverhead;
    expect(paddingLength).toBeGreaterThan(0);

    const atExportLimit = {
      ...archive,
      padding: 'x'.repeat(paddingLength),
    };
    const exactText = serializePortableArchive(atExportLimit);
    expect(new TextEncoder().encode(exactText).byteLength).toBe(MAX_ARCHIVE_BYTES);

    const overExportLimit = { ...atExportLimit, padding: `${atExportLimit.padding}x` };
    expect(codeOf(() => serializePortableArchive(overExportLimit))).toBe('EXPORT_TOO_LARGE');

    const exactInput = `${baseText}${' '.repeat(MAX_ARCHIVE_BYTES - baseBytes)}`;
    expect(() => parsePortableArchive(exactInput)).not.toThrow();
    expect(codeOf(() => parsePortableArchive(`${exactInput} `))).toBe('IMPORT_TOO_LARGE');
  });

  it('rejects malformed JSON, wrong formats and oversized input', () => {
    expect(codeOf(() => parseArchive('{not json'))).toBe('IMPORT_INVALID_JSON');
    expect(codeOf(() => parseArchive(JSON.stringify({ format: 'other' })))).toBe('IMPORT_INVALID_FORMAT');

    const state = createWorld({ seed: 'oversize' });
    const text = serializeArchive(createArchive(state, 1));
    expect(codeOf(() => parseArchive(text, { maxBytes: 10 }))).toBe('IMPORT_TOO_LARGE');
  });

  it('rejects tampered state and incompatible engine/content versions', () => {
    const state = createWorld({ seed: 'tamper' });
    const archive = createArchive(state, 1);
    const tampered = structuredClone(archive);
    tampered.state.revision = 99;
    expect(codeOf(() => validateArchive(tampered))).toBe('IMPORT_CHECKSUM_MISMATCH');

    const wrongEngine = structuredClone(archive);
    wrongEngine.engineVersion = '0.0.0';
    expect(codeOf(() => validateArchive(wrongEngine))).toBe('IMPORT_INCOMPATIBLE');

    const wrongContent = structuredClone(archive);
    wrongContent.contentManifestHash = `sha256:${'0'.repeat(64)}`;
    expect(codeOf(() => validateArchive(wrongContent))).toBe('IMPORT_INCOMPATIBLE');

    const wrongFormatVersion = structuredClone(archive);
    (wrongFormatVersion as unknown as { formatVersion: number }).formatVersion = 2;
    expect(codeOf(() => validateArchive(wrongFormatVersion))).toBe('IMPORT_INVALID_FORMAT');

    const wrongHashAlgorithm = structuredClone(archive);
    (wrongHashAlgorithm as unknown as { hashAlgorithm: string }).hashAlgorithm = 'sha1';
    expect(codeOf(() => validateArchive(wrongHashAlgorithm))).toBe('IMPORT_INVALID_FORMAT');
  });

  it('[PER-03] measures the import limit in encoded bytes', () => {
    const state = createWorld({ seed: '多字节-byte-limit' });
    const text = serializeArchive(createArchive(state, 1));
    const bytes = new TextEncoder().encode(text).byteLength;
    expect(bytes).toBeGreaterThan(text.length);

    expect(() => parseArchive(text, { maxBytes: bytes })).not.toThrow();
    expect(codeOf(() => parseArchive(text, { maxBytes: bytes - 1 }))).toBe('IMPORT_TOO_LARGE');
    // A code-unit limit would reject a save that fits under the byte limit.
    expect(codeOf(() => parseArchive(text, { maxBytes: text.length }))).toBe('IMPORT_TOO_LARGE');
  });

  it('[CORE-04] rejects identity fields that do not derive from their inputs', () => {
    const state = createWorld({ seed: 'identity-mutation' });
    const cases: Array<{ field: 'worldId' | 'controllerId'; value: string }> = [
      { field: 'worldId', value: 'world_000000000000' },
      { field: 'controllerId', value: 'player_notderived' },
    ];

    for (const item of cases) {
      const tampered = structuredClone(createArchive(state, 1));
      (tampered.state as unknown as Record<string, string>)[item.field] = item.value;
      tampered.checksum = hashWorldState(tampered.state);

      expect(() => assertWorldInvariants(tampered.state)).toThrow(/does not derive/);
      expect(codeOf(() => validateArchive(tampered))).toBe('IMPORT_INVALID_STATE');
    }
  });

  it('[M0-PROP-05] rejects checksum-valid archives with generated derived-identity mutations', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 0xffff_ffff }),
      fc.integer({ min: 1, max: 0xffff_ffff }),
      (seedNumber, replacementNumber) => {
        const state = createWorld({ seed: `identity-property-${seedNumber}` });
        const suffix = replacementNumber.toString(16).padStart(12, '0');
        const replacements = [
          { field: 'worldId', value: `world_${suffix}` },
          { field: 'controllerId', value: `player_${suffix}` },
        ] as const;

        for (const { field, value } of replacements) {
          if (state[field] === value) continue;
          const tampered = structuredClone(createArchive(state, 1));
          (tampered.state as unknown as Record<string, string>)[field] = value;
          tampered.checksum = hashWorldState(tampered.state);
          expect(codeOf(() => validateArchive(tampered))).toBe('IMPORT_INVALID_STATE');
        }
      },
    ), { seed: 20261108, numRuns: 20 });
  });

  it('rejects an archive whose ids do not derive from its seed', () => {
    const state = createWorld({ seed: 'identity-source' });
    const tampered = structuredClone(createArchive(state, 1));
    tampered.state.seed = 'identity-other';
    tampered.checksum = hashWorldState(tampered.state);

    expect(codeOf(() => validateArchive(tampered))).toBe('IMPORT_INVALID_STATE');
    expect(() => validateArchive(tampered)).toThrow(/does not derive/);
  });

  it('rejects schema-valid envelopes whose state fails invariants', () => {
    const state = createWorld({ seed: 'invariant-import' });
    const broken = structuredClone(state);
    broken.tickCount = 7;
    const archive = createArchive(state, 1);
    (archive as unknown as { state: WorldState }).state = broken;
    expect(['IMPORT_INVALID_STATE', 'IMPORT_CHECKSUM_MISMATCH']).toContain(codeOf(() => validateArchive(archive)));
  });

  it('does not mutate the supplied state', () => {
    const state = createWorld({ seed: 'immutable-archive' });
    const before = hashWorldState(state);
    createArchive(state, 1);
    expect(hashWorldState(state)).toBe(before);
  });
});
