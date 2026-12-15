import type { z } from 'zod';

import { deepFreeze } from './freeze';
import { compareStableIds } from './ids';
import {
  ContentRegistry,
  type ContentDefinition,
  type ContentManifest,
  type ContentPack,
  type JsonValue,
} from './registry';
import { createM4Registry, m4Content } from './m4Content';
import {
  M5_BLOODLINE_IDS,
  M5_CLAN_COUNT,
  M5_CLAN_IDS,
  M5_CONTENT_PACK_ID,
  M5_CONTENT_VERSION,
  M5_FROZEN_M3_CLAN_INITIAL_LEADER_TEMPLATE_IDS,
  M5_FROZEN_M3_HOLDER_TEMPLATE_IDS,
  M5_INITIAL_LIVING_NAMED_CHARACTER_COUNT,
  M5_INITIAL_POPULATION_PER_SETTLEMENT,
  M5_M3_CLAN_IDS,
  M5_M3_CLAN_NEW_MEMBER_COUNT,
  M5_MEMBERS_PER_CLAN,
  M5_NEW_CHARACTER_TEMPLATE_IDS,
  M5_NEW_CLAN_IDS,
  M5_NEW_CLAN_MEMBER_COUNT,
  M5_OFFICE_COUNT,
  M5_PRODUCTION_CONTENT_COUNTS,
  M5_PROFESSION_IDS,
  M5_PROVINCE_COUNT,
  M5_PROVINCE_IDS,
  M5_SETTLEMENT_COUNT,
  M5_TECHNIQUE_IDS,
  isExecutableM5Technique,
  m5BloodlineRecordSchema,
  m5CharacterTemplateRecordSchema,
  m5ClanExtensionRecordSchema,
  m5ClanRecordSchema,
  m5ProfessionRecordSchema,
  m5TechniqueRecordSchema,
  type M5CharacterTemplateRecord,
  type M5TechniqueRecord,
} from './m5Types';

export { M5_CONTENT_PACK_ID, M5_CONTENT_VERSION } from './m5Types';

type M5ClanRecordData = z.infer<typeof m5ClanRecordSchema>;
type M5ClanExtensionRecordData = z.infer<typeof m5ClanExtensionRecordSchema>;
type M5BloodlineRecordData = z.infer<typeof m5BloodlineRecordSchema>;
type M5ProfessionRecordData = z.infer<typeof m5ProfessionRecordSchema>;

/** Combined membership and leader record exposed to fresh-world initialization. */
export interface M5ClanContent {
  readonly clanId: string;
  readonly displayNameKey: string | null;
  readonly memberTemplateIds: readonly string[];
  readonly initialLeaderTemplateId: string;
}

/** Smallest validated read-only surface M5 consumers need from the content pack. */
export interface M5Content {
  readonly manifest: ContentManifest;
  readonly contentHash: string;
  readonly counts: typeof M5_PRODUCTION_CONTENT_COUNTS;
  readonly localizationKeys: readonly string[];
  characterTemplate(templateId: string): M5CharacterTemplateRecord;
  characterTemplates(): readonly M5CharacterTemplateRecord[];
  clan(clanId: string): M5ClanContent;
  clans(): readonly M5ClanContent[];
  bloodline(bloodlineId: string): M5BloodlineRecordData;
  bloodlines(): readonly M5BloodlineRecordData[];
  technique(techniqueId: string): M5TechniqueRecord;
  techniques(): readonly M5TechniqueRecord[];
  profession(professionId: string): M5ProfessionRecordData;
  professions(): readonly M5ProfessionRecordData[];
}

const M5_DEFINITION_KINDS = new Set([
  'm5_character_template',
  'm5_clan',
  'm5_clan_extension',
  'm5_bloodline',
  'm5_technique',
  'm5_profession',
]);

const EXTENSION_DEFINITION_ID_BY_CLAN = new Map<string, string>([
  ['shinobi-m3:clan-s1-s3', 'shinobi-m5:clan-extension-s1-s3'],
  ['shinobi-m3:clan-s4-s6', 'shinobi-m5:clan-extension-s4-s6'],
]);

const FROZEN_M3_LEADERS: Readonly<Record<string, string>> =
  M5_FROZEN_M3_CLAN_INITIAL_LEADER_TEMPLATE_IDS;

const GOAL_TRAIN_NINJUTSU = 'shinobi-m1:goal-train-ninjutsu';
const GOAL_TRAIN_TAIJUTSU = 'shinobi-m1:goal-train-taijutsu';
const GOAL_TRAIN_GENJUTSU = 'shinobi-m1:goal-train-genjutsu';
const GOAL_TRAVEL_VILLAGE = 'shinobi-m1:goal-travel-village';

