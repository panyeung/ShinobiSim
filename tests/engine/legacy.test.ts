import { describe, expect, it } from 'vitest';
import { Sim } from '../../src/engine/sim';
import { problems } from '../../src/engine/invariants';
import { resolveDeaths, heirsOf } from '../../src/engine/systems/death';
import { settleCharge, wishChoices } from '../../src/engine/systems/legacy';
import { ENGINE_VERSION, type World } from '../../src/engine/types';
import { upgrade } from '../../src/store/upgrade';
import { worldSchema } from '../../src/store/schema';
import { codeOf, content, idleAll, must, newWorld, player, run } from './helpers';

/** 一个五十岁、至少有两位继承人的主角。 */
function elder(): { world: World; heirs: number[] } {
  for (let seed = 0; seed < 40; seed += 1) {
    const world = newWorld(`legacy-${seed}`);
    const sim = new Sim(world, content);
    const person = world.people.find((item) => item.died === null && sim.age(item) >= 480 && heirsOf(sim, item.id).length >= 2 && item.techniques.length > 0);
    if (person === undefined) continue;
    const chosen = must(world, { type: 'selectStart', person: person.id });
    idleAll(chosen);
    return { world: chosen, heirs: heirsOf(new Sim(chosen, content), person.id).map((item) => item.id) };
  }
  throw new Error('找不到合适的种子');
}
const die = (world: World): World => {
  const sim = new Sim(world, content);
  resolveDeaths(sim, [{ person: player(world), cause: 'age' }]);
  return world;
};
const sound = (world: World): void => {
  expect(problems(world, content)).toEqual([]);
  expect(worldSchema.safeParse(world).success).toBe(true);
};

