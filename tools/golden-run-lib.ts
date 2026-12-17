import {
  M5_ENGINE_VERSION,
  M5_LIFESPAN_SCALE_BP_MIN,
  type M5ArchiveEvent,
  type M5WorldState,
} from '../src/simulation/core/m5Types';
import { advanceM5Month, executeM5Command } from '../src/simulation/core/m5Engine';
import { m5CommandResultSchema, type M5CommandResult } from '../src/simulation/core/m5Commands';
import { createM5ContentRegistry, m5Content, type M5Content } from '../src/simulation/core/m5Content';
import {
  M5_OFFICE_PROVINCE_BY_ID,
  checkM5WorldInvariants,
  createM5WorldStateSchema,
  hashM5WorldState,
} from '../src/simulation/core/m5State';
import { HASH_VERSION, hashCanonical } from '../src/simulation/core/hash';
import { compareStableIds } from '../src/simulation/core/ids';
import { rngSnapshotSchema, splitmix64Next } from '../src/simulation/core/rng';
import type { ContentRegistry } from '../src/simulation/core/registry';
import { M5RunArchiveTracker, createFreshM5World } from './m5-harness';

/**
 * Pure (no IO) golden-run core. Three fixed-seed bot scenarios pin absolute
 * state hashes so any unintended rule, numeric or serialization change fails
 * loudly. `tools/golden-run.mts` is the only IO shell.
 */
export const GOLDEN_SCENARIO_IDS = ['public-24m', 'lineage-staged', 'natural-3gen'] as const;
export type GoldenScenarioId = (typeof GOLDEN_SCENARIO_IDS)[number];

/** Fast scenarios that run in `npm test` / `npm run check` / CI. */
export const GOLDEN_FAST_SCENARIO_IDS = ['public-24m', 'lineage-staged'] as const;

export const GOLDEN_SCENARIO_SEEDS: Readonly<Record<GoldenScenarioId, string>> = Object.freeze({
  'public-24m': 'm5-golden-1',
  'lineage-staged': 'm5-golden-lineage-1',
  'natural-3gen': 'm5-golden-natural-1',
});

export const GOLDEN_UPDATE_HINT = '若规则变更是有意的，用 `npm run golden:run -- --update` 重生成快照，并在 PR 说明里引用对应的 D 行/决议';

export interface GoldenCommandEntry {
  readonly commandId: string;
  readonly kind: string;
  readonly status: M5CommandResult['status'];
  readonly code: string | null;
}

export interface GoldenCheckpointEntry {
  readonly label: string;
  readonly monthIndex: number;
  readonly revision: number;
  readonly hash: string;
}

export interface GoldenFinalEntry {
  readonly monthIndex: number;
  readonly revision: number;
  readonly eventSequence: number;
  readonly hash: string;
  readonly livingCharacters: number;
  readonly deceasedCharacters: number;
  readonly eventCount: number;
  readonly eventTypeCounts: Readonly<Record<string, number>>;
  readonly controlledChain: readonly string[];
}

export interface GoldenSnapshot {
  readonly schema: 'golden-run/1';
  readonly scenario: GoldenScenarioId;
  readonly seed: string;
  readonly engineVersion: string;
  readonly contentHash: string;
  readonly hashVersion: string;
  readonly lifespanScaleBp: number;
  readonly commands: readonly GoldenCommandEntry[];
  readonly checkpoints: readonly GoldenCheckpointEntry[];
  readonly final: GoldenFinalEntry;
  /** natural-3gen only: control successions reached (controlledChain.length - 1). */
  readonly generationsReached?: number;
}

export interface GoldenSnapshotDiff {
  readonly label: string;
  readonly leftHash: string;
  readonly rightHash: string;
  readonly detail: string;
}

export interface GoldenCliOptions {
  readonly scenarios: readonly GoldenScenarioId[];
  readonly mode: 'check' | 'update';
  readonly out: string | null;
}

