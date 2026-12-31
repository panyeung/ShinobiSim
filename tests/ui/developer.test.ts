import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { controlFor } from '../../tools/m11-smoke/action-ledger';
import type { PortResult } from '../../src/ui/adapters/port';
import type {
  DeveloperCharacterDto,
  DeveloperDomainDto,
  DomainActionDto,
  DomainTargetDto,
} from '../../src/ui/domains';
import type { UiIntent } from '../../src/ui/intents';
import type {
  DashboardDto,
  IntentOutcome,
  OperationState,
  PreflightResult,
  SessionScope,
  UiSession,
  UiSnapshot,
} from '../../src/ui/model';
import { Button } from '../../src/ui/parts/button';
import { Dialog } from '../../src/ui/parts/dialog';
import {
  createIntentDialogController,
  formatPreflightOdds,
  intentDialogView,
} from '../../src/ui/parts/intent-dialog';
import { ROUTE_REASON } from '../../src/ui/routes';
import DeveloperPage, {
  DEVELOPER_BIRTH_CONTROL,
  DEVELOPER_BIRTH_DIALOG_ID,
  DEVELOPER_FOCUS_CLEAR,
  DEVELOPER_FOCUS_CONTROL,
  DEVELOPER_FOCUS_DIALOG_ID,
  DEVELOPER_SANDBOX_CONTROL,
  DEVELOPER_SANDBOX_DIALOG_ID,
  DEVELOPER_SETTINGS_HASH,
  acceptDeveloperRead,
  beginDeveloperRead,
  buildBirthRequest,
  buildFocusRequest,
  buildSandboxRequest,
  defaultDeveloperControls,
  developerQuery,
  developerQueryKey,
  developerView,
  initialDeveloperReadState,
  selectDeveloperBirthLocation,
  selectDeveloperBirthTemplate,
  selectDeveloperFocus,
  setDeveloperLifespanScale,
  toggleDeveloperBirthParent,
  type DeveloperControls,
  type DeveloperReadState,
} from '../../src/ui/pages/developer';

type ActiveSession = Exclude<UiSession, { readonly kind: 'none' }>;

const SCOPE: SessionScope = { engine: 'm6', worldId: 'world_a', branchId: 'main' };
const M9_SCOPE: SessionScope = { engine: 'm9', worldId: 'world_b', branchId: 'main' };
const DTO_READONLY_REASON = '「标准与传承」世界仅只读展示该资料，不提供此操作；请改用「生涯与天下」玩法。';

const CHARACTERS: readonly DeveloperCharacterDto[] = [
  {
    characterId: 'character_000001',
    label: '沈青',
    templateId: 'shinobi-m5:template-villager',
    locationId: 'shinobi-m1:location-hidden-leaf',
    ageMonths: 240,
    status: 'living',
    controlled: true,
  },
  {
    characterId: 'character_000002',
    label: '林岚',
    templateId: 'shinobi-m5:template-villager',
    locationId: 'shinobi-m1:location-hidden-leaf',
    ageMonths: 120,
    status: 'living',
    controlled: false,
  },
];

const TEMPLATES: readonly DomainTargetDto[] = [
  { kind: 'template', id: 'shinobi-m5:template-villager', label: '村民' },
  { kind: 'template', id: 'shinobi-m5:template-warrior', label: '武者' },
];

const LOCATIONS: readonly DomainTargetDto[] = [
  { kind: 'location', id: 'shinobi-m1:location-hidden-leaf', label: '隐叶村' },
  { kind: 'location', id: 'shinobi-m1:location-river-crossing', label: '河畔渡口' },
];

const CREATE_BIRTH_ENABLED: DomainActionDto = { kind: 'create_birth', enabled: true, reason: null };
const SET_FOCUS_ENABLED: DomainActionDto = { kind: 'set_focus', enabled: true, reason: null };
const SANDBOX_ENABLED: DomainActionDto = { kind: 'set_sandbox_settings', enabled: true, reason: null };

