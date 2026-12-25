import { ENGINE_VERSION, type World } from '../engine/types';

const OLD = ['1.0.0', '1.1.0', '1.2.0', '1.3.0', '1.4.0', '1.5.0', '1.6.0', '1.7.0'];

/**
 * 旧引擎写下的世界补上空白的初值即可继续，过去的历史不变。
 * 1.0.0 没有名声与人生事件；1.3.0 及以前都没有连环故事；1.4.0 及以前没有记下谁退隐过；1.5.0 至 1.7.0 只是少几类内容与条件，格式不变。
 * 只补缺少的字段，不改动其他内容；认不出的数据原样返回，由后面的格式检查拒绝。
 */
export function upgrade(world: World): World {
  const old = world as Partial<World> | null;
  if (old === null || typeof old !== 'object' || !Array.isArray(old.people)) return world;
  if (!OLD.includes(old.engine ?? '')) return world;
  if (['1.5.0', '1.6.0', '1.7.0'].includes(old.engine!)) return { ...world, engine: ENGINE_VERSION };
  const player = { ...world.player, former: [] };
  if (old.engine === '1.4.0') return { ...world, engine: ENGINE_VERSION, player };
  const next = { ...world, engine: ENGINE_VERSION, player, story: null, told: [] };
  return old.engine === '1.0.0' ? { ...next, crossroads: [], people: old.people.map((person) => ({ ...person, renown: 0, life: [] })) } : next;
}
