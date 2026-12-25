import { describe, expect, it } from 'vitest';
import { ADDITIONS, creatureId } from '../../src/engine/additions';
import { createContent } from '../../src/engine/registry';
import { createWorld } from '../../src/engine/worldgen';
import { buildContent, finishMod, ModError } from '../../src/mods/load';
import type { Definition } from '../../src/mods/schema';
import { NATIVE, ownThings, scopeOf } from '../../src/mods/things';
import { errandOffers } from '../../src/engine/systems/errands';
import { Sim } from '../../src/engine/sim';
import { ruleText } from '../../src/ui/pages/rule-text';
import * as lines from '../../src/ui/lines';
import { fitting, withMods, type LoreDef } from '../../src/ui/lore';
import { readTales } from '../../src/ui/pages/tale-draft';
import { draft } from './helpers';

const beast = { type: 'creature', id: 'beast', name: '试兽', desc: '背上长着一丛芦苇。', provinces: ['p2'], might: 5000 };
const cave = { type: 'site', id: 'cave', name: '试窟', desc: '洞口挂着一层水。', provinces: ['p2'], ward: 3000, held: { name: '试碗', desc: '碗里总有半碗水。', capability: 'warding' }, relic: null, realm: { name: '试界', desc: '里面只有回声。', relic: null } };
const page = { type: 'lore', id: 'beast', about: 'creatures:x-beast', title: '试兽', group: '秘境', parts: [{ text: '听说过。' }, { text: '见过。', known: { any: [{ creature: { id: 'x-beast', how: 'met' } }, { artifact: 'a-cave-held' }] } }] };
const scenes = { type: 'lines', id: 'scenes', for: 'scenes', entries: [{ when: { creature: 'x-beast' }, lines: ['芦苇丛自己走过了河。'] }, { when: { ruin: 'u-cave', province: 'p2' }, lines: ['洞口的水往上流。'] }] };
const made = (...definitions: object[]) => finishMod(draft('mod-lake', { definitions: definitions as Definition[] }));
const codeOf = (...definitions: object[]): string | null => {
  try {
    made(...definitions);
    return null;
  } catch (error) {
    if (!(error instanceof ModError)) throw error;
    return error.code;
  }
};

