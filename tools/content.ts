// 内容检查与生成：npm run content。加 --check 只检查，不写文件；加 --lock 把现有编号记为已发布；加 --deep 细看每个剧本包十年里的表现。
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { expand, knowledgeId } from '../src/engine/additions';
import type { AddDef, AddKind } from '../src/mods/additions';
import type * as adds from '../src/mods/additions';
import type { ErrandDef } from '../src/engine/errand';
import type { LifeDef } from '../src/engine/life';
import type { StoryDef } from '../src/engine/story';
import type { StoryLock } from '../src/mods/story';
import type { Mod } from '../src/mods/schema';
import type { Sound } from '../src/ui/cue-schema';
import { CUE_IDS, CUES } from '../src/ui/cues';
import type { LineKind } from '../src/ui/lines';
import type { PortraitPart } from '../src/ui/portrait-parts';
import { z } from 'zod';
import { lifeLock, lifeLockIssues, type Lock } from './life-lock';
import { style } from './style';

z.config(z.locales.zhCN());

export interface Finding { file: string; at: string; message: string; level: 'error' | 'warn' }
const findings: Finding[] = [];
const report = (level: Finding['level'], file: string, at: string, message: string): void => void findings.push({ level, file, at, message });
const HEAD = '// 由 npm run content 从 content/ 生成，不要手改。\n';

export const jsonFiles = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir).filter((name) => name.endsWith('.json')).sort().map((name) => `${dir}/${name}`) : []);
export /** 便宜模型常犯的两种毛病；只提醒，由人判断。 */
const NICKNAME = /[老小阿][陈张李王刘赵孙周吴郑杨黄林何马罗福贵财]/u;
const PAST = /你当年|当年你|你小时候|你欠下的|你曾经/u;

function readJson(file: string): unknown {
  try {
    return JSON.parse(readFileSync(file, 'utf8'));
  } catch (error) {
    report('error', file, '', `不是有效的 JSON：${(error as Error).message}`);
    return undefined;
  }
}

/** 先写一份空的生成文件，检查所需的引擎代码才能载入。 */
const modules = async () => {
  const [life, phrases, engine, cues, portraits, packs, lore, stories, lines, errands, adds] = await Promise.all([import('../src/mods/life'), import('../src/ui/phrases'), import('../src/engine/life'), import('../src/ui/cue-schema'), import('../src/ui/portrait-parts'), import('./packs'), import('./lore'), import('../src/mods/story'), import('./lines'), import('../src/mods/errand'), import('../src/mods/additions')]);
  return { ...life, ...phrases, ...engine, ...cues, ...portraits, ...packs, ...stories, ...errands, ...adds, checkLore: lore.checkLore, checkLines: lines.checkLines };
};
type Tools = Awaited<ReturnType<typeof modules>>;

