// 收下模型写的内容：npm run content:add -- life 文件.json，或 lore、stories、errands、techniques、creatures、sites、institutions、knowledge、places、clans、pacts、paths、packs、talk、scenes、jobs、phrases。
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { LINE_IDS, type LineEntry, type LineKind } from '../src/mods/line-words';
import { ownThings } from '../src/mods/things';
import { SET_SIZE } from '../src/mods/lines';
import { phraseIssues } from '../src/ui/phrases';
import { formatLines, mergeLines, readLines, sameWhen } from './lines';
import { style } from './style';

/** 模型常在 JSON 前后加说明或代码围栏，取最外层的数组或对象。 */
export function extract(raw: string): unknown {
  // 有的模型会先写一段思考。
  const text = raw.replace(/<think>[\s\S]*?<\/think>/g, '');
  const start = text.search(/[[{]/);
  const end = Math.max(text.lastIndexOf(']'), text.lastIndexOf('}'));
  if (start < 0 || end < start) throw new Error('里面没有 JSON');
  return JSON.parse(text.slice(start, end + 1));
}

/** 把新句子并进已有的用处。重复的和不合格的略过，不合格的写明原因。 */
export function mergePhrases(files: Record<string, Record<string, string[]>>, added: Record<string, unknown>): { count: number; unknown: string[]; bad: string[] } {
  let count = 0;
  const unknown: string[] = [];
  const bad: string[] = [];
  for (const [key, lines] of Object.entries(added)) {
    const home = Object.values(files).find((item) => Object.hasOwn(item, key));
    if (home === undefined || !Array.isArray(lines)) {
      unknown.push(key);
      continue;
    }
    for (const line of lines) {
      const issues = typeof line === 'string' ? [...phraseIssues(key, line), ...style(line)] : ['不是文字'];
      if (issues.length > 0) bad.push(`${key}「${String(line)}」：${issues.join('；')}`);
      else if (!home[key].includes(line as string)) {
        home[key].push(line as string);
        count += 1;
      }
    }
  }
  return { count, unknown, bad };
}

const isLine = (kind: string): kind is LineKind => (LINE_IDS as readonly string[]).includes(kind);

/** 短句并进一个话题的文件；不合格的略过，逐句写明原因。 */
function addLines(kind: LineKind, data: unknown, topic: string, replace: boolean): void {
  if (!/^[a-z0-9-]{1,48}$/.test(topic)) throw new Error(`话题「${topic}」只能用小写英文、数字和连字符，它是文件名`);
  const path = `content/${kind}/${topic}.json`;
  const others = readLines(kind).filter((item) => Array.isArray(item.raw));
  const target = replace ? [] : [...(others.find((item) => item.file === path)?.raw ?? []) as LineEntry[]];
  const existing = new Set(others.filter((item) => item.file !== path).flatMap((item) => (item.raw as LineEntry[]).flatMap((entry) => entry.lines)));
  const { count, bad } = mergeLines(kind, target, existing, data);
  if (count > 0) writeFileSync(path, formatLines(target));
  if (bad.length > 0) console.log(`略过 ${bad.length} 处不合格的，可以把下面几行贴回给模型重写：\n${bad.map((item) => `- ${item}`).join('\n')}`);
  console.log(count > 0 ? `加入 ${count} 句，在 ${path}。` : '没有新的句子。');
}

const TYPE = { life: 'life', lore: 'lore', stories: 'story', errands: 'errand', techniques: 'technique', creatures: 'creature', sites: 'site', institutions: 'institution', knowledge: 'knowledge', places: 'place', clans: 'clan', pacts: 'pact', paths: 'path' } as const;
const isEntry = (kind: string): kind is keyof typeof TYPE => Object.hasOwn(TYPE, kind);
type Loose = Record<string, unknown> & { id?: unknown };

/** 把一件一篇的内容收进一个剧本包，而不是放进内置内容。编号相同的，只有写了 --replace 才换掉。 */
export function mergeIntoPack(pack: { definitions?: unknown }, kind: keyof typeof TYPE, added: readonly unknown[], replace: boolean): { done: string[]; skipped: string[] } {
  const list = (pack.definitions ??= []) as Loose[];
  if (!Array.isArray(list)) throw new Error('剧本包的 definitions 不是列表，先改好');
  const [done, skipped]: [string[], string[]] = [[], []];
  for (const raw of added as Loose[]) {
    const id = typeof raw === 'object' && raw !== null && typeof raw.id === 'string' ? raw.id : null;
    if (id === null) {
      skipped.push('有一篇没有编号');
      continue;
    }
    const at = list.findIndex((item) => item.type === TYPE[kind] && item.id === id);
    if (at >= 0 && !replace) {
      skipped.push(`${id} 已经在包里，要换掉就在命令末尾加 --replace`);
      continue;
    }
    const item = { type: TYPE[kind], ...raw };
    if (at >= 0) list[at] = item;
    else list.push(item);
    done.push(id);
  }
  return { done, skipped };
}

function packAt(id: string): { path: string; pack: { definitions?: unknown } } {
  const path = `content/packs/${id}.json`;
  if (!/^mod-[a-z0-9-]{1,44}$/.test(id) || !existsSync(path)) throw new Error(`没有剧本包 ${id}，已有的是 ${readdirSync('content/packs').map((name) => name.replace('.json', '')).join('、')}`);
  return { path, pack: JSON.parse(readFileSync(path, 'utf8')) as { definitions?: unknown } };
}
function addToPack(kind: keyof typeof TYPE, data: unknown, id: string, replace: boolean): void {
  const { path, pack } = packAt(id);
  const { done, skipped } = mergeIntoPack(pack, kind, Array.isArray(data) ? data : [data], replace);
  if (done.length > 0) writeFileSync(path, `${JSON.stringify(pack, null, 2)}\n`);
  for (const item of skipped) console.error(`略过：${item}`);
  if (skipped.length > 0) process.exitCode = 1;
  console.log(done.length > 0 ? `收进 ${path}：${done.join('、')}` : '没有收进任何内容。');
}

/** 短句并进包里同一种的那一组，编号与种类同名；写满了另起 talk-2、talk-3。不合格的略过并写明原因。 */
export function mergeLinesIntoPack(pack: { definitions?: unknown }, kind: LineKind, data: unknown): { count: number; bad: string[] } {
  const list = (pack.definitions ??= []) as (Loose & { entries?: LineEntry[] })[];
  if (!Array.isArray(list)) throw new Error('剧本包的 definitions 不是列表，先改好');
  const sets = list.filter((item) => item.type === 'lines' && item.for === kind && Array.isArray(item.entries)) as { entries: LineEntry[] }[];
  const existing = new Set(readLines(kind).flatMap((item) => (Array.isArray(item.raw) ? (item.raw as LineEntry[]).flatMap((entry) => entry.lines) : [])));
  for (const set of sets) for (const entry of set.entries) for (const line of entry.lines) existing.add(line);
  const fresh: LineEntry[] = [];
  const { count, bad } = mergeLines(kind, fresh, existing, data, ownThings(list as { type: string }[]));
  for (const { when, lines } of fresh) for (const line of lines) {
    const same = sets.map((set) => set.entries.find((entry) => sameWhen(entry.when) === sameWhen(when)));
    const home = same.find((entry) => entry !== undefined && entry.lines.length < SET_SIZE.lines);
    const room = sets.find((set, index) => same[index] === undefined && set.entries.length < SET_SIZE.entries);
    if (home !== undefined) home.lines.push(line);
    else if (room !== undefined) room.entries.push({ when, lines: [line] });
    else {
      let id: string = kind;
      for (let next = 2; list.some((item) => item.type === 'lines' && item.id === id); next += 1) id = `${kind}-${next}`;
      const set = { type: 'lines', id, for: kind, entries: [{ when, lines: [line] }] };
      list.push(set);
      sets.push(set);
    }
  }
  return { count, bad };
}
function addLinesToPack(kind: LineKind, data: unknown, id: string): void {
  const { path, pack } = packAt(id);
  const { count, bad } = mergeLinesIntoPack(pack, kind, data);
  if (count > 0) writeFileSync(path, `${JSON.stringify(pack, null, 2)}\n`);
  if (bad.length > 0) console.log(`略过 ${bad.length} 处不合格的，可以把下面几行贴回给模型重写：\n${bad.map((item) => `- ${item}`).join('\n')}`);
  console.log(count > 0 ? `收进 ${path}：${count} 句。` : '没有新的句子。');
}

function run(kind: string, file: string, replace: boolean, topic: string | undefined): void {
  const data = extract(readFileSync(file, 'utf8'));
  if (isLine(kind) && topic?.startsWith('mod-') === true) addLinesToPack(kind, data, topic);
  else if (isLine(kind)) addLines(kind, data, topic ?? 'added', replace && topic !== undefined);
  else if (topic !== undefined && isEntry(kind)) addToPack(kind, data, topic, replace);
  else if (isEntry(kind) || kind === 'packs') {
    for (const raw of (Array.isArray(data) ? data : [data]) as { id?: unknown; manifest?: { id?: unknown } }[]) {
      // 剧本包的编号写在 manifest 里。
      const item = { id: kind === 'packs' ? raw?.manifest?.id : raw?.id };
      if (typeof item?.id !== 'string' || !/^[a-z0-9-]{1,48}$/.test(item.id)) {
        console.error(`略过一篇：编号 ${JSON.stringify(item?.id)} 只能用小写英文、数字和连字符`);
        process.exitCode = 1;
        continue;
      }
      const path = `content/${kind}/${item.id}.json`;
      if (existsSync(path) && !replace) {
        console.error(`略过 ${item.id}：${path} 已经存在。确定要换掉时，在命令末尾加 --replace`);
        process.exitCode = 1;
        continue;
      }
      writeFileSync(path, `${JSON.stringify(raw, null, 2)}\n`);
      console.log(`写入 ${path}`);
    }
  } else {
    const names = readdirSync('content/phrases').filter((name) => name.endsWith('.json'));
    const files = Object.fromEntries(names.map((name) => [name, JSON.parse(readFileSync(`content/phrases/${name}`, 'utf8')) as Record<string, string[]>]));
    const { count, unknown, bad } = mergePhrases(files, data as Record<string, unknown>);
    for (const [name, value] of Object.entries(files)) writeFileSync(`content/phrases/${name}`, `${JSON.stringify(value, null, 2)}\n`);
    if (bad.length > 0) console.log(`略过 ${bad.length} 句不合格的，可以把下面几行贴回给模型重写：\n${bad.map((item) => `- ${item}`).join('\n')}`);
    console.log(`加入 ${count} 句。${unknown.length > 0 ? `不认识的用处：${unknown.join('、')}。` : ''}`);
  }
  console.log('接着运行 npm run content 检查。');
}

if (process.argv[1]?.endsWith('content-add.ts')) {
  const [kind, file, topic] = process.argv.slice(2).filter((item) => item !== '--replace');
  if (![...Object.keys(TYPE), 'packs', ...LINE_IDS, 'phrases'].includes(kind) || file === undefined) {
    console.error('用法：npm run content:add -- life、lore、stories、errands、techniques、creatures、sites、institutions、knowledge、places、clans、pacts、paths、packs、talk、scenes、jobs 或 phrases，再写文件名，例如 npm run content:add -- lore 回答.json；talk 与 scenes 还可以再写收进哪个话题，例如 npm run content:add -- talk 回答.json winter；前七种可以再写剧本包的编号，收进那个包，例如 npm run content:add -- stories 回答.json mod-last-well');
    process.exitCode = 1;
  } else run(kind, file, process.argv.includes('--replace'), topic);
}
