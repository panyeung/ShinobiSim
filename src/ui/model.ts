/**
 * M10 unified UI contract (design §3, §4, §6).
 *
 * Pure TypeScript DTO / discriminated-union types only. This module must not
 * import preact, `src/workers/**`, `src/simulation/**` or `src/persistence/**`.
 * Named types here are the single source of names shared by C2 (shell), C3
 * (adapters), C4/C5 (pages).
 */
import type { DataStatus, UiActions } from './adapters/port';

export type EngineId = 'm9' | 'm5' | 'm6';

/** D52: stage 1 exposes `standard-legacy` only; stage 2 adds the other two. */
export type CapabilityLabel = 'standard-legacy' | 'career-combat' | 'civilization';

export interface SessionScope {
  readonly engine: EngineId;
  readonly worldId: string;
  readonly branchId: string;
}

/* ------------------------------------------------------------------------- */
/* M11 port contract (design §5.2)                                           */
/* ------------------------------------------------------------------------- */

export type HistoricalStartMonths = 0 | 60 | 120 | 180 | 240;

export interface CreateWorldBaseInput {
  readonly name: string;
  readonly seed: string;
  /** `null` selects the engine's default profession (M9 stage-1 behaviour). */
  readonly professionId: string | null;
}

/** M6 (career + civilization) world creation input. */
export interface CreateM6WorldInput extends CreateWorldBaseInput {
  readonly engine: 'm6';
}

/**
 * M9 (standard and legacy) world creation input. `historicalStartMonths` and
 * `scenarioId` are mutually exclusive (D49).
 */
export type CreateM9WorldInput = CreateWorldBaseInput & {
  readonly engine: 'm9';
} & (
  | { readonly historicalStartMonths?: never; readonly scenarioId?: never }
  | { readonly historicalStartMonths: HistoricalStartMonths; readonly scenarioId?: never }
  | { readonly historicalStartMonths?: never; readonly scenarioId: string }
);

export type CreateWorldInput = CreateM6WorldInput | CreateM9WorldInput;

/**
 * C1 compile seam for the not-yet-updated `pages/new.tsx` (U1 replaces the call
 * site). Actions reject this legacy shape explicitly; it is never a success path.
 */
export interface LegacyCreateWorldInput {
  readonly name: string;
  readonly seed: string;
}

export interface AdvanceProgress {
  readonly completed: number;
  readonly total: number;
}

export type AdvanceOutcomeKind = 'completed' | 'cancelled' | 'interrupted';

export type PauseReason = 'CONTROLLED_CHARACTER_DIED' | 'FOCUSED_CHARACTER_DIED';

export interface AdvanceOutcome {
  readonly revision: number;
  readonly dashboard: DashboardDto;
  readonly outcome: AdvanceOutcomeKind;
  readonly completedMonths: number;
  readonly pauseReason: PauseReason | null;
}

export interface IntentOutcome {
  readonly revision: number;
  readonly dashboard: DashboardDto;
  readonly events: readonly NarrativeEventDto[];
}

export interface OddsOutcome {
  readonly outcome: string;
  readonly label: string;
  readonly chanceBP: number;
}

export type PreflightOdds =
  | { readonly kind: 'none' }
  | { readonly kind: 'chance'; readonly chanceBP: number }
  | { readonly kind: 'outcomes'; readonly outcomes: readonly OddsOutcome[] }
  | { readonly kind: 'multi-step' };

export interface PreflightResult {
  readonly revision: number;
  readonly allowed: boolean;
  readonly reason: string | null;
  readonly caution: string | null;
  readonly odds: PreflightOdds;
}

export type SnapshotManageOp =
  | { readonly kind: 'snapshot.create'; readonly label: string }
  | { readonly kind: 'snapshot.delete'; readonly snapshotId: string }
  | { readonly kind: 'snapshot.restore'; readonly snapshotId: string; readonly label: string };

export type BranchCreateSource =
  | { readonly kind: 'head' }
  | { readonly kind: 'snapshot'; readonly snapshotId: string };

export type BranchManageOp =
  | { readonly kind: 'branch.create'; readonly label: string; readonly from: BranchCreateSource }
  | { readonly kind: 'branch.rename'; readonly branchId: string; readonly label: string }
  | { readonly kind: 'branch.delete'; readonly branchId: string }
  | { readonly kind: 'branch.open'; readonly branchId: string };

