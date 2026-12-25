import { describe, expect, it } from 'vitest';
import { createContent } from '../../src/engine/registry';
import { problems } from '../../src/engine/invariants';
import { createWorld } from '../../src/engine/worldgen';
import { addIssues } from '../../src/mods/additions';
import { buildContent, finishMod, fitManifest, type ModError } from '../../src/mods/load';
import type { Definition, Mod } from '../../src/mods/schema';
import { ownThings } from '../../src/mods/things';
import { fitting, withMods } from '../../src/ui/lore';
import { readTales } from '../../src/ui/pages/tale-draft';
import { conditionText } from '../../src/ui/pages/rule-text';
import { draft } from './helpers';

type Of<T> = Extract<Definition, { type: T }>;
const beast: Definition = { type: 'creature', id: 'eel', name: '雾鳗', desc: '脊背有一条船长。', provinces: ['p2'], might: 5000 };
const pact: Of<'pact'> = { type: 'pact', id: 'reed', name: '苇下约', desc: '每月往水里放一只草船。', patron: 'creature', with: 'x-eel', resource: 'materials', tithe: 1, term: 12, power: 200, gives: { food: 2 } };
const path: Of<'path'> = { type: 'path', id: 'tide', name: '听潮', desc: '闭着眼走，脚总落在没有水的地方。', asks: [{ pact: 'o-reed' }, { skill: { skill: 'genjutsu', xp: 600 } }], grants: { power: 400, calm: 40 }, prime: 60 };
const made = (...definitions: Definition[]): Mod => finishMod(draft('mod-fog', { definitions }));
const code = (work: () => unknown): string => { try { work(); return 'ok'; } catch (error) { return (error as ModError).code; } };
const at = (item: Definition): string[] => addIssues(item as never, ownThings([beast, pact, path])).map((issue) => issue.at);
const life = (more: object): Definition => ({
  type: 'life', id: 'e1', title: '水边', body: '水退了。', kind: 'stage', from: 216, to: 600, every: 24, cast: null,
  options: [{ id: 'a', label: '下水', past: '{me}下了水。', effects: { stress: -10 }, lean: {} }, { id: 'b', label: '等着', past: '{me}没有下水。', effects: { stress: 10 }, lean: {} }], ...more,
} as unknown as Definition);
const moment = (more: object): Definition => { const { from: _from, to: _to, every: _every, ...rest } = life({}) as Of<'life'>; return { ...rest, kind: 'moment', from: 84, to: 1200, every: 12, ...more } as unknown as Definition; };

describe('模组添加契约与觉醒之路', () => {
  it('彼此指名的编号换成世界里的，最低版本自动补上，每个世界都有', () => {
    const mod = made(beast, pact, path);
    expect(mod.manifest).toMatchObject({ permissions: ['add-things'], engine: { min: '1.12.0' } });
    const { content } = buildContent([mod]);
    expect(content.pacts.at(-1)).toMatchObject({ id: 'o-mod-fog:reed', with: 'x-mod-fog:eel' });
    expect(content.paths.at(-1)).toMatchObject({ id: 'w-mod-fog:tide', asks: [{ pact: 'o-mod-fog:reed' }, { skill: { skill: 'genjutsu', xp: 600 } }] });
    const { world } = createWorld(content, { seed: 'mod', start: 24, scenario: null })!;
    expect(world.vows).toContain('o-mod-fog:reed');
    expect(world.paths).toContain('w-mod-fog:tide');
    expect(problems(world, content)).toEqual([]);
  });

  it('写错的地方会被指出', () => {
    expect(at(pact)).toEqual([]);
    expect(at(path)).toEqual([]);
    expect(at({ ...pact, with: 'x-none' })).toEqual(['with']);
    expect(at({ ...pact, with: 'u1' })).toEqual(['with']);
    expect(at({ ...pact, gives: { materials: 1 } })).toEqual(['gives']);
    expect(at({ ...pact, power: 600, gives: { food: 4 } })).toEqual(['gives']);
    expect(at({ ...pact, power: 0, gives: null })).toEqual(['power']);
    expect(at({ ...path, asks: [{ skill: { skill: 'genjutsu', xp: 600 } }] })).toEqual(['asks']);
    expect(at({ ...path, asks: [{ pact: 'o-none' }] })).toEqual(['asks.0']);
    expect(at({ ...path, asks: [{ holds: 'warding' }, { holds: 'insight' }] })).toEqual(['asks']);
    expect(at({ ...path, grants: { power: 900 }, prime: 120 })).toEqual(['grants']);
    expect(at({ ...path, grants: {} })).toEqual(['grants']);
    expect(code(() => made(path))).toBe('MOD_ADDITION_INVALID');
  });

  it('条件、时机与风物志可以指名；旧写法不抬高版本', () => {
    const min = (item: Definition): string => fitManifest(draft('mod-fog', { definitions: [item] })).engine.min;
    expect(min(life({ when: { has_pact: { pact: 'beast_bond' } } }))).toBe('1.12.0');
    expect(min(moment({ on: 'pact_made' }))).toBe('1.12.0');
    expect(min(moment({ on: 'awakened' }))).toBe('1.0.0');
    expect(min(moment({ on: 'awakened', of: 'spirit' }))).toBe('1.12.0');
    const lore: Definition = { type: 'lore', id: 'tide', about: 'paths:w-tide', title: '听潮', group: '秘境', parts: [{ text: '水退之后。' }, { text: '走过的人说。', known: { path: 'w-tide' } }, { text: '草船。', known: { pact: 'o-reed' } }] };
    const mod = made(beast, pact, path, lore, life({ when: { all: [{ has_pact: { pact: 'o-reed' } }, { has_path: { path: 'w-tide' } }] } }), { ...moment({ on: 'awakened', of: 'w-tide' }), id: 'e2' } as Definition);
    const { content } = buildContent([mod]);
    expect(content.life.map((item) => [item.when, item.of])).toEqual([[{ all: [{ has_pact: { pact: 'o-mod-fog:reed' } }, { has_path: { path: 'w-mod-fog:tide' } }] }, undefined], [undefined, 'w-mod-fog:tide']]);
    const [entry] = withMods([], [mod]);
    expect(entry).toMatchObject({ about: 'paths:w-mod-fog:tide', parts: [{}, { known: { path: 'w-mod-fog:tide' } }, { known: { pact: 'o-mod-fog:reed' } }] });
    const { world } = createWorld(content, { seed: 'mod', start: 0, scenario: null })!;
    expect(fitting(world, content, [entry])).toEqual([entry]);
    const plain = createContent();
    expect(fitting(createWorld(plain, { seed: 'mod', start: 0, scenario: null })!.world, plain, [entry])).toEqual([]);
    expect(code(() => made(life({ when: { has_path: { path: 'w-none' } } })))).toBe('MOD_LIFE_INVALID');
  });

  it('编辑器能收一组，规则能复述', () => {
    const { items, issues } = readTales('pact', JSON.stringify([pact, path, beast]));
    expect(issues).toEqual([]);
    expect(items).toHaveLength(3);
    expect(conditionText({ all: [{ has_pact: { pact: 'o-reed' } }, { has_path: { path: 'spirit' } }] }, ownThings([pact]))).toMatch(/^（立有苇下约，并且因.+觉醒）$/u);
  });
});
