import { describe, expect, it } from 'vitest';
import { advanceMonth } from '../../src/engine/advance';
import { createWorld } from '../../src/engine/worldgen';
import { borrowable } from '../../src/mods/borrow';
import { buildContent, checkMod, finishMod, fitManifest, ModError, parseMod, withNeeds } from '../../src/mods/load';
import type { Definition, Mod } from '../../src/mods/schema';
import { join, ownThings } from '../../src/mods/things';
import { withMods } from '../../src/ui/lore';
import { readTales } from '../../src/ui/pages/tale-draft';
import { draft } from './helpers';

const eel = { type: 'creature', id: 'eel', name: '雾鳗', desc: '雾里游着一条很长的影子。', provinces: ['p2'], might: 5000 };
const cave = { type: 'site', id: 'cave', name: '试窟', desc: '洞口挂着一层水。', provinces: ['p2'], ward: 3000, held: { name: '试碗', desc: '碗里总有半碗水。', capability: 'warding' }, relic: null, realm: { name: '试界', desc: '四面都是水声。', relic: null } };
const isle = { type: 'place', id: 'isle', name: '雾屿', desc: '四面是水的一座小岛。', terrain: '海岛', roads: [{ to: 'p2', months: 1 }], town: null };
const need = (id: string, min = '1.0.0') => ({ id, min, below: '2.0.0' });
const fog = finishMod(draft('mod-fog', { definitions: [eel, cave, isle] as unknown as Definition[] }));

const pact = { type: 'pact', id: 'reed', name: '喂鳗约', desc: '每月往雾里倒一桶小鱼。', patron: 'creature', with: 'x-mod-fog:eel', resource: 'food', tithe: 2, term: 18, power: 200, gives: null };
const path = { type: 'path', id: 'wade', name: '涉雾', desc: '走进雾里，鞋底是干的。', asks: [{ artifact: 'a-mod-fog:cave-held' }], grants: { power: 200 }, prime: 60 };
const errand = { type: 'errand', id: 'net', title: '收网', task: '去{place}把网收回来', why: ['网下了三天，没有人敢去收。'], where: 'p-mod-fog:isle', skill: null, need: 0, odds: 8000, months: 1, reward: 2, when: { creature: 'x-mod-fog:eel' }, done: { text: '{me}收回了网。', effects: {} }, failed: { text: '{me}空着手回来。', effects: {} } };
const lore = { type: 'lore', id: 'eel', about: 'creatures:x-mod-fog:eel', title: '雾鳗', group: '秘境', parts: [{ text: '听说过。' }, { text: '见过。', known: { creature: { id: 'x-mod-fog:eel', how: 'met' } } }] };
const scenes = { type: 'lines', id: 'scenes', for: 'scenes', entries: [{ when: { creature: 'x-mod-fog:eel' }, lines: ['雾里有东西翻了个身。'] }] };
const rule = { type: 'rule', id: 'cold', title: '雾冷', body: '', trigger: { kind: 'monthly', every: 1, offset: 0 }, subject: 'each_living', when: { near_creature: { creature: 'x-mod-fog:eel' } }, chanceBP: 10000, cooldown: 0, maxFirings: 5, effects: [{ adjust_energy: { amount: -1 } }], choices: null };
const pier = (definitions: object[], dependencies = [need('mod-fog')]): Mod => finishMod(draft('mod-pier', { definitions: definitions as Definition[], manifest: { dependencies } }));
const codeOf = (work: () => unknown): string => {
  try {
    work();
    return '';
  } catch (error) {
    if (!(error instanceof ModError)) throw error;
    return `${error.code} ${error.message}`;
  }
};

