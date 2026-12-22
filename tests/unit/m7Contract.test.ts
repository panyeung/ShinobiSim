import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { MAX_MONTHS_PER_COMMAND } from '../../src/simulation/core/types';
import {
  M5_COMMAND_KINDS,
} from '../../src/simulation/core/m5Commands';
import { M5_MAX_ORDINARY_COMMAND_EVENTS } from '../../src/simulation/core/m5Types';
import {
  M6_COMMAND_EVENT_CAPS,
  M6_COMMAND_KINDS,
  M6_ONLY_REJECTION_CODES,
  M6_REJECTION_CODES,
  m6CommandSchema,
} from '../../src/simulation/core/m6Commands';
import { M6_EVENT_BUDGET_CLASSES, M6_MAX_EVENTS } from '../../src/simulation/core/m6Types';
import * as M7Types from '../../src/simulation/core/m7Types';
import {
  createM7WorldStateSchema,
  deriveM7ControllerId,
  deriveM7WorldId,
} from '../../src/simulation/core/m7State';
import {
  M7_COMMAND_EVENT_CAPS,
  M7_COMMAND_KINDS,
  M7_ONLY_REJECTION_CODES,
  M7_REJECTION_CODES,
  m7CommandFingerprint,
  m7CommandSchema,
} from '../../src/simulation/core/m7Commands';
import * as SupernaturalTypes from '../../src/simulation/supernatural/types';
import * as SupernaturalStreams from '../../src/simulation/supernatural/streams';

const ROOT = process.cwd();
const HASH_HEX = 'a'.repeat(64);
const CONTENT_HASH = `sha256:${'b'.repeat(64)}`;
const COMMAND_ID = 'command_000001';
const CHAR_A = 'character_0001';
const CHAR_B = 'character_0002';
const PROVINCE_7 = 'shinobi-m3:province-p7';
const S1 = 'shinobi-m3:settlement-s1';
const RUIN_1 = formatSequenceId('ruin', 1);
const ARTIFACT_1 = formatSequenceId('artifact', 1);
const CREATURE_1 = formatSequenceId('creature', 1);
const PACT_1 = formatSequenceId('pact', 1);
const REALM_1 = formatSequenceId('realm', 1);
const BREAKTHROUGH_1 = formatSequenceId('breakthrough', 1);
const PATH_1 = 'shinobi-m7:path-spirit-awakening';

type M7Ref = { kind: (typeof M7Types.M7_ENTITY_KINDS)[number]; id: string };

