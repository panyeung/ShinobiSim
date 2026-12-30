/**
 * M11 skills page (修行/职业) — design §5.6, §6, B02 + B10 (teaching).
 *
 * Pure view-model plus a thin preact wrapper over the `skills` domain DTO (and
 * the `combat` DTO's co-located living candidates as teaching partners). The
 * page shows profession, skills with the DTO-provided 100 XP teaching
 * threshold, training and teaching forms whose confirm dialog states the
 * duration before confirmation, and blocks a second training/teaching while an
 * activity is in progress. Availability and odds come only from DTO `actions`
 * and the shared intent-dialog preflight. M9 worlds stay read-only with the
 * forbidden reason shown.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { uiIntentLabel } from '../adapters/labels';
import type { DataStatus, PortResult } from '../adapters/port';
import type { CombatDomainDto, DomainActionDto, DomainQuery, DomainTargetDto, SkillsDomainDto } from '../domains';
import type { PageProps, SessionScope, UiSnapshot } from '../model';
import type { UiIntent } from '../intents';
import { Button, type ButtonProps } from '../parts/button';
import { Card } from '../parts/card';
import { Empty } from '../parts/empty';
import { ErrorPanel } from '../parts/error-panel';
import { IntentDialog } from '../parts/intent-dialog';
import './skills.css';

/**
 * Duration copy shown before confirmation. These are the frozen engine rule
 * values for the confirm dialog (never an availability or probability
 * recomputation): `resolveStartTraining` sets `durationMonths: 1`
 * (src/simulation/actions/m5Actions.ts) and the M2 baseline pins
 * `teachingDurationMonths: 12` (src/simulation/core/m2Rules.ts).
 */
export const SKILL_TRAINING_DURATION_MONTHS = 1;
export const SKILL_TEACHING_DURATION_MONTHS = 12;

export const SKILLS_TRAINING_DIALOG_ID = 'skills-training-dialog';
export const SKILLS_TEACHING_DIALOG_ID = 'skills-teaching-dialog';

/** Stable browser-smoke control locators from the M11 action ledger. */
export const SKILLS_CONTROLS = Object.freeze({
  training: 'skills.training.submit',
  teaching: 'skills.teaching.submit',
} as const);

const EMPTY_TITLE = '尚未掌握任何技能';
const EMPTY_DESCRIPTION = '当前受控角色还没有可修行或可传授的技能；可先推进月份或换用有职业的角色进行游戏。';
const READ_ONLY_REASON = '当前是「标准与传承」世界：修行与职业只读，不能开始训练或传授；请另开「生涯与天下」世界进行修行与传授。';

const ACTIVITY_KIND_LABELS: Readonly<Record<string, string>> = {
  training: '修行',
  teaching: '传授',
  travel: '旅行',
  other: '进行中',
};

export interface SkillsControls {
  readonly trainingSkillId: string | null;
  readonly teachingSkillId: string | null;
  readonly teachingMode: 'teacher' | 'learner';
  readonly teachingPartnerId: string | null;
}

export interface ReadErrorView {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly message: string;
  readonly nextStep: string;
}

export interface SkillsSessionErrorView {
  readonly code: string;
  readonly message: string;
  readonly dataStatusText: string;
  readonly nextStep: string;
}

export interface SkillsCandidateOption {
  readonly characterId: string;
  readonly label: string;
}

export interface PartnersInput {
  readonly candidates: readonly SkillsCandidateOption[];
  readonly loading: boolean;
  readonly error: ReadErrorView | null;
}

export interface SkillsReadState {
  readonly requestId: number;
  readonly queryKey: string;
  readonly acceptedRequestId: number;
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly dto: SkillsDomainDto | null;
  readonly error: ReadErrorView | null;
  readonly stale: boolean;
}

export interface SkillsReadBegin {
  readonly queryKey: string;
  readonly requestId: number;
}

export interface SkillsReadOutcome {
  readonly requestId: number;
  readonly queryKey: string;
  readonly result: PortResult<SkillsDomainDto>;
}

export interface SkillsActionView {
  readonly kind: string;
  readonly enabled: boolean;
  readonly reason: string | null;
  readonly reasonText: string | null;
}

export interface SkillRowView {
  readonly id: string;
  readonly label: string;
  readonly xp: number;
  readonly xpText: string;
  readonly meetsTeachingThreshold: boolean;
  readonly thresholdText: string;
}

