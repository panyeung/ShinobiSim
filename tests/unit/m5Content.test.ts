import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  M2_RULES_BASELINE,
} from '../../src/simulation/core/m2Rules';
import {
  ContentRegistry,
  createM3MapRegistry,
  type ContentPack,
  type JsonValue,
} from '../../src/simulation/core/registry';
import { createM4Registry } from '../../src/simulation/core/m4Content';
import {
  M5_ALL_CHARACTER_TEMPLATE_IDS,
  M5_BLOODLINE_IDS,
  M5_CLAN_COUNT,
  M5_CLAN_IDS,
  M5_CONTENT_PACK_ID,
  M5_CONTENT_VERSION,
  M5_FROZEN_M3_HOLDER_TEMPLATE_IDS,
  M5_MAX_LIVING_CHARACTERS,
  M5_MEMBERS_PER_CLAN,
  M5_M3_CLAN_IDS,
  M5_NEW_CHARACTER_TEMPLATE_IDS,
  M5_NEW_CLAN_IDS,
  M5_PROFESSION_IDS,
  M5_PRODUCTION_CONTENT_COUNTS,
  M5_PROVINCE_IDS,
  M5_TECHNIQUE_IDS,
} from '../../src/simulation/core/m5Types';
import {
  M5_CONTENT_HASH,
  M5_CONTENT_LOCALIZATION_KEYS,
  M5_CONTENT_MANIFEST,
  M5_CONTENT_PACK,
  createM5ContentRegistry,
  m5Content,
} from '../../src/simulation/core/m5Content';
import {
  localizeBloodlineId,
  localizeCharacterLabel,
  localizeClanId,
  localizeContentKey,
  localizeProfessionId,
  localizeTechniqueId,
} from '../../src/app/localization';

/** Independent literal oracle; do not derive this from production constants. */
const EXPECTED_CHARACTER_IDS = Array.from(
  { length: 66 },
  (_, index) => `shinobi-m5:character-${String(index + 1).padStart(2, '0')}`,
);
const EXPECTED_HOLDER_IDS = Array.from(
  { length: 6 },
  (_, index) => `shinobi-m3:character-holder-s${index + 1}`,
);
const EXPECTED_CLAN_IDS = [
  'shinobi-m3:clan-s1-s3',
  'shinobi-m3:clan-s4-s6',
  'shinobi-m5:clan-1',
  'shinobi-m5:clan-2',
] as const;
const EXPECTED_BLOODLINE_IDS = Array.from(
  { length: 4 },
  (_, index) => `shinobi-m5:bloodline-${index + 1}`,
);
const EXPECTED_TECHNIQUE_IDS = Array.from(
  { length: 15 },
  (_, index) => `shinobi-m5:technique-${String(index + 1).padStart(2, '0')}`,
);
const EXPECTED_PROFESSION_IDS = Array.from(
  { length: 4 },
  (_, index) => `shinobi-m5:profession-${index + 1}`,
);
const EXPECTED_SKILL_IDS = new Set(['ninjutsu', 'taijutsu', 'genjutsu']);

const PINNED_BASE_PACK_HASHES = {
  core: 'sha256:15ef3c96c6b6cddd33ae6cc7befacc669b5219a71b881cc46d692b30ed533199',
  'shinobi-m1': 'sha256:198f31fd4dc3dff186914a6305a75ff392ac4d1bdf846160f563eda2568a70a7',
  'shinobi-m3': 'sha256:02d09654fb681810ea72ec6a25c5bf2d8a3b7f16e3660e4bd72401def23ed3f8',
  'shinobi-m4': 'sha256:4af87c5f6cd55cb5d0aaf3ffc9e384a95b1a5bfbc58450993646e8ce3aa69700',
} as const;
const PINNED_M4_MANIFEST_HASH = 'sha256:ad9bd78892859237e96079743674964c5eb324bb276f07f1c9484c4a4a0ab468';
const PINNED_M5_PACK_HASH = 'sha256:e1c42345ef75dcccd5d51dbf2116ad66b8ea1e4c654b2978876e8327f9a153e2';
const PINNED_M5_MANIFEST_HASH = 'sha256:3252db1bdac0968c1e3c6007a2e0cced183ec2864272e3db27f0dd7c0b50974a';

function m5Definitions(pack: ContentPack) {
  return pack.definitions.filter((definition) => definition.id.startsWith(`${M5_CONTENT_PACK_ID}:`));
}

function definitionOfKind(pack: ContentPack, kind: string) {
  return pack.definitions.find((definition) => definition.kind === kind)!;
}

function replaceDefinition(
  pack: ContentPack,
  definitionId: string,
  update: (definition: ContentPack['definitions'][number]) => ContentPack['definitions'][number],
): ContentPack {
  return {
    ...pack,
    definitions: pack.definitions.map((definition) =>
      definition.id === definitionId ? update(definition) : definition),
  };
}

function replaceDefinitionData(
  pack: ContentPack,
  definitionId: string,
  update: (data: JsonValue) => JsonValue,
): ContentPack {
  return replaceDefinition(pack, definitionId, (definition) => ({
    ...definition,
    data: update(definition.data),
  }));
}

