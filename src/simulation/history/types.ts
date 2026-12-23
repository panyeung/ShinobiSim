/**
 * M8 Legends Mode read-only projection types (design §7, invariant I-27).
 *
 * This module is deliberately dependency-free: it imports nothing from core
 * contracts, persistence, workers or app. The caller (C3 `m8Queries.ts`)
 * projects the validated M8 world state, the verified archive and the content
 * pack into these readonly shapes and injects the limits from `m8Types.ts`
 * (`M8_LEGENDS_MAX_ENTRIES_PER_KIND`, `M8_LEGENDS_PAGE_SIZE`,
 * `M8_LEGENDS_MAX_TIMELINE`) — no numeric limit literal is duplicated here.
 */

export const LEGENDS_KINDS = [
  'person', 'family', 'place', 'technique', 'artifact', 'event',
] as const;
export type LegendsKind = (typeof LEGENDS_KINDS)[number];

/** Closed error codes raised by the pure Legends accessors (C3/C6 reuse). */
export const LEGENDS_PAGE_OUT_OF_RANGE = 'LEGENDS_PAGE_OUT_OF_RANGE' as const;
export const LEGENDS_ENTRY_NOT_FOUND = 'LEGENDS_ENTRY_NOT_FOUND' as const;
export const LEGENDS_LIMITS_INVALID = 'LEGENDS_LIMITS_INVALID' as const;
export const LEGENDS_KIND_INVALID = 'LEGENDS_KIND_INVALID' as const;
export type LegendsErrorCode =
  | typeof LEGENDS_PAGE_OUT_OF_RANGE
  | typeof LEGENDS_ENTRY_NOT_FOUND
  | typeof LEGENDS_LIMITS_INVALID
  | typeof LEGENDS_KIND_INVALID;

/** Localization key of the fixed history-gap notice (design §7). */
export const LEGENDS_HISTORY_GAP_MESSAGE_KEY = 'm8.legends.historyGap' as const;

export class LegendsError extends Error {
  readonly code: LegendsErrorCode;

  constructor(code: LegendsErrorCode, message?: string) {
    super(message === undefined ? code : `${code}: ${message}`);
    this.name = 'LegendsError';
    this.code = code;
  }
}

/** Injected limits: `maxEntriesPerKind` cap, page size, timeline cap. */
export interface LegendsLimits {
  readonly maxEntriesPerKind: number;
  readonly pageSize: number;
  readonly maxTimeline: number;
}

// ---------------------------------------------------------------------------
// Read-only input projections (supplied by the caller; no core types leak in)
// ---------------------------------------------------------------------------

export interface LegendsEntityRefView {
  readonly kind: string;
  readonly id: string;
}

export type LegendsCharacterStatus = 'living' | 'deceased';

export interface LegendsCharacterView {
  readonly characterId: string;
  readonly status: LegendsCharacterStatus;
  readonly birthMonthIndex: number;
  readonly deathMonthIndex: number | null;
  /** Active clan membership (family link), or null. */
  readonly clanId: string | null;
  /** Current province/location id (place link), or null. */
  readonly locationId: string | null;
}

export interface LegendsClanView {
  readonly clanId: string;
  readonly leaderCharacterId: string | null;
  readonly memberCharacterIds: readonly string[];
}

export interface LegendsSettlementView {
  readonly settlementId: string;
  readonly provinceId: string | null;
}

export type LegendsRealmStatus = 'sealed' | 'open';

export interface LegendsRealmView {
  readonly realmId: string;
  readonly status: LegendsRealmStatus;
  readonly visitorCharacterId: string | null;
  readonly enteredMonthIndex: number | null;
}

export type LegendsTechniqueStatus = 'known' | 'unknown' | 'lost';

export interface LegendsKnowledgeView {
  readonly knowledgeId: string;
  readonly status: LegendsTechniqueStatus;
  readonly inventedMonthIndex: number | null;
  readonly inventorId: string | null;
  readonly carrierIds: readonly string[];
}

export type LegendsArtifactStatus = 'intact' | 'destroyed';

export interface LegendsProvenanceView {
  readonly monthIndex: number;
  readonly fromRef: LegendsEntityRefView | null;
  readonly toRef: LegendsEntityRefView | null;
}

export interface LegendsArtifactView {
  readonly artifactId: string;
  readonly status: LegendsArtifactStatus;
  readonly holder: LegendsEntityRefView | null;
  readonly provenance: readonly LegendsProvenanceView[];
}

export interface LegendsStateProjection {
  readonly characters: readonly LegendsCharacterView[];
  readonly clans: readonly LegendsClanView[];
  readonly settlements: readonly LegendsSettlementView[];
  readonly realms: readonly LegendsRealmView[];
  readonly knowledge: readonly LegendsKnowledgeView[];
  readonly artifacts: readonly LegendsArtifactView[];
}

export interface LegendsEventView {
  readonly eventId: string;
  readonly type: string;
  readonly monthIndex: number;
  readonly sequence: number;
  readonly participants: readonly LegendsEntityRefView[];
}

export interface LegendsHistoryInput {
  readonly events: readonly LegendsEventView[];
  readonly archiveFloorSequence: number;
  readonly legacyEventsUnavailable: number;
  readonly headSequence: number;
}

/** One province definition projected from content (design §7 place source). */
export interface LegendsProvinceDefinition {
  readonly provinceId: string;
  readonly titleKey: string;
}

