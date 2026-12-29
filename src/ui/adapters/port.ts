/**
 * M10 UI port contracts (design §3.1, §4.1). Declaration only: the worker/client
 * level `UiPort` is implemented by C3 `adapters/m9.ts`; the action layer
 * `UiActions` is implemented by C3 `src/ui/actions.ts`.
 */
import type {
  AdvanceOutcome,
  AdvanceProgress,
  CapabilityLabel,
  ChroniclePageDto,
  ChroniclePageQuery,
  CreateWorldInput,
  DashboardDto,
  EngineId,
  IntentOutcome,
  LegacyCreateWorldInput,
  ManageOp,
  ManageOutcome,
  PeoplePageDto,
  PeoplePageQuery,
  PersonDetailDto,
  PersonDetailOptions,
  PreflightResult,
  SessionScope,
  UiCatalogEntryV1,
} from '../model';
import type { DomainDto, DomainKind, DomainQuery } from '../domains';
import type { UiIntent } from '../intents';

export type DataStatus = 'saved' | 'unchanged' | 'unknown';

export type PortResult<T> =
  | { readonly ok: true; readonly value: T }
  | {
      readonly ok: false;
      readonly code: string;
      readonly dataStatus: DataStatus;
      readonly message: string;
      readonly nextStep: string;
    };

export interface ImportPreview {
  readonly engine: EngineId;
  readonly label: string;
  readonly sourceBranchLabel: string;
  readonly bytes: number;
}

/** Worker/client-level read-write port; only adapters may talk to workers through it. */
export interface UiPort {
  capabilities(): readonly CapabilityLabel[];
  createWorld(input: CreateWorldInput): Promise<PortResult<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>>;
  loadWorld(scope: SessionScope): Promise<PortResult<{ revision: number; dashboard: DashboardDto }>>;
  advance(
    scope: SessionScope,
    months: number,
    onProgress?: (progress: AdvanceProgress) => void,
  ): Promise<PortResult<AdvanceOutcome>>;
  cancelAdvance(scope: SessionScope): Promise<PortResult<{ revision: number; dashboard: DashboardDto }>>;
  saveWorld(scope: SessionScope, label: string): Promise<PortResult<{ savedAt: number }>>;
  exportWorld(scope: SessionScope, label: string): Promise<PortResult<{ fileName: string; json: string }>>;
  preflightImport(jsonText: string): Promise<PortResult<ImportPreview>>;
  importWorld(jsonText: string): Promise<PortResult<{ scope: SessionScope; revision: number; dashboard: DashboardDto }>>;
  readPeople(scope: SessionScope, query: PeoplePageQuery): Promise<PortResult<PeoplePageDto>>;
  readPerson(scope: SessionScope, characterId: string, options: PersonDetailOptions): Promise<PortResult<PersonDetailDto | null>>;
  readChronicle(scope: SessionScope, query: ChroniclePageQuery): Promise<PortResult<ChroniclePageDto>>;
  execute(scope: SessionScope, intent: UiIntent): Promise<PortResult<IntentOutcome>>;
  preflight(scope: SessionScope, intent: UiIntent): Promise<PortResult<PreflightResult>>;
  readDomain<K extends DomainKind>(
    scope: SessionScope | null,
    query: DomainQuery<K>,
  ): Promise<PortResult<DomainDto<K>>>;
  manage(scope: SessionScope | null, op: ManageOp): Promise<PortResult<ManageOutcome>>;
  listCatalog(): Promise<PortResult<readonly UiCatalogEntryV1[]>>;
  registerCatalogEntry(entry: Pick<UiCatalogEntryV1, 'engine' | 'worldId' | 'branchId' | 'label' | 'lastOpenedAt' | 'lastSavedAt'>): Promise<PortResult<UiCatalogEntryV1>>;
  removeCatalogEntry(key: string): Promise<PortResult<void>>;
  dispose(): Promise<void>;
}

