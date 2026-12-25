import { z } from 'zod';
import { ATTRS, SKILLS } from '../engine/types';
import { CASTS, type LifeEffects } from '../engine/life';
import { HARDNESS, roleIn, turnsOf, type StoryDef, type StoryEffects, type StoryStep } from '../engine/story';
import { BASE } from '../engine/content';
import { conditionSchema } from './condition';
import { giftsIn, missingGifts, missingThings, NO_THINGS, type Things } from './things';
import { amount, fullShape, reaching } from './life';

/** 连环故事的格式与检查。后果与人生事件相同，只是不能结为伴侣或守丧。 */
const text = (max: number) => z.string().min(1).max(max);
const localName = z.string().regex(/^[a-z0-9-]{1,48}$/, '只能用小写英文、数字和连字符');
const roleName = z.string().regex(/^[a-z]{1,20}$/, '人物名只能用小写英文字母');
const optional = <T extends z.ZodType>(shape: T) => shape.optional();
const months = (max: number) => z.int().min(1).max(max);

const { wed: _wed, mourn: _mourn, ...shape } = fullShape;
const effects = z.strictObject({ ...shape, coins: optional(z.strictObject({ with: z.enum(['other', 'town']), pay: amount(20) })) });
const turnShape = { past: text(200), effects: optional(effects), with: optional(roleName), next: localName };
const turn = z.strictObject(turnShape);
const timed = { text: text(500), months: optional(months(60)), late: optional(turn) };
const travelTo = z.string().regex(/^(p[0-9]{1,3}|near|any|\{[a-z]{1,20}\})$/, '要写省份编号、near、any 或 {人物}');
export const storyStepSchema = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('choice'), ...timed, options: z.array(z.strictObject({ id: localName, label: text(40), ...turnShape })).min(2).max(4) }),
  z.strictObject({ kind: z.literal('travel'), ...timed, to: travelTo, arrive: turn }),
  z.strictObject({ kind: z.literal('wait'), text: text(500), months: months(240), then: turn }),
  z.strictObject({ kind: z.literal('test'), ...timed, label: text(40), use: z.enum([...SKILLS, ...ATTRS]), hard: z.enum(HARDNESS), pass: turn, fail: turn }),
  z.strictObject({ kind: z.literal('fight'), ...timed, role: roleName, mode: z.enum(['sparring', 'hostile']), win: turn, lose: turn, draw: optional(turn) }),
  z.strictObject({ kind: z.literal('end'), title: text(20), text: text(300), effects: optional(effects), with: optional(roleName), epilogue: optional(text(300)) }),
]);
export const storySchema = z.strictObject({
  id: localName, title: text(20),
  opening: z.strictObject({ from: z.int().min(84).max(1200), to: z.int().min(84).max(9999), when: optional(conditionSchema), chance: z.int().min(1).max(10000) }),
  roles: z.record(roleName, z.strictObject({ cast: z.enum(CASTS), gone: optional(localName) })),
  heir: optional(z.literal(true)), first: localName,
  steps: z.record(localName, storyStepSchema),
});

/** 模组里的故事与内置的同一格式，只多一个 type。 */
export const modStory = storySchema.extend({ type: z.literal('story') });

export interface StoryIssue { at: string; message: string }
const MAX_STEPS = 24;
/** 编年史里用来记去向的词，选项不能占用。 */
const RESERVED = ['arrive', 'then', 'pass', 'fail', 'win', 'lose', 'draw', 'late'];
/** 可能还没成年，不能安排交锋的身份。 */
const YOUNG = ['child_nearby', 'own_child', 'pupil', 'successor'];

/** 从起点出发能走到的步骤。through 返回假时，那一步能到，但不再往下走。 */
export function walk(def: StoryDef, from: readonly string[], through: (step: StoryStep) => boolean = () => true): Set<string> {
  const seen = new Set<string>();
  const queue = [...from];
  for (let id = queue.pop(); id !== undefined; id = queue.pop()) {
    if (seen.has(id) || !Object.hasOwn(def.steps, id)) continue;
    seen.add(id);
    if (through(def.steps[id])) queue.push(...turnsOf(def.steps[id]).map(([, item]) => item.next));
  }
  return seen;
}