function dash(scope: SessionScope = SCOPE, revision = 7): DashboardDto {
  return {
    scope,
    revision,
    month: 3,
    controlledCharacterId: 'character_000001',
    controlledCharacter: null,
    controlledActivityLabel: null,
    population: { livingCharacters: 2, totalCharacters: 2, settlementPopulation: 0 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
  };
}

function sessionOf(overrides: Partial<ActiveSession> = {}): ActiveSession {
  return {
    kind: 'm6',
    epoch: 1,
    scope: SCOPE,
    capabilities: ['career-combat', 'civilization'],
    revision: 7,
    dashboard: dash(),
    lock: 'owned',
    ...overrides,
  };
}

function m9SessionOf(overrides: Partial<ActiveSession> = {}): ActiveSession {
  return {
    kind: 'm9',
    epoch: 1,
    scope: M9_SCOPE,
    capabilities: ['standard-legacy'],
    revision: 7,
    dashboard: dash(M9_SCOPE),
    lock: 'owned',
    ...overrides,
  };
}

function snapshotOf(overrides: Partial<UiSnapshot> = {}): UiSnapshot {
  return {
    route: { id: 'developer', params: {} },
    session: sessionOf(),
    operation: { status: 'idle' },
    notices: [],
    prefs: { schemaVersion: 1, developer: true, motion: 'system', helpSeen: false },
    catalog: [],
    selection: { characterId: null },
    developer: true,
    ...overrides,
  };
}

function m9SnapshotOf(overrides: Partial<UiSnapshot> = {}): UiSnapshot {
  return snapshotOf({
    session: m9SessionOf(),
    prefs: { schemaVersion: 1, developer: true, motion: 'system', helpSeen: false },
    ...overrides,
  });
}

function developerDtoOf(overrides: Partial<DeveloperDomainDto> = {}): DeveloperDomainDto {
  return {
    domain: 'developer',
    scope: SCOPE,
    revision: 7,
    targets: [...TEMPLATES, ...LOCATIONS],
    actions: [CREATE_BIRTH_ENABLED, SET_FOCUS_ENABLED, SANDBOX_ENABLED],
    characters: CHARACTERS,
    templates: TEMPLATES,
    locations: LOCATIONS,
    lifespan: { minBp: 1_000, maxBp: 10_000, defaultBp: 10_000, currentBp: 10_000 },
    developerEnabled: true,
    ...overrides,
  };
}

function m9DeveloperDtoOf(overrides: Partial<DeveloperDomainDto> = {}): DeveloperDomainDto {
  return developerDtoOf({
    scope: M9_SCOPE,
    actions: [
      CREATE_BIRTH_ENABLED,
      { kind: 'set_focus', enabled: false, reason: DTO_READONLY_REASON },
      { kind: 'set_sandbox_settings', enabled: false, reason: DTO_READONLY_REASON },
    ],
    lifespan: { minBp: 1_000, maxBp: 10_000, defaultBp: 10_000, currentBp: null },
    ...overrides,
  });
}

function validBirth(): DeveloperControls['birth'] {
  return {
    templateId: 'shinobi-m5:template-villager',
    locationId: 'shinobi-m1:location-hidden-leaf',
    biologicalParentIds: ['character_000001'],
    socialParentIds: ['character_000002'],
  };
}

function controlsOf(overrides: Partial<DeveloperControls> = {}): DeveloperControls {
  return {
    birth: validBirth(),
    focusCharacterId: 'character_000002',
    lifespanScaleBp: '5000',
    ...overrides,
  };
}

function isVNode(value: unknown): value is { readonly type: unknown; readonly props: Record<string, unknown> } {
  return typeof value === 'object' && value !== null && 'type' in value && 'props' in value;
}

function findAll(node: unknown, predicate: (vnode: { type: unknown; props: Record<string, unknown> }) => boolean, out: { type: unknown; props: Record<string, unknown> }[] = []): { type: unknown; props: Record<string, unknown> }[] {
  if (Array.isArray(node)) {
    for (const item of node) findAll(item, predicate, out);
    return out;
  }
  if (!isVNode(node)) return out;
  if (predicate(node)) out.push(node);
  const children = node.props.children;
  if (children !== undefined) findAll(children, predicate, out);
  return out;
}

function textOf(node: unknown): string {
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (Array.isArray(node)) return node.map(textOf).join('');
  if (isVNode(node)) return textOf(node.props.children);
  return '';
}

function readOutcome(
  requestId: number,
  queryKey: string,
  result: PortResult<DeveloperDomainDto>,
): { requestId: number; queryKey: string; result: PortResult<DeveloperDomainDto> } {
  return { requestId, queryKey, result };
}

/* ------------------------------------------------------------------------- */
/* M10 regression coverage (kept, extended by M11)                           */
/* ------------------------------------------------------------------------- */

describe('M10 developer page: default-off guard (S1-10)', () => {
  it('exports a page component and a pure view-model', () => {
    expect(typeof DeveloperPage).toBe('function');
    expect(typeof developerView).toBe('function');
  });

  it('refuses to render sensitive content and points to settings while developer=false', () => {
    const view = developerView(snapshotOf({ developer: false }));
    expect(view.allowed).toBe(false);
    expect(view.omniscient).toBeNull();
    expect(view.session).toBeNull();
    expect(view.technical).toBeNull();
    expect(view.legacyEntry).toBeNull();
    expect(view.denial).not.toBeNull();
    expect(view.denial?.title).toBe('开发者模式未开启');
    expect(view.denial?.what).toContain('默认不加载');
    expect(view.denial?.what).toContain('拒绝');
    expect(view.denial?.dataStatus).toContain('未改动');
    expect(view.denial?.nextStep).toContain('设置');
    expect(view.denial?.code).toBe('DEVELOPER_OFF');
    expect(view.denial?.settingsHash).toBe(DEVELOPER_SETTINGS_HASH);
    expect(view.denial?.settingsLabel).toBe('前往设置');
  });

  it('denies even when a session exists and the legacy route was reached directly', () => {
    const view = developerView(snapshotOf({
      developer: false,
      prefs: { schemaVersion: 1, developer: false, motion: 'system', helpSeen: false },
      session: activeSession(),
    }));
    expect(view.allowed).toBe(false);
    expect(view.technical).toBeNull();
    expect(view.legacyEntry).toBeNull();
    expect(JSON.stringify({ omniscient: view.omniscient, session: view.session, technical: view.technical, legacyEntry: view.legacyEntry }))
      .toBe('{"omniscient":null,"session":null,"technical":null,"legacyEntry":null}');
  });

  it('never embeds a legacy view or links a legacy LOG from ordinary pages', () => {
    const on = developerView(snapshotOf());
    const off = developerView(snapshotOf({ developer: false }));
    expect(on.isolation.embedsLegacyView).toBe(false);
    expect(on.isolation.linksLegacyLogFromOrdinaryPages).toBe(false);
    expect(on.isolation.embedsEditor).toBe(false);
    expect(off.isolation.embedsLegacyView).toBe(false);
    expect(off.isolation.linksLegacyLogFromOrdinaryPages).toBe(false);
    expect(off.isolation.embedsEditor).toBe(false);
  });
});

function activeSession(): UiSession {
  return sessionOf();
}

describe('M10 developer page: omniscient badge, session facts and legacy entry confirmation', () => {
  it('shows the omniscient badge and session facts when developer=true', () => {
    const view = developerView(snapshotOf());
    expect(view.allowed).toBe(true);
    expect(view.denial).toBeNull();
    expect(view.omniscient?.badge).toBe('全知标记');
    expect(view.omniscient?.description).toContain('全知');
    expect(view.session?.heading).toBe('当前会话');
    expect(view.session?.summary).toBe('第 3 月 · 修订 7');
    expect(view.session?.lockLabel).toBe('可写');
    expect(view.session?.capabilityLabels).toEqual(['职业与交锋', '文明与治理']);
    expect(developerView(m9SnapshotOf()).session?.capabilityLabels).toEqual(['标准与传承']);
    expect(view.technical?.summary).toBe('技术信息');
    const scopeLine = view.technical?.lines.find((line) => line.label === '世界作用域');
    expect(scopeLine?.value).toBe('m6/world_a/main');
  });

  it('requires confirmation for the only stage-1 legacy entry and explains closing the session and lock', () => {
    const view = developerView(snapshotOf());
    const legacy = view.legacyEntry;
    expect(legacy).not.toBeNull();
    expect(legacy?.confirmRequired).toBe(true);
    expect(legacy?.label).toContain('旧版入口');
    expect(legacy?.confirmTitle.length).toBeGreaterThan(0);
    expect(legacy?.confirmDescription).toContain('结束当前统一会话');
    expect(legacy?.confirmDescription).toContain('释放锁');
    expect(legacy?.confirmDescription).toContain('取消');
    expect(legacy?.confirmLabel.length).toBeGreaterThan(0);
    expect(legacy?.cancelLabel).toBe('取消');
    expect(legacy?.riskNotice).toContain('唯一');
    expect(legacy?.saveHint).toContain('保存或导出');
    expect(legacy?.disabledReason).toBeNull();
  });

  it('disables the legacy entry while an operation runs or data status is unknown', () => {
    const running: OperationState = {
      status: 'running',
      id: 'ui-op-9',
      label: '推进月份',
      cancelSupported: true,
    };
    const busy = developerView(snapshotOf({ operation: running }));
    expect(busy.legacyEntry?.disabledReason).not.toBeNull();
    expect(busy.legacyEntry?.disabledReason).toContain('正在推进月份');

    const unknown: OperationState = {
      status: 'failed',
      code: 'DATA_UNKNOWN',
      dataStatus: 'unknown',
      message: '数据状态无法确认',
      nextStep: '重新打开存档核验',
    };
    const blocked = developerView(snapshotOf({ operation: unknown }));
    expect(blocked.legacyEntry?.disabledReason).not.toBeNull();
    expect(blocked.legacyEntry?.disabledReason).toContain('无法确认');
  });

  it('handles no-session developer view safely', () => {
    const view = developerView(snapshotOf({ session: { kind: 'none' } }));
    expect(view.allowed).toBe(true);
    expect(view.session?.summary).toBe('尚未打开世界');
    expect(view.session?.lockLabel).toBe('无会话');
    expect(view.session?.capabilityLabels).toEqual([]);
    expect(view.technical?.lines.find((line) => line.label === '世界作用域')?.value).toBe('（尚未打开世界）');
  });
});

describe('M10 developer page: long technical strings wrap, never truncate', () => {
  it('keeps long unbroken strings whole and marks them to wrap anywhere', () => {
    const longWorldId = 'world_'.concat('x'.repeat(200));
    const longBranchId = 'branch_'.concat('y'.repeat(200));
    const view = developerView(snapshotOf({
      session: {
        kind: 'm9',
        epoch: 1,
        scope: { engine: 'm9', worldId: longWorldId, branchId: longBranchId },
        capabilities: ['standard-legacy'],
        revision: 7,
        dashboard: dash(),
        lock: 'owned',
      },
    }));
    expect(view.technical?.wrapPolicy).toBe('anywhere');
    const lines = view.technical?.lines ?? [];
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.wrap).toBe('anywhere');
      expect(line.className).toBe('ui-error-code');
      expect(line.value).not.toContain('…');
    }
    const scopeLine = lines.find((line) => line.label === '世界作用域');
    expect(scopeLine?.value).toBe(`m9/${longWorldId}/${longBranchId}`);
    expect(scopeLine?.value.length).toBe(longWorldId.length + longBranchId.length + 4);
  });
});

