/**
 * 把装好的模组并成世界内容。界面打开世界就要用，所以这里不引入校验格式的库；
 * 读取与校验在 load.ts，只有工作线程、编辑器和工具才用。
 */
import type { ModRef } from '../engine/types';
import { BASE, type Collection, type ContentData } from '../engine/content';
import { createContent, type Content } from '../engine/registry';
import type { Condition, RuleDef, ScenarioDef, TraitDef } from '../engine/systems/rules';
import { byText, hashOf } from '../engine/util';
import { OCCASION_OF, type LifeDef } from '../engine/life';
import type { StoryDef } from '../engine/story';
import type { ErrandDef } from '../engine/errand';
import { ADDITIONS, expand, NO_ADDITIONS, type Additions } from '../engine/additions';
import { ADD_KINDS, addKindOf, type AddKind } from './add-kinds';
import { checkLent } from './borrow';
import { fail } from './fail';
import { FIELDS, type Field } from './fields';
import { MOD_LIMITS } from './limits';
import type { Mod, ModDraft } from './schema';
import { supplier, within } from './versions';
import { scopeAddition, scopeCondition, scopeOf, scopeGifts } from './things';

export { fail, ModError } from './fail';
export { compareVersions, within } from './versions';

export const modHash = (draft: ModDraft): string => `sha256:${hashOf(draft)}`;
export const modKey = (mod: Mod): string => `${mod.manifest.id}@${mod.manifest.version}#${mod.contentHash.slice(7)}`;
export const refOf = (mod: Mod): ModRef => ({ id: mod.manifest.id, version: mod.manifest.version, hash: mod.contentHash });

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

