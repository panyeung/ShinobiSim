import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds } from '../../src/simulation/core/ids';
import { M5_MAX_CHARACTER_RECORDS, M5_MAX_LIVING_CHARACTERS } from '../../src/simulation/core/m5Types';
import * as M7Types from '../../src/simulation/core/m7Types';
import * as M8Types from '../../src/simulation/core/m8Types';
import { m8WorldStateObjectSchema } from '../../src/simulation/core/m8Types';
import {
  M8_COMMAND_EVENT_CAPS,
  M8_COMMAND_KINDS,
  M8_REJECTION_CODES,
} from '../../src/simulation/core/m8Commands';
import * as M9Types from '../../src/simulation/core/m9Types';
import * as M9Commands from '../../src/simulation/core/m9Commands';
import * as M9State from '../../src/simulation/core/m9State';
import {
  M9_CONTENT_DEFINITION_KINDS,
  M9_CONTENT_HASH,
  M9_CONTENT_MANIFEST,
  M9_CONTENT_PACK,
  createM9ContentRegistry,
  m9Content,
} from '../../src/simulation/core/m9Content';
import * as RulesTypes from '../../src/simulation/rules/types';

const ROOT = process.cwd();
const CHAR_A = 'character_0001';

function issueText(issues: readonly unknown[], prefix = ''): string {
  const parts: string[] = [];
  for (const raw of issues) {
    const issue = raw as {
      path?: (string | number)[];
      message?: string;
      code?: string;
      errors?: unknown[][];
    };
    const path = [prefix, ...(issue.path ?? []).map(String)].filter(Boolean).join('.');
    if (issue.code === 'invalid_union' && Array.isArray(issue.errors)) {
      for (const branch of issue.errors) parts.push(issueText(branch ?? [], path));
    } else if (issue.message) {
      parts.push(`${path}: ${issue.message}`);
    }
  }
  return parts.filter(Boolean).join(' | ');
}

const CREATED_SOURCE_FILES = [
  'src/simulation/core/m9Types.ts',
  'src/simulation/core/m9Budget.ts',
  'src/simulation/core/m9Commands.ts',
  'src/simulation/core/m9State.ts',
  'src/simulation/core/m9Content.ts',
  'src/simulation/rules/types.ts',
];

const CREATED_TEST_FILES = [
  'tests/unit/m9Contract.test.ts',
  'tests/unit/m9Budget.test.ts',
  'tests/unit/m9State.test.ts',
  'tests/unit/m9Content.test.ts',
];

const EXPECTED_PREDICATE_KINDS = [
  'character.living',
  'character.controlled',
  'character.ageMonths',
  'character.hasTrait',
  'character.hasBloodline',
  'character.carriesKnowledge',
  'character.holdsArtifact',
  'character.holdsOffice',
  'character.skillXp',
  'character.meter',
  'character.hasAwakened',
  'character.inProvince',
  'world.monthIndex',
  'world.traitCount',
  'rule.fires',
];

const EXPECTED_EFFECT_KINDS = ['trait.add', 'trait.remove', 'meter.add'];
const EXPECTED_CAPABILITIES = ['read:frozen', 'write:traits', 'write:meters', 'emit:events'];
const EXPECTED_TRIGGER_EVENT_TYPES = [
  'character_born',
  'character_died',
  'controlled_character_changed',
  'breakthrough_achieved',
  'historical_start_selected',
];

const M9_M8_OPS = [
  'create', 'load', 'listStored', 'migrateStored', 'save', 'command', 'advance', 'cancel', 'query',
  'export', 'importPortable', 'createSnapshot', 'listSnapshots', 'deleteSnapshot', 'restoreSnapshot',
  'createBranch', 'renameBranch', 'deleteBranch', 'listBranches',
];
const M9_NEW_OPS = [
  'installMod', 'listMods', 'removeMod', 'setModEnabled', 'validateMod', 'exportMod', 'listScenarios',
];
const M9_M8_QUERIES = [
  'list_ruins', 'list_artifacts', 'list_creatures', 'list_pacts', 'list_realms', 'list_breakthroughs',
  'legends_overview', 'legends_list', 'legends_entry',
];
const M9_NEW_QUERIES = ['rules_overview', 'character_rules'];

const M9_MOD_ERROR_CODES = [
  'MOD_TOO_LARGE', 'MOD_INVALID_JSON', 'MOD_UNSUPPORTED_FORMAT', 'MOD_TOO_COMPLEX',
  'MOD_MANIFEST_INVALID', 'MOD_ID_INVALID', 'MOD_VERSION_INVALID', 'MOD_RANGE_INVALID',
  'MOD_INCOMPATIBLE_ENGINE', 'MOD_LIMIT', 'MOD_PACK_ID_MISMATCH', 'MOD_DEFINITION_CONFLICT',
  'MOD_DEFINITION_KIND_UNKNOWN', 'MOD_RULE_INVALID', 'MOD_PREDICATE_INVALID',
  'MOD_PREDICATE_REFERENCE', 'MOD_EFFECT_INVALID', 'MOD_EFFECT_REFERENCE',
  'MOD_CAPABILITY_UNKNOWN', 'MOD_CAPABILITY_MISSING', 'MOD_FILES_MISMATCH', 'MOD_HASH_MISMATCH',
  'MOD_ASSET_TYPE', 'MOD_ASSET_INVALID', 'MOD_ASSET_TOO_LARGE', 'MOD_ASSET_LIMIT',
  'MOD_ASSET_DIMENSION', 'MOD_ASSET_MISSING', 'MOD_TEXT_INVALID', 'MOD_TEXT_TOO_LONG',
  'MOD_TEXT_KEY_MISSING', 'MOD_DEPENDENCY_MISSING', 'MOD_DEPENDENCY_VERSION',
  'MOD_DEPENDENCY_CYCLE', 'MOD_DEPENDENCY_DEPTH', 'MOD_DEPENDENCY_CLOSURE', 'MOD_CONFLICT',
  'MOD_OVERRIDE_FORBIDDEN', 'MOD_OVERRIDE_CONFLICT', 'MOD_OVERRIDE_TARGET_MISSING',
  'MOD_ALREADY_INSTALLED', 'MOD_NOT_FOUND', 'MOD_IN_USE', 'MOD_SCENARIO_INVALID',
  'MOD_UNRESOLVED_REFERENCE',
];

const M8_STORE_ERROR_CODES = [
  'INVALID_IDENTITY', 'INVALID_LABEL', 'INVALID_STATE', 'CORRUPT_RECORD', 'WORLD_ALREADY_EXISTS',
  'BRANCH_NOT_FOUND', 'BRANCH_NAME_TAKEN', 'BRANCH_LIMIT', 'BRANCH_SOURCE_INVALID',
  'BRANCH_CANNOT_DELETE_MAIN', 'BRANCH_HAS_CHILDREN', 'SNAPSHOT_NOT_FOUND', 'SNAPSHOT_LIMIT',
  'SNAPSHOT_CORRUPT',
];
const M9_STORE_NEW_CODES = [
  'MOD_IN_USE', 'MOD_MISSING', 'MOD_MANIFEST_PIN_MISMATCH', 'MOD_NOT_FOUND', 'SCENARIO_NOT_FOUND',
  'SCENARIO_MODS_MISMATCH', 'SCENARIO_HISTORICAL_UNSUPPORTED',
];

