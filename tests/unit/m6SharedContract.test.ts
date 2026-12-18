import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds, formatSequenceId } from '../../src/simulation/core/ids';
import {
  M5_COMMAND_EVENT_CAPS,
  M5_COMMAND_KINDS,
  M5_REJECTION_CODES,
} from '../../src/simulation/core/m5Commands';
import { M5_EVENT_BUDGET_CLASSES } from '../../src/simulation/core/m5Types';
import * as M6Types from '../../src/simulation/core/m6Types';
import {
  M6_COMMAND_EVENT_CAPS,
  M6_COMMAND_KINDS,
  M6_ONLY_REJECTION_CODES,
  M6_REJECTION_CODES,
  m6CommandFingerprint,
  m6CommandSchema,
} from '../../src/simulation/core/m6Commands';
import * as CivicsTypes from '../../src/simulation/civics/types';
import * as CivicsStreams from '../../src/simulation/civics/streams';

const CHAR_A = 'character_0001';
const CHAR_B = 'character_0002';
const NATION_1 = formatSequenceId('nation', 1);
const NATION_2 = formatSequenceId('nation', 2);
const INSTITUTION_1 = formatSequenceId('institution', 1);
const WAR_1 = formatSequenceId('war', 1);
const PROJECT_1 = formatSequenceId('project', 1);
const S1 = 'shinobi-m3:settlement-s1';
const S2 = 'shinobi-m3:settlement-s2';
const S3 = 'shinobi-m3:settlement-s3';
const S4 = 'shinobi-m3:settlement-s4';
const CLAN = 'shinobi-m3:clan-s1-s3';
const KNOWLEDGE_01 = CivicsTypes.CIVICS_KNOWLEDGE_IDS[0];
const KNOWLEDGE_05 = CivicsTypes.CIVICS_KNOWLEDGE_IDS[4];
const BLUEPRINT_GRANARY = CivicsTypes.CIVICS_BLUEPRINT_IDS[0];
const PROVINCE_7 = 'shinobi-m3:province-p7';
const COMMAND_ID = 'command_000001';

type M6Ref = { kind: (typeof M6Types.M6_ENTITY_KINDS)[number]; id: string };

