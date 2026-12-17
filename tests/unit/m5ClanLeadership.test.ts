import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { compareStableIds, formatSequenceId } from '../../src/simulation/core/ids';
import { actorIdSchema } from '../../src/simulation/core/types';
import {
  M5_EVENT_FORMAT_VERSION,
  m5EmittedEventSchema,
  type M5Clan,
} from '../../src/simulation/core/m5Types';
import {
  initializeClanLeaders,
  resolveClanLeadershipOnDeath,
  resolveClanLeadershipVacancies,
  type ClanLeadershipCharacter,
  type ClanLeadershipContent,
  type ClanLeadershipDeath,
  type ClanLeadershipMembership,
  type ClanLeaderChangedEventDraft,
  type ResolveClanLeadershipOnDeathInput,
  type ResolveClanLeadershipResult,
  type ResolveClanLeadershipVacanciesInput,
} from '../../src/simulation/politics/clanLeadership';
import { selectPoliticsSuccessionHeir } from '../../src/simulation/politics/succession';
import type {
  PoliticsActorId,
  PoliticsCompletedTeaching,
  PoliticsParentage,
} from '../../src/simulation/politics/types';

const M3_CLAN_1 = 'shinobi-m3:clan-s1-s3';
const M3_CLAN_2 = 'shinobi-m3:clan-s4-s6';
const M5_CLAN_1 = 'shinobi-m5:clan-1';
const M5_CLAN_2 = 'shinobi-m5:clan-2';
const ALL_CLAN_IDS = [M3_CLAN_1, M3_CLAN_2, M5_CLAN_1, M5_CLAN_2] as const;
const HOLDER_S1_TEMPLATE = 'shinobi-m3:character-holder-s1';
const HOLDER_S4_TEMPLATE = 'shinobi-m3:character-holder-s4';
const M5_LEADER_1_TEMPLATE = 'shinobi-m5:character-30';
const M5_LEADER_2_TEMPLATE = 'shinobi-m5:character-05';

function actor(id: string): PoliticsActorId {
  return actorIdSchema.parse(id);
}

function makeCharacter(
  id: string,
  options: {
    status?: 'living' | 'deceased';
    birthMonthIndex?: number;
    templateId?: string;
  } = {},
): ClanLeadershipCharacter {
  return {
    characterId: actor(id),
    templateId: options.templateId ?? `shinobi-m5:template-${id.replace(/[^a-z0-9]/gi, '-').toLowerCase()}`,
    status: options.status ?? 'living',
    birthMonthIndex: options.birthMonthIndex ?? 0,
  };
}

function membership(
  clanId: string,
  characterId: string,
  status: 'active' | 'inactive' = 'active',
): ClanLeadershipMembership {
  return { clanId, characterId: actor(characterId), status };
}

function makeParentage(
  childId: string,
  biologicalParentIds: readonly string[],
  socialParentIds: readonly string[] = [],
): PoliticsParentage {
  return {
    childId: actor(childId),
    biologicalParentIds: biologicalParentIds.map(actor),
    socialParentIds: socialParentIds.map(actor),
    establishedMonthIndex: 0,
  };
}

function makeCompletedTeaching(
  teacherId: string,
  learnerId: string,
  index = 0,
): PoliticsCompletedTeaching {
  return {
    teacherId: actor(teacherId),
    learnerId: actor(learnerId),
    eventId: formatSequenceId('evt', index + 1),
    completedMonthIndex: 0,
  };
}

function makeContent(
  leader1TemplateId = M5_LEADER_1_TEMPLATE,
  leader2TemplateId = M5_LEADER_2_TEMPLATE,
): ClanLeadershipContent {
  return {
    newClans: [
      { clanId: M5_CLAN_1, initialLeaderTemplateId: leader1TemplateId },
      { clanId: M5_CLAN_2, initialLeaderTemplateId: leader2TemplateId },
    ],
  };
}

function asM5Event(draft: ClanLeaderChangedEventDraft, sequence = 1, monthIndex = 12) {
  return m5EmittedEventSchema.parse({
    eventFormatVersion: M5_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', sequence),
    monthIndex,
    sequence,
    participants: draft.participants,
    causalRefs: draft.causalRefs,
    visibility: 'objective',
    budgetClass: draft.budgetClass,
    commandExecutionId: 'cmd_00000001',
    type: draft.type,
    payload: draft.payload,
  });
}

function deathEvent(characterId: string, eventId: string): ClanLeadershipDeath {
  return { characterId: actor(characterId), deathEventId: eventId };
}

describe('M5 clan leadership initialization', () => {
  it('initializes fresh-world clans with frozen M3 leaders and content-resolved M5 leaders', () => {
    const characters = [
      makeCharacter('character_holders1', { templateId: HOLDER_S1_TEMPLATE, birthMonthIndex: -264 }),
      makeCharacter('character_holders4', { templateId: HOLDER_S4_TEMPLATE, birthMonthIndex: -264 }),
      makeCharacter('character_m530', { templateId: M5_LEADER_1_TEMPLATE }),
      makeCharacter('character_m505', { templateId: M5_LEADER_2_TEMPLATE }),
      makeCharacter('character_unrelated', { templateId: 'shinobi-m5:character-01' }),
    ];

    expect(initializeClanLeaders(makeContent(), characters, { origin: 'new' })).toEqual([
      { clanId: M3_CLAN_1, leaderCharacterId: 'character_holders1' },
      { clanId: M3_CLAN_2, leaderCharacterId: 'character_holders4' },
      { clanId: M5_CLAN_1, leaderCharacterId: 'character_m530' },
      { clanId: M5_CLAN_2, leaderCharacterId: 'character_m505' },
    ]);
  });

  it('resolves fresh leaders deterministically regardless of character order', () => {
    const characters = [
      makeCharacter('character_holders1', { templateId: HOLDER_S1_TEMPLATE }),
      makeCharacter('character_holders4', { templateId: HOLDER_S4_TEMPLATE }),
      makeCharacter('character_m530', { templateId: M5_LEADER_1_TEMPLATE }),
      makeCharacter('character_m505', { templateId: M5_LEADER_2_TEMPLATE }),
    ];
    const content = makeContent('shinobi-m5:character-30', 'shinobi-m5:character-05');

    const forward = initializeClanLeaders(content, characters, { origin: 'new' });
    const reversed = initializeClanLeaders(content, [...characters].reverse(), { origin: 'new' });
    expect(reversed).toEqual(forward);
    expect(reversed).toEqual(initializeClanLeaders(content, characters, { origin: 'new' }));
  });

  it('rejects fresh content that omits or duplicates a frozen new clan', () => {
    const characters = [
      makeCharacter('character_holders1', { templateId: HOLDER_S1_TEMPLATE }),
      makeCharacter('character_holders4', { templateId: HOLDER_S4_TEMPLATE }),
      makeCharacter('character_m530', { templateId: M5_LEADER_1_TEMPLATE }),
      makeCharacter('character_m505', { templateId: M5_LEADER_2_TEMPLATE }),
    ];

    expect(() => initializeClanLeaders({
      newClans: [{ clanId: M5_CLAN_1, initialLeaderTemplateId: M5_LEADER_1_TEMPLATE }],
    }, characters, { origin: 'new' })).toThrow();

    expect(() => initializeClanLeaders({
      newClans: [
        { clanId: M5_CLAN_1, initialLeaderTemplateId: M5_LEADER_1_TEMPLATE },
        { clanId: M5_CLAN_1, initialLeaderTemplateId: M5_LEADER_2_TEMPLATE },
      ],
    }, characters, { origin: 'new' })).toThrow();

    expect(() => initializeClanLeaders({
      newClans: [
        { clanId: M5_CLAN_1, initialLeaderTemplateId: M5_LEADER_1_TEMPLATE },
        { clanId: 'shinobi-m5:clan-unknown', initialLeaderTemplateId: M5_LEADER_2_TEMPLATE },
      ],
    }, characters, { origin: 'new' })).toThrow();
  });

  it('rejects a fresh leader template that does not resolve to a living world character', () => {
    const characters = [
      makeCharacter('character_holders1', { templateId: HOLDER_S1_TEMPLATE }),
      makeCharacter('character_holders4', { templateId: HOLDER_S4_TEMPLATE }),
      makeCharacter('character_m530', { templateId: M5_LEADER_1_TEMPLATE, status: 'deceased' }),
    ];

    expect(() => initializeClanLeaders(makeContent(), characters, { origin: 'new' })).toThrow();
  });

  it('initializes migrated worlds with only the two M3 clans and lowest-stable-ID living active members', () => {
    const characters = [
      makeCharacter('character_bactive', { birthMonthIndex: -100 }),
      makeCharacter('character_aactive', { birthMonthIndex: 0 }),
      makeCharacter('character_cdeceased', { status: 'deceased' }),
      makeCharacter('character_dinactive'),
    ];
    const clanMemberships = [
      membership(M3_CLAN_1, 'character_bactive', 'active'),
      membership(M3_CLAN_1, 'character_aactive', 'active'),
      membership(M3_CLAN_1, 'character_cdeceased', 'active'),
      membership(M3_CLAN_1, 'character_dinactive', 'inactive'),
      membership(M3_CLAN_2, 'character_dinactive', 'inactive'),
      membership(M3_CLAN_2, 'character_cdeceased', 'active'),
    ];

    const result = initializeClanLeaders(makeContent(), characters, {
      origin: 'migrated:abc123',
      clanMemberships,
    });

    expect(result).toEqual([
      { clanId: M3_CLAN_1, leaderCharacterId: 'character_aactive' },
      { clanId: M3_CLAN_2, leaderCharacterId: null },
    ]);
    expect(result).toEqual(initializeClanLeaders(makeContent(), [...characters].reverse(), {
      origin: 'migrated:abc123',
      clanMemberships: [...clanMemberships].reverse(),
    }));
  });

  it('returns null migrated leaders when a clan has no living active member', () => {
    const characters = [
      makeCharacter('character_deceased', { status: 'deceased' }),
      makeCharacter('character_inactive'),
    ];
    const result = initializeClanLeaders(makeContent(), characters, {
      origin: 'migrated:abc123',
      clanMemberships: [
        membership(M3_CLAN_1, 'character_deceased', 'active'),
        membership(M3_CLAN_1, 'character_inactive', 'inactive'),
        membership(M3_CLAN_2, 'character_inactive', 'active'),
        membership(M3_CLAN_1, 'character_unknown', 'active'),
      ],
    });
    expect(result).toEqual([
      { clanId: M3_CLAN_1, leaderCharacterId: null },
      { clanId: M3_CLAN_2, leaderCharacterId: 'character_inactive' },
    ]);
  });
});

