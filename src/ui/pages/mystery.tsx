/**
 * M11 mystery page (秘境六类资料与七种操作) — design §6, §5.5, §5.6, B14/B15.
 *
 * Pure view-model plus a thin preact wrapper over the M9 `mystery` domain DTO.
 * Six data categories (ruins, artifacts, creatures, pacts, realms,
 * breakthroughs) come only from the DTO. The seven operations read
 * availability from DTO `actions`; list-level absence is explained, never
 * recomputed. Offer-pact settlement options come from the shared read-only
 * `nations` DTO and transfer-artifact recipients from `actions.readPeople`
 * (`aliveOnly`); no other domain UI data is inferred.
 *
 * Every write goes through the shared `IntentDialog`: opening preflights the
 * intent first, shows cost/reason/odds, and only confirms while the preflight
 * revision still matches the session revision. The three odds-bearing intents
 * (explore ruin, confront creature, enter realm) are refused when the engine
 * cannot return same-source odds (`ODDS_UNAVAILABLE`), never locally
 * estimated. M6 worlds stay read-only with a separately confirmed new-world
 * guide; the page never silently switches worlds. The sealed artifact in a
 * ruin is explained as currently unobtainable and never shown as a guaranteed
 * loot result.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import { uiIntentLabel } from '../adapters/labels';
import type { DataStatus, PortResult } from '../adapters/port';
import type {
  DomainActionDto,
  DomainQuery,
  MysteryDomainDto,
  NationsDomainDto,
} from '../domains';
import type {
  CreatureApproach,
  PactKind,
  PatronKind,
  RuinApproach,
  UiIntent,
} from '../intents';
import type {
  IntentOutcome,
  OperationState,
  PageProps,
  PreflightOdds,
  PreflightResult,
  SessionScope,
  UiSnapshot,
} from '../model';
import { Button } from '../parts/button';
import { Card } from '../parts/card';
import { Dialog } from '../parts/dialog';
import { Empty } from '../parts/empty';
import { ErrorPanel } from '../parts/error-panel';
import { IntentDialog } from '../parts/intent-dialog';
import './mystery.css';

export const MYSTERY_EXPLORE_RUIN_DIALOG_ID = 'mystery-explore-ruin-dialog';
export const MYSTERY_CONFRONT_CREATURE_DIALOG_ID = 'mystery-confront-creature-dialog';
export const MYSTERY_OFFER_PACT_DIALOG_ID = 'mystery-offer-pact-dialog';
export const MYSTERY_BREAK_PACT_DIALOG_ID = 'mystery-break-pact-dialog';
export const MYSTERY_TRANSFER_ARTIFACT_DIALOG_ID = 'mystery-transfer-artifact-dialog';
export const MYSTERY_ENTER_REALM_DIALOG_ID = 'mystery-enter-realm-dialog';
export const MYSTERY_LEAVE_REALM_DIALOG_ID = 'mystery-leave-realm-dialog';

/** Stable browser-smoke control locators from the M11 action ledger. */
export const MYSTERY_CONTROLS = Object.freeze({
  exploreRuin: 'mystery.ruin.explore-confirm',
  confrontCreature: 'mystery.creature.confront-confirm',
  offerPact: 'mystery.pact.offer-confirm',
  breakPact: 'mystery.pact.break-confirm',
  transferArtifact: 'mystery.artifact.transfer-confirm',
  enterRealm: 'mystery.realm.enter-confirm',
  leaveRealm: 'mystery.realm.leave-confirm',
} as const);

export const LOCAL_TRAVEL_HINT =
  '人物须在当地：探索遗迹、对抗异兽、缔结或解除契约、进入灵域都要求受控角色位于目标所在省份。'
  + '「标准与传承」世界不能旅行，请在起点月选择位于当地的人物。';
export const START_MONTH_HINT =
  '起点月选当地人物：新世界第 0 个月（起点月）可在「传承」页选择起点人物；'
  + '若受控角色不在目标省份，请另开世界并在起点月选择当地人物。';
export const SEALED_ARTIFACT_NOTE =
  '遗迹封存的文物目前无法取得：探索遗迹不会掉落它，本页也不会把它显示为可获得的结果。';

const EMPTY_TITLE = '暂无秘境资料';
const EMPTY_DESCRIPTION = '当前「标准与传承」世界还没有遗迹、器物、异兽、契约、灵域或突破记录；可推进月份或另开世界后再查看。';
const NO_PROJECTION_REASON = '尚未读取秘境资料。';
const NO_SESSION_MESSAGE = '尚未打开世界，无法读取秘境资料。';
const NO_SESSION_NEXT = '请先创建、继续或导入一个世界。';
const NO_SESSION_DATA_STATUS = '未改动任何数据。';
const ANCHOR_NEW_WORLD_HASH = '#/new';

const READ_ONLY_M6_VIEW: MysteryReadOnlyView = Object.freeze({
  title: '仅限「标准与传承」',
  reason: '当前是「生涯与天下」世界：秘境六类资料与七种操作只在「标准与传承」世界可用；本页不会静默切换世界，请另开「标准与传承」世界。',
  openLabel: '另开「标准与传承」世界',
  confirmTitle: '另开「标准与传承」世界？',
  confirmDescription: '将前往新游戏页创建「标准与传承」世界；当前「生涯与天下」会话保留在存档列表中，不会被删除或改写，也不会自动切换引擎。',
  confirmLabel: '前往新游戏',
  targetHash: ANCHOR_NEW_WORLD_HASH,
});

const PACT_KIND_ORDER: readonly PactKind[] = ['beast_bond', 'spirit_covenant', 'guardian_ward', 'forbidden_bargain'];
const PACT_KIND_LABELS: Readonly<Record<PactKind, string>> = Object.freeze({
  beast_bond: '兽契',
  spirit_covenant: '灵约',
  guardian_ward: '守护结界',
  forbidden_bargain: '禁忌交易',
});

const PATRON_KIND_ORDER: readonly PatronKind[] = ['creature', 'ruin', 'realm'];
const PATRON_KIND_LABELS: Readonly<Record<PatronKind, string>> = Object.freeze({
  creature: '生物',
  ruin: '遗迹',
  realm: '灵界',
});

const RUIN_APPROACH_ORDER: readonly RuinApproach[] = ['cautious', 'bold'];
const RUIN_APPROACH_LABELS: Readonly<Record<RuinApproach, string>> = Object.freeze({
  cautious: '谨慎',
  bold: '大胆',
});

const CREATURE_APPROACH_ORDER: readonly CreatureApproach[] = ['drive_off', 'slay'];
const CREATURE_APPROACH_LABELS: Readonly<Record<CreatureApproach, string>> = Object.freeze({
  drive_off: '驱退',
  slay: '击杀',
});

/* ------------------------------------------------------------------------- */
/* Pure view-model types                                                     */
/* ------------------------------------------------------------------------- */

export interface MysteryOptionView {
  readonly value: string;
  readonly label: string;
}

export interface MysterySupportInput {
  readonly settlements: readonly MysteryOptionView[];
  readonly recipients: readonly MysteryOptionView[];
  readonly settlementsNote?: string | null;
  readonly recipientsNote?: string | null;
}

export interface MysteryControls {
  readonly ruinId: string;
  readonly ruinApproach: RuinApproach;
  readonly creatureId: string;
  readonly creatureApproach: CreatureApproach;
  readonly pactKind: PactKind;
  readonly patronKind: PatronKind;
  readonly patronId: string;
  readonly settlementId: string;
  readonly breakPactId: string;
  readonly transferArtifactId: string;
  readonly recipientCharacterId: string;
  readonly enterRealmId: string;
  readonly leaveRealmId: string;
}

export interface MysteryActionView {
  readonly kind: string;
  readonly enabled: boolean;
  readonly reason: string | null;
  readonly reasonText: string | null;
}

export interface MysteryActionsView {
  readonly exploreRuin: MysteryActionView;
  readonly confrontCreature: MysteryActionView;
  readonly offerPact: MysteryActionView;
  readonly breakPact: MysteryActionView;
  readonly transferArtifact: MysteryActionView;
  readonly enterRealm: MysteryActionView;
  readonly leaveRealm: MysteryActionView;
}

export interface MysterySessionErrorView {
  readonly code: string;
  readonly message: string;
  readonly dataStatusText: string;
  readonly nextStep: string;
}

export interface MysteryReadErrorView {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly message: string;
  readonly nextStep: string;
}

export interface MysteryReadState {
  readonly requestId: number;
  readonly queryKey: string;
  readonly acceptedRequestId: number;
  readonly phase: 'idle' | 'loading' | 'ready' | 'error';
  readonly dto: MysteryDomainDto | null;
  readonly error: MysteryReadErrorView | null;
  readonly stale: boolean;
}

export interface MysteryReadBegin {
  readonly queryKey: string;
  readonly requestId: number;
}

export interface MysteryReadOutcome {
  readonly requestId: number;
  readonly queryKey: string;
  readonly result: PortResult<MysteryDomainDto>;
}

export interface MysteryReadOnlyView {
  readonly title: string;
  readonly reason: string;
  readonly openLabel: string;
  readonly confirmTitle: string;
  readonly confirmDescription: string;
  readonly confirmLabel: string;
  readonly targetHash: string;
}

export interface MysteryRuinView {
  readonly ruinId: string;
  readonly label: string;
  readonly provinceText: string;
  readonly statusLabel: string;
  readonly wardText: string;
  readonly explorationsText: string;
  readonly erosionText: string;
  readonly sealedArtifactText: string | null;
  readonly remainingRelicText: string;
  readonly boundRealmText: string;
}

export interface MysteryArtifactView {
  readonly artifactId: string;
  readonly label: string;
  readonly statusLabel: string;
  readonly holderText: string;
  readonly bandText: string;
  readonly capabilityText: string;
  readonly provenanceText: string;
}

export interface MysteryCreatureView {
  readonly creatureId: string;
  readonly label: string;
  readonly provinceText: string;
  readonly statusLabel: string;
  readonly mightText: string;
  readonly cooldownText: string;
}