export interface SkillOptionView {
  readonly id: string;
  readonly label: string;
  readonly selected: boolean;
}

export interface ControlledActivityView {
  readonly kindLabel: string;
  readonly label: string;
  readonly skillLabel: string | null;
  readonly remainingMonths: number | null;
  readonly remainingText: string | null;
}

export interface SkillsReadOnlyView {
  readonly title: string;
  readonly reason: string;
}

export interface SkillsView {
  readonly hasSession: boolean;
  readonly sessionError: SkillsSessionErrorView | null;
  readonly scopeRejected: boolean;
  readonly invalidDto: string | null;
  readonly listState: 'none' | 'empty' | 'ready';
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly readOnly: SkillsReadOnlyView | null;
  readonly controlledCharacterId: string | null;
  readonly profession: { readonly id: string; readonly label: string } | null;
  readonly professionText: string;
  readonly teachingMinXp: number;
  readonly skills: readonly SkillRowView[];
  readonly skillOptions: readonly SkillOptionView[];
  readonly controlledActivity: ControlledActivityView | null;
  readonly activityGateReason: string | null;
  readonly trainingSkillId: string | null;
  readonly trainingSkill: { readonly id: string; readonly label: string } | null;
  readonly trainingAction: SkillsActionView;
  readonly teachingAction: SkillsActionView;
  readonly teachingMode: 'teacher' | 'learner';
  readonly teachingModeLabel: string;
  readonly teachingSkillId: string | null;
  readonly teachingSkill: { readonly id: string; readonly label: string } | null;
  readonly teachingPartnerId: string | null;
  readonly teachingPartner: SkillsCandidateOption | null;
  readonly partners: readonly SkillsCandidateOption[];
  readonly partnersReason: string | null;
  readonly knowledgeIds: readonly string[];
  readonly operationRunning: boolean;
  readonly writeGateReason: string | null;
}

export interface SkillsConfirmRequest {
  readonly id: string;
  readonly intent: UiIntent;
  readonly title: string;
  readonly costText: string;
  readonly action: DomainActionDto;
}

export function defaultSkillsControls(): SkillsControls {
  return {
    trainingSkillId: null,
    teachingSkillId: null,
    teachingMode: 'teacher',
    teachingPartnerId: null,
  };
}

export function initialSkillsReadState(): SkillsReadState {
  return {
    requestId: 0,
    queryKey: '',
    acceptedRequestId: 0,
    phase: 'idle',
    dto: null,
    error: null,
    stale: false,
  };
}

export function beginSkillsRead(state: SkillsReadState, input: SkillsReadBegin): SkillsReadState {
  const sameQuery = state.queryKey !== '' && state.queryKey === input.queryKey;
  return {
    requestId: input.requestId,
    queryKey: input.queryKey,
    acceptedRequestId: state.acceptedRequestId,
    phase: 'loading',
    dto: sameQuery ? state.dto : null,
    error: null,
    stale: sameQuery ? state.stale : false,
  };
}

export function acceptSkillsRead(state: SkillsReadState, outcome: SkillsReadOutcome): SkillsReadState {
  if (outcome.requestId !== state.requestId || outcome.queryKey !== state.queryKey) return state;
  const result = outcome.result;
  if (!result.ok) {
    if (result.code === 'STALE') return state;
    return {
      ...state,
      acceptedRequestId: outcome.requestId,
      phase: 'error',
      error: {
        code: result.code,
        dataStatus: result.dataStatus,
        message: result.message,
        nextStep: result.nextStep,
      },
      stale: state.dto !== null,
    };
  }
  return {
    ...state,
    acceptedRequestId: outcome.requestId,
    phase: 'ready',
    dto: result.value,
    error: null,
    stale: false,
  };
}

export function skillsQuery(snapshot: UiSnapshot, controls: SkillsControls): DomainQuery<'skills'> | null {
  if (snapshot.session.kind === 'none') return null;
  return controls.trainingSkillId === null
    ? { kind: 'skills' }
    : { kind: 'skills', targetId: controls.trainingSkillId };
}

export function skillsQueryKey(snapshot: UiSnapshot, query: DomainQuery<'skills'>): string | null {
  const session = snapshot.session;
  if (session.kind === 'none') return null;
  const scope: SessionScope = session.scope;
  return JSON.stringify([
    'skills',
    session.kind,
    session.epoch,
    scope.engine,
    scope.worldId,
    scope.branchId,
    query.targetId ?? '',
  ]);
}

