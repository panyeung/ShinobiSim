import { describe, expect, it } from 'vitest';

import { executeCommand } from '../../src/simulation/core/engine';
import { assertWorldInvariants } from '../../src/simulation/core/invariants';
import { createWorld, hashWorldState } from '../../src/simulation/core/state';
import type { WorldState } from '../../src/simulation/core/types';
import {
  ArchiveError,
  createArchive,
  parseArchive,
  serializeArchive,
  validateArchive,
} from '../../src/persistence/archive';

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
