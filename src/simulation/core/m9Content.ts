import { deepFreeze } from './freeze';
import { createM8ContentRegistry } from './m8Content';
import type { ContentManifest, ContentPack, ContentRegistry } from './registry';
import {
  M9_CONTENT_PACK_ID,
  M9_CONTENT_PACK_VERSION,
  M9_CONTENT_VERSION,
} from './m9Types';
import { m9ScenarioDefinitionSchema } from '../rules/types';

/** Frozen M0–M8 content packs that every M9 world pins. */
export const M9_FROZEN_BASE_PACK_IDS = deepFreeze([
  'core', 'shinobi-m1', 'shinobi-m3', 'shinobi-m4', 'shinobi-m5', 'shinobi-m6', 'shinobi-m7', 'shinobi-m8',
] as const);

/** The standard scenario definition id pinned by every non-scenario world (design §2.1). */
export const M9_STANDARD_SCENARIO_ID = 'shinobi-m9:scenario-standard';

export const M9_CONTENT_DEFINITION_KINDS = deepFreeze(['m9_scenario', 'm9_rule', 'm9_trait', 'm9_meter'] as const);
export type M9ContentDefinitionKind = (typeof M9_CONTENT_DEFINITION_KINDS)[number];

/** Production M9 content: exactly one standard scenario (design §2.1, §5.1). */
export const M9_CONTENT_PACK: ContentPack = deepFreeze({
  id: M9_CONTENT_PACK_ID,
  version: M9_CONTENT_VERSION,
  definitions: [
    {
      id: M9_STANDARD_SCENARIO_ID,
      kind: M9_CONTENT_DEFINITION_KINDS[0],
      version: M9_CONTENT_VERSION,
      data: {
        labelKey: 'm9.scenarios.standard.label',
        descriptionKey: 'm9.scenarios.standard.description',
        modIds: [],
        baseRules: 'include',
      },
    },
  ],
}) as ContentPack;

function parseScenarioData(definitionId: string, data: unknown) {
  try {
    return m9ScenarioDefinitionSchema.parse(data);
  } catch {
    throw new Error(`M9 scenario definition ${definitionId} has invalid scenario data`);
  }
}

function validateM9Pack(m9Pack: ContentPack): void {
  if (m9Pack.id !== M9_CONTENT_PACK_ID || m9Pack.version !== M9_CONTENT_VERSION) {
    throw new Error(
      `M9 content pack must be ${M9_CONTENT_PACK_VERSION}, not ${m9Pack.id}@${m9Pack.version}`,
    );
  }
  const kinds = new Set<string>(M9_CONTENT_DEFINITION_KINDS);
  for (const entry of m9Pack.definitions) {
    if (!entry.id.startsWith(`${M9_CONTENT_PACK_ID}:`)) {
      throw new Error(`M9 content definition ${entry.id} is misplaced outside the ${M9_CONTENT_PACK_ID} pack`);
    }
    if (!kinds.has(entry.kind)) {
      throw new Error(`M9 content has an unknown or closed definition kind: ${entry.kind}`);
    }
    if (entry.version !== M9_CONTENT_VERSION) {
      throw new Error(`M9 content definition ${entry.id} must use version ${M9_CONTENT_VERSION}, not ${entry.version}`);
    }
    const parsed = parseScenarioData(entry.id, entry.data);
    if (entry.kind !== 'm9_scenario') {
      throw new Error(`M9 content definition ${entry.id} must be an m9_scenario`);
    }
    if (entry.id !== M9_STANDARD_SCENARIO_ID) {
      throw new Error(`M9 content definition ${entry.id} must equal the standard scenario ${M9_STANDARD_SCENARIO_ID}`);
    }
    if (parsed.modIds.length !== 0 || parsed.baseRules !== 'include') {
      throw new Error('M9 scenario standard scenario must have no mods and baseRules include');
    }
  }
  if (m9Pack.definitions.length !== 1 || m9Pack.definitions[0]?.id !== M9_STANDARD_SCENARIO_ID) {
    throw new Error(`M9 content must define exactly one standard scenario (${M9_STANDARD_SCENARIO_ID})`);
  }
}

