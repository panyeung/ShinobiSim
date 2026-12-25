// 风物志的检查与写作资料，供 content.ts 与 content-prompt.ts 使用。
import { BASE, type Collection } from '../src/engine/content';
import { GROUPS, KINDS, WORDS, type Group, type Kind, type LoreDef, type Shape, type Word } from '../src/ui/lore';
import { ADDITIONS, expand } from '../src/engine/additions';
import { isThingKind, NATIVE, NO_THINGS, thingName } from '../src/mods/things';
import { askText, givesText, grantsText, pactText, SKILL } from '../src/ui/text';

export interface LoreIssue { level: 'error' | 'warn'; file: string; at: string; message: string }
interface Item { id: string; name: string; desc?: string }
export const itemsOf = (kind: Collection): readonly Item[] => (isThingKind(kind) ? NATIVE[kind] : BASE[kind]) as unknown as readonly Item[];
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const show = (value: unknown): string => (value === undefined ? '空' : JSON.stringify(value));
const choices = (kind: Collection): string => itemsOf(kind).map((item) => `${item.id}（${item.name}）`).join('、');
export const LIMITS = { text: [20, 160], title: [2, 12], parts: [2, 6] } as const;
const long = (text: string): number => [...text].length;

function shapeIssue(shape: Shape, value: unknown): string | null {
  if ('ref' in shape) return itemsOf(shape.ref).some((item) => item.id === value) ? null : `没有 ${show(value)} 这一项，可用的是 ${choices(shape.ref)}`;
  if ('words' in shape) return shape.words.includes(value as string) ? null : `不能是 ${show(value)}，只能是 ${shape.words.join('、')} 之一`;
  return Number.isInteger(value) && (value as number) >= shape.from && (value as number) <= shape.to ? null : `要写 ${shape.from} 到 ${shape.to} 的整数，不能是 ${show(value)}`;
}
export const plainShape = (shape: unknown): shape is Shape => isObject(shape) && ('ref' in shape && typeof shape.ref === 'string' || Array.isArray(shape.words) || typeof shape.from === 'number');

/** 一个条件的全部问题。 */
export function knownIssues(known: unknown, at: string, nested = false): { at: string; message: string }[] {
  const words = Object.keys(WORDS);
  if (!isObject(known) || Object.keys(known).length !== 1) return [{ at, message: `要写成只有一项的对象，例如 {"visited":"p4"}${isObject(known) && Object.keys(known).length > 1 ? '；要同时满足几项，用 {"all":[…]}' : ''}` }];
  const [word, value] = Object.entries(known)[0];
  if (word === 'any' || word === 'all') {
    if (nested) return [{ at, message: 'any 与 all 里面不能再套 any 或 all' }];
    if (!Array.isArray(value) || value.length < 2) return [{ at: `${at}.${word}`, message: '至少要有两个条件，只有一个就直接写它' }];
    return value.flatMap((item, index) => knownIssues(item, `${at}.${word}.${index}`, true));
  }
  if (!words.includes(word)) return [{ at, message: `没有「${word}」这种条件，可用的是 ${words.join('、')}，以及 any、all` }];
  const spec = WORDS[word as Word];
  const here = `${at}.${word}`;
  if (plainShape(spec.shape)) {
    const issue = shapeIssue(spec.shape, value);
    if (issue !== null) return [{ at: here, message: issue }];
    return word === 'knowledge' && BASE.knowledge.find((item) => item.id === value)?.initial === true ? [{ at: here, message: '这项知识一开始就流传，等于没有条件；换一项，或不写 known' }] : [];
  }
  const fields = spec.shape as Record<string, Shape>;
  if (!isObject(value)) return [{ at: here, message: `要写成对象，例如 ${JSON.stringify({ [word]: spec.example })}` }];
  return [
    ...Object.keys(value).filter((key) => !(key in fields)).map((key) => ({ at: `${here}.${key}`, message: `没有这个字段，只能写 ${Object.keys(fields).join('、')}` })),
    ...Object.entries(fields).flatMap(([key, shape]) => { const issue = shapeIssue(shape, value[key]); return issue === null ? [] : [{ at: `${here}.${key}`, message: issue }]; }),
  ];
}

