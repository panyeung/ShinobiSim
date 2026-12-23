import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { compareStableIds } from '../../src/simulation/core/ids';
import { canonicalJson } from '../../src/simulation/core/hash';
import { MAX_MONTHS_PER_COMMAND } from '../../src/simulation/core/types';
import { M5_MAX_CHARACTER_RECORDS, M5_MAX_LIVING_CHARACTERS } from '../../src/simulation/core/m5Types';
import {
  M7_COMMAND_EVENT_CAPS,
  M7_COMMAND_KINDS,
  M7_ONLY_REJECTION_CODES,
  M7_REJECTION_CODES,
  m7CommandFingerprint,
  m7CommandSchema,
} from '../../src/simulation/core/m7Commands';
import { m7WorldStateObjectSchema } from '../../src/simulation/core/m7Types';
import * as M7Types from '../../src/simulation/core/m7Types';
import * as M8Types from '../../src/simulation/core/m8Types';
import {
  M8_COMMAND_EVENT_CAPS,
  M8_COMMAND_KINDS,
  M8_ONLY_REJECTION_CODES,
  M8_REJECTION_CODES,
  m8CommandFingerprint,
  m8CommandSchema,
} from '../../src/simulation/core/m8Commands';
import {
  M8_CONTENT_HASH,
  M8_CONTENT_MANIFEST,
  M8_CONTENT_PACK,
  createM8ContentRegistry,
  m8Content,
} from '../../src/simulation/core/m8Content';

const ROOT = process.cwd();
const CHAR_A = 'character_0001';
const HASH = `sha256:${'a'.repeat(64)}`;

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
  'src/simulation/core/m8Types.ts',
  'src/simulation/core/m8Budget.ts',
  'src/simulation/core/m8Commands.ts',
  'src/simulation/core/m8State.ts',
  'src/simulation/core/m8Content.ts',
];

