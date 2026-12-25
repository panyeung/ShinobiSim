import { BASE } from '../engine/content';
import { NATIVE, NO_THINGS, type Things } from './things';

/** 短句的条件与槽位。界面、模组与工具共用，不带校验格式的库。 */

/**
 * 随处境而变的短句：人物说的话（talk）、此时此地（scenes）与合约的缘由（jobs），共用一套机制。
 * 句子是 content/ 里的数据，当场按世界选出，从不存盘。写法与原因见 docs/LINES.md。
 */
export const LINE_IDS = ['talk', 'scenes', 'jobs'] as const;
export type LineKind = (typeof LINE_IDS)[number];
export type When = Record<string, string | number | boolean>;
export interface LineEntry { when: When; lines: string[] }

export interface WordSpec {
  /** 给写作者看的解释。 */
  note: string;
  /** 可用的取值与解释。 */
  values: Readonly<Record<string, string>>;
  /** 一时一事比常态更该先说，挑选时算作两个条件。 */
  event?: true;
}
const named = (items: readonly { id: string; name: string }[]): Record<string, string> => Object.fromEntries(items.map((item) => [item.id, item.name]));
const yes = (text: string): Record<string, string> => ({ true: text });
const AGES = { child: '孩童，12 岁以下', youth: '少年，13 至 19 岁', adult: '成年，20 至 54 岁', elder: '老人，55 岁起' };
const HEALTH = { injured: '身上有伤', ill: '有病在身' };
const RENOWN = { known: '小有名气或更响', famous: '颇有声望或更响', infamous: '风评不佳或更差' };
const SEASON: WordSpec = { note: '季节', values: { spring: '三月到五月', summer: '六月到八月', autumn: '九月到十一月', winter: '十二月到二月' } };
const MONTH: WordSpec = { note: '月份，比季节更细；与 season 只写一个', values: Object.fromEntries(Array.from({ length: 12 }, (_, index) => [String(index + 1), `${index + 1} 月`])) };
const PROVINCE: WordSpec = { note: '所在的省', values: named(NATIVE.provinces) };
const WAR: WordSpec = { note: '所在之地的国家正在打仗', values: yes('正在打仗') };
const UPWARD = { some: '有一些，或更多', high: '高' };
const SIGNED = { low: '低，心里是反着的', ...UPWARD };
const axis = (note: string, low: string, high: string): WordSpec => ({ note, values: { low, high } });