/** 沿 next 走会绕回原处的一圈；没有则为 null。 */
function loop(ids: readonly string[], next: (id: string) => readonly string[]): string[] | null {
  const done = new Set<string>();
  const visit = (id: string, path: readonly string[]): string[] | null => {
    if (path.includes(id)) return [...path.slice(path.indexOf(id)), id];
    if (done.has(id)) return null;
    for (const other of next(id)) {
      const found = visit(other, [...path, id]);
      if (found !== null) return found;
    }
    done.add(id);
    return null;
  };
  for (const id of ids) {
    const found = visit(id, []);
    if (found !== null) return found;
  }
  return null;
}

/** 一个故事的全部问题：每一步都接得上、走得到、走得完，文字里的人物和地点都有着落。 */
export function storyIssues(def: StoryDef, own: Things = NO_THINGS): StoryIssue[] {
  const out: StoryIssue[] = [];
  const bad = (when: boolean, at: string, message: string): void => void (when && out.push({ at, message }));
  const ids = Object.keys(def.steps);
  const roles = Object.keys(def.roles);
  const has = (id: string): boolean => Object.hasOwn(def.steps, id);
  bad(def.opening.from > def.opening.to, 'opening', '最小年龄大于最大年龄');
  for (const issue of missingThings(def.opening.when, own)) bad(true, 'opening.when', issue);
  bad(!has(def.first), 'first', `没有 ${def.first} 这一步`);
  bad(ids.length > MAX_STEPS, 'steps', `最多 ${MAX_STEPS} 步，现在有 ${ids.length} 步`);
  // 下面的检查逐步递归，步骤上万时会卡住甚至撑破调用栈，所以到此为止。
  if (ids.length > MAX_STEPS) return out;
  bad(roles.length > 3, 'roles', '最多三个人物');
  for (const { at, text, form } of storyTexts(def)) {
    bad(text.trim() === '', at, '不能空着');
    bad(form === 'label' && /\n/u.test(text), at, '标题和按钮文字不能换行');
  }
  for (const role of roles) {
    bad(['me', 'place', 'other', 'from'].includes(role), `roles.${role}`, '这个名字另有用处，换一个');
    const { gone } = def.roles[role];
    bad(gone !== undefined && !has(gone), `roles.${role}.gone`, `没有 ${gone} 这一步`);
  }

  // ---------- 走向 ----------
  const gones = roles.flatMap((role) => def.roles[role].gone ?? []);
  const reached = walk(def, [def.first, ...gones]);
  const ending = new Set(ids.filter((id) => def.steps[id].kind === 'end'));
  bad(ending.size === 0, 'steps', '没有结局，至少要有一步是 end');
  for (let grew = true; grew;) {
    grew = false;
    for (const id of ids) {
      if (ending.has(id) || !turnsOf(def.steps[id]).some(([, item]) => ending.has(item.next))) continue;
      ending.add(id);
      grew = true;
    }
  }
  bad(has(def.first) && def.steps[def.first].kind === 'end', 'first', '第一步不能就是结局');
  for (const id of ids) {
    bad(!reached.has(id), `steps.${id}`, '从开头走不到这一步');
    bad(!ending.has(id), `steps.${id}`, '从这一步怎样都走不到结局');
  }
  const follow = (id: string): string[] => (has(id) ? turnsOf(def.steps[id]).map(([, item]) => item.next).filter(has) : []);
  const circle = loop(ids, (id) => (has(id) && def.steps[id].kind === 'wait' ? [] : follow(id)));
  bad(circle !== null, `steps.${circle?.[0]}`, `会原地绕圈：${circle?.join('、')}。要能重来，中间须隔一步 wait`);
  // 玩家一直不理会时，每一步只会走 then 或 late，也必须有尽头。
  const ignored = loop(ids, (id) => (has(id) ? turnsOf(def.steps[id]).filter(([branch]) => branch === 'then' || branch === 'late').map(([, item]) => item.next).filter(has) : []));
  bad(ignored !== null, `steps.${ignored?.[0]}`, `一直不理会时会没完没了：${ignored?.join('、')}。去掉其中一处 late，或让它走向结局`);

  // ---------- 文字与人物 ----------
  // 没有走过定下地点的旅途之前，不能提到 {place}。
  const placing = (step: StoryStep): boolean => step.kind === 'travel' && roleIn(step.to) === null;
  const placeless = walk(def, [def.first, ...gones], (step) => !placing(step));
  const used = new Set<string>();
  const words = (value: string, at: string, place: boolean): void => {
    for (const [, name] of value.matchAll(/\{([^{}]*)\}/g)) {
      if (name === 'me') continue;
      if (name === 'place') bad(!place, at, '这时可能还没有定下要去的地方，不能用 {place}');
      else {
        bad(!roles.includes(name), at, `没有 {${name}} 这个人物${roles.length > 0 ? `，只有 ${roles.map((role) => `{${role}}`).join('、')}` : ''}`);
        used.add(name);
      }
    }
    bad(/[{}]/.test(value.replace(/\{[^{}]*\}/g, '')), at, '有不成对的花括号');
  };
  const reach = (item: { effects?: StoryEffects; with?: string }, at: string, choosing = false): void => {
    for (const issue of missingGifts(item.effects, own)) bad(true, `${at}.effects`, issue);
    bad(!choosing && giftsIn(item.effects).length > 0, `${at}.effects`, '招式、文物与消息（learn、artifact、news）只能写在 choice 的选项里');
    bad(item.with !== undefined && !roles.includes(item.with), `${at}.with`, `没有 ${item.with} 这个人物`);
    if (item.with !== undefined) used.add(item.with);
    if (item.effects === undefined || !reaching(item.effects as LifeEffects)) return;
    bad(roles.length === 0, `${at}.effects`, '影响另一个人，但这个故事没有人物');
    bad(roles.length > 1 && item.with === undefined, `${at}.effects`, `影响另一个人，要用 with 写明是谁：${roles.join('、')}`);
  };
  for (const id of ids) {
    const step = def.steps[id];
    const at = `steps.${id}`;
    const place = placing(step) || !placeless.has(id);
    words(step.text, `${at}.text`, place);
    if (step.kind === 'end') {
      if (step.epilogue !== undefined) words(step.epilogue, `${at}.epilogue`, place);
      reach(step, at);
      continue;
    }
    for (const [branch, item] of turnsOf(step)) {
      const where = step.kind === 'choice' && branch !== 'late' ? `${at}.options.${step.options.findIndex((option) => option.id === branch)}` : `${at}.${branch}`;
      bad(!has(item.next), `${where}.next`, `没有 ${item.next} 这一步`);
      words(item.past, `${where}.past`, place);
      reach(item, where, step.kind === 'choice' && branch !== 'late');
    }
    if (step.kind === 'choice') {
      step.options.forEach((option, index) => {
        words(option.label, `${at}.options.${index}.label`, place);
        bad(option.label.includes('{me}'), `${at}.options.${index}.label`, '按钮文字里不用写 {me}');
        bad(RESERVED.includes(option.id), `${at}.options.${index}.id`, `${option.id} 另有用处，换一个编号`);
      });
      bad(new Set(step.options.map((option) => option.id)).size !== step.options.length, `${at}.options`, '选项编号重复');
      bad(!step.options.some((option) => option.effects?.energy === undefined && (option.effects?.coins?.pay ?? 0) <= 0 && option.effects?.coins?.with !== 'town' && giftsIn(option.effects).length === 0), `${at}.options`, '至少要有一个不耗能量、不花钱、也不与定居点往来的选项，否则可能没有路可选');
    }
    if (step.kind === 'travel') {
      const role = roleIn(step.to);
      bad(role !== null && !roles.includes(role), `${at}.to`, `没有 {${role}} 这个人物`);
      bad(/^p\d/.test(step.to) && !BASE.provinces.some((item) => item.id === step.to), `${at}.to`, `没有 ${step.to} 这个省份`);
      if (role !== null) used.add(role);
    }
    if (step.kind === 'test') words(step.label, `${at}.label`, place);
    if (step.kind === 'fight') {
      bad(!roles.includes(step.role), `${at}.role`, `没有 ${step.role} 这个人物`);
      bad(roles.includes(step.role) && YOUNG.includes(def.roles[step.role].cast), `${at}.role`, '此人可能还没有成年，不能安排交锋');
      used.add(step.role);
    }
  }
  for (const role of roles) {
    bad(!used.has(role), `roles.${role}`, '故事里从来没有用到此人');
    // 此人已经不在，就不能再去找，也不能再交手。
    const { gone } = def.roles[role];
    if (gone !== undefined) for (const id of walk(def, [gone])) {
      const step = def.steps[id];
      bad((step.kind === 'fight' && step.role === role) || (step.kind === 'travel' && roleIn(step.to) === role), `steps.${id}`, `${role} 去世后（gone）仍会走到这里，但人已经不在了`);
    }
  }
  return out;
}

