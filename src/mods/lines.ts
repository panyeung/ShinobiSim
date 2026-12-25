import { z } from 'zod';
import { ID_MAX, NO_THINGS, type Things } from './things';
import { LINE_IDS, LINE_SLOTS, whenIssues, type When } from './line-words';

/**
 * 模组里的短句：人物说的话、此时此地与合约的缘由。只给人读，不影响世界，由界面直接从模组里取。
 * 一项是一组，条件与 content/talk/、content/scenes/、content/jobs/ 相同。
 */
/** 一个条件下最多几句，一组最多几个条件。写满了就另起一组，编号不同即可。 */
export const SET_SIZE = { lines: 16, entries: 64 } as const;
export const modLines = z.strictObject({
  type: z.literal('lines'),
  id: z.string().regex(/^[a-z0-9-]{1,48}$/),
  for: z.enum(LINE_IDS),
  entries: z.array(z.strictObject({
    when: z.record(z.string().max(40), z.union([z.string().max(ID_MAX), z.int(), z.boolean()])),
    lines: z.array(z.string().min(1).max(160)).min(1).max(SET_SIZE.lines),
  })).min(1).max(SET_SIZE.entries),
});
export type LinesDraft = z.infer<typeof modLines>;

/** 格式之外的问题；没有问题时为空。 */
export function linesIssues(item: LinesDraft, own: Things = NO_THINGS): { at: string; message: string }[] {
  const slots = LINE_SLOTS[item.for];
  return item.entries.flatMap(({ when, lines }, index) => [
    ...whenIssues(item.for, when as When, own).map((issue) => ({ at: `entries.${index}.${issue.at}`, message: issue.message })),
    ...lines.flatMap((line, position) => {
      const at = `entries.${index}.lines.${position}`;
      const out: { at: string; message: string }[] = [];
      if (line.trim() === '' || /\n/u.test(line)) out.push({ at, message: '不能空着，也不能换行' });
      if (/[{}]/u.test(line.replace(/\{(\w+)\}/gu, (all, slot: string) => (Object.hasOwn(slots, slot) ? '' : all)))) out.push({ at, message: `花括号里只能写 ${Object.keys(slots).join('、')}` });
      return out;
    }),
  ]);
}