describe('晚年交代后事', () => {
  it('指定的继承人优先接手；先去世则回到默认顺序', () => {
    const { world, heirs } = elder();
    const named = must(world, { type: 'setHeir', heir: heirs[1] });
    const next = die(structuredClone(named));
    expect(next.player.id).toBe(heirs[1]);
    expect(next.player.heir).toBeNull();
    sound(next);
    const sim = new Sim(named, content);
    resolveDeaths(sim, [{ person: sim.person(heirs[1]), cause: 'age' }]);
    expect(named.player.heir).toBeNull();
    expect(die(named).player.id).toBe(heirs[0]);
  });

  it('只能从继承顺序里指定，年轻人不能交代后事', () => {
    const { world } = elder();
    expect(codeOf(world, { type: 'setHeir', heir: player(world).id })).toBe('HEIR_UNLISTED');
    player(world).born = world.month - 300;
    player(world).conditions = [];
    expect(codeOf(world, { type: 'setHeir', heir: null })).toBe('NOT_ELDERLY');
    expect(codeOf(world, { type: 'setWill', wish: null })).toBe('NOT_ELDERLY');
  });

  it('遗愿交给实际接手的人，办成了添名声减压力', () => {
    const { world, heirs } = elder();
    const technique = player(world).techniques[0];
    world.people[heirs[0]].techniques = [];
    const next = die(must(world, { type: 'setWill', wish: { kind: 'technique', technique } }));
    expect(next.player.charge?.wish).toEqual({ kind: 'technique', technique });
    expect(next.player.will).toBeNull();
    sound(next);
    const heir = player(next);
    const renown = heir.renown;
    heir.stress = 500;
    heir.techniques.push(technique);
    const sim = new Sim(next, content);
    settleCharge(sim);
    expect(next.player.charge).toBeNull();
    expect([heir.renown - renown, heir.stress]).toEqual([60, 300]);
    expect(sim.events.map((event) => event.type)).toEqual(['wish_fulfilled']);
  });

  it('胜过仇人与探遗迹按当月发生的事判定', () => {
    const { world, heirs } = elder();
    const foe = world.people.find((item) => item.died === null && item.id !== world.player.id && !heirs.includes(item.id))!;
    expect(codeOf(world, { type: 'setWill', wish: { kind: 'defeat', person: foe.id } })).toBe('WISH_NO_GRUDGE');
    new Sim(world, content).relate(world.player.id!, foe.id, { rivalry: 5000 });
    const next = die(must(world, { type: 'setWill', wish: { kind: 'defeat', person: foe.id } }));
    const sim = new Sim(next, content);
    sim.emit('combat', [next.player.id!, foe.id], { mode: 'hostile', sides: [[next.player.id!], [foe.id]], result: 'win', killed: [] });
    settleCharge(sim);
    expect(sim.events.at(-1)!.type).toBe('wish_fulfilled');

    const again = elder().world;
    const ruin = again.ruins[0].id;
    const after = die(must(again, { type: 'setWill', wish: { kind: 'ruin', ruin } }));
    const sim2 = new Sim(after, content);
    sim2.emit('ruin_explored', [after.player.id!], { ruin, outcome: 'lore' });
    settleCharge(sim2);
    expect(after.player.charge).toBeNull();
  });

  it('办不成就作罢；接手者去世也作罢', () => {
    const { world } = elder();
    const ruin = world.ruins[0].id;
    const next = die(must(world, { type: 'setWill', wish: { kind: 'ruin', ruin } }));
    const gone = structuredClone(next);
    gone.ruins[0].status = 'collapsed';
    const sim = new Sim(gone, content);
    settleCharge(sim);
    expect([gone.player.charge, sim.events.at(-1)!.type]).toEqual([null, 'wish_lapsed']);
    const sim2 = new Sim(next, content);
    resolveDeaths(sim2, [{ person: player(next), cause: 'age' }]);
    expect(next.player.charge).toBeNull();
    expect(sim2.events.some((event) => event.type === 'wish_lapsed')).toBe(true);
  });

  it('退隐时以当场选的人为准，遗愿交给对方', () => {
    const { world, heirs } = elder();
    for (const id of heirs) world.people[id].born = Math.min(world.people[id].born, world.month - 200);
    let next = must(world, { type: 'setHeir', heir: heirs[1] });
    next = must(next, { type: 'setWill', wish: { kind: 'ruin', ruin: next.ruins[0].id } });
    next = must(next, { type: 'retire', successor: heirs[0] });
    expect(next.player.id).toBe(heirs[0]);
    expect(next.player.charge?.wish.kind).toBe('ruin');
  });

  it('可选的遗愿都办得成', () => {
    const { world } = elder();
    const choices = wishChoices(new Sim(world, content), player(world));
    expect(choices.length).toBeGreaterThan(0);
    for (const wish of choices) must(world, { type: 'setWill', wish });
  });

  it('晚年授课减半，并传指名的那一招', () => {
    const { world } = elder();
    const me = player(world);
    const technique = content.techniques.find((item) => me.techniques.includes(item.id))!;
    const pupil = world.people.find((item) => item.died === null && item.id !== me.id && new Sim(world, content).age(item) >= 240)!;
    pupil.loc = me.loc;
    pupil.captive = null;
    pupil.techniques = [];
    me.skills[technique.skill] = 500;
    pupil.skills[technique.skill] = technique.minXp;
    const next = must(world, { type: 'teach', student: pupil.id, skill: technique.skill, technique: technique.id });
    expect(next.people[pupil.id].activity).toMatchObject({ kind: 'learn', total: 6, technique: technique.id });
    sound(next);
  });

  it('旧存档补上空白，能继续推进', () => {
    const world = newWorld('old');
    const old = structuredClone(world) as unknown as { engine: string; player: Record<string, unknown> };
    old.engine = '1.14.0';
    delete old.player.heir;
    delete old.player.will;
    delete old.player.charge;
    const fresh = upgrade(old as unknown as World);
    expect(fresh.engine).toBe(ENGINE_VERSION);
    expect([fresh.player.heir, fresh.player.will, fresh.player.charge]).toEqual([null, null, null]);
    sound(run(fresh, 12));
  });
});
