import { compareStableIds } from '../simulation/core/ids';
import type {
  M5ArchiveHistoryFilters,
} from '../workers/m5Protocol';
import type { M5UiTextKey } from './localization';

/** D59 structural widening: only the event slice read by these helpers. */
type M5ArchiveEventLike = {
  readonly id: string;
  readonly sequence: number;
  readonly monthIndex: number;
  readonly type: string;
  readonly payload?: unknown;
  readonly participants?: readonly unknown[];
};

type M5BiographyLike = {
  readonly eventCountsByType: Readonly<Record<string, number>>;
  readonly archiveEventCount: number;
  readonly recentEvents: readonly M5ArchiveEventLike[];
};

export const M5_HISTORY_PAGE_SIZE = 20;
export const M5_HISTORY_BIO_EVENT_LIMIT = 200;
export const M5_HISTORY_BIO_RECENT_DISPLAY_LIMIT = 10;

export const M5_HISTORY_EVENT_TYPES = [
  'month_advanced',
  'character_initialized',
  'goal_selected',
  'activity_started',
  'skill_progressed',
  'travel_edge_arrived',
  'activity_completed',
  'goal_cycle_completed',
  'world_migrated',
  'world_upgraded',
  'character_born',
  'parentage_established',
  'relationship_changed',
  'relationship_effect_skipped',
  'education_started',
  'education_progressed',
  'education_completed',
  'mentor_link_skipped',
  'character_died',
  'activity_interrupted',
  'legacy_focus_changed',
  'contract_created',
  'contract_accepted',
  'contract_completed',
  'contract_cancelled',
  'contract_failed',
  'contract_settled',
  'contract_delivery_progressed',
  'settlement_month_settled',
  'resources_transferred',
  'controlled_character_changed',
  'office_vacated',
  'office_filled',
  'delegation_granted',
  'delegation_revoked',
  'combat_encounter_started',
  'combat_round_resolved',
  'combat_injury_applied',
  'combat_capture_created',
  'combat_encounter_resolved',
  'injury_recovered',
  'captive_escape_succeeded',
  'captive_escape_failed',
  'captive_released',
  'clan_leader_changed',
  'conflict_avoided',
  'sandbox_settings_changed',
  'training_started',
  'free_travel_started',
] as const;

export interface M5HistoryFiltersState {
  readonly eventType: string;
  readonly participantId: string;
  readonly monthFrom: string;
  readonly monthTo: string;
}

export type M5HistoryFilterValidation =
  | { readonly ok: true; readonly filters: M5ArchiveHistoryFilters }
  | { readonly ok: false; readonly reasonKey: M5UiTextKey };

export function m5EmptyHistoryFilters(): M5HistoryFiltersState {
  return { eventType: '', participantId: '', monthFrom: '', monthTo: '' };
}

function parseMonthField(raw: string): { readonly ok: true; readonly value: number | undefined } | { readonly ok: false } {
  const trimmed = raw.trim();
  if (trimmed.length === 0) return { ok: true, value: undefined };
  if (!/^\d+$/.test(trimmed)) return { ok: false };
  const value = Number(trimmed);
  if (!Number.isSafeInteger(value) || value < 0) return { ok: false };
  return { ok: true, value };
}

export function m5ParseHistoryFilters(input: M5HistoryFiltersState): M5HistoryFilterValidation {
  const from = parseMonthField(input.monthFrom);
  const to = parseMonthField(input.monthTo);
  if (!from.ok || !to.ok) return { ok: false, reasonKey: 'm5.history.filterInvalidMonth' };
  if (from.value !== undefined && to.value !== undefined && from.value > to.value) {
    return { ok: false, reasonKey: 'm5.history.filterRangeInvalid' };
  }
  const filters: {
    types?: readonly string[];
    participantId?: string;
    monthFrom?: number;
    monthTo?: number;
  } = {};
  if (input.eventType.length > 0) filters.types = [input.eventType];
  if (input.participantId.length > 0) filters.participantId = input.participantId;
  if (from.value !== undefined) filters.monthFrom = from.value;
  if (to.value !== undefined) filters.monthTo = to.value;
  return { ok: true, filters };
}

export function m5HistoryDisplayPageCount(matchedEventCount: number, pageSize: number): number {
  if (matchedEventCount <= 0) return 1;
  return Math.max(1, Math.ceil(matchedEventCount / pageSize));
}

export function m5HistoryLatestPageIndex(matchedEventCount: number, pageSize: number): number {
  if (matchedEventCount <= 0) return 0;
  return Math.max(0, Math.ceil(matchedEventCount / pageSize) - 1);
}

export function m5HistoryPageIndexForDisplay(
  matchedEventCount: number,
  pageSize: number,
  displayPage: number,
): number {
  const latest = m5HistoryLatestPageIndex(matchedEventCount, pageSize);
  const clampedDisplayPage = Math.max(0, Math.min(displayPage, m5HistoryDisplayPageCount(matchedEventCount, pageSize) - 1));
  return Math.max(0, latest - clampedDisplayPage);
}

