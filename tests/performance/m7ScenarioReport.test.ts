import { execFileSync } from 'node:child_process';
import path from 'node:path';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { M7_MAX_EVENTS, type M7ArchiveEvent, type M7WorldState } from '../../src/simulation/core/m7Types';
import { derivePoliticsAuthority } from '../../src/simulation/politics/authority';
// @ts-expect-error The M7 scenario report CLI is a .mts module exporting pure report helpers.
import { M7_PROTOCOL_MONTHS, M7_PROTOCOL_SEEDS, M7_SCENARIO_EVIDENCE_KIND, M7_SCENARIO_NAMES, buildProtocolStamp, checkM7TotalsAndCaps, evaluateM7EmergenceGate, helpText, renderScenarioMarkdown, runM7ScenarioReport, stageBreakthroughLifetimeIsolation, stageCreaturesIntoRuinGuardHabitats, validateM7ScenarioReport, type M7EmergenceSeedSummary, type M7GateResult, type M7ProtocolStamp, type M7ScenarioReportShape } from '../../tools/m7-scenario-report.mts';

const repositoryRoot = path.resolve(import.meta.dirname, '../..');
const npmCommand = process.platform === 'win32' ? 'npm.cmd' : 'npm';
const CURRENCY = 'shinobi-m3:resource-currency';

function stripNpmRunBanner(stdout: string): string {
  const lines = stdout.split(/\r?\n/);
  while (lines.length > 0 && (lines[0]!.trim() === '' || lines[0]!.startsWith('>'))) {
    lines.shift();
  }
  return lines.join('\n');
}

function fakeEvent(input: { readonly type: string; readonly monthIndex?: number; readonly eventFormatVersion?: number }): M7ArchiveEvent {
  return {
    id: 'evt_fake',
    monthIndex: input.monthIndex ?? 1,
    type: input.type,
    payload: {},
    participants: [],
    causalRefs: [],
    eventFormatVersion: input.eventFormatVersion ?? 7,
  } as unknown as M7ArchiveEvent;
}

function passGate(gate = 'M7-AC-17'): M7GateResult {
  return { gate, status: 'passed', checks: [{ id: 'ok', ok: true, detail: 'ok' }] };
}

function validReport(): M7ScenarioReportShape {
  const protocol: M7ProtocolStamp = buildProtocolStamp({
    seeds: M7_PROTOCOL_SEEDS.ruins,
    expectedSeeds: M7_PROTOCOL_SEEDS.ruins,
    months: M7_PROTOCOL_MONTHS.ruins,
    expectedMonths: M7_PROTOCOL_MONTHS.ruins,
  });
  return {
    schemaVersion: 'm7-scenario-report@1',
    scenario: 'ruins',
    evidenceKind: 'staged',
    status: 'passed',
    protocol,
    gate: passGate(),
    invariantProblems: [],
    seeds: M7_PROTOCOL_SEEDS.ruins.map((seed) => ({
      seed,
      evidenceKind: 'staged' as const,
      status: 'completed',
      invariantProblems: [],
      finalStateHash: `sha256:${'a'.repeat(64)}`,
    })),
  } as unknown as M7ScenarioReportShape;
}

