import { LORE_DATA } from '../src/content/lore';
import { BASE } from '../src/engine/content';
import { LIFE } from '../src/engine/life';
import { STORIES } from '../src/engine/story';

/** 每种图可以用的编号；人物不限。 */
const ids = (items: readonly { id: string }[]): string[] => items.map((item) => item.id);
export const imageIds = {
  places: ids(BASE.provinces), events: ids(LIFE), stories: ids(STORIES), clans: ids(BASE.clans), ruins: ids(BASE.ruins), creatures: ids(BASE.creatures), realms: ids(BASE.realms), artifacts: ids(BASE.artifacts), lore: ids(LORE_DATA),
};
