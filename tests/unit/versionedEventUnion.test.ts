import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';
import { z } from 'zod';

import { compareStableIds, formatSequenceId } from '../../src/simulation/core/ids';
import { m4ArchiveEventSchema } from '../../src/simulation/core/m4Types';
import {
  M5_BLOODLINE_IDS,
  M5_CONTENT_PACK_VERSION,
  M5_ENGINE_VERSION,
  M5_EVENT_FORMAT_VERSION,
  M5_PROFESSION_IDS,
  M5_SCHEMA_VERSION,
  m5ArchiveEventSchema,
  m5EmittedEventSchema,
} from '../../src/simulation/core/m5Types';
import * as M6Types from '../../src/simulation/core/m6Types';
import * as M7Types from '../../src/simulation/core/m7Types';
import * as M8Types from '../../src/simulation/core/m8Types';
import * as CivicsTypes from '../../src/simulation/civics/types';
import { versionedArchiveUnion } from '../../src/simulation/core/versionedEventUnion';

// ---------------------------------------------------------------------------
// Old oracle: the original nested z.union composition rebuilt from the frozen
// lower layers and each layer's unchanged emitted schema. Never derived from
// the new wrapper.
// ---------------------------------------------------------------------------
const OLD_5_ORACLE = z.union([m4ArchiveEventSchema, m5EmittedEventSchema]);
const OLD_6_ORACLE = z.union([OLD_5_ORACLE, M6Types.m6EmittedEventSchema]);
const OLD_7_ORACLE = z.union([OLD_6_ORACLE, M7Types.m7EmittedEventSchema]);
const OLD_8_ORACLE = z.union([OLD_7_ORACLE, M8Types.m8EmittedEventSchema]);

// ---------------------------------------------------------------------------
// Real fixture events copied from the existing contract tests and the
// committed portable archives (tests/fixtures/m4..m8-portable-archive.json).
// ---------------------------------------------------------------------------

// Legacy unversioned + format 1..4 events (frozen M0–M4 chain).
const LEGACY_UNVERSIONED_EVENT: Record<string, unknown> = {
  id: 'evt_000001',
  monthIndex: 0,
  sequence: 1,
  type: 'month_advanced',
  payload: { year: 1, month: 1, pulse: 0 },
};

const FORMAT_1_EVENT: Record<string, unknown> = {
  eventFormatVersion: 1,
  id: 'evt_000003',
  monthIndex: 0,
  sequence: 3,
  participants: [],
  causalRefs: [],
  visibility: 'objective',
  type: 'month_advanced',
  payload: { year: 1, month: 1, pulse: 0 },
};

const FORMAT_2_EVENT: Record<string, unknown> = {
  eventFormatVersion: 2,
  id: 'evt_000002',
  monthIndex: 1,
  sequence: 2,
  participants: ['character_legacy_teacher', 'character_legacy_learner'],
  causalRefs: [],
  visibility: 'objective',
  type: 'education_started',
  payload: {
    activityId: 'activity_legacy',
    teacherId: 'character_legacy_teacher',
    learnerId: 'character_legacy_learner',
    skillId: 'skill_legacy',
    durationMonths: 12,
  },
};

const FORMAT_3_EVENT: Record<string, unknown> = {
  eventFormatVersion: 3,
  id: 'evt_000005',
  monthIndex: 0,
  sequence: 5,
  participants: [],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'inherited_pipeline',
  commandExecutionId: 'exec-advance-0',
  type: 'month_advanced',
  payload: { year: 1, month: 1, pulse: 0 },
};

// Real v4 event copied from tests/fixtures/m4-portable-archive.json.
const FORMAT_4_EVENT: Record<string, unknown> = {
  eventFormatVersion: 4,
  id: 'evt_00000g',
  monthIndex: 1,
  sequence: 16,
  participants: [{ kind: 'character', id: 'character_36673c2a9279' }],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'inherited_pipeline',
  commandExecutionId: 'cmd_83c2a6e9127b',
  type: 'activity_started',
  payload: {
    characterId: 'character_36673c2a9279',
    goalId: 'goal_be29c63ad870',
    activityId: 'activity_44095e94dc5a',
    kind: 'train',
    targetId: 'genjutsu',
  },
};

// --- M5 dedicated samples copied from tests/unit/m5Types.test.ts ---
const M5_SHA = 'a'.repeat(64);
const M5_ACTOR_A = 'character_aaa';
const M5_ACTOR_B = 'character_bbb';
const M5_ACTOR_C = 'character_ccc';
const M5_PROVINCE_P4 = 'shinobi-m3:province-p4';

function m5Event(overrides: Record<string, unknown>): Record<string, unknown> {
  return {
    eventFormatVersion: M5_EVENT_FORMAT_VERSION,
    id: 'evt_000002',
    monthIndex: 0,
    sequence: 2,
    participants: [{ kind: 'character', id: M5_ACTOR_A }],
    causalRefs: ['evt_000001'],
    visibility: 'objective',
    budgetClass: 'public_command',
    commandExecutionId: 'cmd_00000001',
    ...overrides,
  };
}

const M5_WORLD_UPGRADED: Record<string, unknown> = {
  eventFormatVersion: 5,
  id: 'evt_000001',
  monthIndex: 0,
  sequence: 1,
  participants: [],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'migration',
  commandExecutionId: null,
  type: 'world_upgraded',
  payload: {
    sourceWorldId: 'world_000000000000',
    sourceEngineVersion: '0.6.0',
    sourceSchemaVersion: 6,
    sourceArchiveFloorSequence: 1,
    sourceLegacyEventsUnavailable: 0,
    sourceHistoryDigest: M5_SHA,
    targetEngineVersion: M5_ENGINE_VERSION,
    targetSchemaVersion: M5_SCHEMA_VERSION,
    targetOrigin: 'new',
    targetContentVersion: M5_CONTENT_PACK_VERSION,
    targetContentHash: `sha256:${M5_SHA}`,
    migrationId: M5_SHA,
  },
};

const M5_DEDICATED_SAMPLES: readonly Record<string, unknown>[] = [
  M5_WORLD_UPGRADED,
  m5Event({
    type: 'character_initialized',
    budgetClass: 'initialization',
    commandExecutionId: null,
    causalRefs: [],
    payload: {
      characterId: M5_ACTOR_A,
      templateId: 'shinobi-m5:character-01',
      clanId: 'shinobi-m5:clan-1',
      officeMembershipOfficeIds: [],
      bloodlineId: M5_BLOODLINE_IDS[0],
      professionId: M5_PROFESSION_IDS[0],
    },
  }),
  m5Event({
    type: 'character_born',
    participants: [
      { kind: 'character', id: M5_ACTOR_B },
      { kind: 'character', id: M5_ACTOR_C },
      { kind: 'character', id: M5_ACTOR_A },
    ].sort((left, right) => left.id.localeCompare(right.id)),
    causalRefs: [],
    payload: {
      characterId: M5_ACTOR_C,
      biologicalParentIds: [M5_ACTOR_B],
      socialParentIds: [M5_ACTOR_A],
      affiliationParentId: M5_ACTOR_A,
      inheritedClanId: 'shinobi-m3:clan-s1-s3',
      inheritedOfficeMembershipOfficeIds: [],
      inheritedBloodlineId: M5_BLOODLINE_IDS[0],
    },
  }),
  m5Event({
    type: 'clan_leader_changed',
    budgetClass: 'clan_leadership',
    participants: [
      { kind: 'character', id: M5_ACTOR_A },
      { kind: 'character', id: M5_ACTOR_B },
      { kind: 'clan', id: 'shinobi-m5:clan-1' },
    ],
    causalRefs: [],
    payload: {
      clanId: 'shinobi-m5:clan-1',
      previousLeaderId: M5_ACTOR_A,
      leaderId: M5_ACTOR_B,
      reason: 'succession',
    },
  }),
  m5Event({
    type: 'conflict_avoided',
    budgetClass: 'player_action',
    participants: [
      { kind: 'character', id: M5_ACTOR_A },
      { kind: 'character', id: M5_ACTOR_B },
      { kind: 'province', id: M5_PROVINCE_P4 },
    ],
    causalRefs: [],
    payload: {
      actingCharacterId: M5_ACTOR_A,
      opponentCharacterId: M5_ACTOR_B,
      provinceId: M5_PROVINCE_P4,
    },
  }),
  m5Event({
    type: 'sandbox_settings_changed',
    budgetClass: 'sandbox',
    participants: [{ kind: 'character', id: M5_ACTOR_A }],
    causalRefs: [],
    payload: {
      actingCharacterId: M5_ACTOR_A,
      before: { lifespanScaleBp: 10_000 },
      after: { lifespanScaleBp: 2_500 },
    },
  }),
  m5Event({
    type: 'training_started',
    budgetClass: 'player_action',
    participants: [{ kind: 'character', id: M5_ACTOR_A }],
    causalRefs: [],
    payload: {
      characterId: M5_ACTOR_A,
      activityId: 'activity_a',
      goalId: 'goal_a',
      skillId: 'taijutsu',
    },
  }),
  m5Event({
    type: 'free_travel_started',
    budgetClass: 'player_action',
    participants: [
      { kind: 'character', id: M5_ACTOR_A },
      { kind: 'province', id: M5_PROVINCE_P4 },
    ],
    causalRefs: [],
    payload: {
      characterId: M5_ACTOR_A,
      activityId: 'activity_a',
      goalId: 'goal_a',
      destinationProvinceId: M5_PROVINCE_P4,
    },
  }),
];