function lifeContent(tools: Tools): string {
  const lock = readJson('content/life.lock.json') as Lock[];
  const files = new Map<string, string>();
  const events: LifeDef[] = [];
  for (const file of jsonFiles('content/life')) {
    const raw = readJson(file);
    if (raw === undefined) continue;
    const parsed = tools.builtinLife.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) report('error', file, issue.path.join('.'), issue.message);
      continue;
    }
    const event = parsed.data as LifeDef;
    if (file !== `content/life/${event.id}.json`) report('error', file, 'id', `文件名要与编号一致，应为 ${event.id}.json`);
    files.set(event.id, file);
    events.push(event);
  }
  const titles = new Map<string, string>();
  for (const event of events) {
    const file = files.get(event.id)!;
    const warn = (at: string, message: string): void => report('warn', file, at, message);
    for (const issue of tools.lifeIssues(event, events)) report('error', file, '', issue);
    if (event.options.length < 3) report('error', file, 'options', '内置事件要有三个或四个选项');
    if (titles.has(event.title)) report('error', file, 'title', `标题与 ${titles.get(event.title)} 重复`);
    titles.set(event.title, event.id);
    const read = (at: string, text: string, ending: boolean): void => {
      for (const issue of style(text)) report('error', file, at, issue);
      if (ending && !/[。？！」…]$/u.test(text)) report('error', file, at, '要以句末标点结尾');
    };
    read('title', event.title, false);
    read('body', event.body, true);
    event.options.forEach((option, index) => {
      const at = `options.${index}`;
      read(`${at}.label`, option.label, false);
      if (/[。！]$/u.test(option.label)) report('error', file, `${at}.label`, '按钮文字不要以句号结尾');
      read(`${at}.past`, option.past, true);
      if (!option.past.includes('{me}')) report('error', file, `${at}.past`, '要用 {me} 写明是谁做的');
      if (Object.keys(option.effects).length === 0) report('error', file, `${at}.effects`, '每个选项都要有至少一种看得见的后果');
      if (Object.keys(option.lean).length === 0) warn(`${at}.lean`, '没有写性情倾向，旁人会随机选它');
      if (option.echo === undefined || option.echo.next !== undefined) return;
      read(`${at}.echo.text`, option.echo.text, true);
      if (option.echo.legacy !== undefined) {
        read(`${at}.echo.legacy`, option.echo.legacy, true);
        if (!option.echo.legacy.includes('{from}')) report('error', file, `${at}.echo.legacy`, '要用 {from} 写明是哪位先人的往事');
      }
      if (option.echo.alone !== undefined) read(`${at}.echo.alone.text`, option.echo.alone.text, true);
    });
    if (event.kind === 'stage' && event.every !== null && event.every < 60 && event.chance === undefined) warn('every', '相隔太短，会反复遇到；一般写 null，或 120 以上');
    if (event.options.every((option) => option.echo === undefined)) warn('options', '没有任何选项有多年后的回响');
  }
  // 已发布的编号记在存档里，不能消失。
  for (const item of lock) {
    const event = events.find((entry) => entry.id === item.id);
    if (event !== undefined) for (const issue of lifeLockIssues(item, event)) report('error', files.get(item.id)!, issue.at, issue.message);
    // 文件还在、只是格式不对时，上面已经报过。
    else if (!existsSync(`content/life/${item.id}.json`)) report('error', `content/life/${item.id}.json`, '', '这件事已经发布，存档里记着它，不能删除或改编号');
  }
  const order = new Map(lock.map((item, index) => [item.id, index]));
  events.sort((a, b) => (order.get(a.id) ?? 9999) - (order.get(b.id) ?? 9999) || (a.id < b.id ? -1 : 1));
  if (process.argv.includes('--lock') && findings.every((item) => item.level !== 'error')) {
    writeFileSync('content/life.lock.json', `[\n${events.map((item) => `  ${JSON.stringify(lifeLock(item))}`).join(',\n')}\n]\n`);
    console.log(`已把 ${events.length} 件人生事件记为已发布。`);
  }
  return `${HEAD}import type { LifeDef } from '../engine/life';\n\nexport const LIFE_DATA: readonly LifeDef[] = ${JSON.stringify(events, null, 2)};\n`;
}

function storyContent(tools: Tools): string {
  const lock = readJson('content/stories.lock.json') as StoryLock[];
  const stories: StoryDef[] = [];
  const broken = new Set<string>();
  const titles = new Map<string, string>();
  for (const file of jsonFiles('content/stories')) {
    const error = (at: string, message: string): void => report('error', file, at, message);
    const raw = readJson(file);
    const parsed = tools.storySchema.safeParse(raw);
    if (raw === undefined || !parsed.success) {
      broken.add(file);
      if (raw !== undefined) for (const issue of parsed.error?.issues ?? []) error(issue.path.join('.'), issue.message);
      continue;
    }
    const story = parsed.data as StoryDef;
    stories.push(story);
    if (file !== `content/stories/${story.id}.json`) error('id', `文件名要与编号一致，应为 ${story.id}.json`);
    if (titles.has(story.title)) error('title', `标题与 ${titles.get(story.title)} 重复`);
    titles.set(story.title, story.id);
    for (const issue of tools.storyIssues(story)) error(issue.at, issue.message);
    for (const { at, text, form } of tools.storyTexts(story)) {
      for (const issue of style(text)) error(at, issue);
      if (form === 'label' ? /[。！]$/u.test(text) : !/[。？！」…]$/u.test(text)) error(at, form === 'label' ? '标题和按钮文字不要以句号结尾' : '要以句末标点结尾');
      if (NICKNAME.test(text)) report('warn', file, at, '像是给配角起了名字。人物的名字由世界决定，请放进 roles，或只写身份');
      if (at.startsWith(`steps.${story.first}.`) && PAST.test(text)) report('warn', file, at, '像是替玩家编了一段过去。玩家没有做过的事不要写成做过');
      if (form === 'past' && !text.includes('{me}') && Object.keys(story.roles).every((role) => !text.includes(`{${role}}`)) && !text.includes('{place}')) report('warn', file, at, '没有写到任何人物，单独出现在编年史里时可能看不懂');
      if (form === 'end' && !text.includes('{me}')) error(at, '结局会单独写进小传，要用 {me} 写明是谁的故事');
    }
    const ends = Object.values(story.steps).filter((step) => step.kind === 'end').length;
    if (ends < 2) report('warn', file, 'steps', '只有一个结局，怎么选都一样');
  }
  // 格式都不对的文件上面已经报过，不再说它「不见了」。
  for (const item of lock) {
    const file = `content/stories/${item.id}.json`;
    if (!broken.has(file)) for (const issue of tools.lockIssues(item, stories.find((story) => story.id === item.id))) report('error', file, issue.at, issue.message);
  }
  const order = new Map(lock.map((item, index) => [item.id, index]));
  stories.sort((a, b) => (order.get(a.id) ?? 9999) - (order.get(b.id) ?? 9999) || (a.id < b.id ? -1 : 1));
  if (process.argv.includes('--lock') && findings.every((item) => item.level !== 'error')) {
    writeFileSync('content/stories.lock.json', `[\n${stories.map((item) => `  ${JSON.stringify(tools.storyLock(item))}`).join(',\n')}\n]\n`);
    console.log(`已把 ${stories.length} 个连环故事记为已发布。`);
  }
  return `${HEAD}import type { StoryDef } from '../engine/story';\n\nexport const STORY_DATA: readonly StoryDef[] = ${JSON.stringify(stories, null, 2)};\n`;
}

