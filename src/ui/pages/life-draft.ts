import type { z } from 'zod';
import { OCCASION_OF, OCCASIONS, type Cast, type LifeDef, type Occasion } from '../../engine/life';
import { involving, lifeIssues, modLife } from '../../mods/life';
import type { Definition, LifeDraft } from '../../mods/schema';
import { existing, NO_THINGS, ownThings, type Things } from '../../mods/things';
import { ageText, percent, spanText } from '../text';
import { conditionText } from './rule-text';

/** 人生事件编辑器里不涉及界面的部分：切换遇到的方式、读入粘贴的内容、用一句话复述。 */
export type LifeKind = LifeDraft['kind'];

export const CAST_NAMES: Record<Cast, string> = {
  child_nearby: '身边的孩子', master: '本领高出一倍的长辈', own_child: '自己的孩子', fallen: '伤病在身的生人', enemy: '有旧怨的人', pupil: '想学艺的少年', neighbour: '同省的任何成年人', friend: '信得过的成年人', successor: '子女、弟子或同族后辈',
};
export const OCCASION_OPTIONS = (Object.keys(OCCASIONS) as Occasion[]).map((id) => [id, `${OCCASIONS[id].label}（${OCCASIONS[id].other === null ? '只关自己' : `牵涉${OCCASIONS[id].other}`}）`] as const);

/** 岔路从七岁开始。 */
export const STAGE_FROM = 84;

/** 去掉值为 undefined 的字段；导出的文件里不留空位。 */
export const compact = <T extends object>(value: T): T => Object.fromEntries(Object.entries(value).filter(([, entry]) => entry !== undefined)) as T;

export const withOccasion = (item: LifeDraft, on: Occasion): LifeDraft => compact({ ...item, kind: 'moment', cast: null, on, of: undefined, dead: on === 'bereaved' ? true : undefined });

/** 换一种遇到的方式。原先牵涉别人的，换过之后仍牵涉别人，已写好的文字和后果因此不会落空。 */
export function withKind(item: LifeDraft, kind: LifeKind, events: readonly LifeDraft[]): LifeDraft {
  if (kind === item.kind) return item;
  const other = involving(events, item);
  if (kind === 'moment') return withOccasion(item, other ? 'newlywed' : 'recovered');
  const from = kind === 'stage' ? Math.max(STAGE_FROM, item.from) : item.from;
  return compact({ ...item, kind, from, to: Math.max(from, item.to), cast: kind === 'stage' && other ? 'friend' : null, on: undefined, of: undefined, dead: undefined });
}

/** 用一句中文复述何时会遇到，让作者核对。 */
export function lifeText(item: LifeDraft, own: Things = NO_THINGS): string {
  const about = item.on === undefined || item.of === undefined ? undefined : OCCASION_OF[item.on];
  const only = about === undefined ? '' : `，只限${existing(about, own).find((entry) => entry.id === item.of)?.name ?? item.of}`;
  const ages = item.to >= 1200 ? (item.from === 0 ? '' : `满 ${ageText(item.from)}`) : `${ageText(item.from)}到 ${ageText(item.to)}`;
  const start = item.kind === 'chain' ? '由另一件事的回响引出' : item.kind === 'moment' ? `${item.on === undefined ? '还没有选时机' : OCCASIONS[item.on].label}时遇到${only}` : `到了年纪就可能遇到，${item.cast === null ? '只关自己' : `牵涉${CAST_NAMES[item.cast]}`}`;
  return [start, ages, item.when === undefined ? '' : `须${conditionText(item.when, own)}`, item.chance === undefined ? '' : `有 ${percent(item.chance)} 的可能`, item.every === null ? '一生一次' : `至少隔 ${spanText(item.every)}`].filter(Boolean).join('，');
}

/** 在已有编号之外取一个新的：lantern 之后是 lantern-2。 */
export function freshId(id: string, used: ReadonlySet<string>): string {
  const stem = id.replace(/-\d+$/, '').slice(0, 44) || 'life';
  let n = 2;
  while (used.has(`${stem}-${n}`)) n += 1;
  return `${stem}-${n}`;
}
const idsOf = (definitions: readonly Definition[]): Set<string> => new Set(definitions.flatMap((item) => ('id' in item ? [item.id] : [])));

export function duplicate(item: LifeDraft, definitions: readonly Definition[]): LifeDraft {
  return { ...structuredClone(item), id: freshId(item.id, idsOf(definitions)), title: `${item.title.slice(0, 36)}（副本）` };
}

export const lifeJson = (item: LifeDraft): string => JSON.stringify(item, null, 2);

// ---------- 粘贴 ----------

type Raw = Record<string, unknown>;
type Issue = z.core.$ZodIssue;
const isObject = (value: unknown): value is Raw => typeof value === 'object' && value !== null && !Array.isArray(value);
const TYPES: Record<string, string> = { string: '文字', number: '数字', int: '整数', array: '列表', object: '一组字段', record: '一组字段', boolean: 'true 或 false', null: 'null' };

