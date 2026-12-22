import { describe, expect, it } from 'vitest';

import {
  createM7ContentRegistry,
  m7Content,
} from '../../src/simulation/core/m7Content';
import type { ContentPack } from '../../src/simulation/core/registry';
import {
  M8_CONTENT_DEFINITION_KINDS,
  M8_CONTENT_HASH,
  M8_CONTENT_MANIFEST,
  M8_CONTENT_PACK,
  createM8ContentRegistry,
  m8Content,
} from '../../src/simulation/core/m8Content';
import {
  M8_CONTENT_PACK_ID,
  M8_CONTENT_VERSION,
  M8_HISTORICAL_START_MONTHS,
} from '../../src/simulation/core/m8Types';

const FROZEN_BASE_PACK_IDS = ['core', 'shinobi-m1', 'shinobi-m3', 'shinobi-m4', 'shinobi-m5', 'shinobi-m6', 'shinobi-m7'];

const EXPECTED_HISTORICAL_STARTS = [
  { id: 'shinobi-m8:historical-start-60', months: 60, labelKey: 'm8.historicalStart.60' },
  { id: 'shinobi-m8:historical-start-120', months: 120, labelKey: 'm8.historicalStart.120' },
  { id: 'shinobi-m8:historical-start-180', months: 180, labelKey: 'm8.historicalStart.180' },
  { id: 'shinobi-m8:historical-start-240', months: 240, labelKey: 'm8.historicalStart.240' },
] as const;

function replacementPack(definitions: ContentPack['definitions'], overrides: Partial<ContentPack> = {}): ContentPack {
  return { ...M8_CONTENT_PACK, ...overrides, definitions };
}

