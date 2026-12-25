import { ENGINE_VERSION, type ModRef } from '../engine/types';
import { BASE, type Collection, type ContentData } from '../engine/content';
import { createContent, type Content } from '../engine/registry';
import type { Condition, Effect, RuleDef, ScenarioDef, TraitDef } from '../engine/systems/rules';
import { byText, hashOf } from '../engine/util';
import { FIELDS, type Field } from './fields';
import type { LifeDef } from '../engine/life';
import { MOD_LIMITS, modSchema, type LifeDraft, type LifeDraftEffects, type Mod, type ModDraft, type ModPermission, type OverrideDef } from './schema';

/** 模组校验失败。code 供测试与界面判断，at 指出位置。 */
export class ModError extends Error {
  constructor(readonly code: string, readonly at: string, message: string) {
    super(message);
  }
}
const fail = (code: string, at: string, message: string): never => {
  throw new ModError(code, at, message);
};

export const compareVersions = (a: string, b: string): number => {
  const [left, right] = [a, b].map((text) => text.split('.').map(Number));
  for (let i = 0; i < 3; i += 1) if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
};
const within = (version: string, range: { min: string; below: string }): boolean => compareVersions(version, range.min) >= 0 && compareVersions(version, range.below) < 0;

export const modHash = (draft: ModDraft): string => `sha256:${hashOf(draft)}`;
export const modKey = (mod: Mod): string => `${mod.manifest.id}@${mod.manifest.version}#${mod.contentHash.slice(7)}`;
export const refOf = (mod: Mod): ModRef => ({ id: mod.manifest.id, version: mod.manifest.version, hash: mod.contentHash });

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

const NEEDS_PERSON = new Set(['age_months', 'attribute', 'skill_xp', 'vitality', 'energy', 'stress', 'in_province', 'in_clan', 'holds_office', 'has_bloodline', 'has_trait', 'holds_artifact', 'is_awakened', 'is_controlled']);
const PERMISSION_OF: Record<string, ModPermission> = {
  adjust_vitality: 'change-health', adjust_energy: 'change-health', grant_skill_xp: 'change-skill', adjust_stock: 'change-stock',
  add_trait: 'change-trait', remove_trait: 'change-trait', add_counter: 'change-counter', request_pause: 'request-pause',
};

function known(kind: Collection, id: string, at: string): void {
  if (!BASE[kind].some((item) => item.id === id)) fail('MOD_INVALID_REFERENCE', at, `引用了不存在的内容 ${id}`);
}

/** 遍历条件树，返回所引用的计数器。 */
function checkCondition(condition: Condition, at: string, person: boolean): string[] {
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
    if ('in_province' in item) known('provinces', item.in_province.province, at);
    if ('province_stock' in item) known('provinces', item.province_stock.province, at);
    if ('in_clan' in item) known('clans', item.in_clan.clan, at);
    if ('has_bloodline' in item) known('bloodlines', item.has_bloodline.bloodline, at);
    if ('knowledge_known' in item) known('knowledge', item.knowledge_known.knowledge, at);
    if ('counter' in item) counters.push(item.counter.counter);
  };
  walk(condition, 1);
  return counters;
}

export function usedPermissions(definitions: ModDraft['definitions']): ModPermission[] {
  const used = new Set<ModPermission>();
  const add = (effects: readonly Effect[] | null): void => effects?.forEach((effect) => used.add(PERMISSION_OF[Object.keys(effect)[0]]));
  if (definitions.some((item) => item.type === 'life')) used.add('change-life');
  for (const item of definitions) if (item.type === 'rule') {
    add(item.effects);
    item.choices?.forEach((choice) => add(choice.effects));
  }
  return [...used].sort(byText);
}

