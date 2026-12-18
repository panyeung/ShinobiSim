import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { M6_ONLY_REJECTION_CODES, type M6RejectionCode } from '../../src/simulation/core/m6Commands';
import { M6_EVENT_TYPES, M6_MAX_NATIONS, type M6ArchiveEvent, type M6WorldState } from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import { formatSequenceId } from '../../src/simulation/core/ids';
import { CIVICS_BLUEPRINT_IDS, CIVICS_KNOWLEDGE_IDS } from '../../src/simulation/civics/types';
import { m6EventLine, m6EventNamingFor, m6EventTypeLabel } from '../../src/app/m6App';
import {
  M6_UI_TEXT,
  M6_UI_TEXT_KEYS,
  describeM6Error,
  localizeM6BlueprintName,
  localizeM6CharacterTemplateName,
  localizeM6ClanId,
  localizeM6EventType,
  localizeM6InstitutionName,
  localizeM6KnowledgeName,
  localizeM6NationName,
  localizeM6ProjectName,
  localizeM6Rejection,
  localizeM6RoleSlot,
  localizeM6SettlementId,
  localizeM6Text,
  localizeM6WarName,
  type M6UiTextKey,
} from '../../src/app/m6Localization';

const M6_SOURCE_URLS = [
  new URL('../../src/app/m6App.ts', import.meta.url),
  new URL('../../src/app/m6View.ts', import.meta.url),
  new URL('../../src/app/main.ts', import.meta.url),
];

const M6_SOURCE_ONLY_URLS = M6_SOURCE_URLS.slice(0, 2);

const KEY_PATTERN = /'((?:m6|nation\.m6|blueprint\.m6|knowledge\.m6|event\.m6|rejection\.m6|role\.m6|settlement\.m6)\.[A-Za-z0-9_.]+)'/g;

function readSource(url: URL): string {
  return readFileSync(url, 'utf8');
}

function referencedKeys(source: string): string[] {
  return [...source.matchAll(KEY_PATTERN)].map((match) => match[1]!);
}

function hasChinese(text: string): boolean {
  return /[\u3400-\u9fff]/.test(text);
}

const RAW_ID_PATTERN = /shinobi-m6:|world_|evt_|nation_\d|institution_\d|war_\d|project_\d/;

function stateNaming() {
  const state = createM6World({ seed: 'm6-localization-fixture' });
  return { state, naming: m6EventNamingFor(state) };
}

function fixtureEvent(type: string, payload: Record<string, unknown>): M6ArchiveEvent {
  return {
    eventFormatVersion: 6,
    id: `evt_${type}`,
    monthIndex: 1,
    sequence: 1,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'nation_monthly',
    commandExecutionId: 'cmd_localization',
    type,
    payload,
  } as unknown as M6ArchiveEvent;
}

