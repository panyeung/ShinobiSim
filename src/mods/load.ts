import { ENGINE_VERSION } from '../engine/types';
import { BASE } from '../engine/content';
import type { Condition, Effect } from '../engine/systems/rules';
import { OCCASION_OF } from '../engine/life';
import type { StoryDef } from '../engine/story';
import { byText } from '../engine/util';
import { baseValue, compareVersions, fail, fieldOf, modHash, within } from './build';
import { borrows, checkBorrowed, thingsOf } from './borrow';
import { describe } from './describe';
import { ADD_KINDS, ADD_NAMES, addIssues, addKindOf, isAddition } from './additions';
import { errandIssues } from './errand';
import { linesIssues } from './lines';
import { loreIssues } from './lore';
import { giftsIn, isGeo, missingThings, namedThings, thingsIn, type ThingKind, type Things } from './things';
import { storyIssues } from './story';
import { lifeIssues } from './life';
import { MOD_LIMITS, type ModPermission } from './limits';
import { modSchema, type Definition, type LifeDraft, type Mod, type ModDraft, type OverrideDef } from './schema';

export * from './build';

const unquote = (text: string): string | null => {
  try {
    return JSON.parse(text) as string;
  } catch {
    return null;
  }
};

/**
 * 手写的单趟扫描：检查嵌套深度、重复键与危险键名。JSON.parse 会静默吞掉重复键，
 * 使「看到的」与「生效的」内容不同，因此必须在解析前检查。
 */
function scan(source: string): void {
  const stack: (Set<string> | null)[] = [];
  let expectKey = false;
  for (let i = 0; i < source.length; i += 1) {
    const char = source[i];
    if (char === '"') {
      let end = i + 1;
      while (end < source.length && source[end] !== '"') end += source[end] === '\\' ? 2 : 1;
      const keys = stack.at(-1);
      if (expectKey && keys !== null && keys !== undefined) {
        const key = unquote(source.slice(i, end + 1));
        if (key === null) return; // 语法错误交给 JSON.parse 报告
        if (['__proto__', 'constructor', 'prototype'].includes(key)) fail('MOD_FORBIDDEN_KEY', key, `不允许使用键名「${key}」`);
        if (keys.has(key)) fail('MOD_FORBIDDEN_KEY', key, `键「${key}」重复出现`);
        keys.add(key);
        expectKey = false;
      }
      i = end;
    } else if (char === '{' || char === '[') {
      stack.push(char === '{' ? new Set() : null);
      expectKey = char === '{';
      if (stack.length > MOD_LIMITS.depth) fail('MOD_INVALID_JSON', '', `嵌套超过 ${MOD_LIMITS.depth} 层`);
    } else if (char === '}' || char === ']') {
      stack.pop();
      expectKey = false;
    } else if (char === ',') expectKey = stack.at(-1) !== null;
  }
}

function checkText(value: unknown, at: string): void {
  if (typeof value === 'string') {
    if (value.length > MOD_LIMITS.text) fail('MOD_INVALID_TEXT', at, '文字过长');
    if (value.normalize('NFC') !== value) fail('MOD_INVALID_TEXT', at, '文字不是 NFC 规范形式');
    if (/(?!\n)\p{Cc}|[\u202a-\u202e\u2066-\u2069]/u.test(value)) fail('MOD_INVALID_TEXT', at, '含有控制字符或双向控制符');
  } else if (Array.isArray(value)) value.forEach((item, index) => checkText(item, `${at}[${index}]`));
  else if (value !== null && typeof value === 'object') for (const [key, item] of Object.entries(value)) checkText(item, at === '' ? key : `${at}.${key}`);
}

const NEEDS_PERSON = new Set(['age_months', 'attribute', 'skill_xp', 'vitality', 'energy', 'stress', 'in_province', 'in_clan', 'holds_office', 'has_bloodline', 'has_trait', 'holds_artifact', 'renown', 'coins', 'has_partner', 'has_child', 'at_war', 'is_awakened', 'is_controlled', 'knows_technique', 'owns_artifact', 'in_realm', 'near_creature', 'pact_with', 'near_ruin', 'has_pact', 'has_path']);
const PERMISSION_OF: Record<string, ModPermission> = {
  adjust_vitality: 'change-health', adjust_energy: 'change-health', grant_skill_xp: 'change-skill', adjust_stock: 'change-stock',
  add_trait: 'change-trait', remove_trait: 'change-trait', add_counter: 'change-counter', request_pause: 'request-pause',
};