describe('M7 fixed-seed scenario protocol constants (M7-C13)', () => {
  it('exposes CLI help through report:m7:scenarios and keeps the help text exact', () => {
    const help = execFileSync(
      npmCommand,
      ['run', '--silent', 'report:m7:scenarios', '--', '--help'],
      { cwd: repositoryRoot, encoding: 'utf8', shell: process.platform === 'win32' },
    );
    const normalizedHelp = stripNpmRunBanner(help).trimEnd();
    expect(normalizedHelp).toContain('npm run report:m7:scenarios --');
    expect(normalizedHelp).toContain('--scenario');
    expect(normalizedHelp).toContain('--seeds');
    expect(normalizedHelp).toContain('--months');
    expect(normalizedHelp).toContain('--output');
    expect(helpText()).toBe(normalizedHelp);
  });

  it('freezes distinct protocol seeds, five scenarios and positive month budgets', () => {
    expect(M7_SCENARIO_NAMES).toEqual(['natural-emergence', 'ruins', 'pact', 'realm', 'breakthrough']);
    expect(M7_PROTOCOL_SEEDS.naturalEmergence).toEqual(['m7-campaign-1', 'm7-campaign-2', 'm7-campaign-3', 'm7-campaign-4', 'm7-campaign-5']);
    expect(M7_PROTOCOL_SEEDS.naturalGateSeeds).toEqual(['m7-campaign-1', 'm7-campaign-2', 'm7-campaign-3']);
    expect(M7_PROTOCOL_SEEDS.ruins).toEqual(['m7-ruin-1', 'm7-ruin-2', 'm7-ruin-3']);
    expect(M7_PROTOCOL_SEEDS.pact).toEqual(['m7-pact-1', 'm7-pact-2', 'm7-pact-3']);
    expect(M7_PROTOCOL_SEEDS.realm).toEqual(['m7-realm-1', 'm7-realm-2', 'm7-realm-3']);
    expect(M7_PROTOCOL_SEEDS.breakthrough).toEqual(['m7-awaken-1', 'm7-awaken-2', 'm7-awaken-3']);
    for (const months of Object.values(M7_PROTOCOL_MONTHS)) expect(months).toBeGreaterThan(0);
    const allSeeds = [
      ...M7_PROTOCOL_SEEDS.naturalEmergence,
      ...M7_PROTOCOL_SEEDS.ruins,
      ...M7_PROTOCOL_SEEDS.pact,
      ...M7_PROTOCOL_SEEDS.realm,
      ...M7_PROTOCOL_SEEDS.breakthrough,
    ];
    expect(new Set(allSeeds).size).toBe(allSeeds.length);
    expect(M7_SCENARIO_EVIDENCE_KIND).toEqual({
      'natural-emergence': 'natural',
      ruins: 'staged',
      pact: 'staged',
      realm: 'staged',
      breakthrough: 'staged',
    });
  });

  it('stamps seed freeze and month compliance, rejecting reordered, custom or shortened runs', () => {
    const frozen = buildProtocolStamp({
      seeds: M7_PROTOCOL_SEEDS.ruins,
      expectedSeeds: M7_PROTOCOL_SEEDS.ruins,
      months: M7_PROTOCOL_MONTHS.ruins,
      expectedMonths: M7_PROTOCOL_MONTHS.ruins,
    });
    expect(frozen).toMatchObject({ seedsFrozen: true, monthsMatchProtocol: true, protocolCompliant: true });

    const reordered = buildProtocolStamp({
      seeds: [M7_PROTOCOL_SEEDS.ruins[1]!, M7_PROTOCOL_SEEDS.ruins[0]!, M7_PROTOCOL_SEEDS.ruins[2]!],
      expectedSeeds: M7_PROTOCOL_SEEDS.ruins,
      months: M7_PROTOCOL_MONTHS.ruins,
      expectedMonths: M7_PROTOCOL_MONTHS.ruins,
    });
    expect(reordered).toMatchObject({ seedsFrozen: false, protocolCompliant: false });

    const custom = buildProtocolStamp({
      seeds: ['m7-custom-seed'],
      expectedSeeds: M7_PROTOCOL_SEEDS.ruins,
      months: 2,
      expectedMonths: M7_PROTOCOL_MONTHS.ruins,
    });
    expect(custom).toMatchObject({ seedsFrozen: false, monthsMatchProtocol: false, protocolCompliant: false });
  });

  it('property: protocol stamp compliance equals exact expected seed order AND exact expected months', () => {
    fc.assert(fc.property(
      fc.array(fc.constantFrom('m7-ruin-1', 'm7-ruin-2', 'm7-ruin-3', 'm7-other'), { maxLength: 5 }),
      fc.integer({ min: 1, max: 60 }),
      (seeds, months) => {
        const stamp = buildProtocolStamp({
          seeds,
          expectedSeeds: M7_PROTOCOL_SEEDS.ruins,
          months,
          expectedMonths: M7_PROTOCOL_MONTHS.ruins,
        });
        const seedsMatch = seeds.length === M7_PROTOCOL_SEEDS.ruins.length
          && seeds.every((seed, index) => seed === M7_PROTOCOL_SEEDS.ruins[index]);
        const monthsMatch = months === M7_PROTOCOL_MONTHS.ruins;
        return stamp.seedsFrozen === seedsMatch
          && stamp.monthsMatchProtocol === monthsMatch
          && stamp.protocolCompliant === (seedsMatch && monthsMatch)
          && stamp.expectedSeeds.join(',') === M7_PROTOCOL_SEEDS.ruins.join(',');
      },
    ), { numRuns: 60, seed: 20261219 });
  });
});

