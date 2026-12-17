import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { MAX_MONTH_INDEX } from '../src/simulation/core/clock';
import { compareStableIds, deriveStableId } from '../src/simulation/core/ids';
import { advanceM5Month, executeM5Command } from '../src/simulation/core/m5Engine';
import { createM5ContentRegistry, m5Content } from '../src/simulation/core/m5Content';
import { checkM5WorldInvariants, hashM5WorldState } from '../src/simulation/core/m5State';
import {
  M5_CONTENT_PACK_VERSION,
  M5_ENGINE_VERSION,
  M5_MAX_BIRTHS_PER_MONTH,
  M5_MAX_CHARACTER_RECORDS,
  M5_MAX_LIVING_CHARACTERS,
  type M5ArchiveEvent,
  type M5WorldState,
} from '../src/simulation/core/m5Types';
import type { ContentRegistry } from '../src/simulation/core/registry';
import {
  M5RunArchiveTracker,
  M5_LIFESPAN_HISTOGRAM_BUCKETS,
  createFreshM5World,
  histogram,
  measureJsonUtf8Bytes,
  summarizeNumbers,
  summarizeTickLatency,
  validateM5HistoryAgainstState,
  type M5HistogramBucket,
  type M5SummaryStats,
  type M5TickLatencyStats,
} from './m5-harness';

const DEFAULT_SEEDS = ['m5-campaign-1', 'm5-campaign-2', 'm5-campaign-3'] as const;
const DEFAULT_MONTHS = 1800;
const DEFAULT_BIRTH_INTERVAL_MONTHS = 12;

export interface M5LongRunReportOptions {
  readonly seeds: readonly string[];
  readonly months: number;
  readonly birthIntervalMonths?: number;
}

export interface M5NumberDistribution extends M5SummaryStats {
  readonly values: readonly number[];
}

export interface M5LifespanDistribution extends M5NumberDistribution {
  readonly histogram: readonly M5HistogramBucket[];
}

export interface M5LongRunInvariantProblem {
  readonly context: string;
  readonly monthIndex: number;
  readonly commandId: string | null;
  readonly problems: readonly string[];
}

export interface M5LongRunCommandProblem {
  readonly context: string;
  readonly monthIndex: number;
  readonly commandId: string | null;
  readonly status: 'rejected' | 'duplicate' | 'cancelled' | 'interrupted';
  readonly code: string | null;
  readonly message: string;
}

export interface M5LongRunCheckpoint {
  readonly monthIndex: number;
  readonly eventSequence: number;
  readonly aggregatedEventCount: number;
  readonly archiveBytes: number;
}

export interface M5LongRunClanState {
  readonly clanId: string;
  readonly leaderCharacterId: string | null;
  readonly hasLivingLeader: boolean;
  readonly activeMemberCount: number;
  readonly livingActiveMemberCount: number;
  readonly totalMemberships: number;
  readonly survived: boolean;
}

export interface M5LongRunSettlementAccount {
  readonly settlementId: string;
  readonly resourceId: string;
  readonly balance: number;
}

export interface M5LongRunResourceDistribution extends M5NumberDistribution {
  readonly resourceId: string;
  readonly accountCount: number;
  readonly total: number;
}

export interface M5LongRunSeedResult {
  readonly seed: string;
  readonly worldId: string;
  readonly monthsRequested: number;
  readonly monthsCompleted: number;
  readonly status: 'completed' | 'valid_collapse' | 'error';
  readonly validCollapse: boolean;
  readonly collapseMonthIndex: number | null;
  readonly collapseReason: string | null;
  readonly finalStateHash: string;
  readonly births: number;
  readonly deaths: number;
  readonly deathsByCause: { readonly age: number; readonly combat: number };
  readonly livingAtEnd: number;
  readonly characterRecords: number;
  readonly lifespanMonths: M5LifespanDistribution;
  readonly generations: {
    readonly maximumBiologicalDepth: number;
    readonly controlledCharacters: number;
    readonly deepestControlledDepth: number;
    readonly controlledGenerationsReached: number;
    readonly controlSuccessions: number;
    readonly controlVacancies: number;
  };
  readonly clanState: readonly M5LongRunClanState[];
  readonly clansSurvived: number;
  readonly leadershipChanges: {
    readonly clanLeaderChanged: {
      readonly total: number;
      readonly succession: number;
      readonly vacancy: number;
    };
    readonly controlSuccessions: number;
    readonly controlVacancies: number;
  };
  readonly wealth: {
    readonly settlementAccounts: readonly M5LongRunSettlementAccount[];
    readonly resourceDistributions: readonly M5LongRunResourceDistribution[];
    readonly totalCurrency: number;
  };
  readonly skillsPower: {
    readonly livingCharacters: number;
    readonly totalSkillXp: number;
    readonly skillXpTotal: M5NumberDistribution;
    readonly skillCountPerCharacter: M5NumberDistribution;
    readonly maxSkillXp: M5NumberDistribution;
    readonly attributeTotal: M5NumberDistribution;
    readonly aptitudeBP: M5NumberDistribution;
  };
  readonly activityDiversity: {
    readonly distinctEventTypes: number;
    readonly eventTypeCounts: Readonly<Record<string, number>>;
    readonly activeActivities: {
      readonly total: number;
      readonly byKind: Readonly<Record<string, number>>;
      readonly actorsWithActivity: number;
    };
  };
  readonly history: {
    readonly eventSequence: number;
    readonly aggregatedEventCount: number;
    readonly archiveFloorSequence: number;
    readonly legacyEventsUnavailable: number;
    readonly rollingWindowEventCount: number;
    readonly stateJsonBytes: number;
    readonly archiveBytes: number;
    readonly checkpoints: readonly M5LongRunCheckpoint[];
  };
  readonly fixtureBirths: {
    readonly intervalMonths: number;
    readonly attempts: number;
    readonly created: number;
    readonly skippedCapacity: number;
    readonly skippedNotEligible: number;
  };
  readonly timing: {
    readonly totalRuntimeMs: number;
    readonly tickLatencyMs: M5TickLatencyStats;
    readonly monthsAdvanced: number;
  };
  readonly invariantErrors: readonly M5LongRunInvariantProblem[];
  readonly commandErrors: readonly M5LongRunCommandProblem[];
}

