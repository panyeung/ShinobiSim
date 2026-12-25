import { ENGINE_VERSION, type World } from '../engine/types';

/**
 * 旧引擎写下的世界补上空白的初值即可继续，过去的历史不变。
 * 1.0.0 没有名声与人生事件；1.1.0 与 1.2.0 只是没有后来的合约与事件，不缺字段。
 * 只补缺少的字段，不改动其他内容；认不出的数据原样返回，由后面的格式检查拒绝。
 */
export function upgrade(world: World): World {
  const old = world as Partial<World> | null;
  if (old === null || typeof old !== 'object' || !Array.isArray(old.people)) return world;
  if (old.engine === '1.0.0') return { ...world, engine: ENGINE_VERSION, crossroads: [], people: old.people.map((person) => ({ ...person, renown: 0, life: [] })) };
  return old.engine === '1.1.0' || old.engine === '1.2.0' ? { ...world, engine: ENGINE_VERSION } : world;
}