function errandContent(tools: Tools): string {
  const lock = readJson('content/errands.lock.json') as { id: string }[];
  const errands: ErrandDef[] = [];
  const titles = new Map<string, string>();
  for (const file of jsonFiles('content/errands')) {
    const error = (at: string, message: string): void => report('error', file, at, message);
    const raw = readJson(file);
    if (raw === undefined) continue;
    const parsed = tools.errandSchema.safeParse(raw);
    if (!parsed.success) {
      for (const issue of parsed.error.issues) error(issue.path.join('.'), issue.message);
      continue;
    }
    const def: ErrandDef = parsed.data;
    errands.push(def);
    if (file !== `content/errands/${def.id}.json`) error('id', `文件名要与编号一致，应为 ${def.id}.json`);
    if (titles.has(def.title)) error('title', `叫法与 ${titles.get(def.title)} 重复`);
    titles.set(def.title, def.id);
    for (const issue of tools.errandIssues(def)) error(issue.at, issue.message);
    for (const { at, text, ending } of tools.errandTexts(def)) {
      for (const issue of style(text)) error(at, issue);
      if (ending ? !/[。？！…]$/u.test(text) : /[。！？]$/u.test(text)) error(at, ending ? '要以句末标点结尾' : 'title 与 task 不要以句号结尾');
    }
    for (const [index, line] of def.why.entries()) if (/[你您我]/u.test(line)) error(`why.${index}`, '只说这件事的来由，不写「你」「我」');
    // 差事一年到头都会发布，写了季节却没有条件就会对不上。
    if (def.when?.season === undefined) for (const { at, text } of tools.errandTexts(def)) if (/[春夏秋冬]/u.test(text)) report('warn', file, at, '写到了季节，却没有用 when.season 限定，别的季节也会发布');
    if (def.why.length < 2) report('warn', file, 'why', '只有一句缘由，每次看到都一样，最好写两到四句');
  }
  // 发布过的编号可能写在存档的合约和编年史里。
  for (const { id } of lock) if (!existsSync(`content/errands/${id}.json`)) report('error', `content/errands/${id}.json`, '', '这件差事已经发布，存档里记着它，不能删除或改编号');
  const order = new Map(lock.map((item, index) => [item.id, index]));
  errands.sort((a, b) => (order.get(a.id) ?? 9999) - (order.get(b.id) ?? 9999) || (a.id < b.id ? -1 : 1));
  if (process.argv.includes('--lock') && findings.every((item) => item.level !== 'error')) {
    writeFileSync('content/errands.lock.json', `[\n${errands.map(({ id }) => `  ${JSON.stringify({ id })}`).join(',\n')}\n]\n`);
    console.log(`已把 ${errands.length} 件差事记为已发布。`);
  }
  return `${HEAD}import type { ErrandDef } from '../engine/errand';\n\nexport const ERRAND_DATA: readonly ErrandDef[] = ${JSON.stringify(errands, null, 2)};\n`;
}

