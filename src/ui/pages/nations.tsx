/**
 * M11 nations page (天下) — design §6, B12/B13, D62.
 *
 * Pure view-model plus a thin preact wrapper over the `nations` domain DTO.
 * Shows nations, settlements, institutions, knowledge, research and wars from
 * DTO-provided Chinese labels only; found-village, found-institution, research,
 * declare-war and peace forms take every value from DTO option arrays and pass
 * the selected option's `enabled`/`reason` straight into the confirmation
 * dialog (never recomputed here). War is explicitly not combat: declaring war
 * does not open squad combat. Every write runs through the shared intent dialog
 * preflight; a rejected/disabled action keeps the user's form values intact.
 * M9 worlds stay read-only with the forbidden reason shown.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { uiIntentLabel } from '../adapters/labels';
import type { DataStatus, PortResult } from '../adapters/port';
import type {
  DomainActionDto,
  DomainOptionDto,
  DomainQuery,
  NationsDomainDto,
} from '../domains';
import type { PageProps, SessionScope, UiSnapshot } from '../model';
import type { UiIntent } from '../intents';
import { Button } from '../parts/button';
import { Card } from '../parts/card';
import { Empty } from '../parts/empty';
import { ErrorPanel } from '../parts/error-panel';
import { IntentDialog } from '../parts/intent-dialog';
import './nations.css';

export const NATIONS_VILLAGE_DIALOG_ID = 'nations-village-dialog';
export const NATIONS_INSTITUTION_DIALOG_ID = 'nations-institution-dialog';
export const NATIONS_RESEARCH_DIALOG_ID = 'nations-research-dialog';
export const NATIONS_WAR_DIALOG_ID = 'nations-war-dialog';
export const NATIONS_PEACE_DIALOG_ID = 'nations-peace-dialog';
export const NATIONS_VILLAGE_CONTROL = 'nations.village.found-submit';
export const NATIONS_INSTITUTION_CONTROL = 'nations.institution.found-submit';
export const NATIONS_RESEARCH_CONTROL = 'nations.research.start-submit';
export const NATIONS_WAR_CONTROL = 'nations.war.declare-confirm';
export const NATIONS_PEACE_CONTROL = 'nations.peace.propose-submit';

export const WAR_NOT_COMBAT_NOTE = '战争不是交锋，不走小队交锋：宣战属于国家间的战争，每月结算军需与伤亡；交锋是地图上的小队战斗。';
export const WAR_DECLARE_COST_TEXT = '开战后双方每月消耗军需（食物与材料），并可能产生伤亡；战争不是交锋，不走小队交锋。';

const EMPTY_TITLE = '暂无天下资料';
const EMPTY_DESCRIPTION = '当前世界没有国家、聚落、机构、知识、研究或战争记录；可推进月份或建立新村后再查看。';
const READ_ONLY_REASON = '当前是「标准与传承」世界：天下资料只读，不能建村、建立机构、开始研究、宣战或议和；请另开「生涯与天下」世界进行天下操作。';
const NOTHING_REASON = '尚未读取天下资料。';

export interface NationsControls {
  readonly villageSettlementId: string;
  readonly villageProvinceId: string;
  readonly villageGovernorId: string;
  readonly institutionSettlementId: string;
  readonly institutionBlueprintId: string;
  readonly researchInstitutionId: string;
  readonly researchKnowledgeId: string;
  readonly warTargetNationId: string;
  readonly peaceWarId: string;
}

export interface NationsActionView {
  readonly kind: string;
  readonly enabled: boolean;
  readonly reason: string | null;
  readonly reasonText: string | null;
}

export interface NationsOptionView {
  readonly id: string;
  readonly label: string;
  readonly enabled: boolean;
  readonly reason: string | null;
  readonly reasonText: string | null;
}

export interface NationsSessionErrorView {
  readonly code: string;
  readonly message: string;
  readonly dataStatusText: string;
  readonly nextStep: string;
}

export interface ReadErrorView {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly message: string;
  readonly nextStep: string;
}

export interface NationsReadState {
  readonly requestId: number;
  readonly queryKey: string;
  readonly acceptedRequestId: number;
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly dto: NationsDomainDto | null;
  readonly error: ReadErrorView | null;
  readonly stale: boolean;
}

export interface NationsReadBegin {
  readonly queryKey: string;
  readonly requestId: number;
}

export interface NationsReadOutcome {
  readonly requestId: number;
  readonly queryKey: string;
  readonly result: PortResult<NationsDomainDto>;
}

export interface SimpleOptionView {
  readonly value: string;
  readonly label: string;
}

export interface NationRowView {
  readonly nationId: string;
  readonly label: string;
  readonly rulerText: string;
  readonly legitimacyText: string;
  readonly warText: string;
}

export interface SettlementRowView {
  readonly settlementId: string;
  readonly label: string;
  readonly provinceLabel: string;
  readonly kindLabel: string;
  readonly populationText: string;
  readonly nationText: string;
  readonly authorityText: string;
  readonly institutionCountText: string;
}

export interface InstitutionRoleRowView {
  readonly slotId: string;
  readonly slotLabel: string;
  readonly holderLabel: string | null;
}

export interface InstitutionRowView {
  readonly institutionId: string;
  readonly label: string;
  readonly blueprintLabel: string;
  readonly settlementLabel: string;
  readonly statusLabel: string;
  readonly roles: readonly InstitutionRoleRowView[];
  readonly lapseText: string;
}

export interface KnowledgeRowView {
  readonly knowledgeId: string;
  readonly label: string;
  readonly statusLabel: string;
  readonly carrierText: string;
  readonly archivedText: string;
  readonly researchCostText: string;
  readonly prerequisiteText: string;
}

export interface ResearchRowView {
  readonly projectId: string;
  readonly label: string;
  readonly institutionLabel: string;
  readonly knowledgeLabel: string;
  readonly progressText: string;
  readonly materialsText: string;
  readonly stalledText: string;
}

export interface WarRowView {
  readonly warId: string;
  readonly label: string;
  readonly aggressorLabel: string;
  readonly defenderLabel: string;
  readonly sidesText: string;
  readonly durationText: string;
  readonly scoreText: string;
  readonly totalsText: string;
  readonly truceText: string | null;
  readonly peace: NationsActionView;
}

export interface BlueprintRowView {
  readonly blueprintId: string;
  readonly label: string;
  readonly costText: string;
  readonly upkeepText: string;
  readonly slotText: string;
  readonly requiredKnowledgeText: string;
}

export interface NationsVillageProvinceView {
  readonly id: string;
  readonly label: string;
  readonly enabled: boolean;
  readonly reason: string | null;
  readonly reasonText: string | null;
  readonly governors: readonly SimpleOptionView[];
}

export interface NationsVillageFormView {
  readonly values: NationsControls;
  readonly costText: string;
  readonly siteOptions: readonly SimpleOptionView[];
  readonly selectedSite: SimpleOptionView | null;
  readonly provinceOptions: readonly NationsVillageProvinceView[];
  readonly selectedProvince: NationsVillageProvinceView | null;
  readonly governorOptions: readonly SimpleOptionView[];
  readonly optionsReason: string | null;
  readonly submitAction: NationsActionView;
}

export interface NationsInstitutionSiteView {
  readonly settlementId: string;
  readonly label: string;
  readonly blueprints: readonly NationsOptionView[];
}

export interface NationsInstitutionFormView {
  readonly values: NationsControls;
  readonly siteOptions: readonly SimpleOptionView[];
  readonly selectedSite: NationsInstitutionSiteView | null;
  readonly blueprintOptions: readonly NationsOptionView[];
  readonly selectedBlueprintOption: NationsOptionView | null;
  readonly blueprints: readonly BlueprintRowView[];
  readonly selectedBlueprint: BlueprintRowView | null;
  readonly optionsReason: string | null;
  readonly submitAction: NationsActionView;
}

export interface NationsResearchSiteView {
  readonly institutionId: string;
  readonly label: string;
  readonly knowledge: readonly NationsOptionView[];
}

export interface NationsResearchFormView {
  readonly values: NationsControls;
  readonly siteOptions: readonly SimpleOptionView[];
  readonly selectedSite: NationsResearchSiteView | null;
  readonly knowledgeOptions: readonly NationsOptionView[];
  readonly selectedKnowledgeOption: NationsOptionView | null;
  readonly selectedKnowledge: KnowledgeRowView | null;
  readonly selectedKnowledgeDetail: string | null;
  readonly optionsReason: string | null;
  readonly submitAction: NationsActionView;
}

export interface NationsWarFormView {
  readonly values: NationsControls;
  readonly targets: readonly NationsOptionView[];
  readonly selectedTarget: NationsOptionView | null;
  readonly warNote: string;
  readonly optionsReason: string | null;
  readonly submitAction: NationsActionView;
}

export interface NationsPeaceOptionView {
  readonly value: string;
  readonly label: string;
  readonly enabled: boolean;
  readonly reason: string | null;
  readonly reasonText: string | null;
}

export interface NationsPeaceFormView {
  readonly values: NationsControls;
  readonly options: readonly NationsPeaceOptionView[];
  readonly selectedOption: NationsPeaceOptionView | null;
  readonly selectedWar: WarRowView | null;
  readonly optionsReason: string | null;
  readonly submitAction: NationsActionView;
}

export interface NationsReadOnlyView {
  readonly title: string;
  readonly reason: string;
}

export interface NationsView {
  readonly hasSession: boolean;
  readonly sessionError: NationsSessionErrorView | null;
  readonly scopeRejected: boolean;
  readonly invalidDto: string | null;
  readonly listState: 'none' | 'empty' | 'ready';
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly readOnly: NationsReadOnlyView | null;
  readonly nations: readonly NationRowView[];
  readonly settlements: readonly SettlementRowView[];
  readonly institutions: readonly InstitutionRowView[];
  readonly knowledge: readonly KnowledgeRowView[];
  readonly research: readonly ResearchRowView[];
  readonly wars: readonly WarRowView[];
  readonly blueprints: readonly BlueprintRowView[];
  readonly warNote: string;
  readonly villageCostText: string;
  readonly villageForm: NationsVillageFormView;
  readonly institutionForm: NationsInstitutionFormView;
  readonly researchForm: NationsResearchFormView;
  readonly warForm: NationsWarFormView;
  readonly peaceForm: NationsPeaceFormView;
  readonly operationRunning: boolean;
  readonly writeGateReason: string | null;
}

export interface NationsConfirmRequest {
  readonly id: string;
  readonly intent: UiIntent;
  readonly title: string;
  readonly costText: string;
  readonly action: DomainActionDto;
}

export type NationsRequestBuild =
  | { readonly ok: true; readonly request: NationsConfirmRequest }
  | { readonly ok: false; readonly errors: Readonly<Record<string, string>>; readonly reason: string };

export function defaultNationsControls(): NationsControls {
  return {
    villageSettlementId: '',
    villageProvinceId: '',
    villageGovernorId: '',
    institutionSettlementId: '',
    institutionBlueprintId: '',
    researchInstitutionId: '',
    researchKnowledgeId: '',
    warTargetNationId: '',
    peaceWarId: '',
  };
}

export function initialNationsReadState(): NationsReadState {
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

export function beginNationsRead(state: NationsReadState, input: NationsReadBegin): NationsReadState {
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

export function acceptNationsRead(state: NationsReadState, outcome: NationsReadOutcome): NationsReadState {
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

export function nationsQuery(snapshot: UiSnapshot): DomainQuery<'nations'> | null {
  if (snapshot.session.kind === 'none') return null;
  return { kind: 'nations' };
}

export function nationsQueryKey(snapshot: UiSnapshot, query: DomainQuery<'nations'>): string | null {
  const session = snapshot.session;
  if (session.kind === 'none') return null;
  const scope: SessionScope = session.scope;
  return JSON.stringify([
    query.kind,
    session.kind,
    session.epoch,
    scope.engine,
    scope.worldId,
    scope.branchId,
  ]);
}

export function nationsWriteGateReason(snapshot: UiSnapshot): string | null {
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

export function selectNationsVillageSite(
  controls: NationsControls,
  settlementId: string,
  siteIds: readonly string[],
): NationsControls {
  if (settlementId === '') {
    return { ...controls, villageSettlementId: '', villageProvinceId: '', villageGovernorId: '' };
  }
  if (!siteIds.includes(settlementId)) return controls;
  if (controls.villageSettlementId === settlementId) return controls;
  return { ...controls, villageSettlementId: settlementId, villageProvinceId: '', villageGovernorId: '' };
}

export function selectNationsVillageProvince(
  controls: NationsControls,
  provinceId: string,
  provinceIds: readonly string[],
): NationsControls {
  if (provinceId === '') return { ...controls, villageProvinceId: '', villageGovernorId: '' };
  if (!provinceIds.includes(provinceId)) return controls;
  if (controls.villageProvinceId === provinceId) return controls;
  return { ...controls, villageProvinceId: provinceId, villageGovernorId: '' };
}

function selectNationsVillageGovernor(
  controls: NationsControls,
  governorId: string,
  governorIds: readonly string[],
): NationsControls {
  if (governorId === '') return { ...controls, villageGovernorId: '' };
  if (!governorIds.includes(governorId)) return controls;
  return { ...controls, villageGovernorId: governorId };
}

export function selectNationsInstitutionSite(
  controls: NationsControls,
  settlementId: string,
  siteIds: readonly string[],
): NationsControls {
  if (settlementId === '') return { ...controls, institutionSettlementId: '', institutionBlueprintId: '' };
  if (!siteIds.includes(settlementId)) return controls;
  if (controls.institutionSettlementId === settlementId) return controls;
  return { ...controls, institutionSettlementId: settlementId, institutionBlueprintId: '' };
}

export function selectNationsInstitutionBlueprint(
  controls: NationsControls,
  blueprintId: string,
  blueprintIds: readonly string[],
): NationsControls {
  if (blueprintId === '') return { ...controls, institutionBlueprintId: '' };
  if (!blueprintIds.includes(blueprintId)) return controls;
  return { ...controls, institutionBlueprintId: blueprintId };
}

function selectNationsResearchSite(
  controls: NationsControls,
  institutionId: string,
  siteIds: readonly string[],
): NationsControls {
  if (institutionId === '') return { ...controls, researchInstitutionId: '', researchKnowledgeId: '' };
  if (!siteIds.includes(institutionId)) return controls;
  if (controls.researchInstitutionId === institutionId) return controls;
  return { ...controls, researchInstitutionId: institutionId, researchKnowledgeId: '' };
}

function selectNationsResearchKnowledge(
  controls: NationsControls,
  knowledgeId: string,
  knowledgeIds: readonly string[],
): NationsControls {
  if (knowledgeId === '') return { ...controls, researchKnowledgeId: '' };
  if (!knowledgeIds.includes(knowledgeId)) return controls;
  return { ...controls, researchKnowledgeId: knowledgeId };
}

function selectNationsWarTarget(
  controls: NationsControls,
  nationId: string,
  nationIds: readonly string[],
): NationsControls {
  if (nationId === '') return { ...controls, warTargetNationId: '' };
  if (!nationIds.includes(nationId)) return controls;
  return { ...controls, warTargetNationId: nationId };
}

function selectNationsPeaceWar(
  controls: NationsControls,
  warId: string,
  warIds: readonly string[],
): NationsControls {
  if (warId === '') return { ...controls, peaceWarId: '' };
  if (!warIds.includes(warId)) return controls;
  return { ...controls, peaceWarId: warId };
}

function disabledAction(kind: string, reason: string): NationsActionView {
  return { kind, enabled: false, reason, reasonText: reason };
}

function optionActionView(
  option: { readonly enabled: boolean; readonly reason: string | null } | undefined,
  fallbackKind: string,
  gateReason: string | null,
  noneReason: string | null,
): NationsActionView {
  if (gateReason !== null) return disabledAction(fallbackKind, gateReason);
  if (noneReason !== null) return disabledAction(fallbackKind, noneReason);
  if (option === undefined) return { kind: fallbackKind, enabled: true, reason: null, reasonText: null };
  if (!option.enabled || option.reason !== null) {
    return disabledAction(fallbackKind, option.reason ?? '当前无法执行该行动。');
  }
  return { kind: fallbackKind, enabled: true, reason: null, reasonText: null };
}

function peaceActionView(
  peace: { readonly enabled: boolean; readonly reason: string | null },
  gateReason: string | null,
): NationsActionView {
  if (gateReason !== null) return disabledAction('propose_peace', gateReason);
  if (!peace.enabled || peace.reason !== null) {
    return disabledAction('propose_peace', peace.reason ?? '当前无法议和。');
  }
  return { kind: 'propose_peace', enabled: true, reason: null, reasonText: null };
}

function actionDtoOf(action: NationsActionView): DomainActionDto {
  return { kind: action.kind, enabled: action.enabled, reason: action.reason };
}

function sameScope(left: SessionScope, right: SessionScope): boolean {
  return left.engine === right.engine && left.worldId === right.worldId && left.branchId === right.branchId;
}

function validateNationsDto(dto: NationsDomainDto): string | null {
  const arrays: readonly (readonly [string, unknown, string])[] = [
    ['国家列表', dto.nations, '国家列表无效，已拒绝显示。'],
    ['聚落列表', dto.settlements, '聚落列表无效，已拒绝显示。'],
    ['机构列表', dto.institutions, '机构列表无效，已拒绝显示。'],
    ['知识列表', dto.knowledge, '知识列表无效，已拒绝显示。'],
    ['研究列表', dto.research, '研究列表无效，已拒绝显示。'],
    ['战争列表', dto.wars, '战争列表无效，已拒绝显示。'],
    ['蓝图列表', dto.blueprints, '蓝图列表无效，已拒绝显示。'],
    ['建机构地点', dto.institutionSites, '建机构地点无效，已拒绝显示。'],
    ['建村地点', dto.villageSites, '建村地点无效，已拒绝显示。'],
    ['研究地点', dto.researchSites, '研究地点无效，已拒绝显示。'],
    ['宣战目标', dto.warTargets, '宣战目标无效，已拒绝显示。'],
    ['天下行动列表', dto.actions, '天下行动列表无效，已拒绝显示。'],
  ];
  for (const [, value, message] of arrays) {
    if (!Array.isArray(value)) return message;
  }
  if (typeof dto.villageCostText !== 'string') return '建村成本文本无效，已拒绝显示。';
  for (const nation of dto.nations) {
    if (typeof nation !== 'object' || nation === null || typeof nation.nationId !== 'string' || typeof nation.label !== 'string') {
      return '国家内容无效，已拒绝显示。';
    }
  }
  for (const settlement of dto.settlements) {
    if (typeof settlement !== 'object' || settlement === null || typeof settlement.settlementId !== 'string'
      || typeof settlement.label !== 'string') {
      return '聚落内容无效，已拒绝显示。';
    }
  }
  for (const war of dto.wars) {
    if (typeof war !== 'object' || war === null || typeof war.warId !== 'string'
      || typeof war.peace !== 'object' || war.peace === null) {
      return '战争内容无效，已拒绝显示。';
    }
  }
  return null;
}

function sessionErrorView(): NationsSessionErrorView {
  return {
    code: 'NOT_OPENED',
    message: '尚未打开世界，无法读取天下资料。',
    dataStatusText: '未改动任何数据。',
    nextStep: '请先创建、继续或导入一个世界。',
  };
}

function baseNationsView(hasSession: boolean, sessionError: NationsSessionErrorView | null): NationsView {
  return {
    hasSession,
    sessionError,
    scopeRejected: false,
    invalidDto: null,
    listState: 'none',
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    readOnly: null,
    nations: [],
    settlements: [],
    institutions: [],
    knowledge: [],
    research: [],
    wars: [],
    blueprints: [],
    warNote: WAR_NOT_COMBAT_NOTE,
    villageCostText: '',
    villageForm: {
      values: defaultNationsControls(),
      costText: '',
      siteOptions: [],
      selectedSite: null,
      provinceOptions: [],
      selectedProvince: null,
      governorOptions: [],
      optionsReason: NOTHING_REASON,
      submitAction: disabledAction('found_village', NOTHING_REASON),
    },
    institutionForm: {
      values: defaultNationsControls(),
      siteOptions: [],
      selectedSite: null,
      blueprintOptions: [],
      selectedBlueprintOption: null,
      blueprints: [],
      selectedBlueprint: null,
      optionsReason: NOTHING_REASON,
      submitAction: disabledAction('found_institution', NOTHING_REASON),
    },
    researchForm: {
      values: defaultNationsControls(),
      siteOptions: [],
      selectedSite: null,
      knowledgeOptions: [],
      selectedKnowledgeOption: null,
      selectedKnowledge: null,
      selectedKnowledgeDetail: null,
      optionsReason: NOTHING_REASON,
      submitAction: disabledAction('start_research', NOTHING_REASON),
    },
    warForm: {
      values: defaultNationsControls(),
      targets: [],
      selectedTarget: null,
      warNote: WAR_NOT_COMBAT_NOTE,
      optionsReason: NOTHING_REASON,
      submitAction: disabledAction('declare_war', NOTHING_REASON),
    },
    peaceForm: {
      values: defaultNationsControls(),
      options: [],
      selectedOption: null,
      selectedWar: null,
      optionsReason: NOTHING_REASON,
      submitAction: disabledAction('propose_peace', NOTHING_REASON),
    },
    operationRunning: false,
    writeGateReason: null,
  };
}

function optionView(option: DomainOptionDto): NationsOptionView {
  return {
    id: option.id,
    label: option.label,
    enabled: option.enabled,
    reason: option.reason,
    reasonText: option.enabled && option.reason === null ? null : (option.reason ?? '当前不可用'),
  };
}

function blueprintView(row: NationsDomainDto['blueprints'][number]): BlueprintRowView {
  return {
    blueprintId: row.blueprintId,
    label: row.label,
    costText: row.costText,
    upkeepText: row.upkeepText,
    slotText: row.slotLabels.length === 0 ? '无角色槽位' : `角色槽位：${row.slotLabels.join('、')}`,
    requiredKnowledgeText: row.requiredKnowledge === null
      ? '无前置知识'
      : `前置知识：${row.requiredKnowledge.label}（${row.requiredKnowledge.known ? '已掌握' : '未掌握'}）`,
  };
}

function nationWarText(nation: NationsDomainDto['nations'][number]): string {
  if (nation.atWar) {
    const role = nation.warRole === 'aggressor' ? '进攻方' : nation.warRole === 'defender' ? '防守方' : '交战';
    return `交战中（${role}）`;
  }
  if (nation.truceUntilMonthIndex !== null) return `休战至第 ${nation.truceUntilMonthIndex} 月`;
  return '和平';
}

export function nationsView(
  snapshot: UiSnapshot,
  dto: NationsDomainDto | null,
  controls: NationsControls,
): NationsView {
  const session = snapshot.session;
  if (session.kind === 'none') {
    return baseNationsView(false, sessionErrorView());
  }
  const readOnly = session.kind === 'm9'
    ? { title: '只读', reason: READ_ONLY_REASON }
    : null;
  if (dto === null) {
    const base = baseNationsView(true, null);
    return {
      ...base,
      readOnly,
      villageForm: { ...base.villageForm, values: controls },
      institutionForm: { ...base.institutionForm, values: controls },
      researchForm: { ...base.researchForm, values: controls },
      warForm: { ...base.warForm, values: controls },
      peaceForm: { ...base.peaceForm, values: controls },
    };
  }
  if (dto.scope === null || !sameScope(dto.scope, session.scope)) {
    return { ...baseNationsView(true, null), readOnly, scopeRejected: true };
  }
  const invalid = validateNationsDto(dto);
  if (invalid !== null) {
    return { ...baseNationsView(true, null), readOnly, invalidDto: invalid };
  }

  const gateReason = nationsWriteGateReason(snapshot);
  const dtoAction = (kind: string): DomainActionDto | undefined => dto.actions.find((action) => action.kind === kind);

  const nations: NationRowView[] = dto.nations.map((nation) => ({
    nationId: nation.nationId,
    label: nation.label,
    rulerText: `统治者：${nation.rulerLabel}`,
    legitimacyText: `合法性：${nation.legitimacyBP}`,
    warText: nationWarText(nation),
  }));
  const settlements: SettlementRowView[] = dto.settlements.map((settlement) => ({
    settlementId: settlement.settlementId,
    label: settlement.label,
    provinceLabel: settlement.provinceLabel,
    kindLabel: settlement.isVillage ? '村庄' : '定居点',
    populationText: `人口：${settlement.population}`,
    nationText: settlement.nationLabel ?? '无国家',
    authorityText: settlement.authorityHolderLabel ?? '空缺',
    institutionCountText: `机构：${settlement.institutionIds.length} 座`,
  }));
  const institutions: InstitutionRowView[] = dto.institutions.map((institution) => ({
    institutionId: institution.institutionId,
    label: institution.label,
    blueprintLabel: institution.blueprintLabel,
    settlementLabel: institution.settlementLabel,
    statusLabel: institution.statusLabel,
    roles: institution.roles.map((role) => ({
      slotId: role.slotId,
      slotLabel: role.slotLabel,
      holderLabel: role.holderLabel,
    })),
    lapseText: `欠薪 ${institution.unpaidMonths} 月 · 空缺 ${institution.vacantMonths} 月 · 衰退 ${institution.decliningMonths} 月`,
  }));
  const knowledge: KnowledgeRowView[] = dto.knowledge.map((entry) => ({
    knowledgeId: entry.knowledgeId,
    label: entry.label,
    statusLabel: entry.statusLabel,
    carrierText: `载体：${entry.carrierCount}`,
    archivedText: entry.archivedInInstitutionId === null ? '未存档' : '已存档',
    researchCostText: entry.researchCostText ?? '不可研究',
    prerequisiteText: entry.prerequisiteLabels.length === 0
      ? '无前置知识'
      : `前置知识：${entry.prerequisiteLabels.join('、')}`,
  }));
  const research: ResearchRowView[] = dto.research.map((project) => ({
    projectId: project.projectId,
    label: project.label,
    institutionLabel: project.institutionLabel,
    knowledgeLabel: project.knowledgeLabel,
    progressText: `进度：${project.points}/${project.requiredPoints ?? '—'} 点`,
    materialsText: `每月材料：${project.materialsPerMonth ?? '未记录'}`,
    stalledText: `已停滞 ${project.stalledMonths} 月`,
  }));
  const wars: WarRowView[] = dto.wars.map((war) => ({
    warId: war.warId,
    label: war.label,
    aggressorLabel: war.aggressorLabel,
    defenderLabel: war.defenderLabel,
    sidesText: `${war.aggressorLabel} 对 ${war.defenderLabel}`,
    durationText: `已进行 ${war.durationMonths} 月`,
    scoreText: `战况：${war.score}`,
    totalsText: `累计：食物 ${war.totalFood}、材料 ${war.totalMaterials}、伤亡 ${war.totalCasualties}`,
    truceText: war.truceUntilMonthIndex === null ? null : `休战至第 ${war.truceUntilMonthIndex} 月`,
    peace: peaceActionView(war.peace, gateReason),
  }));
  const blueprints: BlueprintRowView[] = dto.blueprints.map(blueprintView);

  /* ---- Village form ---- */
  const villageDto = dtoAction('found_village');
  const villageSiteOptions: SimpleOptionView[] = dto.villageSites.map((site) => ({
    value: site.settlementId,
    label: site.label,
  }));
  const selectedVillageSite = dto.villageSites.find((site) => site.settlementId === controls.villageSettlementId) ?? null;
  const villageProvinceOptions: NationsVillageProvinceView[] = selectedVillageSite === null
    ? []
    : selectedVillageSite.provinces.map((province) => ({
      id: province.id,
      label: province.label,
      enabled: province.enabled,
      reason: province.reason,
      reasonText: province.enabled && province.reason === null ? null : (province.reason ?? '当前不可用'),
      governors: province.governors.map((governor) => ({ value: governor.id, label: governor.label })),
    }));
  const selectedProvince = villageProvinceOptions.find((province) => province.id === controls.villageProvinceId) ?? null;
  const villageGovernorOptions = selectedProvince === null ? [] : selectedProvince.governors;
  const villageNoneReason = villageSiteOptions.length === 0
    ? (villageDto?.reason ?? '没有相邻可选省份')
    : null;
  const villageOptionsReason = villageNoneReason === null
    ? null
    : `当前没有可用的建村地点：${villageNoneReason}`;
  const villageSubmitAction = optionActionView(selectedProvince ?? undefined, 'found_village', gateReason, villageNoneReason);

  /* ---- Institution form ---- */
  const institutionDto = dtoAction('found_institution');
  const institutionSiteOptions: SimpleOptionView[] = dto.institutionSites.map((site) => ({
    value: site.settlementId,
    label: site.label,
  }));
  const selectedInstitutionSiteInput = dto.institutionSites.find((site) => site.settlementId === controls.institutionSettlementId) ?? null;
  const institutionBlueprintOptions: NationsOptionView[] = selectedInstitutionSiteInput === null
    ? []
    : selectedInstitutionSiteInput.blueprints.map(optionView);
  const selectedInstitutionSite: NationsInstitutionSiteView | null = selectedInstitutionSiteInput === null
    ? null
    : {
      settlementId: selectedInstitutionSiteInput.settlementId,
      label: selectedInstitutionSiteInput.label,
      blueprints: institutionBlueprintOptions,
    };
  const selectedBlueprintOption = institutionBlueprintOptions.find((option) => option.id === controls.institutionBlueprintId) ?? null;
  const selectedBlueprint = blueprints.find((row) => row.blueprintId === controls.institutionBlueprintId) ?? null;
  const institutionNoneReason = institutionSiteOptions.length === 0
    ? (institutionDto?.reason ?? '建村地点无效')
    : null;
  const institutionOptionsReason = institutionNoneReason === null
    ? null
    : `当前没有可选的机构地点：${institutionNoneReason}`;
  const institutionSubmitAction = optionActionView(
    selectedBlueprintOption ?? undefined,
    'found_institution',
    gateReason,
    institutionNoneReason,
  );

  /* ---- Research form ---- */
  const researchDto = dtoAction('start_research');
  const researchSiteOptions: SimpleOptionView[] = dto.researchSites.map((site) => ({
    value: site.institutionId,
    label: site.label,
  }));
  const selectedResearchSiteInput = dto.researchSites.find((site) => site.institutionId === controls.researchInstitutionId) ?? null;
  const researchKnowledgeOptions: NationsOptionView[] = selectedResearchSiteInput === null
    ? []
    : selectedResearchSiteInput.knowledge.map(optionView);
  const selectedResearchSite: NationsResearchSiteView | null = selectedResearchSiteInput === null
    ? null
    : {
      institutionId: selectedResearchSiteInput.institutionId,
      label: selectedResearchSiteInput.label,
      knowledge: researchKnowledgeOptions,
    };
  const selectedKnowledgeOption = researchKnowledgeOptions.find((option) => option.id === controls.researchKnowledgeId) ?? null;
  const selectedKnowledge = knowledge.find((row) => row.knowledgeId === controls.researchKnowledgeId) ?? null;
  const selectedKnowledgeDetail = selectedKnowledge === null
    ? null
    : `${selectedKnowledge.researchCostText}；${selectedKnowledge.prerequisiteText}`;
  const researchNoneReason = researchSiteOptions.length === 0
    ? (researchDto?.reason ?? '尚无运行中的学院')
    : null;
  const researchOptionsReason = researchNoneReason;
  const researchSubmitAction = optionActionView(
    selectedKnowledgeOption ?? undefined,
    'start_research',
    gateReason,
    researchNoneReason,
  );

  /* ---- War form ---- */
  const warDto = dtoAction('declare_war');
  const warTargets: NationsOptionView[] = dto.warTargets.map(optionView);
  const selectedWarTarget = warTargets.find((option) => option.id === controls.warTargetNationId) ?? null;
  const warNoneReason = warTargets.length === 0
    ? (warDto?.reason ?? '暂无可宣战国家')
    : null;
  const warOptionsReason = warNoneReason;
  const warSubmitAction = optionActionView(selectedWarTarget ?? undefined, 'declare_war', gateReason, warNoneReason);

  /* ---- Peace form ---- */
  const peaceDto = dtoAction('propose_peace');
  const peaceOptions: NationsPeaceOptionView[] = wars.map((war) => ({
    value: war.warId,
    label: war.label,
    enabled: war.peace.enabled,
    reason: war.peace.reason,
    reasonText: war.peace.reasonText,
  }));
  const selectedPeaceOption = peaceOptions.find((option) => option.value === controls.peaceWarId) ?? null;
  const selectedWar = wars.find((war) => war.warId === controls.peaceWarId) ?? null;
  const peaceNoneReason = peaceOptions.length === 0
    ? (peaceDto?.reason ?? '当前没有战争。')
    : null;
  const peaceOptionsReason = peaceNoneReason;
  const peaceSubmitAction = optionActionView(selectedPeaceOption ?? undefined, 'propose_peace', gateReason, peaceNoneReason);

  const listState = nations.length === 0
    && settlements.length === 0
    && institutions.length === 0
    && knowledge.length === 0
    && research.length === 0
    && wars.length === 0
    ? 'empty'
    : 'ready';

  return {
    hasSession: true,
    sessionError: null,
    scopeRejected: false,
    invalidDto: null,
    listState,
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    readOnly,
    nations,
    settlements,
    institutions,
    knowledge,
    research,
    wars,
    blueprints,
    warNote: WAR_NOT_COMBAT_NOTE,
    villageCostText: dto.villageCostText,
    villageForm: {
      values: controls,
      costText: dto.villageCostText,
      siteOptions: villageSiteOptions,
      selectedSite: selectedVillageSite === null
        ? null
        : { value: selectedVillageSite.settlementId, label: selectedVillageSite.label },
      provinceOptions: villageProvinceOptions,
      selectedProvince,
      governorOptions: villageGovernorOptions,
      optionsReason: villageOptionsReason,
      submitAction: villageSubmitAction,
    },
    institutionForm: {
      values: controls,
      siteOptions: institutionSiteOptions,
      selectedSite: selectedInstitutionSite,
      blueprintOptions: institutionBlueprintOptions,
      selectedBlueprintOption,
      blueprints,
      selectedBlueprint,
      optionsReason: institutionOptionsReason,
      submitAction: institutionSubmitAction,
    },
    researchForm: {
      values: controls,
      siteOptions: researchSiteOptions,
      selectedSite: selectedResearchSite,
      knowledgeOptions: researchKnowledgeOptions,
      selectedKnowledgeOption,
      selectedKnowledge,
      selectedKnowledgeDetail,
      optionsReason: researchOptionsReason,
      submitAction: researchSubmitAction,
    },
    warForm: {
      values: controls,
      targets: warTargets,
      selectedTarget: selectedWarTarget,
      warNote: WAR_NOT_COMBAT_NOTE,
      optionsReason: warOptionsReason,
      submitAction: warSubmitAction,
    },
    peaceForm: {
      values: controls,
      options: peaceOptions,
      selectedOption: selectedPeaceOption,
      selectedWar,
      optionsReason: peaceOptionsReason,
      submitAction: peaceSubmitAction,
    },
    operationRunning: snapshot.operation.status === 'running',
    writeGateReason: gateReason,
  };
}

