import { describe, expect, it } from 'vitest';

import { createM9ContentRegistry, M9_STANDARD_SCENARIO_ID } from '../../src/simulation/core/m9Content';
import { canonicalJson } from '../../src/simulation/core/hash';
import { findContentRegistry, type ContentDefinition, type ContentPack } from '../../src/simulation/core/registry';
import {
  M9_MOD_ERROR_CODES,
  M9_MOD_FROZEN_NAMESPACES,
  M9ModError,
  type M9ModErrorCode,
  type M9ModManifest,
  type M9ModMode,
} from '../../src/modding/m9Package';
import {
  buildM9ContentRegistry,
  resolveM9ModSet,
  resolveM9Scenario,
  type M9InstalledMod,
} from '../../src/modding/m9ModResolution';

const BASE = createM9ContentRegistry();
const ENGINE_RANGE = '>=0.11.0 <0.12.0';
const DEFAULT_RANGE = '>=1.0.0 <2.0.0';

interface ModDefinitionInput {
  readonly id: string;
  readonly kind?: string;
  readonly version?: string;
  readonly data?: unknown;
}

interface ModInput {
  readonly id: string;
  readonly version?: string;
  readonly mode?: M9ModMode | string;
  readonly dependencies?: readonly { readonly id: string; readonly versionRange?: string }[];
  readonly conflicts?: readonly string[];
  readonly overrides?: readonly { readonly target: string; readonly with: string }[];
  readonly definitions?: readonly ModDefinitionInput[];
  readonly packId?: string;
  readonly packVersion?: string;
  readonly contentPackIds?: readonly string[];
}

function traitDef(id: string, marker = id, version = '1.0.0'): ModDefinitionInput {
  return { id, kind: 'm9_trait', version, data: { labelKey: `${id}.label`, marker } };
}

function meterDef(id: string, marker = id, version = '1.0.0'): ModDefinitionInput {
  return {
    id,
    kind: 'm9_meter',
    version,
    data: { labelKey: `${id}.label`, min: 0, max: 10, initial: 1, marker },
  };
}

function ruleDef(
  id: string,
  marker = id,
  version = '1.0.0',
  extra: Record<string, unknown> = {},
): ModDefinitionInput {
  return { id, kind: 'm9_rule', version, data: { labelKey: `${id}.label`, marker, ...extra } };
}

function scenarioDef(
  id: string,
  modIds: readonly string[],
  baseRules: 'include' | 'exclude',
  version = '1.0.0',
): ModDefinitionInput {
  return {
    id,
    kind: 'm9_scenario',
    version,
    data: {
      labelKey: `${id}.label`,
      descriptionKey: `${id}.description`,
      modIds: [...modIds],
      baseRules,
    },
  };
}

function defaultDefinitions(
  modId: string,
  version: string,
  mode: string,
): ModDefinitionInput[] {
  const definitions: ModDefinitionInput[] = [traitDef(`${modId}:trait-base`, `${modId}:trait-base`, version)];
  if (mode === 'total-conversion' || mode === 'scenario') {
    definitions.push(scenarioDef(
      `${modId}:scenario-main`,
      [modId],
      mode === 'total-conversion' ? 'exclude' : 'include',
      version,
    ));
  }
  return definitions;
}

function makeMod(input: ModInput): M9InstalledMod {
  const version = input.version ?? '1.0.0';
  const mode = input.mode ?? 'content';
  const definitions = input.definitions ?? defaultDefinitions(input.id, version, mode);
  const manifest: M9ModManifest = {
    id: input.id,
    version,
    nameKey: `${input.id}:name.label`,
    descriptionKey: `${input.id}:description.label`,
    mode: mode as M9ModMode,
    compatibleEngineRange: ENGINE_RANGE,
    dependencies: (input.dependencies ?? []).map((entry) => ({
      id: entry.id,
      versionRange: entry.versionRange ?? DEFAULT_RANGE,
    })),
    conflicts: [...(input.conflicts ?? [])],
    contentPackIds: [...(input.contentPackIds ?? [input.id])],
    capabilities: ['rules', 'traits', 'meters', 'scenarios'],
    overrides: (input.overrides ?? []).map((entry) => ({ target: entry.target, with: entry.with })),
    files: [],
  };
  const pack: ContentPack = {
    id: input.packId ?? input.id,
    version: input.packVersion ?? version,
    definitions: definitions.map((definition) => ({
      id: definition.id,
      kind: definition.kind ?? 'm9_trait',
      version: definition.version ?? version,
      data: (definition.data ?? { labelKey: `${definition.id}.label` }) as ContentDefinition['data'],
    })),
  };
  return { manifest, content: { packs: [pack] } };
}

function expectModErrorCode(action: () => unknown, code: M9ModErrorCode): M9ModError {
  let caught: unknown;
  try {
    action();
  } catch (error) {
    caught = error;
  }
  expect(caught, `expected ${code}`).toBeInstanceOf(M9ModError);
  const error = caught as M9ModError;
  expect(error.code).toBe(code);
  expect(error.message).toContain(code);
  expect(M9_MOD_ERROR_CODES).toContain(error.code);
  return error;
}