function hasTarget(targets: readonly DomainTargetDto[], id: string): boolean {
  return targets.some((target) => target.id === id);
}

export function selectSkillsTrainingSkill(
  controls: SkillsControls,
  skillId: string | null,
  targets: readonly DomainTargetDto[],
): SkillsControls {
  if (skillId === null) return { ...controls, trainingSkillId: null };
  if (!hasTarget(targets, skillId)) return controls;
  return { ...controls, trainingSkillId: skillId };
}

export function selectSkillsTeachingSkill(
  controls: SkillsControls,
  skillId: string | null,
  targets: readonly DomainTargetDto[],
): SkillsControls {
  if (skillId === null) return { ...controls, teachingSkillId: null };
  if (!hasTarget(targets, skillId)) return controls;
  return { ...controls, teachingSkillId: skillId };
}

export function selectSkillsTeachingPartner(
  controls: SkillsControls,
  characterId: string | null,
  candidates: readonly SkillsCandidateOption[],
): SkillsControls {
  if (characterId === null) return { ...controls, teachingPartnerId: null };
  if (!candidates.some((candidate) => candidate.characterId === characterId)) return controls;
  return { ...controls, teachingPartnerId: characterId };
}

export function selectSkillsTeachingMode(controls: SkillsControls, mode: 'teacher' | 'learner'): SkillsControls {
  return { ...controls, teachingMode: mode };
}

export function skillsTrainingConfirmTarget(): string {
  return SKILLS_TRAINING_DIALOG_ID;
}

export function skillsWriteGateReason(snapshot: UiSnapshot): string | null {
  const session = snapshot.session;
  if (session.kind !== 'none') {
    if (session.lock === 'read-only') return '当前为只读模式：另一个标签正在写入，写操作已禁用。';
    if (session.lock === 'unsupported') return '当前浏览器不支持单写者锁，写操作已禁用。';
  }
  const operation = snapshot.operation;
  if (operation.status === 'running') return `正在${operation.label}，完成后再操作。`;
  if (operation.status === 'failed' && operation.dataStatus === 'unknown') {
    return '上次操作的数据状态无法确认，请先重新打开存档核验后再操作。';
  }
  return null;
}

function disabledAction(kind: string, reason: string): SkillsActionView {
  return { kind, enabled: false, reason, reasonText: reason };
}

function actionView(
  action: DomainActionDto | undefined,
  fallbackKind: string,
  gateReason: string | null,
  extraReason: string | null,
): SkillsActionView {
  if (gateReason !== null) return disabledAction(fallbackKind, gateReason);
  if (action === undefined) return disabledAction(fallbackKind, '本次读取未提供该行动，暂不能执行。');
  if (!action.enabled || action.reason !== null) {
    return disabledAction(action.kind, action.reason ?? '当前无法执行该行动。');
  }
  if (extraReason !== null) return disabledAction(action.kind, extraReason);
  return { kind: action.kind, enabled: true, reason: null, reasonText: null };
}

function sameScope(left: SessionScope, right: SessionScope): boolean {
  return left.engine === right.engine && left.worldId === right.worldId && left.branchId === right.branchId;
}

function validateSkillsDto(dto: SkillsDomainDto): string | null {
  if (!Array.isArray(dto.skills)) return '技能列表无效，已拒绝显示。';
  if (!Array.isArray(dto.targets)) return '技能选项无效，已拒绝显示。';
  if (!Array.isArray(dto.actions)) return '技能行动列表无效，已拒绝显示。';
  if (!Number.isSafeInteger(dto.teachingMinXp) || dto.teachingMinXp < 0) return '传授经验门槛无效，已拒绝显示。';
  if (!Array.isArray(dto.knowledgeIds)) return '知识列表无效，已拒绝显示。';
  for (const skill of dto.skills) {
    if (typeof skill !== 'object' || skill === null || typeof skill.id !== 'string' || typeof skill.label !== 'string') {
      return '技能内容无效，已拒绝显示。';
    }
  }
  if (dto.controlledActivity !== null && (typeof dto.controlledActivity !== 'object' || dto.controlledActivity.label.length === 0)) {
    return '进行中活动无效，已拒绝显示。';
  }
  return null;
}