describe('指名新添的东西', () => {
  it('模组的风物志与短句可以指名自己添加的，指别的不收', () => {
    expect(codeOf(beast, cave, page, scenes)).toBeNull();
    expect(codeOf(cave, page)).toBe('MOD_LORE_INVALID');
    expect(codeOf(cave, scenes)).toBe('MOD_LINES_INVALID');
    // 异兽不会去的省。
    expect(codeOf(beast, { ...scenes, entries: [{ when: { creature: 'x-beast', province: 'p1' }, lines: ['芦苇丛自己走过了河。'] }] })).toBe('MOD_LINES_INVALID');
  });

  it('用到时换成世界里的编号', () => {
    const mod = made(beast, cave, page, scenes);
    expect(scopeOf(mod)('creatures', 'x-beast')).toBe('x-mod-lake:beast');
    expect(scopeOf(mod)('creatures', 'x1')).toBe('x1');
    const [entry] = withMods([], [mod]);
    expect(entry.about).toBe('creatures:x-mod-lake:beast');
    expect(entry.parts[1].known).toEqual({ any: [{ creature: { id: 'x-mod-lake:beast', how: 'met' } }, { artifact: 'a-mod-lake:cave-held' }] });
    expect(lines.withMods('scenes', [], [mod]).map((item) => item.when)).toEqual([{ creature: 'x-mod-lake:beast' }, { ruin: 'u-mod-lake:cave', province: 'p2' }]);
    // 编号与世界里的确实对得上。
    const { content } = buildContent([mod]);
    const { world } = createWorld(content, { seed: 'lake', start: 0, scenario: null })!;
    expect(world.creatures.some((item) => item.id === 'x-mod-lake:beast')).toBe(true);
    expect(fitting(world, content, [entry])[0]).toBe(entry);
  });

  it('规则、人生事件、故事、剧本与差事的条件也换成世界里的编号', () => {
    const near = { near_creature: { creature: 'x-beast' } };
    const choice = { lean: {}, effects: {} };
    const life = { type: 'life', id: 'meet', title: '芦苇', body: '芦苇丛动了。', kind: 'moment', on: 'creature_driven', of: 'x-beast', from: 0, to: 9999, every: null, cast: null, when: { all: [{ not: { ruin_status: { ruin: 'u-cave', status: 'collapsed' } } }, { near_creature: { creature: 'x1' } }] }, options: [{ id: 'a', label: '看', past: '{me}看了。', ...choice }, { id: 'b', label: '走', past: '{me}走了。', ...choice }] };
    const rule = { type: 'rule', id: 'reed', title: '芦苇', body: '', trigger: { kind: 'monthly', every: 1, offset: 0 }, subject: 'each_living', when: near, chanceBP: 10000, cooldown: 0, maxFirings: 5, effects: [{ adjust_energy: { amount: 1 } }], choices: null };
    const goal = { type: 'scenario', id: 'lake', title: '湖', intro: '湖边。', seed: null, start: 0, clan: null, objectives: [{ id: 'one', label: '立约', when: { pact_with: { creature: 'x-beast' } } }] };
    const errand = { type: 'errand', id: 'watch', title: '守夜', task: '守着渡口过一夜', why: ['芦苇丛又近了。'], where: 'home', skill: null, need: 0, odds: 8000, months: 1, reward: 2, when: { creature: 'x-beast' }, done: { text: '{me}守到了天亮。', effects: {} }, failed: { text: '{me}睡着了。', effects: {} } };
    const mod = made(beast, cave, life, rule, goal, errand);
    expect(mod.manifest.engine.min).toBe('1.8.0');
    const { content } = buildContent([mod]);
    expect(content.life[0]).toMatchObject({ of: 'x-mod-lake:beast', when: { all: [{ not: { ruin_status: { ruin: 'u-mod-lake:cave' } } }, { near_creature: { creature: 'x1' } }] } });
    expect(content.modRules[0].when).toEqual({ near_creature: { creature: 'x-mod-lake:beast' } });
    expect(content.scenarios[0].objectives[0].when).toEqual({ pact_with: { creature: 'x-mod-lake:beast' } });
    expect(content.errands[0].when).toEqual({ creature: 'x-mod-lake:beast' });
    expect(ruleText(mod.definitions.find((item) => item.type === 'rule')!, ownThings(mod.definitions))).toContain('试兽就在同一省');
    // 差事只在它所在的省发布。
    const { world } = createWorld(content, { seed: 'lake', start: 0, scenario: null })!;
    const sim = new Sim(world, content);
    const lair = world.creatures.find((item) => item.id === 'x-mod-lake:beast')!;
    const posts = (): string[] => world.settlements.filter((item) => errandOffers(sim, item).some(({ goal: { errand: id } }) => id === 'mod-lake:watch')).map((item) => item.province);
    expect(posts().length).toBeGreaterThan(0);
    expect(new Set(posts())).toEqual(new Set([lair.province]));
    lair.alive = false;
    expect(posts()).toEqual([]);
    // 没有添加它就不能指名；没有用到新写法的，最低引擎照旧。
    for (const item of [life, rule, goal, errand]) expect(codeOf(item), item.type).not.toBeNull();
    expect(made(beast).manifest.engine.min).toBe('1.7.0');
    expect(codeOf(beast, { ...errand, where: 'p1', task: '去{place}守一夜' })).toBe('MOD_ERRAND_INVALID');
  });

  it('这个世界没有的东西，篇目不列，等不到的段落略去', () => {
    const content = createContent();
    const { world } = createWorld(content, { seed: 'plain', start: 0, scenario: null })!;
    const about = (id: string): LoreDef => ({ id: 'one', about: `creatures:${id}`, title: '一', group: '秘境', parts: [{ text: '甲。' }] });
    expect(fitting(world, content, [about('x-none'), about('x1')]).map((item) => item.about)).toEqual(['creatures:x1']);
    const parts = [{ text: '甲。' }, { text: '乙。', known: { realm: 'e-none' } }, { text: '丙。', known: { any: [{ realm: 'e-none' }, { realm: 'e1' }] } }, { text: '丁。', known: { all: [{ realm: 'e-none' }, { realm: 'e1' }] } }];
    expect(fitting(world, content, [{ ...about('x1'), parts }])[0].parts).toEqual([{ text: '甲。' }, { text: '丙。', known: { realm: 'e1' } }]);
    // 自带的文物都等得到。
    const relics = NATIVE.artifacts.filter((item) => !item.id.includes('-')).map((item) => ({ text: item.name, known: { artifact: item.id } }));
    expect(fitting(world, content, [{ ...about('x1'), parts: relics }])[0].parts).toHaveLength(8);
  });

  it('编辑器粘贴时认得模组里已有的', () => {
    const { type: _, ...plain } = page;
    expect(readTales('lore', JSON.stringify(plain), [beast, cave] as Definition[]).issues).toEqual([]);
    expect(readTales('lore', JSON.stringify(plain)).issues.length).toBeGreaterThan(0);
  });

  it('内置新添的都能指名', () => {
    for (const item of ADDITIONS.creatures) expect(NATIVE.creatures.some((other) => other.id === creatureId(item.id))).toBe(true);
    expect(ownThings([])).toEqual({ techniques: [], creatures: [], ruins: [], realms: [], artifacts: [], blueprints: [], knowledge: [] });
  });
});
