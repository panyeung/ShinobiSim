import { describe, expect, it } from 'vitest';
import { JOB_DATA } from '../../src/content/jobs';
import { SCENE_DATA } from '../../src/content/scenes';
import { TALK_DATA } from '../../src/content/talk';
import { relationKey, Sim } from '../../src/engine/sim';
import { choose, GATES, jobFacts, jobLine, sceneFacts, sceneLine, talkFacts, talkLine, type Facts, type LineEntry } from '../../src/ui/lines';
import { Names } from '../../src/ui/text';
import { content, locals, newWorld } from '../engine/helpers';

const setup = () => {
  const world = newWorld('lines');
  world.player.id ??= world.people.find((person) => person.died === null && world.month - person.born >= 300)!.id;
  const me = world.people[world.player.id];
  me.activity = null;
  const other = locals(world)[0];
  other.activity = null;
  return { world, me, other, sim: new Sim(world, content), names: new Names(world, content) };
};
const base = (): Facts => { const { sim, me, other } = setup(); return { ...talkFacts(sim, [], me, other), relation: ['partner'], season: ['winter'], age: ['adult'] }; };

describe('短句的挑选', () => {
  it('结果固定，接连两个月不重复', () => {
    const facts = base();
    for (let who = 0; who < 20; who += 1) {
      let last = '';
      for (let month = 0; month < 60; month += 1) {
        const line = choose('talk', TALK_DATA, facts, 'seed', month, who)!.line;
        expect(choose('talk', TALK_DATA, facts, 'seed', month, who)!.line).toBe(line);
        expect(line).not.toBe(last);
        last = line;
      }
    }
  });

  it('越具体的越常说，平常话让位', () => {
    const entries: LineEntry[] = [{ when: {}, lines: ['甲', '乙'] }, { when: { season: 'winter' }, lines: ['丙', '丁'] }, { when: { season: 'winter', relation: 'partner' }, lines: ['戊', '己'] }];
    const seen = Array.from({ length: 400 }, (_, month) => choose('talk', entries, base(), 's', month, 1)!.line);
    const times = (set: string): number => seen.filter((line) => set.includes(line)).length;
    expect(times('甲乙')).toBe(0);
    expect(times('戊己')).toBeGreaterThan(times('丙丁'));
    expect(times('丙丁')).toBeGreaterThan(0);
  });

  it('孩童、有怨的人、囚徒只用写明了的句子', () => {
    for (const [kind, data] of [['talk', TALK_DATA], ['scenes', SCENE_DATA]] as const) for (const gate of GATES[kind].slice(1)) {
      const { sim, me, other } = setup();
      const facts = { ...(kind === 'talk' ? talkFacts(sim, [], me, other) : sceneFacts(sim, [], me)), ...Object.fromEntries(Object.entries(gate).map(([word, value]) => [word, [String(value)]])) };
      for (let month = 0; month < 40; month += 1) expect(choose(kind, data, facts, 's', month, 1)!.when).toMatchObject(gate);
    }
  });

  it('委托缘由从发布到结束是同一句，只看发布时就定下的事', () => {
    const { world, me, sim, names } = setup();
    const contract = { id: 'q7', issuer: world.settlements[0].id, reward: 3, escrow: 3, created: 11, deadline: 20, taker: null, goal: { kind: 'courier' as const, province: 'p4' } };
    const line = jobLine(sim, names, JOB_DATA, contract);
    expect(line).toMatch(/^[^{}]+$/u);
    expect(jobFacts(sim, contract)).toMatchObject({ kind: ['courier'], to: ['p4'], resource: [], season: ['winter'], month: ['12'] });
    world.month += 5;
    expect(jobLine(sim, names, JOB_DATA, { ...contract, taker: me.id })).toBe(line);
    // 没有写到这一种合约，就不显示，也不拿别种的来用。
    expect(jobLine(sim, names, JOB_DATA.filter((entry) => entry.when.kind !== 'courier'), contract)).toBeNull();
    expect(new Set(Array.from({ length: 30 }, (_, id) => jobLine(sim, names, JOB_DATA, { ...contract, id: `q${id}` }))).size).toBeGreaterThan(1);
  });

  it('不在一处或不在场就听不到；没有信任时看不出性情', () => {
    const { world, me, other, sim, names } = setup();
    expect(talkLine(sim, names, [], TALK_DATA, me, other)).toMatch(/^[^{}]+$/u);
    expect(sceneLine(sim, names, [], SCENE_DATA, me)).toMatch(/^[^{}]+$/u);
    other.temper.caution = 9000;
    world.relations[relationKey(me.id, other.id)] = { trust: 0, affection: 0, fear: 0, obligation: 0, rivalry: 0 };
    expect(talkFacts(sim, [], me, other).caution).toEqual([]);
    world.relations[relationKey(me.id, other.id)].trust = 1500;
    expect(talkFacts(sim, [], me, other).caution).toEqual(['high']);
    other.captive = { by: me.id, since: 0 };
    expect(talkLine(sim, names, [], TALK_DATA, me, other)).toBeNull();
    expect(talkLine(sim, names, [], TALK_DATA, null, other)).toBeNull();
  });
});
