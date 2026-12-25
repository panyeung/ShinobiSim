import type { AssistPolicy, ModRef } from './types';
import { BASE, type ContentData, type Rules } from './content';
import { deepFreeze, hashOf } from './util';
import type { LifeDef } from './life';
import type { StoryDef } from './story';
import type { ErrandDef } from './errand';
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
  get: <K extends Exclude<keyof ContentData, 'rules'>>(kind: K, id: string) => ContentData[K][number];
}

export interface ModContent { mods: ModRef[]; modRules: RuleDef[]; traits: TraitDef[]; scenarios: ScenarioDef[]; life?: LifeDef[]; stories?: StoryDef[]; errands?: ErrandDef[] }
export const NO_MODS: ModContent = { mods: [], modRules: [], traits: [], scenarios: [] };

export function createContent(data: ContentData = BASE, extra: ModContent = NO_MODS): Content {
  const index = new Map<string, unknown>();
  for (const [kind, items] of Object.entries(data)) for (const item of items) index.set(`${kind}:${item.id}`, item);
  const { rules, ...rest } = data;
  const content: Content = {
    ...rest,
    rules: rules[0],
    // 没有人生事件、连环故事或差事时不计入 extra，早先的模组组合因此保持原来的哈希。
    hash: hashOf({ data, extra }),
    ...extra,
    life: extra.life ?? [],
    stories: extra.stories ?? [],
    errands: extra.errands ?? [],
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