export interface StoryText { at: string; text: string; form: 'label' | 'body' | 'past' | 'end' }
/** 故事里所有给人看的文字，供文风检查。 */
export function storyTexts(def: StoryDef): StoryText[] {
  const out: StoryText[] = [{ at: 'title', text: def.title, form: 'label' }];
  for (const [id, step] of Object.entries(def.steps)) {
    const at = `steps.${id}`;
    out.push({ at: `${at}.text`, text: step.text, form: step.kind === 'end' ? 'end' : 'body' });
    if (step.kind === 'end') {
      out.push({ at: `${at}.title`, text: step.title, form: 'label' });
      if (step.epilogue !== undefined) out.push({ at: `${at}.epilogue`, text: step.epilogue, form: 'body' });
    }
    if (step.kind === 'test') out.push({ at: `${at}.label`, text: step.label, form: 'label' });
    if (step.kind === 'choice') step.options.forEach((option, index) => out.push({ at: `${at}.options.${index}.label`, text: option.label, form: 'label' }));
    for (const [branch, item] of turnsOf(step)) out.push({ at: step.kind === 'choice' && branch !== 'late' ? `${at}.options.${step.options.findIndex((option) => option.id === branch)}.past` : `${at}.${branch}.past`, text: item.past, form: 'past' });
  }
  return out;
}