describe('M8 frozen version, storage and scale contract (design §2.1, §3)', () => {
  it('freezes the version and identity constants', () => {
    expect(M8Types.M8_ENGINE_VERSION).toBe('0.10.0');
    expect(M8Types.M8_SCHEMA_VERSION).toBe(10);
    expect(M8Types.M8_EVENT_FORMAT_VERSION).toBe(8);
    expect(M8Types.M8_CONTENT_PACK_ID).toBe('shinobi-m8');
    expect(M8Types.M8_CONTENT_VERSION).toBe('1.0.0');
    expect(M8Types.M8_CONTENT_PACK_VERSION).toBe('shinobi-m8@1.0.0');
    expect(M8Types.M8_DURABLE_FORMAT_VERSION).toBe(7);
    expect(M8Types.M8_PORTABLE_HISTORY_FORMAT_VERSION).toBe(7);
    expect(M8Types.M8_PORTABLE_OUTER_FORMAT_VERSION).toBe(2);
    expect(M8Types.M8_MAX_PORTABLE_FILE_BYTES).toBe(16_777_216);
    expect(M8Types.M8_MAX_PORTABLE_DOCUMENT_BYTES).toBe(67_108_864);
    expect(M8Types.M8_MAX_PORTABLE_FILE_BYTES).toBe(16 * 1024 * 1024);
    expect(M8Types.M8_MAX_PORTABLE_DOCUMENT_BYTES).toBe(64 * 1024 * 1024);
  });

  it('freezes the IndexedDB database and its five store names', () => {
    expect(M8Types.M8_INDEXEDDB_DATABASE_NAME).toBe('shinobi-chronicles-m8');
    expect(M8Types.M8_INDEXEDDB_DATABASE_VERSION).toBe(1);
    expect(M8Types.M8_INDEXEDDB_WORLDS_STORE).toBe('m8Worlds');
    expect(M8Types.M8_INDEXEDDB_CHECKPOINTS_STORE).toBe('m8Checkpoints');
    expect(M8Types.M8_INDEXEDDB_QUARANTINE_STORE).toBe('m8Quarantine');
    expect(M8Types.M8_INDEXEDDB_SNAPSHOTS_STORE).toBe('m8Snapshots');
    expect(M8Types.M8_INDEXEDDB_BRANCHES_STORE).toBe('m8Branches');
    expect(M8Types.M8_INDEXEDDB_STORE_NAMES).toEqual([
      'm8Worlds', 'm8Checkpoints', 'm8Quarantine', 'm8Snapshots', 'm8Branches',
    ]);
    expect(M8Types.M8_WORLD_KEY_FIELD).toBe('worldKey');
  });

  it('replays D32 capacity and freezes the M8 scale/law table', () => {
    expect(M5_MAX_CHARACTER_RECORDS).toBe(512);
    expect(M5_MAX_LIVING_CHARACTERS).toBe(128);
    expect(M8Types.M8_MAX_CHARACTER_RECORDS).toBe(512);
    expect(M8Types.M8_MAX_LIVING_CHARACTERS).toBe(128);
    expect(M8Types.M8_MAX_CHARACTER_RECORDS).toBe(M5_MAX_CHARACTER_RECORDS);
    expect(M8Types.M8_MAX_LIVING_CHARACTERS).toBe(M5_MAX_LIVING_CHARACTERS);
    expect(M8Types.M8_MAX_CLANS).toBe(M7Types.M7_MAX_CLANS);
    expect(M8Types.M8_MAX_DELEGATIONS).toBe(M7Types.M7_MAX_DELEGATIONS);
    expect(M8Types.M8_MAX_ACTIVE_CONTRACTS).toBe(M7Types.M7_MAX_ACTIVE_CONTRACTS);
    expect(M8Types.M8_MAX_ACCOUNTS).toBe(M7Types.M7_MAX_ACCOUNTS);

    expect(M8Types.M8_MAX_HISTORICAL_START_MONTHS).toBe(240);
    expect(M8Types.M8_HISTORICAL_START_MONTHS).toEqual([0, 60, 120, 180, 240]);
    expect(M8Types.M8_MAX_BRANCHES_PER_WORLD).toBe(4);
    expect(M8Types.M8_MAX_SNAPSHOTS_PER_BRANCH).toBe(4);
    expect(M8Types.M8_CHECKPOINTS_PER_BRANCH).toBe(3);
    expect(M8Types.M8_MAX_BRANCH_LABEL_LENGTH).toBe(40);

    expect(M8Types.M8_MAX_INITIALIZATION_EVENTS).toBe(531);
    expect(M8Types.M8_MAX_INITIALIZATION_EVENTS).toBe(M7Types.M7_MAX_INITIALIZATION_EVENTS + 1);
    expect(M8Types.M8_MONTH_ZERO_ENVELOPE).toBe(851);
    expect(M8Types.M8_MONTH_ZERO_ENVELOPE).toBe(531 + 64 * 5);
    expect(M8Types.M8_INDEPENDENT_CLASS_CAP_SUM).toBe(2_087);
    expect(M8Types.M8_INDEPENDENT_CLASS_CAP_SUM).toBe(M7Types.M7_INDEPENDENT_CLASS_CAP_SUM);
    expect(M8Types.M8_ENCOUNTER_MONTH_ENVELOPE).toBe(2_082);
    expect(M8Types.M8_ENCOUNTER_MONTH_ENVELOPE).toBe(M7Types.M7_ENCOUNTER_MONTH_ENVELOPE);
    expect(M8Types.M8_NO_ENCOUNTER_MONTH_ENVELOPE).toBe(2_065);
    expect(M8Types.M8_NO_ENCOUNTER_MONTH_ENVELOPE).toBe(M7Types.M7_NO_ENCOUNTER_MONTH_ENVELOPE);
    expect(M8Types.M8_MAX_EVENTS).toBe(2_119);
    expect(M8Types.M8_MONTH_EVENT_CAP).toBe(2_119);
    expect(M8Types.M8_MAX_EVENTS).toBe(M8Types.M8_MONTH_EVENT_CAP);
    expect(M8Types.M8_MAX_ADVANCE_RESULT_EVENTS).toBe(1_271_400);
    expect(M8Types.M8_MAX_ADVANCE_RESULT_EVENTS).toBe(M8Types.M8_MONTH_EVENT_CAP * MAX_MONTHS_PER_COMMAND);
    expect(M8Types.M8_MAX_MIGRATION_EVENTS).toBe(56);
    expect(M8Types.M8_MAX_MIGRATION_EVENTS).toBe(M7Types.M7_MAX_MIGRATION_EVENTS + 1);
    expect(M8Types.M8_MAX_MIGRATION_SOURCE_MONTH_EVENTS).toBe(2_119);
    expect(M8Types.M8_MAX_MIGRATION_SOURCE_MONTH_EVENTS).toBe(M7Types.M7_MAX_EVENTS);
    expect(M8Types.M8_LEDGER_MONTHLY_CAP).toBe(548);
    expect(M8Types.M8_LEDGER_MONTH_ZERO_CAP).toBe(256);
    expect(M8Types.M8_LEDGER_RETENTION_TAIL_CAP).toBe(1_096);
    expect(M8Types.M8_MAX_LEDGER_ENTRIES).toBe(1_096);
    expect(M8Types.M8_MAX_PUBLIC_COMMAND_EXECUTIONS).toBe(64);
    expect(M8Types.M8_PUBLIC_COMMAND_CAP).toBe(315);
    // Design §3 freezes this row "同 M7 (M6_MAX_PUBLIC_COMMAND_*)" and 851 = 531 + 64 * 5,
    // so the month-zero public-command cap stays 64 * 5 = 320 (M7 parity; only 531/851/56 move).
    expect(M8Types.M8_PUBLIC_COMMAND_MONTH_ZERO_CAP).toBe(320);
    expect(M8Types.M8_PUBLIC_COMMAND_MONTH_ZERO_CAP).toBe(M7Types.M7_PUBLIC_COMMAND_MONTH_ZERO_CAP);
    expect(M8Types.M8_PUBLIC_COMMAND_MONTH_ZERO_CAP).toBe(64 * 5);
    expect(M8Types.M8_MONTH_ZERO_ENVELOPE).toBe(
      M8Types.M8_MAX_INITIALIZATION_EVENTS + M8Types.M8_PUBLIC_COMMAND_MONTH_ZERO_CAP,
    );
    expect(M8Types.M8_PUBLIC_COMMAND_ENCOUNTER_CAP).toBe(310);
    expect(M8Types.M8_MAX_PUBLIC_COMMAND_EVENTS).toBe(5);
    expect(M8Types.M8_MAX_PUBLIC_COMMAND_EVENTS).toBe(M7Types.M7_MAX_PUBLIC_COMMAND_EVENTS);
  });

  it('freezes the closed origin union', () => {
    const valid = [
      'new',
      'historical:60', 'historical:120', 'historical:180', 'historical:240',
      `migrated:${'a'.repeat(64)}`,
    ];
    for (const origin of valid) {
      expect(M8Types.m8OriginSchema.safeParse(origin).success, origin).toBe(true);
    }
    const invalid = [
      'historical:0', 'historical:30', 'historical:480', 'historical:-60',
      'migrated:', `migrated:${'a'.repeat(63)}`, `migrated:${'A'.repeat(64)}`,
      `migrated:${'g'.repeat(64)}`, 'new2', 'historical:60 ', '',
    ];
    for (const origin of invalid) {
      expect(M8Types.m8OriginSchema.safeParse(origin).success, origin).toBe(false);
    }
    fc.assert(fc.property(
      fc.string({ minLength: 0, maxLength: 80 }),
      (candidate) => {
        const expected = candidate === 'new'
          || /^historical:(60|120|180|240)$/.test(candidate)
          || /^migrated:[0-9a-f]{64}$/.test(candidate);
        expect(M8Types.m8OriginSchema.safeParse(candidate).success).toBe(expected);
      },
    ));
  });
});

