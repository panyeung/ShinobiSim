import { describe, expect, it } from 'vitest';

import { Button, resolveButtonState } from '../../src/ui/parts/button';
import {
  IntentDialog,
  confirmGuard,
  createIntentDialogController,
  formatPreflightOdds,
  intentDialogView,
  type IntentDialogModel,
} from '../../src/ui/parts/intent-dialog';
import type { DomainActionDto } from '../../src/ui/domains';
import type { IntentOutcome, PreflightResult } from '../../src/ui/model';
import type { PortResult } from '../../src/ui/adapters/port';
import type { UiIntent } from '../../src/ui/intents';
import { Card } from '../../src/ui/parts/card';
import { Dialog, dialogIds } from '../../src/ui/parts/dialog';
import { Empty } from '../../src/ui/parts/empty';
import { ErrorPanel } from '../../src/ui/parts/error-panel';
import { Field } from '../../src/ui/parts/field';
import { Meter } from '../../src/ui/parts/meter';
import { Notice } from '../../src/ui/parts/notice';
import { PersonLink } from '../../src/ui/parts/person-link';
import { Progress } from '../../src/ui/parts/progress';
import { nextEnabledTab, Tabs, type TabItem } from '../../src/ui/parts/tabs';
import { createUiStore } from '../../src/ui/store';
import { observeUiStore } from '../../src/ui/useStore';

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
  if (typeof node === 'string') return node;
  if (typeof node === 'number' || typeof node === 'bigint') return String(node);
  if (Array.isArray(node)) return node.map((item) => textOf(item)).join('');
  if (!isVNode(node)) return '';
  const children = (node.props as { children?: unknown }).children;
  return textOf(children);
}

function byType(type: string): (vnode: VNodeLike) => boolean {
  return (vnode) => vnode.type === type;
}

function vnodeOf(value: unknown): VNodeLike {
  if (!isVNode(value)) throw new Error('expected a VNode');
  return value;
}

describe('M10 parts: Button disabled reason, busy lane and repeated-click guard', () => {
  it('requires a persistent visible reason when disabled and wires aria-describedby to it', () => {
    const vnode = Button({
      id: 'save-world',
      variant: 'primary',
      disabled: true,
      disabledReason: '当前没有可保存的世界',
      children: '保存',
    });
    const [button] = findAll(vnode, byType('button'));
    expect(button).toBeDefined();
    expect(button?.props.disabled).toBe(true);
    expect(button?.props['aria-describedby']).toBe('save-world-reason');
    expect(button?.props.title).toBeUndefined();
    const reasons = findAll(vnode, (node) => node.type === 'span' && node.props.id === 'save-world-reason');
    expect(reasons).toHaveLength(1);
    expect(textOf(reasons[0])).toBe('当前没有可保存的世界');
    expect(textOf(vnode)).toContain('当前没有可保存的世界');
  });

  it('shows 正在… while busy, disables interaction and suppresses duplicate clicks', () => {
    let calls = 0;
    const vnode = Button({
      id: 'advance',
      busy: true,
      onClick: () => {
        calls += 1;
      },
      children: '推进 1 月',
    });
    const [button] = findAll(vnode, byType('button'));
    expect(button?.props.disabled).toBe(true);
    expect(button?.props['aria-busy']).toBe(true);
    expect(textOf(button)).toBe('正在…');
    expect(textOf(vnode)).toContain('正在处理，请稍候');
    const onClick = button?.props.onClick as ((event: unknown) => void) | undefined;
    expect(onClick).toBeDefined();
    if (onClick) onClick({ currentTarget: null });
    expect(calls).toBe(0);

    let enabledCalls = 0;
    const enabled = Button({
      id: 'retry',
      children: '重试',
      onClick: () => {
        enabledCalls += 1;
      },
    });
    const [enabledButton] = findAll(enabled, byType('button'));
    expect(enabledButton?.props.disabled).toBe(false);
    const enabledClick = enabledButton?.props.onClick as (event: unknown) => void;
    const fakeElement = {};
    enabledClick({ currentTarget: fakeElement });
    enabledClick({ currentTarget: fakeElement });
    expect(enabledCalls).toBe(1);
  });

  it('resolves button state purely from props', () => {
    const idle = resolveButtonState({ id: 'b1', children: '好' }, 'b1');
    expect(idle).toMatchObject({ disabled: false, busy: false, reason: null, reasonId: null });
    expect(idle.label).toBe('好');
    const busy = resolveButtonState({ id: 'b2', busy: true, busyLabel: '正在保存…', children: '保存' }, 'b2');
    expect(busy).toMatchObject({ disabled: true, busy: true, label: '正在保存…', reasonId: 'b2-reason' });
    expect(busy.describedBy).toBe('b2-reason');
    const merged = resolveButtonState({ id: 'b3', disabled: true, disabledReason: '无权限', 'aria-describedby': 'extra' }, 'b3');
    expect(merged.describedBy).toBe('extra b3-reason');
  });
});

