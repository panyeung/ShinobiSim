export type InjuryArea = 'head' | 'torso' | 'arm' | 'leg';
export type Injury = { area: InjuryArea; level: 1 | 2 | 3; remainingRecoveryMonths: number };
export type HealthState = {
  characterId: string; vitality: number; energy: number; injuries: Injury[];
  captivity: { captorCharacterId: string; capturedMonthIndex: number } | null;
  lastEscapeAttemptMonthIndex: number | null; lastCaptivityExitMonthIndex: number | null;
};
export type HealthEventDraft =
  | { type: 'injury_recovered'; payload: { characterId: string; changes: { area: InjuryArea; remainingRecoveryMonths: number }[] } }
  | { type: 'captive_escape_succeeded' | 'captive_escape_failed'; payload: { captiveCharacterId: string; captorCharacterId: string; attemptKind: 'player' | 'npc'; chanceBP: number; rollBP: number | null; attemptMonthIndex: number } }
  | { type: 'captive_released'; payload: { captiveCharacterId: string; captorCharacterId: string; reason: 'captor_died' | 'captor_captured' | 'authorized_command'; releaseMonthIndex: number } };
const areas: InjuryArea[] = ['head', 'torso', 'arm', 'leg'];
const recoveryByLevel: Readonly<Record<Injury['level'], number>> = { 1: 2, 2: 4, 3: 8 };
const penalty = (level: number) => level === 1 ? 500 : level === 2 ? 1000 : 2000;
const isInjuryArea = (value: unknown): value is InjuryArea => typeof value === 'string' && (areas as readonly string[]).includes(value);
const isInjuryLevel = (value: unknown): value is Injury['level'] => value === 1 || value === 2 || value === 3;
function isValidInjury(value: unknown, fresh: boolean): value is Injury {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<Injury>;
  if (!isInjuryArea(candidate.area) || !isInjuryLevel(candidate.level)) return false;
  const months = candidate.remainingRecoveryMonths;
  if (typeof months !== 'number' || !Number.isInteger(months) || months < 1 || months > 8) return false;
  return !fresh || months === recoveryByLevel[candidate.level];
}

export function effectiveAttribute(base: number, injuries: Injury[], attribute: 'focus' | 'strength' | 'agility'): number {
  const matched = injuries.filter((i) => attribute === (i.area === 'head' ? 'focus' : i.area === 'leg' ? 'agility' : 'strength'));
  return Math.max(0, base - matched.reduce((sum, injury) => sum + penalty(injury.level), 0));
}
export function aggregateInjury(injuries: Injury[], incoming: Injury): Injury[] {
  if (!Array.isArray(injuries) || injuries.length > areas.length
    || !isValidInjury(incoming, true)
    || !injuries.every((injury) => isValidInjury(injury, false))
    || new Set(injuries.map((injury) => injury.area)).size !== injuries.length) {
    throw new RangeError('INVALID_INJURY_STATE');
  }
  const prior = injuries.find((i) => i.area === incoming.area);
  const next = prior ? injuries.map((i) => i.area === incoming.area ? { ...i, level: Math.max(i.level, incoming.level) as Injury['level'], remainingRecoveryMonths: Math.max(i.remainingRecoveryMonths, incoming.remainingRecoveryMonths) } : i) : [...injuries, incoming];
  if (next.length > areas.length) throw new RangeError('TOO_MANY_INJURIES');
  return next.sort((a, b) => areas.indexOf(a.area) - areas.indexOf(b.area));
}
export function recoverHealth(state: HealthState, alive: boolean): { state: HealthState; event: HealthEventDraft | null } {
  if (!alive) return { state: { ...state, vitality: 0, energy: 0, injuries: [], captivity: null }, event: null };
  const injuries = state.injuries.map((i) => ({ ...i, remainingRecoveryMonths: i.remainingRecoveryMonths - 1 })).filter((i) => i.remainingRecoveryMonths > 0);
  const changes = state.injuries.map((i) => ({ area: i.area, remainingRecoveryMonths: Math.max(0, i.remainingRecoveryMonths - 1) }));
  return { state: { ...state, vitality: Math.min(1000, state.vitality + 50), energy: Math.min(1000, state.energy + 100), injuries }, event: changes.length ? { type: 'injury_recovered', payload: { characterId: state.characterId, changes } } : null };
}
export function escapeResult(input: { captiveCharacterId: string; captorCharacterId: string | null; attemptKind: 'player' | 'npc'; captiveAgility: number; guards: number; guardAgility: number; monthIndex: number; rollBP: number | null; lastAttemptMonthIndex: number | null }): { success: boolean; chanceBP: number; rollBP: number | null; event: HealthEventDraft } {
  if (typeof input.captiveCharacterId !== 'string' || !input.captiveCharacterId.trim()
    || typeof input.captorCharacterId !== 'string' || !input.captorCharacterId.trim()
    || input.captiveCharacterId === input.captorCharacterId
    || (input.guards !== 0 && input.guards !== 1)
    || !Number.isInteger(input.captiveAgility) || input.captiveAgility < 0 || input.captiveAgility > 10000
    || !Number.isInteger(input.guardAgility) || input.guardAgility < 0 || input.guardAgility > 10000
    || !Number.isSafeInteger(input.monthIndex) || input.monthIndex < 0
    || (input.lastAttemptMonthIndex !== null && (!Number.isSafeInteger(input.lastAttemptMonthIndex) || input.lastAttemptMonthIndex < 0))) {
    throw new RangeError('INVALID_ESCAPE_INPUT');
  }
  if (input.lastAttemptMonthIndex === input.monthIndex) throw new RangeError('ESCAPE_ALREADY_ATTEMPTED');
  const chanceBP = input.guards === 0 ? 10000 : Math.max(500, Math.min(9000, 5000 + Math.floor((input.captiveAgility - input.guardAgility) / 2) - 1000));
  if (input.guards === 0 && input.rollBP !== null) throw new RangeError('INVALID_ESCAPE_ROLL');
  const rollBP = input.rollBP;
  if (input.guards > 0 && (rollBP === null || !Number.isInteger(rollBP) || rollBP < 0 || rollBP > 10000)) throw new RangeError('INVALID_ESCAPE_ROLL');
  const success = rollBP === null || rollBP < chanceBP;
  return { success, chanceBP, rollBP, event: { type: success ? 'captive_escape_succeeded' : 'captive_escape_failed', payload: { captiveCharacterId: input.captiveCharacterId, captorCharacterId: input.captorCharacterId, attemptKind: input.attemptKind, chanceBP, rollBP, attemptMonthIndex: input.monthIndex } } };
}
export function releaseCaptive(state: HealthState, reason: 'captor_died' | 'captor_captured' | 'authorized_command', monthIndex: number): { state: HealthState; event: HealthEventDraft | null } {
  if (!state.captivity) throw new RangeError('NOT_CAPTIVE');
  const captorCharacterId = state.captivity.captorCharacterId;
  return { state: { ...state, captivity: null, lastCaptivityExitMonthIndex: monthIndex }, event: { type: 'captive_released', payload: { captiveCharacterId: state.characterId, captorCharacterId, reason, releaseMonthIndex: monthIndex } } };
}
