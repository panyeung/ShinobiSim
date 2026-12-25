import { findPath } from '../engine/sim';
import type { Collection } from '../engine/content';
import { CAREERS, type CareerId, type GameEvent, type World } from '../engine/types';
import { hereOf, viewOf, type Content } from '../engine/registry';
import { LORE_GROUPS, LORE_KINDS } from '../mods/limits';
import type { Mod } from '../mods/schema';
import { isThingKind, namedThings, scopeKnown, scopeOf, type ThingKind } from '../mods/things';
import { han, lived } from './biography';
import { RANK, type Names } from './text';

/**
 * 风物志：条目是 content/lore/ 里的数据，知道多少由世界、自己与先人的经历当场算出，从不存盘。
 */
export const GROUPS = LORE_GROUPS;
export type Group = (typeof GROUPS)[number];
export const KINDS = LORE_KINDS;
export type Kind = keyof typeof KINDS;

export interface Vocabulary {
  visited: string;
  lived: { province: string; months: number };
  clan: { id: string; met: number };
  rank: { career: CareerId; at: number };
  technique: string;
  knowledge: string;
  ruin: { id: string; how: 'heard' | 'explored' | 'opened' };
  realm: string;
  creature: { id: string; how: 'met' | 'slain' };
  artifact: string;
  pact: string;
  path: string;
  age: number;
  generation: number;
}
export type Word = keyof Vocabulary;
export type Leaf = { [K in Word]: Record<K, Vocabulary[K]> }[Word];
export type Known = Leaf | { any: Leaf[] } | { all: Leaf[] };
export interface LorePart { text: string; known?: Known }
export interface LoreDef { id: string; about: string | null; title: string; group: Group; parts: LorePart[] }

/** 自己与走过的先人合在一起的见闻。 */
export interface Experience {
  generation: number;
  /** 活得最久的一位活了几个月。 */
  age: number;
  /** 到过的省，与在那里前后住过的月数。 */
  lived: Map<string, number>;
  /** 各家族认得几个人。 */
  clans: Map<string, number>;
  ranks: Map<string, number>;
  techniques: Set<string>;
  knowledge: Set<string>;
  /** 遗迹：1 听说过，2 探过，3 亲手打开过。 */
  ruins: Map<string, number>;
  realms: Set<string>;
  /** 异兽：1 打过照面，2 亲手杀死。 */
  creatures: Map<string, number>;
  artifacts: Set<string>;
  /** 立过的契约与走过的觉醒之路。 */
  pacts: Set<string>;
  paths: Set<string>;
}

const raise = (map: Map<string, number>, key: string, value: number): void => void map.set(key, Math.max(map.get(key) ?? 0, value));
interface Stay { province: string; from: number; to: number }

/** 一个人先后住在哪里。只有受控时的行程写进编年史，此前按家乡算。 */
function stays(world: World, content: Content, id: number, own: readonly GameEvent[]): { stays: Stay[]; passed: string[] } {
  const person = world.people[id];
  const provinceOf = (settlement: unknown): string | undefined => world.settlements.find((item) => item.id === settlement)?.province;
  const over = own.find((event) => event.type === 'control_changed' && event.who[0] === id)?.month ?? person.died ?? world.month;
  const end = world.player.id === id ? world.month : Math.min(over, person.died ?? over);
  const path = own.filter((event) => event.month <= end);
  const trip = path.find((event) => event.type === 'travel_started');
  const birth = path.find((event) => event.type === 'birth' && event.who[0] === id);
  const arrival = path.find((event) => event.type === 'newcomer');
  const homes = content.settlements.filter((item) => item.clan === person.clan).map((item) => item.province);
  const fits = (home: string): boolean => trip !== undefined && home !== trip.data.to && findPath(content, home, String(trip.data.to))?.months === trip.data.months;
  const here = person.loc.startsWith('p') ? person.loc : undefined;
  const home = (birth === undefined ? arrival === undefined ? undefined : provinceOf(arrival.data.settlement) : String(birth.data.province))
    ?? (trip === undefined ? here : homes.find(fits)) ?? homes[0] ?? here;
  const out: Stay[] = [];
  const passed: string[] = [];
  let at: string | undefined = home;
  let since = person.born;
  const move = (province: string | undefined, month: number): void => {
    if (at === province) return;
    if (at !== undefined) out.push({ province: at, from: since, to: month });
    at = province;
    since = month;
  };
  let from = home;
  for (const event of path) {
    if (event.type === 'travel_started') {
      from = at ?? from;
      move(undefined, event.month);
    } else if (event.type === 'arrived') {
      const to = String(event.data.province);
      if (from !== undefined && from !== to) passed.push(...(findPath(content, from, to)?.path ?? []));
      move(to, event.month);
    } else if (event.type === 'sentenced' && event.who[0] === id) move(provinceOf(event.data.settlement), event.month);
  }
  // 行程半途而废时没有「抵达」，以眼下所在为准。
  if (world.player.id === id && here !== undefined && person.activity?.kind !== 'travel') move(here, world.month);
  if (at !== undefined) out.push({ province: at, from: since, to: end });
  return { stays: out, passed };
}

