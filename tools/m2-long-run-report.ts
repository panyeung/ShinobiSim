import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

import { MAX_MONTH_INDEX } from '../src/simulation/core/clock';
import { executeCommand } from '../src/simulation/core/engine';
import { canonicalJson } from '../src/simulation/core/hash';
import { compareStableIds, deriveStableId } from '../src/simulation/core/ids';
import { checkWorldInvariants } from '../src/simulation/core/invariants';
import { createM1Registry, type ContentRegistry, type M1Content, type M2Rules } from '../src/simulation/core/registry';
import { createWorld, hashWorldState } from '../src/simulation/core/state';
import {
  ENGINE_VERSION,
  MAX_MONTHS_PER_COMMAND,
  SCHEMA_VERSION,
  type WorldEvent,
  type WorldState,
} from '../src/simulation/core/types';

/**
 * M2-INTEG-02 long-run report. Each seed starts a fresh production-registry
 * world, focuses the oldest founder, issues the fixed explicit birth fixture,
 * and advances it in bounded chunks so the run is deterministic and the
 * per-advance month count always stays well below the 600-month command limit.
 */
const CHUNK_MONTHS = Math.min(10, MAX_MONTHS_PER_COMMAND);
// Fixed fixture birth schedule: one explicit birth at month 0, then one at
// every 180 committed months while months remain (180 is the minimum
// biological parent age, so each previous child can parent the next).
const FIRST_BIRTH_MONTH_INDEX = 0;
const BIRTH_INTERVAL_MONTHS = 180;
const DEFAULT_MONTHS = 1800;
const DEFAULT_OUTPUT = 'artifacts/m2/long-run-report.json';
const DEFAULT_SEEDS = [
  'm2-long-run-01',
  'm2-long-run-02',
  'm2-long-run-03',
  'm2-long-run-04',
  'm2-long-run-05',
  'm2-long-run-06',
  'm2-long-run-07',
  'm2-long-run-08',
  'm2-long-run-09',
  'm2-long-run-10',
] as const;

export interface M2LongRunReportOptions {
  readonly seeds: readonly string[];
  readonly months: number;
}

export interface M2LongRunInvariantProblem {
  readonly commandId: string;
  readonly monthIndex: number;
  readonly problems: readonly string[];
}

export interface M2LongRunCommandProblem {
  readonly commandId: string;
  readonly monthIndex: number;
  readonly status: 'rejected' | 'duplicate' | 'cancelled' | 'interrupted';
  readonly code: string | null;
  readonly message: string;
}

export interface M2LongRunSeedResult {
  readonly seed: string;
  readonly months: number;
  readonly monthsCompleted: number;
  readonly births: number;
  readonly living: number;
  readonly deceased: number;
  readonly maximumGenerationDepth: number;
  readonly deaths: number;
  readonly successions: number;
  readonly observerFallbacks: number;
  readonly teachingCompletions: number;
  readonly archiveEvents: number;
  readonly archiveBytes: number;
  readonly finalStateHash: string;
  readonly invariantErrors: readonly M2LongRunInvariantProblem[];
  readonly commandErrors: readonly M2LongRunCommandProblem[];
}

export interface M2LongRunReport {
  readonly id: 'M2-INTEG-02';
  readonly months: number;
  readonly seeds: readonly string[];
  readonly results: readonly M2LongRunSeedResult[];
  readonly provenance: {
    readonly engineVersion: string;
    readonly schemaVersion: number;
    readonly contentManifestHash: string;
    readonly contentPacks: readonly { readonly id: string; readonly version: string; readonly hash: string }[];
    readonly rulesDefinitionId: 'core:m2-rules';
    readonly rulesVersion: string | null;
    readonly rules: M2Rules;
  };
  readonly metadata: {
    readonly deterministic: true;
    readonly seedOrder: 'ascending';
    readonly chunkMonths: number;
    readonly commandLimitMonths: number;
    readonly interruptionPolicy: 'none';
    readonly focusPolicy: 'initial-founder-then-succession';
    readonly births: 'explicit-commands-only';
    readonly birthScenario: {
      readonly mode: 'explicit-commands';
      readonly firstBirthMonthIndex: number;
      readonly intervalMonths: number;
      readonly parentSelection: 'previous-child';
    };
    readonly eventAggregation: 'all-emitted-events';
    readonly archiveBytesEncoding: 'canonical-json-utf8';
  };
}

function normalizeSeeds(seeds: readonly string[]): string[] {
  if (!Array.isArray(seeds) || seeds.length === 0) {
    throw new Error('Provide one or more seeds');
  }
  const normalized = seeds.map((seed) => {
    if (typeof seed !== 'string') throw new Error('Every seed must be a string');
    const trimmed = seed.trim();
    if (trimmed.length < 1 || trimmed.length > 128) {
      throw new Error('Every seed must contain between 1 and 128 characters');
    }
    return trimmed;
  });
  const sorted = [...normalized].sort(compareStableIds);
  for (let index = 1; index < sorted.length; index += 1) {
    if (sorted[index] === sorted[index - 1]) throw new Error(`Duplicate seed: ${sorted[index]}`);
  }
  return sorted;
}