const M5_GOAL_PATTERNS: readonly (readonly string[])[] = [
  [GOAL_TRAIN_NINJUTSU, GOAL_TRAIN_TAIJUTSU],
  [GOAL_TRAIN_NINJUTSU, GOAL_TRAIN_TAIJUTSU, GOAL_TRAIN_GENJUTSU],
  [GOAL_TRAIN_TAIJUTSU, GOAL_TRAIN_GENJUTSU, GOAL_TRAVEL_VILLAGE],
  [GOAL_TRAIN_NINJUTSU, GOAL_TRAVEL_VILLAGE],
  [GOAL_TRAIN_NINJUTSU, GOAL_TRAIN_TAIJUTSU, GOAL_TRAIN_GENJUTSU, GOAL_TRAVEL_VILLAGE],
];

const SKILL_BY_GOAL_ID: Readonly<Record<string, string>> = {
  [GOAL_TRAIN_NINJUTSU]: 'ninjutsu',
  [GOAL_TRAIN_TAIJUTSU]: 'taijutsu',
  [GOAL_TRAIN_GENJUTSU]: 'genjutsu',
};

function aptitudeRange(index: number): [number, number] {
  return [
    8_500 + ((index * 37) % 501),
    11_000 + ((index * 53) % 501),
  ];
}

function attributeRanges(index: number): Record<string, [number, number]> {
  const attributes = ['strength', 'agility', 'focus'] as const;
  return Object.fromEntries(attributes.map((attribute, attributeIndex) => [
    attribute,
    [
      3_500 + ((index * 17 + attributeIndex * 11) % 501),
      8_000 + ((index * 23 + attributeIndex * 19) % 501),
    ] as [number, number],
  ]));
}

function buildCharacterTemplate(
  templateId: string,
  zeroBasedIndex: number,
): M5CharacterTemplateRecord {
  const index = zeroBasedIndex + 1;
  const goalTemplateIds = [...M5_GOAL_PATTERNS[zeroBasedIndex % M5_GOAL_PATTERNS.length]!];
  const skills = goalTemplateIds.flatMap((goalId) => {
    const skillId = SKILL_BY_GOAL_ID[goalId];
    return skillId === undefined ? [] : [skillId];
  });
  const initialSkillXP = Object.fromEntries(skills.map((skillId, skillIndex) => [
    skillId,
    20 + ((index * 11 + skillIndex * 17) % 80),
  ]));
  const bloodlineId = index % 3 === 0
    ? M5_BLOODLINE_IDS[Math.floor(index / 3) % M5_BLOODLINE_IDS.length]!
    : null;
  const professionId = M5_PROFESSION_IDS[(index - 1) % M5_PROFESSION_IDS.length]!;
  return {
    templateId,
    displayNameKey: `character.m5.${String(index).padStart(2, '0')}`,
    initialLocationIds: [M5_PROVINCE_IDS[(index - 1) % M5_PROVINCE_IDS.length]!],
    birthMonthOffset: -(240 + ((index * 7) % 241)),
    aptitudeRangeBP: aptitudeRange(index),
    attributeRanges: attributeRanges(index),
    goalTemplateIds,
    initialSkillXP,
    bloodlineId,
    professionId,
  };
}

const M5_CHARACTER_TEMPLATES: readonly M5CharacterTemplateRecord[] =
  M5_NEW_CHARACTER_TEMPLATE_IDS.map((templateId, index) => buildCharacterTemplate(templateId, index));

const M5_M3_CLAN_EXTENSIONS: readonly M5ClanExtensionRecordData[] = M5_M3_CLAN_IDS.map((clanId, index) => ({
  clanId,
  memberTemplateIds: M5_NEW_CHARACTER_TEMPLATE_IDS.slice(
    index * M5_M3_CLAN_NEW_MEMBER_COUNT,
    (index + 1) * M5_M3_CLAN_NEW_MEMBER_COUNT,
  ),
}));

const M5_NEW_CLANS: readonly M5ClanRecordData[] = M5_NEW_CLAN_IDS.map((clanId, index) => {
  const start = M5_M3_CLAN_IDS.length * M5_M3_CLAN_NEW_MEMBER_COUNT + index * M5_NEW_CLAN_MEMBER_COUNT;
  const members = M5_NEW_CHARACTER_TEMPLATE_IDS.slice(start, start + M5_NEW_CLAN_MEMBER_COUNT);
  return {
    clanId,
    displayNameKey: `clan.m5.${index + 1}`,
    initialMemberTemplateIds: members,
    initialLeaderTemplateId: members[0]!,
  };
});

const M5_BLOODLINES: readonly M5BloodlineRecordData[] = M5_BLOODLINE_IDS.map((bloodlineId, index) => ({
  bloodlineId,
  displayNameKey: `bloodline.m5.${index + 1}`,
  descriptionKey: `bloodline.m5.${index + 1}.desc`,
  inheritanceRule: 'lowest_stable_parent',
  expressionRule: 'direct_carrier',
}));

