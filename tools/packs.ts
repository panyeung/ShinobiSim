/** 剧本包的检查：content/packs/ 里每个文件是一个随游戏附带的模组。由 tools/content.ts 调用。 */
import { z } from 'zod';
import type { Content } from '../src/engine/registry';
import type { World } from '../src/engine/types';
import type { LifeDef } from '../src/engine/life';
import { advanceMonth } from '../src/engine/advance';
import { check, execute, type Command } from '../src/engine/commands';
import { MARRIAGE_AGE, present, Sim } from '../src/engine/sim';
import { closeKin, partnerOf } from '../src/engine/systems/family';
import { createWorld } from '../src/engine/worldgen';
import { lifeIssues } from '../src/mods/life';
import { loreIssues } from '../src/mods/lore';
import { ownThings } from '../src/mods/things';
import { addIssues, addTexts, isAddition } from '../src/mods/additions';
import { errandIssues, errandTexts } from '../src/mods/errand';
import { storyIssues, storyTexts } from '../src/mods/story';
import type { StoryDef } from '../src/engine/story';
import { tryStory } from './story-try';
import { buildContent, checkMod, finishMod, fitManifest, ModError } from '../src/mods/load';
import { modSchema, type Definition, type Mod, type ModDraft } from '../src/mods/schema';
import { trialBuild, trialRun } from '../src/mods/trial';
import { checkLines } from './lines';
import { style } from './style';

z.config(z.locales.zhCN());

export type Report = (level: 'error' | 'warn', file: string, at: string, message: string) => void;

/** 每个包都一样的部分可以省略不写。数值固定，不随引擎版本变，否则已安装的包会对不上指纹。 */
const DEFAULTS = { author: '忍者编年史', license: 'CC-BY-4.0', engine: { min: '1.3.0', below: '2.0.0' }, dependencies: [], conflicts: [], loadAfter: [] };
const FILLED = ['format', 'formatVersion', 'contentHash'];
const shape = modSchema.omit({ contentHash: true });
const KINDS: Record<Definition['type'], string> = { override: '改动', trait: '特征', rule: '规则', scenario: '剧本', life: '人生事件', story: '连环故事', lore: '风物志', lines: '短句', errand: '差事', technique: '招式', creature: '异兽', site: '秘境', institution: '制度', knowledge: '学问', place: '地方', clan: '家族', pact: '契约', path: '觉醒之路' };

const isObject = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const place = (definitions: unknown, index: number, rest = ''): string => {
  const item = Array.isArray(definitions) ? (definitions[index] as unknown) : undefined;
  const name = isObject(item) && typeof item.type === 'string' ? `（${KINDS[item.type as Definition['type']] ?? item.type}${typeof item.id === 'string' ? ` ${item.id}` : ''}）` : '';
  return `definitions.${index}${name}${rest === '' ? '' : `.${rest}`}`;
};

interface Issue { path: PropertyKey[]; message: string; code: string; errors?: Issue[][]; keys?: string[] }
/** 条件与效果是「多选一」，直接报告只有一句「无效输入」；这里找出写的是哪一种，再报它里面的错。 */
function flatten(issue: Issue, value: unknown): { path: PropertyKey[]; message: string }[] {
  if (issue.code !== 'invalid_union' || issue.errors === undefined || issue.errors.length === 0) return [issue];
  const inner = issue.path.reduce<unknown>((node, key) => (node as Record<PropertyKey, unknown> | undefined)?.[key], value);
  const key = isObject(inner) ? Object.keys(inner) : [];
  if (key.length !== 1) return [{ path: issue.path, message: '每个条件或效果都要写成只有一个键的对象，例如 {"has_partner": {}}' }];
  const branch = issue.errors.find((errors) => errors.every((error) => error.path[0] === key[0]));
  if (branch === undefined) return [{ path: issue.path, message: `没有「${key[0]}」这种条件或效果` }];
  return branch.flatMap((error) => flatten(error, inner)).map((error) => ({ path: [...issue.path, ...error.path], message: error.message }));
}

