import { realpathSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

/**
 * Single-source entrypoint guard for the `tools/` CLIs.
 *
 * `process.argv[1]` keeps the path used to launch the script while
 * `import.meta.url` may carry the resolved real path (for example macOS
 * `/var` → `/private/var`), so both sides are canonicalised before comparing.
 * When either side cannot be resolved, fall back to `path.resolve`; if that
 * still cannot prove equality, fail closed (`true`) so `main()` runs instead
 * of silently skipping.
 */
export function isEntrypoint(metaUrl: string): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  const selfPath = fileURLToPath(metaUrl);
  try {
    return realpathSync(entry) === realpathSync(selfPath);
  } catch {
    if (path.resolve(entry) === path.resolve(selfPath)) return true;
    // 无法判定时 fail-closed，倾向执行 main，绝不静默跳过。
    return true;
  }
}