// Real v5 bridge event copied from tests/fixtures/m5-portable-archive.json.
const M5_BRIDGE_SAMPLE: Record<string, unknown> = {
  eventFormatVersion: 5,
  id: 'evt_00002i',
  monthIndex: 1,
  sequence: 90,
  participants: [
    { kind: 'character', id: 'character_013832f61b03' },
    { kind: 'contract', id: 'contract_f0c1acbecfee' },
    { kind: 'province', id: 'shinobi-m1:location-river-crossing' },
  ],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'contract_monthly',
  commandExecutionId: 'cmd_c8d0d2306e70',
  type: 'activity_started',
  payload: {
    characterId: 'character_013832f61b03',
    goalId: 'goal_cc48b9661e5b',
    activityId: 'activity_325408d4839c',
    kind: 'travel',
    targetId: 'shinobi-m1:location-river-crossing',
  },
};

// --- M6 dedicated samples copied from tests/unit/m6SharedContract.test.ts ---
const M6_CHAR_A = 'character_0001';
const M6_CHAR_B = 'character_0002';
const M6_NATION_1 = formatSequenceId('nation', 1);
const M6_NATION_2 = formatSequenceId('nation', 2);
const M6_INSTITUTION_1 = formatSequenceId('institution', 1);
const M6_WAR_1 = formatSequenceId('war', 1);
const M6_PROJECT_1 = formatSequenceId('project', 1);
const M6_S1 = 'shinobi-m3:settlement-s1';
const M6_S2 = 'shinobi-m3:settlement-s2';
const M6_S3 = 'shinobi-m3:settlement-s3';
const M6_S4 = 'shinobi-m3:settlement-s4';
const M6_CLAN = 'shinobi-m3:clan-s1-s3';
const M6_KNOWLEDGE_01 = CivicsTypes.CIVICS_KNOWLEDGE_IDS[0];
const M6_KNOWLEDGE_05 = CivicsTypes.CIVICS_KNOWLEDGE_IDS[4];
const M6_BLUEPRINT_GRANARY = CivicsTypes.CIVICS_BLUEPRINT_IDS[0];
const M6_PROVINCE_7 = 'shinobi-m3:province-p7';
const M6_COMMAND_ID = 'command_000001';
const M6_HASH_HEX = 'a'.repeat(64);
const M6_CONTENT_HASH = `sha256:${'b'.repeat(64)}`;

type M6Ref = { kind: (typeof M6Types.M6_ENTITY_KINDS)[number]; id: string };

