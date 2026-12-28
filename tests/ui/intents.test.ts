import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  INTENT_CAPABILITY_TABLE,
  type DeveloperIntent,
  type IntentCapabilityEntry,
  type IntentEngine,
  type IntentKind,
  type OrdinaryIntent,
  type UiIntent,
} from '../../src/ui/intents';
import { M6_COMMAND_KINDS } from '../../src/simulation/core/m6Commands';

/**
 * Machine sets: M6 non-advance commands come from the frozen public schema;
 * M9's engine-routed command set is private to `m9Engine.ts`, so read its
 * literal set without modifying the simulation layer.
 */
const m6MachineKinds: readonly string[] = M6_COMMAND_KINDS.filter((kind) => kind !== 'advance');

const m9EngineSource = readFileSync(
  new URL('../../src/simulation/core/m9Engine.ts', import.meta.url),
  'utf8',
);
const m9SetMatch = /const M9_ENGINE_COMMAND_KINDS:[^=]*= new Set\(\[([^\]]*)\]\)/s.exec(m9EngineSource);
if (m9SetMatch === null) throw new Error('M9_ENGINE_COMMAND_KINDS literal not found');
const m9MachineKinds: readonly string[] = [
  ...(m9SetMatch[1] ?? '').matchAll(/'([^']+)'/g),
].map((match) => match[1] ?? '').filter((kind) => kind !== 'advance');

const machineByEngine: Readonly<Record<IntentEngine, readonly string[]>> = {
  m6: m6MachineKinds,
  m9: m9MachineKinds,
};

function commandKindsForEngine(
  table: readonly IntentCapabilityEntry[],
  engine: IntentEngine,
): string[] {
  return table
    .filter((entry) => entry.engines.includes(engine))
    .map((entry) => entry.commandKind);
}

function validateCapabilityTable(table: readonly IntentCapabilityEntry[]): string[] {
  const errors: string[] = [];
  const seenKinds = new Set<string>();
  for (const entry of table) {
    if (seenKinds.has(entry.kind)) errors.push(`duplicate intent kind: ${entry.kind}`);
    seenKinds.add(entry.kind);
    if (entry.engines.length === 0) errors.push(`no engines for kind: ${entry.kind}`);
    if (new Set(entry.engines).size !== entry.engines.length) {
      errors.push(`duplicate engine tag for kind: ${entry.kind}`);
    }
  }
  for (const engine of ['m6', 'm9'] as const) {
    const actual = commandKindsForEngine(table, engine);
    const actualSet = new Set(actual);
    if (actualSet.size !== actual.length) {
      errors.push(`duplicate ${engine} command kind in table`);
    }
    const expected = new Set(machineByEngine[engine]);
    for (const kind of expected) {
      if (!actualSet.has(kind)) errors.push(`missing ${engine} command kind: ${kind}`);
    }
    for (const kind of actualSet) {
      if (!expected.has(kind)) errors.push(`extra ${engine} command kind: ${kind}`);
    }
  }
  const tableKinds = new Set(table.map((entry) => entry.kind));
  for (const kind of tableKinds) {
    const matchesMachine = (['m6', 'm9'] as const).some(
      (engine) => machineByEngine[engine].includes(kind),
    );
    if (!matchesMachine) errors.push(`extra intent kind outside engine sets: ${kind}`);
  }
  return errors;
}

