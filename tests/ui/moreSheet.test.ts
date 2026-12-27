import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { MORE_SHEET_ID, moreSheetKeyOutcome } from '../../src/ui/shell';

const anyKey = fc.oneof(fc.constant('Escape'), fc.string().filter((key) => key !== 'Escape'));

describe('M10 shell: more sheet keyboard behaviour', () => {
  it('explicitly closes on Escape and ignores other keys', () => {
    expect(moreSheetKeyOutcome('Escape')).toBe('close');
    expect(moreSheetKeyOutcome('Enter')).toBe('ignore');
    expect(moreSheetKeyOutcome(' ')).toBe('ignore');
    expect(moreSheetKeyOutcome('escape')).toBe('ignore');
  });

  it('property: only Escape dismisses the sheet, every other generated key is ignored (fast-check)', () => {
    fc.assert(
      fc.property(anyKey, (key) => {
        expect(moreSheetKeyOutcome(key)).toBe(key === 'Escape' ? 'close' : 'ignore');
      }),
    );
  });

  it('keeps the documented #ui-more-sheet id used by aria-controls', () => {
    expect(MORE_SHEET_ID).toBe('ui-more-sheet');
  });
});