const M5_TECHNIQUES: readonly M5TechniqueRecord[] = [
  {
    techniqueId: M5_TECHNIQUE_IDS[0]!, displayNameKey: 'technique.m5.01',
    allowedDistances: ['close', 'middle'], energyCost: 40, skillId: 'taijutsu', hitModifierBP: 0,
    damageType: 'blunt', injuryArea: 'torso', targetRuleId: 'hostile_living', counterTechniqueIds: [],
  },
  {
    techniqueId: M5_TECHNIQUE_IDS[1]!, displayNameKey: 'technique.m5.02',
    allowedDistances: ['close'], energyCost: 55, skillId: 'taijutsu', hitModifierBP: 50,
    damageType: 'blunt', injuryArea: 'arm', targetRuleId: 'hostile_living', counterTechniqueIds: [],
  },
  {
    techniqueId: M5_TECHNIQUE_IDS[2]!, displayNameKey: 'technique.m5.03',
    allowedDistances: ['close', 'middle'], energyCost: 35, skillId: 'taijutsu', hitModifierBP: 25,
    damageType: 'blunt', injuryArea: 'leg', targetRuleId: 'hostile_living', counterTechniqueIds: [],
  },
  {
    techniqueId: M5_TECHNIQUE_IDS[3]!, displayNameKey: 'technique.m5.04',
    allowedDistances: ['close'], energyCost: 50, skillId: 'taijutsu', hitModifierBP: -25,
    damageType: 'blunt', injuryArea: 'torso', targetRuleId: 'hostile_living', counterTechniqueIds: [],
  },
  {
    techniqueId: M5_TECHNIQUE_IDS[4]!, displayNameKey: 'technique.m5.05',
    allowedDistances: ['close'], energyCost: 45, skillId: 'taijutsu', hitModifierBP: 75,
    damageType: 'blunt', injuryArea: 'arm', targetRuleId: 'hostile_incapacitated', counterTechniqueIds: [],
  },
  {
    techniqueId: M5_TECHNIQUE_IDS[5]!, displayNameKey: 'technique.m5.06',
    allowedDistances: ['close', 'middle'], energyCost: 60, skillId: 'taijutsu', hitModifierBP: 0,
    damageType: 'blunt', injuryArea: 'head', targetRuleId: 'hostile_living', counterTechniqueIds: [],
  },
  {
    techniqueId: M5_TECHNIQUE_IDS[6]!, displayNameKey: 'technique.m5.07',
    allowedDistances: ['close', 'middle'], energyCost: 30, skillId: 'taijutsu', hitModifierBP: 100,
    damageType: 'blunt', injuryArea: 'arm', targetRuleId: 'hostile_incapacitated', counterTechniqueIds: [],
  },
  {
    techniqueId: M5_TECHNIQUE_IDS[7]!, displayNameKey: 'technique.m5.08',
    allowedDistances: ['close'], energyCost: 70, skillId: 'taijutsu', hitModifierBP: 25,
    damageType: 'blunt', injuryArea: 'torso', targetRuleId: 'hostile_living', counterTechniqueIds: [],
  },
  {
    techniqueId: M5_TECHNIQUE_IDS[8]!, displayNameKey: 'technique.m5.09',
    allowedDistances: ['middle'], energyCost: 65, skillId: 'taijutsu', hitModifierBP: -50,
    damageType: 'blunt', injuryArea: 'leg', targetRuleId: 'hostile_living', counterTechniqueIds: [],
  },
  {
    techniqueId: M5_TECHNIQUE_IDS[9]!, displayNameKey: 'technique.m5.10',
    allowedDistances: ['close'], energyCost: 80, skillId: 'taijutsu', hitModifierBP: 50,
    damageType: 'blunt', injuryArea: 'leg', targetRuleId: 'hostile_living', counterTechniqueIds: [],
  },
  {
    techniqueId: M5_TECHNIQUE_IDS[10]!, displayNameKey: 'technique.m5.11',
    allowedDistances: ['middle', 'far'], energyCost: 90, skillId: 'ninjutsu', hitModifierBP: 0,
    damageType: 'blunt', injuryArea: 'torso', targetRuleId: 'hostile_living', counterTechniqueIds: [],
  },
  {
    techniqueId: M5_TECHNIQUE_IDS[11]!, displayNameKey: 'technique.m5.12',
    allowedDistances: ['middle', 'far'], energyCost: 85, skillId: 'ninjutsu', hitModifierBP: 25,
    damageType: 'blunt', injuryArea: 'arm', targetRuleId: 'hostile_living', counterTechniqueIds: [],
  },
  {
    techniqueId: M5_TECHNIQUE_IDS[12]!, displayNameKey: 'technique.m5.13',
    allowedDistances: ['middle'], energyCost: 75, skillId: 'genjutsu', hitModifierBP: 50,
    damageType: 'blunt', injuryArea: 'head', targetRuleId: 'hostile_incapacitated', counterTechniqueIds: [],
  },
  {
    techniqueId: M5_TECHNIQUE_IDS[13]!, displayNameKey: 'technique.m5.14',
    allowedDistances: ['close', 'middle'], energyCost: 70, skillId: 'genjutsu', hitModifierBP: 25,
    damageType: 'blunt', injuryArea: 'torso', targetRuleId: 'hostile_incapacitated', counterTechniqueIds: [],
  },
  {
    techniqueId: M5_TECHNIQUE_IDS[14]!, displayNameKey: 'technique.m5.15',
    allowedDistances: ['close', 'middle', 'far'], energyCost: 120, skillId: 'ninjutsu', hitModifierBP: 150,
    damageType: 'blunt', injuryArea: 'torso', targetRuleId: 'hostile_living', counterTechniqueIds: [],
  },
];

