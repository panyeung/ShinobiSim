import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { M5_REJECTION_CODES } from '../../src/simulation/core/m5Commands';
import type { M5ArchiveEvent } from '../../src/simulation/core/m5Types';
import type { InjuryArea } from '../../src/simulation/health/health';
import { M5_WORKER_ERROR_CODES } from '../../src/workers/m5Protocol';
import { m5ContractLine, m5ContractOptionLabel, m5DescribeEvent, m5EventLine, m5EventTypeLabel, type M5ContractView } from '../../src/app/m5App';
import {
  M5_UI_TEXT,
  M5_UI_TEXT_KEYS,
  describeM5Error,
  localizeBloodlineId,
  localizeCharacterLabel,
  localizeClanId,
  localizeContentKey,
  localizeEventType,
  localizeInjury,
  localizeInjuryArea,
  localizeM5Text,
  localizeOfficeId,
  localizeProfessionId,
  localizeProvinceId,
  localizeRejection,
  localizeResourceId,
  localizeSettlementId,
  localizeSkillId,
  localizeTechniqueId,
  localizeUiText,
  type M5UiTextKey,
} from '../../src/app/localization';

const M5_SOURCE_URLS = [
  new URL('../../src/app/m5App.ts', import.meta.url),
  new URL('../../src/app/m5View.ts', import.meta.url),
  new URL('../../src/app/main.ts', import.meta.url),
];

function readSource(url: URL): string {
  return readFileSync(url, 'utf8');
}

function referencedKeys(source: string): string[] {
  return [...source.matchAll(/'m5\.[A-Za-z0-9_.]+'/g)].map((match) => match[0].slice(1, -1));
}

const INJURY_AREAS: readonly InjuryArea[] = ['head', 'torso', 'arm', 'leg'];

const injuryNaming = {
  characterName: (characterId: string | null | undefined): string =>
    characterId === null || characterId === undefined ? '无' : '甲',
  clanName: (): string => '青岚一族',
};

function injuryArchiveEvent(area: string, characterId: string): M5ArchiveEvent {
  return {
    eventFormatVersion: 5,
    id: 'injury-event',
    monthIndex: 2,
    sequence: 1,
    participants: [{ kind: 'character', id: characterId }],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'player_action',
    commandExecutionId: null,
    type: 'combat_injury_applied',
    payload: { characterId, area },
  } as unknown as M5ArchiveEvent;
}

