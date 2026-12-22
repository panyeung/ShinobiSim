import { z } from 'zod';

import { deepFreeze } from './freeze';
import { createM7ContentRegistry } from './m7Content';
import type { ContentManifest, ContentPack, ContentRegistry } from './registry';
import {
  M8_CONTENT_PACK_ID,
  M8_CONTENT_PACK_VERSION,
  M8_CONTENT_VERSION,
} from './m8Types';

const HISTORICAL_START_MENU = [60, 120, 180, 240] as const;
const FROZEN_BASE_PACK_IDS = [
  'core', 'shinobi-m1', 'shinobi-m3', 'shinobi-m4', 'shinobi-m5', 'shinobi-m6', 'shinobi-m7',
] as const;

export const M8_CONTENT_DEFINITION_KINDS = deepFreeze(['m8_historical_start'] as const);
export type M8ContentDefinitionKind = (typeof M8_CONTENT_DEFINITION_KINDS)[number];

const m8HistoricalStartDataSchema = z.object({
  months: z.union([z.literal(60), z.literal(120), z.literal(180), z.literal(240)]),
  labelKey: z.string().min(1).max(128),
}).strict();

/** Production M8 content: the four historical-start menu records (design §2.1, §3). */
export const M8_CONTENT_PACK: ContentPack = deepFreeze({
  id: M8_CONTENT_PACK_ID,
  version: M8_CONTENT_VERSION,
  definitions: HISTORICAL_START_MENU.map((months) => ({
    id: `${M8_CONTENT_PACK_ID}:historical-start-${months}`,
    kind: M8_CONTENT_DEFINITION_KINDS[0],
    version: M8_CONTENT_VERSION,
    data: { months, labelKey: `m8.historicalStart.${months}` },
  })),
}) as ContentPack;

function parseHistoricalStartData(definitionId: string, data: unknown): { months: 60 | 120 | 180 | 240; labelKey: string } {
  try {
    return m8HistoricalStartDataSchema.parse(data);
  } catch {
    throw new Error(`M8 content definition ${definitionId} has invalid historical start data`);
  }
}

function validateM8Pack(m8Pack: ContentPack): void {
  if (m8Pack.id !== M8_CONTENT_PACK_ID || m8Pack.version !== M8_CONTENT_VERSION) {
    throw new Error(
      `M8 content pack must be ${M8_CONTENT_PACK_VERSION}, not ${m8Pack.id}@${m8Pack.version}`,
    );
  }
  const kinds = new Set<string>(M8_CONTENT_DEFINITION_KINDS);
  const seenMonths = new Set<number>();
  for (const entry of m8Pack.definitions) {
    if (!entry.id.startsWith(`${M8_CONTENT_PACK_ID}:`)) {
      throw new Error(`M8 content definition ${entry.id} is misplaced outside the ${M8_CONTENT_PACK_ID} pack`);
    }
    if (!kinds.has(entry.kind)) {
      throw new Error(`M8 content has an unknown or closed definition kind: ${entry.kind}`);
    }
    if (entry.version !== M8_CONTENT_VERSION) {
      throw new Error(`M8 content definition ${entry.id} must use version ${M8_CONTENT_VERSION}, not ${entry.version}`);
    }
    const parsed = parseHistoricalStartData(entry.id, entry.data);
    if (entry.id !== `${M8_CONTENT_PACK_ID}:historical-start-${parsed.months}`) {
      throw new Error(`M8 content definition ${entry.id} must equal its record id historical-start-${parsed.months}`);
    }
    if (seenMonths.has(parsed.months)) {
      throw new Error(`M8 content defines duplicate historical start months: ${parsed.months}`);
    }
    seenMonths.add(parsed.months);
  }
  if (m8Pack.definitions.length !== HISTORICAL_START_MENU.length
    || HISTORICAL_START_MENU.some((months) => !seenMonths.has(months))) {
    throw new Error('M8 content must define exactly the four historical start records (60, 120, 180, 240)');
  }
}

/**
 * Registers the additive `shinobi-m8@1.0.0` pack on top of the frozen M7
 * registry. Every base pack keeps its exact definitions, version and hash.
 */
