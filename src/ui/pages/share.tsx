/**
 * M11 share page (分享与导入) — design §5.6, §6, F38, B08/B20.
 *
 * File-only transfer: download or pick a `.shinobi-ui.json` envelope, preview
 * and confirm. The page never re-implements save serialization, validation or
 * import: every transfer goes through the existing `actions.exportSave`,
 * `actions.preflightImport` and `actions.confirmImport` action methods, and
 * reuses the saves page helpers/view (limits, label, envelope preview, download
 * handoff). It promises no cloud codes, clipboard or embedded mod packs; a
 * missing-mod import failure points at the mods page. Format mismatch is
 * rejected before `confirmImport` is ever called (zero writes).
 */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

import { uiDataStatusPhrase } from '../adapters/labels';
import type { ImportPreview } from '../adapters/port';
import type { PageProps, UiSnapshot } from '../model';
import { Card } from '../parts/card';
import { Dialog } from '../parts/dialog';
import { ErrorPanel } from '../parts/error-panel';
import { Field } from '../parts/field';
import { createBrowserSaveDownloadHandler, defaultBrowserDownloadEnv } from '../main';
import {
  SAVES_IMPORT_MAX_FILE_BYTES,
  defaultSaveLabel,
  deliverSaveDownload,
  quickImportPreview,
  savesDownloadWired,
  savesEngineLabel,
  savesView,
  validateSaveLabel,
  type SaveDownloadDelivery,
  type SaveDownloadHandler,
  type SavesExportLimitView,
  type SavesImportFlowView,
  type SavesLastExportView,
} from './saves';
import './share.css';

export const SHARE_EXPORT_CONTROL = 'share.world-export-submit';
export const SHARE_IMPORT_CONTROL = 'share.world-import-submit';
export const SHARE_IMPORT_CONFIRM_DIALOG_ID = 'share-import-confirm-dialog';
export const SHARE_MODS_HREF = '#/game/mods';
export const SHARE_LABEL_FIELD_ID = 'share-export-label';
export const SHARE_IMPORT_FILE_ID = 'share-import-file';
export const SHARE_EXPORT_LABEL = '导出分享文件';
export const SHARE_IMPORT_LABEL = '预检分享文件（先预检再确认）';
export const SHARE_FILE_ONLY_NOTE =
  '分享页只通过文件分享与导入：不提供云码、剪贴板或内嵌模组包；请下载或选择 .shinobi-ui.json 文件。';
export const SHARE_MOD_DEPENDENCY_NOTE =
  '分享文件不会内嵌模组包；若导入的世界声明了本机未安装的模组，请先到「模组与场景」页安装对应模组包后重试。';
export const SHARE_FOCUS_ORDER = Object.freeze(['share-export', 'share-import'] as const);

/* ------------------------------------------------------------------------- */
/* Existing-action runners                                                   */
/* ------------------------------------------------------------------------- */

/** Minimal subset of the existing `UiActions` used by this page. */
export interface ShareActionPort {
  exportSave(label: string): Promise<string | null>;
  preflightImport(jsonText: string): Promise<ImportPreview | null>;
  confirmImport(jsonText: string): Promise<void>;
}

export interface ShareExportRun {
  /** True when the label was invalid, so `actions.exportSave` was not called. */
  readonly skipped: boolean;
  readonly text: string | null;
  readonly delivery: SaveDownloadDelivery | null;
}

export async function runShareExport(
  port: ShareActionPort,
  label: string,
  handler: SaveDownloadHandler | null,
): Promise<ShareExportRun> {
  if (validateSaveLabel(label) !== null) {
    return { skipped: true, text: null, delivery: null };
  }
  const text = await port.exportSave(label);
  if (text === null) return { skipped: false, text: null, delivery: null };
  const delivery = deliverSaveDownload(text, label, handler);
  return { skipped: false, text, delivery };
}

export interface SharePreflightRun {
  readonly preview: ImportPreview | null;
  readonly source: 'quick' | 'action' | 'none';
}

export async function runSharePreflight(
  port: ShareActionPort,
  jsonText: string | null | undefined,
): Promise<SharePreflightRun> {
  if (typeof jsonText !== 'string' || jsonText.length === 0) {
    return { preview: null, source: 'none' };
  }
  const quick = quickImportPreview(jsonText);
  if (quick !== null) return { preview: quick, source: 'quick' };
  // Malformed/unsupported envelope: let the existing action layer surface the three-part failure.
  const preview = await port.preflightImport(jsonText);
  return { preview, source: 'action' };
}

export interface ShareConfirmRun {
  readonly confirmed: boolean;
  readonly skipped: boolean;
}