/** 玩家会读到的每一段文字：位置、内容、是否要以句号结尾。 */
function texts({ manifest, definitions }: ModDraft): [at: string, text: string, ending: boolean][] {
  const out: [string, string, boolean][] = [['manifest.title', manifest.title, false], ['manifest.summary', manifest.summary, true]];
  definitions.forEach((item, index) => {
    const add = (at: string, text: string | undefined, ending: boolean): void => { if (text !== undefined && text !== '') out.push([place(definitions, index, at), text, ending]); };
    if (item.type === 'override') {
      if (typeof item.value === 'string' && ['name', 'desc', 'terrain', 'surname'].includes(item.path)) add('value', item.value, item.path === 'desc');
    } else if (item.type === 'trait') {
      add('name', item.name, false);
      add('desc', item.desc, true);
    } else if (item.type === 'rule') {
      add('title', item.title, false);
      add('body', item.body, true);
      item.choices?.forEach((choice, i) => add(`choices.${i}.label`, choice.label, false));
    } else if (item.type === 'scenario') {
      add('title', item.title, false);
      add('intro', item.intro, true);
      item.objectives.forEach((goal, i) => add(`objectives.${i}.label`, goal.label, false));
    } else if (item.type === 'story') {
      for (const { at, text, form } of storyTexts(item as StoryDef)) add(at, text, form !== 'label');
    } else if (item.type === 'lore') {
      add('title', item.title, false);
      item.parts.forEach((part, i) => add(`parts.${i}.text`, part.text, true));
    } else if (item.type === 'errand') {
      for (const { at, text, ending } of errandTexts(item)) add(at, text, ending);
    } else if (isAddition(item)) {
      for (const { at, text, ending } of addTexts(item)) add(at, text, ending);
    } else if (item.type === 'lines') {
      // 短句有自己的一套更细的文字检查，见下面。
    } else {
      add('title', item.title, false);
      add('body', item.body, true);
      item.options.forEach((option, i) => {
        add(`options.${i}.label`, option.label, false);
        add(`options.${i}.past`, option.past, true);
        add(`options.${i}.echo.text`, option.echo?.text, true);
        add(`options.${i}.echo.alone.text`, option.echo?.alone?.text, true);
        add(`options.${i}.echo.legacy`, option.echo?.legacy, true);
      });
    }
  });
  return out;
}

/** 读一个包，报告全部格式、引用与文风问题。没有错误时返回可以安装的模组。 */
export function readPack(file: string, raw: unknown, report: Report): Mod | null {
  let failed = false;
  const seen = new Set<string>();
  const bad = (at: string, message: string): void => {
    failed = true;
    if (seen.has(`${at} ${message}`)) return;
    seen.add(`${at} ${message}`);
    report('error', file, at, message);
  };
  if (!isObject(raw) || !isObject(raw.manifest)) {
    bad('', '要写成 {"manifest": {…}, "definitions": […]}');
    return null;
  }
  for (const key of FILLED) if (key in raw) bad(key, '不用写，由工具填好');
  if ('permissions' in raw.manifest) bad('manifest.permissions', '不用写，由工具按用到的效果填好');
  const { definitions } = raw;
  const parsed = shape.safeParse({ ...raw, format: 'shinobi-mod', formatVersion: 1, manifest: { ...DEFAULTS, ...raw.manifest, permissions: [] } });
  if (!parsed.success) {
    for (const issue of (parsed.error.issues as Issue[]).flatMap((item) => flatten(item, raw))) {
      const [head, index, ...rest] = issue.path;
      bad(head === 'definitions' && typeof index === 'number' ? place(definitions, index, rest.join('.')) : issue.path.join('.'), issue.message);
    }
    return null;
  }
  const draft: ModDraft = parsed.data;
  draft.manifest = fitManifest(draft);
  if (file !== `content/packs/${draft.manifest.id}.json`) bad('manifest.id', `文件名要与编号一致，应为 ${draft.manifest.id}.json`);
  if (draft.manifest.summary === '') bad('manifest.summary', '要用一两句话写明玩家会遇到什么');
  for (const [at, text, ending] of texts(draft)) {
    for (const issue of style(text)) bad(at, issue);
    if (ending && !/[。？！」…]$/u.test(text)) bad(at, '要以句末标点结尾');
    if (!ending && /[。！]$/u.test(text)) bad(at, '标题、名称和按钮不要以句号结尾');
  }
  const own = ownThings(draft.definitions);
  const events = draft.definitions.filter((item) => item.type === 'life') as unknown as LifeDef[];
  const attempt = (work: () => void, where: (at: string) => string): void => {
    try {
      work();
    } catch (error) {
      if (!(error instanceof ModError)) throw error;
      bad(where(error.at), error.message);
    }
  };
  draft.definitions.forEach((item, index) => {
    if (item.type === 'life') {
      for (const issue of lifeIssues(item as unknown as LifeDef, events, own)) bad(place(definitions, index), `「${item.title}」${issue}`);
      item.options.forEach((option, i) => { if (!option.past.includes('{me}')) bad(place(definitions, index, `options.${i}.past`), '要用 {me} 写明是谁做的'); });
      return;
    }
    if (item.type === 'lines') {
      const { issues } = checkLines(item.for, [{ file: '这一组', raw: item.entries }], false, own);
      for (const issue of issues) {
        const at = place(definitions, index, `entries.${issue.at}`);
        if (issue.level === 'error') bad(at, issue.message);
        else report('warn', file, at, issue.message);
      }
      if (issues.some((issue) => issue.level === 'error')) return;
    }
    if (item.type === 'story' || item.type === 'lore' || item.type === 'errand' || isAddition(item)) {
      const issues = isAddition(item) ? addIssues(item, own) : item.type === 'errand' ? errandIssues(item, own) : item.type === 'lore' ? loreIssues(item, own) : storyIssues(item as StoryDef, own);
      for (const issue of issues) bad(place(definitions, index, issue.at), issue.message);
      if (issues.length > 0) return;
    }
    // 逐条单独检查，一次报出所有定义的问题，而不是停在第一处。
    attempt(() => checkMod({ ...draft, definitions: [item] }, own), (at) => (at.startsWith('definitions') ? place(definitions, index) : at));
  });
  if (failed) return null;
  let mod: Mod | null = null;
  attempt(() => { mod = finishMod(draft); }, (at) => at.replace(/^definitions\[(\d+)\]/, (_all, index: string) => place(definitions, Number(index))));
  return mod;
}