describe('M7 per-month totals and caps checks', () => {
  const registry = createM7ContentRegistry();
  const state = createM7World({ seed: 'm7-invariant-contract', registry });

  it('reports no problems for a valid fresh state, then flags currency, conservation, event cap, ledger cap and event format violations', () => {
    expect(checkM7TotalsAndCaps({ monthIndex: 0, state, monthEvents: [], ledgerEntryCount: 0 })).toEqual([]);

    const currencyTampered = structuredClone(state) as M7WorldState;
    currencyTampered.economy.accounts.find((account) => account.resourceId === CURRENCY)!.balance += 1;
    expect(checkM7TotalsAndCaps({ monthIndex: 1, state: currencyTampered, monthEvents: [], ledgerEntryCount: 0 })
      .some((problem) => problem.includes('(I-13)'))).toBe(true);

    const populationTampered = structuredClone(state) as M7WorldState;
    populationTampered.economy.settlements[0]!.population += 1;
    expect(checkM7TotalsAndCaps({ monthIndex: 1, state: populationTampered, monthEvents: [], ledgerEntryCount: 0 })
      .some((problem) => problem.includes('(I-14)'))).toBe(true);

    const casualtyTampered = structuredClone(state) as M7WorldState;
    casualtyTampered.civics.casualtiesTotal = 1;
    expect(checkM7TotalsAndCaps({ monthIndex: 1, state: casualtyTampered, monthEvents: [], ledgerEntryCount: 0 })
      .some((problem) => problem.includes('(I-14)'))).toBe(true);

    const floodedEvents = Array.from({ length: M7_MAX_EVENTS + 1 }, () =>
      fakeEvent({ type: 'month_advanced', monthIndex: 1 }));
    expect(checkM7TotalsAndCaps({ monthIndex: 1, state, monthEvents: floodedEvents, ledgerEntryCount: 0 })
      .some((problem) => problem.includes('exceed cap'))).toBe(true);

    expect(checkM7TotalsAndCaps({ monthIndex: 1, state, monthEvents: [], ledgerEntryCount: 549 })
      .some((problem) => problem.includes('(I-12)'))).toBe(true);
    expect(checkM7TotalsAndCaps({ monthIndex: 0, state, monthEvents: [], ledgerEntryCount: 257 })
      .some((problem) => problem.includes('(I-12)'))).toBe(true);

    const wrongFormat = [fakeEvent({ type: 'month_advanced', eventFormatVersion: 6 })];
    expect(checkM7TotalsAndCaps({ monthIndex: 1, state, monthEvents: wrongFormat, ledgerEntryCount: 0 })
      .some((problem) => problem.includes('event format'))).toBe(true);
  });

  it('property: any non-zero conservation tamper is detected across generated inputs', () => {
    const base = structuredClone(state) as M7WorldState;
    fc.assert(fc.property(
      fc.integer({ min: -500, max: 500 }).filter((delta) => delta !== 0),
      fc.constantFrom<'currency' | 'population' | 'casualties'>('currency', 'population', 'casualties'),
      (delta, kind) => {
        const draft = structuredClone(base) as M7WorldState;
        if (kind === 'currency') {
          draft.economy.accounts.find((account) => account.resourceId === CURRENCY)!.balance += delta;
        } else if (kind === 'population') {
          draft.economy.settlements[0]!.population = Math.max(0, draft.economy.settlements[0]!.population + delta);
        } else {
          draft.civics.casualtiesTotal = Math.abs(delta);
        }
        const problems = checkM7TotalsAndCaps({ monthIndex: 1, state: draft, monthEvents: [], ledgerEntryCount: 0 });
        return problems.some((problem) => problem.includes('(I-13)') || problem.includes('(I-14)'));
      },
    ), { numRuns: 40, seed: 20261219 });
  });
});

