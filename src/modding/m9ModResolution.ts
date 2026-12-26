import { compareStableIds } from '../simulation/core/ids';
import { createM9ContentRegistry, M9_STANDARD_SCENARIO_ID } from '../simulation/core/m9Content';
import type {
  ContentDefinition,
  ContentManifest,
  ContentPack,
  ContentRegistry,
} from '../simulation/core/registry';
import {
  M9_DEFINITION_ID_PATTERN,
  m9ScenarioDefinitionSchema,
  type M9ScenarioDefinition,
} from '../simulation/rules/types';
import {
  M9_MAX_DEPENDENCY_DEPTH,
  M9_MAX_MODS_INSTALLED,
  M9_MAX_MODS_PER_WORLD,
  M9_MOD_DEFINITION_KINDS,
  M9_MOD_ENGINE_RANGE_PATTERN,
  M9_MOD_FROZEN_NAMESPACES,
  M9_MOD_ID_PATTERN,
  M9_MOD_VERSION_PATTERN,
  M9ModError,
  type M9ModContent,
  type M9ModErrorCode,
  type M9ModManifest,
  type M9ModMode,
} from './m9Package';

// ---------------------------------------------------------------------------
// M9 dependency resolution and registry construction (design §4.2, §6.1,
// §6.3–§6.4, §7.2, §8.4, I-37)
//
// Pure module: no persistence, workers, app, engine, clock, RNG, storage or
// eval. Inputs are never mutated; all failures are M9ModError with a closed
// MOD_* code from the single-source table in m9Types.ts.
// ---------------------------------------------------------------------------

export interface M9InstalledMod {
  readonly manifest: M9ModManifest;
  readonly content: M9ModContent;
}

export interface M9ResolvedModOverride {
  readonly target: string;
  readonly with: string;
  readonly modId: string;
}

export interface M9ResolvedModSet {
  readonly rootIds: readonly string[];
  /** Sorted unique closure (roots plus transitive dependencies). */
  readonly closureIds: readonly string[];
  /** Deterministic Kahn topological order: dependencies before dependents, min-id tie-break. */
  readonly order: readonly string[];
  readonly overrides: readonly M9ResolvedModOverride[];
  /** Closure packs in topological order with override data published at target ids. */
  readonly packs: readonly ContentPack[];
}

export interface M9BuiltContentRegistry {
  readonly registry: ContentRegistry;
  readonly manifest: ContentManifest;
  readonly manifestHash: string;
  readonly order: readonly string[];
}

export interface M9ResolvedScenario {
  readonly scenarioId: string;
  /** Owning mod id, or null for the standard base scenario. */
  readonly ownerModId: string | null;
  readonly definition: ContentDefinition;
  readonly scenario: M9ScenarioDefinition;
  readonly modIds: readonly string[];
  readonly closureIds: readonly string[];
  readonly order: readonly string[];
  readonly resolved: M9ResolvedModSet;
}

type ParsedVersion = readonly [number, number, number];

interface ParsedVersionRange {
  readonly lo: ParsedVersion;
  readonly hi: ParsedVersion;
}

interface OverrideCandidate {
  readonly modId: string;
  readonly target: string;
  readonly withId: string;
  readonly path: string;
  readonly withDef: ContentDefinition;
}

interface ResolvedCore {
  readonly rootIds: readonly string[];
  readonly closureIds: readonly string[];
  readonly order: readonly string[];
  readonly overrides: readonly OverrideCandidate[];
  readonly packs: readonly ContentPack[];
  readonly modById: ReadonlyMap<string, M9InstalledMod>;
}

const MAX_VERSION_COMPONENT = 65_535;

function fail(code: M9ModErrorCode, message: string, path?: string): never {
  throw new M9ModError(code, message, path);
}

function namespaceOf(definitionId: string): string {
  return definitionId.slice(0, definitionId.indexOf(':'));
}

function isFrozenNamespace(namespace: string): boolean {
  return (M9_MOD_FROZEN_NAMESPACES as readonly string[]).includes(namespace);
}