const M9_MONTH_FAILURE_NEW_CODES = ['RULE_FIRE_LIMIT', 'RULE_EVALUATION_LIMIT', 'RULE_STATE_LIMIT'];

describe('M9 frozen version, storage and scale contract (design §2.1, §3.1)', () => {
  it('freezes the version and identity constants', () => {
    expect(M9Types.M9_ENGINE_VERSION).toBe('0.11.0');
    expect(M9Types.M9_SCHEMA_VERSION).toBe(11);
    expect(M9Types.M9_EVENT_FORMAT_VERSION).toBe(9);
    expect(M9Types.M9_CONTENT_PACK_ID).toBe('shinobi-m9');
    expect(M9Types.M9_CONTENT_VERSION).toBe('1.0.0');
    expect(M9Types.M9_CONTENT_PACK_VERSION).toBe('shinobi-m9@1.0.0');
    expect(M9Types.M9_DURABLE_FORMAT_VERSION).toBe(8);
    expect(M9Types.M9_PORTABLE_HISTORY_FORMAT_VERSION).toBe(8);
    expect(M9Types.M9_PORTABLE_OUTER_FORMAT_VERSION).toBe(2);
    expect(M9Types.M9_MAX_PORTABLE_FILE_BYTES).toBe(16_777_216);
    expect(M9Types.M9_MAX_PORTABLE_DOCUMENT_BYTES).toBe(67_108_864);
    expect(M9Types.M9_MAX_PORTABLE_FILE_BYTES).toBe(16 * 1024 * 1024);
    expect(M9Types.M9_MAX_PORTABLE_DOCUMENT_BYTES).toBe(64 * 1024 * 1024);
    expect(M9Types.M9_MAX_PORTABLE_FILE_BYTES).toBe(M8Types.M8_MAX_PORTABLE_FILE_BYTES);
    expect(M9Types.M9_MAX_PORTABLE_DOCUMENT_BYTES).toBe(M8Types.M8_MAX_PORTABLE_DOCUMENT_BYTES);
  });

  it('freezes the IndexedDB database and its six store names including m9Mods', () => {
    expect(M9Types.M9_INDEXEDDB_DATABASE_NAME).toBe('shinobi-chronicles-m9');
    expect(M9Types.M9_INDEXEDDB_DATABASE_VERSION).toBe(1);
    expect(M9Types.M9_INDEXEDDB_WORLDS_STORE).toBe('m9Worlds');
    expect(M9Types.M9_INDEXEDDB_CHECKPOINTS_STORE).toBe('m9Checkpoints');
    expect(M9Types.M9_INDEXEDDB_QUARANTINE_STORE).toBe('m9Quarantine');
    expect(M9Types.M9_INDEXEDDB_SNAPSHOTS_STORE).toBe('m9Snapshots');
    expect(M9Types.M9_INDEXEDDB_BRANCHES_STORE).toBe('m9Branches');
    expect(M9Types.M9_INDEXEDDB_MODS_STORE).toBe('m9Mods');
    expect(M9Types.M9_INDEXEDDB_STORE_NAMES).toEqual([
      'm9Worlds', 'm9Checkpoints', 'm9Quarantine', 'm9Snapshots', 'm9Branches', 'm9Mods',
    ]);
    expect(M9Types.M9_WORLD_KEY_FIELD).toBe('worldKey');
  });

  it('replays D32 capacity and freezes the M9 scale/legends table', () => {
    expect(M5_MAX_CHARACTER_RECORDS).toBe(512);
    expect(M5_MAX_LIVING_CHARACTERS).toBe(128);
    expect(M9Types.M9_MAX_CHARACTER_RECORDS).toBe(512);
    expect(M9Types.M9_MAX_LIVING_CHARACTERS).toBe(128);
    expect(M9Types.M9_MAX_CHARACTER_RECORDS).toBe(M5_MAX_CHARACTER_RECORDS);
    expect(M9Types.M9_MAX_LIVING_CHARACTERS).toBe(M5_MAX_LIVING_CHARACTERS);
    expect(M9Types.M9_MAX_CLANS).toBe(M8Types.M8_MAX_CLANS);
    expect(M9Types.M9_MAX_DELEGATIONS).toBe(M8Types.M8_MAX_DELEGATIONS);
    expect(M9Types.M9_MAX_ACTIVE_CONTRACTS).toBe(M8Types.M8_MAX_ACTIVE_CONTRACTS);
    expect(M9Types.M9_MAX_ACCOUNTS).toBe(M8Types.M8_MAX_ACCOUNTS);

    expect(M9Types.M9_HISTORICAL_START_MONTHS).toEqual([0, 60, 120, 180, 240]);
    expect(M9Types.M9_HISTORICAL_START_MONTHS).toEqual(M8Types.M8_HISTORICAL_START_MONTHS);
    expect(M9Types.M9_MAX_BRANCHES_PER_WORLD).toBe(4);
    expect(M9Types.M9_MAX_SNAPSHOTS_PER_BRANCH).toBe(4);
    expect(M9Types.M9_CHECKPOINTS_PER_BRANCH).toBe(3);
    expect(M9Types.M9_MAX_BRANCH_LABEL_LENGTH).toBe(40);
    expect(M9Types.M9_MAX_BRANCHES_PER_WORLD).toBe(M8Types.M8_MAX_BRANCHES_PER_WORLD);
    expect(M9Types.M9_MAX_SNAPSHOTS_PER_BRANCH).toBe(M8Types.M8_MAX_SNAPSHOTS_PER_BRANCH);
    expect(M9Types.M9_CHECKPOINTS_PER_BRANCH).toBe(M8Types.M8_CHECKPOINTS_PER_BRANCH);
    expect(M9Types.M9_MAX_BRANCH_LABEL_LENGTH).toBe(M8Types.M8_MAX_BRANCH_LABEL_LENGTH);

    expect(M9Types.M9_LEGENDS_KINDS).toEqual(['person', 'family', 'place', 'technique', 'artifact', 'event']);
    expect(M9Types.M9_LEGENDS_MAX_ENTRIES_PER_KIND).toBe(200);
    expect(M9Types.M9_LEGENDS_PAGE_SIZE).toBe(50);
    expect(M9Types.M9_LEGENDS_MAX_TIMELINE).toBe(200);
    expect(M9Types.M9_LEGENDS_KEY_PREFIX).toBe('m9.legends.');
    expect(M9Types.M9_LEGENDS_HISTORY_GAP_MESSAGE_KEY).toBe('m9.legends.historyGap');
    expect(M9Types.M9_LEGENDS_KINDS).toEqual(M8Types.M8_LEGENDS_KINDS);
    expect(M9Types.M9_LEGENDS_EVENT_TYPES).toEqual([...M8Types.M8_LEGENDS_EVENT_TYPES, 'rule_fired']);
    expect(M9Types.M9_LEGENDS_EVENT_TYPES).toHaveLength(29);
    expect(new Set(M9Types.M9_LEGENDS_EVENT_TYPES).size).toBe(29);
  });

  it('freezes the closed origin union including the scenario namespace', () => {
    const valid = [
      'new',
      'historical:60', 'historical:120', 'historical:180', 'historical:240',
      `migrated:${'a'.repeat(64)}`,
      'scenario:m9-fixture-cultivation/scenario-jade-cultivation',
      'scenario:pack-name/def_name.v1',
    ];
    for (const origin of valid) {
      expect(M9Types.m9OriginSchema.safeParse(origin).success, origin).toBe(true);
    }
    const invalid = [
      'historical:0', 'historical:30', 'historical:480', 'historical:-60',
      'migrated:', `migrated:${'a'.repeat(63)}`, `migrated:${'A'.repeat(64)}`,
      'scenario:', 'scenario:pack', 'scenario:pack/def/extra', 'scenario:Pack/def',
      'scenario:pack/Def', 'scenario:pack/', 'scenario:pack/def with space',
      'scenario:1pack/def', 'new2', 'historical:60 ', '',
    ];
    for (const origin of invalid) {
      expect(M9Types.m9OriginSchema.safeParse(origin).success, origin).toBe(false);
    }
    fc.assert(fc.property(
      fc.string({ minLength: 0, maxLength: 80 }),
      (candidate) => {
        const expected = candidate === 'new'
          || /^historical:(60|120|180|240)$/.test(candidate)
          || /^migrated:[0-9a-f]{64}$/.test(candidate)
          || /^scenario:[a-z][a-z0-9-]*\/[a-z][a-z0-9._-]*$/.test(candidate);
        expect(M9Types.m9OriginSchema.safeParse(candidate).success).toBe(expected);
      },
    ));
  });

  it('keeps M3–M8 content manifest hashes unchanged under the M9 registry', () => {
    const m8Manifest = M8Types.M8_CONTENT_PACK_VERSION;
    const m9Manifest = createM9ContentRegistry().manifest();
    expect(m9Manifest.hash).toBe(M9_CONTENT_HASH);
    expect(M9_CONTENT_MANIFEST.hash).toBe(M9_CONTENT_HASH);
    expect(m8Manifest).toBe('shinobi-m8@1.0.0');
    expect(M9_CONTENT_PACK.id).toBe(M9Types.M9_CONTENT_PACK_ID);
    expect(M9_CONTENT_PACK.version).toBe(M9Types.M9_CONTENT_VERSION);
    expect(m9Content().contentHash).toBe(M9_CONTENT_HASH);
    expect(canonicalJson([M9Types.M9_ENGINE_VERSION, M9Types.M9_SCHEMA_VERSION])).toBe('["0.11.0",11]');
  });
});

