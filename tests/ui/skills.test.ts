import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { DataStatus, PortResult } from '../../src/ui/adapters/port';
import type { DomainActionDto, DomainTargetDto, SkillsDomainDto } from '../../src/ui/domains';
import type { UiIntent } from '../../src/ui/intents';
import type {
  DashboardDto,
  IntentOutcome,
  OperationState,
  PersonSummaryDto,
  PreflightResult,
  SessionScope,
  UiSnapshot,
  UiSession,
} from '../../src/ui/model';
import { Button } from '../../src/ui/parts/button';
import { Dialog } from '../../src/ui/parts/dialog';
import {
  createIntentDialogController,
  formatPreflightOdds,
  intentDialogView,
  type IntentDialogModel,
} from '../../src/ui/parts/intent-dialog';
import SkillsPage, {
  SKILL_TEACHING_DURATION_MONTHS,
  SKILL_TRAINING_DURATION_MONTHS,
  acceptSkillsRead,
  beginSkillsRead,
  buildSkillsTeachingRequest,
  buildSkillsTrainingRequest,
  defaultSkillsControls,
  initialSkillsReadState,
  selectSkillsTeachingMode,
  selectSkillsTeachingPartner,
  selectSkillsTeachingSkill,
  selectSkillsTrainingSkill,
  skillsQuery,
  skillsQueryKey,
  skillsTrainingConfirmTarget,
  skillsView,
  type PartnersInput,
  type SkillsControls,
  type SkillsReadState,
} from '../../src/ui/pages/skills';

type ActiveSession = Exclude<UiSession, { readonly kind: 'none' }>;

const SCOPE: SessionScope = { engine: 'm6', worldId: 'world_a', branchId: 'main' };
const M9_SCOPE: SessionScope = { engine: 'm9', worldId: 'world_b', branchId: 'main' };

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

const TARGETS: readonly DomainTargetDto[] = [
  { kind: 'skill', id: 'taijutsu', label: '体术' },
  { kind: 'skill', id: 'ninjutsu', label: '忍术' },
  { kind: 'skill', id: 'genjutsu', label: '幻术' },
];

const TRAINING_ENABLED: DomainActionDto = { kind: 'start_training', enabled: true, reason: null };
const TRAINING_DISABLED: DomainActionDto = { kind: 'start_training', enabled: false, reason: '受控角色正在进行其他活动' };
const TEACHING_ENABLED: DomainActionDto = { kind: 'start_teaching', enabled: true, reason: null };
const TEACHING_DISABLED: DomainActionDto = { kind: 'start_teaching', enabled: false, reason: '没有在世的受控角色' };

function skillsDtoOf(overrides: Partial<SkillsDomainDto> = {}): SkillsDomainDto {
  return {
    domain: 'skills',
    scope: SCOPE,
    revision: 3,
    targets: TARGETS,
    actions: [TRAINING_ENABLED, TEACHING_ENABLED],
    profession: { id: 'shinobi-m5:profession-1', label: '剑客' },
    skills: [
      { id: 'taijutsu', label: '体术', xp: 120, known: true },
      { id: 'ninjutsu', label: '忍术', xp: 40, known: true },
      { id: 'genjutsu', label: '幻术', xp: 0, known: true },
    ],
    controlledActivity: null,
    teachingMinXp: 100,
    knowledgeIds: ['knowledge_iron_forging'],
    ...overrides,
  };
}

const PARTNERS: PartnersInput = {
  candidates: [
    { characterId: 'character_000002', label: '李霜' },
    { characterId: 'character_000003', label: '王河' },
  ],
  loading: false,
  error: null,
};

function dashboardOf(overrides: Partial<DashboardDto> = {}): DashboardDto {
  return {
    scope: SCOPE,
    revision: 3,
    month: 12,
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
    kind: 'm6',
    epoch: 1,
    scope: SCOPE,
    capabilities: ['career-combat', 'civilization'],
    revision: 3,
    dashboard: dashboardOf(),
    lock: 'owned',
    ...overrides,
  };
}