describe('M7 emergence gate (M7-AC-05)', () => {
  function emergenceSeed(
    seed: string,
    overrides: Partial<M7EmergenceSeedSummary['signals']> = {},
    extra: Partial<Pick<M7EmergenceSeedSummary, 'status' | 'invariantProblems' | 'finalStateHash'>> = {},
  ): M7EmergenceSeedSummary {
    return {
      seed,
      status: 'completed',
      invariantProblems: [],
      finalStateHash: `sha256:${seed.padEnd(64, 'a')}`,
      ...extra,
      signals: {
        creatureGoalChanges: 1,
        creatureEncounterResolved: 2,
        npcPactFormed: 1,
        creatureCountMin: 4,
        creatureCountMax: 4,
        maxEscalationBP: 1800,
        maxNonAwakenedEscalationBP: 1200,
        awakenedCount: 2,
        currencyTotal: 144,
        populationPlusCasualties: 6000,
        maxEventsPerMonth: 1000,
        maxLedgerEntriesPerMonth: 100,
        generationUnexplainedIncreases: 0,
        ...overrides,
      },
    };
  }

  it('passes only when >=2 gate seeds show goal-change+encounter, every gate seed changes goal, an NPC pact forms, bounds hold and hashes differ', () => {
    const good = [
      emergenceSeed('m7-campaign-1'),
      emergenceSeed('m7-campaign-2'),
      emergenceSeed('m7-campaign-3', { npcPactFormed: 0 }),
    ];
    expect(evaluateM7EmergenceGate({ seeds: good }).gate.status).toBe('passed');

    const onlyOne = evaluateM7EmergenceGate({
      seeds: [
        emergenceSeed('m7-campaign-1'),
        emergenceSeed('m7-campaign-2', { creatureGoalChanges: 0, creatureEncounterResolved: 2 }),
        emergenceSeed('m7-campaign-3', { creatureGoalChanges: 0 }),
      ],
    });
    expect(onlyOne.gate.checks.find((check) => check.id === 'gate-seeds-two-with-goal-change-and-encounter')?.ok).toBe(false);
    expect(onlyOne.gate.checks.find((check) => check.id === 'gate-seeds-every-goal-change')?.ok).toBe(false);

    const noNpc = evaluateM7EmergenceGate({
      seeds: [
        emergenceSeed('m7-campaign-1', { npcPactFormed: 0 }),
        emergenceSeed('m7-campaign-2', { npcPactFormed: 0 }),
        emergenceSeed('m7-campaign-3', { npcPactFormed: 0 }),
      ],
    });
    expect(noNpc.gate.checks.find((check) => check.id === 'gate-seeds-npc-pact')?.ok).toBe(false);

    const duplicateHashes = evaluateM7EmergenceGate({
      seeds: [
        emergenceSeed('m7-campaign-1'),
        emergenceSeed('m7-campaign-2', {}, { finalStateHash: `sha256:${'m7-campaign-1'.padEnd(64, 'a')}` }),
        emergenceSeed('m7-campaign-3'),
      ],
    });
    expect(duplicateHashes.gate.checks.find((check) => check.id === 'canonical-hashes-distinct')?.ok).toBe(false);

    const failedSeed = evaluateM7EmergenceGate({
      seeds: [
        emergenceSeed('m7-campaign-1', {}, { status: 'failed', invariantProblems: ['month 5: INVARIANT_VIOLATION'] }),
        emergenceSeed('m7-campaign-2'),
        emergenceSeed('m7-campaign-3'),
      ],
    });
    expect(failedSeed.gate.status).toBe('failed');
    expect(failedSeed.gate.checks.find((check) => check.id === 'seeds-completed-without-invariant-violations')?.ok).toBe(false);
  });

  it('property: gate checks match thresholds across generated signal combinations', () => {
    const gateSeeds = M7_PROTOCOL_SEEDS.naturalGateSeeds;
    const signalArb = fc.record({
      goalChanges: fc.integer({ min: 0, max: 3 }),
      encounters: fc.integer({ min: 0, max: 3 }),
      npcPact: fc.integer({ min: 0, max: 2 }),
      creatureMin: fc.constantFrom(3, 4),
      maxEscalation: fc.integer({ min: 0, max: 3000 }),
      maxNonAwakened: fc.integer({ min: 0, max: 2400 }),
      awakenedCount: fc.integer({ min: 0, max: 7 }),
      currency: fc.constantFrom(143, 144),
      populationPlusCasualties: fc.constantFrom(5999, 6000),
      maxEvents: fc.constantFrom(2119, 2120),
      maxLedger: fc.constantFrom(548, 549),
      unexplained: fc.integer({ min: 0, max: 1 }),
      failed: fc.boolean(),
      hash: fc.constantFrom('sha256:aaa', 'sha256:bbb', 'sha256:ccc'),
    });
    fc.assert(fc.property(fc.array(signalArb, { minLength: 3, maxLength: 3 }), (rows) => {
      const summaries: M7EmergenceSeedSummary[] = rows.map((row, index) => emergenceSeed(gateSeeds[index]!, {
        creatureGoalChanges: row.goalChanges,
        creatureEncounterResolved: row.encounters,
        npcPactFormed: row.npcPact,
        creatureCountMin: row.creatureMin,
        creatureCountMax: 4,
        maxEscalationBP: row.maxEscalation,
        maxNonAwakenedEscalationBP: row.maxNonAwakened,
        awakenedCount: row.awakenedCount,
        currencyTotal: row.currency,
        populationPlusCasualties: row.populationPlusCasualties,
        maxEventsPerMonth: row.maxEvents,
        maxLedgerEntriesPerMonth: row.maxLedger,
        generationUnexplainedIncreases: row.unexplained,
      }, {
        status: row.failed ? 'failed' : 'completed',
        invariantProblems: row.failed ? ['problem'] : [],
        finalStateHash: row.hash,
      }));
      const gate = evaluateM7EmergenceGate({ seeds: summaries }).gate;
      const check = (id: string): boolean => gate.checks.find((entry) => entry.id === id)!.ok;
      const expectedBoth = rows.filter((row) => row.goalChanges > 0 && row.encounters > 0).length >= 2;
      const expectedEveryGoal = rows.every((row) => row.goalChanges >= 1);
      const expectedNpc = rows.some((row) => row.npcPact >= 1);
      const maxEsc = Math.max(...rows.map((row) => row.maxEscalation));
      const maxNon = Math.max(...rows.map((row) => row.maxNonAwakened));
      const distinctHashes = new Set(rows.map((row) => row.hash)).size === rows.length;
      const allClean = rows.every((row) => !row.failed);
      return check('gate-seeds-two-with-goal-change-and-encounter') === expectedBoth
        && check('gate-seeds-every-goal-change') === expectedEveryGoal
        && check('gate-seeds-npc-pact') === expectedNpc
        && check('escalation-within-bounds') === (maxEsc <= 2800 && maxNon <= 2200)
        && check('awakened-lifetime-at-most-six') === rows.every((row) => row.awakenedCount <= 6)
        && check('conservation-currency-144-and-population-6000') === rows.every((row) => row.currency === 144 && row.populationPlusCasualties === 6000)
        && check('month-event-and-ledger-caps') === rows.every((row) => row.maxEvents <= 2119 && row.maxLedger <= 548)
        && check('canonical-hashes-distinct') === distinctHashes
        && check('awakened-generation-increases-explained') === rows.every((row) => row.unexplained === 0)
        && check('seeds-completed-without-invariant-violations') === allClean
        && (gate.status === 'passed') === gate.checks.every((entry) => entry.ok);
    }), { numRuns: 40, seed: 20261219 });
  });
});