const M5_PROFESSIONS: readonly M5ProfessionRecordData[] = M5_PROFESSION_IDS.map((professionId, index) => ({
  professionId,
  displayNameKey: `profession.m5.${index + 1}`,
  descriptionKey: `profession.m5.${index + 1}.desc`,
}));

function definition(id: string, kind: string, data: unknown): ContentDefinition {
  return { id, kind, version: M5_CONTENT_VERSION, data: data as JsonValue };
}

/** Production M5 content: 66 new character templates, 4 clans, 4 bloodlines, 15 techniques, 4 professions. */
export const M5_CONTENT_PACK: ContentPack = deepFreeze({
  id: M5_CONTENT_PACK_ID,
  version: M5_CONTENT_VERSION,
  definitions: [
    ...M5_CHARACTER_TEMPLATES.map((record) =>
      definition(record.templateId, 'm5_character_template', record)),
    ...M5_M3_CLAN_EXTENSIONS.map((record) =>
      definition(
        EXTENSION_DEFINITION_ID_BY_CLAN.get(record.clanId)!,
        'm5_clan_extension',
        record,
      )),
    ...M5_NEW_CLANS.map((record) => definition(record.clanId, 'm5_clan', record)),
    ...M5_BLOODLINES.map((record) => definition(record.bloodlineId, 'm5_bloodline', record)),
    ...M5_TECHNIQUES.map((record) => definition(record.techniqueId, 'm5_technique', record)),
    ...M5_PROFESSIONS.map((record) => definition(record.professionId, 'm5_profession', record)),
  ],
}) as ContentPack;

const HOLDER_DISPLAY_NAME_KEYS = M5_FROZEN_M3_HOLDER_TEMPLATE_IDS.map(
  (_, index) => `character.holder.s${index + 1}`,
);

export const M5_CONTENT_LOCALIZATION_KEYS: readonly string[] = deepFreeze(
  [...new Set([
    ...HOLDER_DISPLAY_NAME_KEYS,
    ...M5_CONTENT_PACK.definitions.flatMap(({ data }) => {
      if (data === null || typeof data !== 'object' || Array.isArray(data)) return [];
      const record = data as Record<string, JsonValue>;
      return [record.displayNameKey, record.descriptionKey]
        .filter((value): value is string => typeof value === 'string');
    }),
  ])].sort(compareStableIds),
);

function packsOf(registry: ContentRegistry): ContentPack[] {
  return registry.manifest().packs.map(({ id, version }) => ({
    id,
    version,
    definitions: registry.definitions().filter((entry) => entry.id.startsWith(`${id}:`)),
  }));
}

/**
 * Pins the unmodified core, M1, M3 and M4 packs plus the M5 pack in one
 * registry. Base pack hashes are preserved because every pack is rebuilt from
 * the exact definitions and version its registry exposes.
 */
export function createM5ContentRegistry(
  baseRegistry: ContentRegistry = createM4Registry(),
  m5Pack: ContentPack = M5_CONTENT_PACK,
): ContentRegistry {
  for (const entry of m5Pack.definitions) {
    if (!entry.id.startsWith(`${m5Pack.id}:`)) {
      throw new Error(`M5 definition ${entry.id} is misplaced outside the ${m5Pack.id} pack`);
    }
  }
  return new ContentRegistry([...packsOf(baseRegistry), m5Pack]);
}

function assertExactIds(actual: readonly string[], expected: readonly string[], message: string): void {
  const sortedActual = [...actual].sort(compareStableIds);
  const sortedExpected = [...expected].sort(compareStableIds);
  if (sortedActual.length !== sortedExpected.length
    || sortedActual.some((id, index) => id !== sortedExpected[index])) {
    throw new Error(message);
  }
}