describe('M5 Simplified Chinese localization', () => {
  it('defines a non-empty, unique key set and localizes every M5 key to Simplified Chinese', () => {
    expect(M5_UI_TEXT_KEYS.length).toBeGreaterThan(100);
    expect(new Set(M5_UI_TEXT_KEYS).size).toBe(M5_UI_TEXT_KEYS.length);
    for (const key of M5_UI_TEXT_KEYS) {
      expect(key.startsWith('m5.')).toBe(true);
      const value = localizeM5Text(key);
      expect(value.length).toBeGreaterThan(0);
      if (!/[\u3400-\u9fff]/.test(value)) {
        const withoutPlaceholders = value.replace(/\{[A-Za-z0-9_]+\}/g, '');
        expect(withoutPlaceholders, key).not.toMatch(/[A-Za-z]/);
      }
    }
  });

  it('keeps only identifiers and approved shortcut names in Latin text inside M5 copy', () => {
    const allowed = new Set([
      'M2', 'M3', 'M4', 'M5', 'ID', 'JSON', 'Ctrl', 'Cmd', 'Shift',
    ]);
    for (const key of M5_UI_TEXT_KEYS) {
      const value = localizeM5Text(key).replace(/\{[A-Za-z0-9_]+\}/g, '');
      const tokens = value.match(/[A-Za-z][A-Za-z0-9_]*/g) ?? [];
      for (const token of tokens) expect(allowed.has(token), `${key}: ${token}`).toBe(true);
    }
  });

  it('localizes every M5 rejection code and event type without leaking raw identifiers as copy', () => {
    for (const code of M5_REJECTION_CODES) {
      const label = localizeRejection(code);
      expect(label).toContain(`（${code}）`);
      expect(label).toMatch(/[\u3400-\u9fff]/);
    }
    expect(localizeRejection('SANDBOX_SETTING_UNCHANGED')).toBe('沙盒设置未变化（SANDBOX_SETTING_UNCHANGED）');
    expect(localizeRejection('SANDBOX_SETTING_OUT_OF_RANGE')).toBe('沙盒设置超出允许范围（SANDBOX_SETTING_OUT_OF_RANGE）');
    expect(localizeRejection('NO_ROUTE')).toBe('没有可用的路线（NO_ROUTE）');
    expect(localizeRejection('ALREADY_AT_DESTINATION')).toBe('已经位于目的地（ALREADY_AT_DESTINATION）');

    expect(localizeEventType('clan_leader_changed')).toBe('家族首领变更');
    expect(localizeEventType('conflict_avoided')).toBe('避免冲突');
    expect(localizeEventType('sandbox_settings_changed')).toBe('沙盒设置变更');
    expect(localizeEventType('training_started')).toBe('训练开始');
    expect(localizeEventType('free_travel_started')).toBe('自由旅行开始');
  });

  it('localizes every M5 content id, skill, and content key with Chinese labels', () => {
    expect(localizeClanId('shinobi-m3:clan-s1-s3')).toBe('第一忍者集团');
    expect(localizeClanId('shinobi-m5:clan-1')).toBe('青岚一族');
    expect(localizeClanId('shinobi-m5:clan-2')).toBe('赤羽一族');
    expect(localizeBloodlineId('shinobi-m5:bloodline-1')).toBe('烈焰血脉');
    expect(localizeTechniqueId('shinobi-m5:technique-15')).toBe('终势爆裂');
    expect(localizeProfessionId('shinobi-m5:profession-4')).toBe('学者');
    expect(localizeProvinceId('shinobi-m1:location-hidden-leaf')).toBe('隐叶村');
    expect(localizeProvinceId('shinobi-m3:province-p4')).toBe('第4省');
    expect(localizeSkillId('ninjutsu')).toBe('忍术');
    expect(localizeSkillId('taijutsu')).toBe('体术');
    expect(localizeSkillId('genjutsu')).toBe('幻术');
    expect(localizeSkillId('custom-skill')).toBe('custom-skill');
    expect(localizeContentKey('character.holder.s1')).toBe('第1席位持有者');
    expect(localizeContentKey('character.m5.01')).toBe('凌风');
    expect(localizeContentKey('clan.m5.1')).toBe('青岚一族');
    expect(localizeContentKey('bloodline.m5.3')).toBe('疾风血脉');
    expect(localizeContentKey('technique.m5.01')).toBe('崩拳');
    expect(localizeContentKey('profession.m5.2')).toBe('教师');
  });

  it('interpolates M5 placeholders and preserves unknown placeholder names', () => {
    expect(localizeM5Text('m5.status.saved', { revision: 7 })).toBe('已保存修订版 7。');
    expect(localizeM5Text('m5.reason.sandboxRange', { min: 1_000, max: 10_000 }))
      .toBe('请输入 1000 至 10000 之间的整数。');
    expect(localizeM5Text('m5.status.imported', { revision: 7 }))
      .toBe('已导入世界，修订版 7。');
    expect(localizeM5Text('m5.status.imported', { worldId: 'world_abc' }))
      .toBe('已导入世界，修订版 {revision}。');
  });

  it('localizes every M5 worker error code and falls back to a Chinese message', () => {
    for (const code of M5_WORKER_ERROR_CODES) {
      const text = describeM5Error({ code, message: 'raw english detail' });
      expect(text).toContain(`（${code}）`);
      expect(text).toMatch(/[\u3400-\u9fff]/);
      expect(text).not.toContain('raw english detail');
    }
    expect(describeM5Error(new Error('本地化错误'))).toBe('本地化错误');
    expect(describeM5Error({})).toBe('操作失败');
  });

  it('references only defined localization keys and keeps all M5 UI copy out of view code', () => {
    for (const url of M5_SOURCE_URLS) {
      const source = readSource(url);
      for (const key of referencedKeys(source)) {
        expect(M5_UI_TEXT[key as M5UiTextKey], `${url.pathname}: ${key}`).toBeDefined();
      }
    }
    for (const url of M5_SOURCE_URLS.slice(0, 2)) {
      expect(readSource(url)).not.toMatch(/[\u3400-\u9fff]/);
    }
  });

  it('covers M5 copy for both standard and non-standard sandbox settings', () => {
    expect(localizeM5Text('m5.sandbox.standard')).toContain('10,000');
    expect(localizeM5Text('m5.sandbox.standardTag')).toContain('标准');
    expect(localizeM5Text('m5.sandbox.nonStandardTag')).toContain('非标准');
    expect(localizeM5Text('m5.sandbox.nonStandardReason')).toContain('标准规则未被改写');
    expect(localizeM5Text('m5.entry.professionLabel')).toBe('初始职业');
    expect(localizeM5Text('m5.entry.professionDefault')).toBe('无（默认）');
    expect(localizeM5Text('m5.advance.pauseControlledDied')).toBe('受控角色死亡');
    expect(localizeM5Text('m5.clan.leadershipLine', { month: 3, clan: '第一忍者集团', previous: '甲', leader: '乙', reason: '继任' }))
      .toBe('第 3 月 · 第一忍者集团：甲 → 乙（继任）');
    expect(Object.keys(M5_UI_TEXT).every((key) => M5_UI_TEXT[key as M5UiTextKey].length > 0)).toBe(true);
  });

  it('renders a fresh M5 world marker as a creation label and true migrations with migration wording, without raw world ids', () => {
    const naming = {
      characterName: (characterId: string | null | undefined): string =>
        characterId === null || characterId === undefined ? '无' : '甲',
      clanName: (): string => '青岚一族',
    };
    const worldEvent = (payload: Record<string, unknown>): M5ArchiveEvent => ({
      eventFormatVersion: 5,
      id: 'fixture-world-marker',
      monthIndex: 0,
      sequence: 1,
      participants: [],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'migration',
      commandExecutionId: null,
      type: 'world_upgraded',
      payload,
    } as unknown as M5ArchiveEvent);

    const fresh = worldEvent({ sourceWorldId: 'world_abcdef123456', targetOrigin: 'new' });
    expect(m5DescribeEvent(fresh, naming)).toBe('');
    expect(m5EventTypeLabel(fresh)).toBe('世界创建');
    const freshLine = m5EventLine(fresh, naming);
    expect(freshLine).toContain('世界创建');
    expect(freshLine).not.toContain('世界升级');
    expect(freshLine).not.toContain('迁移');
    expect(freshLine).not.toContain('world_');

    for (const payload of [
      { sourceWorldId: 'world_abcdef123456', targetOrigin: 'migrated:abc' },
      { sourceWorldId: 'world_abcdef123456' },
    ]) {
      const migrated = worldEvent(payload);
      expect(m5EventTypeLabel(migrated)).toBe('世界升级');
      expect(m5DescribeEvent(migrated, naming)).toBe('来源世界已迁移');
      const migratedLine = m5EventLine(migrated, naming);
      expect(migratedLine).toContain('世界升级');
      expect(migratedLine).toContain('迁移');
      expect(migratedLine).not.toContain('world_abcdef123456');
    }
  });

  it('never shows raw technical identifiers in user-visible M5 copy', () => {
    const forbidden = /(?:contract_|cmd_|world_|lifespanScaleBp|set_sandbox_settings|返回 M2)/;
    for (const key of M5_UI_TEXT_KEYS) {
      const copy = localizeM5Text(key);
      expect(forbidden.test(copy), `${key}: ${copy}`).toBe(false);
    }
    const contract: M5ContractView = {
      contractId: 'contract_2910191adfec',
      status: 'open',
      objective: { kind: 'reach_province', targetProvinceId: 'shinobi-m1:location-river-crossing' },
      deadlineMonthIndex: 12,
      rewardResourceId: 'shinobi-m3:resource-currency',
      rewardQuantity: 1,
    };
    const displayed = [
      localizeM5Text('m5.sandbox.current', { value: 2_500 }),
      localizeM5Text('m5.sandbox.nonStandardReason'),
      m5ContractLine(contract),
      m5ContractOptionLabel(contract),
      localizeM5Text('m5.events.detailContract'),
      localizeM5Text('m5.status.contractAccepted', { objective: '前往 河畔渡口' }),
      localizeM5Text('m5.advance.pauseLine', { reason: '受控角色死亡', completed: 1, total: 12 }),
      localizeM5Text('m5.events.detailMigration'),
      localizeM5Text('m5.world.originMigrated'),
      localizeM5Text('m5.world.storedEntry', { revision: 3 }),
      localizeM5Text('m5.character.goalReachProvince', { province: '隐叶村' }),
      localizeM5Text('m5.world.back'),
      localizeM5Text('m5.world.worldIdValue'),
      localizeM5Text('m5.status.imported', { worldId: 'world_abcdef123456', revision: 2 }),
      localizeM5Text('m5.status.worldOpened', { worldId: 'world_abcdef123456', revision: 2 }),
    ];
    for (const copy of displayed) {
      expect(forbidden.test(copy), copy).toBe(false);
    }
    expect(localizeM5Text('m5.world.back')).toBe('返回主菜单');
    const naming = {
      characterName: (): string => '甲',
      clanName: (): string => '青岚一族',
    };
    const contractEvent = {
      eventFormatVersion: 5,
      id: 'fixture-contract-event',
      monthIndex: 1,
      sequence: 1,
      participants: [],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'player_action',
      commandExecutionId: null,
      type: 'contract_created',
      payload: { contractId: 'contract_2910191adfec' },
    } as unknown as M5ArchiveEvent;
    expect(m5EventLine(contractEvent, naming)).not.toContain('contract_');
  });

  it('localizes combat injury areas and event details without leaking raw English enum tokens', () => {
    const naming = {
      characterName: (characterId: string | null | undefined): string =>
        characterId === null || characterId === undefined ? '无' : '甲',
      clanName: (): string => '青岚一族',
    };
    const fixture = (type: string, payload: Record<string, unknown>, sequence = 1): M5ArchiveEvent => ({
      eventFormatVersion: 5,
      id: `fixture-${sequence}`,
      monthIndex: 2,
      sequence,
      participants: [{ kind: 'character', id: 'character-a' }],
      causalRefs: [],
      visibility: 'objective',
      budgetClass: 'player_action',
      commandExecutionId: null,
      type,
      payload,
    } as unknown as M5ArchiveEvent);

    const areaLabels: Readonly<Record<string, string>> = {
      head: '头部', torso: '躯干', arm: '手臂', leg: '腿部',
    };
    for (const [area, label] of Object.entries(areaLabels)) {
      expect(localizeInjuryArea(area)).toBe(label);
      const event = fixture('combat_injury_applied', { characterId: 'character-a', area }, 1);
      const detail = m5DescribeEvent(event, naming);
      expect(detail).toBe(`甲 受伤（${label}）`);
      expect(detail).not.toMatch(/\b(head|torso|arm|leg)\b/);
      const line = m5EventLine(event, naming);
      expect(line).toContain('战斗受伤');
      expect(line).not.toMatch(/\b(head|torso|arm|leg)\b/);
    }

    const branches: ReadonlyArray<readonly [string, Record<string, unknown>]> = [
      ['character_died', { characterId: 'character-a', cause: 'combat' }],
      ['clan_leader_changed', { clanId: 'clan-a', previousLeaderId: 'character-a', leaderId: 'character-b', reason: 'succession' }],
      ['sandbox_settings_changed', { actingCharacterId: 'character-a', before: { lifespanScaleBp: 10000 }, after: { lifespanScaleBp: 9000 } }],
      ['training_started', { characterId: 'character-a', skillId: 'taijutsu' }],
      ['free_travel_started', { characterId: 'character-a', destinationProvinceId: 'shinobi-m1:location-hidden-leaf' }],
      ['conflict_avoided', { actingCharacterId: 'character-a', opponentCharacterId: 'character-b', provinceId: 'shinobi-m1:location-hidden-leaf' }],
      ['contract_created', { contractId: 'contract-1' }],
      ['controlled_character_changed', { previousCharacterId: 'character-a', nextCharacterId: 'character-b' }],
      ['combat_encounter_resolved', { outcome: 'objective_succeeded' }],
      ['relationship_changed', { fromId: 'character-a', toId: 'character-b' }],
      ['travel_edge_arrived', { characterId: 'character-a', toLocationId: 'shinobi-m1:location-hidden-leaf' }],
      ['character_born', { characterId: 'character-a' }],
      ['world_upgraded', { sourceWorldId: 'source-world-1' }],
    ];
    const forbiddenTokens = [
      'head', 'torso', 'arm', 'leg', 'age', 'combat', 'succession', 'vacancy',
      'objective_succeeded', 'objective_failed', 'stalemate', 'train', 'travel',
      'sparring', 'hostile', 'completed', 'failed', 'cancelled', 'created', 'accepted',
    ];
    for (const [type, payload] of branches) {
      const line = m5EventLine(fixture(type, payload, 2), naming);
      expect(line, type).toMatch(/[\u3400-\u9fff]/);
      for (const token of forbiddenTokens) {
        expect(line, `${type}: ${token}`).not.toMatch(new RegExp(`(?<![A-Za-z0-9_])${token}(?![A-Za-z0-9_])`));
      }
    }
  });

  it('property: localizes every generated injury area and injury event without raw enum tokens', () => {
    const generatedCounts = new Map<InjuryArea, number>(INJURY_AREAS.map((area) => [area, 0]));
    fc.assert(fc.property(
      fc.constantFrom(...INJURY_AREAS),
      fc.integer({ min: 1, max: 3 }),
      fc.integer({ min: 1, max: 8 }),
      fc.string({ minLength: 1, maxLength: 16 }),
      (area, level, remainingMonths, characterId) => {
        const label = localizeInjuryArea(area);
        expect(label.length).toBeGreaterThan(0);
        expect(label).toMatch(/[\u3400-\u9fff]/);
        expect(label).not.toContain(area);

        const summary = localizeInjury(area, level, remainingMonths);
        expect(summary).toContain(label);
        expect(summary).toContain(String(level));
        expect(summary).toContain(String(remainingMonths));

        const detail = m5DescribeEvent(injuryArchiveEvent(area, characterId), injuryNaming);
        expect(detail).toContain(label);
        expect(detail).not.toContain(area);
        expect(detail).not.toMatch(/\b(head|torso|arm|leg)\b/);

        generatedCounts.set(area, (generatedCounts.get(area) ?? 0) + 1);
      },
    ), { seed: 20261216, numRuns: 200 });
    for (const area of INJURY_AREAS) {
      expect(generatedCounts.get(area)).toBeGreaterThan(0);
    }
  });

  it('property: falls back to the Chinese unknown area label for arbitrary non-union area strings', () => {
    let samples = 0;
    fc.assert(fc.property(
      fc.string().filter((value) => !(INJURY_AREAS as readonly string[]).includes(value)),
      fc.string({ minLength: 1, maxLength: 16 }),
      fc.integer({ min: 1, max: 3 }),
      fc.integer({ min: 1, max: 8 }),
      (unknownArea, characterId, level, remainingMonths) => {
        expect(localizeInjuryArea(unknownArea)).toBe('未知部位');

        const summary = localizeInjury(unknownArea as InjuryArea, level, remainingMonths);
        expect(summary).toContain('未知部位');
        expect(summary).toContain(String(level));
        expect(summary).toContain(String(remainingMonths));

        const detail = m5DescribeEvent(injuryArchiveEvent(unknownArea, characterId), injuryNaming);
        expect(detail).toContain('未知部位');
        expect(detail).not.toMatch(/\b(head|torso|arm|leg)\b/);

        samples += 1;
      },
    ), { seed: 20261216, numRuns: 200 });
    expect(samples).toBe(200);
  });

  const PROTOTYPE_KEYS = [
    'constructor',
    '__proto__',
    'toString',
    'toLocaleString',
    'valueOf',
    'hasOwnProperty',
    'isPrototypeOf',
    'propertyIsEnumerable',
    '__defineGetter__',
    '__defineSetter__',
    '__lookupGetter__',
    '__lookupSetter__',
  ] as const;

  const idFallbackLookups: ReadonlyArray<readonly [string, (key: string) => string]> = [
    ['localizeResourceId', localizeResourceId],
    ['localizeSettlementId', localizeSettlementId],
    ['localizeOfficeId', localizeOfficeId],
    ['localizeClanId', localizeClanId],
    ['localizeBloodlineId', localizeBloodlineId],
    ['localizeTechniqueId', localizeTechniqueId],
    ['localizeProfessionId', localizeProfessionId],
    ['localizeContentKey', localizeContentKey],
    ['localizeSkillId', localizeSkillId],
    ['localizeEventType', localizeEventType],
  ];

  it('property: never resolves inherited Object.prototype keys through string-keyed label tables', () => {
    fc.assert(fc.property(
      fc.constantFrom(...PROTOTYPE_KEYS),
      fc.string({ maxLength: 16 }),
      (key, characterId) => {
        for (const [name, localize] of idFallbackLookups) {
          const value = localize(key);
          expect(typeof value, `${name}(${key})`).toBe('string');
          expect(value, `${name}(${key})`).toBe(key);
        }
        expect(localizeProvinceId(key)).toBe('未知省份');
        expect(localizeCharacterLabel(characterId, key)).toBe(`角色 · ${characterId.slice(-6)}`);
        expect(localizeInjuryArea(key)).toBe('未知部位');
        expect(localizeInjury(key as InjuryArea, 1, 2)).toBe('未知部位 1级（剩余2个月）');
        expect(localizeUiText(key)).toBe(key);
        expect(localizeM5Text(key as M5UiTextKey)).toBe(key);
        expect(localizeRejection(key as Parameters<typeof localizeRejection>[0]))
          .toBe(`${key}（${key}）`);
        expect(describeM5Error({ code: key })).toBe('操作失败');
      },
    ), { seed: 20261216, numRuns: 100 });
  });

  it('property: arbitrary generated lookup keys always return strings instead of coerced prototype values', () => {
    fc.assert(fc.property(
      fc.oneof(fc.constantFrom(...PROTOTYPE_KEYS), fc.string({ maxLength: 32 })),
      (key) => {
        for (const [name, localize] of idFallbackLookups) {
          expect(typeof localize(key), `${name}(${key})`).toBe('string');
        }
        expect(typeof localizeProvinceId(key)).toBe('string');
        expect(typeof localizeCharacterLabel(key, key)).toBe('string');
        expect(typeof localizeInjuryArea(key)).toBe('string');
        expect(typeof localizeInjury(key as InjuryArea, 1, 2)).toBe('string');
        expect(typeof localizeUiText(key)).toBe('string');
        expect(typeof localizeM5Text(key as M5UiTextKey)).toBe('string');
        expect(typeof localizeRejection(key as Parameters<typeof localizeRejection>[0])).toBe('string');
        expect(typeof describeM5Error({ code: key })).toBe('string');
      },
    ), { seed: 20261216, numRuns: 300 });
  });
});
