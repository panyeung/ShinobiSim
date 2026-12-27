import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { MORE_SHEET_ID, moreSheetKeyOutcome } from '../../src/ui/shell';

describe('M10 shell: more sheet keyboard behaviour', () => {
  it('property: only Escape dismisses the sheet, every other generated key is ignored (fast-check)', () => {
    fc.assert(
      fc.property(fc.string(), (key) => {
        expect(moreSheetKeyOutcome(key)).toBe(key === 'Escape' ? 'close' : 'ignore');
      }),
    );
  });

  it('keeps the documented #ui-more-sheet id used by aria-controls', () => {
    expect(MORE_SHEET_ID).toBe('ui-more-sheet');
  });
});
