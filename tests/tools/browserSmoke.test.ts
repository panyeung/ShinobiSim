import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

// @ts-expect-error The browser smoke CLI is JavaScript and exports this pure helper.
import { previewServerArgs } from '../../tools/browser-smoke.mjs';

describe('production browser smoke preview command', () => {
  it('[M2-UI-04][M2-PROP] keeps an isolated strict port and bypasses Vite project locks for generated ports', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1024, max: 65_535 }), (port) => {
        const args = previewServerArgs(port);
        const portIndex = args.indexOf('--port');

        expect(portIndex).toBeGreaterThanOrEqual(0);
        expect(args[portIndex + 1]).toBe(String(port));
        expect(args).toContain('--strictPort');
        expect(args).toContain('--bypass-lock');
        expect(args).toContain('127.0.0.1');
      }),
      { seed: 20261130, numRuns: 100 },
    );
  });
});
