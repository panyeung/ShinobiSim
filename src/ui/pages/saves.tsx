/**
 * M11 存档页 (design §6, §4.2, §5.1, D57; card M11-U1).
 *
 * Save (label 1..40), reopen registered saves, import/export of the
 * `shinobi-ui-save` v1 `.shinobi-ui.json` envelope through the A1 portable
 * port, storage risk copy, three-part quota / corrupt / lock errors and the
 * per-engine native limits (M6 8 MiB, M9 16 MiB, never widened). For an M6
 * session the page shows the most recent export volume and warns before the
 * 8 MiB limit; after an over-limit rejection local saves stay readable.
 *
 * The page never touches `document`/`URL`: `actions.exportSave` text is handed
 * to an injected download handler (C2B registers one via
 * `registerSaveDownloadHandler`); without a handler the page only reports that
 * the export text was produced.
 *
 * Catalog read failures use the action-level `CATALOG_READ_FAILED` notice and
 * retry through `actions.refreshCatalog()` (never `init()`). 「移除列表项」
 * calls the typed `actions.removeCatalogEntry(key)` (metadata only) and checks
 * `result.ok`; failures stay visible three-part failures.
 */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

import type { DataStatus, ImportPreview, PortResult } from '../adapters/port';
import { parseUiSaveEnvelope } from '../adapters/portable';
import type { EngineId, Notice, PageProps, UiCatalogEntryV1, UiSnapshot } from '../model';
import { Button, type ButtonVariant } from '../parts/button';
import { Card } from '../parts/card';
import { Dialog } from '../parts/dialog';
import { Empty } from '../parts/empty';
import { ErrorPanel } from '../parts/error-panel';
import { Field } from '../parts/field';
import './saves.css';

export const SAVES_LABEL_MAX_LENGTH = 40;
/** Action-level notice code written by `actions.refreshCatalog` (and `init`) for list read failures. */
export const SAVES_CATALOG_READ_ERROR_CODE = 'CATALOG_READ_FAILED';
/** `shinobi-ui-save` v1 text limit (design §4.2); checked before reading the chosen file. */
export const SAVES_IMPORT_MAX_FILE_BYTES = 24 * 1024 * 1024;
export const SAVES_SUFFIX = '.shinobi-ui.json';
/** Mirrors `UI_PORTABLE_SAVE_M6_MAX_BYTES` (src/ui/adapters/portable.ts); never widened. */
export const SAVES_M6_PAYLOAD_LIMIT_BYTES = 8 * 1024 * 1024;
/** Mirrors `UI_PORTABLE_SAVE_M9_MAX_BYTES` (src/ui/adapters/portable.ts); never widened. */
export const SAVES_M9_PAYLOAD_LIMIT_BYTES = 16 * 1024 * 1024;
export const SAVES_EXPORT_WARN_RATIO = 0.85;
export const SAVES_SAVE_CONTROL = 'saves.world-save-submit';
export const SAVES_EXPORT_CONTROL = 'saves.world-export-submit';
export const SAVES_IMPORT_CONTROL = 'saves.world-import-submit';
export const SAVES_REMOVE_CONTROL = 'saves.catalog-remove';

const ENGINE_LABELS: Readonly<Record<string, string>> = Object.freeze({
  m9: '标准与传承',
  m6: '生涯与天下',
});
const UNSUPPORTED_ENGINE_LABEL = '旧版世界（统一界面不支持）';
const UNSUPPORTED_ENGINE_REASON = '统一界面只支持「标准与传承」与「生涯与天下」；M5（旧版）等旧世界请改用旧入口。';
const UNNAMED_SAVE_LABEL = '未命名存档';

export function savesEngineLabel(engine: EngineId | string): string {
  return Object.hasOwn(ENGINE_LABELS, engine) ? (ENGINE_LABELS[engine] as string) : UNSUPPORTED_ENGINE_LABEL;
}

function savesEngineSupported(engine: EngineId | string): boolean {
  return engine === 'm9' || engine === 'm6';
}

/** Browser download wiring lives outside the page (C2B registers it here). */
export type SaveDownloadHandler = (fileName: string, text: string) => void;

let saveDownloadHandler: SaveDownloadHandler | null = null;

export function registerSaveDownloadHandler(handler: SaveDownloadHandler | null): void {
  saveDownloadHandler = handler;
}

export function savesDownloadWired(): boolean {
  return saveDownloadHandler !== null;
}

/** Synchronous envelope preflight for the import dialog preview (format/limit only). */
export function quickImportPreview(jsonText: string): ImportPreview | null {
  const parsed = parseUiSaveEnvelope(jsonText);
  if (!parsed.ok) return null;
  return {
    engine: parsed.envelope.engine,
    label: parsed.envelope.label,
    sourceBranchLabel: parsed.envelope.sourceBranchLabel,
    bytes: parsed.payloadBytes.byteLength,
  };
}