export const LINE_WORDS: Readonly<Record<LineKind, Readonly<Record<string, WordSpec>>>> = {
  talk: {
    relation: {
      note: '说话的人是玩家的什么人',
      values: {
        partner: '伴侣', parent: '父母，或养育玩家的人', child: '子女', sibling: '兄弟姐妹', teacher: '师父', pupil: '弟子', clanmate: '同族的人', friend: '不是亲人的朋友，信任和好感都有一些',
        enemy: '对玩家有怨、又没有好感的人', stranger: '非亲非故，彼此还谈不上有什么看法',
      },
    },
    trust: { note: '说话的人对玩家的信任', values: SIGNED },
    affection: { note: '说话的人对玩家的好感', values: SIGNED },
    rivalry: { note: '说话的人对玩家的怨怼', values: UPWARD },
    fear: { note: '说话的人对玩家的畏惧', values: UPWARD },
    obligation: { note: '说话的人觉得亏欠玩家', values: UPWARD },
    ambition: axis('说话的人的野心', '安于现状', '志在四方'),
    caution: axis('说话的人的谨慎', '敢于冒险', '步步为营'),
    loyalty: axis('说话的人的忠诚', '独来独往', '重情守诺'),
    empathy: axis('说话的人的共情', '冷淡疏离', '体恤他人'),
    curiosity: axis('说话的人的好奇', '墨守成规', '凡事好奇'),
    age: { note: '说话的人的年纪', values: AGES },
    your_age: { note: '玩家的年纪', values: AGES },
    career: { note: '说话的人有哪个行当的资格', values: named(BASE.careers) },
    post: { note: '说话的人的地位', values: { chief: '某个定居点的主事', clan_head: '一族之长' } },
    health: { note: '说话的人的身体', values: HEALTH, event: true },
    your_health: { note: '玩家的身体', values: HEALTH, event: true },
    mood: { note: '说话的人的心绪', values: { stressed: '压力很大', grieving: '一年内死了父母、伴侣或子女' }, event: true },
    recent: { note: '半年内的事', values: { beat_you: '与玩家交手，赢了玩家', lost_to_you: '与玩家交手，输给玩家', fought_beside: '与玩家站在同一边打过一场', new_child: '刚添了孩子' }, event: true },
    your_renown: { note: '玩家的名声', values: RENOWN },
    at_war: WAR,
    province: PROVINCE,
    season: SEASON,
    month: MONTH,
  },
  scenes: {
    stay: { note: '玩家此刻的处境；不写就是平常地待在某处，下面三种必须写明', values: { road: '在路上', captive: '被人关着', realm: '在灵界里' } },
    season: SEASON,
    month: MONTH,
    province: PROVINCE,
    land: { note: '脚下是谁的地方', values: { own_clan: '本族的家乡', foreign: '别国的地方，不是家乡所在的国家' } },
    at_war: WAR,
    food: { note: '当地最大的定居点的粮食', values: { short: '不够吃', plenty: '够吃三个月以上' } },
    stress: { note: '玩家的压力', values: { high: '很大', low: '几乎没有' } },
    health: { note: '玩家的身体', values: HEALTH, event: true },
    mourning: { note: '玩家一年内死了父母、伴侣或子女', values: yes('还在难过'), event: true },
    post: { note: '玩家的地位', values: { chief: '某个定居点的主事', clan_head: '一族之长' } },
    age: { note: '玩家的年纪', values: AGES },
    creature: { note: '同一省里有传说生物', values: { any: '任何一只', ...named(NATIVE.creatures) }, event: true },
    ruin: { note: '同一省里有没坍塌的遗迹', values: { any: '任何一处', ...named(NATIVE.ruins) } },
  },
  // 一份合约从发布到结束，缘由不能变，所以这里只有发布时就定下的事。
  jobs: {
    kind: {
      note: '哪一种合约；每条都必须写明',
      values: {
        courier: '送信到别的省', deliver: '从别处买来货物，运回发布的地方', patrol: '在本地巡逻一个月', escort: '把本地的货物护送到别处', search: '替人寻找失去音信的亲人',
        mediate: '调解本地两个人的积怨', capture: '活捉一个名声很坏的人', infiltrate: '潜入敌国的一处地方，摸清底细',
      },
    },
    resource: { note: '货物是什么；只有 deliver 与 escort 有', values: { food: '粮食', materials: '材料，如木料、麻布、铁' } },
    province: { note: '发布合约的地方在哪个省', values: PROVINCE.values },
    to: { note: '要送到哪个省；只有 courier 与 escort 有', values: PROVINCE.values },
    season: { note: '发布时的季节', values: SEASON.values },
    month: { note: '发布时的月份', values: MONTH.values },
  },
};
/** 花括号里可以写什么，以及检查时用的示例。 */
export const LINE_SLOTS: Readonly<Record<LineKind, Readonly<Record<string, string>>>> = {
  talk: { you: '川濑遥', me: '霜月岳', place: '渡津' },
  scenes: { place: '渡津' },
  jobs: { town: '渡津町', place: '渡津' },
};

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const show = (value: unknown): string => (value === undefined ? '空' : JSON.stringify(value));

/** 取值写回 JSON 里该有的样子：true 与月份不是字符串。 */
export const valueOf = (word: string, text: string): string | number | boolean => (text === 'true' ? true : word === 'month' ? Number(text) : text);

// ---------- 条件 ----------