describe('M8 event catalog, budget classes and state schema object (design §4.1, §9.3)', () => {
  it('adds exactly one event type and keeps the 24 budget classes identical to M7', () => {
    expect(M8Types.M8_EVENT_TYPES).toEqual([...M7Types.M7_EVENT_TYPES, 'historical_start_selected']);
    expect(M8Types.M8_EVENT_TYPES).toHaveLength(24);
    expect(new Set(M8Types.M8_EVENT_TYPES).size).toBe(24);
    expect(M8Types.M8_EVENT_BUDGET_CLASSES).toEqual(M7Types.M7_EVENT_BUDGET_CLASSES);
    expect(M8Types.M8_EVENT_BUDGET_CLASSES).toHaveLength(24);
    expect(Object.keys(M8Types.M8_EVENT_BUDGET_CLASSES_BY_TYPE).sort(compareStableIds))
      .toEqual([...M8Types.M8_EVENT_TYPES].sort(compareStableIds));
    expect(M8Types.M8_EVENT_BUDGET_CLASSES_BY_TYPE.historical_start_selected).toEqual(['public_command']);
    for (const type of M7Types.M7_EVENT_TYPES) {
      expect(M8Types.M8_EVENT_BUDGET_CLASSES_BY_TYPE[type]).toEqual(M7Types.M7_EVENT_BUDGET_CLASSES_BY_TYPE[type]);
    }
    expect(M8Types.M8_ENTITY_KINDS).toEqual(M7Types.M7_ENTITY_KINDS);
  });

  it('validates historical_start_selected strictly and rejects mismatched budget classes', () => {
    const validEvent = {
      eventFormatVersion: 8,
      id: 'evt_000042',
      monthIndex: 60,
      sequence: 42,
      participants: [{ kind: 'character', id: CHAR_A }],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'public_command',
      commandExecutionId: 'cmd_select_001',
      type: 'historical_start_selected',
      payload: { previousCharacterId: null, nextCharacterId: CHAR_A, prehistoryMonths: 60 },
    };
    expect(M8Types.m8EmittedEventSchema.safeParse(validEvent).success).toBe(true);
    const withPrevious = {
      ...validEvent,
      participants: [{ kind: 'character', id: CHAR_A }, { kind: 'character', id: 'character_0002' }],
      payload: { previousCharacterId: 'character_0002', nextCharacterId: CHAR_A, prehistoryMonths: 60 },
    };
    expect(M8Types.m8EmittedEventSchema.safeParse(withPrevious).success).toBe(true);
    const wrongClass = M8Types.m8EmittedEventSchema.safeParse({ ...validEvent, budgetClass: 'initialization' });
    expect(wrongClass.success).toBe(false);
    expect(issueText(wrongClass.success ? [] : wrongClass.error.issues)).toContain('[I-20]');
    expect(M8Types.m8EmittedEventSchema.safeParse({ ...validEvent, budgetClass: 'm8_monthly' }).success).toBe(false);
    expect(M8Types.m8EmittedEventSchema.safeParse({ ...validEvent, eventFormatVersion: 7 }).success).toBe(false);
    expect(M8Types.m8EmittedEventSchema.safeParse({ ...validEvent, commandExecutionId: null }).success).toBe(false);
    expect(M8Types.m8EmittedEventSchema.safeParse({
      ...validEvent, payload: { ...validEvent.payload, prehistoryMonths: 30 },
    }).success).toBe(false);
    expect(M8Types.m8EmittedEventSchema.safeParse({ ...validEvent, extra: true }).success).toBe(false);
    // Unknown event types and mismatched classes fail closed at the event schema.
    const m7RuinOpened = {
      eventFormatVersion: 8,
      id: 'evt_000043',
      monthIndex: 0,
      sequence: 43,
      participants: [{ kind: 'province', id: 'shinobi-m3:province-p4' }, { kind: 'ruin', id: 'ruin_000001' }],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'initialization',
      commandExecutionId: null,
      type: 'ruin_opened',
      payload: { ruinId: 'ruin_000001', provinceId: 'shinobi-m3:province-p4', explorerCharacterId: CHAR_A },
    };
    expect(M8Types.m8EmittedEventSchema.safeParse(m7RuinOpened).success).toBe(false);
    const unknownType = { ...validEvent, type: 'm8_monthly_event' };
    expect(M8Types.m8EmittedEventSchema.safeParse(unknownType).success).toBe(false);
  });

  it('keeps schema 10 key-isomorphic to schema 9 with no new state slices', () => {
    const m8Keys = Object.keys(M8Types.m8WorldStateObjectSchema.shape).sort(compareStableIds);
    const m7Keys = Object.keys(m7WorldStateObjectSchema.shape).sort(compareStableIds);
    expect(m8Keys).toEqual(m7Keys);
    for (const forbidden of ['branchId', 'snapshot', 'snapshots', 'legends', 'm8', 'historicalStartMonths']) {
      expect(m8Keys).not.toContain(forbidden);
    }
    const shape = M8Types.m8WorldStateObjectSchema.shape;
    expect(shape.schemaVersion.safeParse(10).success).toBe(true);
    expect(shape.schemaVersion.safeParse(9).success).toBe(false);
    expect(shape.engineVersion.safeParse('0.10.0').success).toBe(true);
    expect(shape.engineVersion.safeParse('0.9.0').success).toBe(false);
    expect(shape.currentMonthEventCount.safeParse(2119).success).toBe(true);
    expect(shape.currentMonthEventCount.safeParse(2120).success).toBe(false);
    expect(shape.origin.safeParse('historical:180').success).toBe(true);
    expect(shape.origin.safeParse('historical:30').success).toBe(false);
  });
});