function dialogIdOf(base: string, parts: readonly string[]): string {
  const key = parts
    .map((part) => part.replace(/[^A-Za-z0-9_-]+/gu, '_'))
    .join('-')
    .slice(0, 96);
  return `${base}-${key}`;
}

function failedBuild(errors: Readonly<Record<string, string>>): NationsRequestBuild {
  const reason = Object.values(errors)[0] ?? '表单内容无效。';
  return { ok: false, errors, reason };
}

export function buildFoundVillageRequest(view: NationsView): NationsRequestBuild {
  const form = view.villageForm;
  const values = form.values;
  const errors: Record<string, string> = {};

  const site = form.siteOptions.find((option) => option.value === values.villageSettlementId);
  if (site === undefined) errors.villageSettlementId = '请选择父定居点。';
  const province = form.provinceOptions.find((option) => option.id === values.villageProvinceId);
  if (province === undefined) errors.villageProvinceId = '请选择目标省份。';
  const governor = form.governorOptions.find((option) => option.value === values.villageGovernorId);
  if (governor === undefined) {
    if (province !== undefined && province.governors.length === 0) {
      errors.villageGovernorId = province.reasonText ?? province.reason ?? '没有合格的总督人选。';
    } else {
      errors.villageGovernorId = '请选择总督。';
    }
  }
  if (Object.keys(errors).length > 0 || site === undefined || province === undefined || governor === undefined) {
    return failedBuild(errors);
  }

  const intent: UiIntent = {
    kind: 'found_village',
    parentSettlementId: site.value,
    provinceId: province.id,
    governorCharacterId: governor.value,
  };
  return {
    ok: true,
    request: {
      id: dialogIdOf(NATIONS_VILLAGE_DIALOG_ID, [site.value, province.id, governor.value]),
      intent,
      title: `${uiIntentLabel('found_village')}：${site.label} → ${province.label}`,
      costText: `${form.costText}。父定居点：${site.label} · 目标省份：${province.label} · 总督：${governor.label}。确认后由引擎预检校验可用性。`,
      action: actionDtoOf(form.submitAction),
    },
  };
}

