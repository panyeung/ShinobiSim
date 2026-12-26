/**
 * `shinobi-ui-save` v1 envelope (design §4.2, D54).
 *
 * Wraps the unchanged generation-native portable bytes (M9 gzip/plain) in a
 * strict JSON envelope. Stage 1 accepts `engine: 'm9'` only. Every rejection is
 * fail-closed and performs zero writes; legacy bare archives are rejected and
 * never passed to any migration reader.
 */
import { UI_SAVE_FORMAT } from '../store';

export { UI_SAVE_FORMAT };
export const UI_SAVE_FORMAT_VERSION = 1;
export const UI_SAVE_MAX_TEXT_BYTES = 24 * 1024 * 1024;
export const UI_SAVE_MAX_LABEL_LENGTH = 40;
/** Mirrors the native M9 portable file limit (`M9_MAX_PORTABLE_FILE_BYTES`). */
export const UI_SAVE_MAX_PAYLOAD_BYTES = 16 * 1024 * 1024;
export const UI_SAVE_PAYLOAD_ENCODING = 'base64' as const;
export const UI_SAVE_STAGE1_ENGINE = 'm9' as const;

export interface UiSaveEnvelopeFields {
  readonly format: typeof UI_SAVE_FORMAT;
  readonly formatVersion: 1;
  readonly engine: 'm9';
  readonly label: string;
  readonly sourceBranchLabel: string;
  readonly payloadEncoding: 'base64';
  readonly payload: string;
}

export type UiSaveParseErrorCode =
  | 'TEXT_TOO_LARGE'
  | 'INVALID_JSON'
  | 'UNKNOWN_FORMAT'
  | 'LEGACY_ARCHIVE_REJECTED'
  | 'UNKNOWN_FIELD'
  | 'MISSING_FIELD'
  | 'UNSUPPORTED_VERSION'
  | 'UNSUPPORTED_ENGINE'
  | 'INVALID_LABEL'
  | 'INVALID_PAYLOAD_ENCODING'
  | 'INVALID_BASE64'
  | 'PAYLOAD_TOO_LARGE';

export type UiSaveParseResult =
  | {
      readonly ok: true;
      readonly envelope: UiSaveEnvelopeFields;
      readonly payloadBytes: Uint8Array;
    }
  | {
      readonly ok: false;
      readonly code: UiSaveParseErrorCode;
      readonly message: string;
    };

export class UiSaveFormatError extends Error {
  constructor(readonly code: UiSaveParseErrorCode, message: string) {
    super(message);
    this.name = 'UiSaveFormatError';
  }
}

export interface UiSaveParseOptions {
  /** Optional caller-provided file byte size (`file.size`), checked before JSON parsing. */
  readonly byteLength?: number;
  readonly maxTextBytes?: number;
  readonly maxPayloadBytes?: number;
}

export interface UiSaveSerializeInput {
  readonly engine: 'm9';
  readonly label: string;
  readonly sourceBranchLabel: string;
  readonly payloadBytes: Uint8Array;
}

const ALLOWED_KEYS = new Set([
  'format',
  'formatVersion',
  'engine',
  'label',
  'sourceBranchLabel',
  'payloadEncoding',
  'payload',
]);

const BASE64_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

/** Linear canonical base64 check (no regex backtracking on large payloads). */
function isCanonicalBase64(text: string): boolean {
  if (text.length === 0 || text.length % 4 !== 0) return false;
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const dataEnd = text.length - padding;
  for (let index = 0; index < dataEnd; index += 1) {
    if (BASE64_ALPHABET.indexOf(text[index]!) < 0) return false;
  }
  for (let index = dataEnd; index < text.length; index += 1) {
    if (text[index] !== '=') return false;
  }
  return true;
}

function encodeBase64(bytes: Uint8Array): string {
  let output = '';
  for (let offset = 0; offset < bytes.length; offset += 3) {
    const b0 = bytes[offset]!;
    const b1 = offset + 1 < bytes.length ? bytes[offset + 1]! : 0;
    const b2 = offset + 2 < bytes.length ? bytes[offset + 2]! : 0;
    const triple = (b0 << 16) | (b1 << 8) | b2;
    output += BASE64_ALPHABET[(triple >> 18) & 63]!;
    output += BASE64_ALPHABET[(triple >> 12) & 63]!;
    output += offset + 1 < bytes.length ? BASE64_ALPHABET[(triple >> 6) & 63]! : '=';
    output += offset + 2 < bytes.length ? BASE64_ALPHABET[triple & 63]! : '=';
  }
  return output;
}

