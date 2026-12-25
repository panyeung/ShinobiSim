import { z } from 'zod';
import { BASE } from '../engine/content';
import { SKILLS } from '../engine/types';
import type { ErrandDef } from '../engine/errand';
import { ID_MAX, NATIVE, NO_THINGS, type Things } from './things';

/** 差事的格式。内置的（content/errands/）与模组用同一套。 */
const text = (max: number) => z.string().min(1).max(max);
const amount = (max: number) => z.int().min(-max).max(max);
const provinces = BASE.provinces.map((item) => item.id);
/** 新添的省写 p-编号，是否存在留到 errandIssues 里查。 */
const newProvince = z.string().regex(/^p-(?:mod-[a-z0-9-]{1,44}:)?[a-z0-9-]{1,40}$/);
const result = z.strictObject({
  text: text(160),
  effects: z.strictObject({
    xp: z.int().min(1).max(120).optional(), renown: amount(60).optional(), stress: amount(200).optional(), hurt: z.int().min(1).max(250).optional(), food: amount(12).optional(), materials: amount(8).optional(),
  }),
});
export const errandSchema = z.strictObject({
  id: z.string().regex(/^[a-z0-9-]{1,48}$/), title: text(6), task: text(40), why: z.array(text(80)).min(1).max(6),
  where: z.union([z.enum(['home', 'near', ...provinces]), newProvince]), skill: z.enum([...SKILLS, 'combat']).nullable(), need: z.int().min(0).max(1000), renown: z.int().min(-200).max(400).optional(),
  odds: z.int().min(1000).max(10000), months: z.int().min(1).max(4), reward: z.int().min(1).max(8),
  when: z.strictObject({ season: z.enum(['spring', 'summer', 'autumn', 'winter']).optional(), province: z.union([z.enum(provinces), newProvince]).optional(), food: z.enum(['short', 'plenty']).optional(), at_war: z.literal(true).optional(), creature: z.string().min(1).max(ID_MAX).optional() }).optional(),
  done: result, failed: result,
});
export const modErrand = errandSchema.extend({ type: z.literal('errand') });
export type ErrandDraft = z.infer<typeof modErrand>;

/** 每段文字可以用的槽位。 */
const SLOTS: Record<string, readonly string[]> = { title: [], task: ['town', 'place'], why: ['town', 'place'], done: ['me', 'town', 'place'], failed: ['me', 'town', 'place'] };
export interface ErrandText { at: string; text: string; ending: boolean }
export const errandTexts = (def: ErrandDef): ErrandText[] => [
  { at: 'title', text: def.title, ending: false }, { at: 'task', text: def.task, ending: false }, ...def.why.map((line, index) => ({ at: `why.${index}`, text: line, ending: true })),
  { at: 'done.text', text: def.done.text, ending: true }, { at: 'failed.text', text: def.failed.text, ending: true },
];

/** 格式之外的问题；没有问题时为空。 */
export function errandIssues(def: ErrandDef, own: Things = NO_THINGS): { at: string; message: string }[] {
  const out: { at: string; message: string }[] = [];
  const bad = (when: boolean, at: string, message: string): void => void (when && out.push({ at, message }));
  for (const { at, text: line } of errandTexts(def)) {
    const allowed = SLOTS[at.split('.')[0]];
    for (const [, slot] of line.matchAll(/\{([^{}]*)\}/gu)) bad(!allowed.includes(slot), at, `不能用 {${slot}}${allowed.length === 0 ? '' : `，只能用 ${allowed.map((item) => `{${item}}`).join('、')}`}`);
    bad(/[{}]/u.test(line.replace(/\{[^{}]*\}/gu, '')), at, '有不成对的花括号');
    bad(line.trim() === '' || /\n/u.test(line), at, '不能空着，也不能换行');
  }
  for (const key of ['done', 'failed'] as const) {
    bad(!def[key].text.includes('{me}'), `${key}.text`, '会单独写进编年史，要用 {me} 写明是谁');
    bad(def.skill === null && def[key].effects.xp !== undefined, `${key}.effects.xp`, '没有写 skill，就没有本领可以长进');
  }
  bad(def.skill === null && def.need > 0, 'need', '没有写 skill，need 要写 0');
  bad(def.where !== 'home' && def.where !== 'near' && def.when?.province === def.where, 'where', '发布的地方与办事的地方是同一省，写 "home"');
  const lands = [...NATIVE.provinces, ...own.provinces];
  for (const [at, id] of [['where', def.where], ['when.province', def.when?.province]] as const) bad(id !== undefined && id !== 'home' && id !== 'near' && !lands.some((item) => item.id === id), at, `没有「${id}」这个省`);
  const spot = lands.find((item) => item.id === def.where)?.name;
  bad(def.where !== 'home' && !def.task.includes('{place}') && (spot === undefined || !def.task.includes(spot)), 'task', '办事的地方不在本地，要用 {place} 写明去哪里；若不必出门，where 写 "home"');
  const beast = [...NATIVE.creatures, ...own.creatures].find((item) => item.id === def.when?.creature);
  bad(def.when?.creature !== undefined && beast === undefined, 'when.creature', `没有「${def.when?.creature}」这只异兽`);
  const there = def.where === 'home' ? def.when?.province : def.where === 'near' ? undefined : def.where;
  bad(beast !== undefined && there !== undefined && !beast.provinces.includes(there), 'when.creature', `${beast?.name}从不去办事的那个省，这件差事永远不会发布`);
  bad((def.done.effects.renown ?? 0) < (def.failed.effects.renown ?? 0), 'failed.effects.renown', '办砸了，名声不能比办成更好');
  return out;
}