/**
 * Action-layer contract (implemented by C3 `src/ui/actions.ts`).
 *
 * Writes are serial entry points guarded by session epoch: stale responses
 * never land in the store; a pending operation is visible synchronously
 * (`operation.status === 'running'`); failures write
 * `operation.status === 'failed'` with `dataStatus: 'saved' | 'unchanged' |
 * 'unknown'` and three-part message/nextStep, never optimistic updates and
 * never a blanket "save unaffected" claim.
 *
 * Reads are concurrent, store-free facades: the three page reads
 * (`readPeople` / `readPerson` / `readChronicle`) plus the catalog refresh
 * (`refreshCatalog`, list-only and never touching `operation`/`sessionUnknown`
 * /writes). The page reads capture the current non-none session scope, epoch,
 * revision and actions epoch at call time and never enter the write lifecycle
 * (no global busy/operation/notices/selection/session/catalog/prefs changes,
 * no `runWrite`/`precheckWrite`, no sessionUnknown), revalidating the captured
 * context after await so late successes and late failures both become `STALE`
 * results instead of landing in a newer session. `refreshCatalog` is a
 * latest-request-wins read: its commit is checked against the read sequence,
 * actions epoch and the catalog invalidation generation, so a late list can
 * never revive a removed entry or overwrite a newer registration.
 */
export interface UiActions {
  /**
   * Read prefs + catalog and resolve the current hash; only the four
   * session routes (home/people/person/chronicle) redirect to menu without a
   * session (`saves`/`settings` stay reachable). Bootstrap-only: calling
   * `init` again re-applies cold-start prefs and forces `developer = false`;
   * that reset is an intentional startup-interface limitation, not a retry
   * API (retry catalog reads with `refreshCatalog`).
   */
  init(): Promise<void>;
  /** Navigate only within the route hash whitelist. */
  navigate(hash: string): void;
  /**
   * Canonical input is `CreateWorldInput` (engine-discriminated union).
   * `LegacyCreateWorldInput` is only a C1 compile seam for the untouched
   * `pages/new.tsx` call site until U1 updates it; the action rejects it
   * explicitly and never treats it as a success.
   */
  createWorld(input: CreateWorldInput | LegacyCreateWorldInput): Promise<void>;
  continueWorld(entry: UiCatalogEntryV1): Promise<void>;
  advance(months: number): Promise<void>;
  cancelAdvance(): Promise<void>;
  save(label: string): Promise<void>;
  /** Returns `.shinobi-ui.json` text on success, or null after recording an error notice. */
  exportSave(label: string): Promise<string | null>;
  preflightImport(jsonText: string): Promise<ImportPreview | null>;
  confirmImport(jsonText: string): Promise<void>;
  setPref(key: 'developer' | 'motion' | 'helpSeen', value: boolean | 'system' | 'reduced'): void;
  selectCharacter(characterId: string | null): void;
  dismissNotice(index: number): void;
  /** Developer entry: ends the current unified session and releases its lock before legacy navigation. */
  openLegacy(): Promise<void>;
  retry(): Promise<void>;
  dispose(): Promise<void>;
  /** Read-only people page facade over the current session scope; concurrent and store-free. */
  readPeople(query: PeoplePageQuery): Promise<PortResult<PeoplePageDto>>;
  /** Read-only person detail facade; `developer` is forced off unless options, snapshot and prefs all agree. */
  readPerson(characterId: string, options: PersonDetailOptions): Promise<PortResult<PersonDetailDto | null>>;
  /** Read-only chronicle page facade over the complete archive; concurrent and store-free. */
  readChronicle(query: ChroniclePageQuery): Promise<PortResult<ChroniclePageDto>>;
  /** Execute one typed intent in the current session (serialized write lifecycle). */
  execute(intent: UiIntent): Promise<PortResult<IntentOutcome>>;
  /** Preflight one typed intent without writing state, history, RNG or storage. */
  preflight(intent: UiIntent): Promise<PortResult<PreflightResult>>;
  /** Read one domain DTO in the current session (session-free kinds use `null` scope). */
  readDomain<K extends DomainKind>(query: DomainQuery<K>): Promise<PortResult<DomainDto<K>>>;
  /** Manage snapshots/branches (M9 session) or mods (session-free allowed). */
  manage(op: ManageOp): Promise<PortResult<ManageOutcome>>;
  /** Session-free catalog metadata write (never deletes a stored world); serialized with other writes. */
  removeCatalogEntry(key: string): Promise<PortResult<void>>;
  /** Read-only catalog list refresh; concurrent, never changes operation/session/prefs. */
  refreshCatalog(): Promise<PortResult<void>>;
}
