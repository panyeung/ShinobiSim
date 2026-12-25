import { ageOf, inRealm, present, relationOf, traveling, type Sim } from '../engine/sim';
import { AXES, CAREERS, type Axis, type CareerId, type Contract, type GameEvent, type Person, type World } from '../engine/types';
import { childrenOf, partnerOf } from '../engine/systems/family';
import { LINE_WORDS, type LineEntry, type LineKind, type When } from '../mods/line-words';
import { errandDef } from '../engine/errand';
import type { Mod } from '../mods/schema';
import { scopeOf, type ThingKind } from '../mods/things';
import { stageOf } from './image-spec';
import type { Names } from './text';

export { LINE_SLOTS, LINE_WORDS, type LineEntry, type LineKind, type When, type WordSpec } from '../mods/line-words';

/**
 * 按处境挑短句：人物说的话（talk）、此时此地（scenes）与合约的缘由（jobs）。句子当场选出，从不存盘。写法与原因见 docs/LINES.md。
 * 条件与槽位的登记在 src/mods/line-words.ts，模组也要用。
 */
/** 此刻成立的条件：每个条件词此刻满足哪些取值。 */
export type Facts = Record<string, readonly string[]>;

/** 哪些条件词指名了东西。 */
const NAMING: Record<string, ThingKind | undefined> = { creature: 'creatures', ruin: 'ruins', province: 'provinces', to: 'provinces' };
const joined = new WeakMap<readonly Mod[], Map<LineKind, readonly LineEntry[]>>();
/** 内置的句子加上模组带来的。结果记下来，同一局里总是同一个数组。 */
export function withMods(kind: LineKind, entries: readonly LineEntry[], mods: readonly Mod[]): readonly LineEntry[] {
  let known = joined.get(mods);
  if (known === undefined) joined.set(mods, (known = new Map()));
  let all = known.get(kind);
  if (all === undefined) {
    const added = mods.flatMap((mod) => {
      const sets = mod.definitions.flatMap((item) => (item.type === 'lines' && item.for === kind ? item.entries as LineEntry[] : []));
      if (sets.length === 0) return sets;
      const scope = scopeOf(mod);
      return sets.map(({ when, lines }) => ({ lines, when: Object.fromEntries(Object.entries(when).map(([word, value]) => [word, NAMING[word] === undefined ? value : scope(NAMING[word], String(value))])) }));
    });
    known.set(kind, (all = added.length === 0 ? entries : [...entries, ...added]));
  }
  return all;
}

// ---------- 此刻成立什么 ----------

const SOME = 1500;
const HIGH = 4000;
const STRESSED = 700;
const levels = (value: number): string[] => [...(value >= SOME ? ['some'] : []), ...(value >= HIGH ? ['high'] : []), ...(value <= -SOME ? ['low'] : [])];
export const seasonOf = (month: number): string => (month <= 2 || month === 12 ? 'winter' : month <= 5 ? 'spring' : month <= 8 ? 'summer' : 'autumn');
const flag = (value: boolean): string[] => (value ? ['true'] : []);
const healthOf = (person: Person): string[] => [...(person.injuries.length > 0 ? ['injured'] : []), ...(person.conditions.length > 0 ? ['ill'] : [])];
const postOf = (world: World, id: number): string[] => [...(world.offices.some((item) => item.holder === id) ? ['chief'] : []), ...(world.clans.some((item) => item.leader === id) ? ['clan_head'] : [])];

interface Recent { stamp: string; deaths: ReadonlySet<number>; fights: readonly GameEvent[]; chosen: Map<readonly LineEntry[], Map<string, Choice | null>> }
const recents = new WeakMap<World, Recent>();
/** 近一年的死讯与近半年的交手；世界变动后重算一次，同时清掉已经选好的句子。 */
function recentOf(world: World, events: readonly GameEvent[]): Recent {
  const stamp = `${world.month}/${world.revision}/${events.length}/${world.player.id}`;
  const old = recents.get(world);
  if (old?.stamp === stamp) return old;
  const deaths = new Set<number>();
  const fights: GameEvent[] = [];
  for (let index = events.length - 1; index >= 0 && world.month - events[index].month <= 12; index -= 1) {
    const event = events[index];
    if (event.type === 'death') deaths.add(event.id);
    else if (event.type === 'combat' && world.month - event.month <= 6) fights.push(event);
  }
  const fresh: Recent = { stamp, deaths, fights, chosen: new Map() };
  recents.set(world, fresh);
  return fresh;
}
const grieving = (person: Person, recent: Recent): boolean => person.memories.some((item) => recent.deaths.has(item.event));