/** 从粘贴的文字里取出 JSON。模型常在前后加说明或代码框，一并去掉。 */
export function extract(text: string): unknown {
  const source = text.normalize('NFC').replace(/^\uFEFF/, '').trim();
  const fenced = /```[a-z]*\s*\n([\s\S]*?)```/i.exec(source)?.[1];
  for (const candidate of [source, fenced]) {
    if (candidate === undefined) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      // 换下一种取法。
    }
  }
  const found = pieces(source).filter((item) => isObject(item) || (Array.isArray(item) && item.some(isObject)));
  return found.length < 2 ? found[0] : found.flat();
}

/** 文字里每一段括号配对完整的 JSON。说明里也会有 [1] 或 {me} 这样的括号，读不通的跳过。 */
function pieces(source: string): unknown[] {
  const out: unknown[] = [];
  for (let start = 0; start < source.length; start += 1) {
    if (source[start] !== '{' && source[start] !== '[') continue;
    let depth = 0;
    let quoted = false;
    let end = start;
    for (; end < source.length; end += 1) {
      const char = source[end];
      if (quoted) {
        if (char === '\\') end += 1;
        else if (char === '"') quoted = false;
      } else if (char === '"') quoted = true;
      else if (char === '{' || char === '[') depth += 1;
      else if ((char === '}' || char === ']') && (depth -= 1) === 0) break;
    }
    // 括号没有合上，多半是没有粘贴完整，后面的也不可信。
    if (end >= source.length) return [];
    try {
      out.push(JSON.parse(source.slice(start, end + 1)));
    } catch {
      // 不是 JSON，跳过这一段。
    }
    start = end;
  }
  return out;
}

const at = (value: unknown, path: readonly PropertyKey[]): unknown => path.reduce<unknown>((inner, key) => (typeof inner === 'object' && inner !== null ? (inner as Record<PropertyKey, unknown>)[key] : undefined), value);
function place(path: readonly PropertyKey[]): string {
  const [first, index, ...rest] = path;
  if (first !== 'options' || typeof index !== 'number') return path.join('.');
  return `选项 ${index + 1}${rest.length > 0 ? ` 的 ${rest.join('.')}` : ''}`;
}

/** 把格式检查的结果说成中文。条件有许多种写法，只报最接近的那一种。 */
export function describe(issue: Issue, raw: unknown, base: readonly PropertyKey[] = []): string[] {
  const path = [...base, ...issue.path];
  const value = at(raw, path);
  const say = (text: string): string[] => [path.length === 0 ? text : `${place(path)}：${text}`];
  switch (issue.code) {
    case 'invalid_type': return say(value === undefined ? '没有写' : `应当是${TYPES[issue.expected] ?? issue.expected}`);
    case 'too_big': return say(issue.origin === 'string' ? `最多 ${String(issue.maximum)} 个字` : issue.origin === 'array' ? `最多 ${String(issue.maximum)} 个` : `不能大于 ${String(issue.maximum)}`);
    case 'too_small': return say(issue.origin === 'string' ? '不能空着' : issue.origin === 'array' ? `至少 ${String(issue.minimum)} 个` : `不能小于 ${String(issue.minimum)}`);
    case 'invalid_format': return say(/id|next/.test(String(path.at(-1))) ? '只能用小写字母、数字和连字符，最多 48 个' : '写法不对');
    case 'invalid_value': return say(value === undefined ? '没有写' : `只能是 ${issue.values.map(String).join('、')}`);
    case 'unrecognized_keys': return say(`没有这样的字段：${issue.keys.join('、')}`);
    case 'invalid_key': return say('没有这样的字段');
    case 'invalid_union': {
      const near = issue.errors.find((branch) => !branch.some((item) => item.code === 'unrecognized_keys' && item.path.length === 0) && isObject(value) && Object.keys(value).length > 0);
      if (near !== undefined) return near.flatMap((item) => describe(item, raw, path));
      const keys = isObject(value) ? Object.keys(value) : [];
      return say(keys.length > 1 ? '一个条件只能写一种，几种要一起放进 all 或 any' : keys.length === 1 ? `没有这种条件：${keys[0]}` : '不是条件的写法');
    }
    default: return say('写法不对');
  }
}

/** 粘贴里的一件事：能用的有 item，不能用的有 issues。 */
export interface Pasted { title: string; id: string; was: string | null; item: LifeDraft | null; issues: string[] }

