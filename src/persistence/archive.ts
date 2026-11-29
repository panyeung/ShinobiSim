import { z } from 'zod';

import { HASH_VERSION, hashCanonical } from '../simulation/core/hash';
import { checkWorldInvariants } from '../simulation/core/invariants';
import { hashWorldState } from '../simulation/core/state';
import { createM1Registry, findContentRegistry } from '../simulation/core/registry';
import {
  ENGINE_VERSION,
  worldStateSchema,
  type WorldState,
} from '../simulation/core/types';

export const SAVE_FORMAT = 'shinobi-chronicles-save' as const;
export const SAVE_FORMAT_VERSION = 1 as const;
export const MAX_ARCHIVE_BYTES = 8 * 1024 * 1024;

export type ImportErrorCode =
  | 'IMPORT_INVALID_JSON'
  | 'IMPORT_TOO_LARGE'
  | 'IMPORT_INVALID_FORMAT'
  | 'IMPORT_INVALID_STATE'
  | 'IMPORT_INCOMPATIBLE'
  | 'IMPORT_CHECKSUM_MISMATCH';

export class ArchiveError extends Error {
  constructor(
    readonly code: ImportErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'ArchiveError';
  }
}

const HASH = /^sha256:[0-9a-f]{64}$/;

const archiveEnvelopeSchema = z
  .object({
    format: z.literal(SAVE_FORMAT),
    formatVersion: z.literal(SAVE_FORMAT_VERSION),
    hashAlgorithm: z.literal(HASH_VERSION),
    engineVersion: z.string().min(1),
    contentManifestHash: z.string().regex(HASH),
    checksum: z.string().regex(HASH),
    exportedAtEpochMs: z.number().int().min(0),
    state: z.unknown(),
  })
  .strict();

type ArchiveEnvelope = z.infer<typeof archiveEnvelopeSchema>;

export interface SaveArchive {
  format: typeof SAVE_FORMAT;
  formatVersion: typeof SAVE_FORMAT_VERSION;
  hashAlgorithm: typeof HASH_VERSION;
  engineVersion: string;
  contentManifestHash: string;
  checksum: string;
  exportedAtEpochMs: number;
  state: WorldState;
}

export function createArchive(state: WorldState, exportedAtEpochMs: number): SaveArchive {
  if (!Number.isInteger(exportedAtEpochMs) || exportedAtEpochMs < 0) {
    throw new RangeError(`Invalid export timestamp: ${String(exportedAtEpochMs)}`);
  }
  // Browser UI and simulation worker are separate JavaScript realms. The
  // worker-created manifest may reach the UI before that realm has registered
  // its built-in M1 definitions, so archive validation must install them here.
  if (state.engineVersion === ENGINE_VERSION && !findContentRegistry(state.content.hash)) createM1Registry();
  const parsed = worldStateSchema.parse(state);
  const problems = checkWorldInvariants(parsed);
  if (problems.length > 0) {
    throw new Error(`Cannot export an invalid world: ${problems.join('; ')}`);
  }

  return {
    format: SAVE_FORMAT,
    formatVersion: SAVE_FORMAT_VERSION,
    hashAlgorithm: HASH_VERSION,
    engineVersion: parsed.engineVersion,
    contentManifestHash: parsed.content.hash,
    checksum: hashWorldState(parsed),
    exportedAtEpochMs,
    state: structuredClone(parsed),
  };
}

export function serializeArchive(archive: SaveArchive): string {
  return JSON.stringify(archive);
}

/**
 * Validates a parsed archive without touching storage. Compatibility is checked
 * before the state payload so a future engine is rejected explicitly rather
 * than through a confusing schema error.
 */
export function validateArchive(value: unknown): WorldState {
  if (typeof value !== 'object' || value === null) {
    throw new ArchiveError('IMPORT_INVALID_FORMAT', 'Save archive must be a JSON object');
  }
  const candidate = value as Record<string, unknown>;
  if (candidate.format !== SAVE_FORMAT || candidate.formatVersion !== SAVE_FORMAT_VERSION) {
    throw new ArchiveError('IMPORT_INVALID_FORMAT', 'Unrecognized save format or format version');
  }

  const envelopeResult = archiveEnvelopeSchema.safeParse(value);
  if (!envelopeResult.success) {
    const detail = envelopeResult.error.issues
      .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new ArchiveError('IMPORT_INVALID_FORMAT', `Save envelope is invalid: ${detail}`);
  }
  const envelope: ArchiveEnvelope = envelopeResult.data;

  if (envelope.engineVersion !== ENGINE_VERSION) {
    throw new ArchiveError(
      'IMPORT_INCOMPATIBLE',
      `Save requires engine ${envelope.engineVersion}; this build is ${ENGINE_VERSION}`,
    );
  }
  if (envelope.hashAlgorithm !== HASH_VERSION) {
    throw new ArchiveError(
      'IMPORT_INCOMPATIBLE',
      `Save uses hash algorithm ${envelope.hashAlgorithm}; this build uses ${HASH_VERSION}`,
    );
  }

  const stateResult = worldStateSchema.safeParse(envelope.state);
  if (!stateResult.success) {
    const detail = stateResult.error.issues
      .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
      .join('; ');
    throw new ArchiveError('IMPORT_INVALID_STATE', `Save state is invalid: ${detail}`);
  }
  const state = stateResult.data;

  if (state.engineVersion === ENGINE_VERSION && !findContentRegistry(state.content.hash)) createM1Registry();

  if (state.content.hash !== envelope.contentManifestHash) {
    throw new ArchiveError(
      'IMPORT_INCOMPATIBLE',
      'Save content manifest does not match the archived world',
    );
  }
  const problems = checkWorldInvariants(state);
  if (problems.length > 0) {
    throw new ArchiveError('IMPORT_INVALID_STATE', `Save state violates invariants: ${problems.join('; ')}`);
  }
  if (hashWorldState(state) !== envelope.checksum) {
    throw new ArchiveError('IMPORT_CHECKSUM_MISMATCH', 'Save checksum does not match its state');
  }
  return state;
}

export function parseArchive(text: string, options: { maxBytes?: number } = {}): WorldState {
  const maxBytes = options.maxBytes ?? MAX_ARCHIVE_BYTES;
  if (new TextEncoder().encode(text).byteLength > maxBytes) {
    throw new ArchiveError('IMPORT_TOO_LARGE', `Save is larger than the ${maxBytes} byte import limit`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    throw new ArchiveError('IMPORT_INVALID_JSON', 'Save is not valid JSON');
  }
  return validateArchive(raw);
}

/** Exposed so persistence can verify a stored checksum without re-exporting. */
export function archiveChecksum(state: WorldState): string {
  return hashCanonical(state);
}
