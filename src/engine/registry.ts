import type { AssistPolicy, ModRef, World } from './types';
import { BASE, type ContentData, type Rules } from './content';
import { deepFreeze, hashOf } from './util';
import type { LifeDef } from './life';
import type { StoryDef } from './story';
import type { ErrandDef } from './errand';
import { ADDITIONS, expand, NO_ADDITIONS, type Additions } from './additions';
import type { RuleDef, ScenarioDef, TraitDef } from './systems/rules';

/** 一个世界使用的全部内容：基础数据（可能被模组覆盖）加模组规则。 */
export interface Content extends Omit<ContentData, 'rules'> {
  rules: Rules;
  hash: string;
  mods: ModRef[];
  modRules: RuleDef[];
  traits: TraitDef[];
  scenarios: ScenarioDef[];
  /** 模组添加的人生事件；内置的在 life.ts。 */
  life: LifeDef[];
  /** 模组添加的连环故事；内置的在 story.ts。 */
  stories: StoryDef[];
  /** 模组添加的差事；内置的在 errand.ts。 */
  errands: ErrandDef[];
  /** 模组添加的招式、异兽、秘境、制度、学问、地方、家族、契约与觉醒之路。它们和内置的一起，已经并进各自的列表。 */
  additions: Additions;
  /** 带着的内置的那些，新世界从里面抽；总转换没有。 */
  native: Additions;
  get: <K extends Exclude<keyof ContentData, 'rules'>>(kind: K, id: string) => ContentData[K][number];
}

export interface ModContent { mods: ModRef[]; modRules: RuleDef[]; traits: TraitDef[]; scenarios: ScenarioDef[]; life?: LifeDef[]; stories?: StoryDef[]; errands?: ErrandDef[]; additions?: Additions }
export const NO_MODS: ModContent = { mods: [], modRules: [], traits: [], scenarios: [] };

/** 制度与学问从 1.10.0 起才有，地方与家族从 1.11.0 起，契约与觉醒之路从 1.12.0 起；没有添加时不计入，早先的模组组合因此保持原来的哈希。 */
function lean(extra: ModContent): unknown {
  if (extra.additions === undefined) return extra;
  const { institutions, knowledge, places, clans, pacts, paths, ...old } = extra.additions;
  return { ...extra, additions: { ...old, ...Object.fromEntries(Object.entries({ institutions, knowledge, places, clans, pacts, paths }).filter(([, items]) => items.length > 0)) } };
}

/** native 是新世界可以从中抽取的内置的那些。总转换换掉了全部名称，不能混进原来世界的东西，所以给 NO_ADDITIONS。 */
export function createContent(data: ContentData = BASE, extra: ModContent = NO_MODS, native: Additions = ADDITIONS): Content {
  const { rules, ...rest } = data;
  const added = [expand(native), expand(extra.additions ?? NO_ADDITIONS)];
  for (const more of added) {
    rest.techniques = [...rest.techniques, ...more.techniques];
    rest.creatures = [...rest.creatures, ...more.creatures];
    rest.ruins = [...rest.ruins, ...more.ruins];
    rest.realms = [...rest.realms, ...more.realms];
    rest.artifacts = [...rest.artifacts, ...more.artifacts];
    rest.blueprints = [...rest.blueprints, ...more.blueprints];
    rest.knowledge = [...rest.knowledge, ...more.knowledge];
    rest.provinces = [...rest.provinces, ...more.provinces];
    rest.routes = [...rest.routes, ...more.routes];
    rest.settlements = [...rest.settlements, ...more.settlements];
    rest.clans = [...rest.clans, ...more.clans];
    rest.bloodlines = [...rest.bloodlines, ...more.bloodlines];
    rest.pacts = [...rest.pacts, ...more.pacts];
    rest.paths = [...rest.paths, ...more.paths];
  }
  deepFreeze(rest);
  const index = new Map<string, unknown>();
  for (const [kind, items] of Object.entries(rest)) for (const item of items) index.set(`${kind}:${item.id}`, item);
  const content: Content = {
    ...rest,
    rules: rules[0],
    // 没有人生事件、连环故事、差事或新添的东西时不计入 extra，早先的模组组合因此保持原来的哈希。
    hash: hashOf({ data, extra: lean(extra) }),
    ...extra,
    life: extra.life ?? [],
    stories: extra.stories ?? [],
    errands: extra.errands ?? [],
    additions: extra.additions ?? NO_ADDITIONS,
    native,
    get: ((kind: string, id: string) => {
      const item = index.get(`${kind}:${id}`);
      if (item === undefined) throw new Error(`内容不存在：${kind}:${id}`);
      return item;
    }) as Content['get'],
  };
  deepFreeze(content.modRules);
  deepFreeze(content.traits);
  deepFreeze(content.scenarios);
  deepFreeze(content.life);
  deepFreeze(content.stories);
  deepFreeze(content.errands);
  return content;
}

