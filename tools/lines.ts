// 短句（人物说的话、此时此地）的检查、合并与缺口统计。单独运行：npx tsx tools/lines.ts --coverage [年数] [种子]，看下一批该写什么。
import { readdirSync, readFileSync } from 'node:fs';
import { BASE } from '../src/engine/content';
import { runMonth } from '../src/engine/month';
import { createContent } from '../src/engine/registry';
import { ageOf, Sim } from '../src/engine/sim';
import type { GameEvent } from '../src/engine/types';
import { createWorld } from '../src/engine/worldgen';
import { canTalk, GATES, gateOf, LINE_SLOTS, LINE_WORDS, matching, sceneFacts, talkFacts, type Facts, type LineEntry, type LineKind, type When } from '../src/ui/lines';
import { style } from './style';

export interface LineIssue { level: 'error' | 'warn'; file: string; at: string; message: string }
export const LINE_KINDS: Readonly<Record<LineKind, { label: string; size: readonly [number, number] }>> = {
  talk: { label: '人物说的话', size: [6, 60] },
  scenes: { label: '此时此地', size: [15, 80] },
};
const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const show = (value: unknown): string => (value === undefined ? '空' : JSON.stringify(value));
export const whenText = (when: When): string => JSON.stringify(when);
const sameWhen = (when: When): string => JSON.stringify(Object.entries(when).map(([word, value]) => [word, String(value)]).sort());
/** 取值写回 JSON 里该有的样子：true 与月份不是字符串。 */
const valueOf = (word: string, text: string): string | number | boolean => (text === 'true' ? true : word === 'month' ? Number(text) : text);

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
};
const touches = (when: When, side: Side): string | undefined => Object.keys(side).find((word) => word in when && (side[word] === ANY || side[word]!.includes(String(when[word]))));

export function whenIssues(kind: LineKind, when: unknown): { at: string; message: string }[] {
  const words = LINE_WORDS[kind];
  if (!isObject(when)) return [{ at: 'when', message: '要写成对象，例如 {"season":"winter"}；没有条件就写 {}' }];
  const out: { at: string; message: string }[] = [];
  for (const [word, value] of Object.entries(when)) {
    if (!Object.hasOwn(words, word)) {
      out.push({ at: `when.${word}`, message: `没有「${word}」这种条件，可用的是 ${Object.keys(words).join('、')}` });
      continue;
    }
    const { values } = words[word];
    const right = !Array.isArray(value) && Object.hasOwn(values, String(value)) && (value === valueOf(word, String(value)));
    if (!right) out.push({ at: `when.${word}`, message: `不能是 ${show(value)}，只能写 ${Object.entries(values).map(([id, label]) => `${show(valueOf(word, id))}（${label}）`).join('、')} 之一${Array.isArray(value) ? '；几种情形都合适就分成几条写，或不写这个条件' : ''}` });
  }
  if (out.length > 0) return out;
  const clean = when as When;
  for (const [a, b, why] of CLASHES[kind]) {
    const [x, y] = [touches(clean, a), touches(clean, b)];
    if (x !== undefined && y !== undefined) out.push({ at: 'when', message: `${x} 与 ${y} 不会同时成立：${why}` });
  }
  const far = (word: 'creature' | 'ruin', list: readonly { id: string; name: string; provinces: readonly string[] }[]): void => {
    const item = list.find((entry) => entry.id === clean[word]);
    if (item !== undefined && clean.province !== undefined && !item.provinces.includes(String(clean.province))) out.push({ at: 'when', message: `${item.name}不会在 ${String(clean.province)}，只会在 ${item.provinces.join('、')}` });
  };
  if (kind === 'scenes') {
    far('creature', BASE.creatures);
    far('ruin', BASE.ruins);
  }
  return out;
}

// ---------- 句子 ----------

/** 写到了却没有限定的东西：句子会在不对的时候冒出来。 */
const HINTS: readonly (readonly [RegExp, readonly string[], string])[] = [
  [/[雪冰]|结霜|下霜/u, ['season', 'month', 'province'], '冰雪霜冻'],
  [/蝉|酷暑|炎夏|盛夏|落叶|初春|开春|春[天日夏]|夏[天日夜]|秋[天日风]|冬[天日夜]|入[春夏秋冬]|秋收|寒冬/u, ['season', 'month'], '某个季节'],
  [/打仗|战事|前线|开战/u, ['at_war'], '战事'],
  [/海[边风浪鸦面]|沙丘|风沙|沼泽|渡口|渡船|草原|雪山|悬崖|梯田/u, ['province'], '某处的地形'],
];