function isModMode(value: string): value is M9ModMode {
  return value === 'content' || value === 'scenario' || value === 'total-conversion';
}

function parseVersion(value: string): ParsedVersion | null {
  if (!M9_MOD_VERSION_PATTERN.test(value)) return null;
  const parts = value.split('.');
  if (parts.length !== 3) return null;
  const numbers = parts.map((part) => Number.parseInt(part, 10));
  if (numbers.some((part) => !Number.isInteger(part) || part < 0 || part > MAX_VERSION_COMPONENT)) {
    return null;
  }
  return [numbers[0]!, numbers[1]!, numbers[2]!];
}

function parseVersionRange(value: string): ParsedVersionRange | null {
  if (!M9_MOD_ENGINE_RANGE_PATTERN.test(value)) return null;
  const separator = value.indexOf(' <');
  if (separator === -1) return null;
  const lo = parseVersion(value.slice(2, separator));
  const hi = parseVersion(value.slice(separator + 2));
  if (lo === null || hi === null) return null;
  return { lo, hi };
}

function compareVersions(left: ParsedVersion, right: ParsedVersion): number {
  for (let index = 0; index < 3; index += 1) {
    if (left[index]! !== right[index]!) return left[index]! < right[index]! ? -1 : 1;
  }
  return 0;
}

function versionInRange(version: ParsedVersion, range: ParsedVersionRange): boolean {
  return compareVersions(version, range.lo) >= 0 && compareVersions(version, range.hi) < 0;
}

function buildInstalledMap(installed: readonly M9InstalledMod[]): Map<string, M9InstalledMod> {
  if (installed.length > M9_MAX_MODS_INSTALLED) {
    fail(
      'MOD_LIMIT',
      `installed mod count ${installed.length} exceeds ${M9_MAX_MODS_INSTALLED}`,
      'installed',
    );
  }
  const byId = new Map<string, M9InstalledMod>();
  for (let index = 0; index < installed.length; index += 1) {
    const mod = installed[index]!;
    const path = `installed[${index}]`;
    const id = mod.manifest.id;
    if (typeof id !== 'string' || !M9_MOD_ID_PATTERN.test(id)) {
      fail('MOD_ID_INVALID', `invalid installed mod id ${String(id)}`, `${path}.manifest.id`);
    }
    if (isFrozenNamespace(id)) {
      fail(
        'MOD_DEFINITION_CONFLICT',
        `installed mod id ${id} collides with a frozen namespace`,
        `${path}.manifest.id`,
      );
    }
    if (byId.has(id)) {
      fail('MOD_DEFINITION_CONFLICT', `duplicate installed mod id ${id}`, `${path}.manifest.id`);
    }
    if (parseVersion(mod.manifest.version) === null) {
      fail(
        'MOD_VERSION_INVALID',
        `installed mod ${id} has invalid version ${String(mod.manifest.version)}`,
        `${path}.manifest.version`,
      );
    }
    byId.set(id, mod);
  }
  return byId;
}

function normalizeRoots(
  rootIds: readonly string[],
  installedById: ReadonlyMap<string, M9InstalledMod>,
): string[] {
  const unique = new Set<string>();
  for (let index = 0; index < rootIds.length; index += 1) {
    const id = rootIds[index]!;
    if (typeof id !== 'string' || !M9_MOD_ID_PATTERN.test(id)) {
      fail('MOD_ID_INVALID', `invalid root mod id ${String(id)}`, `rootIds[${index}]`);
    }
    unique.add(id);
  }
  const roots = [...unique].sort(compareStableIds);
  for (const id of roots) {
    if (!installedById.has(id)) {
      fail('MOD_DEPENDENCY_MISSING', `root mod ${id} is not installed`, 'rootIds');
    }
  }
  return roots;
}

