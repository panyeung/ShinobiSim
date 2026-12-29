/**
 * M11 新游戏页 (design §6, §5.2, D57; card M11-U1).
 *
 * Offers exactly two profiles: 标准与传承 (M9, default and pre-selected) and
 * 生涯与天下 (M6, carrying both 职业与交锋 and 文明与治理 capability labels).
 * Each profile states what it can and cannot do. Both profiles take name, seed
 * and profession; the M9 profile additionally accepts a historical start OR a
 * scenario (mutually exclusive, D49). Create options come from the
 * session-free `creation` domain DTO; the page never re-derives availability.
 * Inputs keep the user's raw text (no silent clamping) and are retained on
 * failure (G2).
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import type { DataStatus } from '../adapters/port';
import type {
  CreationCapabilityDto,
  CreationDomainDto,
  CreationProfessionDto,
  CreationScenarioDto,
} from '../domains';
import type {
  CreateWorldInput,
  HistoricalStartMonths,
  OperationState,
  PageProps,
  UiSnapshot,
} from '../model';
import { Button } from '../parts/button';
import { Card } from '../parts/card';
import { ErrorPanel } from '../parts/error-panel';
import { Field } from '../parts/field';
import './new.css';

export const NEW_NAME_MAX_LENGTH = 40;
export const NEW_SEED_MAX_LENGTH = 128;
export const NEW_STANDARD_START_LABEL = '标准起点（第 0 月）';
export const NEW_DEFAULT_ENGINE = 'm9' as const;
export const NEW_CREATE_CONTROL = 'new.world-create-submit';

export const NEW_PROFILE_LABELS: Readonly<Record<'m6' | 'm9', string>> = Object.freeze({
  m9: '标准与传承',
  m6: '生涯与天下',
});

export const NEW_PROFILE_CAN_DO: Readonly<Record<'m6' | 'm9', readonly string[]>> = Object.freeze({
  m9: ['秘境探索与七种秘境操作', '历史起点与选人、Legends 传承', '快照与分支、模组与场景'],
  m6: ['修行、旅行、合约、交锋与俘虏', '家族授权与天下（建村、机构、研究、战争与议和）'],
});

export const NEW_PROFILE_CANNOT_DO: Readonly<Record<'m6' | 'm9', readonly string[]>> = Object.freeze({
  m9: ['手动修行、传授与自由旅行', '发布、接受或撤销合约', '交锋、俘虏与逃脱', '建村、机构、研究与宣战'],
  m6: ['秘境探索与七种秘境操作', '历史起点与场景新建', 'Legends、快照与分支', '模组安装与场景管理'],
});

const DEFAULT_CAPABILITIES: readonly CreationCapabilityDto[] = Object.freeze([
  { label: 'standard-legacy', title: '标准与传承', description: '秘境探索、历史起点、传承与模组。默认玩法。' },
  { label: 'career-combat', title: '生涯与天下', description: '修行、旅行、合约、交锋与俘虏。' },
  { label: 'civilization', title: '文明与治理', description: '建村、机构、研究、战争与议和（与生涯共用同一 M6 世界）。' },
]);

const HISTORICAL_START_MONTHS: readonly HistoricalStartMonths[] = [0, 60, 120, 180, 240];

export type NewEngine = 'm6' | 'm9';

export interface CreateDraft {
  readonly engine: NewEngine;
  readonly name: string;
  readonly seed: string;
  readonly professionId: string | null;
  readonly historicalStartMonths: HistoricalStartMonths | null;
  readonly scenarioId: string | null;
}

export type CreationPhase = 'idle' | 'loading' | 'ready' | 'error';

export interface NewLocalState {
  readonly creation?: CreationDomainDto | null;
  readonly creationPhase?: CreationPhase;
  readonly creationError?: string | null;
}

export interface NewFieldView {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly hint: string;
  readonly error: string | null;
  readonly valid: boolean;
}

export interface NewSelectOptionView {
  readonly value: string;
  readonly label: string;
  readonly disabled: boolean;
}

export interface NewSelectView {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly hint: string;
  readonly error: string | null;
  readonly options: readonly NewSelectOptionView[];
  readonly disabledReason: string | null;
}

export interface NewProfileView {
  readonly engine: NewEngine;
  readonly inputId: string;
  readonly label: string;
  readonly selected: boolean;
  readonly capabilityTitles: readonly string[];
  readonly canDo: readonly string[];
  readonly cannotDo: readonly string[];
}

export interface NewM9OptionsView {
  readonly historical: NewSelectView;
  readonly scenario: NewSelectView;
  readonly mutualExclusionNote: string;
  readonly startText: string;
  readonly note: string;
  readonly emptyNote: string | null;
}

export interface NewCreationStateView {
  readonly phase: CreationPhase;
  readonly message: string | null;
  readonly retryLabel: string | null;
}

export interface NewConfirmSummaryView {
  readonly title: string;
  readonly profileText: string;
  readonly nameText: string;
  readonly seedText: string;
  readonly professionText: string;
  readonly startText: string;
  readonly canSubmitText: string;
  readonly focusTargetId: string;
}

export interface NewErrorView {
  readonly title: string;
  readonly message: string;
  readonly dataStatus: string;
  readonly nextStep: string;
  readonly code: string;
  readonly retryLabel: string;
}

export interface NewView {
  readonly engine: NewEngine;
  readonly profiles: readonly NewProfileView[];
  readonly name: NewFieldView;
  readonly seed: NewFieldView;
  readonly profession: NewSelectView;
  readonly capabilityLabel: string;
  readonly scenarioLabel: string;
  readonly startMonthLabel: string;
  readonly m9Options: NewM9OptionsView | null;
  readonly creationState: NewCreationStateView;
  readonly summary: NewConfirmSummaryView;
  readonly createControl: string;
  readonly createLabel: string;
  readonly canCreate: boolean;
  readonly createDisabledReason: string | null;
  readonly pending: boolean;
  readonly pendingText: string | null;
  readonly error: NewErrorView | null;
  readonly focusOrder: readonly string[];
  readonly layout: 'stacked';
  readonly backLabel: string;
  readonly backHash: string;
  readonly backAction: string;
}

export interface CreateInputBuild {
  readonly ok: true;
  readonly input: CreateWorldInput;
}
export type CreateInputResult = CreateInputBuild | { readonly ok: false; readonly reason: string };

export function defaultCreateDraft(): CreateDraft {
  return {
    engine: NEW_DEFAULT_ENGINE,
    name: '',
    seed: '',
    professionId: null,
    historicalStartMonths: null,
    scenarioId: null,
  };
}

/** DTO `defaultProfile` wins when it names a supported engine; M11 defaults to M9. */
export function resolveDefaultEngine(creation: CreationDomainDto | null): NewEngine {
  return creation?.defaultProfile === 'm6' ? 'm6' : NEW_DEFAULT_ENGINE;
}

