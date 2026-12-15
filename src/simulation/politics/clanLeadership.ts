import { compareStableIds } from '../core/ids';
import {
  M5_CLAN_IDS,
  M5_FROZEN_M3_CLAN_INITIAL_LEADER_TEMPLATE_IDS,
  M5_M3_CLAN_IDS,
  M5_NEW_CLAN_IDS,
  type M5Clan,
} from '../core/m5Types';
import type { M3EntityRef } from '../core/types';
import { politicsParticipants } from './events';
import { selectPoliticsSuccessionHeir } from './succession';
import type {
  PoliticsActorId,
  PoliticsCompletedTeaching,
  PoliticsParentage,
} from './types';

/**
 * M5 clan leadership rule slice (DATA_SCHEMA.md section H). The engine commits
 * the returned clan records, operations and `clan_leader_changed` drafts; these
 * functions are pure and deterministic.
 */
export interface ClanLeadershipCharacter {
  readonly characterId: PoliticsActorId;
  readonly templateId: string;
  readonly status: 'living' | 'deceased';
  readonly birthMonthIndex: number;
}

export interface ClanLeadershipMembership {
  readonly clanId: string;
  readonly characterId: PoliticsActorId;
  readonly status: 'active' | 'inactive';
}

/** The validated `m5_clan` records needed to resolve fresh-world leaders. */
export interface ClanLeadershipContent {
  readonly newClans: readonly {
    readonly clanId: string;
    readonly initialLeaderTemplateId: string;
  }[];
}

export type ClanLeadershipInitMode =
  | { readonly origin: 'new' }
  | {
    readonly origin: `migrated:${string}`;
    readonly clanMemberships: readonly ClanLeadershipMembership[];
  };

export interface ClanLeadershipDeath {
  readonly characterId: PoliticsActorId;
  readonly deathEventId: string;
}

export interface ClanLeaderChangedPayload {
  readonly clanId: string;
  readonly previousLeaderId: PoliticsActorId | null;
  readonly leaderId: PoliticsActorId | null;
  readonly reason: 'succession' | 'vacancy';
}

export interface ClanLeaderChangedEventDraft {
  readonly type: 'clan_leader_changed';
  readonly budgetClass: 'clan_leadership';
  readonly participants: readonly M3EntityRef[];
  readonly causalRefs: readonly string[];
  readonly payload: ClanLeaderChangedPayload;
}

export interface ClanLeaderChangeOperation {
  readonly kind: 'set_clan_leader';
  readonly clanId: string;
  readonly previousLeaderId: PoliticsActorId | null;
  readonly leaderCharacterId: PoliticsActorId | null;
  readonly reason: 'succession' | 'vacancy';
}

export interface ResolveClanLeadershipOnDeathInput {
  readonly clans: readonly M5Clan[];
  readonly characters: readonly ClanLeadershipCharacter[];
  readonly clanMemberships: readonly ClanLeadershipMembership[];
  readonly parentage: readonly PoliticsParentage[];
  readonly completedTeachings: readonly PoliticsCompletedTeaching[];
  readonly deaths: readonly ClanLeadershipDeath[];
}

export interface ResolveClanLeadershipVacanciesInput {
  readonly clans: readonly M5Clan[];
  readonly characters: readonly ClanLeadershipCharacter[];
  readonly clanMemberships: readonly ClanLeadershipMembership[];
  /** Characters that die in the same month and are excluded from appointment. */
  readonly dyingCharacterIds?: readonly string[];
}

export interface ResolveClanLeadershipResult {
  readonly clans: readonly M5Clan[];
  readonly operations: readonly ClanLeaderChangeOperation[];
  readonly events: readonly ClanLeaderChangedEventDraft[];
}

/**
 * Fresh worlds fix the two M3 clan leaders to their frozen templates and
 * resolve each M5 clan leader from the content `initialLeaderTemplateId`.
 * Migrated worlds keep only the two frozen M3 clans and appoint the lowest
 * stable-ID living active member, or null when none exists. Initialization
 * never emits `clan_leader_changed`.
 */