function validateMonths(months: number): void {
  if (!Number.isSafeInteger(months) || months < 1 || months > MAX_MONTH_INDEX) {
    throw new Error(`Months must be an integer from 1 to ${MAX_MONTH_INDEX}`);
  }
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return pathToFileURL(path.resolve(entry)).href === import.meta.url;
  } catch {
    return false;
  }
}

type Character = WorldState['characters'][number];

/**
 * Chooses where a fixture birth happens: the parent's current location when its
 * template allows it there, otherwise the lexically smallest allowed location.
 * An empty allowed list is a content error, not a silent fallback.
 */
export function selectM2FixtureBirthLocation(
  currentLocationId: string,
  allowedLocationIds: readonly string[],
): string {
  if (allowedLocationIds.length === 0) {
    throw new Error('A character template must declare at least one allowed birth location');
  }
  if (allowedLocationIds.includes(currentLocationId)) return currentLocationId;
  return [...allowedLocationIds].sort(compareStableIds)[0]!;
}

/**
 * Fixed birth fixture founder: the oldest initial living character, ordered by
 * birth month ascending with a stable character id tie-break.
 */
function oldestLivingCharacter(state: WorldState): Character {
  const living = state.characters.filter((character) => character.status === 'living');
  if (living.length === 0) throw new Error('The world has no living character to start the birth scenario');
  return [...living].sort((left, right) =>
    left.birthMonthIndex - right.birthMonthIndex ||
    compareStableIds(left.characterId, right.characterId),
  )[0]!;
}

/**
 * Applies one explicit setup or birth command and aggregates its events.
 * A failure is recorded in `commandErrors` instead of thrown, so the report
 * shows where the fixed fixture no longer applies to the world.
 */
function applySetupCommand(
  state: WorldState,
  command: unknown,
  events: WorldEvent[],
  commandErrors: M2LongRunCommandProblem[],
): { readonly state: WorldState; readonly bornCharacterId: string | null } {
  const outcome = executeCommand(state, command);
  const result = outcome.result;
  if (result.status !== 'applied') {
    commandErrors.push({
      commandId: result.commandId,
      monthIndex: state.clock.monthIndex,
      status: result.status,
      code: result.status === 'rejected' ? result.code : null,
      message: result.status === 'rejected' ? result.message : `Setup command returned ${result.status}`,
    });
    return { state: outcome.state, bornCharacterId: null };
  }

  events.push(...result.events);
  let bornCharacterId: string | null = null;
  for (const event of result.events) {
    if (event.type === 'character_born') bornCharacterId = event.payload.characterId;
  }
  return { state: outcome.state, bornCharacterId };
}