/* ------------------------------------------------------------------------- */
/* M11 developer page                                                        */
/* ------------------------------------------------------------------------- */

describe('M11 developer page: module boundaries and ledger controls', () => {
  it('default-exports a page component that only imports UI-layer modules', () => {
    expect(typeof DeveloperPage).toBe('function');
    const source = readFileSync(new URL('../../src/ui/pages/developer.tsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from ['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/import\(['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/from ['"]three['"]/);
    expect(source).toContain("import './developer.css'");
    expect(source).toContain('data-m11-control');
  });

  it('exposes the ledger control locators and dialog ids for all three developer intents', () => {
    expect(DEVELOPER_BIRTH_CONTROL).toBe(controlFor('create_birth'));
    expect(DEVELOPER_FOCUS_CONTROL).toBe(controlFor('set_focus'));
    expect(DEVELOPER_SANDBOX_CONTROL).toBe(controlFor('set_sandbox_settings'));
    expect(new Set([DEVELOPER_BIRTH_DIALOG_ID, DEVELOPER_FOCUS_DIALOG_ID, DEVELOPER_SANDBOX_DIALOG_ID]).size).toBe(3);
  });
});

describe('M11 developer page: controls, query keys and read race handling', () => {
  it('defaults birth, focus and lifespan controls to blank without clamping user input', () => {
    expect(defaultDeveloperControls()).toEqual({
      birth: { templateId: '', locationId: '', biologicalParentIds: [], socialParentIds: [] },
      focusCharacterId: '',
      lifespanScaleBp: '',
    });
    const raw = setDeveloperLifespanScale(defaultDeveloperControls(), '  2000 ');
    expect(raw.lifespanScaleBp).toBe('  2000 ');
    const weird = setDeveloperLifespanScale(defaultDeveloperControls(), 'abc');
    expect(weird.lifespanScaleBp).toBe('abc');
  });

  it('mutators only accept DTO-provided options and keep their order', () => {
    let controls = defaultDeveloperControls();
    const templateIds = TEMPLATES.map((item) => item.id);
    const locationIds = LOCATIONS.map((item) => item.id);
    const characterIds = CHARACTERS.map((item) => item.characterId);

    controls = selectDeveloperBirthTemplate(controls, 'unknown', templateIds);
    expect(controls.birth.templateId).toBe('');
    controls = selectDeveloperBirthTemplate(controls, templateIds[0]!, templateIds);
    expect(controls.birth.templateId).toBe(templateIds[0]);
    controls = selectDeveloperBirthTemplate(controls, '', templateIds);
    expect(controls.birth.templateId).toBe('');

    controls = selectDeveloperBirthLocation(controls, locationIds[1]!, locationIds);
    expect(controls.birth.locationId).toBe(locationIds[1]);
    controls = selectDeveloperBirthLocation(controls, 'unknown', locationIds);
    expect(controls.birth.locationId).toBe(locationIds[1]);
    controls = selectDeveloperBirthLocation(controls, '', locationIds);
    expect(controls.birth.locationId).toBe('');

    controls = toggleDeveloperBirthParent(controls, 'biological', 'unknown', characterIds);
    expect(controls.birth.biologicalParentIds).toEqual([]);
    controls = toggleDeveloperBirthParent(controls, 'biological', characterIds[1]!, characterIds);
    controls = toggleDeveloperBirthParent(controls, 'biological', characterIds[0]!, characterIds);
    expect(controls.birth.biologicalParentIds).toEqual([characterIds[1], characterIds[0]]);
    controls = toggleDeveloperBirthParent(controls, 'biological', characterIds[1]!, characterIds);
    expect(controls.birth.biologicalParentIds).toEqual([characterIds[0]]);
    controls = toggleDeveloperBirthParent(controls, 'social', characterIds[1]!, characterIds);
    expect(controls.birth.biologicalParentIds).toEqual([characterIds[0]]);
    expect(controls.birth.socialParentIds).toEqual([characterIds[1]]);

    const allowedFocus = [DEVELOPER_FOCUS_CLEAR, ...characterIds];
    controls = selectDeveloperFocus(controls, 'unknown', allowedFocus);
    expect(controls.focusCharacterId).toBe('');
    controls = selectDeveloperFocus(controls, characterIds[1]!, allowedFocus);
    expect(controls.focusCharacterId).toBe(characterIds[1]);
    controls = selectDeveloperFocus(controls, DEVELOPER_FOCUS_CLEAR, allowedFocus);
    expect(controls.focusCharacterId).toBe(DEVELOPER_FOCUS_CLEAR);
    controls = selectDeveloperFocus(controls, '', allowedFocus);
    expect(controls.focusCharacterId).toBe('');
  });

  it('builds session-bound queries only when developer mode is on and a session exists', () => {
    const snapshot = snapshotOf();
    const query = developerQuery(snapshot);
    expect(query).toEqual({ kind: 'developer' });
    expect(developerQueryKey(snapshot, query!)).toBe(JSON.stringify(['developer', 'm6', 1, 'm6', 'world_a', 'main']));
    expect(developerQueryKey(snapshotOf({ session: sessionOf({ revision: 99 }) }), { kind: 'developer' }))
      .toBe(JSON.stringify(['developer', 'm6', 1, 'm6', 'world_a', 'main']));
    expect(developerQuery(snapshotOf({ developer: false }))).toBeNull();
    expect(developerQuery(snapshotOf({ session: { kind: 'none' } }))).toBeNull();
    expect(developerQueryKey(snapshotOf({ developer: false }), { kind: 'developer' })).toBeNull();
  });

  it('transitions idle -> loading -> ready and ignores late responses for other requests or queries', () => {
    let state: DeveloperReadState = initialDeveloperReadState();
    expect(state.phase).toBe('idle');
    state = beginDeveloperRead(state, { queryKey: 'q1', requestId: 1 });
    expect(state.phase).toBe('loading');
    expect(acceptDeveloperRead(state, readOutcome(0, 'q1', { ok: true, value: developerDtoOf() }))).toBe(state);
    expect(acceptDeveloperRead(state, readOutcome(1, 'q0', { ok: true, value: developerDtoOf() }))).toBe(state);
    state = acceptDeveloperRead(state, readOutcome(1, 'q1', { ok: true, value: developerDtoOf() }));
    expect(state.phase).toBe('ready');
    expect(state.dto?.characters).toHaveLength(CHARACTERS.length);

    state = beginDeveloperRead(state, { queryKey: 'q1', requestId: 2 });
    state = acceptDeveloperRead(state, readOutcome(2, 'q1', {
      ok: false,
      code: 'WORKER_CRASHED',
      dataStatus: 'unchanged',
      message: '读取进程已停止',
      nextStep: '重试读取',
    }));
    expect(state.phase).toBe('error');
    expect(state.stale).toBe(true);
    expect(state.dto?.characters).toHaveLength(CHARACTERS.length);
    expect(state.error?.code).toBe('WORKER_CRASHED');

    state = beginDeveloperRead(state, { queryKey: 'q2', requestId: 3 });
    expect(state.dto).toBeNull();
    expect(state.phase).toBe('loading');
  });

  it('property: only the latest request for the current query key can land (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 0, max: 25 }),
        fc.boolean(),
        (currentId, maybeId, okResult) => {
          const active = beginDeveloperRead(initialDeveloperReadState(), { queryKey: 'q', requestId: currentId });
          const result: PortResult<DeveloperDomainDto> = okResult
            ? { ok: true, value: developerDtoOf() }
            : { ok: false, code: 'FAIL', dataStatus: 'unchanged', message: 'm', nextStep: 'n' };
          const next = acceptDeveloperRead(active, readOutcome(maybeId, 'q', result));
          if (maybeId !== currentId) {
            expect(next).toBe(active);
          } else {
            expect(next.phase).toBe(okResult ? 'ready' : 'error');
            expect(next.acceptedRequestId).toBe(currentId);
          }
        },
      ),
      { seed: 20261230, numRuns: 80 },
    );
  });
});

