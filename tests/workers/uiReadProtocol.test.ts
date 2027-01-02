import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  UI_READ_ENGINES,
  UI_READ_ERROR_CODES,
  UI_READ_KINDS,
  UI_READ_MAX_PAGE_SIZE,
  UI_READ_PROTOCOL,
  UI_READ_PROTOCOL_ERROR_CODES,
  parseUiReadRequest,
  parseUiReadResponse,
  uiReadRequestSchema,
  uiReadResponseSchema,
  uiReadScopeSchema,
  type UiReadErrorCode,
  type UiReadKind,
  type UiReadParseError,
  type UiReadParseResult,
  type UiReadProtocolErrorCode,
  type UiReadRequest,
  type UiReadResponse,
  type UiReadScope,
} from '../../src/workers/uiReadProtocol';

const scope: UiReadScope = { engine: 'm9', worldId: 'world_a', branchId: 'main' };

const validRequests = (): Record<UiReadKind, UiReadRequest> => ({
  dashboard: { protocol: UI_READ_PROTOCOL, requestId: 'req-1', scope, kind: 'dashboard' },
  people: {
    protocol: UI_READ_PROTOCOL,
    requestId: 'req-2',
    scope,
    kind: 'people',
    payload: { page: 0, pageSize: UI_READ_MAX_PAGE_SIZE, search: '沈', aliveOnly: true },
  },
  person: {
    protocol: UI_READ_PROTOCOL,
    requestId: 'req-3',
    scope,
    kind: 'person',
    payload: { characterId: 'character_000001', developer: true },
  },
  chronicle: {
    protocol: UI_READ_PROTOCOL,
    requestId: 'req-4',
    scope,
    kind: 'chronicle',
    payload: {
      page: 0,
      pageSize: UI_READ_MAX_PAGE_SIZE,
      monthFrom: 0,
      monthTo: 12,
      characterId: 'character_000001',
      type: 'character_born',
    },
  },
  world: {
    protocol: UI_READ_PROTOCOL,
    requestId: 'req-5',
    scope,
    kind: 'world',
  },
  preflight: {
    protocol: UI_READ_PROTOCOL,
    requestId: 'req-6',
    scope,
    kind: 'preflight',
    payload: { command: { kind: 'set_focus', commandId: 'cmd-1' } },
  },
});

function expectParseFailure<T>(result: UiReadParseResult<T>): UiReadParseError {
  expect(result.ok).toBe(false);
  if (result.ok) throw new Error('expected parse failure');
  expect(UI_READ_PROTOCOL_ERROR_CODES).toContain(result.error.code);
  expect(result.error.message.length).toBeGreaterThan(0);
  return result.error;
}

function assertNoThrow<T>(parse: () => UiReadParseResult<T>): UiReadParseResult<T> {
  let result: UiReadParseResult<T> | undefined;
  expect(() => {
    result = parse();
  }).not.toThrow();
  if (result === undefined) throw new Error('parse returned nothing');
  return result;
}

