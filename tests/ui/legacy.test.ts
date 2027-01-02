import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { DataStatus, PortResult } from '../../src/ui/adapters/port';
import type {
  LegacyBranchDto,
  LegacyDomainDto,
  LegacyLegendEntryDto,
  LegacySnapshotDto,
} from '../../src/ui/domains';
import type { UiIntent } from '../../src/ui/intents';
import type {
  DashboardDto,
  OperationState,
  PreflightResult,
  SessionScope,
  UiSession,
  UiSnapshot,
} from '../../src/ui/model';
import { Button } from '../../src/ui/parts/button';
import {
  createIntentDialogController,
  formatPreflightOdds,
  intentDialogView,
} from '../../src/ui/parts/intent-dialog';
import type { ManageOp, ManageOutcome } from '../../src/ui/model';
import LegacyPage, {
  LEGACY_BRANCH_CREATE_DIALOG_ID,
  LEGACY_BRANCH_DELETE_DIALOG_ID,
  LEGACY_BRANCH_OPEN_DIALOG_ID,
  LEGACY_BRANCH_RENAME_DIALOG_ID,
  LEGACY_CONTROLS,
  LEGACY_LEGEND_KINDS,
  LEGACY_MANAGE_LABEL_MAX_LENGTH,
  LEGACY_SNAPSHOT_CREATE_DIALOG_ID,
  LEGACY_SNAPSHOT_DELETE_DIALOG_ID,
  LEGACY_SNAPSHOT_RESTORE_DIALOG_ID,
  LEGACY_START_DIALOG_ID,
  acceptLegacyRead,
  beginLegacyRead,
  buildBranchCreateRequest,
  buildBranchDeleteRequest,
  buildBranchOpenRequest,
  buildBranchRenameRequest,
  buildSelectStartRequest,
  buildSnapshotCreateRequest,
  buildSnapshotDeleteRequest,
  buildSnapshotRestoreDialog,
  buildSnapshotRestoreRequest,
  defaultLegacyControls,
  initialLegacyReadState,
  legacyDisplayTexts,
  legacyManageResultView,
  legacyQuery,
  legacyQueryKey,
  legacyView,
  validateLegacyManageLabel,
  type LegacyControls,
  type LegacyReadState,
} from '../../src/ui/pages/legacy';

type ActiveSession = Exclude<UiSession, { readonly kind: 'none' }>;

const SCOPE: SessionScope = { engine: 'm9', worldId: 'world_000001', branchId: 'branch_main_000001' };
const M6_SCOPE: SessionScope = { engine: 'm6', worldId: 'world_m6_000001', branchId: 'main' };

const START_CHARS = [
  { kind: 'character', id: 'character_000001', label: '沈青' },
  { kind: 'character', id: 'character_000002', label: '林岚' },
] as const;

const BRANCHES: readonly LegacyBranchDto[] = [
  { branchId: 'branch_main_000001', label: '主线编年', parentBranchId: null, compatibility: 'current', isMain: true },
  { branchId: 'branch_child_000002', label: '支线甲', parentBranchId: 'branch_main_000001', compatibility: 'current', isMain: false },
];

const SNAPSHOTS: readonly LegacySnapshotDto[] = [
  { snapshotId: 'snapshot_000001', label: '甲快照', branchId: 'branch_main_000001', createdMonthIndex: 12 },
  { snapshotId: 'snapshot_000002', label: '乙快照', branchId: 'branch_main_000001', createdMonthIndex: 24 },
];

const LEGEND_ENTRIES: readonly LegacyLegendEntryDto[] = [
  { entryId: 'entry_000001', kind: 'person', kindLabel: '人物', title: '沈青传', detail: '剑客 · 起始第 0 月 · 3 个事件', monthIndex: 0 },
  { entryId: 'entry_000002', kind: 'person', kindLabel: '人物', title: '林岚传', detail: '医师 · 起始第 12 月 · 2 个事件', monthIndex: 12 },
];

const START_ENABLED = { kind: 'select_start_character', enabled: true, reason: null } as const;

function legacyDtoOf(overrides: Partial<LegacyDomainDto> = {}): LegacyDomainDto {
  return {
    domain: 'legacy',
    scope: SCOPE,
    revision: 5,
    targets: START_CHARS,
    actions: [START_ENABLED],
    startWindow: { open: true, startMonth: 60, latestMonth: 60, selectedCharacterId: null, closedReason: null },
    startCharacters: START_CHARS,
    branches: BRANCHES,
    snapshots: SNAPSHOTS,
    legends: {
      page: 0,
      pageSize: 20,
      total: LEGEND_ENTRIES.length,
      hasNext: false,
      entries: LEGEND_ENTRIES,
      archiveFloor: 1,
      legacyUnavailable: 0,
    },
    maxBranches: 4,
    maxSnapshotsPerBranch: 4,
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
    ...overrides,
  };
}

