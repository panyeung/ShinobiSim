import { describe, expect, it } from 'vitest';
import { execute } from '../../src/engine/commands';
import { problems } from '../../src/engine/invariants';
import type { Content } from '../../src/engine/registry';
import { Sim } from '../../src/engine/sim';
import { beliefOf } from '../../src/engine/systems/beliefs';
import { lifeMonth, meet, occasion } from '../../src/engine/systems/life';
import { begin, giftable } from '../../src/engine/systems/story';
import { grantArtifact } from '../../src/engine/systems/supernatural';
import type { Person, World } from '../../src/engine/types';
import { createWorld } from '../../src/engine/worldgen';
import { buildContent, finishMod } from '../../src/mods/load';
import type { Definition, LifeDraft } from '../../src/mods/schema';
import { eventText, Names, plain } from '../../src/ui/text';
import { draft, pack } from '../mods/helpers';
import { idleAll, player } from './helpers';

type Option = LifeDraft['options'][number];
const option = (id: string, extra: Partial<Option> = {}): Option => ({ id, label: id, past: '{me}选了。', lean: {}, effects: { stress: 10 }, ...extra });
const life = (id: string, extra: Partial<LifeDraft> = {}): LifeDraft => ({
  type: 'life', id, title: id, body: '有一件事。', kind: 'moment', on: 'technique_learned', from: 0, to: 9999, every: 12, cast: null, options: [option('a'), option('b')], ...extra,
});
const mod = (...definitions: Definition[]) => draft('mod-gift', { definitions: JSON.parse(JSON.stringify(definitions)) as Definition[], manifest: { permissions: ['change-life', ...(definitions.some((item) => item.type === 'technique') ? ['add-things' as const] : [])] } });
const contentOf = (...definitions: Definition[]): Content => buildContent([pack(mod(...definitions))]).content;
const issue = (...definitions: Definition[]) => (): unknown => finishMod(mod(...definitions));

const setting = (content: Content): { world: World; sim: Sim; me: Person; other: Person } => {
  const { world } = createWorld(content, { seed: 'gift', start: 0, scenario: null })!;
  idleAll(world);
  const me = player(world);
  world.crossroads = [];
  const sim = new Sim(world, content);
  return { world, sim, me, other: sim.living.find((person) => person.id !== me.id && person.loc === me.loc && sim.age(person) >= 216)! };
};
const choose = (world: World, content: Content, picked: string) => execute(world, content, { type: 'lifeChoice', choice: world.crossroads.find((road) => road.person === world.player.id)!.id, option: picked });

describe('文字里说出是哪一样', () => {
  const echo = { after: 1, spread: 0, text: '{me}又想起{thing}。', effects: { stress: -10 }, legacy: '{me}听{from}说过{thing}。' };
  const content = contentOf(
    life('new-trick', { body: '你学会了{thing}。', options: [option('a', { label: '练{thing}', past: '{me}练起了{thing}。', echo }), option('b', { echo: { ...echo, legacy: undefined, text: '', next: 'later' } })] }),
    life('later', { kind: 'chain', on: undefined, body: '有人问起{thing}。', options: [option('a', { past: '{me}说起{thing}。' }), option('b')] }),
  );
  it('遇到时记下，决定、回响与后续的事都说得出', () => {
    const { world, sim, me } = setting(content);
    occasion(sim, 'technique_learned', me, null, 't05');
    const made = choose(world, content, 'a');
    if (!made.ok) throw new Error(made.code);
    const names = new Names(made.world, content);
    expect(plain(made.world, eventText(names, made.events[0]))).toContain('练起了流火');
    expect(made.world.people[me.id].life.at(-1)).toMatchObject({ about: 't05' });
    made.world.month += 1;
    const next = new Sim(made.world, content);
    lifeMonth(next, false);
    expect(plain(made.world, eventText(names, next.events.find((event) => event.type === 'life_echo' && event.who[0] === me.id)!))).toContain('又想起流火');

    const chained = setting(content);
    occasion(chained.sim, 'technique_learned', chained.me, null, 't06');
    const second = choose(chained.world, content, 'b');
    if (!second.ok) throw new Error(second.code);
    second.world.month += 1;
    lifeMonth(new Sim(second.world, content), false);
    expect(second.world.crossroads.find((road) => road.person === me.id)).toMatchObject({ event: 'mod-gift:later', about: 't06' });
    expect(problems(second.world, content)).toEqual([]);
    second.world.crossroads[0].about = 't99';
    expect(problems(second.world, content)).not.toEqual([]);
  });
  it('说不出是哪一样时不能用', () => {
    expect(issue(life('x', { on: 'recovered', body: '{thing}。' }))).toThrow('说不出是哪一样');
    expect(issue(life('x', { kind: 'stage', on: undefined, from: 216, options: [option('a', { label: '{thing}' }), option('b')] }))).toThrow('说不出是哪一样');
    expect(finishMod(mod(life('x', { body: '{thing}。' }))).manifest.engine.min).toBe('1.9.0');
  });
});

