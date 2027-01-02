import { z } from 'zod';

import { MAX_MONTH_INDEX } from '../simulation/core/clock';

/**
 * M10 UI read sidecar protocol (design §4.1, D53).
 *
 * The frozen `m9Protocol.ts` op/query tables are NOT touched or imported here:
 * this module owns only the independent `ui.read.v1` discriminator, request /
 * response unions and fail-closed runtime parsers.
 *
 * Stage 1 read kinds: dashboard, people, person, chronicle.
 * M11 additive kinds (D58, same protocol version, never persisted):
 * - `world`: one revision's sanitized state plus native query rows;
 * - `preflight`: runs a command through the pure engine and returns only its
 *   acceptance or rejection code (never state, events or rolled outcomes).
 * M11 additive engine scope: `m6` alongside `m9`.
 */
export const UI_READ_PROTOCOL = 'ui.read.v1' as const;

export const UI_READ_ENGINES = ['m9', 'm6'] as const;
export type UiReadEngine = (typeof UI_READ_ENGINES)[number];

export const UI_READ_KINDS = ['dashboard', 'people', 'person', 'chronicle', 'world', 'preflight'] as const;
export type UiReadKind = (typeof UI_READ_KINDS)[number];

export const UI_READ_MAX_PAGE_SIZE = 50;

/** Worker-side failure codes carried by an `ok: false` response. */
export const UI_READ_ERROR_CODES = [
  'INVALID_REQUEST',
  'NO_WORLD',
  'STALE',
  'NOT_FOUND',
  'ENGINE_ERROR',
] as const;
export type UiReadErrorCode = (typeof UI_READ_ERROR_CODES)[number];

/** Fail-closed parser classification codes (never thrown; returned in the parse result). */
export const UI_READ_PROTOCOL_ERROR_CODES = [
  'INVALID_MESSAGE',
  'UNSUPPORTED_PROTOCOL',
  'UNSUPPORTED_KIND',
  'INVALID_SCOPE',
  'INVALID_PAYLOAD',
  'INVALID_VALUE',
] as const;
export type UiReadProtocolErrorCode = (typeof UI_READ_PROTOCOL_ERROR_CODES)[number];

/** M11 scope accepts both offered engines (`m9`, `m6`); `m5` stays rejected. */
export const uiReadScopeSchema = z.object({
  engine: z.enum(UI_READ_ENGINES),
  worldId: z.string().min(1).max(64),
  branchId: z.string().min(1).max(128),
}).strict();
export type UiReadScope = z.infer<typeof uiReadScopeSchema>;

const requestIdSchema = z.string().min(1).max(128);
const pageSchema = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const pageSizeSchema = z.number().int().min(1).max(UI_READ_MAX_PAGE_SIZE);
const searchSchema = z.string().max(128);
const characterIdSchema = z.string().min(1).max(64);
const monthSchema = z.number().int().min(0).max(MAX_MONTH_INDEX);
const eventTypeSchema = z.string().min(1).max(64);
const revisionSchema = z.number().int().min(0);

const peoplePayloadSchema = z.object({
  page: pageSchema,
  pageSize: pageSizeSchema,
  search: searchSchema.optional(),
  aliveOnly: z.boolean().optional(),
}).strict();

const personPayloadSchema = z.object({
  characterId: characterIdSchema,
  developer: z.boolean(),
}).strict();

const chroniclePayloadSchema = z.object({
  page: pageSchema,
  pageSize: pageSizeSchema,
  monthFrom: monthSchema.optional(),
  monthTo: monthSchema.optional(),
  characterId: characterIdSchema.optional(),
  type: eventTypeSchema.optional(),
}).strict();

const preflightPayloadSchema = z.object({
  command: z.unknown(),
}).strict();

const requestEnvelope = {
  protocol: z.literal(UI_READ_PROTOCOL),
  requestId: requestIdSchema,
  scope: uiReadScopeSchema,
};

