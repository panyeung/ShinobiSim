// 自动写一批内容：npm run content:auto -- life 20 冬天。
// 需要先设好 LLM_URL、LLM_MODEL，需要密钥时再设 LLM_KEY。任何提供 /chat/completions 接口的服务都行，本机模型也行。
import { spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, renameSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';

const OUT = '.tmp/auto';
const FIXES = 3;
/** 一次请模型写几件：写得越多越容易偷懒。 */
const BATCH: Record<string, number> = { life: 4, lore: 4, stories: 1, errands: 4, techniques: 6, creatures: 4, sites: 2, institutions: 3, knowledge: 4, places: 2, clans: 2, pacts: 3, paths: 2, packs: 1, talk: 10, scenes: 10, jobs: 10 };

const [kind, ...rest] = process.argv.slice(2);
const { LLM_URL, LLM_MODEL, LLM_KEY, LLM_REVIEW_MODEL } = process.env;

function tool(name: string, ...args: string[]): { code: number; out: string; text: string } {
  const { status, stdout, stderr } = spawnSync(process.execPath, ['--import', 'tsx', `tools/${name}.ts`, ...args], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return { code: status ?? 1, out: stdout, text: `${stdout}${stderr}`.trim() };
}
async function ask(model: string, prompt: string, name: string): Promise<string> {
  const started = Date.now();
  const reply = await fetch(`${LLM_URL!.replace(/\/+$/, '')}/chat/completions`, {
    method: 'POST', headers: { 'content-type': 'application/json', ...(LLM_KEY === undefined ? {} : { authorization: `Bearer ${LLM_KEY}` }) },
    body: JSON.stringify({ model, messages: [{ role: 'user', content: prompt }] }), signal: AbortSignal.timeout(600_000),
  });
  if (!reply.ok) throw new Error(`模型服务回答 ${reply.status}：${(await reply.text()).slice(0, 300)}`);
  const body = (await reply.json()) as { choices?: { message?: { content?: string } }[]; usage?: { total_tokens?: number } };
  const text = body.choices?.[0]?.message?.content ?? '';
  if (text === '') throw new Error('模型没有写出内容');
  writeFileSync(`${OUT}/${name}`, text);
  console.log(`  ${model} 用了 ${Math.round((Date.now() - started) / 1000)} 秒${body.usage?.total_tokens === undefined ? '' : `，${body.usage.total_tokens} 个词元`}，原文在 ${OUT}/${name}`);
  return text;
}
const files = (): string[] => (existsSync(`content/${kind}`) ? readdirSync(`content/${kind}`).map((name) => `content/${kind}/${name}`) : []);

/** 写一批：写稿、收稿、检查、改稿。改了几轮仍不合格的移到一旁，不影响其余的。 */
async function batch(index: number, args: string[]): Promise<string[]> {
  const prompt = tool('content-prompt', kind, ...args);
  if (prompt.code !== 0 || prompt.out.trim() === '') throw new Error(prompt.text || '没有要写的内容');
  const before = new Set(files());
  const answer = `${kind}-${index}.txt`;
  await ask(LLM_MODEL!, prompt.out, answer);
  console.log(tool('content-add', kind, `${OUT}/${answer}`).text.replace(/^/gm, '  '));
  for (let round = 1; round <= FIXES && tool('content', '--check').text.includes('错误 '); round += 1) {
    const fix = tool('content-prompt', 'fix');
    console.log(`  有不合格的，改第 ${round} 轮`);
    const name = `${kind}-${index}-fix-${round}.txt`;
    await ask(LLM_MODEL!, fix.out, name);
    const added = tool('content-add', kind, `${OUT}/${name}`, '--replace');
    if (added.code !== 0) console.log(added.text.replace(/^/gm, '  '));
  }
  for (const file of new Set([...tool('content', '--check').text.matchAll(/^错误 (content\/\S+\.json)/gm)].map((match) => match[1]))) if (!before.has(file) && existsSync(file)) {
    renameSync(file, `${OUT}/${basename(file)}`);
    console.log(`  ${file} 改不好，移到 ${OUT}/`);
  }
  const done = tool('content');
  if (done.code !== 0) throw new Error(`内容检查没有通过，请看：\n${done.text}`);
  return files().filter((file) => !before.has(file));
}

async function main(): Promise<void> {
  if (kind !== 'phrases' && !Object.hasOwn(BATCH, kind ?? '')) throw new Error(`用法：npm run content:auto -- ${Object.keys(BATCH).join('、')} 或 phrases，再写件数和主题，例如 npm run content:auto -- life 20 冬天`);
  if (LLM_URL === undefined || LLM_MODEL === undefined) throw new Error('先设好环境变量 LLM_URL 与 LLM_MODEL，见 docs/CONTENT.md');
  mkdirSync(OUT, { recursive: true });
  const start = tool('content');
  if (start.code !== 0) throw new Error(`开始之前内容就没有通过检查，先改好：\n${start.text}`);
  const written: string[] = [];
  if (kind === 'phrases') await batch(1, rest);
  else {
    const total = Number(rest[0]) || BATCH[kind];
    for (let index = 1, left = total; left > 0; index += 1, left -= BATCH[kind]) {
      console.log(`第 ${index} 批，共 ${Math.ceil(total / BATCH[kind])} 批`);
      written.push(...await batch(index, [...(kind === 'packs' ? [] : [String(Math.min(left, BATCH[kind]))]), ...rest.slice(1)]));
    }
    console.log(`新增 ${written.length} 个文件。`);
  }
  const lines = kind === 'talk' || kind === 'scenes' || kind === 'jobs';
  if (kind !== 'phrases' && kind !== 'packs' && (lines || written.length > 0) && LLM_REVIEW_MODEL !== undefined) {
    // 短句都收进 added 这个话题。
    const review = tool('content-prompt', 'review', ...(kind === 'life' ? [] : [kind]), ...(lines ? ['added'] : written.map((file) => basename(file, '.json'))));
    if (review.out.trim() !== '') console.log(`\n审稿意见：\n${await ask(LLM_REVIEW_MODEL, review.out, 'review.txt')}`);
  }
  console.log('写完了。请自己读一遍：npm run content:view。人生事件可以再试跑：npm run content:try。');
}
await main().catch((error: unknown) => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