describe('M8 content pack and registry (design §2.1, §2.5)', () => {
  it('registers the shinobi-m8@1.0.0 pack additively without changing frozen M0–M7 packs', () => {
    const m7Manifest = createM7ContentRegistry().manifest();
    const m8Manifest = createM8ContentRegistry().manifest();
    expect(m8Manifest.packs.map((pack) => pack.id)).toEqual([...FROZEN_BASE_PACK_IDS, M8_CONTENT_PACK_ID].sort());
    for (const packId of FROZEN_BASE_PACK_IDS) {
      const before = m7Manifest.packs.find((pack) => pack.id === packId);
      const after = m8Manifest.packs.find((pack) => pack.id === packId);
      expect(after, packId).toEqual(before);
    }
    const m8Pack = m8Manifest.packs.find((pack) => pack.id === M8_CONTENT_PACK_ID);
    expect(m8Pack?.version).toBe(M8_CONTENT_VERSION);
    expect(m8Pack?.hash).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(m8Manifest.hash).not.toBe(m7Manifest.hash);
    expect(m8Manifest.hash).toBe(M8_CONTENT_HASH);
    expect(m8Manifest).toEqual(M8_CONTENT_MANIFEST);
    expect(createM8ContentRegistry().manifest().hash).toBe(M8_CONTENT_HASH);
  });

  it('defines exactly four frozen m8_historical_start records', () => {
    expect([...M8_CONTENT_DEFINITION_KINDS]).toEqual(['m8_historical_start']);
    expect(M8_CONTENT_PACK.id).toBe('shinobi-m8');
    expect(M8_CONTENT_PACK.version).toBe('1.0.0');
    expect(Object.isFrozen(M8_CONTENT_PACK)).toBe(true);
    expect(M8_CONTENT_PACK.definitions).toHaveLength(4);
    expect(M8_CONTENT_PACK.definitions.map((definition) => ({
      id: definition.id,
      months: (definition.data as { months: number }).months,
      labelKey: (definition.data as { labelKey: string }).labelKey,
    }))).toEqual([...EXPECTED_HISTORICAL_STARTS]);
    for (const definition of M8_CONTENT_PACK.definitions) {
      expect(definition.kind).toBe('m8_historical_start');
      expect(definition.version).toBe('1.0.0');
      expect(definition.id.startsWith('shinobi-m8:')).toBe(true);
    }
    expect(M8_HISTORICAL_START_MONTHS).toEqual([0, 60, 120, 180, 240]);
    expect(M8_CONTENT_PACK.definitions.map((definition) => (definition.data as { months: number }).months))
      .toEqual(M8_HISTORICAL_START_MONTHS.slice(1));
  });

  it('resolves historical starts through m8Content() as a frozen read-only view', () => {
    const content = m8Content();
    expect(content.manifest).toEqual(M8_CONTENT_MANIFEST);
    expect(content.contentHash).toBe(M8_CONTENT_HASH);
    expect(content.historicalStarts.map((entry) => ({
      months: entry.months,
      labelKey: entry.labelKey,
    }))).toEqual(EXPECTED_HISTORICAL_STARTS.map(({ months, labelKey }) => ({ months, labelKey })));
    expect(content.historicalStarts.map((entry) => entry.entryId)).toEqual(
      EXPECTED_HISTORICAL_STARTS.map(({ id }) => id),
    );
    expect(Object.isFrozen(content)).toBe(true);
    expect(Object.isFrozen(content.historicalStarts)).toBe(true);
    for (const entry of content.historicalStarts) expect(Object.isFrozen(entry)).toBe(true);
    for (const months of [60, 120, 180, 240] as const) {
      expect(content.historicalStart(months)).toEqual(
        content.historicalStarts.find((entry) => entry.months === months),
      );
    }
    expect(() => content.historicalStart(0 as never)).toThrow(/Unknown M8 historical start months/u);
    expect(() => content.historicalStart(30 as never)).toThrow(/Unknown M8 historical start months/u);
  });

  it('keeps M7 content resolution working on the M8 registry and fails closed without the M8 pack', () => {
    const registry = createM8ContentRegistry();
    const m7View = m7Content(registry);
    expect(m7View.ruinBlueprints).toHaveLength(4);
    expect(m7View.artifactBlueprints).toHaveLength(8);
    expect(m7View.creatureSpecies).toHaveLength(4);
    expect(m7View.realmBlueprints).toHaveLength(4);
    expect(m7View.breakthroughPaths).toHaveLength(3);
    expect(m7View.manifest.hash).toBe(M8_CONTENT_HASH);
    expect(() => m8Content(createM7ContentRegistry())).toThrow(/shinobi-m8 content pack/u);
  });

  it('rejects malformed M8 packs atomically (id, version, namespace, kind, months, label, duplicates)', () => {
    const base = createM7ContentRegistry();
    const goodDefs = M8_CONTENT_PACK.definitions;
    const cases: Array<[string, ContentPack]> = [
      ['wrong pack id', replacementPack(goodDefs, { id: 'shinobi-m9' })],
      ['wrong version', replacementPack(goodDefs, { version: '1.0.1' })],
      ['misplaced namespace', replacementPack([
        { ...goodDefs[0]!, id: 'shinobi-m7:historical-start-60' },
        goodDefs[1]!, goodDefs[2]!, goodDefs[3]!,
      ])],
      ['unknown kind', replacementPack([
        { ...goodDefs[0]!, kind: 'm9_blueprint' },
        goodDefs[1]!, goodDefs[2]!, goodDefs[3]!,
      ])],
      ['wrong months', replacementPack([
        { ...goodDefs[0]!, data: { months: 30, labelKey: 'm8.historicalStart.60' } },
        goodDefs[1]!, goodDefs[2]!, goodDefs[3]!,
      ])],
      ['empty label key', replacementPack([
        { ...goodDefs[0]!, data: { months: 60, labelKey: '' } },
        goodDefs[1]!, goodDefs[2]!, goodDefs[3]!,
      ])],
      ['duplicate months', replacementPack([
        goodDefs[0]!, { ...goodDefs[1]!, data: { months: 60, labelKey: 'm8.historicalStart.60' } },
        goodDefs[2]!, goodDefs[3]!,
      ])],
      ['missing 240', replacementPack([goodDefs[0]!, goodDefs[1]!, goodDefs[2]!])],
      ['extra definition', replacementPack([...goodDefs, { ...goodDefs[0]!, id: 'shinobi-m8:historical-start-extra' }])],
    ];
    for (const [label, pack] of cases) {
      expect(() => createM8ContentRegistry(base, pack), label).toThrow(/M8 content|M8 historical|shinobi-m8/u);
      // m8Content() re-validates a registry built by passing the pack straight to withPacks.
      const rawRegistry = base.withPacks(pack);
      expect(() => m8Content(rawRegistry), `m8Content ${label}`).toThrow(/M8 content|M8 historical|shinobi-m8/u);
    }
  });

  it('accepts a caller-supplied well-formed pack composed from the public pack shape', () => {
    const customPack: ContentPack = {
      id: M8_CONTENT_PACK_ID,
      version: M8_CONTENT_VERSION,
      definitions: [...EXPECTED_HISTORICAL_STARTS].reverse().map((entry) => ({
        id: entry.id,
        kind: 'm8_historical_start',
        version: '1.0.0',
        data: { months: entry.months, labelKey: entry.labelKey },
      })),
    };
    const registry = createM8ContentRegistry(createM7ContentRegistry(), customPack);
    const content = m8Content(registry);
    expect(content.historicalStarts.map((entry) => entry.months)).toEqual([60, 120, 180, 240]);
    expect(content.manifest.hash).toBe(M8_CONTENT_HASH);
  });
});
