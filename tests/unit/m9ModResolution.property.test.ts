import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds } from '../../src/simulation/core/ids';
import { createM9ContentRegistry } from '../../src/simulation/core/m9Content';
import { findContentRegistry, type ContentDefinition, type ContentPack } from '../../src/simulation/core/registry';
import {
  M9_MOD_DEFINITION_KINDS,
  M9_MOD_ERROR_CODES,
  M9_MOD_FROZEN_NAMESPACES,
  M9ModError,
  type M9ModDefinitionKind,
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
const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789-';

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

function ruleDef(id: string, marker = id, version = '1.0.0'): ModDefinitionInput {
  return { id, kind: 'm9_rule', version, data: { labelKey: `${id}.label`, marker } };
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

function defFor(
  kind: M9ModDefinitionKind,
  modId: string,
  suffix: string,
  version: string,
  marker: string,
): ModDefinitionInput {
  const id = `${modId}:${suffix}`;
  if (kind === 'm9_scenario') return scenarioDef(id, [modId], 'include', version);
  if (kind === 'm9_meter') return meterDef(id, marker, version);
  if (kind === 'm9_rule') return ruleDef(id, marker, version);
  return traitDef(id, marker, version);
}

function defaultDefinitions(modId: string, version: string, mode: string): ModDefinitionInput[] {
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

interface GraphNodeSpec {
  readonly flags: readonly boolean[];
}

const graphArb: fc.Arbitrary<readonly GraphNodeSpec[]> = fc.array(
  fc.record({ flags: fc.array(fc.boolean(), { minLength: 7, maxLength: 7 }) }),
  { minLength: 1, maxLength: 7 },
);

function buildGraph(spec: readonly GraphNodeSpec[]): {
  readonly ids: readonly string[];
  readonly depsOf: ReadonlyMap<string, readonly string[]>;
  readonly roots: readonly string[];
  readonly installed: readonly M9InstalledMod[];
} {
  const ids = spec.map((_, index) => `mod-${String(index).padStart(2, '0')}`);
  const depsOf = new Map<string, string[]>();
  ids.forEach((id, index) => {
    const deps: string[] = [];
    for (let earlier = 0; earlier < index; earlier += 1) {
      if (spec[index]!.flags[earlier] === true) deps.push(ids[earlier]!);
    }
    depsOf.set(id, deps);
  });
  const dependedOn = new Set<string>();
  for (const deps of depsOf.values()) {
    for (const dep of deps) dependedOn.add(dep);
  }
  const roots = ids.filter((id) => !dependedOn.has(id)).sort(compareStableIds);
  const installed = ids.map((id) => makeMod({
    id,
    dependencies: depsOf.get(id)!.map((dep) => ({ id: dep })),
  }));
  return { ids, depsOf, roots, installed };
}

function oracleOrder(
  roots: readonly string[],
  depsOf: ReadonlyMap<string, readonly string[]>,
): string[] {
  const closure = new Set<string>();
  const pending = [...roots];
  while (pending.length > 0) {
    const id = pending.pop()!;
    if (closure.has(id)) continue;
    closure.add(id);
    for (const dep of depsOf.get(id) ?? []) pending.push(dep);
  }
  const remaining = new Set(closure);
  const order: string[] = [];
  while (remaining.size > 0) {
    const ready = [...remaining]
      .filter((id) => (depsOf.get(id) ?? []).every((dep) => !remaining.has(dep)))
      .sort(compareStableIds);
    expect(ready.length).toBeGreaterThan(0);
    const next = ready[0]!;
    order.push(next);
    remaining.delete(next);
  }
  return order;
}

const versionTripleArb = fc.tuple(
  fc.integer({ min: 0, max: 20 }),
  fc.integer({ min: 0, max: 20 }),
  fc.integer({ min: 0, max: 20 }),
);
const versionArb = versionTripleArb.map(([major, minor, patch]) => `${major}.${minor}.${patch}`);
const markerArb = fc.array(fc.constantFrom(...ID_CHARS.split('')), { minLength: 1, maxLength: 8 })
  .map((chars) => chars.join(''));

describe('I-37 deterministic resolution, permutation invariance and manifest hash (property)', () => {
  it('resolves any generated acyclic graph with oracle min-id Kahn order and stable manifest hash', () => {
    fc.assert(fc.property(graphArb, (spec) => {
      const { ids, depsOf, roots, installed } = buildGraph(spec);
      const resolved = resolveM9ModSet(installed, roots);
      expect(resolved.rootIds).toEqual([...roots].sort(compareStableIds));
      expect(resolved.closureIds).toEqual([...ids].sort(compareStableIds));
      expect(resolved.order).toEqual(oracleOrder(roots, depsOf));

      const position = new Map(resolved.order.map((id, index) => [id, index] as const));
      for (const id of resolved.order) {
        for (const dep of depsOf.get(id) ?? []) {
          expect(position.get(dep)!).toBeLessThan(position.get(id)!);
        }
      }

      const permuted = resolveM9ModSet([...installed].reverse(), [...roots].reverse());
      expect(permuted.closureIds).toEqual(resolved.closureIds);
      expect(permuted.order).toEqual(resolved.order);
      expect(permuted.overrides).toEqual(resolved.overrides);
      expect(canonicalJson(permuted.packs)).toBe(canonicalJson(resolved.packs));

      const builtFirst = buildM9ContentRegistry(BASE, installed, resolved.closureIds);
      const builtSecond = buildM9ContentRegistry(
        BASE,
        [...installed].reverse(),
        [...resolved.closureIds].reverse(),
      );
      expect(builtFirst.order).toEqual(resolved.order);
      expect(builtFirst.manifestHash).toBe(builtFirst.registry.manifest().hash);
      expect(builtSecond.manifestHash).toBe(builtFirst.manifestHash);
      expect(builtSecond.order).toEqual(builtFirst.order);
      expect(findContentRegistry(builtFirst.manifestHash)?.manifest().hash).toBe(builtFirst.manifestHash);
    }));
  });

  it('rejects generated cycle, missing dependency and version-range violations without mutating input', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 6 }), (nodeCount) => {
      const ids = Array.from({ length: nodeCount }, (_, index) => `mod-${String(index).padStart(2, '0')}`);
      const installed = ids.map((id, index) => makeMod({
        id,
        dependencies: [{ id: ids[(index + 1) % nodeCount]! }],
      }));
      const before = canonicalJson(installed);
      expectModErrorCode(() => resolveM9ModSet(installed, [ids[0]!]), 'MOD_DEPENDENCY_CYCLE');
      expect(canonicalJson(installed)).toBe(before);
    }));

    fc.assert(fc.property(
      fc.record({
        count: fc.integer({ min: 1, max: 5 }),
        mode: fc.constantFrom('root', 'dependency'),
      }),
      ({ count, mode }) => {
        const ids = Array.from({ length: count }, (_, index) => `mod-${String(index).padStart(2, '0')}`);
        const installed = ids.map((id) => makeMod({ id }));
        if (mode === 'dependency') {
          installed[0] = makeMod({ id: ids[0]!, dependencies: [{ id: 'mod-missing' }] });
        }
        const before = canonicalJson(installed);
        expectModErrorCode(
          () => resolveM9ModSet(installed, mode === 'dependency' ? [ids[0]!] : ['mod-missing']),
          'MOD_DEPENDENCY_MISSING',
        );
        expect(canonicalJson(installed)).toBe(before);
      },
    ));

    fc.assert(fc.property(
      fc.tuple(versionTripleArb, fc.integer({ min: 1, max: 5 }), fc.boolean()),
      ([[major, minor, patch], delta, lowSide]) => {
        const lo = `${major}.${minor}.${patch}`;
        const hi = `${major}.${minor}.${patch + delta}`;
        const badVersion = lowSide && patch > 0
          ? `${major}.${minor}.${patch - 1}`
          : hi;
        const mismatched = [
          makeMod({ id: 'mod-root', dependencies: [{ id: 'mod-dep', versionRange: `>=${lo} <${hi}` }] }),
          makeMod({ id: 'mod-dep', version: badVersion }),
        ];
        const before = canonicalJson(mismatched);
        expectModErrorCode(
          () => resolveM9ModSet(mismatched, ['mod-root']),
          'MOD_DEPENDENCY_VERSION',
        );
        expect(canonicalJson(mismatched)).toBe(before);

        const inside = [
          makeMod({ id: 'mod-root', dependencies: [{ id: 'mod-dep', versionRange: `>=${lo} <${hi}` }] }),
          makeMod({ id: 'mod-dep', version: lo }),
        ];
        expect(resolveM9ModSet(inside, ['mod-root']).order).toEqual(['mod-dep', 'mod-root']);
      },
    ));
  });

  it('enforces generated depth, closure, installed-count and symmetric-conflict limits', () => {
    fc.assert(fc.property(fc.integer({ min: 8, max: 16 }), (length) => {
      const installed = Array.from({ length }, (_, index) => {
        const id = `mod-${String(index).padStart(2, '0')}`;
        const nextId = index + 1 < length ? `mod-${String(index + 1).padStart(2, '0')}` : null;
        return makeMod({ id, dependencies: nextId === null ? [] : [{ id: nextId }] });
      });
      const before = canonicalJson(installed);
      expectModErrorCode(() => resolveM9ModSet(installed, ['mod-00']), 'MOD_DEPENDENCY_DEPTH');
      expect(canonicalJson(installed)).toBe(before);
    }));

    fc.assert(fc.property(
      fc.integer({ min: 8, max: 15 }),
      fc.boolean(),
      (leafCount, independent) => {
        if (independent) {
          const count = leafCount + 1;
          const installed = Array.from({ length: count }, (_, index) =>
            makeMod({ id: `mod-${String(index).padStart(2, '0')}` }));
          const roots = installed.map((mod) => mod.manifest.id);
          expectModErrorCode(() => resolveM9ModSet(installed, roots), 'MOD_DEPENDENCY_CLOSURE');
          return;
        }
        const leafIds = Array.from({ length: leafCount }, (_, index) =>
          `mod-leaf-${String(index).padStart(2, '0')}`);
        const installed = [
          makeMod({ id: 'mod-root', dependencies: leafIds.map((id) => ({ id })) }),
          ...leafIds.map((id) => makeMod({ id })),
        ];
        const before = canonicalJson(installed);
        expectModErrorCode(() => resolveM9ModSet(installed, ['mod-root']), 'MOD_DEPENDENCY_CLOSURE');
        expect(canonicalJson(installed)).toBe(before);
      },
    ));

    fc.assert(fc.property(fc.integer({ min: 17, max: 24 }), (count) => {
      const installed = Array.from({ length: count }, (_, index) =>
        makeMod({ id: `mod-${String(index).padStart(2, '0')}` }));
      const before = canonicalJson(installed);
      expectModErrorCode(() => resolveM9ModSet(installed, ['mod-00']), 'MOD_LIMIT');
      expect(canonicalJson(installed)).toBe(before);
    }));

    fc.assert(fc.property(
      fc.boolean(),
      fc.constantFrom('mod-c', 'mod-d', 'mod-e'),
      (declaredOnDependent, extraId) => {
        const active = [
          makeMod({
            id: 'mod-a',
            dependencies: [{ id: 'mod-b' }],
            conflicts: declaredOnDependent ? ['mod-b'] : [],
          }),
          makeMod({ id: 'mod-b', conflicts: declaredOnDependent ? [] : ['mod-a'] }),
          makeMod({ id: extraId }),
        ];
        expectModErrorCode(() => resolveM9ModSet(active, ['mod-a']), 'MOD_CONFLICT');

        const isolated = [
          makeMod({ id: 'mod-a', conflicts: declaredOnDependent ? ['mod-b'] : [] }),
          makeMod({ id: 'mod-b', conflicts: declaredOnDependent ? [] : ['mod-a'] }),
          makeMod({ id: extraId }),
        ];
        expect(resolveM9ModSet(isolated, ['mod-a']).closureIds).toEqual(['mod-a']);
      },
    ));
  });
});

