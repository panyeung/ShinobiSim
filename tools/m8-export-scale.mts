/**
 * M8 export-scale harness (M8-C10 / S-D / M8-T-23 / M8-AC-07 / M8-P-11).
 *
 * Fixed seed `m8-export-scale-1`: creates a fresh M8 world, advances the real
 * engine to month 868, spot-checks gzip export at month 697 (the M7 R3
 * failure point), then exports the full archive, decodes + parses + validates
 * the round trip, writes the `.shinobi.gz` file for the C11 browser QA import
 * and records bytes / sha256 / document bytes / events / last event / hash /
 * encode+decode timings. Month 868 document/file caps and round-trip equality
 * are hard failures; the soft target times are recorded disclosure only.
 */
import { createHash } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { isDeepStrictEqual } from 'node:util';

import { advanceM8Month } from '../src/simulation/core/m8Engine';
import { createM8ContentRegistry } from '../src/simulation/core/m8Content';
import { hashM8WorldState } from '../src/simulation/core/m8State';
import {
  M8_LEGENDS_KINDS,
  M8_LEGENDS_MAX_ENTRIES_PER_KIND,
  M8_MAX_PORTABLE_DOCUMENT_BYTES,
  M8_MAX_PORTABLE_FILE_BYTES,
  type M8ArchiveEvent,
} from '../src/simulation/core/m8Types';
import { createM8World } from '../src/simulation/core/m8WorldCreation';
import {
  decodeM8PortableArchive,
  encodeM8PortableArchive,
  m8PortableFileName,
  parseM8PortableArchive,
} from '../src/persistence/m8Archive';
import {
  legendsEntryQuery,
  legendsListQuery,
  legendsOverviewQuery,
} from '../src/simulation/core/m8Queries';
import { measureJsonUtf8Bytes } from './m5-harness';
import {
  checkM8MonthInvariants,
  createM8PortableArchiveForState,
  m8EnvironmentInfo,
  m8NextArchive,
  type M8ScenarioCheck,
} from './m8-scenario-lib';

export const M8_EXPORT_SCALE_SEED = 'm8-export-scale-1';
export const M8_EXPORT_SCALE_TARGET_MONTH = 868;
export const M8_EXPORT_SCALE_SPOT_MONTH = 697;
const DEFAULT_OUTPUT_DIR = 'artifacts/m8-scenarios/export-scale-868';
const EXPORTED_AT_EPOCH_MS = 1_700_000_000_000;
const LEGENDS_868_SOFT_TARGET_MS = 5000;
const ENCODE_SOFT_TARGET_MS = 60_000;
const DECODE_SOFT_TARGET_MS = 120_000;
const HASH_RE = /^sha256:[a-f0-9]{64}$/;
const HEX64_RE = /^[a-f0-9]{64}$/;
const REGISTRY = createM8ContentRegistry();

export interface M8ExportScaleCliOptions {
  readonly outputDir: string;
  readonly help: boolean;
}

export interface M8ExportScaleRoundTripInput {
  readonly stateHashBefore: string;
  readonly stateHashAfter: string;
  readonly eventsBefore: readonly unknown[];
  readonly eventsAfter: readonly unknown[];
}

function recordOf(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : {};
}

function arrayOf(value: unknown): readonly unknown[] {
  return Array.isArray(value) ? value : [];
}

function stringOf(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function numberOf(value: unknown): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : Number.NaN;
}

export function parseM8ExportScaleArgs(args: readonly string[]): M8ExportScaleCliOptions {
  let outputDir = DEFAULT_OUTPUT_DIR;
  let help = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === '--help' || arg === '-h') {
      help = true;
    } else if (arg === '--output-dir') {
      const value = args[index + 1];
      if (value === undefined || value.startsWith('--')) throw new Error('--output-dir requires a value');
      index += 1;
      outputDir = value;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return { outputDir, help };
}

export function helpText(): string {
  return [
    'Usage: npm run m8:export-scale -- [--output-dir artifacts/m8-scenarios/export-scale-868] [--help]',
    '',
    'Fixed seed m8-export-scale-1: creates a fresh M8 world, advances the real engine to month 868,',
    'spot-checks gzip export at month 697 (no longer EXPORT_TOO_LARGE), exports the full archive,',
    'decodes/parses/validates the round trip, writes <output-dir>/<name>.shinobi.gz for the C11',
    'browser QA import and writes report.json + report.md into the same directory.',
    'Hard asserts: file <= 16 MiB, document <= 64 MiB, event array deep-equal, no duplicate events.',
    `Soft targets (recorded, not failure gates): encode <= ${ENCODE_SOFT_TARGET_MS / 1000}s, import <= ${DECODE_SOFT_TARGET_MS / 1000}s, Legends 868 query <= ${LEGENDS_868_SOFT_TARGET_MS / 1000}s.`,
  ].join('\n');
}