function fixturePayloads(): Record<string, Record<string, unknown>> {
  const state = createM6World({ seed: 'm6-localization-fixture' });
  const controlled = state.politics.controlledCharacterId!;
  const nation = 'nation_000001';
  const settlement = 'shinobi-m3:settlement-s1';
  const institution = 'institution_000001';
  const knowledge = 'shinobi-m6:knowledge-05';
  const war = 'war_000001';
  const project = 'project_000001';
  const clan = 'shinobi-m3:clan-s1-s3';
  return {
    world_upgraded: {
      sourceWorldId: 'world_source0001',
      sourceEngineVersion: '0.7.0',
      sourceSchemaVersion: 7,
      sourceArchiveFloorSequence: 1,
      sourceLegacyEventsUnavailable: 0,
      sourceHistoryDigest: 'a'.repeat(64),
      targetEngineVersion: '0.8.0',
      targetSchemaVersion: 8,
      targetOrigin: 'new',
      targetContentVersion: 'shinobi-m6@1.0.0',
      targetContentHash: `sha256:${'b'.repeat(64)}`,
      migrationId: 'c'.repeat(64),
    },
    institution_founded: {
      institutionId: institution,
      blueprintId: 'shinobi-m6:blueprint-granary',
      settlementId: settlement,
      founderCharacterId: controlled,
      trigger: 'player',
      cost: { food: 10, materials: 0 },
    },
    institution_role_changed: {
      institutionId: institution,
      slotId: 'steward',
      previousHolderId: null,
      holderId: controlled,
      reason: 'assigned',
    },
    institution_status_changed: {
      institutionId: institution,
      from: 'active',
      to: 'declining',
      reason: 'upkeep_unpaid',
    },
    village_founded: {
      settlementId: 'shinobi-m6:settlement-v1',
      parentSettlementId: settlement,
      provinceId: 'shinobi-m3:province-p4',
      governorCharacterId: controlled,
      officeId: 'shinobi-m6:office-authority-v1',
      nationId: nation,
      migrants: 200,
      transferred: { currency: 12, food: 12 },
      trigger: 'player',
    },
    nation_formed: {
      nationId: nation,
      capitalSettlementId: settlement,
      rulingClanId: clan,
      memberSettlementIds: [settlement],
      reason: 'initial',
    },
    nation_dissolved: { nationId: nation, reason: 'annexed' },
    settlement_nation_changed: {
      settlementId: settlement,
      fromNationId: null,
      toNationId: nation,
      reason: 'founding',
    },
    nation_ruler_changed: {
      nationId: nation,
      previousRulerId: null,
      rulerId: controlled,
    },
    research_started: {
      projectId: project,
      institutionId: institution,
      knowledgeId: knowledge,
      scholarIds: [controlled],
      trigger: 'player',
    },
    research_cancelled: { projectId: project, reason: 'stalled' },
    knowledge_invented: {
      knowledgeId: knowledge,
      origin: 'research',
      inventorId: controlled,
      projectId: project,
      carrierIds: [controlled],
    },
    knowledge_transmitted: {
      knowledgeId: knowledge,
      learnerId: controlled,
      teacherId: null,
      via: 'academy',
    },
    knowledge_lost: { knowledgeId: knowledge, reason: 'carriers_dead' },
    war_declared: {
      warId: war,
      aggressorNationId: nation,
      defenderNationId: 'nation_000002',
      reason: 'player',
    },
    war_campaign_resolved: {
      warId: war,
      advantageNationId: nation,
      frontSettlementId: settlement,
      strengthA: 12,
      strengthD: 10,
      rollBP: 5000,
      casualtiesA: 3,
      casualtiesD: 30,
      scoreAfter: 1,
    },
    war_supply_shortage: { warId: war, nationId: nation, foodShort: true, materialsShort: false },
    war_ended: {
      warId: war,
      outcome: 'victory',
      winnerNationId: nation,
      transferredSettlementId: settlement,
      indemnityCurrency: 6,
      truceUntilMonthIndex: 25,
      cost: { foodA: 16, matsA: 4, foodD: 16, matsD: 4, casualtiesA: 3, casualtiesD: 30 },
    },
  };
}