export function m5HistoryNewestFirst<T extends M5ArchiveEventLike>(events: readonly T[]): T[] {
  return [...events].sort((left, right) => right.sequence - left.sequence);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function m5EventCharacterParticipantIds(
  event: M5ArchiveEventLike,
  knownCharacterIds?: ReadonlySet<string>,
): string[] {
  const participants: readonly unknown[] = 'participants' in event && Array.isArray(event.participants)
    ? event.participants
    : [];
  const ids = new Set<string>();
  for (const participant of participants) {
    if (typeof participant === 'string') {
      if (knownCharacterIds === undefined || knownCharacterIds.has(participant)) ids.add(participant);
      continue;
    }
    if (!isRecord(participant)) continue;
    const kind = participant.kind;
    const id = participant.id;
    if (typeof id !== 'string' || id.length === 0) continue;
    if (kind === 'character' || (knownCharacterIds !== undefined && knownCharacterIds.has(id))) {
      ids.add(id);
    }
  }
  return [...ids].sort(compareStableIds);
}

export const M5_HISTORY_BIOGRAPHY_CATEGORIES = [
  'relationships',
  'training',
  'contracts',
  'combat',
  'clan',
  'succession',
] as const;

export type M5HistoryBiographyCategory = (typeof M5_HISTORY_BIOGRAPHY_CATEGORIES)[number];

export const M5_HISTORY_BIOGRAPHY_EVENT_TYPES: Readonly<Record<M5HistoryBiographyCategory, readonly string[]>> = {
  relationships: ['relationship_changed', 'relationship_effect_skipped'],
  training: [
    'training_started', 'education_started', 'education_progressed',
    'education_completed', 'mentor_link_skipped',
  ],
  contracts: [
    'contract_created', 'contract_accepted', 'contract_completed', 'contract_failed',
    'contract_cancelled', 'contract_settled', 'contract_delivery_progressed',
  ],
  combat: [
    'combat_encounter_started', 'combat_round_resolved', 'combat_injury_applied',
    'combat_capture_created', 'combat_encounter_resolved', 'injury_recovered',
    'captive_escape_succeeded', 'captive_escape_failed', 'captive_released',
    'conflict_avoided',
  ],
  clan: ['clan_leader_changed'],
  succession: [
    'character_initialized', 'character_born', 'character_died', 'parentage_established',
    'controlled_character_changed', 'legacy_focus_changed',
  ],
};

const CLASSIFIED_EVENT_TYPES: ReadonlySet<string> = new Set(
  Object.values(M5_HISTORY_BIOGRAPHY_EVENT_TYPES).flat(),
);

export interface M5HistoryBiographyCategoryCount {
  readonly category: M5HistoryBiographyCategory;
  readonly count: number;
}

export interface M5HistoryBiographyCounts {
  readonly categories: readonly M5HistoryBiographyCategoryCount[];
  readonly classifiedCount: number;
  readonly otherCount: number;
  readonly totalCount: number;
  readonly archiveEventCount: number;
  readonly reconciles: boolean;
}

export function m5BiographyCategoryCounts(biography: M5BiographyLike): M5HistoryBiographyCounts {
  const countsByType = biography.eventCountsByType;
  const countOf = (types: readonly string[]): number =>
    types.reduce((sum, type) => sum + (countsByType[type] ?? 0), 0);
  const categories = M5_HISTORY_BIOGRAPHY_CATEGORIES.map((category) => ({
    category,
    count: countOf(M5_HISTORY_BIOGRAPHY_EVENT_TYPES[category]),
  }));
  const classifiedCount = categories.reduce((sum, entry) => sum + entry.count, 0);
  const otherCount = Object.entries(countsByType)
    .filter(([type]) => !CLASSIFIED_EVENT_TYPES.has(type))
    .reduce((sum, [, count]) => sum + count, 0);
  const totalCount = Object.values(countsByType).reduce((sum, count) => sum + count, 0);
  return {
    categories,
    classifiedCount,
    otherCount,
    totalCount,
    archiveEventCount: biography.archiveEventCount,
    reconciles: totalCount === biography.archiveEventCount
      && classifiedCount + otherCount === totalCount,
  };
}

export function m5BiographyCategoryEvents<T extends M5ArchiveEventLike>(
  biography: { readonly recentEvents: readonly T[] },
  category: M5HistoryBiographyCategory,
  limit = M5_HISTORY_BIO_RECENT_DISPLAY_LIMIT,
): T[] {
  const types = new Set(M5_HISTORY_BIOGRAPHY_EVENT_TYPES[category]);
  return m5HistoryNewestFirst(
    biography.recentEvents.filter((event) => types.has(event.type)),
  ).slice(0, limit);
}