export function initializeClanLeaders(
  content: ClanLeadershipContent,
  worldCharacters: readonly ClanLeadershipCharacter[],
  mode: ClanLeadershipInitMode,
): M5Clan[] {
  if (mode.origin !== 'new') {
    return [...M5_M3_CLAN_IDS]
      .sort(compareStableIds)
      .map((clanId) => {
        const livingActiveIds = worldCharacters
          .filter((character) => character.status === 'living'
            && mode.clanMemberships.some((membership) =>
              membership.clanId === clanId
              && membership.characterId === character.characterId
              && membership.status === 'active'))
          .map((character) => character.characterId)
          .sort(compareStableIds);
        return { clanId, leaderCharacterId: livingActiveIds[0] ?? null };
      });
  }

  const livingByTemplateId = new Map<string, ClanLeadershipCharacter>();
  for (const character of worldCharacters) {
    if (character.status !== 'living') continue;
    if (livingByTemplateId.has(character.templateId)) {
      throw new Error(`Fresh world has duplicate living template ${character.templateId}`);
    }
    livingByTemplateId.set(character.templateId, character);
  }

  const expectedNewClanIds = new Set<string>(M5_NEW_CLAN_IDS);
  const newClanById = new Map<string, { readonly clanId: string; readonly initialLeaderTemplateId: string }>();
  for (const record of content.newClans) {
    if (!expectedNewClanIds.has(record.clanId)) {
      throw new Error(`Unknown M5 clan content record: ${record.clanId}`);
    }
    if (newClanById.has(record.clanId)) {
      throw new Error(`Duplicate M5 clan content record: ${record.clanId}`);
    }
    newClanById.set(record.clanId, record);
  }
  for (const clanId of M5_NEW_CLAN_IDS) {
    if (!newClanById.has(clanId)) throw new Error(`Missing M5 clan content record: ${clanId}`);
  }

  const frozenLeaderTemplates = M5_FROZEN_M3_CLAN_INITIAL_LEADER_TEMPLATE_IDS as
    Readonly<Record<string, string>>;
  return [...M5_CLAN_IDS]
    .sort(compareStableIds)
    .map((clanId) => {
      const templateId = frozenLeaderTemplates[clanId]
        ?? newClanById.get(clanId)!.initialLeaderTemplateId;
      const leader = livingByTemplateId.get(templateId);
      if (leader === undefined) {
        throw new Error(`Missing living initial leader template ${templateId} for clan ${clanId}`);
      }
      return { clanId, leaderCharacterId: leader.characterId };
    });
}

/**
 * Death pass: for each clan whose leader died this month (or is already not
 * living), choose a successor among living active members of that clan who are
 * not dying in the same month using the approved M2/M3 heir ranking relative to
 * the former leader. Emits exactly one `clan_leader_changed` per changed clan,
 * sorted by clan ID. With no eligible member it emits a `vacancy` event with a
 * null leader so a later monthly pass can fill the vacancy.
 */
export function resolveClanLeadershipOnDeath(
  input: ResolveClanLeadershipOnDeathInput,
): ResolveClanLeadershipResult {
  const characterById = new Map<string, ClanLeadershipCharacter>(
    input.characters.map((character) => [String(character.characterId), character]),
  );
  const dyingIds = new Set<PoliticsActorId>(input.deaths.map((death) => death.characterId));
  const deathEventIdsByCharacterId = new Map<string, string[]>();
  for (const death of input.deaths) {
    const key = String(death.characterId);
    const ids = deathEventIdsByCharacterId.get(key) ?? [];
    if (!ids.includes(death.deathEventId)) ids.push(death.deathEventId);
    deathEventIdsByCharacterId.set(key, ids);
  }
  const activeMemberIdsByClan = new Map<string, Set<string>>();
  for (const membership of input.clanMemberships) {
    if (membership.status !== 'active') continue;
    const members = activeMemberIdsByClan.get(membership.clanId) ?? new Set<string>();
    members.add(String(membership.characterId));
    activeMemberIdsByClan.set(membership.clanId, members);
  }

  const clans = [...input.clans]
    .sort((left, right) => compareStableIds(left.clanId, right.clanId))
    .map((clan) => ({ ...clan }));
  const operations: ClanLeaderChangeOperation[] = [];
  const events: ClanLeaderChangedEventDraft[] = [];

  for (const clan of clans) {
    const previousLeaderId = clan.leaderCharacterId;
    if (previousLeaderId === null) continue;
    const previousKey = String(previousLeaderId);
    const previousCharacter = characterById.get(previousKey);
    const leaderDied = dyingIds.has(previousLeaderId) || previousCharacter?.status !== 'living';
    if (!leaderDied) continue;

    const activeMembers = activeMemberIdsByClan.get(clan.clanId) ?? new Set<string>();
    const successor = selectPoliticsSuccessionHeir({
      characters: input.characters,
      parentage: input.parentage,
      completedTeachings: input.completedTeachings,
      relativeToId: previousLeaderId,
      excludedCharacterIds: dyingIds,
      isEligible: (characterId) => activeMembers.has(String(characterId)),
    });
    const causalRefs = [...(deathEventIdsByCharacterId.get(previousKey) ?? [])].sort(compareStableIds);
    const reason = successor === null ? 'vacancy' : 'succession';
    clan.leaderCharacterId = successor;
    operations.push({
      kind: 'set_clan_leader',
      clanId: clan.clanId,
      previousLeaderId,
      leaderCharacterId: successor,
      reason,
    });
    events.push(clanLeaderChangedEvent(clan.clanId, previousLeaderId, successor, reason, causalRefs));
  }

  return { clans, operations, events };
}