export function lineIssues(kind: LineKind, line: unknown, when: When): { level: LineIssue['level']; message: string }[] {
  if (typeof line !== 'string') return [{ level: 'error', message: '要写一句文字' }];
  const out: string[] = [];
  const slots = LINE_SLOTS[kind];
  const names = Object.keys(slots).map((slot) => `{${slot}}`).join('、');
  for (const [, slot] of line.matchAll(/\{([^{}]*)\}/g)) if (!Object.hasOwn(slots, slot)) out.push(`不能用 {${slot}}，只能用 ${names}`);
  if (/[{}]/.test(line.replace(/\{[^{}]*\}/g, ''))) out.push('有不成对的花括号');
  const read = line.replace(/\{(\w+)\}/g, (_, slot: string) => slots[slot] ?? '某某');
  const [min, max] = LINE_KINDS[kind].size;
  const size = [...read].length;
  if (size < min || size > max) out.push(`要写 ${min} 到 ${max} 个字，现在是 ${size} 个（槽位按填好的算）`);
  out.push(...style(line).map((issue) => issue.replace(/改用 .*$/u, '改用「那个人」「对方」或省去主语')));
  if (/\d/.test(line)) out.push('数字用汉字写');
  if (/\s/.test(line)) out.push('不要有空格或换行');
  if (!/[。？！…]$/u.test(line)) out.push('要以句号、问号或感叹号结尾');
  if (/[，。、；：！？]{2}/u.test(line)) out.push('标点重复');
  if (kind === 'talk' && /[「」“”]/u.test(line)) out.push('不要写引号，显示时会自动加上；句中要引用时用『』');
  if (kind === 'talk' && line.includes('{me}说')) out.push('只写说出口的话，不写「某某说」');
  if (kind === 'scenes' && /我/u.test(line)) out.push('用「你」称呼玩家，或省去主语，不用「我」');
  const hints = HINTS.filter(([pattern, words]) => pattern.test(line) && !words.some((word) => word in when)).map(([, words, what]) => ({ level: 'warn' as const, message: `写到了${what}，条件里却没有 ${words.join('、')}，别的时候也会出现` }));
  return [...out.map((message) => ({ level: 'error' as const, message })), ...hints];
}

/** 检查一种短句的全部文件，一次列出全部问题。有错误时不返回条目。 */
export function checkLines(kind: LineKind, files: readonly { file: string; raw: unknown }[]): { issues: LineIssue[]; entries: LineEntry[] } {
  const issues: LineIssue[] = [];
  const entries: LineEntry[] = [];
  const seen = new Map<string, string>();
  for (const { file, raw } of files) {
    const report = (level: LineIssue['level'], at: string, message: string): void => void issues.push({ level, file, at, message });
    if (!Array.isArray(raw)) { report('error', '', '要是一个 JSON 数组，每项写成 {"when":{…},"lines":["…"]}'); continue; }
    const whens = new Map<string, number>();
    raw.forEach((entry: unknown, index) => {
      if (!isObject(entry)) return report('error', String(index), '要写成 {"when":{…},"lines":["…"]}');
      for (const key of Object.keys(entry)) if (key !== 'when' && key !== 'lines') report('error', `${index}.${key}`, '没有这个字段，只能写 when、lines');
      const { when, lines } = entry;
      const wrong = whenIssues(kind, when);
      for (const issue of wrong) report('error', `${index}.${issue.at}`, issue.message);
      const clean = wrong.length === 0 ? when as When : {};
      if (wrong.length === 0) {
        const key = sameWhen(clean);
        if (whens.has(key)) report('error', `${index}.when`, `与第 ${whens.get(key)} 项的条件相同，合成一项`);
        else whens.set(key, index);
      }
      if (!Array.isArray(lines) || lines.length === 0) return report('error', `${index}.lines`, '要写成一组句子，至少一句');
      lines.forEach((line: unknown, position) => {
        const at = `${index}.lines.${position}`;
        // 条件没读懂时，先不提醒「没有限定」，免得误导。
        for (const issue of lineIssues(kind, line, clean)) if (issue.level === 'error' || wrong.length === 0) report(issue.level, at, issue.message);
        if (typeof line !== 'string') return;
        const other = seen.get(line);
        if (other !== undefined) report('error', at, `与 ${other} 完全相同`);
        else seen.set(line, `${file} 的 ${at}`);
      });
      entries.push({ when: clean, lines: lines as string[] });
      return undefined;
    });
  }
  // 有文件没读懂时，先不说缺少兜底的句子。
  if (issues.every((item) => item.level !== 'error')) {
    for (const gate of GATES[kind]) {
      const count = entries.filter((entry) => sameWhen(entry.when) === sameWhen(gate)).reduce((total, entry) => total + entry.lines.length, 0);
      const whole = entries.some((entry) => sameWhen(entry.when) === sameWhen(gate) && entry.lines.length >= 2);
      if (!whole) issues.push({ level: 'error', file: `content/${kind}`, at: '', message: `要有一项的 when 正好是 ${whenText(gate)}，写两句以上，好让${gate === GATES[kind][0] ? '任何时候' : '这种处境'}都有话可说；现在有 ${count} 句` });
    }
  }
  return { issues, entries: issues.some((item) => item.level === 'error') ? [] : entries };
}