describe('I-37 override rules and registry manifest stability (property)', () => {
  it('rejects generated frozen, malformed, missing and duplicate override targets with closed codes', () => {
    fc.assert(fc.property(
      fc.constantFrom(...M9_MOD_FROZEN_NAMESPACES),
      fc.constantFrom('trait-x', 'bloodline-1', 'm2-rules', 'scenario-standard'),
      (namespace, definitionName) => {
        const mods = [makeMod({
          id: 'mod-beta',
          definitions: [traitDef('mod-beta:trait-own')],
          overrides: [{ target: `${namespace}:${definitionName}`, with: 'mod-beta:trait-own' }],
        })];
        const before = canonicalJson(mods);
        expectModErrorCode(() => resolveM9ModSet(mods, ['mod-beta']), 'MOD_OVERRIDE_FORBIDDEN');
        expect(canonicalJson(mods)).toBe(before);
      },
    ));

    fc.assert(fc.property(fc.constantFrom('not-namespaced', 'mod-beta:trait-own'), (target) => {
      const mods = [makeMod({
        id: 'mod-beta',
        definitions: [traitDef('mod-beta:trait-own')],
        overrides: [{ target, with: 'mod-beta:trait-own' }],
      })];
      expectModErrorCode(() => resolveM9ModSet(mods, ['mod-beta']), 'MOD_OVERRIDE_FORBIDDEN');
    }));

    fc.assert(fc.property(
      fc.constantFrom('mod-ghost-a', 'mod-ghost-b'),
      fc.constantFrom('trait-x', 'trait-y'),
      fc.boolean(),
      (ghostId, suffix, installGhost) => {
        const installed = [makeMod({
          id: 'mod-beta',
          definitions: [traitDef('mod-beta:trait-own')],
          overrides: [{ target: `${ghostId}:${suffix}`, with: 'mod-beta:trait-own' }],
        })];
        if (installGhost) {
          installed.push(makeMod({ id: ghostId, definitions: [traitDef(`${ghostId}:${suffix}`)] }));
        }
        const before = canonicalJson(installed);
        expectModErrorCode(() => resolveM9ModSet(installed, ['mod-beta']), 'MOD_OVERRIDE_TARGET_MISSING');
        expect(canonicalJson(installed)).toBe(before);
      },
    ));

    const candidateIds = ['mod-a', 'mod-b', 'mod-c', 'mod-d', 'mod-e', 'mod-f'];
    fc.assert(fc.property(
      fc.shuffledSubarray(candidateIds, { minLength: 3, maxLength: 3 }),
      fc.constantFrom(...M9_MOD_DEFINITION_KINDS),
      (ids, kind) => {
        const targetId = ids[0]!;
        const firstId = ids[1]!;
        const secondId = ids[2]!;
        const targetDefId = `${targetId}:target-def`;
        const firstDef = defFor(kind, firstId, 'own-def', '1.0.0', 'first');
        const secondDef = defFor(kind, secondId, 'own-def', '1.0.0', 'second');
        const mods = [
          makeMod({ id: targetId, definitions: [defFor(kind, targetId, 'target-def', '1.0.0', 'target')] }),
          makeMod({
            id: firstId,
            dependencies: [{ id: targetId }],
            definitions: [firstDef],
            overrides: [{ target: targetDefId, with: firstDef.id }],
          }),
          makeMod({
            id: secondId,
            dependencies: [{ id: targetId }],
            definitions: [secondDef],
            overrides: [{ target: targetDefId, with: secondDef.id }],
          }),
        ];
        const before = canonicalJson(mods);
        expectModErrorCode(
          () => resolveM9ModSet(mods, [firstId, secondId]),
          'MOD_OVERRIDE_CONFLICT',
        );
        expect(canonicalJson(mods)).toBe(before);
      },
    ));
  });

  it('applies generated overrides for every extension kind with a stable manifest hash', () => {
    const candidateIds = ['mod-a', 'mod-b', 'mod-c', 'mod-d', 'mod-e', 'mod-f'];
    const overrideCaseArb = fc.record({
      ids: fc.shuffledSubarray(candidateIds, { minLength: 2, maxLength: 2 }),
      kind: fc.constantFrom(...M9_MOD_DEFINITION_KINDS),
      version: versionArb,
      marker: markerArb,
    });
    fc.assert(fc.property(overrideCaseArb, ({ ids, kind, version, marker }) => {
      const targetId = ids[0]!;
      const overriderId = ids[1]!;
      const targetDefId = `${targetId}:target-def`;
      const withDefId = `${overriderId}:own-def`;
      const targetDef = defFor(kind, targetId, 'target-def', '1.0.0', 'target-marker');
      const withDef = defFor(kind, overriderId, 'own-def', version, `own-${marker}`);
      const targetMod = makeMod({ id: targetId, definitions: [targetDef] });
      const overriderMod = makeMod({
        id: overriderId,
        dependencies: [{ id: targetId }],
        definitions: [withDef],
        overrides: [{ target: targetDefId, with: withDefId }],
      });
      const installed = [targetMod, overriderMod];
      const resolved = resolveM9ModSet(installed, [overriderId]);
      expect(resolved.closureIds).toEqual([targetId, overriderId].sort(compareStableIds));
      expect(resolved.order).toEqual([targetId, overriderId]);
      expect(resolved.overrides).toEqual([{ target: targetDefId, with: withDefId, modId: overriderId }]);

      const resolvedDefinitions = resolved.packs.flatMap((pack) => pack.definitions);
      const resolvedTarget = resolvedDefinitions.find((definition) => definition.id === targetDefId)!;
      const resolvedOwn = resolvedDefinitions.find((definition) => definition.id === withDefId)!;
      expect(resolvedTarget.kind).toBe(kind);
      expect(resolvedTarget.version).toBe(version);
      expect(resolvedTarget.data).toEqual(resolvedOwn.data);
      expect(canonicalJson(resolvedTarget.data)).not.toBe(canonicalJson(targetDef.data));

      const built = buildM9ContentRegistry(BASE, installed, resolved.closureIds);
      const builtPermuted = buildM9ContentRegistry(
        BASE,
        [overriderMod, targetMod],
        [...resolved.closureIds].reverse(),
      );
      expect(built.manifestHash).toBe(builtPermuted.manifestHash);
      expect(built.order).toEqual([targetId, overriderId]);
      const builtTarget = built.registry.get(targetDefId)!;
      const builtOwn = built.registry.get(withDefId)!;
      expect(builtTarget.kind).toBe(kind);
      expect(builtTarget.version).toBe(version);
      expect(builtTarget.data).toEqual(builtOwn.data);

      const plainOverrider = makeMod({
        id: overriderId,
        dependencies: [{ id: targetId }],
        definitions: [withDef],
      });
      const builtPlain = buildM9ContentRegistry(BASE, [targetMod, plainOverrider], resolved.closureIds);
      expect(builtPlain.manifestHash).not.toBe(built.manifestHash);
    }));
  });
});