describe('M8 commands and rejection code tables (design §5.2, §9.1)', () => {
  it('freezes the M8 command kinds and the per-command event caps', () => {
    expect(M8_COMMAND_KINDS).toEqual([...M7_COMMAND_KINDS, 'select_start_character']);
    expect(M8_COMMAND_KINDS).toHaveLength(M7_COMMAND_KINDS.length + 1);
    expect(M8_COMMAND_KINDS).toContain('select_start_character');
    expect(M8_COMMAND_KINDS).toContain('create_birth');
    expect(Object.keys(M8_COMMAND_EVENT_CAPS).sort(compareStableIds))
      .toEqual([...M8_COMMAND_KINDS].sort(compareStableIds));
    expect(M8_COMMAND_EVENT_CAPS).toEqual({ ...M7_COMMAND_EVENT_CAPS, select_start_character: 1 });
    expect(M8_COMMAND_EVENT_CAPS.select_start_character).toBe(1);
  });

  it('accepts the strict flat select_start_character envelope and keeps M7 commands intact', () => {
    const select = {
      kind: 'select_start_character',
      commandId: 'cmd_select_001',
      actorId: 'player',
      characterId: CHAR_A,
    };
    expect(m8CommandSchema.safeParse(select).success).toBe(true);
    expect(m8CommandSchema.safeParse({ ...select, unexpected: true }).success).toBe(false);
    expect(m8CommandSchema.safeParse({ ...select, actorId: CHAR_A }).success).toBe(false);
    expect(m8CommandSchema.safeParse({ ...select, characterId: undefined }).success).toBe(false);

    const m7Command = m7CommandSchema.parse({
      commandId: 'cmd_explore_ruin',
      actorId: CHAR_A,
      expectedRevision: 0,
      kind: 'explore_ruin',
      payload: { actingCharacterId: CHAR_A, ruinId: 'ruin_000001', approach: 'cautious' },
    });
    expect(m8CommandSchema.safeParse(m7Command).success).toBe(true);
    expect(m8CommandFingerprint(m7Command)).toBe(m7CommandFingerprint(m7Command));
    const fingerprint = m8CommandFingerprint(select as never);
    expect(fingerprint).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(m8CommandFingerprint({ ...select, characterId: 'character_0002' } as never)).not.toBe(fingerprint);
  });

  it('freezes the closed M8 rejection code table', () => {
    expect([...M8_ONLY_REJECTION_CODES]).toEqual(['HISTORICAL_SELECTION_CLOSED', 'CHARACTER_UNAVAILABLE']);
    expect(M8_ONLY_REJECTION_CODES).toContain('HISTORICAL_SELECTION_CLOSED');
    expect(M8_ONLY_REJECTION_CODES).toContain('CHARACTER_UNAVAILABLE');
    expect(M8_ONLY_REJECTION_CODES).not.toContain('INVALID_COMMAND');
    expect(M7_REJECTION_CODES).not.toContain('HISTORICAL_SELECTION_CLOSED');
    expect(M7_REJECTION_CODES).toContain('CHARACTER_UNAVAILABLE');
    expect(M7_ONLY_REJECTION_CODES).toContain('CHARACTER_UNAVAILABLE');
    expect(M8_REJECTION_CODES).toContain('INVALID_COMMAND');
    expect(new Set(M8_REJECTION_CODES).size).toBe(M8_REJECTION_CODES.length);
    expect([...M8_REJECTION_CODES]).toEqual([...new Set([...M7_REJECTION_CODES, ...M8_ONLY_REJECTION_CODES])]);
    expect(M8_REJECTION_CODES).toHaveLength(M7_REJECTION_CODES.length + 1);
  });
});