function gather(world: World, content: Content, events: readonly GameEvent[]): Experience {
  const souls = lived(events);
  if (world.player.id !== null) souls.add(world.player.id);
  const x: Experience = {
    generation: souls.size, age: 0, lived: new Map(), clans: new Map(), ranks: new Map(), techniques: new Set(), ruins: new Map(), realms: new Set(), creatures: new Map(), artifacts: new Set(), pacts: new Set(), paths: new Set(),
    knowledge: new Set(content.knowledge.filter((item) => item.initial).map((item) => item.id)),
  };
  /** 打过交道的人。人死后关系会从世界里消失，所以也看编年史里同在一件事中的人和血亲。 */
  const met = new Set<number>();
  const own = new Map<number, GameEvent[]>([...souls].map((id) => [id, []]));
  const learned: { knowledge: string; settlement: unknown; month: number }[] = [];
  for (const event of events) {
    const { type, data } = event;
    let mine = false;
    for (const id of event.who) if (souls.has(id)) {
      own.get(id)!.push(event);
      mine = true;
    }
    if (type === 'knowledge_taught' || type === 'knowledge_invented' || type === 'knowledge_archived') {
      if (mine) x.knowledge.add(String(data.knowledge));
      else learned.push({ knowledge: String(data.knowledge), settlement: data.settlement, month: event.month });
    }
    if (!mine) continue;
    for (const id of event.who) met.add(id);
    if (type === 'ruin_explored') raise(x.ruins, String(data.ruin), 2);
    else if (type === 'ruin_opened') raise(x.ruins, String(data.ruin), 3);
    else if (type === 'rumor' && data.topic === 'ruin' && souls.has(event.who[0])) raise(x.ruins, String(data.subject), 1);
    else if (type === 'realm_entered') x.realms.add(String(data.realm));
    else if (type === 'creature_encounter') raise(x.creatures, String(data.creature), 1);
    else if (type === 'creature_slain') raise(x.creatures, String(data.creature), 2);
    else if (type === 'awakening') x.paths.add(String(data.path));
    else if (type === 'pact_made') {
      x.pacts.add(String(data.kind));
      if (String(data.patron).startsWith('x')) raise(x.creatures, String(data.patron), 1);
    } else if (type === 'artifact_found' || type === 'artifact_moved') x.artifacts.add(String(data.artifact));
  }
  const homes: Stay[] = [];
  for (const [id, events] of own) {
    const person = world.people[id];
    if (person === undefined) continue;
    const { stays: list, passed } = stays(world, content, id, events);
    homes.push(...list);
    for (const province of passed) raise(x.lived, province, 0);
    for (const item of list) x.lived.set(item.province, (x.lived.get(item.province) ?? 0) + Math.max(0, item.to - item.from));
    x.age = Math.max(x.age, (list.at(-1)?.to ?? world.month) - person.born);
    for (const item of person.careers) raise(x.ranks, item.career, item.rank);
    for (const item of person.techniques) x.techniques.add(item);
    for (const item of person.beliefs) if (item.topic === 'ruin') raise(x.ruins, item.subject, 1);
  }
  for (const item of world.pacts) if (souls.has(item.partner)) x.pacts.add(item.kind);
  for (const item of world.awakenings) if (souls.has(item.person)) x.paths.add(item.path);
  for (const item of world.artifacts) if (item.holder.kind === 'person' && souls.has(item.holder.id)) x.artifacts.add(item.id);
  for (const item of world.knowledge) if (item.carriers.some((id) => souls.has(id))) x.knowledge.add(item.id);
  // 到了当地就看得见遗迹；别处的靠传闻，传闻久了会忘。
  for (const item of world.ruins) if (x.lived.has(item.province)) raise(x.ruins, item.id, 1);
  // 一地有人懂得的事，此后还在那里的人都会听说。
  const where = new Map(world.settlements.map((item) => [item.id as unknown, item.province]));
  for (const { knowledge, settlement, month } of learned) if (!x.knowledge.has(knowledge) && homes.some((item) => item.province === where.get(settlement) && item.to >= month)) x.knowledge.add(knowledge);
  for (const key of Object.keys(world.relations)) {
    const cut = key.indexOf('>');
    const [a, b] = [Number(key.slice(0, cut)), Number(key.slice(cut + 1))];
    if (souls.has(a)) met.add(b);
    else if (souls.has(b)) met.add(a);
  }
  for (const person of world.people) {
    if (souls.has(person.id)) for (const id of person.parents) met.add(id);
    else if (person.parents.some((id) => souls.has(id))) met.add(person.id);
  }
  for (const id of met) {
    const clan = world.people[id]?.clan ?? null;
    if (clan !== null && !souls.has(id)) x.clans.set(clan, (x.clans.get(clan) ?? 0) + 1);
  }
  return x;
}

