import type { GameEvent, World } from '../engine/types';
import { ENGINE_VERSION } from '../engine/types';
import { hashOf } from '../engine/util';
import { problems } from '../engine/invariants';
import { buildContent, modKey, parseMod, refOf } from '../mods/load';
import type { Mod } from '../mods/schema';
import { otherLine, upgrade } from './upgrade';
import { danglingPeople, eventSchema, worldSchema } from './schema';

export const MAX_FILE = 16 * 1024 * 1024;
export const MAX_TEXT = 64 * 1024 * 1024;

export class StoreError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

export interface Portable { name: string; world: World; events: GameEvent[]; mods: Mod[]; missing: string[] }

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream, limit: number): Promise<Uint8Array> {
  const reader = new Blob([bytes as BlobPart]).stream().pipeThrough(stream as ReadableWritablePair<Uint8Array, BlobPart>).getReader();
  const parts: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    // 解压时边读边计数，压缩炸弹不会先被展开。
    if (size > limit) {
      await reader.cancel();
      throw new StoreError('FILE_TOO_LARGE', '文件内容过大');
    }
    parts.push(value);
  }
  const out = new Uint8Array(size);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export async function encodeWorld(name: string, world: World, events: readonly GameEvent[], mods: readonly Mod[], embed: boolean): Promise<Uint8Array> {
  const body = { format: 'shinobi-world', formatVersion: 1, engine: ENGINE_VERSION, name, hash: hashOf(world), world, events, mods: mods.map((mod) => ({ ref: refOf(mod), package: embed ? mod : null })) };
  const text = new TextEncoder().encode(JSON.stringify(body));
  if (text.length > MAX_TEXT) throw new StoreError('FILE_TOO_LARGE', '世界过大，无法导出');
  const bytes = await pipe(text, new CompressionStream('gzip'), MAX_TEXT);
  if (bytes.length > MAX_FILE) throw new StoreError('FILE_TOO_LARGE', '导出文件超过 16 MiB');
  return bytes;
}

/** 读取分享文件。installed 用于补上未内嵌的模组。 */
export async function decodeWorld(bytes: Uint8Array, installed: ReadonlyMap<string, Mod>): Promise<Portable> {
  if (bytes.length > MAX_FILE) throw new StoreError('FILE_TOO_LARGE', '文件超过 16 MiB');
  let raw: Record<string, unknown>;
  try {
    const text = await pipe(bytes, new DecompressionStream('gzip'), MAX_TEXT);
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(text)) as Record<string, unknown>;
  } catch (error) {
    if (error instanceof StoreError) throw error;
    throw new StoreError('FILE_INVALID', '不是有效的世界文件');
  }
  if (raw === null || typeof raw !== 'object' || raw.format !== 'shinobi-world' || raw.formatVersion !== 1) throw new StoreError('FILE_INVALID', '不是本游戏的世界文件，或来自旧版本');
  if (otherLine(raw.world)) throw new StoreError('ENGINE_MISMATCH', '这个世界来自另一条开发线的版本，这里打不开');
  const parsed = worldSchema.safeParse(upgrade(raw.world as World));
  const events = eventSchema.array().max(500_000).safeParse(raw.events);
  if (!parsed.success || !events.success || !Array.isArray(raw.mods) || raw.mods.length > 16) throw new StoreError('FILE_INVALID', '文件内容不符合格式');
  const world = parsed.data;
  if (world.engine !== ENGINE_VERSION) throw new StoreError('ENGINE_MISMATCH', `文件来自引擎 ${world.engine}，当前为 ${ENGINE_VERSION}`);
  if (raw.hash !== hashOf(raw.world)) throw new StoreError('HASH_MISMATCH', '校验和不符，文件已损坏');
  const mods: Mod[] = [];
  const missing: string[] = [];
  for (const [index, ref] of world.mods.entries()) {
    const entry = (raw.mods as { package?: unknown }[])[index];
    const key = `${ref.id}@${ref.version}#${ref.hash.slice(7)}`;
    const mod = entry?.package ? parseMod(JSON.stringify(entry.package)) : installed.get(key);
    if (mod === undefined || modKey(mod) !== key) missing.push(`${ref.id} ${ref.version}`);
    else mods.push(mod);
  }
  if (missing.length > 0) throw new StoreError('MISSING_MODS', `缺少模组：${missing.join('、')}`);
  verify(world, events.data, mods);
  return { name: typeof raw.name === 'string' ? raw.name.slice(0, 40) : '导入的世界', world, events: events.data, mods, missing };
}

/** 打开或导入世界时的完整检查。 */
export function verify(world: World, events: readonly GameEvent[], mods: readonly Mod[]): void {
  if (danglingPeople(world)) throw new StoreError('CORRUPT', '世界数据引用了不存在的角色');
  const found = problems(world, buildContent(mods).content);
  if (found.length > 0) throw new StoreError('CORRUPT', `世界数据不一致：${found[0]}`);
  let last = -1;
  for (const event of events) {
    if (event.id <= last || event.id >= world.nextEvent || event.month > world.month || event.who.some((id) => id >= world.people.length)) throw new StoreError('CORRUPT', '历史记录不连续');
    last = event.id;
  }
}