/** Mirrors `actions.createWorld` validation: name 1..40 (trimmed), seed 1..128 (raw). */
export function validateWorldName(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length < 1) return '请填写世界名称（1..40 个字符）。';
  if (trimmed.length > NEW_NAME_MAX_LENGTH) {
    return `世界名称过长：最多 ${NEW_NAME_MAX_LENGTH} 个字符，当前 ${trimmed.length} 个。`;
  }
  return null;
}

export function validateWorldSeed(seed: string): string | null {
  if (seed.length < 1) return '请填写世界种子（1..128 个字符）。';
  if (seed.length > NEW_SEED_MAX_LENGTH) {
    return `世界种子过长：最多 ${NEW_SEED_MAX_LENGTH} 个字符，当前 ${seed.length} 个。`;
  }
  return null;
}

function dataStatusText(status: DataStatus): string {
  if (status === 'saved') return '已提交的数据已持久保存；未完成的步骤没有写入。';
  if (status === 'unchanged') return '数据未改变：没有创建世界，现有世界与存档保持不变。';
  return '数据状态无法确认：可能已写入，也可能未写入；请先检查存档列表或重新打开存档核验。';
}

function capabilitiesOf(local: NewLocalState): readonly CreationCapabilityDto[] {
  const fromDto = local.creation?.capabilities ?? [];
  return fromDto.length > 0 ? fromDto : DEFAULT_CAPABILITIES;
}

