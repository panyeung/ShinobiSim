/**
 * M11 native integrity evidence from the product's own read-only export (D64).
 *
 * The `shinobi-ui-save` v1 envelope written by the export button wraps the
 * unchanged engine-native portable archive (M6: UTF-8 JSON text; M9: gzip or
 * plain JSON bytes). This module decodes that envelope inside the smoke tool —
 * no `window` test hook, no new `ui.read.v1` kind, no technical id in the
 * ordinary UI — and extracts the native integrity fields required by B08 and
 * M10 QA §4 rows 02/03/06/07/08:
 *
 *   stateHash       = archive `checksum` (`hashCanonical(state)`, same value as
 *                     `hashM6WorldState`/`hashM9WorldState`)
 *   historyChecksum = `objectiveHistory.checksum`
 *   eventCount      = `objectiveHistory.events.length`
 *   headSequence    = `objectiveHistory.headSequence`
 *   schemaVersion   = `state.schemaVersion`
 *   engineVersion   = archive `engineVersion`
 *
 * Rejection is fail-closed: a malformed envelope, unknown engine, bad base64,
 * undecodable gzip or missing/non-integer integrity field throws instead of
 * returning placeholder values.
 */
import { gunzipSync } from 'node:zlib';

import { m6PortableHistoryChecksum } from '../../src/persistence/m6Archive';
import { hashCanonical } from '../../src/simulation/core/hash';

export const M11_ARCHIVE_ENVELOPE_FORMAT = 'shinobi-ui-save';
export const M11_ARCHIVE_ENVELOPE_VERSION = 1;
export const M11_ARCHIVE_ENVELOPE_ENGINES = ['m6', 'm9'] as const;

export type M11ArchiveEngine = (typeof M11_ARCHIVE_ENVELOPE_ENGINES)[number];

export interface M11ArchiveEvidence {
  readonly engine: M11ArchiveEngine;
  readonly engineVersion: string;
  readonly schemaVersion: number;
  readonly stateHash: string;
  readonly historyChecksum: string;
  readonly eventCount: number;
  readonly headSequence: number;
}

export interface M11EscapeEventEvidence {
  readonly type: 'captive_escape_succeeded' | 'captive_escape_failed';
  readonly captiveCharacterId: string;
  readonly captorCharacterId: string;
  readonly chanceBP: number;
  readonly rollBP: number | null;
  readonly attemptMonthIndex: number;
}

const ENVELOPE_KEYS = new Set([
  'format',
  'formatVersion',
  'engine',
  'label',
  'sourceBranchLabel',
  'payloadEncoding',
  'payload',
]);

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string' || value.length === 0) {
    throw new Error(`archive evidence: ${field} must be a non-empty string`);
  }
  return value;
}

function requireInteger(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`archive evidence: ${field} must be a non-negative safe integer`);
  }
  return value;
}

/** Strict canonical base64 decode (padding required, alphabet-only). */
export function decodeCanonicalBase64(text: string): Buffer {
  if (typeof text !== 'string' || text.length === 0 || text.length % 4 !== 0) {
    throw new Error('archive evidence: payload is not canonical base64');
  }
  const bytes = Buffer.from(text, 'base64');
  if (bytes.byteLength === 0 || bytes.toString('base64') !== text) {
    throw new Error('archive evidence: payload is not canonical base64');
  }
  return bytes;
}

function nativeArchiveText(engine: M11ArchiveEngine, payload: Buffer): string {
  if (engine === 'm6') return payload.toString('utf8');
  // M9 archive bytes are gzip when the runtime had CompressionStream, else plain JSON.
  if (payload.byteLength >= 2 && payload[0] === 0x1f && payload[1] === 0x8b) {
    return gunzipSync(payload).toString('utf8');
  }
  return payload.toString('utf8');
}

