import { useEffect, useState } from 'preact/hooks';
import type { Mod } from '../mods/schema';

/** 随游戏附带的剧本包。单独成一个文件，用到时才载入。 */
export const loadPacks = (): Promise<readonly Mod[]> => import('../content/packs').then((module) => module.PACKS);
export function usePacks(): readonly Mod[] {
  const [packs, setPacks] = useState<readonly Mod[]>([]);
  useEffect(() => void loadPacks().then(setPacks).catch(() => undefined), []);
  return packs;
}
export const modText = (mod: Mod): string => `${JSON.stringify(mod, null, 2)}\n`;
/** 与导出的模组文件逐字节相同，因此安装、存档和导出都走同一条路。 */
export const packBytes = (mod: Mod): Uint8Array => new TextEncoder().encode(modText(mod));
