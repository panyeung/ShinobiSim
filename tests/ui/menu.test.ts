import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type {
  DashboardDto,
  LockState,
  OperationState,
  UiCatalogEntryV1,
  UiSession,
  UiSnapshot,
} from '../../src/ui/model';
import MenuPage, {
  MENU_CATALOG_READ_ERROR_CODE,
  MENU_FOCUS_ORDER,
  MENU_SETTINGS_HASH,
  formatMenuTimestamp,
  menuView,
  sortCatalogEntries,
} from '../../src/ui/pages/menu';

const SCOPE = { engine: 'm9' as const, worldId: 'world_visible_name_01', branchId: 'branch_main_01' };

function dash(): DashboardDto {
  return {
    scope: SCOPE,
    revision: 7,
    month: 3,
    controlledCharacterId: null,
    controlledCharacter: null,
    controlledActivityLabel: null,
    population: { livingCharacters: 2, totalCharacters: 2, settlementPopulation: 0 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
  };
}

function activeSession(lock: LockState = 'owned'): UiSession {
  return {
    kind: 'm9',
    epoch: 1,
    scope: SCOPE,
    capabilities: ['standard-legacy'],
    revision: 7,
    dashboard: dash(),
    lock,
  };
}

function snapshotOf(overrides: Partial<UiSnapshot> = {}): UiSnapshot {
  return {
    route: { id: 'menu', params: {} },
    session: { kind: 'none' },
    operation: { status: 'idle' },
    notices: [],
    prefs: { schemaVersion: 1, developer: false, motion: 'system', helpSeen: false },
    catalog: [],
    selection: { characterId: null },
    developer: false,
    ...overrides,
  };
}

let worldSeq = 0;

function entryOf(label: string, overrides: Partial<UiCatalogEntryV1> = {}): UiCatalogEntryV1 {
  worldSeq += 1;
  const worldId = `world_hidden_${worldSeq}`;
  return {
    key: `m9/${worldId}/branch_main_01`,
    engine: 'm9',
    worldId,
    branchId: 'branch_main_01',
    label,
    lastOpenedAt: 1_700_000_000_000 + worldSeq * 1_000,
    lastSavedAt: 1_700_000_000_000 + worldSeq * 1_000,
    uiFormat: 1,
    ...overrides,
  };
}

function readErrorNotice(): UiSnapshot['notices'][number] {
  return {
    kind: 'error',
    message: '读取存档列表失败：IndexedDB 不可用；未写入、未改变任何数据。',
    persistent: true,
    code: MENU_CATALOG_READ_ERROR_CODE,
  };
}

describe('M10 menu page: empty state vs read failure', () => {
  it('exports a page component and a pure view-model callable with only the snapshot', () => {
    expect(typeof MenuPage).toBe('function');
    const view = menuView(snapshotOf());
    expect(view.items).toEqual([]);
    expect(view.empty).not.toBeNull();
    expect(view.readError).toBeNull();
  });

  it('treats "no saves" as an empty state that points to creating a world (not an error)', () => {
    const view = menuView(snapshotOf());
    expect(view.empty).toEqual({
      title: '还没有已登记的存档',
      description: expect.any(String),
      actionLabel: '新建世界',
      actionHash: '#/new',
    });
    expect(view.empty?.description).toContain('旧版存档不会出现在这里');
    expect(view.continueDisabledReason).not.toBeNull();
    expect(view.continueDisabledReason).toContain('还没有已登记的存档');
    expect(view.readError).toBeNull();
  });

  it('never renders a read failure as "no saves": G2 keeps three-part info + retry', () => {
    const withFailure = menuView(snapshotOf({ notices: [readErrorNotice()] }));
    expect(withFailure.readError).not.toBeNull();
    expect(withFailure.empty).toBeNull();
    expect(withFailure.readError?.title).toBe('读取存档列表失败');
    expect(withFailure.readError?.message).toBe('读取存档列表失败：IndexedDB 不可用；未写入、未改变任何数据。');
    expect(withFailure.readError?.dataStatus).toContain('不代表「没有存档」');
    expect(withFailure.readError?.nextStep.length).toBeGreaterThan(0);
    expect(withFailure.readError?.code).toBe(MENU_CATALOG_READ_ERROR_CODE);
    expect(withFailure.readError?.retryLabel.length).toBeGreaterThan(0);
    expect(withFailure.readError?.stale).toBe(false);
  });

  it('keeps the old projection (previous read) visible and marked stale during a read failure', () => {
    const first = entryOf('旧档一', { lastOpenedAt: 1_700_000_010_000 });
    const second = entryOf('旧档二', { lastOpenedAt: 1_700_000_020_000 });
    const view = menuView(snapshotOf({ catalog: [first, second], notices: [readErrorNotice()] }));
    expect(view.items).toHaveLength(2);
    expect(view.empty).toBeNull();
    expect(view.readError).not.toBeNull();
    expect(view.stale).toBe(true);
    expect(view.readError?.stale).toBe(true);
    expect(view.readError?.staleLabel).toContain('上次读取');
    expect(view.items.map((item) => item.label)).toEqual(['旧档二', '旧档一']);
  });
});

describe('M10 menu page: load failure keeps the entry, reason and removal', () => {
  const failedLoad: OperationState = {
    status: 'failed',
    code: 'NOT_FOUND',
    dataStatus: 'unchanged',
    message: '打开世界失败：存档记录缺失；未写入、未改变任何数据。',
    nextStep: '未发生持久变更；修正后重试即可。',
  };

  it('keeps the failed entry in the list with its reason and offers removal when supported', () => {
    const broken = entryOf('损坏的存档', { lastOpenedAt: 1_700_000_030_000 });
    const healthy = entryOf('正常存档', { lastOpenedAt: 1_700_000_040_000 });
    const view = menuView(
      snapshotOf({ catalog: [broken, healthy], operation: failedLoad }),
      { attemptedKey: broken.key, removalSupported: true },
    );
    expect(view.items).toHaveLength(2);
    const brokenView = view.items.find((item) => item.key === broken.key);
    const healthyView = view.items.find((item) => item.key === healthy.key);
    expect(brokenView?.loadFailed).toBe(true);
    expect(brokenView?.failureMessage).toBe(failedLoad.message);
    expect(brokenView?.failureDataStatus).toContain('未改变');
    expect(brokenView?.failureNextStep).toBe(failedLoad.nextStep);
    expect(brokenView?.failureCode).toBe('NOT_FOUND');
    expect(brokenView?.canRemove).toBe(true);
    expect(brokenView?.removeLabel).toBe('移除列表项');
    expect(brokenView?.removeDisabledReason).toBeNull();
    expect(brokenView?.removeWarning).toContain('不会删除世界');
    expect(healthyView?.loadFailed).toBe(false);
    expect(healthyView?.canRemove).toBe(false);
    expect(healthyView?.failureMessage).toBeNull();
  });

  it('reports the missing removal action honestly instead of a dead enabled control', () => {
    const broken = entryOf('损坏的存档');
    const view = menuView(snapshotOf({ catalog: [broken], operation: failedLoad }), { attemptedKey: broken.key });
    const item = view.items[0]!;
    expect(item.loadFailed).toBe(true);
    expect(item.canRemove).toBe(false);
    expect(item.removeDisabledReason).not.toBeNull();
    expect(item.removeDisabledReason).toContain('移除列表项');
  });

  it('does not attribute a failure to entries that were not attempted', () => {
    const target = entryOf('目标存档');
    const other = entryOf('其它存档');
    const view = menuView(snapshotOf({ catalog: [target, other], operation: failedLoad }), {
      attemptedKey: other.key,
      removalSupported: true,
    });
    const targetView = view.items.find((item) => item.key === target.key);
    expect(targetView?.loadFailed).toBe(false);
    expect(targetView?.canRemove).toBe(false);
  });
});

describe('M10 menu page: continue disabled reasons and focus order', () => {
  it('lists every continue disabled reason: no entries, lock conflict, unsupported engine, pending', () => {
    expect(menuView(snapshotOf()).continueDisabledReason).toContain('还没有已登记的存档');

    const catalog = [entryOf('第一档', { lastOpenedAt: 1_700_000_050_000 })];
    const readOnly = menuView(snapshotOf({ catalog, session: activeSession('read-only') }));
    expect(readOnly.continueDisabledReason).not.toBeNull();
    expect(readOnly.continueDisabledReason).toContain('只读');
    expect(readOnly.items[0]?.openDisabledReason).toBe(readOnly.continueDisabledReason);

    const unsupportedLock = menuView(snapshotOf({ catalog, session: activeSession('unsupported') }));
    expect(unsupportedLock.continueDisabledReason).toContain('单写者锁');

    const unsupportedEngine = menuView(snapshotOf({
      catalog: [entryOf('未来存档', { engine: 'm5', lastOpenedAt: 1_700_000_060_000 })],
    }));
    expect(unsupportedEngine.continueDisabledReason).toContain('标准与传承');

    const running: OperationState = {
      status: 'running',
      id: 'ui-op-2',
      label: '打开世界',
      cancelSupported: false,
    };
    const pending = menuView(snapshotOf({ catalog, operation: running }));
    expect(pending.pending).toBe(true);
    expect(pending.pendingText).toContain('正在打开世界');
    expect(pending.continueDisabledReason).toContain('正在打开世界');
  });

  it('targets the most recently opened entry and sorts descending by lastOpenedAt', () => {
    const older = entryOf('较早', { lastOpenedAt: 1_700_000_001_000 });
    const newest = entryOf('最新', { lastOpenedAt: 1_700_000_009_000 });
    const middle = entryOf('中间', { lastOpenedAt: 1_700_000_005_000 });
    const view = menuView(snapshotOf({ catalog: [older, newest, middle] }));
    expect(view.items.map((item) => item.label)).toEqual(['最新', '中间', '较早']);
    expect(view.latest).toEqual({ index: 0, label: '最新' });
    expect(view.continueLabel).toContain('最新');
    expect(view.continueDisabledReason).toBeNull();
    expect(sortCatalogEntries([older, newest, middle]).map((item) => item.label)).toEqual(['最新', '中间', '较早']);
  });

  it('keeps focus order main operations → list → settings (G4 order)', () => {
    const view = menuView(snapshotOf());
    expect(view.focusOrder).toEqual(MENU_FOCUS_ORDER);
    const order = [...view.focusOrder];
    expect(order.indexOf('menu-catalog-list')).toBeGreaterThan(order.indexOf('menu-new'));
    expect(order.indexOf('menu-catalog-list')).toBeGreaterThan(order.indexOf('menu-continue'));
    expect(order.indexOf('menu-catalog-list')).toBeGreaterThan(order.indexOf('menu-import'));
    expect(order[order.length - 1]).toBe('menu-settings');
    expect(view.links.newWorld).toBe('#/new');
    expect(view.links.settings).toBe(MENU_SETTINGS_HASH);
    expect(view.cover.title.length).toBeGreaterThan(0);
    expect(view.focusOrderNote).toContain('主要操作');
  });

  it('never exposes worldId or branchId in rendered display fields (G6)', () => {
    const entry = entryOf('可见档名', { worldId: 'world_secret_id_42', branchId: 'branch_secret_42' });
    const view = menuView(snapshotOf({ catalog: [entry] }));
    const item = view.items[0]!;
    const display = [item.label, item.engineLabel, item.lastSavedText, item.lastOpenedText, item.openLabel].join('|');
    expect(display).not.toContain('world_secret_id_42');
    expect(display).not.toContain('branch_secret_42');
    expect(item.label).toBe('可见档名');
    expect(item.lastSavedText.startsWith('保存于 ')).toBe(true);
    expect(item.lastOpenedText.startsWith('上次打开 ')).toBe(true);
    expect(item.lastSavedText).toMatch(/\d{4}-\d{2}-\d{2} \d{2}:\d{2}/);
  });

  it('formats timestamps and treats invalid/zero timestamps as 时间未知', () => {
    expect(formatMenuTimestamp(0)).toBe('时间未知');
    expect(formatMenuTimestamp(Number.NaN)).toBe('时间未知');
    expect(formatMenuTimestamp(-5)).toBe('时间未知');
    expect(formatMenuTimestamp(1_700_000_000_000)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });
});

describe('M10 menu page: import preflight never replaces the session before confirmation', () => {
  it('shows engine/name/bytes/source branch and keeps the session until confirm', () => {
    const catalog = [entryOf('现有档', { lastOpenedAt: 1_700_000_070_000 })];
    const snapshot = snapshotOf({ catalog, session: activeSession('owned') });
    const view = menuView(snapshot, {
      importPreview: { engine: 'm9', label: '导入的世界', sourceBranchLabel: '主线', bytes: 2048 },
      importFileName: '导入的世界.shinobi-ui.json',
      hasImportText: true,
    });
    expect(view.importFlow.sessionReplacement).toBe('confirm-required');
    expect(view.importFlow.sessionReplacedBeforeConfirm).toBe(false);
    expect(view.importFlow.preview).not.toBeNull();
    expect(view.importFlow.preview?.engineLabel).toBe('标准与传承');
    expect(view.importFlow.preview?.nameLabel).toBe('导入的世界');
    expect(view.importFlow.preview?.bytesText).toContain('2048 字节');
    expect(view.importFlow.preview?.sourceBranchLabel).toBe('主线');
    expect(view.importFlow.preview?.confirmRequired).toBe(true);
    expect(view.importFlow.preview?.note).toContain('确认前不会替换当前会话');
    expect(view.importFlow.preview?.confirmLabel).toBe('确认导入并打开');
    expect(view.importFlow.preview?.confirmDisabledReason).toBeNull();
    expect(view.importFlow.fileName).toBe('导入的世界.shinobi-ui.json');
    // The pure view-model never mutates the snapshot: the current session stays active.
    expect(snapshot.session.kind).toBe('m9');
    expect(snapshot.catalog).toHaveLength(1);
  });

  it('disables preflight until a file text is available and shows no preview panel before preflight', () => {
    const view = menuView(snapshotOf());
    expect(view.importFlow.preview).toBeNull();
    expect(view.importFlow.sessionReplacement).toBe('none');
    expect(view.importFlow.preflightDisabledReason).toContain('请先选择');
    expect(view.importFlow.hasFileText).toBe(false);
    const ready = menuView(snapshotOf(), { hasImportText: true });
    expect(ready.importFlow.preflightDisabledReason).toBeNull();
    expect(ready.importFlow.preview).toBeNull();
  });

  it('shows a local file input error and keeps the chosen file name (G2 input retained)', () => {
    const view = menuView(snapshotOf(), {
      importFileName: '巨大存档.shinobi-ui.json',
      importInputError: '所选文件超过 24 MiB 上限',
    });
    expect(view.importFlow.inputError).toContain('24 MiB');
    expect(view.importFlow.fileName).toBe('巨大存档.shinobi-ui.json');
  });
});

describe('M10 menu page: property checks across generated catalogs (fast-check)', () => {
  it('keeps sorting/index/continue-reason invariants for arbitrary catalogs', () => {
    const observed = { value: false };
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            label: fc.string(),
            opened: fc.integer({ min: 0, max: 4_000_000_000_000 }),
            saved: fc.integer({ min: 0, max: 4_000_000_000_000 }),
          }),
          { maxLength: 6 },
        ),
        fc.option(fc.string(), { nil: null }),
        fc.boolean(),
        (rows, attemptedKey, removalSupported) => {
          const catalog: UiCatalogEntryV1[] = rows.map((row, index) => ({
            key: `m9/world_${index}/branch_${index}`,
            engine: 'm9',
            worldId: `world_${index}`,
            branchId: `branch_${index}`,
            label: row.label,
            lastOpenedAt: row.opened,
            lastSavedAt: row.saved,
            uiFormat: 1,
          }));
          const matchedAttempt = attemptedKey === null
            ? null
            : `m9/world_${(attemptedKey.length || 0) % Math.max(rows.length, 1)}/branch_${(attemptedKey.length || 0) % Math.max(rows.length, 1)}`;
          const failed: OperationState = {
            status: 'failed',
            code: 'NOT_FOUND',
            dataStatus: 'unchanged',
            message: '打开世界失败',
            nextStep: '重试',
          };
          const view = menuView(snapshotOf({ catalog, operation: failed }), {
            attemptedKey: matchedAttempt,
            removalSupported,
          });
          expect(view.items).toHaveLength(rows.length);
          for (let index = 0; index < view.items.length; index += 1) {
            const item = view.items[index]!;
            expect(item.index).toBe(index);
            if (index > 0) {
              const previousItem = view.items[index - 1]!;
              const previous = catalog.find((entry) => entry.key === previousItem.key)!;
              const current = catalog.find((entry) => entry.key === item.key)!;
              expect(previous.lastOpenedAt).toBeGreaterThanOrEqual(current.lastOpenedAt);
              if (previous.lastOpenedAt === current.lastOpenedAt) {
                expect(previousItem.key < item.key).toBe(true);
              }
            }
            const savedStamp = item.lastSavedText.replace('保存于 ', '');
            expect(savedStamp === '时间未知' || /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/.test(savedStamp)).toBe(true);
            const loadFailed = matchedAttempt === item.key;
            expect(item.loadFailed).toBe(loadFailed);
            expect(item.canRemove).toBe(loadFailed && removalSupported);
            if (loadFailed && removalSupported) expect(item.removeDisabledReason).toBeNull();
            if (loadFailed && !removalSupported) expect(item.removeDisabledReason).not.toBeNull();
            observed.value = true;
          }
          if (rows.length === 0) {
            expect(view.empty).not.toBeNull();
            expect(view.readError).toBeNull();
            expect(view.continueDisabledReason).toContain('还没有已登记的存档');
          } else {
            expect(view.empty).toBeNull();
            expect(view.latest).toEqual({ index: 0, label: view.items[0]!.label });
          }
        },
      ),
      { seed: 20261226, numRuns: 80 },
    );
    expect(observed.value).toBe(true);
  });
});
