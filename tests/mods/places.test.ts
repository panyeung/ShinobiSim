import { describe, expect, it } from 'vitest';
import { ADDITIONS } from '../../src/engine/additions';
import { ENGINE_VERSION } from '../../src/engine/types';
import { problems } from '../../src/engine/invariants';
import { createWorld } from '../../src/engine/worldgen';
import { addIssues } from '../../src/mods/additions';
import { ERRANDS } from '../../src/engine/errand';
import { buildContent, finishMod, fitManifest, type ModError } from '../../src/mods/load';
import type { Definition, Mod } from '../../src/mods/schema';
import { ownThings } from '../../src/mods/things';
import { withMods as withLines } from '../../src/ui/lines';
import { fitting, withMods, type LoreDef } from '../../src/ui/lore';
import { placed } from '../../src/ui/map-layout';
import { readTales, placeTales } from '../../src/ui/pages/tale-draft';
import { draft } from './helpers';

type Of<T> = Extract<Definition, { type: T }>;
const place: Of<'place'> = {
  type: 'place', id: 'isle', name: '雾洲', desc: '江心一片沙地。', terrain: '沙洲', roads: [{ to: 'p2', months: 1 }],
  town: { name: '雾洲渡', nation: 'own', clan: 'c-fog', food: 30, materials: 10, foodMade: 9, foodUsed: 7, materialsMade: 3, materialsUsed: 3 },
};
const clan: Of<'clan'> = {
  type: 'clan', id: 'fog', name: '雾岛氏', desc: '撑船为生的一家。', home: 's-isle', bloodline: { name: '雾息', desc: '会在水下闭气。', skill: 'genjutsu' },
  art: { name: '沉篙', desc: '竹篙没进水里。', skill: 'taijutsu', minXp: 300, energy: 50, hit: 100, power: 30, distances: [1], area: 'leg' },
};
const made = (...definitions: Definition[]): Mod => finishMod(draft('mod-fog', { definitions }));
const code = (work: () => unknown): string => { try { work(); return 'ok'; } catch (error) { return (error as ModError).code; } };
const at = (item: Definition, own: Definition[] = [place, clan]): string[] => addIssues(item as never, ownThings(own)).map((issue) => issue.at);