describe('ui.read.v1 protocol: requests and responses fail closed', () => {
  it('parses every valid request kind and round-trips through the schema', () => {
    expect(UI_READ_PROTOCOL).toBe('ui.read.v1');
    expect(UI_READ_ENGINES).toEqual(['m9', 'm6']);
    expect(UI_READ_KINDS).toEqual(['dashboard', 'people', 'person', 'chronicle', 'world', 'preflight']);
    expect(UI_READ_MAX_PAGE_SIZE).toBe(50);
    expect(uiReadScopeSchema.safeParse(scope).success).toBe(true);
    expect(uiReadScopeSchema.safeParse({ ...scope, engine: 'm6' }).success).toBe(true);

    const requests = validRequests();
    for (const kind of UI_READ_KINDS) {
      const request = requests[kind];
      expect(uiReadRequestSchema.safeParse(request).success).toBe(true);
      const parsed = parseUiReadRequest(request);
      expect(parsed).toEqual({ ok: true, value: request });
      const roundTripped = parseUiReadRequest(JSON.parse(JSON.stringify(request)) as unknown);
      expect(roundTripped).toEqual({ ok: true, value: request });
    }
  });

  it('rejects malformed requests with explicit fail-closed errors and never throws', () => {
    const requests = validRequests();
    expect(expectParseFailure(parseUiReadRequest({ ...requests.dashboard, protocol: 'ui.read.v2' })).code)
      .toBe('UNSUPPORTED_PROTOCOL');
    expect(expectParseFailure(parseUiReadRequest({ ...requests.dashboard, kind: 'bogus' })).code)
      .toBe('UNSUPPORTED_KIND');
    expect(expectParseFailure(parseUiReadRequest({ ...requests.dashboard, wextra: true })).code)
      .toBe('INVALID_PAYLOAD');
    expect(expectParseFailure(parseUiReadRequest({ ...requests.dashboard, requestId: '' })).code)
      .toBe('INVALID_MESSAGE');
    expect(expectParseFailure(parseUiReadRequest({ ...requests.dashboard, scope: { ...scope, engine: 'm5' } })).code)
      .toBe('INVALID_SCOPE');
    expect(expectParseFailure(parseUiReadRequest({ ...requests.dashboard, scope: { ...scope, worldId: '' } })).code)
      .toBe('INVALID_SCOPE');
    expect(expectParseFailure(parseUiReadRequest({ ...requests.dashboard, scope: { ...scope, branchId: 'main', extra: 1 } })).code)
      .toBe('INVALID_SCOPE');
    // `world` is payload-free and `preflight` requires exactly `{ command }`.
    expect(expectParseFailure(parseUiReadRequest({ ...requests.world, payload: {} })).code)
      .toBe('INVALID_PAYLOAD');
    expect(expectParseFailure(parseUiReadRequest({ ...requests.preflight, payload: {} })).code)
      .toBe('INVALID_PAYLOAD');
    expect(expectParseFailure(parseUiReadRequest({
      ...requests.preflight,
      payload: { command: {}, extra: 1 },
    })).code).toBe('INVALID_PAYLOAD');

    const people = requests.people;
    if (people.kind !== 'people') throw new Error('expected people request');
    expect(expectParseFailure(parseUiReadRequest({ ...people, payload: { page: -1, pageSize: 10 } })).code)
      .toBe('INVALID_PAYLOAD');
    expect(expectParseFailure(parseUiReadRequest({ ...people, payload: { page: 0, pageSize: 0 } })).code)
      .toBe('INVALID_PAYLOAD');
    expect(expectParseFailure(parseUiReadRequest({ ...people, payload: { page: 0, pageSize: 51 } })).code)
      .toBe('INVALID_PAYLOAD');
    expect(expectParseFailure(parseUiReadRequest({ ...people, payload: { page: 0.5, pageSize: 10 } })).code)
      .toBe('INVALID_PAYLOAD');
    expect(expectParseFailure(parseUiReadRequest({ ...people, payload: { page: 0, pageSize: 10, extra: 1 } })).code)
      .toBe('INVALID_PAYLOAD');

    const person = requests.person;
    if (person.kind !== 'person') throw new Error('expected person request');
    expect(expectParseFailure(parseUiReadRequest({ ...person, payload: { characterId: 'character_000001' } })).code)
      .toBe('INVALID_PAYLOAD');
    expect(expectParseFailure(parseUiReadRequest({ ...person, payload: { characterId: '', developer: false } })).code)
      .toBe('INVALID_PAYLOAD');

    const chronicle = requests.chronicle;
    if (chronicle.kind !== 'chronicle') throw new Error('expected chronicle request');
    expect(expectParseFailure(parseUiReadRequest({
      ...chronicle,
      payload: { page: 0, pageSize: 10, monthFrom: 12, monthTo: 3 },
    })).code).toBe('INVALID_PAYLOAD');
    expect(expectParseFailure(parseUiReadRequest({
      ...chronicle,
      payload: { page: 0, pageSize: 10, monthTo: 10_000_000 },
    })).code).toBe('INVALID_PAYLOAD');

    for (const invalid of [null, undefined, 'text', 42, [], [requests.dashboard], () => undefined]) {
      expect(expectParseFailure(parseUiReadRequest(invalid)).code).toBe('INVALID_MESSAGE');
    }

    const hostile = {
      get protocol(): string {
        throw new Error('hostile getter');
      },
    };
    const hostileResult = assertNoThrow(() => parseUiReadRequest(hostile));
    expect(expectParseFailure(hostileResult).code).toBe('INVALID_MESSAGE');
  });

  it('parses valid ok and error responses and round-trips through the schema', () => {
    const okResponses: UiReadResponse[] = [
      {
        protocol: UI_READ_PROTOCOL,
        requestId: 'req-1',
        ok: true,
        kind: 'dashboard',
        scope,
        revision: 3,
        value: { revision: 3, month: 12 },
      },
      {
        protocol: UI_READ_PROTOCOL,
        requestId: 'req-2',
        ok: true,
        kind: 'people',
        scope,
        revision: 3,
        value: { page: 0, pageSize: 25, total: 0, hasNext: false, items: [] },
      },
      {
        protocol: UI_READ_PROTOCOL,
        requestId: 'req-3',
        ok: true,
        kind: 'person',
        scope,
        revision: 3,
        value: null,
      },
      {
        protocol: UI_READ_PROTOCOL,
        requestId: 'req-4',
        ok: true,
        kind: 'chronicle',
        scope,
        revision: 3,
        value: { page: 0, pageSize: 50, total: 0, hasNext: false, items: [] },
      },
      {
        protocol: UI_READ_PROTOCOL,
        requestId: 'req-5',
        ok: true,
        kind: 'person',
        scope,
        revision: 3,
        value: { characterId: 'character_000001', name: '沈青' },
      },
      {
        protocol: UI_READ_PROTOCOL,
        requestId: 'req-6',
        ok: true,
        kind: 'world',
        scope: { ...scope, engine: 'm6' },
        revision: 3,
        value: { revision: 3, state: { month: 3 }, queries: {} },
      },
      {
        protocol: UI_READ_PROTOCOL,
        requestId: 'req-7',
        ok: true,
        kind: 'preflight',
        scope,
        revision: 3,
        value: { revision: 3, status: 'allowed', code: null },
      },
    ];
    const errorCodes: readonly UiReadErrorCode[] = [
      'INVALID_REQUEST', 'NO_WORLD', 'STALE', 'NOT_FOUND', 'ENGINE_ERROR',
    ];
    expect(UI_READ_ERROR_CODES).toEqual(errorCodes);
    for (const code of errorCodes) {
      const response: UiReadResponse = {
        protocol: UI_READ_PROTOCOL,
        requestId: 'req-error',
        ok: false,
        error: { code, message: '读取失败' },
      };
      expect(uiReadResponseSchema.safeParse(response).success).toBe(true);
      expect(parseUiReadResponse(response)).toEqual({ ok: true, value: response });
    }
    for (const response of okResponses) {
      expect(uiReadResponseSchema.safeParse(response).success).toBe(true);
      expect(parseUiReadResponse(response)).toEqual({ ok: true, value: response });
    }
  });

  it('rejects malformed responses and non-clone-safe values fail-closed', () => {
    const good = {
      protocol: UI_READ_PROTOCOL,
      requestId: 'req-1',
      ok: true,
      kind: 'dashboard',
      scope,
      revision: 3,
      value: { revision: 3 },
    };
    expect(expectParseFailure(parseUiReadResponse({ ...good, protocol: 'ui.read.v0' })).code)
      .toBe('UNSUPPORTED_PROTOCOL');
    expect(expectParseFailure(parseUiReadResponse({ ...good, kind: 'lore' })).code)
      .toBe('UNSUPPORTED_KIND');
    expect(expectParseFailure(parseUiReadResponse({ ...good, scope: { ...scope, engine: 'm5' } })).code)
      .toBe('INVALID_SCOPE');
    expect(expectParseFailure(parseUiReadResponse({ ...good, revision: -1 })).code).toBe('INVALID_MESSAGE');
    expect(expectParseFailure(parseUiReadResponse({ ...good, requestId: '' })).code).toBe('INVALID_MESSAGE');
    expect(expectParseFailure(parseUiReadResponse({ ...good, extra: true })).code).toBe('INVALID_MESSAGE');
    expect(expectParseFailure(parseUiReadResponse({ ...good, value: undefined })).code).toBe('INVALID_VALUE');
    expect(expectParseFailure(parseUiReadResponse({ ...good, value: Number.NaN })).code).toBe('INVALID_VALUE');
    expect(expectParseFailure(parseUiReadResponse({ ...good, value: { when: Number.POSITIVE_INFINITY } })).code)
      .toBe('INVALID_VALUE');
    expect(expectParseFailure(parseUiReadResponse({ ...good, value: () => undefined })).code).toBe('INVALID_VALUE');
    expect(expectParseFailure(parseUiReadResponse({ ...good, value: 1n })).code).toBe('INVALID_VALUE');
    expect(expectParseFailure(parseUiReadResponse({ ...good, value: Symbol('x') })).code).toBe('INVALID_VALUE');
    const cyclic: Record<string, unknown> = { name: 'cycle' };
    cyclic.self = cyclic;
    expect(expectParseFailure(parseUiReadResponse({ ...good, value: cyclic })).code).toBe('INVALID_VALUE');
    expect(expectParseFailure(parseUiReadResponse({ ...good, value: null })).code).toBe('INVALID_VALUE');
    expect(expectParseFailure(parseUiReadResponse({ ...good, value: [] })).code).toBe('INVALID_VALUE');
    expect(expectParseFailure(parseUiReadResponse({ ...good, kind: 'person', value: 'nope' })).code)
      .toBe('INVALID_VALUE');

    const errorResponse = {
      protocol: UI_READ_PROTOCOL,
      requestId: 'req-1',
      ok: false,
      error: { code: 'STALE', message: '陈旧' },
    };
    expect(expectParseFailure(parseUiReadResponse({ ...errorResponse, error: { code: 'NOPE', message: 'x' } })).code)
      .toBe('INVALID_MESSAGE');
    expect(expectParseFailure(parseUiReadResponse({ ...errorResponse, error: { code: 'STALE', message: '' } })).code)
      .toBe('INVALID_MESSAGE');
    expect(expectParseFailure(parseUiReadResponse({ ...errorResponse, ok: 'yes' })).code)
      .toBe('INVALID_MESSAGE');

    for (const invalid of [null, undefined, 'text', 7, []]) {
      expect(expectParseFailure(parseUiReadResponse(invalid)).code).toBe('INVALID_MESSAGE');
    }
    const hostile = {
      protocol: UI_READ_PROTOCOL,
      get ok(): boolean {
        throw new Error('hostile ok getter');
      },
    };
    expect(expectParseFailure(assertNoThrow(() => parseUiReadResponse(hostile))).code).toBe('INVALID_MESSAGE');
  });

  it('fast-check property: arbitrary inputs never throw and accepted messages re-parse identically', () => {
    const arbitrary = fc.anything({ maxDepth: 4 });
    fc.assert(
      fc.property(arbitrary, (input) => {
        const requestResult = assertNoThrow(() => parseUiReadRequest(input));
        if (requestResult.ok) {
          expect(parseUiReadRequest(requestResult.value)).toEqual(requestResult);
        } else {
          expect(UI_READ_PROTOCOL_ERROR_CODES).toContain(requestResult.error.code);
          expect(requestResult.error.message.length).toBeGreaterThan(0);
        }
        const responseResult = assertNoThrow(() => parseUiReadResponse(input));
        if (responseResult.ok) {
          expect(parseUiReadResponse(responseResult.value)).toEqual(responseResult);
        } else {
          expect(UI_READ_PROTOCOL_ERROR_CODES).toContain(responseResult.error.code);
          expect(responseResult.error.message.length).toBeGreaterThan(0);
        }
      }),
      { numRuns: 120 },
    );
  });

  it('fast-check property: mutated valid requests and bogus variants fail closed', () => {
    const requests = validRequests();
    const requiredRequestKeys = ['protocol', 'requestId', 'scope', 'kind'] as const;
    fc.assert(
      fc.property(
        fc.constantFrom<UiReadKind>(...UI_READ_KINDS),
        fc.constantFrom(...requiredRequestKeys),
        fc.anything({ maxDepth: 3 }),
        (kind, key, bogus) => {
          const request: Record<string, unknown> = { ...requests[kind] };
          if (key === 'scope') {
            request.scope = { ...scope, worldId: bogus };
          } else if (key === 'protocol') {
            request.protocol = bogus === UI_READ_PROTOCOL ? 'ui.read.other' : bogus;
          } else if (key === 'kind') {
            request.kind = bogus === kind ? 'unknown-kind' : bogus;
          } else {
            request.requestId = bogus === request.requestId ? '' : bogus;
          }
          const result = parseUiReadRequest(request);
          if (result.ok) {
            expect(result.value).toEqual(request);
          } else {
            expect(UI_READ_PROTOCOL_ERROR_CODES).toContain(result.error.code);
          }
        },
      ),
      { numRuns: 120 },
    );

    fc.assert(
      fc.property(
        fc.oneof(fc.integer({ min: -5, max: 0 }), fc.integer({ min: 51, max: 500 })),
        (badPageSize) => {
          const people = requests.people;
          if (people.kind !== 'people') throw new Error('expected people request');
          const result = parseUiReadRequest({
            ...people,
            payload: { page: 0, pageSize: badPageSize },
          });
          const error = expectParseFailure(result);
          expect(error.code).toBe('INVALID_PAYLOAD');
        },
      ),
      { numRuns: 50 },
    );

    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 32 }).filter((kind) => !(UI_READ_KINDS as readonly string[]).includes(kind)),
        (unknownKind) => {
          const result = parseUiReadRequest({ ...requests.dashboard, kind: unknownKind });
          expect(expectParseFailure(result).code).toBe('UNSUPPORTED_KIND');
          const response = parseUiReadResponse({
            protocol: UI_READ_PROTOCOL,
            requestId: 'req-1',
            ok: true,
            kind: unknownKind,
            scope,
            revision: 0,
            value: {},
          });
          expect(expectParseFailure(response).code).toBe('UNSUPPORTED_KIND');
        },
      ),
      { numRuns: 50 },
    );

    fc.assert(
      fc.property(
        fc.oneof(
          fc.constantFrom('m5', 'm10', ''),
          fc.string({ minLength: 1, maxLength: 8 }),
        ),
        (engine) => {
          if (engine === 'm9' || engine === 'm6') return;
          const result = parseUiReadRequest({
            ...requests.dashboard,
            scope: { engine, worldId: 'world_a', branchId: 'main' },
          });
          expect(expectParseFailure(result).code).toBe('INVALID_SCOPE');
        },
      ),
      { numRuns: 50 },
    );

    fc.assert(
      fc.property(fc.constantFrom<UiReadProtocolErrorCode>(...UI_READ_PROTOCOL_ERROR_CODES), (code) => {
        expect(UI_READ_PROTOCOL_ERROR_CODES).toContain(code);
      }),
    );
  });
});