describe('M6 Simplified Chinese localization', () => {
  it('defines a non-empty, unique key set and localizes every M6 key to Simplified Chinese', () => {
    expect(M6_UI_TEXT_KEYS.length).toBeGreaterThan(150);
    expect(new Set(M6_UI_TEXT_KEYS).size).toBe(M6_UI_TEXT_KEYS.length);
    for (const key of M6_UI_TEXT_KEYS) {
      expect(key).toMatch(/^(?:m6|nation\.m6|blueprint\.m6|knowledge\.m6|event\.m6|rejection\.m6|role\.m6|settlement\.m6)\./);
      const value = localizeM6Text(key);
      expect(value.length, key).toBeGreaterThan(0);
      if (!hasChinese(value)) {
        const withoutPlaceholders = value.replace(/\{[A-Za-z0-9_]+\}/g, '');
        expect(withoutPlaceholders, key).not.toMatch(/[A-Za-z]/);
      }
    }
  });

  it('gives every one of the 18 M6 event types its own zh-CN key and label', () => {
    expect(M6_EVENT_TYPES).toHaveLength(18);
    for (const type of M6_EVENT_TYPES) {
      const key = `event.m6.${type}` as M6UiTextKey;
      expect(Object.hasOwn(M6_UI_TEXT, key), key).toBe(true);
      const label = localizeM6EventType(type);
      expect(label, type).not.toBe(type);
      expect(hasChinese(label), type).toBe(true);
    }
  });

  it('gives every M6-only rejection code its own zh-CN key and label', () => {
    expect(M6_ONLY_REJECTION_CODES).toHaveLength(18);
    for (const code of M6_ONLY_REJECTION_CODES) {
      const key = `rejection.m6.${code}` as M6UiTextKey;
      expect(Object.hasOwn(M6_UI_TEXT, key), key).toBe(true);
      const label = localizeM6Rejection(code as M6RejectionCode);
      expect(label).toContain(`（${code}）`);
      expect(hasChinese(label)).toBe(true);
    }
    expect(localizeM6Rejection('STALE_REVISION')).toContain('STALE_REVISION');
    expect(hasChinese(localizeM6Rejection('STALE_REVISION'))).toBe(true);
  });

  it('localizes every blueprint, knowledge entry and numbered nation name', () => {
    const slugsByBlueprintId: Record<string, string> = {};
    for (const blueprintId of CIVICS_BLUEPRINT_IDS) {
      const prefix = 'shinobi-m6:blueprint-';
      expect(blueprintId.startsWith(prefix), blueprintId).toBe(true);
      const slug = blueprintId.slice(prefix.length);
      slugsByBlueprintId[blueprintId] = slug;
      const key = `blueprint.m6.${slug}` as M6UiTextKey;
      expect(Object.hasOwn(M6_UI_TEXT, key), key).toBe(true);
      const label = localizeM6BlueprintName(blueprintId);
      expect(hasChinese(label), blueprintId).toBe(true);
      expect(label).not.toContain('shinobi-m6:');
      expect(label, blueprintId).toBe(localizeM6Text(key));
      expect(label, blueprintId).not.toBe(localizeM6Text('m6.blueprint.unknown'));
    }
    expect(Object.keys(slugsByBlueprintId)).toEqual([...CIVICS_BLUEPRINT_IDS]);

    const knowledgeKeys: Record<string, string> = {
      'shinobi-m6:knowledge-01': 'knowledge.m6.crop-rotation',
      'shinobi-m6:knowledge-02': 'knowledge.m6.forged-tools',
      'shinobi-m6:knowledge-03': 'knowledge.m6.record-keeping',
      'shinobi-m6:knowledge-04': 'knowledge.m6.militia-drill',
      'shinobi-m6:knowledge-05': 'knowledge.m6.irrigation',
      'shinobi-m6:knowledge-06': 'knowledge.m6.smelting',
      'shinobi-m6:knowledge-07': 'knowledge.m6.supply-trains',
      'shinobi-m6:knowledge-08': 'knowledge.m6.fortification',
      'shinobi-m6:knowledge-09': 'knowledge.m6.census',
      'shinobi-m6:knowledge-10': 'knowledge.m6.law-codes',
      'shinobi-m6:knowledge-11': 'knowledge.m6.sealing-lore',
      'shinobi-m6:knowledge-12': 'knowledge.m6.forbidden-scroll',
    };
    expect(Object.keys(knowledgeKeys)).toEqual([...CIVICS_KNOWLEDGE_IDS]);
    for (const knowledgeId of CIVICS_KNOWLEDGE_IDS) {
      const key = knowledgeKeys[knowledgeId] as M6UiTextKey;
      expect(Object.hasOwn(M6_UI_TEXT, key), key).toBe(true);
      const label = localizeM6KnowledgeName(knowledgeId);
      expect(hasChinese(label), knowledgeId).toBe(true);
      expect(label).not.toContain('shinobi-m6:');
      expect(label).not.toMatch(/^[a-z-]+$/);
      expect(label, knowledgeId).toBe(localizeM6Text(key));
      expect(label, knowledgeId).not.toBe(localizeM6Text('m6.knowledge.unknown'));
    }
    for (let serial = 1; serial <= M6_MAX_NATIONS; serial += 1) {
      const key = `nation.m6.${serial}` as M6UiTextKey;
      expect(Object.hasOwn(M6_UI_TEXT, key), key).toBe(true);
      const label = localizeM6NationName(formatSequenceId('nation', serial));
      expect(label, `nation ${serial}`).toBe(localizeM6Text(key));
      expect(hasChinese(label)).toBe(true);
    }
    expect(localizeM6NationName('nation_000009')).toBe(localizeM6Text('m6.nation.numbered', { serial: 9 }));
    expect(localizeM6NationName('nation_000009')).not.toContain('nation_');
    expect(localizeM6BlueprintName('shinobi-m6:blueprint-unknown')).toBe(localizeM6Text('m6.blueprint.unknown'));
    expect(localizeM6BlueprintName('shinobi-m6:blueprint-unknown')).not.toContain('shinobi-m6:');
    expect(localizeM6KnowledgeName('shinobi-m6:knowledge-99')).toBe(localizeM6Text('m6.knowledge.unknown'));
    expect(localizeM6KnowledgeName('shinobi-m6:knowledge-99')).not.toContain('shinobi-m6:');
  });

  it('localizes settlements, role slots, sequence-labelled entities, clans and character templates without raw IDs', () => {
    expect(localizeM6SettlementId('shinobi-m3:settlement-s1')).toBe('第1聚落');
    expect(localizeM6SettlementId('shinobi-m6:settlement-v1')).toBe('第 1 新村');
    expect(localizeM6SettlementId('shinobi-m6:settlement-v4')).toBe('第 4 新村');
    expect(localizeM6SettlementId('shinobi-m6:settlement-v9')).not.toContain('shinobi-m6:');
    expect(localizeM6RoleSlot('steward')).toBe(localizeM6Text('role.m6.steward'));
    expect(localizeM6RoleSlot('unknown-slot')).not.toContain('unknown-slot');
    const roleSlots = ['steward', 'scholar-1', 'scholar-2', 'keeper', 'captain', 'speaker'] as const;
    for (const slot of roleSlots) {
      const key = `role.m6.${slot}` as M6UiTextKey;
      expect(Object.hasOwn(M6_UI_TEXT, key), key).toBe(true);
      const label = localizeM6RoleSlot(slot);
      expect(hasChinese(label), slot).toBe(true);
      expect(label, slot).toBe(localizeM6Text(key));
      expect(label, slot).not.toBe(localizeM6Text('m6.role.unknown'));
    }
    expect(localizeM6RoleSlot('unknown-slot')).toBe(localizeM6Text('m6.role.unknown'));
    expect(localizeM6InstitutionName('institution_000002')).toBe(localizeM6Text('m6.institution.numbered', { serial: 2 }));
    expect(localizeM6InstitutionName('garbage')).not.toContain('garbage');
    expect(localizeM6WarName('war_000003')).toBe(localizeM6Text('m6.war.numbered', { serial: 3 }));
    expect(localizeM6WarName('garbage')).not.toContain('garbage');
    expect(localizeM6ProjectName('project_000004')).toBe(localizeM6Text('m6.project.numbered', { serial: 4 }));
    expect(localizeM6ProjectName('garbage')).not.toContain('garbage');
    expect(localizeM6ClanId('shinobi-m3:clan-s1-s3')).toBe('第一忍者集团');
    expect(localizeM6ClanId('shinobi-unknown:clan-x')).not.toContain('shinobi-');
    expect(localizeM6CharacterTemplateName('shinobi-m5:character-01')).toBe('凌风');
    expect(localizeM6CharacterTemplateName('shinobi-m3:character-holder-s2')).toBe('第2席位持有者');
    expect(localizeM6CharacterTemplateName('shinobi-m1:character-sakura')).toBe('樱');
    expect(localizeM6CharacterTemplateName('shinobi-unknown:character')).not.toContain('shinobi-');
  });

  it('localizes every M6 worker error code and falls back to a Chinese message', () => {
    const error = describeM6Error({ code: 'NOT_FOUND', message: 'raw english detail' });
    expect(error).toContain('（NOT_FOUND）');
    expect(hasChinese(error)).toBe(true);
    expect(error).not.toContain('raw english detail');
    expect(describeM6Error(new Error('本地化错误'))).toBe('本地化错误');
    expect(describeM6Error({})).toBe(localizeM6Text('m6.error.generic'));
    expect(describeM6Error({ code: 'SOMETHING_NEW', message: 'x' })).not.toContain('x');
  });

  it('renders every M6 event type through m6EventLine with zh-CN copy and no raw identifiers', () => {
    const { naming } = stateNaming();
    const payloads = fixturePayloads();
    for (const type of M6_EVENT_TYPES) {
      const event = fixtureEvent(type, payloads[type]!);
      const label = m6EventTypeLabel(event);
      expect(hasChinese(label), type).toBe(true);
      const line = m6EventLine(event, naming);
      expect(line, type).toContain(label);
      expect(hasChinese(line), type).toBe(true);
      expect(line, type).not.toMatch(RAW_ID_PATTERN);
    }
  });

  it('keeps bridged M5 events localized through the M5 event label/detail helpers', () => {
    const { state, naming } = stateNaming();
    const bridged = state.events.find((event) => event.type === 'character_initialized');
    expect(bridged).toBeDefined();
    const line = m6EventLine(bridged!, naming);
    expect(hasChinese(line)).toBe(true);
    expect(line).not.toMatch(RAW_ID_PATTERN);
  });

  it('never leaks generated raw identifiers through event lines (fast-check property)', () => {
    const { naming } = stateNaming();
    const rawId = fc.string({ minLength: 1, maxLength: 10 }).map((suffix) => `shinobi-m6:x${suffix}`);
    fc.assert(fc.property(rawId, rawId, (nationId, settlementId) => {
      const payloads = fixturePayloads();
      const event = fixtureEvent('nation_formed', {
        ...payloads.nation_formed,
        nationId,
        capitalSettlementId: settlementId,
        memberSettlementIds: [settlementId],
      });
      const line = m6EventLine(event, naming);
      expect(line).not.toContain(nationId);
      expect(line).not.toContain(settlementId);
      expect(line).not.toContain('shinobi-m6:');
      expect(hasChinese(line)).toBe(true);
    }), { numRuns: 50 });
  });

  it('references only defined localization keys and keeps all M6 UI copy out of view code', () => {
    for (const url of M6_SOURCE_URLS) {
      const source = readSource(url);
      for (const key of referencedKeys(source)) {
        expect(M6_UI_TEXT[key as M6UiTextKey], `${url.pathname}: ${key}`).toBeDefined();
      }
    }
    for (const url of M6_SOURCE_ONLY_URLS) {
      expect(readSource(url), url.pathname).not.toMatch(/[\u3400-\u9fff]/);
    }
  });

  it('localizes the civilization actions controls, skill names, reasons and statuses in zh-CN', () => {
    const actionKeys = [
      'm6.actions.heading',
      'm6.actions.travelHeading',
      'm6.actions.trainingHeading',
      'm6.actions.worldHeading',
      'm6.travel.destinationLabel',
      'm6.travel.start',
      'm6.train.skillLabel',
      'm6.train.start',
      'm6.world.save',
      'm6.world.export',
      'm6.world.import',
      'm6.world.importFileLabel',
      'm6.world.exportOutputLabel',
      'm6.reason.actorBusy',
      'm6.reason.invalidDestination',
      'm6.reason.alreadyAtDestination',
      'm6.reason.invalidSkill',
      'm6.reason.noSkill',
      'm6.reason.noWorld',
      'm6.status.saved',
      'm6.status.exported',
      'm6.status.imported',
      'm6.status.importFailed',
      'm6.status.saveFailed',
      'm6.status.exportFailed',
    ] as const;
    for (const key of actionKeys) {
      expect(Object.hasOwn(M6_UI_TEXT, key), key).toBe(true);
      const value = localizeM6Text(key);
      expect(value.trim().length, key).toBeGreaterThan(0);
      expect(hasChinese(value), key).toBe(true);
    }
    for (const skillId of ['taijutsu', 'ninjutsu', 'genjutsu'] as const) {
      const key = `m6.train.skill.${skillId}` as M6UiTextKey;
      expect(Object.hasOwn(M6_UI_TEXT, key), key).toBe(true);
      const label = localizeM6Text(key);
      expect(hasChinese(label), key).toBe(true);
      expect(label, key).not.toMatch(/[a-z]/);
    }
  });

  it('interpolates placeholders and preserves unknown placeholder names', () => {
    expect(localizeM6Text('m6.nations.legitimacy', { value: 6000 })).toContain('6000');
    expect(localizeM6Text('m6.world.summary', { month: 3, revision: 7 })).toContain('第 3 月');
    expect(localizeM6Text('m6.world.summary', { month: 3 })).toContain('{revision}');
    expect(localizeM6Text('m6.events.line', { sequence: 5, month: 2, type: 'x' })).toContain('#5');
  });

  it('world state fixture used by event line tests is a real M6 world', () => {
    const { state } = stateNaming();
    expect(state.schemaVersion).toBe(8);
    expect(state.civics.nations.length).toBe(2);
    expect(state.civics.knowledge.length).toBe(12);
    expect((state as M6WorldState).civics.knowledge.filter((entry) => entry.status === 'known')).toHaveLength(4);
  });
});