/**
 * Monthly vacancy pass: while a clan has no leader and at least one living
 * active member, appoint the oldest member (lowest `birthMonthIndex`, then
 * lowest stable character ID). No event is emitted while leadership stays
 * unchanged; vacancies without eligible members stay silent.
 */
export function resolveClanLeadershipVacancies(
  input: ResolveClanLeadershipVacanciesInput,
): ResolveClanLeadershipResult {
  const dyingIds = new Set<string>(input.dyingCharacterIds ?? []);
  const activeMemberIdsByClan = new Map<string, Set<string>>();
  for (const membership of input.clanMemberships) {
    if (membership.status !== 'active') continue;
    const members = activeMemberIdsByClan.get(membership.clanId) ?? new Set<string>();
    members.add(String(membership.characterId));
    activeMemberIdsByClan.set(membership.clanId, members);
  }

  const clans = [...input.clans]
    .sort((left, right) => compareStableIds(left.clanId, right.clanId))
    .map((clan) => ({ ...clan }));
  const operations: ClanLeaderChangeOperation[] = [];
  const events: ClanLeaderChangedEventDraft[] = [];

  for (const clan of clans) {
    if (clan.leaderCharacterId !== null) continue;
    const activeMembers = activeMemberIdsByClan.get(clan.clanId) ?? new Set<string>();
    const candidates = input.characters
      .filter((character) => character.status === 'living'
        && activeMembers.has(String(character.characterId))
        && !dyingIds.has(String(character.characterId)))
      .sort((left, right) => left.birthMonthIndex - right.birthMonthIndex
        || compareStableIds(left.characterId, right.characterId));
    const nextLeader = candidates[0];
    if (nextLeader === undefined) continue;
    clan.leaderCharacterId = nextLeader.characterId;
    operations.push({
      kind: 'set_clan_leader',
      clanId: clan.clanId,
      previousLeaderId: null,
      leaderCharacterId: nextLeader.characterId,
      reason: 'vacancy',
    });
    events.push(clanLeaderChangedEvent(clan.clanId, null, nextLeader.characterId, 'vacancy', []));
  }

  return { clans, operations, events };
}

function clanLeaderChangedEvent(
  clanId: string,
  previousLeaderId: PoliticsActorId | null,
  leaderId: PoliticsActorId | null,
  reason: 'succession' | 'vacancy',
  causalRefs: readonly string[],
): ClanLeaderChangedEventDraft {
  return {
    type: 'clan_leader_changed',
    budgetClass: 'clan_leadership',
    participants: politicsParticipants(
      { kind: 'clan', id: clanId },
      ...(previousLeaderId === null ? [] : [{ kind: 'character' as const, id: previousLeaderId }]),
      ...(leaderId === null ? [] : [{ kind: 'character' as const, id: leaderId }]),
    ),
    causalRefs: [...causalRefs],
    payload: { clanId, previousLeaderId, leaderId, reason },
  };
}
