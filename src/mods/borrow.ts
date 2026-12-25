import { BASE } from '../engine/content';
import { byText } from '../engine/util';
import { fail } from './fail';
import type { Mod, ModDraft } from './schema';
import { supplier } from './versions';
import { join, NO_THINGS, offered, ownThings, THING_KINDS, type ThingKind, type Things } from './things';

/**
 * 指名别的模组里的东西：写世界里的完整编号，例如 x-mod-fog:eel，并把 mod-fog 写进依赖。
 * 单看一个文件时，依赖不在手边，只能查有没有写进依赖；真有没有那样东西，组合时再查。
 */
interface Borrowed { kind: ThingKind; id: string; mod: string }
const LETTERS: Record<string, ThingKind> = {
  t: 'techniques', x: 'creatures', u: 'ruins', e: 'realms', a: 'artifacts', b: 'blueprints', k: 'knowledge', p: 'provinces', s: 'settlements', c: 'clans', l: 'bloodlines', o: 'pacts', w: 'paths',
};

/** 整段文字就是一个完整编号的，前面可以带风物志的种类。正文里提到的不算。 */
function borrowedIn(definitions: ModDraft['definitions']): Borrowed[] {
  const found = new Map<string, Borrowed>();
  for (const [, id, letter, mod] of JSON.stringify(definitions).matchAll(/"(?:[a-z]+:)?(([a-z])-(mod-[a-z0-9]+(?:-[a-z0-9]+)*):[a-z0-9.-]+)"/g)) {
    if (Object.hasOwn(LETTERS, letter)) found.set(id, { kind: LETTERS[letter], id, mod });
  }
  return [...found.values()].sort((a, b) => byText(a.id, b.id));
}
export const borrows = (definitions: ModDraft['definitions']): boolean => borrowedIn(definitions).length > 0;

/** 指名了没有写进依赖的模组，或给自己的东西写了模组名。 */
export function checkBorrowed({ manifest, definitions }: ModDraft): void {
  for (const { id, mod } of borrowedIn(definitions)) {
    if (mod === manifest.id) fail('MOD_INVALID_REFERENCE', 'definitions', `「${id}」是自己添加的，不写模组名，写成「${id.replace(`${mod}:`, '')}」`);
    if (!manifest.dependencies.some((need) => need.id === mod)) fail('MOD_INVALID_REFERENCE', 'manifest.dependencies', `指名了「${id}」，要先把 ${mod} 写进依赖`);
  }
}

/** 依赖的模组在手边时：它们添加的东西，编号是世界里的。 */
export const borrowable = ({ dependencies }: ModDraft['manifest'], mods: readonly Mod[]): Things =>
  dependencies.flatMap((need) => supplier(need, mods) ?? []).map(offered).reduce(join, NO_THINGS);

/** 一个文件里能指名的全部东西。别的模组的先当作有，哪个省都去；这样只查得出写法的错。 */
export function thingsOf(mod: Pick<ModDraft, 'definitions'>): Things {
  const own = ownThings(mod.definitions);
  const borrowed = borrowedIn(mod.definitions);
  if (borrowed.length === 0) return own;
  const provinces = [...BASE.provinces, ...own.provinces, ...borrowed.filter((item) => item.kind === 'provinces')].map((item) => item.id);
  const guessed = THING_KINDS.map((kind) => [kind, borrowed.filter((item) => item.kind === kind).map(({ id }) => ({ ...BASE[kind][0], id, name: id, provinces, needs: [] }))]);
  return join(own, Object.fromEntries(guessed) as Things);
}

/** 组合时查：依赖里真的有那样东西。 */
export function checkLent(mod: Mod, mods: readonly Mod[]): void {
  const borrowed = borrowedIn(mod.definitions);
  if (borrowed.length === 0) return;
  const there = borrowable(mod.manifest, mods);
  for (const { kind, id, mod: from } of borrowed) {
    if (!(there[kind] as readonly { id: string }[]).some((item) => item.id === id)) fail('MOD_INVALID_REFERENCE', mod.manifest.id, `「${mod.manifest.title}」指名了「${id}」，但 ${from} 里没有这样东西`);
  }
}