function m6CanonicalRefs(refs: readonly M6Ref[]): M6Ref[] {
  const byKey = new Map<string, M6Ref>();
  for (const ref of refs) byKey.set(`${ref.kind}\u0000${ref.id}`, ref);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function m6Char(id: string): M6Ref {
  return { kind: 'character', id };
}

interface M6EventDraft {
  sequence: number;
  type: string;
  budgetClass: (typeof M6Types.M6_EVENT_BUDGET_CLASSES)[number];
  commandExecutionId: string | null;
  participants: M6Ref[];
  causalRefs?: string[];
  payload: Record<string, unknown>;
}

function buildM6Event(draft: M6EventDraft): Record<string, unknown> {
  return {
    eventFormatVersion: M6Types.M6_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', draft.sequence),
    monthIndex: 0,
    sequence: draft.sequence,
    participants: m6CanonicalRefs(draft.participants),
    causalRefs: draft.causalRefs ?? [],
    visibility: 'objective',
    budgetClass: draft.budgetClass,
    commandExecutionId: draft.commandExecutionId,
    type: draft.type,
    payload: draft.payload,
  };
}

function m6ValidEventSamples(): Record<string, unknown>[] {
  const drafts: Array<{ type: string; draft: M6EventDraft }> = [
    {
      type: 'world_upgraded',
      draft: {
        sequence: 1,
        type: 'world_upgraded',
        budgetClass: 'migration',
        commandExecutionId: null,
        participants: [],
        payload: {
          sourceWorldId: 'world_aaaaaaaaaaaa',
          sourceEngineVersion: '0.7.0',
          sourceSchemaVersion: 7,
          sourceArchiveFloorSequence: 1,
          sourceLegacyEventsUnavailable: 0,
          sourceHistoryDigest: M6_HASH_HEX,
          targetEngineVersion: M6Types.M6_ENGINE_VERSION,
          targetSchemaVersion: M6Types.M6_SCHEMA_VERSION,
          targetOrigin: 'new',
          targetContentVersion: M6Types.M6_CONTENT_PACK_VERSION,
          targetContentHash: M6_CONTENT_HASH,
          migrationId: 'c'.repeat(64),
        },
      },
    },
    {
      type: 'institution_founded',
      draft: {
        sequence: 2,
        type: 'institution_founded',
        budgetClass: 'public_command',
        commandExecutionId: M6_COMMAND_ID,
        participants: [
          { kind: 'institution', id: M6_INSTITUTION_1 },
          { kind: 'settlement', id: M6_S1 },
          m6Char(M6_CHAR_A),
        ],
        payload: {
          institutionId: M6_INSTITUTION_1,
          blueprintId: M6_BLUEPRINT_GRANARY,
          settlementId: M6_S1,
          founderCharacterId: M6_CHAR_A,
          trigger: 'player',
          cost: { food: 10, materials: 0 },
        },
      },
    },
    {
      type: 'institution_role_changed',
      draft: {
        sequence: 3,
        type: 'institution_role_changed',
        budgetClass: 'public_command',
        commandExecutionId: M6_COMMAND_ID,
        participants: [{ kind: 'institution', id: M6_INSTITUTION_1 }, m6Char(M6_CHAR_B)],
        payload: {
          institutionId: M6_INSTITUTION_1,
          slotId: 'steward',
          previousHolderId: null,
          holderId: M6_CHAR_B,
          reason: 'assigned',
        },
      },
    },
    {
      type: 'institution_status_changed',
      draft: {
        sequence: 4,
        type: 'institution_status_changed',
        budgetClass: 'institution_monthly',
        commandExecutionId: M6_COMMAND_ID,
        participants: [{ kind: 'institution', id: M6_INSTITUTION_1 }],
        payload: {
          institutionId: M6_INSTITUTION_1,
          from: 'active',
          to: 'declining',
          reason: 'upkeep_unpaid',
        },
      },
    },
    {
      type: 'village_founded',
      draft: {
        sequence: 5,
        type: 'village_founded',
        budgetClass: 'public_command',
        commandExecutionId: M6_COMMAND_ID,
        participants: [
          m6Char(M6_CHAR_B),
          { kind: 'province', id: M6_PROVINCE_7 },
          { kind: 'settlement', id: 'shinobi-m6:settlement-v1' },
          { kind: 'settlement', id: M6_S1 },
          { kind: 'office', id: 'shinobi-m6:office-authority-v1' },
          { kind: 'nation', id: M6_NATION_1 },
        ],
        payload: {
          settlementId: 'shinobi-m6:settlement-v1',
          parentSettlementId: M6_S1,
          provinceId: M6_PROVINCE_7,
          governorCharacterId: M6_CHAR_B,
          officeId: 'shinobi-m6:office-authority-v1',
          nationId: M6_NATION_1,
          migrants: M6Types.M6_FOUNDING_MIGRANTS,
          transferred: {
            currency: M6Types.M6_FOUNDING_COST_CURRENCY,
            food: M6Types.M6_FOUNDING_COST_FOOD,
          },
          trigger: 'player',
        },
      },
    },
    {
      type: 'nation_formed',
      draft: {
        sequence: 6,
        type: 'nation_formed',
        budgetClass: 'initialization',
        commandExecutionId: null,
        participants: [
          { kind: 'nation', id: M6_NATION_1 },
          { kind: 'clan', id: M6_CLAN },
          { kind: 'settlement', id: M6_S1 },
          { kind: 'settlement', id: M6_S2 },
          { kind: 'settlement', id: M6_S3 },
        ],
        payload: {
          nationId: M6_NATION_1,
          capitalSettlementId: M6_S1,
          rulingClanId: M6_CLAN,
          memberSettlementIds: [M6_S1, M6_S2, M6_S3],
          reason: 'initial',
        },
      },
    },
    {
      type: 'nation_dissolved',
      draft: {
        sequence: 7,
        type: 'nation_dissolved',
        budgetClass: 'nation_monthly',
        commandExecutionId: M6_COMMAND_ID,
        participants: [{ kind: 'nation', id: M6_NATION_1 }],
        payload: { nationId: M6_NATION_1, reason: 'annexed' },
      },
    },
    {
      type: 'settlement_nation_changed',
      draft: {
        sequence: 8,
        type: 'settlement_nation_changed',
        budgetClass: 'nation_monthly',
        commandExecutionId: M6_COMMAND_ID,
        participants: [
          { kind: 'settlement', id: M6_S1 },
          { kind: 'nation', id: M6_NATION_1 },
          { kind: 'nation', id: M6_NATION_2 },
        ],
        payload: {
          settlementId: M6_S1,
          fromNationId: M6_NATION_1,
          toNationId: M6_NATION_2,
          reason: 'conquest',
        },
      },
    },
    {
      type: 'nation_ruler_changed',
      draft: {
        sequence: 9,
        type: 'nation_ruler_changed',
        budgetClass: 'nation_monthly',
        commandExecutionId: M6_COMMAND_ID,
        participants: [m6Char(M6_CHAR_A), m6Char(M6_CHAR_B), { kind: 'nation', id: M6_NATION_1 }],
        payload: { nationId: M6_NATION_1, previousRulerId: M6_CHAR_A, rulerId: M6_CHAR_B },
      },
    },
    {
      type: 'research_started',
      draft: {
        sequence: 10,
        type: 'research_started',
        budgetClass: 'public_command',
        commandExecutionId: M6_COMMAND_ID,
        participants: [
          { kind: 'project', id: M6_PROJECT_1 },
          { kind: 'institution', id: M6_INSTITUTION_1 },
          { kind: 'knowledge', id: M6_KNOWLEDGE_05 },
          m6Char(M6_CHAR_A),
        ],
        payload: {
          projectId: M6_PROJECT_1,
          institutionId: M6_INSTITUTION_1,
          knowledgeId: M6_KNOWLEDGE_05,
          scholarIds: [M6_CHAR_A],
          trigger: 'player',
        },
      },
    },
    {
      type: 'research_cancelled',
      draft: {
        sequence: 11,
        type: 'research_cancelled',
        budgetClass: 'knowledge_monthly',
        commandExecutionId: M6_COMMAND_ID,
        participants: [{ kind: 'project', id: M6_PROJECT_1 }],
        payload: { projectId: M6_PROJECT_1, reason: 'stalled' },
      },
    },
    {
      type: 'knowledge_invented',
      draft: {
        sequence: 12,
        type: 'knowledge_invented',
        budgetClass: 'initialization',
        commandExecutionId: null,
        participants: [{ kind: 'knowledge', id: M6_KNOWLEDGE_01 }, m6Char(M6_CHAR_A)],
        payload: {
          knowledgeId: M6_KNOWLEDGE_01,
          origin: 'initial',
          inventorId: null,
          projectId: null,
          carrierIds: [M6_CHAR_A],
        },
      },
    },
    {
      type: 'knowledge_transmitted',
      draft: {
        sequence: 13,
        type: 'knowledge_transmitted',
        budgetClass: 'knowledge_monthly',
        commandExecutionId: M6_COMMAND_ID,
        participants: [
          { kind: 'knowledge', id: M6_KNOWLEDGE_01 },
          m6Char(M6_CHAR_A),
          m6Char(M6_CHAR_B),
        ],
        payload: {
          knowledgeId: M6_KNOWLEDGE_01,
          learnerId: M6_CHAR_B,
          teacherId: M6_CHAR_A,
          via: 'teaching',
        },
      },
    },
    {
      type: 'knowledge_lost',
      draft: {
        sequence: 14,
        type: 'knowledge_lost',
        budgetClass: 'knowledge_monthly',
        commandExecutionId: M6_COMMAND_ID,
        participants: [{ kind: 'knowledge', id: M6_KNOWLEDGE_01 }],
        payload: { knowledgeId: M6_KNOWLEDGE_01, reason: 'carriers_dead' },
      },
    },
    {
      type: 'war_declared',
      draft: {
        sequence: 15,
        type: 'war_declared',
        budgetClass: 'public_command',
        commandExecutionId: M6_COMMAND_ID,
        participants: [
          { kind: 'war', id: M6_WAR_1 },
          { kind: 'nation', id: M6_NATION_1 },
          { kind: 'nation', id: M6_NATION_2 },
        ],
        payload: {
          warId: M6_WAR_1,
          aggressorNationId: M6_NATION_1,
          defenderNationId: M6_NATION_2,
          reason: 'player',
        },
      },
    },
    {
      type: 'war_campaign_resolved',
      draft: {
        sequence: 16,
        type: 'war_campaign_resolved',
        budgetClass: 'war_monthly',
        commandExecutionId: M6_COMMAND_ID,
        participants: [
          { kind: 'war', id: M6_WAR_1 },
          { kind: 'nation', id: M6_NATION_1 },
          { kind: 'settlement', id: M6_S4 },
        ],
        payload: {
          warId: M6_WAR_1,
          advantageNationId: M6_NATION_1,
          frontSettlementId: M6_S4,
          strengthA: 10,
          strengthD: 5,
          rollBP: 5_000,
          casualtiesA: 1,
          casualtiesD: 2,
          scoreAfter: 1,
        },
      },
    },
    {
      type: 'war_supply_shortage',
      draft: {
        sequence: 17,
        type: 'war_supply_shortage',
        budgetClass: 'war_monthly',
        commandExecutionId: M6_COMMAND_ID,
        participants: [{ kind: 'war', id: M6_WAR_1 }, { kind: 'nation', id: M6_NATION_1 }],
        payload: { warId: M6_WAR_1, nationId: M6_NATION_1, foodShort: true, materialsShort: false },
      },
    },
    {
      type: 'war_ended',
      draft: {
        sequence: 18,
        type: 'war_ended',
        budgetClass: 'war_monthly',
        commandExecutionId: M6_COMMAND_ID,
        participants: [
          { kind: 'war', id: M6_WAR_1 },
          { kind: 'nation', id: M6_NATION_1 },
          { kind: 'settlement', id: M6_S4 },
        ],
        payload: {
          warId: M6_WAR_1,
          outcome: 'victory',
          winnerNationId: M6_NATION_1,
          transferredSettlementId: M6_S4,
          indemnityCurrency: M6Types.M6_WAR_INDEMNITY_MAX,
          truceUntilMonthIndex: M6Types.M6_TRUCE_MONTHS_VICTORY,
          cost: { foodA: 4, matsA: 1, foodD: 4, matsD: 1, casualtiesA: 2, casualtiesD: 6 },
        },
      },
    },
  ];
  return drafts.map(({ draft }) => buildM6Event(draft));
}

// Real v6 bridge event copied from tests/fixtures/m6-portable-archive.json.
const M6_BRIDGE_SAMPLE: Record<string, unknown> = {
  eventFormatVersion: 6,
  id: 'evt_00033y',
  monthIndex: 25,
  sequence: 4030,
  participants: [{ kind: 'character', id: 'character_0318b080da44' }],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'inherited_pipeline',
  commandExecutionId: 'cmd_85a60a3a6dc5',
  type: 'activity_started',
  payload: {
    characterId: 'character_0318b080da44',
    goalId: 'goal_cbd1b2c09c99',
    activityId: 'activity_6f9bc2520904',
    kind: 'train',
    targetId: 'ninjutsu',
  },
};

// --- M7 dedicated samples copied from tests/unit/m7Contract.test.ts ---
const M7_HASH_HEX = 'a'.repeat(64);
const M7_CONTENT_HASH = `sha256:${'b'.repeat(64)}`;
const M7_COMMAND_ID = 'command_000001';
const M7_CHAR_A = 'character_0001';
const M7_PROVINCE_7 = 'shinobi-m3:province-p7';
const M7_S1 = 'shinobi-m3:settlement-s1';
const M7_RUIN_1 = formatSequenceId('ruin', 1);
const M7_ARTIFACT_1 = formatSequenceId('artifact', 1);
const M7_CREATURE_1 = formatSequenceId('creature', 1);
const M7_PACT_1 = formatSequenceId('pact', 1);
const M7_REALM_1 = formatSequenceId('realm', 1);
const M7_BREAKTHROUGH_1 = formatSequenceId('breakthrough', 1);
const M7_PATH_1 = 'shinobi-m7:path-spirit-awakening';

type M7Ref = { kind: (typeof M7Types.M7_ENTITY_KINDS)[number]; id: string };

function m7CanonicalRefs(refs: readonly M7Ref[]): M7Ref[] {
  const byKey = new Map<string, M7Ref>();
  for (const ref of refs) byKey.set(`${ref.kind}\u0000${ref.id}`, ref);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

const m7Ref = (kind: M7Ref['kind'], id: string): M7Ref => ({ kind, id });
const m7Char = (id: string): M7Ref => m7Ref('character', id);

interface M7EventDraft {
  sequence: number;
  type: string;
  budgetClass: (typeof M7Types.M7_EVENT_BUDGET_CLASSES)[number];
  commandExecutionId: string | null;
  participants: M7Ref[];
  payload: Record<string, unknown>;
  causalRefs?: string[];
  monthIndex?: number;
}

function buildM7Event(draft: M7EventDraft): Record<string, unknown> {
  return {
    eventFormatVersion: M7Types.M7_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', draft.sequence),
    monthIndex: draft.monthIndex ?? 0,
    sequence: draft.sequence,
    participants: m7CanonicalRefs(draft.participants),
    causalRefs: draft.causalRefs ?? [],
    visibility: 'objective',
    budgetClass: draft.budgetClass,
    commandExecutionId: draft.commandExecutionId,
    type: draft.type,
    payload: draft.payload,
  };
}

function m7ValidEventSamples(): Record<string, unknown>[] {
  const drafts: Array<{ type: string; draft: M7EventDraft }> = [
    {
      type: 'ruin_discovered',
      draft: {
        sequence: 1, type: 'ruin_discovered', budgetClass: 'initialization', commandExecutionId: null,
        participants: [m7Ref('ruin', M7_RUIN_1), m7Ref('province', M7_PROVINCE_7)],
        payload: { ruinId: M7_RUIN_1, blueprintId: 'shinobi-m7:ruin-test', provinceId: M7_PROVINCE_7 },
      },
    },
    {
      type: 'ruin_opened',
      draft: {
        sequence: 2, type: 'ruin_opened', budgetClass: 'public_command', commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('ruin', M7_RUIN_1), m7Ref('province', M7_PROVINCE_7), m7Char(M7_CHAR_A)],
        payload: { ruinId: M7_RUIN_1, provinceId: M7_PROVINCE_7, explorerCharacterId: M7_CHAR_A },
      },
    },
    {
      type: 'ruin_explored',
      draft: {
        sequence: 3, type: 'ruin_explored', budgetClass: 'public_command', commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('ruin', M7_RUIN_1), m7Char(M7_CHAR_A)],
        payload: {
          ruinId: M7_RUIN_1, explorerCharacterId: M7_CHAR_A, approach: 'cautious', rollBP: 1_000,
          outcome: 'lore', vitalityAfter: 1_000,
        },
      },
    },
    {
      type: 'ruin_collapsed',
      draft: {
        sequence: 4, type: 'ruin_collapsed', budgetClass: 'ruin_monthly', commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('ruin', M7_RUIN_1), m7Ref('province', M7_PROVINCE_7)],
        payload: { ruinId: M7_RUIN_1, provinceId: M7_PROVINCE_7, destroyedArtifactIds: [] },
      },
    },
    {
      type: 'artifact_recorded',
      draft: {
        sequence: 5, type: 'artifact_recorded', budgetClass: 'initialization', commandExecutionId: null,
        participants: [m7Ref('artifact', M7_ARTIFACT_1), m7Ref('ruin', M7_RUIN_1)],
        payload: {
          artifactId: M7_ARTIFACT_1, blueprintId: 'shinobi-m7:artifact-test', origin: 'initial',
          holderRef: { kind: 'ruin', id: M7_RUIN_1 }, bandBP: 300, capability: 'sealing',
        },
      },
    },
    {
      type: 'artifact_moved',
      draft: {
        sequence: 6, type: 'artifact_moved', budgetClass: 'public_command', commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('artifact', M7_ARTIFACT_1), m7Ref('ruin', M7_RUIN_1), m7Char(M7_CHAR_A)],
        payload: {
          artifactId: M7_ARTIFACT_1, fromRef: { kind: 'ruin', id: M7_RUIN_1 },
          toRef: { kind: 'character', id: M7_CHAR_A }, reason: 'gifted',
        },
      },
    },
    {
      type: 'artifact_destroyed',
      draft: {
        sequence: 7, type: 'artifact_destroyed', budgetClass: 'artifact_monthly', commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('artifact', M7_ARTIFACT_1)],
        payload: { artifactId: M7_ARTIFACT_1, reason: 'ruin_collapsed' },
      },
    },
    {
      type: 'creature_sighted',
      draft: {
        sequence: 8, type: 'creature_sighted', budgetClass: 'initialization', commandExecutionId: null,
        participants: [m7Ref('creature', M7_CREATURE_1), m7Ref('province', M7_PROVINCE_7)],
        payload: { creatureId: M7_CREATURE_1, speciesId: 'shinobi-m7:creature-test', provinceId: M7_PROVINCE_7 },
      },
    },
    {
      type: 'creature_goal_changed',
      draft: {
        sequence: 9, type: 'creature_goal_changed', budgetClass: 'creature_monthly', commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('creature', M7_CREATURE_1)],
        payload: { creatureId: M7_CREATURE_1, fromKind: 'wander', toKind: 'hunt', reason: 'decided' },
      },
    },
    {
      type: 'creature_encounter_resolved',
      draft: {
        sequence: 10, type: 'creature_encounter_resolved', budgetClass: 'creature_monthly',
        commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('creature', M7_CREATURE_1), m7Char(M7_CHAR_A)],
        payload: {
          creatureId: M7_CREATURE_1, characterId: M7_CHAR_A, source: 'hunt', approach: 'hunt',
          outcome: 'mauled', vitalityAfter: 1_000,
        },
      },
    },
    {
      type: 'creature_died',
      draft: {
        sequence: 11, type: 'creature_died', budgetClass: 'public_command', commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('creature', M7_CREATURE_1), m7Char(M7_CHAR_A)],
        payload: { creatureId: M7_CREATURE_1, killerCharacterId: M7_CHAR_A, approach: 'slay' },
      },
    },
    {
      type: 'pact_formed',
      draft: {
        sequence: 12, type: 'pact_formed', budgetClass: 'public_command', commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('pact', M7_PACT_1), m7Ref('ruin', M7_RUIN_1), m7Ref('settlement', M7_S1), m7Char(M7_CHAR_A)],
        payload: {
          pactId: M7_PACT_1, kind: 'spirit_covenant', patronRef: { kind: 'ruin', id: M7_RUIN_1 },
          partnerCharacterId: M7_CHAR_A, settlementId: M7_S1, titheResourceId: 'materials',
          titheAmount: 2, termMonths: 12, trigger: 'player',
        },
      },
    },
    {
      type: 'pact_tithe_shortfall',
      draft: {
        sequence: 13, type: 'pact_tithe_shortfall', budgetClass: 'pact_monthly', commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('pact', M7_PACT_1), m7Ref('settlement', M7_S1)],
        payload: {
          pactId: M7_PACT_1, settlementId: M7_S1, resourceId: 'materials', required: 2, available: 1,
          breachCount: 1,
        },
      },
    },
    {
      type: 'pact_breached',
      draft: {
        sequence: 14, type: 'pact_breached', budgetClass: 'pact_monthly', commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('pact', M7_PACT_1)],
        payload: { pactId: M7_PACT_1, reason: 'tithe_shortfall', breachCount: 1 },
      },
    },
    {
      type: 'pact_ended',
      draft: {
        sequence: 15, type: 'pact_ended', budgetClass: 'pact_monthly', commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('pact', M7_PACT_1)],
        payload: { pactId: M7_PACT_1, reason: 'fulfilled', endedMonthIndex: 0 },
      },
    },
    {
      type: 'realm_gate_opened',
      draft: {
        sequence: 16, type: 'realm_gate_opened', budgetClass: 'public_command', commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('realm', M7_REALM_1), m7Ref('ruin', M7_RUIN_1), m7Ref('province', M7_PROVINCE_7)],
        payload: { realmId: M7_REALM_1, gateRuinId: M7_RUIN_1, provinceId: M7_PROVINCE_7 },
      },
    },
    {
      type: 'realm_entered',
      draft: {
        sequence: 17, type: 'realm_entered', budgetClass: 'public_command', commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('realm', M7_REALM_1), m7Ref('settlement', M7_S1), m7Char(M7_CHAR_A)],
        payload: { realmId: M7_REALM_1, visitorCharacterId: M7_CHAR_A, settlementId: M7_S1, costMaterials: 4 },
      },
    },
    {
      type: 'realm_trial_resolved',
      draft: {
        sequence: 18, type: 'realm_trial_resolved', budgetClass: 'realm_monthly', commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('realm', M7_REALM_1), m7Char(M7_CHAR_A)],
        payload: { realmId: M7_REALM_1, visitorCharacterId: M7_CHAR_A, outcome: 'passed', trialPasses: 1, fails: 0 },
      },
    },
    {
      type: 'realm_trapped',
      draft: {
        sequence: 19, type: 'realm_trapped', budgetClass: 'realm_monthly', commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('realm', M7_REALM_1), m7Char(M7_CHAR_A)],
        payload: { realmId: M7_REALM_1, visitorCharacterId: M7_CHAR_A, trapMonths: 1 },
      },
    },
    {
      type: 'realm_exited',
      draft: {
        sequence: 20, type: 'realm_exited', budgetClass: 'public_command', commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('realm', M7_REALM_1), m7Char(M7_CHAR_A)],
        payload: { realmId: M7_REALM_1, visitorCharacterId: M7_CHAR_A, reason: 'player' },
      },
    },
    {
      type: 'breakthrough_achieved',
      draft: {
        sequence: 21, type: 'breakthrough_achieved', budgetClass: 'breakthrough_monthly',
        commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('breakthrough', M7_BREAKTHROUGH_1), m7Char(M7_CHAR_A)],
        payload: {
          breakthroughId: M7_BREAKTHROUGH_1, characterId: M7_CHAR_A, pathId: M7_PATH_1, achievedMonthIndex: 0,
        },
      },
    },
    {
      type: 'breakthrough_weakened',
      draft: {
        sequence: 22, type: 'breakthrough_weakened', budgetClass: 'breakthrough_monthly',
        commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('breakthrough', M7_BREAKTHROUGH_1), m7Char(M7_CHAR_A)],
        payload: { breakthroughId: M7_BREAKTHROUGH_1, characterId: M7_CHAR_A, wearMonths: 60, effectiveTierBP: 0 },
      },
    },
    {
      type: 'breakthrough_ended',
      draft: {
        sequence: 23, type: 'breakthrough_ended', budgetClass: 'breakthrough_monthly',
        commandExecutionId: M7_COMMAND_ID,
        participants: [m7Ref('breakthrough', M7_BREAKTHROUGH_1), m7Char(M7_CHAR_A)],
        payload: { breakthroughId: M7_BREAKTHROUGH_1, characterId: M7_CHAR_A, reason: 'aged', endedMonthIndex: 0 },
      },
    },
  ];
  return drafts.map(({ draft }) => buildM7Event(draft));
}