const WORLD_SCHEMA = createM5WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);

function hashValue(value: unknown): string {
  if (value === undefined) return 'absent';
  return hashCanonical(value);
}

function deepEqual(left: unknown, right: unknown): boolean {
  if (Object.is(left, right)) return true;
  if (typeof left !== typeof right || left === null || right === null) return false;
  if (Array.isArray(left) || Array.isArray(right)) {
    if (!Array.isArray(left) || !Array.isArray(right) || left.length !== right.length) return false;
    return left.every((entry, index) => deepEqual(entry, right[index]));
  }
  if (typeof left !== 'object') return false;
  const leftRecord = left as Record<string, unknown>;
  const rightRecord = right as Record<string, unknown>;
  const leftKeys = Object.keys(leftRecord);
  const rightKeys = Object.keys(rightRecord);
  if (leftKeys.length !== rightKeys.length) return false;
  return leftKeys.every((key) => Object.prototype.hasOwnProperty.call(rightRecord, key)
    && deepEqual(leftRecord[key], rightRecord[key]));
}

function diffEntry(label: string, left: unknown, right: unknown, detail: string): GoldenSnapshotDiff {
  return {
    label,
    leftHash: hashValue(left),
    rightHash: hashValue(right),
    detail,
  };
}

/** First differing field (metadata, commands, checkpoints, final) or null when identical. */
export function diffSnapshots(left: GoldenSnapshot, right: GoldenSnapshot): GoldenSnapshotDiff | null {
  const metadata: readonly [string, unknown, unknown][] = [
    ['schema', left.schema, right.schema],
    ['scenario', left.scenario, right.scenario],
    ['seed', left.seed, right.seed],
    ['engineVersion', left.engineVersion, right.engineVersion],
    ['contentHash', left.contentHash, right.contentHash],
    ['hashVersion', left.hashVersion, right.hashVersion],
    ['lifespanScaleBp', left.lifespanScaleBp, right.lifespanScaleBp],
    ['generationsReached', left.generationsReached, right.generationsReached],
  ];
  for (const [label, leftValue, rightValue] of metadata) {
    if (deepEqual(leftValue, rightValue)) continue;
    return diffEntry(label, leftValue, rightValue, `${label}: ${JSON.stringify(leftValue)} !== ${JSON.stringify(rightValue)}`);
  }

  const commandCount = Math.max(left.commands.length, right.commands.length);
  for (let index = 0; index < commandCount; index += 1) {
    const leftCommand = left.commands[index];
    const rightCommand = right.commands[index];
    if (deepEqual(leftCommand, rightCommand)) continue;
    const suffix = leftCommand?.commandId ?? rightCommand?.commandId;
    const label = suffix === undefined ? `commands[${index}]` : `commands[${index}]:${suffix}`;
    return diffEntry(label, leftCommand ?? null, rightCommand ?? null, `${label}: ${JSON.stringify(leftCommand)} !== ${JSON.stringify(rightCommand)}`);
  }

  const checkpointCount = Math.max(left.checkpoints.length, right.checkpoints.length);
  for (let index = 0; index < checkpointCount; index += 1) {
    const leftCheckpoint = left.checkpoints[index];
    const rightCheckpoint = right.checkpoints[index];
    if (deepEqual(leftCheckpoint, rightCheckpoint)) continue;
    const label = leftCheckpoint !== undefined && rightCheckpoint !== undefined && leftCheckpoint.label === rightCheckpoint.label
      ? `checkpoint:${leftCheckpoint.label}`
      : `checkpoint[${index}]`;
    return {
      label,
      leftHash: leftCheckpoint?.hash ?? 'absent',
      rightHash: rightCheckpoint?.hash ?? 'absent',
      detail: `${label}: ${JSON.stringify(leftCheckpoint)} !== ${JSON.stringify(rightCheckpoint)}`,
    };
  }

  if (left.final.hash !== right.final.hash) {
    return {
      label: 'final',
      leftHash: left.final.hash,
      rightHash: right.final.hash,
      detail: `final.hash: ${left.final.hash} !== ${right.final.hash}`,
    };
  }
  const finalFields: readonly [string, unknown, unknown][] = [
    ['monthIndex', left.final.monthIndex, right.final.monthIndex],
    ['revision', left.final.revision, right.final.revision],
    ['eventSequence', left.final.eventSequence, right.final.eventSequence],
    ['livingCharacters', left.final.livingCharacters, right.final.livingCharacters],
    ['deceasedCharacters', left.final.deceasedCharacters, right.final.deceasedCharacters],
    ['eventCount', left.final.eventCount, right.final.eventCount],
    ['eventTypeCounts', left.final.eventTypeCounts, right.final.eventTypeCounts],
    ['controlledChain', left.final.controlledChain, right.final.controlledChain],
  ];
  for (const [field, leftValue, rightValue] of finalFields) {
    if (deepEqual(leftValue, rightValue)) continue;
    const label = `final.${field}`;
    return diffEntry(label, leftValue, rightValue, `${label}: ${JSON.stringify(leftValue)} !== ${JSON.stringify(rightValue)}`);
  }
  return null;
}