function relationWords(sim: Sim, me: Person, other: Person): string[] {
  const out: string[] = [];
  const raised = (person: Person): number[] => [...person.parents, ...person.guardians];
  if (partnerOf(sim, me.id) === other.id) out.push('partner');
  if (raised(me).includes(other.id)) out.push('parent');
  if (raised(other).includes(me.id)) out.push('child');
  if (other.parents.some((id) => me.parents.includes(id))) out.push('sibling');
  const kin = out.length > 0;
  if (sim.w.mentors.includes(`${other.id}>${me.id}`)) out.push('teacher');
  if (sim.w.mentors.includes(`${me.id}>${other.id}`)) out.push('pupil');
  const bound = out.length > 0;
  if (me.clan !== null && me.clan === other.clan) out.push('clanmate');
  const [theirs, mine] = [relationOf(sim.w, other.id, me.id), relationOf(sim.w, me.id, other.id)];
  if (!kin && theirs.trust >= SOME && theirs.affection >= SOME) out.push('friend');
  if (theirs.rivalry >= SOME && theirs.affection < SOME) out.push('enemy');
  if (!bound && [...Object.values(theirs), ...Object.values(mine)].every((value) => Math.abs(value) < SOME)) out.push('stranger');
  return out;
}

const TALKING_AGE = 36;
/** 能不能听到此人说话：两人都在场、在同一处，对方已经会说话。 */
export const canTalk = (world: World, me: Person | null, other: Person): boolean =>
  me !== null && me.id !== other.id && present(me) && present(other) && me.loc === other.loc && ageOf(world, other) >= TALKING_AGE;

export function talkFacts(sim: Sim, events: readonly GameEvent[], me: Person, other: Person): Facts {
  const { w } = sim;
  const recent = recentOf(w, events);
  const theirs = relationOf(w, other.id, me.id);
  // 性情只有相处够久才看得出来，与人物资料里的规矩一样；看不出来时，话里也不透露。
  const known = relationOf(w, me.id, other.id).trust >= SOME;
  const temper = (key: Axis): string[] => (!known ? [] : other.temper[key] >= 6500 ? ['high'] : other.temper[key] <= 3500 ? ['low'] : []);
  const happened = new Set<string>();
  for (const { who, data } of recent.fights) {
    if (!who.includes(me.id) || !who.includes(other.id)) continue;
    const [ours, foes] = data.sides as number[][];
    if (ours.includes(me.id) === ours.includes(other.id)) happened.add('fought_beside');
    else if (data.result === 'win' || data.result === 'lose') happened.add((data.result === 'win' ? ours : foes).includes(me.id) ? 'lost_to_you' : 'beat_you');
  }
  if (childrenOf(sim, other.id).some((child) => child.died === null && w.month - child.born <= 6)) happened.add('new_child');
  const month = (w.month % 12) + 1;
  return {
    relation: relationWords(sim, me, other),
    trust: levels(theirs.trust), affection: levels(theirs.affection), rivalry: levels(theirs.rivalry), fear: levels(theirs.fear), obligation: levels(theirs.obligation),
    ...Object.fromEntries(AXES.map((key) => [key, temper(key)])),
    age: [stageOf(ageOf(w, other))], your_age: [stageOf(ageOf(w, me))],
    career: CAREERS.filter((id: CareerId) => other.careers.some((item) => item.career === id)), post: postOf(w, other.id),
    health: healthOf(other), your_health: healthOf(me),
    mood: [...(other.stress >= STRESSED ? ['stressed'] : []), ...(grieving(other, recent) ? ['grieving'] : [])],
    recent: [...happened],
    your_renown: [...(me.renown >= 60 ? ['known'] : []), ...(me.renown >= 200 ? ['famous'] : []), ...(me.renown <= -60 ? ['infamous'] : [])],
    at_war: flag(sim.atWar(other)), province: [me.loc], season: [seasonOf(month)], month: [String(month)],
  };
}