/** 已发布的编号记在存档里。人物的次序决定编年史里谁是谁，也不能改。 */
export interface StoryLock { id: string; roles: string[]; steps: Record<string, string[]> }
export const storyLock = (def: StoryDef): StoryLock => ({ id: def.id, roles: Object.keys(def.roles), steps: Object.fromEntries(Object.entries(def.steps).map(([id, step]) => [id, [step.kind, ...turnsOf(step).map(([branch]) => branch)]])) });
export function lockIssues(lock: StoryLock, def: StoryDef | undefined): StoryIssue[] {
  if (def === undefined) return [{ at: '', message: '这个故事已经发布，存档里记着它，不能删除或改编号' }];
  const out: StoryIssue[] = [];
  const now = storyLock(def);
  if (now.roles.join() !== lock.roles.join()) out.push({ at: 'roles', message: `已经发布，人物和次序不能改，应为 ${lock.roles.join('、') || '没有人物'}` });
  for (const [id, [kind, ...branches]] of Object.entries(lock.steps)) {
    const step = Object.hasOwn(now.steps, id) ? now.steps[id] : undefined;
    if (step === undefined) out.push({ at: `steps.${id}`, message: '这一步已经发布，不能删除或改编号' });
    else if (step[0] !== kind) out.push({ at: `steps.${id}.kind`, message: `这一步已经发布，种类不能从 ${kind} 改成 ${step[0]}` });
    else for (const branch of branches) if (!step.includes(branch)) out.push({ at: `steps.${id}`, message: `去向 ${branch} 已经发布，不能删除或改编号` });
  }
  return out;
}