/** 把模型写的条目并进一个文件：条件相同的合在一起，已有的句子略过，不合格的写明原因。 */
export function mergeLines(kind: LineKind, target: LineEntry[], existing: ReadonlySet<string>, added: unknown): { count: number; bad: string[] } {
  const bad: string[] = [];
  const known = new Set([...existing, ...target.flatMap((entry) => entry.lines)]);
  let count = 0;
  for (const [index, entry] of (Array.isArray(added) ? added : [added]).entries()) {
    if (!isObject(entry) || !Array.isArray(entry.lines) || entry.lines.length === 0) { bad.push(`第 ${index + 1} 项：要写成 {"when":{…},"lines":["…"]}`); continue; }
    const extra = Object.keys(entry).filter((key) => key !== 'when' && key !== 'lines').map((key) => `没有 ${key} 这个字段`);
    const wrong = [...extra, ...whenIssues(kind, entry.when).map((issue) => `${issue.at}：${issue.message}`)];
    if (wrong.length > 0) { bad.push(`第 ${index + 1} 项 ${show(entry.when)}：${wrong.join('；')}`); continue; }
    const when = entry.when as When;
    for (const line of entry.lines as unknown[]) {
      const issues = lineIssues(kind, line, when).filter((issue) => issue.level === 'error');
      if (issues.length > 0) { bad.push(`${whenText(when)}「${String(line)}」：${issues.map((issue) => issue.message).join('；')}`); continue; }
      if (known.has(line as string)) continue;
      known.add(line as string);
      const home = target.find((item) => sameWhen(item.when) === sameWhen(when));
      if (home === undefined) target.push({ when, lines: [line as string] });
      else home.lines.push(line as string);
      count += 1;
    }
  }
  return { count, bad };
}

/** 一项占几行，句子各占一行，便于比对改动。 */
export const formatLines = (entries: readonly LineEntry[]): string =>
  `[\n${entries.map(({ when, lines }) => `  {\n    "when": ${JSON.stringify(when)},\n    "lines": [\n${lines.map((line) => `      ${JSON.stringify(line)}`).join(',\n')}\n    ]\n  }`).join(',\n')}\n]\n`;

// ---------- 缺口 ----------

export interface Gap { when: When; label: string; times: number }
const LEAD: Readonly<Record<LineKind, readonly string[]>> = { talk: ['relation'], scenes: ['stay', 'season'] };
const label = (kind: LineKind, when: When): string => Object.entries(when).map(([word, value]) => `${LINE_WORDS[kind][word].note.split('；')[0]}：${LINE_WORDS[kind][word].values[String(value)]}`).join('，');
/** 天天都成立、单独写也没有多少意思的条件，不算缺口。 */
const DULL = new Set(['your_age', 'age', 'month']);

