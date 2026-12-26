/**
 * M10 开始页 (design §5.1, §5.2; card M10-C4).
 *
 * Presentation only: every decision lives in the exported pure `menuView`, so
 * node tests assert each G state without a DOM. The component never imports
 * workers, persistence, simulation, the legacy app or the action
 * implementation; it renders from `PageProps` (`snapshot` + `actions`).
 */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

import type { DataStatus, ImportPreview, UiActions } from '../adapters/port';
import type { Notice, PageProps, UiCatalogEntryV1, UiSnapshot } from '../model';
import { Button, type ButtonVariant } from '../parts/button';
import { Card } from '../parts/card';
import { Dialog } from '../parts/dialog';
import { Empty } from '../parts/empty';
import { ErrorPanel } from '../parts/error-panel';

export const MENU_NEW_WORLD_HASH = '#/new';
export const MENU_SETTINGS_HASH = '#/game/settings';
/** Catalog read failures are surfaced as `CATALOG_UNAVAILABLE` by the C3 catalog adapter. */
export const MENU_CATALOG_READ_ERROR_CODE = 'CATALOG_UNAVAILABLE';
/** `shinobi-ui-save` v1 text limit (design §4.2); checked before reading the chosen file. */
export const MENU_IMPORT_MAX_FILE_BYTES = 24 * 1024 * 1024;
/** G4-adjacent focus order: main operations → registered list → settings. */
export const MENU_FOCUS_ORDER = ['menu-new', 'menu-continue', 'menu-import', 'menu-catalog-list', 'menu-settings'] as const;

const STAGE1_ENGINE_LABEL = '标准与传承';
const UNSUPPORTED_ENGINE_LABEL = '阶段 1 不支持的能力';
const UNNAMED_SAVE_LABEL = '未命名存档';

/**
 * C1 `UiActions` has no catalog-entry removal entry yet (reported on
 * t_fccd62a7). The page detects the optional method so the「移除列表项」control
 * enables as soon as the action layer adds it, and otherwise renders a visible
 * disabled reason instead of a dead button.
 */
export interface CatalogRemovalActions {
  readonly removeCatalogEntry?: (key: string) => Promise<void>;
}

export function menuRemovalAvailable(actions: UiActions): boolean {
  const candidate = actions as UiActions & CatalogRemovalActions;
  return typeof candidate.removeCatalogEntry === 'function';
}

/** Removes catalog metadata only; returns false when the action layer has no such entry. */
export async function menuRemoveCatalogEntry(actions: UiActions, key: string): Promise<boolean> {
  const candidate = actions as UiActions & CatalogRemovalActions;
  if (typeof candidate.removeCatalogEntry !== 'function') return false;
  await candidate.removeCatalogEntry(key);
  return true;
}

export interface MenuLocalState {
  /** Catalog key whose「继续/打开」attempt failed most recently (component-local). */
  readonly attemptedKey?: string | null;
  /** `actions.preflightImport` result awaiting confirmation; never applied to the session yet. */
  readonly importPreview?: ImportPreview | null;
  readonly importFileName?: string | null;
  /** Raw file text is present and retained across failures (G2). */
  readonly hasImportText?: boolean;
  readonly importInputError?: string | null;
  readonly removalSupported?: boolean;
}

export interface MenuCatalogItemView {
  /** Position in the `lastOpenedAt`-descending list; wiring only, never rendered (G6). */
  readonly index: number;
  /** Catalog key for action wiring only; never rendered (G6: no raw IDs). */
  readonly key: string;
  readonly label: string;
  readonly engineLabel: string;
  readonly lastSavedText: string;
  readonly lastOpenedText: string;
  readonly latest: boolean;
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
}

export interface MenuReadErrorView {
  readonly title: string;
  readonly message: string;
  readonly dataStatus: string;
  readonly nextStep: string;
  readonly code: string;
  readonly retryLabel: string;
  readonly stale: boolean;
  readonly staleLabel: string | null;
}