describe('M5 clan leadership on death', () => {
  const leaderId = actor('character_leader');
  const baseCharacters = [
    makeCharacter(leaderId, { status: 'deceased', birthMonthIndex: -240 }),
    makeCharacter('character_childlate', { birthMonthIndex: -60 }),
    makeCharacter('character_childearly', { birthMonthIndex: -80 }),
    makeCharacter('character_grandchild', { birthMonthIndex: -100 }),
    makeCharacter('character_blood', { birthMonthIndex: -300 }),
    makeCharacter('character_social', { birthMonthIndex: -120 }),
    makeCharacter('character_disciple', { birthMonthIndex: -130 }),
    makeCharacter('character_outsider', { birthMonthIndex: -400 }),
  ];
  const baseParentage = [
    makeParentage('character_childlate', [leaderId]),
    makeParentage('character_childearly', [leaderId]),
    makeParentage('character_grandchild', ['character_childlate']),
    makeParentage(leaderId, ['character_blood']),
    makeParentage('character_social', [], [leaderId]),
  ];
  const baseTeachings = [makeCompletedTeaching(leaderId, 'character_disciple')];
  const baseMemberships = baseCharacters.map((character) => membership(M3_CLAN_1, character.characterId));

  function deathInput(
    overrides: Partial<ResolveClanLeadershipOnDeathInput> = {},
  ): ResolveClanLeadershipOnDeathInput {
    return {
      clans: [{ clanId: M3_CLAN_1, leaderCharacterId: leaderId }],
      characters: baseCharacters,
      clanMemberships: baseMemberships,
      parentage: baseParentage,
      completedTeachings: baseTeachings,
      deaths: [deathEvent(leaderId, formatSequenceId('evt', 9))],
      ...overrides,
    };
  }

  it('ranks biological descendants, other blood relatives, social heirs then disciples with distance, age and ID tie-breaks', () => {
    const run = (keptIds: readonly string[]) => resolveClanLeadershipOnDeath(deathInput({
      characters: baseCharacters.filter((character) => keptIds.includes(character.characterId)),
      clanMemberships: baseMemberships.filter((record) => keptIds.includes(record.characterId)),
    }));

    const allIds = baseCharacters.map((character) => character.characterId);
    const without = (...removed: string[]) => allIds.filter((id) => !removed.includes(id));

    // Same tier and distance: the older child wins even though the stable ID is larger.
    const descendant = run(allIds);
    expect(descendant.events).toHaveLength(1);
    expect(descendant.events[0]!.payload).toEqual({
      clanId: M3_CLAN_1,
      previousLeaderId: leaderId,
      leaderId: 'character_childearly',
      reason: 'succession',
    });
    expect(descendant.events[0]!.causalRefs).toEqual([formatSequenceId('evt', 9)]);

    // Shorter distance wins over age within the descendant tier.
    expect(run(without('character_childearly')).events[0]!.payload.leaderId).toBe('character_childlate');

    // A more distant descendant still beats a closer blood relative.
    expect(run(without('character_childearly', 'character_childlate')).events[0]!.payload.leaderId)
      .toBe('character_grandchild');

    // Blood relative beats social child and disciple.
    expect(run(without('character_childearly', 'character_childlate', 'character_grandchild'))
      .events[0]!.payload.leaderId).toBe('character_blood');

    // Social child beats disciple.
    expect(run(without('character_childearly', 'character_childlate', 'character_grandchild', 'character_blood'))
      .events[0]!.payload.leaderId).toBe('character_social');

    // Disciple is the last ranked tier.
    expect(run(without('character_childearly', 'character_childlate', 'character_grandchild',
      'character_blood', 'character_social')).events[0]!.payload.leaderId).toBe('character_disciple');
  });

  it('breaks equal tier, distance and birth-month ties by lowest stable character ID', () => {
    const characters = [
      makeCharacter(leaderId, { status: 'deceased', birthMonthIndex: -200 }),
      makeCharacter('character_tieb', { birthMonthIndex: -80 }),
      makeCharacter('character_tiea', { birthMonthIndex: -80 }),
    ];
    const result = resolveClanLeadershipOnDeath({
      clans: [{ clanId: M3_CLAN_1, leaderCharacterId: leaderId }],
      characters,
      clanMemberships: characters.map((character) => membership(M3_CLAN_1, character.characterId)),
      parentage: [
        makeParentage('character_tieb', [leaderId]),
        makeParentage('character_tiea', [leaderId]),
      ],
      completedTeachings: [],
      deaths: [deathEvent(leaderId, formatSequenceId('evt', 1))],
    });
    expect(result.events[0]!.payload.leaderId).toBe('character_tiea');
  });

  it('only considers living active members of the same clan', () => {
    const result = resolveClanLeadershipOnDeath({
      clans: [{ clanId: M3_CLAN_1, leaderCharacterId: leaderId }],
      characters: baseCharacters,
      clanMemberships: [
        membership(M3_CLAN_1, leaderId, 'active'),
        // Top-ranked child is in another clan only.
        membership(M3_CLAN_2, 'character_childearly', 'active'),
        // Next child has an inactive membership in the dying leader's clan.
        membership(M3_CLAN_1, 'character_childlate', 'inactive'),
        // Child in the same clan and active is eligible.
        membership(M3_CLAN_1, 'character_grandchild', 'active'),
        membership(M3_CLAN_1, 'character_blood', 'active'),
        membership(M3_CLAN_1, 'character_social', 'active'),
        membership(M3_CLAN_1, 'character_disciple', 'active'),
        membership(M3_CLAN_1, 'character_outsider', 'active'),
      ],
      parentage: baseParentage,
      completedTeachings: baseTeachings,
      deaths: [deathEvent(leaderId, formatSequenceId('evt', 2))],
    });
    expect(result.events[0]!.payload.leaderId).toBe('character_grandchild');
  });

  it('never elects a character who dies in the same month', () => {
    const deaths = [
      deathEvent(leaderId, formatSequenceId('evt', 3)),
      // The top-ranked child is still marked living here but dies in this pass.
      deathEvent('character_childearly', formatSequenceId('evt', 4)),
      deathEvent('character_childlate', formatSequenceId('evt', 5)),
    ];
    const result = resolveClanLeadershipOnDeath(deathInput({ deaths }));
    expect(result.events[0]!.payload.leaderId).toBe('character_grandchild');
    expect(result.events[0]!.causalRefs).toEqual([formatSequenceId('evt', 3)]);

    const onlyDyingHeir = resolveClanLeadershipOnDeath(deathInput({
      characters: [
        makeCharacter(leaderId, { status: 'living', birthMonthIndex: -240 }),
        makeCharacter('character_childearly', { birthMonthIndex: -80 }),
      ],
      clanMemberships: [
        membership(M3_CLAN_1, leaderId),
        membership(M3_CLAN_1, 'character_childearly'),
      ],
      parentage: [makeParentage('character_childearly', [leaderId])],
      completedTeachings: [],
      deaths: [
        deathEvent(leaderId, formatSequenceId('evt', 6)),
        deathEvent('character_childearly', formatSequenceId('evt', 7)),
      ],
    }));
    expect(onlyDyingHeir.events[0]!.payload).toEqual({
      clanId: M3_CLAN_1,
      previousLeaderId: leaderId,
      leaderId: null,
      reason: 'vacancy',
    });
    expect(onlyDyingHeir.events[0]!.participants).toEqual([
      { kind: 'character', id: leaderId },
      { kind: 'clan', id: M3_CLAN_1 },
    ]);
    expect(onlyDyingHeir.clans).toEqual([{ clanId: M3_CLAN_1, leaderCharacterId: null }]);
  });

  it('emits one sorted event per changed clan for simultaneous leader deaths and validates against the frozen schema', () => {
    const result = resolveClanLeadershipOnDeath({
      clans: [
        { clanId: M3_CLAN_2, leaderCharacterId: actor('character_leaderb') },
        { clanId: M3_CLAN_1, leaderCharacterId: actor('character_leadera') },
      ],
      characters: [
        makeCharacter('character_leadera', { status: 'deceased', birthMonthIndex: -200 }),
        makeCharacter('character_leaderb', { status: 'deceased', birthMonthIndex: -200 }),
        makeCharacter('character_heirb', { birthMonthIndex: -50 }),
        makeCharacter('character_heira', { birthMonthIndex: -50 }),
      ],
      clanMemberships: [
        membership(M3_CLAN_1, 'character_leadera'),
        membership(M3_CLAN_1, 'character_heira'),
        membership(M3_CLAN_2, 'character_leaderb'),
        membership(M3_CLAN_2, 'character_heirb'),
      ],
      parentage: [
        makeParentage('character_heira', ['character_leadera']),
        makeParentage('character_heirb', ['character_leaderb']),
      ],
      completedTeachings: [],
      deaths: [
        deathEvent('character_leaderb', formatSequenceId('evt', 12)),
        deathEvent('character_leadera', formatSequenceId('evt', 11)),
      ],
    });

    expect(result.clans).toEqual([
      { clanId: M3_CLAN_1, leaderCharacterId: 'character_heira' },
      { clanId: M3_CLAN_2, leaderCharacterId: 'character_heirb' },
    ]);
    expect(result.operations).toEqual([
      {
        kind: 'set_clan_leader',
        clanId: M3_CLAN_1,
        previousLeaderId: 'character_leadera',
        leaderCharacterId: 'character_heira',
        reason: 'succession',
      },
      {
        kind: 'set_clan_leader',
        clanId: M3_CLAN_2,
        previousLeaderId: 'character_leaderb',
        leaderCharacterId: 'character_heirb',
        reason: 'succession',
      },
    ]);
    expect(result.events.map((event) => event.payload.clanId)).toEqual([M3_CLAN_1, M3_CLAN_2]);
    expect(result.events.map((event) => event.causalRefs)).toEqual([
      [formatSequenceId('evt', 11)],
      [formatSequenceId('evt', 12)],
    ]);
    expect(result.events[0]).toEqual({
      type: 'clan_leader_changed',
      budgetClass: 'clan_leadership',
      participants: [
        { kind: 'character', id: 'character_heira' },
        { kind: 'character', id: 'character_leadera' },
        { kind: 'clan', id: M3_CLAN_1 },
      ],
      causalRefs: [formatSequenceId('evt', 11)],
      payload: {
        clanId: M3_CLAN_1,
        previousLeaderId: 'character_leadera',
        leaderId: 'character_heira',
        reason: 'succession',
      },
    });
    result.events.forEach((draft, index) => {
      expect(() => asM5Event(draft, index + 1)).not.toThrow();
    });
  });

  it('emits no event or operation when the leader is not dying and another member dies', () => {
    const clans: readonly M5Clan[] = [
      { clanId: M3_CLAN_1, leaderCharacterId: leaderId },
      { clanId: M3_CLAN_2, leaderCharacterId: actor('character_otherleader') },
    ];
    const result = resolveClanLeadershipOnDeath({
      clans,
      characters: [
        makeCharacter(leaderId, { birthMonthIndex: -200 }),
        makeCharacter('character_otherleader', { birthMonthIndex: -200 }),
        makeCharacter('character_deadmember', { status: 'deceased', birthMonthIndex: -50 }),
      ],
      clanMemberships: [
        membership(M3_CLAN_1, leaderId),
        membership(M3_CLAN_1, 'character_deadmember'),
        membership(M3_CLAN_2, 'character_otherleader'),
      ],
      parentage: [],
      completedTeachings: [],
      deaths: [deathEvent('character_deadmember', formatSequenceId('evt', 20))],
    });
    expect(result.events).toEqual([]);
    expect(result.operations).toEqual([]);
    expect(result.clans).toEqual([
      { clanId: M3_CLAN_1, leaderCharacterId: leaderId },
      { clanId: M3_CLAN_2, leaderCharacterId: actor('character_otherleader') },
    ]);
  });

  it('leaves already-vacant clans for the monthly vacancy pass', () => {
    const result = resolveClanLeadershipOnDeath({
      clans: [
        { clanId: M3_CLAN_1, leaderCharacterId: null },
        { clanId: M3_CLAN_2, leaderCharacterId: leaderId },
      ],
      characters: [makeCharacter(leaderId), makeCharacter('character_member')],
      clanMemberships: [membership(M3_CLAN_1, 'character_member'), membership(M3_CLAN_2, leaderId)],
      parentage: [],
      completedTeachings: [],
      deaths: [deathEvent('character_member', formatSequenceId('evt', 21))],
    });
    expect(result.events).toEqual([]);
    expect(result.operations).toEqual([]);
    expect(result.clans).toEqual([
      { clanId: M3_CLAN_1, leaderCharacterId: null },
      { clanId: M3_CLAN_2, leaderCharacterId: leaderId },
    ]);
  });

  it('does not repeat a leadership change when the updated clans are resolved again', () => {
    const first = resolveClanLeadershipOnDeath(deathInput());
    const second = resolveClanLeadershipOnDeath(deathInput({ clans: first.clans }));
    expect(first.events).toHaveLength(1);
    expect(second.events).toEqual([]);
    expect(second.operations).toEqual([]);
    expect(second.clans).toEqual(first.clans);
  });

  it('emits a vacancy event with causal ref when the leader dies with no eligible heir', () => {
    const result = resolveClanLeadershipOnDeath({
      clans: [{ clanId: M3_CLAN_1, leaderCharacterId: leaderId }],
      characters: [
        makeCharacter(leaderId, { status: 'deceased', birthMonthIndex: -200 }),
        makeCharacter('character_unrelated', { birthMonthIndex: -100 }),
      ],
      clanMemberships: [
        membership(M3_CLAN_1, leaderId),
        membership(M3_CLAN_1, 'character_unrelated'),
      ],
      parentage: [],
      completedTeachings: [],
      deaths: [deathEvent(leaderId, formatSequenceId('evt', 22))],
    });
    expect(result.clans).toEqual([{ clanId: M3_CLAN_1, leaderCharacterId: null }]);
    expect(result.events).toEqual([
      {
        type: 'clan_leader_changed',
        budgetClass: 'clan_leadership',
        participants: [
          { kind: 'character', id: leaderId },
          { kind: 'clan', id: M3_CLAN_1 },
        ],
        causalRefs: [formatSequenceId('evt', 22)],
        payload: {
          clanId: M3_CLAN_1,
          previousLeaderId: leaderId,
          leaderId: null,
          reason: 'vacancy',
        },
      },
    ]);
    expect(result.operations).toEqual([
      {
        kind: 'set_clan_leader',
        clanId: M3_CLAN_1,
        previousLeaderId: leaderId,
        leaderCharacterId: null,
        reason: 'vacancy',
      },
    ]);
    expect(() => asM5Event(result.events[0]!, 3)).not.toThrow();
  });

  it('vacuates with no living members and further vacancy passes emit nothing', () => {
    const result = resolveClanLeadershipOnDeath({
      clans: [{ clanId: M3_CLAN_1, leaderCharacterId: leaderId }],
      characters: [makeCharacter(leaderId, { status: 'deceased' })],
      clanMemberships: [membership(M3_CLAN_1, leaderId)],
      parentage: [],
      completedTeachings: [],
      deaths: [deathEvent(leaderId, formatSequenceId('evt', 23))],
    });
    expect(result.events).toHaveLength(1);
    expect(result.events[0]!.payload).toEqual({
      clanId: M3_CLAN_1,
      previousLeaderId: leaderId,
      leaderId: null,
      reason: 'vacancy',
    });

    const nextPass = resolveClanLeadershipVacancies({
      clans: result.clans,
      characters: [makeCharacter(leaderId, { status: 'deceased' })],
      clanMemberships: [membership(M3_CLAN_1, leaderId)],
    });
    expect(nextPass.events).toEqual([]);
    expect(nextPass.operations).toEqual([]);
    expect(nextPass.clans).toEqual([{ clanId: M3_CLAN_1, leaderCharacterId: null }]);
  });
});

