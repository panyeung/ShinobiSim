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
  ResolveCombatInput,
} from '../../../src/simulation/combat';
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
