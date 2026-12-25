import { z } from 'zod';
import { BASE, type Collection } from '../engine/content';
import { CAREERS } from '../engine/types';
import { isThingKind, namedThings, NATIVE, NO_THINGS, type Things } from './things';
import { LORE_GROUPS, LORE_KINDS } from './limits';

/**
 * 模组里的风物志条目。只给人读，不影响世界，所以不进引擎，由界面直接从模组里取。
 * 格式与 content/lore/ 相同；界面的 LoreDef 与这里的类型对不上时，编译会报错。
 */
const one = (kind: Collection) => z.enum(BASE[kind].map((item) => item.id) as [string, ...string[]]);
/** 招式、异兽、遗迹、灵界与文物可以由内容和模组新添，是否存在留到 loreIssues 里查。 */
const thing = z.string().min(1).max(64);
const whole = (min: number, max: number) => z.int().min(min).max(max);
const leaf = z.union([
  z.strictObject({ visited: one('provinces') }),
  z.strictObject({ lived: z.strictObject({ province: one('provinces'), months: whole(1, 600) }) }),
  z.strictObject({ clan: z.strictObject({ id: one('clans'), met: whole(1, 20) }) }),
  z.strictObject({ rank: z.strictObject({ career: z.enum(CAREERS), at: whole(1, 3) }) }),
  z.strictObject({ technique: thing }),
  z.strictObject({ knowledge: one('knowledge') }),
  z.strictObject({ ruin: z.strictObject({ id: thing, how: z.enum(['heard', 'explored', 'opened']) }) }),
  z.strictObject({ realm: thing }),
  z.strictObject({ creature: z.strictObject({ id: thing, how: z.enum(['met', 'slain']) }) }),
  z.strictObject({ artifact: thing }),
  z.strictObject({ age: whole(7, 90) }),
  z.strictObject({ generation: whole(2, 9) }),
]);
const known = z.union([leaf, z.strictObject({ any: z.array(leaf).min(2).max(6) }), z.strictObject({ all: z.array(leaf).min(2).max(6) })]);

export const modLore = z.strictObject({
  type: z.literal('lore'),
  id: z.string().regex(/^[a-z0-9-]{1,48}$/),
  /** 写的是哪样东西，如 provinces:p4；与内置的写同一样东西时，换掉内置的那篇。 */
  about: z.string().max(80).nullable(),
  title: z.string().min(1).max(20),
  group: z.enum(LORE_GROUPS),
  parts: z.array(z.strictObject({ text: z.string().min(1).max(400), known: known.optional() })).min(1).max(8),
});
export type LoreDraft = z.infer<typeof modLore>;

/** 格式之外的问题；没有问题时为空。own 是模组自己添加的东西。 */
export function loreIssues(item: LoreDraft, own: Things = NO_THINGS): { at: string; message: string }[] {
  const out: { at: string; message: string }[] = [];
  const exists = (kind: string, id: string): boolean => (isThingKind(kind) ? [...NATIVE[kind], ...own[kind]] : BASE[kind as Collection] as readonly { id: string }[]).some((entry) => entry.id === id);
  if (item.about !== null) {
    const [kind, id, ...rest] = item.about.split(':');
    if (rest.length > 0 || !Object.hasOwn(LORE_KINDS, kind) || !exists(kind, id)) out.push({ at: 'about', message: `没有「${item.about}」这样东西，要写成「种类:编号」，例如 provinces:p4，或写 null` });
    else if (item.group !== LORE_KINDS[kind as keyof typeof LORE_KINDS]) out.push({ at: 'group', message: `写的是这样东西，就要归在「${LORE_KINDS[kind as keyof typeof LORE_KINDS]}」` });
  }
  if (item.parts.every((part) => part.known !== undefined)) out.push({ at: 'parts', message: '至少要有一段不写 known，让人一开始就能读到' });
  item.parts.forEach((part, index) => {
    for (const { kind, id } of namedThings(part.known)) if (!exists(kind, id)) out.push({ at: `parts.${index}.known`, message: `没有「${id}」这样东西` });
    if (/[{}]/u.test(part.text)) out.push({ at: `parts.${index}.text`, message: '不能用花括号，这里没有人物可填' });
  });
  return out;
}