function eventSequenceOf(event: unknown): unknown {
  return recordOf(event).sequence;
}

function eventIdOf(event: unknown): unknown {
  return recordOf(event).id;
}

export function validateM8DecodedRoundTrip(input: M8ExportScaleRoundTripInput): string[] {
  const problems: string[] = [];
  if (typeof input.stateHashBefore !== 'string' || !HASH_RE.test(input.stateHashBefore)) {
    problems.push('stateHashBefore must be a sha256 hash');
  }
  if (typeof input.stateHashAfter !== 'string' || !HASH_RE.test(input.stateHashAfter)) {
    problems.push('stateHashAfter must be a sha256 hash');
  } else if (input.stateHashBefore !== input.stateHashAfter) {
    problems.push(`state hash mismatch: before=${input.stateHashBefore} after=${input.stateHashAfter}`);
  }
  if (!Array.isArray(input.eventsBefore) || !Array.isArray(input.eventsAfter)) {
    problems.push('events arrays must be provided');
    return problems;
  }
  if (input.eventsBefore.length !== input.eventsAfter.length) {
    problems.push(`events length mismatch: before=${input.eventsBefore.length} after=${input.eventsAfter.length}`);
  }
  const sequences = new Set<unknown>();
  const ids = new Set<unknown>();
  let duplicateSequence = false;
  let duplicateId = false;
  for (const event of input.eventsAfter) {
    const sequence = eventSequenceOf(event);
    const id = eventIdOf(event);
    if (typeof sequence === 'number') {
      if (sequences.has(sequence)) duplicateSequence = true;
      sequences.add(sequence);
    }
    if (typeof id === 'string') {
      if (ids.has(id)) duplicateId = true;
      ids.add(id);
    }
  }
  if (duplicateSequence) problems.push('duplicate event sequence in decoded events');
  if (duplicateId) problems.push('duplicate event id in decoded events');
  for (let index = 1; index < input.eventsAfter.length; index += 1) {
    const previous = eventSequenceOf(input.eventsAfter[index - 1]);
    const current = eventSequenceOf(input.eventsAfter[index]);
    if (typeof previous === 'number' && typeof current === 'number' && current !== previous + 1) {
      problems.push(`decoded events are not contiguous at index ${index}: ${previous} -> ${current}`);
      break;
    }
  }
  if (input.eventsBefore.length === input.eventsAfter.length && !isDeepStrictEqual(input.eventsBefore, input.eventsAfter)) {
    problems.push('decoded events are not deep-equal to the original events');
  }
  return problems;
}