describe('M5 clan leadership vacancy pass', () => {
  it('appoints the oldest living active member with lowest stable ID tie-break and one event per filled clan', () => {
    const characters = [
      makeCharacter('character_mold', { birthMonthIndex: -200 }),
      makeCharacter('character_nold', { birthMonthIndex: -200 }),
      makeCharacter('character_young', { birthMonthIndex: -50 }),
      makeCharacter('character_deceasedold', { status: 'deceased', birthMonthIndex: -500 }),
      makeCharacter('character_inactiveold', { birthMonthIndex: -600 }),
      makeCharacter('character_otherclanold', { birthMonthIndex: -700 }),
      makeCharacter('character_clanb', { birthMonthIndex: -10 }),
    ];
    const result = resolveClanLeadershipVacancies({
      clans: [
        { clanId: M3_CLAN_2, leaderCharacterId: null },
        { clanId: M3_CLAN_1, leaderCharacterId: null },
        { clanId: M5_CLAN_1, leaderCharacterId: actor('character_nold') },
      ],
      characters,
      clanMemberships: [
        membership(M3_CLAN_1, 'character_mold', 'active'),
        membership(M3_CLAN_1, 'character_nold', 'active'),
        membership(M3_CLAN_1, 'character_young', 'active'),
        membership(M3_CLAN_1, 'character_deceasedold', 'active'),
        membership(M3_CLAN_1, 'character_inactiveold', 'inactive'),
        membership(M3_CLAN_1, 'character_otherclanold', 'inactive'),
        membership(M5_CLAN_1, 'character_otherclanold', 'active'),
        membership(M3_CLAN_2, 'character_clanb', 'active'),
        membership(M3_CLAN_1, 'character_unknown', 'active'),
      ],
    });

    expect(result.clans).toEqual([
      { clanId: M3_CLAN_1, leaderCharacterId: 'character_mold' },
      { clanId: M3_CLAN_2, leaderCharacterId: 'character_clanb' },
      { clanId: M5_CLAN_1, leaderCharacterId: 'character_nold' },
    ]);
    expect(result.operations).toEqual([
      {
        kind: 'set_clan_leader',
        clanId: M3_CLAN_1,
        previousLeaderId: null,
        leaderCharacterId: 'character_mold',
        reason: 'vacancy',
      },
      {
        kind: 'set_clan_leader',
        clanId: M3_CLAN_2,
        previousLeaderId: null,
        leaderCharacterId: 'character_clanb',
        reason: 'vacancy',
      },
    ]);
    expect(result.events).toEqual([
      {
        type: 'clan_leader_changed',
        budgetClass: 'clan_leadership',
        participants: [
          { kind: 'character', id: 'character_mold' },
          { kind: 'clan', id: M3_CLAN_1 },
        ],
        causalRefs: [],
        payload: {
          clanId: M3_CLAN_1,
          previousLeaderId: null,
          leaderId: 'character_mold',
          reason: 'vacancy',
        },
      },
      {
        type: 'clan_leader_changed',
        budgetClass: 'clan_leadership',
        participants: [
          { kind: 'character', id: 'character_clanb' },
          { kind: 'clan', id: M3_CLAN_2 },
        ],
        causalRefs: [],
        payload: {
          clanId: M3_CLAN_2,
          previousLeaderId: null,
          leaderId: 'character_clanb',
          reason: 'vacancy',
        },
      },
    ]);
    result.events.forEach((draft, index) => {
      expect(() => asM5Event(draft, index + 30)).not.toThrow();
    });
  });

  it('emits nothing while a clan stays vacant with no living active members and skips dying members', () => {
    const characters = [
      makeCharacter('character_deadmember', { status: 'deceased' }),
      makeCharacter('character_inactivemember'),
      makeCharacter('character_dyingmember'),
    ];
    const result = resolveClanLeadershipVacancies({
      clans: [{ clanId: M3_CLAN_1, leaderCharacterId: null }],
      characters,
      clanMemberships: [
        membership(M3_CLAN_1, 'character_deadmember', 'active'),
        membership(M3_CLAN_1, 'character_inactivemember', 'inactive'),
        membership(M3_CLAN_1, 'character_dyingmember', 'active'),
      ],
      dyingCharacterIds: ['character_dyingmember'],
    });
    expect(result.events).toEqual([]);
    expect(result.operations).toEqual([]);
    expect(result.clans).toEqual([{ clanId: M3_CLAN_1, leaderCharacterId: null }]);

    const nextPass = resolveClanLeadershipVacancies({
      clans: result.clans,
      characters,
      clanMemberships: [
        membership(M3_CLAN_1, 'character_deadmember', 'active'),
        membership(M3_CLAN_1, 'character_inactivemember', 'inactive'),
        membership(M3_CLAN_1, 'character_dyingmember', 'active'),
      ],
    });
    expect(nextPass.events).toHaveLength(1);
    expect(nextPass.events[0]!.payload).toEqual({
      clanId: M3_CLAN_1,
      previousLeaderId: null,
      leaderId: 'character_dyingmember',
      reason: 'vacancy',
    });
  });

  it('never repeats an event while leadership is unchanged', () => {
    const characters = [
      makeCharacter('character_membera', { birthMonthIndex: -100 }),
      makeCharacter('character_memberb', { birthMonthIndex: -50 }),
    ];
    const memberships = [
      membership(M3_CLAN_1, 'character_membera'),
      membership(M3_CLAN_1, 'character_memberb'),
      membership(M3_CLAN_2, 'character_memberb'),
    ];
    const first = resolveClanLeadershipVacancies({
      clans: [
        { clanId: M3_CLAN_1, leaderCharacterId: null },
        { clanId: M3_CLAN_2, leaderCharacterId: actor('character_memberb') },
      ],
      characters,
      clanMemberships: memberships,
    });
    expect(first.events).toHaveLength(1);

    const second = resolveClanLeadershipVacancies({
      clans: first.clans,
      characters,
      clanMemberships: memberships,
    });
    expect(second.events).toEqual([]);
    expect(second.operations).toEqual([]);
    expect(second.clans).toEqual(first.clans);
  });

  it('fills all four fresh-world clans in one pass within the clan_leadership class cap', () => {
    const characters = ALL_CLAN_IDS.map((_, index) => makeCharacter(`character_clan${index}`, { birthMonthIndex: -100 }));
    const clans: M5Clan[] = ALL_CLAN_IDS.map((clanId) => ({ clanId, leaderCharacterId: null }));
    const result = resolveClanLeadershipVacancies({
      clans,
      characters,
      clanMemberships: ALL_CLAN_IDS.map((clanId, index) => membership(clanId, `character_clan${index}`)),
    });
    expect(result.events).toHaveLength(4);
    expect(result.events.map((event) => event.payload.clanId)).toEqual([...ALL_CLAN_IDS]);
    expect(result.events.every((event) => event.budgetClass === 'clan_leadership')).toBe(true);
    result.events.forEach((draft, index) => {
      expect(() => asM5Event(draft, index + 50)).not.toThrow();
    });
  });
});