function capabilitiesFor(engine: NewEngine, local: NewLocalState): readonly CreationCapabilityDto[] {
  const all = capabilitiesOf(local);
  const labels = engine === 'm9' ? ['standard-legacy'] : ['career-combat', 'civilization'];
  return all.filter((capability) => labels.includes(capability.label));
}

function profileViews(draft: CreateDraft, local: NewLocalState): readonly NewProfileView[] {
  return (['m9', 'm6'] as const).map((engine) => {
    const capabilities = capabilitiesFor(engine, local);
    const titles = capabilities.map((capability) => capability.title);
    const descriptions = capabilities
      .map((capability) => capability.description.trim())
      .filter((description) => description.length > 0);
    return {
      engine,
      inputId: `new-engine-${engine}`,
      label: NEW_PROFILE_LABELS[engine],
      selected: draft.engine === engine,
      capabilityTitles: titles.length > 0 ? titles : [NEW_PROFILE_LABELS[engine]],
      canDo: descriptions.length > 0 ? descriptions : NEW_PROFILE_CAN_DO[engine],
      cannotDo: NEW_PROFILE_CANNOT_DO[engine],
    };
  });
}

function professionOptions(
  engine: NewEngine,
  professionId: string | null,
  local: NewLocalState,
): readonly NewSelectOptionView[] {
  const options: NewSelectOptionView[] = [];
  if (engine === 'm9') {
    options.push({ value: '', label: '默认职业（引擎决定）', disabled: false });
  } else {
    options.push({ value: '', label: '请选择职业', disabled: false });
  }
  const professions: readonly CreationProfessionDto[] = local.creation?.professions ?? [];
  for (const profession of professions) {
    options.push({
      value: profession.id,
      label: profession.detail !== null && profession.detail.trim().length > 0
        ? `${profession.label}（${profession.detail}）`
        : profession.label,
      disabled: false,
    });
  }
  if (professionId !== null && !options.some((option) => option.value === professionId)) {
    options.push({ value: professionId, label: '当前所选职业', disabled: false });
  }
  return options;
}

export function buildCreateWorldInput(draft: CreateDraft, local: NewLocalState = {}): CreateInputResult {
  const name = draft.name.trim();
  const nameError = validateWorldName(draft.name);
  if (nameError !== null) return { ok: false, reason: nameError };
  const seedError = validateWorldSeed(draft.seed);
  if (seedError !== null) return { ok: false, reason: seedError };
  if (draft.engine === 'm6') {
    if (draft.professionId === null || draft.professionId.trim().length === 0) {
      return { ok: false, reason: '请选择职业。' };
    }
    return {
      ok: true,
      input: { engine: 'm6', name, seed: draft.seed, professionId: draft.professionId },
    };
  }
  if (draft.historicalStartMonths !== null && draft.scenarioId !== null) {
    return { ok: false, reason: '历史起点与场景互斥：只能选择其中之一。' };
  }
  if (draft.historicalStartMonths !== null) {
    if (!HISTORICAL_START_MONTHS.includes(draft.historicalStartMonths)) {
      return { ok: false, reason: '选择的历史起点不可用。' };
    }
    const available = local.creation?.historicalStarts ?? [];
    if (available.length > 0 && !available.some((entry) => entry.months === draft.historicalStartMonths)) {
      return { ok: false, reason: '选择的历史起点不可用。' };
    }
    return {
      ok: true,
      input: {
        engine: 'm9',
        name,
        seed: draft.seed,
        professionId: draft.professionId,
        historicalStartMonths: draft.historicalStartMonths,
      },
    };
  }
  if (draft.scenarioId !== null) {
    const scenarios = local.creation?.scenarios ?? [];
    const scenario = scenarios.find((entry) => entry.scenarioId === draft.scenarioId);
    if (scenario === undefined) return { ok: false, reason: '选择的场景不可用。' };
    if (!scenario.ready) {
      return { ok: false, reason: `场景不可用：${scenario.reason ?? '缺少依赖。'}` };
    }
    return {
      ok: true,
      input: {
        engine: 'm9',
        name,
        seed: draft.seed,
        professionId: draft.professionId,
        scenarioId: draft.scenarioId,
      },
    };
  }
  return {
    ok: true,
    input: { engine: 'm9', name, seed: draft.seed, professionId: draft.professionId },
  };
}

