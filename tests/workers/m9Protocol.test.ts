import { describe, expect, it } from 'vitest';

import { MAX_MONTH_INDEX } from '../../src/simulation/core/clock';
import {
  M9_MOD_ERROR_CODES,
  M9_OP_NAMES,
  M9_QUERY_NAMES,
  M9_STORE_ERROR_CODES,
} from '../../src/simulation/core/m9Types';
import {
  M9_WORKER_ERROR_CODES,
  M9_WORKER_OPERATION_TYPES,
  base64DecodedByteLength,
  base64ToBytes,
  bytesToBase64,
  isM9CreateCancelled,
  m9EngineQuerySchema,
  m9WorkerErrorSchema,
  m9WorkerOperationSchema,
  m9WorkerProgressMessageSchema,
  m9WorkerProgressSchema,
  m9WorkerRequestSchema,
  m9WorkerResponseSchema,
  type M9AdvanceCommand,
  type M9CreateWorldResult,
  type M9EngineQuery,
  type M9NonAdvanceCommand,
  type M9WorkerOperation,
  type M9WorkerRequest,
} from '../../src/workers/m9Protocol';

const SELECT_COMMAND = {
  kind: 'select_start_character',
  commandId: 'cmd-select-1',
  actorId: 'player',
  characterId: 'character_000001',
} as unknown as M9NonAdvanceCommand;

const ADVANCE_COMMAND = {
  commandId: 'cmd-advance-1',
  actorId: 'character_000001',
  expectedRevision: 0,
  kind: 'advance',
  payload: { months: 2, interruptionPolicy: 'none' },
} as unknown as M9AdvanceCommand;

const QUERIES: readonly M9EngineQuery[] = [
  { kind: 'list_ruins' },
  { kind: 'list_artifacts' },
  { kind: 'list_creatures' },
  { kind: 'list_pacts' },
  { kind: 'list_realms' },
  { kind: 'list_breakthroughs' },
  { kind: 'legends_overview' },
  { kind: 'legends_list', payload: { kind: 'person', page: 0 } },
  { kind: 'legends_entry', payload: { entryId: 'person-character_000001' } },
  { kind: 'rules_overview' },
  { kind: 'character_rules', payload: { characterId: 'character_000001' } },
];

const OPERATIONS: readonly M9WorkerOperation[] = [
  { type: 'create', seed: 'm9-protocol-seed' },
  { type: 'create', seed: 'm9-protocol-seed', professionId: null },
  {
    type: 'create',
    seed: 'm9-protocol-seed',
    professionId: 'shinobi-m5:profession-1',
    historicalStartMonths: 60,
    commandId: 'cmd-create-1',
  },
  {
    type: 'create',
    seed: 'm9-protocol-seed',
    scenarioId: 'm9-fixture-cultivation:scenario-main',
    modIds: ['m9-fixture-cultivation'],
  },
  { type: 'load', worldId: 'world_abcdefabcdef', branchId: 'main' },
  { type: 'listStored' },
  { type: 'migrateStored', sourceWorldId: 'world_m8_source' },
  { type: 'save' },
  { type: 'command', command: SELECT_COMMAND },
  { type: 'advance', command: ADVANCE_COMMAND },
  { type: 'cancel', commandId: 'cmd-advance-1' },
  ...QUERIES.map((query): M9WorkerOperation => ({ type: 'query', query })),
  { type: 'export', worldId: 'world_abcdefabcdef', branchId: 'main' },
  { type: 'importPortable', base64: 'AA==' },
  { type: 'createSnapshot', worldId: 'world_abcdefabcdef', branchId: 'main', label: '检查点一' },
  { type: 'listSnapshots', worldId: 'world_abcdefabcdef', branchId: 'main' },
  {
    type: 'deleteSnapshot',
    worldId: 'world_abcdefabcdef',
    branchId: 'main',
    snapshotId: 'snapshot_abcdefabcdef',
  },
  {
    type: 'restoreSnapshot',
    worldId: 'world_abcdefabcdef',
    branchId: 'main',
    snapshotId: 'snapshot_abcdefabcdef',
    label: '恢复一',
  },
  {
    type: 'createBranch',
    worldId: 'world_abcdefabcdef',
    branchId: 'branch_abcdefabcdef',
    label: 'Alpha',
    from: 'head',
  },
  {
    type: 'createBranch',
    worldId: 'world_abcdefabcdef',
    branchId: 'branch_abcdefabcdef',
    label: 'Beta',
    from: { snapshotId: 'snapshot_abcdefabcdef' },
  },
  { type: 'listBranches', worldId: 'world_abcdefabcdef' },
  { type: 'renameBranch', worldId: 'world_abcdefabcdef', branchId: 'main', label: '主线 2' },
  { type: 'deleteBranch', worldId: 'world_abcdefabcdef', branchId: 'branch_abcdefabcdef' },
  { type: 'validateMod', base64: 'AA==' },
  { type: 'installMod', base64: 'AA==', fileName: 'm9-fixture-cultivation.shinobi-mod.json' },
  { type: 'listMods' },
  { type: 'removeMod', modId: 'm9-fixture-cultivation' },
  { type: 'setModEnabled', modId: 'm9-fixture-cultivation', enabled: false },
  { type: 'exportMod', modId: 'm9-fixture-cultivation' },
  { type: 'listScenarios' },
];

