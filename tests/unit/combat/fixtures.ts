import type {
  CombatArena,
  CombatCharacter,
  CombatCondition,
  CombatContent,
  CombatEventDraft,
  CombatHealth,
  CombatObjective,
  CombatOrderRule,
  CombatTechnique,
  InjuryArea,
  ResolveCombatInput,
  ResolveCombatResolved,
} from '../../../src/simulation/combat';
import { z } from 'zod';

import { MAX_MONTH_INDEX } from '../../../src/simulation/core/clock';
import { m4ArchiveEventSchema } from '../../../src/simulation/core/m4Types';
import { RngStreams } from '../../../src/simulation/core/rng';
import type { RngSnapshot } from '../../../src/simulation/core/rng';

export const PROVINCE = 'province_a';
export const ARENA = 'arena_a';

export function arena(overrides: Partial<CombatArena> = {}): CombatArena {
  return {
    arenaId: ARENA,
    provinceId: PROVINCE,
    initialDistance: 'middle',
    exits: [{ exitId: 'main', open: true }],
    hitModifierBP: 0,
    ...overrides,
  };
}

export function technique(overrides: Partial<CombatTechnique> = {}): CombatTechnique {
  return {
    techniqueId: 'tech_basic',
    allowedDistances: ['close', 'middle', 'far'],
    energyCost: 0,
    skillId: 'skill_blade',
    hitModifierBP: 0,
    damageType: 'cutting',
    injuryArea: 'torso',
    targetRuleId: 'hostile_living',
    counterTechniqueIds: [],
    ...overrides,
  };
}

