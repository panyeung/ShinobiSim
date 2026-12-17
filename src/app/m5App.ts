import { compareStableIds, deriveStableId } from '../simulation/core/ids';
import {
  M4_MAX_TEAM_SIZE,
  type M4CombatActionId,
  type M4CombatOrderCondition,
} from '../simulation/core/m4Commands';
import { M4_CONTENT_PACK } from '../simulation/core/m4Content';
import { M2_RULES_BASELINE } from '../simulation/core/m2Rules';
import {
  m5CommandSchema,
  type M5CommandResult,
} from '../simulation/core/m5Commands';
import {
  M5_DEFAULT_LIFESPAN_SCALE_BP,
  M5_LIFESPAN_SCALE_BP_MAX,
  M5_LIFESPAN_SCALE_BP_MIN,
  M5_PROVINCE_IDS,
  type M5ArchiveEvent,
  type M5WorldState,
} from '../simulation/core/m5Types';
import type { M5SaveOutcome, M5WorldListItem } from '../persistence/m5Store';
import type { WorldLockState } from '../persistence/worldLock';
import type {
  M5AdvanceCommand,
  M5AdvanceProgress,
  M5AdvanceResult,
  M5CharacterInspector,
  M5CharacterRoster,
  M5CharacterRosterEntry,
  M5ClanView,
  M5ClanViewEntry,
  M5EngineQuery,
  M5EngineQueryResult,
  M5NonAdvanceCommand,
  M5WorldSummary,
} from '../workers/m5Protocol';
import {
  localizeBloodlineId,
  localizeCharacterLabel,
  localizeClanId,
  localizeContentKey,
  localizeEventType,
  localizeInjuryArea,
  localizeM5Text,
  localizeOfficeId,
  localizeProfessionId,
  localizeProvinceId,
  localizeResourceId,
  localizeSkillId,
  localizeUiText,
  describeM5Error,
  type M5UiTextKey,
} from './localization';

export const M5_TEACHER_MIN_XP = M2_RULES_BASELINE.teacherMinXp;
export const M5_ADVANCE_MONTH_OPTIONS = [1, 12, 60] as const;
export const M5_STANDARD_LIFESPAN_SCALE_BP = M5_DEFAULT_LIFESPAN_SCALE_BP;
export const M5_ADULT_AGE_MONTHS = 12;

export interface M5ClientPort {
  create(seed: string, professionId?: string | null): Promise<M5WorldState>;
  load(worldId: string): Promise<M5WorldState>;
  listStored(): Promise<M5WorldListItem[]>;
  migrateStored(sourceWorldId: string): Promise<M5WorldState>;
  save(): Promise<M5SaveOutcome>;
  command(command: M5NonAdvanceCommand): Promise<M5CommandResult>;
  advance(
    command: M5AdvanceCommand,
    onProgress?: (progress: M5AdvanceProgress) => void,
  ): Promise<M5AdvanceResult>;
  cancel(commandId: string): Promise<boolean>;
  query(query: M5EngineQuery): Promise<M5EngineQueryResult>;
  exportPortable(worldId: string): Promise<string>;
  importPortable(text: string): Promise<M5WorldState>;
}

export interface M5Availability {
  readonly enabled: boolean;
  readonly reason: string;
}

const ALLOWED: M5Availability = { enabled: true, reason: '' };

function blocked(key: M5UiTextKey, params?: Readonly<Record<string, string | number>>): M5Availability {
  return { enabled: false, reason: localizeM5Text(key, params) };
}

function infantBlocked(actor: Pick<M5CharacterRosterEntry, 'ageMonths'>): M5Availability | null {
  return actor.ageMonths < M5_ADULT_AGE_MONTHS ? blocked('m5.reason.infant') : null;
}

export type M5LockPhase = WorldLockState | 'pending';

export function m5LockAvailability(lockState: M5LockPhase): M5Availability {
  if (lockState === 'owned') return ALLOWED;
  if (lockState === 'locked') return blocked('m5.lock.reasonLocked');
  if (lockState === 'unavailable') return blocked('m5.lock.reasonUnavailable');
  return blocked('m5.lock.reasonPending');
}

export interface M5ActionGateInput {
  readonly availability: M5Availability;
  readonly lockState: M5LockPhase;
  readonly busy: boolean;
  readonly advancing: boolean;
  readonly refreshing: boolean;
}

export function m5ActionGate(input: M5ActionGateInput): M5Availability {
  const lockAvailability = m5LockAvailability(input.lockState);
  if (!lockAvailability.enabled) return lockAvailability;
  if (input.busy) return blocked('m5.reason.busy');
  if (input.advancing) return blocked('m5.reason.busyAdvancing');
  if (input.refreshing) return blocked('m5.reason.refreshing');
  return input.availability;
}

export function m5InteractionGated(flags: {
  readonly busy: boolean;
  readonly advancing: boolean;
  readonly refreshing: boolean;
}): boolean {
  return flags.busy || flags.advancing || flags.refreshing;
}

function formatThousands(value: number): string {
  return String(value).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
}

export function m5CommandId(worldId: string, revision: number, kind: string, sequence: number): string {
  return deriveStableId('cmd', `m5-ui|${worldId}|${revision}|${kind}|${sequence}`);
}