describe('M9 worker protocol shapes (design §8.2, §8.4)', () => {
  it('freezes the 26 operations (from the contract table) and validates every op/query round-trip strictly', () => {
    expect(M9_WORKER_OPERATION_TYPES).toBe(M9_OP_NAMES);
    expect([...M9_WORKER_OPERATION_TYPES]).toHaveLength(26);
    expect(new Set(M9_WORKER_OPERATION_TYPES).size).toBe(26);
    expect(OPERATIONS.map((operation) => operation.type).length).toBeGreaterThanOrEqual(26);
    expect(new Set(OPERATIONS.map((operation) => operation.type))).toEqual(new Set(M9_WORKER_OPERATION_TYPES));

    for (const operation of OPERATIONS) {
      const parsedOp = m9WorkerOperationSchema.safeParse(operation);
      expect(parsedOp.success, JSON.stringify(operation)).toBe(true);
      const request: M9WorkerRequest = { requestId: 'm9-1', operation };
      expect(m9WorkerRequestSchema.safeParse(request).success).toBe(true);
      const roundTripped = JSON.parse(JSON.stringify(request)) as unknown;
      expect(m9WorkerRequestSchema.safeParse(roundTripped).success).toBe(true);
    }

    expect(QUERIES).toHaveLength(11);
    expect(new Set(QUERIES.map((query) => query.kind))).toEqual(new Set(M9_QUERY_NAMES));
    for (const query of QUERIES) {
      expect(m9EngineQuerySchema.safeParse(query).success, JSON.stringify(query)).toBe(true);
      expect(m9EngineQuerySchema.safeParse(JSON.parse(JSON.stringify(query))).success).toBe(true);
    }
  });

  it('rejects malformed operations, queries and requests at the strict boundaries', () => {
    const invalidOps: unknown[] = [
      { type: 'bogus' },
      { type: 'create' },
      { type: 'create', seed: '' },
      { type: 'create', seed: 'x'.repeat(129) },
      { type: 'create', seed: 's', historicalStartMonths: 30 },
      { type: 'create', seed: 's', extra: true },
      { type: 'create', seed: 's', scenarioId: '' },
      { type: 'create', seed: 's', modIds: 'm9-fixture-cultivation' },
      { type: 'create', seed: 's', modIds: [''] },
      { type: 'load', worldId: 'world_1' },
      { type: 'load', worldId: '', branchId: 'main' },
      { type: 'save', extra: 1 },
      { type: 'cancel', commandId: '' },
      { type: 'export', worldId: 'world_1' },
      { type: 'export', worldId: 'world_1', branchId: 'main', extra: true },
      { type: 'importPortable' },
      { type: 'createBranch', worldId: 'world_1', branchId: 'main', label: 'Alpha', from: 'bogus' },
      { type: 'createSnapshot', worldId: 'world_1', branchId: 'main' },
      { type: 'listSnapshots', worldId: 'world_1' },
      { type: 'deleteSnapshot', worldId: 'world_1', branchId: 'main' },
      { type: 'renameBranch', worldId: 'world_1', branchId: 'main' },
      { type: 'deleteBranch', worldId: 'world_1' },
      { type: 'listBranches' },
      { type: 'validateMod' },
      { type: 'validateMod', base64: 'AA==', extra: 1 },
      { type: 'installMod' },
      { type: 'installMod', base64: 'AA==', fileName: '' },
      { type: 'installMod', base64: 'AA==', extra: true },
      { type: 'listMods', extra: 1 },
      { type: 'removeMod' },
      { type: 'removeMod', modId: '' },
      { type: 'removeMod', modId: 'mod-a', extra: true },
      { type: 'setModEnabled', modId: 'mod-a' },
      { type: 'setModEnabled', modId: 'mod-a', enabled: 'yes' },
      { type: 'exportMod' },
      { type: 'exportMod', modId: '' },
      { type: 'listScenarios', extra: 1 },
      { type: 'query', query: { kind: 'list_nations' } },
      { type: 'query', query: { kind: 'list_ruins', extra: true } },
      { type: 'query', query: { kind: 'legends_list', payload: { kind: 'person' } } },
      { type: 'query', query: { kind: 'legends_entry', payload: { entryId: '' } } },
    ];
    for (const candidate of invalidOps) {
      expect(m9WorkerOperationSchema.safeParse(candidate).success, JSON.stringify(candidate)).toBe(false);
    }
    const invalidQueries: unknown[] = [
      { kind: 'list_nations' },
      { kind: 'legends_overview', payload: {} },
      { kind: 'legends_list' },
      { kind: 'legends_list', payload: { kind: 'person', page: 0, extra: 1 } },
      { kind: 'legends_entry', payload: {} },
      { kind: 'rules_overview', payload: {} },
      { kind: 'rules_overview', extra: 1 },
      { kind: 'character_rules' },
      { kind: 'character_rules', payload: {} },
      { kind: 'character_rules', payload: { characterId: '' } },
      { kind: 'character_rules', payload: { characterId: 'character_0001', extra: 1 } },
    ];
    for (const candidate of invalidQueries) {
      expect(m9EngineQuerySchema.safeParse(candidate).success, JSON.stringify(candidate)).toBe(false);
    }
    expect(m9WorkerRequestSchema.safeParse({ operation: { type: 'listStored' } }).success).toBe(false);
    expect(m9WorkerRequestSchema.safeParse({ requestId: 'r', operation: { type: 'listStored' }, extra: 1 }).success)
      .toBe(false);
  });

  it('freezes response, error and progress schemas plus the closed M9 error-code union', () => {
    expect(M9_WORKER_ERROR_CODES).toEqual(expect.arrayContaining([
      'INVALID_REQUEST', 'INVALID_QUERY', 'NO_WORLD', 'NOT_FOUND', 'CORRUPT', 'STALE_HEAD', 'SAVE_CONFLICT',
      'MIGRATION_CONFLICT', 'EXPORT_TOO_LARGE', 'IMPORT_TOO_LARGE', 'IMPORT_INVALID_JSON',
      'IMPORT_INVALID_FORMAT', 'IMPORT_INVALID_STATE', 'IMPORT_INVALID_ARCHIVE', 'IMPORT_INCOMPATIBLE',
      'IMPORT_UNSUPPORTED_VERSION', 'IMPORT_CHECKSUM_MISMATCH', 'ARCHIVE_ERROR', 'ENGINE_ERROR',
      'INVALID_HISTORICAL_START', 'INVALID_IDENTITY', 'INVALID_STATE', 'INVALID_LABEL', 'CORRUPT_RECORD',
      'WORLD_ALREADY_EXISTS', 'BRANCH_NOT_FOUND', 'BRANCH_NAME_TAKEN', 'BRANCH_LIMIT',
      'BRANCH_SOURCE_INVALID', 'BRANCH_CANNOT_DELETE_MAIN', 'BRANCH_HAS_CHILDREN', 'SNAPSHOT_NOT_FOUND',
      'SNAPSHOT_LIMIT', 'SNAPSHOT_CORRUPT', 'LEGENDS_PAGE_OUT_OF_RANGE', 'LEGENDS_ENTRY_NOT_FOUND',
      'LEGENDS_KIND_INVALID', 'WORKER_FAILED', 'CLIENT_CLOSED', 'PROTOCOL_ERROR',
      'MOD_MISSING', 'MOD_MANIFEST_PIN_MISMATCH', 'SCENARIO_NOT_FOUND', 'SCENARIO_MODS_MISMATCH',
      'SCENARIO_HISTORICAL_UNSUPPORTED', 'RULE_FIRE_LIMIT', 'RULE_EVALUATION_LIMIT', 'RULE_STATE_LIMIT',
    ]));
    for (const code of M9_MOD_ERROR_CODES) {
      expect(M9_WORKER_ERROR_CODES, code).toContain(code);
    }
    for (const code of [
      'MOD_IN_USE', 'MOD_NOT_FOUND', 'MOD_MISSING', 'MOD_MANIFEST_PIN_MISMATCH',
      'SCENARIO_NOT_FOUND', 'SCENARIO_MODS_MISMATCH', 'SCENARIO_HISTORICAL_UNSUPPORTED',
    ]) {
      expect(M9_STORE_ERROR_CODES, code).toContain(code);
      expect(M9_WORKER_ERROR_CODES, code).toContain(code);
    }
    expect(new Set(M9_WORKER_ERROR_CODES).size).toBe(M9_WORKER_ERROR_CODES.length);

    for (const code of M9_WORKER_ERROR_CODES) {
      expect(m9WorkerErrorSchema.safeParse({ code, message: 'boom' }).success, code).toBe(true);
    }
    expect(m9WorkerErrorSchema.safeParse({ code: 'NOT_A_CODE', message: 'boom' }).success).toBe(false);

    const progress = { completedMonths: 1, totalMonths: 60, revision: 1, monthIndex: 1 };
    expect(m9WorkerProgressSchema.safeParse(progress).success).toBe(true);
    expect(m9WorkerProgressMessageSchema.safeParse({ requestId: 'm9-1', progress }).success).toBe(true);
    expect(m9WorkerProgressSchema.safeParse({ ...progress, totalMonths: 0 }).success).toBe(false);
    expect(m9WorkerProgressSchema.safeParse({ ...progress, monthIndex: MAX_MONTH_INDEX + 1 }).success).toBe(false);
    expect(m9WorkerProgressSchema.safeParse({ ...progress, extra: 1 }).success).toBe(false);

    const okResponse = { requestId: 'm9-1', ok: true, value: { revision: 0 } };
    const errorResponse = { requestId: 'm9-1', ok: false, error: { code: 'MOD_INVALID_JSON', message: 'bad' } };
    expect(m9WorkerResponseSchema.safeParse(okResponse).success).toBe(true);
    expect(m9WorkerResponseSchema.safeParse(errorResponse).success).toBe(true);
    expect(m9WorkerResponseSchema.safeParse({ ...okResponse, extra: 1 }).success).toBe(false);
    expect(m9WorkerResponseSchema.safeParse({ requestId: 'm9-1', ok: false, value: null }).success).toBe(false);

    expect(isM9CreateCancelled({ status: 'cancelled', monthsCompleted: 1, totalMonths: 60 })).toBe(true);
    const stateLike = { worldId: 'world_1', revision: 0 } as unknown as M9CreateWorldResult;
    expect(isM9CreateCancelled(stateLike)).toBe(false);

    expect(base64DecodedByteLength('AA==')).toBe(1);
    expect(base64ToBytes('AA==')).toEqual(new Uint8Array([0]));
    expect(bytesToBase64(new Uint8Array([0, 1, 2]))).toBe('AAEC');
  });
});