export interface MenuEmptyView {
  readonly title: string;
  readonly description: string;
  readonly actionLabel: string;
  readonly actionHash: string;
}

export interface MenuImportPreviewView {
  readonly title: string;
  readonly engineLabel: string;
  readonly nameLabel: string;
  readonly bytesText: string;
  readonly sourceBranchLabel: string;
  readonly confirmRequired: true;
  readonly note: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly confirmDisabledReason: string | null;
}

export interface MenuImportFlowView {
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
  readonly preview: MenuImportPreviewView | null;
  /** `confirm-required`: a preview exists but the session is only replaced after confirmation. */
  readonly sessionReplacement: 'confirm-required' | 'none';
  readonly sessionReplacedBeforeConfirm: false;
}

export interface MenuView {
  readonly items: readonly MenuCatalogItemView[];
  readonly latest: { readonly index: number; readonly label: string } | null;
  readonly readError: MenuReadErrorView | null;
  readonly stale: boolean;
  readonly empty: MenuEmptyView | null;
  readonly continueLabel: string;
  readonly continueDisabledReason: string | null;
  readonly pending: boolean;
  readonly pendingText: string | null;
  readonly importFlow: MenuImportFlowView;
  readonly focusOrder: readonly string[];
  readonly focusOrderNote: string;
  readonly cover: { readonly title: string; readonly subtitle: string };
  readonly links: { readonly newWorld: string; readonly settings: string };
  readonly settingsLabel: string;
}

function pad2(value: number): string {
  return value < 10 ? `0${value}` : String(value);
}

/** Local-time `YYYY-MM-DD HH:mm`; invalid/zero timestamps read as 时间未知. */
export function formatMenuTimestamp(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '时间未知';
  const date = new Date(ms);
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

export function formatImportBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return '体积未知';
  if (bytes < 1024) return `${bytes} 字节`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KiB（${bytes} 字节）`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB（${bytes} 字节）`;
}

/** Same ordering as the action layer: `lastOpenedAt` descending, then key. */
export function sortCatalogEntries(entries: readonly UiCatalogEntryV1[]): UiCatalogEntryV1[] {
  return [...entries].sort((left, right) => {
    if (left.lastOpenedAt !== right.lastOpenedAt) return right.lastOpenedAt - left.lastOpenedAt;
    return left.key < right.key ? -1 : left.key > right.key ? 1 : 0;
  });
}

function dataStatusText(status: DataStatus): string {
  if (status === 'saved') return '已提交的数据已持久保存；未完成的步骤没有写入。';
  if (status === 'unchanged') return '数据未改变：本次操作没有写入，现有世界与存档保持不变。';
  return '数据状态无法确认：可能已写入，也可能未写入；请先重新打开该存档核验。';
}

function lockBlockedReason(snapshot: UiSnapshot): string | null {
  if (snapshot.session.kind === 'none') return null;
  if (snapshot.session.lock === 'owned') return null;
  return snapshot.session.lock === 'read-only'
    ? '当前会话为只读模式（另一个标签页正在写入），暂不能切换世界；请先关闭占用该世界的标签页。'
    : '当前浏览器不支持单写者锁，暂不能切换世界（不会降级为多写者）。';
}

function pendingReason(snapshot: UiSnapshot): string | null {
  if (snapshot.operation.status !== 'running') return null;
  return `正在${snapshot.operation.label}，请稍候。`;
}

function catalogReadErrorNotice(snapshot: UiSnapshot): Notice | null {
  for (let index = snapshot.notices.length - 1; index >= 0; index -= 1) {
    const notice = snapshot.notices[index]!;
    if (notice.kind === 'error' && notice.code === MENU_CATALOG_READ_ERROR_CODE) return notice;
  }
  return null;
}