export function formatGoldenMismatch(diff: GoldenSnapshotDiff, scenario?: string): string {
  const scope = scenario === undefined ? '' : ` (${scenario})`;
  return `golden run 不匹配${scope}：第一处差异 label=${diff.label}；left=${diff.leftHash}；right=${diff.rightHash}；${diff.detail}\n${GOLDEN_UPDATE_HINT}`;
}

export function parseGoldenCliArgs(argv: readonly string[]): GoldenCliOptions {
  let scenarioArg = 'all';
  let includeNatural = false;
  let mode: 'check' | 'update' | null = null;
  let out: string | null = null;
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index]!;
    if (arg === '--scenario') {
      const value = argv[index + 1];
      if (value !== 'public-24m' && value !== 'lineage-staged' && value !== 'natural-3gen' && value !== 'all') {
        throw new Error(`未知场景: ${String(value)}（可选 public-24m|lineage-staged|natural-3gen|all）`);
      }
      scenarioArg = value;
      index += 1;
    } else if (arg === '--include-natural') {
      includeNatural = true;
    } else if (arg === '--check') {
      if (mode === 'update') throw new Error('--check 与 --update 不能同时使用');
      mode = 'check';
    } else if (arg === '--update') {
      if (mode === 'check') throw new Error('--check 与 --update 不能同时使用');
      mode = 'update';
    } else if (arg === '--out') {
      const value = argv[index + 1];
      if (value === undefined) throw new Error('--out 需要路径参数');
      out = value;
      index += 1;
    } else {
      throw new Error(`未知参数: ${arg}`);
    }
  }
  const scenarios: readonly GoldenScenarioId[] = scenarioArg === 'all'
    ? (includeNatural ? GOLDEN_SCENARIO_IDS : GOLDEN_FAST_SCENARIO_IDS)
    : [scenarioArg as GoldenScenarioId];
  if (out !== null && scenarios.length !== 1) throw new Error('--out 只能与单个场景一起使用');
  return { scenarios, mode: mode ?? 'check', out };
}

interface GoldenContext {
  readonly scenario: GoldenScenarioId;
  readonly seed: string;
  readonly registry: ContentRegistry;
  readonly content: M5Content;
  readonly tracker: M5RunArchiveTracker;
  state: M5WorldState;
  readonly commands: GoldenCommandEntry[];
  readonly checkpoints: GoldenCheckpointEntry[];
  readonly controlledChain: string[];
  commandCounter: number;
}