describe('选项里给招式、文物与消息', () => {
  const content = contentOf(
    life('trick', { options: [option('a', { effects: { learn: 't12' } }), option('b')] }),
    life('relic', { on: 'recovered', options: [option('a', { effects: { artifact: 'a1' } }), option('b')] }),
    life('word', { kind: 'stage', on: undefined, from: 216, cast: 'neighbour', options: [option('a', { past: '{me}听{other}说起一处遗迹。', effects: { news: 'u1' } }), option('b')] }),
  );
  it('学会一招：不论是不是别家的秘传；已经会了就不再遇到', () => {
    const { world, sim, me } = setting(content);
    me.techniques = me.techniques.filter((id) => id !== 't12');
    meet(sim, 'mod-gift:trick', me, null, 't05');
    const made = choose(world, content, 'a');
    if (!made.ok) throw new Error(made.code);
    expect(made.world.people[me.id].techniques).toContain('t12');
    expect(made.events.map((event) => event.type)).toContain('technique_learned');
    me.techniques.push('t12');
    expect(choose(world, content, 'a')).toMatchObject({ ok: false, code: 'TECHNIQUE_KNOWN' });
    world.crossroads = [];
    meet(sim, 'mod-gift:trick', me, null);
    expect(world.crossroads).toEqual([]);
  });
  it('得到文物：只由受控角色遇到，世上只有一件', () => {
    const { world, sim, me, other } = setting(content);
    world.artifacts = world.artifacts.filter((item) => item.id !== 'a1');
    meet(sim, 'mod-gift:relic', other, null);
    expect(world.crossroads).toEqual([]);
    meet(sim, 'mod-gift:relic', me, null);
    const made = choose(world, content, 'a');
    if (!made.ok) throw new Error(made.code);
    expect(made.world.artifacts.find((item) => item.id === 'a1')).toMatchObject({ holder: { kind: 'person', id: me.id }, provenance: [{ kind: 'gifted' }] });
    const found = made.events.find((event) => event.type === 'artifact_found')!;
    expect(plain(made.world, eventText(new Names(made.world, content), found))).not.toMatch(/灵界|遗迹/);
    expect(problems(made.world, content)).toEqual([]);
    // 犹豫的时候被别人先得了。
    grantArtifact(sim, 'a1', other, 'granted', { kind: 'none' }, 'realm');
    expect(choose(world, content, 'a')).toMatchObject({ ok: false, code: 'ARTIFACT_TAKEN' });
    expect(choose(world, content, 'b').ok).toBe(true);
  });
  it('听说一处遗迹：记进所知，来源是说的人', () => {
    const { world, sim, me, other } = setting(content);
    me.beliefs = [];
    meet(sim, 'mod-gift:word', me, other);
    const made = choose(world, content, 'a');
    if (!made.ok) throw new Error(made.code);
    expect(beliefOf(made.world.people[me.id], 'ruin', 'u1')).toMatchObject({ source: other.id, value: world.ruins.find((item) => item.id === 'u1')!.status });
    expect(made.events.map((event) => event.type)).toContain('rumor');
  });
  it('写错的都指得出来', () => {
    expect(issue(life('x', { options: [option('a', { effects: { learn: 't99' } }), option('b')] }))).toThrow('没有「t99」');
    expect(issue(life('x', { options: [option('a', { effects: { news: 'u1' } }), option('b')] }))).toThrow('没有牵涉别人');
    expect(issue(life('x', { options: [option('a', { effects: { learn: 't05' } }), option('b', { effects: { artifact: 'a1' } })] }))).toThrow('至少要有一个');
    expect(issue(life('x', { options: [option('a', { echo: { after: 1, spread: 0, text: '{me}会了。', effects: { learn: 't05' } } }), option('b')] }))).toThrow('回响不能给');
  });
  it('模组给自己添加的招式，编号换成世界里的', () => {
    const own = contentOf(
      { type: 'technique', id: 'sweep', name: '扫叶', desc: '贴着地面扫过去。', skill: 'taijutsu', minXp: 300, energy: 40, hit: 0, power: 40, distances: [1], area: 'leg', clan: null },
      life('x', { options: [option('a', { effects: { learn: 't-sweep' } }), option('b')] }),
    );
    const id = own.life[0].options[0].effects.learn!;
    expect(own.techniques.some((item) => item.id === id)).toBe(true);
    expect(id).not.toBe('t-sweep');
  });
});

describe('故事的选项也能给', () => {
  const story = (effects: object, end: object = {}): Definition => ({
    type: 'story', id: 'gift-tale', title: '旧卷', opening: { from: 216, to: 9999, chance: 10000 }, roles: {}, first: 'one',
    steps: {
      one: { kind: 'choice', text: '桌上有一卷旧纸。', options: [{ id: 'read', label: '读下去', past: '{me}读了旧卷。', effects, next: 'end' }, { id: 'leave', label: '不读', past: '{me}没有读。', next: 'end' }] },
      end: { kind: 'end', title: '合上', text: '{me}合上了旧卷。', effects: end },
    },
  }) as Definition;
  it('给得出才开始，选了就得到', () => {
    const content = contentOf(story({ learn: 't12' }));
    const { world, sim, me } = setting(content);
    me.techniques = me.techniques.filter((id) => id !== 't12');
    const def = content.stories[0];
    expect(giftable(sim, def, me)).toBe(true);
    begin(sim, def, me, {});
    const made = execute(world, content, { type: 'storyChoice', step: 'one', option: 'read' });
    if (!made.ok) throw new Error(made.code);
    expect(made.world.people[me.id].techniques).toContain('t12');
    me.techniques.push('t12');
    expect(giftable(sim, def, me)).toBe(false);
  });
  it('只能写在选项里', () => {
    expect(issue(story({}, { learn: 't05' }))).toThrow('只能写在 choice 的选项里');
    expect(issue(story({ learn: 't77' }))).toThrow('没有「t77」');
  });
});
