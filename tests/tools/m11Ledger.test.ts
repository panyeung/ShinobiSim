import { existsSync } from 'node:fs';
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
  readonly control: string;
  readonly browserCase: ledger.LedgerBrowserCaseRef;
  readonly unitCase: ledger.LedgerUnitCaseRef;
}[] {
  const { intents, manageOps, sessionBehaviors } = ledger.M11_ACTION_LEDGER;
  return [
    ...intents.map((entry) => ({ kind: entry.kind, control: entry.control, browserCase: entry.browserCase, unitCase: entry.unitCase })),
    ...manageOps.map((entry) => ({ kind: entry.kind, control: entry.control, browserCase: entry.browserCase, unitCase: entry.unitCase })),
    ...sessionBehaviors.map((entry) => ({ kind: entry.behavior, control: entry.control, browserCase: entry.browserCase, unitCase: entry.unitCase })),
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

  it('first-wave browser references point at implemented drivers; future cases are explicitly planned', () => {
    const entries = allEntries();
    const presentBrowserScenarios = new Set<string>();
    let plannedCount = 0;
    for (const entry of entries) {
      if (entry.browserCase.status === 'present') {
        const spec = scenarios.m11ScenarioById(entry.browserCase.scenario);
        expect(spec.driverStatus, `browserCase ${spec.id} claims present but its driver is planned`).toBe('implemented');
        expect(spec.wave).toBe(1);
        presentBrowserScenarios.add(spec.id);
      } else {
        plannedCount += 1;
      }
      if (entry.unitCase.status === 'present') {
        expect(existsSync(path.join(ROOT, entry.unitCase.file)), `unitCase ${entry.unitCase.file} claims present`).toBe(true);
      }
    }
    // T1 must not pretend full coverage: future cases stay explicitly planned.
    expect(plannedCount).toBeGreaterThan(0);
    expect([...presentBrowserScenarios]).toEqual(
      expect.arrayContaining(['B01', 'B02', 'B03', 'B04', 'B05', 'B06', 'B08']),
    );
    // No browserCase is allowed to claim a present reference to a second-wave scenario.
    for (const entry of entries) {
      if (entry.browserCase.status === 'present') {
        expect(entry.browserCase.scenario <= 'B09').toBe(true);
      }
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

  it('fast-check: a browserCase claiming present against a planned scenario is rejected', () => {
    const base = ledger.M11_ACTION_LEDGER;
    const plannedIds = scenarios.M11_ALLOWED_SCENARIO_IDS.filter(
      (id) => scenarios.m11ScenarioById(id).driverStatus === 'planned',
    );
    expect(plannedIds.length).toBeGreaterThan(0);
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: base.intents.length - 1 }),
        fc.integer({ min: 0, max: plannedIds.length - 1 }),
        (index, plannedIndex) => {
          const browserCase = { scenario: plannedIds[plannedIndex]!, status: 'present' as const };
          const intents = base.intents.map((item, position) =>
            position === index ? { ...item, browserCase } : item);
          const errors = ledger.validateActionLedger({ ...base, intents }, validationOptions);
          expect(errors.some((error) => error.includes('claims present but its driver is planned'))).toBe(true);
        },
      ),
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
});
