import { describe, expect, it } from 'vitest';
import { LIFE, lifeDef, MAX_MARKS, type LifeDef } from '../../src/engine/life';
import { bequeath, lifeMonth, lifeProblem, meet } from '../../src/engine/systems/life';
import { resolveDeaths } from '../../src/engine/systems/death';
import { formCouple } from '../../src/engine/systems/family';
import { createContract, completeContract } from '../../src/engine/systems/contracts';
import { involving } from '../../src/mods/life';
import { problems, totalCoins } from '../../src/engine/invariants';
import { execute } from '../../src/engine/commands';
import { advanceMonth } from '../../src/engine/advance';
import { Sim } from '../../src/engine/sim';
import type { Person, World } from '../../src/engine/types';
import { eventText, fill, lifeHint, Names, plain } from '../../src/ui/text';
import { codeOf, content, idleAll, locals, must, newWorld, player } from './helpers';

const start = (): { world: World; sim: Sim; me: Person; other: Person } => {
  const world = newWorld('life');
  idleAll(world);
  // 另选一位没有公职的单身成年人，免得牵动别的规则。
  const me = player(world);
  world.couples = world.couples.filter((item) => item.a !== me.id && item.b !== me.id);
  const other = locals(world).find((person) => !me.parents.includes(person.id) && !world.couples.some((item) => item.a === person.id || item.b === person.id))!;
  return { world, sim: new Sim(world, content), me, other };
};
/** 到了事件所在的年纪，并且付得起任何选项。 */
const ready = (sim: Sim, def: LifeDef, me: Person): void => {
  me.born = sim.w.month - Math.max(def.from, 216);
  if (def.to < 216) me.born = sim.w.month - def.from;
  me.parents = [];
  if (def.known !== undefined) me.renown = def.known;
};
const road = (world: World) => world.crossroads.find((item) => item.person === world.player.id)!;

describe('人生事件的内容', () => {
  it('编号不重复，文字里的人物都有着落', () => {
    expect(new Set(LIFE.map((item) => item.id)).size).toBe(LIFE.length);
    for (const def of LIFE) {
      const involved = involving(LIFE, def);
      expect(def.options.length).toBeGreaterThanOrEqual(3);
      expect(new Set(def.options.map((item) => item.id)).size).toBe(def.options.length);
      const seen = (text: string, from: boolean): void => {
        for (const [, name] of text.matchAll(/\{(\w+)\}/g)) expect(name === 'me' || (name === 'other' && involved) || (name === 'from' && from), `${def.id}：${text}`).toBe(true);
      };
      seen(def.body, false);
      for (const option of def.options) {
        seen(option.past, false);
        expect(option.past).toContain('{me}');
        seen(option.label, false);
        if (option.reply !== undefined) expect(['visit', 'stage']).toContain(lifeDef(content, option.reply)?.kind);
        if (option.echo === undefined) continue;
        const { echo } = option;
        if (echo.next !== undefined) expect(lifeDef(content, echo.next)?.kind).toBe('chain');
        else seen(echo.text, false);
        if (echo.aside === true) expect(echo.text + (echo.legacy ?? '')).not.toContain('{other}');
        if (echo.legacy !== undefined) {
          seen(echo.legacy, true);
          expect(echo.legacy).toContain('{from}');
        }
        if (echo.alone !== undefined) seen(echo.alone.text, false);
      }
    }
  });

  it('每件事都至少有一个不需要条件的选项', () => {
    const { sim, me } = start();
    Object.assign(me, { energy: 0, coins: 0, loc: content.realms[0].id });
    for (const def of LIFE) expect(def.options.some((option) => lifeProblem(sim, option, me) === null), def.id).toBe(true);
  });

  it('每个选项都有代价或放弃，直接后果写得出来', () => {
    for (const def of LIFE) for (const option of def.options) {
      const hint = lifeHint(option.effects, 'taijutsu', 'craft', () => '某样东西');
      expect(hint, `${def.id}.${option.id}`).toMatch(/\p{Script=Han}/u);
      expect(hint).not.toMatch(/undefined|NaN|[a-z]/);
    }
  });
});