describe('M8 Legends constants (design §7)', () => {
  it('freezes the six Legends kinds, limits and closed major-event table', () => {
    expect(M8Types.M8_LEGENDS_KINDS).toEqual(['person', 'family', 'place', 'technique', 'artifact', 'event']);
    expect(M8Types.M8_LEGENDS_MAX_ENTRIES_PER_KIND).toBe(200);
    expect(M8Types.M8_LEGENDS_PAGE_SIZE).toBe(50);
    expect(M8Types.M8_LEGENDS_MAX_TIMELINE).toBe(200);
    expect(M8Types.M8_LEGENDS_KEY_PREFIX).toBe('m8.legends.');
    expect(M8Types.M8_LEGENDS_HISTORY_GAP_MESSAGE_KEY).toBe('m8.legends.historyGap');
    expect(new Set(M8Types.M8_LEGENDS_EVENT_TYPES).size).toBe(M8Types.M8_LEGENDS_EVENT_TYPES.length);
    for (const required of [
      'world_upgraded', 'character_died', 'controlled_character_changed', 'character_born',
      'office_filled', 'office_vacated', 'war_declared', 'war_ended', 'village_founded',
      'knowledge_invented', 'knowledge_lost', 'ruin_discovered', 'ruin_opened', 'ruin_collapsed',
      'artifact_recorded', 'artifact_destroyed', 'creature_sighted', 'creature_died',
      'pact_formed', 'pact_breached', 'pact_ended', 'realm_gate_opened', 'realm_entered',
      'realm_exited', 'breakthrough_achieved', 'breakthrough_ended', 'historical_start_selected',
    ]) {
      expect(M8Types.M8_LEGENDS_EVENT_TYPES, required).toContain(required);
    }
    for (const type of M8Types.M8_LEGENDS_EVENT_TYPES) {
      expect(type).toMatch(/^[a-z][a-z0-9_]*$/u);
    }
    // Major M7 events come from the frozen M7 event catalog; noise types stay out.
    for (const type of M8Types.M8_LEGENDS_EVENT_TYPES.filter((entry) => entry !== 'historical_start_selected'
      && entry !== 'world_upgraded')) {
      const known = (M7Types.M7_EVENT_TYPES as readonly string[]).includes(type)
        || [
          'character_born', 'character_died', 'controlled_character_changed', 'clan_leader_changed',
          'office_filled', 'office_vacated', 'village_founded', 'war_declared', 'war_ended',
          'knowledge_invented', 'knowledge_lost',
        ].includes(type);
      expect(known, type).toBe(true);
    }
    for (const noise of [
      'month_advanced', 'settlement_month_settled', 'skill_progressed', 'economy_monthly',
      'combat_round_resolved', 'sandbox_settings_changed',
    ]) {
      expect(M8Types.M8_LEGENDS_EVENT_TYPES).not.toContain(noise);
    }
  });
});