interface RawScenario {
  readonly rawCharacters: readonly {
    readonly slot: number;
    readonly status: 'living' | 'deceased';
    readonly birthMonthIndex: number;
  }[];
  readonly rawMemberships: readonly {
    readonly clanIndex: number;
    readonly slot: number;
    readonly active: boolean;
  }[];
  readonly clanIndexes: readonly number[];
  readonly rawDeaths: readonly number[];
  readonly rawParentage: readonly (readonly [number, number])[];
  readonly rawTeachings: readonly (readonly [number, number])[];
  readonly rawLeaders: readonly {
    readonly clanIndex: number;
    readonly slot: number;
    readonly none: boolean;
  }[];
}

interface NormalizedScenario {
  readonly characters: readonly ClanLeadershipCharacter[];
  readonly clanMemberships: readonly ClanLeadershipMembership[];
  readonly clans: readonly M5Clan[];
  readonly parentage: readonly PoliticsParentage[];
  readonly completedTeachings: readonly PoliticsCompletedTeaching[];
  readonly deaths: readonly ClanLeadershipDeath[];
  readonly dyingCharacterIds: readonly string[];
}

function characterIdForSlot(slot: number): PoliticsActorId {
  return actor(`character_prop${slot}`);
}

function normalizeScenario(raw: RawScenario): NormalizedScenario {
  const seenSlots = new Set<number>();
  const characters: ClanLeadershipCharacter[] = [];
  for (const entry of raw.rawCharacters) {
    if (seenSlots.has(entry.slot)) continue;
    seenSlots.add(entry.slot);
    characters.push({
      characterId: characterIdForSlot(entry.slot),
      templateId: `shinobi-m5:character-${String(entry.slot + 1).padStart(2, '0')}`,
      status: entry.status,
      birthMonthIndex: entry.birthMonthIndex,
    });
  }
  characters.sort((left, right) => compareStableIds(left.characterId, right.characterId));
  const characterById = new Map(characters.map((character) => [String(character.characterId), character]));

  const clanIds = [...new Set(raw.clanIndexes)].sort((left, right) => left - right)
    .map((index) => ALL_CLAN_IDS[index]!);
  const activeClanByCharacter = new Map<string, string>();
  const seenMembershipKeys = new Set<string>();
  const clanMemberships: ClanLeadershipMembership[] = [];
  for (const entry of raw.rawMemberships) {
    const clanId = ALL_CLAN_IDS[entry.clanIndex]!;
    const characterId = characterIdForSlot(entry.slot);
    if (!characterById.has(String(characterId))) continue;
    const key = `${clanId}\u0000${characterId}`;
    if (seenMembershipKeys.has(key)) continue;
    seenMembershipKeys.add(key);
    let status: 'active' | 'inactive' = entry.active ? 'active' : 'inactive';
    if (status === 'active') {
      if (activeClanByCharacter.has(characterId)) status = 'inactive';
      else activeClanByCharacter.set(characterId, clanId);
    }
    clanMemberships.push({ clanId, characterId, status });
  }

  const activeLivingByClan = new Map<string, PoliticsActorId[]>();
  for (const record of clanMemberships) {
    if (record.status !== 'active') continue;
    if (characterById.get(record.characterId)?.status !== 'living') continue;
    const members = activeLivingByClan.get(record.clanId) ?? [];
    members.push(record.characterId);
    members.sort(compareStableIds);
    activeLivingByClan.set(record.clanId, members);
  }
  const clans: M5Clan[] = clanIds.map((clanId, position) => {
    const candidates = activeLivingByClan.get(clanId) ?? [];
    if (candidates.length === 0) return { clanId, leaderCharacterId: null };
    const directive = raw.rawLeaders[position];
    if (directive === undefined || directive.none) return { clanId, leaderCharacterId: null };
    const selected = candidates[directive.slot % candidates.length]!;
    return { clanId, leaderCharacterId: selected };
  });

  const deathSlots = [...new Set(raw.rawDeaths)]
    .filter((slot) => characterById.has(String(characterIdForSlot(slot))))
    .sort((left, right) => left - right);
  const deaths = deathSlots.map((slot, index) => ({
    characterId: characterIdForSlot(slot),
    deathEventId: formatSequenceId('evt', index + 1),
  }));

  const parentPairs = new Map<string, Set<PoliticsActorId>>();
  for (const [parentSlot, childSlot] of raw.rawParentage) {
    if (parentSlot === childSlot) continue;
    const parentId = characterIdForSlot(parentSlot);
    const childId = characterIdForSlot(childSlot);
    if (!characterById.has(String(parentId)) || !characterById.has(String(childId))) continue;
    const key = String(childId);
    const parents = parentPairs.get(key) ?? new Set<PoliticsActorId>();
    parents.add(parentId);
    parentPairs.set(key, parents);
  }
  const parentage: PoliticsParentage[] = [...parentPairs.entries()]
    .sort(([left], [right]) => compareStableIds(left, right))
    .map(([childId, parents]) => ({
      childId: actor(childId),
      biologicalParentIds: [...parents].sort(compareStableIds),
      socialParentIds: [],
      establishedMonthIndex: 0,
    }));

  const seenTeachings = new Set<string>();
  const completedTeachings: PoliticsCompletedTeaching[] = [];
  for (const [teacherSlot, learnerSlot] of raw.rawTeachings) {
    if (teacherSlot === learnerSlot) continue;
    const teacherId = characterIdForSlot(teacherSlot);
    const learnerId = characterIdForSlot(learnerSlot);
    if (!characterById.has(String(teacherId)) || !characterById.has(String(learnerId))) continue;
    const key = `${teacherId}\u0000${learnerId}`;
    if (seenTeachings.has(key)) continue;
    seenTeachings.add(key);
    completedTeachings.push({
      teacherId,
      learnerId,
      eventId: formatSequenceId('evt', 100 + completedTeachings.length),
      completedMonthIndex: 0,
    });
  }

  return {
    characters,
    clanMemberships,
    clans,
    parentage,
    completedTeachings,
    deaths,
    dyingCharacterIds: [...new Set(deaths.map((death) => String(death.characterId)))].sort(compareStableIds),
  };
}

