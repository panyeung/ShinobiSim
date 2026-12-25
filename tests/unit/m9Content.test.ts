import { describe, expect, it } from 'vitest';

import {
  createM8ContentRegistry,
  m8Content,
} from '../../src/simulation/core/m8Content';
import type { ContentPack } from '../../src/simulation/core/registry';
import {
  M9_CONTENT_DEFINITION_KINDS,
  M9_CONTENT_HASH,
  M9_CONTENT_MANIFEST,
  M9_CONTENT_PACK,
  createM9ContentRegistry,
  m9Content,
} from '../../src/simulation/core/m9Content';
import {
  M9_CONTENT_PACK_ID,
  M9_CONTENT_VERSION,
} from '../../src/simulation/core/m9Types';

const FROZEN_BASE_PACK_IDS = [
  'core', 'shinobi-m1', 'shinobi-m3', 'shinobi-m4', 'shinobi-m5', 'shinobi-m6', 'shinobi-m7', 'shinobi-m8',
];

const EXPECTED_STANDARD_SCENARIO = {
  id: 'shinobi-m9:scenario-standard',
  kind: 'm9_scenario',
  version: '1.0.0',
  data: {
    labelKey: 'm9.scenarios.standard.label',
    descriptionKey: 'm9.scenarios.standard.description',
    modIds: [],
    baseRules: 'include',
  },
} as const;

function replacementPack(definitions: ContentPack['definitions'], overrides: Partial<ContentPack> = {}): ContentPack {
  return { ...M9_CONTENT_PACK, ...overrides, definitions };
}