function sessionErrorView(): SkillsSessionErrorView {
  return {
    code: 'NOT_OPENED',
    message: '尚未打开世界，无法读取修行与职业。',
    dataStatusText: '未改动任何数据。',
    nextStep: '请先创建、继续或导入一个世界。',
  };
}

function baseSkillsView(hasSession: boolean, sessionError: SkillsSessionErrorView | null): SkillsView {
  return {
    hasSession,
    sessionError,
    scopeRejected: false,
    invalidDto: null,
    listState: 'none',
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    readOnly: null,
    controlledCharacterId: null,
    profession: null,
    professionText: '未记录职业',
    teachingMinXp: 0,
    skills: [],
    skillOptions: [],
    controlledActivity: null,
    activityGateReason: null,
    trainingSkillId: null,
    trainingSkill: null,
    trainingAction: disabledAction('start_training', '尚未读取修行信息。'),
    teachingAction: disabledAction('start_teaching', '尚未读取修行信息。'),
    teachingMode: 'teacher',
    teachingModeLabel: '我教对方',
    teachingSkillId: null,
    teachingSkill: null,
    teachingPartnerId: null,
    teachingPartner: null,
    partners: [],
    partnersReason: null,
    knowledgeIds: [],
    operationRunning: false,
    writeGateReason: null,
  };
}

function candidatesOf(combatDto: CombatDomainDto | null): readonly SkillsCandidateOption[] {
  if (combatDto === null) return [];
  return combatDto.allies.map((candidate) => ({
    characterId: candidate.characterId,
    label: candidate.label,
  }));
}