/** 遍历条件树，返回所引用的计数器。 */
function checkCondition(condition: Condition, at: string, person: boolean, things: Things): string[] {
  const [missing] = missingThings(condition, things);
  if (missing !== undefined) fail('MOD_INVALID_REFERENCE', at, missing);
  let nodes = 0;
  const counters: string[] = [];
  const walk = (item: Condition, depth: number): void => {
    nodes += 1;
    if (depth > 4) fail('MOD_RULE_INVALID', at, '条件嵌套超过 4 层');
    if (nodes > 32) fail('MOD_RULE_INVALID', at, '条件超过 32 个');
    if ('all' in item) return item.all.forEach((child) => walk(child, depth + 1));
    if ('any' in item) return item.any.forEach((child) => walk(child, depth + 1));
    if ('not' in item) return walk(item.not, depth + 1);
    const kind = Object.keys(item)[0];
    if (!person && NEEDS_PERSON.has(kind)) fail('MOD_RULE_INVALID', at, `对象是世界时不能使用条件 ${kind}`);
    if ('counter' in item) counters.push(item.counter.counter);
  };
  walk(condition, 1);
  return counters;
}

/** 认得这类内容的第一个引擎版本；没列出的从一开始就有。 */
const SINCE: Partial<Record<Definition['type'], string>> = { story: '1.4.0', lore: '1.4.0', lines: '1.4.0', errand: '1.6.0', technique: '1.7.0', creature: '1.7.0', site: '1.7.0', institution: '1.10.0', knowledge: '1.10.0', place: '1.11.0', clan: '1.11.0', pact: '1.12.0', path: '1.12.0' };
type Named = { kind: ThingKind; id: string };
/** 制度与新添的学问，1.10.0 起才能指名；自带的学问一直可以。 */
const crafted = ({ kind, id }: Named): boolean => kind === 'blueprints' || (kind === 'knowledge' && id.startsWith('k-'));
/** 用到 1.8.0 才有的写法：条件指名招式、异兽等，或由它们引出人生事件。 */
const namesThings = (item: Definition): boolean => names(item, ({ kind }) => kind !== 'knowledge' && !isGeo(kind)) || (item.type === 'life' && item.on !== undefined && item.on !== 'awakened' && OCCASION_OF[item.on] !== undefined) || (item.type === 'errand' && item.when?.creature !== undefined);
/** 用到 1.10.0 才有的写法：条件或风物志指名制度与新添的学问。 */
const namesCrafts = (item: Definition): boolean =>
  names(item, crafted) || (item.type === 'lore' && (/^(?:blueprints:b|knowledge:k)-/u.test(item.about ?? '') || item.parts.some((part) => namedThings(part.known).some(crafted))));
/** 新添的省、镇子、家族与血脉，1.11.0 起才能指名；自带的一直可以。 */
const isNew = (id: string | null | undefined): boolean => /^[a-z]-/u.test(id ?? '');
const settled = ({ kind, id }: Named): boolean => isGeo(kind) && isNew(id);
/** 用到 1.11.0 才有的写法：条件、风物志、短句、差事、剧本、异兽或秘境指名新添的省与家族。 */
function namesPlaces(item: Definition): boolean {
  if (names(item, settled)) return true;
  switch (item.type) {
    case 'lore': return /^(?:provinces|settlements|clans|bloodlines):[a-z]-/u.test(item.about ?? '') || item.parts.some((part) => namedThings(part.known).some(settled));
    case 'lines': return item.entries.some(({ when }) => isNew(String(when.province ?? '')) || isNew(String(when.to ?? '')));
    case 'errand': return isNew(item.where) || isNew(item.when?.province);
    case 'scenario': return isNew(item.clan);
    case 'creature': case 'site': return item.provinces.some(isNew);
    default: return false;
  }
}
/** 用到 1.12.0 才有的写法：条件指名契约与觉醒之路，由立约引出人生事件，或在觉醒时说出是哪一条路。 */
const sworn = ({ kind }: Named): boolean => kind === 'pacts' || kind === 'paths';
const namesVows = (item: Definition): boolean => names(item, sworn) || (item.type === 'life' && (item.on === 'pact_made' || (item.on === 'awakened' && (item.of !== undefined || JSON.stringify(item).includes('{thing}')))))
  || (item.type === 'lore' && (/^(?:pacts|paths):[a-z]-/u.test(item.about ?? '') || item.parts.some((part) => namedThings(part.known).some(sworn))));