export function buildFoundInstitutionRequest(view: NationsView): NationsRequestBuild {
  const form = view.institutionForm;
  const values = form.values;
  const errors: Record<string, string> = {};

  const site = form.siteOptions.find((option) => option.value === values.institutionSettlementId);
  if (site === undefined) errors.institutionSettlementId = '请选择定居点。';
  const option = form.blueprintOptions.find((entry) => entry.id === values.institutionBlueprintId);
  if (option === undefined) errors.institutionBlueprintId = '请选择蓝图。';
  const blueprint = form.selectedBlueprint;
  if (option !== undefined && blueprint === null) errors.institutionBlueprintId = '请选择蓝图。';
  if (Object.keys(errors).length > 0 || site === undefined || option === undefined || blueprint === null) {
    return failedBuild(errors);
  }

  const intent: UiIntent = {
    kind: 'found_institution',
    settlementId: site.value,
    blueprintId: option.id,
  };
  return {
    ok: true,
    request: {
      id: dialogIdOf(NATIONS_INSTITUTION_DIALOG_ID, [site.value, option.id]),
      intent,
      title: `${uiIntentLabel('found_institution')}：${option.label}（${site.label}）`,
      costText: `${blueprint.costText}；${blueprint.upkeepText}；${blueprint.slotText}；${blueprint.requiredKnowledgeText}。确认后由引擎预检校验可用性。`,
      action: actionDtoOf(form.submitAction),
    },
  };
}