export function fieldOf(target: string, path: string): Field | undefined {
  const [kind, id] = target.split(':');
  const items = (BASE as Record<string, readonly { id: string }[] | undefined>)[kind];
  if (!Object.hasOwn(BASE, kind) || items === undefined || !items.some((item) => item.id === id)) return undefined;
  return FIELDS[kind as Collection].find((field) => field.path === path);
}
export const baseValue = (target: string, path: string): unknown => {
  const [kind, id] = target.split(':');
  return (BASE[kind as Collection] as readonly { id: string }[]).map((item) => item as Record<string, unknown> & { id: string }).find((item) => item.id === id)?.[path];
};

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

/** 引到这件事的回响都牵涉另一个人时，这件事也就牵涉另一个人。 */
function involving(events: readonly LifeDraft[], event: LifeDraft, path: readonly string[] = []): boolean {
  if (event.kind === 'stage') return event.cast !== null;
  const sources = events.filter((item) => item.options.some((option) => option.echo?.next === event.id));
  return sources.length > 0 && sources.every((item) => path.includes(item.id) || involving(events, item, [...path, event.id]));
}

/** 人生事件：文字里的人物要有着落，后果不能指向不存在的人，且总有一个不需要条件的选项。 */
function checkLife(item: LifeDraft, events: readonly LifeDraft[], at: string): void {
  const bad = (message: string): never => fail('MOD_LIFE_INVALID', at, `「${item.title}」${message}`);
  if (item.from > item.to) bad('的最小年龄大于最大年龄');
  if (item.kind === 'chain') {
    if (item.cast !== null) bad('由回响引出，牵涉的人沿用原来那位，不能另选');
    if (!events.some((other) => other.options.some((option) => option.echo?.next === item.id))) bad('没有任何回响会引到它');
  }
  const other = involving(events, item);
  const words = (value: string, where: string, allowed: readonly string[]): void => {
    for (const [, name] of value.matchAll(/\{([^{}]*)\}/g)) if (!allowed.includes(name)) bad(`的${where}里不能用 {${name}}${name === 'other' ? '，因为没有牵涉别人' : ''}`);
    if (/[{}]/.test(value.replace(/\{[^{}]*\}/g, ''))) bad(`的${where}里有不成对的花括号`);
  };
  const reach = (effects: LifeDraftEffects, where: string, involved: boolean): void => {
    const needs = effects.mine !== undefined || effects.theirs !== undefined || effects.teach !== undefined || effects.care !== undefined || effects.coins?.with === 'other' || effects.xp?.skill === 'theirs';
    if (needs && !involved) bad(`的${where}影响另一个人，却没有牵涉别人`);
  };
  const cast = other ? ['me', 'other'] : ['me'];
  words(item.body, '正文', cast);
  if (new Set(item.options.map((option) => option.id)).size !== item.options.length) bad('的选项编号重复');
  if (!item.options.some(({ effects }) => effects.energy === undefined && effects.coins === undefined)) bad('至少要有一个不耗能量、不涉及钱币的选项，否则可能没有路可选');
  for (const option of item.options) {
    const where = `选项「${option.label}」`;
    words(option.label, where, other ? ['other'] : []);
    words(option.past, where, cast);
    reach(option.effects, where, other);
    const { echo } = option;
    if (echo === undefined) continue;
    const involved = other && echo.aside !== true;
    if (echo.next !== undefined) {
      if (echo.aside === true) bad(`${where}的回响引出另一件事时，不能标为与对方无关`);
      if (!events.some((entry) => entry.kind === 'chain' && entry.id === echo.next)) bad(`${where}的回响引到了不存在的后续事件 ${echo.next}`);
    } else if (echo.text === '') bad(`${where}的回响没有文字`);
    words(echo.text, `${where}的回响`, involved ? ['me', 'other'] : ['me']);
    reach(echo.effects, `${where}的回响`, involved);
    if (echo.legacy !== undefined) words(echo.legacy, `${where}留给后人的回响`, involved ? ['me', 'other', 'from'] : ['me', 'from']);
    if (echo.alone !== undefined) {
      if (!involved) bad(`${where}的回响与对方无关，不必另写对方已故的情形`);
      words(echo.alone.text, `${where}的回响`, ['me', 'other']);
      reach(echo.alone.effects, `${where}的回响`, true);
    }
  }
}