function expectRejectPreserves(action: () => unknown, source: unknown, code: M9ModErrorCode): void {
  const before = canonicalJson(source);
  expectModErrorCode(action, code);
  expect(canonicalJson(source)).toBe(before);
}

describe('I-37 deterministic dependency resolution order', () => {
  it('orders a chain dependency-first', () => {
    const mods = [
      makeMod({ id: 'mod-a', dependencies: [{ id: 'mod-b' }] }),
      makeMod({ id: 'mod-b', dependencies: [{ id: 'mod-c' }] }),
      makeMod({ id: 'mod-c' }),
    ];
    const resolved = resolveM9ModSet(mods, ['mod-a']);
    expect(resolved.rootIds).toEqual(['mod-a']);
    expect(resolved.closureIds).toEqual(['mod-a', 'mod-b', 'mod-c']);
    expect(resolved.order).toEqual(['mod-c', 'mod-b', 'mod-a']);
    expect(resolved.overrides).toEqual([]);
  });

  it('orders a diamond deterministically with min-id tie-break at every zero-indegree step', () => {
    const mods = [
      makeMod({ id: 'mod-root', dependencies: [{ id: 'mod-c' }, { id: 'mod-b' }] }),
      makeMod({ id: 'mod-b', dependencies: [{ id: 'mod-d' }] }),
      makeMod({ id: 'mod-c', dependencies: [{ id: 'mod-d' }] }),
      makeMod({ id: 'mod-d' }),
    ];
    const resolved = resolveM9ModSet(mods, ['mod-root']);
    expect(resolved.closureIds).toEqual(['mod-b', 'mod-c', 'mod-d', 'mod-root']);
    expect(resolved.order).toEqual(['mod-d', 'mod-b', 'mod-c', 'mod-root']);
  });

  it('produces the same closure, order and packs for multi-root and permuted inputs', () => {
    const mods = [
      makeMod({ id: 'mod-a', dependencies: [{ id: 'mod-shared' }] }),
      makeMod({ id: 'mod-z' }),
      makeMod({ id: 'mod-shared' }),
      makeMod({ id: 'mod-b', dependencies: [{ id: 'mod-shared' }] }),
    ];
    const first = resolveM9ModSet(mods, ['mod-z', 'mod-a', 'mod-b']);
    const second = resolveM9ModSet([...mods].reverse(), ['mod-b', 'mod-z', 'mod-a', 'mod-a']);
    const shuffled = resolveM9ModSet([mods[2]!, mods[0]!, mods[3]!, mods[1]!], ['mod-z', 'mod-b', 'mod-a']);
    expect(first.rootIds).toEqual(['mod-a', 'mod-b', 'mod-z']);
    expect(first.closureIds).toEqual(['mod-a', 'mod-b', 'mod-shared', 'mod-z']);
    // mod-shared and mod-z start ready; min-id tie-break picks mod-shared, then mod-a/mod-b/mod-z.
    expect(first.order).toEqual(['mod-shared', 'mod-a', 'mod-b', 'mod-z']);
    expect(second.rootIds).toEqual(first.rootIds);
    expect(second.closureIds).toEqual(first.closureIds);
    expect(second.order).toEqual(first.order);
    expect(second.overrides).toEqual(first.overrides);
    expect(canonicalJson(second.packs)).toBe(canonicalJson(first.packs));
    expect(shuffled.closureIds).toEqual(first.closureIds);
    expect(shuffled.order).toEqual(first.order);
    expect(shuffled.overrides).toEqual(first.overrides);
    expect(canonicalJson(shuffled.packs)).toBe(canonicalJson(first.packs));
  });

  it('returns an empty resolution for zero roots', () => {
    const mods = [makeMod({ id: 'mod-a' })];
    const resolved = resolveM9ModSet(mods, []);
    expect(resolved.rootIds).toEqual([]);
    expect(resolved.closureIds).toEqual([]);
    expect(resolved.order).toEqual([]);
    expect(resolved.packs).toEqual([]);
  });
});

