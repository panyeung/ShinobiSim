import type { Mod, ModDraft } from './schema';

export const compareVersions = (a: string, b: string): number => {
  const [left, right] = [a, b].map((text) => text.split('.').map(Number));
  for (let i = 0; i < 3; i += 1) if (left[i] !== right[i]) return left[i] - right[i];
  return 0;
};
export const within = (version: string, range: { min: string; below: string }): boolean => compareVersions(version, range.min) >= 0 && compareVersions(version, range.below) < 0;

/** 满足一条依赖的模组：手边有几版的，挑合用的最后一版；一版都不合用时也给出最后一版，由 orderMods 说明缺什么。 */
export function supplier(need: ModDraft['manifest']['dependencies'][number], all: readonly Mod[]): Mod | undefined {
  const same = all.filter((mod) => mod.manifest.id === need.id);
  return same.filter((mod) => within(mod.manifest.version, need)).at(-1) ?? same.at(-1);
}