function resolveCore(
  installed: readonly M9InstalledMod[],
  rootIds: readonly string[],
): ResolvedCore {
  const modById = buildInstalledMap(installed);
  const roots = normalizeRoots(rootIds, modById);

  const closure = new Set<string>(roots);
  const pending = [...roots];
  const dependenciesByMod = new Map<string, Set<string>>();
  while (pending.length > 0) {
    pending.sort(compareStableIds);
    const id = pending.shift()!;
    const mod = modById.get(id)!;
    const dependencies = new Set<string>();
    for (let index = 0; index < mod.manifest.dependencies.length; index += 1) {
      const dependency = mod.manifest.dependencies[index]!;
      const path = `installed[${id}].manifest.dependencies[${index}]`;
      if (typeof dependency.id !== 'string' || !M9_MOD_ID_PATTERN.test(dependency.id)) {
        fail(
          'MOD_ID_INVALID',
          `mod ${id} has invalid dependency id ${String(dependency.id)}`,
          `${path}.id`,
        );
      }
      const dependencyMod = modById.get(dependency.id);
      if (dependencyMod === undefined) {
        fail(
          'MOD_DEPENDENCY_MISSING',
          `mod ${id} depends on missing mod ${dependency.id}`,
          path,
        );
      }
      const range = parseVersionRange(dependency.versionRange);
      if (range === null) {
        fail(
          'MOD_RANGE_INVALID',
          `mod ${id} has invalid dependency range ${String(dependency.versionRange)}`,
          `${path}.versionRange`,
        );
      }
      const dependencyVersion = parseVersion(dependencyMod.manifest.version);
      if (dependencyVersion === null || !versionInRange(dependencyVersion, range)) {
        fail(
          'MOD_DEPENDENCY_VERSION',
          `mod ${id} requires ${dependency.id} ${dependency.versionRange}, installed ${dependencyMod.manifest.version}`,
          `${path}.versionRange`,
        );
      }
      dependencies.add(dependency.id);
      if (!closure.has(dependency.id)) {
        closure.add(dependency.id);
        pending.push(dependency.id);
      }
    }
    dependenciesByMod.set(id, dependencies);
  }

  const closureIds = [...closure].sort(compareStableIds);
  const dependentsByMod = new Map<string, Set<string>>();
  for (const id of closureIds) {
    for (const dependencyId of dependenciesByMod.get(id)!) {
      let dependents = dependentsByMod.get(dependencyId);
      if (dependents === undefined) {
        dependents = new Set<string>();
        dependentsByMod.set(dependencyId, dependents);
      }
      dependents.add(id);
    }
  }

  const remaining = new Set<string>(closureIds);
  const inDegree = new Map<string, number>();
  for (const id of closureIds) inDegree.set(id, dependenciesByMod.get(id)!.size);
  const order: string[] = [];
  while (remaining.size > 0) {
    const ready = [...remaining]
      .filter((id) => inDegree.get(id) === 0)
      .sort(compareStableIds);
    if (ready.length === 0) break;
    const next = ready[0]!;
    order.push(next);
    remaining.delete(next);
    for (const dependent of dependentsByMod.get(next) ?? []) {
      if (!remaining.has(dependent)) continue;
      inDegree.set(dependent, inDegree.get(dependent)! - 1);
    }
  }
  if (remaining.size > 0) {
    fail(
      'MOD_DEPENDENCY_CYCLE',
      `dependency cycle among mods: ${[...remaining].sort(compareStableIds).join(', ')}`,
      'installed',
    );
  }

  // Longest dependency path from any root: propagate depth from roots to
  // dependencies in reverse topological order.
  const depth = new Map<string, number>();
  for (const root of roots) depth.set(root, 0);
  for (let index = order.length - 1; index >= 0; index -= 1) {
    const id = order[index]!;
    const current = depth.get(id);
    if (current === undefined) continue;
    for (const dependencyId of dependenciesByMod.get(id)!) {
      depth.set(dependencyId, Math.max(depth.get(dependencyId) ?? 0, current + 1));
    }
  }
  let maxDepth = 0;
  for (const value of depth.values()) maxDepth = Math.max(maxDepth, value);
  if (maxDepth > M9_MAX_DEPENDENCY_DEPTH) {
    fail(
      'MOD_DEPENDENCY_DEPTH',
      `dependency depth ${maxDepth} exceeds ${M9_MAX_DEPENDENCY_DEPTH}`,
      'installed',
    );
  }

  if (closureIds.length > M9_MAX_MODS_PER_WORLD) {
    fail(
      'MOD_DEPENDENCY_CLOSURE',
      `mod closure ${closureIds.length} exceeds ${M9_MAX_MODS_PER_WORLD}`,
      'installed',
    );
  }

  for (const id of closureIds) {
    const mod = modById.get(id)!;
    for (let index = 0; index < mod.manifest.conflicts.length; index += 1) {
      const conflictId = mod.manifest.conflicts[index]!;
      if (closure.has(conflictId)) {
        fail(
          'MOD_CONFLICT',
          `mod ${id} conflicts with active mod ${conflictId}`,
          `installed[${id}].manifest.conflicts[${index}]`,
        );
      }
    }
  }

  const defsByMod = new Map<string, Map<string, ContentDefinition>>();
  const allDefs = new Map<string, ContentDefinition>();
  for (const id of order) {
    const mod = modById.get(id)!;
    const ownDefs = new Map<string, ContentDefinition>();
    for (const pack of mod.content.packs) {
      for (const definition of pack.definitions) {
        if (allDefs.has(definition.id)) {
          fail(
            'MOD_DEFINITION_CONFLICT',
            `duplicate definition id ${definition.id}`,
            `installed[${id}].content`,
          );
        }
        allDefs.set(definition.id, definition);
        ownDefs.set(definition.id, definition);
      }
    }
    defsByMod.set(id, ownDefs);
  }

  const candidates: OverrideCandidate[] = [];
  const declaredTargets = new Set<string>();
  for (const id of order) {
    const mod = modById.get(id)!;
    const ownDefs = defsByMod.get(id)!;
    for (let index = 0; index < mod.manifest.overrides.length; index += 1) {
      const entry = mod.manifest.overrides[index]!;
      const path = `installed[${id}].manifest.overrides[${index}]`;
      if (declaredTargets.has(entry.target)) {
        fail(
          'MOD_OVERRIDE_CONFLICT',
          `override target ${entry.target} is declared more than once`,
          `${path}.target`,
        );
      }
      declaredTargets.add(entry.target);
      if (!M9_DEFINITION_ID_PATTERN.test(entry.target)) {
        fail(
          'MOD_OVERRIDE_FORBIDDEN',
          `override target ${entry.target} is not a namespaced extension id`,
          `${path}.target`,
        );
      }
      const targetNamespace = namespaceOf(entry.target);
      if (isFrozenNamespace(targetNamespace)) {
        fail(
          'MOD_OVERRIDE_FORBIDDEN',
          `override target ${entry.target} is in frozen namespace ${targetNamespace}`,
          `${path}.target`,
        );
      }
      if (targetNamespace === id) {
        fail(
          'MOD_OVERRIDE_FORBIDDEN',
          `mod ${id} cannot override its own definition ${entry.target}`,
          `${path}.target`,
        );
      }
      const withDef = ownDefs.get(entry.with);
      if (withDef === undefined) {
        fail(
          'MOD_MANIFEST_INVALID',
          `override with ${entry.with} is not defined in mod ${id}`,
          `${path}.with`,
        );
      }
      candidates.push({ modId: id, target: entry.target, withId: entry.with, path, withDef });
    }
  }

  const resolvedOverrides: OverrideCandidate[] = [];
  for (const candidate of candidates) {
    const targetDef = allDefs.get(candidate.target);
    if (targetDef === undefined) {
      fail(
        'MOD_OVERRIDE_TARGET_MISSING',
        `override target ${candidate.target} is not in the dependency closure`,
        `${candidate.path}.target`,
      );
    }
    if (!(M9_MOD_DEFINITION_KINDS as readonly string[]).includes(targetDef.kind)) {
      fail(
        'MOD_OVERRIDE_FORBIDDEN',
        `override target ${candidate.target} kind ${targetDef.kind} is not an extension kind`,
        `${candidate.path}.target`,
      );
    }
    if (candidate.withDef.kind !== targetDef.kind) {
      fail(
        'MOD_MANIFEST_INVALID',
        `override with ${candidate.withId} kind ${candidate.withDef.kind} does not match target kind ${targetDef.kind}`,
        `${candidate.path}.with`,
      );
    }
    resolvedOverrides.push(candidate);
  }
  resolvedOverrides.sort((left, right) => compareStableIds(left.target, right.target));
  const overrideByTarget = new Map(
    resolvedOverrides.map((override) => [override.target, override] as const),
  );

  const packs: ContentPack[] = [];
  for (const id of order) {
    const mod = modById.get(id)!;
    for (const pack of mod.content.packs) {
      const definitions = pack.definitions.map((definition) => {
        const override = overrideByTarget.get(definition.id);
        if (override === undefined) return definition;
        return {
          id: definition.id,
          kind: override.withDef.kind,
          version: override.withDef.version,
          data: override.withDef.data,
        };
      });
      packs.push({ id: pack.id, version: pack.version, definitions });
    }
  }

  return {
    rootIds: roots,
    closureIds,
    order,
    overrides: resolvedOverrides,
    packs,
    modById,
  };
}

