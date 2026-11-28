import { describe, expect, it } from 'vitest';

import {
  CORE_CONTENT_PACKS,
  ContentRegistry,
  createCoreRegistry,
} from '../../src/simulation/core/registry';

describe('content registry', () => {
  it('rejects duplicate and non-namespaced definition ids', () => {
    expect(
      () =>
        new ContentRegistry([
          {
            id: 'core',
            version: '1.0.0',
            definitions: [
              { id: 'core:test.one', kind: 'test', version: '1', data: { value: 1 } },
              { id: 'core:test.one', kind: 'test', version: '1', data: { value: 2 } },
            ],
          },
        ]),
    ).toThrow(/duplicate/i);

    expect(
      () =>
        new ContentRegistry([
          {
            id: 'core',
            version: '1.0.0',
            definitions: [{ id: 'not-namespaced', kind: 'test', version: '1', data: {} }],
          },
        ]),
    ).toThrow(/namespaced/i);
  });

  it('freezes definitions so callers cannot mutate authoritative content', () => {
    const registry = new ContentRegistry([
      {
        id: 'core',
        version: '1.0.0',
        definitions: [{ id: 'core:test.one', kind: 'test', version: '1', data: { value: 1 } }],
      },
    ]);
    const definition = registry.get('core:test.one');
    expect(definition).toBeDefined();
    expect(Object.isFrozen(definition)).toBe(true);
    expect(Object.isFrozen(definition?.data)).toBe(true);
    expect(Object.isFrozen(registry.definitions())).toBe(true);
  });

  it('builds a deterministic manifest regardless of pack input order', () => {
    const packA = {
      id: 'pack-a',
      version: '1.0.0',
      definitions: [{ id: 'pack-a:thing', kind: 'test', version: '1', data: { n: 1 } }],
    };
    const packB = {
      id: 'pack-b',
      version: '1.0.0',
      definitions: [{ id: 'pack-b:thing', kind: 'test', version: '1', data: { n: 2 } }],
    };
    const first = new ContentRegistry([packA, packB]).manifest();
    const second = new ContentRegistry([packB, packA]).manifest();
    expect(first).toEqual(second);
    expect(first.hash).toMatch(/^sha256:[0-9a-f]{64}$/);
    expect(first.packs.map((entry) => entry.id)).toEqual(['pack-a', 'pack-b']);
  });

  it('changes the manifest hash when content changes', () => {
    const base = new ContentRegistry(CORE_CONTENT_PACKS).manifest();
    const changed = new ContentRegistry([
      ...CORE_CONTENT_PACKS,
      {
        id: 'test-pack',
        version: '1.0.0',
        definitions: [{ id: 'test-pack:thing', kind: 'test', version: '1', data: { n: 1 } }],
      },
    ]).manifest();
    expect(changed.hash).not.toBe(base.hash);
    expect(createCoreRegistry().manifest()).toEqual(base);
  });
});