describe('M10 parts: Field', () => {
  it('associates label, hint and error by id, keeps raw unsubmitted text and forwards input unchanged', () => {
    let received = '';
    const vnode = Field({
      id: 'world-name',
      label: '世界名称',
      value: '  未提交的原文  ',
      hint: '最多 40 个字',
      error: '名称不能为空',
      required: true,
      onInput: (value) => {
        received = value;
      },
    });
    const [label] = findAll(vnode, byType('label'));
    expect(label?.props.for).toBe('world-name');
    expect(textOf(label)).toContain('世界名称');
    const [input] = findAll(vnode, byType('input'));
    expect(input?.props.id).toBe('world-name');
    expect(input?.props.value).toBe('  未提交的原文  ');
    expect(input?.props['aria-invalid']).toBe('true');
    expect(input?.props['aria-describedby']).toBe('world-name-hint world-name-error');
    expect(input?.props['aria-required']).toBe(true);
    const hint = findAll(vnode, (node) => node.props.id === 'world-name-hint');
    expect(textOf(hint[0])).toBe('最多 40 个字');
    const error = findAll(vnode, (node) => node.props.id === 'world-name-error');
    expect(textOf(error[0])).toBe('名称不能为空');
    expect(error[0]?.props.role).toBe('alert');
    const onInput = input?.props.onInput as (event: { currentTarget: { value: string } }) => void;
    onInput({ currentTarget: { value: '  保留 空格 与 原始值  ' } });
    expect(received).toBe('  保留 空格 与 原始值  ');
  });

  it('omits ids and aria-invalid when there is no hint or error', () => {
    const vnode = Field({ id: 'seed', label: '种子', value: '', onInput: () => undefined });
    const [input] = findAll(vnode, byType('input'));
    expect(input?.props.id).toBe('seed');
    expect(input?.props['aria-describedby']).toBeUndefined();
    expect(input?.props['aria-invalid']).toBeUndefined();
  });
});