export type ModManageOp =
  | { readonly kind: 'mod.install'; readonly base64: string; readonly fileName?: string }
  | { readonly kind: 'mod.enable'; readonly modId: string }
  | { readonly kind: 'mod.disable'; readonly modId: string }
  | { readonly kind: 'mod.remove'; readonly modId: string }
  | { readonly kind: 'mod.export'; readonly modId: string };

export type ManageOp = SnapshotManageOp | BranchManageOp | ModManageOp;

export type ManageOpKind = ManageOp['kind'];

export interface ModExportOutcome {
  readonly fileName: string;
  readonly base64: string;
  readonly sha256: string;
  readonly byteLength: number;
}

export interface ManageOutcome {
  readonly op: ManageOpKind;
  /** True when restore/open switched the active scope (epoch, lock and catalog). */
  readonly switched: boolean;
  readonly scope: SessionScope | null;
  readonly revision: number | null;
  readonly dashboard: DashboardDto | null;
  readonly label: string | null;
  readonly export: ModExportOutcome | null;
}

export type LockState = 'owned' | 'read-only' | 'unsupported';

export type CharacterLifeStatus = 'living' | 'deceased';

export interface HealthSummaryDto {
  readonly vitality: number;
  readonly energy: number;
  readonly injuryCount: number;
  readonly captive: boolean;
}

export interface PersonSummaryDto {
  readonly characterId: string;
  readonly name: string;
  readonly ageMonths: number;
  readonly lifeStatus: CharacterLifeStatus;
  readonly locationId: string;
  readonly locationName: string;
  readonly professionId: string | null;
  readonly professionLabel: string | null;
  readonly health: HealthSummaryDto;
}

export interface NarrativeEventDto {
  readonly eventId: string;
  readonly sequence: number;
  readonly month: number;
  readonly type: string;
  readonly title: string;
  readonly detail: string;
  readonly characterIds: readonly string[];
}

export interface ArchiveGapDto {
  readonly archiveFloor: number;
  readonly legacyUnavailable: number;
  readonly complete: boolean;
}

export interface PopulationSummaryDto {
  readonly livingCharacters: number;
  readonly totalCharacters: number;
  readonly settlementPopulation: number;
}

export interface DashboardDto {
  readonly scope: SessionScope;
  readonly revision: number;
  readonly month: number;
  readonly controlledCharacterId: string | null;
  readonly controlledCharacter: PersonSummaryDto | null;
  readonly controlledActivityLabel: string | null;
  readonly population: PopulationSummaryDto;
  /** Most recent narrative events, at most 50, stable order. */
  readonly recentEvents: readonly NarrativeEventDto[];
  readonly archiveGap: ArchiveGapDto;
}

/** `page` is 0-based; `pageSize` is validated 1..50 by the read port. */
export interface PeoplePageQuery {
  readonly page: number;
  readonly pageSize: number;
  readonly search?: string;
  readonly aliveOnly?: boolean;
}

export interface PeoplePageDto {
  readonly scope: SessionScope;
  readonly revision: number;
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly hasNext: boolean;
  readonly items: readonly PersonSummaryDto[];
}

/** Developer-only utility evidence; never present on the ordinary person DTO. */
export interface PersonUtilityDto {
  readonly kind: 'goal' | 'action';
  readonly id: string;
  readonly score: number;
  readonly month: number | null;
}

/** Developer-only person details (goals / genes / utility); D52 developer mode is default off. */
export interface PersonDeveloperDto {
  readonly goalIds: readonly string[];
  readonly genes: Readonly<Record<string, readonly [number, number]>>;
  readonly utility: readonly PersonUtilityDto[];
  readonly attributes: Readonly<Record<string, number>>;
  readonly skills: Readonly<Record<string, { readonly xp: number }>>;
  readonly aptitudeBP: number;
}

/** Person detail is looked up by `characterId`; missing characters return `null` from the port. */
export interface PersonDetailDto {
  readonly scope: SessionScope;
  readonly revision: number;
  readonly characterId: string;
  readonly name: string;
  readonly ageMonths: number;
  readonly lifeStatus: CharacterLifeStatus;
  readonly deathMonth: number | null;
  readonly deathCause: 'age' | 'combat' | null;
  readonly locationId: string;
  readonly locationName: string;
  readonly professionId: string | null;
  readonly professionLabel: string | null;
  readonly health: HealthSummaryDto;
  readonly activityLabel: string | null;
  readonly developer: PersonDeveloperDto | null;
}