export function validateM8ExportScaleReport(report: unknown): string[] {
  const problems: string[] = [];
  const shape = recordOf(report);
  if (shape.schemaVersion !== 'm8-export-scale-report@1') {
    problems.push('schemaVersion must be m8-export-scale-report@1');
  }
  if (shape.scenario !== 'export-scale-868') problems.push('scenario must be export-scale-868');
  if (shape.evidenceKind !== 'deterministic-seed') problems.push('evidenceKind must be deterministic-seed');
  if (shape.seed !== M8_EXPORT_SCALE_SEED) problems.push(`seed must be ${M8_EXPORT_SCALE_SEED}`);
  if (shape.targetMonth !== M8_EXPORT_SCALE_TARGET_MONTH) {
    problems.push(`targetMonth must be ${M8_EXPORT_SCALE_TARGET_MONTH}`);
  }
  if (shape.spotMonth !== M8_EXPORT_SCALE_SPOT_MONTH) {
    problems.push(`spotMonth must be ${M8_EXPORT_SCALE_SPOT_MONTH}`);
  }
  const checks = arrayOf(shape.checks).map(recordOf);
  if (checks.length === 0) problems.push('checks must carry at least one check');
  for (const [index, item] of checks.entries()) {
    if (typeof item.id !== 'string' || item.id.length === 0) problems.push(`checks[${index}].id must be a string`);
    if (typeof item.ok !== 'boolean') problems.push(`checks[${index}].ok must be boolean`);
    if (typeof item.detail !== 'string') problems.push(`checks[${index}].detail must be a string`);
  }
  const invariantFailures = arrayOf(shape.invariantFailures);
  if (invariantFailures.some((entry) => typeof entry !== 'string')) {
    problems.push('invariantFailures must be a string array');
  }
  const allChecksOk = checks.length > 0 && checks.every((item) => item.ok === true);
  const expectedStatus = allChecksOk && invariantFailures.length === 0 ? 'passed' : 'failed';
  if (shape.status !== expectedStatus) {
    problems.push(`status ${String(shape.status)} inconsistent with checks/invariants (expected ${expectedStatus})`);
  }
  const environment = recordOf(shape.environment);
  for (const field of ['node', 'platform', 'timestamp', 'head', 'command']) {
    if (typeof environment[field] !== 'string' || (environment[field] as string).length === 0) {
      problems.push(`environment.${field} must be a non-empty string`);
    }
  }
  const months = recordOf(shape.months);
  if (!(numberOf(months.buildMs) >= 0)) problems.push('months.buildMs must be a non-negative number');
  if (months.monthsAdvanced !== M8_EXPORT_SCALE_TARGET_MONTH) {
    problems.push(`months.monthsAdvanced must be ${M8_EXPORT_SCALE_TARGET_MONTH}`);
  }
  if (months.finalMonthIndex !== M8_EXPORT_SCALE_TARGET_MONTH) {
    problems.push(`months.finalMonthIndex must be ${M8_EXPORT_SCALE_TARGET_MONTH}`);
  }
  if (!(numberOf(months.finalRevision) > 0)) problems.push('months.finalRevision must be positive');
  if (!HASH_RE.test(stringOf(months.hash))) problems.push('months.hash must be a sha256 hash');
  if (stringOf(months.lastEventId).length === 0) problems.push('months.lastEventId must be non-empty');
  if (!(numberOf(months.lastEventSequence) > 0)) problems.push('months.lastEventSequence must be positive');
  if (!(numberOf(months.fullHistoryEvents) > 0)) problems.push('months.fullHistoryEvents must be positive');
  if (!(numberOf(months.retainedStateEvents) > 0)) problems.push('months.retainedStateEvents must be positive');
  if (!(numberOf(months.archiveFloorSequence) >= 1)) problems.push('months.archiveFloorSequence must be >= 1');
  if (!(numberOf(months.legacyEventsUnavailable) >= 0)) {
    problems.push('months.legacyEventsUnavailable must be >= 0');
  }
  const spotCheck = recordOf(months.spotCheck);
  if (spotCheck.month !== M8_EXPORT_SCALE_SPOT_MONTH) {
    problems.push(`months.spotCheck.month must be ${M8_EXPORT_SCALE_SPOT_MONTH}`);
  }
  if (spotCheck.exported !== true || spotCheck.error !== null) {
    problems.push(`months.spotCheck must export without EXPORT_TOO_LARGE (exported=${String(spotCheck.exported)}, error=${String(spotCheck.error)})`);
  }
  if (!(numberOf(spotCheck.fileBytes) > 0 && numberOf(spotCheck.fileBytes) <= M8_MAX_PORTABLE_FILE_BYTES)) {
    problems.push('months.spotCheck.fileBytes must be 1..M8_MAX_PORTABLE_FILE_BYTES');
  }
  if (!HEX64_RE.test(stringOf(spotCheck.sha256))) problems.push('months.spotCheck.sha256 must be 64 hex chars');
  if (!(numberOf(spotCheck.encodeMs) >= 0)) problems.push('months.spotCheck.encodeMs must be a non-negative number');

  const exported = recordOf(shape.exportResult);
  if (stringOf(exported.fileName).length === 0) problems.push('exportResult.fileName must be non-empty');
  if (stringOf(exported.filePath).length === 0) problems.push('exportResult.filePath must be non-empty');
  const fileBytes = numberOf(exported.fileBytes);
  if (!(Number.isSafeInteger(fileBytes) && fileBytes > 0)) {
    problems.push('exportResult.fileBytes must be a positive integer');
  } else if (fileBytes > M8_MAX_PORTABLE_FILE_BYTES) {
    problems.push(`exportResult.fileBytes ${fileBytes} exceeds ${M8_MAX_PORTABLE_FILE_BYTES}`);
  }
  const documentBytes = numberOf(exported.documentBytes);
  if (!(Number.isSafeInteger(documentBytes) && documentBytes > 0)) {
    problems.push('exportResult.documentBytes must be a positive integer');
  } else if (documentBytes > M8_MAX_PORTABLE_DOCUMENT_BYTES) {
    problems.push(`exportResult.documentBytes ${documentBytes} exceeds ${M8_MAX_PORTABLE_DOCUMENT_BYTES}`);
  }
  if (!HEX64_RE.test(stringOf(exported.sha256))) problems.push('exportResult.sha256 must be 64 hex chars');
  if (exported.gzipMagic !== true) problems.push('exportResult.gzipMagic must be true');
  if (exported.compression !== 'gzip') problems.push('exportResult.compression must be gzip');
  for (const field of ['encodeMs', 'decodeMs', 'parseMs']) {
    if (!(numberOf(exported[field]) >= 0)) problems.push(`exportResult.${field} must be a non-negative number`);
  }
  if (exported.maxFileBytes !== M8_MAX_PORTABLE_FILE_BYTES) {
    problems.push(`exportResult.maxFileBytes must be ${M8_MAX_PORTABLE_FILE_BYTES}`);
  }
  if (exported.maxDocumentBytes !== M8_MAX_PORTABLE_DOCUMENT_BYTES) {
    problems.push(`exportResult.maxDocumentBytes must be ${M8_MAX_PORTABLE_DOCUMENT_BYTES}`);
  }

  const roundTrip = recordOf(shape.roundTrip);
  for (const field of ['stateHashBefore', 'stateHashAfter']) {
    if (!HASH_RE.test(stringOf(roundTrip[field]))) problems.push(`roundTrip.${field} must be a sha256 hash`);
  }
  if (roundTrip.stateHashBefore !== roundTrip.stateHashAfter) {
    problems.push('roundTrip.stateHashBefore and stateHashAfter must match');
  }
  if (!(numberOf(roundTrip.eventsBefore) > 0)) problems.push('roundTrip.eventsBefore must be positive');
  if (numberOf(roundTrip.eventsAfter) !== numberOf(roundTrip.eventsBefore)) {
    problems.push('roundTrip.eventsAfter must equal eventsBefore');
  }
  for (const field of ['eventsDeepEqual', 'stateDeepEqual', 'noDuplicateSequences', 'noDuplicateIds', 'contiguous']) {
    if (roundTrip[field] !== true) problems.push(`roundTrip.${field} must be true`);
  }

  const legends = recordOf(shape.legends868);
  for (const field of ['overviewMs', 'listMs', 'entryMs']) {
    if (!(numberOf(legends[field]) >= 0)) problems.push(`legends868.${field} must be a non-negative number`);
  }
  const kindCounts = recordOf(legends.kindCounts);
  for (const kind of M8_LEGENDS_KINDS) {
    const count = numberOf(kindCounts[kind]);
    if (!(Number.isSafeInteger(count) && count >= 0 && count <= M8_LEGENDS_MAX_ENTRIES_PER_KIND)) {
      problems.push(`legends868.kindCounts.${kind} must be 0..${M8_LEGENDS_MAX_ENTRIES_PER_KIND}`);
    }
  }
  if (legends.softTargetMs !== LEGENDS_868_SOFT_TARGET_MS) {
    problems.push(`legends868.softTargetMs must be ${LEGENDS_868_SOFT_TARGET_MS}`);
  }
  if (typeof legends.softTargetMet !== 'boolean') problems.push('legends868.softTargetMet must be boolean');
  const soft = recordOf(shape.softTargets);
  for (const field of ['encodeMs', 'encodeTargetMs', 'decodeMs', 'decodeTargetMs', 'legendsMs', 'legendsTargetMs']) {
    if (!(numberOf(soft[field]) >= 0)) problems.push(`softTargets.${field} must be a non-negative number`);
  }
  for (const field of ['encodeMet', 'decodeMet', 'legendsTargetMet']) {
    if (typeof soft[field] !== 'boolean') problems.push(`softTargets.${field} must be boolean`);
  }
  if (stringOf(shape.artifactPath).length === 0) problems.push('artifactPath must be non-empty');
  if (stringOf(shape.reportPath).length === 0) problems.push('reportPath must be non-empty');
  if (!(numberOf(shape.wallRuntimeMs) >= 0)) problems.push('wallRuntimeMs must be a non-negative number');
  return problems;
}

