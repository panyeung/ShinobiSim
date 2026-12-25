/** 模组的上限与权限。单独放着，界面用到时不必带上校验格式的库。 */
import type { Collection } from '../engine/content';

export const MOD_LIMITS = { bytes: 1_048_576, depth: 16, text: 2000, mods: 16, definitions: 512, rules: 32, traits: 32, counters: 32, scenarios: 4, life: 32, stories: 8, lore: 64, lines: 16, errands: 32, techniques: 16, creatures: 4, sites: 4, institutions: 4, knowledge: 8, places: 3, clans: 2, pacts: 4, paths: 2 } as const;
export const PERMISSIONS = ['add-things', 'change-counter', 'change-health', 'change-life', 'change-skill', 'change-stock', 'change-trait', 'request-pause'] as const;
export type ModPermission = (typeof PERMISSIONS)[number];
export const PERMISSION_NAMES: Record<ModPermission, string> = {
  'add-things': '添加招式、异兽、秘境（连同里面的文物）、制度、学问、地方、家族、契约与觉醒之路',
  'change-counter': '修改计数器', 'change-health': '修改生命与能量', 'change-life': '添加人生事件、连环故事与差事（改变性情、关系与名声，也可能教会招式、给出文物）', 'change-skill': '增加技能经验', 'change-stock': '修改粮食与材料', 'change-trait': '添加或移除特征', 'request-pause': '暂停推进',
};

/** 风物志可以写的内容，各归一类。没有对应内容的题目（about 为 null）可以放进任何一类。 */
export const LORE_GROUPS = ['地理', '家族', '行当', '招式', '学问', '秘境', '风俗'] as const;
export const LORE_KINDS = {
  provinces: '地理', settlements: '地理', clans: '家族', bloodlines: '家族', careers: '行当', blueprints: '行当', techniques: '招式', knowledge: '学问',
  ruins: '秘境', realms: '秘境', creatures: '秘境', artifacts: '秘境', pacts: '秘境', paths: '秘境',
} as const satisfies Partial<Record<Collection, (typeof LORE_GROUPS)[number]>>;
