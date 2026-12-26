import { BASE } from '../engine/content';
import { draw } from '../engine/rng';
import { settleChakra } from '../engine/systems/chakra';
import { ENGINE_LINE, ENGINE_VERSION, type ChakraTrait, type Crossroad, type LifeMark, type Person, type World } from '../engine/types';

const OLD = ['1.0.0', '1.1.0', '1.2.0', '1.3.0', '1.4.0', '1.5.0', '1.6.0', '1.7.0', '1.8.0', '1.9.0', '1.10.0', '1.11.0', '1.12.0', '1.13.0', '1.14.0'];
/** 1.13.0 起写下的世界带本线标记；在那之前的两条线格式相同。 */
const UNMARKED = OLD.slice(0, OLD.indexOf('1.13.0'));

/**
 * 1.13.0 起两条开发线各自升版本号，同号的格式并不相同。没有本线标记的新版本世界一律不认，
 * 包括 OLD 里 1.13.0 及以后的号。
 */
export function otherLine(world: unknown): boolean {
  const item = world as { engine?: unknown; line?: unknown } | null;
  return typeof item?.engine === 'string' && !UNMARKED.includes(item.engine) && item.line !== ENGINE_LINE;
}

/** 旧存档的人物补上查克拉。只由种子与人物编号决定，同一份存档每次补出来都一样。 */
function withChakra(seed: string, people: Person[]): Person[] {
  const done: Person[] = [];
  for (const old of people) {
    const counters: Record<string, number> = {};
    const roll = (bound: number): number => draw(seed, counters, `chakra-upgrade:${old.id}`, bound);
    const parents = old.parents.map((id) => done[id]).filter((item) => item !== undefined);
    const gene = (trait: ChakraTrait): [number, number] => {
      const slot = (parent: Person | undefined): number => (parent === undefined ? 3000 + roll(4001) : parent.genes[trait][roll(2)]);
      return [slot(parents[0]), slot(parents[1] ?? parents[0])];
    };
    // 只补缺少的字段：已经有查克拉的人原样保留。
    if (typeof old.volume === 'number') {
      done[old.id] = old;
      continue;
    }
    const person: Person = { ...old, genes: { ...old.genes, volume: gene('volume'), control: gene('control') }, volume: 0, control: 0, chakra: 0 };
    settleChakra(person);
    if (person.died !== null) person.chakra = 0;
    done[person.id] = person;
  }
  return done;
}

/**
 * 旧引擎写下的世界补上空白的初值即可继续，过去的历史不变。
 * 1.0.0 没有名声与人生事件；1.3.0 及以前都没有连环故事；1.4.0 及以前没有记下谁退隐过；
 * 1.8.0 及以前没有记下往事说的是哪一招、哪只异兽；1.9.0 及以前没有列出能办哪些制度，都是自带的六种；1.10.0 及以前没有列出有哪些省，都是自带的八省；1.11.0 及以前没有列出有哪些契约与觉醒之路；1.14.0 及以前不能交代后事。
 * 其余版本只是少几类内容与条件，格式不变。
 * 只补缺少的字段，不改动其他内容；认不出的数据原样返回，由后面的格式检查拒绝。
 */
export function upgrade(world: World): World {
  const old = world as Partial<World> | null;
  if (old === null || typeof old !== 'object' || !Array.isArray(old.people)) return world;
  const since = OLD.indexOf(old.engine ?? '');
  if (since < 0 || otherLine(world)) return world;
  const before = (engine: string): boolean => since < OLD.indexOf(engine);
  const about = <T extends LifeMark | Crossroad>(list: T[] | undefined): T[] => (before('1.9.0') && Array.isArray(list) ? list.map((item) => ({ ...item, about: null })) : list!);
  const people = old.people.map((person) => (before('1.1.0') ? { ...person, renown: 0, life: [] } : { ...person, life: about(person.life) }));
  return {
    ...world, engine: ENGINE_VERSION, line: ENGINE_LINE, ...(before('1.12.0') ? { vows: BASE.pacts.map((item) => item.id), paths: BASE.paths.map((item) => item.id) } : {}),
    ...(before('1.11.0') ? { provinces: BASE.provinces.map((item) => item.id) } : {}),
    ...(before('1.10.0') ? { blueprints: BASE.blueprints.map((item) => item.id) } : {}),
    // 能升级的旧版本都早于 1.15.0，都没有身后事。
    player: { ...world.player, ...(before('1.5.0') ? { former: [] } : {}), heir: null, will: null, charge: null },
    ...(before('1.4.0') ? { story: null, told: [] } : {}),
    crossroads: before('1.1.0') ? [] : about(old.crossroads),
    people: withChakra(world.seed, people),
  };
}