describe('I-37 dependency rejection codes and boundaries (§6.4)', () => {
  it('accepts 16 installed mods and rejects 17 with MOD_LIMIT', () => {
    const sixteen = Array.from({ length: 16 }, (_, index) =>
      makeMod({ id: `mod-${String(index).padStart(2, '0')}` }));
    expect(resolveM9ModSet(sixteen, ['mod-00']).closureIds).toEqual(['mod-00']);

    const seventeen = [...sixteen, makeMod({ id: 'mod-16' })];
    expectRejectPreserves(() => resolveM9ModSet(seventeen, ['mod-00']), seventeen, 'MOD_LIMIT');
  });

  it('rejects missing roots and missing dependencies with MOD_DEPENDENCY_MISSING', () => {
    const broken = [makeMod({ id: 'mod-a', dependencies: [{ id: 'mod-missing' }] })];
    expectRejectPreserves(() => resolveM9ModSet(broken, ['mod-a']), broken, 'MOD_DEPENDENCY_MISSING');

    const installed = [makeMod({ id: 'mod-a' })];
    expectRejectPreserves(() => resolveM9ModSet(installed, ['mod-missing']), installed, 'MOD_DEPENDENCY_MISSING');
  });

  it('enforces half-open dependency version ranges with MOD_DEPENDENCY_VERSION', () => {
    const range = '>=1.0.0 <2.0.0';
    const satisfiedLow = [
      makeMod({ id: 'mod-a', dependencies: [{ id: 'mod-b', versionRange: range }] }),
      makeMod({ id: 'mod-b', version: '1.0.0' }),
    ];
    expect(resolveM9ModSet(satisfiedLow, ['mod-a']).order).toEqual(['mod-b', 'mod-a']);

    const satisfiedHigh = [
      makeMod({ id: 'mod-a', dependencies: [{ id: 'mod-b', versionRange: range }] }),
      makeMod({ id: 'mod-b', version: '1.9.9' }),
    ];
    expect(resolveM9ModSet(satisfiedHigh, ['mod-a']).order).toEqual(['mod-b', 'mod-a']);

    const tooHigh = [
      makeMod({ id: 'mod-a', dependencies: [{ id: 'mod-b', versionRange: range }] }),
      makeMod({ id: 'mod-b', version: '2.0.0' }),
    ];
    expectRejectPreserves(() => resolveM9ModSet(tooHigh, ['mod-a']), tooHigh, 'MOD_DEPENDENCY_VERSION');

    const tooLow = [
      makeMod({ id: 'mod-a', dependencies: [{ id: 'mod-b', versionRange: '>=1.2.0 <2.0.0' }] }),
      makeMod({ id: 'mod-b', version: '1.1.9' }),
    ];
    expectRejectPreserves(() => resolveM9ModSet(tooLow, ['mod-a']), tooLow, 'MOD_DEPENDENCY_VERSION');

    const badRange = [
      makeMod({ id: 'mod-a', dependencies: [{ id: 'mod-b', versionRange: '>=1.0' }] }),
      makeMod({ id: 'mod-b' }),
    ];
    expectRejectPreserves(() => resolveM9ModSet(badRange, ['mod-a']), badRange, 'MOD_RANGE_INVALID');
  });

  it('rejects self, two-node and three-node cycles with MOD_DEPENDENCY_CYCLE', () => {
    const self = [makeMod({ id: 'mod-a', dependencies: [{ id: 'mod-a' }] })];
    expectRejectPreserves(() => resolveM9ModSet(self, ['mod-a']), self, 'MOD_DEPENDENCY_CYCLE');

    const two = [
      makeMod({ id: 'mod-a', dependencies: [{ id: 'mod-b' }] }),
      makeMod({ id: 'mod-b', dependencies: [{ id: 'mod-a' }] }),
    ];
    expectRejectPreserves(() => resolveM9ModSet(two, ['mod-a']), two, 'MOD_DEPENDENCY_CYCLE');

    const three = [
      makeMod({ id: 'mod-a', dependencies: [{ id: 'mod-b' }] }),
      makeMod({ id: 'mod-b', dependencies: [{ id: 'mod-c' }] }),
      makeMod({ id: 'mod-c', dependencies: [{ id: 'mod-a' }] }),
    ];
    expectRejectPreserves(() => resolveM9ModSet(three, ['mod-a']), three, 'MOD_DEPENDENCY_CYCLE');
  });

  it('accepts depth 6 and rejects depth 7 with MOD_DEPENDENCY_DEPTH', () => {
    const chain = (length: number): M9InstalledMod[] => Array.from({ length }, (_, index) => {
      const id = `mod-${String(index).padStart(2, '0')}`;
      const nextId = index + 1 < length ? `mod-${String(index + 1).padStart(2, '0')}` : null;
      return makeMod({
        id,
        dependencies: nextId === null ? [] : [{ id: nextId }],
      });
    });

    const depthSix = chain(7);
    expect(resolveM9ModSet(depthSix, ['mod-00']).order)
      .toEqual(depthSix.map((mod) => mod.manifest.id).reverse());

    const depthSeven = chain(8);
    expectRejectPreserves(() => resolveM9ModSet(depthSeven, ['mod-00']), depthSeven, 'MOD_DEPENDENCY_DEPTH');
  });

  it('accepts closure 8 and rejects closure 9 with MOD_DEPENDENCY_CLOSURE', () => {
    const leaves = (count: number): M9InstalledMod[] => Array.from({ length: count }, (_, index) =>
      makeMod({ id: `mod-leaf-${String(index).padStart(2, '0')}` }));
    const star = (dependencyIds: readonly string[]): M9InstalledMod => makeMod({
      id: 'mod-root',
      dependencies: dependencyIds.map((id) => ({ id })),
    });

    const eight = [star(leaves(7).map((mod) => mod.manifest.id)), ...leaves(7)];
    expect(resolveM9ModSet(eight, ['mod-root']).closureIds).toHaveLength(8);

    const nineStar = [star(leaves(8).map((mod) => mod.manifest.id)), ...leaves(8)];
    expectRejectPreserves(
      () => resolveM9ModSet(nineStar, ['mod-root']),
      nineStar,
      'MOD_DEPENDENCY_CLOSURE',
    );

    const nineRoots = leaves(9);
    const rootIds = nineRoots.map((mod) => mod.manifest.id);
    expectRejectPreserves(
      () => resolveM9ModSet(nineRoots, rootIds),
      nineRoots,
      'MOD_DEPENDENCY_CLOSURE',
    );
  });

  it('enforces symmetric conflicts only when both mods are active', () => {
    const caseA = [
      makeMod({ id: 'mod-a', conflicts: ['mod-b'] }),
      makeMod({ id: 'mod-b' }),
    ];
    expectRejectPreserves(
      () => resolveM9ModSet(caseA, ['mod-a', 'mod-b']),
      caseA,
      'MOD_CONFLICT',
    );

    const caseB = [
      makeMod({ id: 'mod-a' }),
      makeMod({ id: 'mod-b', conflicts: ['mod-a'] }),
    ];
    expectRejectPreserves(
      () => resolveM9ModSet(caseB, ['mod-a', 'mod-b']),
      caseB,
      'MOD_CONFLICT',
    );

    const viaDependency = [
      makeMod({ id: 'mod-root', dependencies: [{ id: 'mod-a' }, { id: 'mod-b' }] }),
      makeMod({ id: 'mod-a', conflicts: ['mod-b'] }),
      makeMod({ id: 'mod-b' }),
    ];
    expectRejectPreserves(
      () => resolveM9ModSet(viaDependency, ['mod-root']),
      viaDependency,
      'MOD_CONFLICT',
    );

    const onlyOneActive = [
      makeMod({ id: 'mod-a', conflicts: ['mod-b'] }),
      makeMod({ id: 'mod-b' }),
    ];
    expect(resolveM9ModSet(onlyOneActive, ['mod-a']).closureIds).toEqual(['mod-a']);
  });
});