describe('M9 DSL constants and closed vocabulary (design §3.2, §5.1–§5.4)', () => {
  it('pin every §3.2 DSL constant to its frozen value', () => {
    expect(M9Types.M9_MAX_RULES_ACTIVE).toBe(64);
    expect(M9Types.M9_MAX_TRAITS_DEFINED).toBe(64);
    expect(M9Types.M9_MAX_METERS_DEFINED).toBe(32);
    expect(M9Types.M9_MAX_CONDITIONS_PER_RULE).toBe(8);
    expect(M9Types.M9_MAX_CHOICES_PER_RULE).toBe(4);
    expect(M9Types.M9_MAX_EFFECTS_PER_CHOICE).toBe(4);
    expect(M9Types.M9_MAX_COSTS_PER_CHOICE).toBe(2);
    expect(M9Types.M9_MAX_CHOICE_WHEN).toBe(4);
    expect(M9Types.M9_MAX_TRIGGER_EVENT_TYPES).toBe(4);
    expect(M9Types.M9_MAX_TRAITS_PER_CHARACTER).toBe(8);
    expect(M9Types.M9_MAX_METERS_PER_CHARACTER).toBe(8);
    expect(M9Types.M9_MAX_METER_BOUND).toBe(1_000);
    expect(M9Types.M9_MAX_FIRES_PER_WORLD).toBe(1_000);
    expect(M9Types.M9_RULE_MONTHLY_CAP).toBe(32);
    expect(M9Types.M9_MAX_RULE_FIRES_PER_MONTH).toBe(32);
    expect(M9Types.M9_MAX_RULE_FIRES_PER_MONTH).toBe(M9Types.M9_RULE_MONTHLY_CAP);
    expect(M9Types.M9_RULE_STEP_CAP_PER_MONTH).toBe(65_664);
    expect(M9Types.M9_RULE_STEP_CAP_PER_MONTH).toBe(64 * 128 * 8 + 32 * 4);
    expect(M9Types.M9_MAX_RULE_TRAIT_ADDITIONS_PER_FIRE).toBe(4);
    expect(M9Types.M9_MAX_METER_DELTA).toBe(1_000);
    expect(M9Types.M9_MAX_WEIGHT_BP).toBe(10_000);
    expect(M9Types.M9_NEED_FACTOR_DEFAULT_BP).toBe(5_000);
    expect(M9Types.M9_RULE_SCORE_MAX_BP).toBe(10_000);
    expect(M9Types.M9_EDITOR_SANDBOX_SEED).toBe('m9-editor-sandbox-1');
    expect(M9Types.M9_EDITOR_SANDBOX_MONTHS).toBe(12);
    expect(M9Types.M9_MAX_RULE_EVAL_MONTHS_IN_UI).toBe(12);
    expect(M9Types.M9_RULE_PREDICATE_VALUE_MIN).toBe(-1_000_000);
    expect(M9Types.M9_RULE_PREDICATE_VALUE_MAX).toBe(1_000_000);
    expect(M9Types.M9_MAX_LABEL_KEY_LENGTH).toBe(128);
  });

  it('freezes the four closed DSL vocabularies (15/3/4/5) at one single source', () => {
    expect(M9Types.M9_RULE_PREDICATE_KINDS).toEqual(EXPECTED_PREDICATE_KINDS);
    expect(M9Types.M9_RULE_PREDICATE_KINDS).toHaveLength(15);
    expect(new Set(M9Types.M9_RULE_PREDICATE_KINDS).size).toBe(15);
    expect(M9Types.M9_RULE_EFFECT_KINDS).toEqual(EXPECTED_EFFECT_KINDS);
    expect(M9Types.M9_RULE_EFFECT_KINDS).toHaveLength(3);
    expect(M9Types.M9_RULE_CAPABILITIES).toEqual(EXPECTED_CAPABILITIES);
    expect(M9Types.M9_RULE_CAPABILITIES).toHaveLength(4);
    expect(M9Types.M9_RULE_TRIGGER_EVENT_TYPES).toEqual(EXPECTED_TRIGGER_EVENT_TYPES);
    expect(M9Types.M9_RULE_TRIGGER_EVENT_TYPES).toHaveLength(5);

    // m9Types re-exports the same single-source values from rules/types.
    expect(RulesTypes.M9_RULE_PREDICATE_KINDS).toBe(M9Types.M9_RULE_PREDICATE_KINDS);
    expect(RulesTypes.M9_RULE_EFFECT_KINDS).toBe(M9Types.M9_RULE_EFFECT_KINDS);
    expect(RulesTypes.M9_RULE_CAPABILITIES).toBe(M9Types.M9_RULE_CAPABILITIES);
    expect(RulesTypes.M9_RULE_TRIGGER_EVENT_TYPES).toBe(M9Types.M9_RULE_TRIGGER_EVENT_TYPES);
    expect(RulesTypes.M9_MAX_RULES_ACTIVE).toBe(M9Types.M9_MAX_RULES_ACTIVE);
    expect(RulesTypes.M9_RULE_MONTHLY_CAP).toBe(M9Types.M9_RULE_MONTHLY_CAP);
    expect(RulesTypes.M9_MAX_METER_BOUND).toBe(M9Types.M9_MAX_METER_BOUND);
    expect(RulesTypes.M9_EDITOR_SANDBOX_SEED).toBe(M9Types.M9_EDITOR_SANDBOX_SEED);
  });

  it('validates every predicate kind and rejects unknown, negated-false and out-of-bound forms', () => {
    const comparison = { op: 'gte', value: 1 };
    const minimal: Record<string, unknown> = {
      'character.living': { kind: 'character.living' },
      'character.controlled': { kind: 'character.controlled' },
      'character.ageMonths': { kind: 'character.ageMonths', ...comparison },
      'character.hasTrait': { kind: 'character.hasTrait', traitId: 'm9-test:trait-a' },
      'character.hasBloodline': { kind: 'character.hasBloodline', bloodlineId: 'shinobi-m5:bloodline-1' },
      'character.carriesKnowledge': { kind: 'character.carriesKnowledge', knowledgeId: 'shinobi-m6:knowledge-1' },
      'character.holdsArtifact': { kind: 'character.holdsArtifact' },
      'character.holdsOffice': { kind: 'character.holdsOffice' },
      'character.skillXp': { kind: 'character.skillXp', skillId: 'skill-1', ...comparison },
      'character.meter': { kind: 'character.meter', meterId: 'm9-test:meter-a', ...comparison },
      'character.hasAwakened': { kind: 'character.hasAwakened' },
      'character.inProvince': { kind: 'character.inProvince', provinceId: 'shinobi-m3:province-p4' },
      'world.monthIndex': { kind: 'world.monthIndex', ...comparison },
      'world.traitCount': { kind: 'world.traitCount', traitId: 'm9-test:trait-a', ...comparison },
      'rule.fires': { kind: 'rule.fires', ...comparison },
    };
    expect(Object.keys(minimal).sort()).toEqual([...EXPECTED_PREDICATE_KINDS].sort());
    for (const kind of EXPECTED_PREDICATE_KINDS) {
      const predicate = minimal[kind];
      expect(RulesTypes.m9PredicateSchema.safeParse(predicate).success, kind).toBe(true);
      expect(RulesTypes.m9PredicateSchema.safeParse({ ...(predicate as object), negate: true }).success, kind).toBe(true);
      expect(RulesTypes.m9PredicateSchema.safeParse({ ...(predicate as object), negate: false }).success, kind).toBe(false);
      expect(RulesTypes.m9PredicateSchema.safeParse({ ...(predicate as object), extra: true }).success, kind).toBe(false);
    }
    for (const op of ['gte', 'lte', 'gt', 'lt', 'eq', 'neq']) {
      expect(RulesTypes.m9PredicateSchema.safeParse({ kind: 'world.monthIndex', op, value: 0 }).success, op).toBe(true);
    }
    const bound = RulesTypes.M9_RULE_PREDICATE_VALUE_MAX;
    expect(RulesTypes.m9PredicateSchema.safeParse({ kind: 'world.monthIndex', op: 'gte', value: bound }).success).toBe(true);
    expect(RulesTypes.m9PredicateSchema.safeParse({ kind: 'world.monthIndex', op: 'gte', value: -bound }).success).toBe(true);
    expect(RulesTypes.m9PredicateSchema.safeParse({ kind: 'world.monthIndex', op: 'gte', value: bound + 1 }).success).toBe(false);
    expect(RulesTypes.m9PredicateSchema.safeParse({ kind: 'world.monthIndex', op: 'gte', value: -bound - 1 }).success).toBe(false);
    expect(RulesTypes.m9PredicateSchema.safeParse({ kind: 'world.monthIndex', op: 'gte', value: 1.5 }).success).toBe(false);
    expect(RulesTypes.m9PredicateSchema.safeParse({ kind: 'world.unknown', op: 'gte', value: 0 }).success).toBe(false);
    expect(RulesTypes.m9PredicateSchema.safeParse({ kind: 'character.living', extra: 1 }).success).toBe(false);
  });

  it('validates the closed effects, capabilities, trigger and rule definition schema', () => {
    expect(RulesTypes.m9EffectSchema.safeParse({ kind: 'trait.add', traitId: 'm9-test:trait-a' }).success).toBe(true);
    expect(RulesTypes.m9EffectSchema.safeParse({ kind: 'trait.remove', traitId: 'm9-test:trait-a' }).success).toBe(true);
    expect(RulesTypes.m9EffectSchema.safeParse({ kind: 'meter.add', meterId: 'm9-test:meter-a', delta: -1 }).success).toBe(true);
    expect(RulesTypes.m9EffectSchema.safeParse({ kind: 'meter.add', meterId: 'm9-test:meter-a', delta: 1_001 }).success).toBe(false);
    expect(RulesTypes.m9EffectSchema.safeParse({ kind: 'meter.set', meterId: 'm9-test:meter-a', value: 1 }).success).toBe(false);

    expect(RulesTypes.m9CapabilitySchema.safeParse('read:frozen').success).toBe(true);
    for (const capability of EXPECTED_CAPABILITIES) {
      expect(RulesTypes.m9CapabilitySchema.safeParse(capability).success, capability).toBe(true);
    }
    expect(RulesTypes.m9CapabilitySchema.safeParse('write:frozen').success).toBe(false);

    expect(RulesTypes.m9TriggerSchema.safeParse({ kind: 'monthly' }).success).toBe(true);
    expect(RulesTypes.m9TriggerSchema.safeParse({
      kind: 'event', eventTypes: ['character_died', 'breakthrough_achieved'],
    }).success).toBe(true);
    expect(RulesTypes.m9TriggerSchema.safeParse({ kind: 'event', eventTypes: [] }).success).toBe(false);
    expect(RulesTypes.m9TriggerSchema.safeParse({
      kind: 'event', eventTypes: [...EXPECTED_TRIGGER_EVENT_TYPES].slice(0, 4),
    }).success).toBe(true);
    expect(RulesTypes.m9TriggerSchema.safeParse({
      kind: 'event', eventTypes: [...EXPECTED_TRIGGER_EVENT_TYPES],
    }).success).toBe(false);
    expect(RulesTypes.m9TriggerSchema.safeParse({
      kind: 'event', eventTypes: ['character_born', 'character_born'],
    }).success).toBe(false);
    expect(RulesTypes.m9TriggerSchema.safeParse({ kind: 'event', eventTypes: ['unknown_event'] }).success).toBe(false);

    const validRule = {
      labelKey: 'm9.test.rule.label',
      descriptionKey: 'm9.test.rule.description',
      trigger: { kind: 'monthly' },
      appliesTo: 'living_characters',
      capabilities: [...EXPECTED_CAPABILITIES],
      conditions: [{ kind: 'character.living' }],
      needMeterId: 'm9-test:meter-a',
      choices: [
        {
          choiceId: 'act',
          weights: { needBP: 7_000, costBP: 3_000 },
          cost: [{ meterId: 'm9-test:meter-a', amount: 2 }],
          when: [{ kind: 'world.monthIndex', op: 'gte', value: 1 }],
          effects: [{ kind: 'trait.add', traitId: 'm9-test:trait-a' }],
        },
        { choiceId: 'defer', weights: { needBP: 4_000, costBP: 6_000 }, effects: [] },
      ],
      maxFiresPerWorld: 6,
    };
    expect(RulesTypes.m9RuleDefinitionSchema.safeParse(validRule).success).toBe(true);
    expect(RulesTypes.m9RuleDefinitionSchema.safeParse({ ...validRule, maxFiresPerWorld: 0 }).success).toBe(false);
    expect(RulesTypes.m9RuleDefinitionSchema.safeParse({ ...validRule, maxFiresPerWorld: 1_001 }).success).toBe(false);
    expect(RulesTypes.m9RuleDefinitionSchema.safeParse({ ...validRule, capabilities: ['write:all'] }).success).toBe(false);
    expect(RulesTypes.m9RuleDefinitionSchema.safeParse({ ...validRule, capabilities: [] }).success).toBe(false);
    expect(RulesTypes.m9RuleDefinitionSchema.safeParse({
      ...validRule, capabilities: ['write:traits', 'write:traits'],
    }).success).toBe(false);
    expect(RulesTypes.m9RuleDefinitionSchema.safeParse({ ...validRule, choices: [] }).success).toBe(false);
    expect(RulesTypes.m9RuleDefinitionSchema.safeParse({
      ...validRule,
      choices: [{ choiceId: 'defer', weights: { needBP: 4_000, costBP: 6_000 }, effects: [] }],
    }).success).toBe(false);
    expect(RulesTypes.m9RuleDefinitionSchema.safeParse({
      ...validRule,
      choices: [validRule.choices[0], validRule.choices[0]],
    }).success).toBe(false);
    expect(RulesTypes.m9RuleDefinitionSchema.safeParse({
      ...validRule,
      choices: [{ choiceId: 'act', weights: { needBP: 7_000, costBP: 2_999 }, effects: [] }],
    }).success).toBe(false);
    expect(RulesTypes.m9RuleDefinitionSchema.safeParse({
      ...validRule,
      choices: [{ choiceId: 'Bad Choice', weights: { needBP: 7_000, costBP: 3_000 }, effects: [] }],
    }).success).toBe(false);
    expect(RulesTypes.m9RuleDefinitionSchema.safeParse({ ...validRule, extra: true }).success).toBe(false);

    expect(RulesTypes.m9TraitDefinitionSchema.safeParse({ labelKey: 'a' }).success).toBe(true);
    expect(RulesTypes.m9TraitDefinitionSchema.safeParse({ labelKey: 'a', extra: 1 }).success).toBe(false);
    expect(RulesTypes.m9MeterDefinitionSchema.safeParse({ labelKey: 'a', min: 0, max: 10, initial: 3 }).success).toBe(true);
    expect(RulesTypes.m9MeterDefinitionSchema.safeParse({ labelKey: 'a', min: 0, max: 10, initial: 11 }).success).toBe(false);
    expect(RulesTypes.m9MeterDefinitionSchema.safeParse({ labelKey: 'a', min: 5, max: 4, initial: 4 }).success).toBe(false);
    expect(RulesTypes.m9MeterDefinitionSchema.safeParse({ labelKey: 'a', min: 0, max: 1_001, initial: 0 }).success).toBe(false);
    expect(RulesTypes.m9ScenarioDefinitionSchema.safeParse({
      labelKey: 'a', descriptionKey: 'b', modIds: [], baseRules: 'include',
    }).success).toBe(true);
    expect(RulesTypes.m9ScenarioDefinitionSchema.safeParse({
      labelKey: 'a', descriptionKey: 'b', modIds: ['m9-test'], baseRules: 'exclude',
      iconPath: 'assets/jade.png',
    }).success).toBe(true);
    expect(RulesTypes.m9ScenarioDefinitionSchema.safeParse({
      labelKey: 'a', descriptionKey: 'b', modIds: ['m9-test', 'm9-test'], baseRules: 'exclude',
    }).success).toBe(false);
    expect(RulesTypes.m9ScenarioDefinitionSchema.safeParse({
      labelKey: 'a', descriptionKey: 'b', modIds: ['m9-test'], baseRules: 'replace',
    }).success).toBe(false);
    expect(RulesTypes.m9ScenarioDefinitionSchema.safeParse({
      labelKey: 'a', descriptionKey: 'b', modIds: [], baseRules: 'include', iconPath: 'assets/Jade.svg',
    }).success).toBe(false);
  });

  it('keeps M9_CONTENT_DEFINITION_KINDS closed over the four extension kinds', () => {
    expect([...M9_CONTENT_DEFINITION_KINDS]).toEqual(['m9_scenario', 'm9_rule', 'm9_trait', 'm9_meter']);
    expect(M9_CONTENT_DEFINITION_KINDS).toHaveLength(4);
  });
});