function assertUniqueLocalizationKeys(
  keys: readonly string[],
  label: string,
): void {
  const seen = new Set<string>();
  for (const key of keys) {
    if (seen.has(key)) throw new Error(`Duplicate M5 ${label} localization key: ${key}`);
    seen.add(key);
  }
}

function shortestRouteDuration(
  edges: readonly { readonly fromLocationId: string; readonly toLocationId: string; readonly durationMonths: number }[],
  from: string,
  to: string,
): number | null {
  if (from === to) return 0;
  const distance = new Map<string, number>([[from, 0]]);
  const settled = new Set<string>();
  for (;;) {
    let current: string | undefined;
    let currentDistance = Number.POSITIVE_INFINITY;
    for (const [location, value] of distance) {
      if (!settled.has(location) && value < currentDistance) {
        current = location;
        currentDistance = value;
      }
    }
    if (current === undefined) return null;
    if (current === to) return currentDistance;
    settled.add(current);
    for (const edge of edges) {
      if (edge.fromLocationId !== current) continue;
      const candidate = currentDistance + edge.durationMonths;
      if (candidate < (distance.get(edge.toLocationId) ?? Number.POSITIVE_INFINITY)) {
        distance.set(edge.toLocationId, candidate);
      }
    }
  }
}

/**
 * Validates the closed M5 records against the frozen M1/M3/M4 content and
 * returns the smallest read-only resolver surface M5 consumers need. Every
 * validation failure rejects atomically before any result is returned.
 */