/** 一个世界有哪些省、家族、契约与觉醒之路。 */
export interface Here { provinces: readonly string[]; clans: readonly string[]; vows: readonly string[]; paths: readonly string[] }
export const hereOf = (world: Pick<World, 'provinces' | 'clans' | 'vows' | 'paths'>): Here => ({ provinces: world.provinces, clans: world.clans.map((item) => item.id), vows: world.vows, paths: world.paths });
const keyOf = ({ provinces, clans, vows, paths }: Here): string => [provinces, clans, vows, paths].map((ids) => ids.join()).join('|');
const views = new WeakMap<Content, Map<string, Content>>();
const viewed = new WeakMap<Content, string>();

/**
 * 由内容写成的地方、家族、契约与觉醒之路不是每个世界都有。这里把内容收窄到一个世界有的那些：省、路、镇子、家族、血脉、秘传、契约、觉醒之路，
 * 以及异兽与遗迹可能在的省。Sim 总是用收窄过的，别处要用到这几类时也要先经过它。同一个世界每次得到的是同一份。
 */
export function viewOf(content: Content, here: Here): Content {
  const key = keyOf(here);
  if (viewed.get(content) === key) return content;
  let made = views.get(content);
  if (made === undefined) views.set(content, made = new Map());
  const old = made.get(key);
  if (old !== undefined) return old;
  const [provinces, clans] = [new Set(here.provinces), new Set(here.clans)];
  const gone = new Set(content.clans.filter((item) => !clans.has(item.id)).map((item) => item.bloodline));
  const near = <T extends { provinces: readonly string[] }>(items: readonly T[]): T[] =>
    items.map((item) => (item.provinces.every((id) => provinces.has(id)) ? item : { ...item, provinces: item.provinces.filter((id) => provinces.has(id)) }));
  const [creatures, ruins] = [near(content.creatures), near(content.ruins)];
  const changed = new Map<string, unknown>([...creatures.map((item) => [`creatures:${item.id}`, item] as const), ...ruins.map((item) => [`ruins:${item.id}`, item] as const)]);
  const view: Content = {
    ...content, creatures, ruins,
    provinces: content.provinces.filter((item) => provinces.has(item.id)),
    routes: content.routes.filter((item) => provinces.has(item.a) && provinces.has(item.b)),
    settlements: content.settlements.filter((item) => provinces.has(item.province)),
    clans: content.clans.filter((item) => clans.has(item.id)),
    bloodlines: content.bloodlines.filter((item) => !gone.has(item.id)),
    techniques: content.techniques.filter((item) => item.clan === null || clans.has(item.clan)),
    pacts: content.pacts.filter((item) => here.vows.includes(item.id)),
    paths: content.paths.filter((item) => here.paths.includes(item.id)),
    get: ((kind: Parameters<Content['get']>[0], id: string) => changed.get(`${kind}:${id}`) ?? content.get(kind, id)) as Content['get'],
  };
  made.set(key, view);
  viewed.set(view, key);
  return view;
}

export const DEFAULT_ASSIST: AssistPolicy = { enabled: false, focus: null, allowTravel: false, restBelow: 400, seekTreatment: true, requestQualifications: false };