describe('M10 parts: Notice, Empty, ErrorPanel separation', () => {
  it('uses polite status for success and alert for persistent errors, with technical code collapsed', () => {
    const success = Notice({ kind: 'success', message: '已保存', persistent: false });
    expect(vnodeOf(success).type).toBe('div');
    expect(vnodeOf(success).props.role).toBe('status');
    expect(vnodeOf(success).props['aria-live']).toBe('polite');
    expect(vnodeOf(success).props['data-persistent']).toBeUndefined();

    const error = Notice({ kind: 'error', message: '保存失败', persistent: true, code: 'E_DISK_FULL' });
    expect(vnodeOf(error).type).toBe('div');
    expect(vnodeOf(error).props.role).toBe('alert');
    expect(vnodeOf(error).props['aria-live']).toBe('assertive');
    expect(vnodeOf(error).props['data-persistent']).toBe('true');
    expect(textOf(error)).toContain('保存失败');
    const [details] = findAll(error, byType('details'));
    expect(details).toBeDefined();
    expect(details?.props.open).toBeUndefined();
    expect(textOf(details)).toContain('技术信息');
    expect(textOf(details)).toContain('E_DISK_FULL');
  });

  it('keeps empty states distinct from errors and ErrorPanel puts technical codes in collapsed details', () => {
    const empty = Empty({ title: '还没有进展', description: '推进一个月后这里会出现记录。', action: '按钮' });
    expect((empty as VNodeLike).props['data-state']).toBe('empty');
    expect((empty as VNodeLike).props.role).toBe('status');
    expect((empty as VNodeLike).props.role).not.toBe('alert');

    const panel = ErrorPanel({
      title: '保存失败',
      message: '磁盘写入被拒绝。',
      dataStatus: '数据未变。',
      nextStep: '释放空间后重试。',
      code: 'E_DISK_FULL',
      detail: 'QuotaExceededError',
    });
    expect((panel as VNodeLike).props.role).toBe('alert');
    expect((panel as VNodeLike).props['data-state']).not.toBe('empty');
    expect(textOf(panel)).toContain('保存失败');
    expect(textOf(panel)).toContain('数据未变。');
    expect(textOf(panel)).toContain('释放空间后重试。');
    const [details] = findAll(panel, byType('details'));
    expect(details?.props.open).toBeUndefined();
    expect(textOf(details)).toContain('E_DISK_FULL');
    expect(textOf(details)).toContain('QuotaExceededError');
  });
});

describe('M10 parts: Tabs keyboard and ARIA contract', () => {
  const items: readonly TabItem[] = [
    { id: 'near', label: '近况' },
    { id: 'people', label: '人物' },
    { id: 'disabled', label: '未接入', disabled: true, disabledReason: '阶段 2 接入' },
  ];

  it('renders tablist/tab/tabpanel roles, aria-selected, ids and tabindex', () => {
    const vnode = Tabs({ id: 'home-tabs', label: '主页分区', items, activeId: 'people', onChange: () => undefined });
    const [tablist] = findAll(vnode, (node) => node.props.role === 'tablist');
    expect(tablist).toBeDefined();
    expect(tablist?.props['aria-label']).toBe('主页分区');
    const tabs = findAll(vnode, (node) => node.props.role === 'tab');
    expect(tabs).toHaveLength(3);
    expect(tabs.map((tab) => tab.props['aria-selected'])).toEqual(['false', 'true', 'false']);
    expect(tabs.map((tab) => tab.props.tabIndex)).toEqual([-1, 0, -1]);
    expect(tabs[0]?.props.id).toBe('home-tabs-tab-near');
    expect(tabs[0]?.props['aria-controls']).toBe('home-tabs-panel-near');
    expect(tabs[2]?.props.disabled).toBe(true);
    expect(textOf(tabs[2])).toContain('阶段 2 接入');
    const [panel] = findAll(vnode, (node) => node.props.role === 'tabpanel');
    expect(panel?.props.id).toBe('home-tabs-panel-people');
    expect(panel?.props['aria-labelledby']).toBe('home-tabs-tab-people');
    expect(panel?.props.tabIndex).toBe(0);
  });

  it('moves with arrow keys/Home/End across generated items and skips disabled tabs', () => {
    expect(nextEnabledTab(items, 0, 'ArrowRight')).toBe(1);
    expect(nextEnabledTab(items, 1, 'ArrowRight')).toBe(0);
    expect(nextEnabledTab(items, 0, 'ArrowLeft')).toBe(1);
    expect(nextEnabledTab(items, 1, 'Home')).toBe(0);
    expect(nextEnabledTab(items, 0, 'End')).toBe(1);
    expect(nextEnabledTab(items, 0, 'ArrowDown')).toBe(0);

    const changes: string[] = [];
    const vnode = Tabs({ id: 'tabset', label: '分类', items, activeId: 'near', onChange: (id) => changes.push(id) });
    const [tablist] = findAll(vnode, (node) => node.props.role === 'tablist');
    const onKeyDown = tablist?.props.onKeyDown as (event: { key: string; preventDefault: () => void }) => void;
    let prevented = 0;
    onKeyDown({ key: 'ArrowRight', preventDefault: () => { prevented += 1; } });
    onKeyDown({ key: 'End', preventDefault: () => { prevented += 1; } });
    expect(changes).toEqual(['people', 'people']);
    expect(prevented).toBe(2);
  });
});