function packWithout(pack: ContentPack, definitionId: string): ContentPack {
  return {
    ...pack,
    definitions: pack.definitions.filter((definition) => definition.id !== definitionId),
  };
}

function packWithExtraDefinition(
  pack: ContentPack,
  definition: ContentPack['definitions'][number],
): ContentPack {
  return { ...pack, definitions: [...pack.definitions, definition] };
}

function packsOf(registry: ContentRegistry): ContentPack[] {
  return registry.manifest().packs.map(({ id, version }) => ({
    id,
    version,
    definitions: registry.definitions().filter((definition) => definition.id.startsWith(`${id}:`)),
  }));
}

function combinedRegistry(pack: ContentPack): ContentRegistry {
  return createM5ContentRegistry(createM4Registry(), pack);
}

function boundContent(pack: ContentPack) {
  return m5Content(combinedRegistry(pack));
}

function patchedCharacterData(
  pack: ContentPack,
  definitionId: string,
  patch: Record<string, JsonValue>,
): ContentPack {
  return replaceDefinitionData(pack, definitionId, (data) => ({
    ...(data as Record<string, JsonValue>),
    ...patch,
  }) as JsonValue);
}

function localizeCharacterKey(key: string): string {
  return localizeContentKey(key);
}

describe('M5 content pack composition and counts', () => {
  it('combines the pinned core, M1, M3 and M4 packs with a new shinobi-m5 pack without changing them', () => {
    const base = createM4Registry();
    const baseManifest = base.manifest();
    const combined = createM5ContentRegistry();
    const combinedManifest = combined.manifest();

    expect(M5_CONTENT_PACK.id).toBe(M5_CONTENT_PACK_ID);
    expect(M5_CONTENT_PACK.id).toBe('shinobi-m5');
    expect(M5_CONTENT_PACK.version).toBe(M5_CONTENT_VERSION);
    expect(M5_CONTENT_VERSION).toBe('1.0.0');
    expect(baseManifest.hash).toBe(PINNED_M4_MANIFEST_HASH);
    expect(baseManifest.packs.map(({ id, hash }) => [id, hash]))
      .toEqual(Object.entries(PINNED_BASE_PACK_HASHES));
    expect(combinedManifest.packs.map(({ id }) => id)).toEqual([
      'core', 'shinobi-m1', 'shinobi-m3', 'shinobi-m4', 'shinobi-m5',
    ]);
    for (const basePack of baseManifest.packs) {
      expect(combinedManifest.packs.find(({ id }) => id === basePack.id)).toEqual(basePack);
    }
    expect(combinedManifest.packs.find(({ id }) => id === M5_CONTENT_PACK_ID)?.version)
      .toBe(M5_CONTENT_VERSION);
    expect(combinedManifest.packs.find(({ id }) => id === M5_CONTENT_PACK_ID)?.hash)
      .toBe(PINNED_M5_PACK_HASH);
    expect(combinedManifest.hash).not.toBe(baseManifest.hash);
    expect(combinedManifest.hash).toBe(PINNED_M5_MANIFEST_HASH);
    expect(M5_CONTENT_MANIFEST).toEqual(combinedManifest);
    expect(M5_CONTENT_HASH).toBe(combinedManifest.hash);
    expect(M5_CONTENT_HASH).toBe(PINNED_M5_MANIFEST_HASH);

    expect(combined.definitions().filter((definition) => !definition.id.startsWith('shinobi-m5:')))
      .toEqual(base.definitions());
    expect(combined.m3Map()).toEqual(base.m3Map());
    expect(combined.m1Content()).toEqual(base.m1Content());
  });

  it('defines exactly 72 living named characters, 4 clans with 18 members, 4 bloodlines, 15 techniques and 4 professions', () => {
    const registry = createM5ContentRegistry();
    const content = m5Content(registry);
    const map = registry.m3Map();
    const m1 = registry.m1Content()!;

    expect(M5_ALL_CHARACTER_TEMPLATE_IDS).toHaveLength(72);
    expect(EXPECTED_CHARACTER_IDS).toHaveLength(66);
    expect(M5_NEW_CHARACTER_TEMPLATE_IDS).toEqual(EXPECTED_CHARACTER_IDS);
    expect(M5_FROZEN_M3_HOLDER_TEMPLATE_IDS).toEqual(EXPECTED_HOLDER_IDS);
    expect(M5_MAX_LIVING_CHARACTERS).toBe(128);
    expect(M5_ALL_CHARACTER_TEMPLATE_IDS.length).toBeGreaterThanOrEqual(60);
    expect(M5_ALL_CHARACTER_TEMPLATE_IDS.length).toBeLessThanOrEqual(100);
    expect(M5_ALL_CHARACTER_TEMPLATE_IDS.length).toBeLessThanOrEqual(M5_MAX_LIVING_CHARACTERS);
    expect(content.counts).toEqual(M5_PRODUCTION_CONTENT_COUNTS);
    expect(content.manifest).toEqual(registry.manifest());
    expect(content.contentHash).toBe(M5_CONTENT_HASH);

    expect(map.provinceIds).toEqual([...M5_PROVINCE_IDS]);
    expect(map.provinceIds).toHaveLength(8);
    expect(map.settlements).toHaveLength(6);
    expect(map.settlements.every(({ initialPopulation }) => initialPopulation === 1_000)).toBe(true);
    expect(map.offices).toHaveLength(6);
    expect(m1.characterTemplates.filter(({ templateId }) => templateId.startsWith('shinobi-m3:character-holder-')))
      .toHaveLength(6);

    const templates = content.characterTemplates();
    expect(templates).toHaveLength(66);
    expect(templates.map(({ templateId }) => templateId)).toEqual(EXPECTED_CHARACTER_IDS);
    expect(m5Definitions(M5_CONTENT_PACK).filter(({ kind }) => kind === 'm5_character_template'))
      .toHaveLength(66);
    expect(new Set(M5_ALL_CHARACTER_TEMPLATE_IDS).size).toBe(72);
    expect(new Set(templates.map(({ displayNameKey }) => displayNameKey)).size).toBe(66);

    expect(M5_BLOODLINE_IDS).toEqual(EXPECTED_BLOODLINE_IDS);
    const bloodlines = content.bloodlines();
    expect(bloodlines).toHaveLength(4);
    expect(bloodlines.map(({ bloodlineId }) => bloodlineId)).toEqual(EXPECTED_BLOODLINE_IDS);
    expect(bloodlines.every(({ inheritanceRule, expressionRule }) =>
      inheritanceRule === 'lowest_stable_parent' && expressionRule === 'direct_carrier')).toBe(true);
    expect(new Set(bloodlines.map(({ displayNameKey }) => displayNameKey)).size).toBe(4);
    expect(new Set(bloodlines.map(({ descriptionKey }) => descriptionKey)).size).toBe(4);
    expect(content.bloodline(EXPECTED_BLOODLINE_IDS[0]!).displayNameKey).toBe('bloodline.m5.1');

    expect(M5_TECHNIQUE_IDS).toEqual(EXPECTED_TECHNIQUE_IDS);
    const techniques = content.techniques();
    expect(techniques).toHaveLength(15);
    expect(techniques.map(({ techniqueId }) => techniqueId)).toEqual(EXPECTED_TECHNIQUE_IDS);
    expect(new Set(techniques.map(({ displayNameKey }) => displayNameKey)).size).toBe(15);
    for (const technique of techniques) {
      expect(technique.damageType).toBe('blunt');
      expect(['hostile_living', 'hostile_incapacitated']).toContain(technique.targetRuleId);
      expect(technique.counterTechniqueIds).toEqual([]);
      expect(technique.energyCost).toBeGreaterThanOrEqual(0);
      expect(technique.energyCost).toBeLessThanOrEqual(1_000);
      expect(technique.hitModifierBP).toBeGreaterThanOrEqual(-10_000);
      expect(technique.hitModifierBP).toBeLessThanOrEqual(10_000);
      expect(technique.allowedDistances.length).toBeGreaterThanOrEqual(1);
      expect(new Set(technique.allowedDistances).size).toBe(technique.allowedDistances.length);
      expect(technique.allowedDistances.every((distance) =>
        distance === 'close' || distance === 'middle' || distance === 'far')).toBe(true);
      expect(EXPECTED_SKILL_IDS.has(technique.skillId)).toBe(true);
      expect(Object.isFrozen(technique)).toBe(true);
    }

    expect(M5_PROFESSION_IDS).toEqual(EXPECTED_PROFESSION_IDS);
    const professions = content.professions();
    expect(professions).toHaveLength(4);
    expect(professions.map(({ professionId }) => professionId)).toEqual(EXPECTED_PROFESSION_IDS);
    expect(new Set(professions.map(({ displayNameKey }) => displayNameKey)).size).toBe(4);
    expect(new Set(professions.map(({ descriptionKey }) => descriptionKey)).size).toBe(4);

    const bloodlineIds = new Set(EXPECTED_BLOODLINE_IDS);
    const professionIds = new Set(EXPECTED_PROFESSION_IDS);
    const goalById = new Map(m1.goalTemplates.map((goal) => [goal.templateGoalId, goal]));
    const locationIds = new Set(m1.locations.map(({ locationId }) => locationId));
    const usedBloodlines = new Set<string>();
    const usedProfessions = new Set<string>();
    for (const [index, template] of templates.entries()) {
      expect(template.birthMonthOffset).toBeLessThanOrEqual(-216);
      expect(template.birthMonthOffset).toBeGreaterThanOrEqual(-1_200);
      expect(template.aptitudeRangeBP[0]).toBeGreaterThanOrEqual(8_500);
      expect(template.aptitudeRangeBP[1]).toBeLessThanOrEqual(11_500);
      expect(template.aptitudeRangeBP[0]).toBeLessThanOrEqual(template.aptitudeRangeBP[1]);
      expect(Object.keys(template.attributeRanges).sort()).toEqual(['agility', 'focus', 'strength']);
      for (const range of Object.values(template.attributeRanges)) {
        expect(range[0]).toBeGreaterThanOrEqual(3_500);
        expect(range[1]).toBeLessThanOrEqual(8_500);
        expect(range[0]).toBeLessThanOrEqual(range[1]);
      }
      expect(template.initialLocationIds.length).toBeGreaterThanOrEqual(1);
      expect(template.initialLocationIds.length).toBeLessThanOrEqual(16);
      expect(template.initialLocationIds.every((id) => locationIds.has(id))).toBe(true);
      expect(template.goalTemplateIds.length).toBeGreaterThanOrEqual(2);
      expect(template.goalTemplateIds.length).toBeLessThanOrEqual(8);
      expect(template.goalTemplateIds.every((id) => goalById.has(id))).toBe(true);
      const improveGoals = template.goalTemplateIds
        .map((id) => goalById.get(id)!)
        .filter((goal) => goal.kind === 'improve_skill');
      expect(improveGoals.length).toBeGreaterThanOrEqual(1);
      const skills = new Set(improveGoals.flatMap((goal) =>
        goal.kind === 'improve_skill' ? [goal.skillId] : []));
      for (const skillId of Object.keys(template.initialSkillXP ?? {})) {
        expect(skills.has(skillId), `${template.templateId}:${skillId}`).toBe(true);
      }
      if (template.bloodlineId !== null) {
        expect(bloodlineIds.has(template.bloodlineId)).toBe(true);
        usedBloodlines.add(template.bloodlineId);
      }
      expect(template.professionId).not.toBeNull();
      expect(professionIds.has(template.professionId!)).toBe(true);
      usedProfessions.add(template.professionId!);
      expect(template.displayNameKey).toBe(`character.m5.${String(index + 1).padStart(2, '0')}`);
    }
    expect(usedBloodlines).toEqual(bloodlineIds);
    expect(usedProfessions).toEqual(professionIds);
  });

  it('assigns 18 unique members to each of the four clans with the frozen leaders', () => {
    const registry = createM5ContentRegistry();
    const content = m5Content(registry);
    const map = registry.m3Map();

    expect(M5_CLAN_COUNT).toBe(4);
    expect(M5_MEMBERS_PER_CLAN).toBe(18);
    expect(M5_CLAN_IDS).toEqual([...EXPECTED_CLAN_IDS]);
    expect(content.clans()).toHaveLength(4);
    expect(content.clans().map(({ clanId }) => clanId)).toEqual([...EXPECTED_CLAN_IDS]);
    expect(map.clans).toEqual([
      {
        clanId: 'shinobi-m3:clan-s1-s3',
        initialMemberTemplateIds: [
          'shinobi-m3:character-holder-s1',
          'shinobi-m3:character-holder-s2',
          'shinobi-m3:character-holder-s3',
        ],
      },
      {
        clanId: 'shinobi-m3:clan-s4-s6',
        initialMemberTemplateIds: [
          'shinobi-m3:character-holder-s4',
          'shinobi-m3:character-holder-s5',
          'shinobi-m3:character-holder-s6',
        ],
      },
    ]);

    const seenMembers = new Map<string, string>();
    for (const clan of content.clans()) {
      expect(clan.memberTemplateIds).toHaveLength(18);
      expect(new Set(clan.memberTemplateIds).size).toBe(18);
      expect(clan.memberTemplateIds).toContain(clan.initialLeaderTemplateId);
      expect(Object.isFrozen(clan)).toBe(true);
      expect(Object.isFrozen(clan.memberTemplateIds)).toBe(true);
      for (const memberId of clan.memberTemplateIds) {
        expect(seenMembers.has(memberId), `${memberId} duplicated across clans`).toBe(false);
        seenMembers.set(memberId, clan.clanId);
      }
    }
    expect(seenMembers.size).toBe(72);
    expect([...seenMembers.keys()].sort()).toEqual([...M5_ALL_CHARACTER_TEMPLATE_IDS].sort());
    expect(seenMembers.get('shinobi-m3:character-holder-s1')).toBe('shinobi-m3:clan-s1-s3');
    expect(seenMembers.get('shinobi-m3:character-holder-s4')).toBe('shinobi-m3:clan-s4-s6');
    for (const holderId of EXPECTED_HOLDER_IDS) {
      expect(seenMembers.has(holderId)).toBe(true);
    }
    expect(content.clan('shinobi-m3:clan-s1-s3').initialLeaderTemplateId)
      .toBe('shinobi-m3:character-holder-s1');
    expect(content.clan('shinobi-m3:clan-s4-s6').initialLeaderTemplateId)
      .toBe('shinobi-m3:character-holder-s4');
    for (const clanId of M5_NEW_CLAN_IDS) {
      const clan = content.clan(clanId);
      expect(clan.memberTemplateIds.every((id) => EXPECTED_CHARACTER_IDS.includes(id))).toBe(true);
      expect(EXPECTED_CHARACTER_IDS).toContain(clan.initialLeaderTemplateId);
    }
    const extensions = m5Definitions(M5_CONTENT_PACK).filter(({ kind }) => kind === 'm5_clan_extension');
    expect(extensions).toHaveLength(2);
    expect(extensions.map(({ data }) => (data as { clanId: string }).clanId).sort())
      .toEqual([...M5_M3_CLAN_IDS].sort());

    expect(() => content.clan('shinobi-m5:clan-3')).toThrow(/unknown m5 clan/i);
    expect(() => content.characterTemplate('shinobi-m5:character-99')).toThrow(/unknown m5 character template/i);
    expect(() => content.bloodline('shinobi-m5:bloodline-9')).toThrow(/unknown m5 bloodline/i);
    expect(() => content.technique('shinobi-m5:technique-99')).toThrow(/unknown m5 technique/i);
    expect(() => content.profession('shinobi-m5:profession-9')).toThrow(/unknown m5 profession/i);
  });

  it('keeps frozen M1, M3 and M4 fixtures and M2 genetic/allele inputs unchanged', () => {
    const m3Registry = createM3MapRegistry();
    const m4Registry = createM4Registry();
    const combined = createM5ContentRegistry();

    expect(combined.m3Map()).toEqual(m3Registry.m3Map());
    expect(combined.m3Map().settlements.map(({ initialPopulation }) => initialPopulation))
      .toEqual([1_000, 1_000, 1_000, 1_000, 1_000, 1_000]);
    expect(combined.m1Content()!.m2Rules).toEqual(M2_RULES_BASELINE);
    expect(M2_RULES_BASELINE.minBiologicalParentAgeMonths).toBe(180);
    expect(M2_RULES_BASELINE.mutationNumerator).toBe(1);
    expect(M2_RULES_BASELINE.mutationDenominator).toBe(1_000);
    expect(M2_RULES_BASELINE.mutationDeltaMin).toBe(-100);
    expect(M2_RULES_BASELINE.mutationDeltaMax).toBe(100);
    expect(M2_RULES_BASELINE.mortalityBands).toEqual([
      { maxAgeMonthsExclusive: 720, hazardBP: 0 },
      { maxAgeMonthsExclusive: 840, hazardBP: 20 },
      { maxAgeMonthsExclusive: 960, hazardBP: 100 },
      { maxAgeMonthsExclusive: null, hazardBP: 500 },
    ]);
    const baseManifest = m4Registry.manifest();
    const combinedManifest = combined.manifest();
    for (const pack of baseManifest.packs) {
      expect(combinedManifest.packs.find(({ id }) => id === pack.id)).toEqual(pack);
    }
    expect(combinedManifest.hash).not.toBe(baseManifest.hash);
    expect(m5Definitions(M5_CONTENT_PACK).some(({ kind }) => kind === 'm2_rules' || kind === 'character_template'))
      .toBe(false);
    const holderTemplates = combined.m1Content()!.characterTemplates
      .filter(({ templateId }) => templateId.startsWith('shinobi-m3:character-holder-'));
    expect(holderTemplates).toEqual(
      m3Registry.m1Content()!.characterTemplates
        .filter(({ templateId }) => templateId.startsWith('shinobi-m3:character-holder-')),
    );
  });

  it('is deterministic, deeply immutable and hashes content changes without changing base packs', () => {
    const first = createM5ContentRegistry();
    const second = createM5ContentRegistry();
    expect(second.manifest()).toEqual(first.manifest());
    expect(second.definitions()).toEqual(first.definitions());
    expect(first.manifest().hash).toBe(M5_CONTENT_HASH);
    expect(first.manifest().hash).toMatch(/^sha256:[0-9a-f]{64}$/);

    const reversed: ContentPack = {
      ...M5_CONTENT_PACK,
      definitions: [...M5_CONTENT_PACK.definitions].reverse(),
    };
    expect(createM5ContentRegistry(createM4Registry(), reversed).manifest()).toEqual(first.manifest());

    expect(Object.isFrozen(M5_CONTENT_PACK)).toBe(true);
    expect(Object.isFrozen(M5_CONTENT_PACK.definitions)).toBe(true);
    expect(Object.isFrozen(M5_CONTENT_PACK.definitions[0]!.data)).toBe(true);
    const content = m5Content();
    expect(Object.isFrozen(content)).toBe(true);
    expect(Object.isFrozen(content.characterTemplates())).toBe(true);
    expect(Object.isFrozen(content.clans())).toBe(true);
    expect(Object.isFrozen(content.clans()[0]!.memberTemplateIds)).toBe(true);
    expect(() => (content.characterTemplates() as unknown[]).push({})).toThrow();
    expect(() => (content.clans()[0]!.memberTemplateIds as string[]).push('x')).toThrow();

    const baseHashes = new Map(first.manifest().packs
      .filter(({ id }) => id !== M5_CONTENT_PACK_ID)
      .map(({ id, hash }) => [id, hash]));
    const definitions = m5Definitions(M5_CONTENT_PACK);
    for (const definition of definitions) {
      const mutated = replaceDefinition(M5_CONTENT_PACK, definition.id, (entry) => ({
        ...entry,
        version: `${entry.version}-probe`,
      }));
      const manifest = combinedRegistry(mutated).manifest();
      expect(manifest.hash, definition.id).not.toBe(M5_CONTENT_HASH);
      for (const [packId, hash] of baseHashes) {
        expect(manifest.packs.find(({ id }) => id === packId)?.hash, `${definition.id}/${packId}`)
          .toBe(hash);
      }
    }
    fc.assert(fc.property(
      fc.integer({ min: 0, max: definitions.length - 1 }),
      fc.string({ minLength: 1, maxLength: 8 }),
      (index, token) => {
        const target = definitions[index]!;
        const mutated = replaceDefinitionData(M5_CONTENT_PACK, target.id, (data) => ({
          ...(data as Record<string, JsonValue>),
          contentProbe: token,
        }));
        const manifest = combinedRegistry(mutated).manifest();
        expect(manifest.hash).not.toBe(M5_CONTENT_HASH);
      },
    ), { seed: 20261215, numRuns: 32 });
  });
});

