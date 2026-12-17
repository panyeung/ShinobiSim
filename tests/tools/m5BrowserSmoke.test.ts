import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';

// @ts-expect-error The M5 browser smoke CLI is a .mts module exporting pure plan helpers.
import { formatLocalDate, m5ArtifactDirName, m5ScreenshotName } from '../../tools/m5-browser-smoke.mts';

describe('M5 browser smoke tooling', () => {
  it('[M5-T-11] registers the exact smoke:m5 script and leaves check composition unchanged', () => {
    const packageJson = JSON.parse(readFileSync(new URL('../../package.json', import.meta.url), 'utf8')) as {
      scripts: Record<string, string>;
    };
    expect(packageJson.scripts['smoke:m5']).toBe('npm run build && tsx tools/m5-browser-smoke.mts');
    expect(packageJson.scripts.check).toBe(
      'npm run docs:check && npm run typecheck && npm run lint && npm run test && npm run build && npm run smoke:headless && npm run smoke:m4',
    );
  });

  it('[M5-T-11] uses the M5 test-plan evidence directory and desktop/mobile screenshot names', () => {
    const localDate = new Date(2026, 11, 15, 23, 45);
    expect(formatLocalDate(localDate)).toBe('2026-12-15');
    expect(formatLocalDate(new Date(2026, 0, 2, 0, 5))).toBe('2026-01-02');
    expect(m5ArtifactDirName('2026-12-15')).toBe('m5-playtest-2026-12-15');
    expect(m5ScreenshotName('world_abc123', 4, 'avoid-conflict', 'desktop'))
      .toBe('world_abc123-04-avoid-conflict-desktop.png');
    expect(m5ScreenshotName('world_abc123', 12, 'save-reload', 'mobile'))
      .toBe('world_abc123-12-save-reload-mobile-390x844.png');
  });
});