describe('M9 event catalog, budget classes and schema 11 object (design §4.1, §8.3)', () => {
  it('adds exactly one event type and one budget class to the frozen M8 tables', () => {
    expect(M9Types.M9_EVENT_TYPES).toEqual([...M8Types.M8_EVENT_TYPES, 'rule_fired']);
    expect(M9Types.M9_EVENT_TYPES).toHaveLength(25);
    expect(new Set(M9Types.M9_EVENT_TYPES).size).toBe(25);
    expect(M9Types.M9_EVENT_BUDGET_CLASSES).toEqual([...M8Types.M8_EVENT_BUDGET_CLASSES, 'rule_monthly']);
    expect(M9Types.M9_EVENT_BUDGET_CLASSES).toHaveLength(25);
    expect(new Set(M9Types.M9_EVENT_BUDGET_CLASSES).size).toBe(25);
    expect(Object.keys(M9Types.M9_EVENT_BUDGET_CLASSES_BY_TYPE).sort(compareStableIds))
      .toEqual([...M9Types.M9_EVENT_TYPES].sort(compareStableIds));
    for (const type of M8Types.M8_EVENT_TYPES) {
      expect(M9Types.M9_EVENT_BUDGET_CLASSES_BY_TYPE[type]).toEqual(M8Types.M8_EVENT_BUDGET_CLASSES_BY_TYPE[type]);
    }
    expect(M9Types.M9_EVENT_BUDGET_CLASSES_BY_TYPE.rule_fired).toEqual(['rule_monthly']);
    expect(M9Types.M9_ENTITY_KINDS).toEqual(M8Types.M8_ENTITY_KINDS);
  });

  it('validates RuleFiredEvent strictly and rejects every envelope violation', () => {
    const valid = {
      eventFormatVersion: 9,
      id: 'evt_000042',
      monthIndex: 1,
      sequence: 42,
      participants: [{ kind: 'character', id: CHAR_A }],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'rule_monthly',
      commandExecutionId: 'cmd_advance_001',
      type: 'rule_fired',
      payload: {
        ruleId: 'm9-test:rule-a',
        characterId: CHAR_A,
        choiceId: 'act',
        scoreBP: 5_000,
        tie: false,
        outcomes: {
          traitsAdded: ['m9-test:trait-a'],
          traitsRemoved: [],
          meterChanges: [{ meterId: 'm9-test:meter-a', before: 3, after: 2 }],
        },
      },
    };
    expect(M9Types.ruleFiredEventSchema.safeParse(valid).success).toBe(true);
    expect(M9Types.m9EmittedEventSchema.safeParse(valid).success).toBe(true);

    const wrongClass = M9Types.ruleFiredEventSchema.safeParse({ ...valid, budgetClass: 'public_command' });
    expect(wrongClass.success).toBe(false);
    expect(issueText(wrongClass.success ? [] : wrongClass.error.issues)).toContain('[I-32]');
    const wrongInit = M9Types.ruleFiredEventSchema.safeParse({
      ...valid, budgetClass: 'initialization', commandExecutionId: null,
    });
    expect(wrongInit.success).toBe(false);
    expect(issueText(wrongInit.success ? [] : wrongInit.error.issues)).toContain('[I-32]');

    expect(M9Types.ruleFiredEventSchema.safeParse({ ...valid, commandExecutionId: null }).success).toBe(false);
    expect(M9Types.ruleFiredEventSchema.safeParse({ ...valid, eventFormatVersion: 8 }).success).toBe(false);
    expect(M9Types.ruleFiredEventSchema.safeParse({ ...valid, visibility: 'private' }).success).toBe(false);
    expect(M9Types.ruleFiredEventSchema.safeParse({
      ...valid, participants: [{ kind: 'character', id: 'character_0002' }],
    }).success).toBe(false);
    expect(M9Types.ruleFiredEventSchema.safeParse({ ...valid, participants: [] }).success).toBe(false);
    expect(M9Types.ruleFiredEventSchema.safeParse({ ...valid, causalRefs: ['evt_000001'] }).success).toBe(false);
    expect(M9Types.ruleFiredEventSchema.safeParse({
      ...valid, payload: { ...valid.payload, scoreBP: 10_001 },
    }).success).toBe(false);
    expect(M9Types.ruleFiredEventSchema.safeParse({
      ...valid, payload: { ...valid.payload, extra: true },
    }).success).toBe(false);
    expect(M9Types.ruleFiredEventSchema.safeParse({
      ...valid,
      payload: { ...valid.payload, outcomes: { ...valid.payload.outcomes, traitsAdded: undefined } },
    }).success).toBe(false);
    expect(M9Types.ruleFiredEventSchema.safeParse({
      ...valid,
      payload: {
        ...valid.payload,
        outcomes: { ...valid.payload.outcomes, traitsAdded: ['m9-test:trait-b', 'm9-test:trait-a'] },
      },
    }).success).toBe(false);
    expect(M9Types.ruleFiredEventSchema.safeParse({
      ...valid,
      payload: {
        ...valid.payload,
        outcomes: { ...valid.payload.outcomes, meterChanges: [{ meterId: 'm9-test:meter-a', before: 3, after: 1_001 }] },
      },
    }).success).toBe(false);
    // The v9 bridge never accepts rule_fired (dedicated schema only).
    expect(M9Types.m9EmittedEventSchema.safeParse({ ...valid, eventFormatVersion: 9, extra: true }).success).toBe(false);
  });

  it('validates the v9 world_upgraded marker schema strictly', () => {
    const marker = {
      eventFormatVersion: 9,
      id: 'evt_000090',
      monthIndex: 0,
      sequence: 90,
      participants: [],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'migration',
      commandExecutionId: null,
      type: 'world_upgraded',
      payload: {
        sourceWorldId: 'world_0123456789ab',
        sourceEngineVersion: '0.10.0',
        sourceSchemaVersion: 10,
        sourceArchiveFloorSequence: 1,
        sourceLegacyEventsUnavailable: 0,
        sourceHistoryDigest: 'e'.repeat(64),
        targetEngineVersion: '0.11.0',
        targetSchemaVersion: 11,
        targetOrigin: 'new',
        targetContentVersion: 'shinobi-m9@1.0.0',
        targetContentHash: `sha256:${'a'.repeat(64)}`,
        migrationId: 'f'.repeat(64),
      },
    };
    expect(M9Types.m9WorldUpgradedEventSchema.safeParse(marker).success).toBe(true);
    for (const [label, mutated] of [
      ['source engine', { ...marker.payload, sourceEngineVersion: '0.9.0' }],
      ['source schema', { ...marker.payload, sourceSchemaVersion: 9 }],
      ['target engine', { ...marker.payload, targetEngineVersion: '0.10.0' }],
      ['target schema', { ...marker.payload, targetSchemaVersion: 10 }],
      ['target content version', { ...marker.payload, targetContentVersion: 'shinobi-m8@1.0.0' }],
      ['target origin', { ...marker.payload, targetOrigin: 'historical:30' }],
      ['legacy unavailable', { ...marker.payload, sourceLegacyEventsUnavailable: 1 }],
    ] as const) {
      const parsed = M9Types.m9WorldUpgradedEventSchema.safeParse({ ...marker, payload: mutated });
      expect(parsed.success, label).toBe(false);
      expect(issueText(parsed.success ? [] : parsed.error.issues), label).toContain('[I-30]');
    }
    expect(M9Types.m9WorldUpgradedEventSchema.safeParse({ ...marker, budgetClass: 'migration', commandExecutionId: null, participants: [{ kind: 'character', id: CHAR_A }] }).success).toBe(false);
    expect(M9Types.m9WorldUpgradedEventSchema.safeParse({ ...marker, budgetClass: 'rule_monthly' }).success).toBe(false);
    expect(M9Types.m9WorldUpgradedEventSchema.safeParse({ ...marker, commandExecutionId: 'cmd_1' }).success).toBe(false);
    expect(M9Types.m9WorldUpgradedEventSchema.safeParse({ ...marker, payload: { ...marker.payload, extra: true } }).success).toBe(false);
  });

  it('re-emits a frozen M8 event under the v9 envelope and rejects unknown types', () => {
    const retagged = {
      eventFormatVersion: 9,
      id: 'evt_000091',
      monthIndex: 1,
      sequence: 91,
      participants: [{ kind: 'character', id: CHAR_A }],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'public_command',
      commandExecutionId: 'cmd_select_001',
      type: 'historical_start_selected',
      payload: { previousCharacterId: null, nextCharacterId: CHAR_A, prehistoryMonths: 0 },
    };
    expect(M9Types.m9EmittedEventSchema.safeParse(retagged).success).toBe(true);
    expect(M9Types.m9EmittedEventSchema.safeParse({ ...retagged, budgetClass: 'initialization', commandExecutionId: null }).success).toBe(false);
    expect(M9Types.m9EmittedEventSchema.safeParse({ ...retagged, type: 'm9_unknown_event' }).success).toBe(false);
    // Legacy M0–M8 formats stay accepted by the archive union.
    expect(M9Types.m9ArchiveEventSchema.safeParse({ ...retagged, eventFormatVersion: 8 }).success).toBe(true);
    expect(M9Types.m9ArchiveEventSchema.safeParse({ ...retagged, eventFormatVersion: 10 }).success).toBe(false);
  });

  it('bridges frozen legacy pipeline events outside the 25-type budget catalog under v9 (design §4.2, I-30)', () => {
    const monthAdvanced = {
      eventFormatVersion: 9,
      id: 'evt_000092',
      monthIndex: 1,
      sequence: 92,
      participants: [],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'inherited_pipeline',
      commandExecutionId: 'cmd_advance_001',
      type: 'month_advanced',
      payload: { year: 1, month: 2, pulse: 8685 },
    };
    expect(M9Types.M9_EVENT_TYPES as readonly string[]).not.toContain('month_advanced');
    expect(M9Types.m9EmittedEventSchema.safeParse(monthAdvanced).success).toBe(true);
    expect(M9Types.m9ArchiveEventSchema.safeParse(monthAdvanced).success).toBe(true);
    expect(M9Types.m9EmittedEventSchema.safeParse({
      ...monthAdvanced,
      payload: { year: 1, month: 2 },
    }).success).toBe(false);
    expect(M9Types.m9EmittedEventSchema.safeParse({
      ...monthAdvanced,
      payload: { year: 1, month: 2, pulse: 8685, extra: true },
    }).success).toBe(false);
    expect(M9Types.m9EmittedEventSchema.safeParse({ ...monthAdvanced, budgetClass: 'bogus' }).success).toBe(false);
    expect(M9Types.m9EmittedEventSchema.safeParse({ ...monthAdvanced, type: 'm9_unknown_event' }).success).toBe(false);
    expect(M9Types.m9ArchiveEventSchema.safeParse({ ...monthAdvanced, type: 'm9_unknown_event' }).success).toBe(false);
  });

  it('keeps schema 11 key-isomorphic to schema 10 plus the single rules slice', () => {
    const m9Keys = Object.keys(M9Types.m9WorldStateObjectSchema.shape).sort(compareStableIds);
    const m8Keys = Object.keys(m8WorldStateObjectSchema.shape).sort(compareStableIds);
    expect(m9Keys).toEqual([...m8Keys, 'rules'].sort(compareStableIds));
    expect(Object.keys(M9Types.m9RulesStateSchema.shape).sort(compareStableIds)).toEqual([
      'metersByCharacterId', 'ruleFireCounts', 'traitIdsByCharacterId',
    ]);
    for (const forbidden of ['mods', 'branchId', 'snapshot', 'snapshots', 'legends', 'modClosure', 'scenarioId', 'm9']) {
      expect(m9Keys).not.toContain(forbidden);
    }
    const shape = M9Types.m9WorldStateObjectSchema.shape;
    expect(shape.schemaVersion.safeParse(11).success).toBe(true);
    expect(shape.schemaVersion.safeParse(10).success).toBe(false);
    expect(shape.engineVersion.safeParse('0.11.0').success).toBe(true);
    expect(shape.engineVersion.safeParse('0.10.0').success).toBe(false);
    expect(shape.currentMonthEventCount.safeParse(2_151).success).toBe(true);
    expect(shape.currentMonthEventCount.safeParse(2_152).success).toBe(false);
    expect(shape.origin.safeParse('scenario:m9-testmod/scenario-demo').success).toBe(true);
    expect(shape.origin.safeParse('historical:30').success).toBe(false);
    expect(M9State.m9WorldStateObjectSchema).toBe(M9Types.m9WorldStateObjectSchema);
    expect(M9State.m9RulesStateSchema).toBe(M9Types.m9RulesStateSchema);
  });
});