/** Decodes a `shinobi-ui-save` v1 export text into its envelope + native archive object. */
export function decodeArchiveDocument(envelopeText: string): {
  readonly envelope: Record<string, unknown>;
  readonly native: Record<string, unknown>;
} {
  if (typeof envelopeText !== 'string' || envelopeText.length === 0) {
    throw new Error('archive evidence: export text is empty');
  }
  let envelope: unknown;
  try {
    envelope = JSON.parse(envelopeText);
  } catch (error) {
    throw new Error(`archive evidence: envelope is not valid JSON (${error instanceof Error ? error.message : String(error)})`, { cause: error });
  }
  if (!isRecord(envelope)) throw new Error('archive evidence: envelope root must be an object');
  if (envelope.format !== M11_ARCHIVE_ENVELOPE_FORMAT) {
    throw new Error(`archive evidence: unexpected format ${JSON.stringify(envelope.format)}`);
  }
  for (const key of Object.keys(envelope)) {
    if (!ENVELOPE_KEYS.has(key)) throw new Error(`archive evidence: unknown envelope field ${key}`);
  }
  if (envelope.formatVersion !== M11_ARCHIVE_ENVELOPE_VERSION) {
    throw new Error(`archive evidence: unsupported envelope version ${String(envelope.formatVersion)}`);
  }
  const engine = envelope.engine;
  if (engine !== 'm6' && engine !== 'm9') {
    throw new Error(`archive evidence: unsupported engine ${JSON.stringify(engine)}`);
  }
  if (envelope.payloadEncoding !== 'base64') {
    throw new Error(`archive evidence: payloadEncoding must be base64`);
  }
  requireString(envelope.label, 'label');
  requireString(envelope.sourceBranchLabel, 'sourceBranchLabel');
  const payload = decodeCanonicalBase64(requireString(envelope.payload, 'payload'));
  let native: unknown;
  try {
    native = JSON.parse(nativeArchiveText(engine, payload));
  } catch (error) {
    throw new Error(`archive evidence: native archive is not readable JSON (${error instanceof Error ? error.message : String(error)})`, { cause: error });
  }
  if (!isRecord(native)) throw new Error('archive evidence: native archive root must be an object');
  return { envelope, native };
}

/** Decodes a `shinobi-ui-save` v1 export text into its native integrity evidence. */
export function decodeArchiveEvidence(envelopeText: string): M11ArchiveEvidence {
  const { envelope, native } = decodeArchiveDocument(envelopeText);
  const engine = envelope.engine as M11ArchiveEngine;
  const engineVersion = requireString(native.engineVersion, 'engineVersion');
  const stateHash = requireString(native.checksum, 'checksum');
  if (!isRecord(native.state)) throw new Error('archive evidence: native state is missing');
  const schemaVersion = requireInteger(native.state.schemaVersion, 'state.schemaVersion');
  if (!isRecord(native.objectiveHistory)) throw new Error('archive evidence: objectiveHistory is missing');
  const historyChecksum = requireString(native.objectiveHistory.checksum, 'objectiveHistory.checksum');
  const headSequence = requireInteger(native.objectiveHistory.headSequence, 'objectiveHistory.headSequence');
  if (!Array.isArray(native.objectiveHistory.events)) {
    throw new Error('archive evidence: objectiveHistory.events must be an array');
  }
  const eventCount = native.objectiveHistory.events.length;
  return Object.freeze({
    engine,
    engineVersion,
    schemaVersion,
    stateHash,
    historyChecksum,
    eventCount,
    headSequence,
  });
}

/** Native history escape events (preflight chance must equal the engine event `chanceBP`). */
export function decodeArchiveEscapeEvents(envelopeText: string): readonly M11EscapeEventEvidence[] {
  const { native } = decodeArchiveDocument(envelopeText);
  if (!isRecord(native.objectiveHistory) || !Array.isArray(native.objectiveHistory.events)) {
    throw new Error('archive evidence: objectiveHistory.events must be an array');
  }
  const events: M11EscapeEventEvidence[] = [];
  for (const raw of native.objectiveHistory.events) {
    if (!isRecord(raw)) continue;
    if (raw.type !== 'captive_escape_succeeded' && raw.type !== 'captive_escape_failed') continue;
    if (!isRecord(raw.payload)) continue;
    const payload = raw.payload;
    events.push(Object.freeze({
      type: raw.type,
      captiveCharacterId: requireString(payload.captiveCharacterId, 'escape.captiveCharacterId'),
      captorCharacterId: requireString(payload.captorCharacterId, 'escape.captorCharacterId'),
      chanceBP: requireInteger(payload.chanceBP, 'escape.chanceBP'),
      rollBP: payload.rollBP === null || payload.rollBP === undefined
        ? null
        : requireInteger(payload.rollBP, 'escape.rollBP'),
      attemptMonthIndex: requireInteger(payload.attemptMonthIndex, 'escape.attemptMonthIndex'),
    }));
  }
  return Object.freeze(events);
}

/**
 * Staged M6 sample for B10's escape path (M11_TEST_PLAN §1 `staged` evidence):
 * takes a real exported M6 archive from a month that has no combat execution
 * yet, appends one native `combat_capture_created` history event making the
 * controlled character a captive of another living character (plus the matching
 * health projection, counters, rolling event window, history checksum and
 * state checksum), and re-wraps the envelope under a label containing `staged`.
 * The archive still has to pass the product's own import validation in the
 * browser; nothing is written to storage directly.
 */