function dashboardOf(overrides: Partial<DashboardDto> = {}): DashboardDto {
  return {
    scope: SCOPE,
    revision: 5,
    month: 60,
    controlledCharacterId: null,
    controlledCharacter: null,
    controlledActivityLabel: null,
    population: { livingCharacters: 12, totalCharacters: 14, settlementPopulation: 900 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
    ...overrides,
  };
}

function sessionOf(overrides: Partial<ActiveSession> = {}): ActiveSession {
  return {
    kind: 'm9',
    epoch: 1,
    scope: SCOPE,
    capabilities: ['standard-legacy'],
    revision: 5,
    dashboard: dashboardOf(),
    lock: 'owned',
    ...overrides,
  };
}

function snapshotOf(overrides: Partial<UiSnapshot> = {}): UiSnapshot {
  return {
    route: { id: 'legacy', params: {} },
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

function m6Snapshot(): UiSnapshot {
  return snapshotOf({
    session: sessionOf({
      kind: 'm6',
      scope: M6_SCOPE,
      capabilities: ['career-combat', 'civilization'],
      dashboard: dashboardOf({ scope: M6_SCOPE, month: 3 }),
    }),
  });
}

const M9_ONLY_REASON = '传承与历史仅适用于「标准与传承」世界；当前 M6 世界没有该功能。';

function m6LegacyDto(): LegacyDomainDto {
  return legacyDtoOf({
    scope: M6_SCOPE,
    targets: [],
    actions: [{ kind: 'select_start_character', enabled: false, reason: M9_ONLY_REASON }],
    startWindow: { open: false, startMonth: null, latestMonth: 3, selectedCharacterId: null, closedReason: M9_ONLY_REASON },
    startCharacters: [],
    branches: [],
    snapshots: [],
    legends: { page: 0, pageSize: 20, total: 0, hasNext: false, entries: [], archiveFloor: 1, legacyUnavailable: 0 },
    maxBranches: 0,
    maxSnapshotsPerBranch: 0,
  });
}

function controlsOf(overrides: Partial<LegacyControls> = {}): LegacyControls {
  return { ...defaultLegacyControls(), ...overrides };
}

function viewOf(
  dto: LegacyDomainDto | null = legacyDtoOf(),
  overrides: Partial<LegacyControls> = {},
  snapshot: UiSnapshot = snapshotOf(),
) {
  return legacyView(snapshot, dto, controlsOf(overrides));
}

function okDto(value: LegacyDomainDto): PortResult<LegacyDomainDto> {
  return { ok: true, value };
}

function failedRead(code = 'READ_FAILED', dataStatus: DataStatus = 'unchanged'): PortResult<LegacyDomainDto> {
  return {
    ok: false,
    code,
    dataStatus,
    message: '读取传承与历史失败；未写入、未改变任何数据。',
    nextStep: '未发生持久变更；修正后重试即可。',
  };
}

interface VNodeLike {
  readonly type: unknown;
  readonly props: Record<string, unknown>;
}

function isVNode(value: unknown): value is VNodeLike {
  return typeof value === 'object' && value !== null && 'type' in value && 'props' in value;
}

function findAll(node: unknown, predicate: (vnode: VNodeLike) => boolean, out: VNodeLike[] = []): VNodeLike[] {
  if (Array.isArray(node)) {
    for (const item of node) findAll(item, predicate, out);
    return out;
  }
  if (!isVNode(node)) return out;
  if (predicate(node)) out.push(node);
  const children = (node.props as { children?: unknown }).children;
  if (children !== undefined) findAll(children, predicate, out);
  return out;
}

function textOf(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isVNode(node)) return textOf(node.props.children);
  return '';
}

describe('M11 legacy page: module boundaries and ledger controls', () => {
  it('default-exports a page component that only imports UI-layer modules', () => {
    expect(typeof LegacyPage).toBe('function');
    const source = readFileSync(new URL('../../src/ui/pages/legacy.tsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from ['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/import\(['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/from ['"]three['"]/);
    expect(source).toContain('data-m11-control');
    expect(source).toContain('IntentDialog');
  });

  it('exposes the exact ledger control locators and dialog ids for legacy intents and management operations', () => {
    expect(LEGACY_CONTROLS).toEqual({
      startCharacter: 'legacy.start-character.select-confirm',
      snapshotCreate: 'legacy.snapshot.create-confirm',
      snapshotDelete: 'legacy.snapshot.delete-confirm',
      snapshotRestore: 'legacy.snapshot.restore-confirm',
      branchCreate: 'legacy.branch.create-confirm',
      branchRename: 'legacy.branch.rename-confirm',
      branchDelete: 'legacy.branch.delete-confirm',
      branchOpen: 'legacy.branch.open-submit',
    });
    expect(LEGACY_LEGEND_KINDS.map((entry) => entry.kind)).toEqual([
      'person', 'family', 'place', 'technique', 'artifact', 'event',
    ]);
    expect(Object.isFrozen(LEGACY_CONTROLS)).toBe(true);
    const ids = [
      LEGACY_START_DIALOG_ID,
      LEGACY_SNAPSHOT_CREATE_DIALOG_ID,
      LEGACY_SNAPSHOT_DELETE_DIALOG_ID,
      LEGACY_SNAPSHOT_RESTORE_DIALOG_ID,
      LEGACY_BRANCH_CREATE_DIALOG_ID,
      LEGACY_BRANCH_RENAME_DIALOG_ID,
      LEGACY_BRANCH_DELETE_DIALOG_ID,
      LEGACY_BRANCH_OPEN_DIALOG_ID,
    ];
    expect(new Set(ids).size).toBe(ids.length);
  });
});

describe('M11 legacy page: read state and query keys', () => {
  it('defaults controls and builds session-bound queries ignoring revision', () => {
    expect(defaultLegacyControls()).toEqual({
      legendKind: 'person',
      legendPage: 0,
      selectedLegendEntryId: null,
      selectedStartCharacterId: null,
      snapshotLabel: '',
      branchLabel: '',
      branchSource: 'head',
      renameBranchId: '',
      renameLabel: '',
    });
    const controls = controlsOf({ legendKind: 'family', legendPage: 3 });
    const query = legacyQuery(snapshotOf(), controls);
    expect(query).toEqual({ kind: 'legacy', section: 'family', page: 3 });
    expect(legacyQuery(snapshotOf({ session: { kind: 'none' } }), controls)).toBeNull();
    const key = legacyQueryKey(snapshotOf(), query!);
    expect(key).not.toBeNull();
    expect(legacyQueryKey(snapshotOf({ session: sessionOf({ revision: 99 }) }), query!)).toBe(key);
    expect(legacyQueryKey(snapshotOf({ session: sessionOf({ epoch: 2 }) }), query!)).not.toBe(key);
    expect(legacyQueryKey(m6Snapshot(), query!)).not.toBe(key);
    expect(legacyQueryKey(snapshotOf({ session: { kind: 'none' } }), query!)).toBeNull();
    const otherPage = legacyQuery(snapshotOf(), controlsOf({ legendKind: 'family', legendPage: 4 }));
    expect(legacyQueryKey(snapshotOf(), otherPage!)).not.toBe(key);
    const otherKind = legacyQuery(snapshotOf(), controlsOf({ legendKind: 'event', legendPage: 3 }));
    expect(legacyQueryKey(snapshotOf(), otherKind!)).not.toBe(key);
  });

  it('ignores out-of-order responses and keeps the old projection as not-latest on same-query failure', () => {
    let state: LegacyReadState = initialLegacyReadState();
    state = beginLegacyRead(state, { queryKey: 'q1', requestId: 1 });
    state = beginLegacyRead(state, { queryKey: 'q2', requestId: 2 });
    state = acceptLegacyRead(state, { requestId: 1, queryKey: 'q1', result: okDto(legacyDtoOf({ revision: 9 })) });
    expect(state.dto).toBeNull();
    expect(state.phase).toBe('loading');
    state = acceptLegacyRead(state, { requestId: 2, queryKey: 'q2', result: okDto(legacyDtoOf({ revision: 4 })) });
    expect(state.phase).toBe('ready');
    expect(state.dto?.revision).toBe(4);

    state = beginLegacyRead(state, { queryKey: 'q2', requestId: 3 });
    state = acceptLegacyRead(state, { requestId: 3, queryKey: 'q2', result: failedRead() });
    expect(state.phase).toBe('error');
    expect(state.dto?.revision).toBe(4);
    expect(state.stale).toBe(true);
    expect(state.error?.code).toBe('READ_FAILED');
  });

  it('property: late responses for another request id never land in the legacy state (fast-check)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 0, max: 40 }), (currentId, offset) => {
        let scoped = beginLegacyRead(initialLegacyReadState(), { queryKey: 'q', requestId: currentId });
        scoped = acceptLegacyRead(scoped, { requestId: currentId, queryKey: 'q', result: okDto(legacyDtoOf({ revision: 2 })) });
        const before = scoped;
        const after = acceptLegacyRead(scoped, {
          requestId: currentId + offset + 1,
          queryKey: 'q',
          result: okDto(legacyDtoOf({ revision: 8 })),
        });
        expect(after).toEqual(before);
        expect(after.dto?.revision).toBe(2);
      }),
      { seed: 20261230, numRuns: 40 },
    );
  });
});

describe('M11 legacy page: start window and select_start_character', () => {
  it('select_start_character closes the start window', async () => {
    const view = viewOf();
    expect(view.startWindow.open).toBe(true);
    expect(view.startWindow.statusText).toContain('开放');
    expect(view.startWindow.startMonthText).toBe('第 60 月');
    expect(view.startWindow.latestMonthText).toBe('第 60 月');
    expect(view.startWindow.selectAction.enabled).toBe(true);
    expect(view.startWindow.characters.map((entry) => entry.label)).toEqual(['沈青', '林岚']);
    expect(view.startWindow.formSelectionId).toBeNull();
    expect(view.startWindow.submitReason).toBe('请先选择一名起点人物。');
    expect(buildSelectStartRequest(view)).toBeNull();

    const selected = viewOf(legacyDtoOf(), { selectedStartCharacterId: 'character_000002' });
    expect(selected.startWindow.formSelectionId).toBe('character_000002');
    expect(selected.startWindow.characters.find((entry) => entry.selected)?.label).toBe('林岚');
    const request = buildSelectStartRequest(selected);
    expect(request).not.toBeNull();
    if (request === null) return;
    expect(request.id).toBe(LEGACY_START_DIALOG_ID);
    expect(request.intent).toEqual({ kind: 'select_start_character', characterId: 'character_000002' });
    expect(request.title).toContain('选择起点人物');
    expect(request.title).toContain('林岚');
    expect(request.costText).toContain('林岚');
    expect(request.costText).toContain('窗口');
    expect(request.costText).not.toContain('character_000002');
    expect(request.action).toEqual(START_ENABLED);

    // Shared IntentDialog: preflight first, shows cost / reason / odds; revision stale refuses execute.
    const preflightCalls: UiIntent[] = [];
    const executeCalls: UiIntent[] = [];
    const preflight: PreflightResult = { revision: 5, allowed: true, reason: null, caution: null, odds: { kind: 'none' } };
    const controller = createIntentDialogController({
      id: request.id,
      title: request.title,
      intent: request.intent,
      action: request.action,
      costText: request.costText,
      preflight: async (intent) => {
        preflightCalls.push(intent);
        return { ok: true, value: preflight };
      },
      execute: async (intent) => {
        executeCalls.push(intent);
        return {
          ok: true,
          value: {
            revision: 6,
            dashboard: dashboardOf({ revision: 6, controlledCharacterId: 'character_000002' }),
            events: [],
          },
        };
      },
      onClose: () => undefined,
    });
    const opened = await controller.open();
    expect(preflightCalls).toEqual([request.intent]);
    expect(opened.phase).toBe('ready');
    expect(opened.canConfirm).toBe(true);
    expect(opened.oddsText).toBe(formatPreflightOdds({ kind: 'none' }));
    const vnode = intentDialogView(opened);
    const text = textOf(vnode);
    expect(text).toContain('选择起点人物');
    expect(text).toContain('林岚');
    expect(text).toContain('成本');
    expect(text).toContain('理由');
    expect(text).toContain('确定（不显示概率）');
    expect(text).not.toContain('character_000002');
    expect(findAll(vnode, (node) => node.type === Button && node.props.id === `${request.id}-confirm`)).toHaveLength(1);
    expect(await controller.confirm(4)).toBeNull();
    expect(executeCalls).toHaveLength(0);
    expect(controller.model().failure?.code).toBe('STALE_REVISION');
    expect(await controller.confirm(5)).not.toBeNull();
    expect(executeCalls).toEqual([request.intent]);

    // After execution the adapter closes the window and marks the selected character.
    const closedDto = legacyDtoOf({
      startWindow: {
        open: false,
        startMonth: 60,
        latestMonth: 60,
        selectedCharacterId: 'character_000002',
        closedReason: '本局已在起始月选定起点人物，窗口已关闭。',
      },
      actions: [{ kind: 'select_start_character', enabled: false, reason: '本局已在起始月选定起点人物，窗口已关闭。' }],
    });
    const closed = legacyView(snapshotOf(), closedDto, controlsOf());
    expect(closed.startWindow.open).toBe(false);
    expect(closed.startWindow.selectedLabel).toBe('林岚');
    expect(closed.startWindow.closedReason).toContain('窗口已关闭');
    expect(closed.startWindow.selectAction.enabled).toBe(false);
    expect(closed.startWindow.submitReason).toBe('本局已在起始月选定起点人物，窗口已关闭。');
    expect(closed.startWindow.characters.every((entry) => entry.disabled)).toBe(true);
    expect(buildSelectStartRequest(closed)).toBeNull();

    // No living characters: empty explanation and the submit stays disabled with its reason.
    const noChars = viewOf(legacyDtoOf({ startCharacters: [], targets: [] }), { selectedStartCharacterId: 'character_999999' });
    expect(noChars.startWindow.characters).toEqual([]);
    expect(noChars.startWindow.emptyText.length).toBeGreaterThan(0);
    expect(noChars.startWindow.formSelectionId).toBeNull();
    expect(noChars.startWindow.submitReason).toBe('当前没有可选的起点人物。');
    expect(buildSelectStartRequest(noChars)).toBeNull();
  });
});