describe('M9 content pack and registry (design §2.1, §2.5)', () => {
  it('registers the shinobi-m9@1.0.0 pack additively without changing frozen M0–M8 packs', () => {
    const m8Manifest = createM8ContentRegistry().manifest();
    const m9Manifest = createM9ContentRegistry().manifest();
    expect(m9Manifest.packs.map((pack) => pack.id))
      .toEqual([...FROZEN_BASE_PACK_IDS, M9_CONTENT_PACK_ID].sort());
    for (const packId of FROZEN_BASE_PACK_IDS) {
      const before = m8Manifest.packs.find((pack) => pack.id === packId);
      const after = m9Manifest.packs.find((pack) => pack.id === packId);
      expect(after, packId).toEqual(before);
    }
    const m9Pack = m9Manifest.packs.find((pack) => pack.id === M9_CONTENT_PACK_ID);
    expect(m9Pack?.version).toBe(M9_CONTENT_VERSION);
    expect(m9Pack?.hash).toMatch(/^sha256:[0-9a-f]{64}$/u);
    expect(m9Manifest.hash).not.toBe(m8Manifest.hash);
    expect(m9Manifest.hash).toBe(M9_CONTENT_HASH);
    expect(m9Manifest).toEqual(M9_CONTENT_MANIFEST);
    expect(createM9ContentRegistry().manifest().hash).toBe(M9_CONTENT_HASH);
  });

  it('defines exactly one frozen m9_scenario standard scenario', () => {
    expect([...M9_CONTENT_DEFINITION_KINDS]).toEqual(['m9_scenario', 'm9_rule', 'm9_trait', 'm9_meter']);
    expect(M9_CONTENT_PACK.id).toBe('shinobi-m9');
    expect(M9_CONTENT_PACK.version).toBe('1.0.0');
    expect(Object.isFrozen(M9_CONTENT_PACK)).toBe(true);
    expect(M9_CONTENT_PACK.definitions).toHaveLength(1);
    expect(M9_CONTENT_PACK.definitions[0]).toEqual(EXPECTED_STANDARD_SCENARIO);
    expect(Object.isFrozen(M9_CONTENT_PACK.definitions[0])).toBe(true);
    expect(M9_CONTENT_MANIFEST.packs.find((pack) => pack.id === M9_CONTENT_PACK_ID)?.version).toBe(M9_CONTENT_VERSION);
  });

  it('resolves the standard scenario through m9Content() as a frozen read-only view', () => {
    const content = m9Content();
    expect(content.manifest).toEqual(M9_CONTENT_MANIFEST);
    expect(content.contentHash).toBe(M9_CONTENT_HASH);
    expect(content.standardScenario).toEqual({
      entryId: 'shinobi-m9:scenario-standard',
      labelKey: 'm9.scenarios.standard.label',
      descriptionKey: 'm9.scenarios.standard.description',
      iconPath: null,
      modIds: [],
      baseRules: 'include',
    });
    expect(Object.isFrozen(content)).toBe(true);
    expect(Object.isFrozen(content.standardScenario)).toBe(true);
    expect(Object.isFrozen(content.standardScenario.modIds)).toBe(true);
  });

  it('keeps M8 content resolution working on the M9 registry and fails closed without the M9 pack', () => {
    const registry = createM9ContentRegistry();
    const m8View = m8Content(registry);
    expect(m8View.historicalStarts.map((entry) => entry.months)).toEqual([60, 120, 180, 240]);
    expect(m8View.manifest.hash).toBe(M9_CONTENT_HASH);
    expect(() => m9Content(createM8ContentRegistry())).toThrow(/shinobi-m9 content pack/u);
  });

  it('allows installed mod packs alongside the shinobi-m9 base pack', () => {
    const modPack: ContentPack = {
      id: 'm9-testmod',
      version: '1.0.0',
      definitions: [
        {
          id: 'm9-testmod:scenario-demo',
          kind: 'm9_scenario',
          version: '1.0.0',
          data: {
            labelKey: 'm9.test.scenario.label',
            descriptionKey: 'm9.test.scenario.description',
            modIds: ['m9-testmod'],
            baseRules: 'exclude',
          },
        },
      ],
    };
    const registry = createM9ContentRegistry().withPacks(modPack);
    const content = m9Content(registry);
    expect(content.manifest.packs.map((pack) => pack.id)).toContain('m9-testmod');
    expect(content.standardScenario.entryId).toBe('shinobi-m9:scenario-standard');
    expect(content.manifest.hash).not.toBe(M9_CONTENT_HASH);
  });

  it('rejects malformed M9 packs atomically (id, version, namespace, kind, scenario shape, count)', () => {
    const base = createM8ContentRegistry();
    const goodDef = M9_CONTENT_PACK.definitions[0]!;
    const cases: Array<[string, ContentPack]> = [
      ['wrong pack id', replacementPack(M9_CONTENT_PACK.definitions, { id: 'shinobi-m9x' })],
      ['wrong version', replacementPack(M9_CONTENT_PACK.definitions, { version: '1.0.1' })],
      ['misplaced namespace', replacementPack([{ ...goodDef, id: 'shinobi-m8:scenario-standard' }])],
      ['unknown kind', replacementPack([{ ...goodDef, kind: 'm9_blueprint' }])],
      ['wrong definition id', replacementPack([{ ...goodDef, id: 'shinobi-m9:scenario-other' }])],
      ['wrong definition version', replacementPack([{ ...goodDef, version: '1.0.1' }])],
      ['empty label key', replacementPack([{
        ...goodDef,
        data: { ...(goodDef.data as object), labelKey: '' },
      }])],
      ['non-empty modIds on standard scenario', replacementPack([{
        ...goodDef,
        data: { ...(goodDef.data as object), modIds: ['m9-testmod'] },
      }])],
      ['exclude baseRules on standard scenario', replacementPack([{
        ...goodDef,
        data: { ...(goodDef.data as object), baseRules: 'exclude' },
      }])],
      ['missing scenario', replacementPack([])],
      ['extra definition', replacementPack([goodDef, { ...goodDef, id: 'shinobi-m9:scenario-extra' }])],
    ];
    for (const [label, pack] of cases) {
      expect(() => createM9ContentRegistry(base, pack), label).toThrow(/M9 content|M9 scenario|shinobi-m9|m9_scenario/u);
      // m9Content() re-validates a registry built by passing the pack straight to withPacks.
      const rawRegistry = base.withPacks(pack);
      expect(() => m9Content(rawRegistry), `m9Content ${label}`).toThrow(/M9 content|M9 scenario|shinobi-m9|m9_scenario/u);
    }
  });

  it('accepts a caller-supplied well-formed pack composed from the public pack shape', () => {
    const customPack: ContentPack = {
      id: M9_CONTENT_PACK_ID,
      version: M9_CONTENT_VERSION,
      definitions: [{
        id: EXPECTED_STANDARD_SCENARIO.id,
        kind: 'm9_scenario',
        version: '1.0.0',
        data: {
          labelKey: EXPECTED_STANDARD_SCENARIO.data.labelKey,
          descriptionKey: EXPECTED_STANDARD_SCENARIO.data.descriptionKey,
          modIds: [],
          baseRules: EXPECTED_STANDARD_SCENARIO.data.baseRules,
        },
      }],
    };
    const registry = createM9ContentRegistry(createM8ContentRegistry(), customPack);
    const content = m9Content(registry);
    expect(content.standardScenario.baseRules).toBe('include');
    expect(content.manifest.hash).toBe(M9_CONTENT_HASH);
  });
});