/** 检查所有条目，一次列出全部问题；没有错误时按内容的先后排好。 */
export function checkLore(files: readonly { file: string; raw: unknown }[], style: (text: string) => string[]): { issues: LoreIssue[]; entries: LoreDef[] } {
  const issues: LoreIssue[] = [];
  const entries: LoreDef[] = [];
  const [abouts, titles, texts] = [new Map<string, string>(), new Map<string, string>(), new Map<string, string>()];
  const once = (seen: Map<string, string>, key: string, file: string): string | undefined => { const other = seen.get(key); if (other === undefined) seen.set(key, file); return other; };
  for (const { file, raw } of files) {
    const error = (at: string, message: string): void => void issues.push({ level: 'error', file, at, message });
    const extra = (value: Record<string, unknown>, allowed: readonly string[], at: string): void => { for (const key of Object.keys(value)) if (!allowed.includes(key)) error(`${at}${key}`, `没有这个字段，只能写 ${allowed.join('、')}`); };
    if (!isObject(raw)) { error('', '一个文件写一篇，要是一个 JSON 对象'); continue; }
    extra(raw, ['id', 'about', 'title', 'group', 'parts'], '');
    const { id, about, title, group, parts } = raw;

    if (!GROUPS.includes(group as Group)) error('group', `不能是 ${show(group)}，只能是 ${GROUPS.join('、')} 之一`);
    if (about === null) {
      if (typeof id !== 'string' || !/^topic-[a-z0-9-]{1,40}$/.test(id)) error('id', `about 为 null 的题目，编号要以 topic- 开头，后面是小写英文、数字和连字符，不能是 ${show(id)}`);
    } else {
      const [kind, item, ...rest] = String(about).split(':');
      if (typeof about !== 'string' || !Object.hasOwn(KINDS, kind) || rest.length > 0) error('about', `不能是 ${show(about)}，要写成「种类:编号」或 null，种类是 ${Object.keys(KINDS).join('、')} 之一`);
      else if (!itemsOf(kind as Kind).some((entry) => entry.id === item)) error('about', `${kind} 里没有 ${show(item)}，可用的是 ${choices(kind as Kind)}`);
      else {
        if (id !== `${kind}-${item}`) error('id', `写 ${about} 的条目，编号应为 ${kind}-${item}，不能是 ${show(id)}`);
        if (GROUPS.includes(group as Group) && group !== KINDS[kind as Kind]) error('group', `${kind} 归在「${KINDS[kind as Kind]}」，不能放进「${String(group)}」`);
        const other = once(abouts, about, file);
        if (other !== undefined) error('about', `${other} 已经写过它，一样东西只写一篇`);
      }
    }
    if (typeof id === 'string' && file !== `content/lore/${id}.json`) error('id', `文件名要与编号一致，应为 ${id}.json`);

    if (typeof title !== 'string' || long(title) < LIMITS.title[0] || long(title) > LIMITS.title[1]) error('title', `要写 ${LIMITS.title.join(' 到 ')} 个字`);
    else {
      for (const issue of style(title)) error('title', issue);
      if (/[。！]$/u.test(title)) error('title', '标题不要以句号结尾');
      const other = once(titles, title, file);
      if (other !== undefined) error('title', `标题与 ${other} 重复`);
    }

    if (!Array.isArray(parts) || parts.length < LIMITS.parts[0] || parts.length > LIMITS.parts[1]) error('parts', `要写 ${LIMITS.parts.join(' 到 ')} 段`);
    if (!Array.isArray(parts)) continue;
    parts.forEach((part: unknown, index) => {
      const at = `parts.${index}`;
      if (!isObject(part)) return error(at, '每段要写成 {"text":"…","known":{…}}，不设条件就省去 known');
      extra(part, ['text', 'known'], `${at}.`);
      if ('known' in part) for (const issue of knownIssues(part.known, `${at}.known`)) error(issue.at, issue.message);
      if (typeof part.text !== 'string') return error(`${at}.text`, '要写一段文字');
      const size = long(part.text);
      if (size < LIMITS.text[0] || size > LIMITS.text[1]) error(`${at}.text`, `要写 ${LIMITS.text.join(' 到 ')} 个字，现在是 ${size} 个`);
      for (const issue of style(part.text)) error(`${at}.text`, issue.replace(/改用 .*$/u, '改用名字、「对方」或省去主语'));
      if (/[{}]/.test(part.text)) error(`${at}.text`, '不能用花括号，这里没有槽位');
      if (/\n/.test(part.text)) error(`${at}.text`, '一段里不要换行，另起一段就再写一项');
      if (!/[。？！」…]$/u.test(part.text)) error(`${at}.text`, '要以句末标点结尾');
      const other = once(texts, part.text, `${file} 的 ${at}`);
      if (other !== undefined) error(`${at}.text`, `与 ${other} 完全相同`);
      for (const [name] of part.text.matchAll(/(?:风见|川濑|霜月|赤穗|[\u4e00-\u9fff]{2})氏/gu)) if (!NATIVE.clans.some((clan) => clan.name === name)) issues.push({ level: 'warn', file, at: `${at}.text`, message: `提到「${name}」，世上只有${NATIVE.clans.map((clan) => clan.name).join('、')}四家，请确认` });
      return undefined;
    });
    if (parts.length > 0 && parts.every((part) => isObject(part) && 'known' in part)) error('parts', '至少要有一段不写 known，让人一开始就能读到');
    entries.push(raw as unknown as LoreDef);
  }
  const kinds = Object.keys(KINDS);
  const order = (entry: LoreDef): number => {
    if (entry.about === null) return 1e6;
    const [kind, item] = entry.about.split(':');
    return kinds.indexOf(kind) * 1000 + itemsOf(kind as Kind).findIndex((other) => other.id === item);
  };
  return issues.some((item) => item.level === 'error') ? { issues, entries: [] } : { issues, entries: entries.sort((a, b) => order(a) - order(b) || (a.id < b.id ? -1 : 1)) };
}