describe('M11 developer page: five states (normal / empty-or-disabled / error / in-progress / confirm focus)', () => {
  it('normal: shows the impact notice, editor pointer, characters and all three DTO-backed action forms', () => {
    const view = developerView(snapshotOf(), developerDtoOf(), controlsOf());
    expect(view.allowed).toBe(true);
    expect(view.hasSession).toBe(true);
    expect(view.listState).toBe('ready');
    expect(view.scopeRejected).toBe(false);
    expect(view.invalidDto).toBeNull();
    expect(view.impactNotice).not.toBeNull();
    expect(view.impactNotice?.title).toContain('影响本局');
    expect(view.impactNotice?.text).toContain('影响本局');
    expect(view.impactNotice?.text).toContain('关闭开发者模式不会撤销');
    expect(view.editor).not.toBeNull();
    expect(view.editor?.routeReason).toBe(ROUTE_REASON.editor);
    expect(view.editor?.note).toContain('不嵌入编辑器');
    expect(view.editor?.note).toContain('旧工具');
    expect(view.editor?.embedsEditor).toBe(false);
    expect(view.platformNote).toContain('生涯与天下');
    expect(view.platformNote).toContain('标准与传承');
    expect(view.m9ReadOnlyNote).toBeNull();

    expect(view.characters.map((row) => `${row.label}:${row.statusLabel}:${row.controlled}`)).toEqual([
      '沈青:在世:true',
      '林岚:在世:false',
    ]);
    expect(view.birthForm?.templateOptions.map((option) => option.label)).toEqual(['村民', '武者']);
    expect(view.birthForm?.locationOptions.map((option) => option.label)).toEqual(['隐叶村', '河畔渡口']);
    expect(view.birthForm?.parentOptions.map((option) => `${option.label}:${option.biologicalChecked}:${option.socialChecked}`))
      .toEqual(['沈青:true:false', '林岚:false:true']);
    expect(view.birthForm?.submitAction.enabled).toBe(true);
    expect(view.birthForm?.submitAction.reasonText).toBeNull();

    expect(view.focusForm?.values.characterId).toBe('character_000002');
    expect(view.focusForm?.options[0]?.value).toBe(DEVELOPER_FOCUS_CLEAR);
    expect(view.focusForm?.options[0]?.label).toContain('清除焦点');
    expect(view.focusForm?.submitAction.enabled).toBe(true);

    expect(view.sandboxForm?.values.lifespanScaleBp).toBe('5000');
    expect(view.sandboxForm?.currentBp).toBe(10_000);
    expect(view.sandboxForm?.minBp).toBe(1_000);
    expect(view.sandboxForm?.maxBp).toBe(10_000);
    expect(view.sandboxForm?.defaultBp).toBe(10_000);
    expect(view.sandboxForm?.currentText).toContain('10000');
    expect(view.sandboxForm?.hint).toContain('1000');
    expect(view.sandboxForm?.hint).toContain('10000');
    expect(view.sandboxForm?.submitAction.enabled).toBe(true);
    expect(view.operationRunning).toBe(false);
    expect(view.writeGateReason).toBeNull();
  });

  it('empty-or-disabled: default-off hides everything, empty DTO lists render empty, and DTO-disabled reasons pass through', () => {
    const off = developerView(snapshotOf({
      developer: false,
      prefs: { schemaVersion: 1, developer: false, motion: 'system', helpSeen: false },
    }), developerDtoOf(), controlsOf());
    expect(off.allowed).toBe(false);
    expect(off.denial).not.toBeNull();
    for (const value of [off.impactNotice, off.omniscient, off.session, off.technical, off.legacyEntry, off.editor, off.birthForm, off.focusForm, off.sandboxForm]) {
      expect(value).toBeNull();
    }
    expect(off.characters).toEqual([]);
    expect(off.listState).toBe('none');
    expect(off.hasSession).toBe(false);

    const noSession = developerView(snapshotOf({ session: { kind: 'none' } }), developerDtoOf(), controlsOf());
    expect(noSession.allowed).toBe(true);
    expect(noSession.sessionError?.code).toBe('NOT_OPENED');
    expect(noSession.sessionError?.message).toContain('尚未打开世界');
    expect(noSession.listState).toBe('none');
    expect(noSession.birthForm).toBeNull();
    expect(noSession.focusForm).toBeNull();
    expect(noSession.sandboxForm).toBeNull();

    const emptyDto = developerDtoOf({ characters: [], templates: [], locations: [], targets: [] });
    const empty = developerView(snapshotOf(), emptyDto, controlsOf());
    expect(empty.listState).toBe('empty');
    expect(empty.emptyText.length).toBeGreaterThan(0);
    expect(empty.characters).toEqual([]);
    expect(empty.birthForm?.templateOptions).toEqual([]);
    expect(empty.birthForm?.locationOptions).toEqual([]);
    expect(empty.birthForm?.parentOptions).toEqual([]);
    expect(empty.focusForm?.options.map((option) => option.value)).toEqual([DEVELOPER_FOCUS_CLEAR]);
    const emptyBirth = buildBirthRequest(empty);
    expect(emptyBirth.ok).toBe(false);

    const birthReason = '没有可用的出生模板。';
    const disabledDto = developerDtoOf({
      actions: [
        { kind: 'create_birth', enabled: false, reason: birthReason },
        { kind: 'set_focus', enabled: false, reason: '焦点功能当前不可用。' },
        SANDBOX_ENABLED,
      ],
    });
    const disabled = developerView(snapshotOf(), disabledDto, controlsOf());
    expect(disabled.birthForm?.submitAction.enabled).toBe(false);
    expect(disabled.birthForm?.submitAction.reasonText).toBe(birthReason);
    expect(disabled.focusForm?.submitAction.enabled).toBe(false);
    expect(disabled.focusForm?.submitAction.reasonText).toBe('焦点功能当前不可用。');
    expect(disabled.sandboxForm?.submitAction.enabled).toBe(true);
    // Filled controls are preserved while the DTO action is disabled.
    expect(disabled.birthForm?.values.templateId).toBe(validBirth().templateId);
    expect(disabled.focusForm?.values.characterId).toBe('character_000002');

    const m9 = developerView(m9SnapshotOf(), m9DeveloperDtoOf(), controlsOf());
    expect(m9.allowed).toBe(true);
    expect(m9.m9ReadOnlyNote).not.toBeNull();
    expect(m9.m9ReadOnlyNote).toContain('标准与传承');
    expect(m9.m9ReadOnlyNote).toContain('出生');
    expect(m9.birthForm?.submitAction.enabled).toBe(true);
    expect(m9.focusForm?.submitAction.enabled).toBe(false);
    expect(m9.focusForm?.submitAction.reasonText).toBe(DTO_READONLY_REASON);
    expect(m9.sandboxForm?.submitAction.enabled).toBe(false);
    expect(m9.sandboxForm?.submitAction.reasonText).toBe(DTO_READONLY_REASON);
  });

  it('error: reports no session, scope mismatch, invalid DTO and a missing projection', () => {
    const mismatch = developerView(snapshotOf(), developerDtoOf({ scope: M9_SCOPE }), controlsOf());
    expect(mismatch.scopeRejected).toBe(true);
    expect(mismatch.listState).toBe('none');
    expect(mismatch.birthForm).toBeNull();
    const nullScope = developerView(snapshotOf(), developerDtoOf({ scope: null }), controlsOf());
    expect(nullScope.scopeRejected).toBe(true);

    const badCharacters = developerView(snapshotOf(), developerDtoOf({
      characters: 'nope' as unknown as DeveloperCharacterDto[],
    }), controlsOf());
    expect(badCharacters.invalidDto).not.toBeNull();
    const badTemplates = developerView(snapshotOf(), developerDtoOf({
      templates: [{ kind: 'template', id: '', label: '村民' }],
    }), controlsOf());
    expect(badTemplates.invalidDto).not.toBeNull();
    const badActions = developerView(snapshotOf(), developerDtoOf({
      actions: 'nope' as unknown as DomainActionDto[],
    }), controlsOf());
    expect(badActions.invalidDto).not.toBeNull();
    const badLifespan = developerView(snapshotOf(), developerDtoOf({
      lifespan: { minBp: 10_000, maxBp: 1_000, defaultBp: 10_000, currentBp: 10_000 },
    }), controlsOf());
    expect(badLifespan.invalidDto).not.toBeNull();
    const badFlag = developerView(snapshotOf(), developerDtoOf({ developerEnabled: false }), controlsOf());
    expect(badFlag.invalidDto).not.toBeNull();

    const missing = developerView(snapshotOf(), null, controlsOf());
    expect(missing.hasSession).toBe(true);
    expect(missing.listState).toBe('none');
    expect(missing.birthForm).toBeNull();
  });

  it('in-progress: disables every write while an operation runs or the lock is read-only and keeps DTO reasons', () => {
    const running: OperationState = { status: 'running', id: 'op-3', label: '推进月份', cancelSupported: true };
    const view = developerView(snapshotOf({ operation: running }), developerDtoOf(), controlsOf());
    expect(view.operationRunning).toBe(true);
    expect(view.writeGateReason).toContain('推进月份');
    for (const form of [view.birthForm, view.focusForm, view.sandboxForm]) {
      expect(form?.submitAction.enabled).toBe(false);
      expect(form?.submitAction.reasonText).toContain('推进月份');
    }
    for (const build of [buildBirthRequest(view), buildFocusRequest(view), buildSandboxRequest(view)]) {
      expect(build.ok).toBe(false);
      if (!build.ok) expect(build.reason).toContain('推进月份');
    }
    expect(view.legacyEntry?.disabledReason).toContain('正在推进月份');

    const readOnlyLock = developerView(snapshotOf({ session: sessionOf({ lock: 'read-only' }) }), developerDtoOf(), controlsOf());
    expect(readOnlyLock.birthForm?.submitAction.enabled).toBe(false);
    expect(readOnlyLock.birthForm?.submitAction.reasonText).toContain('只读');
    const unsupportedLock = developerView(snapshotOf({ session: sessionOf({ lock: 'unsupported' }) }), developerDtoOf(), controlsOf());
    expect(unsupportedLock.birthForm?.submitAction.reasonText).toContain('不支持');

    const unknown: OperationState = {
      status: 'failed',
      code: 'DATA_UNKNOWN',
      dataStatus: 'unknown',
      message: '数据状态无法确认',
      nextStep: '重新打开存档核验',
    };
    const blocked = developerView(snapshotOf({ operation: unknown }), developerDtoOf(), controlsOf());
    expect(blocked.writeGateReason).toContain('无法确认');
    expect(blocked.sandboxForm?.submitAction.reasonText).toContain('无法确认');
    expect(blocked.legacyEntry?.disabledReason).toContain('无法确认');
  });

  it('property: any running operation disables all three developer writes with its label (fast-check)', () => {
    const labels = ['推进月份', '保存世界', '切换焦点', '调整寿命沙盒'];
    fc.assert(
      fc.property(fc.constantFrom(...labels), (label) => {
        const running: OperationState = { status: 'running', id: 'op', label, cancelSupported: false };
        const view = developerView(snapshotOf({ operation: running }), developerDtoOf(), controlsOf());
        for (const form of [view.birthForm, view.focusForm, view.sandboxForm]) {
          expect(form?.submitAction.enabled).toBe(false);
          expect(form?.submitAction.reasonText).toContain(label);
        }
      }),
      { seed: 20261230, numRuns: 80 },
    );
  });

  it('property: developer=false hides every sensitive section immediately even when a DTO was already loaded (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 16 }),
        fc.string({ minLength: 1, maxLength: 16 }),
        (worldSeed, labelSeed) => {
          const worldId = `world-${worldSeed}`;
          const label = `角色-${labelSeed}`;
          const scope: SessionScope = { engine: 'm6', worldId, branchId: 'main' };
          const dto = developerDtoOf({
            scope,
            characters: [{
              characterId: 'character_000001',
              label,
              templateId: 'shinobi-m5:template-villager',
              locationId: 'shinobi-m1:location-hidden-leaf',
              ageMonths: 10,
              status: 'living',
              controlled: true,
            }],
          });
          const onSnapshot = snapshotOf({
            developer: true,
            prefs: { schemaVersion: 1, developer: true, motion: 'system', helpSeen: false },
            session: sessionOf({ scope, dashboard: dash(scope) }),
          });
          const offSnapshot = snapshotOf({
            developer: false,
            prefs: { schemaVersion: 1, developer: false, motion: 'system', helpSeen: false },
            session: sessionOf({ scope, dashboard: dash(scope) }),
          });
          const on = developerView(onSnapshot, dto, controlsOf());
          expect(on.allowed).toBe(true);
          expect(on.impactNotice).not.toBeNull();
          expect(on.characters.map((row) => row.label)).toEqual([label]);
          expect(on.technical?.wrapPolicy).toBe('anywhere');
          for (const line of on.technical?.lines ?? []) {
            expect(line.wrap).toBe('anywhere');
          }

          const off = developerView(offSnapshot, dto, controlsOf());
          expect(off.allowed).toBe(false);
          expect(off.denial).not.toBeNull();
          for (const value of [off.impactNotice, off.omniscient, off.session, off.technical, off.legacyEntry, off.editor, off.birthForm, off.focusForm, off.sandboxForm]) {
            expect(value).toBeNull();
          }
          expect(off.characters).toEqual([]);
          expect(off.listState).toBe('none');
          const serialized = JSON.stringify(off);
          expect(serialized).not.toContain(worldId);
          expect(serialized).not.toContain(label);
        },
      ),
      { seed: 20261230, numRuns: 80 },
    );
  });
});