export function skillsView(
  snapshot: UiSnapshot,
  dto: SkillsDomainDto | null,
  partnersInput: PartnersInput,
  controls: SkillsControls,
): SkillsView {
  const session = snapshot.session;
  if (session.kind === 'none') {
    return baseSkillsView(false, sessionErrorView());
  }
  const readOnly = session.kind === 'm9'
    ? { title: '只读', reason: READ_ONLY_REASON }
    : null;
  if (dto === null) {
    return { ...baseSkillsView(true, null), readOnly };
  }
  if (dto.scope === null || !sameScope(dto.scope, session.scope)) {
    return { ...baseSkillsView(true, null), readOnly, scopeRejected: true };
  }
  const invalid = validateSkillsDto(dto);
  if (invalid !== null) {
    return { ...baseSkillsView(true, null), readOnly, invalidDto: invalid };
  }

  const skillLabels = new Map(dto.skills.map((skill) => [skill.id, skill.label]));
  const targets = dto.targets ?? [];
  const targetIds = new Set(targets.map((target) => target.id));
  const defaultSkillId = targets[0]?.id ?? null;
  const trainingSkillId = controls.trainingSkillId !== null && targetIds.has(controls.trainingSkillId)
    ? controls.trainingSkillId
    : defaultSkillId;
  const teachingSkillId = controls.teachingSkillId !== null && targetIds.has(controls.teachingSkillId)
    ? controls.teachingSkillId
    : defaultSkillId;
  const trainingSkill = trainingSkillId === null
    ? null
    : { id: trainingSkillId, label: targets.find((target) => target.id === trainingSkillId)?.label ?? (skillLabels.get(trainingSkillId) ?? '技能') };
  const teachingSkill = teachingSkillId === null
    ? null
    : { id: teachingSkillId, label: targets.find((target) => target.id === teachingSkillId)?.label ?? (skillLabels.get(teachingSkillId) ?? '技能') };

  const partners = partnersInput.candidates;
  const teachingPartner = controls.teachingPartnerId === null
    ? null
    : partners.find((partner) => partner.characterId === controls.teachingPartnerId) ?? null;
  let partnersReason: string | null = null;
  if (partnersInput.error !== null) {
    partnersReason = `读取同地人物失败：${partnersInput.error.message} 传授暂不可用。`;
  } else if (partnersInput.loading && partners.length === 0) {
    partnersReason = '正在读取同地人物；完成前不能选择传授搭档。';
  } else if (partners.length === 0) {
    partnersReason = '当前地点没有其他在世人物可作为传授搭档；请先旅行到有人物的省份或推进月份。';
  } else if (teachingPartner === null) {
    partnersReason = '请选择传授搭档。';
  }

  const skills: SkillRowView[] = dto.skills.map((skill) => {
    const meets = skill.xp >= dto.teachingMinXp;
    return {
      id: skill.id,
      label: skill.label,
      xp: skill.xp,
      xpText: `经验 ${skill.xp}`,
      meetsTeachingThreshold: meets,
      thresholdText: meets
        ? `已达传授门槛（${dto.teachingMinXp} 经验）`
        : `未达传授门槛（${dto.teachingMinXp} 经验）`,
    };
  });
  const skillOptions: SkillOptionView[] = targets.map((target) => ({
    id: target.id,
    label: target.label,
    selected: target.id === trainingSkillId,
  }));

  let controlledActivity: ControlledActivityView | null = null;
  let activityGateReason: string | null = null;
  if (dto.controlledActivity !== null) {
    const activity = dto.controlledActivity;
    const remainingText = activity.remainingMonths === null ? null : `剩余 ${activity.remainingMonths} 个月`;
    controlledActivity = {
      kindLabel: ACTIVITY_KIND_LABELS[activity.kind] ?? '进行中',
      label: activity.label,
      skillLabel: activity.skillId === null ? null : (skillLabels.get(activity.skillId) ?? '技能'),
      remainingMonths: activity.remainingMonths,
      remainingText,
    };
    activityGateReason = `当前活动进行中：${activity.label}${remainingText === null ? '' : `（${remainingText}）`}，完成前不能再开始新的修行或传授。`;
  }

  const gateReason = skillsWriteGateReason(snapshot);
  const trainingDtoAction = dto.actions.find((action) => action.kind === 'start_training');
  const teachingDtoAction = dto.actions.find((action) => action.kind === 'start_teaching');
  const trainingExtra = activityGateReason ?? (trainingSkill === null ? '没有可修行的技能。' : null);
  const teachingExtra = activityGateReason
    ?? (teachingSkill === null
      ? '没有可传授的技能。'
      : teachingPartner === null
        ? (partners.length === 0 ? '当前没有可传授的搭档。' : '请选择传授搭档。')
        : null);
  const trainingAction = actionView(trainingDtoAction, 'start_training', gateReason, trainingExtra);
  const teachingAction = actionView(teachingDtoAction, 'start_teaching', gateReason, teachingExtra);

  const profession = dto.profession === null ? null : { id: dto.profession.id, label: dto.profession.label };
  const listState = dto.skills.length === 0 && targets.length === 0 ? 'empty' : 'ready';

  return {
    hasSession: true,
    sessionError: null,
    scopeRejected: false,
    invalidDto: null,
    listState,
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    readOnly,
    controlledCharacterId: session.dashboard.controlledCharacterId,
    profession,
    professionText: profession?.label ?? '未记录职业',
    teachingMinXp: dto.teachingMinXp,
    skills,
    skillOptions,
    controlledActivity,
    activityGateReason,
    trainingSkillId,
    trainingSkill,
    trainingAction,
    teachingAction,
    teachingMode: controls.teachingMode,
    teachingModeLabel: controls.teachingMode === 'teacher' ? '我教对方' : '对方教我',
    teachingSkillId,
    teachingSkill,
    teachingPartnerId: teachingPartner?.characterId ?? null,
    teachingPartner,
    partners: partners.map((partner) => ({ characterId: partner.characterId, label: partner.label })),
    partnersReason,
    knowledgeIds: [...dto.knowledgeIds],
    operationRunning: snapshot.operation.status === 'running',
    writeGateReason: gateReason,
  };
}

function actionDtoOf(action: SkillsActionView): DomainActionDto {
  return { kind: action.kind, enabled: action.enabled, reason: action.reason };
}

export function buildSkillsTrainingRequest(view: SkillsView): SkillsConfirmRequest | null {
  const skill = view.trainingSkill;
  if (skill === null) return null;
  return {
    id: SKILLS_TRAINING_DIALOG_ID,
    intent: { kind: 'start_training', skillId: skill.id },
    title: `${uiIntentLabel('start_training')}：${skill.label}`,
    costText: `修行用时 ${SKILL_TRAINING_DURATION_MONTHS} 个月；开始后角色进入训练，完成前不能再开始其他活动。`,
    action: actionDtoOf(view.trainingAction),
  };
}