function canonicalRefs(refs: readonly M7Ref[]): M7Ref[] {
  const byKey = new Map<string, M7Ref>();
  for (const ref of refs) byKey.set(`${ref.kind}\u0000${ref.id}`, ref);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

const ref = (kind: M7Ref['kind'], id: string): M7Ref => ({ kind, id });
const char = (id: string): M7Ref => ref('character', id);

interface EventDraft {
  sequence: number;
  type: string;
  budgetClass: (typeof M7Types.M7_EVENT_BUDGET_CLASSES)[number];
  commandExecutionId: string | null;
  participants: M7Ref[];
  payload: Record<string, unknown>;
  causalRefs?: string[];
  monthIndex?: number;
}

function buildEvent(draft: EventDraft): Record<string, unknown> {
  return {
    eventFormatVersion: M7Types.M7_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', draft.sequence),
    monthIndex: draft.monthIndex ?? 0,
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

function validEventSamples(): Array<{ type: string; event: Record<string, unknown> }> {
  const drafts: Array<{ type: string; draft: EventDraft }> = [
    {
      type: 'ruin_discovered',
      draft: {
        sequence: 1, type: 'ruin_discovered', budgetClass: 'initialization', commandExecutionId: null,
        participants: [ref('ruin', RUIN_1), ref('province', PROVINCE_7)],
        payload: { ruinId: RUIN_1, blueprintId: 'shinobi-m7:ruin-test', provinceId: PROVINCE_7 },
      },
    },
    {
      type: 'ruin_opened',
      draft: {
        sequence: 2, type: 'ruin_opened', budgetClass: 'public_command', commandExecutionId: COMMAND_ID,
        participants: [ref('ruin', RUIN_1), ref('province', PROVINCE_7), char(CHAR_A)],
        payload: { ruinId: RUIN_1, provinceId: PROVINCE_7, explorerCharacterId: CHAR_A },
      },
    },
    {
      type: 'ruin_explored',
      draft: {
        sequence: 3, type: 'ruin_explored', budgetClass: 'public_command', commandExecutionId: COMMAND_ID,
        participants: [ref('ruin', RUIN_1), char(CHAR_A)],
        payload: {
          ruinId: RUIN_1, explorerCharacterId: CHAR_A, approach: 'cautious', rollBP: 1_000,
          outcome: 'lore', vitalityAfter: 1_000,
        },
      },
    },
    {
      type: 'ruin_collapsed',
      draft: {
        sequence: 4, type: 'ruin_collapsed', budgetClass: 'ruin_monthly', commandExecutionId: COMMAND_ID,
        participants: [ref('ruin', RUIN_1), ref('province', PROVINCE_7)],
        payload: { ruinId: RUIN_1, provinceId: PROVINCE_7, destroyedArtifactIds: [] },
      },
    },
    {
      type: 'artifact_recorded',
      draft: {
        sequence: 5, type: 'artifact_recorded', budgetClass: 'initialization', commandExecutionId: null,
        participants: [ref('artifact', ARTIFACT_1), ref('ruin', RUIN_1)],
        payload: {
          artifactId: ARTIFACT_1, blueprintId: 'shinobi-m7:artifact-test', origin: 'initial',
          holderRef: { kind: 'ruin', id: RUIN_1 }, bandBP: 300, capability: 'sealing',
        },
      },
    },
    {
      type: 'artifact_moved',
      draft: {
        sequence: 6, type: 'artifact_moved', budgetClass: 'public_command', commandExecutionId: COMMAND_ID,
        participants: [ref('artifact', ARTIFACT_1), ref('ruin', RUIN_1), char(CHAR_A)],
        payload: {
          artifactId: ARTIFACT_1, fromRef: { kind: 'ruin', id: RUIN_1 },
          toRef: { kind: 'character', id: CHAR_A }, reason: 'gifted',
        },
      },
    },
    {
      type: 'artifact_destroyed',
      draft: {
        sequence: 7, type: 'artifact_destroyed', budgetClass: 'artifact_monthly', commandExecutionId: COMMAND_ID,
        participants: [ref('artifact', ARTIFACT_1)],
        payload: { artifactId: ARTIFACT_1, reason: 'ruin_collapsed' },
      },
    },
    {
      type: 'creature_sighted',
      draft: {
        sequence: 8, type: 'creature_sighted', budgetClass: 'initialization', commandExecutionId: null,
        participants: [ref('creature', CREATURE_1), ref('province', PROVINCE_7)],
        payload: { creatureId: CREATURE_1, speciesId: 'shinobi-m7:creature-test', provinceId: PROVINCE_7 },
      },
    },
    {
      type: 'creature_goal_changed',
      draft: {
        sequence: 9, type: 'creature_goal_changed', budgetClass: 'creature_monthly', commandExecutionId: COMMAND_ID,
        participants: [ref('creature', CREATURE_1)],
        payload: { creatureId: CREATURE_1, fromKind: 'wander', toKind: 'hunt', reason: 'decided' },
      },
    },
    {
      type: 'creature_encounter_resolved',
      draft: {
        sequence: 10, type: 'creature_encounter_resolved', budgetClass: 'creature_monthly',
        commandExecutionId: COMMAND_ID,
        participants: [ref('creature', CREATURE_1), char(CHAR_A)],
        payload: {
          creatureId: CREATURE_1, characterId: CHAR_A, source: 'hunt', approach: 'hunt',
          outcome: 'mauled', vitalityAfter: 1_000,
        },
      },
    },
    {
      type: 'creature_died',
      draft: {
        sequence: 11, type: 'creature_died', budgetClass: 'public_command', commandExecutionId: COMMAND_ID,
        participants: [ref('creature', CREATURE_1), char(CHAR_A)],
        payload: { creatureId: CREATURE_1, killerCharacterId: CHAR_A, approach: 'slay' },
      },
    },
    {
      type: 'pact_formed',
      draft: {
        sequence: 12, type: 'pact_formed', budgetClass: 'public_command', commandExecutionId: COMMAND_ID,
        participants: [ref('pact', PACT_1), ref('ruin', RUIN_1), ref('settlement', S1), char(CHAR_A)],
        payload: {
          pactId: PACT_1, kind: 'spirit_covenant', patronRef: { kind: 'ruin', id: RUIN_1 },
          partnerCharacterId: CHAR_A, settlementId: S1, titheResourceId: 'materials',
          titheAmount: 2, termMonths: 12, trigger: 'player',
        },
      },
    },
    {
      type: 'pact_tithe_shortfall',
      draft: {
        sequence: 13, type: 'pact_tithe_shortfall', budgetClass: 'pact_monthly', commandExecutionId: COMMAND_ID,
        participants: [ref('pact', PACT_1), ref('settlement', S1)],
        payload: {
          pactId: PACT_1, settlementId: S1, resourceId: 'materials', required: 2, available: 1,
          breachCount: 1,
        },
      },
    },
    {
      type: 'pact_breached',
      draft: {
        sequence: 14, type: 'pact_breached', budgetClass: 'pact_monthly', commandExecutionId: COMMAND_ID,
        participants: [ref('pact', PACT_1)],
        payload: { pactId: PACT_1, reason: 'tithe_shortfall', breachCount: 1 },
      },
    },
    {
      type: 'pact_ended',
      draft: {
        sequence: 15, type: 'pact_ended', budgetClass: 'pact_monthly', commandExecutionId: COMMAND_ID,
        participants: [ref('pact', PACT_1)],
        payload: { pactId: PACT_1, reason: 'fulfilled', endedMonthIndex: 0 },
      },
    },
    {
      type: 'realm_gate_opened',
      draft: {
        sequence: 16, type: 'realm_gate_opened', budgetClass: 'public_command', commandExecutionId: COMMAND_ID,
        participants: [ref('realm', REALM_1), ref('ruin', RUIN_1), ref('province', PROVINCE_7)],
        payload: { realmId: REALM_1, gateRuinId: RUIN_1, provinceId: PROVINCE_7 },
      },
    },
    {
      type: 'realm_entered',
      draft: {
        sequence: 17, type: 'realm_entered', budgetClass: 'public_command', commandExecutionId: COMMAND_ID,
        participants: [ref('realm', REALM_1), ref('settlement', S1), char(CHAR_A)],
        payload: { realmId: REALM_1, visitorCharacterId: CHAR_A, settlementId: S1, costMaterials: 4 },
      },
    },
    {
      type: 'realm_trial_resolved',
      draft: {
        sequence: 18, type: 'realm_trial_resolved', budgetClass: 'realm_monthly', commandExecutionId: COMMAND_ID,
        participants: [ref('realm', REALM_1), char(CHAR_A)],
        payload: { realmId: REALM_1, visitorCharacterId: CHAR_A, outcome: 'passed', trialPasses: 1, fails: 0 },
      },
    },
    {
      type: 'realm_trapped',
      draft: {
        sequence: 19, type: 'realm_trapped', budgetClass: 'realm_monthly', commandExecutionId: COMMAND_ID,
        participants: [ref('realm', REALM_1), char(CHAR_A)],
        payload: { realmId: REALM_1, visitorCharacterId: CHAR_A, trapMonths: 1 },
      },
    },
    {
      type: 'realm_exited',
      draft: {
        sequence: 20, type: 'realm_exited', budgetClass: 'public_command', commandExecutionId: COMMAND_ID,
        participants: [ref('realm', REALM_1), char(CHAR_A)],
        payload: { realmId: REALM_1, visitorCharacterId: CHAR_A, reason: 'player' },
      },
    },
    {
      type: 'breakthrough_achieved',
      draft: {
        sequence: 21, type: 'breakthrough_achieved', budgetClass: 'breakthrough_monthly',
        commandExecutionId: COMMAND_ID,
        participants: [ref('breakthrough', BREAKTHROUGH_1), char(CHAR_A)],
        payload: {
          breakthroughId: BREAKTHROUGH_1, characterId: CHAR_A, pathId: PATH_1, achievedMonthIndex: 0,
        },
      },
    },
    {
      type: 'breakthrough_weakened',
      draft: {
        sequence: 22, type: 'breakthrough_weakened', budgetClass: 'breakthrough_monthly',
        commandExecutionId: COMMAND_ID,
        participants: [ref('breakthrough', BREAKTHROUGH_1), char(CHAR_A)],
        payload: { breakthroughId: BREAKTHROUGH_1, characterId: CHAR_A, wearMonths: 60, effectiveTierBP: 0 },
      },
    },
    {
      type: 'breakthrough_ended',
      draft: {
        sequence: 23, type: 'breakthrough_ended', budgetClass: 'breakthrough_monthly',
        commandExecutionId: COMMAND_ID,
        participants: [ref('breakthrough', BREAKTHROUGH_1), char(CHAR_A)],
        payload: { breakthroughId: BREAKTHROUGH_1, characterId: CHAR_A, reason: 'aged', endedMonthIndex: 0 },
      },
    },
  ];
  return drafts.map(({ type, draft }) => ({ type, event: buildEvent(draft) }));
}

function validV7Marker(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return buildEvent({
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
      sourceHistoryDigest: HASH_HEX,
      targetEngineVersion: M7Types.M7_ENGINE_VERSION,
      targetSchemaVersion: M7Types.M7_SCHEMA_VERSION,
      targetOrigin: 'new',
      targetContentVersion: M7Types.M7_CONTENT_PACK_VERSION,
      targetContentHash: CONTENT_HASH,
      migrationId: 'c'.repeat(64),
      ...overrides,
    },
  });
}

describe('M7 frozen versions, identity and scale constants', () => {
  it('freezes every version and storage identity constant', () => {
    expect(M7Types.M7_ENGINE_VERSION).toBe('0.9.0');
    expect(M7Types.M7_SCHEMA_VERSION).toBe(9);
    expect(M7Types.M7_EVENT_FORMAT_VERSION).toBe(7);
    expect(M7Types.M7_CONTENT_PACK_ID).toBe('shinobi-m7');
    expect(M7Types.M7_CONTENT_VERSION).toBe('1.0.0');
    expect(M7Types.M7_CONTENT_PACK_VERSION).toBe('shinobi-m7@1.0.0');
    expect(M7Types.M7_DURABLE_FORMAT_VERSION).toBe(6);
    expect(M7Types.M7_PORTABLE_HISTORY_FORMAT_VERSION).toBe(6);
    expect(M7Types.M7_PORTABLE_OUTER_FORMAT_VERSION).toBe(1);
    expect(M7Types.M7_INDEXEDDB_DATABASE_NAME).toBe('shinobi-chronicles-m7');
    expect(M7Types.M7_INDEXEDDB_DATABASE_VERSION).toBe(1);
    expect(M7Types.M7_INDEXEDDB_OBJECT_STORE).toBe('m7Worlds');
  });

  it('keeps D32 capacity renamed and pins the full §3.1 scale table', () => {
    expect(M7Types.M7_MAX_CHARACTER_RECORDS).toBe(512);
    expect(M7Types.M7_MAX_LIVING_CHARACTERS).toBe(128);
    expect(M7Types.M7_MAX_CLANS).toBe(4);
    expect(M7Types.M7_MAX_DELEGATIONS).toBe(64);
    expect(M7Types.M7_MAX_ACTIVE_CONTRACTS).toBe(48);
    expect(M7Types.M7_MAX_ACCOUNTS).toBe(10 * 3 + 48);

    expect(M7Types.M7_RUIN_COUNT).toBe(4);
    expect(M7Types.M7_MAX_RUINS).toBe(4);
    expect(M7Types.M7_ARTIFACT_BLUEPRINT_COUNT).toBe(8);
    expect(M7Types.M7_MAX_ARTIFACTS).toBe(8);
    expect(M7Types.M7_MAX_ARTIFACTS_PER_CHARACTER).toBe(3);
    expect(M7Types.M7_INITIAL_ARTIFACT_COUNT).toBe(4);
    expect(M7Types.M7_CREATURE_SPECIES_COUNT).toBe(4);
    expect(M7Types.M7_INITIAL_CREATURES).toBe(4);
    expect(M7Types.M7_MAX_CREATURES).toBe(4);
    expect(M7Types.M7_CREATURE_MAX_GOALS).toBe(2);
    expect(M7Types.M7_CREATURE_MEMORY_CAP).toBe(8);
    expect(M7Types.M7_CREATURE_OBLIGATIONS_CAP).toBe(4);
    expect(M7Types.M7_PACT_KIND_COUNT).toBe(4);
    expect(M7Types.M7_MAX_ACTIVE_PACTS).toBe(8);
    expect(M7Types.M7_MAX_PACTS_PER_CHARACTER).toBe(1);
    expect(M7Types.M7_MAX_PACTS_PER_CREATURE).toBe(2);
    expect(M7Types.M7_MAX_ACTIVE_PACTS_PER_PATRON_RUIN).toBe(2);
    expect(M7Types.M7_MAX_ACTIVE_PACTS_PER_PATRON_REALM).toBe(2);
    expect(M7Types.M7_PACT_MAX_TERM_MONTHS).toBe(24);
    expect(M7Types.M7_PACT_BREACH_LIMIT).toBe(3);
    expect(M7Types.M7_REALM_COUNT).toBe(4);
    expect(M7Types.M7_MAX_REALMS).toBe(4);
    expect(M7Types.M7_MAX_REALM_VISITORS).toBe(1);
    expect(M7Types.M7_REALM_MAX_STAY_MONTHS).toBe(12);
    expect(M7Types.M7_REALM_MAX_TRAP_MONTHS).toBe(2);
    expect(M7Types.M7_REALM_TRAP_BP).toBe(1_500);
    expect(M7Types.M7_REALM_TRIAL_BP).toBe(5_000);
    expect(M7Types.M7_REALM_TRIALS_TO_BLESSING).toBe(3);
    expect(M7Types.M7_REALM_MAX_FAILS).toBe(3);
    expect(M7Types.M7_REALM_ENTRY_COST_MATERIALS).toBe(4);
    expect(M7Types.M7_BREAKTHROUGH_PATHS).toBe(3);
    expect(M7Types.M7_MAX_AWAKENED_BEINGS).toBe(6);
    expect(M7Types.M7_MAX_AWAKENED_PER_CHARACTER).toBe(1);
    expect(M7Types.M7_BREAKTHROUGH_MONTHLY_CAP).toBe(1);
    expect(M7Types.M7_BREAKTHROUGH_BASE_BP).toBe(800);
    expect(M7Types.M7_TIER_BONUS_BP).toBe(600);
    expect(M7Types.M7_AWAKENED_DECAY_START_MONTHS).toBe(60);
    expect(M7Types.M7_AWAKENED_END_MONTHS).toBe(120);
    expect(M7Types.M7_ARTIFACT_MIN_BAND_BP).toBe(300);
    expect(M7Types.M7_ARTIFACT_MAX_BAND_BP).toBe(600);
    expect(M7Types.M7_PACT_GRANT_BP).toBe(400);
    expect(M7Types.M7_ESCALATION_CAP_BP).toBe(2_800);
    expect(M7Types.M7_NON_AWAKENED_CAP_BP).toBe(2_200);
    expect(M7Types.M7_ARTIFACT_PROVENANCE_CAP).toBe(32);
    expect(M7Types.M7_RUIN_MAX_EXPLORATIONS).toBe(6);
    expect(M7Types.M7_RUIN_EROSION_MONTHS).toBe(120);
    expect(M7Types.M7_RUIN_WOUND_VITALITY).toBe(250);
    expect(M7Types.M7_RUIN_APPROACH_BOLD_BP).toBe(500);
    expect(M7Types.M7_CREATURE_MAUL_BP).toBe(1_500);
    expect(M7Types.M7_CREATURE_MAUL_VITALITY).toBe(300);
    expect(M7Types.M7_CREATURE_GUARD_BP).toBe(1_000);
    expect(M7Types.M7_CREATURE_GOAL_MONTHS).toBe(3);
    expect(M7Types.M7_CONFRONT_BASE_BP).toBe(5_000);
    expect(M7Types.M7_CONFRONT_MIN_BP).toBe(1_000);
    expect(M7Types.M7_CONFRONT_MAX_BP).toBe(9_000);
  });

  it('exports the 5 closed artifact capabilities and the tunable knob manifest', () => {
    expect([...M7Types.M7_ARTIFACT_CAPABILITIES]).toEqual([
      'sealing', 'warding', 'insight', 'binding', 'sustaining',
    ]);
    expect(M7Types.M7_ARTIFACT_CAPABILITIES).toBe(SupernaturalTypes.M7_ARTIFACT_CAPABILITIES);
    expect([...M7Types.M7_TUNABLE_KNOB_NAMES]).toEqual([
      'M7_REALM_TRAP_BP',
      'M7_REALM_TRIAL_BP',
      'M7_BREAKTHROUGH_BASE_BP',
      'M7_CREATURE_MAUL_BP',
      'M7_CREATURE_GOAL_MONTHS',
    ]);
    const moduleValues = M7Types as unknown as Record<string, unknown>;
    for (const name of M7Types.M7_TUNABLE_KNOB_NAMES) {
      expect(M7Types.M7_TUNABLE_KNOBS[name], name).toBe(moduleValues[name]);
    }
  });

  it('freezes every supernatural state enum', () => {
    expect([...SupernaturalTypes.M7_RUIN_STATUSES]).toEqual(['sealed', 'open', 'depleted', 'collapsed']);
    expect([...SupernaturalTypes.M7_ARTIFACT_STATUSES]).toEqual(['intact', 'destroyed']);
    expect([...SupernaturalTypes.M7_ARTIFACT_HOLDER_KINDS]).toEqual([
      'character', 'settlement', 'ruin', 'creature', 'none',
    ]);
    expect([...SupernaturalTypes.M7_PROVENANCE_REF_KINDS]).toEqual([
      'character', 'settlement', 'ruin', 'creature', 'none',
    ]);
    expect([...SupernaturalTypes.M7_PROVENANCE_KINDS]).toEqual([
      'recorded', 'inherited', 'gifted', 'lost', 'realm_granted', 'destroyed',
    ]);
    expect([...SupernaturalTypes.M7_CREATURE_STATUSES]).toEqual(['active', 'dead']);
    expect([...SupernaturalTypes.M7_CREATURE_GOAL_KINDS]).toEqual([
      'wander', 'guard', 'hoard', 'hunt', 'seek_pact',
    ]);
    expect([...SupernaturalTypes.M7_CREATURE_MEMORY_KINDS]).toEqual([
      'attacked', 'pacted', 'pact_broken', 'driven_off', 'sighted',
    ]);
    expect([...SupernaturalTypes.M7_CREATURE_OBLIGATION_KINDS]).toEqual(['tithe_watch', 'pact_service']);
    expect([...SupernaturalTypes.M7_PACT_KINDS]).toEqual([
      'beast_bond', 'spirit_covenant', 'guardian_ward', 'forbidden_bargain',
    ]);
    expect([...SupernaturalTypes.M7_PATRON_KINDS]).toEqual(['creature', 'ruin', 'realm']);
    expect([...SupernaturalTypes.M7_TITHE_RESOURCE_IDS]).toEqual(['food', 'materials']);
    expect([...SupernaturalTypes.M7_PACT_TRIGGERS]).toEqual(['player', 'npc']);
    expect([...SupernaturalTypes.M7_REALM_STATUSES]).toEqual(['sealed', 'open']);
    expect([...SupernaturalTypes.M7_AWAKENED_STATUSES]).toEqual(['active', 'ended']);
    expect([...SupernaturalTypes.M7_AWAKENED_END_REASONS]).toEqual(['aged', 'deceased']);
  });

  it('derives world, controller and content-derived instance IDs from stable material', () => {
    const worldId = deriveM7WorldId({ contentHash: CONTENT_HASH, seed: 'seed-1', origin: 'new' });
    expect(worldId).toBe(deriveStableId('world', canonicalJson([
      '0.9.0', 9, CONTENT_HASH, 'seed-1', 'new',
    ])));
    expect(deriveM7ControllerId(worldId, 'seed-1')).toBe(
      deriveStableId('player', `0.9.0|${worldId}|controller|seed-1`),
    );
    expect(M7Types.m7RuinId('shinobi-m7:ruin-a')).toBe(deriveStableId('ruin', 'shinobi-m7:ruin-a'));
    expect(M7Types.m7ArtifactId('shinobi-m7:artifact-a')).toBe(
      deriveStableId('artifact', 'shinobi-m7:artifact-a'),
    );
    expect(M7Types.m7CreatureId('shinobi-m7:creature-a')).toBe(
      deriveStableId('creature', 'shinobi-m7:creature-a'),
    );
    expect(M7Types.m7RealmId('shinobi-m7:realm-a')).toBe(deriveStableId('realm', 'shinobi-m7:realm-a'));
    expect(M7Types.m7GoalId('creature_x', 3, 'hunt')).toBe(
      deriveStableId('goal', 'creature_x|3|hunt'),
    );
    expect(M7Types.m7MemoryId('creature_x', 3, 0)).toBe(
      deriveStableId('memory', 'creature_x|3|0'),
    );
  });

  it('keeps the M7 frozen contract arithmetic formulas intact', () => {
    expect(M7Types.M7_MAX_MIGRATION_EVENTS).toBe(42 + 1 + 12);
    expect(M7Types.M7_MAX_MIGRATION_EVENTS).toBe(55);
    expect(M7Types.M7_MAX_MIGRATION_SOURCE_MONTH_EVENTS).toBe(M6_MAX_EVENTS);
    expect(M7Types.M7_MAX_INITIALIZATION_EVENTS).toBe(512 + 6 + 12);
    expect(M7Types.M7_MONTH_ZERO_ENVELOPE).toBe(530 + 64 * 5);
    expect(M7Types.M7_MAX_ADVANCE_RESULT_EVENTS).toBe(M7Types.M7_MONTH_EVENT_CAP * MAX_MONTHS_PER_COMMAND);
  });
});

describe('M7 RNG stream names and layer edges', () => {
  it('single-sources the 6 M7 streams and the init stream list', () => {
    expect([...SupernaturalStreams.M7_RNG_STREAM_NAMES]).toEqual([
      'm7_init', 'm7_ruin', 'm7_creature', 'm7_pact', 'm7_realm', 'm7_breakthrough',
    ]);
    expect(new Set(SupernaturalStreams.M7_RNG_STREAM_NAMES).size).toBe(6);
    expect(Object.values(SupernaturalStreams.M7_RNG_STREAMS).sort(compareStableIds))
      .toEqual([...SupernaturalStreams.M7_RNG_STREAM_NAMES].sort(compareStableIds));
    expect([...SupernaturalStreams.M7_INIT_STREAMS]).toEqual(['m7_init']);
  });

  it('keeps both C1 supernatural sublayer files dependency-free', () => {
    for (const relativePath of ['src/simulation/supernatural/types.ts', 'src/simulation/supernatural/streams.ts']) {
      const source = readFileSync(path.join(ROOT, relativePath), 'utf8');
      expect(source, relativePath).not.toMatch(/^\s*import\b/mu);
      const imports = [...source.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s+['"]([^'"]+)['"]/gmu)];
      expect(imports, relativePath).toEqual([]);
    }
    for (const relativePath of [
      'src/simulation/core/m7Types.ts',
      'src/simulation/core/m7Budget.ts',
      'src/simulation/core/m7Commands.ts',
      'src/simulation/core/m7State.ts',
    ]) {
      const source = readFileSync(path.join(ROOT, relativePath), 'utf8');
      expect(source, relativePath).not.toMatch(/^\s*import\s+['"]/mu);
      const imports = [...source.matchAll(/^\s*(?:import|export)\b[^;]*?\bfrom\s+['"]([^'"]+)['"]/gmu)]
        .map((match) => match[1]!);
      for (const specifier of imports) {
        expect(specifier, `${relativePath} -> ${specifier}`).not.toMatch(/(?:^|\/)(?:persistence|workers|app)\//u);
      }
    }
  });

  it('lists the M7 owner files with owner cards and verifies only C1 files exist on disk', () => {
    expect(M7Types.M7_OWNER_FILES.length).toBeGreaterThan(25);
    const paths = M7Types.M7_OWNER_FILES.map((entry) => entry.path);
    expect(new Set(paths).size).toBe(paths.length);
    for (const entry of M7Types.M7_OWNER_FILES) {
      expect(entry.path.length, JSON.stringify(entry)).toBeGreaterThan(0);
      expect(entry.ownerCard, entry.path).toMatch(/^M7-C\d{1,2}$/u);
      expect(['coder', 'orchestrator']).toContain(entry.role);
    }
    const byPath = new Map(M7Types.M7_OWNER_FILES.map((entry) => [entry.path, entry]));
    const c1Files = [
      'src/simulation/core/m7Types.ts',
      'src/simulation/core/m7Budget.ts',
      'src/simulation/core/m7Commands.ts',
      'src/simulation/core/m7State.ts',
      'src/simulation/supernatural/types.ts',
      'src/simulation/supernatural/streams.ts',
      'tests/unit/m7Contract.test.ts',
      'tests/unit/m7Budget.test.ts',
      'tests/unit/m7State.test.ts',
    ];
    for (const relativePath of c1Files) {
      expect(byPath.get(relativePath)?.ownerCard, relativePath).toBe('M7-C1');
      expect(existsSync(path.join(ROOT, relativePath)), relativePath).toBe(true);
    }
    const futureOwners = new Map([
      ['src/simulation/core/monthCore.ts', 'M7-C2'],
      ['src/simulation/core/m7WorldCreation.ts', 'M7-C2'],
      ['src/simulation/core/m7Content.ts', 'M7-C3'],
      ['src/simulation/supernatural/ruins.ts', 'M7-C4'],
      ['src/simulation/supernatural/artifacts.ts', 'M7-C4'],
      ['src/simulation/supernatural/creatures.ts', 'M7-C5'],
      ['src/simulation/supernatural/pacts.ts', 'M7-C6'],
      ['src/simulation/supernatural/realms.ts', 'M7-C7'],
      ['src/simulation/supernatural/breakthroughs.ts', 'M7-C8'],
      ['src/simulation/supernatural/power.ts', 'M7-C8'],
      ['src/simulation/supernatural/monthly.ts', 'M7-C9'],
      ['src/simulation/core/m7Engine.ts', 'M7-C9'],
      ['src/simulation/core/m7Queries.ts', 'M7-C9'],
      ['src/persistence/m7Archive.ts', 'M7-C10'],
      ['src/persistence/m7Migration.ts', 'M7-C10'],
      ['src/persistence/m7Store.ts', 'M7-C10'],
      ['src/workers/m7Protocol.ts', 'M7-C11'],
      ['src/workers/m7EngineService.ts', 'M7-C11'],
      ['src/workers/m7EngineClient.ts', 'M7-C11'],
      ['src/workers/m7EngineWorker.ts', 'M7-C11'],
      ['src/app/m7App.ts', 'M7-C14'],
      ['src/app/m7View.ts', 'M7-C14'],
      ['src/app/m7Localization.ts', 'M7-C14'],
      ['src/app/main.ts', 'M7-C14'],
    ]);
    for (const [relativePath, ownerCard] of futureOwners) {
      expect(byPath.get(relativePath)?.ownerCard, relativePath).toBe(ownerCard);
    }
  });

  it('freezes the content-injected schema factory signature (content required, fail-closed by default)', () => {
    expect(typeof createM7WorldStateSchema).toBe('function');
    const schema = createM7WorldStateSchema();
    const parsed = schema.safeParse({});
    expect(parsed.success).toBe(false);
  });
});

describe('M7 event catalog and strict format-7 schemas', () => {
  it('freezes 23 new event types, 24 budget classes and the extended entity kinds', () => {
    expect([...M7Types.M7_EVENT_TYPES]).toEqual([
      'ruin_discovered', 'ruin_opened', 'ruin_explored', 'ruin_collapsed',
      'artifact_recorded', 'artifact_moved', 'artifact_destroyed',
      'creature_sighted', 'creature_goal_changed', 'creature_encounter_resolved', 'creature_died',
      'pact_formed', 'pact_tithe_shortfall', 'pact_breached', 'pact_ended',
      'realm_gate_opened', 'realm_entered', 'realm_trial_resolved', 'realm_trapped', 'realm_exited',
      'breakthrough_achieved', 'breakthrough_weakened', 'breakthrough_ended',
    ]);
    expect(M7Types.M7_EVENT_BUDGET_CLASSES).toHaveLength(24);
    expect(new Set(M7Types.M7_EVENT_BUDGET_CLASSES).size).toBe(24);
    for (const budgetClass of M6_EVENT_BUDGET_CLASSES) {
      expect(M7Types.M7_EVENT_BUDGET_CLASSES).toContain(budgetClass);
    }
    expect([...M7Types.M7_EVENT_BUDGET_CLASSES].slice(-6)).toEqual([
      'ruin_monthly', 'artifact_monthly', 'creature_monthly', 'pact_monthly',
      'realm_monthly', 'breakthrough_monthly',
    ]);
    expect([...M7Types.M7_ENTITY_KINDS]).toEqual([
      'character', 'province', 'settlement', 'account', 'office', 'clan',
      'contract', 'delegation', 'nation', 'institution', 'knowledge', 'war', 'project',
      'ruin', 'artifact', 'creature', 'pact', 'realm', 'breakthrough',
    ]);
    expect(Object.keys(M7Types.M7_EVENT_BUDGET_CLASSES_BY_TYPE).sort(compareStableIds))
      .toEqual([...M7Types.M7_EVENT_TYPES].sort(compareStableIds));
  });

  it('maps every new event type to its §6.1 budget-class ownership table', () => {
    expect(M7Types.M7_EVENT_BUDGET_CLASSES_BY_TYPE).toEqual({
      ruin_discovered: ['initialization', 'migration'],
      ruin_opened: ['public_command'],
      ruin_explored: ['public_command'],
      ruin_collapsed: ['ruin_monthly'],
      artifact_recorded: ['initialization', 'migration', 'public_command', 'realm_monthly'],
      artifact_moved: ['public_command', 'artifact_monthly'],
      artifact_destroyed: ['artifact_monthly'],
      creature_sighted: ['initialization', 'migration'],
      creature_goal_changed: ['creature_monthly'],
      creature_encounter_resolved: ['creature_monthly', 'public_command'],
      creature_died: ['public_command'],
      pact_formed: ['public_command', 'pact_monthly'],
      pact_tithe_shortfall: ['pact_monthly'],
      pact_breached: ['public_command', 'pact_monthly'],
      pact_ended: ['public_command', 'pact_monthly'],
      realm_gate_opened: ['public_command'],
      realm_entered: ['public_command'],
      realm_trial_resolved: ['realm_monthly'],
      realm_trapped: ['realm_monthly'],
      realm_exited: ['public_command', 'realm_monthly'],
      breakthrough_achieved: ['breakthrough_monthly'],
      breakthrough_weakened: ['breakthrough_monthly'],
      breakthrough_ended: ['breakthrough_monthly'],
    });
  });

  it('accepts one strict sample for each of the 23 new event types plus the v7 marker', () => {
    const samples = validEventSamples();
    expect(samples.map((sample) => sample.type)).toEqual([...M7Types.M7_EVENT_TYPES]);
    for (const sample of samples) {
      const parsed = M7Types.m7EmittedEventSchema.safeParse(sample.event);
      expect(parsed.success, `${sample.type}: ${parsed.success ? '' : parsed.error.message}`).toBe(true);
      const archived = M7Types.m7ArchiveEventSchema.safeParse(sample.event);
      expect(archived.success).toBe(true);
      const budgetClass = sample.event.budgetClass as keyof typeof M7Types.M7_EVENT_BUDGET_CLASSES_BY_TYPE;
      expect(M7Types.M7_EVENT_BUDGET_CLASSES_BY_TYPE[
        sample.type as keyof typeof M7Types.M7_EVENT_BUDGET_CLASSES_BY_TYPE
      ]).toContain(budgetClass);
    }
    const marker = validV7Marker();
    expect(M7Types.m7EmittedEventSchema.safeParse(marker).success).toBe(true);
    expect(M7Types.m7ArchiveEventSchema.safeParse(marker).success).toBe(true);
  });

  it('rejects extra fields, missing fields and wrong format versions for every new event type', () => {
    for (const sample of validEventSamples()) {
      const extra = structuredClone(sample.event) as { payload: Record<string, unknown> };
      extra.payload.unexpected = true;
      expect(M7Types.m7EmittedEventSchema.safeParse(extra).success, `${sample.type} extra field`).toBe(false);
      const payload = sample.event.payload as Record<string, unknown>;
      for (const key of Object.keys(payload)) {
        const missing = structuredClone(sample.event) as { payload: Record<string, unknown> };
        delete missing.payload[key];
        expect(M7Types.m7EmittedEventSchema.safeParse(missing).success, `${sample.type} missing ${key}`).toBe(false);
      }
      const wrongFormat = { ...sample.event, eventFormatVersion: 6 };
      expect(M7Types.m7EmittedEventSchema.safeParse(wrongFormat).success, `${sample.type} format 6`).toBe(false);
    }
  });

  it('rejects non-canonical participants, wrong budget classes and bad execution ids', () => {
    for (const sample of validEventSamples()) {
      const event = sample.event as {
        participants: M7Ref[];
        budgetClass: string;
        commandExecutionId: string | null;
      };
      if (event.participants.length > 1) {
        const reversed = structuredClone(sample.event) as { participants: M7Ref[] };
        reversed.participants = [...reversed.participants].reverse();
        expect(M7Types.m7EmittedEventSchema.safeParse(reversed).success, `${sample.type} order`).toBe(false);
        const duplicated = structuredClone(sample.event) as { participants: M7Ref[] };
        duplicated.participants = [...duplicated.participants, duplicated.participants[0]!];
        expect(M7Types.m7EmittedEventSchema.safeParse(duplicated).success, `${sample.type} duplicate`).toBe(false);
      }
      const wrongClass = { ...sample.event, budgetClass: 'never_defined_class' };
      expect(M7Types.m7EmittedEventSchema.safeParse(wrongClass).success, `${sample.type} class`).toBe(false);
      if (event.commandExecutionId === null) {
        expect(M7Types.m7EmittedEventSchema.safeParse({
          ...sample.event, commandExecutionId: COMMAND_ID,
        }).success, `${sample.type} init cid`).toBe(false);
      } else {
        expect(M7Types.m7EmittedEventSchema.safeParse({
          ...sample.event, commandExecutionId: null,
        }).success, `${sample.type} missing cid`).toBe(false);
      }
    }
  });

  it('rejects a canonical event larger than 4,096 UTF-8 bytes', () => {
    const big = structuredClone(validEventSamples()[0]!.event) as {
      payload: Record<string, unknown>;
    };
    big.payload.blueprintId = 'x'.repeat(5_000);
    expect(M7Types.m7EmittedEventSchema.safeParse(big).success).toBe(false);
  });

  it('freezes the dedicated event-specific contract constraints', () => {
    const samples = new Map(validEventSamples().map((sample) => [sample.type, sample.event]));
    const mutate = (type: string, payload: Record<string, unknown>) => ({
      ...structuredClone(samples.get(type)!),
      payload: { ...structuredClone(samples.get(type)!.payload as Record<string, unknown>), ...payload },
    });
    expect(M7Types.m7EmittedEventSchema.safeParse(mutate('ruin_collapsed', {
      destroyedArtifactIds: [ARTIFACT_1],
    })).success).toBe(false);
    expect(M7Types.m7EmittedEventSchema.safeParse(mutate('artifact_recorded', { bandBP: 700 })).success)
      .toBe(false);
    expect(M7Types.m7EmittedEventSchema.safeParse(mutate('artifact_recorded', { capability: 'forging' })).success)
      .toBe(false);
    expect(M7Types.m7EmittedEventSchema.safeParse({ ...mutate('artifact_moved', {}), budgetClass: 'artifact_monthly' })
      .success).toBe(false);
    expect(M7Types.m7EmittedEventSchema.safeParse({
      ...structuredClone(samples.get('pact_formed')!), budgetClass: 'pact_monthly',
      payload: { ...structuredClone(samples.get('pact_formed')!.payload as Record<string, unknown>), trigger: 'player' },
    }).success).toBe(false);
    expect(M7Types.m7EmittedEventSchema.safeParse(mutate('pact_tithe_shortfall', { available: 2 })).success).toBe(false);
    expect(M7Types.m7EmittedEventSchema.safeParse({
      ...structuredClone(samples.get('pact_breached')!),
      payload: { ...structuredClone(samples.get('pact_breached')!.payload as Record<string, unknown>), reason: 'partner_break' },
    }).success).toBe(false);
    expect(M7Types.m7EmittedEventSchema.safeParse({
      ...structuredClone(samples.get('realm_trial_resolved')!),
      payload: { ...structuredClone(samples.get('realm_trial_resolved')!.payload as Record<string, unknown>), outcome: 'blessing', trialPasses: 2 },
    }).success).toBe(false);
    expect(M7Types.m7EmittedEventSchema.safeParse(mutate('realm_entered', { costMaterials: 3 })).success).toBe(false);
    expect(M7Types.m7EmittedEventSchema.safeParse(mutate('breakthrough_weakened', { wearMonths: 59 })).success).toBe(false);
    expect(M7Types.m7EmittedEventSchema.safeParse(mutate('breakthrough_weakened', { effectiveTierBP: 600 })).success).toBe(false);
  });

  it('keeps the M1–M6 bridge under format 7 and rejects dedicated types through the bridge', () => {
    const bridged = buildEvent({
      sequence: 30,
      type: 'character_initialized',
      budgetClass: 'public_command',
      commandExecutionId: COMMAND_ID,
      participants: [char(CHAR_A)],
      payload: {
        characterId: CHAR_A,
        templateId: 'shinobi-m1:character-sakura',
        clanId: null,
        officeMembershipOfficeIds: [],
        bloodlineId: null,
        professionId: null,
      },
    });
    expect(M7Types.m7EmittedEventSchema.safeParse(bridged).success).toBe(true);
    const dedicatedThroughBridge = buildEvent({
      sequence: 31,
      type: 'ruin_discovered',
      budgetClass: 'initialization',
      commandExecutionId: null,
      participants: [],
      payload: {},
    });
    expect(M7Types.m7EmittedEventSchema.safeParse(dedicatedThroughBridge).success).toBe(false);
    const v6MarkerUnder7 = { ...validV7Marker(), payload: { ...validV7Marker().payload as object, sourceEngineVersion: '0.7.0', sourceSchemaVersion: 7 } };
    expect(M7Types.m7EmittedEventSchema.safeParse(v6MarkerUnder7).success).toBe(false);
  });
});

describe('M7 command catalog, strict payloads and rejection codes', () => {
  const validCommands: Record<string, Record<string, unknown>> = {
    explore_ruin: {
      commandId: 'cmd_explore_ruin', actorId: CHAR_A, expectedRevision: 0, kind: 'explore_ruin',
      payload: { actingCharacterId: CHAR_A, ruinId: RUIN_1, approach: 'cautious' },
    },
    confront_creature: {
      commandId: 'cmd_confront_creature', actorId: CHAR_A, expectedRevision: 0, kind: 'confront_creature',
      payload: { actingCharacterId: CHAR_A, creatureId: CREATURE_1, approach: 'drive_off' },
    },
    offer_pact: {
      commandId: 'cmd_offer_pact', actorId: CHAR_A, expectedRevision: 0, kind: 'offer_pact',
      payload: {
        actingCharacterId: CHAR_A,
        kind: 'spirit_covenant',
        patronRef: { kind: 'ruin', id: RUIN_1 },
        settlementId: S1,
      },
    },
    break_pact: {
      commandId: 'cmd_break_pact', actorId: CHAR_A, expectedRevision: 0, kind: 'break_pact',
      payload: { actingCharacterId: CHAR_A, pactId: PACT_1 },
    },
    transfer_artifact: {
      commandId: 'cmd_transfer_artifact', actorId: CHAR_A, expectedRevision: 0, kind: 'transfer_artifact',
      payload: { actingCharacterId: CHAR_A, artifactId: ARTIFACT_1, recipientCharacterId: CHAR_B },
    },
    enter_realm: {
      commandId: 'cmd_enter_realm', actorId: CHAR_A, expectedRevision: 0, kind: 'enter_realm',
      payload: { actingCharacterId: CHAR_A, realmId: REALM_1 },
    },
    leave_realm: {
      commandId: 'cmd_leave_realm', actorId: CHAR_A, expectedRevision: 0, kind: 'leave_realm',
      payload: { actingCharacterId: CHAR_A, realmId: REALM_1 },
    },
  };

  it('appends the 7 M7 command kinds on top of the frozen M6 surface and freezes the caps table', () => {
    expect([...M7_COMMAND_KINDS]).toEqual([
      ...M6_COMMAND_KINDS,
      'explore_ruin', 'confront_creature', 'offer_pact', 'break_pact',
      'transfer_artifact', 'enter_realm', 'leave_realm',
    ]);
    expect(M7_COMMAND_KINDS).toContain('create_birth');
    expect(Object.keys(M7_COMMAND_EVENT_CAPS).sort(compareStableIds))
      .toEqual([...M7_COMMAND_KINDS].sort(compareStableIds));
    for (const kind of M6_COMMAND_KINDS) {
      if (kind === 'advance' || kind === 'start_combat') continue;
      expect(M7_COMMAND_EVENT_CAPS[kind]).toBe(M6_COMMAND_EVENT_CAPS[kind]);
    }
    expect(M7_COMMAND_EVENT_CAPS.advance).toBe(M7Types.M7_MAX_ADVANCE_RESULT_EVENTS);
    expect(M7_COMMAND_EVENT_CAPS.start_combat).toBe(342);
    expect(M7_COMMAND_EVENT_CAPS.explore_ruin).toBe(3);
    expect(M7_COMMAND_EVENT_CAPS.confront_creature).toBe(1);
    expect(M7_COMMAND_EVENT_CAPS.offer_pact).toBe(1);
    expect(M7_COMMAND_EVENT_CAPS.break_pact).toBe(2);
    expect(M7_COMMAND_EVENT_CAPS.transfer_artifact).toBe(1);
    expect(M7_COMMAND_EVENT_CAPS.enter_realm).toBe(1);
    expect(M7_COMMAND_EVENT_CAPS.leave_realm).toBe(1);
    expect(M7_COMMAND_EVENT_CAPS.create_birth).toBe(M5_MAX_ORDINARY_COMMAND_EVENTS);
    expect(M7_COMMAND_EVENT_CAPS.create_birth).toBe(5);
  });

  it('accepts the frozen M5/M6 create_birth strict payload, its cap and its rejection codes (D40)', () => {
    const command = {
      commandId: 'cmd_create_birth',
      actorId: CHAR_A,
      expectedRevision: 0,
      kind: 'create_birth',
      payload: {
        templateId: 'shinobi-m1:character-sakura',
        locationId: 'shinobi-m1:location-hidden-leaf',
        biologicalParentIds: [CHAR_A],
        socialParentIds: [],
      },
    };
    expect(m7CommandSchema.safeParse(command).success).toBe(true);
    for (const key of Object.keys(command.payload)) {
      const missing = structuredClone(command) as { payload: Record<string, unknown> };
      delete missing.payload[key];
      expect(m7CommandSchema.safeParse(missing).success, `create_birth missing ${key}`).toBe(false);
      const extra = structuredClone(command) as { payload: Record<string, unknown> };
      extra.payload[`${key}Extra`] = true;
      expect(m7CommandSchema.safeParse(extra).success, `create_birth extra ${key}Extra`).toBe(false);
    }
    expect(m7CommandSchema.safeParse({ ...command, unexpected: true }).success).toBe(false);
    const wrongParentType = structuredClone(command) as { payload: { biologicalParentIds: unknown } };
    wrongParentType.payload.biologicalParentIds = CHAR_A;
    expect(m7CommandSchema.safeParse(wrongParentType).success).toBe(false);
    for (const code of [
      'UNKNOWN_TEMPLATE', 'UNKNOWN_LOCATION', 'LOCATION_NOT_ALLOWED', 'PARENT_TOO_YOUNG',
      'UNKNOWN_CHARACTER', 'PARENT_DECEASED', 'INVALID_PARENTAGE', 'CHARACTER_CAP', 'BIRTH_MONTH_CAP',
    ]) {
      expect(M7_REJECTION_CODES).toContain(code);
      expect(M7_ONLY_REJECTION_CODES).not.toContain(code);
    }
  });

  it('freezes 28 M7-only rejection codes disjoint from the M6 list and reuses INSUFFICIENT_STOCK', () => {
    expect([...M7_ONLY_REJECTION_CODES]).toEqual([
      'RUIN_NOT_FOUND', 'RUIN_NOT_ACCESSIBLE', 'RUIN_COLLAPSED', 'RUIN_EXPLORATION_LIMIT',
      'NOT_AT_RUIN_PROVINCE', 'CHARACTER_UNAVAILABLE', 'INVALID_APPROACH',
      'CREATURE_NOT_FOUND', 'CREATURE_DEAD', 'NOT_AT_CREATURE_PROVINCE',
      'PACT_KIND_MISMATCH', 'PATRON_UNAVAILABLE', 'PACT_PATRON_LIMIT', 'PACT_PARTNER_LIMIT',
      'NO_DEBIT_AUTHORITY', 'PACT_NOT_FOUND', 'NOT_PACT_PARTNER',
      'ARTIFACT_NOT_FOUND', 'ARTIFACT_NOT_HELD', 'RECIPIENT_UNAVAILABLE', 'ARTIFACT_HOLDER_CAP',
      'REALM_NOT_FOUND', 'REALM_SEALED', 'REALM_OCCUPIED', 'NOT_AT_GATE_PROVINCE',
      'REALM_GATE_AHEAD', 'REALM_TRAPPED', 'NOT_REALM_VISITOR',
    ]);
    expect(M7_ONLY_REJECTION_CODES).toHaveLength(28);
    expect(M7_REJECTION_CODES).toEqual([...M6_REJECTION_CODES, ...M7_ONLY_REJECTION_CODES]);
    expect(new Set(M7_REJECTION_CODES).size).toBe(M7_REJECTION_CODES.length);
    expect(M6_ONLY_REJECTION_CODES).toContain('INSUFFICIENT_STOCK');
    expect(M7_ONLY_REJECTION_CODES).not.toContain('INSUFFICIENT_STOCK');
    fc.assert(fc.property(fc.constantFrom(...M6_REJECTION_CODES), (code) => {
      expect(M7_ONLY_REJECTION_CODES).not.toContain(code);
    }), { seed: 20261218, numRuns: 50 });
  });

  it('accepts all 7 strict payloads and rejects extra, missing and self-delegated fields', () => {
    for (const [kind, command] of Object.entries(validCommands)) {
      const parsed = m7CommandSchema.safeParse(command);
      expect(parsed.success, `${kind}: ${parsed.success ? '' : parsed.error.message}`).toBe(true);
      const payload = command.payload as Record<string, unknown>;
      for (const key of Object.keys(payload)) {
        const missing = structuredClone(command) as { payload: Record<string, unknown> };
        delete missing.payload[key];
        expect(m7CommandSchema.safeParse(missing).success, `${kind} missing ${key}`).toBe(false);
        const extra = structuredClone(command) as { payload: Record<string, unknown> };
        extra.payload[`${key}Extra`] = 1;
        expect(m7CommandSchema.safeParse(extra).success, `${kind} extra ${key}Extra`).toBe(false);
      }
      expect(m7CommandSchema.safeParse({ ...command, unexpected: true }).success, `${kind} top extra`).toBe(false);
      const wrongActor = structuredClone(command) as { actorId: string };
      wrongActor.actorId = CHAR_B;
      expect(m7CommandSchema.safeParse(wrongActor).success, `${kind} actor mismatch`).toBe(false);
    }
    const pactWithTerm = structuredClone(validCommands.offer_pact!) as { payload: Record<string, unknown> };
    pactWithTerm.payload.termMonths = 12;
    expect(m7CommandSchema.safeParse(pactWithTerm).success).toBe(false);
    expect(m7CommandSchema.safeParse({
      commandId: 'cmd_focus', actorId: CHAR_A, expectedRevision: 4, kind: 'set_focus',
      payload: { characterId: null },
    }).success).toBe(true);
  });

  it('fingerprints command intent without the expected revision', () => {
    const base = validCommands.explore_ruin!;
    const fingerprint = m7CommandFingerprint(m7CommandSchema.parse(base) as never);
    expect(fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(m7CommandFingerprint(m7CommandSchema.parse({ ...base, expectedRevision: 99 }) as never))
      .toBe(fingerprint);
    const changed = structuredClone(base) as { payload: { approach: string } };
    changed.payload.approach = 'bold';
    expect(m7CommandFingerprint(m7CommandSchema.parse(changed) as never)).not.toBe(fingerprint);
  });

  it('keeps the M5/M6 command surface intact underneath', () => {
    expect([...M6_COMMAND_KINDS]).toEqual(expect.arrayContaining([...M5_COMMAND_KINDS]));
    expect(m7CommandSchema.safeParse({
      commandId: 'cmd_old', actorId: CHAR_A, expectedRevision: 0, kind: 'set_focus',
      payload: { characterId: null },
    }).success).toBe(true);
    expect(m6CommandSchema.safeParse({
      commandId: 'cmd_old', actorId: CHAR_A, expectedRevision: 0, kind: 'set_focus',
      payload: { characterId: null },
    }).success).toBe(true);
  });
});