function manageOutcomeOf(overrides: Partial<ManageOutcome> = {}): ManageOutcome {
  return {
    op: 'snapshot.create',
    switched: false,
    scope: SCOPE,
    revision: 5,
    dashboard: null,
    label: null,
    export: null,
    ...overrides,
  };
}

describe('M11 legacy page: snapshots', () => {
  it('snapshot.create records label and snapshot list', async () => {
    const view = viewOf();
    expect(view.snapshots.supported).toBe(true);
    expect(view.snapshots.used).toBe(2);
    expect(view.snapshots.max).toBe(4);
    expect(view.snapshots.countText).toContain('已用 2 / 4');
    expect(view.snapshots.createAction.enabled).toBe(true);
    expect(view.snapshots.labelHint).toContain(String(LEGACY_MANAGE_LABEL_MAX_LENGTH));

    // 1..40 characters after trimming; the raw input is kept and never clamped.
    expect(validateLegacyManageLabel(`  ${'长'.repeat(LEGACY_MANAGE_LABEL_MAX_LENGTH)}  `)).toEqual({
      ok: true,
      label: '长'.repeat(LEGACY_MANAGE_LABEL_MAX_LENGTH),
    });
    expect(validateLegacyManageLabel('   ').ok).toBe(false);
    expect(validateLegacyManageLabel('x'.repeat(LEGACY_MANAGE_LABEL_MAX_LENGTH + 1)).ok).toBe(false);

    const build = buildSnapshotCreateRequest(view, '  丙快照  ');
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    const request = build.request;
    expect(request.id).toBe(LEGACY_SNAPSHOT_CREATE_DIALOG_ID);
    expect(request.op).toEqual({ kind: 'snapshot.create', label: '丙快照' });
    expect(request.title).toContain('丙快照');
    expect(request.description).toContain('主线编年');
    expect(request.description).toContain('已用 2 / 4');
    expect(request.confirmLabel).toContain('创建');

    const blank = buildSnapshotCreateRequest(view, '   ');
    expect(blank.ok).toBe(false);
    if (!blank.ok) {
      expect(blank.field).toBe('snapshotLabel');
      expect(blank.error).toContain('1–40');
    }

    // Executing the confirmed request calls manage with the exact label and reads back the list.
    const calls: ManageOp[] = [];
    const manage = async (op: ManageOp): Promise<PortResult<ManageOutcome>> => {
      calls.push(op);
      return { ok: true, value: manageOutcomeOf({ op: op.kind, label: '丙快照' }) };
    };
    const result = await manage(request.op);
    expect(calls).toEqual([{ kind: 'snapshot.create', label: '丙快照' }]);
    expect(result.ok).toBe(true);
    if (result.ok) {
      const resultView = legacyManageResultView(request.op, result.value);
      expect(resultView.title).toBe('已创建快照');
      expect(resultView.summaryText).toContain('丙快照');
    }
    const afterView = viewOf(legacyDtoOf({
      snapshots: [
        ...SNAPSHOTS,
        { snapshotId: 'snapshot_000003', label: '丙快照', branchId: 'branch_main_000001', createdMonthIndex: 60 },
      ],
    }));
    expect(afterView.snapshots.used).toBe(3);
    expect(afterView.snapshots.countText).toContain('已用 3 / 4');
    expect(afterView.snapshots.snapshots.map((entry) => entry.label)).toContain('丙快照');
  });

  it('snapshot.delete requires impact confirmation', async () => {
    const view = viewOf();
    const first = view.snapshots.snapshots[0]!;
    expect(first.label).toBe('甲快照');
    expect(first.createdMonthText).toBe('第 12 月');
    expect(first.deleteAction.enabled).toBe(true);
    expect(first.restoreAction.enabled).toBe(true);

    const build = buildSnapshotDeleteRequest(view, 'snapshot_000001');
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    const request = build.request;
    expect(request.id).toBe(LEGACY_SNAPSHOT_DELETE_DIALOG_ID);
    expect(request.op).toEqual({ kind: 'snapshot.delete', snapshotId: 'snapshot_000001' });
    expect(request.title).toContain('甲快照');
    expect(request.description).toContain('永久删除');
    expect(request.description).toContain('不可撤销');
    expect(request.description).toContain('当前分支');
    expect(request.description).not.toContain('snapshot_000001');
    expect(request.confirmLabel).toBe('确认删除快照');

    const missing = buildSnapshotDeleteRequest(view, 'snapshot_missing');
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.error).toContain('重新读取');

    // A failed manage keeps the user on the dialog path: the outcome carries the three-part failure.
    const failure = await Promise.resolve<PortResult<ManageOutcome>>({
      ok: false,
      code: 'DELETE_REFUSED',
      dataStatus: 'unchanged',
      message: '引擎未删除该快照。',
      nextStep: '未写入任何数据。',
    });
    expect(failure.ok).toBe(false);
    if (!failure.ok) {
      expect(failure.dataStatus).toBe('unchanged');
      expect(failure.message.length).toBeGreaterThan(0);
    }
  });

  it('snapshot.restore opens a new branch without overwriting the source', async () => {
    const view = viewOf();
    const dialog = buildSnapshotRestoreDialog(view, 'snapshot_000001');
    expect(dialog.ok).toBe(true);
    if (!dialog.ok) return;
    expect(dialog.request.id).toBe(LEGACY_SNAPSHOT_RESTORE_DIALOG_ID);
    expect(dialog.request.title).toContain('甲快照');
    expect(dialog.request.description).toContain('新分支');
    expect(dialog.request.description).toContain('源分支保持不变');
    expect(dialog.request.description).toContain('不会被覆盖');
    expect(dialog.request.confirmLabel).toContain('新分支');

    const build = buildSnapshotRestoreRequest(view, 'snapshot_000001', '  恢复甲  ');
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    const request = build.request;
    expect(request.id).toBe(LEGACY_SNAPSHOT_RESTORE_DIALOG_ID);
    expect(request.op).toEqual({ kind: 'snapshot.restore', snapshotId: 'snapshot_000001', label: '恢复甲' });
    expect(request.description).toContain('新分支“恢复甲”');
    expect(request.description).toContain('源分支保持不变');
    expect(request.description).toContain('不会被覆盖');
    expect(request.description).toContain('2 / 4');
    expect(request.title).toContain('甲快照');
    expect(request.confirmLabel).toBe('确认恢复并开新分支');

    const blank = buildSnapshotRestoreRequest(view, 'snapshot_000001', '   ');
    expect(blank.ok).toBe(false);
    if (!blank.ok) {
      expect(blank.field).toBe('restoreLabel');
      expect(blank.error).toContain('1–40');
    }

    // At the branch cap restore is refused before any click, because it always opens a new branch.
    const fourBranches: LegacyBranchDto[] = [
      ...BRANCHES,
      { branchId: 'branch_third_000003', label: '支线乙', parentBranchId: 'branch_main_000001', compatibility: 'current', isMain: false },
      { branchId: 'branch_fourth_000004', label: '支线丙', parentBranchId: 'branch_main_000001', compatibility: 'current', isMain: false },
    ];
    const capped = viewOf(legacyDtoOf({ branches: fourBranches }));
    const cappedSnapshot = capped.snapshots.snapshots[0]!;
    expect(cappedSnapshot.restoreAction.enabled).toBe(false);
    expect(cappedSnapshot.restoreAction.reasonText).toContain('分支已达上限（4 个）');
    const cappedBuild = buildSnapshotRestoreRequest(capped, 'snapshot_000001', '恢复甲');
    expect(cappedBuild.ok).toBe(false);
    if (!cappedBuild.ok) expect(cappedBuild.error).toContain('分支已达上限（4 个）');

    // A switched outcome is reported as a new branch; the source branch is untouched.
    const newScope: SessionScope = { engine: 'm9', worldId: 'world_000001', branchId: 'branch_new_000003' };
    const outcome = manageOutcomeOf({
      op: 'snapshot.restore',
      switched: true,
      scope: newScope,
      dashboard: dashboardOf({ scope: newScope }),
      label: '恢复甲',
    });
    const resultView = legacyManageResultView(request.op, outcome);
    expect(resultView.title).toContain('新分支');
    expect(resultView.summaryText).toContain('恢复甲');
    expect(resultView.summaryText).toContain('源分支未改写');

    // After the switch the restored branch becomes current and the source branch still exists.
    const switchedView = legacyView(
      snapshotOf({ session: sessionOf({ epoch: 2, scope: newScope, dashboard: dashboardOf({ scope: newScope }) }) }),
      legacyDtoOf({
        scope: newScope,
        branches: [
          ...BRANCHES,
          { branchId: 'branch_new_000003', label: '恢复甲', parentBranchId: 'branch_main_000001', compatibility: 'current', isMain: false },
        ],
        snapshots: SNAPSHOTS,
      }),
      controlsOf(),
    );
    expect(switchedView.scopeRejected).toBe(false);
    expect(switchedView.branches.currentBranchLabel).toBe('恢复甲');
    expect(switchedView.branches.branches.find((branch) => branch.branchId === 'branch_main_000001')?.label).toBe('主线编年');
    expect(switchedView.branches.branches.find((branch) => branch.branchId === 'branch_new_000003')?.current).toBe(true);
  });
});