export interface PersonDetailOptions {
  readonly developer: boolean;
}

/** `page` is 0-based; `pageSize` is validated 1..50 by the read port. */
export interface ChroniclePageQuery {
  readonly page: number;
  readonly pageSize: number;
  readonly monthFrom?: number;
  readonly monthTo?: number;
  readonly characterId?: string;
  readonly type?: string;
}

export interface ChroniclePageDto {
  readonly scope: SessionScope;
  readonly revision: number;
  readonly page: number;
  readonly pageSize: number;
  readonly total: number;
  readonly hasNext: boolean;
  readonly monthFrom: number | null;
  readonly monthTo: number | null;
  readonly characterId: string | null;
  readonly type: string | null;
  readonly archiveFloor: number;
  readonly legacyUnavailable: number;
  readonly items: readonly NarrativeEventDto[];
}

export type UiSession =
  | { readonly kind: 'none' }
  | {
      readonly kind: EngineId;
      readonly epoch: number;
      readonly scope: SessionScope;
      readonly capabilities: readonly CapabilityLabel[];
      readonly revision: number;
      readonly dashboard: DashboardDto;
      readonly lock: LockState;
    };

export type OperationState =
  | { readonly status: 'idle' }
  | {
      readonly status: 'running';
      readonly id: string;
      readonly label: string;
      readonly progress?: { readonly completed: number; readonly total: number };
      readonly cancelSupported: boolean;
    }
  | {
      readonly status: 'failed';
      readonly code: string;
      readonly dataStatus: DataStatus;
      readonly message: string;
      readonly nextStep: string;
    };

export interface Notice {
  readonly kind: 'success' | 'error';
  readonly message: string;
  readonly persistent: boolean;
  readonly code?: string;
}

export interface UiPrefs {
  readonly schemaVersion: 1;
  readonly developer: boolean;
  readonly motion: 'system' | 'reduced';
  readonly helpSeen: boolean;
}

/** Catalog key is `engine/worldId/branchId`; uiFormat is the catalog record version. */
export interface UiCatalogEntryV1 {
  readonly key: string;
  readonly engine: EngineId;
  readonly worldId: string;
  readonly branchId: string;
  readonly label: string;
  readonly lastOpenedAt: number;
  readonly lastSavedAt: number;
  readonly uiFormat: 1;
}

export interface UiSaveEnvelopeV1 {
  readonly format: 'shinobi-ui-save';
  readonly formatVersion: 1;
  readonly engine: EngineId;
  readonly label: string;
  readonly sourceBranchLabel: string;
  readonly payloadEncoding: 'base64';
  readonly payload: string;
}

export type RouteId =
  | 'menu'
  | 'new'
  | 'home'
  | 'people'
  | 'person'
  | 'chronicle'
  | 'saves'
  | 'settings'
  | 'developer'
  | 'map'
  | 'skills'
  | 'contracts'
  | 'combat'
  | 'family'
  | 'nations'
  | 'mystery'
  | 'intel'
  | 'lore'
  | 'legacy'
  | 'mods'
  | 'editor'
  | 'share';

export interface Route {
  readonly id: RouteId;
  readonly params: Readonly<Record<string, string>>;
}

export interface UiSnapshot {
  readonly route: Route;
  readonly session: UiSession;
  readonly operation: OperationState;
  readonly notices: readonly Notice[];
  readonly prefs: UiPrefs;
  readonly catalog: readonly UiCatalogEntryV1[];
  readonly selection: { readonly characterId: string | null };
  readonly developer: boolean;
}

export interface UiStore {
  getSnapshot(): UiSnapshot;
  subscribe(listener: (snapshot: UiSnapshot) => void): () => void;
  setState(updater: (snapshot: UiSnapshot) => UiSnapshot): void;
}

/** Page component props fixed by C2 `routes.ts` (`ComponentType<PageProps>`). */
export interface PageProps {
  readonly snapshot: UiSnapshot;
  readonly actions: UiActions;
}