const M7_WORLD_UPGRADED: Record<string, unknown> = buildM7Event({
  sequence: 24,
  type: 'world_upgraded',
  budgetClass: 'migration',
  commandExecutionId: null,
  participants: [],
  payload: {
    sourceWorldId: 'world_aaaaaaaaaaaa',
    sourceEngineVersion: '0.8.0',
    sourceSchemaVersion: 8,
    sourceArchiveFloorSequence: 1,
    sourceLegacyEventsUnavailable: 0,
    sourceHistoryDigest: M7_HASH_HEX,
    targetEngineVersion: M7Types.M7_ENGINE_VERSION,
    targetSchemaVersion: M7Types.M7_SCHEMA_VERSION,
    targetOrigin: 'new',
    targetContentVersion: M7Types.M7_CONTENT_PACK_VERSION,
    targetContentHash: M7_CONTENT_HASH,
    migrationId: 'c'.repeat(64),
  },
});

// Real v7 bridge event copied from tests/fixtures/m7-portable-archive.json.
const M7_BRIDGE_SAMPLE: Record<string, unknown> = {
  eventFormatVersion: 7,
  id: 'evt_000344',
  monthIndex: 24,
  sequence: 4036,
  participants: [{ kind: 'character', id: 'character_1cc685c8488b' }],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'inherited_pipeline',
  commandExecutionId: 'cmd_63672b391d88',
  type: 'activity_completed',
  payload: {
    characterId: 'character_1cc685c8488b',
    activityId: 'activity_3eedf758d7c9',
    goalId: 'goal_54bce7cfcf8b',
    outcome: 'completed',
  },
};

