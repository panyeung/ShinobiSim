/**
 * M11 M9 ("standard and legacy") UI port adapter (design §5.1–§5.3, §5.6,
 * D43/D49/D57/D58/D61).
 *
 * Composes:
 * - one `ui.read.v1` + native M9 worker transport (`uiM9EngineWorker`): typed
 *   intents, twelve management operations, whole-domain reads and preflight;
 * - the UI metadata catalog (`shinobi-ui-catalog-v1`);
 * - the `shinobi-ui-save` v1 envelope (16 MiB native payload bound, never
 *   widened);
 * - the existing `createWorldLock` single-writer lock.
 *
 * Pages send typed intents without command/actor/revision ids: this adapter
 * builds native M9 commands (actor + expectedRevision + deterministic command
 * id). Intents outside the M9 capability set are rejected here before any
 * worker call (zero worker calls, A04). Historical starts and scenarios are
 * mutually exclusive (D49); a cancelled historical-start creation writes
 * nothing (zero residue). Snapshot restore always opens a new branch and never
 * rewrites the source branch (D43); scope switches bump the epoch and swap the
 * lock inside the adapter, and the action layer registers the catalog entry.
 */
import {
  decodeM9PortableArchive,
  parseM9PortableArchive,
} from '../../persistence/m9Archive';
import { M9_MAIN_BRANCH_ID } from '../../persistence/m9Store';
import {
  createWorldLock,
  type WorldLockPort,
  type WorldLockState,
} from '../../persistence/worldLock';
import {
  openUiCatalog,
  type UiCatalogStore,
} from '../../persistence/uiCatalog';
import {
  m9FetchExtensions,
  m9ValidationLines,
  type M9ClientPort,
} from '../../app/m9App';
import { localizeM9EventType, localizeM9Text } from '../../app/m9Localization';
import { localizeM8Rejection } from '../../app/m8Localization';
import { m7EventLine, m7EventNamingFor } from '../../app/m7App';
import type {
  AdvanceOutcome,
  CapabilityLabel,
  ChroniclePageDto,
  ChroniclePageQuery,
  CreateWorldInput,
  DashboardDto,
  HistoricalStartMonths,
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
import type { DataStatus, ImportPreview as ModelImportPreview, PortResult, UiPort } from './port';
import { createCatalogAdapter } from './catalog';
import {
  UI_LEGACY_ENTRY_HINT,
  UI_STAGE1_CAPABILITIES,
  uiFailureNextStep,
} from './labels';
import {
  UiSaveFormatError,
  decodeStrictBase64,
  parseUiSaveEnvelope,
  serializeUiSaveEnvelope,
  uiSaveFileName,
} from './portable';
import {
  buildM9Domain,
  emptyM9DomainSource,
  m9OutcomeLabel,
  type M9BranchInfo,
  type M9DomainSource,
  type M9DomainState,
  type M9LegendsSource,
  type M9ModRow,
  type M9MysteryRows,
  type M9ScenarioRow,
  type M9SnapshotInfo,
  type M9ValidationInfo,
  type M9WorldQueries,
} from './m9Domains';
import { executeM9Manage } from './m9Management';
import {
  isM9CreateCancelled,
  m9WorkerProgressMessageSchema,
  m9WorkerRequestSchema,
  m9WorkerResponseSchema,
  type M9AdvanceCommand,
  type M9AdvanceProgress,
  type M9AdvanceResult,
  type M9CreateWorldResult,
  type M9CreateCancelledResult,
  type M9EngineQuery,
  type M9EngineQueryResult,
  type M9ExportResult,
  type M9ModListItem,
  type M9NonAdvanceCommand,
  type M9ValidateModResult,
  type M9WorkerOperation,
} from '../../workers/m9Protocol';
import {
  UiEngineTransport,
  type UiEngineNativeProtocol,
  type UiEngineResult,
  type UiEngineWorkerLike,
} from '../../workers/uiEngineTransport';
import type { UiReadKind, UiReadScope } from '../../workers/uiReadProtocol';
import { validateUiReadValue, type UiReadPreflightDto } from '../../workers/uiReadQueries';

export const UI_M9_ADVANCE_MAX_MONTHS = 600;
export const UI_M9_LABEL_MAX_LENGTH = 40;

const M9_HISTORICAL_START_MONTHS: readonly HistoricalStartMonths[] = [0, 60, 120, 180, 240];
const M9_PROFESSION_IDS: readonly string[] = [
  'shinobi-m5:profession-1',
  'shinobi-m5:profession-2',
  'shinobi-m5:profession-3',
  'shinobi-m5:profession-4',
];
const M9_LEGENDS_KINDS: readonly string[] = ['person', 'family', 'place', 'technique', 'artifact', 'event'];
const M9_CAUTION_TEXT: Readonly<Record<string, string>> = Object.freeze({
  ARTIFACT_HOLDER_CAP: '满持有者：只有掷出遗物时才会因持有名额上限被拒绝；其余结果不受影响。',
});
const M9_CAUTION_FALLBACK = '引擎给出了固定提醒，请留意风险。';

/** Deterministic command id for a UI advance (fixed for a given revision/months pair). */
export function uiAdvanceCommandId(expectedRevision: number, months: number): string {
  return `ui-adv-${expectedRevision}-${months}`;
}

/** Deterministic command id for a historical-start world creation (cancellable). */
export function uiM9CreateCommandId(seed: string, months: number): string {
  return `ui-create-${months}-${seed}`;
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
export function uiM9IntentCommandId(scope: SessionScope, revision: number, intent: UiIntent): string {
  return `ui-${scope.engine}-${intent.kind}-${revision}-${stableIntentHash(JSON.stringify(intent))}`;
}

/** Minimal world head returned by create/load (the worker returns the full state). */
export interface M9WorldHead {
  readonly worldId: string;
  readonly revision: number;
}

export interface M9CreateRequest {
  readonly seed: string;
  readonly professionId?: string | null;
  readonly historicalStartMonths?: HistoricalStartMonths;
  readonly commandId?: string;
  readonly scenarioId?: string;
}

export type M9CommandOutcome = Exclude<M9AdvanceResult, { readonly status: 'cancelled' }>;

/** Client surface the M9 adapter needs (one worker; native ops + ui.read/preflight). */
export interface M9AdapterClientPort {
  createWorld(
    request: M9CreateRequest,
    onProgress?: (progress: M9AdvanceProgress) => void,
  ): Promise<UiEngineResult<M9CreateWorldResult>>;
  load(worldId: string, branchId: string): Promise<UiEngineResult<M9WorldHead>>;
  save(): Promise<UiEngineResult<{ readonly revision: number; readonly savedAtEpochMs: number }>>;
  advance(
    command: M9AdvanceCommand,
    onProgress?: (progress: M9AdvanceProgress) => void,
  ): Promise<UiEngineResult<M9AdvanceResult>>;
  cancel(commandId: string): Promise<UiEngineResult<boolean>>;
  command(command: M9NonAdvanceCommand): Promise<UiEngineResult<M9CommandOutcome>>;
  query(query: M9EngineQuery): Promise<UiEngineResult<M9EngineQueryResult>>;
  exportPortable(worldId: string, branchId: string): Promise<UiEngineResult<M9ExportResult>>;
  importPortable(base64: string): Promise<UiEngineResult<M9WorldHead>>;
  createSnapshot(input: { worldId: string; branchId: string; label: string }): Promise<UiEngineResult<{ readonly label: string }>>;
  listSnapshots(input: { worldId: string; branchId: string }): Promise<UiEngineResult<readonly { readonly snapshotId: string; readonly label: string; readonly branchId: string; readonly monthIndex: number }[]>>;
  deleteSnapshot(input: { worldId: string; branchId: string; snapshotId: string }): Promise<UiEngineResult<boolean>>;
  restoreSnapshot(input: { worldId: string; branchId: string; snapshotId: string; label: string }): Promise<UiEngineResult<{ readonly branchId: string; readonly label: string }>>;
  createBranch(input: { worldId: string; branchId: string; label: string; from: 'head' | { readonly snapshotId: string } }): Promise<UiEngineResult<{ readonly branchId: string; readonly label: string }>>;
  listBranches(worldId: string): Promise<UiEngineResult<readonly { readonly branchId: string; readonly label: string; readonly parentBranchId: string | null; readonly compatibility: string }[]>>;
  renameBranch(input: { worldId: string; branchId: string; label: string }): Promise<UiEngineResult<{ readonly label: string }>>;
  deleteBranch(input: { worldId: string; branchId: string }): Promise<UiEngineResult<boolean>>;
  validateMod(base64: string): Promise<UiEngineResult<M9ValidateModResult>>;
  installMod(base64: string, fileName?: string): Promise<UiEngineResult<unknown>>;
  listMods(): Promise<UiEngineResult<readonly M9ModListItem[]>>;
  removeMod(modId: string): Promise<UiEngineResult<boolean>>;
  setModEnabled(modId: string, enabled: boolean): Promise<UiEngineResult<unknown>>;
  exportMod(modId: string): Promise<UiEngineResult<{ readonly fileName: string; readonly base64: string; readonly sha256: string; readonly byteLength: number }>>;
  listScenarios(): Promise<UiEngineResult<readonly { readonly scenarioId: string; readonly labelKey: string; readonly mode: string; readonly modIds: readonly string[]; readonly modClosureReady: boolean; readonly reasonCode?: string }[]>>;
  read(
    kind: UiReadKind,
    scope: UiReadScope,
    payload: unknown,
    context: { readonly epoch: number; readonly revision: number },
  ): Promise<UiEngineResult<{
    readonly requestId: string;
    readonly kind: UiReadKind;
    readonly scope: UiReadScope;
    readonly revision: number;
    readonly value: unknown;
  }>>;
  preflight(
    command: unknown,
    scope: UiReadScope,
    context: { readonly epoch: number; readonly revision: number },
  ): Promise<UiEngineResult<UiReadPreflightDto>>;
  dispose(): void;
}

/** `UiPort` plus the session lock state and the historical-create cancel seam. */
export interface M9UiPort extends UiPort {
  lockState(scope: SessionScope): LockState;
  /** Cancels an in-flight historical-start creation before any world is saved. */
  cancelCreate(): Promise<PortResult<{ readonly cancelled: boolean }>>;
}

export interface M9UiPortOptions {
  readonly client?: M9AdapterClientPort;
  readonly clientFactory?: () => M9AdapterClientPort;
  readonly catalog?: UiCatalogStore;
  readonly indexedDB?: IDBFactory;
  readonly worldLock?: WorldLockPort;
  readonly timeoutMs?: number;
}

interface ActiveAdvance {
  readonly scope: SessionScope;
  readonly commandId: string;
  readonly promise: Promise<UiEngineResult<M9AdvanceResult>>;
}

interface ActiveCreate {
  readonly commandId: string;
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

interface WorldReadValue {
  readonly scope: UiReadScopeLike;
  readonly revision: number;
  readonly state: Readonly<Record<string, unknown>>;
  readonly queries: M9WorldQueries;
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

function archiveFailureCode(error: unknown): string {
  if (isRecord(error) && typeof error.code === 'string') return error.code;
  return 'IMPORT_INVALID_ARCHIVE';
}

function archiveFailureMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.length > 0) return error.message;
  if (isRecord(error) && typeof error.message === 'string' && error.message.length > 0) return error.message;
  return fallback;
}

function validateLabel(label: string, field: string): string | null {
  if (typeof label !== 'string') return `${field} 必须为文本`;
  const trimmed = label.trim();
  if (trimmed.length < 1 || trimmed.length > UI_M9_LABEL_MAX_LENGTH) {
    return `${field} 长度必须为 1..${UI_M9_LABEL_MAX_LENGTH} 个字符`;
  }
  return null;
}

function intentSupportedByM9(kind: string): boolean {
  return INTENT_CAPABILITY_TABLE.some((entry) =>
    entry.kind === kind && (entry.engines as readonly string[]).includes('m9'));
}

function isStringArray(value: unknown): value is readonly string[] {
  return Array.isArray(value) && value.every((entry) => typeof entry === 'string');
}

function invalidIntent(message: string): { readonly ok: false; readonly code: string; readonly message: string } {
  return { ok: false, code: 'INVALID_REQUEST', message };
}

export interface M9BuildSuccess {
  readonly ok: true;
  readonly command: M9NonAdvanceCommand;
}

export type M9BuildResult = M9BuildSuccess | { readonly ok: false; readonly code: string; readonly message: string };

/**
 * Builds the native M9 command for one typed intent. `actorId`, `revision` and
 * the deterministic command id are supplied by the adapter only. M6-only
 * intents are rejected before any worker call with the same failure for
 * execute and preflight (parity); `select_start_character` needs no
 * controlled actor (it chooses one).
 */
export function buildM9IntentCommand(
  intent: UiIntent,
  scope: SessionScope,
  actorId: string | null,
  revision: number,
): M9BuildResult {
  if (!isRecord(intent) || typeof intent.kind !== 'string') {
    return invalidIntent('行动意图无效。');
  }
  if (!intentSupportedByM9(intent.kind)) {
    return {
      ok: false,
      code: 'UNSUPPORTED_INTENT',
      message: `当前「标准与传承」世界不支持该行动（${intent.kind}）；未发往引擎。`,
    };
  }
  const commandId = uiM9IntentCommandId(scope, revision, intent);
  if (intent.kind === 'select_start_character') {
    if (!isNonEmptyString(intent.characterId)) return invalidIntent('起点人物无效。');
    // The frozen M8 selection command is flat and carries no expectedRevision.
    return {
      ok: true,
      command: {
        commandId,
        actorId: 'player',
        kind: 'select_start_character',
        characterId: intent.characterId,
      } as unknown as M9NonAdvanceCommand,
    };
  }
  if (actorId === null) {
    return {
      ok: false,
      code: 'NO_ACTOR',
      message: '当前没有可行动的受控角色（受控角色可能已死亡或尚未选定）。',
    };
  }
  const envelope = { commandId, actorId, expectedRevision: revision };
  switch (intent.kind) {
    case 'explore_ruin':
      if (!isNonEmptyString(intent.ruinId) || (intent.approach !== 'cautious' && intent.approach !== 'bold')) {
        return invalidIntent('探索遗迹意图字段无效。');
      }
      return {
        ok: true,
        command: {
          ...envelope,
          kind: 'explore_ruin',
          payload: { actingCharacterId: actorId, ruinId: intent.ruinId, approach: intent.approach },
        } as unknown as M9NonAdvanceCommand,
      };
    case 'confront_creature':
      if (!isNonEmptyString(intent.creatureId) || (intent.approach !== 'drive_off' && intent.approach !== 'slay')) {
        return invalidIntent('对抗异兽意图字段无效。');
      }
      return {
        ok: true,
        command: {
          ...envelope,
          kind: 'confront_creature',
          payload: { actingCharacterId: actorId, creatureId: intent.creatureId, approach: intent.approach },
        } as unknown as M9NonAdvanceCommand,
      };
    case 'offer_pact':
      if (!isNonEmptyString(intent.pactKind)
        || !isRecord(intent.patronRef)
        || !isNonEmptyString(intent.patronRef.kind)
        || !isNonEmptyString(intent.patronRef.id)
        || !isNonEmptyString(intent.settlementId)) {
        return invalidIntent('缔结契约意图字段无效。');
      }
      return {
        ok: true,
        command: {
          ...envelope,
          kind: 'offer_pact',
          payload: {
            actingCharacterId: actorId,
            kind: intent.pactKind,
            patronRef: { kind: intent.patronRef.kind, id: intent.patronRef.id },
            settlementId: intent.settlementId,
          },
        } as unknown as M9NonAdvanceCommand,
      };
    case 'break_pact':
      if (!isNonEmptyString(intent.pactId)) return invalidIntent('契约编号无效。');
      return {
        ok: true,
        command: {
          ...envelope,
          kind: 'break_pact',
          payload: { actingCharacterId: actorId, pactId: intent.pactId },
        } as unknown as M9NonAdvanceCommand,
      };
    case 'transfer_artifact':
      if (!isNonEmptyString(intent.artifactId) || !isNonEmptyString(intent.recipientCharacterId)) {
        return invalidIntent('移交器物意图字段无效。');
      }
      return {
        ok: true,
        command: {
          ...envelope,
          kind: 'transfer_artifact',
          payload: {
            actingCharacterId: actorId,
            artifactId: intent.artifactId,
            recipientCharacterId: intent.recipientCharacterId,
          },
        } as unknown as M9NonAdvanceCommand,
      };
    case 'enter_realm':
    case 'leave_realm':
      if (!isNonEmptyString(intent.realmId)) return invalidIntent('灵域编号无效。');
      return {
        ok: true,
        command: {
          ...envelope,
          kind: intent.kind,
          payload: { actingCharacterId: actorId, realmId: intent.realmId },
        } as unknown as M9NonAdvanceCommand,
      };
    case 'create_birth':
      if (!isNonEmptyString(intent.templateId)
        || !isNonEmptyString(intent.locationId)
        || !isStringArray(intent.biologicalParentIds)
        || !isStringArray(intent.socialParentIds)) {
        return invalidIntent('出生意图字段无效。');
      }
      return {
        ok: true,
        command: {
          ...envelope,
          kind: 'create_birth',
          payload: {
            templateId: intent.templateId,
            locationId: intent.locationId,
            biologicalParentIds: [...intent.biologicalParentIds],
            socialParentIds: [...intent.socialParentIds],
          },
        } as unknown as M9NonAdvanceCommand,
      };
    default:
      return {
        ok: false,
        code: 'UNSUPPORTED_INTENT',
        message: `当前「标准与传承」世界不支持该行动（${String((intent as { kind?: unknown }).kind)}）；未发往引擎。`,
      };
  }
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
  state: M9DomainState,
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
  const namingState = state as unknown as Parameters<typeof m7EventNamingFor>[0];
  return {
    eventId,
    sequence,
    month,
    type,
    title: localizeM9EventType(type),
    detail: m7EventLine(
      like as unknown as Parameters<typeof m7EventLine>[0],
      m7EventNamingFor(namingState),
    ),
    characterIds: participantIds(record),
  };
}

function cautionText(code: string): string {
  return M9_CAUTION_TEXT[code] ?? M9_CAUTION_FALLBACK;
}

function mapPreflightOdds(odds: UiReadPreflightDto['odds']): PreflightOdds {
  if (odds.kind === 'none') return { kind: 'none' };
  if (odds.kind === 'multi-step') return { kind: 'multi-step' };
  if (odds.kind === 'chance') return { kind: 'chance', chanceBP: odds.chanceBP };
  return {
    kind: 'outcomes',
    outcomes: odds.outcomes.map((entry) => ({
      outcome: entry.outcome,
      label: m9OutcomeLabel(entry.outcome),
      chanceBP: entry.chanceBP,
    })),
  };
}

function rejectionText(code: string | null): string {
  if (code === null) return '引擎拒绝了该行动。';
  return localizeM8Rejection(code);
}

/** Source of the `M9EngineClient`-shaped subset `m9FetchExtensions` needs. */
function adaptM9PresentationClient(client: M9AdapterClientPort): M9ClientPort {
  const unused = (): Promise<never> => Promise.reject(new Error('M9 适配器未使用该客户端接口'));
  return {
    create: unused,
    load: unused,
    listStored: unused,
    save: unused,
    advance: unused,
    cancel: unused,
    query: unused,
    exportPortable: unused,
    importPortable: unused,
    validateMod: unused,
    installMod: unused,
    listMods: async () => {
      const result = await client.listMods();
      if (!result.ok) throw new Error(result.message);
      return [...result.value];
    },
    removeMod: unused,
    setModEnabled: unused,
    exportMod: async (modId: string) => {
      const result = await client.exportMod(modId);
      if (!result.ok) throw new Error(result.message);
      return result.value;
    },
    listScenarios: async () => {
      const result = await client.listScenarios();
      if (!result.ok) throw new Error(result.message);
      return [...result.value];
    },
    close: () => undefined,
  } as unknown as M9ClientPort;
}

const M9_ADAPTER_NATIVE_PROTOCOL: UiEngineNativeProtocol = {
  buildRequest(requestId: string, operation: unknown) {
    const request = { requestId, operation: operation as M9WorkerOperation };
    const parsed = m9WorkerRequestSchema.safeParse(request);
    if (!parsed.success) {
      return {
        ok: false,
        message: `M9 worker request failed schema validation: ${parsed.error.issues.map((issue) =>
          `${issue.path.join('.') || '<root>'}: ${issue.message}`).join('; ')}`,
      };
    }
    return { ok: true, message: parsed.data };
  },
  parseProgress(data: unknown) {
    const progress = m9WorkerProgressMessageSchema.safeParse(data);
    if (!progress.success) return null;
    return { requestId: progress.data.requestId, progress: progress.data.progress };
  },
  parseResponse(data: unknown) {
    const response = m9WorkerResponseSchema.safeParse(data);
    if (!response.success) return null;
    if (response.data.ok) {
      return { requestId: response.data.requestId, ok: true, value: response.data.value };
    }
    return {
      requestId: response.data.requestId,
      ok: false,
      code: response.data.error.code,
      message: response.data.error.message,
    };
  },
};

/** Default client over one `uiM9EngineWorker` (native M9 ops + ui.read/preflight). */
export function createM9AdapterClient(timeoutMs?: number): M9AdapterClientPort {
  const worker = new Worker(
    new URL('../../workers/uiM9EngineWorker.ts', import.meta.url),
    { type: 'module' },
  ) as unknown as UiEngineWorkerLike;
  const transport = new UiEngineTransport(worker, M9_ADAPTER_NATIVE_PROTOCOL, {
    requestIdPrefix: 'ui-m9',
    ...(timeoutMs === undefined ? {} : { timeoutMs }),
  });
  const call = <T, P = unknown>(operation: unknown, onProgress?: (progress: P) => void): Promise<UiEngineResult<T>> =>
    transport.callNative<T, P>(operation, onProgress);
  return {
    createWorld(request, onProgress) {
      return call<M9CreateWorldResult, M9AdvanceProgress>({ type: 'create', ...request }, onProgress);
    },
    load(worldId, branchId) {
      return call<M9WorldHead>({ type: 'load', worldId, branchId });
    },
    save() {
      return call<{ readonly revision: number; readonly savedAtEpochMs: number }>({ type: 'save' });
    },
    advance(command, onProgress) {
      return call<M9AdvanceResult, M9AdvanceProgress>({ type: 'advance', command }, onProgress);
    },
    cancel(commandId) {
      return call<boolean>({ type: 'cancel', commandId });
    },
    command(command) {
      return call<M9CommandOutcome>({ type: 'command', command });
    },
    query(query) {
      return call<M9EngineQueryResult>({ type: 'query', query });
    },
    exportPortable(worldId, branchId) {
      return call<M9ExportResult>({ type: 'export', worldId, branchId });
    },
    importPortable(base64) {
      return call<M9WorldHead>({ type: 'importPortable', base64 });
    },
    createSnapshot(input) {
      return call<{ readonly label: string }>({ type: 'createSnapshot', ...input });
    },
    listSnapshots(input) {
      return call<readonly { readonly snapshotId: string; readonly label: string; readonly branchId: string; readonly monthIndex: number }[]>({
        type: 'listSnapshots',
        ...input,
      });
    },
    deleteSnapshot(input) {
      return call<boolean>({ type: 'deleteSnapshot', ...input });
    },
    restoreSnapshot(input) {
      return call<{ readonly branchId: string; readonly label: string }>({ type: 'restoreSnapshot', ...input });
    },
    createBranch(input) {
      return call<{ readonly branchId: string; readonly label: string }>({ type: 'createBranch', ...input });
    },
    listBranches(worldId) {
      return call<readonly { readonly branchId: string; readonly label: string; readonly parentBranchId: string | null; readonly compatibility: string }[]>({
        type: 'listBranches',
        worldId,
      });
    },
    renameBranch(input) {
      return call<{ readonly label: string }>({ type: 'renameBranch', ...input });
    },
    deleteBranch(input) {
      return call<boolean>({ type: 'deleteBranch', ...input });
    },
    validateMod(base64) {
      return call<M9ValidateModResult>({ type: 'validateMod', base64 });
    },
    installMod(base64, fileName) {
      return call<unknown>({
        type: 'installMod',
        base64,
        ...(fileName === undefined ? {} : { fileName }),
      });
    },
    listMods() {
      return call<readonly M9ModListItem[]>({ type: 'listMods' });
    },
    removeMod(modId) {
      return call<boolean>({ type: 'removeMod', modId });
    },
    setModEnabled(modId, enabled) {
      return call<unknown>({ type: 'setModEnabled', modId, enabled });
    },
    exportMod(modId) {
      return call<{ readonly fileName: string; readonly base64: string; readonly sha256: string; readonly byteLength: number }>({
        type: 'exportMod',
        modId,
      });
    },
    listScenarios() {
      return call<readonly { readonly scenarioId: string; readonly labelKey: string; readonly mode: string; readonly modIds: readonly string[]; readonly modClosureReady: boolean; readonly reasonCode?: string }[]>({
        type: 'listScenarios',
      });
    },
    read(kind, scope, payload, context) {
      return transport.read(kind, scope, payload, context);
    },
    preflight(command, scope, context) {
      return transport.preflight(command, scope, context);
    },
    dispose() {
      transport.dispose();
    },
  };
}

function startMonthOfOrigin(origin: string): number | null {
  switch (origin) {
    case 'new': return 0;
    case 'historical:60': return 60;
    case 'historical:120': return 120;
    case 'historical:180': return 180;
    case 'historical:240': return 240;
    default: return null;
  }
}

export function createM9UiPort(options: M9UiPortOptions = {}): M9UiPort {
  const injectedClient = options.client;
  const clientFactory = options.clientFactory
    ?? (injectedClient !== undefined
      ? () => injectedClient
      : () => createM9AdapterClient(options.timeoutMs));
  const catalogAdapter = createCatalogAdapter(
    options.catalog ?? openUiCatalog(
      options.indexedDB === undefined ? {} : { indexedDB: options.indexedDB },
    ),
  );
  const worldLock: WorldLockPort = options.worldLock
    ?? createWorldLock(
      typeof navigator === 'undefined' ? undefined : (navigator.locks ?? undefined),
    );

  let clientInstance: M9AdapterClientPort | null = null;
  let current: CurrentSession | null = null;
  let readEpoch = 0;
  let sessionGeneration = 0;
  let activeAdvance: ActiveAdvance | null = null;
  let activeCreate: ActiveCreate | null = null;
  let writeTail: Promise<void> = Promise.resolve();
  const lockStates = new Map<string, WorldLockState>();

  function lockKey(scope: SessionScope): string {
    return `${scope.worldId}:${scope.branchId}`;
  }

  function getClient(): M9AdapterClientPort {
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
    return { engine: 'm9', worldId: scope.worldId, branchId: scope.branchId };
  }

  function readContext(scope: SessionScope): { readonly epoch: number; readonly revision: number } {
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
    if (scope === null || typeof scope !== 'object' || scope.engine !== 'm9'
      || typeof scope.worldId !== 'string' || typeof scope.branchId !== 'string') {
      return portFailure('UNSUPPORTED_ENGINE', 'unchanged', 'M9 适配器仅支持 M9 世界读取。');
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
  ): Promise<PortResult<{ revision: number; state: M9DomainState; queries: M9WorldQueries }>> {
    const result = await getClient().read('world', toUiReadScope(scope), undefined, readContext(scope));
    if (!result.ok) return portFailureFromClient(result, '读取领域数据失败');
    const validation = validateUiReadValue('world', result.value.value);
    if (!validation.ok) {
      return portFailure('PROTOCOL_ERROR', 'unchanged', `读取领域投影无效：${validation.message}`);
    }
    const value = result.value.value as WorldReadValue;
    if (!scopeMatchesDto(value.scope, scope)) {
      return portFailure('STALE', 'unchanged', '领域读取响应的世界作用域与请求不一致。');
    }
    if (current !== null && sameScope(current.scope, scope) && value.revision >= current.revision) {
      current.revision = value.revision;
    }
    return {
      ok: true,
      value: {
        revision: value.revision,
        state: value.state as unknown as M9DomainState,
        queries: value.queries,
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

  async function switchToBranch(
    worldId: string,
    branchId: string,
  ): Promise<PortResult<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>> {
    const loaded = await getClient().load(worldId, branchId);
    if (!loaded.ok) return portFailureFromClient(loaded, '打开分支失败');
    const scope: SessionScope = { engine: 'm9', worldId, branchId };
    const { epoch } = await installSession(scope, loaded.value.revision);
    const dash = await readDashboardFor(scope, loaded.value.revision, epoch);
    if (!dash.ok) {
      const dataStatus: DataStatus = dash.dataStatus === 'unknown' ? 'unknown' : 'unchanged';
      return portFailure(dash.code, dataStatus, `分支已切换，但读取近况失败：${dash.message}`);
    }
    return { ok: true, value: { scope, revision: dash.value.revision, dashboard: dash.value.dashboard } };
  }

  async function readMysteryRows(): Promise<PortResult<M9MysteryRows>> {
    const ruinRows = await getClient().query({ kind: 'list_ruins' });
    if (!ruinRows.ok) return portFailureFromClient(ruinRows, '读取遗迹失败');
    const artifactRows = await getClient().query({ kind: 'list_artifacts' });
    if (!artifactRows.ok) return portFailureFromClient(artifactRows, '读取器物失败');
    const creatureRows = await getClient().query({ kind: 'list_creatures' });
    if (!creatureRows.ok) return portFailureFromClient(creatureRows, '读取异兽失败');
    const pactRows = await getClient().query({ kind: 'list_pacts' });
    if (!pactRows.ok) return portFailureFromClient(pactRows, '读取契约失败');
    const realmRows = await getClient().query({ kind: 'list_realms' });
    if (!realmRows.ok) return portFailureFromClient(realmRows, '读取灵域失败');
    const breakthroughRows = await getClient().query({ kind: 'list_breakthroughs' });
    if (!breakthroughRows.ok) return portFailureFromClient(breakthroughRows, '读取觉醒失败');
    if (ruinRows.value.kind !== 'list_ruins'
      || artifactRows.value.kind !== 'list_artifacts'
      || creatureRows.value.kind !== 'list_creatures'
      || pactRows.value.kind !== 'list_pacts'
      || realmRows.value.kind !== 'list_realms'
      || breakthroughRows.value.kind !== 'list_breakthroughs') {
      return portFailure('PROTOCOL_ERROR', 'unchanged', '秘境查询响应类型与请求不一致。');
    }
    return {
      ok: true,
      value: {
        ruins: ruinRows.value.value,
        artifacts: artifactRows.value.value,
        creatures: creatureRows.value.value,
        pacts: pactRows.value.value,
        realms: realmRows.value.value,
        breakthroughs: breakthroughRows.value.value,
      } as unknown as M9MysteryRows,
    };
  }

  /**
   * Builds the pieces of the mods/creation DTOs from the worker: label-resolved
   * extensions (D59 helper), raw scenario `modIds`, raw manifest dependency and
   * conflict lists, and the optional read-only validation payload.
   */
  async function loadModsData(
    query: DomainQuery<'mods' | 'creation'>,
  ): Promise<
    | { readonly ok: true; readonly mods: readonly M9ModRow[]; readonly scenarios: readonly M9ScenarioRow[]; readonly validation: M9ValidationInfo | null }
    | { readonly ok: false; readonly failure: PortResult<never> }
  > {
    const client = getClient();
    let extensions;
    try {
      extensions = await m9FetchExtensions(adaptM9PresentationClient(client));
    } catch (error) {
      return {
        ok: false,
        failure: portFailure(
          'ENGINE_ERROR',
          'unchanged',
          `读取模组列表失败：${error instanceof Error ? error.message : String(error)}`,
        ),
      };
    }
    const rawMods = await client.listMods();
    if (!rawMods.ok) {
      return { ok: false, failure: portFailureFromClient(rawMods, '读取模组列表失败') };
    }
    const rawScenarios = await client.listScenarios();
    if (!rawScenarios.ok) {
      return { ok: false, failure: portFailureFromClient(rawScenarios, '读取场景列表失败') };
    }
    const viewByModId = new Map(extensions.mods.map((row) => [row.modId, row]));
    const mods: M9ModRow[] = rawMods.value.map((item) => {
      const view = viewByModId.get(item.modId);
      return {
        modId: item.modId,
        name: view?.displayName ?? localizeM9Text('m9.mods.reason.unknown'),
        version: item.version,
        enabled: item.enabled,
        mode: item.mode,
        dependencies: item.manifest.dependencies.map((dependency) => dependency.id),
        conflicts: [...item.manifest.conflicts],
      };
    });
    const scenarioViewById = new Map(extensions.scenarios.map((row) => [row.scenarioId, row]));
    const scenarios: M9ScenarioRow[] = rawScenarios.value.map((item) => {
      const view = scenarioViewById.get(item.scenarioId);
      return {
        scenarioId: item.scenarioId,
        label: view?.label ?? localizeM9Text('m9.rules.unknownName'),
        modIds: [...item.modIds],
        modClosureReady: item.modClosureReady,
        reason: item.modClosureReady
          ? null
          : (view !== undefined && view.reason.length > 0 ? view.reason : '该场景的模组依赖尚未就绪。'),
        // Custom scenario worlds reject historical starts (SCENARIO_HISTORICAL_UNSUPPORTED).
        supportsHistorical: item.mode === 'standard',
      };
    });
    let validation: M9ValidationInfo | null = null;
    if (query.payload !== undefined) {
      if (typeof query.payload !== 'string') {
        return {
          ok: false,
          failure: portFailure('INVALID_QUERY', 'unchanged', '校验模组需要 base64 文本载荷。'),
        };
      }
      const validated = await client.validateMod(query.payload);
      if (!validated.ok) return { ok: false, failure: portFailureFromClient(validated, '校验模组失败') };
      const result = validated.value;
      validation = {
        ok: result.ok,
        code: result.ok ? null : result.code,
        lines: m9ValidationLines(result, extensions.resolver),
        packageHash: result.ok ? result.packageHash : null,
        contentHash: result.ok ? result.contentHash : null,
      };
    }
    return { ok: true, mods, scenarios, validation };
  }

  async function pinnedModIdsFromState(
    scope: SessionScope,
  ): Promise<readonly string[]> {
    const world = await readWorldFor(scope);
    if (!world.ok) return [];
    const content = (world.value.state as unknown as { readonly content?: unknown }).content;
    if (!isRecord(content) || !Array.isArray(content.packs)) return [];
    const ids: string[] = [];
    for (const pack of content.packs) {
      if (isRecord(pack) && typeof pack.id === 'string' && pack.id.length > 0) ids.push(pack.id);
    }
    return ids;
  }

  async function readLegends(
    query: DomainQuery<'legacy'>,
  ): Promise<PortResult<M9LegendsSource>> {
    const requestedKind = query.section ?? 'event';
    const kind = M9_LEGENDS_KINDS.includes(requestedKind) ? requestedKind : 'event';
    const page = Number.isInteger(query.page) && (query.page as number) >= 0 ? (query.page as number) : 0;
    const result = await getClient().query({ kind: 'legends_list', payload: { kind, page } });
    if (!result.ok) return portFailureFromClient(result, '读取 Legends 失败');
    if (result.value.kind !== 'legends_list') {
      return portFailure('PROTOCOL_ERROR', 'unchanged', 'Legends 查询响应类型与请求不一致。');
    }
    const pageValue = result.value.value;
    if (!isRecord(pageValue) || !Array.isArray(pageValue.entries)) {
      return portFailure('PROTOCOL_ERROR', 'unchanged', 'Legends 查询响应结构无效。');
    }
    const entries = pageValue.entries.filter(isRecord).map((entry) => ({
      entryId: String(entry.entryId ?? ''),
      kind: String(entry.kind ?? ''),
      titleKey: String(entry.titleKey ?? ''),
      subtitleKey: String(entry.subtitleKey ?? ''),
      firstMonthIndex: typeof entry.firstMonthIndex === 'number' ? entry.firstMonthIndex : 0,
      eventCount: typeof entry.eventCount === 'number' ? entry.eventCount : 0,
    }));
    const totalEntries = typeof pageValue.totalEntries === 'number' ? pageValue.totalEntries : entries.length;
    const totalPages = typeof pageValue.totalPages === 'number' ? pageValue.totalPages : 0;
    const pageNumber = typeof pageValue.page === 'number' ? pageValue.page : page;
    return {
      ok: true,
      value: {
        page: pageNumber,
        pageSize: typeof pageValue.pageSize === 'number' ? pageValue.pageSize : entries.length,
        total: totalEntries,
        hasNext: pageNumber + 1 < totalPages,
        entries,
      },
    };
  }

  async function readBranchData(
    scope: SessionScope,
  ): Promise<PortResult<{ readonly branches: readonly M9BranchInfo[]; readonly snapshots: readonly M9SnapshotInfo[] }>> {
    const branches = await getClient().listBranches(scope.worldId);
    if (!branches.ok) return portFailureFromClient(branches, '读取分支列表失败');
    const snapshots = await getClient().listSnapshots({ worldId: scope.worldId, branchId: scope.branchId });
    if (!snapshots.ok) return portFailureFromClient(snapshots, '读取快照列表失败');
    return {
      ok: true,
      value: {
        branches: branches.value.map((branch) => ({
          branchId: branch.branchId,
          label: branch.label,
          parentBranchId: branch.parentBranchId,
          compatibility: branch.compatibility,
        })),
        snapshots: snapshots.value.map((snapshot) => ({
          snapshotId: snapshot.snapshotId,
          label: snapshot.label,
          branchId: snapshot.branchId,
          monthIndex: snapshot.monthIndex,
        })),
      },
    };
  }

  async function sessionHasStartSelectionEvent(
    scope: SessionScope,
    startMonth: number,
  ): Promise<boolean> {
    const chronicle = await readKind<ChroniclePageDto>('chronicle', scope, {
      page: 0,
      pageSize: 1,
      monthFrom: startMonth,
      monthTo: startMonth,
      type: 'historical_start_selected',
    });
    if (!chronicle.ok) return false;
    return chronicle.value.total > 0;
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
      const sessionScope = current !== null && scope !== null && sameScope(current.scope, scope)
        ? current.scope
        : null;
      if (query.kind === 'creation' || query.kind === 'mods') {
        const data = await loadModsData(query as DomainQuery<'mods' | 'creation'>);
        if (!data.ok) return data.failure;
        const pinned = query.kind === 'mods' && sessionScope !== null
          ? await pinnedModIdsFromState(sessionScope)
          : [];
        const source: M9DomainSource = {
          ...emptyM9DomainSource(null, 0),
          mods: data.mods,
          scenarios: data.scenarios,
          pinnedModIds: pinned,
          validation: data.validation,
        };
        return { ok: true, value: buildM9Domain(source, query) };
      }
      // intel / lore: objective reference data; add the world slice when active.
      if (sessionScope === null) {
        return { ok: true, value: buildM9Domain(emptyM9DomainSource(null, 0), query) };
      }
      const world = await readWorldFor(sessionScope);
      if (!world.ok) return world;
      const source: M9DomainSource = {
        ...emptyM9DomainSource(null, world.value.revision),
        state: world.value.state,
        queries: world.value.queries,
      };
      return { ok: true, value: buildM9Domain(source, query) };
    }

    if (scope === null
      || !isRecord(scope)
      || scope.engine !== 'm9'
      || typeof scope.worldId !== 'string'
      || typeof scope.branchId !== 'string') {
      return portFailure('UNSUPPORTED_ENGINE', 'unchanged', '该领域仅支持 M9 世界读取。');
    }
    if (current === null || !sameScope(current.scope, scope)) {
      return portFailure('STALE', 'unchanged', '当前会话不是该 M9 世界，领域读取已拒绝。');
    }
    const world = await readWorldFor(scope);
    if (!world.ok) return world;
    let source: M9DomainSource = {
      ...emptyM9DomainSource(scope, world.value.revision),
      state: world.value.state,
      queries: world.value.queries,
    };
    if (query.kind === 'mystery') {
      const rows = await readMysteryRows();
      if (!rows.ok) return rows;
      source = { ...source, mystery: rows.value };
    } else if (query.kind === 'legacy') {
      const branchData = await readBranchData(scope);
      if (!branchData.ok) return branchData;
      const origin = String((world.value.state as unknown as { readonly origin?: unknown }).origin ?? '');
      const startMonth = startMonthOfOrigin(origin);
      const selectedThisMonth = startMonth === null
        ? false
        : await sessionHasStartSelectionEvent(scope, startMonth);
      const legends = await readLegends(query as DomainQuery<'legacy'>);
      if (!legends.ok) return legends;
      source = {
        ...source,
        branches: branchData.value.branches,
        snapshots: branchData.value.snapshots,
        legends: legends.value,
        startSelectionEvent: selectedThisMonth,
      };
    }
    return { ok: true, value: buildM9Domain(source, query) };
  }

  return {
    capabilities(): readonly CapabilityLabel[] {
      return UI_STAGE1_CAPABILITIES;
    },

    lockState,

    cancelCreate(): Promise<PortResult<{ readonly cancelled: boolean }>> {
      const active = activeCreate;
      if (active === null) {
        return Promise.resolve(portFailure('NOTHING_TO_CANCEL', 'unchanged', '当前没有正在进行的创建可取消。'));
      }
      return (async () => {
        const result = await getClient().cancel(active.commandId);
        if (!result.ok) return portFailureFromClient(result, '取消创建失败');
        if (result.value !== true) {
          return portFailure('CANCEL_REFUSED', 'unchanged', '引擎未接受本次取消请求。');
        }
        return { ok: true, value: { cancelled: true } };
      })();
    },

    createWorld(input: CreateWorldInput): Promise<PortResult<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>> {
      return enqueueWrite(async () => {
        const blocked = currentWriteBlocked<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>();
        if (blocked !== null) return blocked;
        if (!isRecord(input) || input.engine !== 'm9') {
          return portFailure(
            'UNSUPPORTED_ENGINE',
            'unchanged',
            isRecord(input) && (input as { engine?: unknown }).engine === 'm5'
              ? UI_LEGACY_ENTRY_HINT
              : 'M9 适配器仅支持创建 M9（标准与传承）世界。',
          );
        }
        const seed = typeof input.seed === 'string' ? input.seed : '';
        if (seed.length < 1 || seed.length > 128) {
          return portFailure('INVALID_REQUEST', 'unchanged', '世界种子必须为 1..128 个字符。');
        }
        const professionId = input.professionId;
        if (professionId !== null && professionId !== undefined) {
          if (typeof professionId !== 'string' || !M9_PROFESSION_IDS.includes(professionId)) {
            return portFailure('INVALID_REQUEST', 'unchanged', '初始职业无效。');
          }
        }
        const historicalStartMonths = (input as { readonly historicalStartMonths?: unknown }).historicalStartMonths;
        const scenarioId = (input as { readonly scenarioId?: unknown }).scenarioId;
        // D49: historical start and scenario are mutually exclusive.
        if (historicalStartMonths !== undefined && scenarioId !== undefined) {
          return portFailure('INVALID_REQUEST', 'unchanged', '历史起点与场景互斥：只能选择其中一种创建方式。');
        }
        let months: HistoricalStartMonths = 0;
        if (historicalStartMonths !== undefined) {
          if (!(M9_HISTORICAL_START_MONTHS as readonly number[]).includes(historicalStartMonths as number)) {
            return portFailure('INVALID_REQUEST', 'unchanged', '历史起点月数无效。');
          }
          months = historicalStartMonths as HistoricalStartMonths;
        }
        if (scenarioId !== undefined && !isNonEmptyString(scenarioId, 128)) {
          return portFailure('INVALID_REQUEST', 'unchanged', '场景标识无效。');
        }
        const commandId = uiM9CreateCommandId(seed, months);
        const request: M9CreateRequest = {
          seed,
          ...(professionId === undefined ? {} : { professionId }),
          ...(months === 0 ? {} : { historicalStartMonths: months }),
          ...(scenarioId === undefined ? {} : { scenarioId }),
          ...(months === 0 ? {} : { commandId }),
        };
        // Only a historical-start creation can be cancelled mid-flight (no world saved yet).
        activeCreate = months > 0 ? { commandId } : null;
        let created: UiEngineResult<M9CreateWorldResult>;
        try {
          created = await getClient().createWorld(request);
        } finally {
          activeCreate = null;
        }
        if (!created.ok) return portFailureFromClient(created, '创建世界失败');
        const createdValue = created.value;
        if (isM9CreateCancelled(createdValue)) {
          const cancelled = createdValue as M9CreateCancelledResult;
          return portFailure(
            'CANCELLED',
            'unchanged',
            `历史起点新建已取消（已完成 ${cancelled.monthsCompleted}/${cancelled.totalMonths} 月）；未写入任何世界。`,
            '未保存任何数据；可稍后重新发起创建。',
          );
        }
        const world = createdValue as M9WorldHead;
        const scope: SessionScope = {
          engine: 'm9',
          worldId: world.worldId,
          branchId: M9_MAIN_BRANCH_ID,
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
        if (!isRecord(scope) || scope.engine !== 'm9'
          || typeof scope.worldId !== 'string' || scope.worldId.length < 1 || scope.worldId.length > 64
          || typeof scope.branchId !== 'string' || scope.branchId.length < 1 || scope.branchId.length > 128) {
          return portFailure(
            'UNSUPPORTED_ENGINE',
            'unchanged',
            isRecord(scope) && scope.engine === 'm5'
              ? UI_LEGACY_ENTRY_HINT
              : 'M9 适配器仅支持合法的 M9 世界作用域。',
          );
        }
        const blocked = currentWriteBlocked<{ revision: number; dashboard: DashboardDto }>();
        if (blocked !== null) return blocked;
        const normalized: SessionScope = {
          engine: 'm9',
          worldId: scope.worldId,
          branchId: scope.branchId,
        };
        const loaded = await getClient().load(normalized.worldId, normalized.branchId);
        if (!loaded.ok) return portFailureFromClient(loaded, '打开世界失败');
        const world = loaded.value;
        const { epoch } = await installSession(normalized, world.revision);
        const dash = await readDashboardFor(normalized, world.revision, epoch);
        if (!dash.ok) {
          const dataStatus: DataStatus = dash.dataStatus === 'unknown' ? 'unknown' : 'unchanged';
          return portFailure(
            dash.code,
            dataStatus,
            `世界已加载，但读取近况失败：${dash.message}`,
          );
        }
        return { ok: true, value: { revision: dash.value.revision, dashboard: dash.value.dashboard } };
      });
    },

    advance(
      scope: SessionScope,
      months: number,
      onProgress?: (progress: { readonly completed: number; readonly total: number }) => void,
    ): Promise<PortResult<AdvanceOutcome>> {
      if (!Number.isInteger(months) || months < 1 || months > UI_M9_ADVANCE_MAX_MONTHS) {
        return Promise.resolve(portFailure(
          'INVALID_REQUEST',
          'unchanged',
          `推进月数必须是 1..${UI_M9_ADVANCE_MAX_MONTHS} 的整数。`,
        ));
      }
      return enqueueWrite(async () => {
        const blocked = currentWriteBlocked<AdvanceOutcome>();
        if (blocked !== null) return blocked;
        if (current === null || !sameScope(current.scope, scope)) {
          return portFailure('NO_WORLD', 'unchanged', '尚未打开该世界，无法推进月份。');
        }
        const actorId = current.dashboard?.controlledCharacterId ?? null;
        if (actorId === null) {
          return portFailure('NO_ACTOR', 'unchanged', '当前没有可行动的受控角色（受控角色可能已死亡或尚未选定），无法推进月份。');
        }
        const commandId = uiAdvanceCommandId(current.revision, months);
        const command = {
          commandId,
          actorId,
          expectedRevision: current.revision,
          kind: 'advance',
          payload: { months, interruptionPolicy: 'important-events' },
        } as M9AdvanceCommand;
        const advancePromise = getClient().advance(command, (progress: M9AdvanceProgress) => {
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
              `推进被引擎拒绝：${rejectionText(outcome.code)}`,
              '未写入任何月份；可修正后重试或重新读取当前状态。',
            );
          }
          const expectedRevision = typeof (outcome as { revision?: unknown }).revision === 'number'
            ? (outcome as { revision: number }).revision
            : (current?.revision ?? 0);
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
        return portFailure(outcome.code, 'unchanged', `推进被引擎拒绝：${rejectionText(outcome.code)}`);
      }
      const expectedRevision = typeof (outcome as { revision?: unknown }).revision === 'number'
        ? (outcome as { revision: number }).revision
        : (current?.revision ?? 0);
      const dash = await readDashboardFor(scope, expectedRevision, readEpoch);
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
        current.revision = saved.value.revision;
        return { ok: true, value: { savedAt: saved.value.savedAtEpochMs } };
      });
    },

    async exportWorld(scope: SessionScope, label: string): Promise<PortResult<{ fileName: string; json: string }>> {
      if (!isRecord(scope) || scope.engine !== 'm9') {
        return portFailure(
          'UNSUPPORTED_ENGINE',
          'unchanged',
          isRecord(scope) && scope.engine === 'm5' ? UI_LEGACY_ENTRY_HINT : 'M9 适配器仅支持导出 M9 世界。',
        );
      }
      const labelError = validateLabel(label, '存档标签');
      if (labelError !== null) return portFailure('INVALID_REQUEST', 'unchanged', labelError);
      const exported = await getClient().exportPortable(scope.worldId, scope.branchId);
      if (!exported.ok) return portFailureFromClient(exported, '导出存档失败');
      const outcome = exported.value;
      const payloadBytes = decodeStrictBase64(outcome.base64);
      if (payloadBytes === null || payloadBytes.byteLength !== outcome.byteLength) {
        return portFailure('PROTOCOL_ERROR', 'unchanged', '导出的便携字节不是有效 base64 或长度不符。');
      }
      // 16 MiB native bound is enforced by serializeUiSaveEnvelope (never widened).
      const trimmedLabel = label.trim();
      const sourceBranchLabel = scope.branchId === M9_MAIN_BRANCH_ID ? '主线' : '分支';
      try {
        const json = serializeUiSaveEnvelope({
          engine: 'm9',
          label: trimmedLabel,
          sourceBranchLabel,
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
      if (parsed.envelope.engine !== 'm9') {
        return portFailure(
          'UNSUPPORTED_ENGINE',
          'unchanged',
          `M9 适配器不能导入 ${parsed.envelope.engine} 存档；请使用对应引擎或旧入口。`,
          '未写入任何数据。',
        );
      }
      let nativeText: string;
      try {
        const decoded = await decodeM9PortableArchive(parsed.payloadBytes);
        nativeText = decoded.text;
      } catch (error) {
        return portFailure(
          archiveFailureCode(error),
          'unchanged',
          `导入预检失败：${archiveFailureMessage(error, '原生存档无法解码')}`,
          '文件不是有效的 M9 便携存档；未写入任何数据。',
        );
      }
      try {
        parseM9PortableArchive(nativeText);
      } catch (error) {
        return portFailure(
          archiveFailureCode(error),
          'unchanged',
          `导入预检失败：${archiveFailureMessage(error, '原生存档校验失败')}`,
          '文件未通过原生校验；未写入任何数据。',
        );
      }
      const preview: ModelImportPreview = {
        engine: 'm9',
        label: parsed.envelope.label,
        sourceBranchLabel: parsed.envelope.sourceBranchLabel,
        bytes: parsed.payloadBytes.byteLength,
      };
      return { ok: true, value: preview };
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
        if (parsed.envelope.engine !== 'm9') {
          return portFailure(
            'UNSUPPORTED_ENGINE',
            'unchanged',
            `M9 适配器不能导入 ${parsed.envelope.engine} 存档；请使用对应引擎或旧入口。`,
            '未写入任何数据。',
          );
        }
        try {
          const decoded = await decodeM9PortableArchive(parsed.payloadBytes);
          parseM9PortableArchive(decoded.text);
        } catch (error) {
          return portFailure(
            archiveFailureCode(error),
            'unchanged',
            `导入失败：${archiveFailureMessage(error, '原生存档校验失败')}`,
            '文件未通过原生校验；未写入任何数据，也未替换当前会话。',
          );
        }
        const imported = await getClient().importPortable(parsed.envelope.payload);
        if (!imported.ok) return portFailureFromClient(imported, '导入世界失败');
        const world = imported.value;
        const scope: SessionScope = {
          engine: 'm9',
          worldId: world.worldId,
          branchId: M9_MAIN_BRANCH_ID,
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
        const actorId = current.dashboard?.controlledCharacterId ?? null;
        const built = buildM9IntentCommand(intent, scope, actorId, current.revision);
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
            `行动被引擎拒绝：${rejectionText(outcome.code)}`,
            '未写入任何数据；可修正后重试。',
          );
        }
        const dash = await readDashboardFor(scope, outcome.revision, readEpoch);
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
            return portFailure(world.code, 'saved', `行动已提交，但读取结果事件失败：${world.message}`);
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
        if (scope === null || !isRecord(scope) || scope.engine !== 'm9') {
          return portFailure('UNSUPPORTED_ENGINE', 'unchanged', 'M9 预检仅支持 M9 世界作用域。');
        }
        if (current === null || !sameScope(current.scope, scope)) {
          return portFailure('STALE', 'unchanged', '当前会话不是该 M9 世界，预检已拒绝。');
        }
        const actorId = current.dashboard?.controlledCharacterId ?? null;
        const revision = current.revision;
        const built = buildM9IntentCommand(intent, scope, actorId, revision);
        if (!built.ok) {
          return portFailure(built.code, 'unchanged', built.message, '未调用引擎，未写入任何数据。');
        }
        const value = await getClient().preflight(built.command, toUiReadScope(scope), {
          epoch: readEpoch,
          revision,
        });
        if (!value.ok) return portFailureFromClient(value, '预检失败');
        const dto = value.value;
        if (dto.revision < revision) {
          return portFailure('STALE', 'unchanged', '预检响应版本落后于当前世界。');
        }
        const allowed = dto.status === 'allowed';
        const result: PreflightResult = {
          revision: dto.revision,
          allowed,
          reason: allowed ? null : rejectionText(dto.code),
          caution: dto.caution === null ? null : cautionText(dto.caution),
          odds: mapPreflightOdds(dto.odds),
        };
        return { ok: true, value: result };
      })();
    },

    readDomain<K extends DomainKind>(
      scope: SessionScope | null,
      query: DomainQuery<K>,
    ): Promise<PortResult<DomainDto<K>>> {
      return readDomainImpl(scope, query);
    },

    manage(scope: SessionScope | null, op: ManageOp): Promise<PortResult<ManageOutcome>> {
      return enqueueWrite(async () => {
        const blocked = currentWriteBlocked<ManageOutcome>();
        if (blocked !== null) return blocked;
        const result = await executeM9Manage(
          {
            client: getClient(),
            current: current === null ? null : { scope: current.scope, revision: current.revision },
            switchBranch: (request) => switchToBranch(request.worldId, request.branchId),
          },
          scope,
          op,
        );
        if (result.ok && result.value.switched) {
          // switchToBranch already installed the session; bump happened there.
          const switchedScope = result.value.scope;
          if (switchedScope !== null && current !== null && sameScope(current.scope, switchedScope)) {
            current.revision = result.value.revision ?? current.revision;
            current.dashboard = result.value.dashboard ?? current.dashboard;
          }
        }
        return result;
      });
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
      activeCreate = null;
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
