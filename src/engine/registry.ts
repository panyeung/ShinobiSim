import type { AssistPolicy, ModRef } from './types';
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
  /** 模组添加的招式、异兽、秘境、制度与学问。它们和内置的一起，已经并进各自的列表。 */
  additions: Additions;
  /** 带着的内置的那些，新世界从里面抽；总转换没有。 */
  native: Additions;
  get: <K extends Exclude<keyof ContentData, 'rules'>>(kind: K, id: string) => ContentData[K][number];
}

export interface ModContent { mods: ModRef[]; modRules: RuleDef[]; traits: TraitDef[]; scenarios: ScenarioDef[]; life?: LifeDef[]; stories?: StoryDef[]; errands?: ErrandDef[]; additions?: Additions }
export const NO_MODS: ModContent = { mods: [], modRules: [], traits: [], scenarios: [] };

/** 制度与学问从 1.10.0 起才有，没有添加时不计入，早先的模组组合因此保持原来的哈希。 */
function lean(extra: ModContent): unknown {
  if (extra.additions === undefined) return extra;
  const { institutions, knowledge, ...old } = extra.additions;
  return { ...extra, additions: { ...old, ...(institutions.length > 0 ? { institutions } : {}), ...(knowledge.length > 0 ? { knowledge } : {}) } };
}

/** bare 为真时不带内置新添的东西：总转换换掉了全部名称，不能混进原来世界的东西。 */
export function createContent(data: ContentData = BASE, extra: ModContent = NO_MODS, bare = false): Content {
  const { rules, ...rest } = data;
  const native = bare ? NO_ADDITIONS : ADDITIONS;
  const added = [expand(native), expand(extra.additions ?? NO_ADDITIONS)];
  for (const more of added) {
    rest.techniques = [...rest.techniques, ...more.techniques];
    rest.creatures = [...rest.creatures, ...more.creatures];
    rest.ruins = [...rest.ruins, ...more.ruins];
    rest.realms = [...rest.realms, ...more.realms];
    rest.artifacts = [...rest.artifacts, ...more.artifacts];
    rest.blueprints = [...rest.blueprints, ...more.blueprints];
    rest.knowledge = [...rest.knowledge, ...more.knowledge];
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

export const DEFAULT_ASSIST: AssistPolicy = { enabled: false, focus: null, allowTravel: false, restBelow: 400, seekTreatment: true, requestQualifications: false };