/** 招式、异兽、秘境、制度、学问、地方、家族、契约与觉醒之路写进同一个生成文件。 */
function additionContent(tools: AddTools): string {
  const lock = readJson('content/additions.lock.json') as { kind: AddKind; id: string }[];
  const all: Record<AddKind, AddDef[]> = { techniques: [], creatures: [], sites: [], institutions: [], knowledge: [], places: [], clans: [], pacts: [], paths: [] };
  const found: { file: string; def: AddDef }[] = [];
  for (const kind of tools.ADD_IDS) {
    const { label } = tools.ADD_KINDS[kind];
    for (const file of jsonFiles(`content/${kind}`)) {
      const error = (at: string, message: string): void => report('error', file, at, message);
      const raw = readJson(file);
      if (raw === undefined) continue;
      const parsed = tools.addSchema(kind).safeParse(raw);
      if (!parsed.success) {
        for (const issue of parsed.error.issues) error(issue.path.join('.'), issue.message);
        continue;
      }
      const def: AddDef = parsed.data;
      all[kind].push(def);
      if (file !== `content/${kind}/${def.id}.json`) error('id', `文件名要与编号一致，应为 ${def.id}.json`);
      found.push({ file, def });
      for (const { at, text, ending } of tools.addTexts(def)) {
        for (const issue of style(text)) error(at, issue);
        if (ending ? !/[。？！…]$/u.test(text) : /[，。！？、]/u.test(text)) error(at, ending ? '要以句末标点结尾' : '名字里不要有标点');
      }
      if ('realm' in def && !def.realm.name.endsWith('界')) error('realm.name', '灵界的名字要以「界」结尾');
    }
    // 世界里的遗迹、文物和学会的招式都用编号记着。
    for (const { id } of lock.filter((item) => item.kind === kind)) if (!existsSync(`content/${kind}/${id}.json`)) report('error', `content/${kind}/${id}.json`, '', `这个${label}已经发布，存档里记着它，不能删除或改编号`);
    const order = new Map(lock.filter((item) => item.kind === kind).map((item, index) => [item.id, index]));
    all[kind].sort((a, b) => (order.get(a.id) ?? 9999) - (order.get(b.id) ?? 9999) || (a.id < b.id ? -1 : 1));
  }
  // 制度与学问、地方与家族、契约与觉醒之路彼此指名，读完全部再查。
  const own = expand(all as never);
  for (const { file, def } of found) {
    for (const { at, message } of tools.addIssues(def, own)) report('error', file, at, message);
    if ('points' in def && def.helps === null && ![...own.blueprints.map((item) => item.needs), ...own.knowledge.flatMap((item) => item.needs)].includes(knowledgeId(def.id))) report('warn', file, 'helps', '什么也不帮，也没有哪种制度或学问用得着它');
  }
  for (const { kind, id, at, message } of tools.nameClashes(all as never)) report('error', `content/${kind}/${id}.json`, at, message);
  if (process.argv.includes('--lock') && findings.every((item) => item.level !== 'error')) {
    const ids = tools.ADD_IDS.flatMap((kind) => all[kind].map(({ id }) => ({ kind, id })));
    writeFileSync('content/additions.lock.json', `[\n${ids.map((item) => `  ${JSON.stringify(item)}`).join(',\n')}\n]\n`);
    console.log(`已把 ${ids.length} 个${tools.ADD_NAMES}记为已发布。`);
  }
  return `${HEAD}import type { Additions } from '../engine/additions';\n\nexport const ADDITION_DATA: Additions = ${JSON.stringify(all, null, 2)};\n`;
}