describe('M5 content localization', () => {
  it('resolves every M5 content localization key to Simplified Chinese', () => {
    const keys = [...M5_CONTENT_LOCALIZATION_KEYS];
    expect(new Set(keys).size).toBe(keys.length);
    expect(keys).toHaveLength(6 + 66 + 2 + 8 + 15 + 8);
    for (const key of keys) {
      const label = localizeContentKey(key);
      expect(label, key).not.toBe(key);
      expect(label.length, key).toBeGreaterThan(0);
      expect(label, key).toMatch(/[\u4e00-\u9fff]/);
    }
    expect(localizeContentKey('unknown.content.key')).toBe('unknown.content.key');
    for (const key of ['character.m5.01', 'character.holder.s1', 'clan.m5.1', 'bloodline.m5.1',
      'bloodline.m5.1.desc', 'technique.m5.01', 'profession.m5.1', 'profession.m5.1.desc']) {
      expect(M5_CONTENT_LOCALIZATION_KEYS).toContain(key);
    }
  });

  it('gives all 72 named characters unique Simplified Chinese display names', () => {
    const content = m5Content();
    const keys = [
      ...EXPECTED_HOLDER_IDS.map((_, index) => `character.holder.s${index + 1}`),
      ...content.characterTemplates().map(({ displayNameKey }) => displayNameKey),
    ];
    const names = keys.map(localizeCharacterKey);
    expect(names).toHaveLength(72);
    expect(new Set(names).size).toBe(72);
    for (const name of names) {
      expect(name).toMatch(/^[\u4e00-\u9fff0-9]+$/);
    }
    expect(localizeCharacterLabel('character_123456', 'shinobi-m5:character-01'))
      .toBe(`${names[6]} · 123456`);
    expect(localizeCharacterLabel('character_123456', 'shinobi-m3:character-holder-s2'))
      .toBe('第2席位持有者 · 123456');
  });

  it('localizes M5 clans, bloodlines, techniques and professions by id and key', () => {
    expect(localizeClanId('shinobi-m5:clan-1')).not.toBe('shinobi-m5:clan-1');
    expect(localizeClanId('shinobi-m5:clan-2')).not.toBe('shinobi-m5:clan-2');
    expect(localizeClanId('shinobi-m5:clan-1')).not.toBe(localizeClanId('shinobi-m5:clan-2'));
    expect(localizeClanId('shinobi-m3:clan-s1-s3')).toBe('第一忍者集团');

    const bloodlines = m5Content().bloodlines();
    const bloodlineNames = bloodlines.map(({ bloodlineId }) => localizeBloodlineId(bloodlineId));
    expect(new Set(bloodlineNames).size).toBe(4);
    expect(bloodlineNames.every((name, index) => name !== bloodlines[index]!.bloodlineId)).toBe(true);

    const techniques = m5Content().techniques();
    const techniqueNames = techniques.map(({ techniqueId }) => localizeTechniqueId(techniqueId));
    expect(new Set(techniqueNames).size).toBe(15);
    expect(techniqueNames.every((name, index) => name !== techniques[index]!.techniqueId)).toBe(true);

    const professions = m5Content().professions();
    const professionNames = professions.map(({ professionId }) => localizeProfessionId(professionId));
    expect(new Set(professionNames).size).toBe(4);
    expect(professionNames.every((name, index) => name !== professions[index]!.professionId)).toBe(true);
    for (const profession of professions) {
      const description = localizeContentKey(profession.descriptionKey);
      expect(description).not.toBe(profession.descriptionKey);
      expect(description.length).toBeGreaterThan(0);
    }
  });
});