function parseNonAdvance(command: unknown): M5NonAdvanceCommand {
  const parsed = m5CommandSchema.parse(command);
  if (parsed.kind === 'advance') throw new Error(localizeM5Text('m5.error.generic'));
  return parsed;
}

export function buildM5TrainingCommand(input: {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly skillId: string;
}): M5NonAdvanceCommand {
  return parseNonAdvance({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'start_training',
    payload: { actingCharacterId: input.actorId, skillId: input.skillId },
  });
}

export function buildM5FreeTravelCommand(input: {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly destinationProvinceId: string;
}): M5NonAdvanceCommand {
  return parseNonAdvance({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'start_free_travel',
    payload: { actingCharacterId: input.actorId, destinationProvinceId: input.destinationProvinceId },
  });
}

export function buildM5AvoidConflictCommand(input: {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly opponentCharacterId: string;
}): M5NonAdvanceCommand {
  return parseNonAdvance({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'avoid_conflict',
    payload: { actingCharacterId: input.actorId, opponentCharacterId: input.opponentCharacterId },
  });
}

export function buildM5TeachingCommand(input: {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly teacherId: string;
  readonly learnerId: string;
  readonly skillId: string;
}): M5NonAdvanceCommand {
  return parseNonAdvance({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'start_teaching',
    payload: { teacherId: input.teacherId, learnerId: input.learnerId, skillId: input.skillId },
  });
}

export function buildM5AcceptContractCommand(input: {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly contractId: string;
}): M5NonAdvanceCommand {
  return parseNonAdvance({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'accept_contract',
    payload: { actingCharacterId: input.actorId, contractId: input.contractId },
  });
}

export function buildM5SandboxCommand(input: {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly lifespanScaleBp: number;
}): M5NonAdvanceCommand {
  return parseNonAdvance({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'set_sandbox_settings',
    payload: { actingCharacterId: input.actorId, lifespanScaleBp: input.lifespanScaleBp },
  });
}

export function buildM5AdvanceCommand(input: {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly months: number;
  readonly interruptionPolicy: 'none' | 'important-events';
}): M5AdvanceCommand {
  const parsed = m5CommandSchema.parse({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'advance',
    payload: { months: input.months, interruptionPolicy: input.interruptionPolicy },
  });
  if (parsed.kind !== 'advance') throw new Error(localizeM5Text('m5.error.generic'));
  return parsed;
}

export interface M5CombatCommandInput {
  readonly commandId: string;
  readonly actorId: string;
  readonly expectedRevision: number;
  readonly locationId: string;
  readonly allyIds: readonly string[];
  readonly opponentIds: readonly string[];
  readonly mode: 'sparring' | 'hostile';
  readonly objective:
    | { readonly kind: 'defeat' }
    | { readonly kind: 'escape' | 'capture' | 'protect'; readonly characterId: string };
  readonly rule: {
    readonly condition: M4CombatOrderCondition;
    readonly actionId: M4CombatActionId;
  };
}

export function m5ArenaIdForProvince(provinceId: string): string | null {
  for (const entry of M4_CONTENT_PACK.definitions) {
    if (entry.kind !== 'm4_arena') continue;
    const data = entry.data as { readonly arenaId: string; readonly provinceId: string };
    if (data.provinceId === provinceId) return data.arenaId;
  }
  return null;
}