export async function runShareConfirm(
  port: ShareActionPort,
  jsonText: string | null | undefined,
): Promise<ShareConfirmRun> {
  if (typeof jsonText !== 'string' || jsonText.length === 0) {
    return { confirmed: false, skipped: true };
  }
  await port.confirmImport(jsonText);
  return { confirmed: true, skipped: false };
}

/* ------------------------------------------------------------------------- */
/* View model                                                                */
/* ------------------------------------------------------------------------- */

export interface ShareLocalState {
  readonly label?: string;
  readonly importFileName?: string | null;
  readonly hasImportText?: boolean;
  readonly importInputError?: string | null;
  readonly importPreview?: ImportPreview | null;
  readonly importConfirmOpen?: boolean;
  readonly exportedChars?: number | null;
  readonly exportedPayloadBytes?: number | null;
  readonly exportedFileName?: string | null;
  readonly downloadWired?: boolean;
  readonly exportStatusText?: string | null;
}

export interface ShareLabelFieldView {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly hint: string;
  readonly error: string | null;
  readonly valid: boolean;
}

export interface ShareExportActionView {
  readonly control: string;
  readonly label: string;
  readonly disabledReason: string | null;
}

export interface ShareConfirmDialogView {
  readonly open: boolean;
  readonly id: string;
  readonly title: string;
  readonly description: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly focusTarget: 'cancel';
  readonly confirmDisabledReason: string | null;
}

export interface ShareErrorView {
  readonly title: string;
  readonly code: string;
  readonly message: string;
  readonly dataStatusText: string;
  readonly nextStep: string;
}

export interface ShareView {
  readonly hasSession: boolean;
  readonly sessionEngine: 'm6' | 'm9' | null;
  readonly sessionSummary: string;
  readonly engineLabel: string;
  readonly labelField: ShareLabelFieldView;
  readonly exportAction: ShareExportActionView;
  readonly exportHint: string;
  readonly exportLimit: SavesExportLimitView;
  readonly lastExport: SavesLastExportView | null;
  readonly exportStatusText: string | null;
  readonly importFlow: SavesImportFlowView;
  readonly confirmDialog: ShareConfirmDialogView | null;
  readonly sessionReplacedBeforeConfirm: false;
  readonly fileOnlyNote: string;
  readonly modDependencyNote: string;
  readonly modsHref: string;
  readonly modsLinkLabel: string;
  readonly operationRunning: boolean;
  readonly operationLabel: string | null;
  readonly writeGateReason: string | null;
  readonly error: ShareErrorView | null;
  readonly focusOrder: readonly string[];
  readonly controls: { readonly export: string; readonly import: string };
}

export function shareView(snapshot: UiSnapshot, local: ShareLocalState = {}): ShareView {
  const label = local.label ?? defaultSaveLabel(snapshot);
  const saves = savesView(snapshot, {
    label,
    importPreview: local.importPreview ?? null,
    importFileName: local.importFileName ?? null,
    hasImportText: local.hasImportText === true,
    importInputError: local.importInputError ?? null,
    exportedChars: local.exportedChars ?? null,
    exportedPayloadBytes: local.exportedPayloadBytes ?? null,
    exportedFileName: local.exportedFileName ?? null,
    downloadWired: local.downloadWired === true,
  });

  const session = snapshot.session;
  const sessionEngine: 'm6' | 'm9' | null = session.kind === 'm6' || session.kind === 'm9'
    ? session.kind
    : null;
  const operationRunning = snapshot.operation.status === 'running';
  const operationLabel = operationRunning ? snapshot.operation.label : null;
  const writeGateReason = operationRunning ? `正在${snapshot.operation.label}，请稍候。` : null;

  const labelError = validateSaveLabel(label);
  const labelField: ShareLabelFieldView = {
    id: SHARE_LABEL_FIELD_ID,
    label: '分享标签（存档标签与文件名）',
    value: label,
    hint: '1..40 个字符；标签会写入分享文件并作为下载文件名。',
    error: labelError,
    valid: labelError === null,
  };

  const importFlowBase = saves.importFlow;
  const previewDisabledReason = writeGateReason ?? importFlowBase.preflightDisabledReason;
  const importFlow: SavesImportFlowView = {
    ...importFlowBase,
    fileFieldId: SHARE_IMPORT_FILE_ID,
    fileLabel: '选择分享文件（.shinobi-ui.json）',
    preflightLabel: SHARE_IMPORT_LABEL,
    preflightDisabledReason: previewDisabledReason,
    importControl: SHARE_IMPORT_CONTROL,
    preview: importFlowBase.preview === null
      ? null
      : {
          ...importFlowBase.preview,
          confirmDisabledReason: writeGateReason ?? importFlowBase.preview.confirmDisabledReason,
        },
  };

  const preview = importFlow.preview;
  const confirmDialog: ShareConfirmDialogView | null = local.importConfirmOpen === true && preview !== null
    ? {
        open: true,
        id: SHARE_IMPORT_CONFIRM_DIALOG_ID,
        title: '确认导入分享文件？',
        description: preview.note,
        confirmLabel: preview.confirmLabel,
        cancelLabel: preview.cancelLabel,
        focusTarget: 'cancel',
        confirmDisabledReason: preview.confirmDisabledReason ?? writeGateReason,
      }
    : null;

  const failed = snapshot.operation.status === 'failed' ? snapshot.operation : null;
  const error: ShareErrorView | null = failed === null
    ? null
    : {
        title: '分享操作失败',
        code: failed.code,
        message: failed.message,
        dataStatusText: uiDataStatusPhrase(failed.dataStatus),
        nextStep: failed.nextStep,
      };

  return {
    hasSession: saves.hasSession,
    sessionEngine,
    sessionSummary: saves.sessionSummary,
    engineLabel: sessionEngine === null ? '未打开世界' : savesEngineLabel(sessionEngine),
    labelField,
    exportAction: {
      control: SHARE_EXPORT_CONTROL,
      label: SHARE_EXPORT_LABEL,
      disabledReason: saves.saveForm.exportDisabledReason,
    },
    exportHint: saves.saveForm.exportHint,
    exportLimit: saves.exportLimit,
    lastExport: saves.lastExport,
    exportStatusText: local.exportStatusText ?? saves.saveForm.exportStatusText,
    importFlow,
    confirmDialog,
    sessionReplacedBeforeConfirm: false,
    fileOnlyNote: SHARE_FILE_ONLY_NOTE,
    modDependencyNote: SHARE_MOD_DEPENDENCY_NOTE,
    modsHref: SHARE_MODS_HREF,
    modsLinkLabel: '前往「模组与场景」安装缺失的模组包',
    operationRunning,
    operationLabel,
    writeGateReason,
    error,
    focusOrder: SHARE_FOCUS_ORDER,
    controls: { export: SHARE_EXPORT_CONTROL, import: SHARE_IMPORT_CONTROL },
  };
}