function startTextOf(draft: CreateDraft, local: NewLocalState): string {
  if (draft.engine !== 'm9') return '不适用（生涯与天下没有历史起点与场景）';
  if (draft.scenarioId !== null) {
    const scenario: CreationScenarioDto | undefined = local.creation?.scenarios.find((entry) => entry.scenarioId === draft.scenarioId);
    return `场景：${scenario?.label ?? '所选场景'}`;
  }
  if (draft.historicalStartMonths !== null) {
    const historical = local.creation?.historicalStarts.find((entry) => entry.months === draft.historicalStartMonths);
    return `历史起点：${historical?.label ?? `第 ${draft.historicalStartMonths} 月`}`;
  }
  return `标准起点：${NEW_STANDARD_START_LABEL}`;
}

function m9OptionsOf(draft: CreateDraft, local: NewLocalState, creationError: string | null): NewM9OptionsView | null {
  if (draft.engine !== 'm9') return null;
  const creation = local.creation ?? null;
  const historicalOptions: NewSelectOptionView[] = [
    { value: '', label: NEW_STANDARD_START_LABEL, disabled: false },
    ...(creation?.historicalStarts ?? []).map((entry) => ({
      value: String(entry.months),
      label: entry.label,
      disabled: false,
    })),
  ];
  const scenarioOptions: NewSelectOptionView[] = [
    { value: '', label: '不使用场景', disabled: false },
    ...(creation?.scenarios ?? []).map((entry) => ({
      value: entry.scenarioId,
      label: entry.ready ? entry.label : `${entry.label}（不可用：${entry.reason ?? '缺少依赖'}）`,
      disabled: !entry.ready,
    })),
  ];
  const note = creationError !== null
    ? `读取历史起点与场景列表失败：${creationError}；仍可使用${NEW_STANDARD_START_LABEL}创建。`
    : local.creationPhase === 'loading'
      ? '正在读取历史起点与场景列表…'
      : '历史起点与场景来自当前可用的内容包与模组。';
  const emptyNote = creation !== null && creation.historicalStarts.length === 0 && creation.scenarios.length === 0
    ? `当前没有可选的历史起点或场景，将使用${NEW_STANDARD_START_LABEL}。`
    : null;
  return {
    historical: {
      id: 'new-historical-start',
      label: '历史起点',
      value: draft.historicalStartMonths === null ? '' : String(draft.historicalStartMonths),
      hint: '选择历史起点后从该月份开始；与场景互斥。',
      error: null,
      options: historicalOptions,
      disabledReason: draft.scenarioId !== null
        ? '已选择场景：历史起点与场景互斥，请先取消场景。'
        : null,
    },
    scenario: {
      id: 'new-scenario',
      label: '场景',
      value: draft.scenarioId ?? '',
      hint: '场景与历史起点互斥；不可用的场景列出了原因。',
      error: null,
      options: scenarioOptions,
      disabledReason: draft.historicalStartMonths !== null
        ? '已选择历史起点：历史起点与场景互斥，请先取消历史起点。'
        : null,
    },
    mutualExclusionNote: '历史起点与场景互斥：只能选择其中之一；切换其中一个会清空另一个。',
    startText: startTextOf(draft, local),
    note,
    emptyNote,
  };
}

function operationErrorView(operation: OperationState): NewErrorView | null {
  if (operation.status !== 'failed') return null;
  return {
    title: '创建世界失败',
    message: operation.message,
    dataStatus: dataStatusText(operation.dataStatus),
    nextStep: operation.nextStep,
    code: operation.code,
    retryLabel: '重试创建',
  };
}