function canonicalRefs(refs: readonly M6Ref[]): M6Ref[] {
  const byKey = new Map<string, M6Ref>();
  for (const ref of refs) byKey.set(`${ref.kind}\u0000${ref.id}`, ref);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function char(id: string): M6Ref {
  return { kind: 'character', id };
}

interface EventDraft {
  sequence: number;
  type: string;
  budgetClass: (typeof M6Types.M6_EVENT_BUDGET_CLASSES)[number];
  commandExecutionId: string | null;
  participants: M6Ref[];
  causalRefs?: string[];
  payload: Record<string, unknown>;
}

function buildEvent(draft: EventDraft): Record<string, unknown> {
  return {
    eventFormatVersion: M6Types.M6_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', draft.sequence),
    monthIndex: 0,
    sequence: draft.sequence,
    participants: canonicalRefs(draft.participants),
    causalRefs: draft.causalRefs ?? [],
    visibility: 'objective',
    budgetClass: draft.budgetClass,
    commandExecutionId: draft.commandExecutionId,
    type: draft.type,
    payload: draft.payload,
  };
}

const HASH_HEX = 'a'.repeat(64);
const CONTENT_HASH = `sha256:${'b'.repeat(64)}`;

function validEventSamples(): Array<{ type: string; event: Record<string, unknown>; payload: Record<string, unknown> }> {
  const drafts: Array<{ type: string; draft: EventDraft }> = [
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
          sourceHistoryDigest: HASH_HEX,
          targetEngineVersion: M6Types.M6_ENGINE_VERSION,
          targetSchemaVersion: M6Types.M6_SCHEMA_VERSION,
          targetOrigin: 'new',
          targetContentVersion: M6Types.M6_CONTENT_PACK_VERSION,
          targetContentHash: CONTENT_HASH,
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
        commandExecutionId: COMMAND_ID,
        participants: [
          { kind: 'institution', id: INSTITUTION_1 },
          { kind: 'settlement', id: S1 },
          char(CHAR_A),
        ],
        payload: {
          institutionId: INSTITUTION_1,
          blueprintId: BLUEPRINT_GRANARY,
          settlementId: S1,
          founderCharacterId: CHAR_A,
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
        commandExecutionId: COMMAND_ID,
        participants: [{ kind: 'institution', id: INSTITUTION_1 }, char(CHAR_B)],
        payload: {
          institutionId: INSTITUTION_1,
          slotId: 'steward',
          previousHolderId: null,
          holderId: CHAR_B,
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
        commandExecutionId: COMMAND_ID,
        participants: [{ kind: 'institution', id: INSTITUTION_1 }],
        payload: {
          institutionId: INSTITUTION_1,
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
        commandExecutionId: COMMAND_ID,
        participants: [
          char(CHAR_B),
          { kind: 'province', id: PROVINCE_7 },
          { kind: 'settlement', id: 'shinobi-m6:settlement-v1' },
          { kind: 'settlement', id: S1 },
          { kind: 'office', id: 'shinobi-m6:office-authority-v1' },
          { kind: 'nation', id: NATION_1 },
        ],
        payload: {
          settlementId: 'shinobi-m6:settlement-v1',
          parentSettlementId: S1,
          provinceId: PROVINCE_7,
          governorCharacterId: CHAR_B,
          officeId: 'shinobi-m6:office-authority-v1',
          nationId: NATION_1,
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
          { kind: 'nation', id: NATION_1 },
          { kind: 'clan', id: CLAN },
          { kind: 'settlement', id: S1 },
          { kind: 'settlement', id: S2 },
          { kind: 'settlement', id: S3 },
        ],
        payload: {
          nationId: NATION_1,
          capitalSettlementId: S1,
          rulingClanId: CLAN,
          memberSettlementIds: [S1, S2, S3],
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
        commandExecutionId: COMMAND_ID,
        participants: [{ kind: 'nation', id: NATION_1 }],
        payload: { nationId: NATION_1, reason: 'annexed' },
      },
    },
    {
      type: 'settlement_nation_changed',
      draft: {
        sequence: 8,
        type: 'settlement_nation_changed',
        budgetClass: 'nation_monthly',
        commandExecutionId: COMMAND_ID,
        participants: [
          { kind: 'settlement', id: S1 },
          { kind: 'nation', id: NATION_1 },
          { kind: 'nation', id: NATION_2 },
        ],
        payload: {
          settlementId: S1,
          fromNationId: NATION_1,
          toNationId: NATION_2,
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
        commandExecutionId: COMMAND_ID,
        participants: [char(CHAR_A), char(CHAR_B), { kind: 'nation', id: NATION_1 }],
        payload: { nationId: NATION_1, previousRulerId: CHAR_A, rulerId: CHAR_B },
      },
    },
    {
      type: 'research_started',
      draft: {
        sequence: 10,
        type: 'research_started',
        budgetClass: 'public_command',
        commandExecutionId: COMMAND_ID,
        participants: [
          { kind: 'project', id: PROJECT_1 },
          { kind: 'institution', id: INSTITUTION_1 },
          { kind: 'knowledge', id: KNOWLEDGE_05 },
          char(CHAR_A),
        ],
        payload: {
          projectId: PROJECT_1,
          institutionId: INSTITUTION_1,
          knowledgeId: KNOWLEDGE_05,
          scholarIds: [CHAR_A],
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
        commandExecutionId: COMMAND_ID,
        participants: [{ kind: 'project', id: PROJECT_1 }],
        payload: { projectId: PROJECT_1, reason: 'stalled' },
      },
    },
    {
      type: 'knowledge_invented',
      draft: {
        sequence: 12,
        type: 'knowledge_invented',
        budgetClass: 'initialization',
        commandExecutionId: null,
        participants: [{ kind: 'knowledge', id: KNOWLEDGE_01 }, char(CHAR_A)],
        payload: {
          knowledgeId: KNOWLEDGE_01,
          origin: 'initial',
          inventorId: null,
          projectId: null,
          carrierIds: [CHAR_A],
        },
      },
    },
    {
      type: 'knowledge_transmitted',
      draft: {
        sequence: 13,
        type: 'knowledge_transmitted',
        budgetClass: 'knowledge_monthly',
        commandExecutionId: COMMAND_ID,
        participants: [
          { kind: 'knowledge', id: KNOWLEDGE_01 },
          char(CHAR_A),
          char(CHAR_B),
        ],
        payload: {
          knowledgeId: KNOWLEDGE_01,
          learnerId: CHAR_B,
          teacherId: CHAR_A,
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
        commandExecutionId: COMMAND_ID,
        participants: [{ kind: 'knowledge', id: KNOWLEDGE_01 }],
        payload: { knowledgeId: KNOWLEDGE_01, reason: 'carriers_dead' },
      },
    },
    {
      type: 'war_declared',
      draft: {
        sequence: 15,
        type: 'war_declared',
        budgetClass: 'public_command',
        commandExecutionId: COMMAND_ID,
        participants: [
          { kind: 'war', id: WAR_1 },
          { kind: 'nation', id: NATION_1 },
          { kind: 'nation', id: NATION_2 },
        ],
        payload: {
          warId: WAR_1,
          aggressorNationId: NATION_1,
          defenderNationId: NATION_2,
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
        commandExecutionId: COMMAND_ID,
        participants: [
          { kind: 'war', id: WAR_1 },
          { kind: 'nation', id: NATION_1 },
          { kind: 'settlement', id: S4 },
        ],
        payload: {
          warId: WAR_1,
          advantageNationId: NATION_1,
          frontSettlementId: S4,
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
        commandExecutionId: COMMAND_ID,
        participants: [{ kind: 'war', id: WAR_1 }, { kind: 'nation', id: NATION_1 }],
        payload: { warId: WAR_1, nationId: NATION_1, foodShort: true, materialsShort: false },
      },
    },
    {
      type: 'war_ended',
      draft: {
        sequence: 18,
        type: 'war_ended',
        budgetClass: 'war_monthly',
        commandExecutionId: COMMAND_ID,
        participants: [
          { kind: 'war', id: WAR_1 },
          { kind: 'nation', id: NATION_1 },
          { kind: 'settlement', id: S4 },
        ],
        payload: {
          warId: WAR_1,
          outcome: 'victory',
          winnerNationId: NATION_1,
          transferredSettlementId: S4,
          indemnityCurrency: M6Types.M6_WAR_INDEMNITY_MAX,
          truceUntilMonthIndex: M6Types.M6_TRUCE_MONTHS_VICTORY,
          cost: { foodA: 4, matsA: 1, foodD: 4, matsD: 1, casualtiesA: 2, casualtiesD: 6 },
        },
      },
    },
  ];
  return drafts.map(({ type, draft }) => ({
    type,
    event: buildEvent(draft),
    payload: draft.payload,
  }));
}

describe('M6 frozen versions, capacity and content constants', () => {
  it('freezes every version constant', () => {
    expect(M6Types.M6_ENGINE_VERSION).toBe('0.8.0');
    expect(M6Types.M6_SCHEMA_VERSION).toBe(8);
    expect(M6Types.M6_EVENT_FORMAT_VERSION).toBe(6);
    expect(M6Types.M6_CONTENT_PACK_ID).toBe('shinobi-m6');
    expect(M6Types.M6_CONTENT_VERSION).toBe('1.0.0');
    expect(M6Types.M6_CONTENT_PACK_VERSION).toBe('shinobi-m6@1.0.0');
    expect(M6Types.M6_DURABLE_FORMAT_VERSION).toBe(5);
    expect(M6Types.M6_PORTABLE_HISTORY_FORMAT_VERSION).toBe(5);
    expect(M6Types.M6_PORTABLE_OUTER_FORMAT_VERSION).toBe(1);
  });

  it('freezes D32 capacity, settlement caps and migration bounds', () => {
    expect(M6Types.M6_MAX_CHARACTER_RECORDS).toBe(512);
    expect(M6Types.M6_MAX_LIVING_CHARACTERS).toBe(128);
    expect(M6Types.M6_MAX_CLANS).toBe(4);
    expect(M6Types.M6_MAX_DELEGATIONS).toBe(64);
    expect(M6Types.M6_MAX_OFFICE_MEMBERSHIPS).toBe(512 * 10);
    expect(M6Types.M6_MIN_SETTLEMENTS).toBe(6);
    expect(M6Types.M6_MAX_SETTLEMENTS).toBe(10);
    expect(M6Types.M6_MAX_SETTLEMENTS_PER_PROVINCE).toBe(2);
    expect(M6Types.M6_MAX_VILLAGES).toBe(4);
    expect(M6Types.M6_MAX_INSTITUTIONS).toBe(30);
    expect(M6Types.M6_MAX_NATIONS).toBe(8);
    expect(M6Types.M6_INITIAL_NATION_COUNT).toBe(2);
    expect(M6Types.M6_MAX_WARS).toBe(4);
    expect(M6Types.M6_MAX_TRUCES).toBe(16);
    expect(M6Types.M6_MAX_KNOWLEDGE_ENTRIES).toBe(12);
    expect(M6Types.M6_INITIAL_KNOWN_KNOWLEDGE_COUNT).toBe(4);
    expect(M6Types.M6_MAX_KNOWLEDGE_CARRIERS).toBe(8);
    expect(M6Types.M6_MAX_RESEARCH_PROJECTS).toBe(10);
    expect(M6Types.M6_MAX_NPC_INSTITUTION_FOUNDINGS_PER_MONTH).toBe(2);
    expect(M6Types.M6_MAX_MIGRATION_EVENTS).toBe(35 + 1 + 6);
    expect(M6Types.M6_MAX_MIGRATION_SOURCE_MONTH_EVENTS).toBe(1_850);
    expect(M6Types.M6_MAX_EVENTS).toBe(2_050);
    expect(M6Types.M6_TOTAL_CURRENCY).toBe(144);
    expect(M6Types.M6_INITIAL_TOTAL_POPULATION).toBe(6_000);
  });

  it('freezes the tunable knobs and every §3.4 game constant', () => {
    expect(M6Types.M6_EMERGENCE_BP).toBe(1_500);
    expect(M6Types.M6_NPC_FOUNDING_BP).toBe(120);
    expect(M6Types.M6_SECESSION_BP).toBe(800);
    expect(M6Types.M6_NPC_WAR_BP).toBe(250);
    expect(M6Types.M6_BREAKTHROUGH_BASE_BP).toBe(3_500);
    expect(M6Types.M6_ADULT_AGE_MONTHS).toBe(192);
    expect(M6Types.M6_RESEARCH_MIN_SKILL_XP).toBe(60);
    expect(M6Types.M6_FOUNDING_COST_CURRENCY).toBe(12);
    expect(M6Types.M6_FOUNDING_COST_FOOD).toBe(12);
    expect(M6Types.M6_FOUNDING_MIGRANTS).toBe(200);
    expect(M6Types.M6_FOUNDING_PARENT_MIN_POPULATION).toBe(600);
    expect(M6Types.M6_FOUNDING_PARENT_MIN_POPULATION_AFTER).toBe(400);
    expect(M6Types.M6_FOUNDING_PARENT_MIN_POPULATION - M6Types.M6_FOUNDING_MIGRANTS)
      .toBe(M6Types.M6_FOUNDING_PARENT_MIN_POPULATION_AFTER);
    expect(M6Types.M6_VILLAGE_RATES).toEqual({
      food: { production: 8, consumption: 4 },
      materials: { production: 2, consumption: 1 },
      currency: { production: 0, consumption: 0 },
    });
    expect(M6Types.M6_MAX_VILLAGE_FOUNDINGS_PER_MONTH).toBe(1);
    expect(M6Types.M6_PARENT_FOUNDING_COOLDOWN_MONTHS).toBe(12);
    expect(M6Types.M6_INITIAL_LEGITIMACY_BP).toBe(6_000);
    expect(M6Types.M6_MIN_LEGITIMACY_BP).toBe(0);
    expect(M6Types.M6_MAX_LEGITIMACY_BP).toBe(10_000);
    expect(M6Types.M6_SECESSION_LEGITIMACY_THRESHOLD_BP).toBe(3_000);
    expect(M6Types.M6_SECESSION_LEGITIMACY_THRESHOLD_LAW_CODES_BP).toBe(2_000);
    expect(M6Types.M6_WAR_SCORE_LIMIT).toBe(3);
    expect(M6Types.M6_WAR_EXHAUSTION_MONTHS).toBe(24);
    expect(M6Types.M6_NATION_COLLAPSE_VACANT_MONTHS).toBe(3);
    expect(M6Types.M6_TRUCE_MONTHS_VICTORY).toBe(24);
    expect(M6Types.M6_TRUCE_MONTHS_OTHER).toBe(12);
    expect(M6Types.M6_WAR_SUPPLY_FOOD).toBe(4);
    expect(M6Types.M6_WAR_SUPPLY_MATERIALS).toBe(1);
    expect(M6Types.M6_WAR_SUPPLY_FOOD_WITH_SUPPLY_TRAINS).toBe(3);
    expect(M6Types.M6_WAR_INDEMNITY_MAX).toBe(6);
    expect(M6Types.M6_WAR_CASUALTY_BP_LOSER).toBe(300);
    expect(M6Types.M6_WAR_CASUALTY_BP_WINNER).toBe(100);
    expect(M6Types.M6_WAR_CASUALTY_DIVISOR).toBe(10_000);
  });

  it('freezes the resource ids, frozen settlement provinces and 6 RNG streams', () => {
    expect([...M6Types.M6_RESOURCE_IDS]).toEqual([
      'shinobi-m3:resource-food',
      'shinobi-m3:resource-materials',
      'shinobi-m3:resource-currency',
    ]);
    expect(M6Types.M6_FROZEN_SETTLEMENT_PROVINCE_BY_ID).toEqual({
      'shinobi-m3:settlement-s1': 'shinobi-m1:location-hidden-leaf',
      'shinobi-m3:settlement-s2': 'shinobi-m1:location-river-crossing',
      'shinobi-m3:settlement-s3': 'shinobi-m1:location-training-ground',
      'shinobi-m3:settlement-s4': 'shinobi-m3:province-p4',
      'shinobi-m3:settlement-s5': 'shinobi-m3:province-p5',
      'shinobi-m3:settlement-s6': 'shinobi-m3:province-p6',
    });
    expect([...CivicsStreams.M6_RNG_STREAM_NAMES]).toEqual([
      'm6_institution',
      'm6_village',
      'm6_secession',
      'm6_war_declare',
      'm6_war_campaign',
      'm6_research',
    ]);
    expect(Object.values(CivicsStreams.M6_RNG_STREAMS).sort()).toEqual(
      [...CivicsStreams.M6_RNG_STREAM_NAMES].sort(),
    );
    expect(new Set(CivicsStreams.M6_RNG_STREAM_NAMES).size).toBe(6);
  });

  it('freezes the civics blueprint, knowledge and prerequisite tables', () => {
    expect([...CivicsTypes.CIVICS_BLUEPRINT_IDS]).toEqual([
      'shinobi-m6:blueprint-granary',
      'shinobi-m6:blueprint-workshop',
      'shinobi-m6:blueprint-academy',
      'shinobi-m6:blueprint-archive',
      'shinobi-m6:blueprint-garrison',
      'shinobi-m6:blueprint-council',
    ]);
    expect([...CivicsTypes.CIVICS_KNOWLEDGE_IDS]).toEqual(
      Array.from({ length: 12 }, (_, index) => `shinobi-m6:knowledge-${String(index + 1).padStart(2, '0')}`),
    );
    expect([...CivicsTypes.CIVICS_INITIAL_KNOWLEDGE_IDS]).toEqual(
      CivicsTypes.CIVICS_KNOWLEDGE_IDS.slice(0, 4),
    );
    const id = (serial: number) => `shinobi-m6:knowledge-${String(serial).padStart(2, '0')}`;
    expect(CivicsTypes.CIVICS_KNOWLEDGE_PREREQUISITES).toEqual({
      [id(1)]: [],
      [id(2)]: [],
      [id(3)]: [],
      [id(4)]: [],
      [id(5)]: [id(1)],
      [id(6)]: [id(2)],
      [id(7)]: [id(4)],
      [id(8)]: [id(4)],
      [id(9)]: [id(3)],
      [id(10)]: [id(3), id(9)],
      [id(11)]: [id(3)],
      [id(12)]: [id(11)],
    });
    expect(CivicsTypes.CIVICS_BLUEPRINT_SLOT_IDS).toEqual({
      'shinobi-m6:blueprint-granary': ['steward'],
      'shinobi-m6:blueprint-workshop': ['steward'],
      'shinobi-m6:blueprint-academy': ['scholar-1', 'scholar-2'],
      'shinobi-m6:blueprint-archive': ['keeper'],
      'shinobi-m6:blueprint-garrison': ['captain'],
      'shinobi-m6:blueprint-council': ['speaker'],
    });
    expect(CivicsTypes.CIVICS_BLUEPRINT_REQUIRED_KNOWLEDGE).toEqual({
      'shinobi-m6:blueprint-granary': null,
      'shinobi-m6:blueprint-workshop': null,
      'shinobi-m6:blueprint-academy': null,
      'shinobi-m6:blueprint-archive': id(3),
      'shinobi-m6:blueprint-garrison': null,
      'shinobi-m6:blueprint-council': null,
    });
    expect([...CivicsTypes.CIVICS_INSTITUTION_STATUSES]).toEqual(['active', 'declining']);
    expect([...CivicsTypes.CIVICS_KNOWLEDGE_STATUSES]).toEqual(['known', 'unknown', 'lost']);
    expect(CivicsTypes.CIVICS_VILLAGE_MUTUALLY_EXCLUSIVE_GROUP_ID).toBe('shinobi-m3:authority-office');
    expect([1, 2, 3, 4].map(CivicsTypes.civicsVillageSettlementId)).toEqual([
      'shinobi-m6:settlement-v1',
      'shinobi-m6:settlement-v2',
      'shinobi-m6:settlement-v3',
      'shinobi-m6:settlement-v4',
    ]);
    expect([1, 2, 3, 4].map(CivicsTypes.civicsVillageOfficeId)).toEqual([
      'shinobi-m6:office-authority-v1',
      'shinobi-m6:office-authority-v2',
      'shinobi-m6:office-authority-v3',
      'shinobi-m6:office-authority-v4',
    ]);
  });
});

describe('M6 event catalog and strict schemas', () => {
  it('freezes 18 new event types, 18 budget classes and the closed entity kinds', () => {
    expect([...M6Types.M6_EVENT_TYPES]).toEqual([
      'world_upgraded', 'institution_founded', 'institution_role_changed',
      'institution_status_changed', 'village_founded', 'nation_formed',
      'nation_dissolved', 'settlement_nation_changed', 'nation_ruler_changed',
      'research_started', 'research_cancelled', 'knowledge_invented',
      'knowledge_transmitted', 'knowledge_lost', 'war_declared',
      'war_campaign_resolved', 'war_supply_shortage', 'war_ended',
    ]);
    expect(M6Types.M6_EVENT_BUDGET_CLASSES).toHaveLength(18);
    expect(new Set(M6Types.M6_EVENT_BUDGET_CLASSES).size).toBe(18);
    for (const budgetClass of M5_EVENT_BUDGET_CLASSES) {
      expect(M6Types.M6_EVENT_BUDGET_CLASSES).toContain(budgetClass);
    }
    expect([...M6Types.M6_EVENT_BUDGET_CLASSES].slice(-5)).toEqual([
      'institution_monthly', 'village_monthly', 'knowledge_monthly',
      'nation_monthly', 'war_monthly',
    ]);
    expect([...M6Types.M6_ENTITY_KINDS]).toEqual([
      'character', 'province', 'settlement', 'account', 'office', 'clan',
      'contract', 'delegation', 'nation', 'institution', 'knowledge', 'war', 'project',
    ]);
  });

  it('accepts one strict sample for each of the 18 event types', () => {
    const samples = validEventSamples();
    expect(samples.map((sample) => sample.type)).toEqual([...M6Types.M6_EVENT_TYPES]);
    for (const sample of samples) {
      const parsed = M6Types.m6EmittedEventSchema.safeParse(sample.event);
      expect(parsed.success, `${sample.type}: ${parsed.success ? '' : parsed.error.message}`).toBe(true);
      const archived = M6Types.m6ArchiveEventSchema.safeParse(sample.event);
      expect(archived.success).toBe(true);
    }
    expect(M6Types.m6EntityRefSchema.safeParse({ kind: 'nation', id: NATION_1 }).success).toBe(true);
    expect(M6Types.m6EntityRefSchema.safeParse({ kind: 'unknown-kind', id: NATION_1 }).success).toBe(false);
  });

  it('rejects extra fields, missing fields and a wrong format version for every event type', () => {
    for (const sample of validEventSamples()) {
      const extra = structuredClone(sample.event) as { payload: Record<string, unknown> };
      extra.payload.unexpected = true;
      expect(M6Types.m6EmittedEventSchema.safeParse(extra).success, `${sample.type} extra field`).toBe(false);

      for (const key of Object.keys(sample.payload)) {
        const missing = structuredClone(sample.event) as { payload: Record<string, unknown> };
        delete missing.payload[key];
        expect(M6Types.m6EmittedEventSchema.safeParse(missing).success, `${sample.type} missing ${key}`).toBe(false);
      }

      for (const wrongFormat of [4, 5, 7]) {
        const wrong = { ...structuredClone(sample.event), eventFormatVersion: wrongFormat };
        expect(M6Types.m6EmittedEventSchema.safeParse(wrong).success, `${sample.type} format ${wrongFormat}`).toBe(false);
      }
    }
  });

  it('rejects non-canonical participants, wrong budget classes and missing command execution ids', () => {
    const samples = new Map(validEventSamples().map((sample) => [sample.type, sample.event]));

    const ruler = structuredClone(samples.get('nation_ruler_changed')!) as { participants: M6Ref[] };
    ruler.participants = [...ruler.participants].reverse();
    expect(M6Types.m6EmittedEventSchema.safeParse(ruler).success).toBe(false);

    const duplicated = structuredClone(samples.get('knowledge_transmitted')!) as { participants: M6Ref[] };
    duplicated.participants = [
      { kind: 'knowledge', id: KNOWLEDGE_01 },
      char(CHAR_A),
      char(CHAR_A),
    ];
    expect(M6Types.m6EmittedEventSchema.safeParse(duplicated).success).toBe(false);

    const wrongClass = { ...structuredClone(samples.get('war_campaign_resolved')!), budgetClass: 'public_command' };
    expect(M6Types.m6EmittedEventSchema.safeParse(wrongClass).success).toBe(false);

    const missingCommand = { ...structuredClone(samples.get('institution_founded')!), commandExecutionId: null };
    expect(M6Types.m6EmittedEventSchema.safeParse(missingCommand).success).toBe(false);

    const initWithCommand = { ...structuredClone(samples.get('nation_formed')!), commandExecutionId: COMMAND_ID };
    expect(M6Types.m6EmittedEventSchema.safeParse(initWithCommand).success).toBe(false);

    const warPeace = structuredClone(samples.get('war_ended')!) as {
      payload: Record<string, unknown>;
      budgetClass: string;
      participants: M6Ref[];
      commandExecutionId: string | null;
    };
    warPeace.payload = {
      warId: WAR_1,
      outcome: 'white_peace',
      winnerNationId: null,
      transferredSettlementId: null,
      indemnityCurrency: 0,
      truceUntilMonthIndex: M6Types.M6_TRUCE_MONTHS_OTHER,
      cost: { foodA: 4, matsA: 1, foodD: 4, matsD: 1, casualtiesA: 2, casualtiesD: 6 },
    };
    warPeace.budgetClass = 'public_command';
    warPeace.commandExecutionId = COMMAND_ID;
    warPeace.participants = canonicalRefs([{ kind: 'war', id: WAR_1 }]);
    expect(M6Types.m6EmittedEventSchema.safeParse(warPeace).success).toBe(true);
    expect(M6Types.m6EmittedEventSchema.safeParse({ ...warPeace, budgetClass: 'war_monthly' }).success).toBe(false);
  });

  it('bounds war_ended truce by outcome: 24 months for victory-class (victory, annexed), 12 for every other outcome', () => {
    const warOutcomes = ['victory', 'white_peace', 'exhaustion', 'collapse', 'annexed'] as const;
    type WarOutcome = (typeof warOutcomes)[number];
    const sample = validEventSamples().find((entry) => entry.type === 'war_ended')!.event;
    const buildWarEnded = (outcome: WarOutcome, truceUntilMonthIndex: number, monthIndex = 10) => {
      const event = structuredClone(sample) as {
        monthIndex: number;
        payload: Record<string, unknown>;
        budgetClass: string;
        participants: M6Ref[];
      };
      event.monthIndex = monthIndex;
      const winnerNationId = outcome === 'victory' || outcome === 'annexed' ? NATION_1 : null;
      const transferredSettlementId = outcome === 'victory' ? S4 : null;
      event.payload = {
        warId: WAR_1,
        outcome,
        winnerNationId,
        transferredSettlementId,
        indemnityCurrency: winnerNationId === null ? 0 : M6Types.M6_WAR_INDEMNITY_MAX,
        truceUntilMonthIndex,
        cost: { foodA: 4, matsA: 1, foodD: 4, matsD: 1, casualtiesA: 2, casualtiesD: 6 },
      };
      event.budgetClass = outcome === 'white_peace' ? 'public_command' : 'war_monthly';
      event.participants = canonicalRefs([
        { kind: 'war', id: WAR_1 },
        ...(winnerNationId === null ? [] : [{ kind: 'nation' as const, id: winnerNationId }]),
        ...(transferredSettlementId === null ? [] : [{ kind: 'settlement' as const, id: transferredSettlementId }]),
      ]);
      return event;
    };

    for (const outcome of ['victory', 'annexed'] as const) {
      expect(M6Types.m6EmittedEventSchema.safeParse(buildWarEnded(outcome, 10 + 24)).success, `${outcome} at +24`).toBe(true);
      expect(M6Types.m6EmittedEventSchema.safeParse(buildWarEnded(outcome, 10 + 25)).success, `${outcome} at +25`).toBe(false);
    }
    for (const outcome of ['white_peace', 'exhaustion', 'collapse'] as const) {
      expect(M6Types.m6EmittedEventSchema.safeParse(buildWarEnded(outcome, 10 + 12)).success, `${outcome} at +12`).toBe(true);
      expect(M6Types.m6EmittedEventSchema.safeParse(buildWarEnded(outcome, 10 + 13)).success, `${outcome} at +13`).toBe(false);
    }
    for (const outcome of warOutcomes) {
      expect(M6Types.m6EmittedEventSchema.safeParse(buildWarEnded(outcome, 10)).success, `${outcome} at month`).toBe(false);
      expect(M6Types.m6EmittedEventSchema.safeParse(buildWarEnded(outcome, 9)).success, `${outcome} before month`).toBe(false);
    }
    fc.assert(fc.property(
      fc.oneof(
        { weight: 2, arbitrary: fc.constant('annexed' as const) },
        { weight: 1, arbitrary: fc.constantFrom(...warOutcomes) },
      ),
      fc.integer({ min: 2, max: 100_000 }),
      fc.integer({ min: -2, max: 30 }),
      (outcome, monthIndex, delta) => {
        const maxTruce = outcome === 'victory' || outcome === 'annexed'
          ? M6Types.M6_TRUCE_MONTHS_VICTORY
          : M6Types.M6_TRUCE_MONTHS_OTHER;
        const parsed = M6Types.m6EmittedEventSchema.safeParse(
          buildWarEnded(outcome, monthIndex + delta, monthIndex),
        );
        expect(parsed.success, `${outcome} month=${monthIndex} delta=${delta}`).toBe(delta > 0 && delta <= maxTruce);
      },
    ), { seed: 20261218, numRuns: 100 });
  });

  it('rejects a canonical event larger than 4,096 UTF-8 bytes', () => {
    const longId = (prefix: string, index: number) => `${prefix}${String(index).padStart(2, '0')}${'x'.repeat(60)}`;
    const members = Array.from({ length: 10 }, (_, index) => longId('m', index)).sort(compareStableIds);
    const longEventId = (index: number) => `evt_${String(index).padStart(2, '0')}${'z'.repeat(30)}`;
    const oversized = buildEvent({
      sequence: 99,
      type: 'nation_formed',
      budgetClass: 'initialization',
      commandExecutionId: null,
      participants: [
        { kind: 'nation', id: longId('n', 1) },
        { kind: 'clan', id: longId('c', 1) },
        ...members.map((member) => ({ kind: 'settlement' as const, id: member })),
      ],
      causalRefs: Array.from({ length: 64 }, (_, index) => longEventId(index)),
      payload: {
        nationId: longId('n', 1),
        capitalSettlementId: members[0]!,
        rulingClanId: longId('c', 1),
        memberSettlementIds: members,
        reason: 'initial',
      },
    });
    expect(new TextEncoder().encode(canonicalJson(oversized)).byteLength).toBeGreaterThan(4_096);
    const parsed = M6Types.m6EmittedEventSchema.safeParse(oversized);
    expect(parsed.success).toBe(false);
    if (!parsed.success) {
      const messages: string[] = [];
      const collect = (issues: readonly unknown[]): void => {
        for (const issue of issues) {
          if (Array.isArray(issue)) {
            collect(issue);
            continue;
          }
          const record = issue as { message?: unknown; errors?: unknown[] };
          if (typeof record.message === 'string') messages.push(record.message);
          if (Array.isArray(record.errors)) collect(record.errors);
        }
      };
      collect(parsed.error.issues);
      expect(messages.some((message) => message.includes('4,096'))).toBe(true);
    }
  });

  it('keeps the M5 event bridge for re-emitted lower-format events under format 6', () => {
    const bridged = {
      eventFormatVersion: M6Types.M6_EVENT_FORMAT_VERSION,
      id: formatSequenceId('evt', 1),
      monthIndex: 0,
      sequence: 1,
      participants: [char(CHAR_A)],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'initialization',
      commandExecutionId: null,
      type: 'character_initialized',
      payload: {
        characterId: CHAR_A,
        templateId: 'shinobi-m5:character-01',
        clanId: null,
        officeMembershipOfficeIds: [],
        bloodlineId: null,
        professionId: null,
      },
    };
    expect(M6Types.m6EmittedEventSchema.safeParse(bridged).success).toBe(true);
    expect(M6Types.m6EmittedEventSchema.safeParse({ ...bridged, payload: { unexpected: true } }).success).toBe(false);
    expect(M6Types.m6EmittedEventSchema.safeParse({
      ...bridged,
      payload: { characterId: CHAR_A, templateId: 'shinobi-m5:character-01' },
    }).success).toBe(false);
    // The v6 world_upgraded marker must use its dedicated schema.
    const v5MarkerAsBridge = {
      ...bridged,
      type: 'world_upgraded',
      payload: {},
    };
    expect(M6Types.m6EmittedEventSchema.safeParse(v5MarkerAsBridge).success).toBe(false);
  });
});

describe('M6 command catalog, strict payloads and rejection codes', () => {
  const validCommands: Record<string, Record<string, unknown>> = {
    found_village: {
      commandId: 'cmd_found_village', actorId: CHAR_A, expectedRevision: 0, kind: 'found_village',
      payload: {
        actingCharacterId: CHAR_A,
        parentSettlementId: S1,
        provinceId: PROVINCE_7,
        governorCharacterId: CHAR_B,
      },
    },
    found_institution: {
      commandId: 'cmd_found_institution', actorId: CHAR_A, expectedRevision: 0, kind: 'found_institution',
      payload: { actingCharacterId: CHAR_A, settlementId: S1, blueprintId: BLUEPRINT_GRANARY },
    },
    start_research: {
      commandId: 'cmd_start_research', actorId: CHAR_A, expectedRevision: 0, kind: 'start_research',
      payload: { actingCharacterId: CHAR_A, institutionId: INSTITUTION_1, knowledgeId: KNOWLEDGE_05 },
    },
    declare_war: {
      commandId: 'cmd_declare_war', actorId: CHAR_A, expectedRevision: 0, kind: 'declare_war',
      payload: { actingCharacterId: CHAR_A, targetNationId: NATION_2 },
    },
    propose_peace: {
      commandId: 'cmd_propose_peace', actorId: CHAR_A, expectedRevision: 0, kind: 'propose_peace',
      payload: { actingCharacterId: CHAR_A, warId: WAR_1 },
    },
  };

  it('appends exactly 5 new command kinds and keeps every M5 kind', () => {
    expect([...M6_COMMAND_KINDS]).toEqual([
      ...M5_COMMAND_KINDS,
      'found_village', 'found_institution', 'start_research', 'declare_war', 'propose_peace',
    ]);
    expect(Object.keys(M6_COMMAND_EVENT_CAPS).sort(compareStableIds))
      .toEqual([...M6_COMMAND_KINDS].sort(compareStableIds));
    for (const kind of M5_COMMAND_KINDS) {
      if (kind === 'start_combat' || kind === 'advance') continue;
      expect(M6_COMMAND_EVENT_CAPS[kind]).toBe(M5_COMMAND_EVENT_CAPS[kind]);
    }
    expect(M6_COMMAND_EVENT_CAPS.start_combat).toBe(342);
    expect(M6_COMMAND_EVENT_CAPS.advance).toBe(M6Types.M6_MAX_ADVANCE_RESULT_EVENTS);
    expect(M6_COMMAND_EVENT_CAPS.advance).toBe(1_230_000);
    expect(M6_COMMAND_EVENT_CAPS.found_village).toBe(1);
    expect(M6_COMMAND_EVENT_CAPS.found_institution).toBe(3);
    expect(M6_COMMAND_EVENT_CAPS.start_research).toBe(1);
    expect(M6_COMMAND_EVENT_CAPS.declare_war).toBe(1);
    expect(M6_COMMAND_EVENT_CAPS.propose_peace).toBe(1);
  });

  it('freezes the 18 M6-only rejection codes disjoint from the M5 list', () => {
    expect([...M6_ONLY_REJECTION_CODES]).toEqual([
      'FOUNDING_SITE_INVALID', 'FOUNDING_POPULATION_TOO_LOW', 'SETTLEMENT_CAP',
      'PROVINCE_SETTLEMENT_CAP', 'FOUNDING_COOLDOWN', 'NO_ELIGIBLE_GOVERNOR',
      'INSUFFICIENT_STOCK', 'BLUEPRINT_LOCKED', 'INSTITUTION_CAP', 'INSTITUTION_EXISTS',
      'KNOWLEDGE_NOT_RESEARCHABLE', 'RESEARCH_SLOT_BUSY', 'NOT_NATION_RULER',
      'NATION_AT_WAR', 'WAR_TRUCE_ACTIVE', 'NATIONS_NOT_ADJACENT', 'WAR_NOT_FOUND',
      'PEACE_REFUSED',
    ]);
    expect(M6_ONLY_REJECTION_CODES).toHaveLength(18);
    expect(M6_REJECTION_CODES).toEqual([...M5_REJECTION_CODES, ...M6_ONLY_REJECTION_CODES]);
    expect(new Set(M6_REJECTION_CODES).size).toBe(M6_REJECTION_CODES.length);
    fc.assert(fc.property(fc.constantFrom(...M5_REJECTION_CODES), (code) => {
      expect(M6_ONLY_REJECTION_CODES).not.toContain(code);
    }), { seed: 20261217, numRuns: 50 });
  });

  it('accepts strict payloads for the 5 new commands and existing M5 commands', () => {
    for (const [kind, command] of Object.entries(validCommands)) {
      const parsed = m6CommandSchema.safeParse(command);
      expect(parsed.success, `${kind}: ${parsed.success ? '' : parsed.error.message}`).toBe(true);
    }
    expect(m6CommandSchema.safeParse({
      commandId: 'cmd_focus', actorId: CHAR_A, expectedRevision: 4, kind: 'set_focus',
      payload: { characterId: null },
    }).success).toBe(true);
    const selfGovernor = structuredClone(validCommands.found_village!) as { payload: Record<string, unknown> };
    selfGovernor.payload.governorCharacterId = CHAR_A;
    expect(m6CommandSchema.safeParse(selfGovernor).success).toBe(false);
    const extraField = structuredClone(validCommands.declare_war!) as { payload: Record<string, unknown> };
    extraField.payload.extra = true;
    expect(m6CommandSchema.safeParse(extraField).success).toBe(false);
  });

  it('rejects extra and missing payload fields for all 5 new commands', () => {
    for (const [kind, command] of Object.entries(validCommands)) {
      const payload = command.payload as Record<string, unknown>;
      for (const key of Object.keys(payload)) {
        const missing = structuredClone(command) as { payload: Record<string, unknown> };
        delete missing.payload[key];
        expect(m6CommandSchema.safeParse(missing).success, `${kind} missing ${key}`).toBe(false);
      }
      for (const key of Object.keys(payload)) {
        const extra = structuredClone(command) as { payload: Record<string, unknown> };
        extra.payload[`${key}Extra`] = 1;
        expect(m6CommandSchema.safeParse(extra).success, `${kind} extra ${key}Extra`).toBe(false);
      }
      expect(m6CommandSchema.safeParse({ ...command, unexpected: true }).success, `${kind} top-level extra`).toBe(false);
    }
  });

  it('fingerprints command intent without the expected revision', () => {
    const base = validCommands.found_institution!;
    const fingerprint = m6CommandFingerprint(m6CommandSchema.parse(base) as never);
    expect(fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(m6CommandFingerprint(m6CommandSchema.parse({ ...base, expectedRevision: 99 }) as never)).toBe(fingerprint);
    const changed = structuredClone(base) as { payload: { blueprintId: string } };
    changed.payload.blueprintId = CivicsTypes.CIVICS_BLUEPRINT_IDS[1]!;
    expect(m6CommandFingerprint(m6CommandSchema.parse(changed) as never)).not.toBe(fingerprint);
  });
});
