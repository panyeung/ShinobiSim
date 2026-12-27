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
import SavesPage, {
  SAVES_CATALOG_READ_ERROR_CODE,
  SAVES_LABEL_MAX_LENGTH,
  SAVES_SUFFIX,
  classifySavesErrorCode,
  formatSavesTimestamp,
  registerSaveDownloadHandler,
  saveFileNameFor,
  savesDownloadWired,
  savesRemovalOutcome,
  savesView,
  validateSaveLabel,
} from '../../src/ui/pages/saves';

const SCOPE = { engine: 'm9' as const, worldId: 'world_saves_01', branchId: 'main' };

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
    route: { id: 'saves', params: {} },
    session: activeSession('owned'),
    operation: { status: 'idle' },
    notices: [],
    prefs: { schemaVersion: 1, developer: false, motion: 'system', helpSeen: false },
    catalog: [],
    selection: { characterId: null },
    developer: false,
    ...overrides,
  };
}

function entryOf(label: string, overrides: Partial<UiCatalogEntryV1> = {}): UiCatalogEntryV1 {
  return {
    key: `m9/world_${label}/main`,
    engine: 'm9',
    worldId: `world_${label}`,
    branchId: 'main',
    label,
    lastOpenedAt: 1_700_000_000_000,
    lastSavedAt: 1_700_000_000_000,
    uiFormat: 1,
    ...overrides,
  };
}

describe('M10 saves page: label 1..40 validation', () => {
  it('exports a page component and pure helpers', () => {
    expect(typeof SavesPage).toBe('function');
    expect(SAVES_LABEL_MAX_LENGTH).toBe(40);
    expect(SAVES_SUFFIX).toBe('.shinobi-ui.json');
  });

  it('accepts 1..40 trimmed characters and rejects empty or 41+', () => {
    expect(validateSaveLabel('')).not.toBeNull();
    expect(validateSaveLabel('   ')).not.toBeNull();
    expect(validateSaveLabel('a')).toBeNull();
    expect(validateSaveLabel('a'.repeat(40))).toBeNull();
    expect(validateSaveLabel('a'.repeat(41))).not.toBeNull();
    expect(validateSaveLabel('a'.repeat(41))).toContain('41');
    expect(validateSaveLabel(`  ${'a'.repeat(40)}  `)).toBeNull();
  });

  it('disables save/export with a visible reason while the label is invalid', () => {
    const empty = savesView(snapshotOf(), { label: '' });
    expect(empty.saveForm.valid).toBe(false);
    expect(empty.saveForm.error).not.toBeNull();
    expect(empty.saveForm.saveDisabledReason).not.toBeNull();
    expect(empty.saveForm.exportDisabledReason).not.toBeNull();

    const tooLong = savesView(snapshotOf(), { label: 'a'.repeat(41) });
    expect(tooLong.saveForm.valid).toBe(false);
    expect(tooLong.saveForm.saveDisabledReason).toContain('40');
    expect(tooLong.saveForm.exportDisabledReason).toContain('40');

    const ok = savesView(snapshotOf(), { label: '第 3 月备份' });
    expect(ok.saveForm.valid).toBe(true);
    expect(ok.saveForm.error).toBeNull();
    expect(ok.saveForm.saveDisabledReason).toBeNull();
    expect(ok.saveForm.exportDisabledReason).toBeNull();
    expect(ok.saveForm.saveLabel).toBe('保存世界');
  });

  it('keeps the raw label text and counts trimmed characters', () => {
    const raw = `  ${'名'.repeat(40)}  `;
    const view = savesView(snapshotOf(), { label: raw });
    expect(view.saveForm.value).toBe(raw);
    expect(view.saveForm.valid).toBe(true);
  });
});