let last: { world: World; events: readonly GameEvent[]; month: number; revision: number; count: number; value: Experience } | null = null;
/** 见闻只在世界变动后重算一次。 */
export function experience(world: World, content: Content, events: readonly GameEvent[]): Experience {
  if (last === null || last.world !== world || last.events !== events || last.month !== world.month || last.revision !== world.revision || last.count !== events.length) {
    last = { world, events, month: world.month, revision: world.revision, count: events.length, value: gather(world, viewOf(content, hereOf(world)), events) };
  }
  return last.value;
}

/** 参数的样子：某类内容的编号、范围内的整数，或几个词里的一个。检查与写作说明都由此而来。 */
export type Shape = { ref: Collection } | { from: number; to: number } | { words: readonly string[] };
export interface WordSpec<T> {
  /** 给写作者看的解释。 */
  note: string;
  shape: Shape | { [K in keyof T]: Shape };
  example: T;
  met: (x: Experience, value: T) => boolean;
  /** 怎样才会知道，写成半句话。 */
  hint: (names: Names, value: T) => string;
}
const span = (months: number): string => (months % 12 === 0 ? `${months === 24 ? '两' : han(months / 12)}年` : `${months === 2 ? '两' : han(months)}个月`);
const RUIN = { heard: 1, explored: 2, opened: 3 } as const;

