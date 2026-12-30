import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { ImportPreview } from '../../src/ui/adapters/port';
import { serializeUiSaveEnvelope } from '../../src/ui/adapters/portable';
import { quickImportPreview } from '../../src/ui/pages/saves';
import type {
  DashboardDto,
  OperationState,
  PersonSummaryDto,
  SessionScope,
  UiSession,
  UiSnapshot,
} from '../../src/ui/model';
import SharePage, {
  SHARE_EXPORT_CONTROL,
  SHARE_FILE_ONLY_NOTE,
  SHARE_IMPORT_CONFIRM_DIALOG_ID,
  SHARE_IMPORT_CONTROL,
  SHARE_MODS_HREF,
  SHARE_MOD_DEPENDENCY_NOTE,
  runShareConfirm,
  runShareExport,
  runSharePreflight,
  shareView,
  type ShareActionPort,
} from '../../src/ui/pages/share';

type ActiveSession = Exclude<UiSession, { readonly kind: 'none' }>;

const M9_SCOPE: SessionScope = { engine: 'm9', worldId: 'world_m9', branchId: 'main' };
const M6_SCOPE: SessionScope = { engine: 'm6', worldId: 'world_m6', branchId: 'main' };

const CONTROLLED: PersonSummaryDto = {
  characterId: 'character_000001',
  name: '沈青',
  ageMonths: 240,
  lifeStatus: 'living',
  locationId: 'shinobi-m1:location-hidden-leaf',
  locationName: '隐叶村',
  professionId: 'shinobi-m5:profession-1',
  professionLabel: '剑客',
  health: { vitality: 700, energy: 500, injuryCount: 0, captive: false },
};