describe('M10 saves page: three-part quota / corrupt / lock errors', () => {
  function failed(code: string, dataStatus: 'saved' | 'unchanged' | 'unknown' = 'unchanged'): OperationState {
    return {
      status: 'failed',
      code,
      dataStatus,
      message: `操作失败：${code}；未写入、未改变任何数据。`,
      nextStep: '原操作给出的下一步。',
    };
  }

  it('classifies quota errors into what happened / changed-unchanged-unknown / next step', () => {
    const view = savesView(snapshotOf({ operation: failed('QUOTA_EXCEEDED') }), { label: '备份' });
    expect(view.error).not.toBeNull();
    expect(view.error?.kind).toBe('quota');
    expect(view.error?.title).toContain('存储');
    expect(view.error?.what.length).toBeGreaterThan(0);
    expect(view.error?.dataStatus).toContain('未改变');
    expect(view.error?.nextStep).toContain('导出');
    expect(view.error?.code).toBe('QUOTA_EXCEEDED');
    expect(view.error?.detail).toBe('操作失败：QUOTA_EXCEEDED；未写入、未改变任何数据。');
    expect(view.error?.retryLabel).toBe('重试');
  });

  it('classifies corrupt/unsupported archives as corrupt with three-part info', () => {
    for (const code of ['INVALID_JSON', 'LEGACY_ARCHIVE_REJECTED', 'UNKNOWN_VERSION', 'INVALID_BASE64']) {
      const view = savesView(snapshotOf({ operation: failed(code) }));
      expect(view.error?.kind, code).toBe('corrupt');
      expect(view.error?.title).toContain('损坏');
      expect(view.error?.what.length).toBeGreaterThan(0);
      expect(view.error?.dataStatus.length).toBeGreaterThan(0);
      expect(view.error?.nextStep).toContain('.shinobi-ui.json');
    }
    expect(classifySavesErrorCode('LEGACY_ARCHIVE_REJECTED')).toBe('corrupt');
    expect(classifySavesErrorCode('UNSUPPORTED_VERSION')).toBe('corrupt');
    expect(classifySavesErrorCode('CHECKSUM_MISMATCH')).toBe('corrupt');
  });

  it('classifies lock conflicts as lock with three-part info', () => {
    for (const code of ['LOCKED', 'LOCK_UNAVAILABLE']) {
      const view = savesView(snapshotOf({ operation: failed(code) }));
      expect(view.error?.kind, code).toBe('lock');
      expect(view.error?.title).toContain('锁冲突');
      expect(view.error?.what.length).toBeGreaterThan(0);
      expect(view.error?.dataStatus).toContain('只读');
      expect(view.error?.nextStep).toContain('标签页');
    }
    expect(classifySavesErrorCode('LOCKED')).toBe('lock');
    expect(classifySavesErrorCode('SOMETHING_ELSE')).toBe('other');
    expect(classifySavesErrorCode('STORAGE_FULL')).toBe('quota');
  });

  it('never claims a blanket "save unaffected": unknown data status is stated as unknown', () => {
    const view = savesView(snapshotOf({ operation: failed('QUOTA_EXCEEDED', 'unknown') }));
    expect(view.error?.dataStatus).toContain('无法确认');
    expect(view.error?.dataStatus).not.toContain('未变更');
    expect(view.error?.dataStatus).not.toContain('未受影响');
  });

  it('disables writes under a read-only or unsupported lock and explains why', () => {
    const readOnly = savesView(snapshotOf({ session: activeSession('read-only') }), { label: '备份' });
    expect(readOnly.lockNotice).not.toBeNull();
    expect(readOnly.lockNotice).toContain('只读');
    expect(readOnly.saveForm.saveDisabledReason).toContain('只读');
    // Export is a read: a read-only session can still back up by exporting.
    expect(readOnly.saveForm.exportDisabledReason).toBeNull();

    const unsupported = savesView(snapshotOf({ session: activeSession('unsupported') }), { label: '备份' });
    expect(unsupported.lockNotice).toContain('单写者锁');
    expect(unsupported.saveForm.saveDisabledReason).toContain('单写者锁');
    expect(unsupported.saveForm.exportDisabledReason).toBeNull();

    const noSession = savesView(snapshotOf({ session: { kind: 'none' } }), { label: '备份' });
    expect(noSession.hasSession).toBe(false);
    expect(noSession.saveForm.saveDisabledReason).toContain('尚未打开世界');
    expect(noSession.saveForm.saveDisabledReason).toContain('创建');
    expect(noSession.saveForm.exportDisabledReason).toContain('尚未打开世界');
    expect(noSession.saveForm.exportDisabledReason).toContain('导入世界');
  });
});