describe('M11 intents: frozen capability table matches both engines', () => {
  it('matches M6 22 and M9 9 non-advance machine command sets, with shared create_birth', () => {
    expect(m6MachineKinds).toHaveLength(22);
    expect(m9MachineKinds).toHaveLength(9);
    expect(INTENT_CAPABILITY_TABLE).toHaveLength(30);
    expect(validateCapabilityTable(INTENT_CAPABILITY_TABLE)).toEqual([]);

    const ordinary = INTENT_CAPABILITY_TABLE.filter((entry) => !entry.developer);
    const developer = INTENT_CAPABILITY_TABLE.filter((entry) => entry.developer);
    expect(ordinary).toHaveLength(27);
    expect(developer.map((entry) => entry.kind)).toEqual([
      'create_birth', 'set_focus', 'set_sandbox_settings',
    ]);
    expect(commandKindsForEngine(INTENT_CAPABILITY_TABLE, 'm6')).toHaveLength(22);
    expect(commandKindsForEngine(INTENT_CAPABILITY_TABLE, 'm9')).toHaveLength(9);

    const shared = INTENT_CAPABILITY_TABLE.filter((entry) => entry.engines.length > 1);
    expect(shared.map((entry) => entry.kind)).toEqual(['create_birth']);
    expect(shared[0]?.engines).toEqual(['m6', 'm9']);
    expect(Object.isFrozen(INTENT_CAPABILITY_TABLE)).toBe(true);
  });

  it('type-checks exactly 27 ordinary and 3 developer intent kinds', () => {
    const ordinaryKinds: readonly OrdinaryIntent['kind'][] = INTENT_CAPABILITY_TABLE
      .filter((entry) => !entry.developer)
      .map((entry) => entry.kind as OrdinaryIntent['kind']);
    const developerKinds: readonly DeveloperIntent['kind'][] = INTENT_CAPABILITY_TABLE
      .filter((entry) => entry.developer)
      .map((entry) => entry.kind as DeveloperIntent['kind']);
    const uiIntent: UiIntent = { kind: 'set_focus', characterId: null };
    const kind: IntentKind = uiIntent.kind;
    expect(new Set(ordinaryKinds).size).toBe(27);
    expect(new Set(developerKinds).size).toBe(3);
    expect(kind).toBe('set_focus');
  });

  it('fast-check: dropping any entry fails capability validation', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: INTENT_CAPABILITY_TABLE.length - 1 }), (index) => {
        const mutated = INTENT_CAPABILITY_TABLE.filter((_, position) => position !== index);
        expect(validateCapabilityTable(mutated).length).toBeGreaterThan(0);
      }),
      { numRuns: 60 },
    );
  });

  it('fast-check: duplicating any entry fails capability validation', () => {
    fc.assert(
      fc.property(fc.integer({ min: 0, max: INTENT_CAPABILITY_TABLE.length - 1 }), (index) => {
        const entry = INTENT_CAPABILITY_TABLE[index]!;
        const mutated = [...INTENT_CAPABILITY_TABLE, entry];
        expect(validateCapabilityTable(mutated).length).toBeGreaterThan(0);
      }),
      { numRuns: 60 },
    );
  });

  it('fast-check: adding an extra or mis-tagging an entry fails capability validation', () => {
    const extraArb = fc.record({
      kind: fc.string({ minLength: 1, maxLength: 24 }).filter(
        (value) => !INTENT_CAPABILITY_TABLE.some((entry) => entry.kind === value),
      ),
      engine: fc.constantFrom<IntentEngine>('m6', 'm9'),
    });
    fc.assert(
      fc.property(extraArb, ({ kind, engine }) => {
        const extra: IntentCapabilityEntry = {
          kind: kind as IntentKind,
          commandKind: kind,
          engines: [engine],
          developer: false,
        };
        expect(validateCapabilityTable([...INTENT_CAPABILITY_TABLE, extra]).length).toBeGreaterThan(0);
      }),
      { numRuns: 60 },
    );

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: INTENT_CAPABILITY_TABLE.length - 1 }),
        fc.constantFrom<IntentEngine>('m6', 'm9'),
        (index, removedEngine) => {
          const entry = INTENT_CAPABILITY_TABLE[index]!;
          if (!entry.engines.includes(removedEngine)) return;
          const mutated = INTENT_CAPABILITY_TABLE.map((item, position) =>
            position === index
              ? { ...item, engines: item.engines.filter((engine) => engine !== removedEngine) }
              : item,
          );
          expect(validateCapabilityTable(mutated).length).toBeGreaterThan(0);
        },
      ),
      { numRuns: 60 },
    );
  });
});