export function sceneFacts(sim: Sim, events: readonly GameEvent[], me: Person): Facts {
  const { w, c } = sim;
  const month = (w.month % 12) + 1;
  const realm = inRealm(me);
  const outside = !realm;
  const town = sim.mainSettlement(me.loc);
  const home = c.clans.find((item) => item.id === me.clan)?.home;
  const homeland = w.settlements.find((item) => item.id === home);
  const [here, own] = [town, homeland].map((item) => (item === undefined ? undefined : sim.nationOf(item.id)?.id));
  const land = homeland?.province === me.loc ? ['own_clan'] : here !== undefined && own !== undefined && here !== own ? ['foreign'] : [];
  const used = c.settlements.find((item) => item.id === town?.id)?.foodUsed ?? c.rules.villageFoodUsed;
  const beings = outside ? w.creatures.filter((item) => item.alive && item.province === me.loc).map((item) => item.id) : [];
  const ruins = outside ? w.ruins.filter((item) => item.province === me.loc && item.status !== 'collapsed').map((item) => item.id) : [];
  return {
    stay: me.captive !== null ? ['captive'] : realm ? ['realm'] : traveling(me) ? ['road'] : [],
    season: [seasonOf(month)], month: [String(month)],
    province: outside ? [me.loc] : [], land: outside ? land : [],
    at_war: flag(sim.atWar(me)),
    food: town === undefined ? [] : town.short ? ['short'] : town.stock.food >= used * 3 ? ['plenty'] : [],
    stress: me.stress >= STRESSED ? ['high'] : me.stress < 100 ? ['low'] : [],
    health: healthOf(me), mourning: flag(grieving(me, recentOf(w, events))),
    post: postOf(w, me.id), age: [stageOf(ageOf(w, me))],
    creature: beings.length > 0 ? ['any', ...beings] : [], ruin: ruins.length > 0 ? ['any', ...ruins] : [],
  };
}

/** 合约发布时就定下的事；接下之后也不变，所以同一份合约的缘由始终是同一句。 */
export function jobFacts(sim: Sim, { goal, issuer, created }: Contract): Facts {
  const month = (created % 12) + 1;
  return {
    kind: [goal.kind], resource: goal.kind === 'deliver' || goal.kind === 'escort' ? [goal.resource] : [],
    province: [sim.settlement(issuer).province], to: goal.kind === 'courier' ? [goal.province] : goal.kind === 'escort' ? [sim.settlement(goal.to).province] : [],
    season: [seasonOf(month)], month: [String(month)],
  };
}

// ---------- 挑选 ----------

/** 有些处境太特别，平常的话说出来会不对，只用写明了的条目。返回 null 表示没有限制。 */
export function gateOf(kind: LineKind, facts: Facts): { at: When; allows: (when: When) => boolean } | null {
  if (kind === 'scenes') {
    const stay = facts.stay[0];
    return stay === undefined ? null : { at: { stay }, allows: (when) => when.stay === stay };
  }
  if (kind === 'jobs') return { at: { kind: facts.kind[0] }, allows: (when) => when.kind === facts.kind[0] };
  if (facts.age.includes('child')) return { at: { age: 'child' }, allows: (when) => when.age === 'child' };
  if (facts.relation.includes('enemy')) return { at: { relation: 'enemy' }, allows: (when) => when.relation === 'enemy' || 'rivalry' in when };
  return null;
}
/** 必须一直有话可说的几种处境。每种至少要有一条只写了这些条件、两句以上的条目。 */
export const GATES: Readonly<Record<LineKind, readonly When[]>> = {
  talk: [{}, { age: 'child' }, { relation: 'enemy' }],
  scenes: [{}, { stay: 'road' }, { stay: 'captive' }, { stay: 'realm' }],
  jobs: Object.keys(LINE_WORDS.jobs.kind.values).map((kind) => ({ kind })),
};

export const holds = (when: When, facts: Facts): boolean => Object.entries(when).every(([word, value]) => facts[word]?.includes(String(value)) === true);
export const weightOf = (kind: LineKind, when: When): number => Object.keys(when).reduce((total, word) => total + (LINE_WORDS[kind][word]?.event === true ? 2 : 1), 0);
export const matching = (kind: LineKind, entries: readonly LineEntry[], facts: Facts): LineEntry[] => {
  const gate = gateOf(kind, facts);
  return entries.filter((entry) => holds(entry.when, facts) && (gate === null || gate.allows(entry.when)));
};

function hash(...keys: readonly (string | number)[]): number {
  let value = 2166136261;
  for (const char of keys.join('\u0000')) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
  return (value ^ (value >>> 16)) >>> 0;
}