describe('模组添加地方与家族', () => {
  it('彼此指名的编号换成世界里的，权限与最低版本自动补上', () => {
    const mod = made(place, clan);
    expect(mod.manifest).toMatchObject({ permissions: ['add-things'], engine: { min: '1.11.0' } });
    expect(ENGINE_VERSION).toBe('1.11.0');
    const { content } = buildContent([mod]);
    expect(content.settlements.at(-1)).toMatchObject({ id: 's-mod-fog:isle', clan: 'c-mod-fog:fog', nation: 'n-mod-fog:isle' });
    expect(content.clans.at(-1)).toMatchObject({ id: 'c-mod-fog:fog', home: 's-mod-fog:isle', surname: '雾岛', technique: 't-mod-fog:fog.art' });
    const { world } = createWorld(content, { seed: 'mod', start: 0, scenario: null })!;
    expect(world.provinces).toContain('p-mod-fog:isle');
    expect(problems(world, content)).toEqual([]);
  });

  it('写错的地方会被指出', () => {
    expect(at(place)).toEqual([]);
    expect(at(clan)).toEqual([]);
    expect(at(place, [place])).toEqual(['town.clan']);
    expect(at(place, [place, { ...clan, home: 's1' }])).toEqual(['town.clan']);
    expect(at({ ...place, town: { ...place.town!, clan: 'c1' } })).toEqual(['town.nation']);
    expect(at({ ...place, town: { ...place.town!, foodMade: 16, foodUsed: 4 } })).toEqual(['town']);
    expect(at({ ...place, roads: [{ to: 'p2', months: 1 }, { to: 'p2', months: 2 }] })).toEqual(['roads']);
    expect(at({ ...clan, name: '雾岛家' })).toEqual(['name']);
    expect(at({ ...clan, name: '风见氏' })).toEqual(['name']);
    expect(at({ ...clan, home: 's-none' })).toEqual(['home']);
    expect(at({ ...clan, id: 'other' }, [place, clan])).toEqual(['home']);
    expect(at({ ...clan, art: { ...clan.art, power: 80 } })).toEqual(['art.power', 'art.energy']);
    expect(code(() => made(place))).toBe('MOD_ADDITION_INVALID');
  });

  it('条件、差事、短句、异兽与剧本可以指名新添的；指名自带的不抬高版本', () => {
    const life = (when: object): Definition => ({
      type: 'life', id: 'e1', title: '渡口', body: '船来了。', kind: 'stage', from: 216, to: 600, every: 24, cast: null, when,
      options: [{ id: 'a', label: '上船', past: '{me}上了船。', effects: { stress: -10 }, lean: {} }, { id: 'b', label: '等着', past: '{me}没有上船。', effects: { stress: 10 }, lean: {} }],
    } as unknown as Definition);
    const min = (item: Definition): string => fitManifest(draft('mod-fog', { definitions: [item] })).engine.min;
    expect(min(life({ in_province: { province: 'p1' } }))).toBe('1.0.0');
    expect(min(life({ in_clan: { clan: 'c-fog' } }))).toBe('1.11.0');
    const beast: Definition = { type: 'creature', id: 'eel', name: '雾鳗', desc: '脊背有一条船长。', provinces: ['p-isle'], might: 5000 };
    const { type: _type, ...sample } = { type: 'errand', ...ERRANDS[0] };
    const errand = { ...sample, type: 'errand', id: 'ferry', where: 'p-isle', task: '去{place}送一封信', when: { province: 'p2' } } as unknown as Definition;
    const lines: Definition = { type: 'lines', id: 'l1', for: 'talk', entries: [{ when: { province: 'p-isle' }, lines: ['这里的雾天天有。'] }] };
    const scenario: Definition = { type: 'scenario', id: 's', title: '雾中', intro: '船来了。', seed: null, start: 0, clan: 'c-fog', objectives: [{ id: 'g', label: '回家', when: { in_province: { province: 'p-isle' } } }] };
    const mod = made(place, clan, beast, errand, lines, scenario, life({ all: [{ in_clan: { clan: 'c-fog' } }, { has_bloodline: { bloodline: 'l-fog' } }, { province_stock: { province: 'p-isle', resource: 'food', op: 'gte', value: 1 } }] }));
    const { content } = buildContent([mod]);
    const text = JSON.stringify([content.life, content.scenarios, content.errands, content.additions.creatures]);
    expect(text).not.toMatch(/"[pcl]-(?:isle|fog)"/u);
    expect(text.match(/p-mod-fog:isle/gu)).toHaveLength(4);
    expect(withLines('talk', [], [mod])[0].when).toEqual({ province: 'p-mod-fog:isle' });
    const { world } = createWorld(content, { seed: 'mod', start: 0, scenario: 'mod-fog:s' })!;
    expect(world.people[world.player.id!].clan).toBe('c-mod-fog:fog');
    expect(code(() => made(life({ in_province: { province: 'p-none' } })))).toBe('MOD_LIFE_INVALID');
    expect(code(() => made({ ...beast, provinces: ['p-none'] }))).toBe('MOD_ADDITION_INVALID');
  });

  it('风物志可以写新添的省与家族，没有它们的世界里不列', () => {
    const lore: Definition = { type: 'lore', id: 'isle', about: 'provinces:p-isle', title: '雾洲', group: '地理', parts: [{ text: '四面是水。' }, { text: '住久了才知道。', known: { lived: { province: 'p-isle', months: 6 } } }, { text: '撑船的人说的。', known: { clan: { id: 'c-fog', met: 2 } } }] };
    const mod = made(place, clan, lore);
    const [entry] = withMods([], [mod]);
    expect(entry.about).toBe('provinces:p-mod-fog:isle');
    expect(entry.parts[1].known).toEqual({ lived: { province: 'p-mod-fog:isle', months: 6 } });
    expect(entry.parts[2].known).toEqual({ clan: { id: 'c-mod-fog:fog', met: 2 } });
    const { content } = buildContent([mod]);
    const { world } = createWorld(content, { seed: 'mod', start: 0, scenario: null })!;
    expect(fitting(world, content, [entry])).toHaveLength(1);
    const absent = ADDITIONS.places.find((item) => !world.provinces.includes(`p-${item.id}`));
    const other: LoreDef = { id: 'o', about: null, title: '别处', group: '地理', parts: [{ text: '一。' }, { text: '二。', known: { visited: `p-${absent?.id ?? 'none'}` } }] };
    expect(fitting(world, content, [other, { ...other, about: 'clans:c-none' }]).map((item) => item.parts.length)).toEqual([1]);
  });

  it('编辑器里写明 type 的一组可以一起收进来', () => {
    const { type: _place, ...bare } = place;
    const { items, issues } = readTales('place', JSON.stringify([bare, clan]));
    expect(issues).toEqual([]);
    expect(items.map((item) => item.type)).toEqual(['place', 'clan']);
    expect(placeTales([], items, null)).toHaveLength(2);
    expect(readTales('place', JSON.stringify(bare)).issues.join()).toContain('c-fog');
  });

  it('地图替新添的省找到位置：画得下，不压住别的省，每次一样', () => {
    const { content } = buildContent([made(place, clan)]);
    const spots = placed(content.provinces, content.routes);
    expect(spots.slice(0, 8)).toEqual(content.provinces.slice(0, 8));
    for (const [index, a] of spots.entries()) {
      expect(a.x >= 90 && a.x <= 750 && a.y >= 75 && a.y <= 410).toBe(true);
      for (const b of spots.slice(index + 1)) expect(Math.hypot(a.x - b.x, a.y - b.y)).toBeGreaterThan(75);
    }
    expect(placed(content.provinces, content.routes)).toEqual(spots);
  });
});