const rawScenarioArb: fc.Arbitrary<RawScenario> = fc.record({
  rawCharacters: fc.array(fc.record({
    slot: fc.integer({ min: 0, max: 7 }),
    status: fc.constantFrom<'living' | 'deceased'>('living', 'deceased'),
    birthMonthIndex: fc.integer({ min: -1_200, max: 0 }),
  }), { minLength: 1, maxLength: 8 }),
  rawMemberships: fc.array(fc.record({
    clanIndex: fc.integer({ min: 0, max: 3 }),
    slot: fc.integer({ min: 0, max: 7 }),
    active: fc.boolean(),
  }), { maxLength: 12 }),
  clanIndexes: fc.subarray([0, 1, 2, 3], { minLength: 2, maxLength: 4 }),
  rawDeaths: fc.array(fc.integer({ min: 0, max: 7 }), { maxLength: 4 }),
  rawParentage: fc.array(fc.tuple(fc.integer({ min: 0, max: 7 }), fc.integer({ min: 0, max: 7 })), { maxLength: 6 }),
  rawTeachings: fc.array(fc.tuple(fc.integer({ min: 0, max: 7 }), fc.integer({ min: 0, max: 7 })), { maxLength: 4 }),
  rawLeaders: fc.array(fc.record({
    clanIndex: fc.integer({ min: 0, max: 3 }),
    slot: fc.integer({ min: 0, max: 7 }),
    none: fc.boolean(),
  }), { maxLength: 4 }),
});

const scenarioArb = rawScenarioArb.map(normalizeScenario);

function eligibleMembers(
  scenario: NormalizedScenario,
  clanId: string,
  dyingIds: ReadonlySet<string>,
): ClanLeadershipCharacter[] {
  const active = new Set(scenario.clanMemberships
    .filter((record) => record.clanId === clanId && record.status === 'active')
    .map((record) => record.characterId));
  return scenario.characters
    .filter((character) => character.status === 'living'
      && active.has(character.characterId)
      && !dyingIds.has(character.characterId))
    .sort((left, right) => left.birthMonthIndex - right.birthMonthIndex
      || compareStableIds(left.characterId, right.characterId));
}