export function buildSkillsTeachingRequest(view: SkillsView): SkillsConfirmRequest | null {
  const skill = view.teachingSkill;
  const partner = view.teachingPartner;
  const controlled = view.controlledCharacterId;
  if (skill === null || partner === null || controlled === null) return null;
  const teacherId = view.teachingMode === 'teacher' ? controlled : partner.characterId;
  const learnerId = view.teachingMode === 'teacher' ? partner.characterId : controlled;
  return {
    id: SKILLS_TEACHING_DIALOG_ID,
    intent: { kind: 'start_teaching', teacherId, learnerId, skillId: skill.id },
    title: view.teachingMode === 'teacher'
      ? `传授技能（我教对方）：${skill.label} · ${partner.label}`
      : `传授技能（对方教我）：${skill.label} · ${partner.label}`,
    costText: `传授用时 ${SKILL_TEACHING_DURATION_MONTHS} 个月；需要教师该项技能至少 ${view.teachingMinXp} 经验（由引擎预检校验）；师生双方在此期间都不能开始其它活动。`,
    action: actionDtoOf(view.teachingAction),
  };
}

function dataStatusText(status: DataStatus): string {
  if (status === 'saved') return '已提交的数据已持久保存。';
  if (status === 'unchanged') return '未写入、未改变任何数据。';
  return '数据状态无法确认，请先重试校验或重新打开存档核验。';
}

function ReadSkeleton(props: { readonly label: string }): ComponentChildren {
  return (
    <div class="ui-page-skeleton" role="status" aria-live="polite" aria-busy="true">
      <p class="ui-page-skeleton-label">{props.label}</p>
      <div class="ui-skeleton" aria-hidden="true">
        <span class="ui-skeleton-line" />
        <span class="ui-skeleton-line" />
        <span class="ui-skeleton-line ui-skeleton-short" />
      </div>
    </div>
  );
}

function ActionButton(props: {
  readonly id: string;
  readonly action: SkillsActionView;
  readonly label: string;
  readonly control: string;
  readonly onClick: () => void;
}): ComponentChildren {
  if (props.action.enabled) {
    return (
      <Button id={props.id} variant="primary" control={props.control} onClick={props.onClick}>
        {props.label}
      </Button>
    );
  }
  const disabled: ButtonProps = {
    id: props.id,
    variant: 'primary',
    control: props.control,
    disabled: true,
    disabledReason: props.action.reasonText ?? '当前不可用。',
    children: props.label,
  };
  return <Button {...disabled} />;
}

