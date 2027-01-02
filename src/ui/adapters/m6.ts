/**
 * M11 M6 (career + civilization) UI port adapter (design §5.1–§5.2, §5.6, D57/D58).
 *
 * The only M6 UI adapter allowed to talk to the M6 worker client and the
 * persistent catalog. Composes:
 * - `UiM6EngineClient` (single live worker world, native M6 commands + ui.read.v1);
 * - the UI metadata catalog (`shinobi-ui-catalog-v1`);
 * - the `shinobi-ui-save` v1 envelope (8 MiB native payload bound);
 * - the existing `createWorldLock` single-writer lock.
 *
 * Pages send typed intents without command/actor/revision ids: this adapter
 * builds native commands (actor + expectedRevision + deterministic command id)
 * at execution time. Writes are serialized one at a time; reads and preflight
 * stay store-free and never write state, history, RNG or storage. Preflight
 * uses the worker `ui.read.v1` channel and keeps M10's revision/epoch checks.
 */
import {
  openUiCatalog,
  type UiCatalogStore,
} from '../../persistence/uiCatalog';
import {
  createWorldLock,
  type WorldLockPort,
  type WorldLockState,
} from '../../persistence/worldLock';
import {
  m6EventLine,
  m6EventNamingFor,
  m6EventTypeLabel,
  m6RejectionText,
} from '../../app/m6App';
import type {
  AdvanceOutcome,
  CapabilityLabel,
  ChroniclePageDto,
  ChroniclePageQuery,
  CreateWorldInput,
  DashboardDto,
  IntentOutcome,
  LockState,
  ManageOp,
  ManageOutcome,
  NarrativeEventDto,
  PeoplePageDto,
  PeoplePageQuery,
  PersonDetailDto,
  PersonDetailOptions,
  PreflightOdds,
  PreflightResult,
  SessionScope,
  UiCatalogEntryV1,
} from '../model';
import type { DomainDto, DomainKind, DomainQuery } from '../domains';
import { DOMAIN_KINDS } from '../domains';
import { INTENT_CAPABILITY_TABLE, type UiIntent } from '../intents';
import type { DataStatus, PortResult, UiPort } from './port';
import type { ImportPreview as ModelImportPreview } from './port';
import { createCatalogAdapter } from './catalog';
import {
  UI_LEGACY_ENTRY_HINT,
  UI_M6_CAPABILITIES,
  uiFailureNextStep,
} from './labels';
import {
  UiSaveFormatError,
  parseUiSaveEnvelope,
  serializeUiSaveEnvelope,
  uiSaveFileName,
  validateNativePayload,
} from './portable';
import { buildM6Domain, type M6DomainSource, type M6DomainState } from './m6Domains';
import {
  createUiM6EngineClient,
  type UiM6ClientPort,
  type UiM6ReadContext,
  type UiM6Result,
} from '../../workers/uiM6EngineClient';
import type { M6AdvanceCommand, M6AdvanceProgress, M6NonAdvanceCommand } from '../../workers/m6Protocol';
import type { UiReadKind, UiReadScope } from '../../workers/uiReadProtocol';
import { validateUiReadValue } from '../../workers/uiReadQueries';
import type { UiEnginePreflightValue } from '../../workers/uiEngineTransport';

/** M6 has no branches; the UI scope always uses this fixed branch id. */
export const UI_M6_BRANCH_ID = 'main';
export const UI_M6_ADVANCE_MAX_MONTHS = 600;
export const UI_M6_LABEL_MAX_LENGTH = 40;

/** Deterministic command id for a UI advance (fixed for a given revision/months pair). */
export function uiM6AdvanceCommandId(expectedRevision: number, months: number): string {
  return `ui-adv-${expectedRevision}-${months}`;
}