export interface Choice { line: string; when: When }
/** 越具体的越先选，每一层有六成机会；平常话只在没有别的可说时才用。 */
const FIRST = 60;
/**
 * 挑一句。同一颗种子、同一个月、同一个人、同样的处境，结果总是一样。
 * 每句话只在单月或双月说，同一条里的句子交错开来，所以上个月说过的不会紧接着再说；两句以上的条目每个月都有话可用。
 */
export function choose(kind: LineKind, entries: readonly LineEntry[], facts: Facts, seed: string, month: number, who: number): Choice | null {
  const matched = matching(kind, entries, facts).map((entry) => ({ entry, weight: weightOf(kind, entry.when) }));
  if (matched.length === 0) return null;
  const turn = (entry: LineEntry): string[] => { const from = hash(seed, who, entry.lines[0]) + month; return entry.lines.filter((_, index) => (from + index) % 2 === 0); };
  let open = matched.map((item) => ({ ...item, lines: turn(item.entry) })).filter((item) => item.lines.length > 0);
  if (open.length === 0) open = matched.map((item) => ({ ...item, lines: item.entry.lines }));
  let tiers = [...new Set(open.map((item) => item.weight))].sort((a, b) => b - a);
  if (tiers.length > 1) tiers = tiers.filter((weight) => weight > 0);
  let tier = 0;
  while (tier < tiers.length - 1 && hash(seed, month, who, 'tier', tier) % 100 >= FIRST) tier += 1;
  const pool = open.filter((item) => item.weight === tiers[tier]).flatMap(({ entry, lines }) => lines.map((line) => ({ line, when: entry.when })));
  return pool[hash(seed, month, who, 'line') % pool.length];
}

const fillLine = (line: string, slots: Readonly<Record<string, string>>): string => line.replace(/\{(\w+)\}/g, (_, slot: string) => slots[slot] ?? '');

/** 每次重画都会问一遍，世界没变就不必重选。 */
function remembered(world: World, events: readonly GameEvent[], entries: readonly LineEntry[], key: string, make: () => Choice | null): Choice | null {
  const all = recentOf(world, events).chosen;
  let chosen = all.get(entries);
  if (chosen === undefined) all.set(entries, (chosen = new Map()));
  let choice = chosen.get(key);
  if (choice === undefined) chosen.set(key, (choice = make()));
  return choice;
}

/** 此人这个月对玩家说的话；不在一处、说不上话时为 null。 */
export function talkLine(sim: Sim, names: Names, events: readonly GameEvent[], entries: readonly LineEntry[], me: Person | null, other: Person): string | null {
  if (me === null || !canTalk(sim.w, me, other)) return null;
  const choice = remembered(sim.w, events, entries, `talk ${other.id}`, () => choose('talk', entries, talkFacts(sim, events, me, other), sim.w.seed, sim.w.month, other.id));
  return choice === null ? null : fillLine(choice.line, { you: me.name, me: other.name, place: names.place(me.loc) });
}

/** 玩家这个月身边的情景。 */
/** 编号像 q12，取其中的数字。 */
export function jobLine(sim: Sim, names: Names, entries: readonly LineEntry[], contract: Contract): string | null {
  const fillIn = (line: string, place: string): string => fillLine(line, { town: names.settlement(contract.issuer), place: names.place(place) });
  // 差事自己写明了缘由。
  if (contract.goal.kind === 'errand') {
    const why = errandDef(sim.c, contract.goal.errand)?.why ?? [];
    return why.length === 0 ? null : fillIn(why[hash(sim.w.seed, contract.id) % why.length], contract.goal.province);
  }
  const facts = jobFacts(sim, contract);
  const choice = choose('jobs', entries, facts, sim.w.seed, contract.created, Number(contract.id.replace(/\D/gu, '')));
  return choice === null ? null : fillIn(choice.line, facts.province[0]);
}

export function sceneLine(sim: Sim, names: Names, events: readonly GameEvent[], entries: readonly LineEntry[], me: Person | null): string | null {
  if (me === null || me.died !== null) return null;
  const choice = remembered(sim.w, events, entries, 'scene', () => choose('scenes', entries, sceneFacts(sim, events, me), sim.w.seed, sim.w.month, me.id));
  return choice === null ? null : fillLine(choice.line, { place: names.place(me.loc) });
}
