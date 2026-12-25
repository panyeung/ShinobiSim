import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

export const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
export const floorDiv = (a: number, b: number): number => Math.floor(a / b);
export const sum = (values: readonly number[]): number => values.reduce((total, value) => total + value, 0);

/** 按码元序比较，不受区域设置影响。 */
export const byText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** 取分数最高者；同分取排在前面的。 */
export function best<T>(items: readonly T[], score: (item: T) => number): T | undefined {
  let winner: T | undefined;
  let top = -Infinity;
  for (const item of items) {
    const value = score(item);
    if (value > top) {
      top = value;
      winner = item;
    }
  }
  return winner;
}

/** 键按码元序排列的 JSON；拒绝非整数、undefined 与非普通对象，保证哈希稳定。 */
export function canonical(value: unknown): string {
  if (value === null || typeof value === 'boolean' || typeof value === 'string') return JSON.stringify(value);
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) throw new Error(`规范 JSON 只接受安全整数：${value}`);
    return String(Object.is(value, -0) ? 0 : value);
  }
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object') {
    const record = value as Record<string, unknown>;
    return `{${Object.keys(record).sort(byText).map((key) => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
  }
  throw new Error(`规范 JSON 不接受 ${typeof value}`);
}

export const sha = (text: string): string => bytesToHex(sha256(utf8ToBytes(text)));
export const hashOf = (value: unknown): string => sha(canonical(value));

export function deepFreeze<T>(value: T): T {
  if (value !== null && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}