export function buildStartResearchRequest(view: NationsView): NationsRequestBuild {
  const form = view.researchForm;
  const values = form.values;
  const errors: Record<string, string> = {};

  const site = form.siteOptions.find((option) => option.value === values.researchInstitutionId);
  if (site === undefined) errors.researchInstitutionId = '请选择学院。';
  const option = form.knowledgeOptions.find((entry) => entry.id === values.researchKnowledgeId);
  if (option === undefined) errors.researchKnowledgeId = '请选择研究知识。';
  if (Object.keys(errors).length > 0 || site === undefined || option === undefined) {
    return failedBuild(errors);
  }

  const detail = form.selectedKnowledgeDetail ?? '不可研究；无前置知识';
  const intent: UiIntent = {
    kind: 'start_research',
    institutionId: site.value,
    knowledgeId: option.id,
  };
  return {
    ok: true,
    request: {
      id: dialogIdOf(NATIONS_RESEARCH_DIALOG_ID, [site.value, option.id]),
      intent,
      title: `${uiIntentLabel('start_research')}：${option.label}（${site.label}）`,
      costText: `${detail}。确认后由引擎预检校验学者与前置知识。`,
      action: actionDtoOf(form.submitAction),
    },
  };
}

export function buildDeclareWarRequest(view: NationsView): NationsRequestBuild {
  const form = view.warForm;
  const values = form.values;
  const target = form.targets.find((option) => option.id === values.warTargetNationId);
  if (target === undefined) {
    return failedBuild({ warTargetNationId: '请选择目标国家。' });
  }
  const intent: UiIntent = { kind: 'declare_war', targetNationId: target.id };
  return {
    ok: true,
    request: {
      id: dialogIdOf(NATIONS_WAR_DIALOG_ID, [target.id]),
      intent,
      title: `${uiIntentLabel('declare_war')}：${target.label}`,
      costText: WAR_DECLARE_COST_TEXT,
      action: actionDtoOf(form.submitAction),
    },
  };
}