interface SpotCheckRecord {
  readonly month: number;
  readonly exported: boolean;
  readonly error: string | null;
  readonly fileBytes: number | null;
  readonly sha256: string | null;
  readonly encodeMs: number | null;
}

interface ExportScaleRun {
  readonly report: Record<string, unknown>;
  readonly fileBytes: Uint8Array;
  readonly gzipPath: string;
}

function reportMarkdown(report: Record<string, unknown>): string {
  const months = recordOf(report.months);
  const exported = recordOf(report.exportResult);
  const roundTrip = recordOf(report.roundTrip);
  const legends = recordOf(report.legends868);
  const soft = recordOf(report.softTargets);
  const spot = recordOf(months.spotCheck);
  const checks = arrayOf(report.checks).map(recordOf);
  const lines = [
    `# M8 export-scale report (${String(report.scenario)})`,
    '',
    `- seed: ${String(report.seed)}`,
    `- evidenceKind: deterministic-seed`,
    `- status: **${String(report.status)}**`,
    `- node: ${String(recordOf(report.environment).node)}; platform: ${String(recordOf(report.environment).platform)}; cpu: ${String(recordOf(report.environment).cpuModel)}`,
    `- command: ${String(recordOf(report.environment).command)}`,
    `- wallRuntimeMs: ${String(report.wallRuntimeMs)}`,
    '',
    '## Month 868 export',
    '',
    `- monthsAdvanced: ${String(months.monthsAdvanced)}; finalMonthIndex: ${String(months.finalMonthIndex)}; finalRevision: ${String(months.finalRevision)}`,
    `- hash: ${String(months.hash)}`,
    `- fullHistoryEvents: ${String(months.fullHistoryEvents)}; retainedStateEvents: ${String(months.retainedStateEvents)}; eventSequence: ${String(months.eventSequence)}`,
    `- lastEventId: ${String(months.lastEventId)}; lastEventSequence: ${String(months.lastEventSequence)}`,
    `- file: ${String(exported.fileName)} -> ${String(exported.filePath)}`,
    `- fileBytes: ${String(exported.fileBytes)} (cap ${String(exported.maxFileBytes)}); documentBytes: ${String(exported.documentBytes)} (cap ${String(exported.maxDocumentBytes)})`,
    `- sha256: ${String(exported.sha256)}; gzipMagic: ${String(exported.gzipMagic)}; compression: ${String(exported.compression)}`,
    `- buildMs: ${String(months.buildMs)}; encodeMs: ${String(exported.encodeMs)}; decodeMs: ${String(exported.decodeMs)}; parseMs: ${String(exported.parseMs)}`,
    '',
    '## Month 697 spot check',
    '',
    `- exported: ${String(spot.exported)}; error: ${String(spot.error)}; fileBytes: ${String(spot.fileBytes)}; sha256: ${String(spot.sha256)}; encodeMs: ${String(spot.encodeMs)}`,
    '',
    '## Round trip',
    '',
    `- stateHashBefore: ${String(roundTrip.stateHashBefore)}`,
    `- stateHashAfter: ${String(roundTrip.stateHashAfter)}`,
    `- eventsBefore/After: ${String(roundTrip.eventsBefore)} / ${String(roundTrip.eventsAfter)}`,
    `- eventsDeepEqual: ${String(roundTrip.eventsDeepEqual)}; stateDeepEqual: ${String(roundTrip.stateDeepEqual)}; noDuplicateSequences: ${String(roundTrip.noDuplicateSequences)}; noDuplicateIds: ${String(roundTrip.noDuplicateIds)}; contiguous: ${String(roundTrip.contiguous)}`,
    '',
    '## Legends 868 latency (soft target)',
    '',
    `- overviewMs: ${String(legends.overviewMs)}; listMs: ${String(legends.listMs)}; entryMs: ${String(legends.entryMs)}; softTargetMs: ${String(legends.softTargetMs)}; softTargetMet: ${String(legends.softTargetMet)}`,
    `- softTargets: encode=${String(soft.encodeMet)} (${String(soft.encodeMs)}/${String(soft.encodeTargetMs)}ms) decode=${String(soft.decodeMet)} (${String(soft.decodeMs)}/${String(soft.decodeTargetMs)}ms) legends=${String(soft.legendsTargetMet)} (${String(soft.legendsMs)}/${String(soft.legendsTargetMs)}ms)`,
    '',
    '## Checks',
    '',
    '| id | ok | detail |',
    '|---|---|---|',
    ...checks.map((item) => `| ${String(item.id)} | ${item.ok === true ? 'PASS' : 'FAIL'} | ${String(item.detail).replace(/\|/g, '\\|')} |`),
    '',
    '## Invariant failures',
    '',
    ...(arrayOf(report.invariantFailures).length === 0
      ? ['- none']
      : arrayOf(report.invariantFailures).map((item) => `- ${String(item)}`)),
    '',
  ];
  return `${lines.join('\n')}\n`;
}

