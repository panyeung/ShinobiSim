import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { INTENT_CAPABILITY_TABLE, type IntentEngine, type IntentKind } from '../../src/ui/intents';
import type { ManageOp } from '../../src/ui/model';
import { ROUTES } from '../../src/ui/routes';
import { M11_ROUTE_HASHES } from '../../tools/m11-smoke/route-hashes';
import * as ledger from '../../tools/m11-smoke/action-ledger';
import * as scenarios from '../../tools/m11-smoke/scenarios';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const fileCache = new Map<string, string>();
function readRepoFile(relativePath: string): string | null {
  const cached = fileCache.get(relativePath);
  if (cached !== undefined) return cached;
  const full = path.join(ROOT, relativePath);
  if (!existsSync(full)) return null;
  const text = readFileSync(full, 'utf8');
  fileCache.set(relativePath, text);
  return text;
}

/** Real `it('<name>', ...)` case names declared inside a test file (never a substring guess). */
function testCaseNames(file: string): readonly string[] {
  const source = readRepoFile(file);
  if (source === null) return [];
  const names: string[] = [];
  const pattern = /\bit\(\s*'((?:[^'\\]|\\.)*)'/gu;
  for (const match of source.matchAll(pattern)) {
    names.push((match[1] ?? '').replace(/\\'/gu, "'").replace(/\\\\/gu, '\\'));
  }
  return names;
}

/** Source text of the UI page that owns a route (`src/ui/pages/<route>.tsx`). */
function pageSource(route: string): string | null {
  if (!/^[a-z][a-z0-9-]*$/u.test(route)) return null;
  return readRepoFile(`src/ui/pages/${route}.tsx`);
}

function controlDeclaredByPage(route: string, control: string): boolean {
  const source = pageSource(route);
  if (source === null) return false;
  return source.includes(`'${control}'`) || source.includes(`"${control}"`);
}

type AssertExact<Actual, Expected> = [Actual] extends [Expected]
  ? [Expected] extends [Actual] ? true : never
  : never;

type ManageOpKind = ManageOp['kind'];

type LedgerIntentKinds = (typeof ledger.M11_ACTION_LEDGER.intents)[number]['kind'];
type LedgerManageOpKinds = (typeof ledger.M11_ACTION_LEDGER.manageOps)[number]['kind'];
type LedgerBehaviorKinds = (typeof ledger.M11_ACTION_LEDGER.sessionBehaviors)[number]['behavior'];
type DeclaredBehaviorKinds = (typeof ledger.M11_SESSION_BEHAVIOR_KINDS)[number];

// Compile-time bidirectional set equality: the ledger kind union must equal the
// frozen C1 IntentKind union and the model ManageOp union. Dropping or adding a
// kind on only one side makes the assertion `never` and fails `tsc --noEmit`.
const intentKindExact: AssertExact<IntentKind, LedgerIntentKinds> = true;
const manageOpKindExact: AssertExact<ManageOpKind, LedgerManageOpKinds> = true;
const behaviorKindExact: AssertExact<DeclaredBehaviorKinds, LedgerBehaviorKinds> = true;

const validationOptions = {
  unitFileExists: (file: string): boolean => existsSync(path.join(ROOT, file)),
  unitCaseExists: (file: string, caseName: string): boolean => testCaseNames(file).includes(caseName),
  controlExists: (route: string, control: string): boolean => controlDeclaredByPage(route, control),
  requirePresent: true,
};

const REQUIRED_MANAGE_OPS: readonly ManageOpKind[] = [
  'snapshot.create',
  'snapshot.delete',
  'snapshot.restore',
  'branch.create',
  'branch.rename',
  'branch.delete',
  'branch.open',
  'mod.install',
  'mod.enable',
  'mod.disable',
  'mod.remove',
  'mod.export',
];

const REQUIRED_SESSION_BEHAVIORS: readonly string[] = [
  'world.create',
  'advance.run',
  'advance.cancel',
  'world.save',
  'world.open',
  'world.export',
  'world.import',
  'catalog.remove',
  'mod.validate',
];

function allEntries(): readonly {
  readonly kind: string;
  readonly route: string;
  readonly control: string;
  readonly browserCase: ledger.LedgerBrowserCaseRef;
  readonly unitCase: ledger.LedgerUnitCaseRef;
}[] {
  const { intents, manageOps, sessionBehaviors } = ledger.M11_ACTION_LEDGER;
  return [
    ...intents.map((entry) => ({ kind: entry.kind, route: entry.route, control: entry.control, browserCase: entry.browserCase, unitCase: entry.unitCase })),
    ...manageOps.map((entry) => ({ kind: entry.kind, route: entry.route, control: entry.control, browserCase: entry.browserCase, unitCase: entry.unitCase })),
    ...sessionBehaviors.map((entry) => ({ kind: entry.behavior, route: entry.route, control: entry.control, browserCase: entry.browserCase, unitCase: entry.unitCase })),
  ];
}

describe('M11 action ledger (D60; A18)', () => {
  it('declares exactly 30 engine intents (27 ordinary + 3 developer) and 12 manage ops without mixing them', () => {
    const { intents, manageOps, sessionBehaviors } = ledger.M11_ACTION_LEDGER;
    expect(ledger.M11_ENGINE_ACTION_COUNT).toBe(30);
    expect(ledger.M11_MANAGE_OP_COUNT).toBe(12);
    expect(intents).toHaveLength(30);
    expect(intents.filter((entry) => !entry.developer)).toHaveLength(27);
    expect(intents.filter((entry) => entry.developer)).toHaveLength(3);
    expect(manageOps).toHaveLength(12);
    expect(sessionBehaviors.length).toBe(REQUIRED_SESSION_BEHAVIORS.length);
    expect(ledger.validateActionLedger(ledger.M11_ACTION_LEDGER, validationOptions)).toEqual([]);
  });

  it('matches the C1 capability table and the model ManageOp union as exact sets (no missing, duplicate or orphan entries)', () => {
    expect([intentKindExact, manageOpKindExact, behaviorKindExact]).toEqual([true, true, true]);
    const { intents, manageOps } = ledger.M11_ACTION_LEDGER;

    const intentKinds = intents.map((entry) => entry.kind);
    expect(new Set(intentKinds).size).toBe(intentKinds.length);
    expect(new Set(intentKinds)).toEqual(new Set(INTENT_CAPABILITY_TABLE.map((entry) => entry.kind)));

    const tableByKind = new Map(INTENT_CAPABILITY_TABLE.map((entry) => [entry.kind, entry]));
    for (const entry of intents) {
      const tableEntry = tableByKind.get(entry.kind);
      expect(tableEntry, `intent ${entry.kind} must exist in the C1 capability table`).toBeDefined();
      expect([...entry.engines].sort()).toEqual([...tableEntry!.engines].sort());
      expect(entry.developer).toBe(tableEntry!.developer);
      expect(entry.profiles).toEqual([
        ...new Set(entry.engines.map((engine: IntentEngine) => ledger.ENGINE_TO_PROFILE[engine])),
      ]);
    }

    const manageKinds = manageOps.map((entry) => entry.kind);
    expect(new Set(manageKinds).size).toBe(manageKinds.length);
    expect([...manageKinds].sort()).toEqual([...REQUIRED_MANAGE_OPS].sort());
    for (const entry of manageOps) {
      expect(entry.profiles).toEqual(['standard-legacy']);
    }

    // A manage op is not an intent and is never counted in the 30 engine actions.
    const intentSet = new Set<string>(intentKinds);
    for (const kind of REQUIRED_MANAGE_OPS) {
      expect(intentSet.has(kind)).toBe(false);
    }
    expect(ledger.M11_ENGINE_ACTION_COUNT).toBe(intents.length);
    expect(ledger.M11_MANAGE_OP_COUNT).toBe(manageOps.length);
  });

  it('lists extra session behaviours separately without inflating engine action counts', () => {
    const { sessionBehaviors, intents, manageOps } = ledger.M11_ACTION_LEDGER;
    expect(sessionBehaviors.map((entry) => entry.behavior).sort()).toEqual([...REQUIRED_SESSION_BEHAVIORS].sort());
    const engineAndManageKinds = new Set<string>([
      ...intents.map((entry) => entry.kind),
      ...manageOps.map((entry) => entry.kind),
    ]);
    for (const entry of sessionBehaviors) {
      expect(engineAndManageKinds.has(entry.behavior)).toBe(false);
      expect(entry.profiles.length).toBeGreaterThan(0);
      expect(entry.profiles.every((profile) => ledger.M11_PROFILES.includes(profile))).toBe(true);
    }
    // Session behaviours are declared beside the engine actions, never inside them.
    expect(ledger.M11_ENGINE_ACTION_COUNT).not.toBe(intents.length + sessionBehaviors.length);
    expect(ledger.M11_ENGINE_ACTION_COUNT + manageOps.length + sessionBehaviors.length).toBeGreaterThan(30);
  });

  it('maps every entry to profile, route, stable unique control, unitCase and browserCase with valid references', () => {
    const entries = allEntries();
    const controls = entries.map((entry) => entry.control);
    expect(new Set(controls).size).toBe(controls.length);
    for (const entry of entries) {
      expect(entry.control).toMatch(/^[a-z][a-z0-9]*(\.[a-z0-9-]+)+$/u);
      expect(entry.unitCase.file).toMatch(/^tests\/ui\/[a-z][a-z0-9-]*\.test\.ts$/u);
      expect(entry.unitCase.caseName.trim().length).toBeGreaterThan(0);
      expect(['planned', 'present']).toContain(entry.unitCase.status);
      expect(['planned', 'present']).toContain(entry.browserCase.status);
      expect(scenarios.M11_ALLOWED_SCENARIO_IDS).toContain(entry.browserCase.scenario);
    }

    // Every ledger route is a registered C1 route and the tool's hash map matches routes.ts exactly.
    const routeSpecs = new Map(ROUTES.map((spec) => [spec.id, spec]));
    for (const [routeId, hash] of Object.entries(M11_ROUTE_HASHES)) {
      expect(routeSpecs.get(routeId as typeof ROUTES[number]['id']), `route ${routeId}`).toBeDefined();
      expect(hash).toBe(routeSpecs.get(routeId as typeof ROUTES[number]['id'])!.hash);
    }
    expect(Object.keys(M11_ROUTE_HASHES).sort()).toEqual(ROUTES.map((spec) => spec.id).sort());
    for (const entry of [
      ...ledger.M11_ACTION_LEDGER.intents,
      ...ledger.M11_ACTION_LEDGER.manageOps,
      ...ledger.M11_ACTION_LEDGER.sessionBehaviors,
    ]) {
      expect(Object.hasOwn(M11_ROUTE_HASHES, entry.route), `route ${entry.route}`).toBe(true);
    }
  });

  it('final ledger: every unit case, control locator and route reference really exists (no dangling, no planned)', () => {
    const entries = allEntries();
    const referencedScenarios = new Set<string>();
    for (const entry of entries) {
      expect(entry.unitCase.status, `${entry.kind} unitCase must be present in the final ledger`).toBe('present');
      expect(entry.browserCase.status, `${entry.kind} browserCase must be present in the final ledger`).toBe('present');
      expect(
        testCaseNames(entry.unitCase.file),
        `${entry.kind} unitCase "${entry.unitCase.caseName}" must exist in ${entry.unitCase.file}`,
      ).toContain(entry.unitCase.caseName);
      expect(
        controlDeclaredByPage(entry.route, entry.control),
        `${entry.kind} control ${entry.control} must be declared by the ${entry.route} page`,
      ).toBe(true);
      const spec = scenarios.m11ScenarioById(entry.browserCase.scenario);
      expect(spec.driverStatus, `browserCase ${spec.id} must have an implemented driver`).toBe('implemented');
      referencedScenarios.add(spec.id);
    }
    expect(referencedScenarios.size).toBeGreaterThan(0);
    // The validation helper reports zero errors only when every reference resolves for real.
    expect(ledger.validateActionLedger(ledger.M11_ACTION_LEDGER, validationOptions)).toEqual([]);
    // No entry may still claim a planned unit or browser case.
    const { intents, manageOps, sessionBehaviors } = ledger.M11_ACTION_LEDGER;
    for (const entry of [...intents, ...manageOps, ...sessionBehaviors]) {
      expect(entry.unitCase.status).toBe('present');
      expect(entry.browserCase.status).toBe('present');
    }
  });

  it('controlFor maps every engine intent, manage op and session behaviour to its declared control', () => {
    const { intents, manageOps, sessionBehaviors } = ledger.M11_ACTION_LEDGER;
    for (const entry of intents) expect(ledger.controlFor(entry.kind)).toBe(entry.control);
    for (const entry of manageOps) expect(ledger.controlFor(entry.kind)).toBe(entry.control);
    for (const entry of sessionBehaviors) expect(ledger.controlFor(entry.behavior)).toBe(entry.control);
    expect(() => ledger.controlFor('not_a_declared_control' as IntentKind)).toThrow(/unknown ledger kind/u);
  });

  it('fast-check: dropping any intent entry fails validation', () => {
    const base = ledger.M11_ACTION_LEDGER;
    fc.assert(
      fc.property(fc.integer({ min: 0, max: base.intents.length - 1 }), (index) => {
        const mutated = { ...base, intents: base.intents.filter((_, position) => position !== index) };
        const errors = ledger.validateActionLedger(mutated, validationOptions);
        expect(errors.some((error) => error.includes('missing intent ledger entry'))).toBe(true);
      }),
      { numRuns: 40 },
    );
  });

  it('fast-check: duplicating any intent entry fails validation', () => {
    const base = ledger.M11_ACTION_LEDGER;
    fc.assert(
      fc.property(fc.integer({ min: 0, max: base.intents.length - 1 }), (index) => {
        const mutated = { ...base, intents: [...base.intents, base.intents[index]!] };
        const errors = ledger.validateActionLedger(mutated, validationOptions);
        expect(errors.some((error) => error.includes('duplicate intent ledger entry'))).toBe(true);
      }),
      { numRuns: 40 },
    );
  });

  it('fast-check: adding an orphan intent kind fails validation', () => {
    const base = ledger.M11_ACTION_LEDGER;
    const known = new Set<string>([
      ...INTENT_CAPABILITY_TABLE.map((entry) => entry.kind),
      ...REQUIRED_MANAGE_OPS,
      ...REQUIRED_SESSION_BEHAVIORS,
    ]);
    const orphanArb = fc.stringMatching(/^[a-z][a-z0-9_]{2,20}$/u).filter((value) => !known.has(value));
    fc.assert(
      fc.property(orphanArb, (kind) => {
        const extra = { ...base.intents[0]!, kind: kind as IntentKind };
        const mutated = { ...base, intents: [...base.intents, extra] };
        const errors = ledger.validateActionLedger(mutated, validationOptions);
        expect(errors.some((error) => error.includes('orphan intent ledger entry'))).toBe(true);
      }),
      { numRuns: 40 },
    );
  });

  it('fast-check: mixing a manage op kind into the 30 intents is rejected', () => {
    const base = ledger.M11_ACTION_LEDGER;
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: REQUIRED_MANAGE_OPS.length - 1 }),
        fc.integer({ min: 0, max: base.intents.length - 1 }),
        (manageIndex, intentIndex) => {
          const injected = {
            ...base.intents[intentIndex]!,
            kind: REQUIRED_MANAGE_OPS[manageIndex] as unknown as IntentKind,
          };
          const mutated = {
            ...base,
            intents: base.intents.map((entry, position) => (position === intentIndex ? injected : entry)),
          };
          const errors = ledger.validateActionLedger(mutated, validationOptions);
          expect(errors.some((error) => error.includes('must not be counted as an intent'))).toBe(true);
        },
      ),
      { numRuns: 40 },
    );
  });

  it('fast-check: dropping or duplicating any manage op fails validation', () => {
    const base = ledger.M11_ACTION_LEDGER;
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: base.manageOps.length - 1 }),
        fc.boolean(),
        (index, duplicate) => {
          const manageOps = duplicate
            ? [...base.manageOps, base.manageOps[index]!]
            : base.manageOps.filter((_, position) => position !== index);
          const errors = ledger.validateActionLedger({ ...base, manageOps }, validationOptions);
          expect(
            errors.some((error) => error.includes(duplicate ? 'duplicate manage op ledger entry' : 'missing manage op ledger entry')),
          ).toBe(true);
        },
      ),
      { numRuns: 40 },
    );
  });

  it('fast-check: adding an orphan manage op kind fails validation', () => {
    const base = ledger.M11_ACTION_LEDGER;
    const known = new Set<string>([...REQUIRED_MANAGE_OPS, ...REQUIRED_SESSION_BEHAVIORS, ...INTENT_CAPABILITY_TABLE.map((e) => e.kind)]);
    const orphanArb = fc.stringMatching(/^[a-z][a-z0-9_]{2,20}$/u).filter((value) => !known.has(value));
    fc.assert(
      fc.property(orphanArb, (kind) => {
        const extra = { ...base.manageOps[0]!, kind: kind as ManageOpKind };
        const errors = ledger.validateActionLedger({ ...base, manageOps: [...base.manageOps, extra] }, validationOptions);
        expect(errors.some((error) => error.includes('orphan manage op ledger entry'))).toBe(true);
      }),
      { numRuns: 40 },
    );
  });

  it('fast-check: dropping or duplicating a session behaviour fails validation', () => {
    const base = ledger.M11_ACTION_LEDGER;
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: base.sessionBehaviors.length - 1 }),
        fc.boolean(),
        (index, duplicate) => {
          const sessionBehaviors = duplicate
            ? [...base.sessionBehaviors, base.sessionBehaviors[index]!]
            : base.sessionBehaviors.filter((_, position) => position !== index);
          const errors = ledger.validateActionLedger({ ...base, sessionBehaviors }, validationOptions);
          expect(
            errors.some((error) => error.includes(duplicate ? 'duplicate session behavior' : 'missing session behavior')),
          ).toBe(true);
        },
      ),
      { numRuns: 40 },
    );
  });

  it('fast-check: duplicating any control across intent, manage op or session entries fails validation', () => {
    const base = ledger.M11_ACTION_LEDGER;
    const taken = base.intents[0]!.control;
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: base.intents.length - 1 }),
        (index) => {
          const intents = base.intents.map((entry, position) =>
            position === index ? { ...entry, control: taken } : entry);
          const errors = ledger.validateActionLedger({ ...base, intents }, validationOptions);
          expect(errors.some((error) => error.includes(`duplicate control: ${taken}`))).toBe(true);
        },
      ),
      { numRuns: 40 },
    );
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: base.manageOps.length - 1 }),
        (index) => {
          const manageOps = base.manageOps.map((entry, position) =>
            position === index ? { ...entry, control: taken } : entry);
          const errors = ledger.validateActionLedger({ ...base, manageOps }, validationOptions);
          expect(errors.some((error) => error.includes(`duplicate control: ${taken}`))).toBe(true);
        },
      ),
      { numRuns: 40 },
    );
  });

  it('fast-check: a profile that disagrees with the C1 capability engines is rejected', () => {
    const base = ledger.M11_ACTION_LEDGER;
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: base.intents.length - 1 }),
        fc.constantFrom<ledger.M11Profile>('career-civilization', 'standard-legacy'),
        (index, profile) => {
          const entry = base.intents[index]!;
          if (entry.profiles.length === 1 && entry.profiles[0] === profile) return;
          const intents = base.intents.map((item, position) =>
            position === index ? { ...item, profiles: [profile] } : item);
          const errors = ledger.validateActionLedger({ ...base, intents }, validationOptions);
          expect(errors.some((error) => error.includes('profile mismatch'))).toBe(true);
        },
      ),
      { numRuns: 40 },
    );
  });

  it('fast-check: an unknown browser scenario and a planned browserCase status are both rejected', () => {
    const base = ledger.M11_ACTION_LEDGER;
    const known = new Set<string>(scenarios.M11_ALLOWED_SCENARIO_IDS);
    const unknownArb = fc.stringMatching(/^B(2[7-9]|[3-9][0-9])$/u).filter((value) => !known.has(value));
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: base.intents.length - 1 }),
        unknownArb,
        (index, scenarioId) => {
          const browserCase = { scenario: scenarioId as scenarios.M11ScenarioId, status: 'present' as const };
          const intents = base.intents.map((item, position) =>
            position === index ? { ...item, browserCase } : item);
          const errors = ledger.validateActionLedger({ ...base, intents }, validationOptions);
          expect(errors.some((error) => error.includes('unknown browser scenario'))).toBe(true);
        },
      ),
      { numRuns: 40 },
    );
    fc.assert(
      fc.property(fc.integer({ min: 0, max: base.intents.length - 1 }), (index) => {
        const browserCase = { ...base.intents[index]!.browserCase, status: 'planned' as const };
        const intents = base.intents.map((item, position) =>
          position === index ? { ...item, browserCase } : item);
        const errors = ledger.validateActionLedger({ ...base, intents }, validationOptions);
        expect(errors.some((error) => error.includes('final ledger rejects planned'))).toBe(true);
      }),
      { numRuns: 40 },
    );
  });

  it('fast-check: a present unitCase pointing at a missing test file is rejected', () => {
    const base = ledger.M11_ACTION_LEDGER;
    fc.assert(
      fc.property(fc.integer({ min: 0, max: base.intents.length - 1 }), (index) => {
        const unitCase = { file: 'tests/ui/does-not-exist-m11.test.ts', caseName: 'missing', status: 'present' as const };
        const intents = base.intents.map((item, position) =>
          position === index ? { ...item, unitCase } : item);
        const errors = ledger.validateActionLedger({ ...base, intents }, validationOptions);
        expect(errors.some((error) => error.includes('claims present but the file is missing'))).toBe(true);
      }),
      { numRuns: 40 },
    );
  });

  it('fast-check: a fabricated unit case name, a dangling control or a planned unit case is rejected', () => {
    const base = ledger.M11_ACTION_LEDGER;
    const realNames = new Set<string>();
    for (const entry of allEntries()) {
      for (const name of testCaseNames(entry.unitCase.file)) realNames.add(name);
    }
    const fabricatedNameArb = fc.stringMatching(/^[a-z][a-z0-9 :/._-]{6,48}$/u).filter((name) => !realNames.has(name));
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: base.intents.length - 1 }),
        fabricatedNameArb,
        (index, caseName) => {
          const entry = base.intents[index]!;
          const unitCase = { ...entry.unitCase, caseName, status: 'present' as const };
          const intents = base.intents.map((item, position) =>
            position === index ? { ...item, unitCase } : item);
          const errors = ledger.validateActionLedger({ ...base, intents }, validationOptions);
          expect(errors.some((error) => error.includes('does not exist in'))).toBe(true);
        },
      ),
      { numRuns: 40 },
    );
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: base.intents.length - 1 }),
        fc.stringMatching(/^[a-z][a-z0-9-]{2,20}\.[a-z0-9-]{2,20}$/u).filter((control) => !controlDeclaredByPage('map', control)),
        (index, control) => {
          const intents = base.intents.map((item, position) =>
            position === index ? { ...item, control } : item);
          const errors = ledger.validateActionLedger({ ...base, intents }, validationOptions);
          expect(errors.some((error) => error.includes('is not declared by the'))).toBe(true);
        },
      ),
      { numRuns: 40 },
    );
    fc.assert(
      fc.property(fc.integer({ min: 0, max: base.intents.length - 1 }), (index) => {
        const unitCase = { ...base.intents[index]!.unitCase, status: 'planned' as const };
        const intents = base.intents.map((item, position) =>
          position === index ? { ...item, unitCase } : item);
        const errors = ledger.validateActionLedger({ ...base, intents }, validationOptions);
        expect(errors.some((error) => error.includes('final ledger rejects planned'))).toBe(true);
      }),
      { numRuns: 40 },
    );
  });
});