export function createM8ContentRegistry(
  baseRegistry: ContentRegistry = createM7ContentRegistry(),
  m8Pack: ContentPack = M8_CONTENT_PACK,
): ContentRegistry {
  validateM8Pack(m8Pack);
  return baseRegistry.withPacks(m8Pack);
}

export const M8_CONTENT_MANIFEST: ContentManifest = createM8ContentRegistry().manifest();
export const M8_CONTENT_HASH: string = M8_CONTENT_MANIFEST.hash;

export interface M8HistoricalStartRecord {
  readonly entryId: string;
  readonly months: 60 | 120 | 180 | 240;
  readonly labelKey: string;
}

/** Smallest validated read-only surface M8 consumers need from the content pack. */
export interface M8Content {
  readonly manifest: ContentManifest;
  readonly contentHash: string;
  readonly historicalStarts: readonly M8HistoricalStartRecord[];
  historicalStart(months: 60 | 120 | 180 | 240): M8HistoricalStartRecord;
}

/**
 * Validates the closed M8 historical-start records against the frozen menu and
 * the bound M0–M7 packs, then returns the smallest read-only resolver surface.
 * Every validation failure rejects atomically before any result is returned.
 */
export function m8Content(registry: ContentRegistry = createM8ContentRegistry()): M8Content {
  const manifest = registry.manifest();
  const pack = manifest.packs.find(({ id }) => id === M8_CONTENT_PACK_ID);
  if (pack === undefined) throw new Error('M8 content requires the shinobi-m8 content pack');
  if (pack.version !== M8_CONTENT_VERSION) {
    throw new Error(`M8 content pack version must be ${M8_CONTENT_VERSION}, not ${pack.version}`);
  }
  for (const basePackId of FROZEN_BASE_PACK_IDS) {
    if (!manifest.packs.some(({ id }) => id === basePackId)) {
      throw new Error(`M8 content requires the frozen ${basePackId} content pack`);
    }
  }

  const definitions = registry.definitions().filter(({ id }) => id.startsWith(`${M8_CONTENT_PACK_ID}:`));
  const kinds = new Set<string>(M8_CONTENT_DEFINITION_KINDS);
  const records: M8HistoricalStartRecord[] = [];
  for (const entry of definitions) {
    if (!kinds.has(entry.kind)) {
      throw new Error(`M8 content has an unknown or closed definition kind: ${entry.kind}`);
    }
    if (entry.version !== M8_CONTENT_VERSION) {
      throw new Error(`M8 content definition ${entry.id} must use version ${M8_CONTENT_VERSION}, not ${entry.version}`);
    }
    const parsed = parseHistoricalStartData(entry.id, entry.data);
    if (entry.id !== `${M8_CONTENT_PACK_ID}:historical-start-${parsed.months}`) {
      throw new Error(`M8 content definition ${entry.id} must equal its record id historical-start-${parsed.months}`);
    }
    if (records.some((record) => record.months === parsed.months)) {
      throw new Error(`M8 content defines duplicate historical start months: ${parsed.months}`);
    }
    records.push({ entryId: entry.id, months: parsed.months, labelKey: parsed.labelKey });
  }
  if (records.length !== HISTORICAL_START_MENU.length
    || HISTORICAL_START_MENU.some((months) => !records.some((record) => record.months === months))) {
    throw new Error('M8 content must define exactly the four historical start records (60, 120, 180, 240)');
  }
  records.sort((left, right) => left.months - right.months);
  const historicalStarts = deepFreeze(records) as readonly M8HistoricalStartRecord[];
  const byMonths = new Map<60 | 120 | 180 | 240, M8HistoricalStartRecord>(
    historicalStarts.map((record) => [record.months, record]),
  );

  return deepFreeze({
    manifest,
    contentHash: manifest.hash,
    historicalStarts,
    historicalStart(months: 60 | 120 | 180 | 240): M8HistoricalStartRecord {
      const record = byMonths.get(months);
      if (record === undefined) throw new Error(`Unknown M8 historical start months: ${String(months)}`);
      return record;
    },
  });
}