/**
 * Resolves the dependency closure, deterministic topological order, symmetric
 * conflicts and override application for the given installed mods and roots.
 */
export function resolveM9ModSet(
  installed: readonly M9InstalledMod[],
  rootIds: readonly string[],
): M9ResolvedModSet {
  const core = resolveCore(installed, rootIds);
  return {
    rootIds: core.rootIds,
    closureIds: core.closureIds,
    order: core.order,
    overrides: core.overrides.map(({ target, withId, modId }) => ({
      target,
      with: withId,
      modId,
    })),
    packs: core.packs,
  };
}

function validateClosureForBuild(core: ResolvedCore, baseRegistry: ContentRegistry): void {
  const seenDefinitions = new Set<string>();
  for (const modId of core.order) {
    const mod = core.modById.get(modId)!;
    const manifest = mod.manifest;
    const manifestPath = `installed[${modId}].manifest`;
    if (!isModMode(manifest.mode)) {
      fail(
        'MOD_MANIFEST_INVALID',
        `mod ${modId} has unsupported mode ${String(manifest.mode)}`,
        `${manifestPath}.mode`,
      );
    }
    if (manifest.contentPackIds.length !== 1 || manifest.contentPackIds[0] !== modId) {
      fail(
        'MOD_PACK_ID_MISMATCH',
        `mod ${modId} contentPackIds must equal [${modId}]`,
        `${manifestPath}.contentPackIds`,
      );
    }
    if (mod.content.packs.length === 0) {
      fail(
        'MOD_MANIFEST_INVALID',
        `mod ${modId} must provide at least one content pack`,
        `installed[${modId}].content.packs`,
      );
    }
    let scenarioCount = 0;
    for (let packIndex = 0; packIndex < mod.content.packs.length; packIndex += 1) {
      const pack = mod.content.packs[packIndex]!;
      const packPath = `installed[${modId}].content.packs[${packIndex}]`;
      if (pack.id !== modId) {
        fail(
          'MOD_PACK_ID_MISMATCH',
          `content pack id ${pack.id} must equal manifest id ${modId}`,
          `${packPath}.id`,
        );
      }
      if (parseVersion(pack.version) === null) {
        fail(
          'MOD_VERSION_INVALID',
          `content pack ${pack.id} has invalid version ${String(pack.version)}`,
          `${packPath}.version`,
        );
      }
      if (pack.version !== manifest.version) {
        fail(
          'MOD_MANIFEST_INVALID',
          `content pack ${pack.id} version ${pack.version} must equal manifest version ${manifest.version}`,
          `${packPath}.version`,
        );
      }
      for (let definitionIndex = 0; definitionIndex < pack.definitions.length; definitionIndex += 1) {
        const definition = pack.definitions[definitionIndex]!;
        const definitionPath = `${packPath}.definitions[${definitionIndex}]`;
        if (!M9_DEFINITION_ID_PATTERN.test(definition.id)) {
          fail(
            'MOD_ID_INVALID',
            `invalid definition id ${String(definition.id)}`,
            `${definitionPath}.id`,
          );
        }
        if (namespaceOf(definition.id) !== modId) {
          fail(
            'MOD_DEFINITION_CONFLICT',
            `definition ${definition.id} is outside the ${modId} namespace`,
            `${definitionPath}.id`,
          );
        }
        if (!(M9_MOD_DEFINITION_KINDS as readonly string[]).includes(definition.kind)) {
          fail(
            'MOD_DEFINITION_KIND_UNKNOWN',
            `definition ${definition.id} has unknown kind ${definition.kind}`,
            `${definitionPath}.kind`,
          );
        }
        if (seenDefinitions.has(definition.id) || baseRegistry.get(definition.id) !== undefined) {
          fail(
            'MOD_DEFINITION_CONFLICT',
            `definition ${definition.id} conflicts with existing content`,
            `${definitionPath}.id`,
          );
        }
        seenDefinitions.add(definition.id);
        if (definition.kind === 'm9_scenario') {
          scenarioCount += 1;
          const parsed = m9ScenarioDefinitionSchema.safeParse(definition.data);
          if (!parsed.success) {
            fail(
              'MOD_SCENARIO_INVALID',
              `scenario ${definition.id} data is invalid`,
              `${definitionPath}.data`,
            );
          }
          const expectedRules = manifest.mode === 'total-conversion' ? 'exclude' : 'include';
          if (parsed.data.baseRules !== expectedRules) {
            fail(
              'MOD_SCENARIO_INVALID',
              `scenario ${definition.id} baseRules must be ${expectedRules} for mode ${manifest.mode}`,
              `${definitionPath}.data.baseRules`,
            );
          }
          if (!parsed.data.modIds.includes(modId)) {
            fail(
              'MOD_SCENARIO_INVALID',
              `scenario ${definition.id} modIds must include ${modId}`,
              `${definitionPath}.data.modIds`,
            );
          }
        }
      }
    }
    if (manifest.mode === 'total-conversion' && scenarioCount === 0) {
      fail(
        'MOD_MANIFEST_INVALID',
        `total-conversion mod ${modId} requires at least one m9_scenario`,
        `installed[${modId}].content`,
      );
    }
  }
}

