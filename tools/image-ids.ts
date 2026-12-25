import type { ImageKindId } from '../src/ui/image-spec';
import { wants } from './image-wants';

/** 每种图可以用的编号；人物不限。与待画清单同一个来源，不会对不上。 */
const ids: Partial<Record<ImageKindId, string[]>> = {};
for (const { kind, file } of wants(undefined, 0, true)) (ids[kind] ??= []).push(file.slice(kind.length + 1, -4));
export const imageIds = ids as Record<Exclude<ImageKindId, 'people'>, string[]>;