describe('M10 parts: Card, Progress, PersonLink, Meter, Dialog ids', () => {
  it('Card renders a heading level and content container', () => {
    const card = Card({ title: '近况', headingLevel: 'h2', subtitle: '第 12 月', children: '内容' });
    expect((card as VNodeLike).type).toBe('section');
    expect((card as VNodeLike).props.class).toContain('ui-card');
    expect(findAll(card, byType('h2'))).toHaveLength(1);
    expect(findAll(card, byType('h3'))).toHaveLength(0);
    expect(textOf(card)).toContain('近况');
    expect(textOf(card)).toContain('第 12 月');
    expect(textOf(card)).toContain('内容');
  });

  it('Progress shows completed/total and committed months as text without inventing a percentage', () => {
    let cancelled = 0;
    const vnode = Progress({
      label: '推进',
      completed: 3,
      total: 12,
      committedMonths: 2,
      cancelSupported: true,
      onCancel: () => {
        cancelled += 1;
      },
    });
    const text = textOf(vnode);
    expect(text).toContain('已完成 3/12');
    expect(text).toContain('已提交 2 个月');
    expect(text).toContain('支持取消');
    expect(text).not.toContain('%');
    const [progress] = findAll(vnode, byType('progress'));
    expect(progress?.props.max).toBe(12);
    expect(progress?.props.value).toBe(3);
    const [cancelButton] = findAll(vnode, (node) => node.type === Button);
    expect(cancelButton).toBeDefined();
    expect(textOf(cancelButton)).toContain('取消推进');

    const unsupported = Progress({ completed: 1, total: 0, committedMonths: 1, cancelSupported: false });
    expect(textOf(unsupported)).toContain('不支持取消');
    expect(textOf(unsupported)).not.toContain('%');
    expect(textOf(unsupported)).not.toContain('NaN');
    const [indeterminate] = findAll(unsupported, byType('progress'));
    expect(indeterminate?.props.value).toBeUndefined();
    expect(findAll(unsupported, (node) => node.type === Button)).toHaveLength(0);
    expect(cancelled).toBe(0);
  });

  it('PersonLink shows names (never raw ids), explains missing names and disambiguates duplicates', () => {
    const linked = PersonLink({ characterId: 'character_000001', name: '沈青' });
    const [anchor] = findAll(linked, byType('a'));
    expect(anchor?.props.href).toBe('#/game/person/character_000001');
    expect(textOf(linked)).toContain('沈青');
    expect(textOf(linked)).not.toContain('character_000001');
    expect(textOf(linked)).not.toContain('岁');

    const disambiguated = PersonLink({
      characterId: 'character_000001',
      name: '沈青',
      ageMonths: 240,
      locationName: '霜原',
      disambiguate: true,
    });
    expect(textOf(disambiguated)).toContain('沈青');
    expect(textOf(disambiguated)).toContain('20 岁');
    expect(textOf(disambiguated)).toContain('霜原');
    expect(textOf(disambiguated)).not.toContain('character_000001');

    const missingName = PersonLink({ characterId: 'character_000001', name: null });
    expect(textOf(missingName)).toContain('未记录人物');
    expect(textOf(missingName)).not.toContain('character_000001');
    const [details] = findAll(missingName, byType('details'));
    expect(details).toBeDefined();
    expect(textOf(details)).toContain('缺少姓名');

    const noId = PersonLink({ characterId: null, name: '沈青' });
    expect(findAll(noId, byType('a'))).toHaveLength(0);
    expect(textOf(noId)).toContain('沈青');
    const namelessNoId = PersonLink({ characterId: null, name: null });
    expect(findAll(namelessNoId, byType('a'))).toHaveLength(0);
    expect(textOf(namelessNoId)).toContain('未记录人物');
  });

  it('Meter shows value + unit + range text and meter semantics, not only a colour bar', () => {
    const vnode = Meter({ label: '体力', value: 60, min: 0, max: 100, unit: '点' });
    const [meter] = findAll(vnode, byType('meter'));
    expect(meter?.props.value).toBe(60);
    expect(meter?.props.min).toBe(0);
    expect(meter?.props.max).toBe(100);
    const text = textOf(vnode);
    expect(text).toContain('体力');
    expect(text).toContain('60 点');
    expect(text).toContain('范围 0–100 点');
  });

  it('Dialog exposes stable aria ids for title/description', () => {
    expect(dialogIds('confirm-save')).toEqual({
      dialogId: 'confirm-save',
      titleId: 'confirm-save-title',
      descriptionId: 'confirm-save-description',
    });
    expect(typeof Dialog).toBe('function');
  });
});