export interface MysteryPactView {
  readonly pactId: string;
  readonly label: string;
  readonly pactKindLabel: string;
  readonly patronText: string;
  readonly partnerLabel: string;
  readonly partnerText: string;
  readonly settlementText: string;
  readonly titheText: string;
  readonly termText: string;
  readonly breachText: string;
  readonly triggerText: string;
}

export interface MysteryRealmView {
  readonly realmId: string;
  readonly label: string;
  readonly statusLabel: string;
  readonly gateText: string;
  readonly visitorText: string;
  readonly stayText: string;
  readonly trapText: string;
  readonly trialText: string;
  readonly hiddenRelicText: string;
}

export interface MysteryBreakthroughView {
  readonly breakthroughId: string;
  readonly pathLine: string;
  readonly achievedText: string;
  readonly statusLabel: string;
  readonly endedText: string | null;
  readonly bonusText: string;
}

export interface MysteryApproachOptionView {
  readonly value: string;
  readonly label: string;
  readonly checked: boolean;
}

export interface MysteryPactKindOptionView {
  readonly value: PactKind;
  readonly label: string;
}

export interface MysteryView {
  readonly hasSession: boolean;
  readonly sessionError: MysterySessionErrorView | null;
  readonly scopeRejected: boolean;
  readonly invalidDto: string | null;
  readonly listState: 'none' | 'empty' | 'ready';
  readonly emptyTitle: string;
  readonly emptyDescription: string;
  readonly readOnly: MysteryReadOnlyView | null;
  readonly revision: number | null;
  readonly controlledCharacterId: string | null;
  readonly controlledName: string | null;
  readonly localTravelHint: string;
  readonly startMonthHint: string;
  readonly sealedArtifactNote: string;
  readonly awakeningLimitText: string;
  readonly ruins: readonly MysteryRuinView[];
  readonly artifacts: readonly MysteryArtifactView[];
  readonly creatures: readonly MysteryCreatureView[];
  readonly pacts: readonly MysteryPactView[];
  readonly realms: readonly MysteryRealmView[];
  readonly breakthroughs: readonly MysteryBreakthroughView[];
  readonly actions: MysteryActionsView;
  readonly ruinOptions: readonly MysteryOptionView[];
  readonly selectedRuinId: string;
  readonly ruinApproach: RuinApproach;
  readonly ruinApproachOptions: readonly MysteryApproachOptionView[];
  readonly creatureOptions: readonly MysteryOptionView[];
  readonly selectedCreatureId: string;
  readonly creatureApproach: CreatureApproach;
  readonly creatureApproachOptions: readonly MysteryApproachOptionView[];
  readonly pactKindOptions: readonly MysteryPactKindOptionView[];
  readonly pactKind: PactKind;
  readonly patronKindOptions: readonly MysteryApproachOptionView[];
  readonly patronKind: PatronKind;
  readonly patronOptions: readonly MysteryOptionView[];
  readonly selectedPatronId: string;
  readonly settlementOptions: readonly MysteryOptionView[];
  readonly selectedSettlementId: string;
  readonly settlementsNote: string | null;
  readonly pactOptions: readonly MysteryOptionView[];
  readonly selectedPactId: string;
  readonly artifactOptions: readonly MysteryOptionView[];
  readonly selectedArtifactId: string;
  readonly recipientOptions: readonly MysteryOptionView[];
  readonly selectedRecipientId: string;
  readonly recipientsNote: string | null;
  readonly realmOptions: readonly MysteryOptionView[];
  readonly selectedRealmId: string;
  readonly leaveRealmOptions: readonly MysteryOptionView[];
  readonly selectedLeaveRealmId: string;
  readonly operationRunning: boolean;
  readonly writeGateReason: string | null;
}

export interface MysteryConfirmRequest {
  readonly id: string;
  readonly intent: UiIntent;
  readonly title: string;
  readonly costText: string;
  readonly action: DomainActionDto;
}

export type MysteryRequestBuild =
  | { readonly ok: true; readonly request: MysteryConfirmRequest }
  | { readonly ok: false; readonly errors: Readonly<Record<string, string>>; readonly reason: string };

export interface MysteryResultEventView {
  readonly eventId: string;
  readonly type: string;
  readonly month: number;
  readonly title: string;
  readonly detail: string;
}

export interface MysteryResultView {
  readonly kind: string;
  readonly title: string;
  readonly summaryText: string;
  readonly events: readonly MysteryResultEventView[];
}

/* ------------------------------------------------------------------------- */
/* Defaults, query and read-state machine                                    */
/* ------------------------------------------------------------------------- */

export function defaultMysteryControls(): MysteryControls {
  return {
    ruinId: '',
    ruinApproach: 'cautious',
    creatureId: '',
    creatureApproach: 'drive_off',
    pactKind: 'beast_bond',
    patronKind: 'creature',
    patronId: '',
    settlementId: '',
    breakPactId: '',
    transferArtifactId: '',
    recipientCharacterId: '',
    enterRealmId: '',
    leaveRealmId: '',
  };
}