/** Pure view-model for the start page. `local` defaults to an untouched page. */
export function menuView(snapshot: UiSnapshot, local: MenuLocalState = {}): MenuView {
  const entries = sortCatalogEntries(snapshot.catalog);
  const operation = snapshot.operation;
  const failed = operation.status === 'failed';
  const pending = operation.status === 'running';
  const lockReason = lockBlockedReason(snapshot);
  const busyReason = pendingReason(snapshot);
  const removalSupported = local.removalSupported === true;
  const attemptedKey = local.attemptedKey ?? null;

  const items: MenuCatalogItemView[] = entries.map((entry, index) => {
    const label = entry.label.trim().length > 0 ? entry.label.trim() : UNNAMED_SAVE_LABEL;
    const unsupported = entry.engine !== 'm9';
    const openReason = unsupported
      ? '阶段 1 仅支持「标准与传承」世界，无法打开这个存档。'
      : (lockReason ?? busyReason);
    const loadFailed = failed && attemptedKey === entry.key;
    return {
      index,
      key: entry.key,
      label,
      engineLabel: unsupported ? UNSUPPORTED_ENGINE_LABEL : STAGE1_ENGINE_LABEL,
      lastSavedText: `保存于 ${formatMenuTimestamp(entry.lastSavedAt)}`,
      lastOpenedText: `上次打开 ${formatMenuTimestamp(entry.lastOpenedAt)}`,
      latest: index === 0,
      openLabel: index === 0 ? '继续此存档' : '打开此存档',
      openDisabledReason: openReason ?? null,
      loadFailed,
      failureTitle: loadFailed ? '无法打开该存档' : null,
      failureMessage: loadFailed ? operation.message : null,
      failureDataStatus: loadFailed ? dataStatusText(operation.dataStatus) : null,
      failureNextStep: loadFailed ? operation.nextStep : null,
      failureCode: loadFailed ? operation.code : null,
      canRemove: loadFailed && removalSupported,
      removeLabel: loadFailed ? '移除列表项' : null,
      removeDisabledReason: loadFailed && !removalSupported
        ? '当前版本暂不能移除列表项：操作层没有提供移除登记入口，条目会保留在列表中。'
        : null,
      removeWarning: loadFailed ? '只移除列表登记（元数据），不会删除世界本身。' : null,
    };
  });

  const latestItem = items[0] ?? null;
  const latest = latestItem === null ? null : { index: latestItem.index, label: latestItem.label };
  let continueDisabledReason: string | null;
  if (latestItem === null) continueDisabledReason = '还没有已登记的存档，请先新建或导入世界。';
  else if (busyReason !== null) continueDisabledReason = busyReason;
  else continueDisabledReason = latestItem.openDisabledReason;

  const readNotice = catalogReadErrorNotice(snapshot);
  const readError: MenuReadErrorView | null = readNotice === null
    ? null
    : {
        title: '读取存档列表失败',
        message: readNotice.message,
        dataStatus: '读取失败没有改动任何存档或世界数据；这不代表「没有存档」。',
        nextStep: '可点「重新读取存档列表」重试；现有列表按上次读取结果显示，仍可新建世界。',
        code: readNotice.code ?? MENU_CATALOG_READ_ERROR_CODE,
        retryLabel: '重新读取存档列表',
        stale: items.length > 0,
        staleLabel: items.length > 0 ? '以下列表是上次读取的结果，可能不是最新。' : null,
      };

  const empty: MenuEmptyView | null = items.length === 0 && readError === null
    ? {
        title: '还没有已登记的存档',
        description: '新界面只登记新建或导入的世界，旧版存档不会出现在这里。先新建一个世界开始吧。',
        actionLabel: '新建世界',
        actionHash: MENU_NEW_WORLD_HASH,
      }
    : null;

  const preview = local.importPreview ?? null;
  const preflightPending = operation.status === 'running' && operation.label === '预检导入存档';
  const confirmPending = operation.status === 'running' && operation.label === '导入存档';
  const hasFileText = local.hasImportText === true;
  const importFlow: MenuImportFlowView = {
    hint: '选择 .shinobi-ui.json 存档文件后先预检；预检只读取信息，确认前不会替换当前会话。',
    fileFieldId: 'menu-import-file',
    fileLabel: '导入存档文件',
    fileAccept: '.json,application/json',
    fileName: local.importFileName ?? null,
    hasFileText,
    inputError: local.importInputError ?? null,
    preflightLabel: '预检导入',
    preflightDisabledReason: preflightPending
      ? '正在预检导入文件，请稍候。'
      : !hasFileText
        ? '请先选择 .shinobi-ui.json 存档文件。'
        : null,
    preflightPending,
    preview: preview === null
      ? null
      : {
          title: '导入预检结果',
          engineLabel: preview.engine === 'm9' ? STAGE1_ENGINE_LABEL : UNSUPPORTED_ENGINE_LABEL,
          nameLabel: preview.label,
          bytesText: formatImportBytes(preview.bytes),
          sourceBranchLabel: preview.sourceBranchLabel,
          confirmRequired: true,
          note: '确认前不会替换当前会话；确认后才会导入并切换到导入的世界。',
          confirmLabel: '确认导入并打开',
          cancelLabel: '取消',
          confirmDisabledReason: confirmPending ? '正在导入，请稍候。' : null,
        },
    sessionReplacement: preview === null ? 'none' : 'confirm-required',
    sessionReplacedBeforeConfirm: false,
  };

  return {
    items,
    latest,
    readError,
    stale: readError?.stale === true,
    empty,
    continueLabel: latest === null ? '继续' : `继续：${latest.label}`,
    continueDisabledReason,
    pending,
    pendingText: pending ? `正在${operation.label}，请稍候…` : null,
    importFlow,
    focusOrder: MENU_FOCUS_ORDER,
    focusOrderNote: '键盘顺序：主要操作 → 已登记存档列表 → 设置。',
    cover: {
      title: '忍者编年史',
      subtitle: '标准与传承 · 阶段 1 · 统一界面',
    },
    links: { newWorld: MENU_NEW_WORLD_HASH, settings: MENU_SETTINGS_HASH },
    settingsLabel: '设置',
  };
}