export function buildStagedCaptiveArchive(
  envelopeText: string,
  label: string,
): {
  readonly text: string;
  readonly controlledCharacterId: string;
  readonly captorCharacterId: string;
  readonly predictedChanceBP: number;
} {
  const { envelope, native } = decodeArchiveDocument(envelopeText);
  if (envelope.engine !== 'm6') throw new Error('staged captive archive: only m6 worlds are supported');
  if (!isRecord(native.state)) throw new Error('staged captive archive: native state is missing');
  if (!isRecord(native.objectiveHistory)) throw new Error('staged captive archive: native objectiveHistory is missing');
  const state = native.state;
  const history = native.objectiveHistory;
  const politics = state.politics;
  const characters = state.characters;
  const healthByCharacterId = state.healthByCharacterId;
  const clock = state.clock;
  const stateEvents = state.events;
  const historyEvents = history.events;
  if (!isRecord(politics) || !Array.isArray(characters) || !isRecord(healthByCharacterId)
    || !isRecord(clock) || !Array.isArray(stateEvents) || !Array.isArray(historyEvents)) {
    throw new Error('staged captive archive: unexpected M6 state shape');
  }
  const controlledCharacterId = requireString(politics.controlledCharacterId, 'state.politics.controlledCharacterId');
  const monthIndex = requireInteger(clock.monthIndex, 'state.clock.monthIndex');
  if (monthIndex < 1) {
    throw new Error(`staged captive archive: world must be at month >= 1 (got ${String(monthIndex)}; month 0 forbids combat commands)`);
  }
  const eventSequence = requireInteger(state.eventSequence, 'state.eventSequence');
  const combatEncounters = state.currentMonthCombatEncounterCount;
  if (typeof combatEncounters !== 'number' || combatEncounters !== 0) {
    throw new Error('staged captive archive: the source export must come from a month without a combat encounter');
  }
  if (historyEvents.some((event) => isRecord(event) && event.monthIndex === monthIndex && event.budgetClass === 'combat')) {
    throw new Error('staged captive archive: the source export current month already has combat events');
  }
  const commandExecutionIds = state.currentMonthCommandExecutionIds;
  if (!Array.isArray(commandExecutionIds) || !commandExecutionIds.every((entry) => typeof entry === 'string')) {
    throw new Error('staged captive archive: state.currentMonthCommandExecutionIds is invalid');
  }
  const controlledHealth = healthByCharacterId[controlledCharacterId];
  if (!isRecord(controlledHealth)) throw new Error('staged captive archive: controlled character health is missing');
  if (controlledHealth.captivity !== null && controlledHealth.captivity !== undefined) {
    throw new Error('staged captive archive: controlled character is already a captive');
  }
  const attributeOf = (id: string, key: string): number => {
    const character = characters.find((entry) => isRecord(entry) && entry.characterId === id);
    if (!isRecord(character) || !isRecord(character.attributes)) return 0;
    const value = character.attributes[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  };
  const locationOf = (id: string): string | null => {
    const character = characters.find((entry) => isRecord(entry) && entry.characterId === id);
    if (!isRecord(character) || typeof character.locationId !== 'string') return null;
    return character.locationId;
  };
  const captiveAgility = attributeOf(controlledCharacterId, 'agility');
  let captorCharacterId: string | null = null;
  let captorLocationId: string | null = null;
  let predictedChanceBP = 0;
  for (const candidate of characters) {
    if (!isRecord(candidate)) continue;
    const id = candidate.characterId;
    if (typeof id !== 'string' || id === controlledCharacterId || candidate.status !== 'living') continue;
    const health = healthByCharacterId[id];
    if (!isRecord(health)) continue;
    if (health.captivity !== null && health.captivity !== undefined) continue;
    const locationId = locationOf(id);
    if (locationId === null) continue;
    const guardAgility = attributeOf(id, 'agility');
    const chance = Math.max(500, Math.min(9000, 5000 + Math.floor((captiveAgility - guardAgility) / 2) - 1000));
    if (captorCharacterId === null || chance > predictedChanceBP) {
      captorCharacterId = id;
      captorLocationId = locationId;
      predictedChanceBP = chance;
    }
  }
  if (captorCharacterId === null || captorLocationId === null) {
    throw new Error('staged captive archive: no living captor candidate');
  }
  const nextSequence = eventSequence + 1;
  const captureSequence = nextSequence + 1;
  const commandId = 'ui-m6-staged-capture-b10-1';
  const encounterId = 'encounter_0b10c0ffee01';
  const characterRefs = [
    { kind: 'character' as const, id: captorCharacterId },
    { kind: 'character' as const, id: controlledCharacterId },
  ].sort((left, right) => left.id.localeCompare(right.id));
  const arenaId = 'shinobi-m4:arena-p1';
  const startedEvent = {
    eventFormatVersion: 6,
    id: `evt_${nextSequence.toString(36).padStart(6, '0')}`,
    monthIndex,
    sequence: nextSequence,
    participants: [...characterRefs, { kind: 'province' as const, id: captorLocationId }],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'combat',
    commandExecutionId: commandId,
    type: 'combat_encounter_started',
    payload: {
      encounterId,
      provinceId: captorLocationId,
      arenaId,
      mode: 'hostile',
      objectiveKind: 'defeat',
      objectiveCharacterId: null,
      allyIds: [controlledCharacterId],
      opponentIds: [captorCharacterId],
      initialDistance: 'middle',
    },
  };
  const captureEvent = {
    eventFormatVersion: 6,
    id: `evt_${captureSequence.toString(36).padStart(6, '0')}`,
    monthIndex,
    sequence: captureSequence,
    participants: [...characterRefs, { kind: 'province' as const, id: captorLocationId }],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'combat',
    commandExecutionId: commandId,
    type: 'combat_capture_created',
    payload: {
      encounterId,
      provinceId: captorLocationId,
      captorCharacterId,
      captiveCharacterId: controlledCharacterId,
      capturedMonthIndex: monthIndex,
    },
  };
  const nextHistoryWithoutChecksum: Record<string, unknown> = {
    ...history,
    headSequence: captureSequence,
    events: [...historyEvents, startedEvent, captureEvent],
  };
  delete nextHistoryWithoutChecksum.checksum;
  const historyChecksum = m6PortableHistoryChecksum(
    nextHistoryWithoutChecksum as Parameters<typeof m6PortableHistoryChecksum>[0],
  );
  const nextHistory = { ...nextHistoryWithoutChecksum, checksum: historyChecksum };
  const nextHealth = {
    ...controlledHealth,
    captivity: { captorCharacterId, capturedMonthIndex: monthIndex },
    lastEscapeAttemptMonthIndex: null,
  };
  const nextState = {
    ...state,
    eventSequence: captureSequence,
    events: [...stateEvents, startedEvent, captureEvent],
    currentMonthEventCount: requireInteger(state.currentMonthEventCount, 'state.currentMonthEventCount') + 2,
    currentMonthCombatEncounterCount: 1,
    currentMonthCommandExecutionIds: [...commandExecutionIds, commandId].sort((left, right) => (left < right ? -1 : left > right ? 1 : 0)),
    healthByCharacterId: { ...healthByCharacterId, [controlledCharacterId]: nextHealth },
  };
  const nextNative = {
    ...native,
    checksum: hashCanonical(nextState),
    state: nextState,
    objectiveHistory: nextHistory,
  };
  const payloadBytes = Buffer.from(JSON.stringify(nextNative), 'utf8');
  const nextEnvelope = {
    ...envelope,
    label,
    payload: payloadBytes.toString('base64'),
  };
  return {
    text: JSON.stringify(nextEnvelope),
    controlledCharacterId,
    captorCharacterId,
    predictedChanceBP,
  };
}

const EVIDENCE_FIELDS: readonly (keyof M11ArchiveEvidence)[] = Object.freeze([
  'engine',
  'engineVersion',
  'schemaVersion',
  'stateHash',
  'historyChecksum',
  'eventCount',
  'headSequence',
]);

/** Field-by-field comparison used across checkpoints; empty means identical. */
export function archiveEvidenceMismatches(
  left: M11ArchiveEvidence,
  right: M11ArchiveEvidence,
): readonly string[] {
  const mismatches: string[] = [];
  for (const field of EVIDENCE_FIELDS) {
    if (left[field] !== right[field]) mismatches.push(`${field}: ${String(left[field])} != ${String(right[field])}`);
  }
  return mismatches;
}

/** True when every integrity field (including engine/schema identity) is identical. */
export function archiveEvidenceEqual(left: M11ArchiveEvidence, right: M11ArchiveEvidence): boolean {
  return archiveEvidenceMismatches(left, right).length === 0;
}

/** Short human-readable summary for report assertions/tool logs. */
export function formatArchiveEvidence(evidence: M11ArchiveEvidence): string {
  return `${evidence.engine}/${evidence.engineVersion}/schema${evidence.schemaVersion} state=${evidence.stateHash.slice(0, 24)}… history=${evidence.historyChecksum.slice(0, 24)}… events=${evidence.eventCount} head=${evidence.headSequence}`;
}