export function initialMysteryReadState(): MysteryReadState {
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

export function beginMysteryRead(state: MysteryReadState, input: MysteryReadBegin): MysteryReadState {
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

export function acceptMysteryRead(state: MysteryReadState, outcome: MysteryReadOutcome): MysteryReadState {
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

/** Mystery data is M9-only; M6 sessions never request it (read-only guide instead). */
export function mysteryQuery(snapshot: UiSnapshot): DomainQuery<'mystery'> | null {
  if (snapshot.session.kind !== 'm9') return null;
  return { kind: 'mystery' };
}

export function mysteryQueryKey(snapshot: UiSnapshot, _query: DomainQuery<'mystery'>): string | null {
  const session = snapshot.session;
  if (session.kind !== 'm9') return null;
  const scope: SessionScope = session.scope;
  return JSON.stringify([
    'mystery',
    session.kind,
    session.epoch,
    scope.engine,
    scope.worldId,
    scope.branchId,
  ]);
}

/** Same-source odds required per odds-bearing M9 intent (design §5.5). */
export function requiredMysteryOddsKind(kind: UiIntent['kind']): 'chance' | 'outcomes' | null {
  if (kind === 'explore_ruin' || kind === 'enter_realm') return 'outcomes';
  if (kind === 'confront_creature') return 'chance';
  return null;
}

/**
 * Fails closed when an odds-bearing intent returns without the same-source
 * odds shape the design fixes for it. The page never estimates odds locally.
 */
export function enforceMysteryOdds(
  intent: UiIntent,
  result: PortResult<PreflightResult>,
): PortResult<PreflightResult> {
  const required = requiredMysteryOddsKind(intent.kind);
  if (required === null || !result.ok) return result;
  // A rejected preflight explains itself; odds are only needed before a confirm.
  if (!result.value.allowed) return result;
  const odds: PreflightOdds = result.value.odds;
  const valid = required === 'chance'
    ? odds.kind === 'chance'
    : odds.kind === 'outcomes' && odds.outcomes.length > 0;
  if (valid) return result;
  return {
    ok: false,
    code: 'ODDS_UNAVAILABLE',
    dataStatus: 'unchanged',
    message: `未能从引擎取得同源${required === 'chance' ? '成功率' : '结果概率'}，已禁用该行动。`,
    nextStep: '请重新预检；若仍无同源概率，请重新打开存档或改用其它行动。',
  };
}

/* ------------------------------------------------------------------------- */
/* DTO validation                                                            */
/* ------------------------------------------------------------------------- */

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isString(value: unknown): value is string {
  return typeof value === 'string';
}

function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isNonNegInt(value: unknown): value is number {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0;
}

function isNullableString(value: unknown): value is string | null {
  return value === null || typeof value === 'string';
}

function isRef(value: unknown): boolean {
  return isRecord(value) && isString(value.kind) && isNullableString(value.id) && isString(value.label);
}

function isActionDto(value: unknown): boolean {
  return isRecord(value)
    && isString(value.kind)
    && typeof value.enabled === 'boolean'
    && isNullableString(value.reason);
}

function isRuinDto(value: unknown): boolean {
  return isRecord(value)
    && isString(value.ruinId) && isString(value.label)
    && isString(value.provinceId) && isString(value.provinceLabel)
    && isString(value.status) && isString(value.statusLabel)
    && typeof value.wardBroken === 'boolean'
    && isNonNegInt(value.explorationCount) && isNonNegInt(value.maxExplorations)
    && isNonNegInt(value.erosionMonths) && isNonNegInt(value.collapseMonths)
    && isNullableString(value.heldArtifactId) && isNullableString(value.remainingRelicBlueprintId)
    && isString(value.boundRealmId) && isString(value.boundRealmStatus);
}

function isArtifactDto(value: unknown): boolean {
  return isRecord(value)
    && isString(value.artifactId) && isString(value.label)
    && isString(value.status) && isString(value.statusLabel)
    && isRef(value.holder)
    && isNumber(value.bandBP)
    && isString(value.capability) && isString(value.capabilityLabel)
    && Array.isArray(value.provenance) && value.provenance.every(isRef);
}

function isCreatureDto(value: unknown): boolean {
  return isRecord(value)
    && isString(value.creatureId) && isString(value.label)
    && isString(value.provinceId) && isString(value.provinceLabel)
    && isString(value.status) && isString(value.statusLabel)
    && isNumber(value.mightBP)
    && (value.cooldownUntilMonthIndex === null || isNonNegInt(value.cooldownUntilMonthIndex));
}

function isPactDto(value: unknown): boolean {
  return isRecord(value)
    && isString(value.pactId) && isString(value.label)
    && isString(value.pactKind) && isString(value.pactKindLabel)
    && isRef(value.patron)
    && isString(value.partnerCharacterId) && isString(value.partnerLabel)
    && isString(value.settlementId) && isString(value.settlementLabel)
    && isString(value.titheResourceId) && isString(value.titheResourceLabel)
    && isNonNegInt(value.titheAmount) && isNonNegInt(value.expiresMonthIndex)
    && isNonNegInt(value.maxTermMonths) && isNonNegInt(value.breachCount)
    && isString(value.trigger) && isString(value.triggerLabel);
}

function isRealmDto(value: unknown): boolean {
  return isRecord(value)
    && isString(value.realmId) && isString(value.label)
    && isString(value.gateRuinId) && isString(value.gateRuinStatus)
    && isString(value.status) && isString(value.statusLabel)
    && isNullableString(value.visitorCharacterId) && isNullableString(value.visitorLabel)
    && (value.enteredMonthIndex === null || isNonNegInt(value.enteredMonthIndex))
    && isNonNegInt(value.monthsInside) && isNonNegInt(value.maxStayMonths)
    && isNonNegInt(value.trapMonths) && isNonNegInt(value.maxTrapMonths)
    && isNonNegInt(value.trialPasses) && isNonNegInt(value.trialsToBlessing)
    && isNonNegInt(value.fails) && isNonNegInt(value.maxFails)
    && typeof value.hiddenRelicAvailable === 'boolean';
}

function isBreakthroughDto(value: unknown): boolean {
  return isRecord(value)
    && isString(value.breakthroughId) && isString(value.characterId) && isString(value.characterLabel)
    && isString(value.pathId) && isString(value.pathLabel)
    && isString(value.tier) && isString(value.status) && isString(value.statusLabel)
    && isNonNegInt(value.achievedMonthIndex) && isNonNegInt(value.wearMonths)
    && (value.endedMonthIndex === null || isNonNegInt(value.endedMonthIndex))
    && isNullableString(value.endReason)
    && isNonNegInt(value.effectiveTierBonusBP) && isNonNegInt(value.decayStartMonths) && isNonNegInt(value.endMonths);
}

function validateMysteryDto(dto: MysteryDomainDto): string | null {
  const raw = dto as unknown as Record<string, unknown>;
  if (!Array.isArray(raw.ruins) || !raw.ruins.every(isRuinDto)) return '遗迹资料无效，已拒绝显示。';
  if (!Array.isArray(raw.artifacts) || !raw.artifacts.every(isArtifactDto)) return '器物资料无效，已拒绝显示。';
  if (!Array.isArray(raw.creatures) || !raw.creatures.every(isCreatureDto)) return '异兽资料无效，已拒绝显示。';
  if (!Array.isArray(raw.pacts) || !raw.pacts.every(isPactDto)) return '契约资料无效，已拒绝显示。';
  if (!Array.isArray(raw.realms) || !raw.realms.every(isRealmDto)) return '灵域资料无效，已拒绝显示。';
  if (!Array.isArray(raw.breakthroughs) || !raw.breakthroughs.every(isBreakthroughDto)) {
    return '突破资料无效，已拒绝显示。';
  }
  if (!Array.isArray(raw.actions) || !raw.actions.every(isActionDto)) return '行动列表无效，已拒绝显示。';
  if (!isNonNegInt(raw.maxAwakenedBeings) || !isNonNegInt(raw.maxAwakenedPerCharacter)) {
    return '觉醒名额数据无效，已拒绝显示。';
  }
  return null;
}

/* ------------------------------------------------------------------------- */
/* View-model                                                                */
/* ------------------------------------------------------------------------- */

function patronKindLabel(kind: string): string {
  return Object.hasOwn(PATRON_KIND_LABELS, kind) ? PATRON_KIND_LABELS[kind as PatronKind] : '未知庇护者';
}

function pickOption(options: readonly MysteryOptionView[], preferred: string): string {
  if (preferred !== '' && options.some((option) => option.value === preferred)) return preferred;
  return options[0]?.value ?? '';
}

function disabledAction(kind: string, reason: string): MysteryActionView {
  return { kind, enabled: false, reason, reasonText: reason };
}

function actionView(
  action: DomainActionDto | undefined,
  fallbackKind: string,
  gateReason: string | null,
  extraReason: string | null,
): MysteryActionView {
  if (gateReason !== null) return disabledAction(fallbackKind, gateReason);
  if (action === undefined) return disabledAction(fallbackKind, NO_PROJECTION_REASON);
  if (!action.enabled || action.reason !== null) {
    return disabledAction(action.kind, action.reason ?? '当前无法执行该行动。');
  }
  if (extraReason !== null) return disabledAction(action.kind, extraReason);
  return { kind: action.kind, enabled: true, reason: null, reasonText: null };
}

function actionDtoOf(action: MysteryActionView): DomainActionDto {
  return { kind: action.kind, enabled: action.enabled, reason: action.reason };
}

function sameScope(left: SessionScope, right: SessionScope): boolean {
  return left.engine === right.engine && left.worldId === right.worldId && left.branchId === right.branchId;
}

function sessionErrorView(): MysterySessionErrorView {
  return {
    code: 'NOT_OPENED',
    message: NO_SESSION_MESSAGE,
    dataStatusText: NO_SESSION_DATA_STATUS,
    nextStep: NO_SESSION_NEXT,
  };
}

function mysteryWriteGateReason(snapshot: UiSnapshot): string | null {
  const session = snapshot.session;
  if (session.kind !== 'none') {
    if (session.lock === 'read-only') return '当前为只读模式：另一个标签正在写入，写操作已禁用。';
    if (session.lock === 'unsupported') return '当前浏览器不支持单写者锁，写操作已禁用。';
  }
  const operation: OperationState = snapshot.operation;
  if (operation.status === 'running') return `正在${operation.label}，完成后再操作。`;
  if (operation.status === 'failed' && operation.dataStatus === 'unknown') {
    return '上次操作的数据状态无法确认，请先重新打开存档核验后再操作。';
  }
  return null;
}

function defaultActions(): MysteryActionsView {
  return {
    exploreRuin: disabledAction('explore_ruin', NO_PROJECTION_REASON),
    confrontCreature: disabledAction('confront_creature', NO_PROJECTION_REASON),
    offerPact: disabledAction('offer_pact', NO_PROJECTION_REASON),
    breakPact: disabledAction('break_pact', NO_PROJECTION_REASON),
    transferArtifact: disabledAction('transfer_artifact', NO_PROJECTION_REASON),
    enterRealm: disabledAction('enter_realm', NO_PROJECTION_REASON),
    leaveRealm: disabledAction('leave_realm', NO_PROJECTION_REASON),
  };
}

function baseMysteryView(hasSession: boolean, sessionError: MysterySessionErrorView | null): MysteryView {
  return {
    hasSession,
    sessionError,
    scopeRejected: false,
    invalidDto: null,
    listState: 'none',
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    readOnly: null,
    revision: null,
    controlledCharacterId: null,
    controlledName: null,
    localTravelHint: LOCAL_TRAVEL_HINT,
    startMonthHint: START_MONTH_HINT,
    sealedArtifactNote: SEALED_ARTIFACT_NOTE,
    awakeningLimitText: '',
    ruins: [],
    artifacts: [],
    creatures: [],
    pacts: [],
    realms: [],
    breakthroughs: [],
    actions: defaultActions(),
    ruinOptions: [],
    selectedRuinId: '',
    ruinApproach: 'cautious',
    ruinApproachOptions: RUIN_APPROACH_ORDER.map((value) => ({
      value,
      label: RUIN_APPROACH_LABELS[value],
      checked: value === 'cautious',
    })),
    creatureOptions: [],
    selectedCreatureId: '',
    creatureApproach: 'drive_off',
    creatureApproachOptions: CREATURE_APPROACH_ORDER.map((value) => ({
      value,
      label: CREATURE_APPROACH_LABELS[value],
      checked: value === 'drive_off',
    })),
    pactKindOptions: PACT_KIND_ORDER.map((value) => ({ value, label: PACT_KIND_LABELS[value] })),
    pactKind: 'beast_bond',
    patronKindOptions: PATRON_KIND_ORDER.map((value) => ({
      value,
      label: PATRON_KIND_LABELS[value],
      checked: value === 'creature',
    })),
    patronKind: 'creature',
    patronOptions: [],
    selectedPatronId: '',
    settlementOptions: [],
    selectedSettlementId: '',
    settlementsNote: null,
    pactOptions: [],
    selectedPactId: '',
    artifactOptions: [],
    selectedArtifactId: '',
    recipientOptions: [],
    selectedRecipientId: '',
    recipientsNote: null,
    realmOptions: [],
    selectedRealmId: '',
    leaveRealmOptions: [],
    selectedLeaveRealmId: '',
    operationRunning: false,
    writeGateReason: null,
  };
}

function emptyStateOf(dto: MysteryDomainDto): 'empty' | 'ready' {
  return dto.ruins.length === 0
    && dto.artifacts.length === 0
    && dto.creatures.length === 0
    && dto.pacts.length === 0
    && dto.realms.length === 0
    && dto.breakthroughs.length === 0
    ? 'empty'
    : 'ready';
}

export function mysteryView(
  snapshot: UiSnapshot,
  dto: MysteryDomainDto | null,
  controls: MysteryControls,
  support: MysterySupportInput = { settlements: [], recipients: [] },
): MysteryView {
  const session = snapshot.session;
  if (session.kind === 'none') return baseMysteryView(false, sessionErrorView());
  // M6 worlds are handled by the read-only guide and never display mystery data.
  if (session.kind === 'm6') return { ...baseMysteryView(true, null), readOnly: READ_ONLY_M6_VIEW };
  if (dto === null) return baseMysteryView(true, null);
  if (dto.scope === null || !sameScope(dto.scope, session.scope)) {
    return { ...baseMysteryView(true, null), scopeRejected: true };
  }
  const invalid = validateMysteryDto(dto);
  if (invalid !== null) return { ...baseMysteryView(true, null), invalidDto: invalid };

  const dashboard = session.dashboard;
  const controlledCharacterId = dashboard.controlledCharacterId;
  const controlledName = dashboard.controlledCharacter?.name ?? null;

  const artifactLabelById = new Map(dto.artifacts.map((artifact) => [artifact.artifactId, artifact.label]));
  const ruinById = new Map(dto.ruins.map((ruin) => [ruin.ruinId, ruin]));
  const realmById = new Map(dto.realms.map((realm) => [realm.realmId, realm]));

  const ruins: readonly MysteryRuinView[] = dto.ruins.map((ruin) => {
    const heldLabel = ruin.heldArtifactId === null
      ? null
      : `封存文物：${artifactLabelById.get(ruin.heldArtifactId) ?? '未知文物'}（目前无法取得，探索不会掉落）`;
    const boundRealm = realmById.get(ruin.boundRealmId);
    return {
      ruinId: ruin.ruinId,
      label: ruin.label,
      provinceText: `所在省份：${ruin.provinceLabel}`,
      statusLabel: ruin.statusLabel,
      wardText: ruin.wardBroken ? '结界：已破' : '结界：未破',
      explorationsText: `探索次数 ${ruin.explorationCount}/${ruin.maxExplorations}`,
      erosionText: `侵蚀 ${ruin.erosionMonths}/${ruin.collapseMonths} 月`,
      sealedArtifactText: heldLabel,
      remainingRelicText: ruin.remainingRelicBlueprintId === null
        ? '未掉落遗物：无'
        : '未掉落遗物：有（探索按引擎概率判定，不保证获得）',
      boundRealmText: `绑定灵域：${boundRealm?.label ?? '未知灵域'}（${boundRealm?.statusLabel ?? '状态未知'}）`,
    };
  });

  const artifacts: readonly MysteryArtifactView[] = dto.artifacts.map((artifact) => ({
    artifactId: artifact.artifactId,
    label: artifact.label,
    statusLabel: artifact.statusLabel,
    holderText: `持有者：${artifact.holder.label}`,
    bandText: `等阶：${artifact.bandBP} BP`,
    capabilityText: `能力：${artifact.capabilityLabel}`,
    provenanceText: artifact.provenance.length === 0
      ? '来源：无'
      : `来源：${artifact.provenance.map((entry) => entry.label).join('；')}`,
  }));

  const creatures: readonly MysteryCreatureView[] = dto.creatures.map((creature) => ({
    creatureId: creature.creatureId,
    label: creature.label,
    provinceText: `所在省份：${creature.provinceLabel}`,
    statusLabel: creature.statusLabel,
    mightText: `威势：${creature.mightBP} BP`,
    cooldownText: creature.cooldownUntilMonthIndex === null
      ? '冷却：无'
      : `冷却至第 ${creature.cooldownUntilMonthIndex} 月`,
  }));

  const pacts: readonly MysteryPactView[] = dto.pacts.map((pact) => ({
    pactId: pact.pactId,
    label: pact.label,
    pactKindLabel: pact.pactKindLabel,
    patronText: `庇护者：${pact.patron.label}（${patronKindLabel(pact.patron.kind)}）`,
    partnerLabel: pact.partnerLabel,
    partnerText: `伙伴：${pact.partnerLabel}`,
    settlementText: `扣款定居点：${pact.settlementLabel}`,
    titheText: `每月什一税：${pact.titheResourceLabel} ${pact.titheAmount}`,
    termText: `到期：第 ${pact.expiresMonthIndex} 月（最长 ${pact.maxTermMonths} 月）`,
    breachText: `违约计数：${pact.breachCount}`,
    triggerText: `缔结来源：${pact.triggerLabel}`,
  }));

  const realms: readonly MysteryRealmView[] = dto.realms.map((realm) => {
    const gateRuin = ruinById.get(realm.gateRuinId);
    const visitorBase = `到访者：${realm.visitorLabel ?? '无'}`;
    const visitorText = realm.visitorLabel !== null && realm.enteredMonthIndex !== null
      ? `${visitorBase}（第 ${realm.enteredMonthIndex} 月进入）`
      : visitorBase;
    return {
      realmId: realm.realmId,
      label: realm.label,
      statusLabel: realm.statusLabel,
      gateText: gateRuin === undefined
        ? '门扉遗迹：未在遗迹资料中列出'
        : `门扉遗迹：${gateRuin.label}（${gateRuin.statusLabel}）`,
      visitorText,
      stayText: `停留 ${realm.monthsInside}/${realm.maxStayMonths} 月`,
      trapText: `受困 ${realm.trapMonths}/${realm.maxTrapMonths} 月`,
      trialText: `试炼通过 ${realm.trialPasses}/${realm.trialsToBlessing}；失败 ${realm.fails}/${realm.maxFails}`,
      hiddenRelicText: realm.hiddenRelicAvailable ? '隐藏遗物：有' : '隐藏遗物：无',
    };
  });

  const breakthroughs: readonly MysteryBreakthroughView[] = dto.breakthroughs.map((entry) => ({
    breakthroughId: entry.breakthroughId,
    pathLine: `${entry.characterLabel} · ${entry.pathLabel} · ${entry.tier}`,
    achievedText: `第 ${entry.achievedMonthIndex} 月达成 · 已持续 ${entry.wearMonths} 月`,
    statusLabel: entry.statusLabel,
    endedText: entry.endedMonthIndex === null
      ? null
      : `第 ${entry.endedMonthIndex} 月结束${entry.endReason === null ? '' : `（${entry.endReason}）`}`,
    bonusText: `有效加成：${entry.effectiveTierBonusBP} BP · 衰减：第 ${entry.decayStartMonths} 月 → 第 ${entry.endMonths} 月`,
  }));

  const ruinOptions: readonly MysteryOptionView[] = dto.ruins.map((ruin) => ({
    value: ruin.ruinId,
    label: `${ruin.label}（${ruin.provinceLabel}）`,
  }));
  const creatureOptions: readonly MysteryOptionView[] = dto.creatures.map((creature) => ({
    value: creature.creatureId,
    label: `${creature.label}（${creature.provinceLabel}）`,
  }));
  const realmOptions: readonly MysteryOptionView[] = dto.realms.map((realm) => ({
    value: realm.realmId,
    label: `${realm.label}（${realm.statusLabel}）`,
  }));
  const leaveRealmOptions: readonly MysteryOptionView[] = dto.realms
    .filter((realm) => controlledCharacterId !== null && realm.visitorCharacterId === controlledCharacterId)
    .map((realm) => ({ value: realm.realmId, label: `${realm.label}（${realm.statusLabel}）` }));
  const pactOptions: readonly MysteryOptionView[] = dto.pacts.map((pact) => ({
    value: pact.pactId,
    label: `${pact.label}（扣款：${pact.settlementLabel}）`,
  }));
  const artifactOptions: readonly MysteryOptionView[] = dto.artifacts
    .filter((artifact) => controlledCharacterId !== null
      && artifact.holder.kind === 'character'
      && artifact.holder.id === controlledCharacterId)
    .map((artifact) => ({ value: artifact.artifactId, label: `${artifact.label}（${artifact.statusLabel}）` }));
  const settlementOptions: readonly MysteryOptionView[] = support.settlements.map((option) => ({
    value: option.value,
    label: option.label,
  }));
  const seenRecipients = new Set<string>();
  const recipientOptions: MysteryOptionView[] = [];
  for (const option of support.recipients) {
    if (option.value === controlledCharacterId || seenRecipients.has(option.value)) continue;
    seenRecipients.add(option.value);
    recipientOptions.push({ value: option.value, label: option.label });
  }

  const selectedRuinId = pickOption(ruinOptions, controls.ruinId);
  const selectedCreatureId = pickOption(creatureOptions, controls.creatureId);
  const selectedPactId = pickOption(pactOptions, controls.breakPactId);
  const selectedArtifactId = pickOption(artifactOptions, controls.transferArtifactId);
  const selectedSettlementId = pickOption(settlementOptions, controls.settlementId);
  const selectedRealmId = pickOption(realmOptions, controls.enterRealmId);
  const selectedLeaveRealmId = pickOption(leaveRealmOptions, controls.leaveRealmId);
  const selectedRecipientId = pickOption(recipientOptions, controls.recipientCharacterId);

  const patronSource = controls.patronKind === 'creature'
    ? creatureOptions
    : controls.patronKind === 'ruin'
      ? ruinOptions
      : realmOptions;
  const selectedPatronId = pickOption(patronSource, controls.patronId);

  const offerMissing: string[] = [];
  if (patronSource.length === 0) offerMissing.push('没有可选的庇护者。');
  if (settlementOptions.length === 0) {
    offerMissing.push(support.settlementsNote ?? '没有可选的扣款定居点。');
  }
  const offerExtraReason = offerMissing.length === 0 ? null : offerMissing.join(' ');
  const transferExtraReason = recipientOptions.length === 0
    ? (support.recipientsNote ?? '没有其它在世人物可接收器物。')
    : null;

  const gateReason = mysteryWriteGateReason(snapshot);
  const dtoAction = (kind: string): DomainActionDto | undefined => dto.actions.find((action) => action.kind === kind);
  const actions: MysteryActionsView = {
    exploreRuin: actionView(dtoAction('explore_ruin'), 'explore_ruin', gateReason, null),
    confrontCreature: actionView(dtoAction('confront_creature'), 'confront_creature', gateReason, null),
    offerPact: actionView(dtoAction('offer_pact'), 'offer_pact', gateReason, offerExtraReason),
    breakPact: actionView(dtoAction('break_pact'), 'break_pact', gateReason, null),
    transferArtifact: actionView(dtoAction('transfer_artifact'), 'transfer_artifact', gateReason, transferExtraReason),
    enterRealm: actionView(dtoAction('enter_realm'), 'enter_realm', gateReason, null),
    leaveRealm: actionView(dtoAction('leave_realm'), 'leave_realm', gateReason, null),
  };

  return {
    hasSession: true,
    sessionError: null,
    scopeRejected: false,
    invalidDto: null,
    listState: emptyStateOf(dto),
    emptyTitle: EMPTY_TITLE,
    emptyDescription: EMPTY_DESCRIPTION,
    readOnly: null,
    revision: dto.revision,
    controlledCharacterId,
    controlledName,
    localTravelHint: LOCAL_TRAVEL_HINT,
    startMonthHint: START_MONTH_HINT,
    sealedArtifactNote: SEALED_ARTIFACT_NOTE,
    awakeningLimitText: `觉醒名额：全局上限 ${dto.maxAwakenedBeings} 人，每人上限 ${dto.maxAwakenedPerCharacter} 项。`,
    ruins,
    artifacts,
    creatures,
    pacts,
    realms,
    breakthroughs,
    actions,
    ruinOptions,
    selectedRuinId,
    ruinApproach: controls.ruinApproach,
    ruinApproachOptions: RUIN_APPROACH_ORDER.map((value) => ({
      value,
      label: RUIN_APPROACH_LABELS[value],
      checked: value === controls.ruinApproach,
    })),
    creatureOptions,
    selectedCreatureId,
    creatureApproach: controls.creatureApproach,
    creatureApproachOptions: CREATURE_APPROACH_ORDER.map((value) => ({
      value,
      label: CREATURE_APPROACH_LABELS[value],
      checked: value === controls.creatureApproach,
    })),
    pactKindOptions: PACT_KIND_ORDER.map((value) => ({ value, label: PACT_KIND_LABELS[value] })),
    pactKind: controls.pactKind,
    patronKindOptions: PATRON_KIND_ORDER.map((value) => ({
      value,
      label: PATRON_KIND_LABELS[value],
      checked: value === controls.patronKind,
    })),
    patronKind: controls.patronKind,
    patronOptions: patronSource,
    selectedPatronId,
    settlementOptions,
    selectedSettlementId,
    settlementsNote: support.settlementsNote ?? null,
    pactOptions,
    selectedPactId,
    artifactOptions,
    selectedArtifactId,
    recipientOptions,
    selectedRecipientId,
    recipientsNote: support.recipientsNote ?? null,
    realmOptions,
    selectedRealmId,
    leaveRealmOptions,
    selectedLeaveRealmId,
    operationRunning: snapshot.operation.status === 'running',
    writeGateReason: gateReason,
  };
}

/* ------------------------------------------------------------------------- */
/* Intent request builders                                                   */
/* ------------------------------------------------------------------------- */

function failedBuild(errors: Readonly<Record<string, string>>): MysteryRequestBuild {
  const reason = Object.values(errors)[0] ?? '表单内容无效。';
  return { ok: false, errors, reason };
}

export function buildExploreRuinRequest(view: MysteryView): MysteryRequestBuild {
  if (!view.actions.exploreRuin.enabled) {
    return failedBuild({ action: view.actions.exploreRuin.reasonText ?? '当前不能探索遗迹。' });
  }
  const ruin = view.ruins.find((entry) => entry.ruinId === view.selectedRuinId);
  const option = view.ruinOptions.find((entry) => entry.value === view.selectedRuinId);
  if (ruin === undefined || option === undefined) {
    return failedBuild({ ruin: '请选择要探索的遗迹。' });
  }
  const approachLabel = RUIN_APPROACH_LABELS[view.ruinApproach];
  const sealed = ruin.sealedArtifactText === null ? '' : ` · ${ruin.sealedArtifactText}`;
  const intent: UiIntent = { kind: 'explore_ruin', ruinId: ruin.ruinId, approach: view.ruinApproach };
  return {
    ok: true,
    request: {
      id: MYSTERY_EXPLORE_RUIN_DIALOG_ID,
      intent,
      title: `${uiIntentLabel('explore_ruin')}：${ruin.label}`,
      costText: `遗迹：${option.label} · 方式：${approachLabel} · ${ruin.explorationsText}${sealed}`
        + ' · 成本/风险：触发结界反击会按引擎规则损失体力；'
        + '预检将显示遗物、传说、开门、结界反击各结果的同源概率；确认后由引擎掷骰结算。',
      action: actionDtoOf(view.actions.exploreRuin),
    },
  };
}

export function buildConfrontCreatureRequest(view: MysteryView): MysteryRequestBuild {
  if (!view.actions.confrontCreature.enabled) {
    return failedBuild({ action: view.actions.confrontCreature.reasonText ?? '当前不能对抗异兽。' });
  }
  const creature = view.creatures.find((entry) => entry.creatureId === view.selectedCreatureId);
  const option = view.creatureOptions.find((entry) => entry.value === view.selectedCreatureId);
  if (creature === undefined || option === undefined) {
    return failedBuild({ creature: '请选择要对抗的异兽。' });
  }
  const approachLabel = CREATURE_APPROACH_LABELS[view.creatureApproach];
  const intent: UiIntent = {
    kind: 'confront_creature',
    creatureId: creature.creatureId,
    approach: view.creatureApproach,
  };
  return {
    ok: true,
    request: {
      id: MYSTERY_CONFRONT_CREATURE_DIALOG_ID,
      intent,
      title: `${uiIntentLabel('confront_creature')}：${creature.label}`,
      costText: `异兽：${option.label} · 方式：${approachLabel} · ${creature.mightText}`
        + ' · 风险：失败可能受伤；预检将显示同源成功率；确认后由引擎掷骰结算。',
      action: actionDtoOf(view.actions.confrontCreature),
    },
  };
}

export function buildOfferPactRequest(view: MysteryView): MysteryRequestBuild {
  if (!view.actions.offerPact.enabled) {
    return failedBuild({ action: view.actions.offerPact.reasonText ?? '当前不能缔结契约。' });
  }
  const patron = view.patronOptions.find((entry) => entry.value === view.selectedPatronId);
  if (patron === undefined) return failedBuild({ patron: '请选择庇护者。' });
  const settlement = view.settlementOptions.find((entry) => entry.value === view.selectedSettlementId);
  if (settlement === undefined) return failedBuild({ settlement: '请选择扣款定居点。' });
  const pactKindLabel = PACT_KIND_LABELS[view.pactKind] ?? view.pactKind;
  const intent: UiIntent = {
    kind: 'offer_pact',
    pactKind: view.pactKind,
    patronRef: { kind: view.patronKind, id: patron.value },
    settlementId: settlement.value,
  };
  return {
    ok: true,
    request: {
      id: MYSTERY_OFFER_PACT_DIALOG_ID,
      intent,
      title: `${uiIntentLabel('offer_pact')}：${pactKindLabel}（庇护者：${patron.label}）`,
      costText: `契约种类：${pactKindLabel} · 庇护者：${patron.label}（${patronKindLabel(view.patronKind)}）`
        + ` · 扣款定居点：${settlement.label}`
        + ' · 成本：每月什一税与期限由引擎按契约规则判定；预检将判定可否缔结并给出拒绝原因；确认后由引擎结算。',
      action: actionDtoOf(view.actions.offerPact),
    },
  };
}

export function buildBreakPactRequest(view: MysteryView): MysteryRequestBuild {
  if (!view.actions.breakPact.enabled) {
    return failedBuild({ action: view.actions.breakPact.reasonText ?? '当前不能解除契约。' });
  }
  const pact = view.pacts.find((entry) => entry.pactId === view.selectedPactId);
  if (pact === undefined) return failedBuild({ pact: '请选择要解除的契约。' });
  const intent: UiIntent = { kind: 'break_pact', pactId: pact.pactId };
  return {
    ok: true,
    request: {
      id: MYSTERY_BREAK_PACT_DIALOG_ID,
      intent,
      title: `${uiIntentLabel('break_pact')}：${pact.label}`,
      costText: `契约：${pact.label} · ${pact.partnerText} · ${pact.settlementText} · ${pact.titheText}`
        + ' · 风险：毁约会由引擎记录违约并可能终止契约；确认后不可撤销。',
      action: actionDtoOf(view.actions.breakPact),
    },
  };
}

export function buildTransferArtifactRequest(view: MysteryView): MysteryRequestBuild {
  if (!view.actions.transferArtifact.enabled) {
    return failedBuild({ action: view.actions.transferArtifact.reasonText ?? '当前不能移交器物。' });
  }
  const artifact = view.artifacts.find((entry) => entry.artifactId === view.selectedArtifactId);
  if (artifact === undefined) return failedBuild({ artifact: '请选择要移交的器物。' });
  const recipient = view.recipientOptions.find((entry) => entry.value === view.selectedRecipientId);
  if (recipient === undefined) return failedBuild({ recipient: '请选择接收人。' });
  const intent: UiIntent = {
    kind: 'transfer_artifact',
    artifactId: artifact.artifactId,
    recipientCharacterId: recipient.value,
  };
  return {
    ok: true,
    request: {
      id: MYSTERY_TRANSFER_ARTIFACT_DIALOG_ID,
      intent,
      title: `${uiIntentLabel('transfer_artifact')}：${artifact.label} → ${recipient.label}`,
      costText: `器物：${artifact.label} · 移交人：${view.controlledName ?? '受控角色'}（受控角色）`
        + ` · 接收人：${recipient.label} · ${artifact.holderText} · 转移后器物归接收人；确认后不可撤销。`,
      action: actionDtoOf(view.actions.transferArtifact),
    },
  };
}

export function buildEnterRealmRequest(view: MysteryView): MysteryRequestBuild {
  if (!view.actions.enterRealm.enabled) {
    return failedBuild({ action: view.actions.enterRealm.reasonText ?? '当前不能进入灵域。' });
  }
  const realm = view.realms.find((entry) => entry.realmId === view.selectedRealmId);
  const option = view.realmOptions.find((entry) => entry.value === view.selectedRealmId);
  if (realm === undefined || option === undefined) {
    return failedBuild({ realm: '请选择要进入的灵域。' });
  }
  const intent: UiIntent = { kind: 'enter_realm', realmId: realm.realmId };
  return {
    ok: true,
    request: {
      id: MYSTERY_ENTER_REALM_DIALOG_ID,
      intent,
      title: `${uiIntentLabel('enter_realm')}：${realm.label}`,
      costText: `灵域：${option.label} · ${realm.statusLabel}`
        + ' · 入场：由预检判定是否允许进入；'
        + '进入后每月分别判定「受困」与「通过试炼」两条条件概率（同源、不相乘不归一），预检将显示；确认后由引擎结算。',
      action: actionDtoOf(view.actions.enterRealm),
    },
  };
}

export function buildLeaveRealmRequest(view: MysteryView): MysteryRequestBuild {
  if (!view.actions.leaveRealm.enabled) {
    return failedBuild({ action: view.actions.leaveRealm.reasonText ?? '当前不能离开灵域。' });
  }
  const realm = view.realms.find((entry) => entry.realmId === view.selectedLeaveRealmId);
  const option = view.leaveRealmOptions.find((entry) => entry.value === view.selectedLeaveRealmId);
  if (realm === undefined || option === undefined) {
    return failedBuild({ realm: '请选择要离开的灵域。' });
  }
  const intent: UiIntent = { kind: 'leave_realm', realmId: realm.realmId };
  return {
    ok: true,
    request: {
      id: MYSTERY_LEAVE_REALM_DIALOG_ID,
      intent,
      title: `${uiIntentLabel('leave_realm')}：${realm.label}`,
      costText: `灵域：${option.label} · ${realm.stayText} · ${realm.trapText}`
        + ' · 离开后本次灵域停留结束；确认后由引擎结算。',
      action: actionDtoOf(view.actions.leaveRealm),
    },
  };
}

export function mysteryResultView(intent: UiIntent, outcome: IntentOutcome): MysteryResultView {
  const events: readonly MysteryResultEventView[] = outcome.events.map((event) => ({
    eventId: event.eventId,
    type: event.type,
    month: event.month,
    title: event.title,
    detail: event.detail,
  }));
  return {
    kind: intent.kind,
    title: `${uiIntentLabel(intent.kind)}结果`,
    summaryText: `共 ${events.length} 条事件。`,
    events,
  };
}

/* ------------------------------------------------------------------------- */
/* View components                                                           */
/* ------------------------------------------------------------------------- */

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
  readonly reason: string | null;
  readonly onClick?: () => void;
  readonly control?: string;
  readonly children?: ComponentChildren;
}

/** Native button wrapper so M11 smoke control locators live on a real button element. */
function ControlButton(props: ControlButtonProps): ComponentChildren {
  const disabled = props.reason !== null;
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
          if (!disabled) props.onClick?.();
        }}
      >
        {props.children}
      </button>
      {props.reason !== null ? (
        <span id={reasonId} class="ui-button-reason">
          {props.reason}
        </span>
      ) : null}
    </span>
  );
}