describe('M5 content strictness and atomic rejection', () => {
  it('rejects an absent M5 pack, wrong pack or definition version, unknown kinds and misplaced definitions', () => {
    expect(() => m5Content(createM4Registry())).toThrow(/shinobi-m5|m5 pack/i);

    const wrongVersion = { ...M5_CONTENT_PACK, version: '0.9.0' };
    expect(() => boundContent(wrongVersion)).toThrow(/version|1\.0\.0/i);

    const wrongDefinitionVersion = replaceDefinition(
      M5_CONTENT_PACK,
      'shinobi-m5:character-01',
      (entry) => ({ ...entry, version: '2.0.0' }),
    );
    expect(() => boundContent(wrongDefinitionVersion)).toThrow(/version/i);

    const unknownKind = packWithExtraDefinition(M5_CONTENT_PACK, {
      id: 'shinobi-m5:weapon-forged',
      kind: 'm5_weapon',
      version: '1.0.0',
      data: { weaponId: 'shinobi-m5:weapon-forged' },
    });
    expect(() => boundContent(unknownKind)).toThrow(/kind|closed|m5/i);

    const combined = createM5ContentRegistry();
    const forgedPacks = packsOf(combined).map((pack) => pack.id === 'shinobi-m4'
      ? {
        ...pack,
        definitions: [...pack.definitions, {
          id: 'shinobi-m4:character-forged',
          kind: 'm5_character_template',
          version: '1.0.0',
          data: { ...(M5_CONTENT_PACK.definitions.find(({ kind }) => kind === 'm5_character_template')!.data as Record<string, JsonValue>) },
        }],
      }
      : pack);
    expect(() => m5Content(new ContentRegistry(forgedPacks))).toThrow(/shinobi-m5|misplaced/i);

    const misplacedPack = packWithExtraDefinition(M5_CONTENT_PACK, {
      id: 'core:character-forged',
      kind: 'm5_character_template',
      version: '1.0.0',
      data: { ...(M5_CONTENT_PACK.definitions.find(({ kind }) => kind === 'm5_character_template')!.data as Record<string, JsonValue>) },
    });
    expect(() => createM5ContentRegistry(createM4Registry(), misplacedPack))
      .toThrow(/misplaced|namespaced/i);
  });

  it('rejects duplicate definition ids and duplicate across-clan memberships', () => {
    const definitions = m5Definitions(M5_CONTENT_PACK);
    expect(() => new ContentRegistry([
      ...packsOf(createM4Registry()),
      { id: M5_CONTENT_PACK_ID, version: M5_CONTENT_VERSION, definitions: [definitions[0]!, definitions[0]!] },
    ])).toThrow(/duplicate/i);

    const extension = definitionOfKind(M5_CONTENT_PACK, 'm5_clan_extension');
    const firstMember = (extension.data as { memberTemplateIds: string[] }).memberTemplateIds[0]!;
    const newClan = definitionOfKind(M5_CONTENT_PACK, 'm5_clan');
    const duplicateMembership = replaceDefinitionData(M5_CONTENT_PACK, extension.id, (data) => ({
      ...(data as Record<string, JsonValue>),
      memberTemplateIds: [
        ...(data as { memberTemplateIds: string[] }).memberTemplateIds.slice(0, 14),
        firstMember,
      ],
    }));
    expect(() => boundContent(duplicateMembership)).toThrow(/unique|duplicate|member/i);
    const duplicateAcrossClans = replaceDefinitionData(M5_CONTENT_PACK, newClan.id, (data) => {
      const record = data as { initialMemberTemplateIds: string[]; initialLeaderTemplateId: string };
      const members = [...record.initialMemberTemplateIds.slice(0, 17), firstMember];
      return {
        ...(data as Record<string, JsonValue>),
        initialMemberTemplateIds: members,
        initialLeaderTemplateId: members.includes(record.initialLeaderTemplateId)
          ? record.initialLeaderTemplateId
          : firstMember,
      };
    });
    expect(() => boundContent(duplicateAcrossClans)).toThrow(/duplicate|membership|clan/i);
  });

  it('rejects missing references and unregistered skills', () => {
    const characterId = 'shinobi-m5:character-01';

    expect(() => boundContent(patchedCharacterData(M5_CONTENT_PACK, characterId, {
      bloodlineId: 'shinobi-m5:bloodline-9',
    }))).toThrow(/bloodline/i);
    expect(() => boundContent(patchedCharacterData(M5_CONTENT_PACK, characterId, {
      professionId: 'shinobi-m5:profession-9',
    }))).toThrow(/profession/i);
    expect(() => boundContent(patchedCharacterData(M5_CONTENT_PACK, characterId, {
      initialLocationIds: ['shinobi-m3:province-p9'],
    }))).toThrow(/location/i);
    expect(() => boundContent(patchedCharacterData(M5_CONTENT_PACK, characterId, {
      goalTemplateIds: ['shinobi-m1:goal-train-ninjutsu', 'shinobi-m1:goal-missing'],
    }))).toThrow(/goal/i);
    expect(() => boundContent(patchedCharacterData(M5_CONTENT_PACK, characterId, {
      initialSkillXP: { genjutsu: 10 },
    }))).toThrow(/skill|unregistered/i);

    const extension = definitionOfKind(M5_CONTENT_PACK, 'm5_clan_extension');
    const unknownMember = replaceDefinitionData(M5_CONTENT_PACK, extension.id, (data) => ({
      ...(data as Record<string, JsonValue>),
      memberTemplateIds: [
        ...(data as { memberTemplateIds: string[] }).memberTemplateIds.slice(0, 14),
        'shinobi-m5:character-99',
      ],
    }));
    expect(() => boundContent(unknownMember)).toThrow(/member|template|clan/i);

    const newClan = definitionOfKind(M5_CONTENT_PACK, 'm5_clan');
    const unknownLeader = replaceDefinitionData(M5_CONTENT_PACK, newClan.id, (data) => ({
      ...(data as Record<string, JsonValue>),
      initialLeaderTemplateId: 'shinobi-m5:character-99',
    }));
    expect(() => boundContent(unknownLeader)).toThrow(/leader|member/i);

    const firstTechnique = definitionOfKind(M5_CONTENT_PACK, 'm5_technique');
    const unknownSkill = replaceDefinitionData(M5_CONTENT_PACK, firstTechnique.id, (data) => ({
      ...(data as Record<string, JsonValue>),
      skillId: 'unknown-skill',
    }));
    expect(() => boundContent(unknownSkill)).toThrow(/skill/i);
  });

  it('rejects wrong counts for every M5 content category', () => {
    expect(() => boundContent(packWithout(M5_CONTENT_PACK, 'shinobi-m5:character-66')))
      .toThrow(/66|character/i);
    const extraCharacter = packWithExtraDefinition(M5_CONTENT_PACK, {
      id: 'shinobi-m5:character-67',
      kind: 'm5_character_template',
      version: '1.0.0',
      data: {
        ...(definitionOfKind(M5_CONTENT_PACK, 'm5_character_template').data as Record<string, JsonValue>),
        templateId: 'shinobi-m5:character-67',
        displayNameKey: 'character.m5.67',
      },
    });
    expect(() => boundContent(extraCharacter)).toThrow(/66|character/i);
    expect(() => boundContent(packWithout(M5_CONTENT_PACK, 'shinobi-m5:technique-15')))
      .toThrow(/15|technique/i);
    expect(() => boundContent(packWithout(M5_CONTENT_PACK, 'shinobi-m5:bloodline-4')))
      .toThrow(/4|bloodline/i);
    expect(() => boundContent(packWithout(M5_CONTENT_PACK, 'shinobi-m5:profession-4')))
      .toThrow(/4|profession/i);
    expect(() => boundContent(packWithout(M5_CONTENT_PACK, 'shinobi-m5:clan-2')))
      .toThrow(/clan/i);
    expect(() => boundContent(packWithout(M5_CONTENT_PACK, 'shinobi-m5:clan-extension-s1-s3')))
      .toThrow(/clan|extension/i);
  });

  it('atomically rejects out-of-range or unsupported technique metadata and malformed records', () => {
    const techniqueId = 'shinobi-m5:technique-01';

    const unsupported: readonly Record<string, JsonValue>[] = [
      { damageType: 'cutting' },
      { damageType: 'piercing' },
      { targetRuleId: 'self' },
      { targetRuleId: 'ally_incapacitated' },
      { targetRuleId: 'none' },
      { counterTechniqueIds: ['shinobi-m5:technique-02'] },
    ];
    const expectUnsupported = (patch: Record<string, JsonValue>) => {
      const pack = patchedCharacterData(M5_CONTENT_PACK, techniqueId, patch);
      expect(() => boundContent(pack)).toThrow(/unsupported|executable/i);
    };
    for (const patch of unsupported) expectUnsupported(patch);
    fc.assert(fc.property(fc.constantFrom(...unsupported), expectUnsupported), { numRuns: 30 });

    for (const patch of [
      { energyCost: -1 },
      { energyCost: 1_001 },
      { hitModifierBP: 10_001 },
      { hitModifierBP: -10_001 },
      { allowedDistances: ['close', 'close'] },
      { allowedDistances: [] },
      { injuryArea: 'tail' },
      { extraField: true },
    ] as Record<string, JsonValue>[]) {
      expect(() => boundContent(patchedCharacterData(M5_CONTENT_PACK, techniqueId, patch)))
        .toThrow();
    }

    expect(() => boundContent(patchedCharacterData(
      M5_CONTENT_PACK,
      'shinobi-m5:character-01',
      { extraField: true },
    ))).toThrow();

    const baseline = createM4Registry().manifest();
    expect(() => boundContent(patchedCharacterData(M5_CONTENT_PACK, techniqueId, {
      damageType: 'cutting',
    }))).toThrow();
    expect(M5_CONTENT_PACK.definitions.find(({ id }) => id === techniqueId)?.kind).toBe('m5_technique');
    expect(createM5ContentRegistry().manifest().hash).toBe(M5_CONTENT_HASH);
    expect(M5_CONTENT_MANIFEST.hash).toBe(M5_CONTENT_HASH);
    expect(createM4Registry().manifest()).toEqual(baseline);
  });
});
