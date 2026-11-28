import { z } from 'zod';

import { deepFreeze } from './freeze';
import { hashCanonical } from './hash';

export type JsonValue =
  | string
  | number
  | boolean
  | null
  | JsonValue[]
  | { [key: string]: JsonValue };

const jsonValueSchema: z.ZodType<JsonValue> = z.lazy(() =>
  z.union([
    z.string(),
    z.number().finite(),
    z.boolean(),
    z.null(),
    z.array(jsonValueSchema),
    z.record(z.string(), jsonValueSchema),
  ]),
);

const DEFINITION_ID = /^[a-z][a-z0-9-]*:[a-z][a-z0-9._-]*$/;
const PACK_ID = /^[a-z][a-z0-9-]*$/;
const HASH = /^sha256:[0-9a-f]{64}$/;

export const contentDefinitionSchema = z
  .object({
    id: z.string().regex(DEFINITION_ID, 'definition id must be namespaced, e.g. core:era.warring-clans'),
    kind: z.string().min(1),
    version: z.string().min(1),
    data: jsonValueSchema,
  })
  .strict();

export const contentPackSchema = z
  .object({
    id: z.string().regex(PACK_ID, 'pack id must be a lowercase slug'),
    version: z.string().min(1),
    definitions: z.array(contentDefinitionSchema),
  })
  .strict();

export interface ContentDefinition {
  readonly id: string;
  readonly kind: string;
  readonly version: string;
  readonly data: JsonValue;
}

export interface ContentPack {
  readonly id: string;
  readonly version: string;
  readonly definitions: readonly ContentDefinition[];
}

export const contentManifestSchema = z
  .object({
    packs: z
      .array(
        z
          .object({
            id: z.string().regex(PACK_ID),
            version: z.string().min(1),
            hash: z.string().regex(HASH),
          })
          .strict(),
      )
      .refine(
        (packs) => packs.every((pack, index) => index === 0 || packs[index - 1]!.id < pack.id),
        'manifest packs must be unique and sorted by id',
      ),
    hash: z.string().regex(HASH),
  })
  .strict();

export type ContentManifest = z.infer<typeof contentManifestSchema>;

/**
 * Immutable content definitions pinned into every world. M0 ships one empty
 * core pack; later milestones add data without letting imported content mutate
 * an authoritative world.
 */
export class ContentRegistry {
  private readonly byId: Map<string, ContentDefinition>;
  private readonly definitionList: readonly ContentDefinition[];
  private readonly manifestValue: ContentManifest;

  constructor(packs: readonly ContentPack[]) {
    const parsedPacks = packs.map((pack) => contentPackSchema.parse(pack));
    const definitions: ContentDefinition[] = [];
    const seen = new Set<string>();
    const packIds = new Set<string>();

    for (const pack of parsedPacks) {
      if (packIds.has(pack.id)) {
        throw new Error(`Duplicate content pack id: ${pack.id}`);
      }
      packIds.add(pack.id);

      for (const definition of pack.definitions) {
        if (!definition.id.includes(':')) {
          throw new Error(`Content definition id must be namespaced: ${definition.id}`);
        }
        if (seen.has(definition.id)) {
          throw new Error(`Duplicate content definition id: ${definition.id}`);
        }
        seen.add(definition.id);
        definitions.push(definition);
      }
    }

    definitions.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
    const frozenDefinitions = deepFreeze(definitions) as readonly ContentDefinition[];

    const manifestPacks = parsedPacks
      .map((pack) => {
        const packDefinitions = definitions
          .filter((definition) => definition.id.startsWith(`${pack.id}:`))
          .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));
        return {
          id: pack.id,
          version: pack.version,
          hash: hashCanonical({ id: pack.id, version: pack.version, definitions: packDefinitions }),
        };
      })
      .sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));

    this.definitionList = frozenDefinitions;
    this.byId = new Map(frozenDefinitions.map((definition) => [definition.id, definition]));
    this.manifestValue = deepFreeze(
      contentManifestSchema.parse({
        packs: manifestPacks,
        hash: hashCanonical({ definitionFormat: 1, packs: manifestPacks }),
      }),
    );
  }

  get(id: string): ContentDefinition | undefined {
    return this.byId.get(id);
  }

  definitions(): readonly ContentDefinition[] {
    return this.definitionList;
  }

  manifest(): ContentManifest {
    return this.manifestValue;
  }
}

export const CORE_CONTENT_PACKS: readonly ContentPack[] = deepFreeze([
  {
    id: 'core',
    version: '0.1.0',
    definitions: [],
  },
]) as readonly ContentPack[];

export function createCoreRegistry(): ContentRegistry {
  return new ContentRegistry(CORE_CONTENT_PACKS);
}