describe('指名依赖的模组里的东西', () => {
  it('写进依赖就能指名，组合后原样留在世界里', () => {
    const mod = pier([pact, path, lore, scenes, rule]);
    expect(mod.manifest.engine.min).toBe('1.12.0');
    const { content } = buildContent([mod, fog]);
    expect(content.pacts.find((item) => item.id === 'o-mod-pier:reed')?.with).toBe('x-mod-fog:eel');
    expect(content.paths.find((item) => item.id === 'w-mod-pier:wade')?.asks).toEqual([{ artifact: 'a-mod-fog:cave-held' }]);
    expect(withMods([], [fog, mod])[0].about).toBe('creatures:x-mod-fog:eel');
    const { world } = createWorld(content, { seed: 'pier', start: 0, scenario: null })!;
    expect(world.vows).toContain('o-mod-pier:reed');
    expect(world.paths).toContain('w-mod-pier:wade');
    // 鳗在的那一省，规则真的触发。
    for (let i = 0; i < 6; i += 1) advanceMonth(world, content);
    expect(world.ruleStates.some((item) => item.rule === 'mod-pier:cold')).toBe(true);
  });

  it('没有写进依赖，或给自己的东西写了模组名，都说明怎么改', () => {
    expect(codeOf(() => pier([pact], []))).toContain('要先把 mod-fog 写进依赖');
    expect(codeOf(() => pier([eel, { ...pact, with: 'x-mod-pier:eel' }]))).toContain('写成「x-eel」');
  });

  it('依赖里没有那样东西时，单看文件看不出来，组合时说明', () => {
    const mod = pier([{ ...pact, with: 'x-mod-fog:crab' }]);
    expect(codeOf(() => buildContent([mod, fog]))).toMatch(/^MOD_INVALID_REFERENCE .*x-mod-fog:crab.*mod-fog 里没有/u);
    // 种类不对的，单看文件就看得出来。
    expect(codeOf(() => pier([{ ...pact, with: 'u-mod-fog:cave' }]))).toContain('MOD_ADDITION_INVALID');
    // 正文里提到的不算。
    expect(codeOf(() => pier([{ ...rule, when: null, body: '说的是 x-mod-none:crab 的事。' }]))).toBe('');
  });

  it('依赖在手边时查得更细，粘贴时也认得', () => {
    const wrong = { ...scenes, entries: [{ when: { creature: 'x-mod-fog:eel', province: 'p1' }, lines: ['雾里有东西翻了个身。'] }] };
    const mod = pier([wrong]);
    const lent = borrowable(mod.manifest, [fog]);
    expect(lent.creatures[0]).toMatchObject({ id: 'x-mod-fog:eel', name: '雾鳗' });
    const { contentHash: _hash, ...plain } = mod;
    expect(codeOf(() => checkMod({ ...plain, manifest: fitManifest(plain) }, join(lent, ownThings(plain.definitions))))).toContain('不会在 p1');
    const { type: _type, ...bare } = pact;
    expect(readTales('pact', JSON.stringify(bare), [], lent).issues).toEqual([]);
    expect(readTales('pact', JSON.stringify(bare)).issues.join()).toContain('x-mod-fog:eel');
  });

  it('依赖的依赖一起带上，几版里挑合用的', () => {
    const older = finishMod(draft('mod-fog', { definitions: [isle] as unknown as Definition[], manifest: { version: '1.5.0' } }));
    const later = finishMod(draft('mod-fog', { definitions: [isle] as unknown as Definition[], manifest: { version: '2.0.0' } }));
    const mod = pier([rule]);
    const top = finishMod(draft('mod-top', { definitions: [{ ...rule, when: null }] as Definition[], manifest: { dependencies: [need('mod-pier')] } }));
    expect(withNeeds(top, [older, fog, later, mod]).map((item) => `${item.manifest.id} ${item.manifest.version}`)).toEqual(['mod-top 1.0.0', 'mod-pier 1.0.0', 'mod-fog 1.0.0']);
    expect(codeOf(() => buildContent(withNeeds(top, [fog, mod])))).toBe('');
  });

  it('差事可以在依赖的模组新添的省里办，去不了那里的异兽查得出来', () => {
    const lent = borrowable(pier([rule]).manifest, [fog]);
    const plain = { ...errand, when: { season: 'winter' } };
    expect(readTales('errand', JSON.stringify(plain), [], lent).issues).toEqual([]);
    expect(buildContent([pier([plain]), fog]).content.errands[0].where).toBe('p-mod-fog:isle');
    expect(readTales('errand', JSON.stringify(errand), [], lent).issues.join()).toContain('雾鳗从不去办事的那个省');
  });
});

describe('坏模组的说明是中文', () => {
  const text = JSON.stringify(fog);
  const said = (source: string): string => codeOf(() => parseMod(source));
  it('说出第几项、哪个字段、错在哪里', () => {
    const swap = (change: (mod: { manifest: Record<string, unknown>; definitions: Record<string, unknown>[] }) => void): string => { const copy = JSON.parse(text); change(copy); return said(JSON.stringify(copy)); };
    expect(swap((mod) => { mod.definitions[1].ward = 'x'; })).toBe('MOD_INVALID_SCHEMA 格式不对。第 2 项 的 ward：应当是数字');
    expect(swap((mod) => { mod.definitions[0].type = 'song'; })).toContain('第 1 项 的 type：没有「song」这一种');
    expect(swap((mod) => { mod.definitions[0].colour = 'x'; })).toContain('第 1 项：没有这样的字段：colour');
    expect(swap((mod) => { delete mod.manifest.title; })).toContain('manifest.title：没有写');
    expect(swap((mod) => { mod.definitions = [{ ...rule, effects: [{ adjust_luck: { amount: 1 } }] }]; })).toContain('没有这种效果：adjust_luck');
    expect(swap((mod) => { mod.definitions = [{ ...eel, provinces: ['q9'] }]; })).toContain('第 1 项 的 provinces.0：写法不对');
    expect(said('null')).toContain('应当是一组字段');
  });
  it('不是 JSON 的也说清楚', () => {
    for (const source of [text.slice(0, -5), '{\n"a": 1,\n"b" 2}', '你好', '']) expect(said(source)).toMatch(/^MOD_INVALID_JSON 不是有效的 JSON[\p{Script=Han}，0-9 ]*$/u);
    expect(said('{\n"a": 1,\n"b" 2}')).toContain('第 3 行');
  });
});
