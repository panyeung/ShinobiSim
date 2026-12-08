import { calculateMasteryBP } from '../characters/training';
import { isMonthIndex } from '../core/clock';
import { compareStableIds, deriveStableId } from '../core/ids';
import { RngStreams } from '../core/rng';
import type { M3EntityRef } from '../core/types';
import type {
  CombatActionId,
  CombatArena,
  CombatCapturePayload,
  CombatCharacter,
  CombatCondition,
  CombatContent,
  CombatDistance,
  CombatEventDraft,
  CombatInjuryApplication,
  CombatMode,
  CombatObjective,
  CombatOrderRule,
  CombatOutcome,
  CombatRelease,
  CombatRoundAction,
  CombatTechnique,
  CombatVitalityEnergyUpdate,
  InjuryArea,
  ResolveCombatInput,
  ResolveCombatResult,
} from './types';

const MAX_ROUNDS = 8;
const ACTIONS_STREAM = 'combat.actions';
const GUARD_REDUCTION = 75;
const MAX_CAPTURES = 6;
const INJURY_STEP = 250;
const MAX_INJURY_LEVEL = 3;
const RECOVERY_BY_LEVEL: Readonly<Record<1 | 2 | 3, number>> = { 1: 2, 2: 4, 3: 8 };
const PENALTY_BY_LEVEL: Readonly<Record<1 | 2 | 3, number>> = { 1: 500, 2: 1000, 3: 2000 };
const ATTRIBUTE_BY_AREA: Readonly<Record<InjuryArea, 'agility' | 'focus' | 'strength'>> = {
  arm: 'strength',
  head: 'focus',
  leg: 'agility',
  torso: 'strength',
};
const DISTANCE_STEP: Readonly<Record<CombatDistance, CombatDistance | null>> = {
  close: null,
  far: 'middle',
  middle: 'close',
};
const ACTION_IDS: readonly CombatActionId[] = [
  'advance', 'assist', 'feint', 'finish', 'guard', 'restrain', 'retreat', 'strike',
];

class InvalidInput extends Error {
  constructor(
    readonly code: 'INVALID_COMMAND' | 'INVALID_STATE',
    message: string,
  ) {
    super(message);
  }
}

function fail(message: string, code: 'INVALID_COMMAND' | 'INVALID_STATE' = 'INVALID_COMMAND'): never {
  throw new InvalidInput(code, message);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isIntIn(value: unknown, min: number, max: number): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value.length <= 64;
}

function stableSortedIds(ids: readonly string[]): string[] {
  return [...ids].sort(compareStableIds);
}

function pairKey(left: string, right: string): string {
  return compareStableIds(left, right) <= 0 ? `${left}\u0000${right}` : `${right}\u0000${left}`;
}

function characterRef(id: string): M3EntityRef {
  return { kind: 'character', id };
}