async function runExportScale(
  outputDir: string,
  command: string,
  repositoryRoot: string,
): Promise<ExportScaleRun> {
  const started = performance.now();
  const environment = m8EnvironmentInfo(command, repositoryRoot);
  let state = createM8World({ seed: M8_EXPORT_SCALE_SEED, registry: REGISTRY });
  const fullEvents: M8ArchiveEvent[] = [...(state.events as M8ArchiveEvent[])];
  const invariantFailures: string[] = [];
  const buildStarted = performance.now();
  let spotCheck: SpotCheckRecord = {
    month: M8_EXPORT_SCALE_SPOT_MONTH,
    exported: false,
    error: 'not reached',
    fileBytes: null,
    sha256: null,
    encodeMs: null,
  };
  for (let month = 1; month <= M8_EXPORT_SCALE_TARGET_MONTH; month += 1) {
    const outcome = advanceM8Month({
      state,
      archive: m8NextArchive(state),
      interruptionPolicy: 'none',
    });
    if (outcome.result.status === 'rejected') {
      throw new Error(`export-scale month ${month} rejected: ${outcome.result.code} ${outcome.result.message}`);
    }
    if (outcome.result.status !== 'applied') {
      throw new Error(`export-scale month ${month} was not applied: ${outcome.result.status}`);
    }
    state = outcome.state;
    fullEvents.push(...(outcome.result.events as M8ArchiveEvent[]));
    if (month === M8_EXPORT_SCALE_SPOT_MONTH) {
      try {
        const spotArchive = createM8PortableArchiveForState(state, fullEvents, {
          exportedAtEpochMs: EXPORTED_AT_EPOCH_MS,
        });
        const encodeStarted = performance.now();
        const spotBytes = await encodeM8PortableArchive(spotArchive);
        const encodeMs = performance.now() - encodeStarted;
        if (spotBytes.byteLength > M8_MAX_PORTABLE_FILE_BYTES) {
          throw new Error(`EXPORT_TOO_LARGE: ${spotBytes.byteLength} > ${M8_MAX_PORTABLE_FILE_BYTES}`);
        }
        spotCheck = {
          month: M8_EXPORT_SCALE_SPOT_MONTH,
          exported: true,
          error: null,
          fileBytes: spotBytes.byteLength,
          sha256: createHash('sha256').update(spotBytes).digest('hex'),
          encodeMs,
        };
      } catch (error) {
        spotCheck = {
          month: M8_EXPORT_SCALE_SPOT_MONTH,
          exported: false,
          error: error instanceof Error ? error.message : String(error),
          fileBytes: null,
          sha256: null,
          encodeMs: null,
        };
      }
    }
  }
  const buildMs = performance.now() - buildStarted;
  const stateHashBefore = hashM8WorldState(state);
  const retainedStateEvents = state.events.length;
  const archiveFloorSequence = state.archiveFloorSequence;
  const legacyEventsUnavailable = state.legacyEventsUnavailable;

  const archiveBuildStarted = performance.now();
  const archive = createM8PortableArchiveForState(state, fullEvents, {
    exportedAtEpochMs: EXPORTED_AT_EPOCH_MS,
  });
  const archiveBuildMs = performance.now() - archiveBuildStarted;
  const encodeStarted = performance.now();
  const gzipBytes = await encodeM8PortableArchive(archive);
  const encodeMs = performance.now() - encodeStarted;
  if (gzipBytes.byteLength > M8_MAX_PORTABLE_FILE_BYTES) {
    throw new Error(`exported file ${gzipBytes.byteLength} exceeds ${M8_MAX_PORTABLE_FILE_BYTES}`);
  }
  const gzipMagic = gzipBytes.byteLength >= 2 && gzipBytes[0] === 0x1f && gzipBytes[1] === 0x8b;
  const sha256 = createHash('sha256').update(gzipBytes).digest('hex');

  const decodeStarted = performance.now();
  const decoded = await decodeM8PortableArchive(gzipBytes);
  const decodeMs = performance.now() - decodeStarted;
  const documentBytes = Buffer.byteLength(decoded.text, 'utf8');
  const parseStarted = performance.now();
  const parsed = parseM8PortableArchive(decoded.text, { compression: decoded.compression });
  const parseMs = performance.now() - parseStarted;
  if (parsed.kind !== 'm8') throw new Error(`decoded portable archive parsed as ${parsed.kind}`);
  const decodedArchive = parsed.archive;
  const stateHashAfter = hashM8WorldState(decodedArchive.state);
  const decodedEvents = decodedArchive.objectiveHistory.events;
  const stateDeepEqual = isDeepStrictEqual(decodedArchive.state, state);
  const eventsDeepEqual = isDeepStrictEqual(decodedEvents, fullEvents);
  const roundTripProblems = validateM8DecodedRoundTrip({
    stateHashBefore,
    stateHashAfter,
    eventsBefore: fullEvents,
    eventsAfter: decodedEvents,
  });
  const noDuplicateSequences = new Set(decodedEvents.map((event) => event.sequence)).size === decodedEvents.length;
  const noDuplicateIds = new Set(decodedEvents.map((event) => event.id)).size === decodedEvents.length;
  let contiguous = true;
  for (let index = 1; index < decodedEvents.length; index += 1) {
    if (decodedEvents[index]!.sequence !== decodedEvents[index - 1]!.sequence + 1) {
      contiguous = false;
      break;
    }
  }
  const lastEvent = decodedEvents[decodedEvents.length - 1];
  const lastEventId = lastEvent?.id ?? '';
  const lastEventSequence = lastEvent?.sequence ?? 0;

  const fileName = m8PortableFileName('主线', state.clock.monthIndex, state.revision);
  mkdirSync(outputDir, { recursive: true });
  const gzipPath = path.join(outputDir, fileName);
  writeFileSync(gzipPath, gzipBytes);
  const reportPath = path.join(outputDir, 'report.json');
  const relativeGzipPath = path.relative(repositoryRoot, gzipPath);
  const relativeReportPath = path.relative(repositoryRoot, reportPath);

  const historyInput = {
    events: decodedEvents,
    archiveFloorSequence: decodedArchive.objectiveHistory.archiveFloorSequence,
    legacyEventsUnavailable: decodedArchive.objectiveHistory.legacyEventsUnavailable,
    headSequence: decodedArchive.objectiveHistory.headSequence,
  };
  const overviewStarted = performance.now();
  const overview = legendsOverviewQuery(decodedArchive.state, historyInput);
  const overviewMs = performance.now() - overviewStarted;
  const listStarted = performance.now();
  const legendsPage = legendsListQuery(decodedArchive.state, historyInput, { kind: 'person', page: 0 });
  const listMs = performance.now() - listStarted;
  const firstEntryId = legendsPage.entries[0]?.entryId;
  let entryMs = 0;
  if (firstEntryId !== undefined) {
    const entryStarted = performance.now();
    legendsEntryQuery(decodedArchive.state, historyInput, firstEntryId);
    entryMs = performance.now() - entryStarted;
  }
  const kindCounts: Record<string, number> = {};
  for (const kind of M8_LEGENDS_KINDS) {
    kindCounts[kind] = overview.kinds.find((item) => item.kind === kind)?.count ?? 0;
  }
  const legendsMs = Math.max(overviewMs, listMs, entryMs);
  const softLegendsMet = legendsMs <= LEGENDS_868_SOFT_TARGET_MS;
  const importTotalMs = decodeMs + parseMs;
  const finalStateProblems = checkM8MonthInvariants(state, 'export-scale final');
  invariantFailures.push(...finalStateProblems);
  if (roundTripProblems.length > 0) invariantFailures.push(...roundTripProblems);

  const checks: M8ScenarioCheck[] = [
    {
      id: 'file-cap-16mib',
      ok: gzipBytes.byteLength > 0 && gzipBytes.byteLength <= M8_MAX_PORTABLE_FILE_BYTES,
      detail: `fileBytes=${gzipBytes.byteLength} cap=${M8_MAX_PORTABLE_FILE_BYTES}`,
    },
    {
      id: 'document-cap-64mib',
      ok: documentBytes > 0 && documentBytes <= M8_MAX_PORTABLE_DOCUMENT_BYTES,
      detail: `documentBytes=${documentBytes} cap=${M8_MAX_PORTABLE_DOCUMENT_BYTES}`,
    },
    { id: 'gzip-magic', ok: gzipMagic, detail: `first bytes=${gzipBytes[0] ?? -1},${gzipBytes[1] ?? -1}` },
    {
      id: 'round-trip-state-hash',
      ok: stateHashBefore === stateHashAfter && stateDeepEqual,
      detail: `before=${stateHashBefore} after=${stateHashAfter} stateDeepEqual=${String(stateDeepEqual)}`,
    },
    {
      id: 'round-trip-events-deep-equal',
      ok: eventsDeepEqual && decodedEvents.length === fullEvents.length,
      detail: `before=${fullEvents.length} after=${decodedEvents.length} deepEqual=${String(eventsDeepEqual)}`,
    },
    {
      id: 'round-trip-no-duplicates-contiguous',
      ok: noDuplicateSequences && noDuplicateIds && contiguous,
      detail: `duplicateSeqs=${String(!noDuplicateSequences)} duplicateIds=${String(!noDuplicateIds)} contiguous=${String(contiguous)}`,
    },
    {
      id: 'round-trip-validator',
      ok: roundTripProblems.length === 0,
      detail: roundTripProblems.length === 0 ? 'validateM8DecodedRoundTrip clean' : roundTripProblems.join('; '),
    },
    {
      id: 'month-868-reached',
      ok: state.clock.monthIndex === M8_EXPORT_SCALE_TARGET_MONTH && state.revision === M8_EXPORT_SCALE_TARGET_MONTH,
      detail: `month=${state.clock.monthIndex} revision=${state.revision}`,
    },
    {
      id: 'month-697-spot-export',
      ok: spotCheck.exported && spotCheck.error === null && spotCheck.fileBytes !== null
        && spotCheck.fileBytes <= M8_MAX_PORTABLE_FILE_BYTES,
      detail: `exported=${String(spotCheck.exported)} bytes=${String(spotCheck.fileBytes)} error=${String(spotCheck.error)}`,
    },
    {
      id: 'invariants-clean',
      ok: finalStateProblems.length === 0,
      detail: `${finalStateProblems.length} invariant problems`,
    },
    {
      id: 'soft-targets-disclosed',
      ok: true,
      detail: `encode=${encodeMs.toFixed(1)}ms/${ENCODE_SOFT_TARGET_MS}ms decode+parse=${importTotalMs.toFixed(1)}ms/${DECODE_SOFT_TARGET_MS}ms legends=${legendsMs.toFixed(1)}ms/${LEGENDS_868_SOFT_TARGET_MS}ms (soft, non-gating)`,
    },
  ];
  const status = checks.every((item) => item.ok) && invariantFailures.length === 0 ? 'passed' : 'failed';
  const report: Record<string, unknown> = {
    schemaVersion: 'm8-export-scale-report@1',
    scenario: 'export-scale-868',
    evidenceKind: 'deterministic-seed',
    seed: M8_EXPORT_SCALE_SEED,
    targetMonth: M8_EXPORT_SCALE_TARGET_MONTH,
    spotMonth: M8_EXPORT_SCALE_SPOT_MONTH,
    status,
    checks,
    invariantFailures,
    environment,
    months: {
      buildMs,
      archiveBuildMs,
      monthsAdvanced: M8_EXPORT_SCALE_TARGET_MONTH,
      finalMonthIndex: state.clock.monthIndex,
      finalRevision: state.revision,
      archiveFloorSequence,
      legacyEventsUnavailable,
      eventSequence: state.eventSequence,
      fullHistoryEvents: fullEvents.length,
      retainedStateEvents,
      stateJsonBytes: measureJsonUtf8Bytes(state),
      retainedEventsJsonBytes: measureJsonUtf8Bytes(state.events),
      fullHistoryEventsBytes: measureJsonUtf8Bytes(fullEvents),
      hash: stateHashBefore,
      lastEventId,
      lastEventSequence,
      spotCheck,
    },
    exportResult: {
      fileName,
      filePath: relativeGzipPath,
      fileBytes: gzipBytes.byteLength,
      sha256,
      documentBytes,
      gzipMagic,
      compression: decoded.compression,
      encodeMs,
      decodeMs,
      parseMs,
      maxFileBytes: M8_MAX_PORTABLE_FILE_BYTES,
      maxDocumentBytes: M8_MAX_PORTABLE_DOCUMENT_BYTES,
    },
    roundTrip: {
      stateHashBefore,
      stateHashAfter,
      eventsBefore: fullEvents.length,
      eventsAfter: decodedEvents.length,
      eventsDeepEqual,
      stateDeepEqual,
      noDuplicateSequences,
      noDuplicateIds,
      contiguous,
    },
    legends868: {
      overviewMs,
      listMs,
      entryMs,
      softTargetMs: LEGENDS_868_SOFT_TARGET_MS,
      softTargetMet: softLegendsMet,
      kindCounts,
    },
    softTargets: {
      encodeMs,
      encodeTargetMs: ENCODE_SOFT_TARGET_MS,
      encodeMet: encodeMs <= ENCODE_SOFT_TARGET_MS,
      importMs: importTotalMs,
      decodeMs: importTotalMs,
      decodeTargetMs: DECODE_SOFT_TARGET_MS,
      decodeMet: importTotalMs <= DECODE_SOFT_TARGET_MS,
      legendsMs,
      legendsTargetMs: LEGENDS_868_SOFT_TARGET_MS,
      legendsTargetMet: softLegendsMet,
    },
    artifactPath: relativeGzipPath,
    reportPath: relativeReportPath,
    wallRuntimeMs: Math.round((performance.now() - started) * 100) / 100,
  };
  return { report, fileBytes: gzipBytes, gzipPath };
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

async function main(): Promise<void> {
  const options = parseM8ExportScaleArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${helpText()}\n`);
    return;
  }
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const outputDir = path.isAbsolute(options.outputDir)
    ? options.outputDir
    : path.resolve(root, options.outputDir);
  const command = `npm run m8:export-scale --`
    + (options.outputDir === DEFAULT_OUTPUT_DIR ? '' : ` --output-dir ${options.outputDir}`);
  const { report } = await runExportScale(outputDir, command, root);
  mkdirSync(outputDir, { recursive: true });
  const reportPath = path.join(outputDir, 'report.json');
  const mdPath = path.join(outputDir, 'report.md');
  writeFileSync(reportPath, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  writeFileSync(mdPath, reportMarkdown(report), 'utf8');
  const problems = validateM8ExportScaleReport(report);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  process.stdout.write(`\nM8 export-scale: ${String(report.status)}\nartifact: ${path.join(outputDir, String(recordOf(report.exportResult).fileName))}\nreport.json: ${reportPath}\nreport.md: ${mdPath}\n`);
  if (report.status !== 'passed') process.exitCode = 1;
  if (problems.length > 0) {
    process.stderr.write(`report validation problems:\n${problems.join('\n')}\n`);
    process.exitCode = 1;
  }
}

if (isEntryPoint()) {
  main().catch((error: unknown) => {
    process.stderr.write(`${error instanceof Error ? error.stack ?? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
}