/** 条件里有没有指名某一类东西。 */
function names(item: Definition, which: (thing: Named) => boolean): boolean {
  const named = (condition: Condition | null | undefined): boolean => condition !== null && condition !== undefined && thingsIn(condition).some(which);
  switch (item.type) {
    case 'life': return named(item.when);
    case 'story': return named(item.opening.when);
    case 'rule': return named(item.when);
    case 'scenario': return item.objectives.some((goal) => named(goal.when));
    default: return false;
  }
}
/** 用到 1.9.0 才有的写法：文字里说出是哪一样，或在选项里给招式、文物与消息。 */
function givesThings(item: Definition): boolean {
  if (item.type === 'life') return JSON.stringify(item).includes('{thing}') || item.options.some((option) => giftsIn(option.effects).length > 0);
  return item.type === 'story' && Object.values(item.steps).some((step) => step.kind === 'choice' && step.options.some((option) => giftsIn(option.effects).length > 0));
}
/** 这些内容至少需要哪个引擎；指名别的模组里的东西也是 1.12.0 起。没有特别要求时为 null。 */
const engineFor = (definitions: ModDraft['definitions']): string | null =>
  definitions.reduce<string | null>((most, item) => { const since = borrows([item]) || namesVows(item) ? '1.12.0' : namesPlaces(item) ? '1.11.0' : namesCrafts(item) ? '1.10.0' : givesThings(item) ? '1.9.0' : namesThings(item) ? '1.8.0' : SINCE[item.type]; return since !== undefined && (most === null || compareVersions(since, most) > 0) ? since : most; }, null);

export function usedPermissions(definitions: ModDraft['definitions']): ModPermission[] {
  const used = new Set<ModPermission>();
  const add = (effects: readonly Effect[] | null): void => effects?.forEach((effect) => used.add(PERMISSION_OF[Object.keys(effect)[0]]));
  if (definitions.some((item) => item.type === 'life' || item.type === 'story' || item.type === 'errand')) used.add('change-life');
  if (definitions.some(isAddition)) used.add('add-things');
  if (definitions.some((item) => item.type === 'errand' && [item.done, item.failed].some(({ effects }) => effects.food !== undefined || effects.materials !== undefined))) used.add('change-stock');
  for (const item of definitions) if (item.type === 'rule') {
    add(item.effects);
    item.choices?.forEach((choice) => add(choice.effects));
  }
  return [...used].sort(byText);
}

function checkOverride(item: OverrideDef, at: string): void {
  const field = fieldOf(item.target, item.path);
  if (field === undefined) return fail('MOD_OVERRIDE_FORBIDDEN', at, `不能修改 ${item.target} 的 ${item.path}`);
  const { value } = item;
  const ok = field.kind === 'int' ? typeof value === 'number' && value >= field.min && value <= field.max
    : field.kind === 'enum' ? field.values.includes(String(value)) && typeof value === typeof baseValue(item.target, item.path)
      : field.kind === 'distances' ? Array.isArray(value) && new Set(value).size === value.length
        : typeof value === 'string' && value.trim().length > 0 && [...value].length <= field.max && !value.includes('\n');
  if (!ok) fail('MOD_VALUE_OUT_OF_RANGE', at, `「${field.label}」的值不在允许范围内${field.kind === 'int' ? `（${field.min}–${field.max}）` : ''}`);
  const target = item.target.split(':');
  // 效果上限按知识的单位区分：多数是每月产量或兵力，户籍是合法性，律令是脱离阈值。
  if (target[0] === 'knowledge' && item.path === 'amount' && Number(value) > (target[1] === 'k10' ? 3000 : target[1] === 'k09' ? 200 : 20)) fail('MOD_VALUE_OUT_OF_RANGE', at, '该知识的效果数值过大');
  if (target[0] === 'knowledge' && item.path !== 'name' && item.path !== 'desc' && item.path !== 'amount' && BASE.knowledge.find((entry) => entry.id === target[1])!.initial) fail('MOD_OVERRIDE_FORBIDDEN', at, '初始已知的知识没有研究成本');
}