export const WORDS: { [K in Word]: WordSpec<Vocabulary[K]> } = {
  visited: { note: '到过某省，路过也算', shape: { ref: 'provinces' }, example: 'p4', met: (x, id) => x.lived.has(id), hint: (names, id) => `去一趟${names.place(id)}` },
  lived: {
    note: '在某省前后住满几个月', shape: { province: { ref: 'provinces' }, months: { from: 1, to: 600 } }, example: { province: 'p4', months: 12 },
    met: (x, { province, months }) => (x.lived.get(province) ?? 0) >= months, hint: (names, { province, months }) => `在${names.place(province)}住满${span(months)}`,
  },
  clan: {
    note: '认得某家族的几个人；自家人也算', shape: { id: { ref: 'clans' }, met: { from: 1, to: 20 } }, example: { id: 'c3', met: 3 },
    met: (x, { id, met }) => (x.clans.get(id) ?? 0) >= met, hint: (names, { id, met }) => `结识${names.clan(id)}的${met === 2 ? '两' : han(met)}个人`,
  },
  rank: {
    note: '在某个行当做到第几级，最高三级', shape: { career: { words: CAREERS }, at: { from: 1, to: 3 } }, example: { career: 'healer', at: 2 },
    met: (x, { career, at }) => (x.ranks.get(career) ?? 0) >= at, hint: (names, { career, at }) => `做到${RANK[at]}${names.career(career)}`,
  },
  technique: { note: '学会某一招', shape: { ref: 'techniques' }, example: 't09', met: (x, id) => x.techniques.has(id), hint: (names, id) => `学会「${names.technique(id)}」` },
  knowledge: { note: '所在之地有人懂得某项知识，或自己懂得', shape: { ref: 'knowledge' }, example: 'k05', met: (x, id) => x.knowledge.has(id), hint: (names, id) => `到一个有人懂得「${names.knowledge(id)}」的地方` },
  ruin: {
    note: '遗迹：heard 听说过它的情况，explored 探过，opened 亲手打开封印', shape: { id: { ref: 'ruins' }, how: { words: Object.keys(RUIN) } }, example: { id: 'u1', how: 'explored' },
    met: (x, { id, how }) => (x.ruins.get(id) ?? 0) >= RUIN[how], hint: (names, { id, how }) => (how === 'heard' ? `打听到${names.ruin(id)}的情况` : how === 'explored' ? `亲自探一次${names.ruin(id)}` : `亲手打开${names.ruin(id)}的封印`),
  },
  realm: { note: '进入过某个灵界', shape: { ref: 'realms' }, example: 'e1', met: (x, id) => x.realms.has(id), hint: (names, id) => `踏入${names.realm(id)}` },
  creature: {
    note: '异兽：met 交过手或立过约，slain 亲手杀死', shape: { id: { ref: 'creatures' }, how: { words: ['met', 'slain'] } }, example: { id: 'x1', how: 'met' },
    met: (x, { id, how }) => (x.creatures.get(id) ?? 0) >= (how === 'met' ? 1 : 2), hint: (names, { id, how }) => (how === 'met' ? `与${names.creature(id)}打过照面` : `亲手杀死${names.creature(id)}`),
  },
  artifact: { note: '拿到过某件文物，后来失去也算', shape: { ref: 'artifacts' }, example: 'a5', met: (x, id) => x.artifacts.has(id), hint: (names, id) => `亲手拿到${names.artifact(id)}` },
  pact: { note: '立过某种契约，后来断了也算', shape: { ref: 'pacts' }, example: 'beast_bond', met: (x, id) => x.pacts.has(id), hint: (names, id) => `立一回${names.pact(id)}` },
  path: { note: '走过某条觉醒之路', shape: { ref: 'paths' }, example: 'spirit', met: (x, id) => x.paths.has(id), hint: (names, id) => `走上${names.path(id)}` },
  age: { note: '自己活到多少岁，单位是年', shape: { from: 7, to: 90 }, example: 40, met: (x, years) => x.age >= years * 12, hint: (_names, years) => `活到${han(years)}岁` },
  generation: { note: '故事传到第几代，自己算在内', shape: { from: 2, to: 9 }, example: 2, met: (x, count) => x.generation >= count, hint: (_names, count) => `把故事传到第${han(count)}代` },
};

const leaf = (item: Leaf): [WordSpec<unknown>, unknown] => {
  const [word, value] = Object.entries(item)[0] as [Word, unknown];
  return [WORDS[word] as WordSpec<unknown>, value];
};
const leafMet = (x: Experience, item: Leaf): boolean => { const [spec, value] = leaf(item); return spec.met(x, value); };
export const isKnown = (x: Experience, known: Known | undefined): boolean =>
  (known === undefined ? true : 'any' in known ? known.any.some((item) => leafMet(x, item)) : 'all' in known ? known.all.every((item) => leafMet(x, item)) : leafMet(x, known));

/** 怎样才会知道更多，用平常话说。 */
export function hint(names: Names, known: Known): string {
  const one = (item: Leaf): string => { const [spec, value] = leaf(item); return spec.hint(names, value); };
  return `${'any' in known ? known.any.map(one).join('，或者') : 'all' in known ? known.all.map(one).join('，并且') : one(known)}，会知道得更多。`;
}