// --- M8 dedicated samples copied from tests/unit/m8State.test.ts / m8Contract.test.ts ---
const M8_WORLD_UPGRADED: Record<string, unknown> = {
  eventFormatVersion: 8,
  id: 'evt_000001',
  monthIndex: 0,
  sequence: 1,
  participants: [],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'migration',
  commandExecutionId: null,
  type: 'world_upgraded',
  payload: {
    sourceWorldId: 'world_aaaaaaaaaaaa',
    sourceEngineVersion: '0.9.0',
    sourceSchemaVersion: 9,
    sourceArchiveFloorSequence: 1,
    sourceLegacyEventsUnavailable: 0,
    sourceHistoryDigest: 'e'.repeat(64),
    targetEngineVersion: M8Types.M8_ENGINE_VERSION,
    targetSchemaVersion: M8Types.M8_SCHEMA_VERSION,
    targetOrigin: 'new',
    targetContentVersion: M8Types.M8_CONTENT_PACK_VERSION,
    targetContentHash: `sha256:${'b'.repeat(64)}`,
    migrationId: 'f'.repeat(64),
  },
};

const M8_HISTORICAL_START_SELECTED: Record<string, unknown> = {
  eventFormatVersion: 8,
  id: 'evt_000042',
  monthIndex: 60,
  sequence: 42,
  participants: [{ kind: 'character', id: 'character_0001' }],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'public_command',
  commandExecutionId: 'cmd_select_001',
  type: 'historical_start_selected',
  payload: {
    previousCharacterId: null,
    nextCharacterId: 'character_0001',
    prehistoryMonths: 60,
  },
};

// Real v8 bridge event copied from tests/fixtures/m8-portable-archive.json.
const M8_BRIDGE_SAMPLE: Record<string, unknown> = {
  eventFormatVersion: 8,
  id: 'evt_00035f',
  monthIndex: 24,
  sequence: 4083,
  participants: [{ kind: 'character', id: 'character_26ecba19ae33' }],
  causalRefs: [],
  visibility: 'objective',
  budgetClass: 'inherited_pipeline',
  commandExecutionId: 'cmd_f5bcc9aa941c',
  type: 'activity_started',
  payload: {
    characterId: 'character_26ecba19ae33',
    goalId: 'goal_52707010aaee',
    activityId: 'activity_afa52c0721a4',
    kind: 'train',
    targetId: 'ninjutsu',
  },
};

const M5_DEDICATED_TYPES = [
  'world_upgraded', 'character_initialized', 'character_born', 'clan_leader_changed',
  'conflict_avoided', 'sandbox_settings_changed', 'training_started', 'free_travel_started',
] as const;
const M7_DEDICATED_SAMPLES = [...m7ValidEventSamples(), M7_WORLD_UPGRADED];
const M7_DEDICATED_TYPES = ['world_upgraded', ...M7Types.M7_EVENT_TYPES] as const;
const M8_DEDICATED_TYPES = ['world_upgraded', 'historical_start_selected'] as const;

interface LayerCase {
  readonly id: 'm5' | 'm6' | 'm7' | 'm8';
  readonly version: number;
  readonly archive: z.ZodType<unknown>;
  readonly emitted: z.ZodType<unknown>;
  readonly oracle: z.ZodType<unknown>;
  readonly lower: z.ZodType<unknown>;
  readonly dedicated: readonly string[];
  readonly dedicatedSamples: readonly Record<string, unknown>[];
  readonly bridgeSample: Record<string, unknown>;
}

const LAYERS: readonly LayerCase[] = [
  {
    id: 'm5',
    version: M5_EVENT_FORMAT_VERSION,
    archive: m5ArchiveEventSchema,
    emitted: m5EmittedEventSchema,
    oracle: OLD_5_ORACLE,
    lower: m4ArchiveEventSchema,
    dedicated: M5_DEDICATED_TYPES,
    dedicatedSamples: M5_DEDICATED_SAMPLES,
    bridgeSample: M5_BRIDGE_SAMPLE,
  },
  {
    id: 'm6',
    version: M6Types.M6_EVENT_FORMAT_VERSION,
    archive: M6Types.m6ArchiveEventSchema,
    emitted: M6Types.m6EmittedEventSchema,
    oracle: OLD_6_ORACLE,
    lower: OLD_5_ORACLE,
    dedicated: M6Types.M6_EVENT_TYPES,
    dedicatedSamples: m6ValidEventSamples(),
    bridgeSample: M6_BRIDGE_SAMPLE,
  },
  {
    id: 'm7',
    version: M7Types.M7_EVENT_FORMAT_VERSION,
    archive: M7Types.m7ArchiveEventSchema,
    emitted: M7Types.m7EmittedEventSchema,
    oracle: OLD_7_ORACLE,
    lower: OLD_6_ORACLE,
    dedicated: M7_DEDICATED_TYPES,
    dedicatedSamples: M7_DEDICATED_SAMPLES,
    bridgeSample: M7_BRIDGE_SAMPLE,
  },
  {
    id: 'm8',
    version: M8Types.M8_EVENT_FORMAT_VERSION,
    archive: M8Types.m8ArchiveEventSchema,
    emitted: M8Types.m8EmittedEventSchema,
    oracle: OLD_8_ORACLE,
    lower: OLD_7_ORACLE,
    dedicated: M8_DEDICATED_TYPES,
    dedicatedSamples: [M8_WORLD_UPGRADED, M8_HISTORICAL_START_SELECTED],
    bridgeSample: M8_BRIDGE_SAMPLE,
  },
];

const LEGACY_FIXTURES: readonly Record<string, unknown>[] = [
  LEGACY_UNVERSIONED_EVENT,
  FORMAT_1_EVENT,
  FORMAT_2_EVENT,
  FORMAT_3_EVENT,
  FORMAT_4_EVENT,
];

