import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { PersonLink } from '../../src/ui/parts/person-link';

const tokensCss = readFileSync(new URL('../../src/ui/tokens.css', import.meta.url), 'utf8');
const styleCss = readFileSync(new URL('../../src/ui/style.css', import.meta.url), 'utf8');
const MIN_TOUCH_TARGET_PX = 44;

interface VNodeLike {
  readonly type: unknown;
  readonly props: Record<string, unknown>;
}

interface CssRule {
  readonly selectors: readonly string[];
  readonly declarations: ReadonlyMap<string, string>;
}

function isVNode(value: unknown): value is VNodeLike {
  return typeof value === 'object' && value !== null && 'type' in value && 'props' in value;
}

function findAll(node: unknown, predicate: (vnode: VNodeLike) => boolean, out: VNodeLike[] = []): VNodeLike[] {
  if (Array.isArray(node)) {
    for (const item of node) findAll(item, predicate, out);
    return out;
  }
  if (!isVNode(node)) return out;
  if (predicate(node)) out.push(node);
  const children = (node.props as { children?: unknown }).children;
  if (children !== undefined) findAll(children, predicate, out);
  return out;
}

function parseCssVariables(css: string): Map<string, string> {
  const variables = new Map<string, string>();
  for (const match of css.matchAll(/(--ui-[\w-]+)\s*:\s*([^;]+);/g)) {
    variables.set(match[1]!, match[2]!.trim());
  }
  return variables;
}

function parseCssRules(css: string): CssRule[] {
  const withoutComments = css.replace(/\/\*[\s\S]*?\*\//g, '');
  const rules: CssRule[] = [];
  for (const match of withoutComments.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const selectors = match[1]!.split(',').map((selector) => selector.trim()).filter((selector) => selector.length > 0);
    const declarations = new Map<string, string>();
    for (const part of match[2]!.split(';')) {
      const separator = part.indexOf(':');
      if (separator < 0) continue;
      declarations.set(part.slice(0, separator).trim(), part.slice(separator + 1).trim());
    }
    rules.push({ selectors, declarations });
  }
  return rules;
}

const cssVariables = parseCssVariables(tokensCss);
const cssRules = parseCssRules(styleCss);

function resolvePx(value: string | undefined): number | null {
  if (value === undefined) return null;
  const trimmed = value.trim();
  const variable = /^var\((--ui-[\w-]+)\)$/.exec(trimmed);
  if (variable !== null) return resolvePx(cssVariables.get(variable[1]!));
  const px = /^(-?\d+(?:\.\d+)?)px$/.exec(trimmed);
  return px === null ? null : Number(px[1]);
}

function classMinTarget(className: string): { readonly minWidth: number | null; readonly minHeight: number | null } {
  let minWidth: number | null = null;
  let minHeight: number | null = null;
  for (const rule of cssRules) {
    if (!rule.selectors.includes(`.${className}`)) continue;
    const width = resolvePx(rule.declarations.get('min-width'));
    const height = resolvePx(rule.declarations.get('min-height'));
    if (width !== null) minWidth = width;
    if (height !== null) minHeight = height;
  }
  return { minWidth, minHeight };
}

describe('M10 touch targets: .ui-person-link is at least 44x44', () => {
  it('declares both a 44px minimum width and height on the person link class', () => {
    const target = classMinTarget('ui-person-link');
    expect(target.minWidth).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
    expect(target.minHeight).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
  });

  it('property: every generated person link name keeps a >=44x44 touch target (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.string({ maxLength: 40 }),
        fc.integer({ min: 1, max: 1_000_000 }),
        (name, idNumber) => {
          const vnode = PersonLink({ characterId: `c${idNumber}`, name });
          const anchors = findAll(vnode, (node) => node.type === 'a');
          expect(anchors).toHaveLength(1);
          const anchor = anchors[0]!;
          const classes = String(anchor.props.class ?? '').split(/\s+/).filter((value) => value.length > 0);
          expect(classes).toContain('ui-person-link');
          const minWidth = Math.max(...classes.map((className) => classMinTarget(className).minWidth ?? 0));
          const minHeight = Math.max(...classes.map((className) => classMinTarget(className).minHeight ?? 0));
          expect(minWidth).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
          expect(minHeight).toBeGreaterThanOrEqual(MIN_TOUCH_TARGET_PX);
        },
      ),
    );
  });
});