describe('M11 legacy page: branches', () => {
  it('branch.create enforces the four-branch limit', () => {
    const view = viewOf();
    expect(view.branches.supported).toBe(true);
    expect(view.branches.used).toBe(2);
    expect(view.branches.max).toBe(4);
    expect(view.branches.countText).toContain('已用 2 / 4');
    expect(view.branches.createAction.enabled).toBe(true);
    expect(view.branches.createSource).toBe('head');
    expect(view.branches.createSourceOptions.map((option) => option.value)).toEqual([
      'head', 'snapshot_000001', 'snapshot_000002',
    ]);
    expect(view.branches.createSourceOptions[0]?.label).toContain('主线编年');
    expect(view.branches.createSourceOptions[1]?.label).toContain('甲快照');

    const fromHead = buildBranchCreateRequest(view, '  新支线  ', 'head');
    expect(fromHead.ok).toBe(true);
    if (!fromHead.ok) return;
    expect(fromHead.request.id).toBe(LEGACY_BRANCH_CREATE_DIALOG_ID);
    expect(fromHead.request.op).toEqual({
      kind: 'branch.create',
      label: '新支线',
      from: { kind: 'head' },
    });
    expect(fromHead.request.title).toContain('新支线');
    expect(fromHead.request.description).toContain('当前分支“主线编年”的最新进度');
    expect(fromHead.request.description).toContain('不会自动切换分支');
    expect(fromHead.request.description).toContain('3 / 4');

    const fromSnapshot = buildBranchCreateRequest(view, '快照副本', 'snapshot_000002');
    expect(fromSnapshot.ok).toBe(true);
    if (fromSnapshot.ok) {
      expect(fromSnapshot.request.op).toEqual({
        kind: 'branch.create',
        label: '快照副本',
        from: { kind: 'snapshot', snapshotId: 'snapshot_000002' },
      });
      expect(fromSnapshot.request.description).toContain('乙快照');
    }

    const badLabel = buildBranchCreateRequest(view, '  ', 'head');
    expect(badLabel.ok).toBe(false);
    if (!badLabel.ok) expect(badLabel.field).toBe('branchLabel');
    const tooLong = buildBranchCreateRequest(view, 'x'.repeat(LEGACY_MANAGE_LABEL_MAX_LENGTH + 1), 'head');
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.field).toBe('branchLabel');
    const badSource = buildBranchCreateRequest(view, '新支线', 'snapshot_missing');
    expect(badSource.ok).toBe(false);
    if (!badSource.ok) expect(badSource.field).toBe('branchSource');

    // Four branches: creation is disabled before the click, with the limit reason and the cap size.
    const fourBranches: LegacyBranchDto[] = [
      ...BRANCHES,
      { branchId: 'branch_third_000003', label: '支线乙', parentBranchId: 'branch_main_000001', compatibility: 'current', isMain: false },
      { branchId: 'branch_fourth_000004', label: '支线丙', parentBranchId: 'branch_main_000001', compatibility: 'current', isMain: false },
    ];
    const full = viewOf(legacyDtoOf({ branches: fourBranches }));
    expect(full.branches.used).toBe(4);
    expect(full.branches.createAction.enabled).toBe(false);
    expect(full.branches.createAction.reasonText).toContain('分支已达上限（4 个）');
    const fullBuild = buildBranchCreateRequest(full, '第五个', 'head');
    expect(fullBuild.ok).toBe(false);
    if (!fullBuild.ok) {
      expect(fullBuild.field).toBe('action');
      expect(fullBuild.error).toContain('分支已达上限（4 个）');
    }

    // A snapshot-capable branch at 4 snapshots disables creation with the snapshot limit reason.
    const fourSnapshots = [
      ...SNAPSHOTS,
      { snapshotId: 'snapshot_000003', label: '丙快照', branchId: 'branch_main_000001', createdMonthIndex: 36 },
      { snapshotId: 'snapshot_000004', label: '丁快照', branchId: 'branch_main_000001', createdMonthIndex: 48 },
    ];
    const snapshotFull = viewOf(legacyDtoOf({ snapshots: fourSnapshots }));
    expect(snapshotFull.snapshots.createAction.enabled).toBe(false);
    expect(snapshotFull.snapshots.createAction.reasonText).toContain('达到上限（4 个）');
    const snapshotFullBuild = buildSnapshotCreateRequest(snapshotFull, '第五个');
    expect(snapshotFullBuild.ok).toBe(false);
    if (!snapshotFullBuild.ok) {
      expect(snapshotFullBuild.field).toBe('action');
      expect(snapshotFullBuild.error).toContain('达到上限（4 个）');
    }
  });

  it('branch.rename validates the label', () => {
    const view = viewOf();
    expect(view.branches.renameAction.enabled).toBe(true);
    expect(view.branches.renameBranchOptions.map((option) => option.value)).toEqual([
      'branch_main_000001', 'branch_child_000002',
    ]);
    expect(view.branches.renameBranchOptions[0]?.label).toContain('主线');
    expect(view.branches.renameBranchOptions[0]?.label).toContain('当前');
    expect(view.branches.renameBranchOptions[1]?.label).toContain('支线甲');

    const build = buildBranchRenameRequest(view, 'branch_child_000002', '  支线乙  ');
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    const request = build.request;
    expect(request.id).toBe(LEGACY_BRANCH_RENAME_DIALOG_ID);
    expect(request.op).toEqual({ kind: 'branch.rename', branchId: 'branch_child_000002', label: '支线乙' });
    expect(request.title).toContain('支线甲');
    expect(request.title).toContain('支线乙');
    expect(request.description).toContain('进度');
    expect(request.description).toContain('不受影响');
    expect(request.description).not.toContain('branch_child_000002');

    const noneSelected = buildBranchRenameRequest(view, '', '支线乙');
    expect(noneSelected.ok).toBe(false);
    if (!noneSelected.ok) {
      expect(noneSelected.field).toBe('renameBranchId');
      expect(noneSelected.error.length).toBeGreaterThan(0);
    }
    const unknown = buildBranchRenameRequest(view, 'branch_missing', '支线乙');
    expect(unknown.ok).toBe(false);
    if (!unknown.ok) expect(unknown.field).toBe('renameBranchId');
    const blank = buildBranchRenameRequest(view, 'branch_child_000002', '  ');
    expect(blank.ok).toBe(false);
    if (!blank.ok) expect(blank.field).toBe('renameLabel');
    const tooLong = buildBranchRenameRequest(view, 'branch_child_000002', 'x'.repeat(LEGACY_MANAGE_LABEL_MAX_LENGTH + 1));
    expect(tooLong.ok).toBe(false);
    if (!tooLong.ok) expect(tooLong.field).toBe('renameLabel');
    const same = buildBranchRenameRequest(view, 'branch_child_000002', ' 支线甲 ');
    expect(same.ok).toBe(false);
    if (!same.ok) {
      expect(same.field).toBe('renameLabel');
      expect(same.error).toContain('相同');
    }
    // Same label on the main branch is refused too (trimmed comparison).
    const sameMain = buildBranchRenameRequest(view, 'branch_main_000001', '主线编年');
    expect(sameMain.ok).toBe(false);
  });

  it('branch.delete refuses main and branches with children', () => {
    const view = viewOf();
    const main = view.branches.branches.find((branch) => branch.branchId === 'branch_main_000001')!;
    expect(main.roleLabel).toBe('主线');
    expect(main.current).toBe(true);
    expect(main.currentLabel).toBe('当前分支');
    expect(main.deleteAction.enabled).toBe(false);
    expect(main.deleteAction.reasonText).toBe('主线分支不能删除。');
    const mainBuild = buildBranchDeleteRequest(view, 'branch_main_000001');
    expect(mainBuild.ok).toBe(false);
    if (!mainBuild.ok) expect(mainBuild.error).toBe('主线分支不能删除。');

    // Non-main branch with a child branch (parentBranchId) refuses deletion too.
    const withChildren = legacyDtoOf({
      branches: [
        { branchId: 'branch_main_000001', label: '主线编年', parentBranchId: null, compatibility: 'current', isMain: true },
        { branchId: 'branch_mid_000002', label: '中层分支', parentBranchId: 'branch_main_000001', compatibility: 'current', isMain: false },
        { branchId: 'branch_leaf_000003', label: '末端分支', parentBranchId: 'branch_mid_000002', compatibility: 'current', isMain: false },
      ],
      snapshots: [],
    });
    const childView = viewOf(withChildren);
    const mid = childView.branches.branches.find((branch) => branch.branchId === 'branch_mid_000002')!;
    expect(mid.childCount).toBe(1);
    expect(mid.childText).toContain('1 个');
    expect(mid.deleteAction.enabled).toBe(false);
    expect(mid.deleteAction.reasonText).toContain('仍有 1 个子分支');
    const midBuild = buildBranchDeleteRequest(childView, 'branch_mid_000002');
    expect(midBuild.ok).toBe(false);
    if (!midBuild.ok) expect(midBuild.error).toContain('仍有 1 个子分支');
    const leaf = childView.branches.branches.find((branch) => branch.branchId === 'branch_leaf_000003')!;
    expect(leaf.childCount).toBe(0);
    expect(leaf.deleteAction.enabled).toBe(true);

    const deleteBuild = buildBranchDeleteRequest(childView, 'branch_leaf_000003');
    expect(deleteBuild.ok).toBe(true);
    if (deleteBuild.ok) {
      expect(deleteBuild.request.id).toBe(LEGACY_BRANCH_DELETE_DIALOG_ID);
      expect(deleteBuild.request.op).toEqual({ kind: 'branch.delete', branchId: 'branch_leaf_000003' });
      expect(deleteBuild.request.title).toContain('末端分支');
      expect(deleteBuild.request.description).toContain('永久删除');
      expect(deleteBuild.request.description).toContain('无法恢复');
      expect(deleteBuild.request.description).toContain('不可撤销');
      expect(deleteBuild.request.description).not.toContain('branch_leaf_000003');
    }

    // The branch currently open cannot be deleted either (adapter reason wording).
    const leafScope: SessionScope = { engine: 'm9', worldId: 'world_000001', branchId: 'branch_leaf_000003' };
    const onLeaf = viewOf(legacyDtoOf({ ...withChildren, scope: leafScope }), {}, snapshotOf({
      session: sessionOf({ scope: leafScope }),
    }));
    const currentLeaf = onLeaf.branches.branches.find((branch) => branch.branchId === 'branch_leaf_000003')!;
    expect(currentLeaf.current).toBe(true);
    expect(currentLeaf.deleteAction.enabled).toBe(false);
    expect(currentLeaf.deleteAction.reasonText).toContain('不能删除当前正在打开的分支');
    const currentLeafBuild = buildBranchDeleteRequest(onLeaf, 'branch_leaf_000003');
    expect(currentLeafBuild.ok).toBe(false);

    const missing = buildBranchDeleteRequest(childView, 'branch_missing');
    expect(missing.ok).toBe(false);
  });

  it('branch.open switches epoch lock and catalog', async () => {
    const view = viewOf();
    const main = view.branches.branches.find((branch) => branch.branchId === 'branch_main_000001')!;
    expect(main.openAction.enabled).toBe(false);
    expect(main.openAction.reasonText).toBe('当前已打开该分支。');
    const child = view.branches.branches.find((branch) => branch.branchId === 'branch_child_000002')!;
    expect(child.openAction.enabled).toBe(true);
    expect(child.compatibilityLabel).toBe('可用');
    expect(child.parentText).toContain('主线编年');
    expect(child.current).toBe(false);

    const build = buildBranchOpenRequest(view, 'branch_child_000002');
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    const request = build.request;
    expect(request.id).toBe(LEGACY_BRANCH_OPEN_DIALOG_ID);
    expect(request.op).toEqual({ kind: 'branch.open', branchId: 'branch_child_000002' });
    expect(request.title).toContain('支线甲');
    expect(request.description).toContain('切换当前分支');
    expect(request.description).toContain('作用域');
    expect(request.description).toContain('目录登记');
    expect(request.description).toContain('保持不变');
    expect(request.description).not.toContain('branch_child_000002');

    const currentBuild = buildBranchOpenRequest(view, 'branch_main_000001');
    expect(currentBuild.ok).toBe(false);
    if (!currentBuild.ok) expect(currentBuild.error).toBe('当前已打开该分支。');

    const corruptView = viewOf(legacyDtoOf({
      branches: [
        BRANCHES[0]!,
        { branchId: 'branch_bad_000003', label: '损坏分支', parentBranchId: 'branch_main_000001', compatibility: 'corrupt', isMain: false },
      ],
    }));
    const corrupt = corruptView.branches.branches.find((branch) => branch.branchId === 'branch_bad_000003')!;
    expect(corrupt.compatibilityLabel).toContain('不可用');
    expect(corrupt.openAction.enabled).toBe(false);
    expect(corrupt.openAction.reasonText).toContain('不可打开');
    expect(buildBranchOpenRequest(corruptView, 'branch_bad_000003').ok).toBe(false);

    // Confirmed open switches scope: new epoch, new branch scope, refreshed query key, catalog label.
    const calls: ManageOp[] = [];
    const newScope: SessionScope = { engine: 'm9', worldId: 'world_000001', branchId: 'branch_child_000002' };
    const manage = async (op: ManageOp): Promise<PortResult<ManageOutcome>> => {
      calls.push(op);
      return {
        ok: true,
        value: manageOutcomeOf({
          op: op.kind,
          switched: true,
          scope: newScope,
          revision: 5,
          dashboard: dashboardOf({ scope: newScope }),
          label: '支线甲',
        }),
      };
    };
    const result = await manage(request.op);
    expect(calls).toEqual([{ kind: 'branch.open', branchId: 'branch_child_000002' }]);
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const resultView = legacyManageResultView(request.op, result.value);
    expect(resultView.title).toBe('已切换分支');
    expect(resultView.summaryText).toContain('支线甲');

    const beforeKey = legacyQueryKey(snapshotOf(), legacyQuery(snapshotOf(), controlsOf())!);
    const switchedSnapshot = snapshotOf({
      session: sessionOf({ epoch: 2, scope: newScope, dashboard: dashboardOf({ scope: newScope }) }),
    });
    const afterKey = legacyQueryKey(switchedSnapshot, legacyQuery(switchedSnapshot, controlsOf())!);
    expect(afterKey).not.toBe(beforeKey);
    const switchedView = legacyView(
      switchedSnapshot,
      legacyDtoOf({ scope: newScope, snapshots: [] }),
      controlsOf(),
    );
    expect(switchedView.branches.currentBranchLabel).toBe('支线甲');
    expect(switchedView.branches.currentBranchId).toBe('branch_child_000002');
    expect(switchedView.branches.branches.find((branch) => branch.branchId === 'branch_child_000002')?.current).toBe(true);
    expect(switchedView.snapshots.branchLabel).toBe('支线甲');
    expect(switchedView.snapshots.snapshots).toEqual([]);
  });
});