/**
 * Builds the pinned content registry from a base registry plus the mod closure.
 * The returned registry registers its manifest hash in `registry.ts` so
 * `findContentRegistry(manifestHash)` resolves it during load/import.
 */
export function buildM9ContentRegistry(
  baseRegistry: ContentRegistry,
  installed: readonly M9InstalledMod[],
  closureIds: readonly string[],
): M9BuiltContentRegistry {
  const core = resolveCore(installed, closureIds);
  validateClosureForBuild(core, baseRegistry);
  const registry = baseRegistry.withPacks(...core.packs);
  const manifest = registry.manifest();
  return {
    registry,
    manifest,
    manifestHash: manifest.hash,
    order: core.order,
  };
}

interface FoundScenario {
  readonly definition: ContentDefinition;
  readonly ownerModId: string;
}

function findModScenarioDefinition(
  installed: readonly M9InstalledMod[],
  scenarioId: string,
): FoundScenario | undefined {
  const matches: FoundScenario[] = [];
  const sorted = [...installed].sort((left, right) =>
    compareStableIds(left.manifest.id, right.manifest.id));
  for (const mod of sorted) {
    for (const pack of mod.content.packs) {
      for (const definition of pack.definitions) {
        if (definition.id === scenarioId) {
          matches.push({ definition, ownerModId: mod.manifest.id });
        }
      }
    }
  }
  if (matches.length > 1) {
    fail('MOD_DEFINITION_CONFLICT', `scenario ${scenarioId} is defined more than once`, 'installed');
  }
  return matches[0];
}

