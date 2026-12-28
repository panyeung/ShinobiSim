export const SHARED_BROWSER_CANDIDATES: readonly string[];
export function findBrowser(
  env?: Readonly<Record<string, string | undefined>>,
  pathExists?: (candidate: string) => boolean,
): string | undefined;