type SuccessionRelationTier = 'descendant' | 'blood' | 'social' | 'disciple';

interface RawSuccessionExtraMember {
  readonly status: 'living' | 'deceased';
  readonly active: boolean;
  readonly birthMonthIndex: number;
  readonly dying: boolean;
}

interface SuccessionClanBody {
  readonly tier: SuccessionRelationTier;
  readonly vacancyKind: 'no-heir' | 'all-dying';
  readonly leaderBirthMonthIndex: number;
  readonly heirBirthMonthIndex: number;
  readonly successorBirthMonthIndex: number;
  readonly extras: readonly RawSuccessionExtraMember[];
}

interface RawSuccessionClan extends SuccessionClanBody {
  readonly clanIndex: number;
  readonly mode: 'succession' | 'vacancy';
}

interface RawSuccessionScenario {
  readonly clans: readonly [RawSuccessionClan, RawSuccessionClan];
}

const successionExtraMemberArb: fc.Arbitrary<RawSuccessionExtraMember> = fc.record({
  status: fc.constantFrom<'living' | 'deceased'>('living', 'deceased'),
  active: fc.boolean(),
  birthMonthIndex: fc.integer({ min: -1_200, max: 0 }),
  dying: fc.boolean(),
});

const successionClanBodyArb: fc.Arbitrary<SuccessionClanBody> = fc.record({
  tier: fc.constantFrom<SuccessionRelationTier>('descendant', 'blood', 'social', 'disciple'),
  vacancyKind: fc.constantFrom<'no-heir' | 'all-dying'>('no-heir', 'all-dying'),
  leaderBirthMonthIndex: fc.integer({ min: -1_200, max: 0 }),
  birthPair: fc.tuple(fc.integer({ min: -1_200, max: -400 }), fc.integer({ min: 1, max: 400 })),
  extras: fc.array(successionExtraMemberArb, { maxLength: 3 }),
}).map(({ tier, vacancyKind, leaderBirthMonthIndex, birthPair: [heirBirth, gap], extras }) => ({
  tier,
  vacancyKind,
  leaderBirthMonthIndex,
  heirBirthMonthIndex: heirBirth,
  successorBirthMonthIndex: heirBirth + gap,
  extras,
}));

const rawSuccessionScenarioArb: fc.Arbitrary<RawSuccessionScenario> = fc.record({
  clanIndexes: fc.tuple(fc.integer({ min: 0, max: 3 }), fc.integer({ min: 0, max: 2 }))
    .map(([first, offset]) => [first, offset >= first ? offset + 1 : offset] as const),
  swapModes: fc.boolean(),
  firstBody: successionClanBodyArb,
  secondBody: successionClanBodyArb,
}).map(({ clanIndexes, swapModes, firstBody, secondBody }) => {
  const [firstIndex, secondIndex] = clanIndexes;
  const firstClan: RawSuccessionClan = {
    ...firstBody,
    clanIndex: firstIndex,
    mode: swapModes ? 'vacancy' : 'succession',
  };
  const secondClan: RawSuccessionClan = {
    ...secondBody,
    clanIndex: secondIndex,
    mode: swapModes ? 'succession' : 'vacancy',
  };
  return { clans: [firstClan, secondClan] };
});

/**
 * Builds worlds where each sample necessarily contains one succession (with a
 * dying top-ranked heir who must be skipped for a living successor) and one
 * vacancy (leader dies with no eligible heir), so the death-pass properties
 * cannot pass vacuously.
 */
function buildSuccessionScenario(raw: RawSuccessionScenario): NormalizedScenario {
  const characters: ClanLeadershipCharacter[] = [];
  const clanMemberships: ClanLeadershipMembership[] = [];
  const clans: M5Clan[] = [];
  const parentage: PoliticsParentage[] = [];
  const completedTeachings: PoliticsCompletedTeaching[] = [];
  const dyingSlots: number[] = [];
  let nextSlot = 0;
  let nextTeachingIndex = 0;

  for (const rawClan of raw.clans) {
    const clanId = ALL_CLAN_IDS[rawClan.clanIndex]!;
    const baseSlot = nextSlot;
    const leaderSlot = baseSlot;
    const heirSlot = baseSlot + 1;
    const successorSlot = baseSlot + 2;
    nextSlot += 3 + rawClan.extras.length;

    const pushMember = (
      slot: number,
      status: 'living' | 'deceased',
      active: boolean,
      birthMonthIndex: number,
    ): void => {
      const characterId = characterIdForSlot(slot);
      characters.push({
        characterId,
        templateId: `shinobi-m5:character-${String(slot + 1).padStart(2, '0')}`,
        status,
        birthMonthIndex,
      });
      clanMemberships.push({ clanId, characterId, status: active ? 'active' : 'inactive' });
    };

    clans.push({ clanId, leaderCharacterId: characterIdForSlot(leaderSlot) });

    if (rawClan.mode === 'succession') {
      pushMember(leaderSlot, 'living', true, rawClan.leaderBirthMonthIndex);
      pushMember(heirSlot, 'living', true, rawClan.heirBirthMonthIndex);
      pushMember(successorSlot, 'living', true, rawClan.successorBirthMonthIndex);
      dyingSlots.push(leaderSlot, heirSlot);
      rawClan.extras.forEach((extra, index) => {
        const slot = baseSlot + 3 + index;
        pushMember(slot, extra.status, extra.active, extra.birthMonthIndex);
        if (extra.dying && extra.status === 'living') dyingSlots.push(slot);
      });

      const leaderId = String(characterIdForSlot(leaderSlot));
      const heirId = String(characterIdForSlot(heirSlot));
      const successorId = String(characterIdForSlot(successorSlot));
      switch (rawClan.tier) {
        case 'descendant':
          parentage.push(makeParentage(heirId, [leaderId]));
          parentage.push(makeParentage(successorId, [leaderId]));
          break;
        case 'blood':
          parentage.push(makeParentage(leaderId, [heirId, successorId]));
          break;
        case 'social':
          parentage.push(makeParentage(heirId, [], [leaderId]));
          parentage.push(makeParentage(successorId, [], [leaderId]));
          break;
        case 'disciple':
          completedTeachings.push(makeCompletedTeaching(leaderId, heirId, nextTeachingIndex));
          nextTeachingIndex += 1;
          completedTeachings.push(makeCompletedTeaching(leaderId, successorId, nextTeachingIndex));
          nextTeachingIndex += 1;
          break;
      }
      continue;
    }

    pushMember(leaderSlot, 'living', true, rawClan.leaderBirthMonthIndex);
    if (rawClan.vacancyKind === 'all-dying') {
      pushMember(heirSlot, 'living', true, rawClan.heirBirthMonthIndex);
      pushMember(successorSlot, 'living', true, rawClan.successorBirthMonthIndex);
      dyingSlots.push(leaderSlot, heirSlot, successorSlot);
      rawClan.extras.forEach((_, index) => {
        const slot = baseSlot + 3 + index;
        pushMember(slot, 'living', true, rawClan.leaderBirthMonthIndex);
        dyingSlots.push(slot);
      });
    } else {
      pushMember(heirSlot, 'living', true, rawClan.heirBirthMonthIndex);
      pushMember(successorSlot, 'living', true, rawClan.successorBirthMonthIndex);
      dyingSlots.push(leaderSlot);
      rawClan.extras.forEach((extra, index) => {
        const slot = baseSlot + 3 + index;
        pushMember(slot, extra.status, extra.active, extra.birthMonthIndex);
        if (extra.dying && extra.status === 'living') dyingSlots.push(slot);
      });
    }
  }

  characters.sort((left, right) => compareStableIds(left.characterId, right.characterId));
  clanMemberships.sort((left, right) => compareStableIds(left.clanId, right.clanId)
    || compareStableIds(left.characterId, right.characterId));
  clans.sort((left, right) => compareStableIds(left.clanId, right.clanId));
  parentage.sort((left, right) => compareStableIds(left.childId, right.childId));

  const deaths = [...new Set(dyingSlots)]
    .sort((left, right) => left - right)
    .map((slot, index) => ({
      characterId: characterIdForSlot(slot),
      deathEventId: formatSequenceId('evt', index + 1),
    }));

  return {
    characters,
    clanMemberships,
    clans,
    parentage,
    completedTeachings,
    deaths,
    dyingCharacterIds: [...new Set(deaths.map((death) => String(death.characterId)))].sort(compareStableIds),
  };
}