const uiReadRequestObjectSchema = z.discriminatedUnion('kind', [
  z.object({ ...requestEnvelope, kind: z.literal('dashboard') }).strict(),
  z.object({ ...requestEnvelope, kind: z.literal('people'), payload: peoplePayloadSchema }).strict(),
  z.object({ ...requestEnvelope, kind: z.literal('person'), payload: personPayloadSchema }).strict(),
  z.object({ ...requestEnvelope, kind: z.literal('chronicle'), payload: chroniclePayloadSchema }).strict(),
  z.object({ ...requestEnvelope, kind: z.literal('world') }).strict(),
  z.object({ ...requestEnvelope, kind: z.literal('preflight'), payload: preflightPayloadSchema }).strict(),
]);

export const uiReadRequestSchema = uiReadRequestObjectSchema.superRefine((request, context) => {
  if (request.kind !== 'chronicle') return;
  const { monthFrom, monthTo } = request.payload;
  if (monthFrom !== undefined && monthTo !== undefined && monthFrom > monthTo) {
    context.addIssue({
      code: 'custom',
      path: ['payload', 'monthFrom'],
      message: 'monthFrom must not exceed monthTo',
    });
  }
});
export type UiReadRequest = z.infer<typeof uiReadRequestSchema>;

const responseEnvelope = {
  protocol: z.literal(UI_READ_PROTOCOL),
  requestId: requestIdSchema,
  ok: z.literal(true),
  scope: uiReadScopeSchema,
  revision: revisionSchema,
};

const uiReadOkResponseSchema = z.union([
  z.object({ ...responseEnvelope, kind: z.literal('dashboard'), value: z.unknown() }).strict(),
  z.object({ ...responseEnvelope, kind: z.literal('people'), value: z.unknown() }).strict(),
  z.object({ ...responseEnvelope, kind: z.literal('person'), value: z.unknown() }).strict(),
  z.object({ ...responseEnvelope, kind: z.literal('chronicle'), value: z.unknown() }).strict(),
  z.object({ ...responseEnvelope, kind: z.literal('world'), value: z.unknown() }).strict(),
  z.object({ ...responseEnvelope, kind: z.literal('preflight'), value: z.unknown() }).strict(),
]);

const uiReadErrorResponseSchema = z.object({
  protocol: z.literal(UI_READ_PROTOCOL),
  requestId: requestIdSchema,
  ok: z.literal(false),
  error: z.object({
    code: z.enum(UI_READ_ERROR_CODES),
    message: z.string().min(1).max(4000),
  }).strict(),
}).strict();

export const uiReadResponseSchema = z.union([uiReadOkResponseSchema, uiReadErrorResponseSchema]);
export type UiReadResponse = z.infer<typeof uiReadResponseSchema>;

export interface UiReadParseError {
  readonly code: UiReadProtocolErrorCode;
  readonly message: string;
}

export type UiReadParseResult<T> =
  | { readonly ok: true; readonly value: T }
  | { readonly ok: false; readonly error: UiReadParseError };