interface SupportState {
  readonly queryKey: string;
  readonly items: readonly MysteryOptionView[];
  readonly note: string | null;
}

const EMPTY_SUPPORT_STATE: SupportState = { queryKey: '', items: [], note: null };

interface FormErrors {
  readonly op: string;
  readonly messages: readonly string[];
}

export default function MysteryPage({ snapshot, actions }: PageProps): ComponentChildren {
  const [controls, setControls] = useState<MysteryControls>(() => defaultMysteryControls());
  const [formErrors, setFormErrors] = useState<FormErrors | null>(null);
  const [readState, setReadState] = useState<MysteryReadState>(() => initialMysteryReadState());
  const [settlements, setSettlements] = useState<SupportState>(EMPTY_SUPPORT_STATE);
  const [recipients, setRecipients] = useState<SupportState>(EMPTY_SUPPORT_STATE);
  const [retryTick, setRetryTick] = useState(0);
  const [dialog, setDialog] = useState<MysteryConfirmRequest | null>(null);
  const [lastOutcome, setLastOutcome] = useState<{ readonly intent: UiIntent; readonly outcome: IntentOutcome } | null>(null);
  const [newWorldConfirmOpen, setNewWorldConfirmOpen] = useState(false);
  const requestSeq = useRef(0);

  const session = snapshot.session;
  const sessionKind = session.kind;
  const query = mysteryQuery(snapshot);
  const currentQueryKey = query === null ? null : mysteryQueryKey(snapshot, query);
  const revision = session.kind === 'none' ? 0 : session.revision;
  const settlementsKey = currentQueryKey === null ? null : `nations:${currentQueryKey}`;
  const recipientsKey = currentQueryKey === null ? null : `people:${currentQueryKey}`;

  useEffect(() => {
    if (query === null || currentQueryKey === null) return;
    const requestId = ++requestSeq.current;
    setReadState((current) => beginMysteryRead(current, { queryKey: currentQueryKey, requestId }));
    let active = true;
    void actions.readDomain(query).then((result) => {
      if (!active) return;
      setReadState((current) => acceptMysteryRead(current, { requestId, queryKey: currentQueryKey, result }));
    });
    return () => {
      active = false;
    };
  }, [currentQueryKey, revision, actions, retryTick]);

  useEffect(() => {
    if (sessionKind !== 'm9' || settlementsKey === null) return;
    let active = true;
    void actions.readDomain({ kind: 'nations' }).then((result: PortResult<NationsDomainDto>) => {
      if (!active) return;
      if (result.ok) {
        setSettlements({
          queryKey: settlementsKey,
          items: result.value.settlements.map((settlement) => ({
            value: settlement.settlementId,
            label: settlement.label,
          })),
          note: null,
        });
      } else {
        setSettlements({
          queryKey: settlementsKey,
          items: [],
          note: `读取扣款定居点列表失败：${result.message}`,
        });
      }
    }).catch((error: unknown) => {
      if (!active) return;
      setSettlements({
        queryKey: settlementsKey,
        items: [],
        note: `读取扣款定居点列表异常：${error instanceof Error ? error.message : String(error)}`,
      });
    });
    return () => {
      active = false;
    };
  }, [sessionKind, settlementsKey, revision, actions, retryTick]);

  useEffect(() => {
    if (sessionKind !== 'm9' || recipientsKey === null) return;
    let active = true;
    void actions.readPeople({ page: 0, pageSize: 50, aliveOnly: true }).then((result) => {
      if (!active) return;
      if (result.ok) {
        const page = result.value;
        setRecipients({
          queryKey: recipientsKey,
          items: page.items.map((person) => ({
            value: person.characterId,
            label: `${person.name}（${person.locationName}）`,
          })),
          note: page.hasNext
            ? `仅显示前 ${page.pageSize} 位在世人物（共 ${page.total} 位）；未列出的人物暂不能在此选择。`
            : null,
        });
      } else {
        setRecipients({
          queryKey: recipientsKey,
          items: [],
          note: `读取人物列表失败：${result.message}`,
        });
      }
    }).catch((error: unknown) => {
      if (!active) return;
      setRecipients({
        queryKey: recipientsKey,
        items: [],
        note: `读取人物列表异常：${error instanceof Error ? error.message : String(error)}`,
      });
    });
    return () => {
      active = false;
    };
  }, [sessionKind, recipientsKey, revision, actions, retryTick]);

  const sameQuery = currentQueryKey !== null && readState.queryKey === currentQueryKey;
  const dtoForView = sameQuery ? readState.dto : null;
  const settlementsReady = settlementsKey !== null && settlements.queryKey === settlementsKey;
  const recipientsReady = recipientsKey !== null && recipients.queryKey === recipientsKey;
  const support: MysterySupportInput = {
    settlements: settlementsReady ? settlements.items : [],
    recipients: recipientsReady ? recipients.items : [],
    settlementsNote: settlementsReady ? settlements.note : '正在读取扣款定居点列表…',
    recipientsNote: recipientsReady ? recipients.note : '正在读取人物列表…',
  };
  const view = mysteryView(snapshot, dtoForView, controls, support);
  const loading = currentQueryKey !== null && (!sameQuery || (readState.phase === 'loading' && dtoForView === null));
  const refreshing = sameQuery && readState.phase === 'loading' && dtoForView !== null;
  const readError = sameQuery ? readState.error : null;
  const stale = sameQuery && readState.stale && dtoForView !== null;

  const retry = (): void => {
    setRetryTick((tick) => tick + 1);
  };
  const patchControls = (patch: Partial<MysteryControls>): void => {
    setControls((current) => ({ ...current, ...patch }));
    setFormErrors(null);
  };
  const showBuildErrors = (op: string, build: MysteryRequestBuild): void => {
    if (build.ok) return;
    setFormErrors({ op, messages: Object.values(build.errors) });
  };
  const submitExplore = (): void => {
    const build = buildExploreRuinRequest(view);
    showBuildErrors('explore_ruin', build);
    if (build.ok) {
      setFormErrors(null);
      setDialog(build.request);
    }
  };
  const submitConfront = (): void => {
    const build = buildConfrontCreatureRequest(view);
    showBuildErrors('confront_creature', build);
    if (build.ok) {
      setFormErrors(null);
      setDialog(build.request);
    }
  };
  const submitOffer = (): void => {
    const build = buildOfferPactRequest(view);
    showBuildErrors('offer_pact', build);
    if (build.ok) {
      setFormErrors(null);
      setDialog(build.request);
    }
  };
  const submitBreak = (): void => {
    const build = buildBreakPactRequest(view);
    showBuildErrors('break_pact', build);
    if (build.ok) {
      setFormErrors(null);
      setDialog(build.request);
    }
  };
  const submitTransfer = (): void => {
    const build = buildTransferArtifactRequest(view);
    showBuildErrors('transfer_artifact', build);
    if (build.ok) {
      setFormErrors(null);
      setDialog(build.request);
    }
  };
  const submitEnter = (): void => {
    const build = buildEnterRealmRequest(view);
    showBuildErrors('enter_realm', build);
    if (build.ok) {
      setFormErrors(null);
      setDialog(build.request);
    }
  };
  const submitLeave = (): void => {
    const build = buildLeaveRealmRequest(view);
    showBuildErrors('leave_realm', build);
    if (build.ok) {
      setFormErrors(null);
      setDialog(build.request);
    }
  };

  const guardedPreflight = (intent: UiIntent): Promise<PortResult<PreflightResult>> =>
    actions.preflight(intent).then((result) => enforceMysteryOdds(intent, result));

  const result = lastOutcome === null ? null : mysteryResultView(lastOutcome.intent, lastOutcome.outcome);
  const readOnly = view.readOnly;
  const showCards = view.hasSession && view.listState !== 'none';
  const errorsFor = (op: string): readonly string[] =>
    formErrors !== null && formErrors.op === op ? formErrors.messages : [];

  return (
    <div class="ui-mystery-page">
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

      {readOnly !== null ? (
        <Card title={`秘境（${readOnly.title}）`} class="ui-mystery-readonly">
          <p role="note">{readOnly.reason}</p>
          <ControlButton
            id="mystery-new-world-open"
            variant="secondary"
            reason={null}
            onClick={() => setNewWorldConfirmOpen(true)}
          >
            {readOnly.openLabel}
          </ControlButton>
        </Card>
      ) : null}

      {view.scopeRejected || view.invalidDto !== null ? (
        <ErrorPanel
          title="秘境资料无法显示"
          message={view.scopeRejected ? '秘境数据与当前世界不一致，已拒绝显示。' : (view.invalidDto ?? '秘境数据无效。')}
          dataStatus="未改动任何数据。"
          nextStep="请重试读取；若仍不一致，请重新打开存档。"
          code={view.scopeRejected ? 'MYSTERY_SCOPE_MISMATCH' : 'MYSTERY_INVALID_DTO'}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {readError !== null ? (
        <ErrorPanel
          title="读取秘境资料失败"
          message={readError.message}
          dataStatus={dataStatusText(readError.dataStatus)}
          nextStep={readError.nextStep}
          code={readError.code}
          actions={<Button variant="secondary" onClick={retry}>重试</Button>}
        />
      ) : null}

      {stale ? (
        <p class="ui-mystery-stale" role="status">
          以下为上一次成功读取的秘境资料，不是最新结果。
        </p>
      ) : null}

      {loading ? <ReadSkeleton label="正在读取秘境资料…" /> : null}
      {refreshing ? (
        <p class="ui-mystery-refreshing" role="status" aria-live="polite">
          正在刷新秘境资料…
        </p>
      ) : null}

      {view.listState === 'empty' ? <Empty title={view.emptyTitle} description={view.emptyDescription} /> : null}

      {showCards ? (
        <Card title="秘境说明" class="ui-mystery-hints">
          <p role="note">{view.localTravelHint}</p>
          <p>
            {view.startMonthHint}{' '}
            <a class="ui-button ui-button-secondary" href="#/game/legacy">前往「传承」页选择起点人物</a>
          </p>
          <p role="note">{view.sealedArtifactNote}</p>
          <p>{view.awakeningLimitText}</p>
          {view.writeGateReason !== null ? (
            <p class="ui-mystery-gate" role="status">{view.writeGateReason}</p>
          ) : null}
        </Card>
      ) : null}

      {showCards ? (
        <Card title="遗迹" class="ui-mystery-section" id="mystery-ruins">
          {view.ruins.length === 0 ? (
            <p class="ui-mystery-empty-line" role="status">当前没有遗迹记录。</p>
          ) : (
            <ul class="ui-mystery-list">
              {view.ruins.map((ruin) => (
                <li key={ruin.ruinId} class="ui-card ui-mystery-row">
                  <p class="ui-mystery-row-title">{ruin.label}</p>
                  <dl class="ui-mystery-fields">
                    <dt>省份</dt><dd>{ruin.provinceText}</dd>
                    <dt>状态</dt><dd>{ruin.statusLabel}</dd>
                    <dt>结界</dt><dd>{ruin.wardText}</dd>
                    <dt>探索</dt><dd>{ruin.explorationsText}</dd>
                    <dt>侵蚀</dt><dd>{ruin.erosionText}</dd>
                    <dt>遗物</dt><dd>{ruin.remainingRelicText}</dd>
                    <dt>灵域</dt><dd>{ruin.boundRealmText}</dd>
                    {ruin.sealedArtifactText !== null ? (
                      <><dt>封存文物</dt><dd>{ruin.sealedArtifactText}</dd></>
                    ) : null}
                  </dl>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {showCards ? (
        <Card title="器物" class="ui-mystery-section" id="mystery-artifacts">
          {view.artifacts.length === 0 ? (
            <p class="ui-mystery-empty-line" role="status">当前没有器物记录。</p>
          ) : (
            <ul class="ui-mystery-list">
              {view.artifacts.map((artifact) => (
                <li key={artifact.artifactId} class="ui-card ui-mystery-row">
                  <p class="ui-mystery-row-title">{artifact.label}（{artifact.statusLabel}）</p>
                  <dl class="ui-mystery-fields">
                    <dt>持有</dt><dd>{artifact.holderText}</dd>
                    <dt>等阶</dt><dd>{artifact.bandText}</dd>
                    <dt>能力</dt><dd>{artifact.capabilityText}</dd>
                    <dt>来源</dt><dd>{artifact.provenanceText}</dd>
                  </dl>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {showCards ? (
        <Card title="异兽" class="ui-mystery-section" id="mystery-creatures">
          {view.creatures.length === 0 ? (
            <p class="ui-mystery-empty-line" role="status">当前没有异兽记录。</p>
          ) : (
            <ul class="ui-mystery-list">
              {view.creatures.map((creature) => (
                <li key={creature.creatureId} class="ui-card ui-mystery-row">
                  <p class="ui-mystery-row-title">{creature.label}（{creature.statusLabel}）</p>
                  <dl class="ui-mystery-fields">
                    <dt>省份</dt><dd>{creature.provinceText}</dd>
                    <dt>威势</dt><dd>{creature.mightText}</dd>
                    <dt>冷却</dt><dd>{creature.cooldownText}</dd>
                  </dl>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {showCards ? (
        <Card title="契约" class="ui-mystery-section" id="mystery-pacts">
          {view.pacts.length === 0 ? (
            <p class="ui-mystery-empty-line" role="status">当前没有契约记录。</p>
          ) : (
            <ul class="ui-mystery-list">
              {view.pacts.map((pact) => (
                <li key={pact.pactId} class="ui-card ui-mystery-row">
                  <p class="ui-mystery-row-title">{pact.label}</p>
                  <dl class="ui-mystery-fields">
                    <dt>种类</dt><dd>{pact.pactKindLabel}</dd>
                    <dt>庇护者</dt><dd>{pact.patronText}</dd>
                    <dt>伙伴</dt><dd>{pact.partnerText}</dd>
                    <dt>定居点</dt><dd>{pact.settlementText}</dd>
                    <dt>什一税</dt><dd>{pact.titheText}</dd>
                    <dt>期限</dt><dd>{pact.termText}</dd>
                    <dt>违约</dt><dd>{pact.breachText}</dd>
                    <dt>来源</dt><dd>{pact.triggerText}</dd>
                  </dl>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {showCards ? (
        <Card title="灵域" class="ui-mystery-section" id="mystery-realms">
          {view.realms.length === 0 ? (
            <p class="ui-mystery-empty-line" role="status">当前没有灵域记录。</p>
          ) : (
            <ul class="ui-mystery-list">
              {view.realms.map((realm) => (
                <li key={realm.realmId} class="ui-card ui-mystery-row">
                  <p class="ui-mystery-row-title">{realm.label}（{realm.statusLabel}）</p>
                  <dl class="ui-mystery-fields">
                    <dt>门扉</dt><dd>{realm.gateText}</dd>
                    <dt>到访者</dt><dd>{realm.visitorText}</dd>
                    <dt>停留</dt><dd>{realm.stayText}</dd>
                    <dt>受困</dt><dd>{realm.trapText}</dd>
                    <dt>试炼</dt><dd>{realm.trialText}</dd>
                    <dt>隐藏遗物</dt><dd>{realm.hiddenRelicText}</dd>
                  </dl>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {showCards ? (
        <Card title="突破与觉醒" class="ui-mystery-section" id="mystery-breakthroughs">
          {view.breakthroughs.length === 0 ? (
            <p class="ui-mystery-empty-line" role="status">当前没有突破或觉醒记录。</p>
          ) : (
            <ul class="ui-mystery-list">
              {view.breakthroughs.map((entry) => (
                <li key={entry.breakthroughId} class="ui-card ui-mystery-row">
                  <p class="ui-mystery-row-title">{entry.pathLine}</p>
                  <dl class="ui-mystery-fields">
                    <dt>达成</dt><dd>{entry.achievedText}</dd>
                    <dt>状态</dt><dd>{entry.statusLabel}</dd>
                    {entry.endedText !== null ? (<><dt>结束</dt><dd>{entry.endedText}</dd></>) : null}
                    <dt>加成</dt><dd>{entry.bonusText}</dd>
                  </dl>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}

      {showCards ? (
        <Card title="探索遗迹" class="ui-mystery-operation" id="mystery-explore-ruin">
          <div class="ui-field">
            <label class="ui-field-label" for="mystery-ruin-select">遗迹</label>
            <select
              id="mystery-ruin-select"
              class="ui-field-input"
              value={view.selectedRuinId}
              onChange={(event) => patchControls({ ruinId: event.currentTarget.value })}
            >
              {view.ruinOptions.length === 0 ? <option value="">（暂无可选遗迹）</option> : null}
              {view.ruinOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
          <fieldset class="ui-mystery-group" aria-label="探索方式">
            <legend>探索方式</legend>
            {view.ruinApproachOptions.map((option) => (
              <label key={option.value} class="ui-mystery-choice">
                <input
                  type="radio"
                  name="mystery-ruin-approach"
                  value={option.value}
                  checked={option.checked}
                  onChange={() => patchControls({ ruinApproach: option.value as RuinApproach })}
                />
                {option.label}
              </label>
            ))}
          </fieldset>
          <p class="ui-mystery-hint">封存文物目前无法取得；确认框会先显示引擎预检的同源概率再允许确认。</p>
          {errorsFor('explore_ruin').length > 0 ? (
            <ul class="ui-mystery-form-errors" role="alert">
              {errorsFor('explore_ruin').map((message, index) => <li key={index}>{message}</li>)}
            </ul>
          ) : null}
          <ControlButton
            id="mystery-explore-confirm"
            control={MYSTERY_CONTROLS.exploreRuin}
            variant="primary"
            reason={view.actions.exploreRuin.enabled ? null : (view.actions.exploreRuin.reasonText ?? '当前不可用。')}
            onClick={submitExplore}
          >
            探索遗迹
          </ControlButton>
        </Card>
      ) : null}

      {showCards ? (
        <Card title="对抗异兽" class="ui-mystery-operation" id="mystery-confront-creature">
          <div class="ui-field">
            <label class="ui-field-label" for="mystery-creature-select">异兽</label>
            <select
              id="mystery-creature-select"
              class="ui-field-input"
              value={view.selectedCreatureId}
              onChange={(event) => patchControls({ creatureId: event.currentTarget.value })}
            >
              {view.creatureOptions.length === 0 ? <option value="">（暂无可选异兽）</option> : null}
              {view.creatureOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
          <fieldset class="ui-mystery-group" aria-label="对抗方式">
            <legend>对抗方式</legend>
            {view.creatureApproachOptions.map((option) => (
              <label key={option.value} class="ui-mystery-choice">
                <input
                  type="radio"
                  name="mystery-creature-approach"
                  value={option.value}
                  checked={option.checked}
                  onChange={() => patchControls({ creatureApproach: option.value as CreatureApproach })}
                />
                {option.label}
              </label>
            ))}
          </fieldset>
          {errorsFor('confront_creature').length > 0 ? (
            <ul class="ui-mystery-form-errors" role="alert">
              {errorsFor('confront_creature').map((message, index) => <li key={index}>{message}</li>)}
            </ul>
          ) : null}
          <ControlButton
            id="mystery-confront-confirm"
            control={MYSTERY_CONTROLS.confrontCreature}
            variant="primary"
            reason={view.actions.confrontCreature.enabled
              ? null
              : (view.actions.confrontCreature.reasonText ?? '当前不可用。')}
            onClick={submitConfront}
          >
            对抗异兽
          </ControlButton>
        </Card>
      ) : null}

      {showCards ? (
        <Card title="缔结契约" class="ui-mystery-operation" id="mystery-offer-pact">
          <div class="ui-field">
            <label class="ui-field-label" for="mystery-pact-kind">契约种类</label>
            <select
              id="mystery-pact-kind"
              class="ui-field-input"
              value={view.pactKind}
              onChange={(event) => patchControls({ pactKind: event.currentTarget.value as PactKind })}
            >
              {view.pactKindOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
          <fieldset class="ui-mystery-group" aria-label="庇护者种类">
            <legend>庇护者种类</legend>
            {view.patronKindOptions.map((option) => (
              <label key={option.value} class="ui-mystery-choice">
                <input
                  type="radio"
                  name="mystery-patron-kind"
                  value={option.value}
                  checked={option.checked}
                  onChange={() => patchControls({ patronKind: option.value as PatronKind, patronId: '' })}
                />
                {option.label}
              </label>
            ))}
          </fieldset>
          <div class="ui-field">
            <label class="ui-field-label" for="mystery-patron-select">庇护者</label>
            <select
              id="mystery-patron-select"
              class="ui-field-input"
              value={view.selectedPatronId}
              onChange={(event) => patchControls({ patronId: event.currentTarget.value })}
            >
              {view.patronOptions.length === 0 ? <option value="">（暂无可选庇护者）</option> : null}
              {view.patronOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
          <div class="ui-field">
            <label class="ui-field-label" for="mystery-settlement-select">扣款定居点</label>
            <select
              id="mystery-settlement-select"
              class="ui-field-input"
              value={view.selectedSettlementId}
              onChange={(event) => patchControls({ settlementId: event.currentTarget.value })}
            >
              {view.settlementOptions.length === 0 ? <option value="">（暂无可选定居点）</option> : null}
              {view.settlementOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
            {view.settlementsNote !== null ? (
              <p class="ui-mystery-hint" role="status">{view.settlementsNote}</p>
            ) : null}
          </div>
          {errorsFor('offer_pact').length > 0 ? (
            <ul class="ui-mystery-form-errors" role="alert">
              {errorsFor('offer_pact').map((message, index) => <li key={index}>{message}</li>)}
            </ul>
          ) : null}
          <ControlButton
            id="mystery-offer-confirm"
            control={MYSTERY_CONTROLS.offerPact}
            variant="primary"
            reason={view.actions.offerPact.enabled ? null : (view.actions.offerPact.reasonText ?? '当前不可用。')}
            onClick={submitOffer}
          >
            缔结契约
          </ControlButton>
        </Card>
      ) : null}

      {showCards ? (
        <Card title="解除契约" class="ui-mystery-operation" id="mystery-break-pact">
          <div class="ui-field">
            <label class="ui-field-label" for="mystery-break-pact-select">契约</label>
            <select
              id="mystery-break-pact-select"
              class="ui-field-input"
              value={view.selectedPactId}
              onChange={(event) => patchControls({ breakPactId: event.currentTarget.value })}
            >
              {view.pactOptions.length === 0 ? <option value="">（暂无可选契约）</option> : null}
              {view.pactOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
          {errorsFor('break_pact').length > 0 ? (
            <ul class="ui-mystery-form-errors" role="alert">
              {errorsFor('break_pact').map((message, index) => <li key={index}>{message}</li>)}
            </ul>
          ) : null}
          <ControlButton
            id="mystery-break-confirm"
            control={MYSTERY_CONTROLS.breakPact}
            variant="primary"
            reason={view.actions.breakPact.enabled ? null : (view.actions.breakPact.reasonText ?? '当前不可用。')}
            onClick={submitBreak}
          >
            解除契约
          </ControlButton>
        </Card>
      ) : null}

      {showCards ? (
        <Card title="移交器物" class="ui-mystery-operation" id="mystery-transfer-artifact">
          <div class="ui-field">
            <label class="ui-field-label" for="mystery-artifact-select">器物（受控角色持有）</label>
            <select
              id="mystery-artifact-select"
              class="ui-field-input"
              value={view.selectedArtifactId}
              onChange={(event) => patchControls({ transferArtifactId: event.currentTarget.value })}
            >
              {view.artifactOptions.length === 0 ? <option value="">（受控角色当前未持有器物）</option> : null}
              {view.artifactOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
          <div class="ui-field">
            <label class="ui-field-label" for="mystery-recipient-select">接收人</label>
            <select
              id="mystery-recipient-select"
              class="ui-field-input"
              value={view.selectedRecipientId}
              onChange={(event) => patchControls({ recipientCharacterId: event.currentTarget.value })}
            >
              {view.recipientOptions.length === 0 ? <option value="">（暂无可选接收人）</option> : null}
              {view.recipientOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
            {view.recipientsNote !== null ? (
              <p class="ui-mystery-hint" role="status">{view.recipientsNote}</p>
            ) : null}
          </div>
          {errorsFor('transfer_artifact').length > 0 ? (
            <ul class="ui-mystery-form-errors" role="alert">
              {errorsFor('transfer_artifact').map((message, index) => <li key={index}>{message}</li>)}
            </ul>
          ) : null}
          <ControlButton
            id="mystery-transfer-confirm"
            control={MYSTERY_CONTROLS.transferArtifact}
            variant="primary"
            reason={view.actions.transferArtifact.enabled
              ? null
              : (view.actions.transferArtifact.reasonText ?? '当前不可用。')}
            onClick={submitTransfer}
          >
            移交器物
          </ControlButton>
        </Card>
      ) : null}

      {showCards ? (
        <Card title="进入灵域" class="ui-mystery-operation" id="mystery-enter-realm">
          <div class="ui-field">
            <label class="ui-field-label" for="mystery-realm-select">灵域</label>
            <select
              id="mystery-realm-select"
              class="ui-field-input"
              value={view.selectedRealmId}
              onChange={(event) => patchControls({ enterRealmId: event.currentTarget.value })}
            >
              {view.realmOptions.length === 0 ? <option value="">（暂无可选灵域）</option> : null}
              {view.realmOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
          <p class="ui-mystery-hint">进入后每月分别判定「受困」与「通过试炼」两条同源条件概率（不相乘不归一）；确认框预检会先显示再允许确认。</p>
          {errorsFor('enter_realm').length > 0 ? (
            <ul class="ui-mystery-form-errors" role="alert">
              {errorsFor('enter_realm').map((message, index) => <li key={index}>{message}</li>)}
            </ul>
          ) : null}
          <ControlButton
            id="mystery-enter-confirm"
            control={MYSTERY_CONTROLS.enterRealm}
            variant="primary"
            reason={view.actions.enterRealm.enabled ? null : (view.actions.enterRealm.reasonText ?? '当前不可用。')}
            onClick={submitEnter}
          >
            进入灵域
          </ControlButton>
        </Card>
      ) : null}

      {showCards ? (
        <Card title="离开灵域" class="ui-mystery-operation" id="mystery-leave-realm">
          <div class="ui-field">
            <label class="ui-field-label" for="mystery-leave-realm-select">当前所在灵域</label>
            <select
              id="mystery-leave-realm-select"
              class="ui-field-input"
              value={view.selectedLeaveRealmId}
              onChange={(event) => patchControls({ leaveRealmId: event.currentTarget.value })}
            >
              {view.leaveRealmOptions.length === 0 ? <option value="">（受控角色当前不在任何灵域中）</option> : null}
              {view.leaveRealmOptions.map((option) => (
                <option key={option.value} value={option.value}>{option.label}</option>
              ))}
            </select>
          </div>
          {errorsFor('leave_realm').length > 0 ? (
            <ul class="ui-mystery-form-errors" role="alert">
              {errorsFor('leave_realm').map((message, index) => <li key={index}>{message}</li>)}
            </ul>
          ) : null}
          <ControlButton
            id="mystery-leave-confirm"
            control={MYSTERY_CONTROLS.leaveRealm}
            variant="primary"
            reason={view.actions.leaveRealm.enabled ? null : (view.actions.leaveRealm.reasonText ?? '当前不可用。')}
            onClick={submitLeave}
          >
            离开灵域
          </ControlButton>
        </Card>
      ) : null}

      {result !== null ? (
        <Card title={result.title} class="ui-mystery-result">
          <p class="ui-mystery-result-summary" role="status">{result.summaryText}</p>
          {result.events.length > 0 ? (
            <ul class="ui-mystery-result-events">
              {result.events.map((event) => (
                <li key={event.eventId} class="ui-mystery-result-event">
                  <strong>{event.title}</strong>
                  {event.detail.length > 0 ? `：${event.detail}` : ''}
                </li>
              ))}
            </ul>
          ) : null}
        </Card>
      ) : null}

      {dialog !== null ? (
        <IntentDialog
          id={dialog.id}
          intent={dialog.intent}
          title={dialog.title}
          action={dialog.action}
          costText={dialog.costText}
          preflight={guardedPreflight}
          execute={actions.execute}
          currentRevision={revision}
          onClose={() => setDialog(null)}
          onExecuted={(outcome) => {
            setLastOutcome({ intent: dialog.intent, outcome });
            setDialog(null);
            setRetryTick((tick) => tick + 1);
          }}
        />
      ) : null}

      {readOnly !== null ? (
        <Dialog
          id="mystery-new-world-dialog"
          open={newWorldConfirmOpen}
          title={readOnly.confirmTitle}
          description={readOnly.confirmDescription}
          cancelLabel="取消"
          confirmLabel={readOnly.confirmLabel}
          onCancel={() => setNewWorldConfirmOpen(false)}
          onConfirm={() => {
            setNewWorldConfirmOpen(false);
            actions.navigate(readOnly.targetHash);
          }}
        />
      ) : null}
    </div>
  );
}