const successionScenarioArb: fc.Arbitrary<NormalizedScenario> =
  rawSuccessionScenarioArb.map(buildSuccessionScenario);

function deathPassInput(scenario: NormalizedScenario): ResolveClanLeadershipOnDeathInput {
  return {
    clans: scenario.clans,
    characters: scenario.characters,
    clanMemberships: scenario.clanMemberships,
    parentage: scenario.parentage,
    completedTeachings: scenario.completedTeachings,
    deaths: scenario.deaths,
  };
}

function activeMemberIdsByClan(scenario: NormalizedScenario): Map<string, Set<string>> {
  const activeByClan = new Map<string, Set<string>>();
  for (const record of scenario.clanMemberships) {
    if (record.status !== 'active') continue;
    const set = activeByClan.get(record.clanId) ?? new Set<string>();
    set.add(String(record.characterId));
    activeByClan.set(record.clanId, set);
  }
  return activeByClan;
}

interface SuccessionCoverage {
  readonly successionEvents: number;
  readonly vacancyEvents: number;
  readonly excludedDyingCandidateCases: number;
}

function collectSuccessionCoverage(
  scenario: NormalizedScenario,
  result: ResolveClanLeadershipResult,
): SuccessionCoverage {
  const activeByClan = activeMemberIdsByClan(scenario);
  let successionEvents = 0;
  let vacancyEvents = 0;
  let excludedDyingCandidateCases = 0;
  for (const draft of result.events) {
    if (draft.payload.reason === 'vacancy') {
      vacancyEvents += 1;
      continue;
    }
    successionEvents += 1;
    if (draft.payload.previousLeaderId === null) continue;
    const activeMembers = activeByClan.get(draft.payload.clanId) ?? new Set<string>();
    const topWithoutExclusion = selectPoliticsSuccessionHeir({
      characters: scenario.characters,
      parentage: scenario.parentage,
      completedTeachings: scenario.completedTeachings,
      relativeToId: draft.payload.previousLeaderId,
      excludedCharacterIds: new Set<PoliticsActorId>(),
      isEligible: (characterId) => activeMembers.has(String(characterId)),
    });
    if (topWithoutExclusion !== null
      && scenario.dyingCharacterIds.includes(String(topWithoutExclusion))
      && topWithoutExclusion !== draft.payload.leaderId) {
      excludedDyingCandidateCases += 1;
    }
  }
  return { successionEvents, vacancyEvents, excludedDyingCandidateCases };
}

describe('M5 clan leadership generated properties', () => {
  it('death pass: at most one leader per clan, leader is null or a living active member not dying this month', () => {
    fc.assert(fc.property(scenarioArb, (scenario) => {
      const input: ResolveClanLeadershipOnDeathInput = {
        clans: scenario.clans,
        characters: scenario.characters,
        clanMemberships: scenario.clanMemberships,
        parentage: scenario.parentage,
        completedTeachings: scenario.completedTeachings,
        deaths: scenario.deaths,
      };
      const result = resolveClanLeadershipOnDeath(input);
      expect(new Set(result.clans.map((clan) => clan.clanId)).size).toBe(result.clans.length);
      const characterById = new Map(scenario.characters.map((character) => [String(character.characterId), character]));
      const activeByClan = new Map<string, Set<string>>();
      for (const record of scenario.clanMemberships) {
        if (record.status !== 'active') continue;
        const set = activeByClan.get(record.clanId) ?? new Set<string>();
        set.add(record.characterId);
        activeByClan.set(record.clanId, set);
      }
      for (const clan of result.clans) {
        if (clan.leaderCharacterId === null) continue;
        expect(characterById.get(clan.leaderCharacterId)?.status).toBe('living');
        expect(scenario.dyingCharacterIds).not.toContain(clan.leaderCharacterId);
        expect(activeByClan.get(clan.clanId)?.has(clan.leaderCharacterId)).toBe(true);
      }
    }), { numRuns: 120 });
  });

  it('death pass: deterministic, one sorted valid event per changed clan, no same-month death is elected', () => {
    fc.assert(fc.property(scenarioArb, (scenario) => {
      const input: ResolveClanLeadershipOnDeathInput = {
        clans: scenario.clans,
        characters: scenario.characters,
        clanMemberships: scenario.clanMemberships,
        parentage: scenario.parentage,
        completedTeachings: scenario.completedTeachings,
        deaths: scenario.deaths,
      };
      const first = resolveClanLeadershipOnDeath(input);
      const second = resolveClanLeadershipOnDeath(structuredClone(input));
      expect(second).toEqual(first);

      const eventClanIds = first.events.map((event) => event.payload.clanId);
      expect(eventClanIds).toEqual([...eventClanIds].sort(compareStableIds));
      expect(new Set(eventClanIds).size).toBe(eventClanIds.length);
      first.events.forEach((draft, index) => {
        expect(() => asM5Event(draft, index + 1)).not.toThrow();
        if (draft.payload.leaderId !== null) {
          expect(scenario.dyingCharacterIds).not.toContain(draft.payload.leaderId);
        }
        if (draft.payload.reason === 'succession') {
          expect(draft.payload.previousLeaderId).not.toBeNull();
          expect(draft.payload.leaderId).not.toBeNull();
          expect(draft.payload.previousLeaderId).not.toBe(draft.payload.leaderId);
        } else if (draft.payload.previousLeaderId === null) {
          // Death-pass vacancies always replace a dead leader.
          throw new Error('death pass vacancy must carry the previous leader');
        }
      });
      expect(first.events.length).toBeLessThanOrEqual(4);

      const repeat = resolveClanLeadershipOnDeath({ ...input, clans: first.clans });
      expect(repeat.events).toEqual([]);
      expect(repeat.operations).toEqual([]);
      expect(repeat.clans).toEqual(first.clans);
    }), { numRuns: 120 });
  });

  it('vacancy pass: deterministic, oldest eligible appointment, valid sorted events, no repeat when unchanged', () => {
    fc.assert(fc.property(scenarioArb, (scenario) => {
      const dying = new Set(scenario.dyingCharacterIds);
      // The monthly vacancy pass runs after the death pass has cleared dead leaders.
      const vacancyClans: M5Clan[] = scenario.clans.map((clan) => ({
        clanId: clan.clanId,
        leaderCharacterId: clan.leaderCharacterId !== null && dying.has(String(clan.leaderCharacterId))
          ? null
          : clan.leaderCharacterId,
      }));
      const input: ResolveClanLeadershipVacanciesInput = {
        clans: vacancyClans,
        characters: scenario.characters,
        clanMemberships: scenario.clanMemberships,
        dyingCharacterIds: scenario.dyingCharacterIds,
      };
      const first = resolveClanLeadershipVacancies(input);
      expect(resolveClanLeadershipVacancies(structuredClone(input))).toEqual(first);

      const dyingIds = new Set(scenario.dyingCharacterIds);
      const characterById = new Map(scenario.characters.map((character) => [String(character.characterId), character]));
      const activeByClan = new Map<string, Set<string>>();
      for (const record of scenario.clanMemberships) {
        if (record.status !== 'active') continue;
        const set = activeByClan.get(record.clanId) ?? new Set<string>();
        set.add(record.characterId);
        activeByClan.set(record.clanId, set);
      }
      expect(new Set(first.clans.map((clan) => clan.clanId)).size).toBe(first.clans.length);
      const eventsByClan = new Map(first.events.map((event) => [event.payload.clanId, event]));
      for (const clan of first.clans) {
        if (clan.leaderCharacterId === null) {
          expect(eligibleMembers(scenario, clan.clanId, dyingIds)).toHaveLength(0);
          continue;
        }
        expect(characterById.get(clan.leaderCharacterId)?.status).toBe('living');
        expect(dyingIds.has(clan.leaderCharacterId)).toBe(false);
        expect(activeByClan.get(clan.clanId)?.has(clan.leaderCharacterId)).toBe(true);
      }
      const eventClanIds = first.events.map((event) => event.payload.clanId);
      expect(eventClanIds).toEqual([...eventClanIds].sort(compareStableIds));
      expect(new Set(eventClanIds).size).toBe(eventClanIds.length);
      first.events.forEach((draft, index) => {
        expect(() => asM5Event(draft, index + 1)).not.toThrow();
        expect(draft.payload.reason).toBe('vacancy');
        expect(draft.payload.previousLeaderId).toBeNull();
        expect(draft.payload.leaderId).not.toBeNull();
        expect(draft.causalRefs).toEqual([]);
        const expected = eligibleMembers(scenario, draft.payload.clanId, dyingIds)[0];
        expect(draft.payload.leaderId).toBe(expected?.characterId);
        expect(eventsByClan.get(draft.payload.clanId)).toBe(draft);
      });

      const repeat = resolveClanLeadershipVacancies({
        clans: first.clans,
        characters: scenario.characters,
        clanMemberships: scenario.clanMemberships,
        dyingCharacterIds: scenario.dyingCharacterIds,
      });
      expect(repeat.events).toEqual([]);
      expect(repeat.operations).toEqual([]);
      expect(repeat.clans).toEqual(first.clans);
    }), { numRuns: 120 });
  });

  it('initialization: fresh resolves content leaders over the frozen four-clan set and migrated picks lowest stable living active members', () => {
    fc.assert(fc.property(
      scenarioArb,
      fc.tuple(fc.integer({ min: 0, max: 65 }), fc.integer({ min: 0, max: 64 }))
        .map(([first, second]) => [first, second >= first ? second + 1 : second] as const),
      (scenario, leaderSlots) => {
        const leaderSlot1 = leaderSlots[0];
        const leaderSlot2 = leaderSlots[1];
        const template1 = `shinobi-m5:character-${String(leaderSlot1 + 1).padStart(2, '0')}`;
        const template2 = `shinobi-m5:character-${String(leaderSlot2 + 1).padStart(2, '0')}`;
        const freshCharacters: ClanLeadershipCharacter[] = [
          makeCharacter('character_holdera', { templateId: HOLDER_S1_TEMPLATE }),
          makeCharacter('character_holderb', { templateId: HOLDER_S4_TEMPLATE }),
          makeCharacter('character_newa', { templateId: template1 }),
          makeCharacter('character_newb', { templateId: template2 }),
        ];
        const content: ClanLeadershipContent = {
          newClans: [
            { clanId: M5_CLAN_1, initialLeaderTemplateId: template1 },
            { clanId: M5_CLAN_2, initialLeaderTemplateId: template2 },
          ],
        };
        const fresh = initializeClanLeaders(content, freshCharacters, { origin: 'new' });
        expect(fresh).toEqual([
          { clanId: M3_CLAN_1, leaderCharacterId: 'character_holdera' },
          { clanId: M3_CLAN_2, leaderCharacterId: 'character_holderb' },
          { clanId: M5_CLAN_1, leaderCharacterId: 'character_newa' },
          { clanId: M5_CLAN_2, leaderCharacterId: 'character_newb' },
        ]);
        expect(initializeClanLeaders(content, [...freshCharacters].reverse(), { origin: 'new' }))
          .toEqual(fresh);
        expect(new Set(fresh.map((clan) => clan.clanId)).size).toBe(4);

        const migrated = initializeClanLeaders(content, scenario.characters, {
          origin: 'migrated:property',
          clanMemberships: scenario.clanMemberships,
        });
        const characterById = new Map(scenario.characters.map((character) => [String(character.characterId), character]));
        expect(migrated.map((clan) => clan.clanId)).toEqual([M3_CLAN_1, M3_CLAN_2]);
        for (const clan of migrated) {
          const active = scenario.clanMemberships
            .filter((record) => record.clanId === clan.clanId && record.status === 'active')
            .map((record) => record.characterId)
            .filter((characterId) => characterById.get(characterId)?.status === 'living')
            .sort(compareStableIds);
          expect(clan.leaderCharacterId).toBe(active[0] ?? null);
        }
        expect(initializeClanLeaders(content, [...scenario.characters].reverse(), {
          origin: 'migrated:property',
          clanMemberships: [...scenario.clanMemberships].reverse(),
        })).toEqual(migrated);
      },
    ), { numRuns: 100 });
  });
});