/** 校验单个包内部是否自洽。草稿编辑时也用它。things 是能指名的东西：逐条检查时要给整个包的；依赖在手边时，连同依赖里的一起给，查得更细。 */
export function checkMod(mod: ModDraft, things: Things = thingsOf(mod)): void {
  const { manifest, definitions } = mod;
  checkBorrowed(mod);
  if (!within(ENGINE_VERSION, manifest.engine)) fail('MOD_ENGINE_INCOMPATIBLE', 'manifest.engine', `需要引擎 ${manifest.engine.min} 至 ${manifest.engine.below}，当前为 ${ENGINE_VERSION}`);
  for (const dependency of manifest.dependencies) if (compareVersions(dependency.min, dependency.below) >= 0) fail('MOD_INVALID_REFERENCE', 'manifest.dependencies', '依赖版本范围为空');
  if ([...manifest.conflicts, ...manifest.loadAfter, ...manifest.dependencies.map((item) => item.id)].includes(manifest.id)) fail('MOD_INVALID_REFERENCE', 'manifest', '模组不能引用自己');
  if (new Set(manifest.permissions).size !== manifest.permissions.length) fail('MOD_INVALID_SCHEMA', 'manifest.permissions', '权限重复');
  const seen = new Set<string>();
  const own = (reference: string): boolean => reference.startsWith(`${manifest.id}:`);
  const reachable = (reference: string): boolean => own(reference) || manifest.dependencies.some((item) => reference.startsWith(`${item.id}:`));
  const events = definitions.filter((item): item is LifeDraft => item.type === 'life');
  if (events.length > 0 && !manifest.permissions.includes('change-life')) fail('MOD_PERMISSION_MISSING', 'manifest.permissions', '添加了人生事件，但没有声明权限 change-life');
  const stories = definitions.filter((item) => item.type === 'story');
  if (stories.length > 0 && !manifest.permissions.includes('change-life')) fail('MOD_PERMISSION_MISSING', 'manifest.permissions', '添加了连环故事，但没有声明权限 change-life');
  if (definitions.some((item) => item.type === 'errand')) for (const need of usedPermissions(definitions.filter((item) => item.type === 'errand'))) if (!manifest.permissions.includes(need)) fail('MOD_PERMISSION_MISSING', 'manifest.permissions', `添加了差事，但没有声明权限 ${need}`);
  if (definitions.some(isAddition) && !manifest.permissions.includes('add-things')) fail('MOD_PERMISSION_MISSING', 'manifest.permissions', `添加了${ADD_NAMES}之一，但没有声明权限 add-things`);
  const since = engineFor(definitions);
  if (since !== null && compareVersions(manifest.engine.min, since) < 0) fail('MOD_ENGINE_INCOMPATIBLE', 'manifest.engine.min', `这个模组里的内容需要引擎 ${since}，最低版本不能写得更早`);
  if (definitions.filter((item) => item.type === 'lore').length > MOD_LIMITS.lore) fail('MOD_SET_LIMIT', '', `风物志最多 ${MOD_LIMITS.lore} 篇`);
  if (definitions.filter((item) => item.type === 'lines').length > MOD_LIMITS.lines) fail('MOD_SET_LIMIT', '', `短句最多 ${MOD_LIMITS.lines} 组`);
  definitions.forEach((item, index) => {
    const at = `definitions[${index}]`;
    const key = item.type === 'override' ? `${item.type}:${item.target}.${item.path}` : item.type === 'trait' ? `trait:${item.id}` : `${item.type}:${item.id}`;
    if (seen.has(key)) fail('MOD_INVALID_REFERENCE', at, `重复定义 ${key}`);
    seen.add(key);
    if (item.type === 'override') return checkOverride(item, at);
    if (item.type === 'scenario') {
      if (item.clan !== null && ![...BASE.clans, ...things.clans].some((entry) => entry.id === item.clan)) fail('MOD_INVALID_REFERENCE', at, `引用了不存在的内容 ${item.clan}`);
      if (new Set(item.objectives.map((goal) => goal.id)).size !== item.objectives.length) fail('MOD_INVALID_REFERENCE', at, '目标编号重复');
      return item.objectives.forEach((goal) => checkReferences(checkConditionTraits(goal.when, at, true, things), reachable, at));
    }
    if (item.type === 'life') {
      const [issue] = lifeIssues(item, events, things);
      if (issue !== undefined) fail('MOD_LIFE_INVALID', at, `「${item.title}」${issue}`);
      if (item.when !== undefined) checkReferences(checkConditionTraits(item.when, at, true, things), reachable, at);
      return;
    }
    if (item.type === 'story') {
      const [issue] = storyIssues(item as StoryDef, things);
      if (issue !== undefined) fail('MOD_STORY_INVALID', at, `「${item.title}」${issue.at}：${issue.message}`);
      if (item.opening.when !== undefined) checkReferences(checkConditionTraits(item.opening.when, at, true, things), reachable, at);
      return;
    }
    if (item.type === 'lore') {
      const [issue] = loreIssues(item, things);
      if (issue !== undefined) fail('MOD_LORE_INVALID', at, `「${item.title}」的 ${issue.at}：${issue.message}`);
      return;
    }
    if (item.type === 'lines') {
      const [issue] = linesIssues(item, things);
      if (issue !== undefined) fail('MOD_LINES_INVALID', at, `短句 ${item.id} 的 ${issue.at}：${issue.message}`);
      return;
    }
    if (item.type === 'errand') {
      const [issue] = errandIssues(item, things);
      if (issue !== undefined) fail('MOD_ERRAND_INVALID', at, `差事「${item.title}」的 ${issue.at}：${issue.message}`);
      return;
    }
    if (isAddition(item)) {
      const [issue] = addIssues(item, things);
      if (issue !== undefined) fail('MOD_ADDITION_INVALID', at, `${ADD_KINDS[addKindOf(item.type)!].label}「${item.name}」的 ${issue.at}：${issue.message}`);
      return;
    }
    if (item.type !== 'rule') return;
    if ((item.effects === null) === (item.choices === null)) fail('MOD_RULE_INVALID', at, '必须恰好提供直接效果或选项之一');
    if (item.trigger.kind === 'monthly' && item.trigger.offset >= item.trigger.every) fail('MOD_RULE_INVALID', at, '偏移必须小于间隔');
    if (item.subject === 'each_living' && item.trigger.kind !== 'monthly') fail('MOD_RULE_INVALID', at, '「每名在世角色」只能配合按月触发');
    if (item.subject === 'event_character' && item.trigger.kind !== 'event') fail('MOD_RULE_INVALID', at, '「事件角色」只能配合事件触发');
    if (item.choices !== null) {
      if (item.subject === 'world') fail('MOD_RULE_INVALID', at, '对象是世界时不能有选项');
      if (!item.choices.some((choice) => choice.effects.length === 0)) fail('MOD_RULE_INVALID', at, '至少要有一个没有效果的选项');
      if (new Set(item.choices.map((choice) => choice.id)).size !== item.choices.length) fail('MOD_RULE_INVALID', at, '选项编号重复');
    }
    if (item.when !== null) checkReferences(checkConditionTraits(item.when, at, item.subject !== 'world', things), reachable, at);
    for (const effects of item.effects === null ? item.choices!.map((choice) => choice.effects) : [item.effects]) {
      if (effects.filter((effect) => 'adjust_stock' in effect).length > 1) fail('MOD_RULE_INVALID', at, '每组效果最多修改一次存量');
      for (const effect of effects) {
        const kind = Object.keys(effect)[0];
        if (!manifest.permissions.includes(PERMISSION_OF[kind])) fail('MOD_PERMISSION_MISSING', at, `使用了「${kind}」但没有声明权限 ${PERMISSION_OF[kind]}`);
        if (item.subject === 'world' && !['adjust_stock', 'add_counter'].includes(kind)) fail('MOD_RULE_INVALID', at, `对象是世界时不能使用效果 ${kind}`);
        if ('adjust_stock' in effect) {
          if (effect.adjust_stock.settlement === null ? item.subject === 'world' : !BASE.settlements.some((entry) => entry.id === effect.adjust_stock.settlement)) fail('MOD_RULE_INVALID', at, '需要指定存在的定居点');
        }
        const written = 'add_trait' in effect ? effect.add_trait.trait : 'remove_trait' in effect ? effect.remove_trait.trait : 'add_counter' in effect ? effect.add_counter.counter : null;
        if (written !== null && !own(written)) fail('MOD_INVALID_REFERENCE', at, `只能修改自己的特征与计数器：${written}`);
      }
    }
  });
}