describe('M7 report structure: natural/staged labels, seed freeze and failure honesty', () => {
  it('accepts a well-formed passed staged report and rejects mislabels, unfrozen seeds and invariant violations', () => {
    expect(validateM7ScenarioReport(validReport())).toEqual([]);

    const mislabelled = { ...validReport(), evidenceKind: 'natural' as const };
    expect(validateM7ScenarioReport(mislabelled).some((problem) => problem.includes('must be labelled staged'))).toBe(true);

    const frozenLie = validateM7ScenarioReport({
      ...validReport(),
      protocol: { ...(validReport().protocol as M7ProtocolStamp), seedsFrozen: true, seeds: ['m7-ruin-1'] },
    });
    expect(frozenLie.some((problem) => problem.includes('seedsFrozen is inconsistent'))).toBe(true);

    const hiddenViolation = validateM7ScenarioReport({
      ...validReport(),
      seeds: [{ seed: 'm7-ruin-1', evidenceKind: 'staged', status: 'passed', invariantProblems: ['month 3: currency 145 != 144'] }],
    });
    expect(hiddenViolation.some((problem) => problem.includes('invariant violations but claims status passed'))).toBe(true);

    const failedGateClaim = validateM7ScenarioReport({
      ...validReport(),
      gate: { gate: 'M7-AC-17', status: 'failed', checks: [{ id: 'x', ok: true, detail: 'ok' }] },
    });
    expect(failedGateClaim.some((problem) => problem.includes('gate.status'))).toBe(true);

    const unfrozenClaim = validateM7ScenarioReport({
      ...validReport(),
      protocol: { ...(validReport().protocol as M7ProtocolStamp), seedsFrozen: false, seeds: ['m7-custom'], protocolCompliant: false, monthsMatchProtocol: false },
    });
    expect(unfrozenClaim.some((problem) => problem.includes('without protocol-compliant seeds'))).toBe(true);

    const badSeverity = validateM7ScenarioReport({ ...validReport(), schemaVersion: 'm7-scenario-report@0' });
    expect(badSeverity.some((problem) => problem.includes('schemaVersion'))).toBe(true);
  });

  it('property: any single report mutation is rejected and an unmutated report validates clean', () => {
    fc.assert(fc.property(
      fc.record({
        addReportProblem: fc.boolean(),
        addSeedProblem: fc.boolean(),
        mislabelEvidence: fc.boolean(),
        failGateCheck: fc.boolean(),
        tamperProtocolSeeds: fc.boolean(),
        tamperInvariantProblem: fc.boolean(),
      }),
      (flags) => {
        const base = validReport() as unknown as Record<string, unknown>;
        const protocol = base.protocol as Record<string, unknown>;
        const gate = base.gate as Record<string, unknown>;
        const seeds = (base.seeds as Record<string, unknown>[]).map((seed) => ({ ...seed }));
        const problems = [...(base.invariantProblems as string[])];
        const mutated: Record<string, unknown> = { ...base };
        if (flags.addReportProblem) problems.push('month 1: synthetic violation');
        mutated.invariantProblems = problems;
        if (flags.addSeedProblem) {
          seeds[0] = { ...seeds[0], invariantProblems: ['synthetic seed violation'] };
        }
        mutated.seeds = seeds;
        if (flags.mislabelEvidence) mutated.evidenceKind = 'natural';
        if (flags.failGateCheck) {
          mutated.gate = { ...gate, checks: [{ id: 'x', ok: false, detail: 'failed' }, ...((gate.checks as unknown[]) ?? [])] };
        }
        if (flags.tamperProtocolSeeds) {
          mutated.protocol = { ...protocol, seeds: ['m7-tampered'] };
        }
        if (flags.tamperInvariantProblem) {
          mutated.invariantProblems = [...problems, 'synthetic top-level problem'];
        }
        const anyMutation = Object.values(flags).some((value) => value);
        const result = validateM7ScenarioReport(mutated);
        return anyMutation ? result.length > 0 : result.length === 0;
      },
    ), { numRuns: 50, seed: 20261219 });
  });

  it('renders seed roles and disclosure notes in report.md', () => {
    const markdown = renderScenarioMarkdown({
      ...validReport(),
      seedRoles: [{
        seed: 'm7-ruin-3',
        staging: 'collapse_and_seventh_reject',
        evidenceKind: 'staged',
        playerOrNpc: 'explore_ruin_then_advance',
      }],
      disclosure: 'per-month invariants checked via checkM7WorldInvariants',
    });
    expect(markdown).toContain('# M7 scenario report — ruins');
    expect(markdown).toContain('Protocol compliant: `true`');
    expect(markdown).toContain('## Seed roles');
    expect(markdown).toContain('- m7-ruin-3: staging=`collapse_and_seventh_reject`');
    expect(markdown).toContain('- Disclosure: per-month invariants checked via checkM7WorldInvariants');
  });

  it('runs a bounded real natural-emergence scenario and stamps non-frozen seeds honestly', () => {
    const outputs = runM7ScenarioReport({ scenario: 'natural-emergence', seeds: ['m7-bounded-contract'], months: 1 });
    expect(outputs).toHaveLength(1);
    const output = outputs[0]!;
    expect(output.scenario).toBe('natural-emergence');
    const report = output.report as unknown as M7ScenarioReportShape & { seeds: { evidenceKind: string }[]; seedReports: { monthsCompleted: number }[] };
    expect(report.evidenceKind).toBe('natural');
    expect(report.protocol).toMatchObject({ seedsFrozen: false, monthsMatchProtocol: false, protocolCompliant: false });
    expect(report.status).toBe('failed');
    expect(report.seeds).toHaveLength(1);
    expect(report.seeds[0]!.evidenceKind).toBe('natural');
    expect(report.seedReports[0]!.monthsCompleted).toBe(1);
    expect(validateM7ScenarioReport(report)).toEqual([]);
    const markdown = renderScenarioMarkdown(output.report);
    expect(markdown).toContain('# M7 scenario report — natural-emergence');
    expect(markdown).toContain('Protocol compliant: `false`');
  }, 60_000);
});