describe('M10 saves page: no world deletion, sorting, current badge and timestamps', () => {
  it('offers no delete-world action (stage 1 has no unified delete API)', () => {
    const view = savesView(snapshotOf({ catalog: [entryOf('甲')] }), { label: '备份' });
    expect(view.canDeleteWorld).toBe(false);
    expect(view.deleteWorldLabel).toBeNull();
    expect(view.storageRisk.items.join(' ')).toContain('不提供删除世界');
  });

  it('sorts the registered saves by lastOpenedAt descending and shows saved/opened times', () => {
    const a = entryOf('甲', { lastOpenedAt: 1_700_000_010_000, lastSavedAt: 1_700_000_005_000 });
    const b = entryOf('乙', { lastOpenedAt: 1_700_000_030_000, lastSavedAt: 1_700_000_030_000 });
    const c = entryOf('丙', { lastOpenedAt: 1_700_000_020_000, lastSavedAt: 0 });
    const view = savesView(snapshotOf({ catalog: [a, b, c] }), { label: '备份' });
    expect(view.catalog.map((item) => item.label)).toEqual(['乙', '丙', '甲']);
    const first = view.catalog[0]!;
    expect(first.savedText).toMatch(/^保存于 \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    expect(first.openedText).toMatch(/^上次打开 \d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
    const third = view.catalog.find((item) => item.label === '丙');
    expect(third?.savedText).toBe('保存于 时间未知');
    expect(formatSavesTimestamp(0)).toBe('时间未知');
    expect(formatSavesTimestamp(1_700_000_000_000)).toMatch(/^\d{4}-\d{2}-\d{2} \d{2}:\d{2}$/);
  });

  it('marks the world of the current session and disables re-opening it', () => {
    const current = entryOf('当前', { key: `m9/${SCOPE.worldId}/${SCOPE.branchId}`, worldId: SCOPE.worldId, branchId: SCOPE.branchId, lastOpenedAt: 1_700_000_040_000 });
    const other = entryOf('其它', { lastOpenedAt: 1_700_000_050_000 });
    const view = savesView(snapshotOf({ catalog: [current, other] }), { label: '备份' });
    const currentView = view.catalog.find((item) => item.label === '当前');
    const otherView = view.catalog.find((item) => item.label === '其它');
    expect(currentView?.isCurrent).toBe(true);
    expect(currentView?.currentBadge).toBe('当前世界');
    expect(currentView?.openDisabledReason).toContain('已经打开了这个世界');
    expect(otherView?.isCurrent).toBe(false);
    expect(otherView?.currentBadge).toBeNull();
    expect(otherView?.openDisabledReason).toBeNull();
    expect(view.sessionSummary).toBe('第 3 月 · 修订 7');
  });

  it('shows no raw IDs on save cards (G6)', () => {
    const entry = entryOf('可见档', { worldId: 'world_secret_77', branchId: 'branch_secret_77' });
    const view = savesView(snapshotOf({ catalog: [entry] }), { label: '备份' });
    const item = view.catalog[0]!;
    const display = [item.label, item.engineLabel, item.savedText, item.openedText, item.currentBadge ?? '', item.openLabel].join('|');
    expect(display).not.toContain('world_secret_77');
    expect(display).not.toContain('branch_secret_77');
  });
});

describe('M10 saves page: catalog read failure vs empty guide, import and export text', () => {
  it('uses the action-level CATALOG_READ_FAILED code and ignores other catalog notices', () => {
    expect(SAVES_CATALOG_READ_ERROR_CODE).toBe('CATALOG_READ_FAILED');
    const otherNotice = {
      kind: 'error' as const,
      message: '移除列表登记失败：存储不可用；未写入、未改变任何数据。',
      persistent: true,
      code: 'CATALOG_UNAVAILABLE',
    };
    const unrelated = savesView(snapshotOf({ notices: [otherNotice] }), { label: '备份' });
    expect(unrelated.catalogReadError).toBeNull();
    expect(unrelated.emptyGuide).not.toBeNull();

    const readNotice = {
      kind: 'error' as const,
      message: '读取存档列表失败：读取失败。',
      persistent: true,
      code: SAVES_CATALOG_READ_ERROR_CODE,
    };
    const read = savesView(snapshotOf({ notices: [otherNotice, readNotice] }), { label: '备份' });
    expect(read.catalogReadError?.code).toBe('CATALOG_READ_FAILED');
    expect(read.catalogReadError?.message).toContain('读取存档列表失败');
    expect(read.emptyGuide).toBeNull();
  });

  it('never shows the empty guide when the catalog read failed (G2 keeps old projection)', () => {
    const notice = {
      kind: 'error' as const,
      message: '读取存档列表失败：IndexedDB 不可用；未写入、未改变任何数据。',
      persistent: true,
      code: SAVES_CATALOG_READ_ERROR_CODE,
    };
    const emptyFailure = savesView(snapshotOf({ notices: [notice] }));
    expect(emptyFailure.catalogReadError).not.toBeNull();
    expect(emptyFailure.emptyGuide).toBeNull();
    expect(emptyFailure.catalogReadError?.staleLabel).toBeNull();

    const withProjection = savesView(snapshotOf({ catalog: [entryOf('旧档')], notices: [notice] }));
    expect(withProjection.catalog).toHaveLength(1);
    expect(withProjection.catalogReadError?.staleLabel).toContain('上次读取');
    expect(withProjection.emptyGuide).toBeNull();

    const emptyClean = savesView(snapshotOf());
    expect(emptyClean.emptyGuide).not.toBeNull();
    expect(emptyClean.emptyGuide?.actionHash).toBe('#/new');
    expect(emptyClean.catalogReadError).toBeNull();
  });

  it('shows import preview details and keeps the session until confirmation', () => {
    const snapshot = snapshotOf();
    const view = savesView(snapshot, {
      label: '备份',
      importPreview: { engine: 'm9', label: '导入世界', sourceBranchLabel: '主线', bytes: 4096 },
      importFileName: '导入世界.shinobi-ui.json',
      hasImportText: true,
    });
    expect(view.importFlow.sessionReplacement).toBe('confirm-required');
    expect(view.importFlow.sessionReplacedBeforeConfirm).toBe(false);
    expect(view.importFlow.preview?.engineLabel).toBe('标准与传承');
    expect(view.importFlow.preview?.nameLabel).toBe('导入世界');
    expect(view.importFlow.preview?.bytesText).toContain('4096 字节');
    expect(view.importFlow.preview?.sourceBranchLabel).toBe('主线');
    expect(view.importFlow.preview?.confirmRequired).toBe(true);
    expect(view.importFlow.preflightDisabledReason).toBeNull();
    expect(snapshot.session.kind).toBe('m9');
  });

  it('hands export text to the injected download handler and reports text-only status without one', () => {
    const label = '第 3 月备份';
    const fileName = saveFileNameFor(label);
    expect(fileName).toBe('第 3 月备份.shinobi-ui.json');
    expect(saveFileNameFor('a/b:c*?.shinobi-ui.json'.slice(0, 5))).not.toContain('/');

    const withoutHandler = savesView(snapshotOf(), { label, exportedChars: 1234, downloadWired: false });
    expect(withoutHandler.saveForm.exportStatusText).toContain('1234 字符');
    expect(withoutHandler.saveForm.exportStatusText).toContain('尚未接入浏览器下载');
    expect(withoutHandler.saveForm.exportStatusText).not.toContain('已交给浏览器下载');

    const withHandler = savesView(snapshotOf(), { label, exportedChars: 1234, downloadWired: true });
    expect(withHandler.saveForm.exportStatusText).toContain('已交给浏览器下载');
    expect(withHandler.saveForm.exportStatusText).toContain(fileName);

    const seen: { fileName: string; text: string }[] = [];
    registerSaveDownloadHandler((name, text) => seen.push({ fileName: name, text }));
    expect(savesDownloadWired()).toBe(true);
    registerSaveDownloadHandler(null);
    expect(savesDownloadWired()).toBe(false);
    expect(seen).toEqual([]);
  });
});

describe('M10 saves page: load failure keeps the entry with a typed removal (metadata only)', () => {
  const failedLoad: OperationState = {
    status: 'failed',
    code: 'NOT_FOUND',
    dataStatus: 'unchanged',
    message: '打开世界失败：存档记录缺失；未写入、未改变任何数据。',
    nextStep: '未发生持久变更；修正后重试即可。',
  };

  it('keeps the failed entry and offers metadata-only removal', () => {
    const broken = entryOf('损坏档', { key: 'm9/world_broken/main', worldId: 'world_broken', lastOpenedAt: 1_700_000_010_000 });
    const healthy = entryOf('正常档', { key: 'm9/world_ok/main', worldId: 'world_ok', lastOpenedAt: 1_700_000_020_000 });
    const view = savesView(snapshotOf({ catalog: [broken, healthy], operation: failedLoad }), {
      label: '备份',
      attemptedKey: broken.key,
    });
    const brokenView = view.catalog.find((item) => item.key === broken.key);
    const healthyView = view.catalog.find((item) => item.key === healthy.key);
    expect(brokenView?.loadFailed).toBe(true);
    expect(brokenView?.failureMessage).toBe(failedLoad.message);
    expect(brokenView?.failureNextStep).toBe(failedLoad.nextStep);
    expect(brokenView?.failureCode).toBe('NOT_FOUND');
    expect(brokenView?.canRemove).toBe(true);
    expect(brokenView?.removeLabel).toBe('移除列表项');
    expect(brokenView?.removeWarning).toContain('不会删除世界');
    expect(brokenView?.removeDisabledReason).toBeNull();
    expect(brokenView?.removePending).toBe(false);
    expect(healthyView?.loadFailed).toBe(false);
    expect(healthyView?.canRemove).toBe(false);
    expect(healthyView?.removeLabel).toBeNull();
    expect(view.canDeleteWorld).toBe(false);
    expect(view.deleteWorldLabel).toBeNull();
  });

  it('keeps the entry and explains pending/failed removal (never claims success)', () => {
    const broken = entryOf('损坏档', { key: 'm9/world_broken/main', worldId: 'world_broken' });
    const pending = savesView(snapshotOf({ catalog: [broken], operation: failedLoad }), {
      label: '备份',
      attemptedKey: broken.key,
      removingKey: broken.key,
    });
    expect(pending.catalog).toHaveLength(1);
    expect(pending.catalog[0]?.removePending).toBe(true);
    expect(pending.catalog[0]?.removeDisabledReason).toContain('正在移除列表项');

    const failure = {
      key: broken.key,
      code: 'CATALOG_UNAVAILABLE',
      message: '移除列表登记失败：存储不可用；未写入、未改变任何数据。',
      dataStatus: 'unchanged' as const,
      nextStep: '请重新读取存档列表核验；不会删除世界。',
    };
    const failed = savesView(snapshotOf({ catalog: [broken], operation: failedLoad }), {
      label: '备份',
      attemptedKey: broken.key,
      removalFailure: failure,
    });
    const item = failed.catalog[0]!;
    expect(failed.catalog).toHaveLength(1);
    expect(item.removeFailed).toBe(true);
    expect(item.removeFailureTitle).toBe('移除列表项失败');
    expect(item.removeFailureMessage).toBe(failure.message);
    expect(item.removeFailureDataStatus).toBe('数据未改变：本次操作没有写入，现有世界与存档保持不变。');
    expect(item.removeFailureNextStep).toBe(failure.nextStep);
    expect(item.removeFailureCode).toBe('CATALOG_UNAVAILABLE');
    expect(item.canRemove).toBe(true);
    expect(item.removeDisabledReason).toBeNull();
  });

  it('maps removeCatalogEntry results: only ok:true means removed; failures carry the three parts (fast-check)', () => {
    const codes = fc.constantFrom('CATALOG_UNAVAILABLE', 'INVALID_INPUT', 'SESSION_BUSY', 'UI_UNEXPECTED', 'STALE_RESPONSE', 'LOCKED');
    const statuses = fc.constantFrom('saved' as const, 'unchanged' as const, 'unknown' as const);
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 24 }),
        codes,
        statuses,
        fc.boolean(),
        fc.string(),
        fc.string(),
        (key, code, dataStatus, ok, message, nextStep) => {
          const result = ok
            ? { ok: true as const, value: undefined }
            : { ok: false as const, code, dataStatus, message, nextStep };
          const outcome = savesRemovalOutcome(key, result);
          expect(outcome.ok).toBe(ok);
          if (ok) {
            expect('failure' in outcome).toBe(false);
          } else {
            if (outcome.ok) throw new Error('a failed removal must never map to ok:true');
            expect(outcome.failure).toEqual({ key, code, dataStatus, message, nextStep });
            expect(outcome.failure.key).toBe(key);
          }
        },
      ),
      { seed: 20261226, numRuns: 120 },
    );
  });
});