/**
 * Resolves a scenario definition (mod scenario or standard base scenario) and
 * validates that its `modIds` equal the sorted dependency closure and include
 * the owning mod id (design §6.3, §7.2).
 */
export function resolveM9Scenario(
  installed: readonly M9InstalledMod[],
  scenarioId: string,
  baseRegistry: ContentRegistry = createM9ContentRegistry(),
): M9ResolvedScenario {
  const found = findModScenarioDefinition(installed, scenarioId);
  if (found !== undefined) {
    if (namespaceOf(found.definition.id) !== found.ownerModId) {
      fail(
        'MOD_SCENARIO_INVALID',
        `scenario ${scenarioId} is outside the ${found.ownerModId} pack namespace`,
        'installed',
      );
    }
    if (found.definition.kind !== 'm9_scenario') {
      fail(
        'MOD_SCENARIO_INVALID',
        `definition ${scenarioId} is not an m9_scenario`,
        `installed[${found.ownerModId}].content`,
      );
    }
    const parsed = m9ScenarioDefinitionSchema.safeParse(found.definition.data);
    if (!parsed.success) {
      fail(
        'MOD_SCENARIO_INVALID',
        `scenario ${scenarioId} data is invalid`,
        `installed[${found.ownerModId}].content`,
      );
    }
    const owner = installed.find((mod) => mod.manifest.id === found.ownerModId)!;
    const expectedRules = owner.manifest.mode === 'total-conversion' ? 'exclude' : 'include';
    if (parsed.data.baseRules !== expectedRules) {
      fail(
        'MOD_SCENARIO_INVALID',
        `scenario ${scenarioId} baseRules must be ${expectedRules} for mode ${owner.manifest.mode}`,
        `installed[${found.ownerModId}].content`,
      );
    }
    if (!parsed.data.modIds.includes(found.ownerModId)) {
      fail(
        'MOD_SCENARIO_INVALID',
        `scenario ${scenarioId} modIds must include owning mod ${found.ownerModId}`,
        `installed[${found.ownerModId}].content`,
      );
    }
    const resolved = resolveM9ModSet(installed, parsed.data.modIds);
    const closureMatches = resolved.closureIds.length === parsed.data.modIds.length
      && resolved.closureIds.every((id, index) => id === parsed.data.modIds[index]);
    if (!closureMatches) {
      fail(
        'MOD_SCENARIO_INVALID',
        `scenario ${scenarioId} modIds must equal the sorted dependency closure`,
        `installed[${found.ownerModId}].content`,
      );
    }
    return {
      scenarioId,
      ownerModId: found.ownerModId,
      definition: found.definition,
      scenario: parsed.data,
      modIds: [...parsed.data.modIds],
      closureIds: resolved.closureIds,
      order: resolved.order,
      resolved,
    };
  }

  const baseDefinition = baseRegistry.get(scenarioId);
  if (baseDefinition === undefined || baseDefinition.kind !== 'm9_scenario') {
    fail(
      'MOD_SCENARIO_INVALID',
      `scenario ${scenarioId} is not defined in the installed mods or base content`,
      'scenarioId',
    );
  }
  if (scenarioId !== M9_STANDARD_SCENARIO_ID) {
    fail(
      'MOD_SCENARIO_INVALID',
      `unexpected base scenario ${scenarioId}; only ${M9_STANDARD_SCENARIO_ID} is supported`,
      'scenarioId',
    );
  }
  const parsed = m9ScenarioDefinitionSchema.safeParse(baseDefinition.data);
  if (!parsed.success) {
    fail(
      'MOD_SCENARIO_INVALID',
      `standard scenario ${scenarioId} data is invalid`,
      'scenarioId',
    );
  }
  if (parsed.data.modIds.length !== 0 || parsed.data.baseRules !== 'include') {
    fail(
      'MOD_SCENARIO_INVALID',
      `standard scenario ${scenarioId} must have no mods and baseRules include`,
      'scenarioId',
    );
  }
  const resolved = resolveM9ModSet(installed, []);
  return {
    scenarioId,
    ownerModId: null,
    definition: baseDefinition,
    scenario: parsed.data,
    modIds: [],
    closureIds: [],
    order: [],
    resolved,
  };
}