describe('M7 staged S-C/S-E isolation fixtures under D39 seek_pact priority', () => {
  const registry = createM7ContentRegistry();
  const content = m7Content(registry);

  function standingRuinProvinces(world: M7WorldState): Set<string> {
    return new Set(
      world.supernatural.ruins
        .filter((ruin) => ruin.status !== 'collapsed' && ruin.status !== 'depleted')
        .map((ruin) => ruin.provinceId),
    );
  }

  function habitatProvinces(speciesId: string): readonly string[] {
    return content.creatureSpecies.find((species) => species.speciesId === speciesId)?.habitatProvinceIds ?? [];
  }

  it('S-C npc-autonomous-formation staging leaves the staged storm-raven pair as the only eligible pact candidate in m7-pact-3', () => {
    const world = createM7World({ seed: 'm7-pact-3', registry });
    const staged = world.supernatural.creatures.find((creature) => creature.speciesId === 'shinobi-m7:creature-storm-raven')!;
    const stagedProvince = staged.provinceId;
    const notes = stageCreaturesIntoRuinGuardHabitats(world, [staged.creatureId]);
    expect(notes.length).toBeGreaterThan(0);
    expect(world.supernatural.creatures.find((creature) => creature.creatureId === staged.creatureId)?.provinceId).toBe(stagedProvince);
    const standing = standingRuinProvinces(world);
    for (const creature of world.supernatural.creatures) {
      if (creature.creatureId === staged.creatureId) continue;
      expect(habitatProvinces(creature.speciesId)).toContain(creature.provinceId);
      expect(standing.has(creature.provinceId)).toBe(true);
    }
  });

  it('property: ruin-guard staging keeps every non-kept creature in its own habitat, with a standing ruin whenever a habitat has one', () => {
    fc.assert(fc.property(
      fc.string({ minLength: 1, maxLength: 32 }),
      (seed) => {
        const world = createM7World({ seed, registry });
        const kept = world.supernatural.creatures[0]!;
        const keptProvinceBefore = kept.provinceId;
        stageCreaturesIntoRuinGuardHabitats(world, [kept.creatureId]);
        const standing = standingRuinProvinces(world);
        if (world.supernatural.creatures.find((creature) => creature.creatureId === kept.creatureId)?.provinceId !== keptProvinceBefore) return false;
        for (const creature of world.supernatural.creatures) {
          if (creature.creatureId === kept.creatureId) continue;
          const habitats = habitatProvinces(creature.speciesId);
          if (!habitats.includes(creature.provinceId)) return false;
          const hasRuinHabitat = habitats.some((provinceId) => standing.has(provinceId));
          if (hasRuinHabitat && !standing.has(creature.provinceId)) return false;
        }
        return true;
      },
    ), { numRuns: 8, seed: 20261219 });
  }, 60_000);

  it('S-E lifetime-six staging keeps every creature either on guard duty or away from account.spend holders in m7-awaken-3', () => {
    const world = createM7World({ seed: 'm7-awaken-3', registry });
    stageBreakthroughLifetimeIsolation(world);
    const standing = standingRuinProvinces(world);
    const spendersByProvince = new Map<string, string[]>();
    for (const character of world.characters) {
      if (character.status !== 'living') continue;
      const permissions = derivePoliticsAuthority({
        politics: world.politics,
        characters: world.characters.map((entry) => ({
          characterId: entry.characterId,
          status: entry.status,
          birthMonthIndex: entry.birthMonthIndex,
        })),
        characterId: character.characterId,
        monthIndex: world.clock.monthIndex,
      }).permissions;
      if (!permissions.some((permission) => permission.startsWith('account.spend:'))) continue;
      const location = String(character.locationId);
      spendersByProvince.set(location, [...(spendersByProvince.get(location) ?? []), String(character.characterId)]);
    }
    for (const creature of world.supernatural.creatures) {
      if (standing.has(creature.provinceId)) continue;
      expect(spendersByProvince.get(creature.provinceId) ?? []).toEqual([]);
    }
  });

  it('S-C npc-autonomous-formation episode forms the staged actor/s1 beast_bond pact for m7-pact-3', () => {
    const outputs = runM7ScenarioReport({ scenario: 'pact', seeds: M7_PROTOCOL_SEEDS.pact, months: M7_PROTOCOL_MONTHS.pact });
    const report = outputs[0]!.report as unknown as {
      seedReports: {
        seed: string;
        episodes: {
          episode: string;
          status: string;
          problems?: string[];
          formation?: Record<string, unknown>;
        }[];
      }[];
    };
    const seedReport = report.seedReports.find((entry) => entry.seed === 'm7-pact-3')!;
    const episode = seedReport.episodes.find((entry) => entry.episode === 'npc-autonomous-formation')!;
    expect(episode.problems ?? []).toEqual([]);
    expect(episode.status).toBe('completed');
    expect(episode.formation).toMatchObject({
      kind: 'beast_bond',
      trigger: 'npc',
      settlementId: 'shinobi-m3:settlement-s1',
      titheAmount: 2,
      activeAfterMonth: true,
    });
    expect(episode.formation?.partnerCharacterId).toBe('character_d9655aa38996');
  }, 180_000);
});
