import type { StoryDef } from '../../engine/story';
import { addIssues, isAddition, modClan, modCreature, modInstitution, modKnowledge, modPact, modPath, modPlace, modSite, modTechnique, type AddDraft } from '../../mods/additions';
import { errandIssues, modErrand, type ErrandDraft } from '../../mods/errand';
import { linesIssues, modLines, type LinesDraft } from '../../mods/lines';
import type { LoreDraft } from '../../mods/lore';
import { loreIssues, modLore } from '../../mods/lore';
import type { Definition, StoryDraft } from '../../mods/schema';
import { join, NO_THINGS, ownThings, type Things } from '../../mods/things';
import { modStory, storyIssues } from '../../mods/story';
import { describe } from '../../mods/describe';
import { extract } from './life-draft';

/** 编辑器里只收 JSON、不做表单的几类内容。 */
export type Tale = StoryDraft | LoreDraft | LinesDraft | ErrandDraft | AddDraft;
export const taleName = (item: Tale): string => (item.type === 'lines' ? item.id : isAddition(item) ? item.name : item.title);
export type TaleKind = Tale['type'];

const SCHEMA = { story: modStory, lore: modLore, errand: modErrand, lines: modLines, technique: modTechnique, creature: modCreature, site: modSite, institution: modInstitution, knowledge: modKnowledge, place: modPlace, clan: modClan, pact: modPact, path: modPath } as const;
/** 格式之外的问题。 */
const issuesOf = (item: Tale, own: Things): { at: string; message: string }[] =>
  (item.type === 'story' ? storyIssues(item as StoryDef, own) : item.type === 'lore' ? loreIssues(item, own) : item.type === 'errand' ? errandIssues(item, own) : item.type === 'lines' ? linesIssues(item, own) : addIssues(item, own));

/** 读出一个或一组条目，并列出全部问题；有问题时一个也不收。一组里自己写明了 type 的，可以是别的种类：地方与家族彼此指名，要一起收。
 * definitions 是模组里已有的，lent 是依赖的模组里的，都可以指名。 */
export function readTales(kind: TaleKind, text: string, definitions: readonly Definition[] = [], lent: Things = NO_THINGS): { items: Tale[]; issues: string[] } {
  const raw = extract(text);
  const list = Array.isArray(raw) ? raw : [raw];
  const items: Tale[] = [];
  const issues: string[] = [];
  if (list.length === 0) issues.push('里面是空的。');
  list.forEach((one: unknown, index) => {
    const where = list.length > 1 ? `第 ${index + 1} 个，` : '';
    if (typeof one !== 'object' || one === null || Array.isArray(one)) return void issues.push(`${where}读不出内容。请粘贴完整的 JSON，写在一对花括号里。`);
    const type = 'type' in one && typeof one.type === 'string' && Object.hasOwn(SCHEMA, one.type) ? one.type as TaleKind : kind;
    const tagged = { ...one, type };
    const parsed = SCHEMA[type].safeParse(tagged);
    if (!parsed.success) return void issues.push(...parsed.error.issues.flatMap((issue) => describe(issue, tagged)).map((issue) => where + issue));
    const item = parsed.data;
    if (items.some((other) => other.type === item.type && other.id === item.id)) issues.push(`${where}编号 ${item.id} 重复了`);
    items.push(item);
  });
  // 一次粘贴的一组可以彼此指名，所以读完全部再查。
  const own = join(lent, ownThings([...definitions.filter((old) => !items.some((item) => item.type === old.type && item.id === (old as Tale).id)), ...items]));
  items.forEach((item, index) => issues.push(...issuesOf(item, own).map((issue) => `${list.length > 1 ? `第 ${index + 1} 个，` : ''}${issue.at}：${issue.message}`)));
  return { items, issues: [...new Set(issues)] };
}

/** 放进模组：编号相同的换掉。正在修改的那一个改了编号，新的就占它的位置，不把旧的留下来。 */
export function placeTales(definitions: readonly Definition[], items: readonly Tale[], editing: Tale | null): Definition[] {
  const renamed = editing !== null && !items.some((item) => item.type === editing.type && item.id === editing.id);
  const next = [...definitions];
  for (const [index, item] of items.entries()) {
    const at = next.findIndex((old) => (index === 0 && renamed ? old === editing : old.type === item.type && old.id === item.id));
    if (at < 0) next.push(item);
    else next[at] = item;
  }
  return next.filter((old) => items.includes(old as Tale) || !items.some((item) => item.type === old.type && item.id === (old as Tale).id));
}