const ALL_VALID_FIXTURES: readonly Record<string, unknown>[] = [
  ...LEGACY_FIXTURES,
  ...LAYERS.flatMap((layer) => [...layer.dedicatedSamples, layer.bridgeSample]),
];

// ---------------------------------------------------------------------------
// Comparison helpers
// ---------------------------------------------------------------------------
function isSafeDispatchForTest(event: unknown, eventFormatVersion: number): boolean {
  if (typeof event !== 'object' || event === null || Array.isArray(event)) return false;
  const prototype: unknown = Object.getPrototypeOf(event);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const descriptor = Object.getOwnPropertyDescriptor(event, 'eventFormatVersion');
  if (descriptor === undefined) return false;
  if (descriptor.get !== undefined || descriptor.set !== undefined) return false;
  return 'value' in descriptor && typeof descriptor.value === 'number' && descriptor.value === eventFormatVersion;
}

function expectSameParse(
  actual: z.ZodType<unknown>,
  oracle: z.ZodType<unknown>,
  input: unknown,
  label: string,
): void {
  const snapshot = structuredClone(input);
  const before = JSON.stringify(input);
  const actualResult = actual.safeParse(input);
  const oracleResult = oracle.safeParse(input);
  expect(actualResult.success, `${label}: success`).toBe(oracleResult.success);
  if (actualResult.success && oracleResult.success) {
    expect(actualResult.data, `${label}: data`).toEqual(oracleResult.data);
    expect(JSON.stringify(actualResult.data), `${label}: data JSON order`).toBe(JSON.stringify(oracleResult.data));
  } else if (!actualResult.success && !oracleResult.success) {
    expect(actualResult.error.issues, `${label}: issues`).toEqual(oracleResult.error.issues);
    expect(JSON.stringify(actualResult.error.issues), `${label}: issues JSON`).toBe(JSON.stringify(oracleResult.error.issues));
  }
  expect(input, `${label}: input unchanged`).toEqual(snapshot);
  expect(JSON.stringify(input), `${label}: input bytes unchanged`).toBe(before);
}

function nestedArchiveProbe(schema: z.ZodType<unknown>): z.ZodType<unknown> {
  return z.object({ events: z.array(schema) }).superRefine((value, ctx) => {
    for (const [index, raw] of value.events.entries()) {
      const event = raw as Record<string, unknown> | null | undefined;
      const view = event !== null && typeof event === 'object'
        ? `v=${String(event.eventFormatVersion)} seq=${String(event.sequence)} id=${String(event.id)} type=${String(event.type)} month=${String(event.monthIndex)}`
        : `value=${String(raw)}`;
      ctx.addIssue({ code: 'custom', path: ['events', index, 'probe'], message: view });
    }
  });
}

function cloneEvent(event: Record<string, unknown>): Record<string, unknown> {
  return structuredClone(event) as Record<string, unknown>;
}

function withVersion(event: Record<string, unknown>, value: unknown): Record<string, unknown> {
  const copy = cloneEvent(event);
  if (value === undefined) delete copy.eventFormatVersion;
  else copy.eventFormatVersion = value;
  return copy;
}

// ---------------------------------------------------------------------------
// Differential tests: new archive schema vs old nested-union oracle
// ---------------------------------------------------------------------------
describe('M5–M8 archive union version fast path (old nested-union oracle differential)', () => {
  it('routes each layer through the unchanged emitted schemas without altering successful fixtures', () => {
    for (const layer of LAYERS) {
      for (const event of ALL_VALID_FIXTURES) {
        expectSameParse(layer.archive, layer.oracle, event, `${layer.id} fixture ${String(event.type)}`);
      }
    }
  });

  it('covers every M5–M8 dedicated and bridge event type with valid fixtures', () => {
    for (const layer of LAYERS) {
      const sampleTypes = layer.dedicatedSamples.map((event) => event.type as string).sort(compareStableIds);
      expect(sampleTypes, `${layer.id} dedicated sample types`).toEqual([...layer.dedicated].sort(compareStableIds));
      for (const event of layer.dedicatedSamples) {
        const emitted = layer.emitted.safeParse(event);
        expect(emitted.success, `${layer.id} emitted accepts dedicated ${String(event.type)}`).toBe(true);
        expect(layer.archive.safeParse(event).success, `${layer.id} archive accepts dedicated`).toBe(true);
      }
      expect(layer.dedicated, `${layer.id} bridge type is not dedicated`).not.toContain(layer.bridgeSample.type);
      const bridged = layer.emitted.safeParse(layer.bridgeSample);
      expect(bridged.success, `${layer.id} emitted accepts bridge ${String(layer.bridgeSample.type)}`).toBe(true);
      expect(layer.archive.safeParse(layer.bridgeSample).success, `${layer.id} archive accepts bridge`).toBe(true);
    }
  });

  it('keeps the current-version candidate unambiguous: no lower archive accepts a current-version fixture', () => {
    for (const layer of LAYERS) {
      for (const event of [...layer.dedicatedSamples, layer.bridgeSample]) {
        expect(isSafeDispatchForTest(event, layer.version), `${layer.id} safe dispatch predicate`).toBe(true);
        expect(layer.lower.safeParse(event).success, `${layer.id} lower archive rejects v${layer.version} ${String(event.type)}`)
          .toBe(false);
        expectSameParse(layer.archive, layer.oracle, event, `${layer.id} unambiguous ${String(event.type)}`);
      }
    }
  });

  it('preserves the original union aborting/mixed branch issue shape inside enclosing unions', () => {
    // A lower-version payload that fails a dedicated branch while a bridge
    // branch raises a non-aborting custom check issue exercises Zod's
    // union-combining rule inside every enclosing archive union.
    const lowerVersion = withVersion(m6ValidEventSamples()[0]!, 4);
    for (const layer of LAYERS) {
      expectSameParse(layer.archive, layer.oracle, lowerVersion, `${layer.id} mixed branch issue shape`);
      if (layer.id !== 'm5') {
        const oracleResult = layer.oracle.safeParse(lowerVersion);
        expect(oracleResult.success).toBe(false);
        if (!oracleResult.success) {
          expect(oracleResult.error.issues).toEqual([
            { code: 'custom', message: 'Invalid input', path: [] },
          ]);
        }
      }
    }
  });

  it('matches the oracle partial payload inside an enclosing array/object superRefine', () => {
    // Zod keeps running object refinements with the partial parsed payload
    // when element issues are non-aborting; a failed archive event must expose
    // the same partial value as the original union (e.g. m6State reads events).
    for (const layer of LAYERS) {
      const candidates: Record<string, unknown>[] = [
        ...layer.dedicatedSamples,
        layer.bridgeSample,
        withVersion(layer.dedicatedSamples[0]!, 4),
        withVersion(layer.bridgeSample, String(layer.version)),
        { ...cloneEvent(layer.bridgeSample), payload: {} },
        { ...cloneEvent(layer.dedicatedSamples[0]!), unexpectedTopLevel: true },
      ];
      for (const candidate of candidates) {
        expectSameParse(
          nestedArchiveProbe(layer.archive),
          nestedArchiveProbe(layer.oracle),
          { events: [candidate] },
          `${layer.id} nested probe ${String(candidate.type)} v${String(candidate.eventFormatVersion)}`,
        );
      }
    }
  });

  it('matches the oracle for every format-version edge case (missing, 1..8, unknown, wrong types)', () => {
    const versionCases: Array<[string, unknown]> = [
      ['missing', undefined],
      ['version 0', 0],
      ['version 1', 1],
      ['version 2', 2],
      ['version 3', 3],
      ['version 4', 4],
      ['version 5', 5],
      ['version 6', 6],
      ['version 7', 7],
      ['version 8', 8],
      ['unknown 9', 9],
      ['unknown 99', 99],
      ['negative', -1],
      ['fractional 5.5', 5.5],
      ['string "5"', '5'],
      ['string "8"', '8'],
      ['NaN', Number.NaN],
      ['null', null],
      ['boolean true', true],
      ['empty object', {}],
      ['empty array', []],
      ['object payload', { value: 5 }],
    ];
    for (const layer of LAYERS) {
      const bases = [
        layer.dedicatedSamples[0]!,
        layer.bridgeSample,
        ...(layer.id === 'm5' ? [] : [LAYERS[0]!.dedicatedSamples[0]!]),
      ];
      for (const base of bases) {
        for (const [name, value] of versionCases) {
          const candidate = withVersion(base, value);
          expectSameParse(layer.archive, layer.oracle, candidate, `${layer.id} ${String(base.type)} ${name}`);
        }
      }
      for (const bare of [
        null, undefined, 'event', 5, true, [], [layer.dedicatedSamples[0]!],
        { eventFormatVersion: 5 }, { eventFormatVersion: 8 }, { eventFormatVersion: '5' },
      ]) {
        expectSameParse(layer.archive, layer.oracle, bare, `${layer.id} bare ${JSON.stringify(bare)}`);
      }
    }
  });

  it('matches the oracle for extra keys, missing fields, wrong payloads, budget and refinement failures', () => {
    for (const layer of LAYERS) {
      for (const event of [...layer.dedicatedSamples, layer.bridgeSample]) {
        const label = `${layer.id} ${String(event.type)}`;

        const extraTop = cloneEvent(event);
        extraTop.unexpectedTopLevel = true;
        expectSameParse(layer.archive, layer.oracle, extraTop, `${label} extra top-level key`);

        const wrongBudget = { ...cloneEvent(event), budgetClass: 'never_defined_budget_class' };
        expectSameParse(layer.archive, layer.oracle, wrongBudget, `${label} wrong budget class`);

        const missingTopKey = cloneEvent(event);
        delete missingTopKey.participants;
        expectSameParse(layer.archive, layer.oracle, missingTopKey, `${label} missing participants`);

        const wrongType = { ...cloneEvent(event), type: 'never_defined_event_type' };
        expectSameParse(layer.archive, layer.oracle, wrongType, `${label} unknown type`);

        const payload = event.payload;
        if (payload && typeof payload === 'object' && !Array.isArray(payload)) {
          const payloadRecord = payload as Record<string, unknown>;
          const keys = Object.keys(payloadRecord);
          const extraPayload = cloneEvent(event);
          (extraPayload.payload as Record<string, unknown>).unexpectedPayloadKey = true;
          expectSameParse(layer.archive, layer.oracle, extraPayload, `${label} extra payload key`);

          if (keys.length > 0) {
            const firstKey = keys[0]!;
            const missingPayload = cloneEvent(event);
            delete (missingPayload.payload as Record<string, unknown>)[firstKey];
            expectSameParse(layer.archive, layer.oracle, missingPayload, `${label} missing payload ${firstKey}`);

            const wrongPayload = cloneEvent(event);
            (wrongPayload.payload as Record<string, unknown>)[firstKey] = { unexpected: ['shape'] };
            expectSameParse(layer.archive, layer.oracle, wrongPayload, `${label} wrong payload ${firstKey}`);
          }
        }

        const participants = event.participants;
        if (Array.isArray(participants) && participants.length > 1) {
          const reversed = cloneEvent(event);
          reversed.participants = [...participants].reverse();
          expectSameParse(layer.archive, layer.oracle, reversed, `${label} reversed participants`);
          const duplicated = cloneEvent(event);
          duplicated.participants = [...participants, participants[0]];
          expectSameParse(layer.archive, layer.oracle, duplicated, `${label} duplicated participant`);
        }
      }
    }

    // Targeted refinement failures copied from frozen contract tests.
    expectSameParse(
      m5ArchiveEventSchema,
      OLD_5_ORACLE,
      {
        ...cloneEvent(M5_DEDICATED_SAMPLES[5]!),
        payload: {
          actingCharacterId: M5_ACTOR_A,
          before: { lifespanScaleBp: 10_000 },
          after: { lifespanScaleBp: 10_000 },
        },
      },
      'm5 sandbox refinement',
    );
    expectSameParse(
      M7Types.m7ArchiveEventSchema,
      OLD_7_ORACLE,
      {
        ...cloneEvent(M7_DEDICATED_SAMPLES[11]!),
        budgetClass: 'pact_monthly',
        payload: { ...(M7_DEDICATED_SAMPLES[11]!.payload as Record<string, unknown>), trigger: 'player' },
      },
      'm7 pact budget refinement',
    );
    expectSameParse(
      M8Types.m8ArchiveEventSchema,
      OLD_8_ORACLE,
      {
        ...cloneEvent(M8_HISTORICAL_START_SELECTED),
        payload: {
          previousCharacterId: null,
          nextCharacterId: 'character_0001',
          prehistoryMonths: 30,
        },
      },
      'm8 historical selection refinement',
    );
  });

  it('matches the oracle over mixed multi-version historical tails and invalid tails', () => {
    const mixedTail = [
      LEGACY_UNVERSIONED_EVENT,
      FORMAT_1_EVENT,
      FORMAT_2_EVENT,
      FORMAT_3_EVENT,
      FORMAT_4_EVENT,
      M5_DEDICATED_SAMPLES[0]!,
      M5_BRIDGE_SAMPLE,
      m6ValidEventSamples()[0]!,
      M6_BRIDGE_SAMPLE,
      M7_WORLD_UPGRADED,
      M7_BRIDGE_SAMPLE,
      M8_WORLD_UPGRADED,
      M8_BRIDGE_SAMPLE,
    ];
    const mixedTailWithFailures = [
      ...mixedTail,
      { ...cloneEvent(M8_WORLD_UPGRADED), eventFormatVersion: '8' },
      null,
      42,
    ];
    for (const layer of LAYERS) {
      expectSameParse(z.array(layer.archive), z.array(layer.oracle), mixedTail, `${layer.id} mixed tail`);
      expectSameParse(z.array(layer.archive), z.array(layer.oracle), mixedTailWithFailures, `${layer.id} invalid mixed tail`);
      for (const event of mixedTail) {
        expectSameParse(layer.archive, layer.oracle, event, `${layer.id} tail item ${String(event.type)}`);
      }
    }
  });

  it('matches the oracle for arbitrary JSON and fc.jsonValue() inputs', () => {
    for (const layer of LAYERS) {
      fc.assert(fc.property(
        fc.jsonValue({ maxDepth: 4 }),
        (value) => {
          expectSameParse(layer.archive, layer.oracle, value, `${layer.id} jsonValue`);
        },
      ), { numRuns: 40 });
    }
  });
});