describe('I-37 override resolution and registry construction', () => {
  it('publishes with data at target ids for all four extension kinds and keeps references resolving', () => {
    const alphaDefinitions = [
      traitDef('mod-alpha:trait-target', 'alpha-trait'),
      meterDef('mod-alpha:meter-target', 'alpha-meter'),
      ruleDef('mod-alpha:rule-target', 'alpha-rule', '1.0.0', { referencedMeterId: 'mod-alpha:meter-target' }),
      scenarioDef('mod-alpha:scenario-target', ['mod-alpha'], 'include'),
      ruleDef('mod-alpha:rule-ref', 'alpha-ref', '1.0.0', {
        referencedTraitId: 'mod-alpha:trait-target',
        referencedMeterId: 'mod-alpha:meter-target',
      }),
    ];
    const betaDefinitions = [
      traitDef('mod-beta:trait-own', 'beta-trait', '1.2.0'),
      meterDef('mod-beta:meter-own', 'beta-meter', '1.2.0'),
      ruleDef('mod-beta:rule-own', 'beta-rule', '1.2.0', { referencedTraitId: 'mod-alpha:trait-target' }),
      scenarioDef('mod-beta:scenario-own', ['mod-alpha', 'mod-beta'], 'include', '1.2.0'),
    ];
    const alpha = makeMod({ id: 'mod-alpha', definitions: alphaDefinitions });
    const beta = makeMod({
      id: 'mod-beta',
      dependencies: [{ id: 'mod-alpha' }],
      definitions: betaDefinitions,
      overrides: [
        { target: 'mod-alpha:trait-target', with: 'mod-beta:trait-own' },
        { target: 'mod-alpha:meter-target', with: 'mod-beta:meter-own' },
        { target: 'mod-alpha:rule-target', with: 'mod-beta:rule-own' },
        { target: 'mod-alpha:scenario-target', with: 'mod-beta:scenario-own' },
      ],
    });

    const installed = [alpha, beta];
    const resolved = resolveM9ModSet(installed, ['mod-beta']);
    expect(resolved.closureIds).toEqual(['mod-alpha', 'mod-beta']);
    expect(resolved.order).toEqual(['mod-alpha', 'mod-beta']);
    expect(resolved.overrides).toEqual([
      { target: 'mod-alpha:meter-target', with: 'mod-beta:meter-own', modId: 'mod-beta' },
      { target: 'mod-alpha:rule-target', with: 'mod-beta:rule-own', modId: 'mod-beta' },
      { target: 'mod-alpha:scenario-target', with: 'mod-beta:scenario-own', modId: 'mod-beta' },
      { target: 'mod-alpha:trait-target', with: 'mod-beta:trait-own', modId: 'mod-beta' },
    ]);

    const built = buildM9ContentRegistry(BASE, installed, resolved.closureIds);
    expect(built.order).toEqual(['mod-alpha', 'mod-beta']);
    expect(built.manifestHash).toBe(built.registry.manifest().hash);
    expect(findContentRegistry(built.manifestHash)?.manifest().hash).toBe(built.manifestHash);

    for (const [targetId, withId] of [
      ['mod-alpha:trait-target', 'mod-beta:trait-own'],
      ['mod-alpha:meter-target', 'mod-beta:meter-own'],
      ['mod-alpha:rule-target', 'mod-beta:rule-own'],
      ['mod-alpha:scenario-target', 'mod-beta:scenario-own'],
    ] as const) {
      const target = built.registry.get(targetId)!;
      const withDefinition = built.registry.get(withId)!;
      expect(target.kind).toBe(withDefinition.kind);
      expect(target.version).toBe(withDefinition.version);
      expect(target.data).toEqual(withDefinition.data);
    }
    // Own definitions remain in the registry and the un-overridden rule still points at target ids.
    expect(built.registry.get('mod-beta:trait-own')!.data).toMatchObject({ marker: 'beta-trait' });
    const ruleRef = built.registry.get('mod-alpha:rule-ref')!;
    expect(ruleRef.data).toMatchObject({
      referencedTraitId: 'mod-alpha:trait-target',
      referencedMeterId: 'mod-alpha:meter-target',
    });
    expect(built.registry.get('mod-alpha:trait-target')!.data).toEqual(
      built.registry.get('mod-beta:trait-own')!.data,
    );

    // Stable across invocation order and different from the un-overridden build.
    const resolvedAgain = resolveM9ModSet([beta, alpha], ['mod-beta']);
    expect(resolvedAgain.order).toEqual(resolved.order);
    expect(resolvedAgain.overrides).toEqual(resolved.overrides);
    const builtAgain = buildM9ContentRegistry(BASE, [beta, alpha], [...resolved.closureIds].reverse());
    expect(builtAgain.manifestHash).toBe(built.manifestHash);
    expect(builtAgain.order).toEqual(built.order);

    const betaWithoutOverride = makeMod({
      id: 'mod-beta',
      dependencies: [{ id: 'mod-alpha' }],
      definitions: betaDefinitions,
      overrides: [],
    });
    const withoutOverride = buildM9ContentRegistry(BASE, [alpha, betaWithoutOverride], resolved.closureIds);
    expect(withoutOverride.manifestHash).not.toBe(built.manifestHash);
    expect(withoutOverride.registry.get('mod-alpha:trait-target')!.data)
      .toMatchObject({ marker: 'alpha-trait' });
  });

  it('rejects frozen namespaces, own namespace, malformed and non-extension override targets with MOD_OVERRIDE_FORBIDDEN', () => {
    for (const namespace of M9_MOD_FROZEN_NAMESPACES) {
      const mods = [makeMod({
        id: 'mod-beta',
        definitions: [traitDef('mod-beta:trait-own')],
        overrides: [{ target: `${namespace}:trait-x`, with: 'mod-beta:trait-own' }],
      })];
      expectRejectPreserves(
        () => resolveM9ModSet(mods, ['mod-beta']),
        mods,
        'MOD_OVERRIDE_FORBIDDEN',
      );
    }

    for (const frozenTarget of ['core:m2-rules', 'shinobi-m5:bloodline-1', 'shinobi-m9:scenario-standard']) {
      const mods = [makeMod({
        id: 'mod-beta',
        definitions: [traitDef('mod-beta:trait-own')],
        overrides: [{ target: frozenTarget, with: 'mod-beta:trait-own' }],
      })];
      expectRejectPreserves(
        () => resolveM9ModSet(mods, ['mod-beta']),
        mods,
        'MOD_OVERRIDE_FORBIDDEN',
      );
    }

    const ownNamespace = [makeMod({
      id: 'mod-beta',
      definitions: [traitDef('mod-beta:trait-own')],
      overrides: [{ target: 'mod-beta:trait-own', with: 'mod-beta:trait-own' }],
    })];
    expectRejectPreserves(
      () => resolveM9ModSet(ownNamespace, ['mod-beta']),
      ownNamespace,
      'MOD_OVERRIDE_FORBIDDEN',
    );

    const malformed = [makeMod({
      id: 'mod-beta',
      definitions: [traitDef('mod-beta:trait-own')],
      overrides: [{ target: 'not-namespaced', with: 'mod-beta:trait-own' }],
    })];
    expectRejectPreserves(
      () => resolveM9ModSet(malformed, ['mod-beta']),
      malformed,
      'MOD_OVERRIDE_FORBIDDEN',
    );

    const nonExtensionKind = [
      makeMod({
        id: 'mod-alpha',
        definitions: [{
          id: 'mod-alpha:bloodline-x',
          kind: 'm5_bloodline',
          version: '1.0.0',
          data: { marker: 'bloodline' },
        }],
      }),
      makeMod({
        id: 'mod-beta',
        dependencies: [{ id: 'mod-alpha' }],
        definitions: [traitDef('mod-beta:trait-own')],
        overrides: [{ target: 'mod-alpha:bloodline-x', with: 'mod-beta:trait-own' }],
      }),
    ];
    expectRejectPreserves(
      () => resolveM9ModSet(nonExtensionKind, ['mod-beta']),
      nonExtensionKind,
      'MOD_OVERRIDE_FORBIDDEN',
    );
  });

  it('rejects two overrides of the same target with MOD_OVERRIDE_CONFLICT', () => {
    const alpha = makeMod({ id: 'mod-alpha', definitions: [traitDef('mod-alpha:trait-x')] });
    const beta = makeMod({
      id: 'mod-beta',
      dependencies: [{ id: 'mod-alpha' }],
      definitions: [traitDef('mod-beta:trait-own')],
      overrides: [{ target: 'mod-alpha:trait-x', with: 'mod-beta:trait-own' }],
    });
    const gamma = makeMod({
      id: 'mod-gamma',
      dependencies: [{ id: 'mod-alpha' }],
      definitions: [traitDef('mod-gamma:trait-own')],
      overrides: [{ target: 'mod-alpha:trait-x', with: 'mod-gamma:trait-own' }],
    });
    const crossMod = [alpha, beta, gamma];
    expectRejectPreserves(
      () => resolveM9ModSet(crossMod, ['mod-beta', 'mod-gamma']),
      crossMod,
      'MOD_OVERRIDE_CONFLICT',
    );

    const samePackage = [
      alpha,
      makeMod({
        id: 'mod-beta',
        dependencies: [{ id: 'mod-alpha' }],
        definitions: [traitDef('mod-beta:trait-own'), traitDef('mod-beta:trait-other')],
        overrides: [
          { target: 'mod-alpha:trait-x', with: 'mod-beta:trait-own' },
          { target: 'mod-alpha:trait-x', with: 'mod-beta:trait-other' },
        ],
      }),
    ];
    expectRejectPreserves(
      () => resolveM9ModSet(samePackage, ['mod-beta']),
      samePackage,
      'MOD_OVERRIDE_CONFLICT',
    );
  });

  it('rejects missing override targets with MOD_OVERRIDE_TARGET_MISSING', () => {
    const absentNamespace = [makeMod({
      id: 'mod-beta',
      definitions: [traitDef('mod-beta:trait-own')],
      overrides: [{ target: 'mod-ghost:trait-x', with: 'mod-beta:trait-own' }],
    })];
    expectRejectPreserves(
      () => resolveM9ModSet(absentNamespace, ['mod-beta']),
      absentNamespace,
      'MOD_OVERRIDE_TARGET_MISSING',
    );

    const installedButInactive = [
      makeMod({ id: 'mod-ghost', definitions: [traitDef('mod-ghost:trait-x')] }),
      makeMod({
        id: 'mod-beta',
        definitions: [traitDef('mod-beta:trait-own')],
        overrides: [{ target: 'mod-ghost:trait-x', with: 'mod-beta:trait-own' }],
      }),
    ];
    expectRejectPreserves(
      () => resolveM9ModSet(installedButInactive, ['mod-beta']),
      installedButInactive,
      'MOD_OVERRIDE_TARGET_MISSING',
    );
  });

  it('rejects override target/with kind mismatch with MOD_MANIFEST_INVALID', () => {
    const mods = [
      makeMod({ id: 'mod-alpha', definitions: [traitDef('mod-alpha:trait-x')] }),
      makeMod({
        id: 'mod-beta',
        dependencies: [{ id: 'mod-alpha' }],
        definitions: [meterDef('mod-beta:meter-own')],
        overrides: [{ target: 'mod-alpha:trait-x', with: 'mod-beta:meter-own' }],
      }),
    ];
    expectRejectPreserves(
      () => resolveM9ModSet(mods, ['mod-beta']),
      mods,
      'MOD_MANIFEST_INVALID',
    );
  });
});