export function newView(snapshot: UiSnapshot, draft: CreateDraft, local: NewLocalState = {}): NewView {
  const operation = snapshot.operation;
  const pending = operation.status === 'running';
  const phase: CreationPhase = local.creationPhase ?? (local.creation !== undefined && local.creation !== null ? 'ready' : 'idle');
  const creationError = local.creationError ?? null;
  const nameError = validateWorldName(draft.name);
  const seedError = validateWorldSeed(draft.seed);
  const nameValid = nameError === null;
  const seedValid = seedError === null;

  const professions = professionOptions(draft.engine, draft.professionId, local);
  let professionError: string | null = null;
  if (draft.engine === 'm6' && (draft.professionId === null || draft.professionId.trim().length === 0)) {
    professionError = '请选择职业。';
  } else if (draft.engine === 'm6' && phase !== 'ready') {
    professionError = phase === 'loading' ? '正在读取职业列表…' : '尚未读取到可选职业。';
  } else if (draft.engine === 'm6' && professions.every((option) => option.value === '')) {
    professionError = '当前没有可选职业。';
  }

  const build = buildCreateWorldInput(draft, local);
  const m9Options = m9OptionsOf(draft, local, creationError);

  let createDisabledReason: string | null = null;
  if (pending) createDisabledReason = `正在${operation.label}，请稍候。`;
  else if (!nameValid) createDisabledReason = nameError;
  else if (!seedValid) createDisabledReason = seedError;
  else if (!build.ok) createDisabledReason = build.reason;
  else if (draft.engine === 'm6' && phase !== 'ready') {
    createDisabledReason = phase === 'loading' ? '正在读取创建选项（职业列表），请稍候。' : '创建选项读取失败：无法确认可选职业。';
  }
  const canCreate = createDisabledReason === null && !pending;

  const profiles = profileViews(draft, local);
  const selectedProfile = profiles.find((profile) => profile.selected) ?? profiles[0]!;
  const startText = startTextOf(draft, local);
  const professionLabel = draft.professionId === null
    ? (draft.engine === 'm9' ? '默认职业（引擎决定）' : '未选择')
    : professions.find((option) => option.value === draft.professionId)?.label ?? draft.professionId;

  const creationState: NewCreationStateView = {
    phase,
    message: phase === 'loading'
      ? '正在读取创建选项（职业、历史起点与场景）…'
      : phase === 'error'
        ? (creationError ?? '读取创建选项失败。')
        : null,
    retryLabel: phase === 'error' ? '重试读取创建选项' : null,
  };

  return {
    engine: draft.engine,
    profiles,
    name: {
      id: 'new-name',
      label: '世界名称',
      value: draft.name,
      hint: `1..${NEW_NAME_MAX_LENGTH} 个字符，显示在存档列表中。`,
      error: nameError,
      valid: nameValid,
    },
    seed: {
      id: 'new-seed',
      label: '世界种子',
      value: draft.seed,
      hint: `1..${NEW_SEED_MAX_LENGTH} 个字符；相同种子生成相同的世界。`,
      error: seedError,
      valid: seedValid,
    },
    profession: {
      id: 'new-profession',
      label: '职业',
      value: draft.professionId ?? '',
      hint: draft.engine === 'm6'
        ? '生涯与天下需要选择初始职业。'
        : '标准与传承默认职业由引擎决定；也可选择具体职业。',
      error: professionError,
      options: professions,
      disabledReason: null,
    },
    capabilityLabel: selectedProfile.label,
    scenarioLabel: startText,
    startMonthLabel: NEW_STANDARD_START_LABEL,
    m9Options,
    creationState,
    summary: {
      title: '创建前确认',
      profileText: `玩法：${selectedProfile.label}${selectedProfile.capabilityTitles.length > 1 ? `（${selectedProfile.capabilityTitles.join(' · ')}）` : ''}`,
      nameText: draft.name.trim().length > 0 ? draft.name.trim() : '（未填写）',
      seedText: draft.seed.length > 0 ? draft.seed : '（未填写）',
      professionText: `职业：${professionLabel}`,
      startText: `起点：${startText}`,
      canSubmitText: canCreate ? '可以创建：将按以上选择新建世界。' : (createDisabledReason ?? '当前不可创建。'),
      focusTargetId: 'new-create',
    },
    createControl: NEW_CREATE_CONTROL,
    createLabel: '创建世界',
    canCreate,
    createDisabledReason,
    pending,
    pendingText: pending ? `正在${operation.label}，请稍候…` : null,
    error: operationErrorView(operation),
    focusOrder: ['new-name', 'new-seed', 'new-profile-m9', 'new-profile-m6', 'new-profession', 'new-create'],
    layout: 'stacked',
    backLabel: '返回开始页',
    backHash: '#/menu',
    backAction: 'navigate',
  };
}

