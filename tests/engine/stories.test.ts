import { describe, expect, it } from 'vitest';
import { STORIES, storyDef, STORY_GAP, storyStep, turnsOf, type StoryDef } from '../../src/engine/story';
import { begin, castStory, follow, storyMonth, testOdds } from '../../src/engine/systems/story';
import { resolveDeaths, takeControl } from '../../src/engine/systems/death';
import { problems, totalCoins } from '../../src/engine/invariants';
import { advanceMonth } from '../../src/engine/advance';
import { runMonth } from '../../src/engine/month';
import { Sim } from '../../src/engine/sim';
import { ENGINE_VERSION, type GameEvent, type Person, type World } from '../../src/engine/types';
import { eventText, Names, plain } from '../../src/ui/text';
import { biography } from '../../src/ui/biography';
import { upgrade } from '../../src/store/upgrade';
import { danglingPeople, eventSchema, worldSchema } from '../../src/store/schema';
import { codeOf, content, idleAll, locals, must, newWorld, player } from './helpers';

/** 让主角站在故事开头。人物直接指派，选人另有测试。 */
function start(id: string): { world: World; sim: Sim; me: Person; def: StoryDef; role: (name: string) => Person } {
  const world = newWorld('story');
  idleAll(world);
  world.crossroads = [];
  const def = storyDef(content, id)!;
  const me = player(world);
  const others = locals(world).filter((person) => !me.parents.includes(person.id));
  const sim = new Sim(world, content);
  begin(sim, def, me, Object.fromEntries(Object.keys(def.roles).map((name, index) => [name, others[index].id])));
  return { world, sim, me, def, role: (name) => world.people[world.story!.roles[name]] };
}
/** 每条路都是一串去向；同一步至多走两次，因此总有尽头。 */
function paths(def: StoryDef, from = def.first, seen: readonly string[] = []): string[][] {
  const step = def.steps[from];
  if (step.kind === 'end') return [[]];
  if (seen.filter((id) => id === from).length >= 2) return [];
  return turnsOf(step).flatMap(([branch, turn]) => paths(def, turn.next, [...seen, from]).map((rest) => [branch, ...rest]));
}
const clean = (world: World, events: readonly GameEvent[]): void => {
  const names = new Names(world, content);
  for (const event of events) {
    expect(plain(world, eventText(names, event))).not.toMatch(/undefined|null|某人|未知|[{}]|\b[a-z]\d+\b/);
    expect(eventSchema.safeParse(event).success).toBe(true);
  }
};