/** 校验单个包内部是否自洽。草稿编辑时也用它。 */
export function checkMod(mod: ModDraft): void {
  const { manifest, definitions } = mod;
  if (!within(ENGINE_VERSION, manifest.engine)) fail('MOD_ENGINE_INCOMPATIBLE', 'manifest.engine', `需要引擎 ${manifest.engine.min} 至 ${manifest.engine.below}，当前为 ${ENGINE_VERSION}`);
  for (const dependency of manifest.dependencies) if (compareVersions(dependency.min, dependency.below) >= 0) fail('MOD_INVALID_REFERENCE', 'manifest.dependencies', '依赖版本范围为空');
  if ([...manifest.conflicts, ...manifest.loadAfter, ...manifest.dependencies.map((item) => item.id)].includes(manifest.id)) fail('MOD_INVALID_REFERENCE', 'manifest', '模组不能引用自己');
  if (new Set(manifest.permissions).size !== manifest.permissions.length) fail('MOD_INVALID_SCHEMA', 'manifest.permissions', '权限重复');
  const seen = new Set<string>();
  const own = (reference: string): boolean => reference.startsWith(`${manifest.id}:`);
  const reachable = (reference: string): boolean => own(reference) || manifest.dependencies.some((item) => reference.startsWith(`${item.id}:`));
  const events = definitions.filter((item): item is LifeDraft => item.type === 'life');
  if (events.length > 0 && !manifest.permissions.includes('change-life')) fail('MOD_PERMISSION_MISSING', 'manifest.permissions', '添加了人生事件，但没有声明权限 change-life');
  definitions.forEach((item, index) => {
    const at = `definitions[${index}]`;
    const key = item.type === 'override' ? `${item.type}:${item.target}.${item.path}` : item.type === 'trait' ? `trait:${item.id}` : `${item.type}:${item.id}`;
    if (seen.has(key)) fail('MOD_INVALID_REFERENCE', at, `重复定义 ${key}`);
    seen.add(key);
    if (item.type === 'override') return checkOverride(item, at);
    if (item.type === 'scenario') {
      if (item.clan !== null) known('clans', item.clan, at);
      if (new Set(item.objectives.map((goal) => goal.id)).size !== item.objectives.length) fail('MOD_INVALID_REFERENCE', at, '目标编号重复');
      return item.objectives.forEach((goal) => checkReferences(checkConditionTraits(goal.when, at, true), reachable, at));
    }
    if (item.type === 'life') return checkLife(item, events, at);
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
    if (item.when !== null) checkReferences(checkConditionTraits(item.when, at, item.subject !== 'world'), reachable, at);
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

function checkConditionTraits(condition: Condition, at: string, person: boolean): string[] {
  const references = checkCondition(condition, at, person);
  const text = JSON.stringify(condition);
  for (const match of text.matchAll(/"trait":"([^"]+)"/g)) references.push(match[1]);
  return references;
}
function checkReferences(references: readonly string[], reachable: (id: string) => boolean, at: string): void {
  for (const reference of references) if (!reachable(reference)) fail('MOD_INVALID_REFERENCE', at, `只能引用自己或依赖模组的内容：${reference}`);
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
    fail('MOD_INVALID_JSON', '', `不是有效的 JSON：${(error as Error).message}`);
  }
  const parsed = modSchema.safeParse(raw);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return fail('MOD_INVALID_SCHEMA', issue.path.join('.'), `字段格式不符：${issue.path.join('.') || '（根）'} ${issue.message}`);
  }
  const mod = parsed.data;
  checkText(mod, '');
  const { contentHash, ...draft } = mod;
  if (modHash(draft) !== contentHash) fail('MOD_HASH_MISMATCH', 'contentHash', '内容与哈希不符，文件可能被改动');
  checkMod(draft);
  return mod;
}

/** 由草稿生成可导出的模组：排序、补权限、算哈希并完整校验。 */
export function finishMod(draft: ModDraft): Mod {
  const normal = JSON.parse(JSON.stringify(draft).normalize('NFC')) as ModDraft;
  normal.manifest.permissions = usedPermissions(normal.definitions);
  const mod = { ...normal, contentHash: modHash(normal) };
  return parseMod(JSON.stringify(mod));
}

/** 依赖、互斥与加载顺序。结果与勾选顺序无关。 */
export function orderMods(mods: readonly Mod[]): Mod[] {
  const byId = new Map<string, Mod>();
  for (const mod of mods) {
    if (byId.has(mod.manifest.id)) fail('MOD_DUPLICATE_ID', mod.manifest.id, `同一模组选了两个版本：${mod.manifest.title}`);
    byId.set(mod.manifest.id, mod);
  }
  if (mods.length > MOD_LIMITS.mods) fail('MOD_SET_LIMIT', '', `最多同时启用 ${MOD_LIMITS.mods} 个模组`);
  if (mods.filter((mod) => mod.manifest.kind === 'total_conversion').length > 1) fail('MOD_CONFLICT', '', '最多启用一个总转换');
  for (const { manifest } of mods) {
    for (const need of manifest.dependencies) {
      const found = byId.get(need.id);
      if (found === undefined || !within(found.manifest.version, need)) fail('MOD_DEPENDENCY_MISSING', manifest.id, `「${manifest.title}」需要 ${need.id} ${need.min} 至 ${need.below}`);
    }
    for (const other of manifest.conflicts) if (byId.has(other)) fail('MOD_CONFLICT', manifest.id, `「${manifest.title}」与 ${other} 互斥`);
  }
  const before = new Map<string, Set<string>>(mods.map((mod) => [mod.manifest.id, new Set([...mod.manifest.dependencies.map((item) => item.id), ...mod.manifest.loadAfter.filter((id) => byId.has(id))])]));
  const conversion = mods.find((mod) => mod.manifest.kind === 'total_conversion');
  if (conversion !== undefined) {
    const needs = new Set<string>();
    const collect = (id: string): void => before.get(id)!.forEach((other) => {
      if (needs.has(other)) return;
      needs.add(other);
      collect(other);
    });
    collect(conversion.manifest.id);
    for (const [id, set] of before) if (id !== conversion.manifest.id && !needs.has(id)) set.add(conversion.manifest.id);
  }
  const result: Mod[] = [];
  const left = new Set(byId.keys());
  while (left.size > 0) {
    const next = [...left].filter((id) => [...before.get(id)!].every((other) => !left.has(other))).sort(byText)[0];
    if (next === undefined) return fail('MOD_DEPENDENCY_CYCLE', [...left].sort(byText).join(' → '), `加载顺序成环：${[...left].sort(byText).join('、')}`);
    left.delete(next);
    result.push(byId.get(next)!);
  }
  return result;
}

export interface Change { target: string; path: string; label: string; from: unknown; to: unknown; mod: string }

/** 组合一批模组，得到世界内容与改动清单。 */
export function buildContent(mods: readonly Mod[]): { content: Content; changes: Change[] } {
  if (mods.length === 0) return { content: createContent(), changes: [] };
  const ordered = orderMods(mods);
  const data = structuredClone(BASE) as unknown as Record<Collection, (Record<string, unknown> & { id: string })[]>;
  const written = new Map<string, string>();
  const changes = new Map<string, Change>();
  const loads = (later: string, earlier: string): boolean => {
    const mod = ordered.find((item) => item.manifest.id === later)!;
    const links = [...mod.manifest.dependencies.map((item) => item.id), ...mod.manifest.loadAfter].filter((id) => ordered.some((item) => item.manifest.id === id));
    return links.includes(earlier) || ordered.find((item) => item.manifest.id === earlier)!.manifest.kind === 'total_conversion' || links.some((id) => loads(id, earlier));
  };
  const modRules: RuleDef[] = [];
  const traits: TraitDef[] = [];
  const scenarios: ScenarioDef[] = [];
  const life: LifeDef[] = [];
  for (const { manifest, definitions } of ordered) {
    for (const item of definitions) {
      if (item.type === 'override') {
        const key = `${item.target}.${item.path}`;
        const earlier = written.get(key);
        if (earlier !== undefined && !loads(manifest.id, earlier)) fail('MOD_OVERRIDE_CONFLICT', key, `${earlier} 与 ${manifest.id} 修改了同一处，且没有声明先后`);
        const [kind, id] = item.target.split(':') as [Collection, string];
        data[kind].find((entry) => entry.id === id)![item.path] = item.value;
        written.set(key, manifest.id);
        changes.set(key, { target: item.target, path: item.path, label: fieldOf(item.target, item.path)!.label, from: baseValue(item.target, item.path), to: item.value, mod: manifest.id });
      } else {
        if (item.type === 'life') {
          const { type: _type, ...def } = item;
          const scope = (id: string): string => `${manifest.id}:${id}`;
          life.push({ ...def, id: scope(def.id), options: def.options.map((option) => (option.echo?.next === undefined ? option : { ...option, echo: { ...option.echo, next: scope(option.echo.next) } })) });
          continue;
        }
        const { type, ...rest } = item;
        const named = { ...rest, id: `${manifest.id}:${item.id}` };
        if (type === 'rule') modRules.push(named as RuleDef);
        else if (type === 'trait') traits.push(named as TraitDef);
        else scenarios.push(named as ScenarioDef);
      }
    }
    if (manifest.kind === 'total_conversion') {
      const missing = conversionGaps(definitions);
      if (missing.length > 0) fail('MOD_CONVERSION_INCOMPLETE', missing[0], `总转换须替换全部名称，还缺 ${missing.length} 项，例如 ${missing.slice(0, 3).join('、')}`);
    }
  }
  if (modRules.length > MOD_LIMITS.rules || traits.length > MOD_LIMITS.traits) fail('MOD_SET_LIMIT', '', '规则或特征总数超过 32');
  if (life.length > MOD_LIMITS.life) fail('MOD_SET_LIMIT', '', `人生事件总数超过 ${MOD_LIMITS.life}`);
  const text = JSON.stringify([modRules, scenarios]);
  const counters = new Set([...text.matchAll(/"counter":"([^"]+)"/g)].map((match) => match[1]));
  if (counters.size > MOD_LIMITS.counters) fail('MOD_SET_LIMIT', '', '计数器总数超过 32');
  for (const [, trait] of text.matchAll(/"trait":"([^"]+)"/g)) if (!traits.some((item) => item.id === trait)) fail('MOD_INVALID_REFERENCE', trait, `特征没有定义：${trait}`);
  for (const [kind, items] of Object.entries(data)) {
    if (kind === 'rules' || kind === 'routes') continue;
    const names = items.map((item) => item.name);
    if (new Set(names).size !== names.length) fail('MOD_CONTENT_INVALID', kind, '同类内容出现重名');
  }
  const content = createContent(data as unknown as ContentData, { mods: ordered.map(refOf), modRules, traits, scenarios, ...(life.length > 0 ? { life } : {}) });
  return { content, changes: [...changes.values()] };
}

export const NAMED: readonly Collection[] = ['provinces', 'settlements', 'clans', 'bloodlines', 'careers', 'techniques', 'blueprints', 'knowledge', 'ruins', 'artifacts', 'creatures', 'pacts', 'realms', 'paths'];
export function conversionGaps(definitions: ModDraft['definitions']): string[] {
  const named = new Set(definitions.flatMap((item) => (item.type === 'override' && item.path === 'name' ? [item.target] : [])));
  return NAMED.flatMap((kind) => BASE[kind].map((item) => `${kind}:${item.id}`)).filter((target) => !named.has(target));
}
