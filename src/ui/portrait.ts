import { PORTRAIT_PARTS } from '../content/portraits';
import { ageOf } from '../engine/sim';
import type { Content, Person, World } from './model';
import type { MarkKind, PortraitPart, Role, Slot } from './portrait-parts';

/**
 * 木偶像：从零件拼出一个人的样子。只读世界，不改动它，也不用游戏的随机流。
 * 零件的格式见 portrait-parts.ts，说明见 docs/PORTRAITS.md。
 */
export interface Shape {
  d: string; fill?: string; stroke?: string; width: number; dash?: readonly number[];
  /** 只画在身体以内。 */
  clip: boolean;
  /** 先放大再平移：[横向倍数, 纵向倍数, 横移, 纵移]。 */
  at: readonly [number, number, number, number];
}
export interface Look { shapes: Shape[]; body: string; head: { y: number; scale: number }; label: string }
export interface Sight { seen: boolean; exact: boolean }
export const CANVAS = { width: 120, height: 160 } as const;

const COLOR: Record<Exclude<Role, 'hair'>, string> = { wood: '#e6c79c', 'wood-shade': '#c59d6b', cloth: '#1d2f52', thread: '#eef1ec', ink: '#2a2430', accent: '#a83a3a' };
/** 发色只取漆与墨的深色；白发略深于纸面，免得看不见。 */
const DYES = ['#22252d', '#3d2c28', '#2c3742'] as const;
const WHITE = '#d3d8dc';
const YEAR = 12;
const GROWN = 18 * YEAR;
/** 每个特征有八成来自父母。 */
const INHERIT = 80;

function hash(...keys: readonly (string | number)[]): number {
  let value = 2166136261;
  for (const char of keys.join('\u0000')) value = Math.imul(value ^ char.charCodeAt(0), 16777619);
  value = Math.imul(value ^ (value >>> 16), 0x85ebca6b);
  value = Math.imul(value ^ (value >>> 13), 0xc2b2ae35);
  return (value ^ (value >>> 16)) >>> 0;
}

type Trait = 'hair' | 'eyes' | 'mouth' | 'dye';
const origins = new WeakMap<World, Map<string, number>>();
/** 这个特征最早出自哪位先人；没有从父母那里继承时就是自己。 */
export function originOf(world: World, id: number, trait: Trait): number {
  let known = origins.get(world);
  if (known === undefined) origins.set(world, (known = new Map()));
  const key = `${trait}${id}`;
  let origin = known.get(key);
  if (origin === undefined) {
    // 父母的编号总比子女小，只往小处找，坏数据也不会绕圈。
    const parents = (world.people[id]?.parents ?? []).filter((parent) => parent < id && world.people[parent] !== undefined);
    const roll = hash(world.seed, id, trait);
    origin = parents.length > 0 && roll % 100 < INHERIT ? originOf(world, parents[(roll >>> 8) % parents.length], trait) : id;
    known.set(key, origin);
  }
  return origin;
}

/** 每件零件各自抽签，取最大的：以后添了新零件，只有抽中新零件的人会变样。 */
function pick(parts: readonly PortraitPart[], ...keys: readonly (string | number)[]): PortraitPart | undefined {
  let winner: PortraitPart | undefined;
  let top = -1;
  for (const part of parts) {
    const value = hash(part.id, ...keys);
    if (value > top) [winner, top] = [part, value];
  }
  return winner;
}

const mix = (from: string, to: string, share: number): string => `#${[1, 3, 5].map((at) => Math.round(parseInt(from.slice(at, at + 2), 16) * (1 - share) + parseInt(to.slice(at, at + 2), 16) * share).toString(16).padStart(2, '0')).join('')}`;
/** 头发白了几成，0 至 1。四十五到六十岁之间开始，约二十五年后全白。 */
export function greyness(world: World, person: Person): number {
  const onset = 45 * YEAR + (hash(world.seed, person.id, 'grey') % (15 * YEAR + 1));
  return Math.min(1, Math.max(0, (ageOf(world, person) - onset) / (25 * YEAR)));
}
const stage = (years: number): string => (years < 3 ? '婴孩' : years < 10 ? '孩童' : years < 18 ? '少年' : years < 30 ? '青年' : years < 60 ? '中年' : '老人');
const oval = (y: number, rx: number, ry: number): string => `M${60 - rx} ${y}A${rx} ${ry} 0 1 1 ${60 + rx} ${y}A${rx} ${ry} 0 1 1 ${60 - rx} ${y}Z`;