describe('I-37 scenario closure and build validation (property)', () => {
  it('resolves generated scenarios whose modIds equal the owner closure and rejects flawed modIds', () => {
    fc.assert(fc.property(graphArb, (spec) => {
      const { depsOf, roots, installed } = buildGraph(spec);
      const ownerId = roots[0]!;
      const ownerClosure = new Set<string>();
      const pending = [ownerId];
      while (pending.length > 0) {
        const id = pending.pop()!;
        if (ownerClosure.has(id)) continue;
        ownerClosure.add(id);
        for (const dep of depsOf.get(id) ?? []) pending.push(dep);
      }
      const scenarioModIds = [...ownerClosure].sort(compareStableIds);
      const scenarioId = `${ownerId}:scenario-main`;
      const installedWithScenario = installed.map((mod) => {
        if (mod.manifest.id !== ownerId) return mod;
        const original = mod.content.packs[0]!.definitions;
        return makeMod({
          id: ownerId,
          dependencies: mod.manifest.dependencies.map((dep) => ({
            id: dep.id,
            versionRange: dep.versionRange,
          })),
          definitions: [
            ...original.map((definition) => ({
              id: definition.id,
              kind: definition.kind,
              version: definition.version,
              data: definition.data,
            })),
            scenarioDef(scenarioId, scenarioModIds, 'include'),
          ],
        });
      });
      const resolved = resolveM9Scenario(installedWithScenario, scenarioId, BASE);
      expect(resolved.ownerModId).toBe(ownerId);
      expect(resolved.modIds).toEqual(scenarioModIds);
      expect(resolved.closureIds).toEqual(scenarioModIds);
      expect(resolved.order).toEqual(oracleOrder(scenarioModIds, depsOf));

      const built = buildM9ContentRegistry(BASE, installedWithScenario, resolved.closureIds);
      expect(built.order).toEqual(resolved.order);
      expect(built.manifestHash).toBe(built.registry.manifest().hash);
    }));

    fc.assert(fc.property(
      fc.record({
        length: fc.integer({ min: 2, max: 6 }),
        flaw: fc.constantFrom('omit-dependency', 'omit-owner', 'unsorted'),
      }),
      ({ length, flaw }) => {
        const ids = Array.from({ length }, (_, index) => `mod-${String(index).padStart(2, '0')}`);
        const dependenciesOf = (id: string): string[] => {
          const index = ids.indexOf(id);
          return index + 1 < length ? [ids[index + 1]!] : [];
        };
        const ownerId = ids[0]!;
        const fullClosure = [...ids].sort(compareStableIds);
        const scenarioModIds = flaw === 'omit-dependency'
          ? fullClosure.slice(0, -1)
          : flaw === 'omit-owner'
            ? fullClosure.slice(1)
            : [...fullClosure].reverse();
        const installed = ids.map((id) => makeMod({
          id,
          dependencies: dependenciesOf(id).map((dep) => ({ id: dep })),
          definitions: id === ownerId
            ? [
              traitDef(`${ownerId}:trait-base`),
              scenarioDef(`${ownerId}:scenario-main`, scenarioModIds, 'include'),
            ]
            : undefined,
        }));
        const before = canonicalJson(installed);
        expectModErrorCode(
          () => resolveM9Scenario(installed, `${ownerId}:scenario-main`, BASE),
          'MOD_SCENARIO_INVALID',
        );
        expect(canonicalJson(installed)).toBe(before);
      },
    ));
  });

  it('rejects generated mode, pack-id, pack-version, namespace and definition defects in build', () => {
    const textArb = fc.array(fc.constantFrom(...ID_CHARS.split('')), { minLength: 1, maxLength: 6 })
      .map((chars) => `a${chars.join('')}`);
    const versionNotDefaultArb = versionArb.filter((value) => value !== '1.0.0');
    const defectArb = fc.record({
      defect: fc.constantFrom(
        'pack-id',
        'content-pack-ids',
        'pack-version',
        'mode',
        'unknown-kind',
        'foreign-namespace',
        'duplicate-definition',
        'total-conversion-base-rules',
        'total-conversion-no-scenario',
      ),
      text: textArb,
      version: versionNotDefaultArb,
    });
    fc.assert(fc.property(defectArb, ({ defect, text, version }) => {
      let installed: M9InstalledMod[];
      let expected: M9ModErrorCode;
      const modId = 'mod-a';
      switch (defect) {
        case 'pack-id':
          installed = [makeMod({ id: modId, packId: `${text}-pack` })];
          expected = 'MOD_PACK_ID_MISMATCH';
          break;
        case 'content-pack-ids':
          installed = [makeMod({ id: modId, contentPackIds: [text] })];
          expected = 'MOD_PACK_ID_MISMATCH';
          break;
        case 'pack-version':
          installed = [makeMod({ id: modId, packVersion: version })];
          expected = 'MOD_MANIFEST_INVALID';
          break;
        case 'mode':
          installed = [makeMod({ id: modId, mode: 'bogus-mode' })];
          expected = 'MOD_MANIFEST_INVALID';
          break;
        case 'unknown-kind':
          installed = [makeMod({
            id: modId,
            definitions: [{
              id: `${modId}:def-${text}`,
              kind: 'm5_bloodline',
              version: '1.0.0',
              data: { marker: text },
            }],
          })];
          expected = 'MOD_DEFINITION_KIND_UNKNOWN';
          break;
        case 'foreign-namespace':
          installed = [makeMod({
            id: modId,
            definitions: [traitDef(`${text}:trait-x`)],
          })];
          expected = 'MOD_DEFINITION_CONFLICT';
          break;
        case 'duplicate-definition':
          installed = [makeMod({
            id: modId,
            definitions: [traitDef(`${modId}:trait-${text}`), traitDef(`${modId}:trait-${text}`)],
          })];
          expected = 'MOD_DEFINITION_CONFLICT';
          break;
        case 'total-conversion-base-rules':
          installed = [makeMod({
            id: modId,
            mode: 'total-conversion',
            definitions: [scenarioDef(`${modId}:scenario-${text}`, [modId], 'include')],
          })];
          expected = 'MOD_SCENARIO_INVALID';
          break;
        case 'total-conversion-no-scenario':
          installed = [makeMod({
            id: modId,
            mode: 'total-conversion',
            definitions: [traitDef(`${modId}:trait-${text}`)],
          })];
          expected = 'MOD_MANIFEST_INVALID';
          break;
        default:
          throw new Error(`unhandled defect ${defect as string}`);
      }
      const before = canonicalJson(installed);
      expectModErrorCode(() => buildM9ContentRegistry(BASE, installed, ['mod-a']), expected);
      expect(canonicalJson(installed)).toBe(before);
    }));
  });
});