/** 取值写 null 表示写了这个词就算。 */
type Side = Readonly<Record<string, readonly string[] | null>>;
const ANY = null;
/** 不会同时成立的条件：两边都写到就报错。 */
const CLASHES: Readonly<Record<LineKind, readonly (readonly [Side, Side, string])[]>> = {
  talk: [
    [{ season: ANY }, { month: ANY }, 'season 与 month 只写一个'],
    [{ relation: ['stranger'] }, { trust: ANY, affection: ANY, rivalry: ANY, fear: ANY, obligation: ANY }, '陌生人对玩家还谈不上信任、好感、怨怼、畏惧或亏欠'],
    [{ relation: ['stranger'] }, { ambition: ANY, caution: ANY, loyalty: ANY, empathy: ANY, curiosity: ANY }, '性情要玩家信得过对方才看得出来，陌生人看不出'],
    [{ relation: ['friend'] }, { trust: ['low'], affection: ['low'] }, '朋友的信任和好感都不低'],
    [{ relation: ['enemy'] }, { affection: ['some', 'high'] }, '有怨的人对玩家没有好感'],
    [{ relation: ['partner', 'parent', 'teacher'] }, { age: ['child'] }, '孩童不会是伴侣、父母或师父'],
    [{ relation: ['partner', 'child'] }, { your_age: ['child'] }, '玩家还是孩童，不会有伴侣或子女'],
    [{ age: ['child'] }, { career: ANY, post: ANY }, '孩童没有资格，也不会主事'],
    [{ age: ['child'] }, { recent: ['new_child'] }, '孩童不会有子女'],
  ],
  scenes: [
    [{ season: ANY }, { month: ANY }, 'season 与 month 只写一个'],
    [{ stay: ['realm'] }, { province: ANY, land: ANY, food: ANY, at_war: ANY, creature: ANY, ruin: ANY }, '灵界不在任何省里'],
    [{ age: ['child'] }, { post: ANY }, '孩童不会主事'],
  ],
  jobs: [
    [{ season: ANY }, { month: ANY }, 'season 与 month 只写一个'],
    [{ resource: ANY }, { kind: ['courier', 'patrol', 'search', 'mediate', 'capture', 'infiltrate'] }, '只有运送和护送才有货物'],
    [{ to: ANY }, { kind: ['deliver', 'patrol', 'search', 'mediate', 'capture', 'infiltrate'] }, '只有送信和护送才有要去的省'],
  ],
};
const touches = (when: When, side: Side): string | undefined => Object.keys(side).find((word) => word in when && (side[word] === ANY || side[word]!.includes(String(when[word]))));

/** own 是模组自己添加的异兽、遗迹与省，也可以指名。 */
export function whenIssues(kind: LineKind, when: unknown, own: Things = NO_THINGS): { at: string; message: string }[] {
  const words = LINE_WORDS[kind];
  if (!isObject(when)) return [{ at: 'when', message: '要写成对象，例如 {"season":"winter"}；没有条件就写 {}' }];
  const out: { at: string; message: string }[] = [];
  for (const [word, value] of Object.entries(when)) {
    if (!Object.hasOwn(words, word)) {
      out.push({ at: `when.${word}`, message: `没有「${word}」这种条件，可用的是 ${Object.keys(words).join('、')}` });
      continue;
    }
    const more = kind === 'scenes' && word === 'creature' ? own.creatures : kind === 'scenes' && word === 'ruin' ? own.ruins : word === 'province' || word === 'to' ? own.provinces : [];
    const values = { ...words[word].values, ...named(more) };
    const right = !Array.isArray(value) && Object.hasOwn(values, String(value)) && (value === valueOf(word, String(value)));
    if (!right) out.push({ at: `when.${word}`, message: `不能是 ${show(value)}，只能写 ${Object.entries(values).map(([id, label]) => `${show(valueOf(word, id))}（${label}）`).join('、')} 之一${Array.isArray(value) ? '；几种情形都合适就分成几条写，或不写这个条件' : ''}` });
  }
  if (out.length > 0) return out;
  const clean = when as When;
  if (kind === 'jobs' && clean.kind === undefined) out.push({ at: 'when', message: '要写明 kind，是哪一种合约' });
  for (const [a, b, why] of CLASHES[kind]) {
    const [x, y] = [touches(clean, a), touches(clean, b)];
    if (x !== undefined && y !== undefined) out.push({ at: 'when', message: `${x} 与 ${y} 不会同时成立：${why}` });
  }
  const far = (word: 'creature' | 'ruin', list: readonly { id: string; name: string; provinces: readonly string[] }[]): void => {
    const item = list.find((entry) => entry.id === clean[word]);
    if (item !== undefined && clean.province !== undefined && !item.provinces.includes(String(clean.province))) out.push({ at: 'when', message: `${item.name}不会在 ${String(clean.province)}，只会在 ${item.provinces.join('、')}` });
  };
  if (kind === 'scenes') {
    far('creature', [...NATIVE.creatures, ...own.creatures]);
    far('ruin', [...NATIVE.ruins, ...own.ruins]);
  }
  return out;
}