function dashboardOf(scope: SessionScope, overrides: Partial<DashboardDto> = {}): DashboardDto {
  return {
    scope,
    revision: 3,
    month: 4,
    controlledCharacterId: CONTROLLED.characterId,
    controlledCharacter: CONTROLLED,
    controlledActivityLabel: null,
    population: { livingCharacters: 10, totalCharacters: 12, settlementPopulation: 800 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
    ...overrides,
  };
}

function sessionOf(overrides: Partial<ActiveSession> = {}): ActiveSession {
  return {
    kind: 'm9',
    epoch: 1,
    scope: M9_SCOPE,
    capabilities: ['standard-legacy'],
    revision: 3,
    dashboard: dashboardOf(M9_SCOPE),
    lock: 'owned',
    ...overrides,
  };
}

function m6Session(): ActiveSession {
  return sessionOf({
    kind: 'm6',
    scope: M6_SCOPE,
    capabilities: ['career-combat', 'civilization'],
    dashboard: dashboardOf(M6_SCOPE),
  });
}

function snapshotOf(overrides: Partial<UiSnapshot> = {}): UiSnapshot {
  return {
    route: { id: 'share', params: {} },
    session: sessionOf(),
    operation: { status: 'idle' },
    notices: [],
    prefs: { schemaVersion: 1, developer: false, motion: 'system', helpSeen: false },
    catalog: [],
    selection: { characterId: null },
    developer: false,
    ...overrides,
  };
}

function envelopeText(engine: 'm6' | 'm9', label = '分享世界'): string {
  return serializeUiSaveEnvelope({
    engine,
    label,
    sourceBranchLabel: '主线',
    payloadBytes: new Uint8Array([1, 2, 3, 4]),
  });
}

function fakePort(options: {
  readonly exportText?: string | null;
  readonly preflight?: ImportPreview | null;
  readonly events?: string[];
} = {}): ShareActionPort & { readonly calls: { kind: string; arg: string }[] } {
  const calls: { kind: string; arg: string }[] = [];
  return {
    calls,
    async exportSave(label: string) {
      calls.push({ kind: 'exportSave', arg: label });
      options.events?.push(`exportSave:${label}`);
      return options.exportText ?? null;
    },
    async preflightImport(jsonText: string) {
      calls.push({ kind: 'preflightImport', arg: jsonText });
      options.events?.push('preflightImport');
      return options.preflight ?? null;
    },
    async confirmImport(jsonText: string) {
      calls.push({ kind: 'confirmImport', arg: jsonText });
      options.events?.push('confirmImport');
    },
  };
}

describe('M11 share page: module boundaries and file-only contract', () => {
  it('default-exports a page component that only imports UI-layer modules and reuses saves helpers', () => {
    expect(typeof SharePage).toBe('function');
    const source = readFileSync(new URL('../../src/ui/pages/share.tsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from ['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/import\(['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/from ['"]three['"]/);
    expect(source).toContain('data-m11-control');
    expect(source).not.toContain('style.css');
    // Reuses the saves page helpers/actions instead of re-implementing archive parsing/serialization.
    expect(source).toContain("from './saves'");
    expect(source).not.toMatch(/parseUiSaveEnvelope|serializeUiSaveEnvelope/);
    expect(source).not.toMatch(/saveWorld|exportWorld|preflightImport\s*:\s*port|importWorld/);
  });

  it('declares the share control locators and file-only notes', () => {
    expect(SHARE_EXPORT_CONTROL).toBe('share.world-export-submit');
    expect(SHARE_IMPORT_CONTROL).toBe('share.world-import-submit');
    expect(SHARE_IMPORT_CONFIRM_DIALOG_ID).toBe('share-import-confirm-dialog');
    expect(SHARE_MODS_HREF).toBe('#/game/mods');
    expect(SHARE_FILE_ONLY_NOTE).toContain('文件');
    expect(SHARE_FILE_ONLY_NOTE).toContain('不提供');
    expect(SHARE_MOD_DEPENDENCY_NOTE).toContain('模组');
    expect(SHARE_MOD_DEPENDENCY_NOTE).toContain('模组与场景');
  });
});

describe('M11 share page: runners reuse existing actions', () => {
  it('export calls only exportSave and hands the text to the saves download handler', async () => {
    const text = envelopeText('m9', '分享世界');
    const port = fakePort({ exportText: text });
    const seen: { fileName: string; text: string }[] = [];
    const run = await runShareExport(port, '分享世界', (fileName, body) => seen.push({ fileName, text: body }));
    expect(run.skipped).toBe(false);
    expect(run.text).toBe(text);
    expect(run.delivery?.delivered).toBe(true);
    expect(run.delivery?.fileName).toBe('分享世界.shinobi-ui.json');
    expect(seen).toEqual([{ fileName: '分享世界.shinobi-ui.json', text }]);
    expect(port.calls).toEqual([{ kind: 'exportSave', arg: '分享世界' }]);

    const unwired = fakePort({ exportText: text });
    const noHandler = await runShareExport(unwired, '分享世界', null);
    expect(noHandler.delivery?.delivered).toBe(false);
    expect(noHandler.text).toBe(text);

    const failed = fakePort({ exportText: null });
    const failureRun = await runShareExport(failed, '分享世界', () => undefined);
    expect(failureRun.text).toBeNull();
    expect(failureRun.delivery).toBeNull();
    expect(failed.calls).toHaveLength(1);
  });

  it('property: exportSave is called iff the trimmed label is 1..40 characters (fast-check)', async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ maxLength: 50 }),
        async (label) => {
          const port = fakePort({ exportText: envelopeText('m9') });
          const run = await runShareExport(port, label, null);
          const trimmed = label.trim();
          const valid = trimmed.length >= 1 && trimmed.length <= 40;
          if (valid) {
            expect(run.skipped).toBe(false);
            expect(port.calls).toEqual([{ kind: 'exportSave', arg: label }]);
          } else {
            expect(run.skipped).toBe(true);
            expect(port.calls).toEqual([]);
          }
        },
      ),
      { seed: 20261230, numRuns: 60 },
    );
  });

  it('preflight previews valid envelopes locally and asks the existing action only for malformed text', async () => {
    const valid = envelopeText('m6', '生涯备份');
    const quickPort = fakePort();
    const quick = await runSharePreflight(quickPort, valid);
    expect(quick.source).toBe('quick');
    expect(quick.preview).toEqual(quickImportPreview(valid));
    expect(quickPort.calls).toEqual([]);

    const malformed = '{"format":"shinobi-ui-save","formatVersion":1,"engine":"m9"}';
    const preview: ImportPreview = { engine: 'm9', label: '外部存档', sourceBranchLabel: '主线', bytes: 8 };
    const actionPort = fakePort({ preflight: preview });
    const viaAction = await runSharePreflight(actionPort, malformed);
    expect(viaAction.source).toBe('action');
    expect(viaAction.preview).toEqual(preview);
    expect(actionPort.calls).toEqual([{ kind: 'preflightImport', arg: malformed }]);

    const rejectedPort = fakePort({ preflight: null });
    const rejected = await runSharePreflight(rejectedPort, malformed);
    expect(rejected.preview).toBeNull();
    expect(rejected.source).toBe('action');
    expect(rejectedPort.calls.some((call) => call.kind === 'confirmImport')).toBe(false);

    const emptyPort = fakePort();
    const empty = await runSharePreflight(emptyPort, '');
    expect(empty.source).toBe('none');
    expect(empty.preview).toBeNull();
    expect(emptyPort.calls).toEqual([]);
  });

  it('property: preflight never calls confirmImport and confirm calls it at most once with the exact text (fast-check)', async () => {
    const textArb = fc.oneof(
      fc.constant(''),
      fc.constant(envelopeText('m6')),
      fc.constant(envelopeText('m9')),
      fc.constant('not json'),
      fc.string({ maxLength: 30 }),
    );
    await fc.assert(
      fc.asyncProperty(textArb, async (text) => {
        const events: string[] = [];
        const preflightPort = fakePort({ events });
        await runSharePreflight(preflightPort, text);
        expect(events).not.toContain('confirmImport');
        expect(preflightPort.calls.filter((call) => call.kind === 'confirmImport')).toEqual([]);

        const confirmEvents: string[] = [];
        const confirmPort = fakePort({ events: confirmEvents });
        const confirmed = await runShareConfirm(confirmPort, text);
        if (text.length === 0) {
          expect(confirmed.skipped).toBe(true);
          expect(confirmEvents).toEqual([]);
        } else {
          expect(confirmed.confirmed).toBe(true);
          expect(confirmEvents).toEqual(['confirmImport']);
          expect(confirmPort.calls).toEqual([{ kind: 'confirmImport', arg: text }]);
        }
      }),
      { seed: 20261230, numRuns: 50 },
    );
  });
});