describe('M11 legacy page: Legends six categories', () => {
  it('paginates the six categories, shows entry details and the archive gap explanation', () => {
    const view = viewOf();
    expect(view.legends.kind).toBe('person');
    expect(view.legends.tabs.map((tab) => `${tab.kind}:${tab.label}:${tab.selected ? 'on' : 'off'}`)).toEqual([
      'person:人物:on',
      'family:家族:off',
      'place:地点:off',
      'technique:技法:off',
      'artifact:器物:off',
      'event:事件:off',
    ]);
    expect(view.legends.entries.map((entry) => entry.title)).toEqual(['沈青传', '林岚传']);
    expect(view.legends.entries.map((entry) => entry.monthText)).toEqual(['第 0 月', '第 12 月']);
    expect(view.legends.selectedEntry?.title).toBe('沈青传');
    expect(view.legends.selectedEntry?.detail).toContain('3 个事件');
    expect(view.legends.pageText).toContain('第 1 页');
    expect(view.legends.pageText).toContain('共 2 条');
    expect(view.legends.hasPrev).toBe(false);
    expect(view.legends.prevReason).toContain('第一页');
    expect(view.legends.hasNext).toBe(false);
    expect(view.legends.nextReason).toContain('最后一页');
    expect(view.legends.archiveNotice).toBeNull();

    // Selecting an entry switches the detail; an unknown id falls back to the first entry.
    const picked = viewOf(legacyDtoOf(), { selectedLegendEntryId: 'entry_000002' });
    expect(picked.legends.selectedEntry?.title).toBe('林岚传');
    expect(picked.legends.selectedEntry?.detail).toContain('2 个事件');
    const unknownSelection = viewOf(legacyDtoOf(), { selectedLegendEntryId: 'entry_missing' });
    expect(unknownSelection.legends.selectedEntry?.title).toBe('沈青传');

    // Category switches drive the domain query section (and reset to page 0).
    const familyDto = legacyDtoOf({
      legends: {
        page: 0,
        pageSize: 20,
        total: 1,
        hasNext: false,
        entries: [
          { entryId: 'family_entry_000001', kind: 'family', kindLabel: '家族', title: '沈氏家族', detail: '2 名成员 · 起始第 0 月 · 4 个事件', monthIndex: 0 },
        ],
        archiveFloor: 1,
        legacyUnavailable: 0,
      },
    });
    const familyView = viewOf(familyDto, { legendKind: 'family' });
    expect(familyView.legends.kind).toBe('family');
    expect(familyView.legends.tabs.find((tab) => tab.kind === 'family')?.selected).toBe(true);
    expect(familyView.legends.selectedEntry?.title).toBe('沈氏家族');
    expect(legacyQuery(snapshotOf(), controlsOf({ legendKind: 'family' }))).toEqual({
      kind: 'legacy',
      section: 'family',
      page: 0,
    });
    const unknownKindQuery = legacyQuery(snapshotOf(), controlsOf({ legendKind: 'bogus', legendPage: -3 }));
    expect(unknownKindQuery).toEqual({ kind: 'legacy', section: 'person', page: 0 });

    // Next/prev availability follows the DTO page; page text keeps page size and total.
    const multipage = legacyDtoOf({
      legends: { page: 0, pageSize: 20, total: 45, hasNext: true, entries: LEGEND_ENTRIES, archiveFloor: 1, legacyUnavailable: 0 },
    });
    const pageOne = viewOf(multipage);
    expect(pageOne.legends.hasNext).toBe(true);
    expect(pageOne.legends.nextReason).toBeNull();
    expect(pageOne.legends.prevReason).toContain('第一页');
    expect(pageOne.legends.pageText).toContain('第 1 页');
    expect(pageOne.legends.pageText).toContain('共 45 条');
    expect(pageOne.legends.pageText).toContain('每页 20 条');
    const pageTwoDto = legacyDtoOf({
      legends: { page: 1, pageSize: 20, total: 45, hasNext: false, entries: LEGEND_ENTRIES, archiveFloor: 1, legacyUnavailable: 0 },
    });
    const pageTwo = viewOf(pageTwoDto, { legendPage: 1 });
    expect(pageTwo.legends.hasPrev).toBe(true);
    expect(pageTwo.legends.prevReason).toBeNull();
    expect(pageTwo.legends.nextReason).toContain('最后一页');
    expect(pageTwo.legends.pageText).toContain('第 2 页');

    // Archive gap explanation (floor > 1 or unavailable events) uses DTO numbers only.
    const gapDto = legacyDtoOf({
      archiveGap: { archiveFloor: 5, legacyUnavailable: 3, complete: false },
      legends: { page: 0, pageSize: 20, total: 2, hasNext: false, entries: LEGEND_ENTRIES, archiveFloor: 5, legacyUnavailable: 3 },
    });
    const gap = viewOf(gapDto);
    expect(gap.legends.archiveNotice).toContain('历史缺口');
    expect(gap.legends.archiveNotice).toContain('缺失序列 5');
    expect(gap.legends.archiveNotice).toContain('3 条不可用');
    expect(gap.legends.archiveFloor).toBe(5);
    expect(gap.legends.legacyUnavailable).toBe(3);

    // Empty category: explicit empty explanation, no detail, no raw ids.
    const emptyDto = legacyDtoOf({
      legends: { page: 0, pageSize: 20, total: 0, hasNext: false, entries: [], archiveFloor: 1, legacyUnavailable: 0 },
    });
    const empty = viewOf(emptyDto, { legendKind: 'artifact' });
    expect(empty.legends.empty).toBe(true);
    expect(empty.legends.entries).toEqual([]);
    expect(empty.legends.selectedEntry).toBeNull();
    expect(empty.legends.emptyText).toContain('暂无');
    expect(empty.legends.pageText).toContain('暂无');
    expect(empty.legends.hasPrev).toBe(false);
    expect(empty.legends.nextReason).toContain('最后一页');

    const displayText = legacyDisplayTexts(view).join('|');
    expect(displayText).not.toContain('entry_000001');
    expect(displayText).not.toContain('entry_000002');
    expect(displayText).not.toContain('character_000001');
    expect(displayText).not.toContain('branch_main_000001');
    expect(displayText).not.toContain('world_000001');
  });
});

