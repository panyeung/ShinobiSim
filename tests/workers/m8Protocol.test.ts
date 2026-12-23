import { describe, expect, it } from 'vitest';

import { MAX_MONTH_INDEX } from '../../src/simulation/core/clock';
import { M8_LEGENDS_KINDS } from '../../src/simulation/core/m8Types';
import {
  M8_WORKER_ERROR_CODES,
  M8_WORKER_OPERATION_TYPES,
  base64DecodedByteLength,
  base64ToBytes,
  bytesToBase64,
  isM8CreateCancelled,
  m8EngineQuerySchema,
  m8WorkerErrorSchema,
  m8WorkerOperationSchema,
  m8WorkerProgressMessageSchema,
  m8WorkerProgressSchema,
  m8WorkerRequestSchema,
  m8WorkerResponseSchema,
  type M8AdvanceCommand,
  type M8CreateWorldResult,
  type M8EngineQuery,
  type M8NonAdvanceCommand,
  type M8WorkerOperation,
  type M8WorkerRequest,
} from '../../src/workers/m8Protocol';

const SELECT_COMMAND = {
  kind: 'select_start_character',
  commandId: 'cmd-select-1',
  actorId: 'player',
  characterId: 'character_000001',
} as unknown as M8NonAdvanceCommand;

const ADVANCE_COMMAND = {
  commandId: 'cmd-advance-1',
  actorId: 'character_000001',
  expectedRevision: 0,
  kind: 'advance',
  payload: { months: 2, interruptionPolicy: 'none' },
} as unknown as M8AdvanceCommand;

const QUERIES: readonly M8EngineQuery[] = [
  { kind: 'list_ruins' },
  { kind: 'list_artifacts' },
  { kind: 'list_creatures' },
  { kind: 'list_pacts' },
  { kind: 'list_realms' },
  { kind: 'list_breakthroughs' },
  { kind: 'legends_overview' },
  { kind: 'legends_list', payload: { kind: 'person', page: 0 } },
  { kind: 'legends_entry', payload: { entryId: 'person-character_000001' } },
];

const OPERATIONS: readonly M8WorkerOperation[] = [
  { type: 'create', seed: 'm8-protocol-seed' },
  { type: 'create', seed: 'm8-protocol-seed', professionId: null },
  {
    type: 'create',
    seed: 'm8-protocol-seed',
    professionId: 'shinobi-m5:profession-1',
    historicalStartMonths: 60,
    commandId: 'cmd-create-1',
  },
  { type: 'load', worldId: 'world_abcdefabcdef', branchId: 'main' },
  { type: 'listStored' },
  { type: 'migrateStored', sourceWorldId: 'world_m7_source' },
  { type: 'save' },
  { type: 'command', command: SELECT_COMMAND },
  { type: 'advance', command: ADVANCE_COMMAND },
  { type: 'cancel', commandId: 'cmd-advance-1' },
  ...QUERIES.map((query): M8WorkerOperation => ({ type: 'query', query })),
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
    label: '回滚分支',
  },
  {
    type: 'createBranch',
    worldId: 'world_abcdefabcdef',
    branchId: 'main',
    label: 'Alpha',
    from: 'head',
  },
  {
    type: 'createBranch',
    worldId: 'world_abcdefabcdef',
    branchId: 'main',
    label: 'Beta',
    from: { snapshotId: 'snapshot_abcdefabcdef' },
  },
  { type: 'listBranches', worldId: 'world_abcdefabcdef' },
  { type: 'renameBranch', worldId: 'world_abcdefabcdef', branchId: 'main', label: '主线 2' },
  { type: 'deleteBranch', worldId: 'world_abcdefabcdef', branchId: 'branch_abcdefabcdef' },
];