/** Optional content-derived localization keys; missing entries use fallbacks. */
export interface LegendsTitleKeysProjection {
  readonly person?: Readonly<Record<string, string>>;
  readonly family?: Readonly<Record<string, string>>;
  readonly place?: Readonly<Record<string, string>>;
  readonly technique?: Readonly<Record<string, string>>;
  readonly artifact?: Readonly<Record<string, string>>;
  readonly event?: Readonly<Record<string, string>>;
}

export interface LegendsContentProjection {
  readonly provinces: readonly LegendsProvinceDefinition[];
  /**
   * Closed major-event table (caller passes `M8_LEGENDS_EVENT_TYPES`). Events
   * outside this table never produce an `event` entry.
   */
  readonly legendsEventTypes: readonly string[];
  readonly titleKeys?: LegendsTitleKeysProjection;
}

// ---------------------------------------------------------------------------
// Frozen output shapes
// ---------------------------------------------------------------------------

export interface LegendsHistoryGap {
  readonly floorSequence: number;
  readonly legacyEventsUnavailable: number;
  readonly messageKey: typeof LEGENDS_HISTORY_GAP_MESSAGE_KEY;
}

export interface LegendsEntryBase {
  /** Opaque stable id derived from (kind, raw id); never a raw entity id. */
  readonly entryId: string;
  readonly kind: LegendsKind;
  readonly titleKey: string;
  readonly subtitleKey: string;
  readonly firstMonthIndex: number;
  readonly eventCount: number;
  /** Related stable entryIds present in this index (sorted, unique). */
  readonly relatedEntryIds: readonly string[];
}

export interface LegendsPersonEntry extends LegendsEntryBase {
  readonly kind: 'person';
  readonly status: LegendsCharacterStatus;
  readonly birthMonthIndex: number;
  readonly deathMonthIndex: number | null;
}

export interface LegendsFamilyEntry extends LegendsEntryBase {
  readonly kind: 'family';
}

export type LegendsPlaceKind = 'province' | 'settlement' | 'realm';

export interface LegendsPlaceEntry extends LegendsEntryBase {
  readonly kind: 'place';
  readonly placeKind: LegendsPlaceKind;
}

export interface LegendsTechniqueEntry extends LegendsEntryBase {
  readonly kind: 'technique';
  readonly techniqueStatus: LegendsTechniqueStatus;
}

export interface LegendsArtifactEntry extends LegendsEntryBase {
  readonly kind: 'artifact';
  readonly artifactStatus: LegendsArtifactStatus;
}

export interface LegendsEventEntry extends LegendsEntryBase {
  readonly kind: 'event';
  readonly eventMonthIndex: number;
  readonly eventSequence: number;
  readonly typeKey: string;
}

export type LegendsEntry =
  | LegendsPersonEntry
  | LegendsFamilyEntry
  | LegendsPlaceEntry
  | LegendsTechniqueEntry
  | LegendsArtifactEntry
  | LegendsEventEntry;

export interface LegendsKindIndex {
  readonly kind: LegendsKind;
  readonly entries: readonly LegendsEntry[];
  /** Candidate count before the per-kind cap was applied. */
  readonly totalCount: number;
  readonly truncated: boolean;
}

/** Ordered detail timeline row (design §7 `eventRefs`). */
export interface LegendsEventRef {
  /** Event entry id when that event is present in the index, else null. */
  readonly entryId: string | null;
  readonly monthIndex: number;
  readonly typeKey: string;
  readonly sequence: number;
}

export interface LegendsIndexEvent {
  readonly eventId: string;
  readonly monthIndex: number;
  readonly sequence: number;
  readonly typeKey: string;
  readonly entryId: string | null;
}

export interface LegendsIndex {
  readonly kinds: Readonly<Record<LegendsKind, LegendsKindIndex>>;
  readonly historyGap: LegendsHistoryGap | null;
  readonly archiveFloorSequence: number;
  readonly legacyEventsUnavailable: number;
  readonly headSequence: number;
  readonly oldestMonthIndex: number | null;
  readonly newestMonthIndex: number | null;
  /** Sorted unique events in the archive (internal data for the accessors). */
  readonly events: readonly LegendsIndexEvent[];
  /** Ordered eventId list per indexed entryId (internal data for the accessors). */
  readonly timelineEventIds: Readonly<Record<string, readonly string[]>>;
}

export interface LegendsListPage {
  readonly kind: LegendsKind;
  readonly page: number;
  readonly pageSize: number;
  readonly totalEntries: number;
  readonly totalPages: number;
  readonly truncated: boolean;
  readonly entries: readonly LegendsEntry[];
}

export interface LegendsEntryDetail {
  readonly entry: LegendsEntry;
  readonly eventRefs: readonly LegendsEventRef[];
  readonly truncated: boolean;
  readonly historyGap: LegendsHistoryGap | null;
}

export interface LegendsKindSummary {
  readonly kind: LegendsKind;
  /** Indexed entry count for this kind (after the per-kind cap). */
  readonly count: number;
  readonly truncated: boolean;
}

export interface LegendsOverview {
  readonly historyGap: LegendsHistoryGap | null;
  readonly headSequence: number;
  readonly archiveFloorSequence: number;
  readonly legacyEventsUnavailable: number;
  readonly oldestMonthIndex: number | null;
  readonly newestMonthIndex: number | null;
  readonly kinds: readonly LegendsKindSummary[];
}