function runSeed(
  seed: string,
  months: number,
  registry: ContentRegistry,
  content: M1Content,
): M2LongRunSeedResult {
  const initialState = createWorld({ seed, registry });
  // Everything emitted is aggregated here, outside WorldState, because the
  // rolling 1,000-event state window evicts old events during long runs.
  const events: WorldEvent[] = [...initialState.events];
  const invariantErrors: M2LongRunInvariantProblem[] = [];
  const commandErrors: M2LongRunCommandProblem[] = [];
  let state: WorldState = initialState;

  // The fixture is a harness action stream, not autonomous reproduction:
  // focus the founder once, then issue explicit births through the command API.
  const founder = oldestLivingCharacter(initialState);
  state = applySetupCommand(state, {
    commandId: deriveStableId('cmd', `m2-long-run|${seed}|setup|focus`),
    actorId: state.controllerId,
    expectedRevision: state.revision,
    kind: 'set_focus',
    payload: { characterId: founder.characterId },
  }, events, commandErrors).state;

  const birthMonths: number[] = [];
  for (let monthIndex = FIRST_BIRTH_MONTH_INDEX; monthIndex < months; monthIndex += BIRTH_INTERVAL_MONTHS) {
    birthMonths.push(monthIndex);
  }
  let nextBirthIndex = 0;
  let previousChildId: string | null = null;

  while (state.clock.monthIndex < months) {
    while (nextBirthIndex < birthMonths.length && birthMonths[nextBirthIndex]! <= state.clock.monthIndex) {
      const birthMonthIndex = birthMonths[nextBirthIndex]!;
      nextBirthIndex += 1;
      const commandId = deriveStableId('cmd', `m2-long-run|${seed}|birth|${birthMonthIndex}`);
      // The first birth uses the founder; each later birth uses the child born
      // by the previous successful birth, at that child's current location when
      // its template allows it there (otherwise the lexically smallest allowed).
      const parentId = previousChildId ?? founder.characterId;
      const parent = state.characters.find((character) => character.characterId === parentId);
      if (!parent) {
        commandErrors.push({
          commandId,
          monthIndex: state.clock.monthIndex,
          status: 'rejected',
          code: 'UNKNOWN_CHARACTER',
          message: `Birth parent ${parentId} is not in the roster`,
        });
        continue;
      }
      const template = content.characterTemplates.find((candidate) => candidate.templateId === parent.templateId);
      if (!template) {
        commandErrors.push({
          commandId,
          monthIndex: state.clock.monthIndex,
          status: 'rejected',
          code: 'UNKNOWN_TEMPLATE',
          message: `Birth template ${parent.templateId} is not registered`,
        });
        continue;
      }
      const outcome = applySetupCommand(state, {
        commandId,
        actorId: state.controllerId,
        expectedRevision: state.revision,
        kind: 'create_birth',
        payload: {
          templateId: template.templateId,
          locationId: selectM2FixtureBirthLocation(parent.locationId, template.initialLocationIds),
          biologicalParentIds: [parent.characterId],
          socialParentIds: [],
        },
      }, events, commandErrors);
      state = outcome.state;
      if (outcome.bornCharacterId !== null) previousChildId = outcome.bornCharacterId;
    }

    const chunk = Math.min(CHUNK_MONTHS, months - state.clock.monthIndex);
    const commandId = deriveStableId('cmd', `m2-long-run|${seed}|${state.clock.monthIndex}`);
    const outcome = executeCommand(state, {
      commandId,
      actorId: state.controllerId,
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: chunk, interruptionPolicy: 'none' },
    });
    const result = outcome.result;
    if (result.status !== 'applied') {
      commandErrors.push({
        commandId,
        monthIndex: state.clock.monthIndex,
        status: result.status,
        code: result.status === 'rejected' ? result.code : null,
        message: result.status === 'rejected' ? result.message : `Advance returned ${result.status}`,
      });
      break;
    }
    state = outcome.state;
    events.push(...result.events);
    const problems = checkWorldInvariants(state);
    if (problems.length > 0) {
      invariantErrors.push({ commandId, monthIndex: state.clock.monthIndex, problems });
    }
  }

  const aggregateProblems: string[] = [];
  if (events.length !== state.eventSequence) {
    aggregateProblems.push(
      `aggregated events (${events.length}) must equal eventSequence (${state.eventSequence})`,
    );
  }
  for (let index = 0; index < events.length; index += 1) {
    if (events[index]!.sequence !== index + 1) {
      aggregateProblems.push(
        `aggregated event ${events[index]!.id} sequence ${events[index]!.sequence} must be ${index + 1}`,
      );
      break;
    }
  }
  if (aggregateProblems.length > 0) {
    invariantErrors.push({
      commandId: 'm2-long-run:aggregate',
      monthIndex: state.clock.monthIndex,
      problems: aggregateProblems,
    });
  }

  let births = 0;
  let deaths = 0;
  let successions = 0;
  let observerFallbacks = 0;
  let teachingCompletions = 0;
  for (const event of events) {
    switch (event.type) {
      case 'character_born':
        births += 1;
        break;
      case 'character_died':
        deaths += 1;
        break;
      case 'education_completed':
        teachingCompletions += 1;
        break;
      case 'legacy_focus_changed':
        if (event.payload.reason === 'succession') successions += 1;
        else if (event.payload.reason === 'no_eligible_heir') observerFallbacks += 1;
        break;
      default:
        break;
    }
  }

  const living = state.characters.filter((character) => character.status === 'living').length;

  return {
    seed,
    months,
    monthsCompleted: state.clock.monthIndex,
    births,
    living,
    deceased: state.characters.length - living,
    maximumGenerationDepth: maximumGenerationDepth(state),
    deaths,
    successions,
    observerFallbacks,
    teachingCompletions,
    archiveEvents: events.length,
    archiveBytes: Buffer.byteLength(canonicalJson(events), 'utf8'),
    finalStateHash: hashWorldState(state),
    invariantErrors,
    commandErrors,
  };
}

/**
 * Longest chain of biological parent-to-child edges. Founders are depth 0 and
 * a child is one deeper than its deepest parent, matching the M1/M2 generation
 * convention. Invariant-valid biological parentage is acyclic, so no cycle
 * fallback is needed.
 */