describe('M5 clan leadership generated succession coverage', () => {
  it('succession scenarios: elected successors are living active members not dying this month; dying top heirs are excluded', () => {
    let successionEvents = 0;
    let vacancyEvents = 0;
    let excludedDyingCandidateCases = 0;
    fc.assert(fc.property(successionScenarioArb, (scenario) => {
      const result = resolveClanLeadershipOnDeath(deathPassInput(scenario));
      const characterById = new Map(scenario.characters.map((character) => [String(character.characterId), character]));
      const activeByClan = activeMemberIdsByClan(scenario);

      expect(result.clans).toHaveLength(scenario.clans.length);
      expect(result.events).toHaveLength(scenario.clans.length);
      expect(result.operations).toHaveLength(scenario.clans.length);

      for (const clan of result.clans) {
        if (clan.leaderCharacterId === null) continue;
        expect(characterById.get(clan.leaderCharacterId)?.status).toBe('living');
        expect(scenario.dyingCharacterIds).not.toContain(clan.leaderCharacterId);
        expect(activeByClan.get(clan.clanId)?.has(clan.leaderCharacterId)).toBe(true);
      }

      // Every generated world has one succession clan with a living successor
      // and one vacancy clan whose leader has no eligible heir.
      const coverage = collectSuccessionCoverage(scenario, result);
      expect(coverage.successionEvents).toBe(1);
      expect(coverage.vacancyEvents).toBe(1);
      expect(coverage.excludedDyingCandidateCases).toBe(1);
      successionEvents += coverage.successionEvents;
      vacancyEvents += coverage.vacancyEvents;
      excludedDyingCandidateCases += coverage.excludedDyingCandidateCases;
    }), { numRuns: 120 });
    expect(successionEvents).toBe(120);
    expect(vacancyEvents).toBe(120);
    expect(excludedDyingCandidateCases).toBe(120);
  });

  it('succession scenarios: deterministic, one schema-valid sorted event per changed clan, no same-month death elected, no repeat when unchanged', () => {
    fc.assert(fc.property(successionScenarioArb, (scenario) => {
      const input = deathPassInput(scenario);
      const first = resolveClanLeadershipOnDeath(input);
      const second = resolveClanLeadershipOnDeath(structuredClone(input));
      expect(second).toEqual(first);

      const eventClanIds = first.events.map((event) => event.payload.clanId);
      expect(eventClanIds).toEqual([...eventClanIds].sort(compareStableIds));
      expect(new Set(eventClanIds).size).toBe(eventClanIds.length);
      expect(first.events).toHaveLength(scenario.clans.length);
      expect(first.events.filter((draft) => draft.payload.reason === 'succession')).toHaveLength(1);
      expect(first.events.filter((draft) => draft.payload.reason === 'vacancy')).toHaveLength(1);

      first.events.forEach((draft, index) => {
        expect(() => asM5Event(draft, index + 1)).not.toThrow();
        expect(draft.payload.previousLeaderId).not.toBeNull();
        expect(draft.payload.previousLeaderId).not.toBe(draft.payload.leaderId);
        if (draft.payload.reason === 'succession') {
          expect(draft.payload.leaderId).not.toBeNull();
          expect(scenario.dyingCharacterIds).not.toContain(draft.payload.leaderId);
        } else {
          expect(draft.payload.leaderId).toBeNull();
        }
      });

      const repeat = resolveClanLeadershipOnDeath({ ...input, clans: first.clans });
      expect(repeat.events).toEqual([]);
      expect(repeat.operations).toEqual([]);
      expect(repeat.clans).toEqual(first.clans);
    }), { numRuns: 120 });
  });

  it('succession scenarios: 1,000 generated samples cover succession, vacancy and same-month-death exclusions', () => {
    let successionEvents = 0;
    let vacancyEvents = 0;
    let excludedDyingCandidateCases = 0;
    fc.assert(fc.property(successionScenarioArb, (scenario) => {
      const result = resolveClanLeadershipOnDeath(deathPassInput(scenario));
      const coverage = collectSuccessionCoverage(scenario, result);
      expect(coverage.successionEvents).toBe(1);
      expect(coverage.vacancyEvents).toBe(1);
      expect(coverage.excludedDyingCandidateCases).toBe(1);
      successionEvents += coverage.successionEvents;
      vacancyEvents += coverage.vacancyEvents;
      excludedDyingCandidateCases += coverage.excludedDyingCandidateCases;
    }), { numRuns: 1000 });
    expect(successionEvents).toBe(1000);
    expect(vacancyEvents).toBe(1000);
    expect(excludedDyingCandidateCases).toBe(1000);
  });
});