/** 连同它依赖的包一起组合。 */
function contentOf(mod: Mod, all: readonly Mod[]): Content {
  const chosen = new Map<string, Mod>();
  const collect = (item: Mod): void => {
    if (chosen.has(item.manifest.id)) return;
    chosen.set(item.manifest.id, item);
    for (const need of item.manifest.dependencies) {
      const found = all.find((other) => other.manifest.id === need.id);
      if (found !== undefined) collect(found);
    }
  };
  collect(mod);
  return buildContent([...chosen.values()]).content;
}

const begin = (content: Content, scenario: Content['scenarios'][number], seed: string): World => createWorld(content, { seed: scenario.seed ?? seed, start: scenario.start, scenario: scenario.id })!.world;

/** 真的建一个世界推进一年，并确认没有一开局就达成的目标。 */
export function tryPack(file: string, mod: Mod, all: readonly Mod[], report: Report): Content | null {
  try {
    const content = contentOf(mod, all);
    trialBuild(content);
    let failed = false;
    for (const scenario of content.scenarios.filter((item) => item.id.startsWith(`${mod.manifest.id}:`))) {
      const index = mod.definitions.findIndex((item) => item.type === 'scenario' && `${mod.manifest.id}:${item.id}` === scenario.id);
      const world = begin(content, scenario, 'pack-1');
      if (world.player.id === null) {
        failed = true;
        report('error', file, place(mod.definitions, index), '开局时找不到十五岁以上的主角，请换一个家族、年代或种子');
        continue;
      }
      advanceMonth(world, content);
      world.scenario!.done.forEach((month, goal) => {
        if (month === null) return;
        failed = true;
        report('error', file, place(mod.definitions, index, `objectives.${goal}`), `「${scenario.objectives[goal].label}」什么都不做，第一个月就达成了`);
      });
    }
    return failed ? null : content;
  } catch (error) {
    if (!(error instanceof ModError)) throw error;
    report('error', file, error.at, error.message);
    return null;
  }
}

// ---------- 细看：两种玩法各玩几局 ----------