function checkConditionTraits(condition: Condition, at: string, person: boolean, things: Things): string[] {
  const references = checkCondition(condition, at, person, things);
  const text = JSON.stringify(condition);
  for (const match of text.matchAll(/"trait":"([^"]+)"/g)) references.push(match[1]);
  return references;
}
function checkReferences(references: readonly string[], reachable: (id: string) => boolean, at: string): void {
  for (const reference of references) if (!reachable(reference)) fail('MOD_INVALID_REFERENCE', at, `只能引用自己或依赖模组的内容：${reference}`);
}

/** 浏览器报错时说的位置是第几行；没有说位置时为 null。 */
function lineOf(source: string, message: string): number | null {
  const at = /position (\d+)/.exec(message)?.[1];
  return at === undefined || Number(at) >= source.length ? null : source.slice(0, Number(at)).split('\n').length;
}

/** 读取一个模组文件。任何一步失败都抛出 ModError。 */
export function parseMod(input: Uint8Array | string): Mod {
  const bytes = typeof input === 'string' ? new TextEncoder().encode(input) : input;
  if (bytes.length > MOD_LIMITS.bytes) fail('MOD_TOO_LARGE', '', '文件超过 1 MiB');
  let source = '';
  try {
    source = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    fail('MOD_INVALID_ENCODING', '', '文件不是有效的 UTF-8');
  }
  scan(source);
  let raw: unknown;
  try {
    raw = JSON.parse(source);
  } catch (error) {
    const line = /line (\d+)/.exec((error as Error).message)?.[1] ?? lineOf(source, (error as Error).message);
    fail('MOD_INVALID_JSON', '', line === null ? '不是有效的 JSON，多半是没有写完' : `不是有效的 JSON，第 ${line} 行附近写错了`);
  }
  const parsed = modSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail('MOD_INVALID_SCHEMA', issue.path.join('.'), `格式不对。${describe(issue, raw)[0] ?? '写法不对'}`);
  }
  const mod = parsed.data;
  checkText(mod, '');
  const { contentHash, ...draft } = mod;
  if (modHash(draft) !== contentHash) fail('MOD_HASH_MISMATCH', 'contentHash', '内容与哈希不符，文件可能被改动');
  checkMod(draft);
  return mod;
}

/** 可以由内容推出来的部分：用到的权限，以及最低引擎版本。作者不必自己写对。 */
export function fitManifest({ manifest, definitions }: Pick<ModDraft, 'manifest' | 'definitions'>): ModDraft['manifest'] {
  const need = engineFor(definitions);
  return { ...manifest, permissions: usedPermissions(definitions), engine: need !== null && compareVersions(manifest.engine.min, need) < 0 ? { ...manifest.engine, min: need } : manifest.engine };
}

/** 由草稿生成可导出的模组：排序、补权限、算哈希并完整校验。 */
export function finishMod(draft: ModDraft): Mod {
  const normal = JSON.parse(JSON.stringify(draft).normalize('NFC')) as ModDraft;
  normal.manifest = fitManifest(normal);
  const mod = { ...normal, contentHash: modHash(normal) };
  return parseMod(JSON.stringify(mod));
}