// ---------------------------------------------------------------------------
// Property tests: every layer, generated mutations + JSON, old oracle parity
// ---------------------------------------------------------------------------
type MutationOp =
  | { kind: 'set-version'; value: unknown }
  | { kind: 'delete-key'; key: string }
  | { kind: 'extra-key'; key: string; value: unknown }
  | { kind: 'set-field'; key: string; value: unknown }
  | { kind: 'payload-extra'; key: string; value: unknown }
  | { kind: 'payload-delete'; key: string }
  | { kind: 'payload-set'; key: string; value: unknown };

const VERSION_VALUE_POOL: readonly unknown[] = [
  undefined, null, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 99, -1, 5.5, Number.NaN,
  '5', '8', 'event', true, false, {}, [], [5],
];

const MUTATION_KEYS = [
  'eventFormatVersion', 'id', 'monthIndex', 'sequence', 'participants', 'causalRefs',
  'visibility', 'budgetClass', 'commandExecutionId', 'type', 'payload', 'unexpected',
] as const;

const PAYLOAD_KEYS = [
  '*', 'characterId', 'ruinId', 'blueprintId', 'warId', 'pactId', 'institutionId',
  'payloadKey', 'targetId', 'outcome', 'reason',
] as const;

function applyMutations(sample: Record<string, unknown>, ops: readonly MutationOp[]): unknown {
  const current: unknown = structuredClone(sample);
  for (const op of ops) {
    if (typeof current !== 'object' || current === null || Array.isArray(current)) continue;
    const record = current as Record<string, unknown>;
    switch (op.kind) {
      case 'set-version':
        if (op.value === undefined) delete record.eventFormatVersion;
        else record.eventFormatVersion = op.value;
        break;
      case 'delete-key':
        delete record[op.key];
        break;
      case 'extra-key':
        record[op.key] = op.value;
        break;
      case 'set-field':
        record[op.key] = op.value;
        break;
      case 'payload-extra':
      case 'payload-delete':
      case 'payload-set': {
        const payload = record.payload;
        if (typeof payload !== 'object' || payload === null || Array.isArray(payload)) break;
        const payloadRecord = payload as Record<string, unknown>;
        if (op.kind === 'payload-extra') {
          payloadRecord[op.key] = op.value;
        } else if (op.kind === 'payload-set') {
          payloadRecord[op.key] = op.value;
        } else {
          const keys = Object.keys(payloadRecord);
          const target = op.key === '*' ? keys[0] : op.key;
          if (target !== undefined) delete payloadRecord[target];
        }
        break;
      }
    }
  }
  return current;
}

const mutationOpArbitrary: fc.Arbitrary<MutationOp> = fc.oneof(
  fc.record({
    kind: fc.constant('set-version' as const),
    value: fc.constantFrom(...VERSION_VALUE_POOL),
  }),
  fc.record({
    kind: fc.constant('delete-key' as const),
    key: fc.constantFrom(...MUTATION_KEYS),
  }),
  fc.record({
    kind: fc.constant('extra-key' as const),
    key: fc.string({ minLength: 1, maxLength: 10 }),
    value: fc.oneof(fc.jsonValue({ maxDepth: 2 }), fc.constantFrom(...VERSION_VALUE_POOL)),
  }),
  fc.record({
    kind: fc.constant('set-field' as const),
    key: fc.constantFrom(...MUTATION_KEYS),
    value: fc.oneof(fc.jsonValue({ maxDepth: 2 }), fc.constantFrom(...VERSION_VALUE_POOL)),
  }),
  fc.record({
    kind: fc.constant('payload-extra' as const),
    key: fc.constantFrom(...PAYLOAD_KEYS),
    value: fc.jsonValue({ maxDepth: 2 }),
  }),
  fc.record({
    kind: fc.constant('payload-delete' as const),
    key: fc.constantFrom(...PAYLOAD_KEYS),
  }),
  fc.record({
    kind: fc.constant('payload-set' as const),
    key: fc.constantFrom(...PAYLOAD_KEYS),
    value: fc.jsonValue({ maxDepth: 2 }),
  }),
);