export function m5Content(registry: ContentRegistry = createM5ContentRegistry()): M5Content {
  const pack = registry.manifest().packs.find(({ id }) => id === M5_CONTENT_PACK_ID);
  if (pack === undefined) throw new Error('M5 content requires the shinobi-m5 content pack');
  if (pack.version !== M5_CONTENT_VERSION) {
    throw new Error(`M5 content pack version must be ${M5_CONTENT_VERSION}, not ${pack.version}`);
  }

  const definitions = registry.definitions();
  for (const entry of definitions) {
    if (M5_DEFINITION_KINDS.has(entry.kind) && !entry.id.startsWith(`${M5_CONTENT_PACK_ID}:`)) {
      throw new Error(`M5 definition ${entry.id} is misplaced outside the shinobi-m5 pack`);
    }
  }
  const m5Definitions = definitions.filter(({ id }) => id.startsWith(`${M5_CONTENT_PACK_ID}:`));
  for (const entry of m5Definitions) {
    if (!M5_DEFINITION_KINDS.has(entry.kind)) {
      throw new Error(`M5 content has an unknown or closed definition kind: ${entry.kind}`);
    }
    if (entry.version !== M5_CONTENT_VERSION) {
      throw new Error(`M5 definition ${entry.id} must use version ${M5_CONTENT_VERSION}, not ${entry.version}`);
    }
  }

  const characterById = new Map<string, M5CharacterTemplateRecord>();
  const newClanById = new Map<string, M5ClanRecordData>();
  const extensionByClanId = new Map<string, M5ClanExtensionRecordData>();
  const bloodlineById = new Map<string, M5BloodlineRecordData>();
  const techniqueById = new Map<string, M5TechniqueRecord>();
  const professionById = new Map<string, M5ProfessionRecordData>();

  for (const entry of m5Definitions) {
    if (entry.kind === 'm5_character_template') {
      const record = m5CharacterTemplateRecordSchema.parse(entry.data);
      if (entry.id !== record.templateId) {
        throw new Error(`M5 character template definition id ${entry.id} must equal templateId ${record.templateId}`);
      }
      if (characterById.has(record.templateId)) {
        throw new Error(`Duplicate M5 character template: ${record.templateId}`);
      }
      characterById.set(record.templateId, record);
    } else if (entry.kind === 'm5_clan') {
      const record = m5ClanRecordSchema.parse(entry.data);
      if (entry.id !== record.clanId) {
        throw new Error(`M5 clan definition id ${entry.id} must equal clanId ${record.clanId}`);
      }
      if (newClanById.has(record.clanId)) throw new Error(`Duplicate M5 clan: ${record.clanId}`);
      newClanById.set(record.clanId, record);
    } else if (entry.kind === 'm5_clan_extension') {
      const record = m5ClanExtensionRecordSchema.parse(entry.data);
      const expectedId = EXTENSION_DEFINITION_ID_BY_CLAN.get(record.clanId);
      if (expectedId === undefined) {
        throw new Error(`M5 clan extension references unknown M3 clan ${record.clanId}`);
      }
      if (entry.id !== expectedId) {
        throw new Error(`M5 clan extension definition ${entry.id} must be ${expectedId}`);
      }
      if (extensionByClanId.has(record.clanId)) {
        throw new Error(`Duplicate M5 clan extension: ${record.clanId}`);
      }
      extensionByClanId.set(record.clanId, record);
    } else if (entry.kind === 'm5_bloodline') {
      const record = m5BloodlineRecordSchema.parse(entry.data);
      if (entry.id !== record.bloodlineId) {
        throw new Error(`M5 bloodline definition id ${entry.id} must equal bloodlineId ${record.bloodlineId}`);
      }
      if (bloodlineById.has(record.bloodlineId)) {
        throw new Error(`Duplicate M5 bloodline: ${record.bloodlineId}`);
      }
      bloodlineById.set(record.bloodlineId, record);
    } else if (entry.kind === 'm5_technique') {
      const record = m5TechniqueRecordSchema.parse(entry.data);
      if (entry.id !== record.techniqueId) {
        throw new Error(`M5 technique definition id ${entry.id} must equal techniqueId ${record.techniqueId}`);
      }
      if (!isExecutableM5Technique(record)) {
        throw new Error(`M5 technique ${record.techniqueId} uses unsupported metadata outside the frozen M4 executable content boundary`);
      }
      if (techniqueById.has(record.techniqueId)) {
        throw new Error(`Duplicate M5 technique: ${record.techniqueId}`);
      }
      techniqueById.set(record.techniqueId, record);
    } else {
      const record = m5ProfessionRecordSchema.parse(entry.data);
      if (entry.id !== record.professionId) {
        throw new Error(`M5 profession definition id ${entry.id} must equal professionId ${record.professionId}`);
      }
      if (professionById.has(record.professionId)) {
        throw new Error(`Duplicate M5 profession: ${record.professionId}`);
      }
      professionById.set(record.professionId, record);
    }
  }

  const characters = [...characterById.values()];
  const newClans = [...newClanById.values()];
  const extensions = [...extensionByClanId.values()];
  const bloodlines = [...bloodlineById.values()];
  const techniques = [...techniqueById.values()];
  const professions = [...professionById.values()];

  assertExactIds(
    characters.map(({ templateId }) => templateId),
    M5_NEW_CHARACTER_TEMPLATE_IDS,
    'M5 content must define exactly 66 new character templates (shinobi-m5:character-01..66)',
  );
  assertExactIds(
    newClans.map(({ clanId }) => clanId),
    M5_NEW_CLAN_IDS,
    'M5 content must define exactly 2 new clans (shinobi-m5:clan-1..2)',
  );
  assertExactIds(
    extensions.map(({ clanId }) => clanId),
    M5_M3_CLAN_IDS,
    'M5 content must define exactly 2 M3 clan extensions (shinobi-m3:clan-s1-s3, shinobi-m3:clan-s4-s6)',
  );
  assertExactIds(
    bloodlines.map(({ bloodlineId }) => bloodlineId),
    M5_BLOODLINE_IDS,
    'M5 content must define exactly 4 bloodlines (shinobi-m5:bloodline-1..4)',
  );
  assertExactIds(
    techniques.map(({ techniqueId }) => techniqueId),
    M5_TECHNIQUE_IDS,
    'M5 content must define exactly 15 techniques (shinobi-m5:technique-01..15)',
  );
  assertExactIds(
    professions.map(({ professionId }) => professionId),
    M5_PROFESSION_IDS,
    'M5 content must define exactly 4 professions (shinobi-m5:profession-1..4)',
  );

  assertUniqueLocalizationKeys(characters.map(({ displayNameKey }) => displayNameKey), 'character');
  assertUniqueLocalizationKeys(newClans.map(({ displayNameKey }) => displayNameKey), 'clan');
  assertUniqueLocalizationKeys(bloodlines.map(({ displayNameKey }) => displayNameKey), 'bloodline');
  assertUniqueLocalizationKeys(bloodlines.map(({ descriptionKey }) => descriptionKey), 'bloodline description');
  assertUniqueLocalizationKeys(techniques.map(({ displayNameKey }) => displayNameKey), 'technique');
  assertUniqueLocalizationKeys(professions.map(({ displayNameKey }) => displayNameKey), 'profession');
  assertUniqueLocalizationKeys(professions.map(({ descriptionKey }) => descriptionKey), 'profession description');

  const m1 = registry.m1Content();
  if (m1 === null) throw new Error('M5 content requires the frozen M1 content');
  const map = registry.m3Map();
  m4Content(registry);

  const frozenProvinceIds = new Set<string>(M5_PROVINCE_IDS);
  if (map.provinceIds.length !== M5_PROVINCE_COUNT
    || map.provinceIds.some((id) => !frozenProvinceIds.has(id))) {
    throw new Error('M5 content requires the frozen eight M1/M3 provinces');
  }
  if (map.settlements.length !== M5_SETTLEMENT_COUNT
    || map.settlements.some(({ initialPopulation }) => initialPopulation !== M5_INITIAL_POPULATION_PER_SETTLEMENT)) {
    throw new Error('M5 content requires six frozen settlements with initialPopulation 1,000');
  }
  if (map.offices.length !== M5_OFFICE_COUNT) {
    throw new Error('M5 content requires the six frozen authority offices');
  }
  if (map.clans.length !== M5_M3_CLAN_IDS.length) {
    throw new Error('M5 content requires the two frozen M3 clans');
  }

  const locationIds = new Set(m1.locations.map(({ locationId }) => locationId));
  const goalById = new Map(m1.goalTemplates.map((goal) => [goal.templateGoalId, goal]));
  const m1SkillIds = new Set(m1.goalTemplates.flatMap((goal) =>
    goal.kind === 'improve_skill' ? [goal.skillId] : []));
  const holderIds = new Set(M5_FROZEN_M3_HOLDER_TEMPLATE_IDS);
  const m1TemplateIds = new Set(m1.characterTemplates.map(({ templateId }) => templateId));
  for (const holderId of holderIds) {
    if (!m1TemplateIds.has(holderId)) {
      throw new Error(`M5 content requires frozen M3 holder template ${holderId}`);
    }
  }
  const allTemplateIds = new Set([...holderIds, ...characterById.keys()]);

  for (const template of characters) {
    for (const locationId of template.initialLocationIds) {
      if (!locationIds.has(locationId)) {
        throw new Error(`M5 character ${template.templateId} has an unknown initial location ${locationId}`);
      }
    }
    const improveSkills: string[] = [];
    for (const goalId of template.goalTemplateIds) {
      const goal = goalById.get(goalId);
      if (goal === undefined) {
        throw new Error(`M5 character ${template.templateId} has an unknown goal template ${goalId}`);
      }
      if (goal.kind === 'improve_skill') {
        improveSkills.push(goal.skillId);
      } else {
        for (const initialLocation of template.initialLocationIds) {
          for (const target of goal.targetLocationIds) {
            const duration = shortestRouteDuration(m1.routeEdges, initialLocation, target);
            if (duration === null || duration > 1_200) {
              throw new Error(`M5 character ${template.templateId} travel goal ${goal.templateGoalId} is unreachable within 1200 months`);
            }
          }
        }
      }
    }
    if (improveSkills.length === 0) {
      throw new Error(`M5 character ${template.templateId} needs an improve_skill goal to guarantee an action`);
    }
    const skills = new Set(improveSkills);
    if (skills.size > 16) {
      throw new Error(`M5 character ${template.templateId} has more than 16 skills`);
    }
    for (const skillId of Object.keys(template.initialSkillXP ?? {})) {
      if (!skills.has(skillId)) {
        throw new Error(`M5 character ${template.templateId} gives initial XP to unregistered skill ${skillId}`);
      }
    }
    if (template.bloodlineId !== null && !bloodlineById.has(template.bloodlineId)) {
      throw new Error(`M5 character ${template.templateId} references unknown bloodline ${template.bloodlineId}`);
    }
    if (template.professionId !== null && !professionById.has(template.professionId)) {
      throw new Error(`M5 character ${template.templateId} references unknown profession ${template.professionId}`);
    }
  }

  for (const technique of techniques) {
    if (!m1SkillIds.has(technique.skillId)) {
      throw new Error(`M5 technique ${technique.techniqueId} references unknown skill ${technique.skillId}`);
    }
  }

  const frozenClanById = new Map(map.clans.map((clan) => [clan.clanId, clan]));
  const combinedClans: M5ClanContent[] = M5_CLAN_IDS.map((clanId) => {
    const frozenClan = frozenClanById.get(clanId);
    if (frozenClan !== undefined) {
      const extension = extensionByClanId.get(clanId);
      if (extension === undefined) {
        throw new Error(`M5 content is missing the clan extension for ${clanId}`);
      }
      return {
        clanId,
        displayNameKey: null,
        memberTemplateIds: [...frozenClan.initialMemberTemplateIds, ...extension.memberTemplateIds],
        initialLeaderTemplateId: FROZEN_M3_LEADERS[clanId]!,
      };
    }
    const record = newClanById.get(clanId);
    if (record === undefined) throw new Error(`M5 content is missing clan ${clanId}`);
    return {
      clanId,
      displayNameKey: record.displayNameKey,
      memberTemplateIds: [...record.initialMemberTemplateIds],
      initialLeaderTemplateId: record.initialLeaderTemplateId,
    };
  });

  for (const extension of extensions) {
    for (const memberId of extension.memberTemplateIds) {
      if (!characterById.has(memberId)) {
        throw new Error(`M5 clan extension ${extension.clanId} references unknown member template ${memberId}`);
      }
    }
  }
  for (const clan of newClans) {
    for (const memberId of clan.initialMemberTemplateIds) {
      if (!characterById.has(memberId)) {
        throw new Error(`M5 clan ${clan.clanId} references unknown member template ${memberId}`);
      }
    }
  }

  const memberClan = new Map<string, string>();
  for (const clan of combinedClans) {
    if (clan.memberTemplateIds.length !== M5_MEMBERS_PER_CLAN) {
      throw new Error(`M5 clan ${clan.clanId} must have exactly ${M5_MEMBERS_PER_CLAN} members`);
    }
    if (new Set(clan.memberTemplateIds).size !== clan.memberTemplateIds.length) {
      throw new Error(`M5 clan ${clan.clanId} has duplicate members`);
    }
    for (const memberId of clan.memberTemplateIds) {
      if (!allTemplateIds.has(memberId)) {
        throw new Error(`M5 clan ${clan.clanId} references unknown member template ${memberId}`);
      }
      if (memberClan.has(memberId)) {
        throw new Error(`M5 clan membership duplicates ${memberId} across clans`);
      }
      memberClan.set(memberId, clan.clanId);
    }
    if (!clan.memberTemplateIds.includes(clan.initialLeaderTemplateId)) {
      throw new Error(`M5 clan ${clan.clanId} initial leader ${clan.initialLeaderTemplateId} must be one of its members`);
    }
  }
  if (memberClan.size !== allTemplateIds.size
    || [...allTemplateIds].some((templateId) => !memberClan.has(templateId))) {
    throw new Error(`M5 clans must partition the ${M5_INITIAL_LIVING_NAMED_CHARACTER_COUNT} living named characters`);
  }
  if (combinedClans.length !== M5_CLAN_COUNT) {
    throw new Error('M5 content must define exactly 4 clans');
  }

  const frozenCharacters = deepFreeze(characters) as readonly M5CharacterTemplateRecord[];
  const frozenClansContent = deepFreeze(combinedClans) as readonly M5ClanContent[];
  const frozenBloodlines = deepFreeze(bloodlines) as readonly M5BloodlineRecordData[];
  const frozenTechniques = deepFreeze(techniques) as readonly M5TechniqueRecord[];
  const frozenProfessions = deepFreeze(professions) as readonly M5ProfessionRecordData[];
  const characterMap = new Map(frozenCharacters.map((record) => [record.templateId, record]));
  const clanMap = new Map(frozenClansContent.map((clan) => [clan.clanId, clan]));
  const bloodlineMap = new Map(frozenBloodlines.map((record) => [record.bloodlineId, record]));
  const techniqueMap = new Map(frozenTechniques.map((record) => [record.techniqueId, record]));
  const professionMap = new Map(frozenProfessions.map((record) => [record.professionId, record]));

  return deepFreeze({
    manifest: registry.manifest(),
    contentHash: registry.manifest().hash,
    counts: M5_PRODUCTION_CONTENT_COUNTS,
    localizationKeys: M5_CONTENT_LOCALIZATION_KEYS,
    characterTemplate(templateId: string): M5CharacterTemplateRecord {
      const record = characterMap.get(templateId);
      if (record === undefined) throw new Error(`Unknown M5 character template: ${templateId}`);
      return record;
    },
    characterTemplates(): readonly M5CharacterTemplateRecord[] {
      return frozenCharacters;
    },
    clan(clanId: string): M5ClanContent {
      const record = clanMap.get(clanId);
      if (record === undefined) throw new Error(`Unknown M5 clan: ${clanId}`);
      return record;
    },
    clans(): readonly M5ClanContent[] {
      return frozenClansContent;
    },
    bloodline(bloodlineId: string): M5BloodlineRecordData {
      const record = bloodlineMap.get(bloodlineId);
      if (record === undefined) throw new Error(`Unknown M5 bloodline: ${bloodlineId}`);
      return record;
    },
    bloodlines(): readonly M5BloodlineRecordData[] {
      return frozenBloodlines;
    },
    technique(techniqueId: string): M5TechniqueRecord {
      const record = techniqueMap.get(techniqueId);
      if (record === undefined) throw new Error(`Unknown M5 technique: ${techniqueId}`);
      return record;
    },
    techniques(): readonly M5TechniqueRecord[] {
      return frozenTechniques;
    },
    profession(professionId: string): M5ProfessionRecordData {
      const record = professionMap.get(professionId);
      if (record === undefined) throw new Error(`Unknown M5 profession: ${professionId}`);
      return record;
    },
    professions(): readonly M5ProfessionRecordData[] {
      return frozenProfessions;
    },
  });
}

export const M5_CONTENT_MANIFEST: ContentManifest = createM5ContentRegistry().manifest();
export const M5_CONTENT_HASH: string = M5_CONTENT_MANIFEST.hash;