describe('M10 useStore: external store observation', () => {
  it('reports the current snapshot immediately, forwards updates and unsubscribes without touching the store', () => {
    const store = createUiStore();
    const seen: boolean[] = [];
    const unsubscribe = observeUiStore(store, (snapshot) => seen.push(snapshot.developer));
    expect(seen).toEqual([false]);
    store.setState((snapshot) => ({ ...snapshot, developer: true }));
    expect(seen).toEqual([false, true]);
    unsubscribe();
    store.setState((snapshot) => ({ ...snapshot, developer: false }));
    expect(seen).toEqual([false, true]);
    expect(store.getSnapshot().developer).toBe(false);
  });
});

describe('M11 parts: unified intent confirmation dialog (DTO/intent only)', () => {
  const INTENT: UiIntent = { kind: 'start_combat', arenaId: 'arena_1', mode: 'hostile', objective: { kind: 'defeat' }, allyIds: ['character_a'], opponentIds: ['character_b'], orders: [{ condition: { kind: 'always' }, actionId: 'guard', techniqueId: null }], interruptionPolicy: 'important-events' };
  const ENABLED: DomainActionDto = { kind: 'start_combat', enabled: true, reason: null };
  const DISABLED: DomainActionDto = { kind: 'start_combat', enabled: false, reason: '附近没有可交锋的对手。' };
  const PREFLIGHT: PreflightResult = {
    revision: 4,
    allowed: true,
    reason: null,
    caution: '满持有者：只有掷出遗物时才会因持有名额上限被拒绝。',
    odds: { kind: 'multi-step' },
  };

  it('exports the stateful IntentDialog component wired to the controller', () => {
    expect(typeof IntentDialog).toBe('function');
  });

  it('formats all PreflightOdds kinds without inventing odds', () => {
    expect(formatPreflightOdds({ kind: 'none' })).toBe('确定（不显示概率）');
    expect(formatPreflightOdds({ kind: 'chance', chanceBP: 6250 })).toBe('成功率 62.5%');
    expect(formatPreflightOdds({ kind: 'chance', chanceBP: 10000 })).toBe('成功率 100%');
    expect(formatPreflightOdds({
      kind: 'outcomes',
      outcomes: [
        { outcome: 'hold', label: '守成', chanceBP: 5000 },
        { outcome: 'lose', label: '失守', chanceBP: 5000 },
      ],
    })).toBe('守成 50%；失守 50%');
    expect(formatPreflightOdds({ kind: 'multi-step' })).toBe('多步模拟，不提供胜率');
  });

  it('confirmGuard requires enabled action, allowed preflight and matching revision', () => {
    expect(confirmGuard(PREFLIGHT, 4, ENABLED)).toEqual({ ok: true });
    const disabled = confirmGuard(PREFLIGHT, 4, DISABLED);
    expect(disabled.ok).toBe(false);
    if (!disabled.ok) {
      expect(disabled.code).toBe('ACTION_DISABLED');
      expect(disabled.reason).toContain('对手');
    }
    const noPreflight = confirmGuard(null, 4, ENABLED);
    expect(noPreflight.ok).toBe(false);
    if (!noPreflight.ok) expect(noPreflight.code).toBe('NO_PREFLIGHT');
    const rejected = confirmGuard({ ...PREFLIGHT, allowed: false, reason: '能量不足。' }, 4, ENABLED);
    expect(rejected.ok).toBe(false);
    if (!rejected.ok) {
      expect(rejected.code).toBe('PREFLIGHT_REJECTED');
      expect(rejected.reason).toBe('能量不足。');
    }
    const stale = confirmGuard(PREFLIGHT, 5, ENABLED);
    expect(stale.ok).toBe(false);
    if (!stale.ok) {
      expect(stale.code).toBe('STALE_REVISION');
      expect(stale.reason).toContain('重新预检');
    }
  });

  it('controller preflights on open, executes only with matching revision and re-preflights on stale revision', async () => {
    const preflightCalls: UiIntent[] = [];
    const executeCalls: UiIntent[] = [];
    const executed: IntentOutcome[] = [];
    let preflightResult: PreflightResult = PREFLIGHT;
    const controller = createIntentDialogController({
      id: 'intent-dialog',
      intent: INTENT,
      action: ENABLED,
      costText: '行动 1 个月',
      preflight: async (intent) => {
        preflightCalls.push(intent);
        return { ok: true, value: preflightResult } as PortResult<PreflightResult>;
      },
      execute: async (intent) => {
        executeCalls.push(intent);
        return {
          ok: true,
          value: { revision: 5, dashboard: {} as never, events: [] },
        } as PortResult<IntentOutcome>;
      },
      onClose: () => undefined,
      onExecuted: (outcome) => executed.push(outcome),
    });
    const opened = await controller.open();
    expect(preflightCalls).toEqual([INTENT]);
    expect(opened.phase).toBe('ready');
    expect(opened.canConfirm).toBe(true);
    expect(opened.oddsText).toBe('多步模拟，不提供胜率');
    expect(opened.cautionText).toContain('满持有者');
    expect(opened.reasonText).toBe('引擎预检通过。');
    expect(opened.costText).toBe('行动 1 个月');

    // Stale current revision refuses execution and asks for a re-preflight.
    const staleResult = await controller.confirm(99);
    expect(staleResult).toBeNull();
    expect(executeCalls).toHaveLength(0);
    const staleModel = controller.model();
    expect(staleModel.phase).toBe('failed');
    expect(staleModel.failure?.code).toBe('STALE_REVISION');
    expect(staleModel.canRetry).toBe(true);

    const retried = await controller.retry();
    expect(preflightCalls).toHaveLength(2);
    expect(retried.phase).toBe('ready');
    preflightResult = { ...PREFLIGHT, revision: 5 };
    await controller.retry();
    preflightResult = { ...PREFLIGHT, revision: 4 };
    await controller.retry();
    const confirmed = await controller.confirm(4);
    expect(confirmed?.ok).toBe(true);
    expect(executeCalls).toEqual([INTENT]);
    expect(executed).toHaveLength(1);
    expect(controller.model().phase).toBe('submitted');
    // A second confirm after submission is ignored (no double execute).
    expect(await controller.confirm(4)).toBeNull();
    expect(executeCalls).toHaveLength(1);
  });

  it('controller records preflight and execute failures with retry and next step', async () => {
    const preflightFailure = createIntentDialogController({
      id: 'd1',
      intent: INTENT,
      action: ENABLED,
      costText: null,
      preflight: async () => ({ ok: false, code: 'NO_ACTOR', dataStatus: 'unchanged', message: '没有受控角色。', nextStep: '请先选定受控角色。' }),
      execute: async () => { throw new Error('should not execute'); },
      onClose: () => undefined,
    });
    const model = await preflightFailure.open();
    expect(model.phase).toBe('failed');
    expect(model.canConfirm).toBe(false);
    expect(model.canRetry).toBe(true);
    expect(model.failure).toEqual({ code: 'NO_ACTOR', message: '没有受控角色。', nextStep: '请先选定受控角色。' });

    const executeFailure = createIntentDialogController({
      id: 'd2',
      intent: INTENT,
      action: ENABLED,
      costText: null,
      preflight: async () => ({ ok: true, value: { ...PREFLIGHT, revision: 1 } }),
      execute: async () => ({ ok: false, code: 'STALE_REVISION', dataStatus: 'unchanged', message: '状态已变化。', nextStep: '重新读取后再试。' }),
      onClose: () => undefined,
    });
    await executeFailure.open();
    const result = await executeFailure.confirm(1);
    expect(result?.ok).toBe(false);
    const failed = executeFailure.model();
    expect(failed.phase).toBe('failed');
    expect(failed.failure?.code).toBe('STALE_REVISION');
    expect(failed.canRetry).toBe(true);
  });

  it('intentDialogView renders cost, reason, odds, caution and disabled confirm reason', () => {
    const base: IntentDialogModel = {
      id: 'dialog',
      title: '发起交锋',
      intent: INTENT,
      action: ENABLED,
      costText: '1 个月',
      phase: 'ready',
      preflight: PREFLIGHT,
      oddsText: formatPreflightOdds(PREFLIGHT.odds),
      reasonText: '引擎预检通过。',
      cautionText: PREFLIGHT.caution,
      failure: null,
      canConfirm: true,
      canRetry: false,
      onClose: () => undefined,
      onConfirm: () => undefined,
      onRetry: () => undefined,
    };
    const view = intentDialogView(base);
    const text = textOf(view);
    expect(text).toContain('发起交锋');
    expect(text).toContain('1 个月');
    expect(text).toContain('引擎预检通过。');
    expect(text).toContain('多步模拟，不提供胜率');
    expect(text).toContain('提醒：满持有者');
    const confirmButtons = findAll(view, (vnode) => vnode.type === Button && vnode.props.id === 'dialog-confirm');
    expect(confirmButtons).toHaveLength(1);
    expect(confirmButtons[0]?.props.disabled).not.toBe(true);
    expect(findAll(view, (vnode) => vnode.type === Button && vnode.props.id === 'dialog-retry')).toHaveLength(0);

    const blocked: IntentDialogModel = {
      ...base,
      phase: 'failed',
      canConfirm: false,
      canRetry: true,
      failure: { code: 'STALE_REVISION', message: '世界已更新。', nextStep: '请重新预检后再确认。' },
      reasonText: '世界已更新（修订版不一致），请重新预检后再确认。',
    };
    const blockedView = intentDialogView(blocked);
    const blockedText = textOf(blockedView);
    expect(blockedText).toContain('世界已更新');
    expect(blockedText).toContain('世界已更新（修订版不一致），请重新预检后再确认。');
    const disabledConfirm = findAll(blockedView, (vnode) => vnode.type === Button && vnode.props.id === 'dialog-confirm');
    expect(disabledConfirm).toHaveLength(1);
    expect(disabledConfirm[0]?.props.disabled).toBe(true);
    expect(findAll(blockedView, (vnode) => vnode.type === Button && vnode.props.id === 'dialog-retry')).toHaveLength(1);
  });
});