export function buildProposePeaceRequest(view: NationsView): NationsRequestBuild {
  const form = view.peaceForm;
  const values = form.values;
  const option = form.options.find((entry) => entry.value === values.peaceWarId);
  if (option === undefined) {
    return failedBuild({ peaceWarId: '请选择要议和的战争。' });
  }
  const war = form.selectedWar;
  if (war === null) {
    return failedBuild({ peaceWarId: '找不到该战争，请重新读取后再试。' });
  }
  const intent: UiIntent = { kind: 'propose_peace', warId: option.value };
  return {
    ok: true,
    request: {
      id: dialogIdOf(NATIONS_PEACE_DIALOG_ID, [option.value]),
      intent,
      title: `${uiIntentLabel('propose_peace')}：${war.label}（${war.aggressorLabel} 对 ${war.defenderLabel}）`,
      costText: `对 ${war.label}（${war.aggressorLabel} 对 ${war.defenderLabel}）提出休战议和；能否议和及休战期由引擎预检决定。`,
      action: actionDtoOf(form.submitAction),
    },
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

interface ControlButtonProps {
  readonly id: string;
  readonly variant?: 'primary' | 'secondary' | 'quiet' | 'danger';
  readonly control: string;
  readonly action: NationsActionView;
  readonly label: string;
  readonly onClick: () => void;
}

/** Native button wrapper so M11 smoke control locators live on a real button element. */
function ControlButton(props: ControlButtonProps): ComponentChildren {
  const disabled = !props.action.enabled;
  const reason = props.action.reasonText;
  const reasonId = disabled ? `${props.id}-reason` : undefined;
  return (
    <span class="ui-button-field">
      <button
        id={props.id}
        type="button"
        class={`ui-button ui-button-${props.variant ?? 'primary'}`}
        data-m11-control={props.control}
        disabled={disabled}
        aria-describedby={reasonId}
        onClick={() => {
          if (!disabled) props.onClick();
        }}
      >
        {props.label}
      </button>
      {disabled && reason !== null ? (
        <span id={reasonId} class="ui-button-reason">
          {reason}
        </span>
      ) : null}
    </span>
  );
}

interface NationsFormErrors {
  readonly village: Readonly<Record<string, string>>;
  readonly institution: Readonly<Record<string, string>>;
  readonly research: Readonly<Record<string, string>>;
  readonly war: Readonly<Record<string, string>>;
  readonly peace: Readonly<Record<string, string>>;
}

const EMPTY_ERRORS: NationsFormErrors = { village: {}, institution: {}, research: {}, war: {}, peace: {} };

export default function NationsPage({ snapshot, actions }: PageProps): ComponentChildren {
  const [controls, setControls] = useState<NationsControls>(() => defaultNationsControls());
  const [errors, setErrors] = useState<NationsFormErrors>(EMPTY_ERRORS);
  const [readState, setReadState] = useState<NationsReadState>(() => initialNationsReadState());
  const [retryTick, setRetryTick] = useState(0);
  const [dialog, setDialog] = useState<NationsConfirmRequest | null>(null);
  const requestSeq = useRef(0);

  const session = snapshot.session;
  const query = nationsQuery(snapshot);
  const currentQueryKey = query === null ? null : nationsQueryKey(snapshot, query);
  const revision = session.kind === 'none' ? 0 : session.revision;

  useEffect(() => {
    if (query === null || currentQueryKey === null) return;
    const requestId = ++requestSeq.current;
    setReadState((current) => beginNationsRead(current, { queryKey: currentQueryKey, requestId }));
    let active = true;
    void actions.readDomain(query).then((result) => {
      if (!active) return;
      setReadState((current) => acceptNationsRead(current, { requestId, queryKey: currentQueryKey, result }));
    });
    return () => {
      active = false;
    };
  }, [currentQueryKey, revision, actions, retryTick]);

  const sameQuery = currentQueryKey !== null && readState.queryKey === currentQueryKey;
  const dtoForView = sameQuery ? readState.dto : null;
  const view = nationsView(snapshot, dtoForView, controls);
  const loading = currentQueryKey !== null && (!sameQuery || (readState.phase === 'loading' && dtoForView === null));
  const refreshing = sameQuery && readState.phase === 'loading' && dtoForView !== null;
  const readError = sameQuery ? readState.error : null;
  const stale = sameQuery && readState.stale && dtoForView !== null;

  const retry = (): void => {
    setRetryTick((tick) => tick + 1);
  };
  const updateControls = (next: NationsControls, form: keyof NationsFormErrors): void => {
    setControls(next);
    setErrors((current) => ({ ...current, [form]: {} }));
  };
  const openRequest = (form: keyof NationsFormErrors, build: NationsRequestBuild): void => {
    if (!build.ok) {
      setErrors((current) => ({ ...current, [form]: build.errors }));
      return;
    }
    setErrors((current) => ({ ...current, [form]: {} }));
    setDialog(build.request);
  };

  const villageSiteIds = view.villageForm.siteOptions.map((option) => option.value);
  const villageProvinceIds = view.villageForm.provinceOptions.map((option) => option.id);
  const villageGovernorIds = view.villageForm.governorOptions.map((option) => option.value);
  const institutionSiteIds = view.institutionForm.siteOptions.map((option) => option.value);
  const institutionBlueprintIds = view.institutionForm.blueprintOptions.map((option) => option.id);
  const researchSiteIds = view.researchForm.siteOptions.map((option) => option.value);
  const researchKnowledgeIds = view.researchForm.knowledgeOptions.map((option) => option.id);
  const warTargetIds = view.warForm.targets.map((option) => option.id);
  const peaceWarIds = view.peaceForm.options.map((option) => option.value);

  return (
    <div class="ui-nations-page">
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
        <Card title={`天下（${view.readOnly.title}）`} class="ui-nations-readonly">
          <p role="note">{view.readOnly.reason}</p>
        </Card>
      ) : null}

      {view.scopeRejected || view.invalidDto !== null ? (
        <ErrorPanel
          title="天下资料无法显示"
          message={view.scopeRejected ? '天下数据与当前世界不一致，已拒绝显示。' : (view.invalidDto ?? '天下参数无效。')}
          dataStatus="未改动任何数据。"
          nextStep="请重试读取；若仍不一致，请重新打开存档。"
          code={view.scopeRejected ? 'NATIONS_SCOPE_MISMATCH' : 'NATIONS_INVALID_DTO'}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {readError !== null ? (
        <ErrorPanel
          title="读取天下资料失败"
          message={readError.message}
          dataStatus={dataStatusText(readError.dataStatus)}
          nextStep={readError.nextStep}
          code={readError.code}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {stale ? (
        <p class="ui-nations-stale" role="status">
          以下为上一次成功读取的天下资料，不是最新结果。
        </p>
      ) : null}

      {loading ? <ReadSkeleton label="正在读取天下资料…" /> : null}
      {refreshing ? (
        <p class="ui-nations-refreshing" role="status" aria-live="polite">
          正在刷新天下资料…
        </p>
      ) : null}

      {view.listState === 'empty' ? <Empty title={view.emptyTitle} description={view.emptyDescription} /> : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="国家" class="ui-nations-countries">
          {view.nations.length === 0 ? (
            <p class="ui-nations-none" role="status">当前没有国家。</p>
          ) : (
            <ul class="ui-nations-list">
              {view.nations.map((nation) => (
                <li key={nation.nationId} class="ui-card ui-nations-row">
                  <p class="ui-nations-row-title">{nation.label}</p>
                  <p class="ui-nations-row-meta">{`${nation.rulerText} · ${nation.legitimacyText} · ${nation.warText}`}</p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="聚落" class="ui-nations-settlements">
          {view.settlements.length === 0 ? (
            <p class="ui-nations-none" role="status">当前没有聚落。</p>
          ) : (
            <ul class="ui-nations-list">
              {view.settlements.map((settlement) => (
                <li key={settlement.settlementId} class="ui-card ui-nations-row">
                  <p class="ui-nations-row-title">{`${settlement.label}（${settlement.kindLabel}）`}</p>
                  <p class="ui-nations-row-meta">
                    {`${settlement.provinceLabel} · ${settlement.populationText} · ${settlement.nationText} · 首长：${settlement.authorityText} · ${settlement.institutionCountText}`}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="机构与蓝图" class="ui-nations-institutions">
          {view.institutions.length === 0 ? (
            <p class="ui-nations-none" role="status">当前没有机构。</p>
          ) : (
            <ul class="ui-nations-list">
              {view.institutions.map((institution) => (
                <li key={institution.institutionId} class="ui-card ui-nations-row">
                  <p class="ui-nations-row-title">{`${institution.label} · ${institution.blueprintLabel}（${institution.statusLabel}）`}</p>
                  <p class="ui-nations-row-meta">{`${institution.settlementLabel} · ${institution.lapseText}`}</p>
                  <p class="ui-nations-row-meta">
                    {`角色：${institution.roles.length === 0 ? '无' : institution.roles.map((role) => `${role.slotLabel}：${role.holderLabel ?? '空缺'}`).join('、')}`}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {view.blueprints.length > 0 ? (
            <ul class="ui-nations-blueprints">
              {view.blueprints.map((blueprint) => (
                <li key={blueprint.blueprintId} class="ui-nations-blueprint">
                  <p class="ui-nations-row-title">{blueprint.label}</p>
                  <p class="ui-nations-row-meta">
                    {`${blueprint.costText} · ${blueprint.upkeepText} · ${blueprint.slotText} · ${blueprint.requiredKnowledgeText}`}
                  </p>
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="知识、研究与战争" class="ui-nations-research">
          {view.knowledge.length === 0 ? (
            <p class="ui-nations-none" role="status">当前没有知识记录。</p>
          ) : (
            <ul class="ui-nations-list">
              {view.knowledge.map((entry) => (
                <li key={entry.knowledgeId} class="ui-card ui-nations-row">
                  <p class="ui-nations-row-title">{`${entry.label}（${entry.statusLabel}）`}</p>
                  <p class="ui-nations-row-meta">
                    {`${entry.carrierText} · ${entry.archivedText} · ${entry.researchCostText} · ${entry.prerequisiteText}`}
                  </p>
                </li>
              ))}
            </ul>
          )}
          {view.research.length === 0 ? (
            <p class="ui-nations-none" role="status">当前没有研究项目。</p>
          ) : (
            <ul class="ui-nations-list">
              {view.research.map((project) => (
                <li key={project.projectId} class="ui-card ui-nations-row">
                  <p class="ui-nations-row-title">{`${project.label}：${project.institutionLabel} → ${project.knowledgeLabel}`}</p>
                  <p class="ui-nations-row-meta">
                    {`${project.progressText} · ${project.materialsText} · ${project.stalledText}`}
                  </p>
                </li>
              ))}
            </ul>
          )}
          <p class="ui-nations-war-note" role="note">{view.warNote}</p>
          {view.wars.length === 0 ? (
            <p class="ui-nations-none" role="status">当前没有战争。</p>
          ) : (
            <ul class="ui-nations-list">
              {view.wars.map((war) => (
                <li key={war.warId} class="ui-card ui-nations-row">
                  <p class="ui-nations-row-title">{`${war.label}：${war.sidesText}`}</p>
                  <p class="ui-nations-row-meta">
                    {`${war.durationText} · ${war.scoreText} · ${war.totalsText}${war.truceText === null ? '' : ` · ${war.truceText}`}`}
                  </p>
                  <p class="ui-nations-row-meta">
                    {war.peace.enabled ? '可以提出议和。' : (war.peace.reasonText ?? '当前无法议和。')}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="建立村庄" class="ui-nations-village-form">
          <p class="ui-nations-cost">{view.villageForm.costText}</p>
          <div class="ui-field">
            <label class="ui-field-label" for="nations-village-site">父定居点</label>
            <select
              id="nations-village-site"
              class="ui-field-input"
              value={view.villageForm.values.villageSettlementId}
              onChange={(event) => {
                updateControls(selectNationsVillageSite(controls, event.currentTarget.value, villageSiteIds), 'village');
              }}
            >
              <option value="">请选择父定居点</option>
              {view.villageForm.siteOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
            {errors.village.villageSettlementId !== undefined ? (
              <p class="ui-field-error" role="alert">{errors.village.villageSettlementId}</p>
            ) : null}
          </div>
          <div class="ui-field">
            <label class="ui-field-label" for="nations-village-province">目标省份（相邻）</label>
            <select
              id="nations-village-province"
              class="ui-field-input"
              value={view.villageForm.values.villageProvinceId}
              onChange={(event) => {
                updateControls(selectNationsVillageProvince(controls, event.currentTarget.value, villageProvinceIds), 'village');
              }}
            >
              <option value="">请选择目标省份</option>
              {view.villageForm.provinceOptions.map((option) => (
                <option key={option.id} value={option.id}>{option.label}</option>
              ))}
            </select>
            {view.villageForm.selectedProvince !== null && view.villageForm.selectedProvince.reasonText !== null ? (
              <p class="ui-field-hint" role="status">{view.villageForm.selectedProvince.reasonText}</p>
            ) : null}
            {errors.village.villageProvinceId !== undefined ? (
              <p class="ui-field-error" role="alert">{errors.village.villageProvinceId}</p>
            ) : null}
          </div>
          <div class="ui-field">
            <label class="ui-field-label" for="nations-village-governor">总督（该省合格人选）</label>
            <select
              id="nations-village-governor"
              class="ui-field-input"
              value={view.villageForm.values.villageGovernorId}
              onChange={(event) => {
                updateControls(selectNationsVillageGovernor(controls, event.currentTarget.value, villageGovernorIds), 'village');
              }}
            >
              <option value="">请选择总督</option>
              {view.villageForm.governorOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
            {errors.village.villageGovernorId !== undefined ? (
              <p class="ui-field-error" role="alert">{errors.village.villageGovernorId}</p>
            ) : null}
          </div>
          {view.villageForm.optionsReason !== null ? (
            <p class="ui-nations-options-reason" role="status">{view.villageForm.optionsReason}</p>
          ) : null}
          <ControlButton
            id="nations-village-submit"
            control={NATIONS_VILLAGE_CONTROL}
            action={view.villageForm.submitAction}
            label="建立村庄"
            onClick={() => openRequest('village', buildFoundVillageRequest(view))}
          />
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="建立机构" class="ui-nations-institution-form">
          <div class="ui-field">
            <label class="ui-field-label" for="nations-institution-site">定居点</label>
            <select
              id="nations-institution-site"
              class="ui-field-input"
              value={view.institutionForm.values.institutionSettlementId}
              onChange={(event) => {
                updateControls(selectNationsInstitutionSite(controls, event.currentTarget.value, institutionSiteIds), 'institution');
              }}
            >
              <option value="">请选择定居点</option>
              {view.institutionForm.siteOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
            {errors.institution.institutionSettlementId !== undefined ? (
              <p class="ui-field-error" role="alert">{errors.institution.institutionSettlementId}</p>
            ) : null}
          </div>
          <div class="ui-field">
            <label class="ui-field-label" for="nations-institution-blueprint">蓝图</label>
            <select
              id="nations-institution-blueprint"
              class="ui-field-input"
              value={view.institutionForm.values.institutionBlueprintId}
              onChange={(event) => {
                updateControls(selectNationsInstitutionBlueprint(controls, event.currentTarget.value, institutionBlueprintIds), 'institution');
              }}
            >
              <option value="">请选择蓝图</option>
              {view.institutionForm.blueprintOptions.map((option) => (
                <option key={option.id} value={option.id}>{option.label}</option>
              ))}
            </select>
            {view.institutionForm.selectedBlueprintOption !== null && view.institutionForm.selectedBlueprintOption.reasonText !== null ? (
              <p class="ui-field-hint" role="status">{view.institutionForm.selectedBlueprintOption.reasonText}</p>
            ) : null}
            {errors.institution.institutionBlueprintId !== undefined ? (
              <p class="ui-field-error" role="alert">{errors.institution.institutionBlueprintId}</p>
            ) : null}
          </div>
          {view.institutionForm.selectedBlueprint !== null ? (
            <p class="ui-nations-blueprint-detail" role="note">
              {`${view.institutionForm.selectedBlueprint.costText} · ${view.institutionForm.selectedBlueprint.upkeepText} · ${view.institutionForm.selectedBlueprint.slotText} · ${view.institutionForm.selectedBlueprint.requiredKnowledgeText}`}
            </p>
          ) : null}
          {view.institutionForm.optionsReason !== null ? (
            <p class="ui-nations-options-reason" role="status">{view.institutionForm.optionsReason}</p>
          ) : null}
          <ControlButton
            id="nations-institution-submit"
            control={NATIONS_INSTITUTION_CONTROL}
            action={view.institutionForm.submitAction}
            label="建立机构"
            onClick={() => openRequest('institution', buildFoundInstitutionRequest(view))}
          />
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="开始研究" class="ui-nations-research-form">
          <div class="ui-field">
            <label class="ui-field-label" for="nations-research-site">学院</label>
            <select
              id="nations-research-site"
              class="ui-field-input"
              value={view.researchForm.values.researchInstitutionId}
              onChange={(event) => {
                updateControls(selectNationsResearchSite(controls, event.currentTarget.value, researchSiteIds), 'research');
              }}
            >
              <option value="">请选择学院</option>
              {view.researchForm.siteOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
            {errors.research.researchInstitutionId !== undefined ? (
              <p class="ui-field-error" role="alert">{errors.research.researchInstitutionId}</p>
            ) : null}
          </div>
          <div class="ui-field">
            <label class="ui-field-label" for="nations-research-knowledge">研究知识</label>
            <select
              id="nations-research-knowledge"
              class="ui-field-input"
              value={view.researchForm.values.researchKnowledgeId}
              onChange={(event) => {
                updateControls(selectNationsResearchKnowledge(controls, event.currentTarget.value, researchKnowledgeIds), 'research');
              }}
            >
              <option value="">请选择研究知识</option>
              {view.researchForm.knowledgeOptions.map((option) => (
                <option key={option.id} value={option.id}>{option.label}</option>
              ))}
            </select>
            {view.researchForm.selectedKnowledgeOption !== null && view.researchForm.selectedKnowledgeOption.reasonText !== null ? (
              <p class="ui-field-hint" role="status">{view.researchForm.selectedKnowledgeOption.reasonText}</p>
            ) : null}
            {errors.research.researchKnowledgeId !== undefined ? (
              <p class="ui-field-error" role="alert">{errors.research.researchKnowledgeId}</p>
            ) : null}
          </div>
          {view.researchForm.selectedKnowledgeDetail !== null ? (
            <p class="ui-nations-research-detail" role="note">{view.researchForm.selectedKnowledgeDetail}</p>
          ) : null}
          {view.researchForm.optionsReason !== null ? (
            <p class="ui-nations-options-reason" role="status">{view.researchForm.optionsReason}</p>
          ) : null}
          <ControlButton
            id="nations-research-submit"
            control={NATIONS_RESEARCH_CONTROL}
            action={view.researchForm.submitAction}
            label="开始研究"
            onClick={() => openRequest('research', buildStartResearchRequest(view))}
          />
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="宣战" class="ui-nations-war-form">
          <p class="ui-nations-war-note" role="note">{view.warForm.warNote}</p>
          <div class="ui-field">
            <label class="ui-field-label" for="nations-war-target">目标国家</label>
            <select
              id="nations-war-target"
              class="ui-field-input"
              value={view.warForm.values.warTargetNationId}
              onChange={(event) => {
                updateControls(selectNationsWarTarget(controls, event.currentTarget.value, warTargetIds), 'war');
              }}
            >
              <option value="">请选择目标国家</option>
              {view.warForm.targets.map((option) => (
                <option key={option.id} value={option.id}>{option.label}</option>
              ))}
            </select>
            {view.warForm.selectedTarget !== null && view.warForm.selectedTarget.reasonText !== null ? (
              <p class="ui-field-hint" role="status">{view.warForm.selectedTarget.reasonText}</p>
            ) : null}
            {errors.war.warTargetNationId !== undefined ? (
              <p class="ui-field-error" role="alert">{errors.war.warTargetNationId}</p>
            ) : null}
          </div>
          {view.warForm.optionsReason !== null ? (
            <p class="ui-nations-options-reason" role="status">{view.warForm.optionsReason}</p>
          ) : null}
          <ControlButton
            id="nations-war-submit"
            control={NATIONS_WAR_CONTROL}
            action={view.warForm.submitAction}
            label="宣战"
            onClick={() => openRequest('war', buildDeclareWarRequest(view))}
          />
        </Card>
      ) : null}

      {view.hasSession && view.listState !== 'none' ? (
        <Card title="议和" class="ui-nations-peace-form">
          <div class="ui-field">
            <label class="ui-field-label" for="nations-peace-war">要议和的战争</label>
            <select
              id="nations-peace-war"
              class="ui-field-input"
              value={view.peaceForm.values.peaceWarId}
              onChange={(event) => {
                updateControls(selectNationsPeaceWar(controls, event.currentTarget.value, peaceWarIds), 'peace');
              }}
            >
              <option value="">请选择要议和的战争</option>
              {view.peaceForm.options.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
            {view.peaceForm.selectedOption !== null && view.peaceForm.selectedOption.reasonText !== null ? (
              <p class="ui-field-hint" role="status">{view.peaceForm.selectedOption.reasonText}</p>
            ) : null}
            {errors.peace.peaceWarId !== undefined ? (
              <p class="ui-field-error" role="alert">{errors.peace.peaceWarId}</p>
            ) : null}
          </div>
          {view.peaceForm.selectedWar !== null ? (
            <p class="ui-nations-peace-detail" role="note">
              {`${view.peaceForm.selectedWar.sidesText} · ${view.peaceForm.selectedWar.durationText} · ${view.peaceForm.selectedWar.scoreText}`}
            </p>
          ) : null}
          {view.peaceForm.optionsReason !== null ? (
            <p class="ui-nations-options-reason" role="status">{view.peaceForm.optionsReason}</p>
          ) : null}
          <ControlButton
            id="nations-peace-submit"
            control={NATIONS_PEACE_CONTROL}
            action={view.peaceForm.submitAction}
            label="议和"
            onClick={() => openRequest('peace', buildProposePeaceRequest(view))}
          />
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