/** Display file name mirroring the adapter's stable `.shinobi-ui.json` suffix. */
export function saveFileNameFor(label: string): string {
  const base = label.trim().replace(/[\\/:*?"<>|]+/g, '_').slice(0, SAVES_LABEL_MAX_LENGTH) || 'shinobi-ui-save';
  return `${base}${SAVES_SUFFIX}`;
}

/** Default save label so the page can save without retyping: current catalog label, else month text. */
export function defaultSaveLabel(snapshot: UiSnapshot): string {
  const session = snapshot.session;
  if (session.kind === 'none') return '世界存档';
  const scope = session.scope;
  const current = sortSavesCatalog(snapshot.catalog).find((entry) =>
    entry.engine === scope.engine && entry.worldId === scope.worldId && entry.branchId === scope.branchId);
  if (current !== undefined) {
    const trimmed = current.label.trim().slice(0, SAVES_LABEL_MAX_LENGTH);
    if (trimmed.length > 0) return trimmed;
  }
  const month = session.dashboard.month;
  return `世界存档 · 第 ${month} 月`.slice(0, SAVES_LABEL_MAX_LENGTH);
}

/** Native payload byte length of an exported `.shinobi-ui.json` envelope (display only). */
export function estimateEnvelopePayloadBytes(text: string): number | null {
  if (typeof text !== 'string' || text.length === 0) return null;
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof parsed !== 'object' || parsed === null) return null;
  const payload = (parsed as { readonly payload?: unknown }).payload;
  if (typeof payload !== 'string' || payload.length === 0 || payload.length % 4 !== 0) return null;
  const padding = payload.endsWith('==') ? 2 : payload.endsWith('=') ? 1 : 0;
  const bytes = (payload.length / 4) * 3 - padding;
  return bytes > 0 ? bytes : null;
}

export interface SaveDownloadDelivery {
  readonly fileName: string;
  readonly chars: number;
  readonly payloadBytes: number | null;
  readonly delivered: boolean;
}

/** Single hand-off from export text to the injected download handler (never touches document/URL). */
export function deliverSaveDownload(
  text: string,
  label: string,
  handler: SaveDownloadHandler | null,
): SaveDownloadDelivery {
  const fileName = saveFileNameFor(label);
  const chars = text.length;
  const payloadBytes = estimateEnvelopePayloadBytes(text);
  if (handler !== null) handler(fileName, text);
  return { fileName, chars, payloadBytes, delivered: handler !== null };
}

export interface SavesExportLimitView {
  readonly engine: 'm6' | 'm9' | null;
  readonly limitBytes: number | null;
  readonly limitText: string;
  readonly warnText: string | null;
}

export interface SavesLastExportView {
  readonly fileName: string;
  readonly chars: number;
  readonly payloadBytes: number | null;
  readonly volumeText: string;
  readonly overLimit: boolean;
  readonly warning: string | null;
}

function exportLimitOf(engine: EngineId | null): SavesExportLimitView {
  if (engine === 'm6') {
    return {
      engine: 'm6',
      limitBytes: SAVES_M6_PAYLOAD_LIMIT_BYTES,
      limitText: '文件上限 8 MiB（生涯与天下 M6 原生上限，不放宽）。',
      warnText: '生涯与天下（M6）导出超过 8 MiB 会被拒绝；超限前会提醒，超限后本地存档仍可保存与读取。',
    };
  }
  if (engine === 'm9') {
    return {
      engine: 'm9',
      limitBytes: SAVES_M9_PAYLOAD_LIMIT_BYTES,
      limitText: '文件上限 16 MiB（标准与传承 M9 原生上限，不放宽）。',
      warnText: null,
    };
  }
  return {
    engine: null,
    limitBytes: null,
    limitText: '文件上限：标准与传承（M9）16 MiB；生涯与天下（M6）8 MiB；不放宽。',
    warnText: null,
  };
}

function lastExportOf(
  local: SavesLocalState,
  engine: 'm6' | 'm9' | null,
): SavesLastExportView | null {
  const chars = local.exportedChars ?? null;
  if (chars === null) return null;
  const payloadBytes = local.exportedPayloadBytes ?? null;
  const limit = engine === 'm6'
    ? SAVES_M6_PAYLOAD_LIMIT_BYTES
    : engine === 'm9'
      ? SAVES_M9_PAYLOAD_LIMIT_BYTES
      : null;
  const measured = payloadBytes ?? chars;
  const volumeText = payloadBytes !== null
    ? `最近导出体积：原生载荷 ${formatSavesBytes(payloadBytes)}（外层 ${chars} 字符）。`
    : `最近导出体积：外层 ${chars} 字符。`;
  let overLimit = false;
  let warning: string | null = null;
  if (limit !== null && engine !== null) {
    const limitMiB = limit === SAVES_M6_PAYLOAD_LIMIT_BYTES ? '8 MiB' : '16 MiB';
    if (measured > limit) {
      overLimit = true;
      warning = `最近导出体积已超过${engine === 'm6' ? '生涯与天下（M6）' : '标准与传承（M9）'} ${limitMiB} 上限；导出会被拒绝，但本地存档仍可保存与读取。`;
    } else if (measured >= Math.floor(limit * SAVES_EXPORT_WARN_RATIO)) {
      const percent = Math.floor((measured / limit) * 100);
      warning = `最近导出体积接近 ${limitMiB} 上限（已用 ${percent}%）；超过上限后导出会被拒绝，但本地存档仍可保存与读取。`;
    }
  }
  return {
    fileName: local.exportedFileName ?? saveFileNameFor(local.label ?? ''),
    chars,
    payloadBytes,
    volumeText,
    overLimit,
    warning,
  };
}

export interface SavesLocalState {
  readonly label?: string;
  readonly attemptedKey?: string | null;
  readonly importPreview?: ImportPreview | null;
  readonly importFileName?: string | null;
  readonly hasImportText?: boolean;
  readonly importInputError?: string | null;
  readonly exportedChars?: number | null;
  readonly exportedPayloadBytes?: number | null;
  readonly exportedFileName?: string | null;
  readonly downloadWired?: boolean;
  /** Catalog key whose `actions.removeCatalogEntry` call is in flight. */
  readonly removingKey?: string | null;
  /** Three-part failure of the latest `actions.removeCatalogEntry` call (never shown as success). */
  readonly removalFailure?: SavesRemovalFailure | null;
}

/** Three-part failure returned by `actions.removeCatalogEntry`; never collapsed into success. */
export interface SavesRemovalFailure {
  readonly key: string;
  readonly code: string;
  readonly message: string;
  readonly dataStatus: DataStatus;
  readonly nextStep: string;
}

export type SavesRemovalOutcome =
  | { readonly ok: true }
  | { readonly ok: false; readonly failure: SavesRemovalFailure };

/** Only `ok: true` from `actions.removeCatalogEntry` counts as removed (metadata only). */
export function savesRemovalOutcome(key: string, result: PortResult<void>): SavesRemovalOutcome {
  if (result.ok) return { ok: true };
  return {
    ok: false,
    failure: {
      key,
      code: result.code,
      message: result.message,
      dataStatus: result.dataStatus,
      nextStep: result.nextStep,
    },
  };
}

export interface SavesCatalogItemView {
  readonly index: number;
  readonly key: string;
  readonly label: string;
  readonly engineLabel: string;
  readonly savedText: string;
  readonly openedText: string;
  readonly isCurrent: boolean;
  readonly currentBadge: string | null;
  readonly openLabel: string;
  readonly openDisabledReason: string | null;
  readonly loadFailed: boolean;
  readonly failureTitle: string | null;
  readonly failureMessage: string | null;
  readonly failureDataStatus: string | null;
  readonly failureNextStep: string | null;
  readonly failureCode: string | null;
  readonly canRemove: boolean;
  readonly removeLabel: string | null;
  readonly removeDisabledReason: string | null;
  readonly removeWarning: string | null;
  readonly removePending: boolean;
  readonly removeFailed: boolean;
  readonly removeFailureTitle: string | null;
  readonly removeFailureMessage: string | null;
  readonly removeFailureDataStatus: string | null;
  readonly removeFailureNextStep: string | null;
  readonly removeFailureCode: string | null;
}

export interface SavesReadErrorView {
  readonly title: string;
  readonly message: string;
  readonly dataStatus: string;
  readonly nextStep: string;
  readonly code: string;
  readonly retryLabel: string;
  readonly staleLabel: string | null;
}

export interface SavesEmptyGuideView {
  readonly title: string;
  readonly description: string;
  readonly actionLabel: string;
  readonly actionHash: string;
}

export type SavesErrorKind = 'quota' | 'corrupt' | 'lock' | 'other';

export interface SavesErrorView {
  readonly kind: SavesErrorKind;
  readonly title: string;
  readonly what: string;
  readonly dataStatus: string;
  readonly nextStep: string;
  readonly code: string;
  readonly detail: string | null;
  readonly retryLabel: string | null;
}

export interface SavesImportPreviewView {
  readonly title: string;
  readonly engineLabel: string;
  readonly nameLabel: string;
  readonly bytesText: string;
  readonly sourceBranchLabel: string;
  readonly limitText: string;
  readonly confirmRequired: true;
  readonly note: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly confirmDisabledReason: string | null;
}

export interface SavesImportFlowView {
  readonly hint: string;
  readonly fileFieldId: string;
  readonly fileLabel: string;
  readonly fileAccept: string;
  readonly fileName: string | null;
  readonly hasFileText: boolean;
  readonly inputError: string | null;
  readonly preflightLabel: string;
  readonly preflightDisabledReason: string | null;
  readonly preflightPending: boolean;
  readonly importControl: string;
  readonly preview: SavesImportPreviewView | null;
  readonly sessionReplacement: 'confirm-required' | 'none';
  readonly sessionReplacedBeforeConfirm: false;
}

export interface SavesSaveFormView {
  readonly fieldId: string;
  readonly label: string;
  readonly value: string;
  readonly hint: string;
  readonly error: string | null;
  readonly valid: boolean;
  readonly saveLabel: string;
  readonly saveDisabledReason: string | null;
  readonly exportLabel: string;
  readonly exportDisabledReason: string | null;
  readonly exportHint: string;
  readonly exportStatusText: string | null;
  readonly pendingText: string | null;
}

export interface SavesStorageRiskView {
  readonly title: string;
  readonly items: readonly string[];
}

export interface SavesView {
  readonly hasSession: boolean;
  readonly sessionSummary: string;
  readonly lockNotice: string | null;
  readonly saveForm: SavesSaveFormView;
  readonly exportLimit: SavesExportLimitView;
  readonly lastExport: SavesLastExportView | null;
  readonly saveControl: string;
  readonly exportControl: string;
  readonly catalog: readonly SavesCatalogItemView[];
  readonly catalogReadError: SavesReadErrorView | null;
  readonly emptyGuide: SavesEmptyGuideView | null;
  readonly error: SavesErrorView | null;
  readonly storageRisk: SavesStorageRiskView;
  readonly importFlow: SavesImportFlowView;
  readonly focusOrder: readonly string[];
  readonly canDeleteWorld: false;
  readonly deleteWorldLabel: null;
}

const CORRUPT_ERROR_CODES: ReadonlySet<string> = new Set([
  'INVALID_JSON',
  'UNKNOWN_FORMAT',
  'LEGACY_ARCHIVE_REJECTED',
  'UNKNOWN_FIELD',
  'MISSING_FIELD',
  'UNSUPPORTED_VERSION',
  'UNKNOWN_VERSION',
  'UNSUPPORTED_ENGINE',
  'INVALID_LABEL',
  'INVALID_PAYLOAD_ENCODING',
  'INVALID_BASE64',
  'PAYLOAD_TOO_LARGE',
  'TEXT_TOO_LARGE',
  'IMPORT_INVALID_ARCHIVE',
  'ARCHIVE_INVALID',
  'CHECKSUM_MISMATCH',
  'CORRUPT_ARCHIVE',
  'HISTORY_CHECKSUM_MISMATCH',
]);

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** Local-time `YYYY-MM-DD HH:mm`; invalid/zero timestamps read as 时间未知. */
export function formatSavesTimestamp(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '时间未知';
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatSavesBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '体积未知';
  if (bytes < 1024) return `${bytes} 字节`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB（${bytes} 字节）`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB（${bytes} 字节）`;
}

/** Mirrors `actions.save`/`actions.exportSave`: trimmed label 1..40. */
export function validateSaveLabel(label: string): string | null {
  const trimmed = typeof label === 'string' ? label.trim() : '';
  if (trimmed.length < 1) return '请填写存档名称（1..40 个字符）。';
  if (trimmed.length > SAVES_LABEL_MAX_LENGTH) {
    return `存档名称过长：最多 ${SAVES_LABEL_MAX_LENGTH} 个字符，当前 ${trimmed.length} 个。`;
  }
  return null;
}

/** Shares the action layer's ordering: `lastOpenedAt` descending, then key. */
export function sortSavesCatalog(entries: readonly UiCatalogEntryV1[]): UiCatalogEntryV1[] {
  return [...entries].sort((left, right) => {
    if (left.lastOpenedAt !== right.lastOpenedAt) return right.lastOpenedAt - left.lastOpenedAt;
    return left.key < right.key ? -1 : left.key > right.key ? 1 : 0;
  });
}

export function classifySavesErrorCode(code: string): SavesErrorKind {
  const upper = typeof code === 'string' ? code.toUpperCase() : '';
  if (upper.includes('QUOTA') || upper.includes('STORAGE_FULL') || upper.includes('DISK_FULL')) return 'quota';
  if (upper === 'LOCKED' || upper.includes('LOCK')) return 'lock';
  if (CORRUPT_ERROR_CODES.has(upper) || upper.includes('CORRUPT') || upper.includes('INVALID_ARCHIVE')) return 'corrupt';
  return 'other';
}

function dataStatusPhrase(status: DataStatus, kind: SavesErrorKind): string {
  if (kind === 'lock') {
    return status === 'unknown'
      ? '数据状态无法确认：可能已写入，也可能未写入；请先重新打开该存档核验。'
      : '数据未改变：只读模式下所有写入都被拒绝，存档保持原样。';
  }
  if (kind === 'quota') {
    if (status === 'saved') return '已保存的部分仍然有效；未完成的步骤没有写入。';
    if (status === 'unchanged') return '数据未改变：没有写入新内容，原有世界与存档保持原样。';
    return '数据状态无法确认：可能部分写入，也可能没有写入；请先导出备份或重新打开存档核验。';
  }
  if (kind === 'corrupt') {
    if (status === 'saved') return '已保存的部分仍然有效；被拒绝的内容没有写入。';
    if (status === 'unchanged') return '数据未改变：可疑内容没有写入，现有世界与存档保持不变。';
    return '数据状态无法确认：可能已写入，也可能未写入；请先重新打开该存档核验。';
  }
  if (status === 'saved') return '已提交的数据已持久保存；未完成的步骤没有写入。';
  if (status === 'unchanged') return '数据未改变：本次操作没有写入，现有世界与存档保持不变。';
  return '数据状态无法确认：可能已写入，也可能未写入；请先重新打开该存档核验。';
}

function buildError(snapshot: UiSnapshot): SavesErrorView | null {
  const operation = snapshot.operation;
  if (operation.status !== 'failed') return null;
  const kind = classifySavesErrorCode(operation.code);
  const hasSession = snapshot.session.kind !== 'none';
  const retryLabel = hasSession ? '重试' : null;
  if (kind === 'quota') {
    return {
      kind,
      title: '存储空间不足（存储配额）',
      what: '保存或导入时写入存储失败：浏览器的存储配额不足。',
      dataStatus: dataStatusPhrase(operation.dataStatus, kind),
      nextStep: '请清理浏览器存储中不需要的数据，或换用空间充足的浏览器后重试；重要进度请先导出 .shinobi-ui.json 备份。',
      code: operation.code,
      detail: operation.message,
      retryLabel,
    };
  }
  if (kind === 'corrupt') {
    return {
      kind,
      title: '存档损坏或格式不受支持',
      what: '存档文件损坏、被截断或格式不受支持，读取或导入被拒绝。',
      dataStatus: dataStatusPhrase(operation.dataStatus, kind),
      nextStep: '请重新导出存档或选择新的 .shinobi-ui.json 文件；旧裸档与未知版本不会被导入。',
      code: operation.code,
      detail: operation.message,
      retryLabel,
    };
  }
  if (kind === 'lock') {
    return {
      kind,
      title: '锁冲突：当前为只读',
      what: '另一个标签页正在使用该世界，或浏览器不支持单写者锁，写入被拒绝。',
      dataStatus: dataStatusPhrase(operation.dataStatus, kind),
      nextStep: '请关闭占用该世界的其它标签页，或换用支持单写者锁的浏览器后重试。',
      code: operation.code,
      detail: operation.message,
      retryLabel,
    };
  }
  return {
    kind,
    title: '操作失败',
    what: operation.message,
    dataStatus: dataStatusPhrase(operation.dataStatus, kind),
    nextStep: operation.nextStep,
    code: operation.code,
    detail: null,
    retryLabel,
  };
}

function lockBlockedReason(snapshot: UiSnapshot): string | null {
  if (snapshot.session.kind === 'none') return null;
  if (snapshot.session.lock === 'owned') return null;
  return snapshot.session.lock === 'read-only'
    ? '当前为只读模式（另一个标签页正在写入）：保存等写操作已禁用，仍可导出备份。'
    : '当前浏览器不支持单写者锁：保存等写操作已禁用（不会降级为多写者），仍可导出备份。';
}

function catalogReadErrorNotice(snapshot: UiSnapshot): Notice | null {
  for (let index = snapshot.notices.length - 1; index >= 0; index -= 1) {
    const notice = snapshot.notices[index]!;
    if (notice.kind === 'error' && notice.code === SAVES_CATALOG_READ_ERROR_CODE) return notice;
  }
  return null;
}

export function savesView(snapshot: UiSnapshot, local: SavesLocalState = {}): SavesView {
  const entries = sortSavesCatalog(snapshot.catalog);
  const operation = snapshot.operation;
  const session = snapshot.session;
  const hasSession = session.kind !== 'none';
  const sessionEngine: 'm6' | 'm9' | null = session.kind === 'm6' || session.kind === 'm9' ? session.kind : null;
  const label = local.label ?? '';
  const labelError = validateSaveLabel(label);
  const labelValid = labelError === null;
  const pending = operation.status === 'running';
  const pendingText = pending ? `正在${operation.label}，请稍候…` : null;
  const busyReason = pending ? `正在${operation.label}，请稍候。` : null;
  const lockReason = lockBlockedReason(snapshot);

  const saveDisabledReason: string | null = !hasSession
    ? '尚未打开世界，无法保存。请先创建、继续或导入世界。'
    : lockReason !== null
      ? lockReason
      : busyReason !== null
        ? busyReason
        : labelError;

  // Export reads the open world: it stays available in read-only mode.
  const exportDisabledReason: string | null = !hasSession
    ? '尚未打开世界，无法导出。请先创建、继续或导入世界。'
    : busyReason !== null
      ? busyReason
      : labelError;

  const currentScope = session.kind === 'none' ? null : session.scope;
  const failed = operation.status === 'failed';
  const attemptedKey = local.attemptedKey ?? null;
  const removingKey = local.removingKey ?? null;
  const removalFailure = local.removalFailure ?? null;

  const catalog: SavesCatalogItemView[] = entries.map((entry, index) => {
    const entryLabel = entry.label.trim().length > 0 ? entry.label.trim() : UNNAMED_SAVE_LABEL;
    const unsupported = !savesEngineSupported(entry.engine);
    const isCurrent = currentScope !== null
      && currentScope.engine === entry.engine
      && currentScope.worldId === entry.worldId
      && currentScope.branchId === entry.branchId;
    let openReason: string | null = null;
    if (unsupported) openReason = UNSUPPORTED_ENGINE_REASON;
    else if (isCurrent) openReason = '当前会话已经打开了这个世界。';
    else if (lockReason !== null) openReason = lockReason;
    else if (busyReason !== null) openReason = busyReason;
    const loadFailed = failed && attemptedKey === entry.key;
    const removePending = removingKey === entry.key;
    const removeFailed = removalFailure !== null && removalFailure.key === entry.key;
    return {
      index,
      key: entry.key,
      label: entryLabel,
      engineLabel: savesEngineLabel(entry.engine),
      savedText: `保存于 ${formatSavesTimestamp(entry.lastSavedAt)}`,
      openedText: `上次打开 ${formatSavesTimestamp(entry.lastOpenedAt)}`,
      isCurrent,
      currentBadge: isCurrent ? '当前世界' : null,
      openLabel: '打开此存档',
      openDisabledReason: openReason,
      loadFailed,
      failureTitle: loadFailed ? '无法打开该存档' : null,
      failureMessage: loadFailed ? operation.message : null,
      failureDataStatus: loadFailed ? dataStatusPhrase(operation.dataStatus, 'other') : null,
      failureNextStep: loadFailed ? operation.nextStep : null,
      failureCode: loadFailed ? operation.code : null,
      canRemove: loadFailed,
      removeLabel: loadFailed ? '移除列表项' : null,
      removeDisabledReason: loadFailed
        ? removePending
          ? '正在移除列表项，请稍候。'
          : busyReason
        : null,
      removeWarning: loadFailed ? '只移除列表登记（元数据），不会删除世界本身。' : null,
      removePending: loadFailed && removePending,
      removeFailed,
      removeFailureTitle: removeFailed ? '移除列表项失败' : null,
      removeFailureMessage: removeFailed ? removalFailure.message : null,
      removeFailureDataStatus: removeFailed ? dataStatusPhrase(removalFailure.dataStatus, 'other') : null,
      removeFailureNextStep: removeFailed ? removalFailure.nextStep : null,
      removeFailureCode: removeFailed ? removalFailure.code : null,
    };
  });

  const readNotice = catalogReadErrorNotice(snapshot);
  const catalogReadError: SavesReadErrorView | null = readNotice === null
    ? null
    : {
        title: '读取存档列表失败',
        message: readNotice.message,
        dataStatus: '读取失败没有改动任何存档或世界数据；这不代表「没有存档」。',
        nextStep: '可点「重新读取存档列表」重试；现有列表按上次读取结果显示，仍可保存当前世界。',
        code: readNotice.code ?? SAVES_CATALOG_READ_ERROR_CODE,
        retryLabel: '重新读取存档列表',
        staleLabel: catalog.length > 0 ? '以下列表是上次读取的结果，可能不是最新。' : null,
      };

  const emptyGuide: SavesEmptyGuideView | null = catalog.length === 0 && catalogReadError === null
    ? {
        title: '还没有已登记的存档',
        description: '保存或导入一个世界后，会在这里出现存档卡片；也可以去开始页新建世界。',
        actionLabel: '去新建世界',
        actionHash: '#/new',
      }
    : null;

  const preview = local.importPreview ?? null;
  const preflightPending = operation.status === 'running' && operation.label === '预检导入存档';
  const confirmPending = operation.status === 'running' && operation.label === '导入存档';
  const hasFileText = local.hasImportText === true;
  const importFlow: SavesImportFlowView = {
    hint: '选择 .shinobi-ui.json 文件后点击「导入存档」：先经 A1 portable 预检，再确认；确认前不会替换当前会话。',
    fileFieldId: 'saves-import-file',
    fileLabel: '导入存档文件',
    fileAccept: '.json,application/json',
    fileName: local.importFileName ?? null,
    hasFileText,
    inputError: local.importInputError ?? null,
    preflightLabel: '导入存档（先预检再确认）',
    preflightDisabledReason: preflightPending
      ? '正在预检导入文件，请稍候。'
      : !hasFileText
        ? '请先选择 .shinobi-ui.json 存档文件。'
        : null,
    preflightPending,
    importControl: SAVES_IMPORT_CONTROL,
    preview: preview === null
      ? null
      : {
          title: '导入预检结果',
          engineLabel: savesEngineLabel(preview.engine),
          nameLabel: preview.label,
          bytesText: formatSavesBytes(preview.bytes),
          sourceBranchLabel: preview.sourceBranchLabel,
          limitText: preview.engine === 'm6'
            ? '该文件属于生涯与天下（M6），原生上限 8 MiB。'
            : preview.engine === 'm9'
              ? '该文件属于标准与传承（M9），原生上限 16 MiB。'
              : '不受支持的旧版世界，请改用旧入口。',
          confirmRequired: true,
          note: '确认前不会替换当前会话；确认后会先校验原生载荷，通过后才导入并切换到导入的世界。',
          confirmLabel: '确认导入并打开',
          cancelLabel: '取消',
          confirmDisabledReason: confirmPending ? '正在导入，请稍候。' : null,
        },
    sessionReplacement: preview === null ? 'none' : 'confirm-required',
    sessionReplacedBeforeConfirm: false,
  };

  const exportedChars = local.exportedChars ?? null;
  const downloadWired = local.downloadWired === true;
  let exportStatusText: string | null = null;
  if (exportedChars !== null) {
    const fileName = local.exportedFileName ?? saveFileNameFor(label);
    exportStatusText = downloadWired
      ? `已生成 ${fileName}（${exportedChars} 字符），已交给浏览器下载。`
      : `已生成 ${fileName}（${exportedChars} 字符）；当前入口尚未接入浏览器下载，导出文本已保留在本页。`;
  }
  const exportLimit = exportLimitOf(sessionEngine);
  const lastExport = lastExportOf(local, sessionEngine);

  return {
    hasSession,
    sessionSummary: session.kind === 'none'
      ? '尚未打开世界'
      : `第 ${session.dashboard.month} 月 · 修订 ${session.revision}`,
    lockNotice: hasSession && session.lock !== 'owned'
      ? session.lock === 'read-only'
        ? '当前为只读模式：另一个标签页正在写入，保存等写操作已禁用，仍可导出备份。'
        : '当前浏览器不支持单写者锁：保存等写操作已禁用，仍可导出备份。'
      : null,
    saveForm: {
      fieldId: 'saves-label',
      label: '存档名称',
      value: label,
      hint: `1..${SAVES_LABEL_MAX_LENGTH} 个字符，显示在存档卡片上。`,
      error: labelError,
      valid: labelValid,
      saveLabel: '保存世界',
      saveDisabledReason,
      exportLabel: '导出存档',
      exportDisabledReason,
      exportHint: `导出为 ${SAVES_SUFFIX} 文件；可用于备份或迁移到新配置。`,
      exportStatusText,
      pendingText,
    },
    exportLimit,
    lastExport,
    saveControl: SAVES_SAVE_CONTROL,
    exportControl: SAVES_EXPORT_CONTROL,
    catalog,
    catalogReadError,
    emptyGuide,
    error: buildError(snapshot),
    storageRisk: {
      title: '存储风险提示',
      items: [
        '新界面只登记新建或导入的世界；旧版存档不会显示在这里，也不会被删除；M5（旧版）请改用旧入口。',
        '浏览器本地存储可能被清理或受配额限制；重要进度请导出 .shinobi-ui.json 备份。',
        '文件上限不放宽：标准与传承（M9）16 MiB，生涯与天下（M6）8 MiB；M6 导出接近上限前会提醒，超限后本地存档仍可保存与读取。',
        '引擎保存与列表登记不是同一事务：世界已保存但列表登记失败时，世界仍然存在，可导出或稍后重试登记。',
        '本界面不提供删除世界的操作。',
      ],
    },
    importFlow,
    focusOrder: ['saves-save', 'saves-catalog-list', 'saves-transfer'],
    canDeleteWorld: false,
    deleteWorldLabel: null,
  };
}

interface ReasonButtonProps {
  readonly id: string;
  readonly variant?: ButtonVariant;
  readonly reason: string | null;
  readonly onClick?: () => void;
  readonly busy?: boolean;
  readonly busyLabel?: string;
  readonly control?: string;
  readonly children?: ComponentChildren;
}

function ReasonButton(props: ReasonButtonProps): ComponentChildren {
  if (props.control !== undefined) {
    const disabled = props.reason !== null || props.busy === true;
    const reasonId = disabled ? `${props.id}-reason` : undefined;
    return (
      <span class="ui-button-field">
        <button
          id={props.id}
          type="button"
          class={`ui-button ui-button-${props.variant ?? 'primary'}`}
          data-m11-control={props.control}
          disabled={disabled}
          aria-busy={props.busy === true ? true : undefined}
          aria-describedby={reasonId}
          onClick={() => {
            if (!disabled) props.onClick?.();
          }}
        >
          {props.busy === true ? (props.busyLabel ?? '正在…') : props.children}
        </button>
        {props.reason !== null ? (
          <span id={reasonId} class="ui-button-reason">
            {props.reason}
          </span>
        ) : null}
      </span>
    );
  }
  const shared = {
    id: props.id,
    variant: props.variant,
    busy: props.busy === true,
    busyLabel: props.busyLabel,
    onClick: props.onClick,
  };
  return props.reason === null
    ? <Button {...shared}>{props.children}</Button>
    : <Button {...shared} disabled disabledReason={props.reason}>{props.children}</Button>;
}

interface LastExportLocal {
  readonly chars: number;
  readonly payloadBytes: number | null;
  readonly fileName: string;
}

/** 存档页: save / reopen / import / export and storage risk. */
export default function SavesPage(props: PageProps): ComponentChildren {
  const { snapshot, actions } = props;
  const entries = sortSavesCatalog(snapshot.catalog);
  const [label, setLabel] = useState(() => defaultSaveLabel(snapshot));
  const [attemptedKey, setAttemptedKey] = useState<string | null>(null);
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [importText, setImportText] = useState<string | null>(null);
  const [importInputError, setImportInputError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [lastExport, setLastExport] = useState<LastExportLocal | null>(null);
  const [removalTarget, setRemovalTarget] = useState<UiCatalogEntryV1 | null>(null);
  const [removingKey, setRemovingKey] = useState<string | null>(null);
  const [removalFailure, setRemovalFailure] = useState<SavesRemovalFailure | null>(null);

  const view = savesView(snapshot, {
    label,
    attemptedKey,
    importPreview: preview,
    importFileName,
    hasImportText: importText !== null,
    importInputError,
    exportedChars: lastExport?.chars ?? null,
    exportedPayloadBytes: lastExport?.payloadBytes ?? null,
    exportedFileName: lastExport?.fileName ?? null,
    downloadWired: savesDownloadWired(),
    removingKey,
    removalFailure,
  });

  const onSave = (): void => {
    if (view.saveForm.saveDisabledReason !== null) return;
    setLastExport(null);
    void actions.save(label);
  };

  const onExport = async (): Promise<void> => {
    if (view.saveForm.exportDisabledReason !== null) return;
    const text = await actions.exportSave(label);
    if (text === null) return;
    const delivery = deliverSaveDownload(text, label, saveDownloadHandler);
    setLastExport({ chars: delivery.chars, payloadBytes: delivery.payloadBytes, fileName: delivery.fileName });
  };

  const onChooseFile = async (file: File | null): Promise<void> => {
    setPreview(null);
    setImportText(null);
    setImportInputError(null);
    setImportFileName(file === null ? null : file.name);
    if (file === null) return;
    if (file.size > SAVES_IMPORT_MAX_FILE_BYTES) {
      setImportInputError('所选文件超过 24 MiB 上限，已保留选择但未读取；请重新导出更小的存档文件。');
      return;
    }
    try {
      const text = await file.text();
      setImportText(text);
    } catch {
      setImportInputError('读取所选文件失败，可重新选择文件；当前会话未受影响。');
    }
  };

  const onImport = (): void => {
    if (importText === null) return;
    const quick = quickImportPreview(importText);
    if (quick !== null) {
      setPreview(quick);
      setConfirmOpen(true);
      return;
    }
    setPreview(null);
    // Malformed/unsupported envelope: let the action layer surface the three-part failure.
    void actions.preflightImport(importText).then((result) => {
      if (result === null) return;
      setPreview(result);
      setConfirmOpen(true);
    });
  };

  const onConfirmImport = (): void => {
    setConfirmOpen(false);
    if (importText === null) return;
    void actions.confirmImport(importText);
  };

  const onConfirmRemove = async (): Promise<void> => {
    const target = removalTarget;
    if (target === null || removingKey !== null) return;
    setRemovalFailure(null);
    setRemovingKey(target.key);
    const result = await actions.removeCatalogEntry(target.key);
    setRemovingKey(null);
    const outcome = savesRemovalOutcome(target.key, result);
    if (outcome.ok) {
      // The action layer only drops the entry after the port confirmed removal.
      setRemovalTarget(null);
      return;
    }
    setRemovalFailure(outcome.failure);
  };

  return (
    <div class="ui-saves-page">
      <Card id="saves-save" title="保存与导出" headingLevel="h2" subtitle={view.sessionSummary}>
        {view.lockNotice !== null ? <p role="status">{view.lockNotice}</p> : null}
        {view.saveForm.pendingText !== null ? (
          <p class="ui-saves-pending" role="status" aria-live="polite">
            {view.saveForm.pendingText}
          </p>
        ) : null}
        {view.saveForm.value.length > 0 && !view.saveForm.valid ? (
          <p class="ui-saves-char-count">
            已输入 {view.saveForm.value.trim().length} 个字符（允许 1..{SAVES_LABEL_MAX_LENGTH}）。
          </p>
        ) : null}
        <Field
          id={view.saveForm.fieldId}
          label={view.saveForm.label}
          value={label}
          hint={view.saveForm.hint}
          error={view.saveForm.error ?? undefined}
          onInput={(value) => setLabel(value)}
        />
        <div id="saves-save-actions">
          <ReasonButton
            id="saves-save-button"
            variant="primary"
            reason={view.saveForm.saveDisabledReason}
            control={view.saveControl}
            onClick={onSave}
          >
            {view.saveForm.saveLabel}
          </ReasonButton>{' '}
          <ReasonButton
            id="saves-export-button"
            variant="secondary"
            reason={view.saveForm.exportDisabledReason}
            busy={snapshot.operation.status === 'running' && snapshot.operation.label === '导出存档'}
            control={view.exportControl}
            onClick={() => { void onExport(); }}
          >
            {view.saveForm.exportLabel}
          </ReasonButton>
        </div>
        <p>{view.saveForm.exportHint}</p>
        <p class="ui-saves-limit">{view.exportLimit.limitText}</p>
        {view.exportLimit.warnText !== null ? (
          <p class="ui-saves-limit-warning" role="note">
            {view.exportLimit.warnText}
          </p>
        ) : null}
        {view.saveForm.exportStatusText !== null ? (
          <p role="status" class="ui-saves-export-status">
            {view.saveForm.exportStatusText}
          </p>
        ) : null}
        {view.lastExport !== null ? (
          <div class="ui-saves-last-export" role="status">
            <p>{view.lastExport.volumeText}</p>
            {view.lastExport.warning !== null ? <p role="note">{view.lastExport.warning}</p> : null}
          </div>
        ) : null}
      </Card>

      <section id="saves-catalog-list" aria-label="已登记的存档">
        {view.catalogReadError !== null ? (
          <ErrorPanel
            title={view.catalogReadError.title}
            message={view.catalogReadError.message}
            dataStatus={view.catalogReadError.dataStatus}
            nextStep={view.catalogReadError.nextStep}
            code={view.catalogReadError.code}
            actions={
              <Button variant="secondary" onClick={() => { void actions.refreshCatalog(); }}>
                {view.catalogReadError.retryLabel}
              </Button>
            }
          />
        ) : null}
        {view.catalogReadError?.staleLabel !== null && view.catalogReadError?.staleLabel !== undefined ? (
          <p role="status">{view.catalogReadError.staleLabel}</p>
        ) : null}
        {view.emptyGuide !== null ? (
          <Empty
            title={view.emptyGuide.title}
            description={view.emptyGuide.description}
            action={
              <a
                class="ui-button ui-button-primary"
                href={view.emptyGuide.actionHash}
                onClick={(event) => {
                  event.preventDefault();
                  actions.navigate(view.emptyGuide?.actionHash ?? '#/new');
                }}
              >
                {view.emptyGuide.actionLabel}
              </a>
            }
          />
        ) : null}
        {view.catalog.length > 0 ? (
          <div class="ui-saves-catalog">
            {view.catalog.map((item) => {
              const entry = entries[item.index];
              return (
                <Card key={item.key} id={`saves-entry-${item.index}`} title={item.label} headingLevel="h3">
                  {item.currentBadge !== null ? <p class="ui-saves-current">{item.currentBadge}</p> : null}
                  <p>
                    {item.savedText} · {item.openedText}
                  </p>
                  <p>玩法：{item.engineLabel}</p>
                  <ReasonButton
                    id={`saves-open-${item.index}`}
                    variant="secondary"
                    reason={item.openDisabledReason}
                    onClick={() => {
                      if (entry === undefined) return;
                      setAttemptedKey(entry.key);
                      void actions.continueWorld(entry);
                    }}
                  >
                    {item.openLabel}
                  </ReasonButton>
                  {item.removeFailed ? (
                    <ErrorPanel
                      title={item.removeFailureTitle ?? '移除列表项失败'}
                      message={item.removeFailureMessage ?? '移除列表项失败。'}
                      dataStatus={item.removeFailureDataStatus ?? undefined}
                      nextStep={item.removeFailureNextStep ?? undefined}
                      code={item.removeFailureCode ?? undefined}
                    />
                  ) : null}
                  {item.loadFailed && !item.removeFailed ? (
                    <ErrorPanel
                      title={item.failureTitle ?? '无法打开该存档'}
                      message={item.failureMessage ?? '打开该存档失败。'}
                      dataStatus={item.failureDataStatus ?? undefined}
                      nextStep={item.failureNextStep ?? undefined}
                      code={item.failureCode ?? undefined}
                    />
                  ) : null}
                  {item.loadFailed ? (
                    <div class="ui-saves-remove">
                      <p>{item.removeWarning}</p>
                      <ReasonButton
                        id={`saves-remove-${item.index}`}
                        variant="danger"
                        reason={item.removeDisabledReason}
                        busy={item.removePending}
                        busyLabel="正在…"
                        control={SAVES_REMOVE_CONTROL}
                        onClick={() => {
                          if (entry !== undefined) {
                            setRemovalFailure(null);
                            setRemovalTarget(entry);
                          }
                        }}
                      >
                        {item.removeLabel ?? '移除列表项'}
                      </ReasonButton>
                    </div>
                  ) : null}
                </Card>
              );
            })}
          </div>
        ) : null}
      </section>

      <Card id="saves-transfer" title="导入与风险提示" headingLevel="h2">
        <div class="ui-saves-transfer">
          <p>{view.importFlow.hint}</p>
          <div class="ui-field">
            <label class="ui-field-label" for={view.importFlow.fileFieldId}>
              {view.importFlow.fileLabel}
            </label>
            <input
              id={view.importFlow.fileFieldId}
              class="ui-field-input"
              type="file"
              accept={view.importFlow.fileAccept}
              aria-describedby={view.importFlow.inputError !== null ? 'saves-import-file-error' : undefined}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0] ?? null;
                void onChooseFile(file);
              }}
            />
            {view.importFlow.fileName !== null ? (
              <p class="ui-field-hint">已选择：{view.importFlow.fileName}</p>
            ) : null}
            {view.importFlow.inputError !== null ? (
              <p id="saves-import-file-error" class="ui-field-error" role="alert">
                {view.importFlow.inputError}
              </p>
            ) : null}
          </div>
          <ReasonButton
            id="saves-import-submit"
            variant="secondary"
            reason={view.importFlow.preflightDisabledReason}
            busy={view.importFlow.preflightPending}
            control={view.importFlow.importControl}
            onClick={onImport}
          >
            {view.importFlow.preflightLabel}
          </ReasonButton>
          {view.importFlow.preview !== null ? (
            <Card id="saves-import-preview" title={view.importFlow.preview.title} headingLevel="h3">
              <dl class="ui-import-summary">
                <dt>玩法能力</dt>
                <dd>{view.importFlow.preview.engineLabel}</dd>
                <dt>存档名称</dt>
                <dd>{view.importFlow.preview.nameLabel}</dd>
                <dt>文件体积</dt>
                <dd>{view.importFlow.preview.bytesText}</dd>
                <dt>文件上限</dt>
                <dd>{view.importFlow.preview.limitText}</dd>
                <dt>来源分支</dt>
                <dd>{view.importFlow.preview.sourceBranchLabel}</dd>
              </dl>
              <p>{view.importFlow.preview.note}</p>
              <ReasonButton
                id="saves-import-confirm"
                variant="primary"
                reason={view.importFlow.preview.confirmDisabledReason}
                onClick={() => setConfirmOpen(true)}
              >
                {view.importFlow.preview.confirmLabel}
              </ReasonButton>
            </Card>
          ) : null}
        </div>
        <section aria-labelledby="saves-storage-risk-title">
          <h3 id="saves-storage-risk-title">{view.storageRisk.title}</h3>
          <ul>
            {view.storageRisk.items.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </section>
      </Card>

      {view.error !== null ? (
        <ErrorPanel
          title={view.error.title}
          message={view.error.what}
          dataStatus={view.error.dataStatus}
          nextStep={view.error.nextStep}
          code={view.error.code}
          detail={view.error.detail}
          actions={view.error.retryLabel === null
            ? undefined
            : (
              <Button variant="secondary" onClick={() => { void actions.retry(); }}>
                {view.error.retryLabel}
              </Button>
            )}
        />
      ) : null}

      {confirmOpen && view.importFlow.preview !== null ? (
        <div role="dialog" aria-modal="true" aria-label="确认导入存档" class="ui-dialog-role-wrap">
          <Dialog
            id="saves-import-dialog"
            open
            title="确认导入存档？"
            description="导入会替换当前会话并打开新导入的世界；确认前当前会话保持不变。"
            cancelLabel={view.importFlow.preview.cancelLabel}
            confirmLabel={view.importFlow.preview.confirmLabel}
            busy={snapshot.operation.status === 'running'}
            onCancel={() => setConfirmOpen(false)}
            onConfirm={onConfirmImport}
          >
            <dl class="ui-import-summary">
              <dt>玩法能力</dt>
              <dd>{view.importFlow.preview.engineLabel}</dd>
              <dt>存档名称</dt>
              <dd>{view.importFlow.preview.nameLabel}</dd>
              <dt>文件体积</dt>
              <dd>{view.importFlow.preview.bytesText}</dd>
              <dt>文件上限</dt>
              <dd>{view.importFlow.preview.limitText}</dd>
              <dt>来源分支</dt>
              <dd>{view.importFlow.preview.sourceBranchLabel}</dd>
            </dl>
          </Dialog>
        </div>
      ) : null}

      {removalTarget !== null ? (
        <div role="dialog" aria-modal="true" aria-label="移除列表项" class="ui-dialog-role-wrap">
          <Dialog
            id="saves-remove-dialog"
            open
            title={removalFailure === null ? '移除列表项？' : '移除列表项失败'}
            description={removalFailure === null
              ? '只删除这个存档在列表中的登记（元数据），不会删除世界本身。世界数据仍留在浏览器存储中。'
              : '列表登记尚未移除，条目已保留在列表中。可关闭后重试，或先重新读取存档列表。'}
            cancelLabel={removalFailure === null ? '取消' : '关闭'}
            confirmLabel={removalFailure === null ? '移除列表项' : '重试移除'}
            busy={removingKey !== null}
            onCancel={() => setRemovalTarget(null)}
            onConfirm={() => { void onConfirmRemove(); }}
          >
            {removalFailure !== null ? (
              <ErrorPanel
                title="移除列表项失败"
                message={removalFailure.message}
                dataStatus={dataStatusPhrase(removalFailure.dataStatus, 'other')}
                nextStep={removalFailure.nextStep}
                code={removalFailure.code}
              />
            ) : null}
          </Dialog>
        </div>
      ) : null}
    </div>
  );
}