interface ReasonButtonProps {
  readonly id: string;
  readonly variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  readonly reason: string | null;
  readonly onClick?: () => void;
  readonly busy?: boolean;
  readonly busyLabel?: string;
  readonly control?: string;
  readonly children?: ComponentChildren;
}

/** Native button wrapper so M11 smoke control locators live on a real button element. */
function ControlButton(props: ReasonButtonProps): ComponentChildren {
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

export default function NewPage(props: PageProps): ComponentChildren {
  const { snapshot, actions } = props;
  const [draft, setDraft] = useState<CreateDraft>(() => defaultCreateDraft());
  const [creation, setCreation] = useState<CreationDomainDto | null>(null);
  const [creationPhase, setCreationPhase] = useState<CreationPhase>('loading');
  const [creationError, setCreationError] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const appliedDefaultProfile = useRef(false);

  useEffect(() => {
    let active = true;
    setCreationPhase('loading');
    setCreationError(null);
    void actions.readDomain({ kind: 'creation' }).then((result) => {
      if (!active) return;
      if (!result.ok) {
        setCreationPhase('error');
        setCreationError(result.message);
        return;
      }
      const value = result.value;
      setCreation(value);
      setCreationPhase('ready');
      if (!appliedDefaultProfile.current) {
        appliedDefaultProfile.current = true;
        setDraft((current) => ({
          ...current,
          engine: resolveDefaultEngine(value),
          professionId: null,
        }));
      }
    });
    return () => {
      active = false;
    };
  }, [actions, retryTick]);

  const local: NewLocalState = { creation, creationPhase, creationError };
  const view = newView(snapshot, draft, local);

  const selectEngine = (engine: NewEngine): void => {
    setDraft((current) => ({
      ...current,
      engine,
      scenarioId: engine === 'm9' ? current.scenarioId : null,
      historicalStartMonths: engine === 'm9' ? current.historicalStartMonths : null,
    }));
  };

  const onCreate = (): void => {
    if (!view.canCreate) return;
    const build = buildCreateWorldInput(draft, local);
    if (!build.ok) return;
    void actions.createWorld(build.input);
  };

  const goBack = (): void => {
    actions.navigate(view.backHash);
  };

  return (
    <div class="ui-new-page">
      <Card id="new-form" title="新游戏" headingLevel="h2" subtitle="选择玩法并创建世界；默认「标准与传承」">
        {view.pendingText !== null ? (
          <p class="ui-new-pending" role="status" aria-live="polite">
            {view.pendingText}
          </p>
        ) : null}
        {view.error !== null ? (
          <ErrorPanel
            title={view.error.title}
            message={view.error.message}
            dataStatus={view.error.dataStatus}
            nextStep={view.error.nextStep}
            code={view.error.code}
            actions={
              <Button variant="primary" busy={view.pending} onClick={onCreate}>
                {view.error.retryLabel}
              </Button>
            }
          />
        ) : null}

        <fieldset class="ui-new-profiles" aria-label="玩法">
          <legend class="ui-field-label">玩法</legend>
          {view.profiles.map((profile) => (
            <div key={profile.engine} class={`ui-new-profile${profile.selected ? ' ui-new-profile-selected' : ''}`}>
              <label class="ui-new-profile-radio" for={profile.inputId}>
                <input
                  id={profile.inputId}
                  type="radio"
                  name="new-engine"
                  value={profile.engine}
                  checked={profile.selected}
                  onChange={() => selectEngine(profile.engine)}
                />
                <span class="ui-new-profile-title">{profile.label}</span>
              </label>
              <p class="ui-new-profile-caps">
                能力：{profile.capabilityTitles.join(' · ')}
              </p>
              <p class="ui-new-profile-can-title">能做到</p>
              <ul class="ui-new-profile-can">
                {profile.canDo.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
              <p class="ui-new-profile-cannot-title">不能做到</p>
              <ul class="ui-new-profile-cannot">
                {profile.cannotDo.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
          ))}
        </fieldset>

        {view.creationState.message !== null ? (
          <div class={view.creationState.phase === 'error' ? 'ui-new-creation-error' : 'ui-new-creation-status'} role={view.creationState.phase === 'error' ? 'alert' : 'status'}>
            <p>{view.creationState.message}</p>
            {view.creationState.retryLabel !== null ? (
              <Button variant="secondary" onClick={() => setRetryTick((tick) => tick + 1)}>
                {view.creationState.retryLabel}
              </Button>
            ) : null}
          </div>
        ) : null}

        <Field
          id={view.name.id}
          label={view.name.label}
          value={draft.name}
          hint={view.name.hint}
          error={view.name.error ?? undefined}
          required
          onInput={(value) => setDraft((current) => ({ ...current, name: value }))}
        />
        <Field
          id={view.seed.id}
          label={view.seed.label}
          value={draft.seed}
          hint={view.seed.hint}
          error={view.seed.error ?? undefined}
          required
          onInput={(value) => setDraft((current) => ({ ...current, seed: value }))}
        />

        <div class="ui-field">
          <label class="ui-field-label" for={view.profession.id}>
            {view.profession.label}
          </label>
          <select
            id={view.profession.id}
            class="ui-field-input"
            value={view.profession.value}
            aria-invalid={view.profession.error !== null ? 'true' : undefined}
            aria-describedby={`${view.profession.id}-hint${view.profession.error !== null ? ` ${view.profession.id}-error` : ''}`}
            onChange={(event) => {
              const value = event.currentTarget.value;
              setDraft((current) => ({ ...current, professionId: value.length === 0 ? null : value }));
            }}
          >
            {view.profession.options.map((option) => (
              <option key={option.value.length > 0 ? option.value : '__default__'} value={option.value}>
                {option.label}
              </option>
            ))}
          </select>
          <p id={`${view.profession.id}-hint`} class="ui-field-hint">
            {view.profession.hint}
          </p>
          {view.profession.error !== null ? (
            <p id={`${view.profession.id}-error`} class="ui-field-error" role="alert">
              {view.profession.error}
            </p>
          ) : null}
        </div>

        {view.m9Options !== null ? (
          <section class="ui-new-m9-options" aria-labelledby="new-m9-options-title">
            <h3 id="new-m9-options-title" class="ui-card-title">标准与传承的起点</h3>
            <p class="ui-field-hint">{view.m9Options.mutualExclusionNote}</p>
            <div class="ui-field">
              <label class="ui-field-label" for={view.m9Options.historical.id}>
                {view.m9Options.historical.label}
              </label>
              <select
                id={view.m9Options.historical.id}
                class="ui-field-input"
                value={view.m9Options.historical.value}
                disabled={view.m9Options.historical.disabledReason !== null}
                aria-describedby={`${view.m9Options.historical.id}-hint${view.m9Options.historical.disabledReason !== null ? ` ${view.m9Options.historical.id}-reason` : ''}`}
                onChange={(event) => {
                  const raw = event.currentTarget.value;
                  const parsed = raw.length === 0 ? null : (Number(raw) as HistoricalStartMonths);
                  setDraft((current) => ({
                    ...current,
                    historicalStartMonths: parsed,
                    scenarioId: parsed === null ? current.scenarioId : null,
                  }));
                }}
              >
                {view.m9Options.historical.options.map((option) => (
                  <option key={option.value.length > 0 ? option.value : '__standard__'} value={option.value} disabled={option.disabled}>
                    {option.label}
                  </option>
                ))}
              </select>
              <p id={`${view.m9Options.historical.id}-hint`} class="ui-field-hint">
                {view.m9Options.historical.hint}
              </p>
              {view.m9Options.historical.disabledReason !== null ? (
                <p id={`${view.m9Options.historical.id}-reason`} class="ui-field-hint">
                  {view.m9Options.historical.disabledReason}
                </p>
              ) : null}
            </div>
            <div class="ui-field">
              <label class="ui-field-label" for={view.m9Options.scenario.id}>
                {view.m9Options.scenario.label}
              </label>
              <select
                id={view.m9Options.scenario.id}
                class="ui-field-input"
                value={view.m9Options.scenario.value}
                disabled={view.m9Options.scenario.disabledReason !== null}
                aria-describedby={`${view.m9Options.scenario.id}-hint${view.m9Options.scenario.disabledReason !== null ? ` ${view.m9Options.scenario.id}-reason` : ''}`}
                onChange={(event) => {
                  const value = event.currentTarget.value;
                  setDraft((current) => ({
                    ...current,
                    scenarioId: value.length === 0 ? null : value,
                    historicalStartMonths: value.length === 0 ? current.historicalStartMonths : null,
                  }));
                }}
              >
                {view.m9Options.scenario.options.map((option) => (
                  <option key={option.value.length > 0 ? option.value : '__none__'} value={option.value} disabled={option.disabled}>
                    {option.label}
                  </option>
                ))}
              </select>
              <p id={`${view.m9Options.scenario.id}-hint`} class="ui-field-hint">
                {view.m9Options.scenario.hint}
              </p>
              {view.m9Options.scenario.disabledReason !== null ? (
                <p id={`${view.m9Options.scenario.id}-reason`} class="ui-field-hint">
                  {view.m9Options.scenario.disabledReason}
                </p>
              ) : null}
            </div>
            <p class="ui-new-start-summary">起点：{view.m9Options.startText}</p>
            <p class="ui-field-hint">{view.m9Options.note}</p>
            {view.m9Options.emptyNote !== null ? <p class="ui-field-hint">{view.m9Options.emptyNote}</p> : null}
          </section>
        ) : null}

        <section class="ui-new-summary" aria-labelledby="new-summary-title">
          <h3 id="new-summary-title" class="ui-card-title">
            {view.summary.title}
          </h3>
          <dl class="ui-new-summary-fields">
            <dt>玩法</dt>
            <dd>{view.summary.profileText}</dd>
            <dt>名称</dt>
            <dd>{view.summary.nameText}</dd>
            <dt>种子</dt>
            <dd>{view.summary.seedText}</dd>
            <dt>职业</dt>
            <dd>{view.summary.professionText}</dd>
            <dt>起点</dt>
            <dd>{view.summary.startText}</dd>
            <dt>提交</dt>
            <dd>{view.summary.canSubmitText}</dd>
          </dl>
        </section>

        <ControlButton
          id="new-create"
          variant="primary"
          reason={view.createDisabledReason}
          busy={view.pending}
          control={view.createControl}
          onClick={onCreate}
        >
          {view.createLabel}
        </ControlButton>

        <details class="ui-new-tech">
          <summary>技术信息</summary>
          <p>
            技术细节：新建输入按所选玩法区分——标准与传承使用 M9 引擎（可加历史起点或场景，互斥），生涯与天下使用 M6 引擎（含职业与交锋/文明与治理能力）。
          </p>
        </details>
      </Card>

      <a
        class="ui-button ui-button-secondary"
        href={view.backHash}
        onClick={(event) => {
          event.preventDefault();
          goBack();
        }}
      >
        {view.backLabel}
      </a>
    </div>
  );
}
