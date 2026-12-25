import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { BASE } from '../../src/engine/content';
import { createContent } from '../../src/engine/registry';
import { createWorld } from '../../src/engine/worldgen';
import { runMonth } from '../../src/engine/month';
import { Sim } from '../../src/engine/sim';
import { execute } from '../../src/engine/commands';
import { problems, totalCoins } from '../../src/engine/invariants';
import { buildContent, ModError, parseMod } from '../../src/mods/load';
import type { LifeDraft } from '../../src/mods/schema';
import { draft, pack, rule, text } from './helpers';

type Option = LifeDraft['options'][number];
const option = (id: string, extra: Partial<Option> = {}): Option => ({ id, label: id, past: '{me}选了。', lean: {}, effects: {}, ...extra });
const life = (extra: Partial<LifeDraft> = {}): LifeDraft => ({ type: 'life', id: 'e1', title: '河灯', body: '河上漂来一盏灯。', kind: 'stage', from: 84, to: 9999, every: 12, cast: null, options: [option('a'), option('b')], ...extra });
const made = (...definitions: LifeDraft[]) => pack(draft('mod-lamp', { definitions, manifest: { permissions: ['change-life'] } }));
const codeOf = (...definitions: LifeDraft[]): string | null => {
  try {
    parseMod(text(made(...definitions)));
    return null;
  } catch (error) {
    if (!(error instanceof ModError)) throw error;
    return error.code;
  }
};
const echo = (extra: Partial<NonNullable<Option['echo']>> = {}): NonNullable<Option['echo']> => ({ after: 1, spread: 0, text: '{me}又看见了灯。', effects: {}, ...extra });

describe('模组的人生事件', () => {
  it('写得对的事件可以通过，且必须声明权限', () => {
    expect(codeOf(life())).toBeNull();
    expect(codeOf(life({ cast: 'friend', body: '{other}来了。', options: [option('a', { effects: { theirs: { trust: 500 } } }), option('b')] }))).toBeNull();
    expect(() => parseMod(text(pack(draft('mod-lamp', { definitions: [life()] }))))).toThrow(/change-life/);
  });

  it('文档里的例子可以直接使用', () => {
    const example = /```json\n(\{\n {2}"type": "life"[\s\S]*?)```/.exec(readFileSync('MODDING.md', 'utf8'))![1];
    expect(codeOf(JSON.parse(example) as LifeDraft)).toBeNull();
  });

  it('文字、牵涉的人、后续和出路有误时拒绝', () => {
    const bad = (extra: Partial<LifeDraft>): string | null => codeOf(life(extra));
    expect(bad({ body: '{other}来了。' })).toBe('MOD_LIFE_INVALID');
    expect(bad({ body: '{me' })).toBe('MOD_LIFE_INVALID');
    expect(bad({ from: 600, to: 300 })).toBe('MOD_LIFE_INVALID');
    expect(bad({ options: [option('a'), option('a')] })).toBe('MOD_LIFE_INVALID');
    expect(bad({ options: [option('a', { effects: { care: 100 } }), option('b')] })).toBe('MOD_LIFE_INVALID');
    expect(bad({ options: [option('a', { effects: { energy: 100 } }), option('b', { effects: { coins: { with: 'town', pay: 1 } } })] })).toBe('MOD_LIFE_INVALID');
    expect(bad({ options: [option('a', { echo: echo({ next: 'none', text: '' }) }), option('b')] })).toBe('MOD_LIFE_INVALID');
    expect(bad({ options: [option('a', { echo: echo({ text: '' }) }), option('b')] })).toBe('MOD_LIFE_INVALID');
    expect(bad({ kind: 'chain' })).toBe('MOD_LIFE_INVALID');
    expect(bad({ options: [option('a', { effects: { renown: 9999 } }), option('b')] })).toBe('MOD_INVALID_SCHEMA');
    expect(bad({ options: [option('a')] })).toBe('MOD_INVALID_SCHEMA');
  });

  it('后续事件里能否提到另一个人，取决于引出它的事', () => {
    const next = life({ id: 'e2', kind: 'chain', body: '{other}又来了。' });
    const first = (cast: LifeDraft['cast']): LifeDraft => life({ cast, options: [option('a', { echo: echo({ next: 'e2', text: '' }) }), option('b')] });
    expect(codeOf(first('friend'), next)).toBeNull();
    expect(codeOf(first(null), next)).toBe('MOD_LIFE_INVALID');
  });

  it('没有人生事件的组合，内容哈希与以前的算法一致', () => {
    const plain = buildContent([pack(draft('mod-a', { definitions: [rule()], manifest: { permissions: ['change-health'] } }))]).content;
    const { rules, careers, mods, modRules, traits, scenarios } = plain;
    // 内置新添的东西也并在这些列表里，但不计入哈希，算之前要先去掉。
    const [techniques, ruins, artifacts, creatures, realms, blueprints, knowledge, clans, bloodlines, provinces, routes, settlements, pacts, paths] = (['techniques', 'ruins', 'artifacts', 'creatures', 'realms', 'blueprints', 'knowledge', 'clans', 'bloodlines', 'provinces', 'routes', 'settlements', 'pacts', 'paths'] as const).map((kind) => plain[kind].slice(0, BASE[kind].length));
    const same = createContent({ rules: [rules], clans, careers, bloodlines, techniques, blueprints, knowledge, provinces, routes, settlements, ruins, artifacts, creatures, pacts, realms, paths } as unknown as Parameters<typeof createContent>[0], { mods, modRules, traits, scenarios });
    expect(plain.life).toEqual([]);
    expect(same.hash).toBe(plain.hash);
  });

  it('在世界里真的会遇到、能选择、有回响，也通过不变量', () => {
    const chain = life({ id: 'e2', title: '灯又来了', kind: 'chain', every: null });
    const { content } = buildContent([made(life({ options: [option('a', { effects: { renown: 30, coins: { with: 'town', pay: 1 } }, echo: echo({ next: 'e2', text: '' }) }), option('b', { echo: echo({ effects: { stress: 30 } }) })] }), chain)]);
    expect(content.life.map((item) => item.id)).toEqual(['mod-lamp:e1', 'mod-lamp:e2']);
    expect(content.life[0].options[0].echo!.next).toBe('mod-lamp:e2');
    const { world } = createWorld(content, { seed: 'lamp', start: 0, scenario: null })!;
    const coins = totalCoins(world);
    const seen = new Set<string>();
    let chosen = 0;
    for (let month = 0; month < 120; month += 1) {
      const sim = new Sim(world, content);
      runMonth(sim, false);
      for (const event of sim.events) if (['life_choice', 'life_echo'].includes(event.type)) seen.add(`${event.type} ${String(event.data.event)}`);
      const road = world.crossroads.find((item) => item.person === world.player.id && item.event.startsWith('mod-lamp:'));
      if (road !== undefined && execute(world, content, { type: 'lifeChoice', choice: road.id, option: 'b' }).ok) chosen += 1;
      expect(problems(world, content)).toEqual([]);
    }
    expect(totalCoins(world)).toBe(coins);
    expect(seen).toContain('life_choice mod-lamp:e1');
    expect(seen).toContain('life_choice mod-lamp:e2');
    expect(seen).toContain('life_echo mod-lamp:e1');
    expect(chosen).toBeGreaterThan(0);
  });
});