const ROUTES = [...BASE.routes, ...expand(ADDITIONS).routes];
/** 写作时不能违背的事实，由基础内容生成。 */
export function facts(kind: Kind, id: string): string {
  const name = (of: Collection, key: string): string => itemsOf(of).find((item) => item.id === key)!.name;
  const names = (of: Collection, keys: readonly string[]): string => keys.map((key) => name(of, key)).join('、');
  const item = itemsOf(kind).find((entry) => entry.id === id)!;
  const out: string[] = [];
  const pick = <K extends Kind>(of: K): (typeof BASE)[K][number] => itemsOf(of).find((entry) => entry.id === id) as unknown as (typeof BASE)[K][number];
  switch (kind) {
    case 'provinces': {
      out.push(`地形${pick('provinces').terrain}`, `定居点：${NATIVE.settlements.filter((entry) => entry.province === id).map((entry) => entry.name).join('、') || '没有'}`);
      out.push(`道路：${ROUTES.filter((route) => route.a === id || route.b === id).map((route) => `到${name('provinces', route.a === id ? route.b : route.a)}${route.months}个月`).join('、')}`);
      out.push(`可能有的遗迹：${NATIVE.ruins.filter((entry) => entry.provinces.includes(id)).map((entry) => entry.name).join('、') || '没有'}`, `可能出没的异兽：${NATIVE.creatures.filter((entry) => entry.provinces.includes(id)).map((entry) => entry.name).join('、') || '没有'}`);
      break;
    }
    case 'settlements': {
      const def = pick('settlements');
      out.push(`在${name('provinces', def.province)}`, `${name('clans', def.clan)}的地方`, `每月产粮 ${def.foodMade} 用粮 ${def.foodUsed}，产材料 ${def.materialsMade} 用材料 ${def.materialsUsed}`);
      break;
    }
    case 'clans': {
      const def = pick('clans');
      out.push(`本家在${name('settlements', def.home)}`, `血脉${name('bloodlines', def.bloodline)}`, `秘传${name('techniques', def.technique)}，只有族人能自己领会，外人要由会的人亲自教`);
      break;
    }
    case 'bloodlines': out.push(`属于${NATIVE.clans.find((clan) => clan.bloodline === id)?.name ?? '无人'}`); break;
    case 'careers': out.push(`看重${pick('careers').skills.map((skill) => SKILL[skill]).join('、')}`, `由${name('blueprints', pick('careers').blueprint)}颁发资格，分三级，升级要经验也要年头`); break;
    case 'blueprints': out.push(`职位：${pick('blueprints').slots.join('、')}`, `每月维护粮食 ${pick('blueprints').upkeep}`, ...(pick('blueprints').needs === null ? [] : [`先要有人懂得${name('knowledge', pick('blueprints').needs!)}`]), ...(pick('blueprints').gives === undefined ? [] : [givesText(pick('blueprints').gives!), '不是每个世界都有'])); break;
    case 'techniques': {
      const def = pick('techniques');
      out.push(`${SKILL[def.skill]}，经验 ${def.minXp} 才能领会`, `打${{ head: '头部', torso: '躯干', arm: '手臂', leg: '腿部' }[def.area]}`, `距离${def.distances.map((step) => ['贴身', '近', '远'][step]).join('、')}`, `命中${def.hit > 0 ? '较高' : def.hit < 0 ? '较低' : '寻常'}，威力${def.power > 0 ? '较大' : def.power < 0 ? '较小' : '寻常'}`);
      break;
    }
    case 'knowledge': out.push(pick('knowledge').initial ? '一开始就流传' : '一开始没有人懂，要在学院研究出来', ...(pick('knowledge').needs.length === 0 ? [] : [`先要有${names('knowledge', pick('knowledge').needs)}`]), ...(pick('knowledge').helps === undefined ? [] : [`${name('blueprints', pick('knowledge').helps!.at)}${givesText(pick('knowledge').helps!.gives)}`]), '懂的人都死了、档案馆也没有抄本，就会失传'); break;
    case 'ruins': out.push(`在${pick('ruins').provinces.map((key) => name('provinces', key)).join('或')}，每个世界不同`, `里面通往${name('realms', pick('ruins').realm)}`, `封存着${name('artifacts', pick('ruins').held)}`, '最多承受六次探索；打开后十年无人探索会坍塌'); break;
    case 'realms': out.push(`入口在${name('ruins', pick('realms').ruin)}，封印打开后才能进`, '一次只容一人，最久十二个月；可能被困，可能伤到经络；三次试炼不过会被驱逐'); break;
    case 'creatures': out.push(`出没于${names('provinces', pick('creatures').provinces)}`, '世上只有一只，死了就不会再有'); break;
    case 'artifacts': {
      const [ruin, realm] = [NATIVE.ruins.find((entry) => entry.held === id || entry.relic === id), NATIVE.realms.find((entry) => entry.relic === id)];
      out.push(`世上只有一件，出自${ruin?.name ?? realm?.name ?? '未知之处'}`);
      break;
    }
    case 'pacts': out.push(`与${{ creature: '异兽', ruin: '遗迹之灵', realm: '灵界' }[pick('pacts').patron]}所立，为期 ${pick('pacts').term} 个月，每月供奉${pick('pacts').resource === 'food' ? '粮食' : '材料'} ${pick('pacts').tithe}`, `守约时${pactText(pick('pacts'))}`); break;
    case 'paths': {
      const { asks, grants, prime = 60 } = pick('paths');
      if (asks !== undefined) out.push(`要${asks.map((ask) => askText(ask, (key) => thingName(key, NO_THINGS))).join('，')}`, `觉醒后${grantsText(grants!)}`);
      out.push(`一世至多两人走上这条路，力量${prime} 个月后衰退，${prime * 2} 个月后消失`);
      break;
    }
  }
  return `${item.name}。${item.desc ?? ''}${out.join('；')}。`;
}