export default function SkillsPage({ snapshot, actions }: PageProps): ComponentChildren {
  const [controls, setControls] = useState<SkillsControls>(() => defaultSkillsControls());
  const [readState, setReadState] = useState<SkillsReadState>(() => initialSkillsReadState());
  const [partners, setPartners] = useState<readonly SkillsCandidateOption[]>([]);
  const [partnersLoading, setPartnersLoading] = useState(false);
  const [partnersError, setPartnersError] = useState<ReadErrorView | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  const [dialog, setDialog] = useState<SkillsConfirmRequest | null>(null);
  const requestSeq = useRef(0);

  const session = snapshot.session;
  const query = skillsQuery(snapshot, controls);
  const currentQueryKey = query === null ? null : skillsQueryKey(snapshot, query);
  const revision = session.kind === 'none' ? 0 : session.revision;
  const sessionKey = session.kind === 'none'
    ? 'none'
    : `${session.kind}:${session.epoch}:${session.scope.engine}:${session.scope.worldId}:${session.scope.branchId}`;

  useEffect(() => {
    if (query === null || currentQueryKey === null) return;
    const requestId = ++requestSeq.current;
    setReadState((current) => beginSkillsRead(current, { queryKey: currentQueryKey, requestId }));
    let active = true;
    void actions.readDomain(query).then((result) => {
      if (!active) return;
      setReadState((current) => acceptSkillsRead(current, { requestId, queryKey: currentQueryKey, result }));
    });
    return () => {
      active = false;
    };
  }, [currentQueryKey, revision, actions, retryTick]);

  useEffect(() => {
    if (session.kind === 'none') {
      setPartners([]);
      setPartnersError(null);
      setPartnersLoading(false);
      return;
    }
    let active = true;
    setPartners([]);
    setPartnersLoading(true);
    setPartnersError(null);
    void actions.readDomain({ kind: 'combat' }).then((result) => {
      if (!active) return;
      setPartnersLoading(false);
      if (result.ok) {
        setPartners(candidatesOf(result.value));
        setPartnersError(null);
      } else {
        setPartnersError({
          code: result.code,
          dataStatus: result.dataStatus,
          message: result.message,
          nextStep: result.nextStep,
        });
      }
    });
    return () => {
      active = false;
    };
  }, [sessionKey, revision, actions, retryTick]);

  const sameQuery = currentQueryKey !== null && readState.queryKey === currentQueryKey;
  const dtoForView = sameQuery ? readState.dto : null;
  const view = skillsView(snapshot, dtoForView, { candidates: partners, loading: partnersLoading, error: partnersError }, controls);
  const loading = currentQueryKey !== null && (!sameQuery || (readState.phase === 'loading' && dtoForView === null));
  const refreshing = sameQuery && readState.phase === 'loading' && dtoForView !== null;
  const readError = sameQuery ? readState.error : null;
  const stale = sameQuery && readState.stale && dtoForView !== null;
  const targets = dtoForView?.targets ?? [];

  const retry = (): void => {
    setRetryTick((tick) => tick + 1);
  };
  const openTraining = (): void => {
    const request = buildSkillsTrainingRequest(view);
    if (request !== null) setDialog(request);
  };
  const openTeaching = (): void => {
    const request = buildSkillsTeachingRequest(view);
    if (request !== null) setDialog(request);
  };

  return (
    <div class="ui-skills-page">
      {view.sessionError !== null ? (
        <ErrorPanel
          title="尚无打开的会话"
          message={view.sessionError.message}
          dataStatus={view.sessionError.dataStatusText}
          nextStep={view.sessionError.nextStep}
          code={view.sessionError.code}
          actions={<a class="ui-button ui-button-primary" href="#/menu">返回开始页</a>}
        />
      ) : null}

      {view.readOnly !== null ? (
        <Card title={`修行与职业（${view.readOnly.title}）`} class="ui-skills-readonly">
          <p role="note">{view.readOnly.reason}</p>
        </Card>
      ) : null}

      {view.scopeRejected || view.invalidDto !== null ? (
        <ErrorPanel
          title="修行信息无法显示"
          message={view.scopeRejected ? '修行数据与当前世界不一致，已拒绝显示。' : (view.invalidDto ?? '修行参数无效。')}
          dataStatus="未改动任何数据。"
          nextStep="请重试读取；若仍不一致，请重新打开存档。"
          code={view.scopeRejected ? 'SKILLS_SCOPE_MISMATCH' : 'SKILLS_INVALID_DTO'}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {readError !== null ? (
        <ErrorPanel
          title="读取修行信息失败"
          message={readError.message}
          dataStatus={dataStatusText(readError.dataStatus)}
          nextStep={readError.nextStep}
          code={readError.code}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {stale ? (
        <p class="ui-skills-stale" role="status">
          以下为上一次成功读取的修行信息，不是最新结果。
        </p>
      ) : null}

      {loading ? <ReadSkeleton label="正在读取修行信息…" /> : null}
      {refreshing ? (
        <p class="ui-skills-refreshing" role="status" aria-live="polite">
          正在刷新修行信息…
        </p>
      ) : null}

      {view.listState === 'empty' ? <Empty title={view.emptyTitle} description={view.emptyDescription} /> : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="职业与技能" class="ui-skills-overview">
          <p class="ui-skills-profession">职业：{view.professionText}</p>
          <p class="ui-skills-threshold-note">
            传授门槛：教师该项技能至少 {view.teachingMinXp} 经验。
          </p>
          {view.skills.length === 0 ? (
            <p class="ui-skills-none" role="status">
              尚无技能记录；可在下方选择可修行技能开始训练。
            </p>
          ) : (
            <ul class="ui-skills-list">
              {view.skills.map((skill) => (
                <li key={skill.id} class="ui-card ui-skills-row">
                  <p class="ui-skills-row-title">{skill.label}</p>
                  <p class="ui-skills-row-xp">{skill.xpText}</p>
                  <p class={skill.meetsTeachingThreshold ? 'ui-skills-threshold ui-skills-threshold-met' : 'ui-skills-threshold'}>
                    {skill.thresholdText}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {view.knowledgeIds.length > 0 ? (
            <p class="ui-skills-knowledge">世界知识条目：{view.knowledgeIds.length} 项（可在天下页查看研究）。</p>
          ) : null}
        </Card>
      ) : null}

      {view.controlledActivity !== null ? (
        <Card title="进行中的活动" class="ui-skills-activity">
          <p>
            {view.controlledActivity.kindLabel}：{view.controlledActivity.label}
            {view.controlledActivity.skillLabel !== null ? ` · ${view.controlledActivity.skillLabel}` : ''}
            {view.controlledActivity.remainingText !== null ? ` · ${view.controlledActivity.remainingText}` : ''}
          </p>
          <p class="ui-skills-activity-note">
            进行中不能开始新的修行或传授；完成后再继续。
          </p>
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="修行" class="ui-skills-training">
          <div class="ui-field">
            <label class="ui-field-label" for="skills-training-skill">
              修行技能
            </label>
            <select
              id="skills-training-skill"
              class="ui-field-input"
              value={view.trainingSkillId ?? ''}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setControls((current) => selectSkillsTrainingSkill(current, value.length > 0 ? value : null, targets));
              }}
            >
              {view.skillOptions.length === 0 ? <option value="">没有可修行技能</option> : null}
              {view.skillOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <p class="ui-skills-duration">用时：{SKILL_TRAINING_DURATION_MONTHS} 个月（确认前显示）。</p>
          <ActionButton id="skills-training-open" action={view.trainingAction} label="开始修行" control={SKILLS_CONTROLS.training} onClick={openTraining} />
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="传授" class="ui-skills-teaching">
          <div class="ui-field">
            <label class="ui-field-label" for="skills-teaching-mode">
              传授方向
            </label>
            <select
              id="skills-teaching-mode"
              class="ui-field-input"
              value={view.teachingMode}
              onChange={(event) => {
                const value = event.currentTarget.value === 'learner' ? 'learner' : 'teacher';
                setControls((current) => selectSkillsTeachingMode(current, value));
              }}
            >
              <option value="teacher">我教对方</option>
              <option value="learner">对方教我</option>
            </select>
          </div>
          <div class="ui-field">
            <label class="ui-field-label" for="skills-teaching-skill">
              传授技能
            </label>
            <select
              id="skills-teaching-skill"
              class="ui-field-input"
              value={view.teachingSkillId ?? ''}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setControls((current) => selectSkillsTeachingSkill(current, value.length > 0 ? value : null, targets));
              }}
            >
              {view.skillOptions.length === 0 ? <option value="">没有可传授技能</option> : null}
              {view.skillOptions.map((option) => (
                <option key={option.id} value={option.id}>
                  {option.label}
                </option>
              ))}
            </select>
          </div>
          <div class="ui-field">
            <label class="ui-field-label" for="skills-teaching-partner">
              传授搭档（当前地点其他在世人物）
            </label>
            <select
              id="skills-teaching-partner"
              class="ui-field-input"
              value={view.teachingPartnerId ?? ''}
              onChange={(event) => {
                const value = event.currentTarget.value;
                setControls((current) => selectSkillsTeachingPartner(current, value.length > 0 ? value : null, view.partners));
              }}
            >
              <option value="">请选择传授搭档</option>
              {view.partners.map((partner) => (
                <option key={partner.characterId} value={partner.characterId}>
                  {partner.label}
                </option>
              ))}
            </select>
          </div>
          {view.partnersReason !== null ? (
            <p class="ui-skills-partners-reason" role="status">
              {view.partnersReason}
            </p>
          ) : null}
          <p class="ui-skills-duration">
            传授需教师该项技能至少 {view.teachingMinXp} 经验；用时：{SKILL_TEACHING_DURATION_MONTHS} 个月（确认前显示）。
          </p>
          <ActionButton id="skills-teaching-open" action={view.teachingAction} label="开始传授" control={SKILLS_CONTROLS.teaching} onClick={openTeaching} />
        </Card>
      ) : null}

      {dialog !== null ? (
        <IntentDialog
          id={dialog.id}
          intent={dialog.intent}
          title={dialog.title}
          action={dialog.action}
          costText={dialog.costText}
          preflight={actions.preflight}
          execute={actions.execute}
          currentRevision={revision}
          onClose={() => setDialog(null)}
          onExecuted={() => {
            setDialog(null);
            setRetryTick((tick) => tick + 1);
          }}
        />
      ) : null}
    </div>
  );
}
