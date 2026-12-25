import { PHRASE_DATA } from '../content/phrases';

/**
 * 同一件事的多种说法。这里登记每句话用在哪里、能用哪些 {槽位}；句子本身在 content/phrases/ 里。
 * form：subject 必须以 {me} 开头，小传里会省去主语；free 是完整的一句；clause 是半句，不带句末标点。
 */
export interface PhraseSpec { note: string; slots: readonly string[]; form: 'subject' | 'free' | 'clause' }
export const PHRASES = {
  'event.death_age': { note: '有人寿终', slots: ['me', 'age'], form: 'subject' },
  'event.death_illness': { note: '有人病逝', slots: ['me', 'age'], form: 'subject' },
  'event.death_combat': { note: '有人死于战斗', slots: ['me', 'age'], form: 'subject' },
  'event.awakening': { note: '有人经历觉醒；path 是觉醒的名称', slots: ['me', 'path'], form: 'subject' },
  'event.captured': { note: 'me 被 other 俘获', slots: ['me', 'other'], form: 'subject' },
  'event.escape_succeeded': { note: 'me 从 other 手中逃脱', slots: ['me', 'other'], form: 'subject' },
  'event.artifact_found': { note: '在 where（遗迹或灵界）得到文物', slots: ['me', 'where', 'artifact'], form: 'subject' },
  'event.realm_entered': { note: '踏入灵界', slots: ['me', 'realm'], form: 'subject' },
  'event.pact_made': { note: '与 patron 立约；pact 是约的名称', slots: ['me', 'patron', 'pact'], form: 'subject' },
  'event.technique_learned': { note: '自己领会一招', slots: ['me', 'technique'], form: 'subject' },
  'event.technique_taught': { note: '从 other 处学到秘传', slots: ['me', 'other', 'technique'], form: 'subject' },
  'event.couple_formed': { note: '两人结为伴侣', slots: ['me', 'other'], form: 'subject' },
  'event.couple_ended': { note: '两人分开', slots: ['me', 'other'], form: 'subject' },
  'event.birth': { note: 'me 与 other 迎来孩子 child', slots: ['me', 'other', 'child'], form: 'subject' },
  'event.newcomer': { note: 'me 搬来定居，擅长 skill', slots: ['me', 'town', 'skill'], form: 'subject' },
  'event.good_time': { note: '两人相处愉快', slots: ['me', 'other'], form: 'subject' },
  'event.bad_time': { note: '两人话不投机', slots: ['me', 'other'], form: 'subject' },
  'event.contract_completed': { note: '完成合约；kind 如护送、寻人，pay 是酬金', slots: ['me', 'town', 'kind', 'pay'], form: 'subject' },
  'event.creature_slain': { note: '杀死异兽', slots: ['me', 'creature'], form: 'subject' },
  'event.ruin_opened': { note: '打开遗迹，通往灵界的入口显现', slots: ['me', 'ruin', 'realm'], form: 'subject' },
  'event.clan_leader': { note: '成为一族之首', slots: ['me', 'clan'], form: 'subject' },
  'event.office_filled': { note: '做了一地的主事', slots: ['me', 'town'], form: 'subject' },
  'event.institution_founded': { note: '建起学院、医馆之类；place 是其名称', slots: ['me', 'town', 'place'], form: 'subject' },
  'event.knowledge_invented': { note: '发明一项知识', slots: ['me', 'town', 'knowledge'], form: 'subject' },
  'event.village_founded': { note: '带人建起新村；name 是村名', slots: ['me', 'place', 'name'], form: 'subject' },
  'event.nation_formed': { note: '脱离旧国，自立新国', slots: ['me', 'town', 'from', 'name'], form: 'free' },
  'event.war_declared': { note: '两国开战', slots: ['from', 'to'], form: 'free' },
  'story.age': { note: '隔了多年，用年纪起头；age 是中文数字', slots: ['age'], form: 'clause' },
  'story.same_year': { note: '与上一件事同年', slots: [], form: 'clause' },
  'story.next_year': { note: '在上一件事的次年', slots: [], form: 'clause' },
  'story.later': { note: '过了几年；gap 如“三年”', slots: ['gap'], form: 'clause' },
  'story.born_here': { note: '开头：生在编年史之内；clan 如“，是风见氏的人”，也可能为空', slots: ['me', 'when', 'place', 'clan'], form: 'subject' },
  'story.born_before': { note: '开头：生在编年史之前', slots: ['me', 'clan'], form: 'subject' },
  'story.bloodline': { note: '身负血脉', slots: ['blood'], form: 'free' },
  'story.best_skill': { note: '最拿手的技能', slots: ['skill'], form: 'free' },
  'story.contracts': { note: '完成过多少合约；count 如“两份”', slots: ['count'], form: 'free' },
  'story.childless': { note: '有过伴侣，没有子女', slots: [], form: 'free' },
  'story.nature': { note: '旁人眼里的性情；traits 如“重情义，又谨慎”', slots: ['traits'], form: 'free' },
  'story.unfinished': { note: '在世者的结尾', slots: ['me', 'age'], form: 'subject' },
  'story.fame_high': { note: '名声极好', slots: [], form: 'clause' },
  'story.fame_good': { note: '名声不错', slots: [], form: 'clause' },
  'story.fame_none': { note: '默默无闻', slots: [], form: 'clause' },
  'story.fame_bad': { note: '名声不好', slots: [], form: 'clause' },
  'story.fame_worst': { note: '名声极坏', slots: [], form: 'clause' },
  'story.handed': { note: '结尾：故事由继承人 other 接着讲', slots: ['other'], form: 'free' },
} as const satisfies Record<string, PhraseSpec>;
export type PhraseKey = keyof typeof PHRASES;

/** 同一颗种子总是选中同一句，重看时文字不变。 */
export function phrase(key: PhraseKey, seed: number): string {
  const lines = PHRASE_DATA[key];
  let hash = 2166136261;
  for (const char of `${key}:${seed}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return lines[((hash ^ (hash >>> 15)) >>> 0) % lines.length];
}

/** 一句话的全部问题。 */
export function phraseIssues(key: string, line: string): string[] {
  const spec = (PHRASES as Record<string, PhraseSpec>)[key];
  if (spec === undefined) return [`没有「${key}」这个用处；可用的见 src/ui/phrases.ts`];
  const out: string[] = [];
  const used = [...line.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1]);
  for (const name of new Set(used)) if (!spec.slots.includes(name)) out.push(`不能用 {${name}}，只能用 ${spec.slots.map((slot) => `{${slot}}`).join('、') || '纯文字'}`);
  for (const slot of spec.slots) if (!used.includes(slot)) out.push(`漏了 {${slot}}`);
  if (/[{}]/.test(line.replace(/\{[^{}]*\}/g, ''))) out.push('有不成对的花括号');
  if (spec.form === 'subject' && !line.startsWith('{me}')) out.push('必须以 {me} 开头');
  if (spec.form === 'clause' ? /[，。、；：！？]$/u.test(line) : !line.endsWith('。')) out.push(spec.form === 'clause' ? '是半句话，结尾不要标点' : '要以句号结尾');
  return out;
}