/** 一个模组和它一路依赖的那些，从手边的里面挑。缺了哪个由 orderMods 说明。 */
export function withNeeds(mod: Mod, all: readonly Mod[]): Mod[] {
  const chosen = new Map([[mod.manifest.id, mod]]);
  const collect = (item: Mod): void => {
    for (const need of item.manifest.dependencies) {
      if (chosen.has(need.id)) continue;
      const found = supplier(need, all);
      if (found === undefined) continue;
      chosen.set(need.id, found);
      collect(found);
    }
  };
  collect(mod);
  return [...chosen.values()];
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
  const stories: StoryDef[] = [];
  const errands: ErrandDef[] = [];
  const additions: { [K in AddKind]: Additions[K][number][] } = { techniques: [], creatures: [], sites: [], institutions: [], knowledge: [], places: [], clans: [], pacts: [], paths: [] };
  for (const mod of ordered) {
    const { manifest, definitions } = mod;
    checkLent(mod, ordered);
    // 条件里写的是模组自己的短编号，在这里换成世界里的。
    const world = scopeOf(mod);
    const when = <T extends { when?: Condition | null }>(item: T): T => (item.when === undefined || item.when === null ? item : { ...item, when: scopeCondition(item.when, world) });
    for (const item of definitions) {
      if (item.type === 'lore' || item.type === 'lines') continue;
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
          life.push({ ...when(def), ...(def.of === undefined ? {} : { of: world(OCCASION_OF[def.on!]!, def.of) }), id: scope(def.id), options: def.options.map((entry) => ({ ...entry, effects: scopeGifts(entry.effects, world) })).map((option) => (option.echo?.next === undefined ? option : { ...option, echo: { ...option.echo, next: scope(option.echo.next) } })) });
          continue;
        }
        if (item.type === 'story') {
          const { type: _type, ...def } = item;
          // 人物的次序决定编年史里谁是谁。模组文件里键的次序不保证不变，这里统一按名字排。
          const steps = Object.fromEntries(Object.entries(def.steps).map(([id, step]) => [id, step.kind !== 'choice' ? step : { ...step, options: step.options.map((option) => (option.effects === undefined ? option : { ...option, effects: scopeGifts(option.effects, world) })) }]));
          stories.push({ ...def, steps, opening: when(def.opening), id: `${manifest.id}:${def.id}`, roles: Object.fromEntries(Object.entries(def.roles).sort(([a], [b]) => byText(a, b))) } as StoryDef);
          continue;
        }
        if (item.type === 'errand') {
          const { type: _type, ...def } = item;
          const { when: need } = def;
          errands.push({
            ...def, id: `${manifest.id}:${def.id}`, ...(def.where.startsWith('p-') ? { where: world('provinces', def.where) } : {}),
            ...(need === undefined ? {} : { when: { ...need, ...(need.creature === undefined ? {} : { creature: world('creatures', need.creature) }), ...(need.province === undefined ? {} : { province: world('provinces', need.province) }) } }),
          });
          continue;
        }
        if (item.type === 'technique' || item.type === 'creature' || item.type === 'site' || item.type === 'institution' || item.type === 'knowledge' || item.type === 'place' || item.type === 'clan' || item.type === 'pact' || item.type === 'path') {
          const { type, ...def } = item;
          additions[addKindOf(type)!].push({ ...scopeAddition(def, world), id: `${manifest.id}:${def.id}` } as never);
          continue;
        }
        const { type, ...rest } = item;
        const named = { ...rest, id: `${manifest.id}:${item.id}` };
        if (type === 'rule') modRules.push(when(named as RuleDef));
        else if (type === 'trait') traits.push(named as TraitDef);
        else {
          const scenario = named as ScenarioDef;
          scenarios.push({ ...scenario, clan: scenario.clan === null ? null : world('clans', scenario.clan), objectives: scenario.objectives.map(when) });
        }
      }
    }
    if (manifest.kind === 'total_conversion') {
      const missing = conversionGaps(definitions);
      if (missing.length > 0) fail('MOD_CONVERSION_INCOMPLETE', missing[0], `总转换须替换全部名称，还缺 ${missing.length} 项，例如 ${missing.slice(0, 3).join('、')}`);
    }
  }
  if (modRules.length > MOD_LIMITS.rules || traits.length > MOD_LIMITS.traits) fail('MOD_SET_LIMIT', '', '规则或特征总数超过 32');
  if (life.length > MOD_LIMITS.life) fail('MOD_SET_LIMIT', '', `人生事件总数超过 ${MOD_LIMITS.life}`);
  if (stories.length > MOD_LIMITS.stories) fail('MOD_SET_LIMIT', '', `连环故事总数超过 ${MOD_LIMITS.stories}`);
  if (errands.length > MOD_LIMITS.errands) fail('MOD_SET_LIMIT', '', `差事总数超过 ${MOD_LIMITS.errands}`);
  for (const [kind, { label }] of Object.entries(ADD_KINDS) as [AddKind, { label: string }][]) if (additions[kind].length > MOD_LIMITS[kind]) fail('MOD_SET_LIMIT', '', `${label}总数超过 ${MOD_LIMITS[kind]}`);
  const text = JSON.stringify([modRules, scenarios, life, stories]);
  const counters = new Set([...text.matchAll(/"counter":"([^"]+)"/g)].map((match) => match[1]));
  if (counters.size > MOD_LIMITS.counters) fail('MOD_SET_LIMIT', '', '计数器总数超过 32');
  for (const [, trait] of text.matchAll(/"trait":"([^"]+)"/g)) if (!traits.some((item) => item.id === trait)) fail('MOD_INVALID_REFERENCE', trait, `特征没有定义：${trait}`);
  // 只与原有的和模组自己的比；内置新添的以后还会变多，不能让装好的模组因此打不开。
  const added = expand(additions);
  for (const [kind, items] of Object.entries(data)) {
    if (kind === 'rules' || kind === 'routes') continue;
    const names = [...items, ...((added as unknown as Record<string, readonly { name: string }[]>)[kind] ?? [])].map((item) => item.name);
    if (new Set(names).size !== names.length) fail('MOD_CONTENT_INVALID', kind, '同类内容出现重名');
  }
  const content = createContent(data as unknown as ContentData, { mods: ordered.map(refOf), modRules, traits, scenarios, ...(life.length > 0 ? { life } : {}), ...(stories.length > 0 ? { stories } : {}), ...(errands.length > 0 ? { errands } : {}),
    ...(Object.values(additions).some((items) => items.length > 0) ? { additions } : {}) }, ordered.some((mod) => mod.manifest.kind === 'total_conversion') ? NO_ADDITIONS : ADDITIONS);
  return { content, changes: [...changes.values()] };
}

export const NAMED: readonly Collection[] = ['provinces', 'settlements', 'clans', 'bloodlines', 'careers', 'techniques', 'blueprints', 'knowledge', 'ruins', 'artifacts', 'creatures', 'pacts', 'realms', 'paths'];
export function conversionGaps(definitions: ModDraft['definitions']): string[] {
  const named = new Set(definitions.flatMap((item) => (item.type === 'override' && item.path === 'name' ? [item.target] : [])));
  return NAMED.flatMap((kind) => BASE[kind].map((item) => `${kind}:${item.id}`)).filter((target) => !named.has(target));
}