function stableIntentHash(text: string): string {
  let hash = 0x811c9dc5;
  for (let index = 0; index < text.length; index += 1) {
    hash ^= text.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(16).padStart(8, '0');
}

/** Deterministic command id for an intent at a given revision (pages never supply ids). */
export function uiIntentCommandId(scope: SessionScope, revision: number, intent: UiIntent): string {
  return `ui-${scope.engine}-${intent.kind}-${revision}-${stableIntentHash(JSON.stringify(intent))}`;
}

/** `UiPort` plus the session lock state the action layer reads back from the adapter. */
export interface M6UiPort extends UiPort {
  lockState(scope: SessionScope): LockState;
}

export interface M6UiPortOptions {
  readonly client?: UiM6ClientPort;
  readonly clientFactory?: () => UiM6ClientPort;
  readonly catalog?: UiCatalogStore;
  readonly indexedDB?: IDBFactory;
  readonly worldLock?: WorldLockPort;
  readonly timeoutMs?: number;
}

type CreateWorldValue = Extract<Awaited<ReturnType<UiM6ClientPort['create']>>, { readonly ok: true }>['value'];
type SaveOutcome = Extract<Awaited<ReturnType<UiM6ClientPort['save']>>, { readonly ok: true }>['value'];
type AdvanceValue = Extract<Awaited<ReturnType<UiM6ClientPort['advance']>>, { readonly ok: true }>['value'];

interface ActiveAdvance {
  readonly scope: SessionScope;
  readonly commandId: string;
  readonly promise: Promise<UiM6Result<AdvanceValue>>;
}

interface CurrentSession {
  readonly scope: SessionScope;
  revision: number;
  dashboard: DashboardDto | null;
}

interface UiReadScopeLike {
  readonly engine: string;
  readonly worldId: string;
  readonly branchId: string;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown, max = 64): value is string {
  return typeof value === 'string' && value.length >= 1 && value.length <= max;
}

function sameScope(left: SessionScope, right: SessionScope): boolean {
  return left.engine === right.engine
    && left.worldId === right.worldId
    && left.branchId === right.branchId;
}

function scopeMatchesDto(dtoScope: UiReadScopeLike, scope: SessionScope): boolean {
  return dtoScope.engine === scope.engine
    && dtoScope.worldId === scope.worldId
    && dtoScope.branchId === scope.branchId;
}

function portFailure<T>(
  code: string,
  dataStatus: DataStatus,
  message: string,
  nextStep?: string,
): PortResult<T> {
  return {
    ok: false,
    code,
    dataStatus,
    message,
    nextStep: nextStep ?? uiFailureNextStep(dataStatus, code),
  };
}

function portFailureFromClient<T>(
  failure: { readonly code: string; readonly message: string; readonly dataStatus: 'unknown' | 'unchanged' },
  prefix?: string,
): PortResult<T> {
  const dataStatus: DataStatus = failure.dataStatus === 'unknown' ? 'unknown' : 'unchanged';
  const message = prefix === undefined
    ? (failure.message.length > 0 ? failure.message : '引擎操作失败')
    : `${prefix}：${failure.message.length > 0 ? failure.message : '引擎操作失败'}`;
  return portFailure(failure.code, dataStatus, message);
}

function validateLabel(label: string, field: string): string | null {
  if (typeof label !== 'string') return `${field} 必须为文本`;
  const trimmed = label.trim();
  if (trimmed.length < 1 || trimmed.length > UI_M6_LABEL_MAX_LENGTH) {
    return `${field} 长度必须为 1..${UI_M6_LABEL_MAX_LENGTH} 个字符`;
  }
  return null;
}

function intentSupportedByM6(kind: string): boolean {
  return INTENT_CAPABILITY_TABLE.some((entry) =>
    entry.kind === kind && (entry.engines as readonly string[]).includes('m6'));
}

interface BuildFailure {
  readonly ok: false;
  readonly code: string;
  readonly message: string;
}

interface BuildSuccess {
  readonly ok: true;
  readonly command: M6NonAdvanceCommand;
}

function invalidIntent(message: string): BuildFailure {
  return { ok: false, code: 'INVALID_REQUEST', message };
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function validCombatOrders(value: unknown): boolean {
  if (!Array.isArray(value) || value.length < 1 || value.length > 8) return false;
  for (const rule of value) {
    if (!isRecord(rule) || !isRecord(rule.condition)) return false;
    if (typeof rule.actionId !== 'string') return false;
    if (rule.actionId === 'strike') {
      if (typeof rule.techniqueId !== 'string' || rule.techniqueId.length === 0) return false;
    } else if (rule.techniqueId !== null && rule.techniqueId !== undefined) {
      return false;
    }
  }
  const last = value[value.length - 1] as { condition: { kind?: unknown }; actionId?: unknown };
  return last.condition.kind === 'always' && last.actionId === 'guard';
}

/**
 * Builds the native M6 command for one typed intent. `actorId`, `revision`
 * and the deterministic command id are supplied by the adapter only.
 * Malformed or unsupported intents are rejected before any worker call, with
 * the same failure for execute and preflight (parity).
 */
export function buildM6IntentCommand(
  intent: UiIntent,
  scope: SessionScope,
  actorId: string,
  revision: number,
): BuildSuccess | BuildFailure {
  if (!isRecord(intent) || typeof intent.kind !== 'string') {
    return invalidIntent('行动意图无效。');
  }
  if (!intentSupportedByM6(intent.kind)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_INTENT',
      message: `当前「生涯与天下」世界不支持该行动（${intent.kind}）；未发往引擎。`,
    };
  }
  const commandId = uiIntentCommandId(scope, revision, intent);
  const envelope = { commandId, actorId, expectedRevision: revision };
  let kind: string;
  let payload: Record<string, unknown>;
  switch (intent.kind) {
    case 'start_free_travel':
      if (!isNonEmptyString(intent.destinationProvinceId)) return invalidIntent('旅行目的地无效。');
      kind = 'start_free_travel';
      payload = { actingCharacterId: actorId, destinationProvinceId: intent.destinationProvinceId };
      break;
    case 'start_travel':
      if (!isNonEmptyString(intent.contractId)) return invalidIntent('合约编号无效。');
      kind = 'start_travel';
      payload = { actingCharacterId: actorId, contractId: intent.contractId };
      break;
    case 'start_training':
      if (!isNonEmptyString(intent.skillId)) return invalidIntent('训练技能无效。');
      kind = 'start_training';
      payload = { actingCharacterId: actorId, skillId: intent.skillId };
      break;
    case 'start_teaching':
      if (!isNonEmptyString(intent.teacherId) || !isNonEmptyString(intent.learnerId) || !isNonEmptyString(intent.skillId)) {
        return invalidIntent('传授意图缺少教师、学员或技能。');
      }
      kind = 'start_teaching';
      payload = { teacherId: intent.teacherId, learnerId: intent.learnerId, skillId: intent.skillId };
      break;
    case 'create_contract':
      if (!isNonEmptyString(intent.issuerAccountId)
        || !isNonEmptyString(intent.rewardResourceId)
        || !Number.isInteger(intent.deadlineMonthIndex) || intent.deadlineMonthIndex < 0
        || !Number.isInteger(intent.rewardQuantity) || intent.rewardQuantity < 1
        || !isRecord(intent.objective)) {
        return invalidIntent('发合约意图字段无效。');
      }
      kind = 'create_contract';
      payload = {
        actingCharacterId: actorId,
        issuerAccountId: intent.issuerAccountId,
        objective: intent.objective,
        deadlineMonthIndex: intent.deadlineMonthIndex,
        rewardResourceId: intent.rewardResourceId,
        rewardQuantity: intent.rewardQuantity,
      };
      break;
    case 'accept_contract':
    case 'cancel_contract':
      if (!isNonEmptyString(intent.contractId)) return invalidIntent('合约编号无效。');
      kind = intent.kind;
      payload = { actingCharacterId: actorId, contractId: intent.contractId };
      break;
    case 'transfer_resources':
      if (!isNonEmptyString(intent.sourceAccountId)
        || !isNonEmptyString(intent.destinationAccountId)
        || !isNonEmptyString(intent.resourceId)
        || !Number.isInteger(intent.quantity) || intent.quantity < 1) {
        return invalidIntent('资源转移意图字段无效。');
      }
      if ((intent.contractId === undefined) !== (intent.deliveryId === undefined)) {
        return invalidIntent('关联合约的交付必须同时提供 contractId 与 deliveryId。');
      }
      kind = 'transfer_resources';
      payload = {
        actingCharacterId: actorId,
        sourceAccountId: intent.sourceAccountId,
        destinationAccountId: intent.destinationAccountId,
        resourceId: intent.resourceId,
        quantity: intent.quantity,
        ...(intent.contractId === undefined ? {} : { contractId: intent.contractId, deliveryId: intent.deliveryId }),
      };
      break;
    case 'start_combat': {
      const allyIds = [...intent.allyIds];
      const opponentIds = [...intent.opponentIds];
      if (!isNonEmptyString(intent.arenaId)
        || (intent.mode !== 'sparring' && intent.mode !== 'hostile')
        || !isRecord(intent.objective)
        || !isStringArray(allyIds) || allyIds.length < 1 || allyIds.length > 3
        || new Set(allyIds).size !== allyIds.length
        || !isStringArray(opponentIds) || opponentIds.length < 1 || opponentIds.length > 3
        || new Set(opponentIds).size !== opponentIds.length
        || allyIds.some((id) => opponentIds.includes(id))
        || !allyIds.includes(actorId)
        || !validCombatOrders(intent.orders)) {
        return invalidIntent('交锋意图字段无效（需包含受控角色、互不重叠的队伍与以 guard 收尾的命令）。');
      }
      kind = 'start_combat';
      payload = {
        arenaId: intent.arenaId,
        mode: intent.mode,
        objective: intent.objective,
        allyIds,
        opponentIds,
        ordersByCharacterId: { [actorId]: intent.orders },
        interruptionPolicy: intent.interruptionPolicy,
      };
      break;
    }
    case 'avoid_conflict':
      if (!isNonEmptyString(intent.opponentCharacterId)) return invalidIntent('回避对象无效。');
      kind = 'avoid_conflict';
      payload = { actingCharacterId: actorId, opponentCharacterId: intent.opponentCharacterId };
      break;
    case 'attempt_escape':
      if (!isNonEmptyString(intent.captiveCharacterId)) return invalidIntent('俘虏编号无效。');
      if (intent.captiveCharacterId !== actorId) {
        return invalidIntent('只有被俘的受控角色可以尝试逃脱。');
      }
      kind = 'attempt_escape';
      payload = { captiveCharacterId: intent.captiveCharacterId };
      break;
    case 'release_captive':
      if (!isNonEmptyString(intent.captiveCharacterId)) return invalidIntent('俘虏编号无效。');
      kind = 'release_captive';
      payload = { captiveCharacterId: intent.captiveCharacterId };
      break;
    case 'set_delegation':
      if (!isNonEmptyString(intent.officeId)
        || !isNonEmptyString(intent.delegateId)
        || !isStringArray(intent.permissions) || intent.permissions.length < 1
        || !(intent.expiresMonthIndex === null || (Number.isInteger(intent.expiresMonthIndex) && intent.expiresMonthIndex >= 0))) {
        return invalidIntent('授权意图字段无效。');
      }
      kind = 'set_delegation';
      payload = {
        actingCharacterId: actorId,
        officeId: intent.officeId,
        delegateId: intent.delegateId,
        permissions: intent.permissions,
        expiresMonthIndex: intent.expiresMonthIndex,
      };
      break;
    case 'revoke_delegation':
      if (!isNonEmptyString(intent.delegationId)) return invalidIntent('授权编号无效。');
      kind = 'revoke_delegation';
      payload = { actingCharacterId: actorId, delegationId: intent.delegationId };
      break;
    case 'found_village':
      if (!isNonEmptyString(intent.parentSettlementId)
        || !isNonEmptyString(intent.provinceId)
        || !isNonEmptyString(intent.governorCharacterId)) {
        return invalidIntent('建村意图字段无效。');
      }
      kind = 'found_village';
      payload = {
        actingCharacterId: actorId,
        parentSettlementId: intent.parentSettlementId,
        provinceId: intent.provinceId,
        governorCharacterId: intent.governorCharacterId,
      };
      break;
    case 'found_institution':
      if (!isNonEmptyString(intent.settlementId) || !isNonEmptyString(intent.blueprintId)) {
        return invalidIntent('建机构意图字段无效。');
      }
      kind = 'found_institution';
      payload = { actingCharacterId: actorId, settlementId: intent.settlementId, blueprintId: intent.blueprintId };
      break;
    case 'start_research':
      if (!isNonEmptyString(intent.institutionId) || !isNonEmptyString(intent.knowledgeId)) {
        return invalidIntent('研究意图字段无效。');
      }
      kind = 'start_research';
      payload = { actingCharacterId: actorId, institutionId: intent.institutionId, knowledgeId: intent.knowledgeId };
      break;
    case 'declare_war':
      if (!isNonEmptyString(intent.targetNationId)) return invalidIntent('宣战目标无效。');
      kind = 'declare_war';
      payload = { actingCharacterId: actorId, targetNationId: intent.targetNationId };
      break;
    case 'propose_peace':
      if (!isNonEmptyString(intent.warId)) return invalidIntent('战争编号无效。');
      kind = 'propose_peace';
      payload = { actingCharacterId: actorId, warId: intent.warId };
      break;
    case 'create_birth':
      if (!isNonEmptyString(intent.templateId)
        || !isNonEmptyString(intent.locationId)
        || !isStringArray(intent.biologicalParentIds)
        || !isStringArray(intent.socialParentIds)) {
        return invalidIntent('出生意图字段无效。');
      }
      kind = 'create_birth';
      payload = {
        templateId: intent.templateId,
        locationId: intent.locationId,
        biologicalParentIds: [...intent.biologicalParentIds],
        socialParentIds: [...intent.socialParentIds],
      };
      break;
    case 'set_focus':
      if (!(intent.characterId === null || isNonEmptyString(intent.characterId))) {
        return invalidIntent('焦点角色无效。');
      }
      kind = 'set_focus';
      payload = { characterId: intent.characterId };
      break;
    case 'set_sandbox_settings':
      if (!Number.isInteger(intent.lifespanScaleBp)) return invalidIntent('寿命倍率无效。');
      kind = 'set_sandbox_settings';
      payload = { actingCharacterId: actorId, lifespanScaleBp: intent.lifespanScaleBp };
      break;
    default:
      return {
        ok: false,
        code: 'UNSUPPORTED_INTENT',
        message: `当前「生涯与天下」世界不支持该行动（${String((intent as { kind?: unknown }).kind)}）；未发往引擎。`,
      };
  }
  return {
    ok: true,
    command: { ...envelope, kind, payload } as unknown as M6NonAdvanceCommand,
  };
}

function participantIds(event: { readonly participants?: unknown }): readonly string[] {
  const raw = event.participants;
  if (!Array.isArray(raw)) return [];
  const ids = new Set<string>();
  for (const participant of raw) {
    if (typeof participant === 'string') {
      ids.add(participant);
      continue;
    }
    if (isRecord(participant) && participant.kind === 'character' && typeof participant.id === 'string') {
      ids.add(participant.id);
    }
  }
  return [...ids].sort();
}

function toNarrativeEvent(
  event: unknown,
  state: M6DomainState,
): NarrativeEventDto {
  const record = isRecord(event) ? event : {};
  const eventId = typeof record.id === 'string' ? record.id : '';
  const sequence = typeof record.sequence === 'number' ? record.sequence : 0;
  const month = typeof record.monthIndex === 'number' ? record.monthIndex : 0;
  const type = typeof record.type === 'string' ? record.type : 'unknown';
  const like = {
    type,
    sequence,
    monthIndex: month,
    ...(record.payload === undefined ? {} : { payload: record.payload }),
  };
  return {
    eventId,
    sequence,
    month,
    type,
    title: m6EventTypeLabel(like),
    detail: m6EventLine(like, m6EventNamingFor(state)),
    characterIds: participantIds(record),
  };
}

/** Optional D61 preflight wire fields read defensively (old wire has status/code only). */
function wireCaution(value: UiEnginePreflightValue): string | null {
  const caution = (value as unknown as { readonly caution?: unknown }).caution;
  return typeof caution === 'string' && caution.length > 0 ? caution : null;
}

/** D61: wire carries codes only; fixed zh-CN sentences live in the UI layer. */
function cautionText(code: string): string {
  if (code === 'ARTIFACT_HOLDER_CAP') {
    return '满持有者：只有掷出遗物时才会因持有名额上限被拒绝；其余结果不受影响。';
  }
  return '引擎给出了固定提醒，请留意风险。';
}

function wireOdds(value: UiEnginePreflightValue): PreflightOdds | null {
  const odds = (value as unknown as { readonly odds?: unknown }).odds;
  if (!isRecord(odds) || typeof odds.kind !== 'string') return null;
  if (odds.kind === 'none') return { kind: 'none' };
  if (odds.kind === 'multi-step') return { kind: 'multi-step' };
  if (odds.kind === 'chance' && typeof odds.chanceBP === 'number') {
    return { kind: 'chance', chanceBP: odds.chanceBP };
  }
  if (odds.kind === 'outcomes' && Array.isArray(odds.outcomes)) {
    const outcomes = odds.outcomes.filter((entry): entry is { outcome: string; label: string; chanceBP: number } =>
      isRecord(entry)
      && typeof entry.outcome === 'string'
      && typeof entry.label === 'string'
      && typeof entry.chanceBP === 'number');
    if (outcomes.length === odds.outcomes.length) {
      return { kind: 'outcomes', outcomes };
    }
  }
  return null;
}

export function createM6UiPort(options: M6UiPortOptions = {}): M6UiPort {
  const injectedClient = options.client;
  const clientFactory = options.clientFactory
    ?? (injectedClient !== undefined
      ? () => injectedClient
      : () => createUiM6EngineClient(
          undefined,
          options.timeoutMs === undefined ? {} : { timeoutMs: options.timeoutMs },
        ));
  const catalogAdapter = createCatalogAdapter(
    options.catalog ?? openUiCatalog(
      options.indexedDB === undefined ? {} : { indexedDB: options.indexedDB },
    ),
  );
  const worldLock: WorldLockPort = options.worldLock
    ?? createWorldLock(
      typeof navigator === 'undefined' ? undefined : (navigator.locks ?? undefined),
    );

  let clientInstance: UiM6ClientPort | null = null;
  let current: CurrentSession | null = null;
  let readEpoch = 0;
  let sessionGeneration = 0;
  let activeAdvance: ActiveAdvance | null = null;
  let writeTail: Promise<void> = Promise.resolve();
  const lockStates = new Map<string, WorldLockState>();

  function lockKey(scope: SessionScope): string {
    return `${scope.worldId}:${scope.branchId}`;
  }

  function getClient(): UiM6ClientPort {
    if (clientInstance === null) clientInstance = clientFactory();
    return clientInstance;
  }

  function lockState(scope: SessionScope): LockState {
    const state = lockStates.get(lockKey(scope));
    if (state === 'owned') return 'owned';
    if (state === 'locked') return 'read-only';
    return 'unsupported';
  }

  function currentWriteBlocked<T>(): PortResult<T> | null {
    if (current === null) return null;
    const state = lockState(current.scope);
    if (state === 'owned') return null;
    if (state === 'read-only') {
      return portFailure(
        'LOCKED',
        'unchanged',
        '另一个标签页正在使用该世界：仅可查看读取，写操作已全部禁用。',
      );
    }
    return portFailure(
      'LOCK_UNAVAILABLE',
      'unchanged',
      '此浏览器不支持单写者锁：写操作已禁用，不会降级为多写者。',
    );
  }

  async function acquireLock(scope: SessionScope): Promise<void> {
    lockStates.clear();
    let state: WorldLockState;
    try {
      state = await worldLock.acquire(lockKey(scope));
    } catch {
      state = 'unavailable';
    }
    lockStates.set(lockKey(scope), state);
  }

  function toUiReadScope(scope: SessionScope): UiReadScope {
    return { engine: 'm6', worldId: scope.worldId, branchId: scope.branchId };
  }

  function readContext(scope: SessionScope): UiM6ReadContext {
    return {
      epoch: readEpoch,
      revision: current !== null && sameScope(current.scope, scope) ? current.revision : 0,
    };
  }

  async function readDashboardFor(
    scope: SessionScope,
    expectedRevision: number,
    epoch: number,
  ): Promise<PortResult<{ revision: number; dashboard: DashboardDto }>> {
    const result = await getClient().read('dashboard', toUiReadScope(scope), undefined, {
      epoch,
      revision: expectedRevision,
    });
    if (!result.ok) return portFailureFromClient(result, '读取近况失败');
    const validation = validateUiReadValue('dashboard', result.value.value);
    if (!validation.ok) {
      return portFailure('PROTOCOL_ERROR', 'unchanged', `读取近况投影无效：${validation.message}`);
    }
    const dashboard = result.value.value as DashboardDto;
    if (!scopeMatchesDto(dashboard.scope, scope)) {
      return portFailure('STALE', 'unchanged', '读取响应的世界作用域与请求不一致。');
    }
    if (result.value.revision < expectedRevision) {
      return portFailure('STALE', 'unchanged', '读取响应版本落后于当前世界。');
    }
    if (current !== null && sameScope(current.scope, scope) && result.value.revision >= current.revision) {
      current.revision = result.value.revision;
      current.dashboard = dashboard;
    }
    return { ok: true, value: { revision: result.value.revision, dashboard } };
  }

  async function readKind<T>(
    kind: Exclude<UiReadKind, 'dashboard' | 'world' | 'preflight'>,
    scope: SessionScope,
    payload: unknown,
  ): Promise<PortResult<T>> {
    if (scope === null || typeof scope !== 'object' || scope.engine !== 'm6'
      || typeof scope.worldId !== 'string' || typeof scope.branchId !== 'string') {
      return portFailure('UNSUPPORTED_ENGINE', 'unchanged', 'M6 适配器仅支持 M6 世界读取。');
    }
    const result = await getClient().read(kind, toUiReadScope(scope), payload, readContext(scope));
    if (!result.ok) return portFailureFromClient(result, '读取失败');
    const validation = validateUiReadValue(kind, result.value.value);
    if (!validation.ok) {
      return portFailure('PROTOCOL_ERROR', 'unchanged', `读取投影无效：${validation.message}`);
    }
    const value = result.value.value;
    if (value !== null) {
      if (!isRecord(value) || !isRecord(value.scope) || !scopeMatchesDto(value.scope as unknown as UiReadScopeLike, scope)) {
        return portFailure('STALE', 'unchanged', '读取响应的世界作用域与请求不一致。');
      }
    }
    if (current !== null && sameScope(current.scope, scope) && result.value.revision >= current.revision) {
      current.revision = result.value.revision;
    }
    return { ok: true, value: value as T };
  }

  async function readWorldFor(
    scope: SessionScope,
  ): Promise<PortResult<{ source: M6DomainSource; revision: number; state: M6DomainState }>> {
    const result = await getClient().read('world', toUiReadScope(scope), undefined, readContext(scope));
    if (!result.ok) return portFailureFromClient(result, '读取领域数据失败');
    const validation = validateUiReadValue('world', result.value.value);
    if (!validation.ok) {
      return portFailure('PROTOCOL_ERROR', 'unchanged', `读取领域投影无效：${validation.message}`);
    }
    const value = result.value.value as {
      readonly scope: UiReadScopeLike;
      readonly revision: number;
      readonly state: Readonly<Record<string, unknown>>;
      readonly queries: M6DomainSource['queries'];
    };
    if (!scopeMatchesDto(value.scope, scope)) {
      return portFailure('STALE', 'unchanged', '领域读取响应的世界作用域与请求不一致。');
    }
    const state = value.state as unknown as M6DomainState;
    if (current !== null && sameScope(current.scope, scope) && value.revision >= current.revision) {
      current.revision = value.revision;
    }
    return {
      ok: true,
      value: {
        source: { scope, revision: value.revision, state, queries: value.queries },
        revision: value.revision,
        state,
      },
    };
  }

  function enqueueWrite<T>(task: () => Promise<PortResult<T>>): Promise<PortResult<T>> {
    const generation = sessionGeneration;
    const run = writeTail.then(async (): Promise<PortResult<T>> => {
      if (generation !== sessionGeneration) {
        return portFailure('CLIENT_CLOSED', 'unchanged', '会话已切换，旧写操作已取消且未写入。');
      }
      return task();
    });
    writeTail = run.then(() => undefined, () => undefined);
    return run;
  }

  async function installSession(
    scope: SessionScope,
    revision: number,
  ): Promise<{ epoch: number }> {
    readEpoch += 1;
    sessionGeneration += 1;
    const epoch = readEpoch;
    lockStates.clear();
    current = { scope, revision, dashboard: null };
    await acquireLock(scope);
    return { epoch };
  }

  function sessionActor(): { readonly ok: true; readonly actorId: string } | BuildFailure {
    const actorId = current?.dashboard?.controlledCharacterId ?? null;
    if (actorId === null) {
      return { ok: false, code: 'NO_ACTOR', message: '当前没有可行动的受控角色（受控角色可能已死亡或尚未选定）。' };
    }
    return { ok: true, actorId };
  }

  function emptyDomainSource(scope: SessionScope | null, revision: number): M6DomainSource {
    return {
      scope,
      revision,
      state: {} as M6DomainState,
      queries: {
        nations: [],
        settlementsCivics: [],
        institutions: [],
        knowledge: [],
        research: [],
        wars: [],
      },
    };
  }

  async function readDomainImpl<K extends DomainKind>(
    scope: SessionScope | null,
    query: DomainQuery<K>,
  ): Promise<PortResult<DomainDto<K>>> {
    if (!isRecord(query) || typeof query.kind !== 'string'
      || !(DOMAIN_KINDS as readonly string[]).includes(query.kind)) {
      return portFailure('INVALID_QUERY', 'unchanged', '领域查询无效：缺少或未知的 kind。');
    }
    const sessionFree = query.kind === 'creation' || query.kind === 'mods'
      || query.kind === 'intel' || query.kind === 'lore';
    if (sessionFree) {
      if (query.kind === 'creation' || query.kind === 'mods') {
        const source = emptyDomainSource(null, 0);
        return { ok: true, value: buildM6Domain(source, query) };
      }
      if (current === null) {
        const source = emptyDomainSource(null, 0);
        return { ok: true, value: buildM6Domain(source, query) };
      }
      const world = await readWorldFor(current.scope);
      if (!world.ok) return world;
      return { ok: true, value: buildM6Domain({ ...world.value.source, scope: null }, query) };
    }
    if (scope === null
      || !isRecord(scope)
      || scope.engine !== 'm6'
      || typeof scope.worldId !== 'string'
      || typeof scope.branchId !== 'string') {
      return portFailure('UNSUPPORTED_ENGINE', 'unchanged', '该领域仅支持 M6 世界读取。');
    }
    if (current === null || !sameScope(current.scope, scope)) {
      return portFailure('STALE', 'unchanged', '当前会话不是该 M6 世界，领域读取已拒绝。');
    }
    const world = await readWorldFor(scope);
    if (!world.ok) return world;
    return { ok: true, value: buildM6Domain(world.value.source, query) };
  }

  return {
    capabilities(): readonly CapabilityLabel[] {
      return UI_M6_CAPABILITIES;
    },

    lockState,

    createWorld(input: CreateWorldInput): Promise<PortResult<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>> {
      return enqueueWrite(async () => {
        const blocked = currentWriteBlocked<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>();
        if (blocked !== null) return blocked;
        if (!isRecord(input) || input.engine !== 'm6') {
          return portFailure(
            'UNSUPPORTED_ENGINE',
            'unchanged',
            input !== null && typeof input === 'object' && (input as { engine?: unknown }).engine === 'm5'
              ? UI_LEGACY_ENTRY_HINT
              : 'M6 适配器仅支持创建 M6（生涯与天下）世界。',
          );
        }
        const seed = typeof input.seed === 'string' ? input.seed : '';
        if (seed.length < 1 || seed.length > 128) {
          return portFailure('INVALID_REQUEST', 'unchanged', '世界种子必须为 1..128 个字符。');
        }
        const professionId = input.professionId;
        if (professionId !== null && professionId !== undefined && typeof professionId !== 'string') {
          return portFailure('INVALID_REQUEST', 'unchanged', '初始职业无效。');
        }
        const created = await getClient().create(seed, professionId === undefined ? null : professionId);
        if (!created.ok) return portFailureFromClient(created, '创建世界失败');
        const world: CreateWorldValue = created.value;
        const scope: SessionScope = {
          engine: 'm6',
          worldId: world.worldId,
          branchId: UI_M6_BRANCH_ID,
        };
        const { epoch } = await installSession(scope, world.revision);
        const dash = await readDashboardFor(scope, world.revision, epoch);
        if (!dash.ok) {
          const dataStatus: DataStatus = dash.dataStatus === 'unknown' ? 'unknown' : 'saved';
          return portFailure(
            dash.code,
            dataStatus,
            `世界已创建并保存，但读取近况失败：${dash.message}`,
            dataStatus === 'unknown' ? uiFailureNextStep('unknown') : '世界已保存；可稍后重新读取近况，不会删除已提交世界。',
          );
        }
        return {
          ok: true,
          value: { scope, revision: dash.value.revision, dashboard: dash.value.dashboard },
        };
      });
    },

    loadWorld(scope: SessionScope): Promise<PortResult<{ revision: number; dashboard: DashboardDto }>> {
      return enqueueWrite(async () => {
        if (!isRecord(scope) || scope.engine !== 'm6'
          || typeof scope.worldId !== 'string' || scope.worldId.length < 1 || scope.worldId.length > 64
          || typeof scope.branchId !== 'string' || scope.branchId.length < 1 || scope.branchId.length > 128) {
          return portFailure(
            'UNSUPPORTED_ENGINE',
            'unchanged',
            isRecord(scope) && scope.engine === 'm5'
              ? UI_LEGACY_ENTRY_HINT
              : 'M6 适配器仅支持合法的 M6 世界作用域。',
          );
        }
        if (scope.branchId !== UI_M6_BRANCH_ID) {
          return portFailure('INVALID_REQUEST', 'unchanged', 'M6 世界没有分支（branchId 固定为 main）。');
        }
        const blocked = currentWriteBlocked<{ revision: number; dashboard: DashboardDto }>();
        if (blocked !== null) return blocked;
        const normalized: SessionScope = { engine: 'm6', worldId: scope.worldId, branchId: UI_M6_BRANCH_ID };
        const loaded = await getClient().load(normalized.worldId);
        if (!loaded.ok) return portFailureFromClient(loaded, '打开世界失败');
        const world = loaded.value;
        const { epoch } = await installSession(normalized, world.revision);
        const dash = await readDashboardFor(normalized, world.revision, epoch);
        if (!dash.ok) {
          const dataStatus: DataStatus = dash.dataStatus === 'unknown' ? 'unknown' : 'unchanged';
          return portFailure(dash.code, dataStatus, `世界已加载，但读取近况失败：${dash.message}`);
        }
        return { ok: true, value: { revision: dash.value.revision, dashboard: dash.value.dashboard } };
      });
    },

    advance(scope: SessionScope, months: number, onProgress?: (progress: { completed: number; total: number }) => void): Promise<PortResult<AdvanceOutcome>> {
      if (!Number.isInteger(months) || months < 1 || months > UI_M6_ADVANCE_MAX_MONTHS) {
        return Promise.resolve(portFailure(
          'INVALID_REQUEST',
          'unchanged',
          `推进月数必须是 1..${UI_M6_ADVANCE_MAX_MONTHS} 的整数。`,
        ));
      }
      return enqueueWrite(async () => {
        const blocked = currentWriteBlocked<AdvanceOutcome>();
        if (blocked !== null) return blocked;
        if (current === null || !sameScope(current.scope, scope)) {
          return portFailure('NO_WORLD', 'unchanged', '尚未打开该世界，无法推进月份。');
        }
        const actor = sessionActor();
        if (!actor.ok) return portFailure(actor.code, 'unchanged', actor.message);
        const commandId = uiM6AdvanceCommandId(current.revision, months);
        const command = {
          commandId,
          actorId: actor.actorId,
          expectedRevision: current.revision,
          kind: 'advance',
          payload: { months, interruptionPolicy: 'important-events' },
        } as unknown as M6AdvanceCommand;
        const advancePromise = getClient().advance(command, (progress: M6AdvanceProgress) => {
          onProgress?.({ completed: progress.completedMonths, total: progress.totalMonths });
        });
        activeAdvance = { scope: { ...scope }, commandId, promise: advancePromise };
        try {
          const result = await advancePromise;
          if (!result.ok) return portFailureFromClient(result, '推进月份失败');
          const outcome = result.value;
          if (outcome.status === 'rejected') {
            return portFailure(
              outcome.code,
              'unchanged',
              `推进被引擎拒绝：${m6RejectionText(outcome.code)}`,
              '未写入任何月份；可修正后重试或重新读取当前状态。',
            );
          }
          const expectedRevision = outcome.revision;
          const outcomeKind: AdvanceOutcome['outcome'] = outcome.status === 'interrupted'
            ? 'interrupted'
            : outcome.status === 'cancelled'
              ? 'cancelled'
              : 'completed';
          const pauseReason = outcome.status === 'interrupted' ? outcome.pauseReason : null;
          const beforeMonth = typeof current.dashboard?.month === 'number' ? current.dashboard.month : null;
          const dash = await readDashboardFor(scope, expectedRevision, readEpoch);
          if (!dash.ok) {
            const dataStatus: DataStatus = dash.dataStatus === 'unknown' ? 'unknown' : 'saved';
            return portFailure(
              dash.code,
              dataStatus,
              `推进已提交（已提交月份保留），但读取权威投影失败：${dash.message}`,
            );
          }
          const completedMonths = outcome.status === 'cancelled'
            ? outcome.monthsCompleted
            : outcome.status === 'interrupted' && beforeMonth !== null
              ? Math.max(0, dash.value.dashboard.month - beforeMonth)
              : months;
          return {
            ok: true,
            value: {
              revision: dash.value.revision,
              dashboard: dash.value.dashboard,
              outcome: outcomeKind,
              completedMonths,
              pauseReason,
            },
          };
        } finally {
          if (activeAdvance?.promise === advancePromise) activeAdvance = null;
        }
      });
    },

    async cancelAdvance(scope: SessionScope): Promise<PortResult<{ revision: number; dashboard: DashboardDto }>> {
      const active = activeAdvance;
      if (active === null || !sameScope(active.scope, scope)) {
        return portFailure('NOTHING_TO_CANCEL', 'unchanged', '当前没有正在进行的推进可取消。');
      }
      const blocked = currentWriteBlocked<{ revision: number; dashboard: DashboardDto }>();
      if (blocked !== null) return blocked;
      const cancelResult = await getClient().cancel(active.commandId);
      if (!cancelResult.ok) return portFailureFromClient(cancelResult, '取消推进失败');
      if (cancelResult.value !== true) {
        return portFailure('CANCEL_REFUSED', 'unchanged', '引擎未接受本次取消请求。');
      }
      const settled = await active.promise;
      if (!settled.ok) return portFailureFromClient(settled, '取消推进后等待终态失败');
      const outcome = settled.value;
      if (outcome.status === 'rejected') {
        return portFailure(outcome.code, 'unchanged', `推进被引擎拒绝：${m6RejectionText(outcome.code)}`);
      }
      const dash = await readDashboardFor(scope, outcome.revision, readEpoch);
      if (!dash.ok) {
        const dataStatus: DataStatus = dash.dataStatus === 'unknown' ? 'unknown' : 'unchanged';
        return portFailure(dash.code, dataStatus, `已请求取消，但读取权威投影失败：${dash.message}`);
      }
      return { ok: true, value: { revision: dash.value.revision, dashboard: dash.value.dashboard } };
    },

    saveWorld(scope: SessionScope, label: string): Promise<PortResult<{ savedAt: number }>> {
      return enqueueWrite(async () => {
        const labelError = validateLabel(label, '存档标签');
        if (labelError !== null) return portFailure('INVALID_REQUEST', 'unchanged', labelError);
        const blocked = currentWriteBlocked<{ savedAt: number }>();
        if (blocked !== null) return blocked;
        if (current === null || !sameScope(current.scope, scope)) {
          return portFailure('NO_WORLD', 'unchanged', '尚未打开该世界，无法保存。');
        }
        const saved = await getClient().save();
        if (!saved.ok) return portFailureFromClient(saved, '保存世界失败');
        const outcome: SaveOutcome = saved.value;
        current.revision = outcome.revision;
        return { ok: true, value: { savedAt: outcome.savedAtEpochMs } };
      });
    },

    async exportWorld(scope: SessionScope, label: string): Promise<PortResult<{ fileName: string; json: string }>> {
      if (!isRecord(scope) || scope.engine !== 'm6') {
        return portFailure(
          'UNSUPPORTED_ENGINE',
          'unchanged',
          isRecord(scope) && scope.engine === 'm5' ? UI_LEGACY_ENTRY_HINT : 'M6 适配器仅支持导出 M6 世界。',
        );
      }
      const labelError = validateLabel(label, '存档标签');
      if (labelError !== null) return portFailure('INVALID_REQUEST', 'unchanged', labelError);
      const exported = await getClient().exportPortable(scope.worldId);
      if (!exported.ok) return portFailureFromClient(exported, '导出存档失败');
      const text = exported.value;
      const payloadBytes = new TextEncoder().encode(text);
      if (payloadBytes.byteLength > 8 * 1024 * 1024) {
        return portFailure('EXPORT_TOO_LARGE', 'unchanged', `导出内容超过原生 8 MiB 上限（${payloadBytes.byteLength} 字节），本地存档仍可用。`);
      }
      const trimmedLabel = label.trim();
      try {
        const json = serializeUiSaveEnvelope({
          engine: 'm6',
          label: trimmedLabel,
          sourceBranchLabel: '主线',
          payloadBytes,
        });
        return { ok: true, value: { fileName: uiSaveFileName(trimmedLabel), json } };
      } catch (error) {
        if (error instanceof UiSaveFormatError) {
          return portFailure(error.code, 'unchanged', error.message);
        }
        return portFailure(
          'ENGINE_ERROR',
          'unchanged',
          `导出外层序列化失败：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    },

    async preflightImport(jsonText: string): Promise<PortResult<ModelImportPreview>> {
      const parsed = parseUiSaveEnvelope(jsonText);
      if (!parsed.ok) {
        return portFailure(
          parsed.code,
          'unchanged',
          parsed.message,
          parsed.code === 'UNSUPPORTED_ENGINE' ? UI_LEGACY_ENTRY_HINT : '未写入任何数据。',
        );
      }
      if (parsed.envelope.engine !== 'm6') {
        return portFailure(
          'UNSUPPORTED_ENGINE',
          'unchanged',
          `M6 适配器不能导入 ${parsed.envelope.engine} 存档；请使用对应引擎或旧入口。`,
          '未写入任何数据。',
        );
      }
      const validation = await validateNativePayload('m6', parsed.payloadBytes);
      if (!validation.ok) {
        return portFailure(
          validation.code,
          'unchanged',
          `导入预检失败：${validation.message}`,
          '文件不是有效的 M6 便携存档；未写入任何数据。',
        );
      }
      return {
        ok: true,
        value: {
          engine: 'm6',
          label: parsed.envelope.label,
          sourceBranchLabel: parsed.envelope.sourceBranchLabel,
          bytes: parsed.payloadBytes.byteLength,
        },
      };
    },

    importWorld(jsonText: string): Promise<PortResult<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>> {
      return enqueueWrite(async () => {
        const blocked = currentWriteBlocked<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>();
        if (blocked !== null) return blocked;
        const parsed = parseUiSaveEnvelope(jsonText);
        if (!parsed.ok) {
          return portFailure(
            parsed.code,
            'unchanged',
            parsed.message,
            parsed.code === 'UNSUPPORTED_ENGINE' ? UI_LEGACY_ENTRY_HINT : '未写入任何数据。',
          );
        }
        if (parsed.envelope.engine !== 'm6') {
          return portFailure(
            'UNSUPPORTED_ENGINE',
            'unchanged',
            `M6 适配器不能导入 ${parsed.envelope.engine} 存档；请使用对应引擎或旧入口。`,
            '未写入任何数据。',
          );
        }
        const validation = await validateNativePayload('m6', parsed.payloadBytes);
        if (!validation.ok) {
          return portFailure(
            validation.code,
            'unchanged',
            `导入失败：${validation.message}`,
            '文件未通过原生校验；未写入任何数据，也未替换当前会话。',
          );
        }
        let nativeText: string;
        try {
          nativeText = new TextDecoder('utf-8', { fatal: true }).decode(parsed.payloadBytes);
        } catch (error) {
          return portFailure(
            'IMPORT_INVALID_FORMAT',
            'unchanged',
            `导入失败：M6 存档不是有效的 UTF-8 文本（${error instanceof Error ? error.message : String(error)}）`,
          );
        }
        const imported = await getClient().importPortable(nativeText);
        if (!imported.ok) return portFailureFromClient(imported, '导入世界失败');
        const world = imported.value;
        const scope: SessionScope = {
          engine: 'm6',
          worldId: world.worldId,
          branchId: UI_M6_BRANCH_ID,
        };
        const { epoch } = await installSession(scope, world.revision);
        const dash = await readDashboardFor(scope, world.revision, epoch);
        if (!dash.ok) {
          const dataStatus: DataStatus = dash.dataStatus === 'unknown' ? 'unknown' : 'saved';
          return portFailure(
            dash.code,
            dataStatus,
            `世界已导入并保存，但读取近况失败：${dash.message}`,
            dataStatus === 'unknown' ? uiFailureNextStep('unknown') : '世界已保存；可稍后重新打开，不会删除已提交世界。',
          );
        }
        return {
          ok: true,
          value: { scope, revision: dash.value.revision, dashboard: dash.value.dashboard },
        };
      });
    },

    readPeople(scope: SessionScope, query: PeoplePageQuery): Promise<PortResult<PeoplePageDto>> {
      return readKind<PeoplePageDto>('people', scope, query);
    },

    readPerson(
      scope: SessionScope,
      characterId: string,
      personOptions: PersonDetailOptions,
    ): Promise<PortResult<PersonDetailDto | null>> {
      return readKind<PersonDetailDto | null>('person', scope, {
        characterId,
        developer: personOptions?.developer === true,
      });
    },

    readChronicle(scope: SessionScope, query: ChroniclePageQuery): Promise<PortResult<ChroniclePageDto>> {
      return readKind<ChroniclePageDto>('chronicle', scope, query);
    },

    execute(scope: SessionScope, intent: UiIntent): Promise<PortResult<IntentOutcome>> {
      return enqueueWrite(async () => {
        const blocked = currentWriteBlocked<IntentOutcome>();
        if (blocked !== null) return blocked;
        if (current === null || !sameScope(current.scope, scope)) {
          return portFailure('NO_WORLD', 'unchanged', '尚未打开该世界，无法执行行动。');
        }
        const actor = sessionActor();
        if (!actor.ok) return portFailure(actor.code, 'unchanged', actor.message);
        const built = buildM6IntentCommand(intent, scope, actor.actorId, current.revision);
        if (!built.ok) {
          return portFailure(built.code, 'unchanged', built.message, '未调用引擎，未写入任何数据。');
        }
        const executed = await getClient().command(built.command);
        if (!executed.ok) return portFailureFromClient(executed, '执行行动失败');
        const outcome = executed.value;
        if (outcome.status === 'rejected') {
          return portFailure(
            outcome.code,
            'unchanged',
            `行动被引擎拒绝：${m6RejectionText(outcome.code)}`,
            '未写入任何数据；可修正后重试。',
          );
        }
        const revision = outcome.revision;
        const dash = await readDashboardFor(scope, revision, readEpoch);
        if (!dash.ok) {
          const dataStatus: DataStatus = dash.dataStatus === 'unknown' ? 'unknown' : 'saved';
          return portFailure(
            dash.code,
            dataStatus,
            `行动已提交，但读取权威投影失败：${dash.message}`,
          );
        }
        const rawEvents = outcome.status === 'duplicate' ? [] : outcome.events;
        let events: NarrativeEventDto[] = [];
        if (rawEvents.length > 0) {
          const world = await readWorldFor(scope);
          if (!world.ok) {
            return portFailure(
              world.code,
              'saved',
              `行动已提交，但读取结果事件失败：${world.message}`,
            );
          }
          events = rawEvents.map((event) => toNarrativeEvent(event, world.value.state));
        }
        return {
          ok: true,
          value: {
            revision: dash.value.revision,
            dashboard: dash.value.dashboard,
            events,
          },
        };
      });
    },

    preflight(scope: SessionScope, intent: UiIntent): Promise<PortResult<PreflightResult>> {
      return (async () => {
        if (scope === null || !isRecord(scope) || scope.engine !== 'm6') {
          return portFailure('UNSUPPORTED_ENGINE', 'unchanged', 'M6 预检仅支持 M6 世界作用域。');
        }
        if (current === null || !sameScope(current.scope, scope)) {
          return portFailure('STALE', 'unchanged', '当前会话不是该 M6 世界，预检已拒绝。');
        }
        const actor = sessionActor();
        if (!actor.ok) return portFailure(actor.code, 'unchanged', actor.message);
        const revision = current.revision;
        const built = buildM6IntentCommand(intent, scope, actor.actorId, revision);
        if (!built.ok) {
          return portFailure(built.code, 'unchanged', built.message, '未调用引擎，未写入任何数据。');
        }
        const epoch = readEpoch;
        const result = await getClient().preflight(
          built.command,
          toUiReadScope(scope),
          { epoch, revision },
        );
        if (!result.ok) return portFailureFromClient(result, '预检失败');
        const value = result.value;
        if (value.revision < revision) {
          return portFailure('STALE', 'unchanged', '预检响应版本落后于当前世界。');
        }
        // D61: the wire may carry caution/odds from W2 onward; the old wire only
        // has status/code, so fall back to caution:null and odds:none.
        const caution = wireCaution(value);
        const odds = wireOdds(value) ?? { kind: 'none' as const };
        const allowed = value.status === 'allowed';
        const reason = allowed
          ? null
          : (value.code === null ? '引擎拒绝了该行动。' : m6RejectionText(value.code));
        const outcome: PreflightResult = {
          revision: value.revision,
          allowed,
          reason,
          caution: caution === null ? null : cautionText(caution),
          odds,
        };
        return { ok: true, value: outcome };
      })();
    },

    readDomain<K extends DomainKind>(
      scope: SessionScope | null,
      query: DomainQuery<K>,
    ): Promise<PortResult<DomainDto<K>>> {
      return readDomainImpl(scope, query);
    },

    async manage(scope: SessionScope | null, op: ManageOp): Promise<PortResult<ManageOutcome>> {
      if (scope !== null && scope.engine !== 'm6') {
        return portFailure('UNSUPPORTED_OPERATION', 'unchanged', 'M6 适配器不能管理其它引擎的会话。');
      }
      const mod = typeof op?.kind === 'string' && op.kind.startsWith('mod.');
      return portFailure(
        'UNSUPPORTED_OPERATION',
        'unchanged',
        mod
          ? '当前是「生涯与天下」M6 会话：模组管理仅适用于「标准与传承」世界或开始页；请返回开始页。'
          : 'M6 世界没有快照或分支管理；该操作仅适用于「标准与传承」世界。',
        '未写入任何数据；可返回开始页或另开「标准与传承」世界。',
      );
    },

    async listCatalog(): Promise<PortResult<readonly UiCatalogEntryV1[]>> {
      return catalogAdapter.list();
    },

    async registerCatalogEntry(
      entry: Pick<UiCatalogEntryV1, 'engine' | 'worldId' | 'branchId' | 'label' | 'lastOpenedAt' | 'lastSavedAt'>,
    ): Promise<PortResult<UiCatalogEntryV1>> {
      return catalogAdapter.registerEntry({
        engine: entry.engine,
        worldId: entry.worldId,
        branchId: entry.branchId,
        label: entry.label,
        lastOpenedAt: entry.lastOpenedAt,
        lastSavedAt: entry.lastSavedAt,
      });
    },

    async removeCatalogEntry(key: string): Promise<PortResult<void>> {
      return catalogAdapter.removeEntry(key);
    },

    async dispose(): Promise<void> {
      sessionGeneration += 1;
      readEpoch += 1;
      activeAdvance = null;
      current = null;
      lockStates.clear();
      try {
        worldLock.release();
      } catch {
        // Releasing an already released lock is harmless.
      }
      const client = clientInstance;
      clientInstance = null;
      client?.dispose();
      writeTail = Promise.resolve();
    },
  };
}