export function look(world: World, content: Content, person: Person, { seen, exact }: Sight, parts: readonly PortraitPart[] = PORTRAIT_PARTS): Look {
  const { seed } = world;
  const age = ageOf(world, person);
  const grown = Math.min(1, Math.max(0, age / GROWN));
  const grey = greyness(world, person);
  const of = (slot: Slot): PortraitPart[] => parts.filter((part) => part.slot === slot);
  const feature = (slot: 'hair' | 'eyes' | 'mouth'): PortraitPart | undefined => pick(of(slot), seed, slot, originOf(world, person.id, slot));
  const hair = feature('hair');
  // 同族的人穿同一种衣纹；模组新增的家族还没有衣纹时，与没有家族的人一样。
  const own = of('pattern').filter((part) => part.clan === person.clan);
  const pattern = person.clan !== null && own.length > 0 ? pick(own, seed, person.clan) : pick(of('pattern').filter((part) => part.clan === null), seed, person.id);
  const mark = (kind: MarkKind, key: string | number): PortraitPart | undefined => pick(of('mark').filter((part) => part.id.startsWith(kind)), seed, key);
  const hurt = seen && person.injuries.some((item) => item.area === 'head');
  const awake = seen ? world.awakenings.find((item) => item.person === person.id && item.active) : undefined;
  const tired = exact && person.stress >= 700;

  const round = (value: number): number => Math.round(value * 100) / 100;
  // 孩子的身体矮得多，头只小一点。脚始终站在 y = 156。
  const [wide, tall, scale] = [0.74 + 0.26 * grown, 0.46 + 0.54 * grown, 0.8 + 0.2 * grown].map(round);
  const neck = round(156 - 78 * tall);
  const bodyAt = [wide, tall, round(60 * (1 - wide)), round(156 * (1 - tall))] as const;
  const headAt = [scale, scale, round(60 * (1 - scale)), round(neck - 78 * scale)] as const;
  const still = [1, 1, 0, 0] as const;
  const x = (value: number): number => round(60 + (value - 60) * wide);
  const y = (value: number): number => round(156 + (value - 156) * tall);
  const body = `M${x(60)} ${y(74)}C${x(74)} ${y(74)} ${x(82)} ${y(79)} ${x(83)} ${y(90)}C${x(84)} ${y(112)} ${x(85.5)} ${y(134)} ${x(87)} ${y(151)}C${x(87)} ${y(154.5)} ${x(84)} 156 ${x(80)} 156H${x(40)}C${x(36)} 156 ${x(33)} ${y(154.5)} ${x(33)} ${y(151)}C${x(34.5)} ${y(134)} ${x(36)} ${y(112)} ${x(37)} ${y(90)}C${x(38)} ${y(79)} ${x(46)} ${y(74)} ${x(60)} ${y(74)}Z`;

  const dye = mix(DYES[hash(seed, 'dye', originOf(world, person.id, 'dye')) % DYES.length], WHITE, grey);
  const paint = (role: Role | undefined): string | undefined => (role === undefined ? undefined : role === 'hair' ? dye : COLOR[role]);
  const shapes: Shape[] = [];
  const add = (at: Shape['at'], d: string, fill?: Role, stroke?: Role, width = 1.5, clip = false): void => void shapes.push({ d, fill: paint(fill), stroke: paint(stroke), width, clip, at });
  const lay = (part: PortraitPart | undefined, at: Shape['at'], behind = false, clip = false): void => {
    for (const item of part?.layers ?? []) {
      if ((item.behind ?? false) !== behind) continue;
      shapes.push({ d: item.d, fill: paint(item.fill), stroke: paint(item.stroke), width: item.width ?? 1.5, dash: item.dash?.split(' ').map(Number), clip, at });
    }
  };

  lay(hair, headAt, true);
  add(still, body, 'cloth');
  // 衣纹不随身体缩放，孩子的衣服只是用布少些，针脚一样大。
  lay(pattern, still, false, true);
  // 交领与木底座。
  add(bodyAt, 'M45 72L60 99L75 72Z', 'wood', undefined, 0, true);
  add(bodyAt, 'M45.5 72L63 104M74.5 72L60 98', undefined, 'cloth', 6.4, true);
  add(bodyAt, 'M42.5 73.5L60.3 105.5M77.5 73.5L63.4 98.6', undefined, 'thread', 1.2, true);
  add(still, 'M20 151.5H100V160H20Z', 'wood-shade', undefined, 0, true);
  add(headAt, oval(48, 32, 32), 'wood');
  add(headAt, 'M91.2 42C94 62 80 81 58 79.9C76 77 89 62 91.2 42Z', 'wood-shade');
  lay(feature('eyes'), headAt);
  if (tired) add(headAt, 'M43 59.8C45.5 61.6 49 61.6 51.5 59.8M68.5 59.8C71 61.6 74.5 61.6 77 59.8', undefined, 'wood-shade', 1.5);
  lay(feature('mouth'), headAt);
  lay(hair, headAt);
  if (awake !== undefined) lay(mark('mark-awakened', awake.path), headAt);
  if (hurt) lay(mark('mark-bandage', person.id), headAt);

  const label = [
    `${person.name}的木偶像`, stage(Math.floor(age / YEAR)), ...(grey >= 0.9 ? ['满头白发'] : grey >= 0.3 ? ['头发花白'] : []), ...(pattern === undefined ? [] : [`衣上是${pattern.name}`]),
    ...(hurt ? ['头上缠着绷带'] : []), ...(awake === undefined ? [] : [`脸上有${content.paths.find((path) => path.id === awake.path)?.name ?? '觉醒'}的印记`]), ...(tired ? ['面带倦色'] : []),
  ].join('，');
  return { shapes, body, head: { y: round(neck - 30 * scale), scale }, label };
}