function sortedRefs(refs: readonly M3EntityRef[]): M3EntityRef[] {
  const unique = new Map<string, M3EntityRef>();
  for (const ref of refs) unique.set(`${ref.kind}\u0000${ref.id}`, ref);
  return [...unique.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function objectiveCharacterId(objective: CombatObjective): string | null {
  return objective.kind === 'defeat' ? null : objective.characterId;
}

function hasOpenExit(arena: CombatArena): boolean {
  return arena.exits.some((exit) => exit.open);
}

function isDistance(value: unknown): value is CombatDistance {
  return value === 'close' || value === 'middle' || value === 'far';
}

function isActionId(value: unknown): value is CombatActionId {
  return typeof value === 'string' && (ACTION_IDS as readonly string[]).includes(value);
}

function isConditionKind(value: unknown): value is CombatCondition['kind'] {
  return value === 'energy_below' || value === 'vitality_below' || value === 'ally_incapacitated'
    || value === 'target_exposed' || value === 'exit_open' || value === 'always';
}

function validateCondition(condition: unknown, path: string): void {
  if (!isRecord(condition) || !isConditionKind(condition.kind)) {
    fail(`Invalid combat condition at ${path}`);
  }
  if (condition.kind === 'energy_below' || condition.kind === 'vitality_below') {
    if (!isIntIn(condition.thresholdBP, 0, 10_000)) fail(`Invalid threshold at ${path}`);
  }
}

function validateRules(
  rules: unknown,
  techniqueIds: ReadonlySet<string>,
  path: string,
): void {
  if (!Array.isArray(rules) || rules.length < 1 || rules.length > 8) {
    fail(`Order list at ${path} must contain 1 to 8 rules`);
  }
  rules.forEach((entry, index) => {
    if (!isRecord(entry) || !isActionId(entry.actionId)) fail(`Invalid action at ${path}[${index}]`);
    if (!isConditionKind((entry.condition as { kind?: unknown } | undefined)?.kind)) {
      fail(`Invalid condition at ${path}[${index}]`);
    }
    validateCondition(entry.condition, `${path}[${index}]`);
    if (entry.actionId === 'strike') {
      if (!isNonEmptyString(entry.techniqueId)) fail(`Strike at ${path}[${index}] requires a technique`);
      if (!techniqueIds.has(entry.techniqueId)) fail(`Unknown technique at ${path}[${index}]`);
    } else if (entry.techniqueId !== null) {
      fail(`Only strike may carry a technique at ${path}[${index}]`);
    }
  });
  const last = rules[rules.length - 1] as Record<string, unknown>;
  const lastCondition = last.condition as Record<string, unknown> | undefined;
  if (last.actionId !== 'guard' || last.techniqueId !== null || lastCondition?.kind !== 'always') {
    fail(`Order list at ${path} must end with an unconditional guard`);
  }
}

function validateArenas(arenas: unknown): CombatArena[] {
  if (!Array.isArray(arenas) || arenas.length === 0) fail('Combat content requires arenas');
  const ids = new Set<string>();
  return arenas.map((entry, index) => {
    if (!isRecord(entry) || !isNonEmptyString(entry.arenaId) || ids.has(entry.arenaId)) {
      fail(`Invalid or duplicate arena at ${index}`);
    }
    ids.add(entry.arenaId);
    if (!isNonEmptyString(entry.provinceId) || !isDistance(entry.initialDistance)) {
      fail(`Invalid arena metadata at ${entry.arenaId}`);
    }
    if (!Array.isArray(entry.exits) || entry.exits.length < 1 || entry.exits.length > 4) {
      fail(`Arena ${entry.arenaId} requires 1 to 4 exits`);
    }
    const exitIds = new Set<string>();
    for (const exit of entry.exits) {
      if (!isRecord(exit) || !isNonEmptyString(exit.exitId) || exitIds.has(exit.exitId)
        || typeof exit.open !== 'boolean') {
        fail(`Invalid arena exit at ${entry.arenaId}`);
      }
      exitIds.add(exit.exitId);
    }
    if (!isIntIn(entry.hitModifierBP, -10_000, 10_000)) fail(`Invalid arena hit modifier at ${entry.arenaId}`);
    return entry as unknown as CombatArena;
  });
}

function validateTechniques(techniques: unknown): CombatTechnique[] {
  if (!Array.isArray(techniques)) fail('Combat content requires a technique list');
  const ids = new Set<string>();
  return techniques.map((entry, index) => {
    if (!isRecord(entry) || !isNonEmptyString(entry.techniqueId) || ids.has(entry.techniqueId)) {
      fail(`Invalid or duplicate technique at ${index}`);
    }
    ids.add(entry.techniqueId);
    if (!Array.isArray(entry.allowedDistances) || entry.allowedDistances.length < 1
      || entry.allowedDistances.length > 3 || !entry.allowedDistances.every(isDistance)
      || new Set(entry.allowedDistances).size !== entry.allowedDistances.length) {
      fail(`Invalid technique distances at ${entry.techniqueId}`);
    }
    if (!isIntIn(entry.energyCost, 0, 1_000)) fail(`Invalid technique energy at ${entry.techniqueId}`);
    if (!isNonEmptyString(entry.skillId) || !isIntIn(entry.hitModifierBP, -10_000, 10_000)) {
      fail(`Invalid technique modifiers at ${entry.techniqueId}`);
    }
    if (entry.damageType !== 'blunt' && entry.damageType !== 'cutting' && entry.damageType !== 'piercing') {
      fail(`Invalid damage type at ${entry.techniqueId}`);
    }
    if (entry.injuryArea !== 'arm' && entry.injuryArea !== 'head'
      && entry.injuryArea !== 'leg' && entry.injuryArea !== 'torso') {
      fail(`Invalid injury area at ${entry.techniqueId}`);
    }
    if (entry.targetRuleId !== 'hostile_living' && entry.targetRuleId !== 'hostile_incapacitated'
      && entry.targetRuleId !== 'ally_incapacitated' && entry.targetRuleId !== 'self'
      && entry.targetRuleId !== 'none') {
      fail(`Invalid target rule at ${entry.techniqueId}`);
    }
    const counterTechniqueIds = entry.counterTechniqueIds;
    if (!Array.isArray(counterTechniqueIds)
      || !counterTechniqueIds.every(isNonEmptyString)
      || new Set(counterTechniqueIds).size !== counterTechniqueIds.length
      || counterTechniqueIds.some((id, idIndex) => idIndex > 0
        && compareStableIds(counterTechniqueIds[idIndex - 1] as string, id as string) >= 0)) {
      fail(`Invalid counter techniques at ${entry.techniqueId}`);
    }
    return entry as unknown as CombatTechnique;
  });
}

interface ContentIndex {
  readonly arena: CombatArena;
  readonly techniques: ReadonlyMap<string, CombatTechnique>;
  readonly strategies: ReadonlyMap<string, readonly CombatOrderRule[]>;
}

function indexContent(content: CombatContent, arenaId: string): ContentIndex {
  if (!isRecord(content)) fail('Combat content is required');
  const arenas = validateArenas(content.arenas);
  const techniques = validateTechniques(content.techniques);
  const arena = arenas.find((entry) => entry.arenaId === arenaId);
  if (!arena) fail(`Unknown arena ${arenaId}`);
  const techniqueIds = new Set(techniques.map((entry) => entry.techniqueId));
  if (!Array.isArray(content.strategies)) fail('Combat content requires strategies');
  const strategies = new Map<string, readonly CombatOrderRule[]>();
  content.strategies.forEach((entry, index) => {
    if (!isRecord(entry) || !isNonEmptyString(entry.strategyId) || strategies.has(entry.strategyId)) {
      fail(`Invalid or duplicate strategy at ${index}`);
    }
    validateRules(entry.rules, techniqueIds, `strategy:${entry.strategyId}`);
    strategies.set(entry.strategyId, entry.rules as readonly CombatOrderRule[]);
  });
  return {
    arena,
    techniques: new Map(techniques.map((entry) => [entry.techniqueId, entry])),
    strategies,
  };
}

function assertParticipantState(
  character: CombatCharacter,
  arena: CombatArena,
  monthIndex: number,
): void {
  if (!isRecord(character) || !isNonEmptyString(character.characterId)) fail('Invalid character record');
  if (character.status !== 'living') fail(`${character.characterId} is not living`, 'INVALID_STATE');
  if (character.locationId !== arena.provinceId) {
    fail(`${character.characterId} is not in the arena province`, 'INVALID_STATE');
  }
  if (character.activeActivityId !== null) fail(`${character.characterId} has an active activity`, 'INVALID_STATE');
  const health = character.health;
  if (!isRecord(health)) fail(`Missing health for ${character.characterId}`, 'INVALID_STATE');
  if (!isIntIn(health.vitality, 1, 1_000) || !isIntIn(health.energy, 0, 1_000)) {
    fail(`Invalid vitality or energy for ${character.characterId}`, 'INVALID_STATE');
  }
  if (health.captivity !== null) fail(`${character.characterId} is captive`, 'INVALID_STATE');
  if (health.lastEscapeAttemptMonthIndex !== null
    && (!isMonthIndex(health.lastEscapeAttemptMonthIndex)
      || health.lastEscapeAttemptMonthIndex > monthIndex)) {
    fail(`Invalid escape month for ${character.characterId}`, 'INVALID_STATE');
  }
  if (health.lastCaptivityExitMonthIndex !== null
    && (!isMonthIndex(health.lastCaptivityExitMonthIndex)
      || health.lastCaptivityExitMonthIndex > monthIndex)) {
    fail(`Invalid captivity exit month for ${character.characterId}`, 'INVALID_STATE');
  }
  if (!Array.isArray(health.injuries) || health.injuries.length > 4) {
    fail(`Invalid injury list for ${character.characterId}`, 'INVALID_STATE');
  }
  const areas = new Set<string>();
  for (const injury of health.injuries) {
    if (!isRecord(injury) || (injury.area !== 'arm' && injury.area !== 'head'
      && injury.area !== 'leg' && injury.area !== 'torso') || areas.has(injury.area)) {
      fail(`Invalid injury area for ${character.characterId}`, 'INVALID_STATE');
    }
    areas.add(injury.area);
    if (!isIntIn(injury.level, 1, 3) || !isIntIn(injury.remainingRecoveryMonths, 1, 8)) {
      fail(`Invalid injury level for ${character.characterId}`, 'INVALID_STATE');
    }
  }
  for (const attribute of ['strength', 'agility', 'focus'] as const) {
    if (!isIntIn(character.attributes?.[attribute], 0, 10_000)) {
      fail(`Invalid ${attribute} for ${character.characterId}`, 'INVALID_STATE');
    }
  }
  if (!isRecord(character.skills)) {
    fail(`Missing skills for ${character.characterId}`, 'INVALID_STATE');
  }
  for (const skill of Object.values(character.skills)) {
    if (!isRecord(skill) || !Number.isSafeInteger(skill.xp) || (skill.xp as number) < 0) {
      fail(`Invalid skill xp for ${character.characterId}`, 'INVALID_STATE');
    }
  }
}

interface Fighter {
  readonly id: string;
  readonly party: 'ally' | 'opponent';
  readonly baseAttributes: Readonly<Record<string, number>>;
  readonly skills: Readonly<Record<string, { readonly xp: number }>>;
  readonly injuries: readonly { readonly area: InjuryArea; readonly level: 1 | 2 | 3 }[];
  readonly lastCaptivityExitMonthIndex: number | null;
  readonly initialVitality: number;
  readonly initialEnergy: number;
  vitality: number;
  energy: number;
  dead: boolean;
  capturedEver: boolean;
  escaped: boolean;
  guard: boolean;
  cumulativeDamage: number;
  biggestHit: { readonly damage: number; readonly area: InjuryArea } | null;
}

function effectiveAttribute(fighter: Fighter, attribute: 'agility' | 'focus' | 'strength'): number {
  const penalty = fighter.injuries
    .filter((injury) => ATTRIBUTE_BY_AREA[injury.area] === attribute)
    .reduce((sum, injury) => sum + PENALTY_BY_LEVEL[injury.level], 0);
  return Math.max(0, (fighter.baseAttributes[attribute] ?? 0) - penalty);
}

function canAct(fighter: Fighter): boolean {
  return !fighter.dead && !fighter.capturedEver && !fighter.escaped && fighter.vitality > 0;
}

function partyOf(fighters: readonly Fighter[], party: 'ally' | 'opponent'): Fighter[] {
  return fighters.filter((fighter) => fighter.party === party);
}

type ActionPlan =
  | { readonly kind: 'advance'; readonly targetId: string }
  | { readonly kind: 'strike'; readonly targetId: string; readonly technique: CombatTechnique }
  | { readonly kind: 'guard' }
  | { readonly kind: 'feint'; readonly targetId: string }
  | { readonly kind: 'restrain'; readonly targetId: string }
  | { readonly kind: 'assist'; readonly targetId: string }
  | { readonly kind: 'retreat' }
  | { readonly kind: 'finish'; readonly targetId: string };

function lowestVitality(candidates: readonly Fighter[]): Fighter | undefined {
  return [...candidates].sort((left, right) =>
    left.vitality - right.vitality || compareStableIds(left.id, right.id))[0];
}

function actionDraft(
  actorId: string,
  targetId: string | null,
  actionId: CombatActionId,
  techniqueId: string | null,
  hit: boolean | null,
  damage: number,
  energyAfter: number,
  targetVitalityAfter: number | null = null,
  distanceAfter: CombatDistance | null = null,
): CombatRoundAction {
  return {
    actorId,
    targetId,
    actionId,
    techniqueId,
    hit,
    damage,
    energyAfter,
    targetVitalityAfter,
    distanceAfter,
  };
}

function resolveCombatInternal(input: ResolveCombatInput): ResolveCombatResult {
  if (!isRecord(input)) fail('Combat input is required');
  if (!isMonthIndex(input.monthIndex)) fail('Invalid encounter month');
  if (!isNonEmptyString(input.commandId)) fail('Invalid command id');
  if (input.mode !== 'sparring' && input.mode !== 'hostile') fail('Invalid combat mode');
  const mode: CombatMode = input.mode;
  if (!Array.isArray(input.allyIds) || !Array.isArray(input.opponentIds)) fail('Rosters are required');
  const allyIds = stableSortedIds(input.allyIds);
  const opponentIds = stableSortedIds(input.opponentIds);
  if (allyIds.length < 1 || allyIds.length > 3 || opponentIds.length < 1 || opponentIds.length > 3) {
    fail('Each side must field one to three characters');
  }
  if (new Set(allyIds).size !== allyIds.length || new Set(opponentIds).size !== opponentIds.length) {
    fail('Roster IDs must be unique');
  }
  if (allyIds.some((id) => opponentIds.includes(id))) fail('Rosters must be disjoint');
  if (!isNonEmptyString(input.actorId) || !allyIds.includes(input.actorId)) {
    fail('The acting character must be in the ally roster');
  }
  const content = indexContent(input.content, input.arenaId);
  const arena = content.arena;
  const objective = input.objective;
  if (!isRecord(objective) || (objective.kind !== 'defeat' && objective.kind !== 'escape'
    && objective.kind !== 'capture' && objective.kind !== 'protect')) {
    fail('Invalid combat objective');
  }
  if (objective.kind === 'defeat') {
    if ('characterId' in objective && objective.characterId !== undefined) {
      fail('A defeat objective carries no character');
    }
  } else {
    if (!isNonEmptyString(objective.characterId)) fail('The objective character is required');
    if (objective.kind === 'capture') {
      if (mode === 'sparring') fail('Sparring cannot use a capture objective');
      if (!opponentIds.includes(objective.characterId)) fail('The capture target must be an opponent');
    } else if (!allyIds.includes(objective.characterId)) {
      fail('The escape and protect target must be an ally');
    }
    if (objective.kind === 'escape' && !hasOpenExit(arena)) {
      fail('An escape objective requires an open arena exit');
    }
  }
  if (mode === 'sparring' && objective.kind === 'capture') fail('Sparring cannot use a capture objective');

  const roster = [...allyIds, ...opponentIds];
  const byId = new Map<string, CombatCharacter>();
  for (const character of input.characters) {
    if (!isRecord(character) || !isNonEmptyString(character.characterId)) fail('Invalid character record');
    if (byId.has(character.characterId)) fail(`Duplicate character ${character.characterId}`);
    byId.set(character.characterId, character);
  }
  const fighters: Fighter[] = roster.map((id) => {
    const character = byId.get(id);
    if (!character) fail(`Missing character record for ${id}`, 'INVALID_STATE');
    assertParticipantState(character, arena, input.monthIndex);
    return {
      id,
      party: allyIds.includes(id) ? 'ally' : 'opponent',
      baseAttributes: character.attributes,
      skills: character.skills,
      injuries: character.health.injuries,
      lastCaptivityExitMonthIndex: character.health.lastCaptivityExitMonthIndex,
      initialVitality: character.health.vitality,
      initialEnergy: character.health.energy,
      vitality: character.health.vitality,
      energy: character.health.energy,
      dead: false,
      capturedEver: false,
      escaped: false,
      guard: false,
      cumulativeDamage: 0,
      biggestHit: null,
    };
  });
  const fighterById = new Map(fighters.map((fighter) => [fighter.id, fighter]));

  const explicitOrderIds = Object.keys(input.ordersByCharacterId);
  for (const id of explicitOrderIds) {
    if (!roster.includes(id)) fail(`Orders reference a non-participant ${id}`);
  }
  const techniqueIds = new Set(content.techniques.keys());
  const effectiveRules = new Map<string, readonly CombatOrderRule[]>();
  for (const id of roster) {
    const explicit = input.ordersByCharacterId[id];
    if (explicit !== undefined) {
      validateRules(explicit, techniqueIds, `orders:${id}`);
      effectiveRules.set(id, explicit);
      continue;
    }
    const strategyId = input.strategyIdByCharacterId[id];
    if (typeof strategyId !== 'string') fail(`No combat policy for ${id}`);
    const rules = content.strategies.get(strategyId);
    if (!rules) fail(`Unknown combat strategy ${strategyId}`);
    effectiveRules.set(id, rules);
  }

  const activeCaptives = new Map<string, Set<string>>();
  for (const [captorId, captives] of Object.entries(input.existingCaptivesByCaptorId ?? {})) {
    if (!Array.isArray(captives) || captives.some((id) => !isNonEmptyString(id))) {
      fail(`Invalid existing captives for ${captorId}`);
    }
    const set = new Set(captives.filter((id) => id !== captorId));
    if (set.size > 0) activeCaptives.set(captorId, set);
  }

  let streams: RngStreams;
  try {
    streams = RngStreams.fromSnapshot(input.rng);
  } catch {
    fail('Invalid combat RNG snapshot', 'INVALID_STATE');
  }

  const encounterId = deriveStableId('encounter', input.commandId);
  const distances = new Map<string, CombatDistance>();
  for (const ally of allyIds) {
    for (const opponent of opponentIds) {
      distances.set(pairKey(ally, opponent), arena.initialDistance);
    }
  }

  const events: CombatEventDraft[] = [];
  const captures: CombatCapturePayload[] = [];
  const releases: CombatRelease[] = [];
  const deaths: { readonly characterId: string; readonly cause: 'combat' }[] = [];
  const escapes: { readonly characterId: string; readonly provinceId: string }[] = [];
  const injuryApplications: CombatInjuryApplication[] = [];

  const startedParticipants = sortedRefs([
    ...roster.map(characterRef),
    { kind: 'province', id: arena.provinceId },
  ]);
  events.push({
    type: 'combat_encounter_started',
    budgetClass: 'combat',
    participants: startedParticipants,
    payload: {
      encounterId,
      provinceId: arena.provinceId,
      arenaId: arena.arenaId,
      mode,
      objectiveKind: objective.kind,
      objectiveCharacterId: objectiveCharacterId(objective),
      allyIds,
      opponentIds,
      initialDistance: arena.initialDistance,
    },
  });

  const releaseCaptives = (captorId: string, reason: 'captor_died' | 'captor_captured'): void => {
    const captives = activeCaptives.get(captorId);
    if (!captives) return;
    for (const captiveId of stableSortedIds([...captives])) {
      releases.push({ captiveCharacterId: captiveId, captorCharacterId: captorId, reason });
    }
    activeCaptives.delete(captorId);
  };

  const allOut = (party: readonly Fighter[]): boolean =>
    party.every((fighter) => fighter.dead || fighter.capturedEver || fighter.escaped || fighter.vitality === 0);

  const evaluateOutcome = (): CombatOutcome | null => {
    const allies = partyOf(fighters, 'ally');
    const opponents = partyOf(fighters, 'opponent');
    const target = objective.kind === 'defeat' ? null : fighterById.get(objectiveCharacterId(objective) as string);
    if (objective.kind !== 'defeat' && !target) fail('Objective character is missing', 'INVALID_STATE');
    if (objective.kind === 'protect' && target && (target.dead || target.capturedEver)) {
      return 'objective_failed';
    }
    const succeeded = objective.kind === 'defeat'
      ? allOut(opponents)
      : objective.kind === 'protect'
        ? allOut(opponents)
        : objective.kind === 'capture'
          ? target!.capturedEver
          : target!.escaped;
    if (succeeded) return 'objective_succeeded';
    if (objective.kind === 'protect') return null;
    const failed = objective.kind === 'defeat'
      ? allOut(allies)
      : objective.kind === 'capture'
        ? target!.dead || allOut(allies)
        : target!.dead || target!.capturedEver || target!.vitality === 0;
    return failed ? 'objective_failed' : null;
  };

  const planAction = (
    actor: Fighter,
    actionId: CombatActionId,
    techniqueId: string | null,
    exposure: ReadonlySet<string>,
  ): ActionPlan | null => {
    const enemies = fighters.filter((fighter) => fighter.party !== actor.party
      && !fighter.dead && !fighter.capturedEver && !fighter.escaped);
    const allies = fighters.filter((fighter) => fighter.party === actor.party
      && !fighter.dead && !fighter.capturedEver && !fighter.escaped && fighter.id !== actor.id);
    const living = enemies.filter((fighter) => fighter.vitality > 0);
    switch (actionId) {
      case 'advance': {
        const candidates = living.filter((target) =>
          distances.get(pairKey(actor.id, target.id)) !== 'close');
        const target = lowestVitality(candidates);
        return target ? { kind: 'advance', targetId: target.id } : null;
      }
      case 'strike': {
        if (!techniqueId) return null;
        const technique = content.techniques.get(techniqueId);
        if (!technique) return null;
        const rule = technique.targetRuleId;
        const pool = rule === 'hostile_living'
          ? living
          : rule === 'hostile_incapacitated'
            ? enemies.filter((fighter) => fighter.vitality === 0)
            : [];
        const candidates = pool.filter((target) =>
          technique.allowedDistances.includes(distances.get(pairKey(actor.id, target.id)) as CombatDistance)
          && actor.energy >= technique.energyCost);
        const target = lowestVitality(candidates);
        return target ? { kind: 'strike', targetId: target.id, technique } : null;
      }
      case 'guard':
        return { kind: 'guard' };
      case 'feint': {
        const candidates = living.filter((target) => !exposure.has(target.id));
        const target = lowestVitality(candidates);
        return target ? { kind: 'feint', targetId: target.id } : null;
      }
      case 'restrain': {
        if (mode !== 'hostile') return null;
        const candidates = enemies.filter((target) => target.vitality === 0
          && target.lastCaptivityExitMonthIndex !== input.monthIndex);
        const target = lowestVitality(candidates);
        return target ? { kind: 'restrain', targetId: target.id } : null;
      }
      case 'assist': {
        if (actor.energy < 100) return null;
        const target = lowestVitality(allies.filter((fighter) => fighter.vitality === 0));
        return target ? { kind: 'assist', targetId: target.id } : null;
      }
      case 'retreat':
        return objective.kind === 'escape' && objectiveCharacterId(objective) === actor.id && hasOpenExit(arena)
          ? { kind: 'retreat' }
          : null;
      case 'finish': {
        if (mode !== 'hostile') return null;
        const target = lowestVitality(enemies.filter((fighter) => fighter.vitality === 0));
        return target ? { kind: 'finish', targetId: target.id } : null;
      }
      default:
        return null;
    }
  };

  const conditionHolds = (
    actor: Fighter,
    condition: CombatCondition,
    plan: ActionPlan,
    exposure: ReadonlySet<string>,
  ): boolean => {
    switch (condition.kind) {
      case 'energy_below':
        return Math.floor(actor.energy * 10) < condition.thresholdBP;
      case 'vitality_below':
        return Math.floor(actor.vitality * 10) < condition.thresholdBP;
      case 'ally_incapacitated':
        return fighters.some((fighter) => fighter.party === actor.party && fighter.id !== actor.id
          && !fighter.dead && !fighter.capturedEver && !fighter.escaped && fighter.vitality === 0);
      case 'target_exposed':
        return 'targetId' in plan && exposure.has(plan.targetId);
      case 'exit_open':
        return hasOpenExit(arena);
      case 'always':
        return true;
      default:
        return false;
    }
  };

  let outcome: CombatOutcome | null = null;
  let roundCount = 0;

  const execute = (
    actor: Fighter,
    plan: ActionPlan,
    exposure: Set<string>,
    roundActions: CombatRoundAction[],
    roundCaptures: CombatCapturePayload[],
  ): void => {
    switch (plan.kind) {
      case 'advance': {
        const target = fighterById.get(plan.targetId) as Fighter;
        const key = pairKey(actor.id, target.id);
        const distanceAfter = DISTANCE_STEP[distances.get(key) as CombatDistance] as CombatDistance;
        distances.set(key, distanceAfter);
        roundActions.push(actionDraft(actor.id, target.id, 'advance', null, null, 0, actor.energy, null, distanceAfter));
        return;
      }
      case 'strike': {
        const target = fighterById.get(plan.targetId) as Fighter;
        actor.energy -= plan.technique.energyCost;
        const hitBP = Math.min(9_500, Math.max(1_500,
          6_500
          + Math.floor((effectiveAttribute(actor, 'agility') - effectiveAttribute(target, 'agility')) / 4)
          + Math.floor((effectiveAttribute(actor, 'focus') - effectiveAttribute(target, 'focus')) / 8)
          + arena.hitModifierBP
          + plan.technique.hitModifierBP));
        const roll = streams.nextInt(ACTIONS_STREAM, 10_000);
        const hit = roll < hitBP;
        const guarded = target.guard;
        if (guarded) target.guard = false;
        let damage = 0;
        if (hit) {
          const mastery = calculateMasteryBP(actor.skills[plan.technique.skillId]?.xp ?? 0);
          damage = Math.min(250, Math.max(50,
            200
            + Math.floor(effectiveAttribute(actor, 'strength') / 100)
            + Math.floor(mastery / 100)
            - (guarded ? GUARD_REDUCTION : 0)));
          target.vitality = Math.max(0, target.vitality - damage);
          target.cumulativeDamage += damage;
          if (!target.biggestHit || damage > target.biggestHit.damage) {
            target.biggestHit = { damage, area: plan.technique.injuryArea };
          }
        }
        roundActions.push(actionDraft(
          actor.id, target.id, 'strike', plan.technique.techniqueId, hit, damage, actor.energy,
        ));
        return;
      }
      case 'guard':
        actor.guard = true;
        roundActions.push(actionDraft(actor.id, null, 'guard', null, null, 0, actor.energy));
        return;
      case 'feint':
        exposure.add(plan.targetId);
        roundActions.push(actionDraft(actor.id, plan.targetId, 'feint', null, null, 0, actor.energy));
        return;
      case 'restrain': {
        if (captures.length >= MAX_CAPTURES) return;
        const target = fighterById.get(plan.targetId) as Fighter;
        target.capturedEver = true;
        const capture: CombatCapturePayload = {
          encounterId,
          provinceId: arena.provinceId,
          captorCharacterId: actor.id,
          captiveCharacterId: target.id,
          capturedMonthIndex: input.monthIndex,
        };
        captures.push(capture);
        roundCaptures.push(capture);
        const held = activeCaptives.get(actor.id) ?? new Set<string>();
        held.add(target.id);
        activeCaptives.set(actor.id, held);
        roundActions.push(actionDraft(actor.id, target.id, 'restrain', null, null, 0, actor.energy));
        releaseCaptives(target.id, 'captor_captured');
        return;
      }
      case 'assist': {
        const target = fighterById.get(plan.targetId) as Fighter;
        actor.energy -= 100;
        target.vitality = 1;
        roundActions.push(actionDraft(actor.id, target.id, 'assist', null, null, 0, actor.energy, 1));
        return;
      }
      case 'retreat':
        actor.escaped = true;
        escapes.push({ characterId: actor.id, provinceId: arena.provinceId });
        roundActions.push(actionDraft(actor.id, null, 'retreat', null, null, 0, actor.energy));
        return;
      case 'finish': {
        const target = fighterById.get(plan.targetId) as Fighter;
        target.dead = true;
        target.vitality = 0;
        target.energy = 0;
        deaths.push({ characterId: target.id, cause: 'combat' });
        roundActions.push(actionDraft(actor.id, target.id, 'finish', null, null, 0, actor.energy));
        releaseCaptives(target.id, 'captor_died');
        return;
      }
    }
  };

  for (let roundIndex = 1; roundIndex <= MAX_ROUNDS; roundIndex += 1) {
    roundCount = roundIndex;
    const exposure = new Set<string>();
    const roundActions: CombatRoundAction[] = [];
    const roundCaptures: CombatCapturePayload[] = [];
    const initiative = [...fighters].sort((left, right) =>
      effectiveAttribute(right, 'agility') - effectiveAttribute(left, 'agility')
      || compareStableIds(left.id, right.id));
    for (const actor of initiative) {
      if (outcome) break;
      if (!canAct(actor)) continue;
      const rules = effectiveRules.get(actor.id) as readonly CombatOrderRule[];
      let acted = false;
      for (const order of rules) {
        const plan = planAction(actor, order.actionId, order.techniqueId, exposure);
        if (!plan || !conditionHolds(actor, order.condition, plan, exposure)) continue;
        execute(actor, plan, exposure, roundActions, roundCaptures);
        acted = true;
        outcome = evaluateOutcome();
        break;
      }
      if (!acted) {
        execute(actor, { kind: 'guard' }, exposure, roundActions, roundCaptures);
        outcome = evaluateOutcome();
      }
    }
    if (roundActions.length > 0) {
      const participants = sortedRefs(roundActions.flatMap((action) =>
        action.targetId === null
          ? [characterRef(action.actorId)]
          : [characterRef(action.actorId), characterRef(action.targetId)]));
      events.push({
        type: 'combat_round_resolved',
        budgetClass: 'combat',
        participants,
        payload: { encounterId, roundIndex, actions: roundActions },
      });
      for (const capture of roundCaptures) {
        events.push({
          type: 'combat_capture_created',
          budgetClass: 'combat',
          participants: sortedRefs([
            { kind: 'province', id: capture.provinceId },
            characterRef(capture.captorCharacterId),
            characterRef(capture.captiveCharacterId),
          ]),
          payload: capture,
        });
      }
    }
    for (const fighter of fighters) fighter.guard = false;
    if (outcome) break;
  }

  outcome ??= 'stalemate';
  const finalOutcome: CombatOutcome = outcome;

  for (const fighter of stableSortedIds(fighters.map((entry) => entry.id))) {
    const state = fighterById.get(fighter) as Fighter;
    if (state.dead || state.cumulativeDamage < INJURY_STEP) continue;
    const level = mode === 'sparring'
      ? 1
      : Math.min(MAX_INJURY_LEVEL, Math.floor(state.cumulativeDamage / INJURY_STEP)) as 1 | 2 | 3;
    const cumulativeDamage = mode === 'sparring'
      ? Math.min(state.cumulativeDamage, INJURY_STEP * 2 - 1)
      : state.cumulativeDamage;
    const injury: CombatInjuryApplication = {
      characterId: state.id,
      area: state.biggestHit?.area ?? 'torso',
      level: level as 1 | 2 | 3,
      recoveryMonths: RECOVERY_BY_LEVEL[level as 1 | 2 | 3],
      cumulativeDamage,
    };
    injuryApplications.push(injury);
    events.push({
      type: 'combat_injury_applied',
      budgetClass: 'combat',
      participants: [characterRef(state.id)],
      payload: { encounterId, ...injury },
    });
  }

  const escapedCharacterIds = stableSortedIds(fighters.filter((fighter) => fighter.escaped).map((fighter) => fighter.id));
  const capturedCharacterIds = stableSortedIds(fighters.filter((fighter) => fighter.capturedEver).map((fighter) => fighter.id));
  const deadCharacterIds = stableSortedIds(fighters.filter((fighter) => fighter.dead).map((fighter) => fighter.id));
  events.push({
    type: 'combat_encounter_resolved',
    budgetClass: 'combat',
    participants: sortedRefs(roster.map(characterRef)),
    payload: {
      encounterId,
      roundCount,
      outcome: finalOutcome,
      objectiveKind: objective.kind,
      objectiveCharacterId: objectiveCharacterId(objective),
      escapedCharacterIds,
      capturedCharacterIds,
      deadCharacterIds,
    },
  });

  const vitalityEnergy: CombatVitalityEnergyUpdate[] = fighters
    .filter((fighter) => fighter.vitality !== fighter.initialVitality || fighter.energy !== fighter.initialEnergy)
    .map((fighter) => ({ characterId: fighter.id, vitality: fighter.vitality, energy: fighter.energy }))
    .sort((left, right) => compareStableIds(left.characterId, right.characterId));

  return {
    status: 'resolved',
    encounterId,
    monthIndex: input.monthIndex,
    commandId: input.commandId,
    provinceId: arena.provinceId,
    mode,
    objectiveKind: objective.kind,
    objectiveCharacterId: objectiveCharacterId(objective),
    roundCount,
    outcome: finalOutcome,
    events,
    operations: {
      vitalityEnergy,
      injuries: injuryApplications,
      captures: captures.map((capture) => ({
        provinceId: capture.provinceId,
        captorCharacterId: capture.captorCharacterId,
        captiveCharacterId: capture.captiveCharacterId,
        capturedMonthIndex: capture.capturedMonthIndex,
      })),
      releases,
      deaths: [...deaths],
      escapes,
    },
    rngAfter: streams.snapshot(),
  };
}

export function resolveCombat(input: ResolveCombatInput): ResolveCombatResult {
  try {
    return resolveCombatInternal(input);
  } catch (error) {
    if (error instanceof InvalidInput) {
      return { status: 'rejected', code: error.code, detail: error.message };
    }
    throw error;
  }
}
