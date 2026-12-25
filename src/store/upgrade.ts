import { BASE } from '../engine/content';
import { ENGINE_VERSION, type Crossroad, type LifeMark, type World } from '../engine/types';

const OLD = ['1.0.0', '1.1.0', '1.2.0', '1.3.0', '1.4.0', '1.5.0', '1.6.0', '1.7.0', '1.8.0', '1.9.0', '1.10.0', '1.11.0'];

/**
 * 旧引擎写下的世界补上空白的初值即可继续，过去的历史不变。
 * 1.0.0 没有名声与人生事件；1.3.0 及以前都没有连环故事；1.4.0 及以前没有记下谁退隐过；
 * 1.8.0 及以前没有记下往事说的是哪一招、哪只异兽；1.9.0 及以前没有列出能办哪些制度，都是自带的六种；1.10.0 及以前没有列出有哪些省，都是自带的八省；1.11.0 及以前没有列出有哪些契约与觉醒之路。
 * 其余版本只是少几类内容与条件，格式不变。
 * 只补缺少的字段，不改动其他内容；认不出的数据原样返回，由后面的格式检查拒绝。
 */
export function upgrade(world: World): World {
  const old = world as Partial<World> | null;
  if (old === null || typeof old !== 'object' || !Array.isArray(old.people)) return world;
  const since = OLD.indexOf(old.engine ?? '');
  if (since < 0) return world;
  const before = (engine: string): boolean => since < OLD.indexOf(engine);
  const about = <T extends LifeMark | Crossroad>(list: T[] | undefined): T[] => (before('1.9.0') && Array.isArray(list) ? list.map((item) => ({ ...item, about: null })) : list!);
  return {
    ...world, engine: ENGINE_VERSION, vows: BASE.pacts.map((item) => item.id), paths: BASE.paths.map((item) => item.id),
    ...(before('1.11.0') ? { provinces: BASE.provinces.map((item) => item.id) } : {}),
    ...(before('1.10.0') ? { blueprints: BASE.blueprints.map((item) => item.id) } : {}),
    ...(before('1.5.0') ? { player: { ...world.player, former: [] } } : {}),
    ...(before('1.4.0') ? { story: null, told: [] } : {}),
    crossroads: before('1.1.0') ? [] : about(old.crossroads),
    people: old.people.map((person) => (before('1.1.0') ? { ...person, renown: 0, life: [] } : { ...person, life: about(person.life) })),
  };
}