interface ReasonButtonProps {
  readonly id: string;
  readonly variant?: ButtonVariant;
  readonly reason: string | null;
  readonly onClick?: () => void;
  readonly children?: ComponentChildren;
}

/** Thin wrapper that guarantees a visible `disabledReason` whenever disabled (G3). */
function ReasonButton(props: ReasonButtonProps): ComponentChildren {
  const shared = {
    id: props.id,
    variant: props.variant,
    onClick: props.onClick,
  };
  return props.reason === null
    ? <Button {...shared}>{props.children}</Button>
    : <Button {...shared} disabled disabledReason={props.reason}>{props.children}</Button>;
}

function navigateWith(actions: UiActions, hash: string): void {
  actions.navigate(hash);
}

/** 开始页: new world, continue, import preflight/confirm, registered saves, settings. */
export default function MenuPage(props: PageProps): ComponentChildren {
  const { snapshot, actions } = props;
  const entries = sortCatalogEntries(snapshot.catalog);
  const [attemptedKey, setAttemptedKey] = useState<string | null>(null);
  const [importFileName, setImportFileName] = useState<string | null>(null);
  const [importText, setImportText] = useState<string | null>(null);
  const [importInputError, setImportInputError] = useState<string | null>(null);
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [removalTarget, setRemovalTarget] = useState<UiCatalogEntryV1 | null>(null);

  const removalSupported = menuRemovalAvailable(actions);
  const view = menuView(snapshot, {
    attemptedKey,
    importPreview: preview,
    importFileName,
    hasImportText: importText !== null,
    importInputError,
    removalSupported,
  });

  const onChooseFile = async (file: File | null): Promise<void> => {
    setPreview(null);
    setImportText(null);
    setImportInputError(null);
    setImportFileName(file === null ? null : file.name);
    if (file === null) return;
    if (file.size > MENU_IMPORT_MAX_FILE_BYTES) {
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

  const onPreflight = async (): Promise<void> => {
    if (importText === null) return;
    const result = await actions.preflightImport(importText);
    setPreview(result);
  };

  const onContinueEntry = (entry: UiCatalogEntryV1): void => {
    setAttemptedKey(entry.key);
    void actions.continueWorld(entry);
  };

  const onConfirmImport = (): void => {
    setConfirmOpen(false);
    if (importText === null) return;
    void actions.confirmImport(importText);
  };

  const onConfirmRemove = (): void => {
    const target = removalTarget;
    setRemovalTarget(null);
    if (target === null) return;
    void menuRemoveCatalogEntry(actions, target.key);
  };

  return (
    <div class="ui-menu-page">
      <section class="ui-cover" aria-labelledby="menu-cover-title">
        <h2 id="menu-cover-title">{view.cover.title}</h2>
        <p>{view.cover.subtitle}</p>
      </section>

      <Card id="menu-primary" title="开始" headingLevel="h2">
        {view.pendingText !== null ? (
          <p class="ui-menu-pending" role="status" aria-live="polite">
            {view.pendingText}
          </p>
        ) : null}
        <div id="menu-primary-actions" role="group" aria-label="主要操作">
          <ReasonButton
            id="menu-new"
            variant="primary"
            reason={null}
            onClick={() => navigateWith(actions, view.links.newWorld)}
          >
            新建世界
          </ReasonButton>{' '}
          <ReasonButton
            id="menu-continue"
            variant="secondary"
            reason={view.continueDisabledReason}
            onClick={() => {
              const entry = entries[0];
              if (entry !== undefined) onContinueEntry(entry);
            }}
          >
            {view.continueLabel}
          </ReasonButton>
        </div>

        <div id="menu-import" class="ui-menu-import">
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
              aria-describedby={view.importFlow.inputError !== null ? 'menu-import-file-error' : undefined}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0] ?? null;
                void onChooseFile(file);
              }}
            />
            {view.importFlow.fileName !== null ? (
              <p class="ui-field-hint">已选择：{view.importFlow.fileName}</p>
            ) : null}
            {view.importFlow.inputError !== null ? (
              <p id="menu-import-file-error" class="ui-field-error" role="alert">
                {view.importFlow.inputError}
              </p>
            ) : null}
          </div>
          <ReasonButton
            id="menu-import-preflight"
            variant="secondary"
            reason={view.importFlow.preflightDisabledReason}
            onClick={() => {
              void onPreflight();
            }}
          >
            {view.importFlow.preflightLabel}
          </ReasonButton>

          {view.importFlow.preview !== null ? (
            <Card id="menu-import-preview" title={view.importFlow.preview.title} headingLevel="h3">
              <dl class="ui-import-summary">
                <dt>玩法能力</dt>
                <dd>{view.importFlow.preview.engineLabel}</dd>
                <dt>存档名称</dt>
                <dd>{view.importFlow.preview.nameLabel}</dd>
                <dt>文件体积</dt>
                <dd>{view.importFlow.preview.bytesText}</dd>
                <dt>来源分支</dt>
                <dd>{view.importFlow.preview.sourceBranchLabel}</dd>
              </dl>
              <p>{view.importFlow.preview.note}</p>
              <ReasonButton
                id="menu-import-confirm"
                variant="primary"
                reason={view.importFlow.preview.confirmDisabledReason}
                onClick={() => setConfirmOpen(true)}
              >
                {view.importFlow.preview.confirmLabel}
              </ReasonButton>
            </Card>
          ) : null}
        </div>
      </Card>

      <section id="menu-catalog-list" aria-label="已登记的存档">
        {view.readError !== null ? (
          <ErrorPanel
            title={view.readError.title}
            message={view.readError.message}
            dataStatus={view.readError.dataStatus}
            nextStep={view.readError.nextStep}
            code={view.readError.code}
            actions={
              <Button variant="secondary" onClick={() => { void actions.init(); }}>
                {view.readError.retryLabel}
              </Button>
            }
          />
        ) : null}
        {view.readError?.staleLabel !== null && view.readError?.staleLabel !== undefined ? (
          <p role="status" class="ui-menu-stale">
            {view.readError.staleLabel}
          </p>
        ) : null}

        {view.empty !== null ? (
          <Empty
            title={view.empty.title}
            description={view.empty.description}
            action={
              <a
                class="ui-button ui-button-primary"
                href={view.empty.actionHash}
                onClick={(event) => {
                  event.preventDefault();
                  navigateWith(actions, view.empty?.actionHash ?? MENU_NEW_WORLD_HASH);
                }}
              >
                {view.empty.actionLabel}
              </a>
            }
          />
        ) : null}

        {view.items.length > 0 ? (
          <div class="ui-menu-catalog">
            {view.items.map((item) => {
              const entry = entries[item.index];
              return (
                <Card key={item.key} id={`menu-entry-${item.index}`} title={item.label} headingLevel="h3">
                  <p>
                    {item.lastSavedText} · {item.lastOpenedText}
                  </p>
                  <p>玩法：{item.engineLabel}</p>
                  <ReasonButton
                    id={`menu-open-${item.index}`}
                    variant={item.latest ? 'primary' : 'secondary'}
                    reason={item.openDisabledReason}
                    onClick={() => {
                      if (entry !== undefined) onContinueEntry(entry);
                    }}
                  >
                    {item.openLabel}
                  </ReasonButton>
                  {item.loadFailed ? (
                    <ErrorPanel
                      title={item.failureTitle ?? '无法打开该存档'}
                      message={item.failureMessage ?? '打开该存档失败。'}
                      dataStatus={item.failureDataStatus ?? undefined}
                      nextStep={item.failureNextStep ?? undefined}
                      code={item.failureCode ?? undefined}
                    />
                  ) : null}
                  {item.loadFailed ? (
                    <div class="ui-menu-remove">
                      <p>{item.removeWarning}</p>
                      <ReasonButton
                        id={`menu-remove-${item.index}`}
                        variant="danger"
                        reason={item.removeDisabledReason}
                        onClick={() => {
                          if (entry !== undefined) setRemovalTarget(entry);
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

      <div id="menu-settings-group">
        <a
          id="menu-settings"
          class="ui-button ui-button-secondary"
          href={view.links.settings}
          onClick={(event) => {
            event.preventDefault();
            navigateWith(actions, view.links.settings);
          }}
        >
          {view.settingsLabel}
        </a>
      </div>

      <Dialog
        id="menu-import-dialog"
        open={confirmOpen && view.importFlow.preview !== null}
        title="确认导入存档？"
        description="导入会替换当前会话并打开新导入的世界；确认前当前会话保持不变。"
        cancelLabel={view.importFlow.preview?.cancelLabel ?? '取消'}
        confirmLabel={view.importFlow.preview?.confirmLabel ?? '确认导入并打开'}
        busy={snapshot.operation.status === 'running'}
        onCancel={() => setConfirmOpen(false)}
        onConfirm={onConfirmImport}
      >
        {view.importFlow.preview !== null ? (
          <dl class="ui-import-summary">
            <dt>玩法能力</dt>
            <dd>{view.importFlow.preview.engineLabel}</dd>
            <dt>存档名称</dt>
            <dd>{view.importFlow.preview.nameLabel}</dd>
            <dt>文件体积</dt>
            <dd>{view.importFlow.preview.bytesText}</dd>
            <dt>来源分支</dt>
            <dd>{view.importFlow.preview.sourceBranchLabel}</dd>
          </dl>
        ) : null}
      </Dialog>

      <Dialog
        id="menu-remove-dialog"
        open={removalTarget !== null}
        title="移除列表项？"
        description="只删除这个存档在列表中的登记（元数据），不会删除世界本身。世界数据仍留在浏览器存储中。"
        cancelLabel="取消"
        confirmLabel="移除列表项"
        onCancel={() => setRemovalTarget(null)}
        onConfirm={onConfirmRemove}
      />
    </div>
  );
}