describe('M11 share page: five states (normal / empty-or-disabled / error / in-progress / confirm focus)', () => {
  it('normal: offers file export and file import with the native limits and a mods link', () => {
    const view = shareView(snapshotOf({ session: m6Session() }), { label: '生涯备份' });
    expect(view.hasSession).toBe(true);
    expect(view.sessionEngine).toBe('m6');
    expect(view.exportAction.control).toBe(SHARE_EXPORT_CONTROL);
    expect(view.exportAction.disabledReason).toBeNull();
    expect(view.importFlow.importControl).toBe(SHARE_IMPORT_CONTROL);
    expect(view.importFlow.fileFieldId).toBe('share-import-file');
    expect(view.importFlow.fileLabel).toContain('分享文件');
    expect(view.importFlow.fileAccept).toBe('.json,application/json');
    expect(view.exportLimit.limitText).toContain('8 MiB');
    expect(view.exportLimit.warnText).toContain('8 MiB');
    expect(view.labelField.id).toBe('share-export-label');
    expect(view.labelField.valid).toBe(true);
    expect(view.fileOnlyNote).toBe(SHARE_FILE_ONLY_NOTE);
    expect(view.modDependencyNote).toBe(SHARE_MOD_DEPENDENCY_NOTE);
    expect(view.modsHref).toBe('#/game/mods');
    expect(view.modsLinkLabel).toContain('模组与场景');
    expect(view.sessionReplacedBeforeConfirm).toBe(false);
    expect(view.focusOrder).toEqual(['share-export', 'share-import']);

    const m9View = shareView(snapshotOf(), { label: '标准备份' });
    expect(m9View.exportLimit.limitText).toContain('16 MiB');
    expect(m9View.sessionEngine).toBe('m9');
  });

  it('empty-or-disabled: disables export without a session or a valid label and preflight without a file', () => {
    const noSession = shareView(snapshotOf({ session: { kind: 'none' } }), { label: '备份' });
    expect(noSession.hasSession).toBe(false);
    expect(noSession.exportAction.disabledReason).toContain('尚未打开世界');
    expect(noSession.exportLimit.limitText).toContain('16 MiB');
    expect(noSession.exportLimit.limitText).toContain('8 MiB');

    const badLabel = shareView(snapshotOf(), { label: '   ' });
    expect(badLabel.labelField.valid).toBe(false);
    expect(badLabel.labelField.error).toContain('1..40');
    expect(badLabel.exportAction.disabledReason).toContain('1..40');

    const noFile = shareView(snapshotOf(), { label: '备份' });
    expect(noFile.importFlow.hasFileText).toBe(false);
    expect(noFile.importFlow.preflightDisabledReason).toContain('请先选择');
    expect(noFile.importFlow.preview).toBeNull();
    expect(noFile.confirmDialog).toBeNull();
  });

  it('error: surfaces the three-part failure, keeps the file, and points missing mods at the mods page', () => {
    const failure: OperationState = {
      status: 'failed',
      code: 'MISSING_MOD_REQUIRED',
      dataStatus: 'unchanged',
      message: '导入失败：缺少模组依赖；未写入、未改变任何数据。',
      nextStep: '请先安装缺失的模组包后重试。',
    };
    const view = shareView(snapshotOf({ operation: failure }), {
      label: '备份',
      importFileName: 'world.shinobi-ui.json',
      hasImportText: true,
    });
    expect(view.error).not.toBeNull();
    expect(view.error?.code).toBe('MISSING_MOD_REQUIRED');
    expect(view.error?.dataStatusText).toContain('未改变');
    expect(view.error?.nextStep).toContain('模组');
    expect(view.importFlow.fileName).toBe('world.shinobi-ui.json');
    expect(view.importFlow.hasFileText).toBe(true);
    expect(view.modDependencyNote).toContain('模组与场景');
    expect(view.modsHref).toBe('#/game/mods');
    expect(view.exportAction.disabledReason).toBeNull();

    const inputError = shareView(snapshotOf(), {
      label: '备份',
      importInputError: '所选文件超过 24 MiB 上限，已保留选择但未读取。',
    });
    expect(inputError.importFlow.inputError).toContain('24 MiB');
  });

  it('in-progress: disables export, preflight and confirm with the running operation label', () => {
    const running: OperationState = { status: 'running', id: 'op-1', label: '导入存档', cancelSupported: false };
    const preview: ImportPreview = { engine: 'm9', label: '外部存档', sourceBranchLabel: '主线', bytes: 8 };
    const view = shareView(snapshotOf({ operation: running }), {
      label: '备份',
      importPreview: preview,
      importConfirmOpen: true,
      hasImportText: true,
    });
    expect(view.operationRunning).toBe(true);
    expect(view.operationLabel).toBe('导入存档');
    expect(view.writeGateReason).toContain('导入存档');
    expect(view.exportAction.disabledReason).toContain('导入存档');
    expect(view.importFlow.preflightDisabledReason ?? '').toContain('导入存档');
    expect(view.confirmDialog?.confirmDisabledReason ?? '').toContain('导入存档');
  });

  it('property: any running operation disables every share write with its label (fast-check)', () => {
    const labels = ['导出存档', '预检导入存档', '导入存档', '管理操作'];
    fc.assert(
      fc.property(fc.constantFrom(...labels), (label) => {
        const running: OperationState = { status: 'running', id: 'op', label, cancelSupported: false };
        const preview: ImportPreview = { engine: 'm6', label: '外部存档', sourceBranchLabel: '主线', bytes: 8 };
        const view = shareView(snapshotOf({ operation: running }), {
          label: '备份',
          importPreview: preview,
          importConfirmOpen: true,
          hasImportText: true,
        });
        expect(view.exportAction.disabledReason).toContain(label);
        expect(view.importFlow.preflightDisabledReason ?? '').toContain(label);
        expect(view.confirmDialog?.confirmDisabledReason ?? '').toContain(label);
      }),
      { seed: 20261230, numRuns: 20 },
    );
  });

  it('confirm focus: a preview requires confirmation, focuses cancel and never replaces the session before confirm', () => {
    const preview: ImportPreview = { engine: 'm9', label: '外部存档', sourceBranchLabel: '主线', bytes: 8 };
    const withPreview = shareView(snapshotOf(), {
      label: '备份',
      importPreview: preview,
      hasImportText: true,
    });
    expect(withPreview.importFlow.sessionReplacement).toBe('confirm-required');
    expect(withPreview.importFlow.sessionReplacedBeforeConfirm).toBe(false);
    expect(withPreview.importFlow.preview?.confirmLabel).toContain('确认');
    expect(withPreview.confirmDialog).toBeNull();

    const open = shareView(snapshotOf(), {
      label: '备份',
      importPreview: preview,
      importConfirmOpen: true,
      hasImportText: true,
    });
    expect(open.confirmDialog?.open).toBe(true);
    expect(open.confirmDialog?.id).toBe(SHARE_IMPORT_CONFIRM_DIALOG_ID);
    expect(open.confirmDialog?.focusTarget).toBe('cancel');
    expect(open.confirmDialog?.title).toContain('确认导入');
    expect(open.confirmDialog?.description).toContain('确认前不会替换当前会话');
    expect(open.confirmDialog?.confirmLabel).toContain('确认');
    expect(open.confirmDialog?.cancelLabel).toBe('取消');
    expect(open.confirmDialog?.confirmDisabledReason).toBeNull();
    expect(open.sessionReplacedBeforeConfirm).toBe(false);

    const noPreview = shareView(snapshotOf(), { label: '备份', importConfirmOpen: true });
    expect(noPreview.confirmDialog).toBeNull();
  });
});