/* ------------------------------------------------------------------------- */
/* View components                                                           */
/* ------------------------------------------------------------------------- */

interface ControlButtonProps {
  readonly id: string;
  readonly variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  readonly reason: string | null;
  readonly control?: string;
  readonly busy?: boolean;
  readonly busyLabel?: string;
  readonly onClick?: () => void;
  readonly children?: ComponentChildren;
}

/** Native button wrapper so M11 smoke control locators live on a real button element. */
function ControlButton(props: ControlButtonProps): ComponentChildren {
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

interface LastShareExport {
  readonly chars: number;
  readonly payloadBytes: number | null;
  readonly fileName: string;
}

/** 分享与导入 page: file export/import reusing the existing save actions. */
export default function SharePage({ snapshot, actions }: PageProps): ComponentChildren {
  const [label, setLabel] = useState(() => defaultSaveLabel(snapshot));
  const [importText, setImportText] = useState<string | null>(null);
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [importInputError, setImportInputError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [lastExport, setLastExport] = useState<LastShareExport | null>(null);
  const [exportStatusText, setExportStatusText] = useState<string | null>(null);

  const view = shareView(snapshot, {
    label,
    importPreview: preview,
    importFileName,
    hasImportText: importText !== null,
    importInputError,
    importConfirmOpen: confirmOpen,
    exportedChars: lastExport?.chars ?? null,
    exportedPayloadBytes: lastExport?.payloadBytes ?? null,
    exportedFileName: lastExport?.fileName ?? null,
    downloadWired: savesDownloadWired(),
    exportStatusText,
  });

  const running = snapshot.operation.status === 'running' ? snapshot.operation.label : null;

  const onExport = (): void => {
    if (view.exportAction.disabledReason !== null) return;
    setExportStatusText(null);
    const handler = createBrowserSaveDownloadHandler(defaultBrowserDownloadEnv());
    void runShareExport(actions, label, handler).then((run) => {
      if (run.delivery === null) return;
      setLastExport({
        chars: run.delivery.chars,
        payloadBytes: run.delivery.payloadBytes,
        fileName: run.delivery.fileName,
      });
      setExportStatusText(
        run.delivery.delivered
          ? `已生成 ${run.delivery.fileName}（${run.delivery.chars} 字符），已交给浏览器下载。`
          : `已生成 ${run.delivery.fileName}（${run.delivery.chars} 字符）；当前入口尚未接入浏览器下载，导出文本已保留在本页。`,
      );
    });
  };

  const onChooseFile = async (file: File | null): Promise<void> => {
    setPreview(null);
    setConfirmOpen(false);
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

  const onPreflight = (): void => {
    if (importText === null || view.importFlow.preflightDisabledReason !== null) return;
    setPreview(null);
    setConfirmOpen(false);
    void runSharePreflight(actions, importText).then((run) => {
      if (run.preview === null) return;
      setPreview(run.preview);
      setConfirmOpen(true);
    });
  };

  const onConfirmImport = (): void => {
    setConfirmOpen(false);
    if (importText === null) return;
    void runShareConfirm(actions, importText);
  };

  return (
    <div class="ui-share-page">
      <p class="ui-share-file-only" role="note">{view.fileOnlyNote}</p>

      {view.error !== null ? (
        <ErrorPanel
          title={view.error.title}
          message={view.error.message}
          dataStatus={view.error.dataStatusText}
          nextStep={view.error.nextStep}
          code={view.error.code}
        />
      ) : null}

      <Card title="导出分享文件" id="share-export" subtitle={view.sessionSummary}>
        <p class="ui-share-hint">{view.exportHint}</p>
        {view.exportLimit.warnText !== null ? (
          <p class="ui-share-limit-warning" role="note">{view.exportLimit.warnText}</p>
        ) : null}
        <Field
          id={view.labelField.id}
          label={view.labelField.label}
          value={label}
          hint={view.labelField.hint}
          error={view.labelField.error ?? undefined}
          onInput={(value) => setLabel(value)}
        />
        <p class="ui-share-limit">{view.exportLimit.limitText}</p>
        <ControlButton
          id="share-export-submit"
          control={SHARE_EXPORT_CONTROL}
          variant="primary"
          reason={view.exportAction.disabledReason}
          busy={running === '导出存档'}
          busyLabel="正在导出存档…"
          onClick={onExport}
        >
          {view.exportAction.label}
        </ControlButton>
        {view.exportStatusText !== null ? (
          <p class="ui-share-export-status" role="status" aria-live="polite">{view.exportStatusText}</p>
        ) : null}
      </Card>

      <Card title="导入分享文件" id="share-import">
        <p class="ui-share-mod-note" role="note">
          {view.modDependencyNote}{' '}
          <a href={view.modsHref}>{view.modsLinkLabel}</a>
        </p>
        <div class="ui-field">
          <label class="ui-field-label" for={view.importFlow.fileFieldId}>
            {view.importFlow.fileLabel}
          </label>
          <input
            id={view.importFlow.fileFieldId}
            class="ui-field-input"
            type="file"
            accept={view.importFlow.fileAccept}
            aria-describedby={view.importFlow.inputError !== null ? 'share-import-file-error' : undefined}
            onChange={(event) => {
              const file = event.currentTarget.files?.[0] ?? null;
              void onChooseFile(file);
            }}
          />
          {view.importFlow.fileName !== null ? (
            <p class="ui-field-hint">已选择：{view.importFlow.fileName}</p>
          ) : null}
          {view.importFlow.inputError !== null ? (
            <p id="share-import-file-error" class="ui-field-error" role="alert">
              {view.importFlow.inputError}
            </p>
          ) : null}
        </div>
        <ControlButton
          id="share-import-submit"
          control={SHARE_IMPORT_CONTROL}
          variant="primary"
          reason={view.importFlow.preflightDisabledReason}
          busy={running === '预检导入存档'}
          busyLabel="正在预检导入文件…"
          onClick={onPreflight}
        >
          {view.importFlow.preflightLabel}
        </ControlButton>

        {view.importFlow.preview !== null ? (
          <div class="ui-share-preview" role="status">
            <h3 class="ui-share-preview-title">{view.importFlow.preview.title}</h3>
            <dl class="ui-share-preview-fields">
              <dt>玩法</dt>
              <dd>{view.importFlow.preview.engineLabel}</dd>
              <dt>标签</dt>
              <dd>{view.importFlow.preview.nameLabel}</dd>
              <dt>体积</dt>
              <dd>{view.importFlow.preview.bytesText}</dd>
              <dt>来源分支</dt>
              <dd>{view.importFlow.preview.sourceBranchLabel}</dd>
            </dl>
            <p class="ui-share-hint">{view.importFlow.preview.limitText}</p>
            <p class="ui-share-hint">{view.importFlow.preview.note}</p>
          </div>
        ) : null}
      </Card>

      {view.confirmDialog !== null ? (
        <Dialog
          id={view.confirmDialog.id}
          open={view.confirmDialog.open}
          title={view.confirmDialog.title}
          description={view.confirmDialog.description}
          cancelLabel={view.confirmDialog.cancelLabel}
          confirmLabel={view.confirmDialog.confirmLabel}
          initialFocus={view.confirmDialog.focusTarget}
          busy={view.confirmDialog.confirmDisabledReason !== null}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={onConfirmImport}
        />
      ) : null}
    </div>
  );
}
