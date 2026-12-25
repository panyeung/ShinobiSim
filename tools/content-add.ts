// 收下模型写的内容：npm run content:add -- life 文件.json，或 lore、stories、packs、talk、scenes、phrases。
import { existsSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import type { LineEntry } from '../src/ui/lines';
import { phraseIssues } from '../src/ui/phrases';
import { formatLines, mergeLines, readLines } from './lines';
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

/** 短句并进一个话题的文件；不合格的略过，逐句写明原因。 */
function addLines(kind: 'talk' | 'scenes', data: unknown, topic: string, replace: boolean): void {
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

function run(kind: string, file: string, replace: boolean, topic: string | undefined): void {
  const data = extract(readFileSync(file, 'utf8'));
  if (kind === 'talk' || kind === 'scenes') addLines(kind, data, topic ?? 'added', replace && topic !== undefined);
  else if (kind === 'life' || kind === 'lore' || kind === 'stories' || kind === 'packs') {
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
  if (!['life', 'lore', 'stories', 'packs', 'talk', 'scenes', 'phrases'].includes(kind) || file === undefined) {
    console.error('用法：npm run content:add -- life、lore、stories、packs、talk、scenes 或 phrases，再写文件名，例如 npm run content:add -- lore 回答.json；talk 与 scenes 还可以再写收进哪个话题，例如 npm run content:add -- talk 回答.json winter');
    process.exitCode = 1;
  } else run(kind, file, process.argv.includes('--replace'), topic);
}