function phraseContent(tools: Tools): string {
  const all: Record<string, string[]> = {};
  for (const file of jsonFiles('content/phrases')) {
    const raw = readJson(file);
    if (raw === undefined) continue;
    for (const [key, lines] of Object.entries(raw as Record<string, unknown>)) {
      if (!Array.isArray(lines) || lines.length === 0 || !lines.every((line) => typeof line === 'string')) {
        report('error', file, key, '要写成一组句子，至少一句');
        continue;
      }
      if (key in all) report('error', file, key, '在别的文件里已经写过');
      if (new Set(lines).size !== lines.length) report('error', file, key, '有重复的句子');
      lines.forEach((line: string, index) => { for (const issue of [...tools.phraseIssues(key, line), ...style(line)]) report('error', file, `${key}.${index}`, issue); });
      all[key] = lines as string[];
    }
  }
  for (const key of Object.keys(tools.PHRASES)) if (!(key in all)) report('error', 'content/phrases', key, '缺少这一项，至少要有一句');
  return `${HEAD}import type { PhraseKey } from '../ui/phrases';\n\nexport const PHRASE_DATA: Record<PhraseKey, readonly string[]> = ${JSON.stringify(all, null, 2)};\n`;
}

function packContent(tools: Tools): string {
  const packs: [file: string, mod: Mod][] = [];
  for (const file of jsonFiles('content/packs')) {
    const raw = readJson(file);
    const mod = raw === undefined ? null : tools.readPack(file, raw, report);
    if (mod !== null) packs.push([file, mod]);
  }
  const all = packs.map(([, mod]) => mod);
  for (const [file, mod] of packs) {
    const content = tools.tryPack(file, mod, all, report);
    if (content !== null && process.argv.includes('--deep')) console.log(tools.deepReport(mod, content));
  }
  return `${HEAD}import type { Mod } from '../mods/schema';\n\nexport const PACKS: readonly Mod[] = ${JSON.stringify(all, null, 2)};\n`;
}

function soundContent(tools: Tools): string {
  const all: Record<string, Sound> = {};
  const files = jsonFiles('content/sounds');
  for (const file of files) {
    const raw = readJson(file);
    if (raw === undefined) continue;
    const issues = tools.soundIssues(file.slice('content/sounds/'.length, -'.json'.length), raw);
    for (const { at, message } of issues) report('error', file, at, message);
    if (issues.length > 0) continue;
    const sound = raw as Sound;
    for (const issue of style(sound.note)) report('error', file, 'note', issue);
    all[sound.id] = sound;
  }
  for (const cue of CUE_IDS) if (!files.includes(`content/sounds/${cue}.json`)) report('error', `content/sounds/${cue}.json`, '', `缺少这个声音：${CUES[cue].note}`);
  return `${HEAD}import type { Sound } from '../ui/cue-schema';\nimport type { Cue } from '../ui/cues';\n\nexport const SOUND_DATA: Record<Cue, Sound> = ${JSON.stringify(all, null, 2)};\n`;
}

function portraitContent(tools: Tools): string {
  const parts: PortraitPart[] = [];
  const names = new Map<string, string>();
  let broken = false;
  for (const file of jsonFiles('content/portraits')) {
    const raw = readJson(file);
    const issues = raw === undefined ? [] : tools.partIssues(raw);
    for (const issue of issues) report('error', file, issue.at, issue.message);
    if (raw === undefined || issues.length > 0) {
      broken = true;
      continue;
    }
    const part = raw as PortraitPart;
    if (file !== `content/portraits/${part.id}.json`) report('error', file, 'id', `文件名要与编号一致，应为 ${part.id}.json`);
    const name = `${part.slot} ${part.name}`;
    if (names.has(name)) report('error', file, 'name', `名字与 ${names.get(name)} 重复`);
    names.set(name, part.id);
    parts.push(part);
  }
  // 有文件没读懂时，先不说缺少零件，免得误导。
  if (!broken) for (const issue of tools.setIssues(parts)) report('error', 'content/portraits', '', issue);
  return `${HEAD}import type { PortraitPart } from '../ui/portrait-parts';\n\nexport const PORTRAIT_PARTS: readonly PortraitPart[] = [\n${parts.map((part) => `  ${JSON.stringify(part)},\n`).join('')}];\n`;
}

function loreContent(tools: Tools): string {
  const files = jsonFiles('content/lore').map((file) => ({ file, raw: readJson(file) })).filter((item) => item.raw !== undefined);
  const { issues, entries } = tools.checkLore(files, style);
  findings.push(...issues);
  return `${HEAD}import type { LoreDef } from '../ui/lore';\n\nexport const LORE_DATA: readonly LoreDef[] = ${JSON.stringify(entries, null, 2)};\n`;
}

