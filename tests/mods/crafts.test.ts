import { describe, expect, it } from 'vitest';
import { ADDITIONS, expand } from '../../src/engine/additions';
import { BASE, type Gives } from '../../src/engine/content';
import { problems } from '../../src/engine/invariants';
import { createWorld } from '../../src/engine/worldgen';
import { addIssues, foodFloor, pointsFloor, upkeepFloor, WORTH_CAP, worthOf } from '../../src/mods/additions';
import { buildContent } from '../../src/mods/build';
import { finishMod } from '../../src/mods/load';
import type { Definition, ModDraft } from '../../src/mods/schema';
import { ownThings } from '../../src/mods/things';
import { fitting, withMods } from '../../src/ui/lore';
import { conditionText } from '../../src/ui/pages/rule-text';
import { readTales } from '../../src/ui/pages/tale-draft';
import { givesText } from '../../src/ui/text';

const house: Extract<Definition, { type: 'institution' }> = { type: 'institution', id: 'dye', name: '试坊', desc: '晾布的竹架高过屋顶。', posts: ['染头'], career: 'artisan', food: 10, materials: 2, upkeep: 1, needs: 'k-knot', gives: { materials: 1 } };
const knot: Extract<Definition, { type: 'knowledge' }> = { type: 'knowledge', id: 'knot', name: '试学', desc: '绳上打几个结。', needs: ['k03'], points: 40, materials: 1, helps: { at: 'b-dye', gives: { calm: 10 } } };
const page = { type: 'lore', id: 'about-dye', about: 'blueprints:b-dye', title: '试坊', group: '行当', parts: [{ text: '沟里的水一天换三种颜色。' }, { text: '染头的手洗不干净。', known: { knowledge: 'k-knot' } }] } as const;
const rule = (when: object) => ({ type: 'rule', id: 'r', title: '水', body: '', trigger: { kind: 'monthly', every: 1, offset: 0 }, subject: 'controlled', when, chanceBP: 100, cooldown: 0, maxFirings: 9, effects: [{ request_pause: {} }], choices: null });
const draft = (...definitions: object[]): ModDraft => ({
  format: 'shinobi-mod', formatVersion: 1, definitions: structuredClone(definitions) as unknown as Definition[],
  manifest: { id: 'mod-dye', version: '1.0.0', title: '试包', summary: '', author: '某人', license: 'CC-BY-4.0', kind: 'addon', engine: { min: '1.3.0', below: '2.0.0' }, dependencies: [], conflicts: [], loadAfter: [], permissions: [] },
});
const at = (item: Parameters<typeof addIssues>[0]): string[] => addIssues(item, ownThings([house, knot])).map((issue) => issue.at);

describe('模组添加制度与学问', () => {
  it('彼此指名的编号换成世界里的，新世界里一定都有', () => {
    const mod = finishMod(draft(house, knot, page));
    const { content } = buildContent([mod]);
    expect(content.get('blueprints', 'b-mod-dye:dye')).toMatchObject({ slots: ['染头'], needs: 'k-mod-dye:knot', gives: { materials: 1 } });
    expect(content.get('knowledge', 'k-mod-dye:knot')).toMatchObject({ needs: ['k03'], initial: false, helps: { at: 'b-mod-dye:dye' } });
    const { world } = createWorld(content, { seed: 'dye', start: 0, scenario: null })!;
    expect(world.blueprints).toContain('b-mod-dye:dye');
    expect(world.knowledge.map((item) => item.id)).toContain('k-mod-dye:knot');
    expect(problems(world, content)).toEqual([]);
    const [entry] = fitting(world, content, withMods([], [mod]));
    expect(entry).toMatchObject({ about: 'blueprints:b-mod-dye:dye', parts: [{}, { known: { knowledge: 'k-mod-dye:knot' } }] });
    world.blueprints.pop();
    expect(fitting(world, content, withMods([], [mod]))).toEqual([]);
  });
  it('权限与引擎版本自己填好；只指名自带学问的旧写法不受影响', () => {
    const need = (...items: object[]) => finishMod(draft(...items)).manifest;
    expect(need(house, knot)).toMatchObject({ permissions: ['add-things'], engine: { min: '1.10.0' } });
    expect(need(rule({ knowledge_known: { knowledge: 'k05' } })).engine.min).toBe('1.3.0');
    expect(need(rule({ near_institution: { institution: 'academy' } })).engine.min).toBe('1.10.0');
    expect(need(rule({ near_creature: { creature: 'x1' } })).engine.min).toBe('1.8.0');
    expect(() => need(rule({ knowledge_known: { knowledge: 'k99' } }))).toThrow('k99');
  });
  it('条件里的编号也换，读得出名字', () => {
    const { content } = buildContent([finishMod(draft(house, knot, rule({ all: [{ near_institution: { institution: 'b-dye' } }, { knowledge_known: { knowledge: 'k-knot' } }] })))]);
    expect(content.modRules[0].when).toEqual({ all: [{ near_institution: { institution: 'b-mod-dye:dye' } }, { knowledge_known: { knowledge: 'k-mod-dye:knot' } }] });
    expect(conditionText({ near_institution: { institution: 'b-dye' } }, ownThings([house]))).toContain('试坊');
  });
});