const mapKnown = (known: Known, change: (item: Leaf) => Leaf): Known => ('any' in known ? { any: known.any.map(change) } : 'all' in known ? { all: known.all.map(change) } : change(known));

/** 内置的条目加上模组的；写同一样东西的，用模组的那篇，后装的优先。 */
export function withMods(entries: readonly LoreDef[], mods: readonly Mod[]): readonly LoreDef[] {
  const added = mods.flatMap((mod) => {
    const scope = scopeOf(mod);
    return mod.definitions.flatMap((item): LoreDef[] => {
      if (item.type !== 'lore') return [];
      const [kind, id] = (item.about ?? '').split(':');
      return [{
        id: `${mod.manifest.id}:${item.id}`, about: item.about !== null && isThingKind(kind) ? `${kind}:${scope(kind, id)}` : item.about, title: item.title, group: item.group,
        parts: item.parts.map((part) => (part.known === undefined ? part : { ...part, known: mapKnown(part.known as Known, (leaf) => scopeKnown(leaf, scope)) })) as LorePart[],
      }];
    });
  });
  if (added.length === 0) return entries;
  const last = new Map([...entries, ...added].map((item) => [item.about ?? item.id, item]));
  return [...last.values()];
}

/** 新添的异兽、秘境、制度、学问、地方、家族、契约与觉醒之路不是每个世界都有。写这个世界没有的东西的篇目不列，等不到的段落也略去。 */
export function fitting(world: World, whole: Content, entries: readonly LoreDef[]): readonly LoreDef[] {
  const content = viewOf(whole, hereOf(world));
  const ids = (items: readonly { id: string }[]): ReadonlySet<string> => new Set(items.map((item) => item.id));
  const ruins = content.ruins.filter((item) => world.ruins.some((other) => other.id === item.id));
  const realms = content.realms.filter((item) => world.realms.some((other) => other.id === item.id));
  const here: Record<ThingKind, ReadonlySet<string>> = {
    techniques: new Set(content.techniques.map((item) => item.id)), creatures: new Set(world.creatures.map((item) => item.id)),
    ruins: new Set(ruins.map((item) => item.id)), realms: new Set(realms.map((item) => item.id)),
    artifacts: new Set([...ruins.flatMap((item) => [item.held, item.relic]), ...realms.map((item) => item.relic)].filter((id) => id !== null)),
    blueprints: new Set(world.blueprints), knowledge: new Set(world.knowledge.map((item) => item.id)),
    provinces: ids(content.provinces), settlements: ids(content.settlements), clans: ids(content.clans), bloodlines: ids(content.bloodlines), pacts: ids(content.pacts), paths: ids(content.paths),
  };
  const possible = (known: Known | undefined): Known | null | undefined => {
    if (known === undefined) return known;
    const ok = (item: Leaf): boolean => namedThings(item).every(({ kind, id }) => here[kind].has(id));
    if (!('any' in known)) return ('all' in known ? known.all.every(ok) : ok(known)) ? known : null;
    const left = known.any.filter(ok);
    return left.length === known.any.length ? known : left.length === 0 ? null : left.length === 1 ? left[0] : { any: left };
  };
  return entries.flatMap((entry) => {
    // 模组的编号里自己也有冒号，只在头一个冒号处分开。
    const [kind, ...rest] = (entry.about ?? '').split(':');
    if (isThingKind(kind) && !here[kind].has(rest.join(':'))) return [];
    const parts = entry.parts.flatMap((part) => { const known = possible(part.known); return known === null ? [] : known === part.known ? [part] : [{ text: part.text, known }]; });
    return [parts.length === entry.parts.length && parts.every((part, index) => part === entry.parts[index]) ? entry : { ...entry, parts }];
  });
}

/** x 为 null 时一切都看得见，用于全知视角。 */
export const openParts = (x: Experience | null, entry: LoreDef): boolean[] => entry.parts.map((part) => x === null || isKnown(x, part.known));
export const tally = (open: readonly boolean[]): string => {
  const known = open.filter(Boolean).length;
  return known === open.length ? `${known} 段，都知道了` : `知道 ${known} 段，共 ${open.length} 段`;
};