export interface M5LongRunReport {
  readonly id: 'M5-LONGRUN-01';
  readonly months: number;
  readonly seeds: readonly string[];
  readonly results: readonly M5LongRunSeedResult[];
  readonly aggregate: {
    readonly seedCount: number;
    readonly seeds: readonly string[];
    readonly months: number;
    readonly births: M5NumberDistribution;
    readonly deaths: M5NumberDistribution;
    readonly livingAtEnd: M5NumberDistribution;
    readonly maximumGenerationDepth: M5NumberDistribution;
    readonly controlledGenerationsReached: M5NumberDistribution;
    readonly controlSuccessions: M5NumberDistribution;
    readonly clanLeaderChanges: M5NumberDistribution;
    readonly clansSurvived: M5NumberDistribution;
    readonly distinctEventTypes: M5NumberDistribution;
    readonly archiveEvents: M5NumberDistribution;
    readonly archiveBytes: M5NumberDistribution;
    readonly lifespanMonths: M5LifespanDistribution;
    readonly skillsPower: {
      readonly skillXpTotal: M5NumberDistribution;
      readonly attributeTotal: M5NumberDistribution;
      readonly aptitudeBP: M5NumberDistribution;
    };
    readonly wealth: {
      readonly resourceDistributions: readonly M5LongRunResourceDistribution[];
    };
    readonly completedSeeds: number;
    readonly validCollapseSeeds: readonly string[];
    readonly invariantFailureSeeds: readonly string[];
    readonly commandFailureSeeds: readonly string[];
  };
  readonly metadata: {
    readonly deterministic: true;
    readonly defaultMonths: number;
    readonly defaultSeeds: readonly string[];
    readonly birthIntervalMonths: number;
    readonly birthPolicy: string;
    readonly archiveBytesEncoding: 'json-utf8';
    readonly engineVersion: string;
    readonly contentPack: string;
    readonly contentHash: string;
  };
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export function isValidCollapseState(state: M5WorldState): string | null {
  const living = state.characters.filter((character) => character.status === 'living').length;
  if (living === 0) return 'no_living_characters';
  if (state.politics.controlledCharacterId === null) return 'controlled_character_dead_no_eligible_heir';
  return null;
}

/**
 * Validates the aggregated archive against the complete state using the real
 * production history/state validators. Any violation throws an Error naming
 * the reproducible seed.
 */
export function validateM5LongRunArchive(
  seed: string,
  state: M5WorldState,
  events: readonly M5ArchiveEvent[],
): void {
  const problems: string[] = [];
  const expectedEventCount = state.eventSequence - state.archiveFloorSequence + 1;
  if (events.length !== expectedEventCount) {
    problems.push(
      `aggregated events (${events.length}) must equal head-floor+1 (${expectedEventCount}) `
      + `for archive floor ${state.archiveFloorSequence} and head sequence ${state.eventSequence}`,
    );
  } else if (events[0]?.sequence !== state.archiveFloorSequence
    || events[events.length - 1]?.sequence !== state.eventSequence) {
    problems.push(
      `aggregated event sequences [${events[0]?.sequence ?? 'none'}..${events[events.length - 1]?.sequence ?? 'none'}] `
      + `must equal archive range [${state.archiveFloorSequence}..${state.eventSequence}]`,
    );
  }
  if (problems.length === 0) {
    try {
      validateM5HistoryAgainstState(state, events);
    } catch (error) {
      problems.push(errorMessage(error));
    }
  }
  if (problems.length > 0) {
    throw new Error(`M5 long-run invariant violation for seed ${seed}: ${problems.join('; ')}`);
  }
}

function normalizeSeeds(seeds: readonly string[]): string[] {
  if (!Array.isArray(seeds) || seeds.length === 0) throw new Error('Provide one or more seeds');
  const normalized = seeds.map((seed) => {
    if (typeof seed !== 'string') throw new Error('Every seed must be a string');
    const trimmed = seed.trim();
    if (trimmed.length < 1 || trimmed.length > 128) {
      throw new Error('Every seed must contain between 1 and 128 characters');
    }
    return trimmed;
  });
  if (new Set(normalized).size !== normalized.length) throw new Error('Duplicate seed supplied');
  return normalized;
}

function validateMonths(months: number): void {
  if (!Number.isSafeInteger(months) || months < 1 || months > MAX_MONTH_INDEX) {
    throw new Error(`Months must be an integer from 1 through ${MAX_MONTH_INDEX}`);
  }
}

function validateBirthInterval(months: number): void {
  if (!Number.isSafeInteger(months) || months < 1 || months > MAX_MONTH_INDEX) {
    throw new Error(`birthIntervalMonths must be an integer from 1 through ${MAX_MONTH_INDEX}`);
  }
}

function distributionOf(values: readonly number[]): M5NumberDistribution {
  const ordered = [...values];
  return { ...summarizeNumbers(ordered), values: ordered };
}

function lifespanDistribution(values: readonly number[]): M5LifespanDistribution {
  const ordered = [...values].sort((left, right) => left - right);
  return {
    ...summarizeNumbers(ordered),
    values: ordered,
    histogram: histogram(ordered, M5_LIFESPAN_HISTOGRAM_BUCKETS),
  };
}

function generationsOf(state: M5WorldState): Map<string, number> {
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
  for (const character of state.characters) depthOf(character.characterId);
  return memo;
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

function eventTypeCounts(events: readonly M5ArchiveEvent[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const event of events) counts[event.type] = (counts[event.type] ?? 0) + 1;
  return Object.fromEntries(Object.entries(counts).sort(([left], [right]) => compareStableIds(left, right)));
}

function collectLifespans(state: M5WorldState, events: readonly M5ArchiveEvent[]): {
  readonly lifespans: readonly number[];
  readonly deathsByCause: { readonly age: number; readonly combat: number };
} {
  const lifespans: number[] = [];
  let age = 0;
  let combat = 0;
  for (const character of state.characters) {
    if (character.status !== 'deceased') continue;
    const deathMonth = character.deathMonthIndex ?? state.clock.monthIndex;
    lifespans.push(deathMonth - character.birthMonthIndex);
    if (character.deathCause === 'age') age += 1;
    else if (character.deathCause === 'combat') combat += 1;
  }
  const deathsFromEvents = events.filter((event) => event.type === 'character_died').length;
  if (lifespans.length !== deathsFromEvents) {
    throw new Error(
      `deceased character records (${lifespans.length}) must match character_died events (${deathsFromEvents})`,
    );
  }
  return { lifespans, deathsByCause: { age, combat } };
}

function collectClanState(state: M5WorldState): {
  readonly clanState: readonly M5LongRunClanState[];
  readonly clansSurvived: number;
} {
  const clans = [...state.politics.clans].sort((left, right) => compareStableIds(left.clanId, right.clanId));
  const clanState = clans.map((clan) => {
    const leader = clan.leaderCharacterId === null
      ? undefined
      : state.characters.find((character) => character.characterId === clan.leaderCharacterId);
    const memberships = state.politics.clanMemberships.filter((membership) => membership.clanId === clan.clanId);
    const active = memberships.filter((membership) => membership.status === 'active');
    let livingActive = 0;
    for (const membership of active) {
      const character = state.characters.find((candidate) => candidate.characterId === membership.characterId);
      if (character?.status === 'living') livingActive += 1;
    }
    return {
      clanId: clan.clanId,
      leaderCharacterId: clan.leaderCharacterId === null ? null : String(clan.leaderCharacterId),
      hasLivingLeader: leader?.status === 'living',
      activeMemberCount: active.length,
      livingActiveMemberCount: livingActive,
      totalMemberships: memberships.length,
      survived: livingActive > 0,
    };
  });
  return { clanState, clansSurvived: clanState.filter((clan) => clan.survived).length };
}

function collectWealth(state: M5WorldState): M5LongRunSeedResult['wealth'] {
  const settlementAccounts = state.economy.accounts
    .filter((account) => account.kind === 'settlement')
    .map((account) => ({
      settlementId: account.settlementId,
      resourceId: account.resourceId,
      balance: account.balance,
    }))
    .sort((left, right) =>
      compareStableIds(left.resourceId, right.resourceId)
      || compareStableIds(left.settlementId, right.settlementId));
  const resourceIds = [...new Set(settlementAccounts.map((account) => account.resourceId))].sort(compareStableIds);
  const resourceDistributions = resourceIds.map((resourceId) => {
    const balances = settlementAccounts
      .filter((account) => account.resourceId === resourceId)
      .map((account) => account.balance);
    return {
      resourceId,
      accountCount: balances.length,
      ...summarizeNumbers(balances),
      total: balances.reduce((sum, balance) => sum + balance, 0),
      values: balances,
    };
  });
  const totalCurrency = settlementAccounts
    .filter((account) => account.resourceId === 'shinobi-m3:resource-currency')
    .reduce((sum, account) => sum + account.balance, 0);
  return { settlementAccounts, resourceDistributions, totalCurrency };
}

function collectSkillsPower(state: M5WorldState): M5LongRunSeedResult['skillsPower'] {
  const living = state.characters.filter((character) => character.status === 'living');
  const skillXpTotal: number[] = [];
  const skillCountPerCharacter: number[] = [];
  const maxSkillXp: number[] = [];
  const attributeTotal: number[] = [];
  const aptitudeBP: number[] = [];
  for (const character of living) {
    const xpValues = Object.values(character.skills).map((skill) => skill.xp);
    const totalXp = xpValues.reduce((sum, xp) => sum + xp, 0);
    skillXpTotal.push(totalXp);
    skillCountPerCharacter.push(xpValues.length);
    maxSkillXp.push(xpValues.length === 0 ? 0 : Math.max(...xpValues));
    attributeTotal.push(Object.values(character.attributes).reduce((sum, value) => sum + value, 0));
    aptitudeBP.push(character.aptitudeBP);
  }
  return {
    livingCharacters: living.length,
    totalSkillXp: skillXpTotal.reduce((sum, xp) => sum + xp, 0),
    skillXpTotal: distributionOf(skillXpTotal),
    skillCountPerCharacter: distributionOf(skillCountPerCharacter),
    maxSkillXp: distributionOf(maxSkillXp),
    attributeTotal: distributionOf(attributeTotal),
    aptitudeBP: distributionOf(aptitudeBP),
  };
}

function collectActivityDiversity(state: M5WorldState, events: readonly M5ArchiveEvent[]): M5LongRunSeedResult['activityDiversity'] {
  const counts = eventTypeCounts(events);
  const byKind: Record<string, number> = {};
  const actors = new Set<string>();
  for (const activity of state.activities) {
    const raw = activity as { readonly kind?: unknown; readonly actorId?: unknown };
    const kind = typeof raw.kind === 'string' ? raw.kind : 'unknown';
    byKind[kind] = (byKind[kind] ?? 0) + 1;
    if (typeof raw.actorId === 'string') actors.add(raw.actorId);
  }
  return {
    distinctEventTypes: Object.keys(counts).length,
    eventTypeCounts: counts,
    activeActivities: {
      total: state.activities.length,
      byKind: Object.fromEntries(Object.entries(byKind).sort(([left], [right]) => compareStableIds(left, right))),
      actorsWithActivity: actors.size,
    },
  };
}

function leadershipCounts(events: readonly M5ArchiveEvent[]): M5LongRunSeedResult['leadershipChanges']['clanLeaderChanged'] {
  let succession = 0;
  let vacancy = 0;
  for (const event of events) {
    if (event.type !== 'clan_leader_changed') continue;
    const payload = (event as { readonly payload?: { readonly reason?: unknown } }).payload;
    if (payload?.reason === 'succession') succession += 1;
    else if (payload?.reason === 'vacancy') vacancy += 1;
  }
  return { total: succession + vacancy, succession, vacancy };
}

interface SeedRunOutcome {
  readonly result: M5LongRunSeedResult;
}

function runSeed(
  seed: string,
  months: number,
  birthIntervalMonths: number,
  registry: ContentRegistry,
): SeedRunOutcome {
  const content = m5Content(registry);
  const templates = content.characterTemplates();
  const minBiologicalParentAgeMonths = registry.m1Content()?.m2Rules.minBiologicalParentAgeMonths ?? 180;
  const started = performance.now();
  const initialState = createFreshM5World(seed, registry);
  const tracker = new M5RunArchiveTracker(initialState);
  let state = initialState;
  const invariantErrors: M5LongRunInvariantProblem[] = [];
  const commandErrors: M5LongRunCommandProblem[] = [];
  const checkpoints: M5LongRunCheckpoint[] = [];
  const tickDurationsMs: number[] = [];
  const checkpointInterval = Math.max(1, Math.floor(months / 4));
  let fixtureAttempts = 0;
  let fixtureCreated = 0;
  let fixtureSkippedCapacity = 0;
  let fixtureSkippedNotEligible = 0;
  let previousControlled = state.politics.controlledCharacterId;
  const controlledIds = new Set<string>();
  if (previousControlled !== null) controlledIds.add(previousControlled);
  let controlSuccessions = 0;
  let controlVacancies = 0;
  let collapseReason: string | null = null;
  let collapseMonthIndex: number | null = null;

  const recordCheckpoint = (): void => {
    const monthIndex = state.clock.monthIndex;
    if (checkpoints[checkpoints.length - 1]?.monthIndex === monthIndex) return;
    checkpoints.push({
      monthIndex,
      eventSequence: state.eventSequence,
      aggregatedEventCount: tracker.events.length,
      archiveBytes: measureJsonUtf8Bytes(tracker.events),
    });
  };

  for (let month = 0; month < months; month += 1) {
    if (month % birthIntervalMonths === 0) {
      const living = state.characters.filter((character) => character.status === 'living').length;
      if (state.characters.length >= M5_MAX_CHARACTER_RECORDS
        || living >= M5_MAX_LIVING_CHARACTERS
        || state.currentMonthBirthCount >= M5_MAX_BIRTHS_PER_MONTH) {
        fixtureSkippedCapacity += 1;
      } else {
        const controlledId = state.politics.controlledCharacterId;
        const parents = chooseBirthParents(state, minBiologicalParentAgeMonths);
        if (controlledId === null || parents === null) {
          fixtureSkippedNotEligible += 1;
        } else {
          const template = templates[fixtureAttempts % templates.length]!;
          const locationId = template.initialLocationIds[0];
          if (locationId === undefined) throw new Error(`M5 long-run template ${template.templateId} has no initial location`);
          const commandId = deriveStableId('cmd', `m5-longrun|${seed}|birth|${month}`);
          const outcome = executeM5Command(state, {
            commandId,
            actorId: controlledId,
            expectedRevision: state.revision,
            kind: 'create_birth',
            payload: {
              templateId: template.templateId,
              locationId,
              biologicalParentIds: [parents.biologicalParentId],
              socialParentIds: [...parents.socialParentIds],
            },
          }, tracker.currentArchive(state));
          fixtureAttempts += 1;
          if (outcome.result.status === 'applied') {
            state = outcome.state;
            tracker.onCommand(outcome.result.events);
            fixtureCreated += 1;
          } else {
            const status = outcome.result.status;
            const code = status === 'rejected' ? outcome.result.code : null;
            const message = status === 'rejected'
              ? outcome.result.message
              : `Fixture birth returned ${status}`;
            if (code === 'INVARIANT_VIOLATION') {
              invariantErrors.push({
                context: 'fixture_birth',
                monthIndex: state.clock.monthIndex,
                commandId,
                problems: [`${code}: ${message}`],
              });
            } else {
              commandErrors.push({
                context: 'fixture_birth',
                monthIndex: state.clock.monthIndex,
                commandId,
                status,
                code,
                message,
              });
            }
            if (invariantErrors.length > 0) break;
          }
        }
      }
    }

    const tickStarted = performance.now();
    const outcome = advanceM5Month({
      state,
      archive: tracker.nextArchive(state),
      interruptionPolicy: 'none',
    });
    tickDurationsMs.push(performance.now() - tickStarted);
    if (outcome.result.status === 'rejected') {
      const code = outcome.result.code;
      const monthIndex = state.clock.monthIndex + 1;
      const commandId = deriveStableId('cmd', `m5-month|${state.worldId}|${monthIndex}`);
      if (code === 'INVARIANT_VIOLATION') {
        invariantErrors.push({
          context: 'advance',
          monthIndex,
          commandId,
          problems: [`${code}: ${outcome.result.message}`],
        });
      } else {
        commandErrors.push({
          context: 'advance',
          monthIndex,
          commandId,
          status: 'rejected',
          code,
          message: outcome.result.message,
        });
      }
      break;
    }
    state = outcome.state;
    tracker.onAdvanceMonth(outcome.result.events);

    const nextControlled = state.politics.controlledCharacterId;
    if (nextControlled !== previousControlled) {
      if (nextControlled === null) controlVacancies += 1;
      else {
        controlSuccessions += 1;
        controlledIds.add(nextControlled);
      }
      previousControlled = nextControlled;
    }

    const collapse = isValidCollapseState(state);
    if (collapse !== null) {
      collapseReason = collapse;
      collapseMonthIndex = state.clock.monthIndex;
    }
    if (state.clock.monthIndex % checkpointInterval === 0 || state.clock.monthIndex === months || collapse !== null) {
      recordCheckpoint();
    }
    if (collapse !== null) break;
  }
  recordCheckpoint();

  const finalStateProblems = checkM5WorldInvariants(state);
  if (finalStateProblems.length > 0) {
    invariantErrors.push({
      context: 'final_state',
      monthIndex: state.clock.monthIndex,
      commandId: null,
      problems: finalStateProblems,
    });
  }
  try {
    validateM5LongRunArchive(seed, state, tracker.events);
  } catch (error) {
    invariantErrors.push({
      context: 'archive_validation',
      monthIndex: state.clock.monthIndex,
      commandId: null,
      problems: [errorMessage(error)],
    });
  }

  let lifespans: readonly number[] = [];
  let deathsByCause = { age: 0, combat: 0 };
  try {
    const collected = collectLifespans(state, tracker.events);
    lifespans = collected.lifespans;
    deathsByCause = collected.deathsByCause;
  } catch (error) {
    invariantErrors.push({
      context: 'death_reconciliation',
      monthIndex: state.clock.monthIndex,
      commandId: null,
      problems: [errorMessage(error)],
    });
  }

  const events = tracker.events;
  const births = events.filter((event) => event.type === 'character_born').length;
  const deaths = events.filter((event) => event.type === 'character_died').length;
  const depths = generationsOf(state);
  const maximumBiologicalDepth = Math.max(0, ...state.characters.map((character) => depths.get(character.characterId) ?? 0));
  const controlledDepths = [...controlledIds].map((characterId) => depths.get(characterId) ?? 0);
  const deepestControlledDepth = Math.max(0, ...controlledDepths);
  const clan = collectClanState(state);
  const wealth = collectWealth(state);
  const skillsPower = collectSkillsPower(state);
  const activityDiversity = collectActivityDiversity(state, events);
  const clanLeaderChanged = leadershipCounts(events);
  const status: M5LongRunSeedResult['status'] = invariantErrors.length > 0 || commandErrors.length > 0
    ? 'error'
    : collapseReason !== null
      ? 'valid_collapse'
      : 'completed';
  const totalRuntimeMs = performance.now() - started;

  return {
    result: {
      seed,
      worldId: state.worldId,
      monthsRequested: months,
      monthsCompleted: state.clock.monthIndex,
      status,
      validCollapse: collapseReason !== null,
      collapseMonthIndex,
      collapseReason,
      finalStateHash: hashM5WorldState(state),
      births,
      deaths,
      deathsByCause,
      livingAtEnd: state.characters.filter((character) => character.status === 'living').length,
      characterRecords: state.characters.length,
      lifespanMonths: lifespanDistribution(lifespans),
      generations: {
        maximumBiologicalDepth,
        controlledCharacters: controlledIds.size,
        deepestControlledDepth,
        controlledGenerationsReached: deepestControlledDepth + 1,
        controlSuccessions,
        controlVacancies,
      },
      clanState: clan.clanState,
      clansSurvived: clan.clansSurvived,
      leadershipChanges: {
        clanLeaderChanged,
        controlSuccessions,
        controlVacancies,
      },
      wealth,
      skillsPower,
      activityDiversity,
      history: {
        eventSequence: state.eventSequence,
        aggregatedEventCount: events.length,
        archiveFloorSequence: state.archiveFloorSequence,
        legacyEventsUnavailable: state.legacyEventsUnavailable,
        rollingWindowEventCount: state.events.length,
        stateJsonBytes: measureJsonUtf8Bytes(state),
        archiveBytes: measureJsonUtf8Bytes(events),
        checkpoints,
      },
      fixtureBirths: {
        intervalMonths: birthIntervalMonths,
        attempts: fixtureAttempts,
        created: fixtureCreated,
        skippedCapacity: fixtureSkippedCapacity,
        skippedNotEligible: fixtureSkippedNotEligible,
      },
      timing: {
        totalRuntimeMs,
        tickLatencyMs: summarizeTickLatency(tickDurationsMs),
        monthsAdvanced: state.clock.monthIndex,
      },
      invariantErrors,
      commandErrors,
    },
  };
}

export function runM5LongRunReport(options: M5LongRunReportOptions): M5LongRunReport {
  const seeds = normalizeSeeds(options.seeds);
  validateMonths(options.months);
  const birthIntervalMonths = options.birthIntervalMonths ?? DEFAULT_BIRTH_INTERVAL_MONTHS;
  validateBirthInterval(birthIntervalMonths);
  const registry = createM5ContentRegistry();
  const manifest = registry.manifest();
  const results = seeds.map((seed) => runSeed(seed, options.months, birthIntervalMonths, registry).result);

  const pooledLifespans = results.flatMap((result) => result.lifespanMonths.values);
  const resourceIds = [...new Set(results.flatMap((result) =>
    result.wealth.resourceDistributions.map((distribution) => distribution.resourceId)))].sort(compareStableIds);
  const resourceAggregate = resourceIds.map((resourceId) => {
    const balances = results.flatMap((result) =>
      result.wealth.resourceDistributions.find((distribution) => distribution.resourceId === resourceId)?.values ?? []);
    return {
      resourceId,
      accountCount: balances.length,
      ...summarizeNumbers(balances),
      total: balances.reduce((sum, balance) => sum + balance, 0),
      values: balances,
    };
  });
  const invariantFailureSeeds = results
    .filter((result) => result.invariantErrors.length > 0)
    .map((result) => result.seed);
  const commandFailureSeeds = results
    .filter((result) => result.commandErrors.length > 0)
    .map((result) => result.seed);

  return {
    id: 'M5-LONGRUN-01',
    months: options.months,
    seeds,
    results,
    aggregate: {
      seedCount: results.length,
      seeds: [...seeds],
      months: options.months,
      births: distributionOf(results.map((result) => result.births)),
      deaths: distributionOf(results.map((result) => result.deaths)),
      livingAtEnd: distributionOf(results.map((result) => result.livingAtEnd)),
      maximumGenerationDepth: distributionOf(results.map((result) => result.generations.maximumBiologicalDepth)),
      controlledGenerationsReached: distributionOf(results.map((result) => result.generations.controlledGenerationsReached)),
      controlSuccessions: distributionOf(results.map((result) => result.leadershipChanges.controlSuccessions)),
      clanLeaderChanges: distributionOf(results.map((result) => result.leadershipChanges.clanLeaderChanged.total)),
      clansSurvived: distributionOf(results.map((result) => result.clansSurvived)),
      distinctEventTypes: distributionOf(results.map((result) => result.activityDiversity.distinctEventTypes)),
      archiveEvents: distributionOf(results.map((result) => result.history.eventSequence)),
      archiveBytes: distributionOf(results.map((result) => result.history.archiveBytes)),
      lifespanMonths: lifespanDistribution(pooledLifespans),
      skillsPower: {
        skillXpTotal: distributionOf(results.flatMap((result) => result.skillsPower.skillXpTotal.values)),
        attributeTotal: distributionOf(results.flatMap((result) => result.skillsPower.attributeTotal.values)),
        aptitudeBP: distributionOf(results.flatMap((result) => result.skillsPower.aptitudeBP.values)),
      },
      wealth: { resourceDistributions: resourceAggregate },
      completedSeeds: results.filter((result) => result.status === 'completed').length,
      validCollapseSeeds: results.filter((result) => result.status === 'valid_collapse').map((result) => result.seed),
      invariantFailureSeeds,
      commandFailureSeeds,
    },
    metadata: {
      deterministic: true,
      defaultMonths: DEFAULT_MONTHS,
      defaultSeeds: [...DEFAULT_SEEDS],
      birthIntervalMonths,
      birthPolicy:
        'Explicit create_birth fixture through the real M5 command API every birthIntervalMonths: '
        + 'controlled character as biological parent when adult, otherwise oldest living adult biologically '
        + 'and the controlled character as social parent; capacity/eligibility skips are recorded separately.',
      archiveBytesEncoding: 'json-utf8',
      engineVersion: M5_ENGINE_VERSION,
      contentPack: M5_CONTENT_PACK_VERSION,
      contentHash: manifest.hash,
    },
  };
}

interface CliOptions {
  readonly seeds: readonly string[];
  readonly months: number;
  readonly birthIntervalMonths: number;
  readonly output: string | null;
  readonly help: boolean;
}

function parseArgs(args: readonly string[]): CliOptions {
  let seeds: readonly string[] = DEFAULT_SEEDS;
  let months = DEFAULT_MONTHS;
  let birthIntervalMonths = DEFAULT_BIRTH_INTERVAL_MONTHS;
  let output: string | null = null;
  let help = false;
  for (let index = 0; index < args.length; index += 1) {
    const argument = args[index];
    if (argument === '--help' || argument === '-h') help = true;
    else if (argument === '--seeds' && args[index + 1]) seeds = args[++index]!.split(',');
    else if (argument === '--months' && args[index + 1]) months = Number(args[++index]);
    else if (argument === '--birth-interval' && args[index + 1]) birthIntervalMonths = Number(args[++index]);
    else if (argument === '--output' && args[index + 1]) output = args[++index]!;
    else throw new Error(`Unknown or incomplete option: ${argument}`);
  }
  return { seeds, months, birthIntervalMonths, output, help };
}

function helpText(): string {
  return [
    'Usage: npm run report:m5:longrun -- --seeds m5-campaign-1,m5-campaign-2,m5-campaign-3 --months 1800 --output artifacts/m5/long-run-report.json',
    `Runs the deterministic ${DEFAULT_MONTHS}-month (150-year) M5 generational long-run report per seed using the real M5 engine and archive validators.`,
    `Default fixed seeds: ${DEFAULT_SEEDS.join(', ')}.`,
    'Reports distributions for births/deaths/lifespan, clan survival/membership, clan and control leadership changes,',
    'settlement wealth, living skills/power, activity/event diversity, history growth checkpoints and errors.',
    'Distinguishes valid collapse (no living eligible heir / no living characters) from invariant violations.',
    `Every invariant or unexpected command failure is printed with its reproducible seed and exits nonzero.`,
    `Bounded smoke: --seeds m5-campaign-1,m5-campaign-2 --months 24 --output /tmp/m5-longrun-smoke.json`,
    `Explicit birth fixture interval: --birth-interval ${DEFAULT_BIRTH_INTERVAL_MONTHS} months.`,
    'JSON and a human-readable summary go to stdout; --output writes the JSON report.',
  ].join('\n');
}

function summaryText(report: M5LongRunReport, wallRuntimeMs: number): string {
  const lines = [
    `M5 long-run report (${report.id}) seeds=${report.seeds.join(',')} months=${report.months} wallMs=${wallRuntimeMs.toFixed(1)}`,
  ];
  for (const result of report.results) {
    lines.push(
      `seed=${result.seed} status=${result.status} months=${result.monthsCompleted}/${result.monthsRequested} `
      + `births=${result.births} deaths=${result.deaths} living=${result.livingAtEnd} `
      + `lifespanMonths[min/p50/p90/max]=${result.lifespanMonths.min}/${result.lifespanMonths.p50}/${result.lifespanMonths.p90}/${result.lifespanMonths.max} `
      + `maxGenDepth=${result.generations.maximumBiologicalDepth} controlledGen=${result.generations.controlledGenerationsReached} `
      + `clansSurvived=${result.clansSurvived}/${result.clanState.length} `
      + `clanLeaderChanges=${result.leadershipChanges.clanLeaderChanged.total} controlSuccessions=${result.leadershipChanges.controlSuccessions} `
      + `wealthCurrency=${result.wealth.totalCurrency} skillXpTotalP50=${result.skillsPower.skillXpTotal.p50} `
      + `distinctEventTypes=${result.activityDiversity.distinctEventTypes} activeActivities=${result.activityDiversity.activeActivities.total} `
      + `archiveEvents=${result.history.eventSequence} archiveBytes=${result.history.archiveBytes} `
      + `tickP50=${result.timing.tickLatencyMs.p50.toFixed(2)}ms tickP95=${result.timing.tickLatencyMs.p95.toFixed(2)}ms `
      + `invariantErrors=${result.invariantErrors.length} commandErrors=${result.commandErrors.length}`,
    );
  }
  lines.push(
    `aggregate: seeds=${report.aggregate.seedCount} completed=${report.aggregate.completedSeeds} `
    + `validCollapse=${report.aggregate.validCollapseSeeds.join(',') || 'none'} `
    + `births[min/p50/max]=${report.aggregate.births.min}/${report.aggregate.births.p50}/${report.aggregate.births.max} `
    + `deaths[min/p50/max]=${report.aggregate.deaths.min}/${report.aggregate.deaths.p50}/${report.aggregate.deaths.max} `
    + `invariantFailureSeeds=${report.aggregate.invariantFailureSeeds.join(',') || 'none'}`,
  );
  return lines.join('\n');
}

function isEntryPoint(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  return path.resolve(entry) === fileURLToPath(import.meta.url);
}

function main(): void {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    process.stdout.write(`${helpText()}\n`);
    return;
  }
  const started = performance.now();
  const report = runM5LongRunReport({
    seeds: options.seeds,
    months: options.months,
    birthIntervalMonths: options.birthIntervalMonths,
  });
  const wallRuntimeMs = performance.now() - started;
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const output = {
    ...report,
    command: `npm run report:m5:longrun -- --seeds ${report.seeds.join(',')} --months ${report.months} --birth-interval ${options.birthIntervalMonths}${options.output === null ? '' : ` --output ${options.output}`}`,
    wallRuntimeMs,
    measuredHead: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
    measuredWorktreeClean: execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim().length === 0,
    timestamp: new Date().toISOString(),
    runtime: {
      node: process.version,
      platform: process.platform,
      architecture: process.arch,
    },
  };
  if (options.output !== null) {
    const outputPath = path.resolve(root, options.output);
    mkdirSync(path.dirname(outputPath), { recursive: true });
    writeFileSync(outputPath, `${JSON.stringify(output, null, 2)}\n`);
  }
  process.stdout.write(`${JSON.stringify(output, null, 2)}\n\n${summaryText(report, wallRuntimeMs)}\n`);
  const failures = report.results.filter((result) =>
    result.invariantErrors.length > 0 || result.commandErrors.length > 0);
  for (const result of failures) {
    for (const problem of result.invariantErrors) {
      process.stderr.write(
        `M5 long-run FAILED seed=${result.seed} context=${problem.context} month=${problem.monthIndex} command=${problem.commandId ?? 'none'}: ${problem.problems.join('; ')}\n`,
      );
    }
    for (const error of result.commandErrors) {
      process.stderr.write(
        `M5 long-run COMMAND ERROR seed=${result.seed} context=${error.context} month=${error.monthIndex} command=${error.commandId ?? 'none'} status=${error.status} code=${error.code ?? 'none'}: ${error.message}\n`,
      );
    }
  }
  if (failures.length > 0) process.exitCode = 1;
}

if (isEntryPoint()) {
  try {
    main();
  } catch (error) {
    process.stderr.write(`${errorMessage(error)}\n`);
    process.exitCode = 1;
  }
}