describe('分寸', () => {
  it('好处太多、太省、指错、绕圈都会指出', () => {
    expect(at(house)).toEqual([]);
    expect(at(knot)).toEqual([]);
    expect(at({ ...house, gives: { materials: 3, food: 4 } })).toEqual(expect.arrayContaining(['gives', 'upkeep', 'food']));
    expect(at({ ...house, gives: {} })).toEqual(['gives']);
    expect(at({ ...house, gives: { food: 1, calm: 10, vigor: 10 } })).toContain('gives');
    expect(at({ ...house, needs: 'k-none' })).toEqual(['needs']);
    expect(at({ ...knot, points: 24 })).toEqual(['points']);
    expect(at({ ...knot, helps: { at: 'b-none', gives: { calm: 10 } } })).toEqual(['helps.at']);
    const loop = [{ ...knot, id: 'one', name: '甲', needs: ['k-two'] }, { ...knot, id: 'two', name: '乙', needs: ['k-one'] }];
    expect(addIssues(loop[0], ownThings([house, ...loop])).map((issue) => issue.at)).toEqual(['needs']);
  });
  it('自带的与内置的都守同样的分寸', () => {
    const gives: [string, Gives][] = [['granary', { food: 3 }], ['workshop', { materials: 2 }], ['garrison', { guard: 5 }], ['council', { order: 100 }]];
    for (const [id, gift] of gives) {
      const def = BASE.blueprints.find((item) => item.id === id)!;
      expect(worthOf(gift), id).toBeLessThanOrEqual(WORTH_CAP.institutions);
      expect(def.upkeep, id).toBeGreaterThanOrEqual(upkeepFloor(gift));
      expect(def.food, id).toBeGreaterThanOrEqual(foodFloor(gift));
    }
    for (const [id, gift] of [['k05', { food: 2 }], ['k06', { materials: 2 }], ['k08', { guard: 5 }], ['k09', { order: 25 }]] as [string, Gives][]) expect(BASE.knowledge.find((item) => item.id === id)!.points, id).toBeGreaterThanOrEqual(pointsFloor(gift));
    for (const item of [...ADDITIONS.institutions, ...ADDITIONS.knowledge]) expect(addIssues(item, expand(ADDITIONS)), item.id).toEqual([]);
  });
  it('编辑器一次粘贴的一组可以彼此指名', () => {
    const plain = ({ type: _, ...rest }: { type: string }): object => rest;
    const loop = [plain({ ...knot, helps: null } as never), plain({ ...knot, id: 'next', name: '后学', needs: ['k-knot'], helps: null } as never)];
    expect(readTales('knowledge', JSON.stringify(loop)).issues).toEqual([]);
    expect(readTales('institution', JSON.stringify(plain(house))).issues.join()).toContain('k-knot');
    expect(readTales('institution', JSON.stringify(plain(house)), [{ ...knot, helps: null }] as unknown as Definition[]).issues).toEqual([]);
  });
  it('好处写得出中文', () => {
    expect(givesText({ food: 1, teach: { skill: 'craft', xp: 4 } })).toBe('每月多产粮食 1，同省的人每月多长工艺经验 4，只教到入门');
  });
});