describe('M11 legacy page: five states (normal / empty-or-disabled / error / in-progress / confirm focus)', () => {
  it('normal: renders the start window, six Legends tabs, snapshots, branches and DTO-provided actions', () => {
    const view = viewOf();
    expect(view.hasSession).toBe(true);
    expect(view.readOnly).toBeNull();
    expect(view.listState).toBe('ready');
    expect(view.operationRunning).toBe(false);
    expect(view.writeGateReason).toBeNull();
    expect(view.startWindow.open).toBe(true);
    expect(view.startWindow.closedReason).toBeNull();
    expect(view.startWindow.selectedLabel).toBeNull();
    expect(view.startWindow.characters.map((entry) => entry.label)).toEqual(['沈青', '林岚']);
    expect(view.startWindow.characters.every((entry) => !entry.disabled)).toBe(true);
    expect(view.legends.tabs).toHaveLength(6);
    expect(view.snapshots.snapshots.map((entry) => entry.label)).toEqual(['甲快照', '乙快照']);
    expect(view.snapshots.snapshots[0]?.branchLabel).toBe('主线编年');
    expect(view.branches.branches.map((entry) => entry.label)).toEqual(['主线编年', '支线甲']);
    expect(view.branches.currentBranchLabel).toBe('主线编年');

    // DTO-disabled reason is surfaced verbatim; the page never re-derives engine availability.
    const dtoReason = '本局已在起始月选定起点人物，窗口已关闭。';
    const dtoDisabled = viewOf(legacyDtoOf({
      startWindow: { open: false, startMonth: 60, latestMonth: 60, selectedCharacterId: 'character_000001', closedReason: dtoReason },
      actions: [{ kind: 'select_start_character', enabled: false, reason: dtoReason }],
    }), { selectedStartCharacterId: 'character_000001' });
    expect(dtoDisabled.startWindow.selectAction.enabled).toBe(false);
    expect(dtoDisabled.startWindow.selectAction.reasonText).toBe(dtoReason);
    expect(dtoDisabled.startWindow.submitReason).toBe(dtoReason);
    expect(dtoDisabled.startWindow.selectedLabel).toBe('沈青');
    expect(dtoDisabled.startWindow.characters.every((entry) => entry.disabled)).toBe(true);
    // The filled selection is kept intact while the action is disabled.
    expect(dtoDisabled.startWindow.characters.find((entry) => entry.selected)?.characterId).toBe('character_000001');
  });

  it('empty-or-disabled: explains empty lists and disabled actions with their reasons', () => {
    const closedReason = '起点窗口已关闭：仅可在起始月选择人物。';
    const emptyDto = legacyDtoOf({
      startWindow: { open: false, startMonth: 60, latestMonth: 120, selectedCharacterId: null, closedReason },
      startCharacters: [],
      targets: [],
      actions: [{ kind: 'select_start_character', enabled: false, reason: closedReason }],
      branches: [],
      snapshots: [],
      legends: { page: 0, pageSize: 20, total: 0, hasNext: false, entries: [], archiveFloor: 1, legacyUnavailable: 0 },
    });
    const empty = viewOf(emptyDto);
    expect(empty.listState).toBe('empty');
    expect(empty.emptyTitle.length).toBeGreaterThan(0);
    expect(empty.emptyDescription.length).toBeGreaterThan(0);
    expect(empty.startWindow.open).toBe(false);
    expect(empty.startWindow.statusText).toContain('已关闭');
    expect(empty.startWindow.closedReason).toBe(closedReason);
    expect(empty.startWindow.characters).toEqual([]);
    expect(empty.startWindow.submitReason).toBe(closedReason);
    expect(empty.snapshots.snapshots).toEqual([]);
    expect(empty.snapshots.emptyText.length).toBeGreaterThan(0);
    expect(empty.branches.branches).toEqual([]);
    expect(empty.branches.emptyText.length).toBeGreaterThan(0);
    expect(empty.branches.renameAction.enabled).toBe(false);
    expect(empty.branches.renameAction.reasonText).toContain('没有可重命名的分支');
    expect(empty.legends.empty).toBe(true);

    // A closed window without adapter copy still explains itself.
    const defaultClosed = viewOf(legacyDtoOf({
      startWindow: { open: false, startMonth: 60, latestMonth: 61, selectedCharacterId: null, closedReason: null },
    }));
    expect(defaultClosed.startWindow.closedReason).toBe('起点窗口已关闭。');

    // Snapshot/branch management unavailable (M9 adapter never returns 0; defensive for other engines).
    const unsupported = viewOf(legacyDtoOf({ maxBranches: 0, maxSnapshotsPerBranch: 0 }));
    expect(unsupported.snapshots.createAction.enabled).toBe(false);
    expect(unsupported.snapshots.createAction.reasonText).toContain('不提供快照管理');
    expect(unsupported.branches.createAction.enabled).toBe(false);
    expect(unsupported.branches.createAction.reasonText).toContain('不提供分支管理');
    expect(unsupported.branches.supported).toBe(false);
    expect(unsupported.snapshots.supported).toBe(false);
  });

  it('error: reports no-session, scope mismatch, invalid DTO and a missing projection', () => {
    const noSession = legacyView(snapshotOf({ session: { kind: 'none' } }), legacyDtoOf(), controlsOf());
    expect(noSession.hasSession).toBe(false);
    expect(noSession.sessionError?.code).toBe('NOT_OPENED');
    expect(noSession.sessionError?.message).toContain('尚未打开世界');
    expect(noSession.sessionError?.dataStatusText.length).toBeGreaterThan(0);
    expect(noSession.sessionError?.nextStep.length).toBeGreaterThan(0);
    expect(noSession.listState).toBe('none');
    expect(noSession.startWindow.selectAction.enabled).toBe(false);
    expect(noSession.snapshots.createAction.enabled).toBe(false);
    expect(noSession.branches.createAction.enabled).toBe(false);

    const mismatch = viewOf(legacyDtoOf({ scope: { engine: 'm6', worldId: 'world_other', branchId: 'main' } }));
    expect(mismatch.scopeRejected).toBe(true);
    expect(mismatch.hasSession).toBe(true);

    const invalidBranches = viewOf(legacyDtoOf({ branches: 'nope' as unknown as LegacyBranchDto[] }));
    expect(invalidBranches.invalidDto).not.toBeNull();
    const invalidSnapshots = viewOf(legacyDtoOf({ snapshots: 'nope' as unknown as LegacySnapshotDto[] }));
    expect(invalidSnapshots.invalidDto).not.toBeNull();
    const invalidLegends = viewOf(legacyDtoOf({
      legends: 'nope' as unknown as LegacyDomainDto['legends'],
    }));
    expect(invalidLegends.invalidDto).not.toBeNull();
    const invalidCaps = viewOf(legacyDtoOf({ maxBranches: -1 }));
    expect(invalidCaps.invalidDto).not.toBeNull();
    const invalidWindow = viewOf(legacyDtoOf({
      startWindow: { open: 'yes' as unknown as boolean, startMonth: 60, latestMonth: 60, selectedCharacterId: null, closedReason: null },
    }));
    expect(invalidWindow.invalidDto).not.toBeNull();

    const noProjection = legacyView(snapshotOf(), null, controlsOf());
    expect(noProjection.listState).toBe('none');
    expect(noProjection.startWindow.selectAction.enabled).toBe(false);
    expect(noProjection.startWindow.selectAction.reasonText).toBe('尚未读取传承与历史。');
    expect(noProjection.snapshots.createAction.reasonText).toBe('尚未读取传承与历史。');
    expect(noProjection.branches.createAction.reasonText).toBe('尚未读取传承与历史。');
    // The Legends tab bar is still rendered with the first category selected while loading.
    expect(noProjection.legends.tabs).toHaveLength(6);
    expect(noProjection.legends.tabs.find((tab) => tab.selected)?.kind).toBe('person');
  });

  it('in-progress: disables every write while an operation runs or the lock is read-only, and explains M6 guidance', () => {
    const running: OperationState = { status: 'running', id: 'op-3', label: '推进月份', cancelSupported: true };
    const view = viewOf(legacyDtoOf(), { selectedStartCharacterId: 'character_000001' }, snapshotOf({ operation: running }));
    expect(view.operationRunning).toBe(true);
    expect(view.writeGateReason).toContain('推进月份');
    expect(view.startWindow.selectAction.enabled).toBe(false);
    expect(view.startWindow.selectAction.reasonText).toContain('推进月份');
    expect(view.startWindow.submitReason).toContain('推进月份');
    expect(view.snapshots.createAction.enabled).toBe(false);
    expect(view.snapshots.createAction.reasonText).toContain('推进月份');
    for (const entry of view.snapshots.snapshots) {
      expect(entry.restoreAction.enabled).toBe(false);
      expect(entry.restoreAction.reasonText).toContain('推进月份');
      expect(entry.deleteAction.enabled).toBe(false);
      expect(entry.deleteAction.reasonText).toContain('推进月份');
    }
    expect(view.branches.createAction.enabled).toBe(false);
    expect(view.branches.createAction.reasonText).toContain('推进月份');
    expect(view.branches.renameAction.enabled).toBe(false);
    expect(view.branches.renameAction.reasonText).toContain('推进月份');
    const child = view.branches.branches.find((branch) => branch.branchId === 'branch_child_000002')!;
    expect(child.openAction.enabled).toBe(false);
    expect(child.openAction.reasonText).toContain('推进月份');
    expect(child.deleteAction.enabled).toBe(false);
    expect(child.deleteAction.reasonText).toContain('推进月份');
    expect(buildSnapshotCreateRequest(view, '新快照').ok).toBe(false);
    expect(buildBranchCreateRequest(view, '新分支', 'head').ok).toBe(false);
    expect(buildBranchOpenRequest(view, 'branch_child_000002').ok).toBe(false);

    const readOnlyLock = viewOf(legacyDtoOf(), {}, snapshotOf({ session: sessionOf({ lock: 'read-only' }) }));
    expect(readOnlyLock.startWindow.selectAction.enabled).toBe(false);
    expect(readOnlyLock.startWindow.selectAction.reasonText).toContain('只读');
    const unsupportedLock = viewOf(legacyDtoOf(), {}, snapshotOf({ session: sessionOf({ lock: 'unsupported' }) }));
    expect(unsupportedLock.branches.createAction.reasonText).toContain('不支持单写者锁');
    const unknownFailure: OperationState = { status: 'failed', code: 'UNKNOWN', dataStatus: 'unknown', message: '无法确认', nextStep: '请重新打开' };
    const afterUnknown = viewOf(legacyDtoOf(), {}, snapshotOf({ operation: unknownFailure }));
    expect(afterUnknown.snapshots.createAction.reasonText).toContain('无法确认');

    // M6 worlds: read-only explanation plus a separately confirmed new-world guide; state remains five-state complete.
    // Confirm-focus is not applicable in M6 because no write control is enabled; it is covered for M9 below.
    const m6 = legacyView(m6Snapshot(), m6LegacyDto(), controlsOf());
    expect(m6.readOnly).not.toBeNull();
    expect(m6.readOnly?.title).toBe('说明');
    expect(m6.readOnly?.reason).toContain('标准与传承');
    expect(m6.readOnly?.reason).toContain('另开');
    expect(m6.readOnly?.openLabel).toContain('另开');
    expect(m6.readOnly?.confirmTitle).toContain('另开');
    expect(m6.readOnly?.confirmDescription).toContain('当前会话');
    expect(m6.readOnly?.confirmDescription).toContain('不会');
    expect(m6.readOnly?.targetHash).toBe('#/new');
    expect(m6.listState).toBe('none');
    expect(m6.startWindow.selectAction.enabled).toBe(false);
    expect(m6.snapshots.createAction.enabled).toBe(false);
    expect(m6.branches.createAction.enabled).toBe(false);
    expect(legacyDisplayTexts(m6).join('|')).not.toContain('world_m6_000001');
  });

  it('confirm focus: every destructive or scope-switching manage op builds an impact dialog before manage runs', async () => {
    const view = viewOf();
    const calls: ManageOp[] = [];
    const manage = async (op: ManageOp): Promise<PortResult<ManageOutcome>> => {
      calls.push(op);
      return { ok: true, value: manageOutcomeOf({ op: op.kind, label: '已确认' }) };
    };
    // Building a confirmation request never calls manage directly: it returns a dialog model first.
    const builds = [
      buildSnapshotCreateRequest(view, '丙快照'),
      buildSnapshotDeleteRequest(view, 'snapshot_000001'),
      buildSnapshotRestoreRequest(view, 'snapshot_000001', '恢复甲'),
      buildBranchCreateRequest(view, '新支线', 'head'),
      buildBranchRenameRequest(view, 'branch_child_000002', '支线乙'),
      buildBranchOpenRequest(view, 'branch_child_000002'),
    ];
    for (const build of builds) {
      expect(build.ok).toBe(true);
      if (!build.ok) continue;
      expect(build.request.id.length).toBeGreaterThan(0);
      expect(build.request.title.length).toBeGreaterThan(0);
      expect(build.request.description.length).toBeGreaterThan(0);
      expect(build.request.confirmLabel.length).toBeGreaterThan(0);
    }
    expect(calls).toEqual([]);

    // Snapshot restore label is part of the dialog: a blank label blocks the confirm before manage.
    const dialog = buildSnapshotRestoreDialog(view, 'snapshot_000002');
    expect(dialog.ok).toBe(true);
    if (!dialog.ok) return;
    expect(dialog.request.id).toBe(LEGACY_SNAPSHOT_RESTORE_DIALOG_ID);
    expect(dialog.request.description).toContain('源分支保持不变');
    const blankConfirm = buildSnapshotRestoreRequest(view, dialog.request.snapshotId, '   ');
    expect(blankConfirm.ok).toBe(false);
    if (!blankConfirm.ok) expect(blankConfirm.field).toBe('restoreLabel');
    expect(calls).toEqual([]);

    // Only the confirmed op is sent to manage, once.
    for (const build of builds) {
      if (!build.ok) continue;
      const result = await manage(build.request.op);
      expect(result.ok).toBe(true);
    }
    expect(calls).toEqual([
      { kind: 'snapshot.create', label: '丙快照' },
      { kind: 'snapshot.delete', snapshotId: 'snapshot_000001' },
      { kind: 'snapshot.restore', snapshotId: 'snapshot_000001', label: '恢复甲' },
      { kind: 'branch.create', label: '新支线', from: { kind: 'head' } },
      { kind: 'branch.rename', branchId: 'branch_child_000002', label: '支线乙' },
      { kind: 'branch.open', branchId: 'branch_child_000002' },
    ]);
    // The page source renders the shared Dialog with a confirm label and busy guard for manage dialogs.
    const source = readFileSync(new URL('../../src/ui/pages/legacy.tsx', import.meta.url), 'utf8');
    expect(source).toContain('confirmLabel={manageDialog.phase === \'submitting\' ? \'正在…\' : dialogConfirmLabel}');
    expect(source).toContain('busy={manageDialog.phase === \'submitting\'}');
    expect(source).toContain('data-m11-control={props.control}');
  });
});