const optionsOf = (raw: Raw): Raw[] => (Array.isArray(raw.options) ? raw.options.filter(isObject) : []);
/** 只留下彼此引用所需的部分，免得一件写坏的事妨碍检查别的事。 */
const outline = (raw: Raw): LifeDef => ({
  id: String(raw.id), kind: raw.kind, cast: raw.cast ?? null, ...(typeof raw.on === 'string' && Object.hasOwn(OCCASIONS, raw.on) ? { on: raw.on } : {}),
  options: optionsOf(raw).map((option) => (isObject(option.echo) ? { echo: { next: option.echo.next } } : {})),
} as unknown as LifeDef);

/** 补齐缺漏的文字和后果，好把其余的问题一次查完；缺漏本身已由格式检查列出。 */
const patched = (raw: Raw): LifeDef => {
  const words = (value: unknown): string => (typeof value === 'string' ? value : '');
  const effects = (value: unknown): Raw => (isObject(value) ? value : {});
  return {
    ...raw, title: words(raw.title), body: words(raw.body),
    options: optionsOf(raw).map(({ echo, ...option }) => ({
      ...option, label: words(option.label), past: words(option.past), effects: effects(option.effects),
      ...(isObject(echo) ? { echo: { ...echo, text: words(echo.text), effects: effects(echo.effects) } } : {}),
    })),
  } as unknown as LifeDef;
};

/** 与已有编号重复的换成新编号；同一批里指向它的 next 一起换。 */
function renumber(batch: readonly Raw[], used: ReadonlySet<string>): { raw: Raw; was: string | null }[] {
  const given = batch.flatMap((raw) => (typeof raw.id === 'string' ? [raw.id] : []));
  const taken = new Set([...used, ...given]);
  const seen = new Set(used);
  const moved = new Map<string, string>();
  const ids = batch.map((raw) => {
    if (typeof raw.id !== 'string') return raw.id;
    let id = raw.id;
    if (seen.has(id)) {
      id = freshId(id, taken);
      taken.add(id);
    }
    seen.add(id);
    // 一批里有两件同号时，next 指的是先写的那件。
    if (!moved.has(raw.id)) moved.set(raw.id, id);
    return id;
  });
  return batch.map((raw, index) => {
    const options = Array.isArray(raw.options) ? raw.options.map((option: unknown) => {
      if (!isObject(option) || !isObject(option.echo) || typeof option.echo.next !== 'string') return option;
      return { ...option, echo: { ...option.echo, next: moved.get(option.echo.next) ?? option.echo.next } };
    }) : raw.options;
    return { raw: { ...raw, id: ids[index], options }, was: ids[index] === raw.id ? null : String(raw.id) };
  });
}

/** 读入粘贴的一件或几件事，列出每一件的全部问题。读不出 JSON 时返回说明。 */
export function readPaste(text: string, definitions: readonly Definition[]): Pasted[] | string {
  const parsed = extract(text);
  if (parsed === undefined) return '读不出内容。请粘贴完整的 JSON：一件事是一对花括号，几件事放在一对方括号里。';
  const list = Array.isArray(parsed) ? parsed as unknown[] : [parsed];
  if (list.length === 0) return '方括号里什么也没有。';
  const own = ownThings(definitions);
  const before = definitions.filter((item): item is LifeDraft => item.type === 'life');
  const batch = renumber(list.map((raw): Raw => (isObject(raw) ? { ...raw, type: raw.type ?? 'life' } : { type: 'life' })), idsOf(definitions));
  const outlines = batch.map(({ raw }) => outline(raw));
  const result = batch.map(({ raw, was }, index): Pasted => {
    const id = typeof raw.id === 'string' ? raw.id : '';
    const title = typeof raw.title === 'string' && raw.title !== '' ? raw.title : `第 ${index + 1} 件`;
    if (!isObject(list[index])) return { title, id, was, item: null, issues: ['不是一件事，应当是一对花括号'] };
    if (raw.type !== 'life') return { title, id, was, item: null, issues: [`type 是 ${String(raw.type)}，不是人生事件`] };
    const checked = modLife.safeParse(raw);
    const issues = checked.success ? [] : checked.error.issues.flatMap((issue) => describe(issue, raw));
    const around = [...before, ...outlines];
    try {
      issues.push(...lifeIssues(checked.success ? checked.data : patched(raw), around, own).map((issue) => issue.replace(/^的/, '')));
    } catch {
      // 形状差得太远，没法再往下检查；格式的问题已经列出。
    }
    return { title, id, was, item: checked.success ? checked.data : null, issues: [...new Set(issues)] };
  });
  // 依赖的事没能加入，这一件也就不能单独加入。
  for (let settled = false; !settled;) {
    const good = result.filter((entry) => entry.issues.length === 0).map((entry) => entry.item!);
    settled = true;
    for (const entry of result) {
      if (entry.issues.length > 0) continue;
      const broken = lifeIssues(entry.item!, [...before, ...good], own);
      if (broken.length === 0) continue;
      entry.issues.push('本身没有问题，但与它相连的事有问题，要一起改好');
      settled = false;
    }
  }
  return result;
}
