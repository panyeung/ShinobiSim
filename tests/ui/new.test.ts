import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { CreationDomainDto } from '../../src/ui/domains';
import type { HistoricalStartMonths, OperationState, UiSnapshot } from '../../src/ui/model';
import NewPage, {
  NEW_CREATE_CONTROL,
  NEW_DEFAULT_ENGINE,
  NEW_NAME_MAX_LENGTH,
  NEW_SEED_MAX_LENGTH,
  buildCreateWorldInput,
  defaultCreateDraft,
  newView,
  resolveDefaultEngine,
  validateWorldName,
  validateWorldSeed,
  type CreateDraft,
} from '../../src/ui/pages/new';

function snapshotOf(overrides: Partial<UiSnapshot> = {}): UiSnapshot {
  return {
    route: { id: 'new', params: {} },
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

function creationDto(overrides: Partial<CreationDomainDto> = {}): CreationDomainDto {
  return {
    domain: 'creation',
    scope: null,
    revision: 0,
    defaultProfile: 'm9',
    professions: [
      { id: 'shinobi-m5:profession-1', label: '忍者', detail: null },
      { id: 'shinobi-m5:profession-2', label: '武士', detail: null },
    ],
    capabilities: [
      { label: 'standard-legacy', title: '标准与传承', description: '秘境探索、历史起点、传承与模组。默认玩法。' },
      { label: 'career-combat', title: '生涯与天下', description: '修行、旅行、合约、交锋与俘虏。' },
      { label: 'civilization', title: '文明与治理', description: '建村、机构、研究、战争与议和（与生涯共用同一 M6 世界）。' },
    ],
    historicalStarts: [
      { months: 60, label: '第 60 月' },
      { months: 120, label: '第 120 月' },
    ],
    scenarios: [
      { scenarioId: 'scenario_ruin', label: '废墟年代', modIds: [], ready: true, reason: null },
      { scenarioId: 'scenario_broken', label: '缺包场景', modIds: ['mod_x'], ready: false, reason: '缺少模组 mod_x' },
    ],
    actions: [],
    ...overrides,
  };
}

const VALID_DRAFT: CreateDraft = {
  engine: 'm9',
  name: '测试世界',
  seed: 'm11-ui-standard-1',
  professionId: null,
  historicalStartMonths: null,
  scenarioId: null,
};

const READY = { creation: creationDto(), creationPhase: 'ready' as const, creationError: null };

describe('M11 new page: profile choice, defaults and ability differences', () => {
  it('exports a page component and pure view-model, and keeps the create control locator', () => {
    expect(typeof NewPage).toBe('function');
    expect(typeof newView).toBe('function');
    expect(NEW_SEED_MAX_LENGTH).toBe(128);
    expect(NEW_NAME_MAX_LENGTH).toBe(40);
    expect(NEW_DEFAULT_ENGINE).toBe('m9');
    expect(NEW_CREATE_CONTROL).toBe('new.world-create-submit');
  });

  it('defaults to 标准与传承 (M9) and lists both profiles with what each can and cannot do', () => {
    const view = newView(snapshotOf(), defaultCreateDraft(), READY);
    expect(view.engine).toBe('m9');
    expect(view.profiles).toHaveLength(2);
    const m9 = view.profiles.find((profile) => profile.engine === 'm9');
    const m6 = view.profiles.find((profile) => profile.engine === 'm6');
    expect(m9?.label).toBe('标准与传承');
    expect(m9?.selected).toBe(true);
    expect(m6?.label).toBe('生涯与天下');
    expect(m6?.selected).toBe(false);
    expect(m6?.capabilityTitles).toContain('生涯与天下');
    expect(m6?.capabilityTitles).toContain('文明与治理');
    for (const profile of view.profiles) {
      expect(profile.canDo.length).toBeGreaterThan(0);
      expect(profile.cannotDo.length).toBeGreaterThan(0);
    }
    expect(m6?.canDo.join(' ')).toContain('修行');
    expect(m6?.cannotDo.join(' ')).toContain('秘境');
    expect(m9?.canDo.join(' ')).toContain('秘境');
    expect(m9?.cannotDo.join(' ')).toContain('修行');
    // No M10 stage-2 placeholder copy remains.
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain('阶段2');
    expect(serialized).not.toContain('阶段 2');
  });

  it('accepts a DTO defaultProfile of m6 when the backend says so, while M11 defaults to m9', () => {
    expect(defaultCreateDraft().engine).toBe('m9');
    expect(newView(snapshotOf(), defaultCreateDraft(), READY).engine).toBe('m9');
    expect(resolveDefaultEngine(creationDto())).toBe('m9');
    expect(resolveDefaultEngine(creationDto({ defaultProfile: 'm6' }))).toBe('m6');
    expect(resolveDefaultEngine(null)).toBe('m9');
  });
});

describe('M11 new page: fields, profession and M6/M9 create inputs', () => {
  it('requires a profession for 生涯与天下 (M6) and builds the M6 create input', () => {
    const draft: CreateDraft = { ...VALID_DRAFT, engine: 'm6', professionId: null };
    const blocked = newView(snapshotOf(), draft, READY);
    expect(blocked.profession.error).not.toBeNull();
    expect(blocked.canCreate).toBe(false);
    expect(blocked.createDisabledReason).toContain('职业');
    expect(buildCreateWorldInput(draft, READY).ok).toBe(false);

    const selected = newView(snapshotOf(), { ...draft, professionId: 'shinobi-m5:profession-2' }, READY);
    expect(selected.profession.error).toBeNull();
    expect(selected.profession.options.map((option) => option.value)).toContain('shinobi-m5:profession-2');
    expect(selected.canCreate).toBe(true);
    expect(buildCreateWorldInput({ ...draft, professionId: 'shinobi-m5:profession-2' }, READY)).toEqual({
      ok: true,
      input: {
        engine: 'm6',
        name: '测试世界',
        seed: 'm11-ui-standard-1',
        professionId: 'shinobi-m5:profession-2',
      },
    });
  });

  it('allows the M9 default profession and builds a standard M9 create input at month 0', () => {
    const view = newView(snapshotOf(), VALID_DRAFT, READY);
    expect(view.profession.error).toBeNull();
    expect(view.profession.options[0]?.label).toContain('默认职业');
    expect(view.m9Options).not.toBeNull();
    expect(view.m9Options?.startText).toContain('第 0 月');
    expect(view.canCreate).toBe(true);
    expect(buildCreateWorldInput(VALID_DRAFT, READY)).toEqual({
      ok: true,
      input: { engine: 'm9', name: '测试世界', seed: 'm11-ui-standard-1', professionId: null },
    });
  });

  it('adds a historical start OR a scenario for M9 and enforces mutual exclusion', () => {
    const historical: CreateDraft = { ...VALID_DRAFT, historicalStartMonths: 60 };
    const historicalView = newView(snapshotOf(), historical, READY);
    expect(historicalView.m9Options?.startText).toContain('第 60 月');
    expect(historicalView.m9Options?.historical.options.map((option) => option.value)).toEqual(['', '60', '120']);
    expect(historicalView.m9Options?.scenario.disabledReason).toContain('互斥');
    expect(buildCreateWorldInput(historical, READY)).toEqual({
      ok: true,
      input: {
        engine: 'm9',
        name: '测试世界',
        seed: 'm11-ui-standard-1',
        professionId: null,
        historicalStartMonths: 60,
      },
    });

    const scenario: CreateDraft = { ...VALID_DRAFT, scenarioId: 'scenario_ruin' };
    const scenarioView = newView(snapshotOf(), scenario, READY);
    expect(scenarioView.m9Options?.startText).toContain('废墟年代');
    expect(scenarioView.m9Options?.historical.disabledReason).toContain('互斥');
    expect(buildCreateWorldInput(scenario, READY)).toEqual({
      ok: true,
      input: {
        engine: 'm9',
        name: '测试世界',
        seed: 'm11-ui-standard-1',
        professionId: null,
        scenarioId: 'scenario_ruin',
      },
    });

    const both: CreateDraft = { ...VALID_DRAFT, historicalStartMonths: 60, scenarioId: 'scenario_ruin' };
    const bothBuild = buildCreateWorldInput(both, READY);
    expect(bothBuild.ok).toBe(false);
    if (!bothBuild.ok) expect(bothBuild.reason).toContain('互斥');
    const bothView = newView(snapshotOf(), both, READY);
    expect(bothView.canCreate).toBe(false);
    expect(bothView.createDisabledReason).toContain('互斥');
  });

  it('rejects an unavailable scenario with its reason instead of silently dropping it', () => {
    const broken: CreateDraft = { ...VALID_DRAFT, scenarioId: 'scenario_broken' };
    const build = buildCreateWorldInput(broken, READY);
    expect(build.ok).toBe(false);
    if (!build.ok) expect(build.reason).toContain('缺少模组 mod_x');
    const view = newView(snapshotOf(), broken, READY);
    expect(view.canCreate).toBe(false);
    expect(view.createDisabledReason).toContain('缺少模组 mod_x');
    const option = view.m9Options?.scenario.options.find((entry) => entry.value === 'scenario_broken');
    expect(option?.disabled).toBe(true);
  });

  it('property: generated drafts never emit both historicalStartMonths and scenarioId (fast-check)', () => {
    const months = fc.constantFrom<HistoricalStartMonths | null>(null, 60, 120);
    fc.assert(
      fc.property(months, fc.option(fc.constantFrom('scenario_ruin', 'scenario_broken'), { nil: null }), (historicalStartMonths, scenarioId) => {
        const draft: CreateDraft = { ...VALID_DRAFT, historicalStartMonths, scenarioId };
        const build = buildCreateWorldInput(draft, READY);
        if (historicalStartMonths !== null && scenarioId !== null) {
          expect(build.ok).toBe(false);
          return;
        }
        if (scenarioId === 'scenario_broken') {
          expect(build.ok).toBe(false);
          return;
        }
        expect(build.ok).toBe(true);
        if (build.ok && build.input.engine === 'm9') {
          expect(build.input.historicalStartMonths !== undefined && build.input.scenarioId !== undefined).toBe(false);
          if (historicalStartMonths !== null) expect(build.input.historicalStartMonths).toBe(historicalStartMonths);
          if (scenarioId === 'scenario_ruin') expect(build.input.scenarioId).toBe('scenario_ruin');
        }
      }),
      { seed: 20261229, numRuns: 100 },
    );
  });
});

describe('M10 new page: seed/name validation and create gating', () => {
  it('blocks creation with a non-empty reason when the seed is empty', () => {
    const view = newView(snapshotOf(), { ...VALID_DRAFT, seed: '' }, READY);
    expect(view.seed.valid).toBe(false);
    expect(view.seed.error).not.toBeNull();
    expect(view.canCreate).toBe(false);
    expect(view.createDisabledReason).not.toBeNull();
  });

  it('blocks creation at 129 seed characters and accepts exactly 128', () => {
    const tooLong = newView(snapshotOf(), { ...VALID_DRAFT, seed: 'x'.repeat(129) }, READY);
    expect(tooLong.seed.valid).toBe(false);
    expect(tooLong.seed.error).toContain('129');
    expect(tooLong.canCreate).toBe(false);

    const exact = newView(snapshotOf(), { ...VALID_DRAFT, seed: 'x'.repeat(128) }, READY);
    expect(exact.seed.valid).toBe(true);
    expect(exact.seed.error).toBeNull();
    expect(exact.canCreate).toBe(true);
    expect(exact.createDisabledReason).toBeNull();
  });

  it('keeps the raw draft text and validates the world name against 1..40', () => {
    expect(validateWorldName('')).not.toBeNull();
    expect(validateWorldName('   ')).not.toBeNull();
    expect(validateWorldName('a')).toBeNull();
    expect(validateWorldName('a'.repeat(40))).toBeNull();
    expect(validateWorldName('a'.repeat(41))).toContain('41');
    expect(validateWorldSeed('')).not.toBeNull();
    expect(validateWorldSeed('x'.repeat(129))).toContain('129');
    expect(validateWorldSeed('x'.repeat(128))).toBeNull();
    const longName = '名'.repeat(41);
    const view = newView(snapshotOf(), { ...VALID_DRAFT, name: longName }, READY);
    expect(view.name.value).toBe(longName);
    expect(view.canCreate).toBe(false);
    expect(view.createDisabledReason).toContain('40');
  });

  it('property: create is gated iff name/seed are valid, profile requirements hold and nothing is pending (fast-check)', () => {
    const operation = fc.oneof(
      fc.constant<OperationState>({ status: 'idle' }),
      fc.constant<OperationState>({ status: 'running', id: 'op', label: '创建世界', cancelSupported: false }),
    );
    fc.assert(
      fc.property(fc.string(), fc.string(), operation, fc.constantFrom<'m6' | 'm9'>('m6', 'm9'), (name, seed, op, engine) => {
        const draft: CreateDraft = {
          ...VALID_DRAFT,
          name,
          seed,
          engine,
          professionId: engine === 'm6' ? 'shinobi-m5:profession-1' : null,
        };
        const view = newView(snapshotOf({ operation: op }), draft, READY);
        const nameValid = name.trim().length >= 1 && name.trim().length <= NEW_NAME_MAX_LENGTH;
        const seedValid = seed.length >= 1 && seed.length <= NEW_SEED_MAX_LENGTH;
        const pending = op.status === 'running';
        expect(view.canCreate).toBe(nameValid && seedValid && !pending);
        if (view.canCreate) expect(view.createDisabledReason).toBeNull();
        else expect((view.createDisabledReason ?? '').length).toBeGreaterThan(0);
        expect(view.name.value).toBe(name);
        expect(view.seed.value).toBe(seed);
      }),
      { seed: 20261229 },
    );
  });
});

describe('M11 new page: five states (normal, disabled/empty, error, pending, confirmation focus)', () => {
  it('normal: shows the pre-submit confirmation summary and focus target', () => {
    const view = newView(snapshotOf(), VALID_DRAFT, READY);
    expect(view.summary.title).toBe('创建前确认');
    expect(view.summary.profileText).toContain('标准与传承');
    expect(view.summary.nameText).toBe('测试世界');
    expect(view.summary.startText).toContain('第 0 月');
    expect(view.summary.canSubmitText).toContain('可以创建');
    expect(view.summary.focusTargetId).toBe('new-create');
    expect(view.focusOrder[view.focusOrder.length - 1]).toBe('new-create');
  });

  it('disabled/empty: explains why the create control is unavailable while fields are empty', () => {
    const empty = newView(snapshotOf(), defaultCreateDraft(), READY);
    expect(empty.canCreate).toBe(false);
    expect(empty.name.valid).toBe(false);
    expect(empty.seed.valid).toBe(false);
    expect(empty.createDisabledReason).toContain('世界名称');
    expect(empty.summary.canSubmitText).toBe(empty.createDisabledReason);
  });

  it('pending: shows pending text immediately and disables submit', () => {
    const running: OperationState = {
      status: 'running',
      id: 'ui-op-1',
      label: '创建世界',
      cancelSupported: false,
    };
    const view = newView(snapshotOf({ operation: running }), VALID_DRAFT, READY);
    expect(view.pending).toBe(true);
    expect(view.pendingText).toContain('正在创建世界');
    expect(view.canCreate).toBe(false);
    expect(view.createDisabledReason).toContain('正在创建世界');
  });

  it('error: keeps inputs and exposes three-part copy plus retry', () => {
    const failed: OperationState = {
      status: 'failed',
      code: 'M9_CREATE_FAILED',
      dataStatus: 'unchanged',
      message: '创建世界失败：引擎拒绝；未写入、未改变任何数据。',
      nextStep: '未发生持久变更；修正后重试即可。',
    };
    const draft: CreateDraft = { ...VALID_DRAFT, name: '保留的名字', seed: '保留的种子' };
    const view = newView(snapshotOf({ operation: failed }), draft, READY);
    expect(view.error).not.toBeNull();
    expect(view.error?.message).toBe(failed.message);
    expect(view.error?.dataStatus).toContain('未改变');
    expect(view.error?.nextStep).toBe(failed.nextStep);
    expect(view.error?.code).toBe('M9_CREATE_FAILED');
    expect(view.error?.retryLabel.length).toBeGreaterThan(0);
    expect(view.name.value).toBe(draft.name);
    expect(view.seed.value).toBe(draft.seed);
    expect(view.canCreate).toBe(true);
  });

  it('creation option load error is honest and retryable while the standard M9 start stays possible', () => {
    const view = newView(snapshotOf(), VALID_DRAFT, {
      creation: null,
      creationPhase: 'error',
      creationError: '读取创建选项失败：适配器不可用。',
    });
    expect(view.creationState.phase).toBe('error');
    expect(view.creationState.message).toContain('读取创建选项失败');
    expect(view.creationState.retryLabel).not.toBeNull();
    expect(view.canCreate).toBe(true);
    expect(view.m9Options?.note).toContain('标准起点');
  });

  it('loading creation options shows a status and keeps M6 creation disabled until professions arrive', () => {
    const m6: CreateDraft = { ...VALID_DRAFT, engine: 'm6', professionId: 'shinobi-m5:profession-1' };
    const view = newView(snapshotOf(), m6, { creation: null, creationPhase: 'loading', creationError: null });
    expect(view.creationState.phase).toBe('loading');
    expect(view.creationState.message).toContain('正在读取');
    expect(view.canCreate).toBe(false);
    expect(view.createDisabledReason).toContain('创建选项');
  });

  it('D63: M6 creation DTO historical starts (0/60/120/180/240, Chinese labels) flow into the new page with empty scenarios', () => {
    const historicalStarts = [
      { months: 0 as const, label: '0 年（新世界，0 月）' },
      { months: 60 as const, label: '5 年（60 月）' },
      { months: 120 as const, label: '10 年（120 月）' },
      { months: 180 as const, label: '15 年（180 月）' },
      { months: 240 as const, label: '20 年（240 月）' },
    ];
    const local = {
      creation: creationDto({ defaultProfile: 'm9', historicalStarts, scenarios: [] }),
      creationPhase: 'ready' as const,
      creationError: null,
    };
    const view = newView(snapshotOf(), VALID_DRAFT, local);
    expect(view.engine).toBe('m9');
    expect(view.m9Options?.historical.options).toEqual([
      { value: '', label: '标准起点（第 0 月）', disabled: false },
      ...historicalStarts.map((entry) => ({
        value: String(entry.months),
        label: entry.label,
        disabled: false,
      })),
    ]);
    expect(view.m9Options?.scenario.options).toEqual([
      { value: '', label: '不使用场景', disabled: false },
    ]);
    expect(view.m9Options?.emptyNote).toBeNull();

    for (const entry of historicalStarts) {
      const build = buildCreateWorldInput(
        { ...VALID_DRAFT, historicalStartMonths: entry.months },
        local,
      );
      expect(build).toEqual({
        ok: true,
        input: {
          engine: 'm9',
          name: '测试世界',
          seed: 'm11-ui-standard-1',
          professionId: null,
          historicalStartMonths: entry.months,
        },
      });
    }
  });
});
