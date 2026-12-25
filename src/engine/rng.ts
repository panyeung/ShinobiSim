/**
 * 命名随机流。每条流只在世界状态里存一个计数器，取值由（种子, 流名, 计数器）决定，
 * 因此一个系统多抽一次不会影响别的系统。
 */
function hashText(text: string, seed: number): number {
  let h = seed ^ text.length;
  for (let i = 0; i < text.length; i += 1) {
    h = Math.imul(h ^ text.charCodeAt(i), 0x5bd1e995);
    h ^= h >>> 15;
  }
  return mix(h);
}

function mix(value: number): number {
  let h = value | 0;
  h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
  return (h ^ (h >>> 16)) >>> 0;
}

const keys = new Map<string, readonly [number, number]>();

function streamKey(seed: string, stream: string): readonly [number, number] {
  const name = `${seed}\u0000${stream}`;
  let key = keys.get(name);
  if (key === undefined) {
    key = [hashText(name, 0x9e3779b9), hashText(name, 0x7f4a7c15)];
    if (keys.size > 4096) keys.clear();
    keys.set(name, key);
  }
  return key;
}

/** 返回 0..bound-1 的整数。 */
export function draw(seed: string, counters: Record<string, number>, stream: string, bound: number): number {
  if (!Number.isInteger(bound) || bound < 1) throw new Error(`随机上界无效：${bound}`);
  const count = counters[stream] ?? 0;
  counters[stream] = count + 1;
  const [a, b] = streamKey(seed, stream);
  const word = mix(mix(a + Math.imul(count + 1, 0x9e3779b9)) ^ (b + count));
  return Math.floor((word / 0x1_0000_0000) * bound);
}