describe('M10 saves page: property checks across generated inputs (fast-check)', () => {
  it('validates labels iff trimmed length is 1..40 (fast-check)', () => {
    fc.assert(
      fc.property(fc.string(), (label) => {
        const trimmed = label.trim();
        const valid = trimmed.length >= 1 && trimmed.length <= SAVES_LABEL_MAX_LENGTH;
        expect(validateSaveLabel(label) === null).toBe(valid);
        const view = savesView(snapshotOf(), { label });
        expect(view.saveForm.valid).toBe(valid);
        if (valid) {
          expect(view.saveForm.saveDisabledReason).toBeNull();
        } else {
          expect((view.saveForm.saveDisabledReason ?? '').length).toBeGreaterThan(0);
        }
      }),
      { seed: 20261226, numRuns: 120 },
    );
  });

  it('classifies arbitrary error codes into one of the four error kinds without throwing (fast-check)', () => {
    fc.assert(
      fc.property(fc.string(), (code) => {
        const kind = classifySavesErrorCode(code);
        expect(['quota', 'corrupt', 'lock', 'other']).toContain(kind);
        const view = savesView(snapshotOf({
          operation: { status: 'failed', code, dataStatus: 'unchanged', message: '失败', nextStep: '重试' },
        }));
        expect(view.error?.kind).toBe(kind);
        expect((view.error?.what ?? '').length).toBeGreaterThan(0);
        expect((view.error?.dataStatus ?? '').length).toBeGreaterThan(0);
        expect((view.error?.nextStep ?? '').length).toBeGreaterThan(0);
      }),
      { seed: 20261226, numRuns: 80 },
    );
  });

  it('sorts arbitrary catalogs by lastOpenedAt descending with a stable key tie-break (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            label: fc.string(),
            opened: fc.integer({ min: 0, max: 4_000_000_000_000 }),
          }),
          { maxLength: 6 },
        ),
        (rows) => {
          const catalog: UiCatalogEntryV1[] = rows.map((row, index) => ({
            key: `m9/world_${index}/main`,
            engine: 'm9',
            worldId: `world_${index}`,
            branchId: 'main',
            label: row.label,
            lastOpenedAt: row.opened,
            lastSavedAt: row.opened,
            uiFormat: 1,
          }));
          const view = savesView(snapshotOf({ catalog }), { label: '备份' });
          expect(view.catalog).toHaveLength(catalog.length);
          for (let index = 1; index < view.catalog.length; index += 1) {
            const previous = catalog.find((entry) => entry.key === view.catalog[index - 1]!.key)!;
            const current = catalog.find((entry) => entry.key === view.catalog[index]!.key)!;
            expect(previous.lastOpenedAt).toBeGreaterThanOrEqual(current.lastOpenedAt);
            if (previous.lastOpenedAt === current.lastOpenedAt) {
              expect(previous.key < current.key).toBe(true);
            }
          }
        },
      ),
      { seed: 20261226, numRuns: 80 },
    );
  });
});