const lineContent = (kind: LineKind, name: string) => (tools: Tools): string => {
  const { issues, entries } = tools.checkLines(kind, jsonFiles(`content/${kind}`).map((file) => ({ file, raw: readJson(file) })).filter((item) => item.raw !== undefined));
  findings.push(...issues);
  return `${HEAD}import type { LineEntry } from '../ui/lines';\n\nexport const ${name}: readonly LineEntry[] = [\n${entries.map((entry) => `  ${JSON.stringify(entry)},\n`).join('')}];\n`;
};

/** 每种内容：生成到哪里，还没有时先放什么，怎样检查并生成。 */
const SOURCES: Record<string, { seed: string; make: (tools: Tools) => string }> = {
  'src/content/life.ts': { seed: 'export const LIFE_DATA = [];\n', make: lifeContent },
  'src/content/phrases.ts': { seed: 'export const PHRASE_DATA = {};\n', make: phraseContent },
  'src/content/sounds.ts': { seed: 'export const SOUND_DATA = {};\n', make: soundContent },
  'src/content/portraits.ts': { seed: 'export const PORTRAIT_PARTS = [];\n', make: portraitContent },
  'src/content/stories.ts': { seed: 'export const STORY_DATA = [];\n', make: storyContent },
  'src/content/errands.ts': { seed: 'export const ERRAND_DATA = [];\n', make: errandContent },
  'src/content/lore.ts': { seed: 'export const LORE_DATA = [];\n', make: loreContent },
  'src/content/talk.ts': { seed: 'export const TALK_DATA = [];\n', make: lineContent('talk', 'TALK_DATA') },
  'src/content/scenes.ts': { seed: 'export const SCENE_DATA = [];\n', make: lineContent('scenes', 'SCENE_DATA') },
  'src/content/jobs.ts': { seed: 'export const JOB_DATA = [];\n', make: lineContent('jobs', 'JOB_DATA') },
  'src/content/packs.ts': { seed: 'export const PACKS = [];\n', make: packContent },
};

const ADDED = 'src/content/additions.ts';
type AddTools = typeof adds;

async function main(): Promise<void> {
  for (const [file, { seed }] of Object.entries(SOURCES)) if (!existsSync(file)) writeFileSync(file, seed);
  // 风物志、短句与剧本包可以指名新添的东西，所以这一份先写好，别的代码再载入。
  if (!existsSync(ADDED)) writeFileSync(ADDED, 'export const ADDITION_DATA = { techniques: [], creatures: [], sites: [], institutions: [], knowledge: [], places: [], clans: [], pacts: [], paths: [] };\n');
  const before = readFileSync(ADDED, 'utf8');
  const added = additionContent(await import('../src/mods/additions'));
  const show = (): void => { for (const { level, file, at, message } of findings) console.log(`${level === 'error' ? '错误' : '提醒'} ${file}${at === '' ? '' : ` 的 ${at}`}：${message}`); };
  const broken = findings.filter((item) => item.level === 'error').length;
  if (broken > 0) {
    // 别的内容会指名它们，接着查只会连带报出一串「没有这样东西」。
    show();
    console.error(`共 ${broken} 处错误，没有生成。先改好这些，再查其余的内容。`);
    process.exitCode = 1;
    return;
  }
  const checking = process.argv.includes('--check');
  if (added !== before) writeFileSync(ADDED, added);
  const tools = await modules();
  const made: Record<string, string> = Object.fromEntries(Object.entries(SOURCES).map(([file, { make }]) => [file, make(tools)]));
  const errors = findings.filter((item) => item.level === 'error');
  show();
  // 只检查时不留下改动；有错时也退回原样。
  if (added !== before && (checking || errors.length > 0)) writeFileSync(ADDED, before);
  if (errors.length > 0) {
    console.error(`共 ${errors.length} 处错误，没有生成。`);
    process.exitCode = 1;
    return;
  }
  const stale = Object.entries(made).filter(([file, text]) => readFileSync(file, 'utf8') !== text).map(([file]) => file);
  if (added !== before) stale.unshift(ADDED);
  if (checking) {
    if (stale.length > 0) {
      console.error(`${stale.join('、')} 与 content/ 不一致，请运行 npm run content。`);
      process.exitCode = 1;
    } else console.log('内容检查通过。');
    return;
  }
  for (const file of stale) if (file !== ADDED) writeFileSync(file, made[file]);
  console.log(`内容检查通过，${stale.length === 0 ? '没有变化' : `更新了 ${stale.join('、')}`}。`);
}
await main();