/** 推演若干年，记下玩家遇到过哪些处境，其中哪些没有专门写的句子。次数是「人次月」。 */
export function coverage(entries: Readonly<Record<LineKind, readonly LineEntry[]>>, years: number, seed: string): Record<LineKind, { shown: number; plain: number; gaps: Gap[] }> {
  const content = createContent();
  const { world, events } = createWorld(content, { seed, start: 0, scenario: null })!;
  const all: GameEvent[] = [...events];
  const tally = { talk: { shown: 0, plain: 0, gaps: new Map<string, Gap>() }, scenes: { shown: 0, plain: 0, gaps: new Map<string, Gap>() } };
  const note = (kind: LineKind, facts: Facts): void => {
    const count = tally[kind];
    const open = matching(kind, entries[kind], facts);
    const gate = gateOf(kind, facts)?.at ?? {};
    count.shown += 1;
    if (open.every((entry) => Object.keys(entry.when).every((word) => word in gate))) count.plain += 1;
    const true_ = Object.entries(facts).flatMap(([word, values]) => values.map((value) => [word, valueOf(word, value)] as const));
    const wants = new Map<string, When>();
    const want = (parts: readonly (readonly [string, string | number | boolean])[]): void => {
      const when = { ...gate, ...Object.fromEntries(parts) };
      if (parts.every(([word]) => DULL.has(word)) || whenIssues(kind, when).length > 0) return;
      if (!open.some((entry) => Object.entries(when).every(([word, value]) => entry.when[word] === value))) wants.set(sameWhen(when), when);
    };
    for (const one of true_) {
      want([one]);
      if (LEAD[kind].includes(one[0])) for (const two of true_) if (two[0] !== one[0] && !DULL.has(two[0])) want([one, two]);
    }
    for (const [key, when] of wants) {
      const gap = count.gaps.get(key) ?? { when, label: label(kind, when), times: 0 };
      gap.times += 1;
      count.gaps.set(key, gap);
    }
  };
  for (let month = 0; month < years * 12; month += 1) {
    if (world.player.id === null) world.player.id = world.people.find((person) => person.died === null && ageOf(world, person) >= 192)?.id ?? null;
    world.player.assist.enabled = true;
    const sim = new Sim(world, content);
    runMonth(sim);
    all.push(...sim.events);
    const me = world.player.id === null ? null : world.people[world.player.id];
    if (me === null) continue;
    const now = new Sim(world, content);
    note('scenes', sceneFacts(now, all, me));
    for (const other of now.living) if (canTalk(world, me, other)) note('talk', talkFacts(now, all, me, other));
  }
  const done = (kind: LineKind) => ({ ...tally[kind], gaps: [...tally[kind].gaps.values()].sort((a, b) => b.times - a.times || (sameWhen(a.when) < sameWhen(b.when) ? -1 : 1)) });
  return { talk: done('talk'), scenes: done('scenes') };
}
/** 单个条件的缺口最先写；两个条件的在后面，各取遇到最多的。 */
export function topGaps(kind: LineKind, gaps: readonly Gap[], count: number): Gap[] {
  const base = (gap: Gap): number => Object.keys(gap.when).filter((word) => !GATES[kind].some((gate) => gate[word] === gap.when[word])).length;
  return [...gaps.filter((gap) => base(gap) <= 1).slice(0, count), ...gaps.filter((gap) => base(gap) > 1).slice(0, count)];
}

export const readLines = (kind: LineKind): { file: string; raw: unknown }[] =>
  readdirSync(`content/${kind}`).filter((name) => name.endsWith('.json')).sort().map((name) => ({ file: `content/${kind}/${name}`, raw: JSON.parse(readFileSync(`content/${kind}/${name}`, 'utf8')) as unknown }));

if (process.argv[1]?.endsWith('lines.ts')) {
  const [years, seed] = process.argv.slice(2).filter((item) => item !== '--coverage');
  const checked = { talk: checkLines('talk', readLines('talk')), scenes: checkLines('scenes', readLines('scenes')) };
  if (checked.talk.entries.length === 0 || checked.scenes.entries.length === 0) {
    console.error('句子还没有通过检查，先运行 npm run content。');
    process.exitCode = 1;
  } else {
    const span = Number(years) || 60;
    const result = coverage({ talk: checked.talk.entries, scenes: checked.scenes.entries }, span, seed ?? 'lines-1');
    for (const kind of ['talk', 'scenes'] as const) {
      const { shown, plain, gaps } = result[kind];
      console.log(`${LINE_KINDS[kind].label}（${kind}）：推演 ${span} 年，用到 ${shown} 次，其中 ${plain} 次（${Math.round((plain / Math.max(1, shown)) * 100)}%）只有平常话可说。`);
      console.log('遇到过、却没有专门写的处境，从最常见的写起：');
      for (const { when, label: text, times } of topGaps(kind, gaps, 20)) console.log(`  ${String(times).padStart(6)} 次  ${whenText(when)}  ${text}`);
      console.log('');
    }
  }
}