function snapshotOf(overrides: Partial<UiSnapshot> = {}): UiSnapshot {
  return {
    route: { id: 'skills', params: {} },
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

function m9Snapshot(): UiSnapshot {
  return snapshotOf({
    session: sessionOf({
      kind: 'm9',
      scope: M9_SCOPE,
      capabilities: ['standard-legacy'],
      dashboard: dashboardOf({ scope: M9_SCOPE, controlledCharacterId: null, controlledCharacter: null }),
    }),
  });
}

function m9SkillsDto(): SkillsDomainDto {
  const reason = '当前是「标准与传承」世界：修行与职业只读，不支持训练与传授。';
  return skillsDtoOf({
    scope: M9_SCOPE,
    actions: [
      { kind: 'start_training', enabled: false, reason },
      { kind: 'start_teaching', enabled: false, reason },
    ],
  });
}

function controlsOf(overrides: Partial<SkillsControls> = {}): SkillsControls {
  return { ...defaultSkillsControls(), ...overrides };
}

function okDto(value: SkillsDomainDto): PortResult<SkillsDomainDto> {
  return { ok: true, value };
}

function failed(code = 'READ_FAILED', dataStatus: DataStatus = 'unchanged'): PortResult<SkillsDomainDto> {
  return {
    ok: false,
    code,
    dataStatus,
    message: '读取修行信息失败；未写入、未改变任何数据。',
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

describe('M11 skills page: module boundaries and duration copy', () => {
  it('default-exports a page component that only imports UI-layer modules', () => {
    expect(typeof SkillsPage).toBe('function');
    const source = readFileSync(new URL('../../src/ui/pages/skills.tsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from ['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/import\(['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/from ['"]three['"]/);
  });

  it('shows the engine duration before confirming training (1 month) and teaching (12 months)', () => {
    expect(SKILL_TRAINING_DURATION_MONTHS).toBe(1);
    expect(SKILL_TEACHING_DURATION_MONTHS).toBe(12);
  });
});

describe('M11 skills page: controls, query keys and read race handling', () => {
  it('resolves default selections and validates skill/partner selections against the DTOs', () => {
    expect(defaultSkillsControls()).toEqual({
      trainingSkillId: null,
      teachingSkillId: null,
      teachingMode: 'teacher',
      teachingPartnerId: null,
    });
    const base = controlsOf();
    const training = selectSkillsTrainingSkill(base, 'ninjutsu', TARGETS);
    expect(training.trainingSkillId).toBe('ninjutsu');
    expect(selectSkillsTrainingSkill(training, 'unknown', TARGETS).trainingSkillId).toBe('ninjutsu');
    expect(selectSkillsTrainingSkill(training, null, TARGETS).trainingSkillId).toBeNull();

    const teaching = selectSkillsTeachingSkill(base, 'taijutsu', TARGETS);
    expect(teaching.teachingSkillId).toBe('taijutsu');
    expect(selectSkillsTeachingSkill(teaching, 'unknown', TARGETS).teachingSkillId).toBe('taijutsu');

    const withPartner = selectSkillsTeachingPartner(base, 'character_000002', PARTNERS.candidates);
    expect(withPartner.teachingPartnerId).toBe('character_000002');
    expect(selectSkillsTeachingPartner(withPartner, 'ghost', PARTNERS.candidates).teachingPartnerId).toBe('character_000002');
    expect(selectSkillsTeachingPartner(withPartner, null, PARTNERS.candidates).teachingPartnerId).toBeNull();
    expect(selectSkillsTeachingMode(withPartner, 'learner').teachingMode).toBe('learner');
    expect(selectSkillsTeachingMode(withPartner, 'teacher').teachingMode).toBe('teacher');
  });

  it('builds session-bound queries and scope-bound keys that ignore revision', () => {
    const query = skillsQuery(snapshotOf(), controlsOf({ trainingSkillId: 'ninjutsu' }));
    expect(query).toEqual({ kind: 'skills', targetId: 'ninjutsu' });
    expect(skillsQuery(snapshotOf({ session: { kind: 'none' } }), controlsOf())).toBeNull();
    const key = skillsQueryKey(snapshotOf(), query!);
    expect(key).not.toBeNull();
    expect(skillsQueryKey(snapshotOf({ session: sessionOf({ revision: 99 }) }), query!)).toBe(key);
    expect(skillsQueryKey(snapshotOf(), { kind: 'skills' })).not.toBe(key);
    expect(skillsQueryKey(snapshotOf({ session: sessionOf({ epoch: 2 }) }), query!)).not.toBe(key);
    expect(skillsQueryKey(m9Snapshot(), query!)).not.toBe(key);
    expect(skillsQueryKey(snapshotOf({ session: { kind: 'none' } }), query!)).toBeNull();
  });

  it('ignores out-of-order responses and keeps the old projection as not-latest on same-query failure', () => {
    let state: SkillsReadState = initialSkillsReadState();
    state = beginSkillsRead(state, { queryKey: 'q1', requestId: 1 });
    state = beginSkillsRead(state, { queryKey: 'q2', requestId: 2 });
    state = acceptSkillsRead(state, { requestId: 1, queryKey: 'q1', result: okDto(skillsDtoOf({ revision: 9 })) });
    expect(state.dto).toBeNull();
    expect(state.phase).toBe('loading');
    state = acceptSkillsRead(state, { requestId: 2, queryKey: 'q2', result: okDto(skillsDtoOf({ revision: 4 })) });
    expect(state.phase).toBe('ready');
    expect(state.dto?.revision).toBe(4);

    state = beginSkillsRead(state, { queryKey: 'q2', requestId: 3 });
    state = acceptSkillsRead(state, { requestId: 3, queryKey: 'q2', result: failed() });
    expect(state.phase).toBe('error');
    expect(state.dto?.revision).toBe(4);
    expect(state.stale).toBe(true);
    expect(state.error?.code).toBe('READ_FAILED');
  });

  it('property: late responses for another request id never land in the skills state (fast-check)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 0, max: 40 }), (currentId, offset) => {
        let scoped = beginSkillsRead(initialSkillsReadState(), { queryKey: 'q', requestId: currentId });
        scoped = acceptSkillsRead(scoped, { requestId: currentId, queryKey: 'q', result: okDto(skillsDtoOf({ revision: 2 })) });
        const before = scoped;
        const after = acceptSkillsRead(scoped, {
          requestId: currentId + offset + 1,
          queryKey: 'q',
          result: okDto(skillsDtoOf({ revision: 8 })),
        });
        expect(after).toEqual(before);
        expect(after.dto?.revision).toBe(2);
      }),
      { seed: 20261229, numRuns: 40 },
    );
  });
});

describe('M11 skills page: five states (normal / empty-or-disabled / error / in-progress / confirm focus)', () => {
  it('normal: shows profession, skills with the 100 XP teaching threshold and DTO-provided actions', () => {
    const view = skillsView(snapshotOf(), skillsDtoOf(), PARTNERS, controlsOf());
    expect(view.listState).toBe('ready');
    expect(view.professionText).toBe('剑客');
    expect(view.teachingMinXp).toBe(100);
    expect(view.skills.map((skill) => skill.id)).toEqual(['taijutsu', 'ninjutsu', 'genjutsu']);
    const taijutsu = view.skills.find((skill) => skill.id === 'taijutsu');
    expect(taijutsu?.xpText).toContain('120');
    expect(taijutsu?.meetsTeachingThreshold).toBe(true);
    expect(taijutsu?.thresholdText).toContain('100');
    const ninjutsu = view.skills.find((skill) => skill.id === 'ninjutsu');
    expect(ninjutsu?.meetsTeachingThreshold).toBe(false);
    expect(ninjutsu?.thresholdText).toContain('100');
    expect(view.skillOptions.map((skill) => skill.id)).toEqual(['taijutsu', 'ninjutsu', 'genjutsu']);
    expect(view.skillOptions[0]?.selected).toBe(true);
    expect(view.trainingSkillId).toBe('taijutsu');
    expect(view.trainingAction.enabled).toBe(true);
    expect(view.teachingAction.enabled).toBe(false);
    expect(view.teachingAction.reasonText).toBe('请选择传授搭档。');
    expect(view.partners.map((partner) => partner.characterId)).toEqual(['character_000002', 'character_000003']);
    expect(view.knowledgeIds).toEqual(['knowledge_iron_forging']);

    // DTO-disabled training reason is shown verbatim (never re-enabled by the page).
    const disabled = skillsView(
      snapshotOf(),
      skillsDtoOf({ actions: [TRAINING_DISABLED, TEACHING_DISABLED] }),
      PARTNERS,
      controlsOf(),
    );
    expect(disabled.trainingAction.enabled).toBe(false);
    expect(disabled.trainingAction.reason).toBe('受控角色正在进行其他活动');
    expect(disabled.trainingAction.reasonText).toBe('受控角色正在进行其他活动');
    expect(disabled.teachingAction.reason).toBe('没有在世的受控角色');
  });

  it('empty-or-disabled: explains missing skills and missing co-located teaching partners', () => {
    const empty = skillsView(
      snapshotOf(),
      skillsDtoOf({
        profession: null,
        skills: [],
        targets: [],
        actions: [
          { kind: 'start_training', enabled: false, reason: '受控角色没有该技能' },
          TEACHING_DISABLED,
        ],
      }),
      { candidates: [], loading: false, error: null },
      controlsOf(),
    );
    expect(empty.listState).toBe('empty');
    expect(empty.emptyTitle.length).toBeGreaterThan(0);
    expect(empty.emptyDescription.length).toBeGreaterThan(0);
    expect(empty.professionText).toBe('未记录职业');
    expect(empty.trainingSkillId).toBeNull();
    expect(empty.trainingAction.enabled).toBe(false);
    expect(empty.trainingAction.reasonText).toBe('受控角色没有该技能');
    expect(empty.partners).toEqual([]);
    expect(empty.partnersReason).toContain('没有其他在世人物');
    expect(buildSkillsTrainingRequest(empty)).toBeNull();
    expect(buildSkillsTeachingRequest(empty)).toBeNull();

    const loadingPartners = skillsView(snapshotOf(), skillsDtoOf(), { candidates: [], loading: true, error: null }, controlsOf());
    expect(loadingPartners.partnersReason).toContain('正在读取');
    const errorPartners = skillsView(
      snapshotOf(),
      skillsDtoOf(),
      {
        candidates: [],
        loading: false,
        error: { code: 'READ_FAILED', dataStatus: 'unchanged', message: '读取失败；未写入、未改变任何数据。', nextStep: '重试。' },
      },
      controlsOf(),
    );
    expect(errorPartners.partnersReason).toContain('读取同地人物失败');
  });

  it('error: reports no-session, scope mismatch, invalid DTO and a missing projection', () => {
    const noSession = skillsView(snapshotOf({ session: { kind: 'none' } }), skillsDtoOf(), PARTNERS, controlsOf());
    expect(noSession.hasSession).toBe(false);
    expect(noSession.sessionError?.code).toBe('NOT_OPENED');
    expect(noSession.sessionError?.message).toContain('尚未打开世界');
    expect(noSession.sessionError?.dataStatusText.length).toBeGreaterThan(0);
    expect(noSession.sessionError?.nextStep.length).toBeGreaterThan(0);
    expect(noSession.listState).toBe('none');

    const mismatch = skillsView(
      snapshotOf(),
      skillsDtoOf({ scope: { engine: 'm6', worldId: 'world_other', branchId: 'main' } }),
      PARTNERS,
      controlsOf(),
    );
    expect(mismatch.scopeRejected).toBe(true);

    const invalid = skillsView(
      snapshotOf(),
      skillsDtoOf({ skills: 'nope' as unknown as SkillsDomainDto['skills'] }),
      PARTNERS,
      controlsOf(),
    );
    expect(invalid.invalidDto).not.toBeNull();

    const noProjection = skillsView(snapshotOf(), null, PARTNERS, controlsOf());
    expect(noProjection.listState).toBe('none');
    expect(noProjection.skills).toEqual([]);
  });

  it('in-progress: blocks a second training or teaching while an activity or operation runs', () => {
    const busy = skillsView(
      snapshotOf(),
      skillsDtoOf({
        actions: [TRAINING_DISABLED, TEACHING_ENABLED],
        controlledActivity: { kind: 'training', label: '训练', skillId: 'taijutsu', remainingMonths: 2 },
      }),
      PARTNERS,
      controlsOf({ teachingPartnerId: 'character_000002' }),
    );
    expect(busy.controlledActivity).not.toBeNull();
    expect(busy.controlledActivity?.kindLabel).toBe('修行');
    expect(busy.controlledActivity?.skillLabel).toBe('体术');
    expect(busy.controlledActivity?.remainingText).toContain('2');
    expect(busy.activityGateReason).toContain('完成前不能再开始');
    expect(busy.activityGateReason).toContain('剩余 2 个月');
    expect(busy.trainingAction.enabled).toBe(false);
    expect(busy.trainingAction.reasonText).toBe('受控角色正在进行其他活动');
    expect(busy.teachingAction.enabled).toBe(false);
    expect(busy.teachingAction.reasonText).toBe(busy.activityGateReason);

    // A DTO-enabled teaching action is still gated by the visible in-progress activity.
    const teachingDtoEnabled = skillsView(
      snapshotOf(),
      skillsDtoOf({
        actions: [TRAINING_ENABLED, TEACHING_ENABLED],
        controlledActivity: { kind: 'teaching', label: '教学', skillId: 'taijutsu', remainingMonths: null },
      }),
      PARTNERS,
      controlsOf({ teachingPartnerId: 'character_000002' }),
    );
    expect(teachingDtoEnabled.teachingAction.enabled).toBe(false);
    expect(teachingDtoEnabled.teachingAction.reasonText).toContain('教学');
    expect(teachingDtoEnabled.teachingAction.reasonText).not.toContain('剩余');

    const running: OperationState = { status: 'running', id: 'op-2', label: '执行行动', cancelSupported: false };
    const opView = skillsView(
      snapshotOf({ operation: running }),
      skillsDtoOf(),
      PARTNERS,
      controlsOf({ teachingPartnerId: 'character_000002' }),
    );
    expect(opView.operationRunning).toBe(true);
    expect(opView.trainingAction.enabled).toBe(false);
    expect(opView.trainingAction.reasonText).toContain('执行行动');
    expect(opView.teachingAction.enabled).toBe(false);
    expect(opView.teachingAction.reasonText).toContain('执行行动');
  });

  it('M9 read-only: explains the forbidden reason and keeps actions DTO-disabled (confirm not applicable)', () => {
    const view = skillsView(m9Snapshot(), m9SkillsDto(), { candidates: [], loading: false, error: null }, controlsOf());
    expect(view.readOnly).not.toBeNull();
    expect(view.readOnly?.reason).toContain('标准与传承');
    expect(view.readOnly?.reason).toContain('只读');
    expect(view.trainingAction.enabled).toBe(false);
    expect(view.trainingAction.reasonText).toContain('标准与传承');
    expect(view.teachingAction.enabled).toBe(false);
    expect(view.teachingAction.reasonText).toContain('标准与传承');
    // Without a controlled character or partner no write intent can be constructed; the copy explains why.
    expect(view.controlledCharacterId).toBeNull();
    expect(buildSkillsTeachingRequest(view)).toBeNull();
    const training = buildSkillsTrainingRequest(view);
    expect(training?.action.enabled).toBe(false);
  });

  it('confirm focus: training shows duration before confirm and uses the shared dialog with revision check', async () => {
    const view = skillsView(snapshotOf(), skillsDtoOf(), PARTNERS, controlsOf({ trainingSkillId: 'ninjutsu' }));
    const request = buildSkillsTrainingRequest(view);
    expect(request).not.toBeNull();
    expect(request?.id).toBe(skillsTrainingConfirmTarget());
    expect(request?.intent).toEqual({ kind: 'start_training', skillId: 'ninjutsu' });
    expect(request?.title).toContain('开始修行');
    expect(request?.title).toContain('忍术');
    expect(request?.costText).toContain('1 个月');
    expect(request?.costText).toContain('用时');

    const preflightCalls: UiIntent[] = [];
    const executeCalls: UiIntent[] = [];
    const preflight: PreflightResult = { revision: 3, allowed: true, reason: null, caution: null, odds: { kind: 'none' } };
    let executed = 0;
    const controller = createIntentDialogController({
      id: request!.id,
      title: request!.title,
      intent: request!.intent,
      action: request!.action,
      costText: request!.costText,
      preflight: async (intent) => {
        preflightCalls.push(intent);
        return { ok: true, value: preflight };
      },
      execute: async (intent) => {
        executeCalls.push(intent);
        executed += 1;
        const outcome: IntentOutcome = { revision: 4, dashboard: dashboardOf({ revision: 4 }), events: [] };
        return { ok: true, value: outcome };
      },
      onClose: () => undefined,
    });
    const opened = await controller.open();
    expect(preflightCalls).toEqual([request!.intent]);
    expect(opened.phase).toBe('ready');
    expect(opened.canConfirm).toBe(true);
    expect(opened.costText).toContain('1 个月');
    expect(opened.oddsText).toBe(formatPreflightOdds({ kind: 'none' }));
    const vnode = intentDialogView(opened);
    const text = textOf(vnode);
    expect(text).toContain('开始修行：忍术');
    expect(text).toContain('1 个月');
    expect(text).toContain('确定（不显示概率）');
    const dialogs = findAll(vnode, (node) => node.type === Dialog);
    expect(dialogs).toHaveLength(1);
    expect((dialogs[0]?.props as { open?: boolean }).open).toBe(true);
    expect((dialogs[0]?.props as { initialFocus?: string }).initialFocus).toBeUndefined();
    const confirm = findAll(vnode, (node) => node.type === Button && node.props.id === `${request!.id}-confirm`);
    expect(confirm).toHaveLength(1);

    expect(await controller.confirm(99)).toBeNull();
    expect(executeCalls).toHaveLength(0);
    expect(controller.model().failure?.code).toBe('STALE_REVISION');
    expect(controller.model().canRetry).toBe(true);

    const confirmed = await controller.confirm(3);
    expect(confirmed?.ok).toBe(true);
    expect(executeCalls).toEqual([request!.intent]);
    expect(executed).toBe(1);
  });

  it('confirm focus: teaching builds teacher/learner intents in both directions with the 100 XP note', async () => {
    const teacherView = skillsView(
      snapshotOf(),
      skillsDtoOf(),
      PARTNERS,
      controlsOf({ teachingSkillId: 'taijutsu', teachingPartnerId: 'character_000002', teachingMode: 'teacher' }),
    );
    expect(teacherView.teachingAction.enabled).toBe(true);
    const teacherRequest = buildSkillsTeachingRequest(teacherView);
    expect(teacherRequest?.intent).toEqual({
      kind: 'start_teaching',
      teacherId: CONTROLLED.characterId,
      learnerId: 'character_000002',
      skillId: 'taijutsu',
    });
    expect(teacherRequest?.title).toContain('传授');
    expect(teacherRequest?.title).toContain('李霜');
    expect(teacherRequest?.costText).toContain('12 个月');
    expect(teacherRequest?.costText).toContain('100 经验');

    const learnerView = skillsView(
      snapshotOf(),
      skillsDtoOf(),
      PARTNERS,
      controlsOf({ teachingSkillId: 'taijutsu', teachingPartnerId: 'character_000002', teachingMode: 'learner' }),
    );
    const learnerRequest = buildSkillsTeachingRequest(learnerView);
    expect(learnerRequest?.intent).toEqual({
      kind: 'start_teaching',
      teacherId: 'character_000002',
      learnerId: CONTROLLED.characterId,
      skillId: 'taijutsu',
    });
    expect(learnerRequest?.title).toContain('李霜');

    const disabledView = skillsView(
      snapshotOf(),
      skillsDtoOf({ actions: [TRAINING_ENABLED, TEACHING_DISABLED] }),
      PARTNERS,
      controlsOf({ teachingSkillId: 'taijutsu', teachingPartnerId: 'character_000002' }),
    );
    const request = buildSkillsTeachingRequest(disabledView)!;
    expect(request.action.enabled).toBe(false);
    const blocked = createIntentDialogController({
      id: request.id,
      title: request.title,
      intent: request.intent,
      action: request.action,
      costText: request.costText,
      preflight: async () => ({ ok: true, value: { revision: 3, allowed: true, reason: null, caution: null, odds: { kind: 'none' } } }),
      execute: async () => {
        throw new Error('disabled action must never execute');
      },
      onClose: () => undefined,
    });
    const opened = await blocked.open();
    expect(opened.canConfirm).toBe(false);
    expect(opened.reasonText).toBe('没有在世的受控角色');
    expect(await blocked.confirm(3)).toBeNull();
  });

  it('property: any active activity blocks both training and teaching with the remaining months shown (fast-check)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 24 }), fc.constantFrom<'training' | 'teaching' | 'travel' | 'other'>('training', 'teaching', 'travel', 'other'), (remainingMonths, kind) => {
        const view = skillsView(
          snapshotOf(),
          skillsDtoOf({
            actions: [TRAINING_ENABLED, TEACHING_ENABLED],
            controlledActivity: { kind, label: '进行中活动', skillId: 'taijutsu', remainingMonths },
          }),
          PARTNERS,
          controlsOf({ teachingPartnerId: 'character_000002' }),
        );
        expect(view.trainingAction.enabled).toBe(false);
        expect(view.teachingAction.enabled).toBe(false);
        expect(view.activityGateReason).toContain(`剩余 ${remainingMonths} 个月`);
        expect(view.teachingAction.reasonText).toBe(view.activityGateReason);
      }),
      { seed: 20261229, numRuns: 30 },
    );
  });

  it('property: preflight odds text is rendered verbatim in the skills confirm dialog (fast-check)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: 10_000 }), (chanceBP) => {
        const preflight: PreflightResult = {
          revision: 3,
          allowed: true,
          reason: null,
          caution: null,
          odds: { kind: 'chance', chanceBP },
        };
        const model: IntentDialogModel = {
          id: 'd',
          title: '开始修行：忍术',
          intent: { kind: 'start_training', skillId: 'ninjutsu' },
          action: { kind: 'start_training', enabled: true, reason: null },
          costText: '修行用时 1 个月',
          phase: 'ready',
          preflight,
          oddsText: formatPreflightOdds(preflight.odds),
          reasonText: '引擎预检通过。',
          cautionText: preflight.caution,
          failure: null,
          canConfirm: true,
          canRetry: false,
          onClose: () => undefined,
          onConfirm: () => undefined,
          onRetry: () => undefined,
        };
        expect(model.oddsText).toBe(formatPreflightOdds({ kind: 'chance', chanceBP }));
        expect(textOf(intentDialogView(model))).toContain(model.oddsText);
      }),
      { seed: 20261229, numRuns: 25 },
    );
  });
});