describe('M11 developer page: developer intents and confirm focus', () => {
  it('create_birth submits the shared developer form for both engines', async () => {
    const cases = [
      { engine: 'm6' as const, snapshot: snapshotOf(), dto: developerDtoOf() },
      { engine: 'm9' as const, snapshot: m9SnapshotOf(), dto: m9DeveloperDtoOf() },
    ];
    for (const entry of cases) {
      const view = developerView(entry.snapshot, entry.dto, controlsOf());
      const build = buildBirthRequest(view);
      expect(build.ok, entry.engine).toBe(true);
      if (!build.ok) return;
      const request = build.request;
      const expectedIntent: UiIntent = {
        kind: 'create_birth',
        templateId: 'shinobi-m5:template-villager',
        locationId: 'shinobi-m1:location-hidden-leaf',
        biologicalParentIds: ['character_000001'],
        socialParentIds: ['character_000002'],
      };
      expect(request.intent).toEqual(expectedIntent);
      expect(request.title).toContain('降生新角色');
      expect(request.title).toContain('村民');
      expect(request.costText).toContain('村民');
      expect(request.costText).toContain('隐叶村');
      expect(request.costText).toContain('沈青');
      expect(request.costText).toContain('林岚');
      expect(request.costText).toContain('影响本局');
      expect(request.action).toEqual(CREATE_BIRTH_ENABLED);
      expect(request.id).toContain(DEVELOPER_BIRTH_DIALOG_ID);
      expect(request.id).not.toBe(DEVELOPER_BIRTH_DIALOG_ID);

      const otherTemplate = buildBirthRequest(developerView(entry.snapshot, entry.dto, controlsOf({
        birth: { ...validBirth(), templateId: 'shinobi-m5:template-warrior' },
      })));
      expect(otherTemplate.ok).toBe(true);
      if (otherTemplate.ok) expect(otherTemplate.request.id).not.toBe(request.id);

      const preflightCalls: UiIntent[] = [];
      const executeCalls: UiIntent[] = [];
      const preflight: PreflightResult = { revision: 7, allowed: true, reason: null, caution: null, odds: { kind: 'none' } };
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
          const outcome: IntentOutcome = {
            revision: 8,
            dashboard: dash(entry.engine === 'm9' ? M9_SCOPE : SCOPE, 8),
            events: [],
          };
          return { ok: true, value: outcome };
        },
        onClose: () => undefined,
      });
      const opened = await controller.open();
      expect(preflightCalls).toEqual([expectedIntent]);
      expect(opened.phase).toBe('ready');
      expect(opened.canConfirm).toBe(true);
      expect(opened.oddsText).toBe(formatPreflightOdds({ kind: 'none' }));
      expect(opened.reasonText).toContain('预检通过');
      const vnode = intentDialogView(opened);
      const text = textOf(vnode);
      expect(text).toContain('降生新角色');
      expect(text).toContain('影响本局');
      expect(text).toContain('确定（不显示概率）');
      expect(findAll(vnode, (node) => node.type === Dialog)).toHaveLength(1);
      expect(findAll(vnode, (node) => node.type === Button && node.props.id === `${request.id}-confirm`)).toHaveLength(1);

      expect(await controller.confirm(99)).toBeNull();
      expect(executeCalls).toHaveLength(0);
      expect(controller.model().failure?.code).toBe('STALE_REVISION');
      expect(controller.model().canRetry).toBe(true);
      const confirmed = await controller.confirm(7);
      expect(confirmed?.ok).toBe(true);
      expect(executeCalls).toEqual([expectedIntent]);
    }
  });

  it('set_focus selects or clears the focused character', async () => {
    const view = developerView(snapshotOf(), developerDtoOf(), controlsOf());
    const select = buildFocusRequest(view);
    expect(select.ok).toBe(true);
    if (!select.ok) return;
    expect(select.request.intent).toEqual({ kind: 'set_focus', characterId: 'character_000002' });
    expect(select.request.title).toContain('切换焦点');
    expect(select.request.title).toContain('林岚');
    expect(select.request.costText).toContain('林岚');
    expect(select.request.costText).toContain('影响本局');
    expect(select.request.action).toEqual(SET_FOCUS_ENABLED);
    expect(select.request.id).toContain(DEVELOPER_FOCUS_DIALOG_ID);

    const clearView = developerView(snapshotOf(), developerDtoOf(), controlsOf({ focusCharacterId: DEVELOPER_FOCUS_CLEAR }));
    const clear = buildFocusRequest(clearView);
    expect(clear.ok).toBe(true);
    if (clear.ok) {
      expect(clear.request.intent).toEqual({ kind: 'set_focus', characterId: null });
      expect(clear.request.title).toContain('清除焦点');
      expect(clear.request.costText).toContain('清除焦点');
      expect(clear.request.costText).toContain('影响本局');
      expect(clear.request.id).not.toBe(select.request.id);
    }

    const blank = buildFocusRequest(developerView(snapshotOf(), developerDtoOf(), controlsOf({ focusCharacterId: '' })));
    expect(blank.ok).toBe(false);
    if (!blank.ok) {
      expect(blank.errors.focusCharacterId).toContain('请选择');
      expect(Object.keys(blank.errors)).toEqual(['focusCharacterId']);
    }
    const unknown = buildFocusRequest(developerView(snapshotOf(), developerDtoOf(), controlsOf({ focusCharacterId: 'nobody' })));
    expect(unknown.ok).toBe(false);

    const preflightCalls: UiIntent[] = [];
    const executeCalls: UiIntent[] = [];
    const controller = createIntentDialogController({
      id: select.request.id,
      title: select.request.title,
      intent: select.request.intent,
      action: select.request.action,
      costText: select.request.costText,
      preflight: async (intent) => {
        preflightCalls.push(intent);
        return { ok: true, value: { revision: 7, allowed: true, reason: null, caution: null, odds: { kind: 'none' } } };
      },
      execute: async (intent) => {
        executeCalls.push(intent);
        return { ok: true, value: { revision: 8, dashboard: dash(SCOPE, 8), events: [] } };
      },
      onClose: () => undefined,
    });
    const opened = await controller.open();
    expect(preflightCalls).toEqual([{ kind: 'set_focus', characterId: 'character_000002' }]);
    expect(opened.phase).toBe('ready');
    expect(opened.oddsText).toBe(formatPreflightOdds({ kind: 'none' }));
    const text = textOf(intentDialogView(opened));
    expect(text).toContain('切换焦点');
    expect(text).toContain('林岚');
    expect(text).toContain('确定（不显示概率）');
    expect(await controller.confirm(7)).not.toBeNull();
    expect(executeCalls).toEqual([{ kind: 'set_focus', characterId: 'character_000002' }]);
  });

  it('set_sandbox_settings changes the lifespan scale and warns', async () => {
    const view = developerView(snapshotOf(), developerDtoOf(), controlsOf());
    const build = buildSandboxRequest(view);
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    expect(build.request.intent).toEqual({ kind: 'set_sandbox_settings', lifespanScaleBp: 5_000 });
    expect(build.request.title).toContain('调整寿命沙盒');
    expect(build.request.title).toContain('5000');
    expect(build.request.costText).toContain('10000');
    expect(build.request.costText).toContain('5000');
    expect(build.request.costText).toContain('影响本局');
    expect(build.request.costText).toContain('不会撤销');
    expect(build.request.action).toEqual(SANDBOX_ENABLED);
    expect(build.request.id).toContain(DEVELOPER_SANDBOX_DIALOG_ID);

    // Empty raw input uses the DTO current value without inventing a default.
    const defaulted = developerView(snapshotOf(), developerDtoOf(), controlsOf({ lifespanScaleBp: '' }));
    expect(defaulted.sandboxForm?.values.lifespanScaleBp).toBe('10000');
    const defaultBuild = buildSandboxRequest(defaulted);
    expect(defaultBuild.ok).toBe(true);
    if (defaultBuild.ok) expect(defaultBuild.request.intent).toEqual({ kind: 'set_sandbox_settings', lifespanScaleBp: 10_000 });

    for (const raw of ['999', '10001', '1e4', '2000.5', ' 2000', '-5', 'abc', '0x10']) {
      const invalidView = developerView(snapshotOf(), developerDtoOf(), controlsOf({ lifespanScaleBp: raw }));
      const invalid = buildSandboxRequest(invalidView);
      expect(invalid.ok, raw).toBe(false);
      if (!invalid.ok) {
        expect(invalid.errors.lifespanScaleBp).toContain('1000');
        expect(invalid.errors.lifespanScaleBp).toContain('10000');
      }
    }

    const preflightCalls: UiIntent[] = [];
    const executeCalls: UiIntent[] = [];
    const controller = createIntentDialogController({
      id: build.request.id,
      title: build.request.title,
      intent: build.request.intent,
      action: build.request.action,
      costText: build.request.costText,
      preflight: async (intent) => {
        preflightCalls.push(intent);
        return { ok: true, value: { revision: 7, allowed: true, reason: null, caution: null, odds: { kind: 'none' } } };
      },
      execute: async (intent) => {
        executeCalls.push(intent);
        return { ok: true, value: { revision: 8, dashboard: dash(SCOPE, 8), events: [] } };
      },
      onClose: () => undefined,
    });
    const opened = await controller.open();
    expect(preflightCalls).toEqual([{ kind: 'set_sandbox_settings', lifespanScaleBp: 5_000 }]);
    expect(opened.phase).toBe('ready');
    expect(opened.oddsText).toBe(formatPreflightOdds({ kind: 'none' }));
    const text = textOf(intentDialogView(opened));
    expect(text).toContain('调整寿命沙盒');
    expect(text).toContain('影响本局');
    expect(text).toContain('不会撤销');
    expect(text).toContain('确定（不显示概率）');
    expect(await controller.confirm(99)).toBeNull();
    expect(executeCalls).toHaveLength(0);
    expect(controller.model().failure?.code).toBe('STALE_REVISION');
    expect((await controller.confirm(7))?.ok).toBe(true);
    expect(executeCalls).toEqual([{ kind: 'set_sandbox_settings', lifespanScaleBp: 5_000 }]);
  });

  it('shows preflight rejection, caution and failure states inside the confirm dialog', async () => {
    const view = developerView(snapshotOf(), developerDtoOf(), controlsOf());
    const build = buildBirthRequest(view);
    expect(build.ok).toBe(true);
    if (!build.ok) return;
    const rejected = await createIntentDialogController({
      id: build.request.id,
      title: build.request.title,
      intent: build.request.intent,
      action: build.request.action,
      costText: build.request.costText,
      preflight: async () => ({
        ok: true,
        value: { revision: 7, allowed: false, reason: 'CHARACTER_CAP：世界角色已达上限。', caution: null, odds: { kind: 'none' } },
      }),
      execute: async () => {
        throw new Error('must not execute a rejected preflight');
      },
      onClose: () => undefined,
    }).open();
    expect(rejected.phase).toBe('blocked');
    expect(rejected.canConfirm).toBe(false);
    expect(rejected.canRetry).toBe(false);
    expect(rejected.reasonText).toContain('CHARACTER_CAP');
    expect(textOf(intentDialogView(rejected))).toContain('CHARACTER_CAP');

    const cautious = await createIntentDialogController({
      id: build.request.id,
      title: build.request.title,
      intent: build.request.intent,
      action: build.request.action,
      costText: build.request.costText,
      preflight: async () => ({
        ok: true,
        value: { revision: 7, allowed: true, reason: null, caution: '当前已达持有上限。', odds: { kind: 'none' } },
      }),
      execute: async () => ({ ok: true, value: { revision: 8, dashboard: dash(SCOPE, 8), events: [] } }),
      onClose: () => undefined,
    }).open();
    expect(cautious.phase).toBe('ready');
    expect(cautious.cautionText).toBe('当前已达持有上限。');
    expect(textOf(intentDialogView(cautious))).toContain('当前已达持有上限。');

    const failed = await createIntentDialogController({
      id: build.request.id,
      title: build.request.title,
      intent: build.request.intent,
      action: build.request.action,
      costText: build.request.costText,
      preflight: async () => ({
        ok: false,
        code: 'WORKER_CRASHED',
        dataStatus: 'unchanged',
        message: '预检进程已停止。',
        nextStep: '可重试预检。',
      }),
      execute: async () => {
        throw new Error('must not execute a failed preflight');
      },
      onClose: () => undefined,
    }).open();
    expect(failed.phase).toBe('failed');
    expect(failed.canConfirm).toBe(false);
    expect(failed.canRetry).toBe(true);
    expect(failed.failure?.code).toBe('WORKER_CRASHED');
    const failedText = textOf(intentDialogView(failed));
    expect(failedText).toContain('预检进程已停止。');
    expect(failedText).toContain('可重试预检。');
  });

  it('validates birth and focus selection without clamping or inventing IDs', () => {
    const missingTemplate = buildBirthRequest(developerView(snapshotOf(), developerDtoOf(), controlsOf({
      birth: { ...validBirth(), templateId: '' },
    })));
    expect(missingTemplate.ok).toBe(false);
    if (!missingTemplate.ok) expect(missingTemplate.errors.templateId).toBeDefined();

    const unknownLocation = buildBirthRequest(developerView(snapshotOf(), developerDtoOf(), controlsOf({
      birth: { ...validBirth(), locationId: 'nowhere' },
    })));
    expect(unknownLocation.ok).toBe(false);
    if (!unknownLocation.ok) expect(unknownLocation.errors.locationId).toBeDefined();

    const unknownParent = buildBirthRequest(developerView(snapshotOf(), developerDtoOf(), controlsOf({
      birth: { ...validBirth(), socialParentIds: ['nobody'] },
    })));
    expect(unknownParent.ok).toBe(false);
    if (!unknownParent.ok) expect(unknownParent.errors.socialParentIds).toBeDefined();

    const duplicateParent = buildBirthRequest(developerView(snapshotOf(), developerDtoOf(), controlsOf({
      birth: { ...validBirth(), biologicalParentIds: ['character_000001', 'character_000001'] },
    })));
    expect(duplicateParent.ok).toBe(false);
    if (!duplicateParent.ok) expect(duplicateParent.errors.biologicalParentIds).toBeDefined();

    // Parents are optional: an empty parent list builds a valid intent for the engine preflight.
    const noParents = buildBirthRequest(developerView(snapshotOf(), developerDtoOf(), controlsOf({
      birth: { ...validBirth(), biologicalParentIds: [], socialParentIds: [] },
    })));
    expect(noParents.ok).toBe(true);
    if (noParents.ok) {
      expect(noParents.request.intent).toMatchObject({ biologicalParentIds: [], socialParentIds: [] });
      expect(noParents.request.costText).toContain('无');
    }
  });

  it('property: raw lifespan input builds only when it is an in-range integer, never clamping (fast-check)', () => {
    const dto = developerDtoOf({ lifespan: { minBp: 1_000, maxBp: 10_000, defaultBp: 10_000, currentBp: 10_000 } });
    const viewFor = (raw: string) => developerView(snapshotOf(), dto, controlsOf({ lifespanScaleBp: raw }));
    const rawArb = fc.oneof(
      fc.integer({ min: -200, max: 20_000 }).map(String),
      fc.constantFrom('', ' ', ' 2000', '2000 ', '2000.5', '1e4', '0x10', '01000', '+2000', 'abc', '999', '1000', '10000', '10001'),
      fc.string({ maxLength: 8 }),
    );
    fc.assert(
      fc.property(rawArb, (raw) => {
        const build = buildSandboxRequest(viewFor(raw));
        const effective = raw === '' ? '10000' : raw;
        const valid = /^\d+$/u.test(effective) && Number.isSafeInteger(Number(effective))
          && Number(effective) >= 1_000 && Number(effective) <= 10_000;
        expect(build.ok, JSON.stringify(raw)).toBe(valid);
        if (build.ok) {
          expect(build.request.intent).toEqual({ kind: 'set_sandbox_settings', lifespanScaleBp: Number(effective) });
        }
        // Raw text is preserved verbatim in the view controls.
        expect(viewFor(raw).sandboxForm?.values.lifespanScaleBp).toBe(effective);
      }),
      { seed: 20261230, numRuns: 120 },
    );
  });
});