describe('buildM9ContentRegistry validation and manifest hash (I-37)', () => {
  it('returns a registered registry with stable manifest hash and topological order', () => {
    const mods = [
      makeMod({ id: 'mod-root', dependencies: [{ id: 'mod-leaf' }] }),
      makeMod({ id: 'mod-leaf' }),
    ];
    const resolved = resolveM9ModSet(mods, ['mod-root']);
    const built = buildM9ContentRegistry(BASE, mods, resolved.closureIds);
    expect(built.order).toEqual(['mod-leaf', 'mod-root']);
    expect(built.manifest.packs.map((pack) => pack.id)).toEqual(
      [...BASE.manifest().packs.map((pack) => pack.id), 'mod-leaf', 'mod-root'].sort(),
    );
    expect(built.manifestHash).toBe(built.registry.manifest().hash);
    expect(built.manifestHash).toBe(findContentRegistry(built.manifestHash)?.manifest().hash);
    expect(built.registry.get('mod-leaf:trait-base')).toBeDefined();
    expect(built.registry.get('mod-root:trait-base')).toBeDefined();

    const builtAgain = buildM9ContentRegistry(BASE, [...mods].reverse(), [...resolved.closureIds].reverse());
    expect(builtAgain.manifestHash).toBe(built.manifestHash);
    expect(builtAgain.order).toEqual(built.order);
  });

  it('keeps the base manifest hash for an empty closure (standard world)', () => {
    const built = buildM9ContentRegistry(BASE, [makeMod({ id: 'mod-a' })], []);
    expect(built.order).toEqual([]);
    expect(built.manifestHash).toBe(BASE.manifest().hash);
  });

  it('rejects invalid mode, pack ids and pack versions with closed codes', () => {
    const badMode = [makeMod({ id: 'mod-a', mode: 'bogus' })];
    expectRejectPreserves(
      () => buildM9ContentRegistry(BASE, badMode, ['mod-a']),
      badMode,
      'MOD_MANIFEST_INVALID',
    );

    const badPackId = [makeMod({ id: 'mod-a', packId: 'mod-other' })];
    expectRejectPreserves(
      () => buildM9ContentRegistry(BASE, badPackId, ['mod-a']),
      badPackId,
      'MOD_PACK_ID_MISMATCH',
    );

    const badContentPackIds = [makeMod({ id: 'mod-a', contentPackIds: ['mod-a', 'mod-other'] })];
    expectRejectPreserves(
      () => buildM9ContentRegistry(BASE, badContentPackIds, ['mod-a']),
      badContentPackIds,
      'MOD_PACK_ID_MISMATCH',
    );

    const emptyContentPackIds = [makeMod({ id: 'mod-a', contentPackIds: [] })];
    expectRejectPreserves(
      () => buildM9ContentRegistry(BASE, emptyContentPackIds, ['mod-a']),
      emptyContentPackIds,
      'MOD_PACK_ID_MISMATCH',
    );

    const badPackVersion = [makeMod({ id: 'mod-a', packVersion: '2.0.0' })];
    expectRejectPreserves(
      () => buildM9ContentRegistry(BASE, badPackVersion, ['mod-a']),
      badPackVersion,
      'MOD_MANIFEST_INVALID',
    );
  });

  it('rejects definition namespace, kind and duplicate conflicts and total-conversion scenario violations', () => {
    const foreignNamespace = [makeMod({
      id: 'mod-a',
      definitions: [traitDef('mod-b:trait-x')],
    })];
    expectRejectPreserves(
      () => buildM9ContentRegistry(BASE, foreignNamespace, ['mod-a']),
      foreignNamespace,
      'MOD_DEFINITION_CONFLICT',
    );

    const duplicateDefinition = [makeMod({
      id: 'mod-a',
      definitions: [traitDef('mod-a:trait-x'), traitDef('mod-a:trait-x')],
    })];
    expectRejectPreserves(
      () => buildM9ContentRegistry(BASE, duplicateDefinition, ['mod-a']),
      duplicateDefinition,
      'MOD_DEFINITION_CONFLICT',
    );

    const unknownKind = [makeMod({
      id: 'mod-a',
      definitions: [{
        id: 'mod-a:def-x',
        kind: 'm5_bloodline',
        version: '1.0.0',
        data: { marker: 'x' },
      }],
    })];
    expectRejectPreserves(
      () => buildM9ContentRegistry(BASE, unknownKind, ['mod-a']),
      unknownKind,
      'MOD_DEFINITION_KIND_UNKNOWN',
    );

    const totalConversionWrongRules = [makeMod({
      id: 'mod-a',
      mode: 'total-conversion',
      definitions: [scenarioDef('mod-a:scenario-main', ['mod-a'], 'include')],
    })];
    expectRejectPreserves(
      () => buildM9ContentRegistry(BASE, totalConversionWrongRules, ['mod-a']),
      totalConversionWrongRules,
      'MOD_SCENARIO_INVALID',
    );

    const totalConversionNoScenario = [makeMod({
      id: 'mod-a',
      mode: 'total-conversion',
      definitions: [traitDef('mod-a:trait-x')],
    })];
    expectRejectPreserves(
      () => buildM9ContentRegistry(BASE, totalConversionNoScenario, ['mod-a']),
      totalConversionNoScenario,
      'MOD_MANIFEST_INVALID',
    );
  });
});