/**
 * Registers the additive `shinobi-m9@1.0.0` pack on top of the frozen M8
 * registry. Every base pack keeps its exact definitions, version and hash.
 */
export function createM9ContentRegistry(
  baseRegistry: ContentRegistry = createM8ContentRegistry(),
  m9Pack: ContentPack = M9_CONTENT_PACK,
): ContentRegistry {
  validateM9Pack(m9Pack);
  return baseRegistry.withPacks(m9Pack);
}

export const M9_CONTENT_MANIFEST: ContentManifest = createM9ContentRegistry().manifest();
export const M9_CONTENT_HASH: string = M9_CONTENT_MANIFEST.hash;

export interface M9StandardScenarioRecord {
  readonly entryId: string;
  readonly labelKey: string;
  readonly descriptionKey: string;
  readonly iconPath: string | null;
  readonly modIds: readonly string[];
  readonly baseRules: 'include' | 'exclude';
}

/** Smallest validated read-only surface M9 consumers need from the content pack. */
export interface M9Content {
  readonly manifest: ContentManifest;
  readonly contentHash: string;
  readonly standardScenario: M9StandardScenarioRecord;
}

/**
 * Validates the closed standard scenario definition against the frozen base
 * packs and the bound M0–M8 packs, then returns the smallest read-only
 * resolver surface. Mod packs are allowed alongside the base M9 pack.
 */
export function m9Content(registry: ContentRegistry = createM9ContentRegistry()): M9Content {
  const manifest = registry.manifest();
  const pack = manifest.packs.find(({ id }) => id === M9_CONTENT_PACK_ID);
  if (pack === undefined) throw new Error('M9 content requires the shinobi-m9 content pack');
  if (pack.version !== M9_CONTENT_VERSION) {
    throw new Error(`M9 content pack version must be ${M9_CONTENT_VERSION}, not ${pack.version}`);
  }
  for (const basePackId of M9_FROZEN_BASE_PACK_IDS) {
    if (!manifest.packs.some(({ id }) => id === basePackId)) {
      throw new Error(`M9 content requires the frozen ${basePackId} content pack`);
    }
  }

  const definitions = registry.definitions().filter(({ id }) => id.startsWith(`${M9_CONTENT_PACK_ID}:`));
  if (definitions.length !== 1) {
    throw new Error(`M9 content must define exactly one standard scenario (${M9_STANDARD_SCENARIO_ID})`);
  }
  const entry = definitions[0]!;
  if (entry.kind !== 'm9_scenario') {
    throw new Error(`M9 content definition ${entry.id} must be an m9_scenario`);
  }
  if (entry.id !== M9_STANDARD_SCENARIO_ID) {
    throw new Error(`M9 content definition ${entry.id} must equal the standard scenario ${M9_STANDARD_SCENARIO_ID}`);
  }
  if (entry.version !== M9_CONTENT_VERSION) {
    throw new Error(`M9 content definition ${entry.id} must use version ${M9_CONTENT_VERSION}, not ${entry.version}`);
  }
  const data = parseScenarioData(entry.id, entry.data);
  if (data.modIds.length !== 0 || data.baseRules !== 'include') {
    throw new Error('M9 scenario standard scenario must have no mods and baseRules include');
  }

  const standardScenario: M9StandardScenarioRecord = deepFreeze({
    entryId: entry.id,
    labelKey: data.labelKey,
    descriptionKey: data.descriptionKey,
    iconPath: data.iconPath ?? null,
    modIds: data.modIds,
    baseRules: data.baseRules,
  });
  return deepFreeze({
    manifest,
    contentHash: manifest.hash,
    standardScenario,
  });
}