const mutatedFixtureArbitrary: fc.Arbitrary<unknown> = fc.tuple(
  fc.constantFrom(...ALL_VALID_FIXTURES),
  fc.array(mutationOpArbitrary, { maxLength: 4 }),
).map(([sample, ops]) => applyMutations(sample, ops));

const versionedJsonObjectArbitrary: fc.Arbitrary<unknown> = fc.tuple(
  fc.dictionary(fc.string({ minLength: 1, maxLength: 8 }), fc.jsonValue({ maxDepth: 3 })),
  fc.constantFrom(...VERSION_VALUE_POOL),
).map(([base, version]) => {
  const copy: Record<string, unknown> = { ...base };
  if (version === undefined) delete copy.eventFormatVersion;
  else copy.eventFormatVersion = version;
  return copy;
});

const candidateEventArbitrary: fc.Arbitrary<unknown> = fc.oneof(
  mutatedFixtureArbitrary,
  versionedJsonObjectArbitrary,
  fc.jsonValue({ maxDepth: 4 }),
);

interface DispatchCoverage {
  safeHitSuccess: number;
  safeHitFallback: number;
  safeMiss: number;
}

for (const layer of LAYERS) {
  it(`property: new ${layer.id} archive stays equivalent to the old oracle across mutated and generated inputs`, () => {
    const coverage: DispatchCoverage = { safeHitSuccess: 0, safeHitFallback: 0, safeMiss: 0 };
    fc.assert(fc.property(
      candidateEventArbitrary,
      (event) => {
        const safeHit = isSafeDispatchForTest(event, layer.version);
        if (safeHit) {
          const direct = layer.emitted.safeParse(event);
          if (direct.success) {
            coverage.safeHitSuccess += 1;
            const wrapped = layer.archive.safeParse(event);
            expect(wrapped.success, `${layer.id} fast-path success`).toBe(true);
            if (wrapped.success) {
              expect(wrapped.data).toEqual(direct.data);
              expect(JSON.stringify(wrapped.data)).toBe(JSON.stringify(direct.data));
            }
          } else {
            coverage.safeHitFallback += 1;
          }
        } else {
          coverage.safeMiss += 1;
        }
        expectSameParse(layer.archive, layer.oracle, event, `${layer.id} property`);
        expectSameParse(
          nestedArchiveProbe(layer.archive),
          nestedArchiveProbe(layer.oracle),
          { events: [event] },
          `${layer.id} nested property`,
        );
      },
    ), {
      numRuns: 80,
      examples: [
        [layer.dedicatedSamples[0]!],
        [layer.bridgeSample],
        [{ ...cloneEvent(layer.bridgeSample), payload: {} }],
        [withVersion(layer.bridgeSample, String(layer.version))],
        [withVersion(layer.bridgeSample, layer.version + 1)],
      ],
    });
    // Non-vacuity: the generator must have exercised all three routing outcomes.
    expect(coverage.safeHitSuccess, `${layer.id} fast-path successes observed`).toBeGreaterThan(0);
    expect(coverage.safeHitFallback, `${layer.id} fast-path fallbacks observed`).toBeGreaterThan(0);
    expect(coverage.safeMiss, `${layer.id} safe-dispatch misses observed`).toBeGreaterThan(0);
  });
}

// ---------------------------------------------------------------------------
// Helper properties: safe predicate + exact emitted/original routing
// ---------------------------------------------------------------------------
const ORIGINAL_TAG = z.unknown().transform(() => 'original' as const);
const EMITTED_TAG = z.object({
  eventFormatVersion: z.literal(5),
  ok: z.literal(true),
}).transform(() => 'emitted' as const);
const TAG_WRAPPER = versionedArchiveUnion<'original' | 'emitted'>({
  original: ORIGINAL_TAG,
  emitted: EMITTED_TAG,
  eventFormatVersion: 5,
});

describe('versionedArchiveUnion helper properties', () => {
  it('uses the emitted schema only for a plain data-property current-version object and falls back exactly', () => {
    expect(TAG_WRAPPER.safeParse({ eventFormatVersion: 5, ok: true })).toEqual({ success: true, data: 'emitted' });
    expect(TAG_WRAPPER.safeParse({ eventFormatVersion: 5, ok: false })).toEqual({ success: true, data: 'original' });
    expect(TAG_WRAPPER.safeParse({ eventFormatVersion: 4, ok: true })).toEqual({ success: true, data: 'original' });

    const nullProto = Object.assign(Object.create(null) as Record<string, unknown>, {
      eventFormatVersion: 5,
      ok: true,
    });
    expect(TAG_WRAPPER.safeParse(nullProto)).toEqual({ success: true, data: 'emitted' });

    const frozen = Object.freeze({ eventFormatVersion: 5, ok: true });
    expect(TAG_WRAPPER.safeParse(frozen)).toEqual({ success: true, data: 'emitted' });

    const nonEnumerable = { ok: true };
    Object.defineProperty(nonEnumerable, 'eventFormatVersion', { value: 5, enumerable: false });
    expect(TAG_WRAPPER.safeParse(nonEnumerable)).toEqual({ success: true, data: 'emitted' });

    class EventClass {
      eventFormatVersion = 5;
      ok = true;
    }
    const instances: unknown[] = [
      new EventClass(),
      Object.assign([], { eventFormatVersion: 5, ok: true }),
      Object.assign(Object.create({ eventFormatVersion: 5, ok: true }) as object),
      { get eventFormatVersion() { return 5; }, ok: true },
      { eventFormatVersion: '5', ok: true },
      { eventFormatVersion: Number.NaN, ok: true },
      { eventFormatVersion: 5.5, ok: true },
      { eventFormatVersion: 5 },
      { eventFormatVersion: null, ok: true },
      { eventFormatVersion: {}, ok: true },
      { eventFormatVersion: [], ok: true },
      { eventFormatVersion: true, ok: true },
      { ok: true },
      null,
      undefined,
      'eventFormatVersion 5',
      8,
      true,
    ];
    for (const candidate of instances) {
      const result = TAG_WRAPPER.safeParse(candidate);
      expect(result, `candidate ${Object.prototype.toString.call(candidate)}`).toEqual({ success: true, data: 'original' });
    }
  });

  it('property: unsafe dispatch inputs always match the original schema result exactly', () => {
    fc.assert(fc.property(
      fc.oneof(
        fc.jsonValue({ maxDepth: 3 }),
        fc.constantFrom(...VERSION_VALUE_POOL),
        fc.tuple(fc.jsonValue({ maxDepth: 2 }), fc.constantFrom(...VERSION_VALUE_POOL))
          .map(([base, version]) => {
            if (typeof base !== 'object' || base === null || Array.isArray(base)) return base;
            const record = { ...(base as Record<string, unknown>) };
            if (version === undefined) delete record.eventFormatVersion;
            else record.eventFormatVersion = version;
            return record;
          }),
      ),
      (candidate) => {
        if (isSafeDispatchForTest(candidate, 5)) return;
        const wrapped = TAG_WRAPPER.safeParse(candidate);
        const original = ORIGINAL_TAG.safeParse(candidate);
        expect(wrapped.success).toBe(true);
        expect(original.success).toBe(true);
        if (wrapped.success && original.success) {
          expect(wrapped.data).toBe('original');
          expect(wrapped.data).toBe(original.data);
        }
      },
    ), { numRuns: 100 });
  });

  it('property: a safe fast-path hit matches the emitted schema output when it succeeds and the original otherwise', () => {
    const arbitraryCandidate: fc.Arbitrary<unknown> = fc.oneof(
      fc.constantFrom(...ALL_VALID_FIXTURES),
      fc.record({
        eventFormatVersion: fc.constant(5),
        ok: fc.boolean(),
        payload: fc.jsonValue({ maxDepth: 2 }),
      }),
    );
    fc.assert(fc.property(arbitraryCandidate, (candidate) => {
      if (!isSafeDispatchForTest(candidate, 5)) return;
      const emitted = EMITTED_TAG.safeParse(candidate);
      const wrapped = TAG_WRAPPER.safeParse(candidate);
      const original = ORIGINAL_TAG.safeParse(candidate);
      if (emitted.success) {
        expect(wrapped).toEqual(emitted);
      } else if (wrapped.success && original.success) {
        expect(wrapped.data).toBe(original.data);
      }
    }), { numRuns: 80 });
  });
});
