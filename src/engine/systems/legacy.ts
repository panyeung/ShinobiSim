import type { GameEvent, Person, Wish } from '../types';
import type { Sim } from '../sim';
import { MAX_EXPLORATIONS } from './supernatural';

/** 晚年交代后事：指定继承人、指名传授、立遗愿。只有受控角色做得到，旁人不受影响。 */
export const ELDER_AGE = 480;
/** 对一个人积怨到这个程度，才能把胜过对方托给后人。 */
export const GRUDGE = 2000;
const WISH_RENOWN = 60;
const WISH_RELIEF = 200;

/** 年满四十岁或重病。退隐与交代后事用同一道门槛。 */
export const isElder = (sim: Sim, person: Person): boolean => sim.age(person) >= ELDER_AGE || person.conditions.some((item) => item.severity >= 3);

export const wishTarget = (wish: Wish): string | number => (wish.kind === 'technique' ? wish.technique : wish.kind === 'ruin' ? wish.ruin : wish.person);

/** 眼下这件事还有没有办成的路。 */
function reachable(sim: Sim, wish: Wish): boolean {
  if (wish.kind === 'technique') return sim.living.some((person) => person.techniques.includes(wish.technique));
  if (wish.kind === 'ruin') return sim.w.ruins.some((ruin) => ruin.id === wish.ruin && ruin.status !== 'collapsed' && ruin.explorations < MAX_EXPLORATIONS);
  return sim.w.people[wish.person]?.died === null;
}

export function wishProblem(sim: Sim, actor: Person, wish: Wish): string | null {
  if (!reachable(sim, wish)) return 'WISH_UNREACHABLE';
  const { heir } = sim.w.player;
  if (wish.kind === 'technique' && heir !== null && sim.person(heir).techniques.includes(wish.technique)) return 'WISH_ALREADY_DONE';
  if (wish.kind === 'defeat' && (wish.person === actor.id || sim.relation(actor.id, wish.person).rivalry < GRUDGE)) return 'WISH_NO_GRUDGE';
  return null;
}

/** 立遗愿时可以挑的全部事情。 */
export function wishChoices(sim: Sim, actor: Person): Wish[] {
  const all: Wish[] = [
    ...sim.c.techniques.map((item): Wish => ({ kind: 'technique', technique: item.id })),
    ...sim.w.ruins.map((item): Wish => ({ kind: 'ruin', ruin: item.id })),
    ...sim.living.map((item): Wish => ({ kind: 'defeat', person: item.id })),
  ];
  return all.filter((wish) => wishProblem(sim, actor, wish) === null);
}

function fulfilled(me: Person, wish: Wish, events: readonly GameEvent[]): boolean {
  if (wish.kind === 'technique') return me.techniques.includes(wish.technique);
  if (wish.kind === 'ruin') return events.some((event) => event.type === 'ruin_explored' && event.who[0] === me.id && event.data.ruin === wish.ruin);
  return events.some((event) => {
    if (event.type !== 'combat' || event.data.mode !== 'hostile') return false;
    const [ours, theirs] = event.data.sides as number[][];
    const [won, lost] = event.data.result === 'win' ? [ours, theirs] : event.data.result === 'lose' ? [theirs, ours] : [[], []];
    return won.includes(me.id) && lost.includes(wish.person);
  });
}

const note = (sim: Sim, type: string, who: number, from: number, wish: Wish): void =>
  void sim.emit(type, [who, from], { kind: wish.kind, target: wishTarget(wish) }, 2);

/** 身上的遗愿：办成了给名声、减压力；办不成了记一句作罢，不扣东西。每个月与每条命令之后看一次。 */
export function settleCharge(sim: Sim, events: readonly GameEvent[] = sim.events): void {
  const { charge, id } = sim.w.player;
  if (charge === null || id === null) return;
  const me = sim.person(id);
  // 接下遗愿之前的事不算。
  const since = events.findLastIndex((event) => event.type === 'wish_received');
  if (fulfilled(me, charge.wish, events.slice(since + 1))) {
    sim.fame(me, WISH_RENOWN);
    sim.strain(me, -WISH_RELIEF);
    note(sim, 'wish_fulfilled', me.id, charge.from, charge.wish);
  } else if (!reachable(sim, charge.wish)) note(sim, 'wish_lapsed', me.id, charge.from, charge.wish);
  else return;
  sim.w.player.charge = null;
}

/** 换了受控角色：前一位没办完的遗愿随之作罢，立下的遗愿交给实际接手的人。 */
export function handOver(sim: Sim, previous: number | null, next: Person | null): void {
  const { player } = sim.w;
  const { will, charge } = player;
  Object.assign(player, { heir: null, will: null, charge: null });
  if (charge !== null && previous !== null) note(sim, 'wish_lapsed', previous, charge.from, charge.wish);
  if (will === null || next === null || previous === null) return;
  player.charge = { wish: will, from: previous, month: sim.w.month };
  note(sim, 'wish_received', next.id, previous, will);
  settleCharge(sim, []);
}