function failure<T>(code: UiReadProtocolErrorCode, message: string): UiReadParseResult<T> {
  return { ok: false, error: { code, message } };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function formatIssues(issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[]): string {
  return issues
    .map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`)
    .join('; ');
}

function describeError(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function isKnownKind(value: unknown): value is UiReadKind {
  return typeof value === 'string' && (UI_READ_KINDS as readonly string[]).includes(value);
}

/**
 * Clone-safe plain data check for response `value`: no functions/symbols/bigint,
 * no undefined, no NaN/Infinity, only plain objects/arrays, bounded depth and
 * cycle rejection. Returns an issue path or null when valid.
 */
function cloneSafeIssue(
  value: unknown,
  path: string,
  depth: number,
  seen: Set<object>,
): string | null {
  if (value === null) return null;
  switch (typeof value) {
    case 'string':
    case 'boolean':
      return null;
    case 'number':
      return Number.isFinite(value) ? null : `${path} must be a finite number`;
    case 'undefined':
      return `${path} must not be undefined`;
    case 'object': {
      if (depth > 64) return `${path} is too deeply nested`;
      if (seen.has(value)) return `${path} contains a cycle`;
      seen.add(value);
      if (Array.isArray(value)) {
        for (let index = 0; index < value.length; index += 1) {
          const issue = cloneSafeIssue(value[index], `${path}[${index}]`, depth + 1, seen);
          if (issue !== null) return issue;
        }
      } else {
        const prototype = Object.getPrototypeOf(value) as unknown;
        if (prototype !== Object.prototype && prototype !== null) {
          return `${path} must be a plain object`;
        }
        for (const [key, entry] of Object.entries(value)) {
          const issue = cloneSafeIssue(entry, `${path}.${key}`, depth + 1, seen);
          if (issue !== null) return issue;
        }
      }
      seen.delete(value);
      return null;
    }
    default:
      return `${path} must be JSON-like data`;
  }
}

export function parseUiReadRequest(input: unknown): UiReadParseResult<UiReadRequest> {
  try {
    if (!isRecord(input)) return failure('INVALID_MESSAGE', 'ui.read.v1 request must be an object');
    if (input.protocol !== UI_READ_PROTOCOL) {
      return failure('UNSUPPORTED_PROTOCOL', `ui.read.v1 request protocol must be ${UI_READ_PROTOCOL}`);
    }
    if (!isKnownKind(input.kind)) {
      return failure(
        'UNSUPPORTED_KIND',
        `ui.read.v1 request kind must be one of ${UI_READ_KINDS.join(', ')}`,
      );
    }
    if (typeof input.requestId !== 'string' || input.requestId.length === 0 || input.requestId.length > 128) {
      return failure('INVALID_MESSAGE', 'ui.read.v1 request requestId must be a non-empty string of at most 128 characters');
    }
    const scope = uiReadScopeSchema.safeParse(input.scope);
    if (!scope.success) {
      return failure('INVALID_SCOPE', `ui.read.v1 request scope is invalid: ${formatIssues(scope.error.issues)}`);
    }
    const parsed = uiReadRequestSchema.safeParse(input);
    if (!parsed.success) {
      return failure('INVALID_PAYLOAD', `ui.read.v1 request is invalid: ${formatIssues(parsed.error.issues)}`);
    }
    return { ok: true, value: parsed.data };
  } catch (error) {
    return failure('INVALID_MESSAGE', `ui.read.v1 request could not be read: ${describeError(error)}`);
  }
}

export function parseUiReadResponse(input: unknown): UiReadParseResult<UiReadResponse> {
  try {
    if (!isRecord(input)) return failure('INVALID_MESSAGE', 'ui.read.v1 response must be an object');
    if (input.protocol !== UI_READ_PROTOCOL) {
      return failure('UNSUPPORTED_PROTOCOL', `ui.read.v1 response protocol must be ${UI_READ_PROTOCOL}`);
    }
    if (input.ok === true) {
      if (!isKnownKind(input.kind)) {
        return failure(
          'UNSUPPORTED_KIND',
          `ui.read.v1 response kind must be one of ${UI_READ_KINDS.join(', ')}`,
        );
      }
      const scope = uiReadScopeSchema.safeParse(input.scope);
      if (!scope.success) {
        return failure('INVALID_SCOPE', `ui.read.v1 response scope is invalid: ${formatIssues(scope.error.issues)}`);
      }
    }
    const parsed = uiReadResponseSchema.safeParse(input);
    if (!parsed.success) {
      return failure('INVALID_MESSAGE', `ui.read.v1 response is invalid: ${formatIssues(parsed.error.issues)}`);
    }
    if (parsed.data.ok) {
      const valueIssue = cloneSafeIssue(parsed.data.value, 'value', 0, new Set());
      if (valueIssue !== null) {
        return failure('INVALID_VALUE', `ui.read.v1 response value is invalid: ${valueIssue}`);
      }
      if (parsed.data.kind === 'person') {
        if (parsed.data.value !== null && !isRecord(parsed.data.value)) {
          return failure('INVALID_VALUE', 'ui.read.v1 person response value must be an object or null');
        }
      } else if (!isRecord(parsed.data.value)) {
        return failure('INVALID_VALUE', `ui.read.v1 ${parsed.data.kind} response value must be an object`);
      }
    }
    return { ok: true, value: parsed.data };
  } catch (error) {
    return failure('INVALID_MESSAGE', `ui.read.v1 response could not be read: ${describeError(error)}`);
  }
}
