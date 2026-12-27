import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

const tokensCss = readFileSync(new URL('../../src/ui/tokens.css', import.meta.url), 'utf8');
const styleCss = readFileSync(new URL('../../src/ui/style.css', import.meta.url), 'utf8');

interface FocusScope {
  readonly container: string;
  readonly outlineToken: string;
  readonly backgroundToken: string;
}

const MIN_NON_TEXT_CONTRAST = 3;

function parseColorTokens(css: string): Map<string, string> {
  const tokens = new Map<string, string>();
  for (const match of css.matchAll(/(--ui-color-[\w-]+)\s*:\s*(#[0-9a-f]{6})\s*;/gi)) {
    tokens.set(match[1]!, match[2]!.toLowerCase());
  }
  return tokens;
}

function relativeLuminance(hex: string): number {
  const channels = [1, 3, 5].map((index) => {
    const value = Number.parseInt(hex.slice(index, index + 2), 16) / 255;
    return value <= 0.03928 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * channels[0]! + 0.7152 * channels[1]! + 0.0722 * channels[2]!;
}

function contrastRatio(foreground: string, background: string): number {
  const [lighter, darker] = [relativeLuminance(foreground), relativeLuminance(background)].sort(
    (left, right) => right - left,
  );
  return (lighter! + 0.05) / (darker! + 0.05);
}

function tokenFromValue(value: string): string | null {
  return /var\((--ui-color-[\w-]+)\)/.exec(value)?.[1] ?? null;
}

function collectDeclarations(body: string): Map<string, string> {
  const declarations = new Map<string, string>();
  for (const part of body.split(';')) {
    const separator = part.indexOf(':');
    if (separator < 0) continue;
    declarations.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
  }
  return declarations;
}

function parseFocusScopes(style: string): FocusScope[] {
  const css = style.replace(/\/\*[\s\S]*?\*\//g, '');
  const backgrounds = new Map<string, string>();
  const scopedOutlines = new Map<string, string>();
  let defaultOutline: string | null = null;

  // Every innermost rule (including rules inside @media blocks) is matched; the media
  // wrapper itself contains braces so it is skipped by this pattern.
  for (const match of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1]!.split(',').map((selector) => selector.trim());
    const declarations = collectDeclarations(match[2]!);
    const background = declarations.get('background');
    const backgroundToken = background ? tokenFromValue(background) : null;
    const outline = declarations.get('outline-color') ?? declarations.get('outline');
    const outlineToken = outline ? tokenFromValue(outline) : null;

    for (const selector of selectors) {
      if (backgroundToken && /^\.[\w-]+$/.test(selector)) backgrounds.set(selector, backgroundToken);
      if (!outlineToken) continue;
      if (selector === ':focus-visible') {
        defaultOutline = outlineToken;
        continue;
      }
      const scoped = /^(\.[\w-]+)\s+:focus-visible$/.exec(selector);
      if (scoped) scopedOutlines.set(scoped[1]!, outlineToken);
    }
  }

  if (defaultOutline === null) throw new Error('missing base :focus-visible outline in src/ui/style.css');
  return [...scopedOutlines.entries()].map(([container, outlineToken]) => {
    const backgroundToken = backgrounds.get(container);
    if (!backgroundToken) throw new Error(`missing background declaration for ${container}`);
    return { container, outlineToken, backgroundToken };
  });
}

const tokens = parseColorTokens(tokensCss);
const scopes = parseFocusScopes(styleCss);

describe('M10 focus-visible contrast', () => {
  it('keeps every scoped focus-visible outline at >= 3:1 against its surface', () => {
    expect(scopes.length).toBeGreaterThan(0);
    fc.assert(
      fc.property(fc.constantFrom(...scopes.map((_, index) => index)), (index) => {
        const scope = scopes[index]!;
        const outline = tokens.get(scope.outlineToken);
        const background = tokens.get(scope.backgroundToken);
        expect(outline, `missing token ${scope.outlineToken}`).toBeDefined();
        expect(background, `missing token ${scope.backgroundToken}`).toBeDefined();
        const ratio = contrastRatio(outline!, background!);
        expect(
          ratio,
          `${scope.container} ${scope.outlineToken} ${outline} on ${scope.backgroundToken} ${background} = ${ratio.toFixed(2)}:1`,
        ).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);
      }),
      { numRuns: 200 },
    );
  });

  it('keeps the gold focus ring on the dark sidebar and bottom navigation surfaces', () => {
    const byContainer = new Map(scopes.map((scope) => [scope.container, scope]));
    for (const container of ['.ui-sidebar', '.ui-bottom-nav']) {
      const scope = byContainer.get(container);
      expect(scope, container).toBeDefined();
      expect(scope!.outlineToken, container).toBe('--ui-color-gold');
      const ratio = contrastRatio(tokens.get(scope!.outlineToken)!, tokens.get(scope!.backgroundToken)!);
      expect(ratio, container).toBeGreaterThanOrEqual(MIN_NON_TEXT_CONTRAST);
    }
  });
});