/** 一个肯做事但不看目标的玩家：开着辅助，有合约就做，有选择就选第一个有后果的；没有合约时回家族所在地，常与还没成家的外人来往。 */
function busyMonth(before: World, content: Content): World {
  let world = before;
  const act = (command: Command): boolean => {
    const outcome = check(world, content, command) === null ? execute(world, content, command) : null;
    if (outcome?.ok !== true) return false;
    world = outcome.world;
    return true;
  };
  for (const choice of [...world.pending]) {
    const rule = content.modRules.find((item) => item.id === choice.rule)!;
    const options = [...rule.choices!].sort((a, b) => Number(b.effects.length > 0) - Number(a.effects.length > 0));
    options.some((option) => act({ type: 'ruleChoice', choice: choice.id, option: option.id }));
  }
  const id = world.player.id;
  if (id === null) return world;
  if (!world.contracts.some((item) => item.taker === id)) world.contracts.some((item) => act({ type: 'acceptContract', contract: item.id }));
  act({ type: 'pursueContract' });
  const clan = world.people[id].clan;
  const home = content.settlements.find((item) => item.id === content.clans.find((entry) => entry.id === clan)?.home)?.province;
  if (home !== undefined && !world.contracts.some((item) => item.taker === id)) act({ type: 'travel', to: home });
  world.institutions.some((item) => item.roles.some((_, slot) => act({ type: 'takeRole', institution: item.id, slot })));
  const sim = new Sim(world, content);
  const me = sim.person(id);
  const warmth = (other: number): number => (world.relations[`${other}>${id}`]?.affection ?? 0) + (world.relations[`${id}>${other}`]?.affection ?? 0);
  const near = sim.living.filter((other) => other.id !== id && other.loc === me.loc && present(other)).sort((a, b) => warmth(b.id) - warmth(a.id) || a.id - b.id);
  const single = partnerOf(sim, id) !== null ? [] : near.filter((other) => sim.age(other) >= MARRIAGE_AGE && Math.abs(other.born - me.born) <= 180 && partnerOf(sim, other.id) === null && !closeKin(sim, me, other));
  single.some((other) => act({ type: 'proposePartner', target: other.id }));
  [...single, ...near].slice(0, 3).some((other) => act({ type: 'spendTime', target: other.id }));
  return world;
}

/** 玩一局，返回每个目标在开局后第几个月达成。 */
export function play(content: Content, scenario: Content['scenarios'][number], seed: string, months: number, busy: boolean): (number | null)[] {
  let world = begin(content, scenario, seed);
  world.player.assist = { ...world.player.assist, enabled: true, requestQualifications: true };
  const start = world.month;
  for (let i = 0; i < months && !world.scenario!.finished; i += 1) {
    if (busy) world = busyMonth(world, content);
    advanceMonth(world, content);
  }
  return world.scenario!.done.map((month) => (month === null ? null : month - start));
}

const GAMES = 8;
const median = (values: number[]): number => [...values].sort((a, b) => a - b)[Math.floor(values.length / 2)];

export function deepReport(mod: Mod, content: Content, months = 120): string {
  const lines = [`\n「${mod.manifest.title}」推演 ${months / 12} 年`];
  const { firings } = trialRun(content, months, 'pack-deep');
  const names = [...content.modRules, ...content.life, ...content.errands].filter((item) => item.id.startsWith(`${mod.manifest.id}:`));
  for (const item of names) lines.push(`  ${item.title}：发生 ${firings[item.id] ?? 0} 次`);
  for (const story of content.stories.filter((item) => item.id.startsWith(`${mod.manifest.id}:`))) lines.push(...tryStory(content, story).map((line) => `  ${line}`));
  for (const scenario of content.scenarios.filter((item) => item.id.startsWith(`${mod.manifest.id}:`))) {
    // 剧本固定了种子时，每局都一样，玩一局就够。
    const seeds = Array.from({ length: scenario.seed === null ? GAMES : 1 }, (_, i) => `pack-${i + 1}`);
    const lazy = seeds.map((seed) => play(content, scenario, seed, months, false));
    const busy = seeds.map((seed) => play(content, scenario, seed, months, true));
    const tell = (games: (number | null)[][], goal: number): string => {
      const done = games.map((game) => game[goal]).filter((month) => month !== null);
      return done.length === 0 ? `0/${games.length} 局` : `${done.length}/${games.length} 局，最早第 ${Math.min(...done)} 月，中位第 ${median(done)} 月`;
    };
    scenario.objectives.forEach((goal, index) => lines.push(`  目标「${goal.label}」：放手不管 ${tell(lazy, index)}；肯做事 ${tell(busy, index)}`));
  }
  return lines.join('\n');
}