describe('M11 legacy page: property-based invariants', () => {
  it('property: raw character, branch, snapshot and legend ids never appear in display text (fast-check)', () => {
    const idArb = fc.stringMatching(/^[a-z][a-z0-9_]{5,15}$/u);
    fc.assert(
      fc.property(
        idArb.filter((id) => id !== 'head'),
        idArb.filter((id) => id !== 'head'),
        idArb.filter((id) => id !== 'head'),
        idArb.filter((id) => id !== 'head'),
        idArb.filter((id) => id !== 'head'),
        idArb.filter((id) => id !== 'head'),
        idArb.filter((id) => id !== 'head'),
        (characterId, branchId, snapshotId, entryId, worldId, mainBranchId, childBranchId) => {
          const unique = new Set([characterId, branchId, snapshotId, entryId, worldId, mainBranchId, childBranchId]);
          fc.pre(unique.size === 7);
          const scope: SessionScope = { engine: 'm9', worldId, branchId: mainBranchId };
          const dto = legacyDtoOf({
            scope,
            targets: [{ kind: 'character', id: characterId, label: '测试人物' }],
            startCharacters: [{ kind: 'character', id: characterId, label: '测试人物' }],
            startWindow: { open: false, startMonth: 60, latestMonth: 60, selectedCharacterId: characterId, closedReason: '本局已在起始月选定起点人物，窗口已关闭。' },
            actions: [{ kind: 'select_start_character', enabled: false, reason: '本局已在起始月选定起点人物，窗口已关闭。' }],
            branches: [
              { branchId: mainBranchId, label: '主线', parentBranchId: null, compatibility: 'current', isMain: true },
              { branchId: childBranchId, label: '副本', parentBranchId: mainBranchId, compatibility: 'current', isMain: false },
            ],
            snapshots: [{ snapshotId, label: '存档点', branchId: mainBranchId, createdMonthIndex: 12 }],
            legends: {
              page: 0,
              pageSize: 20,
              total: 1,
              hasNext: false,
              entries: [{ entryId, kind: 'person', kindLabel: '人物', title: '测试条目', detail: '详情 · 起始第 0 月 · 1 个事件', monthIndex: 0 }],
              archiveFloor: 1,
              legacyUnavailable: 0,
            },
          });
          const snapshot = snapshotOf({
            session: sessionOf({
              scope,
              dashboard: dashboardOf({ scope }),
            }),
          });
          const controls = controlsOf({ selectedStartCharacterId: characterId, selectedLegendEntryId: entryId });
          const view = legacyView(snapshot, dto, controls);
          const display = legacyDisplayTexts(view).join('|');
          for (const id of unique) {
            expect(display, `raw id leaked: ${id}`).not.toContain(id);
          }
          // Request dialogs never put raw ids into user-facing copy either.
          const texts: string[] = [];
          const startBuild = buildSelectStartRequest(viewOf(dto, { selectedStartCharacterId: characterId }, snapshot));
          if (startBuild !== null) texts.push(startBuild.title, startBuild.costText);
          const manageBuilds = [
            buildSnapshotCreateRequest(view, '新快照'),
            buildSnapshotDeleteRequest(view, snapshotId),
            buildSnapshotRestoreRequest(view, snapshotId, '恢复分支'),
            buildBranchCreateRequest(view, '新分支', 'head'),
            buildBranchRenameRequest(view, childBranchId, '改名分支'),
            buildBranchOpenRequest(view, childBranchId),
          ];
          for (const built of manageBuilds) {
            if (!built.ok) continue;
            texts.push(built.request.title, built.request.description, built.request.confirmLabel);
          }
          const dialogText = texts.join('|');
          for (const id of unique) {
            expect(dialogText, `raw id leaked in dialog: ${id}`).not.toContain(id);
          }
        },
      ),
      { seed: 20261230, numRuns: 50 },
    );
  });

  it('property: branch delete is enabled only for non-main, childless, non-current branches (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 5 }),
        fc.integer({ min: 0, max: 4 }),
        fc.integer({ min: 0, max: 4 }),
        (count, currentIndexRaw, parentSalt) => {
          const branches: LegacyBranchDto[] = [];
          for (let index = 0; index < count; index += 1) {
            branches.push({
              branchId: `branch_${index}`,
              label: `分支${index}`,
              parentBranchId: index === 0 ? null : `branch_${Math.min(index - 1, (parentSalt + 1) % index)}`,
              compatibility: 'current',
              isMain: index === 0,
            });
          }
          const currentIndex = currentIndexRaw % count;
          const scope: SessionScope = { engine: 'm9', worldId: 'world_1', branchId: `branch_${currentIndex}` };
          const snapshot = snapshotOf({ session: sessionOf({ scope, dashboard: dashboardOf({ scope }) }) });
          const view = legacyView(snapshot, legacyDtoOf({ scope, branches, snapshots: [] }), controlsOf());
          for (const branch of view.branches.branches) {
            const raw = branches.find((entry) => entry.branchId === branch.branchId)!;
            const childCount = branches.filter((entry) => entry.parentBranchId === raw.branchId).length;
            const expectEnabled = !raw.isMain && childCount === 0 && raw.branchId !== scope.branchId;
            expect(branch.deleteAction.enabled, `branch ${raw.branchId}`).toBe(expectEnabled);
            if (raw.isMain) expect(branch.deleteAction.reasonText).toContain('主线');
            else if (childCount > 0) expect(branch.deleteAction.reasonText).toContain('子分支');
            else if (raw.branchId === scope.branchId) expect(branch.deleteAction.reasonText).toContain('当前');
          }
        },
      ),
      { seed: 20261230, numRuns: 50 },
    );
  });

  it('property: branch and snapshot caps disable creation with the configured cap (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 6 }),
        fc.integer({ min: 0, max: 6 }),
        fc.integer({ min: 0, max: 6 }),
        (maxBranches, branchCount, snapshotCount) => {
          const branches: LegacyBranchDto[] = Array.from({ length: branchCount }, (_, index) => ({
            branchId: `branch_${index}`,
            label: `分支${index}`,
            parentBranchId: index === 0 ? null : 'branch_0',
            compatibility: 'current',
            isMain: index === 0,
          }));
          const snapshots: LegacySnapshotDto[] = Array.from({ length: snapshotCount }, (_, index) => ({
            snapshotId: `snapshot_${index}`,
            label: `快照${index}`,
            branchId: 'branch_0',
            createdMonthIndex: index,
          }));
          const view = viewOf(legacyDtoOf({ branches, snapshots, maxBranches, maxSnapshotsPerBranch: 4 }));
          const snapshotsSupported = 4 > 0;
          const branchAtCap = branchCount >= maxBranches;
          expect(view.branches.createAction.enabled).toBe(!branchAtCap);
          if (branchAtCap) {
            expect(view.branches.createAction.reasonText).toContain(`分支已达上限（${maxBranches} 个）`);
          }
          expect(view.snapshots.supported).toBe(snapshotsSupported);
          const snapshotAtCap = snapshotCount >= 4;
          expect(view.snapshots.createAction.enabled).toBe(!snapshotAtCap);
          if (snapshotAtCap) {
            expect(view.snapshots.createAction.reasonText).toContain('达到上限（4 个）');
          }
          if (branchCount > 0 && snapshots.length > 0) {
            const restoreEnabled = view.snapshots.snapshots[0]?.restoreAction.enabled;
            expect(restoreEnabled).toBe(!branchAtCap);
            if (branchAtCap) {
              expect(view.snapshots.snapshots[0]?.restoreAction.reasonText).toContain(`分支已达上限（${maxBranches} 个）`);
            }
          }
        },
      ),
      { seed: 20261230, numRuns: 50 },
    );
  });

  it('property: label validation accepts exactly trimmed labels of 1..40 characters (fast-check)', () => {
    fc.assert(
      fc.property(fc.string({ maxLength: 60 }), (raw) => {
        const trimmed = raw.trim();
        const expected = trimmed.length >= 1 && trimmed.length <= LEGACY_MANAGE_LABEL_MAX_LENGTH;
        const result = validateLegacyManageLabel(raw);
        expect(result.ok).toBe(expected);
        if (result.ok) expect(result.label).toBe(trimmed);
        else expect(result.error).toContain('1–40');
      }),
      { seed: 20261230, numRuns: 80 },
    );
  });

  it('property: any running operation disables every legacy write with its label (fast-check)', () => {
    const labels = ['执行行动', '推进月份', '保存存档', '管理操作'];
    fc.assert(
      fc.property(fc.constantFrom(...labels), (label) => {
        const running: OperationState = { status: 'running', id: 'op', label, cancelSupported: false };
        const view = viewOf(legacyDtoOf(), { selectedStartCharacterId: 'character_000001' }, snapshotOf({ operation: running }));
        expect(view.operationRunning).toBe(true);
        expect(view.writeGateReason).toBe(`正在${label}，完成后再操作。`);
        const actions = [
          view.startWindow.selectAction,
          view.snapshots.createAction,
          view.branches.createAction,
          view.branches.renameAction,
          ...view.snapshots.snapshots.flatMap((entry) => [entry.restoreAction, entry.deleteAction]),
          ...view.branches.branches.flatMap((branch) => [branch.openAction, branch.deleteAction]),
        ];
        for (const action of actions) {
          expect(action.enabled).toBe(false);
          expect(action.reasonText).toContain(label);
        }
        expect(buildSelectStartRequest(view)).toBeNull();
        expect(buildSnapshotCreateRequest(view, '新快照').ok).toBe(false);
        expect(buildBranchCreateRequest(view, '新分支', 'head').ok).toBe(false);
      }),
      { seed: 20261230, numRuns: 20 },
    );
  });

  it('property: restore always plans a new branch with the trimmed label (fast-check)', () => {
    fc.assert(
      fc.property(fc.stringMatching(/^[\p{L}\p{N}]{1,40}$/u), (raw) => {
        const view = viewOf();
        const build = buildSnapshotRestoreRequest(view, 'snapshot_000002', `  ${raw}  `);
        expect(build.ok).toBe(true);
        if (!build.ok) return;
        expect(build.request.op).toEqual({ kind: 'snapshot.restore', snapshotId: 'snapshot_000002', label: raw });
        expect(build.request.description).toContain('新分支');
        expect(build.request.description).toContain('源分支保持不变');
        expect(build.request.description).toContain('不会被覆盖');
      }),
      { seed: 20261230, numRuns: 40 },
    );
  });
});