describe('M8 owner manifest, public name tables and layer boundaries (design §2.5)', () => {
  const EXPECTED_OWNERS: Array<[string, string]> = [
    ['src/simulation/core/m8Types.ts', 'C1'],
    ['src/simulation/core/m8Budget.ts', 'C1'],
    ['src/simulation/core/m8Commands.ts', 'C1'],
    ['src/simulation/core/m8State.ts', 'C1'],
    ['src/simulation/core/m8Content.ts', 'C1'],
    ['src/simulation/history/types.ts', 'C4'],
    ['src/simulation/history/legends.ts', 'C4'],
    ['src/simulation/history/selection.ts', 'C2'],
    ['src/simulation/core/m8Engine.ts', 'C2'],
    ['src/simulation/core/m8WorldCreation.ts', 'C2/C3'],
    ['src/simulation/core/m8Queries.ts', 'C3'],
    ['src/persistence/m8Archive.ts', 'C5a'],
    ['src/persistence/m8Migration.ts', 'C5b'],
    ['src/persistence/m8Store.ts', 'C5b'],
    ['src/workers/m8Protocol.ts', 'C6'],
    ['src/workers/m8EngineService.ts', 'C6'],
    ['src/workers/m8EngineClient.ts', 'C6'],
    ['src/workers/m8EngineWorker.ts', 'C6'],
    ['src/app/m8App.ts', 'C7'],
    ['src/app/m8View.ts', 'C7'],
    ['src/app/m8Localization.ts', 'C7'],
    ['src/app/main.ts', 'C7'],
    ['tests/unit/m8Contract.test.ts', 'C1'],
    ['tests/integration/m8ReplayParity.test.ts', 'C2'],
  ];

  it('freezes the owner file manifest as data (no existence check for uncreated files)', () => {
    expect(M8Types.M8_OWNER_FILES.map((entry) => [entry.path, entry.ownerCard])).toEqual(EXPECTED_OWNERS);
    expect(M8Types.M8_OWNER_FILES.every((entry) => entry.role === 'coder')).toBe(true);
    expect(new Set(M8Types.M8_OWNER_FILES.map((entry) => entry.path)).size).toBe(M8Types.M8_OWNER_FILES.length);
    for (const file of CREATED_SOURCE_FILES) {
      expect(existsSync(path.join(ROOT, file)), file).toBe(true);
    }
    expect(existsSync(path.join(ROOT, 'tests/unit/m8Contract.test.ts'))).toBe(true);
  });

  it('lists the pinned m8Archive and m8Migration public names for C5a/C5b', () => {
    expect([...M8Types.M8_ARCHIVE_PUBLIC_NAMES]).toEqual([
      'M8PortableArchive', 'M8PortableArchiveContents', 'M8DurableHeaderV7', 'M8PortableHistoryV7',
      'createM8PortableArchive', 'encodeM8PortableArchive', 'decodeM8PortableArchive', 'parseM8PortableArchive',
      'M8ArchiveValidationOptions', 'M8WorldUpgradedEvent',
    ]);
    expect([...M8Types.M8_MIGRATION_PUBLIC_NAMES]).toEqual([
      'migrateM7WorldToM8', 'migrateM7PortableWorldToM8',
      'migrateM0ArchiveToM8', 'migrateM1ArchiveToM8', 'migrateM2SourceToM8', 'migrateM3WorldToM8',
      'migrateM4WorldToM8', 'migrateM5WorldToM8', 'migrateM6WorldToM8',
      'migrateM3PortableWorldToM8', 'migrateM4PortableWorldToM8', 'migrateM5PortableWorldToM8',
      'migrateM6PortableWorldToM8', 'MigrateM8Options', 'M8MigrationResult',
    ]);
  });

  it('keeps every created contract file inside the simulation layer', () => {
    const forbidden = /(\/persistence\/|\/workers\/|\/app\/|\/history\/|^persistence\/|^workers\/|^app\/)/u;
    for (const file of [...CREATED_SOURCE_FILES, 'tests/unit/m8Contract.test.ts']) {
      const text = readFileSync(path.join(ROOT, file), 'utf8');
      const specifiers = [...text.matchAll(/from\s+['"]([^'"]+)['"]/gu)].map((match) => match[1]!);
      for (const specifier of specifiers) {
        expect(forbidden.test(specifier), `${file} imports ${specifier}`).toBe(false);
      }
      if (file.endsWith('m8Types.ts')) {
        expect(specifiers.some((specifier) => specifier.includes('m8'))).toBe(false);
      }
    }
    // history/** files are owned by C2/C4 and do not exist at C1; once they do,
    // the frozen boundary forbids core/m8* and core/m*Engine* imports.
    for (const file of [
      'src/simulation/history/types.ts',
      'src/simulation/history/legends.ts',
      'src/simulation/history/selection.ts',
    ]) {
      if (!existsSync(path.join(ROOT, file))) continue;
      const text = readFileSync(path.join(ROOT, file), 'utf8');
      const specifiers = [...text.matchAll(/from\s+['"]([^'"]+)['"]/gu)].map((match) => match[1]!);
      for (const specifier of specifiers) {
        expect(/(core\/m8|\/core\/m\d*Engine|persistence|workers|\/app\/)/u.test(specifier),
          `${file} imports ${specifier}`).toBe(false);
      }
    }
  });

  it('keeps the m8 content pack registered additively with a frozen manifest', () => {
    expect(M8_CONTENT_PACK.id).toBe(M8Types.M8_CONTENT_PACK_ID);
    expect(M8_CONTENT_PACK.version).toBe(M8Types.M8_CONTENT_VERSION);
    expect(M8_CONTENT_MANIFEST.hash).toBe(M8_CONTENT_HASH);
    expect(M8_CONTENT_MANIFEST.hash).toBe(createM8ContentRegistry().manifest().hash);
    expect(M8_CONTENT_MANIFEST.packs.find((pack) => pack.id === 'shinobi-m8')?.version).toBe('1.0.0');
    expect(m8Content().contentHash).toBe(M8_CONTENT_HASH);
    expect(HASH).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(canonicalJson([M8Types.M8_ENGINE_VERSION, M8Types.M8_SCHEMA_VERSION])).toBe('["0.10.0",10]');
  });
});