/** Returns null when the text is not canonical base64. */
export function decodeStrictBase64(text: string): Uint8Array | null {
  if (typeof text !== 'string' || !isCanonicalBase64(text)) return null;
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  const byteLength = (text.length / 4) * 3 - padding;
  if (byteLength < 0) return null;
  const bytes = new Uint8Array(byteLength);
  let out = 0;
  for (let offset = 0; offset < text.length; offset += 4) {
    const chunk = text.slice(offset, offset + 4);
    const c0 = BASE64_ALPHABET.indexOf(chunk[0]!);
    const c1 = BASE64_ALPHABET.indexOf(chunk[1]!);
    const c2 = chunk[2] === '=' ? 0 : BASE64_ALPHABET.indexOf(chunk[2]!);
    const c3 = chunk[3] === '=' ? 0 : BASE64_ALPHABET.indexOf(chunk[3]!);
    if (c0 < 0 || c1 < 0 || c2 < 0 || c3 < 0) return null;
    const triple = (c0 << 18) | (c1 << 12) | (c2 << 6) | c3;
    bytes[out] = (triple >> 16) & 0xff;
    out += 1;
    if (out < byteLength) {
      bytes[out] = (triple >> 8) & 0xff;
      out += 1;
    }
    if (out < byteLength) {
      bytes[out] = triple & 0xff;
      out += 1;
    }
  }
  return bytes;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function fail(code: UiSaveParseErrorCode, message: string): UiSaveParseResult {
  return { ok: false, code, message };
}

function validateLabel(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new UiSaveFormatError('INVALID_LABEL', `${field} 必须为文本`);
  const label = value.trim();
  if (label.length < 1 || label.length > UI_SAVE_MAX_LABEL_LENGTH) {
    throw new UiSaveFormatError('INVALID_LABEL', `${field} 长度必须为 1..${UI_SAVE_MAX_LABEL_LENGTH} 个字符`);
  }
  return label;
}

/** Strict canonical serialization; throws `UiSaveFormatError` on invalid input. */
export function serializeUiSaveEnvelope(input: UiSaveSerializeInput): string {
  if (input.engine !== UI_SAVE_STAGE1_ENGINE) {
    throw new UiSaveFormatError('UNSUPPORTED_ENGINE', '阶段 1 仅支持 M9 存档外层（engine 必须为 m9）');
  }
  const label = validateLabel(input.label, 'label');
  const sourceBranchLabel = validateLabel(input.sourceBranchLabel, 'sourceBranchLabel');
  if (!(input.payloadBytes instanceof Uint8Array) || input.payloadBytes.byteLength === 0) {
    throw new UiSaveFormatError('INVALID_BASE64', 'payload 不能为空');
  }
  if (input.payloadBytes.byteLength > UI_SAVE_MAX_PAYLOAD_BYTES) {
    throw new UiSaveFormatError('PAYLOAD_TOO_LARGE', `payload 超过原生 ${UI_SAVE_MAX_PAYLOAD_BYTES} 字节上限`);
  }
  const envelope: UiSaveEnvelopeFields = {
    format: UI_SAVE_FORMAT,
    formatVersion: UI_SAVE_FORMAT_VERSION,
    engine: UI_SAVE_STAGE1_ENGINE,
    label,
    sourceBranchLabel,
    payloadEncoding: UI_SAVE_PAYLOAD_ENCODING,
    payload: encodeBase64(input.payloadBytes),
  };
  return JSON.stringify(envelope);
}

/**
 * Strict fail-closed parser. Unknown format/fields/versions, wrong engines,
 * malformed/truncated JSON, invalid base64, legacy bare archives and
 * over-limit text/payloads all return `{ok:false}` without touching storage.
 */
export function parseUiSaveEnvelope(text: string, options: UiSaveParseOptions = {}): UiSaveParseResult {
  const maxTextBytes = options.maxTextBytes ?? UI_SAVE_MAX_TEXT_BYTES;
  const maxPayloadBytes = options.maxPayloadBytes ?? UI_SAVE_MAX_PAYLOAD_BYTES;
  if (typeof text !== 'string') return fail('INVALID_JSON', '存档文本必须是字符串');
  if (options.byteLength !== undefined && options.byteLength > maxTextBytes) {
    return fail('TEXT_TOO_LARGE', `存档文件超过 ${maxTextBytes} 字节上限`);
  }
  let textBytes: number;
  try {
    textBytes = new TextEncoder().encode(text).byteLength;
  } catch (error) {
    return fail('INVALID_JSON', `存档文本无法编码：${error instanceof Error ? error.message : String(error)}`);
  }
  if (textBytes > maxTextBytes) {
    return fail('TEXT_TOO_LARGE', `存档文本超过 ${maxTextBytes} 字节上限`);
  }
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    return fail('INVALID_JSON', '存档不是有效的 JSON');
  }
  if (!isRecord(raw)) return fail('UNKNOWN_FORMAT', '存档根必须是 JSON 对象');
  const format = raw.format;
  if (format !== UI_SAVE_FORMAT) {
    if (format === 'shinobi-chronicles-save') {
      return fail('LEGACY_ARCHIVE_REJECTED', '旧裸档不受新 UI 支持；请使用新的 shinobi-ui-save 外层文件');
    }
    // Legacy migration/archive envelopes (v1..v8 etc.) are never read by the UI.
    if (typeof format === 'string' && format.startsWith('shinobi-')) {
      return fail('LEGACY_ARCHIVE_REJECTED', `不支持的旧格式 ${format}；新 UI 不导入旧裸档`);
    }
    return fail('UNKNOWN_FORMAT', '不是 shinobi-ui-save 外层存档');
  }
  for (const key of Object.keys(raw)) {
    if (!ALLOWED_KEYS.has(key)) {
      return fail('UNKNOWN_FIELD', `存档包含未知字段 ${key}`);
    }
  }
  for (const key of ALLOWED_KEYS) {
    if (!Object.hasOwn(raw, key)) {
      return fail('MISSING_FIELD', `存档缺少字段 ${key}`);
    }
  }
  if (raw.formatVersion !== UI_SAVE_FORMAT_VERSION) {
    return fail('UNSUPPORTED_VERSION', `不支持的存档版本 ${String(raw.formatVersion)}（仅支持 ${UI_SAVE_FORMAT_VERSION}）`);
  }
  if (raw.engine !== UI_SAVE_STAGE1_ENGINE) {
    return fail('UNSUPPORTED_ENGINE', `阶段 1 仅支持 M9 存档（收到 ${String(raw.engine)}）`);
  }
  let label: string;
  let sourceBranchLabel: string;
  try {
    label = validateLabel(raw.label, 'label');
    sourceBranchLabel = validateLabel(raw.sourceBranchLabel, 'sourceBranchLabel');
  } catch (error) {
    if (error instanceof UiSaveFormatError) return fail(error.code, error.message);
    return fail('INVALID_LABEL', '存档标签无效');
  }
  if (raw.payloadEncoding !== UI_SAVE_PAYLOAD_ENCODING) {
    return fail('INVALID_PAYLOAD_ENCODING', 'payloadEncoding 必须为 base64');
  }
  const payload = raw.payload;
  if (typeof payload !== 'string' || !isCanonicalBase64(payload)) {
    return fail('INVALID_BASE64', 'payload 不是有效的 base64 文本');
  }
  const decodedLength = (payload.length / 4) * 3 - (payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0);
  if (decodedLength < 1) return fail('INVALID_BASE64', 'payload 为空');
  if (decodedLength > maxPayloadBytes) {
    return fail('PAYLOAD_TOO_LARGE', `解码后的 payload 超过 ${maxPayloadBytes} 字节上限`);
  }
  const payloadBytes = decodeStrictBase64(payload);
  if (payloadBytes === null || payloadBytes.byteLength !== decodedLength) {
    return fail('INVALID_BASE64', 'payload 不是有效的 base64 文本');
  }
  return {
    ok: true,
    envelope: {
      format: UI_SAVE_FORMAT,
      formatVersion: UI_SAVE_FORMAT_VERSION,
      engine: UI_SAVE_STAGE1_ENGINE,
      label,
      sourceBranchLabel,
      payloadEncoding: UI_SAVE_PAYLOAD_ENCODING,
      payload,
    },
    payloadBytes,
  };
}

/** UI save file name helper (stable `.shinobi-ui.json` suffix). */
export function uiSaveFileName(label: string): string {
  const base = label.trim().replace(/[\\/:*?"<>|]+/g, '_').slice(0, UI_SAVE_MAX_LABEL_LENGTH) || 'shinobi-ui-save';
  return `${base}.shinobi-ui.json`;
}