export function buildM5CombatCommand(input: M5CombatCommandInput): M5NonAdvanceCommand {
  const arenaId = m5ArenaIdForProvince(input.locationId);
  if (arenaId === null) throw new Error(localizeM5Text('m5.reason.noArena'));
  const allyIds = [...new Set([...input.allyIds, input.actorId])].sort(compareStableIds);
  const opponentIds = [...new Set(input.opponentIds)].sort(compareStableIds);
  const techniqueId = input.rule.actionId === 'strike' ? 'shinobi-m4:technique-basic-strike' : null;
  return parseNonAdvance({
    commandId: input.commandId,
    actorId: input.actorId,
    expectedRevision: input.expectedRevision,
    kind: 'start_combat',
    payload: {
      arenaId,
      mode: input.mode,
      objective: input.objective,
      allyIds,
      opponentIds,
      ordersByCharacterId: {
        [input.actorId]: [
          { condition: input.rule.condition, actionId: input.rule.actionId, techniqueId },
          { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
        ],
      },
      interruptionPolicy: 'important-events',
    },
  });
}

export function m5AvailabilityForActor(
  summary: M5WorldSummary | null,
  busy: boolean,
): M5Availability {
  if (!summary) return blocked('m5.reason.actorUnavailable');
  const actor = summary.controlledCharacter;
  if (!actor || actor.status !== 'living') return blocked('m5.reason.actorUnavailable');
  const infant = infantBlocked(actor);
  if (infant) return infant;
  if (busy) return blocked('m5.reason.busy');
  return ALLOWED;
}

export function m5TrainingAvailability(
  summary: M5WorldSummary | null,
  skillId: string,
): M5Availability {
  if (!summary) return blocked('m5.reason.actorUnavailable');
  const actor = summary.controlledCharacter;
  if (!actor || actor.status !== 'living') return blocked('m5.reason.actorUnavailable');
  const infant = infantBlocked(actor);
  if (infant) return infant;
  if (actor.activity !== null) return blocked('m5.reason.actorBusy');
  if (actor.skillIds.length === 0) return blocked('m5.reason.noSkills');
  if (skillId.length === 0) return blocked('m5.reason.skillMissing');
  if (!actor.skillIds.includes(skillId)) return blocked('m5.reason.skillMissing');
  return ALLOWED;
}

export function m5TravelAvailability(
  summary: M5WorldSummary | null,
  destinationProvinceId: string,
): M5Availability {
  if (!summary) return blocked('m5.reason.actorUnavailable');
  const actor = summary.controlledCharacter;
  if (!actor || actor.status !== 'living') return blocked('m5.reason.actorUnavailable');
  const infant = infantBlocked(actor);
  if (infant) return infant;
  if (actor.activity !== null) return blocked('m5.reason.actorBusy');
  if (destinationProvinceId.length === 0 || !(M5_PROVINCE_IDS as readonly string[]).includes(destinationProvinceId)) {
    return blocked('m5.reason.destinationMissing');
  }
  if (destinationProvinceId === actor.locationId) return blocked('m5.reason.alreadyAtDestination');
  return ALLOWED;
}

export function m5AvoidAvailability(
  summary: M5WorldSummary | null,
  roster: M5CharacterRoster | null,
  opponentCharacterId: string,
): M5Availability {
  if (!summary) return blocked('m5.reason.actorUnavailable');
  const actor = summary.controlledCharacter;
  if (!actor || actor.status !== 'living') return blocked('m5.reason.actorUnavailable');
  const infant = infantBlocked(actor);
  if (infant) return infant;
  const opponent = roster?.characters.find((entry) => entry.characterId === opponentCharacterId);
  if (!opponent || opponent.status !== 'living' || opponent.characterId === actor.characterId
    || opponent.locationId !== actor.locationId) {
    return blocked('m5.reason.noOpponents');
  }
  return ALLOWED;
}

export function m5AvoidCandidates(
  roster: M5CharacterRoster | null,
  actor: M5CharacterRosterEntry | null,
): M5CharacterRosterEntry[] {
  if (!roster || !actor) return [];
  return roster.characters.filter((entry) =>
    entry.status === 'living' && entry.locationId === actor.locationId && entry.characterId !== actor.characterId);
}

export function m5FightCandidates(
  roster: M5CharacterRoster | null,
  actor: M5CharacterRosterEntry | null,
): M5CharacterRosterEntry[] {
  if (!roster || !actor) return [];
  return roster.characters.filter((entry) =>
    entry.status === 'living' && entry.locationId === actor.locationId && entry.characterId !== actor.characterId
    && entry.activity === null && entry.health.captivity === null);
}

export function m5FightAvailability(input: {
  readonly summary: M5WorldSummary | null;
  readonly roster: M5CharacterRoster | null;
  readonly allyIds: readonly string[];
  readonly opponentIds: readonly string[];
  readonly mode: 'sparring' | 'hostile';
  readonly objectiveKind: 'defeat' | 'escape' | 'capture' | 'protect';
  readonly targetId: string;
}): M5Availability {
  if (!input.summary) return blocked('m5.reason.actorUnavailable');
  const actor = input.summary.controlledCharacter;
  if (!actor || actor.status !== 'living') return blocked('m5.reason.actorUnavailable');
  const infant = infantBlocked(actor);
  if (infant) return infant;
  if (actor.activity !== null) return blocked('m5.reason.actorBusy');
  if (input.summary.monthIndex === 0) return blocked('m5.reason.combatAfterFirstMonth');
  if (m5ArenaIdForProvince(actor.locationId) === null) return blocked('m5.reason.noArena');
  if (m5FightCandidates(input.roster, actor).length === 0) return blocked('m5.reason.noFightPartner');
  const allyIds = [...new Set([...input.allyIds, actor.characterId])];
  const opponentIds = [...new Set(input.opponentIds)];
  const disjoint = opponentIds.every((id) => !allyIds.includes(id));
  if (allyIds.length < 1 || allyIds.length > M4_MAX_TEAM_SIZE
    || opponentIds.length < 1 || opponentIds.length > M4_MAX_TEAM_SIZE || !disjoint) {
    return blocked('m5.reason.teamsInvalid', { max: M4_MAX_TEAM_SIZE });
  }
  if (input.mode === 'sparring' && input.objectiveKind === 'capture') {
    return blocked('m5.reason.sparringCapture');
  }
  if (input.objectiveKind !== 'defeat') {
    if (input.targetId.length === 0) return blocked('m5.reason.missingTarget');
    if (input.objectiveKind === 'capture') {
      if (!opponentIds.includes(input.targetId)) return blocked('m5.reason.missingTarget');
    } else if (!allyIds.includes(input.targetId)) {
      return blocked('m5.reason.missingTarget');
    }
  }
  return ALLOWED;
}

export function m5TeachCandidates(
  roster: M5CharacterRoster | null,
  actor: M5CharacterRosterEntry | null,
): M5CharacterRosterEntry[] {
  if (!roster || !actor) return [];
  return roster.characters.filter((entry) =>
    entry.status === 'living' && entry.locationId === actor.locationId && entry.characterId !== actor.characterId
    && entry.activity === null && entry.health.captivity === null);
}

export function m5TeachAvailability(input: {
  readonly mode: 'teacher' | 'learner';
  readonly summary: M5WorldSummary | null;
  readonly roster: M5CharacterRoster | null;
  readonly controlledInspector: M5CharacterInspector | null;
  readonly otherInspector: M5CharacterInspector | null;
  readonly otherCharacterId: string;
  readonly skillId: string;
}): M5Availability {
  if (!input.summary) return blocked('m5.reason.actorUnavailable');
  const actor = input.summary.controlledCharacter;
  if (!actor || actor.status !== 'living') return blocked('m5.reason.actorUnavailable');
  const infant = infantBlocked(actor);
  if (infant) return infant;
  if (actor.activity !== null) return blocked('m5.reason.actorBusy');
  const other = m5TeachCandidates(input.roster, actor)
    .find((entry) => entry.characterId === input.otherCharacterId);
  if (!other) return blocked('m5.reason.noTeachPartner');
  if (!input.controlledInspector) return blocked('m5.reason.busy');
  if (!input.otherInspector || input.otherInspector.characterId !== other.characterId) {
    return blocked('m5.reason.teachLoading');
  }
  if (input.skillId.length === 0) return blocked('m5.reason.skillMissing');
  const teacherInspector = input.mode === 'teacher' ? input.controlledInspector : input.otherInspector;
  const learnerInspector = input.mode === 'teacher' ? input.otherInspector : input.controlledInspector;
  const teacherSkill = teacherInspector.values.skills[input.skillId];
  if (!teacherSkill) return blocked('m5.reason.teacherSkillMissing');
  if (teacherSkill.xp < M5_TEACHER_MIN_XP) {
    return blocked('m5.reason.teacherBelowThreshold', { threshold: M5_TEACHER_MIN_XP });
  }
  if (!learnerInspector.values.skills[input.skillId]) return blocked('m5.reason.learnerSkillMissing');
  const hasGoal = learnerInspector.goals.some((goal) =>
    goal.status === 'open' && goal.kind === 'improve_skill' && goal.targetId === input.skillId);
  if (!hasGoal) return blocked('m5.reason.learnerGoalMissing');
  return ALLOWED;
}

export function m5SandboxAvailability(
  summary: M5WorldSummary | null,
  requestedBp: number,
): M5Availability {
  if (!summary) return blocked('m5.reason.sandboxActor');
  const actor = summary.controlledCharacter;
  if (!actor || actor.status !== 'living') return blocked('m5.reason.sandboxActor');
  if (!Number.isInteger(requestedBp)
    || requestedBp < M5_LIFESPAN_SCALE_BP_MIN
    || requestedBp > M5_LIFESPAN_SCALE_BP_MAX) {
    return blocked('m5.reason.sandboxRange', {
      min: formatThousands(M5_LIFESPAN_SCALE_BP_MIN),
      max: formatThousands(M5_LIFESPAN_SCALE_BP_MAX),
    });
  }
  if (requestedBp === summary.sandbox.lifespanScaleBp) return blocked('m5.reason.sandboxUnchanged');
  return ALLOWED;
}

export function m5AdvanceAvailability(
  summary: M5WorldSummary | null,
  advancing: boolean,
  busy: boolean,
): M5Availability {
  if (advancing) return blocked('m5.reason.busyAdvancing');
  if (busy) return blocked('m5.reason.busy');
  if (!summary) return blocked('m5.reason.actorUnavailable');
  const actor = summary.controlledCharacter;
  if (!actor || actor.status !== 'living') return blocked('m5.reason.actorUnavailable');
  return ALLOWED;
}

export interface M5PausedAdvance {
  readonly commandId: string;
  readonly actorId: string;
  readonly monthsRequested: number;
  readonly monthsCompleted: number;
  readonly pauseReason: 'CONTROLLED_CHARACTER_DIED' | 'FOCUSED_CHARACTER_DIED' | null;
}

export function m5ResumeAvailability(
  paused: M5PausedAdvance | null,
  summary: M5WorldSummary | null,
  advancing: boolean,
  busy: boolean,
): M5Availability {
  if (advancing) return blocked('m5.reason.busyAdvancing');
  if (busy) return blocked('m5.reason.busy');
  if (!paused || paused.monthsCompleted >= paused.monthsRequested) {
    return blocked('m5.reason.noPausedAdvance');
  }
  if (!summary || !summary.controlledCharacter || summary.controlledCharacter.status !== 'living') {
    return blocked('m5.reason.resumeNoActor');
  }
  return ALLOWED;
}

export function m5ContractAcceptAvailability(
  summary: M5WorldSummary | null,
  contract: M5ContractView | null,
): M5Availability {
  if (!summary) return blocked('m5.reason.actorUnavailable');
  const actor = summary.controlledCharacter;
  if (!actor || actor.status !== 'living') return blocked('m5.reason.actorUnavailable');
  const infant = infantBlocked(actor);
  if (infant) return infant;
  if (!contract) return blocked('m5.reason.noContractSelected');
  if (contract.status !== 'open') return blocked('m5.reason.contractNotOpen');
  return ALLOWED;
}

export interface M5CharacterDisplayEntry {
  readonly characterId: string;
  readonly templateId: string;
  readonly displayNameKey: string | null;
}

function m5CharacterBaseName(entry: M5CharacterDisplayEntry): string {
  if (entry.displayNameKey !== null) return localizeContentKey(entry.displayNameKey);
  return localizeCharacterLabel(entry.characterId, entry.templateId);
}

function m5CharacterNameCode(characterId: string, collidingIds: readonly string[]): string {
  const minLength = Math.min(6, characterId.length);
  for (let length = minLength; length < characterId.length; length += 1) {
    const suffix = characterId.slice(-length);
    if (collidingIds.every((otherId) => otherId === characterId || otherId.slice(-length) !== suffix)) {
      return suffix;
    }
  }
  return characterId;
}

export function m5CharacterName(
  entry: M5CharacterDisplayEntry,
  roster?: M5CharacterRoster | null,
): string {
  const baseName = m5CharacterBaseName(entry);
  if (roster === null || roster === undefined) return baseName;
  const collidingIds = new Set<string>([entry.characterId]);
  for (const candidate of roster.characters) {
    if (candidate.characterId === entry.characterId) continue;
    if (m5CharacterBaseName(candidate) === baseName) collidingIds.add(candidate.characterId);
  }
  if (collidingIds.size <= 1) return baseName;
  return localizeM5Text('m5.character.nameDisambiguated', {
    name: baseName,
    code: m5CharacterNameCode(entry.characterId, [...collidingIds]),
  });
}

export function m5CharacterNameById(
  roster: M5CharacterRoster | null,
  characterId: string | null | undefined,
): string {
  if (characterId === null || characterId === undefined) return localizeM5Text('m5.character.none');
  const entry = roster?.characters.find((candidate) => candidate.characterId === characterId);
  if (entry) return m5CharacterName(entry, roster);
  return localizeCharacterLabel(characterId, 'unknown:template');
}

export function m5ClanName(clan: Pick<M5ClanViewEntry, 'clanId' | 'displayNameKey'>): string {
  if (clan.displayNameKey !== null) return localizeContentKey(clan.displayNameKey);
  return localizeClanId(clan.clanId);
}

export function m5ClanDisplayName(clans: M5ClanView | null, clanId: string): string {
  const clan = clans?.clans.find((entry) => entry.clanId === clanId);
  if (clan) return m5ClanName(clan);
  return localizeClanId(clanId);
}

export function m5ProfessionName(entry: M5CharacterRosterEntry): string {
  if (entry.professionId === null) return localizeM5Text('m5.character.none');
  if (entry.professionDisplayNameKey !== null) return localizeContentKey(entry.professionDisplayNameKey);
  return localizeProfessionId(entry.professionId);
}

export function m5BloodlineName(entry: M5CharacterRosterEntry): string {
  if (entry.bloodlineId === null) return localizeM5Text('m5.character.none');
  if (entry.bloodlineDisplayNameKey !== null) return localizeContentKey(entry.bloodlineDisplayNameKey);
  return localizeBloodlineId(entry.bloodlineId);
}

export function m5SkillName(skillId: string): string {
  return localizeSkillId(skillId);
}

export function m5AgeText(ageMonths: number): string {
  const years = Math.floor(ageMonths / 12);
  const months = ((ageMonths % 12) + 12) % 12;
  return localizeM5Text('m5.character.ageValue', { years, months });
}

export function m5StatusLabel(entry: Pick<M5CharacterRosterEntry, 'status'>): string {
  return entry.status === 'living'
    ? localizeM5Text('m5.character.statusLiving')
    : localizeM5Text('m5.character.statusDeceased');
}

export function m5DeathCauseLabel(cause: 'age' | 'combat' | null): string {
  if (cause === 'age') return localizeM5Text('m5.character.causeAge');
  if (cause === 'combat') return localizeM5Text('m5.character.causeCombat');
  return localizeM5Text('m5.character.none');
}

export function m5PauseReasonLabel(reason: 'CONTROLLED_CHARACTER_DIED' | 'FOCUSED_CHARACTER_DIED'): string {
  return reason === 'CONTROLLED_CHARACTER_DIED'
    ? localizeM5Text('m5.advance.pauseControlledDied')
    : localizeM5Text('m5.advance.pauseFocusedDied');
}

export function m5OfficeNames(officeIds: readonly string[]): string {
  if (officeIds.length === 0) return localizeM5Text('m5.character.none');
  return officeIds.map(localizeOfficeId).join(localizeM5Text('m5.text.listSeparator'));
}

export function m5ClanLeaderName(
  clans: M5ClanView | null,
  roster: M5CharacterRoster | null,
  clanId: string,
): string | null {
  const clan = clans?.clans.find((entry) => entry.clanId === clanId);
  if (!clan || clan.leaderCharacterId === null) return null;
  const leader = roster?.characters.find((entry) => entry.characterId === clan.leaderCharacterId);
  if (!leader) return localizeM5Text('m5.clan.leaderUnknown');
  return m5CharacterName(leader, roster);
}

export interface M5ContractView {
  readonly contractId: string;
  readonly status: 'open' | 'accepted' | 'completed' | 'failed' | 'cancelled';
  readonly objective:
    | { readonly kind: 'reach_province'; readonly targetProvinceId: string }
    | { readonly kind: 'deliver_resource'; readonly resourceId: string; readonly quantity: number; readonly destinationAccountId: string };
  readonly deadlineMonthIndex: number;
  readonly rewardResourceId: string;
  readonly rewardQuantity: number;
}

function recordPayload(event: M5ArchiveEvent): Record<string, unknown> {
  const payload = (event as { readonly payload?: unknown }).payload;
  return typeof payload === 'object' && payload !== null && !Array.isArray(payload)
    ? payload as Record<string, unknown>
    : {};
}

function payloadString(record: Record<string, unknown>, key: string): string | null {
  const value = record[key];
  return typeof value === 'string' ? value : null;
}

function payloadNumber(record: Record<string, unknown>, key: string): number | null {
  const value = record[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function m5ContractsFromEvents(events: readonly M5ArchiveEvent[]): M5ContractView[] {
  const order: string[] = [];
  const byId = new Map<string, M5ContractView>();
  const sorted = [...events].sort((left, right) => left.sequence - right.sequence);
  for (const event of sorted) {
    const payload = recordPayload(event);
    const contractId = payloadString(payload, 'contractId');
    if (event.type === 'contract_created') {
      if (contractId === null) continue;
      const objectiveRaw = payload.objective;
      const objectiveRecord = typeof objectiveRaw === 'object' && objectiveRaw !== null
        ? objectiveRaw as Record<string, unknown>
        : {};
      const objectiveKind = payloadString(objectiveRecord, 'kind');
      let objective: M5ContractView['objective'];
      if (objectiveKind === 'reach_province') {
        const target = payloadString(objectiveRecord, 'targetProvinceId');
        if (target === null) continue;
        objective = { kind: 'reach_province', targetProvinceId: target };
      } else if (objectiveKind === 'deliver_resource') {
        const resourceId = payloadString(objectiveRecord, 'resourceId');
        const quantity = payloadNumber(objectiveRecord, 'quantity');
        const destinationAccountId = payloadString(objectiveRecord, 'destinationAccountId');
        if (resourceId === null || quantity === null || destinationAccountId === null) continue;
        objective = { kind: 'deliver_resource', resourceId, quantity, destinationAccountId };
      } else {
        continue;
      }
      const deadline = payloadNumber(payload, 'deadlineMonthIndex') ?? 0;
      const rewardResourceId = payloadString(payload, 'rewardResourceId') ?? '';
      const rewardQuantity = payloadNumber(payload, 'rewardQuantity') ?? 0;
      byId.set(contractId, {
        contractId,
        status: 'open',
        objective,
        deadlineMonthIndex: deadline,
        rewardResourceId,
        rewardQuantity,
      });
      order.push(contractId);
      continue;
    }
    if (contractId === null) continue;
    const current = byId.get(contractId);
    if (!current) continue;
    if (event.type === 'contract_accepted' && current.status === 'open') {
      byId.set(contractId, { ...current, status: 'accepted' });
    } else if (event.type === 'contract_completed') {
      byId.set(contractId, { ...current, status: 'completed' });
    } else if (event.type === 'contract_failed') {
      byId.set(contractId, { ...current, status: 'failed' });
    } else if (event.type === 'contract_cancelled') {
      byId.set(contractId, { ...current, status: 'cancelled' });
    }
  }
  return order.flatMap((id) => {
    const contract = byId.get(id);
    return contract ? [contract] : [];
  });
}

export function m5ContractStatusLabel(status: M5ContractView['status']): string {
  if (status === 'open') return localizeM5Text('m5.actions.contractStatusOpen');
  if (status === 'accepted') return localizeM5Text('m5.actions.contractStatusAccepted');
  if (status === 'completed') return localizeM5Text('m5.actions.contractStatusCompleted');
  if (status === 'failed') return localizeM5Text('m5.actions.contractStatusFailed');
  return localizeM5Text('m5.actions.contractStatusCancelled');
}

export function m5ContractObjectiveLabel(contract: M5ContractView): string {
  if (contract.objective.kind === 'reach_province') {
    return localizeM5Text('m5.actions.contractObjectiveReach', {
      province: localizeProvinceId(contract.objective.targetProvinceId),
    });
  }
  return localizeM5Text('m5.actions.contractObjectiveDeliver', {
    account: contract.objective.destinationAccountId,
    resource: localizeResourceId(contract.objective.resourceId),
    quantity: contract.objective.quantity,
  });
}

export function m5ContractRewardLabel(contract: M5ContractView): string {
  return localizeM5Text('m5.actions.contractReward', {
    resource: localizeResourceId(contract.rewardResourceId),
    quantity: contract.rewardQuantity,
  });
}

export function m5ContractLine(contract: M5ContractView): string {
  return localizeM5Text('m5.actions.contractLine', {
    status: m5ContractStatusLabel(contract.status),
    objective: m5ContractObjectiveLabel(contract),
    reward: m5ContractRewardLabel(contract),
  });
}

export function m5ContractOptionLabel(contract: M5ContractView): string {
  return localizeM5Text('m5.actions.contractOption', {
    status: m5ContractStatusLabel(contract.status),
    objective: m5ContractObjectiveLabel(contract),
  });
}

export interface M5ProvinceView {
  readonly provinceId: string;
  readonly livingCount: number;
  readonly controlledPresent: boolean;
}

export function m5ProvinceOverview(
  roster: M5CharacterRoster | null,
  controlledCharacterId: string | null,
): M5ProvinceView[] {
  return M5_PROVINCE_IDS.map((provinceId) => {
    const entries = roster?.characters.filter((entry) =>
      entry.locationId === provinceId && entry.status === 'living') ?? [];
    return {
      provinceId,
      livingCount: entries.length,
      controlledPresent: controlledCharacterId !== null
        && entries.some((entry) => entry.characterId === controlledCharacterId),
    };
  });
}

export const M5_CONTROLLER_EVENT_TYPES = [
  'world_upgraded', 'character_died', 'clan_leader_changed', 'controlled_character_changed',
  'sandbox_settings_changed', 'training_started', 'free_travel_started', 'conflict_avoided',
  'contract_created', 'contract_accepted', 'contract_completed', 'contract_failed',
  'contract_cancelled', 'contract_settled', 'combat_encounter_started', 'combat_encounter_resolved',
] as const;

const CONTROLLER_EVENT_TYPE_SET: ReadonlySet<string> = new Set(M5_CONTROLLER_EVENT_TYPES);

function valueMentions(value: unknown, target: string): boolean {
  if (typeof value === 'string') return value === target;
  if (Array.isArray(value)) return value.some((item) => valueMentions(item, target));
  if (typeof value === 'object' && value !== null) {
    return Object.values(value).some((item) => valueMentions(item, target));
  }
  return false;
}

export function m5EventMentionsCharacter(event: M5ArchiveEvent, characterId: string): boolean {
  if ('participants' in event && Array.isArray(event.participants)) {
    const matched = event.participants.some((participant) => {
      if (typeof participant === 'string') return participant === characterId;
      if (typeof participant === 'object' && participant !== null && 'id' in participant) {
        return (participant as { readonly id?: unknown }).id === characterId;
      }
      return false;
    });
    if (matched) return true;
  }
  return valueMentions(recordPayload(event), characterId);
}

export function m5RelevantEvents(
  events: readonly M5ArchiveEvent[],
  controlledCharacterId: string | null,
  limit = 40,
): M5ArchiveEvent[] {
  const deduped = new Map<string, M5ArchiveEvent>();
  for (const event of events) deduped.set(event.id, event);
  return [...deduped.values()]
    .sort((left, right) => left.sequence - right.sequence)
    .filter((event) => CONTROLLER_EVENT_TYPE_SET.has(event.type)
      || (controlledCharacterId !== null && m5EventMentionsCharacter(event, controlledCharacterId)))
    .slice(-limit)
    .reverse();
}

export interface M5EventNaming {
  readonly characterName: (characterId: string | null | undefined) => string;
  readonly clanName: (clanId: string) => string;
}

export function m5DescribeEvent(event: M5ArchiveEvent, naming: M5EventNaming): string {
  const payload = recordPayload(event);
  if (event.type === 'character_died') {
    const cause = payloadString(payload, 'cause');
    return localizeM5Text('m5.events.detailDied', {
      name: naming.characterName(payloadString(payload, 'characterId')),
      cause: m5DeathCauseLabel(cause === 'combat' ? 'combat' : 'age'),
    });
  }
  if (event.type === 'clan_leader_changed') {
    const reason = payloadString(payload, 'reason');
    return localizeM5Text('m5.events.detailClanLeader', {
      clan: naming.clanName(payloadString(payload, 'clanId') ?? ''),
      previous: naming.characterName(payloadString(payload, 'previousLeaderId')),
      leader: naming.characterName(payloadString(payload, 'leaderId')),
      reason: reason === 'vacancy'
        ? localizeM5Text('m5.clan.reasonVacancy')
        : localizeM5Text('m5.clan.reasonSuccession'),
    });
  }
  if (event.type === 'sandbox_settings_changed') {
    const before = payload.before as { readonly lifespanScaleBp?: unknown } | undefined;
    const after = payload.after as { readonly lifespanScaleBp?: unknown } | undefined;
    return localizeM5Text('m5.events.detailSandbox', {
      before: typeof before?.lifespanScaleBp === 'number' ? before.lifespanScaleBp : 0,
      after: typeof after?.lifespanScaleBp === 'number' ? after.lifespanScaleBp : 0,
      actor: naming.characterName(payloadString(payload, 'actingCharacterId')),
    });
  }
  if (event.type === 'training_started') {
    return localizeM5Text('m5.events.detailTraining', {
      name: naming.characterName(payloadString(payload, 'characterId')),
      skill: m5SkillName(payloadString(payload, 'skillId') ?? ''),
    });
  }
  if (event.type === 'free_travel_started') {
    return localizeM5Text('m5.events.detailTravel', {
      name: naming.characterName(payloadString(payload, 'characterId')),
      province: localizeProvinceId(payloadString(payload, 'destinationProvinceId') ?? ''),
    });
  }
  if (event.type === 'conflict_avoided') {
    return localizeM5Text('m5.events.detailAvoided', {
      name: naming.characterName(payloadString(payload, 'actingCharacterId')),
      opponent: naming.characterName(payloadString(payload, 'opponentCharacterId')),
      province: localizeProvinceId(payloadString(payload, 'provinceId') ?? ''),
    });
  }
  if (event.type === 'contract_created' || event.type === 'contract_accepted'
    || event.type === 'contract_completed' || event.type === 'contract_failed'
    || event.type === 'contract_cancelled' || event.type === 'contract_settled') {
    return localizeM5Text('m5.events.detailContract');
  }
  if (event.type === 'controlled_character_changed') {
    return localizeM5Text('m5.events.detailControlledChanged', {
      previous: naming.characterName(payloadString(payload, 'previousCharacterId')),
      next: naming.characterName(payloadString(payload, 'nextCharacterId')),
    });
  }
  if (event.type === 'combat_encounter_resolved') {
    const outcome = payloadString(payload, 'outcome') ?? '';
    return localizeM5Text('m5.events.detailCombat', {
      outcome: localizeUiText(outcome),
    });
  }
  if (event.type === 'relationship_changed') {
    return localizeM5Text('m5.events.detailRelationship', {
      from: naming.characterName(payloadString(payload, 'fromId')),
      to: naming.characterName(payloadString(payload, 'toId')),
    });
  }
  if (event.type === 'travel_edge_arrived') {
    return localizeM5Text('m5.events.detailArrived', {
      name: naming.characterName(payloadString(payload, 'characterId')),
      province: localizeProvinceId(payloadString(payload, 'toLocationId') ?? ''),
    });
  }
  if (event.type === 'character_born') {
    return localizeM5Text('m5.events.detailBorn', {
      name: naming.characterName(payloadString(payload, 'characterId')),
    });
  }
  if (event.type === 'world_upgraded') {
    if (payloadString(payload, 'targetOrigin') === 'new') return '';
    return localizeM5Text('m5.events.detailMigration');
  }
  if (event.type === 'combat_injury_applied') {
    const area = payloadString(payload, 'area') ?? '';
    return localizeM5Text('m5.events.detailInjury', {
      name: naming.characterName(payloadString(payload, 'characterId')),
      area: localizeInjuryArea(area),
    });
  }
  return '';
}

export function m5EventTypeLabel(event: M5ArchiveEvent): string {
  if (event.type === 'world_upgraded' && recordPayload(event).targetOrigin === 'new') {
    return localizeM5Text('m5.events.typeWorldCreated');
  }
  return localizeEventType(event.type);
}

export function m5EventLine(
  event: M5ArchiveEvent,
  naming: M5EventNaming,
): string {
  const typeLabel = m5EventTypeLabel(event);
  const detail = m5DescribeEvent(event, naming);
  if (detail.length === 0) {
    return localizeM5Text('m5.events.line', {
      sequence: event.sequence,
      month: event.monthIndex,
      type: typeLabel,
    });
  }
  return localizeM5Text('m5.events.lineWithDetail', {
    sequence: event.sequence,
    month: event.monthIndex,
    type: typeLabel,
    detail,
  });
}

export function m5SandboxEvents(events: readonly M5ArchiveEvent[]): M5ArchiveEvent[] {
  return [...events]
    .filter((event) => event.type === 'sandbox_settings_changed')
    .sort((left, right) => left.sequence - right.sequence);
}

export function m5LeadershipEvents(events: readonly M5ArchiveEvent[]): M5ArchiveEvent[] {
  return [...events]
    .filter((event) => event.type === 'clan_leader_changed')
    .sort((left, right) => left.sequence - right.sequence);
}

export function m5SandboxChangeSummary(
  event: M5ArchiveEvent,
  naming: M5EventNaming,
): string | null {
  if (event.type !== 'sandbox_settings_changed') return null;
  const payload = recordPayload(event);
  const before = payload.before as { readonly lifespanScaleBp?: unknown } | undefined;
  const after = payload.after as { readonly lifespanScaleBp?: unknown } | undefined;
  const beforeBp = typeof before?.lifespanScaleBp === 'number' ? before.lifespanScaleBp : null;
  const afterBp = typeof after?.lifespanScaleBp === 'number' ? after.lifespanScaleBp : null;
  if (beforeBp === null || afterBp === null) return null;
  return localizeM5Text('m5.sandbox.changeLine', {
    month: event.monthIndex,
    actor: naming.characterName(payloadString(payload, 'actingCharacterId')),
    before: beforeBp,
    after: afterBp,
  });
}

export function m5LeadershipLine(
  event: M5ArchiveEvent,
  naming: M5EventNaming,
): string | null {
  if (event.type !== 'clan_leader_changed') return null;
  const payload = recordPayload(event);
  const reason = payloadString(payload, 'reason');
  return localizeM5Text('m5.clan.leadershipLine', {
    month: event.monthIndex,
    clan: naming.clanName(payloadString(payload, 'clanId') ?? ''),
    previous: naming.characterName(payloadString(payload, 'previousLeaderId')),
    leader: naming.characterName(payloadString(payload, 'leaderId')),
    reason: reason === 'vacancy'
      ? localizeM5Text('m5.clan.reasonVacancy')
      : localizeM5Text('m5.clan.reasonSuccession'),
  });
}

export function m5GoalLine(goal: M5CharacterInspector['goals'][number]): string {
  const statusLabel = goal.status === 'open'
    ? localizeM5Text('m5.character.goalStatusOpen')
    : goal.status === 'completed'
      ? localizeM5Text('m5.character.goalStatusCompleted')
      : localizeM5Text('m5.character.goalStatusCancelled');
  let detail: string;
  if (goal.kind === 'improve_skill') {
    detail = localizeM5Text('m5.character.goalImprove', {
      skill: m5SkillName(goal.targetId),
      progress: goal.progress,
      target: goal.targetXP,
    });
  } else if (goal.kind === 'reach_province') {
    detail = localizeM5Text('m5.character.goalReachProvince', {
      province: localizeProvinceId(goal.targetProvinceId),
    });
  } else {
    detail = localizeM5Text('m5.character.goalReachLocation', {
      province: localizeProvinceId(goal.targetId),
      progress: goal.progress,
    });
  }
  return localizeM5Text('m5.character.goalLine', { status: statusLabel, detail });
}

export function m5ErrorMessage(error: unknown): string {
  return describeM5Error(error);
}