describe('M9 commands, ops, queries and closed code tables (design §8.1–§8.4)', () => {
  it('keeps the ten public commands identical to M8', () => {
    expect(M9Commands.M9_COMMAND_KINDS).toEqual(M8_COMMAND_KINDS);
    expect(M9Commands.M9_COMMAND_KINDS).toHaveLength(M8_COMMAND_KINDS.length);
    for (const kind of [
      'advance', 'explore_ruin', 'confront_creature', 'offer_pact', 'break_pact', 'transfer_artifact',
      'enter_realm', 'leave_realm', 'create_birth', 'select_start_character',
    ]) {
      expect(M9Commands.M9_COMMAND_KINDS, kind).toContain(kind);
    }
    expect(Object.keys(M9Commands.M9_COMMAND_EVENT_CAPS).sort()).toEqual(Object.keys(M8_COMMAND_EVENT_CAPS).sort());
    expect(M9Commands.M9_COMMAND_EVENT_CAPS).toEqual({
      ...M8_COMMAND_EVENT_CAPS,
      advance: M9Types.M9_MAX_ADVANCE_RESULT_EVENTS,
    });
    expect(M9Commands.M9_COMMAND_EVENT_CAPS.advance).toBe(1_290_600);
    expect(M9Commands.M9_REJECTION_CODES).toEqual(M8_REJECTION_CODES);
    const m8Command = {
      commandId: 'cmd_explore_ruin',
      actorId: CHAR_A,
      expectedRevision: 0,
      kind: 'explore_ruin',
      payload: { actingCharacterId: CHAR_A, ruinId: 'ruin_000001', approach: 'cautious' },
    };
    expect(M9Commands.m9CommandSchema.safeParse(m8Command).success).toBe(true);
    expect(M9Commands.m9CommandSchema.safeParse({
      kind: 'select_start_character', commandId: 'cmd_select_001', actorId: 'player', characterId: CHAR_A,
    }).success).toBe(true);
    expect(M9Commands.m9CommandSchema.safeParse({ kind: 'rule_choice', commandId: 'cmd_x', actorId: 'player' }).success).toBe(false);
  });

  it('freezes the 26 worker ops (19 M8 + 7 new) and 11 queries (9 M8 + 2 new)', () => {
    expect(M9Types.M9_OP_NAMES).toEqual([...M9_M8_OPS, ...M9_NEW_OPS]);
    expect(M9Types.M9_OP_NAMES).toHaveLength(26);
    expect(new Set(M9Types.M9_OP_NAMES).size).toBe(26);
    expect(M9Commands.M9_OP_NAMES).toBe(M9Types.M9_OP_NAMES);
    expect(M9Types.M9_QUERY_NAMES).toEqual([...M9_M8_QUERIES, ...M9_NEW_QUERIES]);
    expect(M9Types.M9_QUERY_NAMES).toHaveLength(11);
    expect(new Set(M9Types.M9_QUERY_NAMES).size).toBe(11);
    expect(M9Commands.M9_QUERY_NAMES).toBe(M9Types.M9_QUERY_NAMES);
  });

  it('freezes the closed MOD_*, store and month-failure code tables', () => {
    expect([...M9Types.M9_MOD_ERROR_CODES]).toEqual(M9_MOD_ERROR_CODES);
    expect(M9Types.M9_MOD_ERROR_CODES).toHaveLength(45);
    expect(new Set(M9Types.M9_MOD_ERROR_CODES).size).toBe(45);
    for (const code of M9Types.M9_MOD_ERROR_CODES) expect(code).toMatch(/^MOD_[A-Z_]+$/u);

    expect([...M9Types.M9_STORE_ERROR_CODES]).toEqual([...M8_STORE_ERROR_CODES, ...M9_STORE_NEW_CODES]);
    expect(M9Types.M9_STORE_ERROR_CODES).toHaveLength(21);
    expect(new Set(M9Types.M9_STORE_ERROR_CODES).size).toBe(21);

    expect(new Set(M9Types.M9_MONTH_FAILURE_CODES).size).toBe(M9Types.M9_MONTH_FAILURE_CODES.length);
    for (const code of [
      'MONTH_EVENT_BUDGET_EXCEEDED', 'PUBLIC_COMMAND_BUDGET_EXCEEDED', 'INVARIANT_VIOLATION',
      ...M9_MONTH_FAILURE_NEW_CODES,
    ]) {
      expect(M9Types.M9_MONTH_FAILURE_CODES, code).toContain(code);
    }
    for (const code of M9_MONTH_FAILURE_NEW_CODES) {
      expect(M9Types.M9_MOD_ERROR_CODES).not.toContain(code);
    }
  });

  it('pins the archive and migration public name tables for C5c', () => {
    expect([...M9Types.M9_ARCHIVE_PUBLIC_NAMES]).toEqual([
      'M9ArchiveError', 'M9ArchiveErrorCode', 'M9PortableArchive', 'M9PortableArchiveContents',
      'M9DurableHeaderV8', 'M9PortableHistoryV8', 'createM9PortableArchive', 'encodeM9PortableArchive',
      'decodeM9PortableArchive', 'parseM9PortableArchive', 'M9ArchiveValidationOptions', 'M9WorldUpgradedEvent',
    ]);
    expect([...M9Types.M9_MIGRATION_PUBLIC_NAMES]).toEqual([
      'migrateM8WorldToM9', 'migrateM8PortableWorldToM9',
      'migrateM0ArchiveToM9', 'migrateM1ArchiveToM9', 'migrateM2SourceToM9', 'migrateM3WorldToM9',
      'migrateM4WorldToM9', 'migrateM5WorldToM9', 'migrateM6WorldToM9', 'migrateM7WorldToM9',
      'migrateM3PortableWorldToM9', 'migrateM4PortableWorldToM9', 'migrateM5PortableWorldToM9',
      'migrateM6PortableWorldToM9', 'migrateM7PortableWorldToM9',
      'MigrateM9Options', 'M9MigrationResult', 'M9MigrationConflictError',
    ]);
  });
});