function maximumGenerationDepth(state: WorldState): number {
  const biologicalParents = new Map<string, readonly string[]>(
    state.parentage.map((record) => [record.childId, record.biologicalParentIds] as const),
  );
  const memo = new Map<string, number>();
  const depthOf = (characterId: string): number => {
    const cached = memo.get(characterId);
    if (cached !== undefined) return cached;
    const parents = biologicalParents.get(characterId) ?? [];
    const depth = parents.length === 0
      ? 0
      : 1 + Math.max(...parents.map((parentId) => depthOf(parentId)));
    memo.set(characterId, depth);
    return depth;
  };

  let maximum = 0;
  for (const character of state.characters) {
    maximum = Math.max(maximum, depthOf(character.characterId));
  }
  return maximum;
}

export function runM2LongRunReport(options: M2LongRunReportOptions): M2LongRunReport {
  const seeds = normalizeSeeds(options.seeds);
  validateMonths(options.months);

  const registry = createM1Registry();
  const content = registry.m1Content();
  if (!content) throw new Error('Built-in production content is unavailable');
  const manifest = registry.manifest();

  return {
    id: 'M2-INTEG-02',
    months: options.months,
    seeds,
    results: seeds.map((seed) => runSeed(seed, options.months, registry, content)),
    provenance: {
      engineVersion: ENGINE_VERSION,
      schemaVersion: SCHEMA_VERSION,
      contentManifestHash: manifest.hash,
      contentPacks: manifest.packs.map((pack) => ({ id: pack.id, version: pack.version, hash: pack.hash })),
      rulesDefinitionId: 'core:m2-rules',
      rulesVersion: registry.get('core:m2-rules')?.version ?? null,
      rules: content.m2Rules,
    },
    metadata: {
      deterministic: true,
      seedOrder: 'ascending',
      chunkMonths: CHUNK_MONTHS,
      commandLimitMonths: MAX_MONTHS_PER_COMMAND,
      interruptionPolicy: 'none',
      focusPolicy: 'initial-founder-then-succession',
      births: 'explicit-commands-only',
      birthScenario: {
        mode: 'explicit-commands',
        firstBirthMonthIndex: FIRST_BIRTH_MONTH_INDEX,
        intervalMonths: BIRTH_INTERVAL_MONTHS,
        parentSelection: 'previous-child',
      },
      eventAggregation: 'all-emitted-events',
      archiveBytesEncoding: 'canonical-json-utf8',
    },
  };
}

interface Options {
  readonly seeds: readonly string[];
  readonly months: number;
  readonly output: string;
  readonly help: boolean;
}

function parseArgs(args: readonly string[]): Options {
  let seeds: readonly string[] = DEFAULT_SEEDS;
  let months = DEFAULT_MONTHS;
  let output = DEFAULT_OUTPUT;
  let help = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--help' || argument === '-h') help = true;
    else if (argument === '--seeds' && args[index + 1]) seeds = args[++index]!.split(',');
    else if (argument === '--months' && args[index + 1]) months = Number(args[++index]);
    else if (argument === '--output' && args[index + 1]) output = args[++index]!;
    else throw new Error(`Unknown or incomplete option: ${argument}`);
  }
  return { seeds, months, output, help };
}

function helpText(): string {
  return [
    'Usage: npx tsx tools/m2-long-run-report.ts --seeds seed1,seed2 --months 1800 --output artifacts/m2/long-run-report.json',
    `Runs the deterministic M2-INTEG-02 long-run report: fresh production-registry world per seed,`,
    `${CHUNK_MONTHS}-month advance chunks with interruptionPolicy 'none' (command limit ${MAX_MONTHS_PER_COMMAND} months),`,
    'fixed explicit birth fixture (focus the oldest founder, create_birth at month 0 and every',
    `${BIRTH_INTERVAL_MONTHS} months from the previous child),`,
    'and per-seed births, living/deceased, generation depth, deaths, succession, education,',
    'objective archive events/bytes, final canonical state hash and invariant/command errors.',
    'Exits nonzero when any command is rejected or any invariant problem is recorded.',
  ].join('\n');
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${helpText()}\n`);
    return;
  }

  const report = runM2LongRunReport({ seeds: options.seeds, months: options.months });
  const written = {
    ...report,
    command: `npx tsx tools/m2-long-run-report.ts --seeds ${report.seeds.join(',')} --months ${report.months} --output ${options.output}`,
    runtime: {
      node: process.version,
      platform: process.platform,
      architecture: process.arch,
    },
  };
  const outputPath = path.resolve(options.output);
  mkdirSync(path.dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(written, null, 2)}\n`);

  const invariantFailures = report.results.reduce((sum, result) => sum + result.invariantErrors.length, 0);
  const commandFailures = report.results.reduce((sum, result) => sum + result.commandErrors.length, 0);
  process.stdout.write(`${JSON.stringify({
    output: outputPath,
    seedCount: report.results.length,
    months: report.months,
    invariantFailures,
    commandFailures,
  })}\n`);
  if (invariantFailures > 0 || commandFailures > 0) {
    process.exitCode = 1;
  }
}

if (isEntryPoint()) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  }
}