export const HOLD: readonly CombatOrderRule[] = [
  { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
];

export function rule(
  condition: CombatCondition,
  actionId: CombatOrderRule['actionId'],
  techniqueId: string | null = null,
): CombatOrderRule {
  return { condition, actionId, techniqueId };
}

export const ATTACK: readonly CombatOrderRule[] = [
  rule({ kind: 'always' }, 'strike', 'tech_basic'),
  ...HOLD,
];
export const HEAVY_ATTACK: readonly CombatOrderRule[] = [
  rule({ kind: 'always' }, 'strike', 'tech_heavy'),
  ...HOLD,
];
export const ADVANCE_THEN_STRIKE: readonly CombatOrderRule[] = [
  rule({ kind: 'always' }, 'advance'),
  ...ATTACK,
];
export const FEINT_THEN_STRIKE: readonly CombatOrderRule[] = [
  rule({ kind: 'always' }, 'feint'),
  ...ATTACK,
];
export const RESTRAIN_THEN_STRIKE: readonly CombatOrderRule[] = [
  rule({ kind: 'always' }, 'restrain'),
  rule({ kind: 'always' }, 'strike', 'tech_down'),
  ...HOLD,
];
export const FINISH_THEN_STRIKE: readonly CombatOrderRule[] = [
  rule({ kind: 'always' }, 'finish'),
  ...ATTACK,
];
export const ASSIST_THEN_GUARD: readonly CombatOrderRule[] = [
  rule({ kind: 'always' }, 'assist'),
  ...HOLD,
];
export const RETREAT_THEN_GUARD: readonly CombatOrderRule[] = [
  rule({ kind: 'always' }, 'retreat'),
  ...HOLD,
];
export const STRIKE_THEN_FINISH: readonly CombatOrderRule[] = [
  ...ATTACK.slice(0, 1),
  rule({ kind: 'always' }, 'finish'),
  ...HOLD,
];
export const STRIKE_THEN_RESTRAIN: readonly CombatOrderRule[] = [
  ...ATTACK.slice(0, 1),
  rule({ kind: 'always' }, 'restrain'),
  ...HOLD,
];
export const RESTRAIN_FIRST_STRIKE: readonly CombatOrderRule[] = [
  rule({ kind: 'always' }, 'restrain'),
  ...ATTACK,
];

export const STRATEGIES = {
  hold: HOLD,
  attack: ATTACK,
  heavy: HEAVY_ATTACK,
  advance: ADVANCE_THEN_STRIKE,
  feint: FEINT_THEN_STRIKE,
  restrain: RESTRAIN_THEN_STRIKE,
  finish: FINISH_THEN_STRIKE,
  assist: ASSIST_THEN_GUARD,
  retreat: RETREAT_THEN_GUARD,
  strikeFinish: STRIKE_THEN_FINISH,
  strikeRestrain: STRIKE_THEN_RESTRAIN,
} as const;

export type StrategyId = keyof typeof STRATEGIES;

export function content(overrides: Partial<CombatContent> = {}): CombatContent {
  return {
    arenas: [arena()],
    techniques: [
      technique(),
      technique({
        techniqueId: 'tech_heavy',
        allowedDistances: ['close', 'middle'],
        energyCost: 100,
        hitModifierBP: -500,
        injuryArea: 'head',
      }),
      technique({
        techniqueId: 'tech_down',
        targetRuleId: 'hostile_incapacitated',
        injuryArea: 'leg',
      }),
    ],
    strategies: (Object.keys(STRATEGIES) as StrategyId[]).map((strategyId) => ({
      strategyId,
      rules: STRATEGIES[strategyId],
    })),
    ...overrides,
  };
}

export function health(overrides: Partial<CombatHealth> = {}): CombatHealth {
  return {
    vitality: 1000,
    energy: 1000,
    injuries: [],
    captivity: null,
    lastEscapeAttemptMonthIndex: null,
    lastCaptivityExitMonthIndex: null,
    ...overrides,
  };
}

export function character(id: string, overrides: Partial<CombatCharacter> = {}): CombatCharacter {
  return {
    characterId: id,
    status: 'living',
    locationId: PROVINCE,
    activeActivityId: null,
    attributes: { strength: 5000, agility: 5000, focus: 5000 },
    skills: { skill_blade: { xp: 1000 } },
    health: health(),
    ...overrides,
  };
}

export function seedSnapshot(seed = 'seed-0'): RngSnapshot {
  return RngStreams.fromSeed(seed, ['combat.actions']).snapshot();
}

export interface EncounterOverrides {
  readonly monthIndex?: number;
  readonly commandId?: string;
  readonly actorId?: string;
  readonly arenaId?: string;
  readonly mode?: ResolveCombatInput['mode'];
  readonly objective?: CombatObjective;
  readonly allyIds?: readonly string[];
  readonly opponentIds?: readonly string[];
  readonly ordersByCharacterId?: Readonly<Record<string, readonly CombatOrderRule[]>>;
  readonly strategyIdByCharacterId?: Readonly<Record<string, StrategyId>>;
  readonly characters?: readonly CombatCharacter[];
  readonly content?: CombatContent;
  readonly existingCaptivesByCaptorId?: Readonly<Record<string, readonly string[]>>;
  readonly seed?: string;
}

export function encounter(overrides: EncounterOverrides = {}): ResolveCombatInput {
  const allyIds = overrides.allyIds ?? ['ally_a'];
  const opponentIds = overrides.opponentIds ?? ['enemy_a'];
  return {
    monthIndex: overrides.monthIndex ?? 7,
    commandId: overrides.commandId ?? 'cmd_00000001',
    actorId: overrides.actorId ?? allyIds[0]!,
    arenaId: overrides.arenaId ?? ARENA,
    mode: overrides.mode ?? 'hostile',
    objective: overrides.objective ?? { kind: 'defeat' },
    allyIds,
    opponentIds,
    ordersByCharacterId: overrides.ordersByCharacterId ?? {},
    strategyIdByCharacterId: overrides.strategyIdByCharacterId ?? {
      ...Object.fromEntries(allyIds.map((id) => [id, 'hold' as const])),
      ...Object.fromEntries(opponentIds.map((id) => [id, 'hold' as const])),
    },
    characters: overrides.characters ?? [
      ...allyIds.map((id) => character(id)),
      ...opponentIds.map((id) => character(id)),
    ],
    content: overrides.content ?? content(),
    existingCaptivesByCaptorId: overrides.existingCaptivesByCaptorId,
    rng: seedSnapshot(overrides.seed ?? 'seed-0'),
  };
}

export function rolls(seed: string, count: number): number[] {
  const streams = RngStreams.fromSeed(seed, ['combat.actions']);
  return Array.from({ length: count }, () => streams.nextInt('combat.actions', 10_000));
}

export const MASTERY_1000 = 5000;

export function liftEvents(
  events: readonly CombatEventDraft[],
  monthIndex: number,
): Record<string, unknown>[] {
  return events.map((event, index) => ({
    eventFormatVersion: 4,
    id: `evt_${(index + 1).toString(36).padStart(6, '0')}`,
    monthIndex,
    sequence: index + 1,
    participants: event.participants,
    causalRefs: [],
    visibility: 'objective',
    budgetClass: event.budgetClass,
    commandExecutionId: 'cmd_00000001',
    type: event.type,
    payload: event.payload,
  }));
}

export function expectSchemaValid(events: readonly CombatEventDraft[], monthIndex: number): void {
  for (const event of liftEvents(events, monthIndex)) {
    const parsed = m4ArchiveEventSchema.safeParse(event);
    if (!parsed.success) {
      throw new Error(`Invalid ${String(event.type)} draft: ${parsed.error.issues[0]?.message ?? 'unknown'}`);
    }
  }
}

const operationIdSchema = z.string().min(1).max(64);
const injuryAreaSchema = z.enum(['arm', 'head', 'leg', 'torso']);
const monthIndexSchema = z.number().int().min(0).max(MAX_MONTH_INDEX);
const RECOVERY_BY_LEVEL: Readonly<Record<1 | 2 | 3, number>> = { 1: 2, 2: 4, 3: 8 };

function uniqueValues(values: readonly string[]): boolean {
  return new Set(values).size === values.length;
}

export const combatOperationsSchema = z.object({
  vitalityEnergy: z.array(z.object({
    characterId: operationIdSchema,
    vitality: z.number().int().min(0).max(1_000),
    energy: z.number().int().min(0).max(1_000),
  }).strict()).refine(
    (entries) => uniqueValues(entries.map((entry) => entry.characterId)),
    'A character has at most one vitality/energy update',
  ),
  injuries: z.array(z.object({
    characterId: operationIdSchema,
    area: injuryAreaSchema,
    level: z.number().int().min(1).max(3),
    recoveryMonths: z.number().int().min(2).max(8),
    cumulativeDamage: z.number().int().min(250),
  }).strict())
    .refine(
      (entries) => uniqueValues(entries.map((entry) => entry.characterId)),
      'A character has at most one new injury per encounter',
    )
    .refine(
      (entries) => entries.every((entry) => entry.recoveryMonths === RECOVERY_BY_LEVEL[entry.level as 1 | 2 | 3]
        && entry.level === Math.min(3, Math.floor(entry.cumulativeDamage / 250))),
      'Injury level follows cumulative damage and determines recovery months',
    ),
  captures: z.array(z.object({
    provinceId: operationIdSchema,
    captorCharacterId: operationIdSchema,
    captiveCharacterId: operationIdSchema,
    capturedMonthIndex: monthIndexSchema,
  }).strict())
    .refine(
      (entries) => entries.every((entry) => entry.captorCharacterId !== entry.captiveCharacterId),
      'A captor cannot capture itself',
    )
    .refine(
      (entries) => uniqueValues(entries.map((entry) => entry.captiveCharacterId)),
      'A character is captured at most once per encounter',
    ),
  releases: z.array(z.object({
    captiveCharacterId: operationIdSchema,
    captorCharacterId: operationIdSchema,
    reason: z.enum(['captor_died', 'captor_captured']),
  }).strict()).refine(
    (entries) => entries.every((entry) => entry.captorCharacterId !== entry.captiveCharacterId),
    'A captor cannot release itself',
  ),
  deaths: z.array(z.object({
    characterId: operationIdSchema,
    cause: z.literal('combat'),
  }).strict()).refine(
    (entries) => uniqueValues(entries.map((entry) => entry.characterId)),
    'A character dies at most once',
  ),
  escapes: z.array(z.object({
    characterId: operationIdSchema,
    provinceId: operationIdSchema,
  }).strict()).refine(
    (entries) => uniqueValues(entries.map((entry) => entry.characterId)),
    'A character escapes at most once',
  ),
}).strict();

const finalHealthStateSchema = z.object({
  characterId: operationIdSchema,
  vitality: z.number().int().min(0).max(1_000),
  energy: z.number().int().min(0).max(1_000),
  injuries: z.array(z.object({
    area: injuryAreaSchema,
    level: z.number().int().min(1).max(3),
    remainingRecoveryMonths: z.number().int().min(1).max(8),
  }).strict()).max(4).refine(
    (injuries) => injuries.every((injury, index) =>
      index === 0 || injuries[index - 1]!.area < injury.area),
    'Injuries must use unique areas sorted by area ID',
  ),
  captivity: z.object({
    captorCharacterId: operationIdSchema,
    capturedMonthIndex: monthIndexSchema,
  }).strict().nullable(),
  lastEscapeAttemptMonthIndex: monthIndexSchema.nullable(),
  lastCaptivityExitMonthIndex: monthIndexSchema.nullable(),
}).strict();

export interface AppliedCombatHealth {
  readonly characterId: string;
  vitality: number;
  energy: number;
  injuries: { area: InjuryArea; level: 1 | 2 | 3; remainingRecoveryMonths: number }[];
  captivity: { captorCharacterId: string; capturedMonthIndex: number } | null;
  lastEscapeAttemptMonthIndex: number | null;
  lastCaptivityExitMonthIndex: number | null;
  status: 'living' | 'deceased';
}

export function expectOperationsAndFinalHealth(
  input: ResolveCombatInput,
  result: ResolveCombatResolved,
): ReadonlyMap<string, AppliedCombatHealth> {
  const parsed = combatOperationsSchema.safeParse(result.operations);
  if (!parsed.success) {
    throw new Error(`Invalid combat operations: ${parsed.error.issues[0]?.message ?? 'unknown'}`);
  }
  const roster = [...input.allyIds, ...input.opponentIds];
  const rosterSet = new Set(roster);
  const characters = new Map(input.characters.map((character) => [character.characterId, character]));
  const states = new Map<string, AppliedCombatHealth>();
  for (const id of roster) {
    const character = characters.get(id);
    if (!character) throw new Error(`Missing participant ${id}`);
    states.set(id, {
      characterId: id,
      vitality: character.health.vitality,
      energy: character.health.energy,
      injuries: character.health.injuries.map((injury) => ({
        area: injury.area,
        level: injury.level,
        remainingRecoveryMonths: injury.remainingRecoveryMonths,
      })),
      captivity: character.health.captivity ? { ...character.health.captivity } : null,
      lastEscapeAttemptMonthIndex: character.health.lastEscapeAttemptMonthIndex,
      lastCaptivityExitMonthIndex: character.health.lastCaptivityExitMonthIndex,
      status: character.status,
    });
  }
  const participant = (id: string): AppliedCombatHealth => {
    if (!rosterSet.has(id)) throw new Error(`Operation references non-participant ${id}`);
    return states.get(id)!;
  };

  for (const update of result.operations.vitalityEnergy) {
    const state = participant(update.characterId);
    state.vitality = update.vitality;
    state.energy = update.energy;
  }
  for (const capture of result.operations.captures) {
    participant(capture.captorCharacterId);
    participant(capture.captiveCharacterId).captivity = {
      captorCharacterId: capture.captorCharacterId,
      capturedMonthIndex: capture.capturedMonthIndex,
    };
  }
  for (const release of result.operations.releases) {
    participant(release.captorCharacterId);
    const state = participant(release.captiveCharacterId);
    state.captivity = null;
    state.lastCaptivityExitMonthIndex = input.monthIndex;
  }
  for (const death of result.operations.deaths) {
    const state = participant(death.characterId);
    state.status = 'deceased';
    state.vitality = 0;
    state.energy = 0;
    state.injuries = [];
    state.captivity = null;
  }
  for (const escape of result.operations.escapes) {
    participant(escape.characterId);
    if (escape.provinceId !== result.provinceId) {
      throw new Error(`Escape province must equal the encounter province`);
    }
  }
  for (const injury of result.operations.injuries) {
    const state = participant(injury.characterId);
    if (state.status === 'deceased') {
      throw new Error(`Injury applied to deceased character ${injury.characterId}`);
    }
    const existing = state.injuries.find((entry) => entry.area === injury.area);
    if (existing) {
      existing.level = Math.max(existing.level, injury.level) as 1 | 2 | 3;
      existing.remainingRecoveryMonths = Math.max(existing.remainingRecoveryMonths, injury.recoveryMonths);
    } else {
      state.injuries.push({
        area: injury.area,
        level: injury.level,
        remainingRecoveryMonths: injury.recoveryMonths,
      });
    }
  }

  for (const state of states.values()) {
    state.injuries.sort((left, right) => (left.area < right.area ? -1 : left.area > right.area ? 1 : 0));
    const health = finalHealthStateSchema.safeParse({
      characterId: state.characterId,
      vitality: state.vitality,
      energy: state.energy,
      injuries: state.injuries,
      captivity: state.captivity,
      lastEscapeAttemptMonthIndex: state.lastEscapeAttemptMonthIndex,
      lastCaptivityExitMonthIndex: state.lastCaptivityExitMonthIndex,
    });
    if (!health.success) {
      throw new Error(`Invalid final health for ${state.characterId}: ${health.error.issues[0]?.message ?? 'unknown'}`);
    }
    for (const month of [state.lastEscapeAttemptMonthIndex, state.lastCaptivityExitMonthIndex]) {
      if (month !== null && month > input.monthIndex) {
        throw new Error(`Future health month for ${state.characterId}`);
      }
    }
    if (state.status === 'deceased'
      && (state.vitality !== 0 || state.energy !== 0 || state.captivity !== null || state.injuries.length !== 0)) {
      throw new Error(`Deceased character ${state.characterId} keeps live health state`);
    }
    if (state.captivity) {
      const captor = participant(state.captivity.captorCharacterId);
      if (captor.characterId === state.characterId) throw new Error('Captor cannot equal captive');
      if (captor.status !== 'living' || captor.captivity !== null) {
        throw new Error(`Captor ${captor.characterId} is not an active captor`);
      }
      if (state.captivity.capturedMonthIndex > input.monthIndex) {
        throw new Error(`Future capture month for ${state.characterId}`);
      }
      if (state.captivity.capturedMonthIndex <= (state.lastCaptivityExitMonthIndex ?? -1)) {
        throw new Error(`Capture month is not after the last captivity exit for ${state.characterId}`);
      }
    }
  }
  return states;
}