describe('M8 worker protocol shapes (design §9.1, §9.2)', () => {
  it('defines the closed operation list and validates every op/query round-trip strictly', () => {
    expect([...M8_WORKER_OPERATION_TYPES].sort()).toEqual([
      'advance',
      'cancel',
      'command',
      'create',
      'createBranch',
      'createSnapshot',
      'deleteBranch',
      'deleteSnapshot',
      'export',
      'importPortable',
      'listBranches',
      'listSnapshots',
      'listStored',
      'load',
      'migrateStored',
      'query',
      'renameBranch',
      'restoreSnapshot',
      'save',
    ]);
    expect(new Set(OPERATIONS.map((operation) => operation.type)).size).toBe(M8_WORKER_OPERATION_TYPES.length);
    expect(new Set(OPERATIONS.map((operation) => operation.type))).toEqual(new Set(M8_WORKER_OPERATION_TYPES));

    for (const operation of OPERATIONS) {
      const parsedOp = m8WorkerOperationSchema.safeParse(operation);
      expect(parsedOp.success, JSON.stringify(operation)).toBe(true);
      const request: M8WorkerRequest = { requestId: 'm8-1', operation };
      expect(m8WorkerRequestSchema.safeParse(request).success).toBe(true);
      const roundTripped = JSON.parse(JSON.stringify(request)) as unknown;
      expect(m8WorkerRequestSchema.safeParse(roundTripped).success).toBe(true);
    }

    for (const query of QUERIES) {
      expect(m8EngineQuerySchema.safeParse(query).success, JSON.stringify(query)).toBe(true);
      expect(m8EngineQuerySchema.safeParse(JSON.parse(JSON.stringify(query))).success).toBe(true);
    }
    expect(M8_LEGENDS_KINDS).toEqual(['person', 'family', 'place', 'technique', 'artifact', 'event']);
  });

  it('rejects malformed operations, queries and requests at the strict boundaries', () => {
    const invalidOps: unknown[] = [
      { type: 'bogus' },
      { type: 'create', seed: '' },
      { type: 'create', seed: 'x'.repeat(129) },
      { type: 'create', seed: 's', historicalStartMonths: 30 },
      { type: 'create', seed: 's', extra: true },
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
      { type: 'query', query: { kind: 'list_nations' } },
      { type: 'query', query: { kind: 'list_ruins', extra: true } },
      { type: 'query', query: { kind: 'legends_list', payload: { kind: 'person' } } },
      { type: 'query', query: { kind: 'legends_entry', payload: { entryId: '' } } },
    ];
    for (const candidate of invalidOps) {
      expect(m8WorkerOperationSchema.safeParse(candidate).success, JSON.stringify(candidate)).toBe(false);
    }
    const invalidQueries: unknown[] = [
      { kind: 'list_nations' },
      { kind: 'legends_overview', payload: {} },
      { kind: 'legends_list' },
      { kind: 'legends_list', payload: { kind: 'person', page: 0, extra: 1 } },
      { kind: 'legends_entry', payload: {} },
    ];
    for (const candidate of invalidQueries) {
      expect(m8EngineQuerySchema.safeParse(candidate).success, JSON.stringify(candidate)).toBe(false);
    }
    expect(m8WorkerRequestSchema.safeParse({ operation: { type: 'listStored' } }).success).toBe(false);
    expect(m8WorkerRequestSchema.safeParse({ requestId: 'r', operation: { type: 'listStored' }, extra: 1 }).success)
      .toBe(false);
  });

  it('freezes response, error and progress schemas', () => {
    expect(M8_WORKER_ERROR_CODES).toEqual(expect.arrayContaining([
      'INVALID_REQUEST', 'INVALID_QUERY', 'NO_WORLD', 'NOT_FOUND', 'CORRUPT', 'STALE_HEAD', 'SAVE_CONFLICT',
      'MIGRATION_CONFLICT', 'EXPORT_TOO_LARGE', 'IMPORT_TOO_LARGE', 'IMPORT_INVALID_JSON',
      'IMPORT_INVALID_FORMAT', 'IMPORT_INVALID_STATE', 'IMPORT_INVALID_ARCHIVE', 'IMPORT_INCOMPATIBLE',
      'IMPORT_UNSUPPORTED_VERSION', 'IMPORT_CHECKSUM_MISMATCH', 'ARCHIVE_ERROR', 'ENGINE_ERROR',
      'INVALID_HISTORICAL_START', 'INVALID_IDENTITY', 'INVALID_STATE', 'INVALID_LABEL', 'CORRUPT_RECORD',
      'WORLD_ALREADY_EXISTS', 'BRANCH_NOT_FOUND', 'BRANCH_NAME_TAKEN', 'BRANCH_LIMIT',
      'BRANCH_SOURCE_INVALID', 'BRANCH_CANNOT_DELETE_MAIN', 'BRANCH_HAS_CHILDREN', 'SNAPSHOT_NOT_FOUND',
      'SNAPSHOT_LIMIT', 'SNAPSHOT_CORRUPT', 'LEGENDS_PAGE_OUT_OF_RANGE', 'LEGENDS_ENTRY_NOT_FOUND',
      'LEGENDS_KIND_INVALID', 'WORKER_FAILED', 'CLIENT_CLOSED', 'PROTOCOL_ERROR',
    ]));
    expect(new Set(M8_WORKER_ERROR_CODES).size).toBe(M8_WORKER_ERROR_CODES.length);

    for (const code of M8_WORKER_ERROR_CODES) {
      expect(m8WorkerErrorSchema.safeParse({ code, message: 'boom' }).success, code).toBe(true);
    }
    expect(m8WorkerErrorSchema.safeParse({ code: 'NOT_A_CODE', message: 'boom' }).success).toBe(false);

    const progress = { completedMonths: 1, totalMonths: 60, revision: 1, monthIndex: 1 };
    expect(m8WorkerProgressSchema.safeParse(progress).success).toBe(true);
    expect(m8WorkerProgressMessageSchema.safeParse({ requestId: 'm8-1', progress }).success).toBe(true);
    expect(m8WorkerProgressSchema.safeParse({ ...progress, totalMonths: 0 }).success).toBe(false);
    expect(m8WorkerProgressSchema.safeParse({ ...progress, monthIndex: MAX_MONTH_INDEX + 1 }).success).toBe(false);
    expect(m8WorkerProgressSchema.safeParse({ ...progress, extra: 1 }).success).toBe(false);

    const okResponse = { requestId: 'm8-1', ok: true, value: { revision: 0 } };
    const errorResponse = { requestId: 'm8-1', ok: false, error: { code: 'NO_WORLD', message: 'none' } };
    expect(m8WorkerResponseSchema.safeParse(okResponse).success).toBe(true);
    expect(m8WorkerResponseSchema.safeParse(errorResponse).success).toBe(true);
    expect(m8WorkerResponseSchema.safeParse({ ...okResponse, extra: 1 }).success).toBe(false);
    expect(m8WorkerResponseSchema.safeParse({ requestId: 'm8-1', ok: false, value: null }).success).toBe(false);

    expect(isM8CreateCancelled({ status: 'cancelled', monthsCompleted: 1, totalMonths: 60 })).toBe(true);
    const stateLike = { worldId: 'world_1', revision: 0 } as unknown as M8CreateWorldResult;
    expect(isM8CreateCancelled(stateLike)).toBe(false);
  });

  it('round-trips base64 helpers across chunk boundaries and rejects malformed input', () => {
    expect(base64DecodedByteLength('')).toBe(0);
    expect(base64DecodedByteLength('AA==')).toBe(1);
    expect(base64DecodedByteLength('AAA=')).toBe(2);
    expect(base64DecodedByteLength('AAAA')).toBe(3);
    expect(base64DecodedByteLength('AAAAAA==')).toBe(4);
    for (const size of [0, 1, 2, 3, 255, 32_767, 32_768, 32_769, 1_048_577, 1_572_864]) {
      const bytes = new Uint8Array(size);
      for (let index = 0; index < size; index += 1) bytes[index] = (index * 31 + 7) % 256;
      const base64 = bytesToBase64(bytes);
      expect(base64DecodedByteLength(base64), String(size)).toBe(size);
      const decoded = base64ToBytes(base64);
      expect(decoded.byteLength, String(size)).toBe(size);
      if (size <= 32_769) expect(Array.from(decoded)).toEqual(Array.from(bytes));
      else {
        expect(decoded[0]).toBe(bytes[0]);
        expect(decoded[size - 1]).toBe(bytes[size - 1]);
        const middle = Math.floor(size / 2);
        expect(decoded[middle]).toBe(bytes[middle]);
      }
    }
    for (const malformed of ['!', 'not base64!!', 'abc', 'ab=c', 'a===', '====']) {
      expect(() => base64DecodedByteLength(malformed), malformed).toThrow();
      expect(() => base64ToBytes(malformed), malformed).toThrow();
    }
  });
});