describe('resolveM9Scenario closure validation (I-37, §6.3, §7.2)', () => {
  it('resolves a custom scenario whose modIds equal the sorted dependency closure', () => {
    const alpha = makeMod({ id: 'mod-alpha' });
    const beta = makeMod({
      id: 'mod-beta',
      dependencies: [{ id: 'mod-alpha' }],
      definitions: [
        traitDef('mod-beta:trait-x'),
        scenarioDef('mod-beta:scenario-main', ['mod-alpha', 'mod-beta'], 'include'),
      ],
    });
    const installed = [beta, alpha];
    const resolved = resolveM9Scenario(installed, 'mod-beta:scenario-main', BASE);
    expect(resolved.scenarioId).toBe('mod-beta:scenario-main');
    expect(resolved.ownerModId).toBe('mod-beta');
    expect(resolved.modIds).toEqual(['mod-alpha', 'mod-beta']);
    expect(resolved.closureIds).toEqual(['mod-alpha', 'mod-beta']);
    expect(resolved.order).toEqual(['mod-alpha', 'mod-beta']);
    expect(resolved.resolved.closureIds).toEqual(['mod-alpha', 'mod-beta']);
    expect(resolved.scenario.baseRules).toBe('include');

    const built = buildM9ContentRegistry(BASE, installed, resolved.closureIds);
    expect(built.order).toEqual(['mod-alpha', 'mod-beta']);
    expect(built.manifestHash).toBe(built.registry.manifest().hash);
  });

  it('resolves the standard base scenario with an empty closure', () => {
    const installed = [makeMod({ id: 'mod-alpha' })];
    const resolved = resolveM9Scenario(installed, M9_STANDARD_SCENARIO_ID, BASE);
    expect(resolved.ownerModId).toBeNull();
    expect(resolved.modIds).toEqual([]);
    expect(resolved.closureIds).toEqual([]);
    expect(resolved.order).toEqual([]);
    expect(resolved.scenario.baseRules).toBe('include');
    const built = buildM9ContentRegistry(BASE, installed, resolved.closureIds);
    expect(built.manifestHash).toBe(BASE.manifest().hash);
  });

  it('rejects scenario modIds that omit dependencies or fail to include the owner with MOD_SCENARIO_INVALID', () => {
    const alpha = makeMod({ id: 'mod-alpha' });
    const omittedDependency = makeMod({
      id: 'mod-beta',
      dependencies: [{ id: 'mod-alpha' }],
      definitions: [
        traitDef('mod-beta:trait-x'),
        scenarioDef('mod-beta:scenario-main', ['mod-beta'], 'include'),
      ],
    });
    expectRejectPreserves(
      () => resolveM9Scenario([alpha, omittedDependency], 'mod-beta:scenario-main', BASE),
      [alpha, omittedDependency],
      'MOD_SCENARIO_INVALID',
    );

    const omittedOwner = makeMod({
      id: 'mod-beta',
      dependencies: [{ id: 'mod-alpha' }],
      definitions: [
        traitDef('mod-beta:trait-x'),
        scenarioDef('mod-beta:scenario-main', ['mod-alpha'], 'include'),
      ],
    });
    expectRejectPreserves(
      () => resolveM9Scenario([alpha, omittedOwner], 'mod-beta:scenario-main', BASE),
      [alpha, omittedOwner],
      'MOD_SCENARIO_INVALID',
    );

    const unsortedModIds = makeMod({
      id: 'mod-beta',
      dependencies: [{ id: 'mod-alpha' }],
      definitions: [
        traitDef('mod-beta:trait-x'),
        {
          id: 'mod-beta:scenario-main',
          kind: 'm9_scenario',
          version: '1.0.0',
          data: {
            labelKey: 'mod-beta:scenario.label',
            descriptionKey: 'mod-beta:scenario.description',
            modIds: ['mod-beta', 'mod-alpha'],
            baseRules: 'include',
          },
        },
      ],
    });
    expectRejectPreserves(
      () => resolveM9Scenario([alpha, unsortedModIds], 'mod-beta:scenario-main', BASE),
      [alpha, unsortedModIds],
      'MOD_SCENARIO_INVALID',
    );
  });

  it('rejects wrong baseRules, invalid scenario data, non-scenario ids and unknown scenario ids with MOD_SCENARIO_INVALID', () => {
    const alpha = makeMod({ id: 'mod-alpha' });
    const wrongRules = makeMod({
      id: 'mod-beta',
      dependencies: [{ id: 'mod-alpha' }],
      mode: 'total-conversion',
      definitions: [
        scenarioDef('mod-beta:scenario-main', ['mod-alpha', 'mod-beta'], 'include'),
      ],
    });
    expectRejectPreserves(
      () => resolveM9Scenario([alpha, wrongRules], 'mod-beta:scenario-main', BASE),
      [alpha, wrongRules],
      'MOD_SCENARIO_INVALID',
    );

    const badIcon = makeMod({
      id: 'mod-beta',
      definitions: [{
        id: 'mod-beta:scenario-main',
        kind: 'm9_scenario',
        version: '1.0.0',
        data: {
          labelKey: 'mod-beta:scenario.label',
          descriptionKey: 'mod-beta:scenario.description',
          iconPath: 'assets/../bad.png',
          modIds: ['mod-beta'],
          baseRules: 'include',
        },
      }],
    });
    expectRejectPreserves(
      () => resolveM9Scenario([badIcon], 'mod-beta:scenario-main', BASE),
      [badIcon],
      'MOD_SCENARIO_INVALID',
    );

    const notAScenario = [makeMod({ id: 'mod-alpha' })];
    expectRejectPreserves(
      () => resolveM9Scenario(notAScenario, 'mod-alpha:trait-base', BASE),
      notAScenario,
      'MOD_SCENARIO_INVALID',
    );

    const unknown = [makeMod({ id: 'mod-alpha' })];
    expectRejectPreserves(
      () => resolveM9Scenario(unknown, 'mod-alpha:scenario-unknown', BASE),
      unknown,
      'MOD_SCENARIO_INVALID',
    );
  });
});