describe('M9 owner manifest and layer boundaries (design §2.5)', () => {
  const EXPECTED_OWNERS: Array<[string, string]> = [
    ['src/simulation/core/m9Types.ts', 'C1'],
    ['src/simulation/core/m9Budget.ts', 'C1'],
    ['src/simulation/core/m9Commands.ts', 'C1'],
    ['src/simulation/core/m9State.ts', 'C1'],
    ['src/simulation/core/m9Content.ts', 'C1'],
    ['src/simulation/rules/types.ts', 'C1'],
    ['src/simulation/rules/validate.ts', 'C2'],
    ['src/simulation/rules/score.ts', 'C2'],
    ['src/simulation/rules/evaluate.ts', 'C2'],
    ['src/simulation/rules/effects.ts', 'C2'],
    ['src/simulation/rules/monthly.ts', 'C2'],
    ['src/simulation/core/m9Engine.ts', 'C3'],
    ['src/simulation/core/m9WorldCreation.ts', 'C4'],
    ['src/simulation/core/m9Queries.ts', 'C4'],
    ['src/modding/m9Package.ts', 'C5a'],
    ['src/modding/m9ModResolution.ts', 'C5b'],
    ['src/persistence/m9Archive.ts', 'C5c'],
    ['src/persistence/m9Migration.ts', 'C5c'],
    ['src/persistence/m9Store.ts', 'C5c'],
    ['src/workers/m9Protocol.ts', 'C6'],
    ['src/workers/m9EngineService.ts', 'C6'],
    ['src/workers/m9EngineClient.ts', 'C6'],
    ['src/workers/m9EngineWorker.ts', 'C6'],
    ['src/app/m9App.ts', 'C7'],
    ['src/app/m9View.ts', 'C7'],
    ['src/app/m9Localization.ts', 'C7'],
    ['src/app/main.ts', 'C7'],
    ['src/app/m9Editor.ts', 'C7'],
    ['tests/unit/m9Contract.test.ts', 'C1'],
    ['tests/integration/m9ReplayParity.test.ts', 'C3'],
  ];

  it('freezes the owner file manifest as data (no existence check for uncreated files)', () => {
    expect(M9Types.M9_OWNER_FILES.map((entry) => [entry.path, entry.ownerCard])).toEqual(EXPECTED_OWNERS);
    expect(M9Commands.M9_OWNER_FILES).toBe(M9Types.M9_OWNER_FILES);
    expect(M9Types.M9_OWNER_FILES.every((entry) => entry.role === 'coder')).toBe(true);
    expect(new Set(M9Types.M9_OWNER_FILES.map((entry) => entry.path)).size).toBe(M9Types.M9_OWNER_FILES.length);
    for (const file of [...CREATED_SOURCE_FILES, ...CREATED_TEST_FILES]) {
      expect(existsSync(path.join(ROOT, file)), file).toBe(true);
    }
  });

  it('keeps every created contract file inside the simulation layer and rules/types.ts pure', () => {
    const forbidden = /(\/persistence\/|\/workers\/|\/app\/|\/modding\/|\/core\/m\d*Engine)/u;
    for (const file of [...CREATED_SOURCE_FILES, ...CREATED_TEST_FILES]) {
      const text = readFileSync(path.join(ROOT, file), 'utf8');
      const specifiers = [...text.matchAll(/from\s+['"]([^'"]+)['"]/gu)].map((match) => match[1]!);
      for (const specifier of specifiers) {
        expect(forbidden.test(specifier), `${file} imports ${specifier}`).toBe(false);
      }
    }
    const rulesTypes = readFileSync(path.join(ROOT, 'src/simulation/rules/types.ts'), 'utf8');
    const rulesSpecifiers = [...rulesTypes.matchAll(/from\s+['"]([^'"]+)['"]/gu)].map((match) => match[1]!);
    expect(rulesSpecifiers).toEqual(['zod']);
    expect(M7Types.M7_MAX_PUBLIC_COMMAND_EXECUTIONS).toBe(64);
  });
});