function assertGoldenStateValid(state: M5WorldState, label: string): void {
  const problems: string[] = [];
  const parsed = WORLD_SCHEMA.safeParse(state);
  if (!parsed.success) {
    problems.push(...parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`));
  }
  problems.push(...checkM5WorldInvariants(state));
  if (problems.length > 0) {
    throw new Error(`golden ${label} violates the M5 world contract: ${problems.join('; ')}`);
  }
}

function controlledCharacterId(ctx: GoldenContext): string {
  const controlled = ctx.state.politics.controlledCharacterId;
  if (controlled === null) throw new Error(`golden ${ctx.scenario}: no controlled character at month ${ctx.state.clock.monthIndex}`);
  return controlled;
}

function createContext(scenario: GoldenScenarioId, seed: string, registry: ContentRegistry): GoldenContext {
  const state = createFreshM5World(seed, registry);
  const controlled = state.politics.controlledCharacterId;
  return {
    scenario,
    seed,
    registry,
    content: m5Content(registry),
    tracker: new M5RunArchiveTracker(state),
    state,
    commands: [],
    checkpoints: [],
    controlledChain: controlled === null ? [] : [controlled],
    commandCounter: 0,
  };
}

function nextCommandId(ctx: GoldenContext): string {
  ctx.commandCounter += 1;
  return `cmd-golden-${String(ctx.commandCounter).padStart(2, '0')}`;
}

function trackControlled(ctx: GoldenContext): void {
  const next = ctx.state.politics.controlledCharacterId;
  if (next === null) return;
  const previous = ctx.controlledChain[ctx.controlledChain.length - 1] ?? null;
  if (next !== previous) ctx.controlledChain.push(next);
}

function recordCheckpoint(ctx: GoldenContext, label: string): void {
  assertGoldenStateValid(ctx.state, `${ctx.scenario}:${label}`);
  ctx.checkpoints.push({
    label,
    monthIndex: ctx.state.clock.monthIndex,
    revision: ctx.state.revision,
    hash: hashM5WorldState(ctx.state),
  });
}

function issueCommand(
  ctx: GoldenContext,
  kind: string,
  payload: Record<string, unknown>,
): M5CommandResult {
  const actorId = controlledCharacterId(ctx);
  const commandId = nextCommandId(ctx);
  const outcome = executeM5Command(ctx.state, {
    commandId,
    actorId,
    expectedRevision: ctx.state.revision,
    kind,
    payload,
  }, ctx.tracker.currentArchive(ctx.state));
  const result = m5CommandResultSchema.parse(outcome.result);
  ctx.commands.push({
    commandId,
    kind,
    status: result.status,
    code: result.status === 'rejected' ? result.code : null,
  });
  if (result.status === 'applied' || result.status === 'interrupted') {
    ctx.state = outcome.state;
    ctx.tracker.onCommand(result.events);
    trackControlled(ctx);
  } else if (outcome.state !== ctx.state && hashM5WorldState(outcome.state) !== hashM5WorldState(ctx.state)) {
    throw new Error(`golden ${ctx.scenario}: ${result.status} command ${commandId} mutated the world`);
  }
  return result;
}

function advanceOneMonth(ctx: GoldenContext): void {
  const outcome = advanceM5Month({
    state: ctx.state,
    archive: ctx.tracker.nextArchive(ctx.state),
    interruptionPolicy: 'none',
  });
  if (outcome.result.status !== 'applied') {
    const detail = outcome.result.status === 'rejected'
      ? `${outcome.result.code} ${outcome.result.message}`
      : `status=${outcome.result.status}${outcome.result.status === 'interrupted' ? ` (${outcome.result.pauseReason})` : ''}`;
    throw new Error(`golden ${ctx.scenario}: month ${outcome.result.monthIndex} did not apply: ${detail}`);
  }
  ctx.state = outcome.state;
  ctx.tracker.onAdvanceMonth(outcome.result.events);
  trackControlled(ctx);
}

function eventTypeCounts(events: readonly M5ArchiveEvent[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const event of events) counts[event.type] = (counts[event.type] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort(([left], [right]) => compareStableIds(left, right)));
}

function buildSnapshot(ctx: GoldenContext, generationsReached?: number): GoldenSnapshot {
  assertGoldenStateValid(ctx.state, `${ctx.scenario}:final`);
  const state = ctx.state;
  const events = state.events;
  return {
    schema: 'golden-run/1',
    scenario: ctx.scenario,
    seed: ctx.seed,
    engineVersion: M5_ENGINE_VERSION,
    contentHash: ctx.registry.manifest().hash,
    hashVersion: HASH_VERSION,
    lifespanScaleBp: state.sandbox.lifespanScaleBp,
    commands: ctx.commands,
    checkpoints: ctx.checkpoints,
    final: {
      monthIndex: state.clock.monthIndex,
      revision: state.revision,
      eventSequence: state.eventSequence,
      hash: hashM5WorldState(state),
      livingCharacters: state.characters.filter((character) => character.status === 'living').length,
      deceasedCharacters: state.characters.filter((character) => character.status === 'deceased').length,
      eventCount: events.length,
      eventTypeCounts: eventTypeCounts(events),
      controlledChain: ctx.controlledChain,
    },
    ...(generationsReached === undefined ? {} : { generationsReached }),
  };
}

function birthPayload(
  ctx: GoldenContext,
  templateIndex: number,
  biologicalParentIds: readonly string[],
  socialParentIds: readonly string[],
): Record<string, unknown> {
  const templates = ctx.content.characterTemplates();
  const template = templates[templateIndex % templates.length]!;
  const locationId = template.initialLocationIds[0];
  if (locationId === undefined) throw new Error(`golden ${ctx.scenario}: template ${template.templateId} has no initial location`);
  return {
    templateId: template.templateId,
    locationId,
    biologicalParentIds: [...biologicalParentIds],
    socialParentIds: [...socialParentIds],
  };
}

function runPublic24m(registry: ContentRegistry): GoldenSnapshot {
  const ctx = createContext('public-24m', GOLDEN_SCENARIO_SEEDS['public-24m'], registry);
  recordCheckpoint(ctx, 'genesis');
  issueCommand(ctx, 'set_sandbox_settings', {
    actingCharacterId: controlledCharacterId(ctx),
    lifespanScaleBp: M5_LIFESPAN_SCALE_BP_MIN,
  });
  issueCommand(ctx, 'create_birth', birthPayload(ctx, 0, [controlledCharacterId(ctx)], []));
  issueCommand(ctx, 'start_training', {
    actingCharacterId: controlledCharacterId(ctx),
    skillId: 'ninjutsu',
  });
  advanceOneMonth(ctx);
  issueCommand(ctx, 'start_free_travel', {
    actingCharacterId: controlledCharacterId(ctx),
    destinationProvinceId: 'shinobi-m1:location-river-crossing',
  });
  advanceOneMonth(ctx);
  advanceOneMonth(ctx);

  const controlledId = ctx.state.politics.controlledCharacterId;
  if (controlledId !== null) {
    const openNpcContracts = ctx.state.contracts
      .filter((contract) => contract.status === 'open' && contract.issuerCharacterId !== controlledId)
      .sort((left, right) => compareStableIds(left.contractId, right.contractId));
    const firstContract = openNpcContracts[0];
    if (firstContract !== undefined) {
      const accepted = issueCommand(ctx, 'accept_contract', {
        actingCharacterId: controlledCharacterId(ctx),
        contractId: firstContract.contractId,
      });
      if (accepted.status === 'applied') {
        issueCommand(ctx, 'start_travel', {
          actingCharacterId: controlledCharacterId(ctx),
          contractId: firstContract.contractId,
        });
      }
    }
  }

  while (ctx.state.clock.monthIndex < 24) {
    advanceOneMonth(ctx);
    const month = ctx.state.clock.monthIndex;
    if (month === 6 || month === 12 || month === 18 || month === 24) {
      recordCheckpoint(ctx, `month-${month}`);
    }
  }
  return buildSnapshot(ctx);
}

function setLifeStreamRoll(
  state: M5WorldState,
  characterId: string,
  predicate: (roll: number) => boolean,
): void {
  const limit = 2 ** 53;
  const cutoff = limit - (limit % 10_000);
  let encoded: string | null = null;
  for (let candidate = 1n; candidate < 2_000_000n; candidate += 1n) {
    const next = splitmix64Next(candidate);
    const value = Number(next.value >> 11n);
    if (value >= cutoff) continue;
    if (predicate(value % 10_000)) {
      encoded = candidate.toString(16).padStart(16, '0');
      break;
    }
  }
  if (encoded === null) throw new Error(`no RNG state found for ${characterId}`);
  state.rng = rngSnapshotSchema.parse({
    ...state.rng,
    streams: { ...state.rng.streams, [`character.life.${characterId}`]: encoded },
  });
}

/** Forces a monthly mortality roll under 50 for dying ids and 9000+ for everyone else. */
function forceMortality(state: M5WorldState, dyingCharacterIds: readonly string[]): void {
  const dying = new Set(dyingCharacterIds);
  for (const character of state.characters) {
    setLifeStreamRoll(
      state,
      character.characterId,
      dying.has(character.characterId) ? (roll) => roll < 50 : (roll) => roll >= 9_000,
    );
  }
}

/**
 * Fast-forwards the calendar without simulating skipped months. Mirrors the
 * frozen M4 engine death fixture: clock/tickCount, character ages, the ledger
 * checkpoint boundary and the current-month counters are rebased consistently;
 * retained history is untouched because no event is dated to the skipped months.
 */
function fastForwardToMonth(state: M5WorldState, monthIndex: number): M5WorldState {
  const next = structuredClone(state);
  next.clock.monthIndex = monthIndex;
  next.tickCount = monthIndex;
  for (const character of next.characters) character.ageMonths = monthIndex - character.birthMonthIndex;
  next.economy.ledger = [];
  next.economy.ledgerSequence = 0;
  next.economy.ledgerCheckpoint = {
    throughMonthIndex: monthIndex >= 2 ? monthIndex - 2 : null,
    throughSequence: 0,
    balancesByAccountId: Object.fromEntries(next.economy.accounts.map((account) => [account.accountId, account.balance])),
  };
  next.currentMonthEventCount = 0;
  next.currentMonthBirthCount = 0;
  next.currentMonthCommandExecutionIds = [];
  next.currentMonthCombatEncounterCount = 0;
  assertGoldenStateValid(next, 'lineage-staged:fast-forward');
  return next;
}

/**
 * Staging scenario copied from tests/integration/m5Engine.test.ts `runLineage`:
 * forceMortality + fastForwardToMonth prove the absolute rule outcome at
 * lineage boundaries does not drift; it does NOT prove the natural path.
 */
function runLineageStaged(registry: ContentRegistry): GoldenSnapshot {
  const ctx = createContext('lineage-staged', GOLDEN_SCENARIO_SEEDS['lineage-staged'], registry);
  recordCheckpoint(ctx, 'genesis');
  issueCommand(ctx, 'set_sandbox_settings', {
    actingCharacterId: controlledCharacterId(ctx),
    lifespanScaleBp: 1_000,
  });
  for (let index = 0; index < 3; index += 1) {
    const birth = issueCommand(ctx, 'create_birth', birthPayload(ctx, 0, [controlledCharacterId(ctx)], []));
    if (birth.status !== 'applied') throw new Error(`lineage-staged birth ${index} rejected: ${birth.status}`);
  }
  ctx.state = fastForwardToMonth(ctx.state, 100);
  recordCheckpoint(ctx, 'after-fast-forward');
  for (let generation = 1; generation <= 3; generation += 1) {
    const current = controlledCharacterId(ctx);
    forceMortality(ctx.state, [current]);
    advanceOneMonth(ctx);
    const next = ctx.state.politics.controlledCharacterId;
    if (next === null || next === current) {
      throw new Error(`lineage-staged generation ${generation} did not transfer control`);
    }
    recordCheckpoint(ctx, `succession-${generation}`);
  }
  return buildSnapshot(ctx);
}

function oldestLivingAdult(state: M5WorldState, minAgeMonths: number): M5WorldState['characters'][number] | null {
  const adults = state.characters
    .filter((character) => character.status === 'living' && character.ageMonths >= minAgeMonths)
    .sort((left, right) =>
      left.birthMonthIndex - right.birthMonthIndex
      || compareStableIds(left.characterId, right.characterId));
  return adults[0] ?? null;
}

function chooseBirthParents(
  state: M5WorldState,
  minBiologicalParentAgeMonths: number,
): { readonly biologicalParentId: string; readonly socialParentIds: readonly string[] } | null {
  const controlledId = state.politics.controlledCharacterId;
  if (controlledId === null) return null;
  const controlled = state.characters.find((character) => character.characterId === controlledId);
  if (!controlled || controlled.status !== 'living') return null;
  if (controlled.ageMonths >= minBiologicalParentAgeMonths) {
    return { biologicalParentId: controlledId, socialParentIds: [] };
  }
  const adult = oldestLivingAdult(state, minBiologicalParentAgeMonths);
  if (adult === null) return null;
  return {
    biologicalParentId: adult.characterId,
    socialParentIds: adult.characterId === controlledId ? [] : [controlledId],
  };
}

function hasLivingChild(state: M5WorldState, parentId: string): boolean {
  const livingIds = new Set(state.characters.filter((character) => character.status === 'living').map((character) => character.characterId));
  return state.parentage.some((record) =>
    ((record.biologicalParentIds as readonly string[]).includes(parentId)
      || (record.socialParentIds as readonly string[]).includes(parentId))
    && livingIds.has(record.childId));
}

function runNatural3Gen(registry: ContentRegistry): GoldenSnapshot {
  const ctx = createContext('natural-3gen', GOLDEN_SCENARIO_SEEDS['natural-3gen'], registry);
  recordCheckpoint(ctx, 'genesis');
  issueCommand(ctx, 'set_sandbox_settings', {
    actingCharacterId: controlledCharacterId(ctx),
    lifespanScaleBp: 1_000,
  });
  const minBiologicalParentAgeMonths = registry.m1Content()?.m2Rules.minBiologicalParentAgeMonths ?? 180;
  let birthAttempts = 0;
  while (ctx.controlledChain.length < 4 && ctx.state.clock.monthIndex < 400) {
    if (ctx.state.clock.monthIndex % 12 === 0) {
      const controlledId = ctx.state.politics.controlledCharacterId;
      if (controlledId !== null && !hasLivingChild(ctx.state, controlledId)) {
        const parents = chooseBirthParents(ctx.state, minBiologicalParentAgeMonths);
        if (parents !== null) {
          const payload = birthPayload(ctx, birthAttempts, [parents.biologicalParentId], parents.socialParentIds);
          birthAttempts += 1;
          issueCommand(ctx, 'create_birth', payload);
        }
      }
    }
    const chainBefore = ctx.controlledChain.length;
    advanceOneMonth(ctx);
    if (ctx.controlledChain.length > chainBefore) {
      recordCheckpoint(ctx, `succession-${ctx.controlledChain.length - 1}`);
    }
  }
  if (ctx.controlledChain.length < 4 && ctx.state.clock.monthIndex === 400) {
    recordCheckpoint(ctx, 'month-400');
  }
  return buildSnapshot(ctx, ctx.controlledChain.length - 1);
}

export function runGoldenScenario(scenario: GoldenScenarioId): GoldenSnapshot {
  const registry = createM5ContentRegistry();
  switch (scenario) {
    case 'public-24m':
      return runPublic24m(registry);
    case 'lineage-staged':
      return runLineageStaged(registry);
    case 'natural-3gen':
      return runNatural3Gen(registry);
  }
}