describe('连环故事', () => {
  it('每个故事的每条路都能走到结局，世界始终一致，钱币不增不减，句子完整', () => {
    for (const def of STORIES) {
      const starts = [def.first, ...Object.values(def.roles).flatMap((role) => role.gone ?? [])];
      const used = new Set<string>();
      for (const from of starts.filter((id) => def.steps[id].kind !== 'end')) for (const path of paths(def, from)) {
        const { world, sim, me } = start(def.id);
        me.coins += 5;
        sim.settlement(content.settlements[0].id).stock.coins -= 5;
        me.energy = 1000;
        const total = totalCoins(world);
        const events: GameEvent[] = [];
        let now = world;
        now.story!.step = from;
        for (const branch of path) {
          const step = storyStep(content, now.story!)!;
          used.add(now.story!.step);
          if (step.kind === 'choice' && branch !== 'late') now = must(now, { type: 'storyChoice', step: now.story!.step, option: branch });
          else {
            const next = new Sim(now, content);
            follow(next, branch);
            events.push(...next.events);
          }
          now.month += 1;
          expect(problems(now, content), `${def.id}：${path.join()}`).toEqual([]);
          expect(totalCoins(now)).toBe(total);
        }
        clean(now, [...sim.events, ...events]);
        expect(now.story, `${def.id}：${path.join()}`).toBeNull();
        expect(now.told).toHaveLength(1);
        expect(def.steps[now.told[0].end!].kind).toBe('end');
        used.add(now.told[0].end!);
      }
      for (const from of starts) if (def.steps[from].kind === 'end') used.add(from);
      expect([...used].sort()).toEqual(Object.keys(def.steps).sort());
    }
  });

  it('推进中会自己开始，每人每个故事至多一次，两个故事之间留有间隔，并给出停下的理由', { timeout: 60_000 }, () => {
    const world = newWorld('story-open');
    let last = -Infinity;
    let begun = 0;
    for (let i = 0; i < 360; i += 1) {
      const { events, reasons } = advanceMonth(world, content);
      if (world.player.id === null) break;
      for (const event of events.filter((item) => item.type.startsWith('story_'))) {
        expect(reasons).toContain('choice');
        if (event.type === 'story_begun') {
          begun += 1;
          if (event.month - last < STORY_GAP) throw new Error('两个故事离得太近');
        }
        if (event.type === 'story_ended' || event.type === 'story_lapsed') last = event.who[0] === world.player.id ? event.month : -Infinity;
      }
      clean(world, events);
      if (i % 12 === 0) expect(problems(world, content)).toEqual([]);
    }
    expect(begun).toBeGreaterThan(0);
    expect(new Set(world.told.map((item) => `${item.person}>${item.story}`)).size).toBe(world.told.length);
  });

  it('只多用一条随机流：没有主角时，历史与没有故事时完全相同', () => {
    const world = newWorld('story-quiet');
    world.player.id = null;
    for (let i = 0; i < 24; i += 1) runMonth(new Sim(world, content));
    expect(world.rng.story).toBeUndefined();
    expect(world.told).toEqual([]);
  });

  it('旅途要真的走到，期限总够走到', () => {
    const { world } = start('late-letter');
    let now = must(world, { type: 'storyChoice', step: 'find', option: 'carry' });
    expect(now.story).toMatchObject({ step: 'road', place: 'p4' });
    expect(codeOf(now, { type: 'storyChoice', step: 'find', option: 'carry' })).toBe('STORY_GONE');
    storyMonth(new Sim(now, content));
    expect(now.story!.step).toBe('road');
    now = must(now, { type: 'travel', to: 'p4' });
    const { left } = player(now).activity!;
    expect(now.story!.expires - now.month).toBeGreaterThan(left);
    for (let i = 0; i < left && now.story?.step === 'road'; i += 1) advanceMonth(now, content);
    expect(now.story?.step).toBe('ask');
  });

  it('考验的把握写得出、随本领上升，成败都接得上', () => {
    const { world, me } = start('late-letter');
    const step = storyDef(content, 'late-letter')!.steps.ask;
    if (step.kind !== 'test') throw new Error('不是考验');
    const before = testOdds(me, step.use, step.hard);
    me.attr.foc = Math.min(10000, me.attr.foc + 2000);
    expect(testOdds(me, step.use, step.hard)).toBeGreaterThan(before);
    for (const hard of ['easy', 'fair', 'hard'] as const) expect(testOdds(me, 'medicine', hard)).toBeLessThanOrEqual(9500);
    const seen = new Set<string>();
    for (let i = 0; i < 40; i += 1) {
      Object.assign(world.story!, { step: 'ask', place: 'p4' });
      world.rng.story = i;
      seen.add(must(world, { type: 'storyAttempt', step: 'ask' }).story!.step);
    }
    expect([...seen].sort()).toEqual(['lamp', 'snow']);
    me.captive = { by: 1, since: 0 };
    expect(codeOf(world, { type: 'storyAttempt', step: 'ask' })).toBe('CAPTIVE');
  });

  it('交锋用平常的命令；打的不是此人，或方式不对，都不算', () => {
    const { world, sim, me, role } = start('borrowed-blade');
    Object.assign(world.story!, { step: 'wooden', expires: world.month + 8 });
    const friend = role('friend');
    for (const person of [me, friend]) Object.assign(person, { vitality: 1000, energy: 1000, injuries: [], conditions: [] });
    sim.relate(friend.id, me.id, { trust: 2000 });
    const other = locals(world).find((person) => person.id !== friend.id && person.vitality >= 500)!;
    sim.relate(other.id, me.id, { trust: 5000 });
    expect(must(world, { type: 'fight', mode: 'sparring', objective: 'defeat', allies: [], enemies: [other.id] }).story?.step).toBe('wooden');
    expect(must(world, { type: 'fight', mode: 'hostile', objective: 'defeat', allies: [], enemies: [friend.id] }).story?.step ?? 'wooden').toBe('wooden');
    const next = must(world, { type: 'fight', mode: 'sparring', objective: 'defeat', allies: [], enemies: [friend.id] });
    expect(next.told[0].end).toBe('even');
    expect(problems(next, content)).toEqual([]);
  });

  it('过期后走写好的一步；没有写就不了了之', () => {
    const blade = start('borrowed-blade');
    blade.world.month = blade.world.story!.expires;
    storyMonth(new Sim(blade.world, content));
    expect(blade.world.told[0].end).toBe('cold');
    const letter = start('late-letter');
    letter.world.month = letter.world.story!.expires;
    const sim = new Sim(letter.world, content);
    storyMonth(sim);
    expect(letter.world.story).toBeNull();
    expect(letter.world.told[0].end).toBeNull();
    clean(letter.world, sim.events);
  });

  it('一直不理会，每个故事也都会自己结束', () => {
    for (const def of STORIES) for (const from of Object.keys(def.steps).filter((id) => def.steps[id].kind !== 'end')) {
      const { world } = start(def.id);
      Object.assign(world.story!, { step: from, place: 'p4' });
      player(world).loc = 'p1';
      for (let i = 0; i < 600 && world.story !== null; i += 1) {
        world.month += 1;
        storyMonth(new Sim(world, content));
      }
      expect(world.story, `${def.id}.${from}`).toBeNull();
    }
  });

  it('可以放下，放下以后不会再遇到', () => {
    const { world, me } = start('late-letter');
    const next = must(world, { type: 'storyDrop' });
    expect(next.story).toBeNull();
    expect(codeOf(next, { type: 'storyDrop' })).toBe('STORY_GONE');
    expect(problems(next, content)).toEqual([]);
    next.month += STORY_GAP;
    player(next).born = next.month - 300;
    for (let i = 0; i < 2000; i += 1) {
      const sim = new Sim(next, content);
      next.story = null;
      storyMonth(sim);
      expect(sim.events.some((event) => event.data.story === 'late-letter' && event.who[0] === me.id)).toBe(false);
      next.told = next.told.filter((item) => item.story === 'late-letter');
    }
  });

  it('人物去世：转去写好的一步，没有写就不了了之', () => {
    const { world, sim, role } = start('borrowed-blade');
    resolveDeaths(sim, [{ person: role('friend'), cause: 'illness' }]);
    storyMonth(sim);
    expect(world.told[0].end).toBe('relic');
    clean(world, sim.events);
    const jar = start('buried-jar');
    resolveDeaths(jar.sim, [{ person: jar.role('guest'), cause: 'age' }]);
    storyMonth(jar.sim);
    expect(jar.world.story).toMatchObject({ step: 'alone', lost: ['guest'] });
    expect(problems(jar.world, content)).toEqual([]);
    // 已经交代过的人不会再转一次。
    storyMonth(jar.sim);
    expect(jar.world.story!.step).toBe('alone');
  });

  it('主角去世或退隐：写明可以传下去的由继承人接着，其余到此为止', () => {
    for (const [id, kept] of [['late-letter', false], ['buried-jar', true]] as const) {
      const { world, sim, me } = start(id);
      const { roles } = world.story!;
      resolveDeaths(sim, [{ person: me, cause: 'age' }]);
      expect(world.player.id).not.toBe(me.id);
      const heir = world.player.id!;
      if (kept && !Object.values(roles).includes(heir)) {
        expect(world.story).toMatchObject({ person: heir, story: id });
        expect(world.told).toHaveLength(2);
        const next = must(world, { type: 'storyChoice', step: 'bury', option: 'three' });
        expect(next.story!.step).toBe('short');
        clean(world, sim.events);
      } else expect(world.story).toBeNull();
      expect(problems(world, content)).toEqual([]);
    }
    // 没有继承人，或继承人就是故事里的人。
    const jar = start('buried-jar');
    takeControl(jar.sim, jar.role('guest'), 'retire');
    expect(jar.world.story).toBeNull();
    const alone = start('buried-jar');
    takeControl(alone.sim, null, 'retire');
    expect(alone.world.story).toBeNull();
    expect(problems(alone.world, content)).toEqual([]);
  });

  it('人物从身边符合身份的人里选，各不相同，不会选到自己', () => {
    const { world, sim, me } = start('buried-jar');
    const twice: StoryDef = { ...storyDef(content, 'buried-jar')!, roles: { guest: { cast: 'neighbour' }, second: { cast: 'neighbour' } } };
    for (let i = 0; i < 50; i += 1) {
      const roles = castStory(sim, twice, me)!;
      expect(new Set([me.id, ...Object.values(roles)]).size).toBe(3);
      for (const id of Object.values(roles)) expect(world.people[id].loc).toBe(me.loc);
    }
    for (const person of world.people) if (person.id !== me.id && person.loc === me.loc) person.loc = 'p9';
    expect(castStory(sim, twice, me)).toBeNull();
  });

  it('存档往返不变；1.0.0 至 1.3.0 的世界补上空白', () => {
    const { world } = start('borrowed-blade');
    const copy = worldSchema.parse(JSON.parse(JSON.stringify(world)));
    expect(copy).toEqual(world);
    expect(danglingPeople(copy)).toBe(false);
    copy.story!.roles.friend = 99_999;
    expect(danglingPeople(copy)).toBe(true);
    for (const engine of ['1.1.0', '1.2.0', '1.3.0']) {
      const { story: _story, told: _told, ...old } = newWorld('story-old');
      expect(worldSchema.safeParse(old).success).toBe(false);
      const next = worldSchema.parse(upgrade({ ...old, engine } as unknown as World));
      expect(next).toMatchObject({ engine: ENGINE_VERSION, story: null, told: [] });
      expect(problems(next, content)).toEqual([]);
      advanceMonth(next, content);
    }
  });

  it('结局写进小传，连同之后的一段', () => {
    const { world, sim, me } = start('late-letter');
    Object.assign(world.story!, { step: 'lamp', place: 'p4' });
    follow(sim, 'truth');
    const text = biography(new Names(world, content), sim.events, me).paragraphs.map((parts) => plain(world, parts)).join('');
    expect(text).toContain('吹灭了檐下的灯');
    expect(text).toContain('搬到山下');
  });
});