describe('遇到与决定', () => {
  it('每个选项和它的回响都能执行，世界仍然一致，句子完整', () => {
    for (const def of LIFE) for (const option of def.options) {
      const { world, sim, me, other } = start();
      ready(sim, def, me);
      Object.assign(me, { energy: 1000, coins: 0 });
      const total = totalCoins(world);
      const rich = option.effects.coins !== undefined && option.effects.coins.pay > 0 ? option.effects.coins.pay : 0;
      me.coins += rich;
      sim.settlement(content.settlements[0].id).stock.coins -= rich;
      if (option.echo?.partner === true) {
        formCouple(sim, me, other);
        world.crossroads = [];
      }
      const involved = involving(LIFE, def);
      if (def.dead === true) resolveDeaths(sim, [{ person: other, cause: 'age' }]);
      // 直接摆到面前，条件与概率另有测试。
      world.crossroads = [{ id: 'h9999', event: def.id, person: me.id, other: involved ? other.id : null, about: null, expires: world.month + 3 }];
      const next = must(world, { type: 'lifeChoice', choice: road(world).id, option: option.id });
      expect(problems(next, content), `${def.id}.${option.id}`).toEqual([]);
      expect(totalCoins(next)).toBe(total);
      const mark = player(next).life[0];
      expect(mark).toMatchObject({ event: def.id, option: option.id, other: involved ? other.id : null, from: null });
      expect(mark.echo === null).toBe(option.echo === undefined);
      const later = new Sim(next, content);
      if (mark.echo !== null) mark.echo = next.month;
      lifeMonth(later, false);
      expect(problems(next, content), `${def.id}.${option.id} 的回响`).toEqual([]);
      expect(player(next).life[0].echo).toBeNull();
      const names = new Names(next, content);
      for (const event of later.events) expect(plain(next, eventText(names, event))).not.toMatch(/undefined|某人|\{|未知/);
      if (option.echo !== undefined && option.echo.next === undefined) expect(later.events.some((event) => event.type === 'life_echo' && event.who[0] === next.player.id)).toBe(true);
    }
  });

  it('同一件事只做一次决定', () => {
    const { world, sim, me } = start();
    ready(sim, lifeDef(content, 'midlife')!, me);
    meet(sim, 'midlife', me, null);
    const choice = road(world).id;
    const next = must(world, { type: 'lifeChoice', choice, option: 'steady' });
    expect(codeOf(next, { type: 'lifeChoice', choice, option: 'steady' })).toBe('CHOICE_GONE');
    const again = new Sim(next, content);
    meet(again, 'midlife', player(next), null);
    expect(next.crossroads.filter((item) => item.person === next.player.id)).toEqual([]);
  });

  it('推进中遇到事情会给出停下的理由', () => {
    const { world, me } = start();
    me.born = world.month - 450;
    for (let i = 0; i < 400; i += 1) {
      const { reasons } = advanceMonth(world, content);
      if (world.crossroads.length === 0) continue;
      expect(reasons).toContain('choice');
      return;
    }
    throw new Error('四百个月里没有遇到任何事');
  });

  it('付不起的选项不能选，也不会改变世界', () => {
    const { world, sim, me } = start();
    ready(sim, lifeDef(content, 'midlife')!, me);
    meet(sim, 'midlife', me, null);
    me.energy = 100;
    expect(execute(world, content, { type: 'lifeChoice', choice: road(world).id, option: 'give' })).toMatchObject({ ok: false, code: 'INSUFFICIENT_ENERGY' });
    expect(codeOf(world, { type: 'lifeChoice', choice: road(world).id, option: 'nope' })).toBe('CHOICE_GONE');
  });

  it('三个月没有决定，就按性情自己决定', () => {
    const { world, sim, me } = start();
    ready(sim, lifeDef(content, 'midlife')!, me);
    Object.assign(me.temper, { ambition: 10000, caution: 0, empathy: 0, loyalty: 0 });
    meet(sim, 'midlife', me, null);
    world.month += 2;
    lifeMonth(new Sim(world, content), false);
    expect(road(world)).toBeDefined();
    world.month += 1;
    const late = new Sim(world, content);
    lifeMonth(late, false);
    expect(me.life.at(-1)).toMatchObject({ event: 'midlife', option: 'strive' });
    expect(late.events.find((event) => event.type === 'life_choice' && event.who[0] === me.id)!.data.late).toBe(true);
  });

  it('旁人当月就按性情决定，性情不同则选择不同', () => {
    const pick = (temper: Partial<Person['temper']>): string => {
      const { sim, other } = start();
      other.born = sim.w.month - 450;
      Object.assign(other.temper, temper);
      meet(sim, 'midlife', other, null);
      lifeMonth(sim, false);
      return other.life[0].option;
    };
    expect(pick({ ambition: 10000, caution: 0, empathy: 0, loyalty: 0 })).toBe('strive');
    expect(pick({ ambition: 0, caution: 10000, empathy: 0, loyalty: 0 })).toBe('steady');
    expect(pick({ ambition: 0, caution: 0, empathy: 10000, loyalty: 10000 })).toBe('give');
  });

  it('牵涉的人先去世，这件事就不了了之', () => {
    const { world, sim, me, other } = start();
    ready(sim, lifeDef(content, 'crossing')!, me);
    meet(sim, 'crossing', me, other);
    resolveDeaths(sim, [{ person: other, cause: 'illness' }]);
    const open = world.crossroads.find((item) => item.event === 'crossing')!;
    expect(codeOf(world, { type: 'lifeChoice', choice: open.id, option: 'avoid' })).toBe('CHOICE_GONE');
    lifeMonth(sim, false);
    expect(world.crossroads.some((item) => item.event === 'crossing')).toBe(false);
    expect(sim.events.some((event) => event.type === 'life_lapsed')).toBe(true);
  });
});

describe('由事情引出的选择', () => {
  it('至亲去世、结为伴侣、完成合约时出现', () => {
    const { world, sim, me, other } = start();
    me.born = world.month - 300;
    formCouple(sim, me, other);
    expect(road(world)).toMatchObject({ event: 'newlywed', other: other.id });
    resolveDeaths(sim, [{ person: other, cause: 'illness' }]);
    expect(world.crossroads.some((item) => item.event === 'bereaved' && item.person === me.id && item.other === other.id)).toBe(true);
    const contract = createContract(sim, world.settlements[0].id, { kind: 'courier', province: me.loc }, 2, 6);
    contract.taker = me.id;
    completeContract(sim, contract);
    expect(world.crossroads.some((item) => item.event === 'overpaid' && item.person === me.id)).toBe(true);
    expect(problems(world, content)).toEqual([]);
  });

  it('拜师留下师承，多年后师门来信；师父不在了就只剩回忆', () => {
    for (const alive of [true, false]) {
      const { world, sim, me, other } = start();
      ready(sim, lifeDef(content, 'apprentice')!, me);
      meet(sim, 'apprentice', me, other);
      const next = must(world, { type: 'lifeChoice', choice: road(world).id, option: 'bow' });
      expect(next.mentors).toContain(`${other.id}>${me.id}`);
      const later = new Sim(next, content);
      if (!alive) resolveDeaths(later, [{ person: later.person(other.id), cause: 'age' }]);
      player(next).life[0].echo = next.month;
      lifeMonth(later, false);
      expect(next.crossroads.some((item) => item.event === 'summons' && item.person === me.id)).toBe(alive);
      expect(later.events.some((event) => event.type === 'life_echo' && event.data.alone === true)).toBe(!alive);
    }
  });
});

describe('别人的选择找上你', () => {
  /** 让对方只会选定某个性情的选项，并只准备好这一件事。 */
  const approach = (event: string, temper: Partial<Person['temper']>, prepare: (sim: Sim, me: Person, other: Person) => void = () => undefined) => {
    const { world, sim, me, other } = start();
    me.born = other.born = world.month - 300;
    prepare(sim, me, other);
    Object.assign(other.temper, { ambition: 5000, caution: 5000, empathy: 5000, loyalty: 5000, curiosity: 5000 }, temper);
    world.crossroads.push({ id: 'h900', event, person: other.id, other: me.id, about: null, expires: world.month + 3 });
    lifeMonth(sim, false);
    return { world, sim, me, other };
  };
  it('对方按性情拿定主意，由你回应；你没有回应前，什么后果也没有', () => {
    const cases: [string, Partial<Person['temper']>, string][] = [
      ['crossing', { ambition: 10000, empathy: 0 }, 'shamed'], ['crossing', { empathy: 10000, ambition: 0 }, 'olive'],
      ['roadside', { empathy: 10000 }, 'tended'], ['overheard', { loyalty: 0, caution: 0 }, 'exposed'], ['overheard', { ambition: 10000, empathy: 0 }, 'pressed'],
      ['apprentice', { loyalty: 10000, caution: 0, ambition: 0, curiosity: 0 }, 'pupil'],
    ];
    for (const [event, temper, reply] of cases) {
      const { world, me, other } = approach(event, temper, (_sim, person) => { person.born -= 60; });
      expect(road(world), event).toMatchObject({ event: reply, person: me.id, other: other.id });
      expect(world.crossroads.some((item) => item.person === other.id)).toBe(false);
      expect(other.life).toEqual([]);
      expect(me.life).toEqual([]);
      expect(problems(world, content)).toEqual([]);
    }
  });
  it('无须回应的照常发生，与你无关的作罢', () => {
    const seen = approach('crossing', { caution: 10000, ambition: 0, empathy: 0 });
    expect(seen.other.life[0]).toMatchObject({ option: 'avoid', other: seen.me.id });
    expect(road(seen.world)).toBeUndefined();
    const own = approach('twilight', { curiosity: 10000, empathy: 0, loyalty: 0 });
    expect(own.other.life[0]).toMatchObject({ option: 'write', other: null });
    const kept = approach('overheard', { caution: 10000, loyalty: 10000, empathy: 10000, ambition: 0 });
    expect(kept.other.life).toEqual([]);
    expect(kept.world.crossroads).toEqual([]);
  });
  it('有未决之事时不会再有人找上来，前史里也不会', () => {
    const { world, sim, me, other } = start();
    me.born = other.born = world.month - 450;
    world.relations[`${other.id}>${me.id}`] = { trust: 5000, affection: 5000, fear: 0, obligation: 0, rivalry: 5000 };
    meet(sim, 'midlife', me, null);
    for (let i = 0; i < 2; i += 1) {
      world.month += 1;
      lifeMonth(sim, false);
      expect(world.crossroads.filter((item) => item.person === me.id)).toHaveLength(1);
    }
    world.crossroads = [];
    me.life = [];
    for (let i = 0; i < 60; i += 1) {
      world.month += 1;
      lifeMonth(sim, true);
    }
    expect(me.life.every((mark) => lifeDef(content, mark.event)!.kind !== 'visit')).toBe(true);
  });
  const adore = (affection: number, trust: number) => {
    const scene = start();
    const { world, sim, me, other } = scene;
    me.born = other.born = world.month - 300;
    me.parents = [];
    me.guardians = [];
    for (const person of locals(world)) if (person.id !== other.id) person.loc = 'p2';
    world.relations[`${other.id}>${me.id}`] = { trust, affection, fear: 0, obligation: 0, rivalry: 0 };
    me.life = [{ event: 'cornered', option: 'fetch', month: world.month, other: null, from: null, about: null, echo: null }];
    for (let i = 0; i < 80 && road(world) === undefined; i += 1) {
      world.month += 1;
      lifeMonth(sim, false);
      me.life.at(-1)!.month = world.month;
      world.relations[`${other.id}>${me.id}`] = { trust, affection, fear: 0, obligation: 0, rivalry: 0 };
    }
    return scene;
  };
  it('深情的人会来求亲：答应便成家，不答应绝不会替你成亲', () => {
    const { world, me, other } = adore(4000, 2500);
    expect(road(world)).toMatchObject({ event: 'proposal', other: other.id });
    const next = must(world, { type: 'lifeChoice', choice: road(world).id, option: 'yes' });
    expect(next.couples.some((item) => [item.a, item.b].includes(me.id) && [item.a, item.b].includes(other.id))).toBe(true);
    expect(road(next).event).toBe('newlywed');
    expect(problems(next, content)).toEqual([]);
    Object.assign(me.temper, { loyalty: 10000, empathy: 10000, caution: 0, ambition: 0 });
    world.month += 3;
    lifeMonth(new Sim(world, content), false);
    expect(me.life.at(-1)!.option).not.toBe('yes');
    expect(world.couples.some((item) => [item.a, item.b].includes(me.id))).toBe(false);
  });
  it('对方在你答复前另有归宿，就不能再答应', () => {
    const { world, sim, other } = adore(4000, 2500);
    const third = sim.living.find((person) => person.id !== other.id && person.id !== world.player.id && !world.couples.some((item) => item.a === person.id || item.b === person.id))!;
    formCouple(sim, other, third);
    expect(codeOf(world, { type: 'lifeChoice', choice: road(world).id, option: 'yes' })).toBe('ALREADY_PARTNERED');
    expect(codeOf(world, { type: 'lifeChoice', choice: road(world).id, option: 'no' })).toBeNull();
  });
  it('只有信任的人来结拜', () => {
    expect(road(adore(1000, 4000).world)?.event).toBe('oath');
  });
});

describe('回响与继承', () => {
  it('当事人去世后，善行由继承人遇到；没有留给后人的就此了结', () => {
    const { world, sim, me, other } = start();
    const heir = locals(world).find((person) => person.id !== other.id)!;
    me.life.push(
      { event: 'roadside', option: 'tend', month: 0, other: other.id, from: null, about: null, echo: 50 },
      { event: 'roadside', option: 'pass', month: 0, other: other.id, from: null, about: null, echo: 50 },
      { event: 'roadside', option: 'tend', month: 0, other: heir.id, from: null, about: null, echo: 50 },
    );
    bequeath(sim, me, heir);
    expect(me.life.every((mark) => mark.echo === null)).toBe(true);
    expect(heir.life).toEqual([{ event: 'roadside', option: 'tend', month: 0, other: other.id, from: me.id, about: null, echo: 50 }]);
    world.month = 50;
    lifeMonth(sim, false);
    const echo = sim.events.find((event) => event.type === 'life_echo' && event.who[0] === heir.id)!;
    expect(plain(world, eventText(new Names(world, content), echo))).toBe(`${other.name}登门向${heir.name}道谢，说${me.name}当年在路边救过自己。`);
    // 继承来的往事不会再传第二次，也不占用自己的机会。
    heir.life[0].echo = 60;
    bequeath(sim, heir, other);
    expect(other.life.filter((mark) => mark.from !== null)).toEqual([]);
  });

  it('往事有上限：都还用得着时，不再遇到新的事', () => {
    const { world, sim, me } = start();
    me.born = world.month - 450;
    me.life = Array.from({ length: MAX_MARKS }, () => ({ event: 'calling', option: 'books', month: 0, other: null, from: null, about: null, echo: 9999 }));
    meet(sim, 'midlife', me, null);
    expect(world.crossroads).toEqual([]);
  });

  it('记满之后，最早的旧事让出位置；一生一次的、没有隔够的、还没有回响的都留着', () => {
    const { world, sim, me, other } = start();
    me.born = world.month - 450;
    me.parents = [];
    const mark = (event: string, option: string, rest: Partial<Person['life'][number]> = {}): Person['life'][number] => ({ event, option, month: world.month, other: null, from: null, about: null, echo: null, ...rest });
    const once = LIFE.find((def) => def.every === null && def.to >= 450 && def.id !== 'midlife')!;
    const waiting = mark('roadside', 'tend', { other: other.id, echo: 9999 });
    const lived = mark(once.id, once.options[0].id);
    const old = Array.from({ length: MAX_MARKS - 2 }, (_, index) => mark('calling', 'books', { month: index - MAX_MARKS }));
    me.life = [waiting, lived, ...old];
    meet(sim, once.id, me, null);
    expect(world.crossroads).toEqual([]);
    meet(sim, 'midlife', me, null);
    const next = must(world, { type: 'lifeChoice', choice: world.crossroads[0].id, option: 'steady' });
    const { life } = player(next);
    expect(life).toHaveLength(MAX_MARKS);
    expect(life.slice(0, 3)).toEqual([waiting, lived, old[1]]);
    expect(life.at(-1)!.event).toBe('midlife');
    expect(problems(next, content)).toEqual([]);
  });

  it('未决之事也占往事的位置，做完决定、继承往事都不会超出上限', () => {
    const { world, sim, me, other } = start();
    const full = (count: number): Person['life'] => Array.from({ length: count }, () => ({ event: 'calling', option: 'books', month: 0, other: null, from: null, about: null, echo: 9999 }));
    me.born = world.month - 450;
    me.parents = [];
    me.life = full(MAX_MARKS - 1);
    meet(sim, 'midlife', me, null);
    meet(sim, 'gossip', Object.assign(me, { renown: 100 }), null);
    expect(world.crossroads.filter((item) => item.person === me.id)).toHaveLength(1);
    other.life = [{ event: 'roadside', option: 'tend', month: 0, other: locals(world).find((person) => person.id !== other.id)!.id, from: null, about: null, echo: 500 }];
    bequeath(sim, other, me);
    const [choice] = world.crossroads;
    const next = must(world, { type: 'lifeChoice', choice: choice.id, option: 'steady' });
    expect(player(next).life).toHaveLength(MAX_MARKS);
    expect(problems(next, content)).toEqual([]);
  });

  it('留给后人的往事，牵涉的人也去世之后就此了结', () => {
    const { world, sim, me, other } = start();
    const heir = locals(world).find((person) => person.id !== other.id)!;
    heir.life = [{ event: 'oath', option: 'swear', month: 0, other: other.id, from: me.id, about: null, echo: 50 }];
    resolveDeaths(sim, [{ person: other, cause: 'age' }]);
    sim.events.length = 0;
    world.month = 50;
    lifeMonth(sim, false);
    expect(heir.life[0].echo).toBeNull();
    expect(sim.events.filter((event) => event.type === 'life_echo' && event.who[0] === heir.id)).toEqual([]);
  });
});

describe('名声', () => {
  it('好名声能抵一部分信任，坏名声相反；每年淡去一成', () => {
    const { world, sim, me, other } = start();
    world.relations[`${other.id}>${me.id}`] = { trust: 700, affection: 0, fear: 0, obligation: 0, rivalry: 0 };
    expect(sim.trusted(other.id, me)).toBe(false);
    sim.fame(me, 300);
    expect(sim.trusted(other.id, me)).toBe(true);
    sim.fame(other, -5000);
    expect(other.renown).toBe(-1000);
    world.month = 12;
    // 婴儿不会遇到事情，名声只受淡去影响。
    me.born = other.born = 12;
    lifeMonth(sim, false);
    expect([me.renown, other.renown]).toEqual([270, -900]);
  });
});

it('模板只替换人物，其余原样输出', () => {
  expect(fill('{me}救了{other}。', { me: { person: 1 }, other: { person: 2 } })).toEqual([{ person: 1 }, '救了', { person: 2 }, '。']);
  expect(fill('<b>{me}</b>', { me: { person: 1 } })).toEqual(['<b>', { person: 1 }, '</b>']);
});
