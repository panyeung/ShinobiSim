import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { M6_RESOURCE_IDS } from '../../../src/simulation/core/m6Types';
import {
  M7_REALM_ENTRY_COST_MATERIALS,
  M7_REALM_MAX_FAILS,
  M7_REALM_MAX_STAY_MONTHS,
  M7_REALM_MAX_TRAP_MONTHS,
  M7_REALM_TRIAL_BP,
  M7_REALM_TRIALS_TO_BLESSING,
  M7_REALM_TRAP_BP,
  m7ArtifactId,
} from '../../../src/simulation/core/m7Types';
import type {
  M7SupernaturalArtifactView,
  M7SupernaturalRealmView,
  M7SupernaturalRuinView,
} from '../../../src/simulation/supernatural/types';
import {
  auditRealmIsolation,
  isRealmBound,
  planEnterRealm,
  planLeaveRealm,
  resolveRealmMonthly,
  type RealmAccountProjection,
  type RealmArtifactBlueprintProjection,
  type RealmCharacterProjection,
  type RealmEnterInput,
  type RealmEventDraft,
  type RealmIsolationInput,
  type RealmLeaveInput,
  type RealmRngSource,
  type RealmRuleConfig,
  type RealmSettlementProjection,
} from '../../../src/simulation/supernatural/realms';

const GATE_PROVINCE = 'shinobi-m1:location-hidden-leaf';
const OTHER_PROVINCE = 'shinobi-m1:location-river-crossing';
const REALM_ID = 'shinobi-m7:realm-ember-ward-test';
const GATE_RUIN_ID = 'ruin_gate_ember';
const REALM_LOCATION = 'shinobi-m7:realm-location-ember-ward';
const OTHER_REALM_LOCATION = 'shinobi-m7:realm-location-tide-mirror';
const MATERIALS = M6_RESOURCE_IDS[1];
const HIDDEN_BLUEPRINT = 'shinobi-m7:artifact-ember-core';

const CONFIG: RealmRuleConfig = {
  trapBP: M7_REALM_TRAP_BP,
  trialBP: M7_REALM_TRIAL_BP,
  trialsToBlessing: M7_REALM_TRIALS_TO_BLESSING,
  maxFails: M7_REALM_MAX_FAILS,
  maxStayMonths: M7_REALM_MAX_STAY_MONTHS,
  maxTrapMonths: M7_REALM_MAX_TRAP_MONTHS,
  entryCostMaterials: M7_REALM_ENTRY_COST_MATERIALS,
  materialsResourceId: MATERIALS,
};

const BLUEPRINTS: readonly RealmArtifactBlueprintProjection[] = [
  { blueprintId: HIDDEN_BLUEPRINT, bandBP: 600, capability: 'sealing' },
];

function makeRuin(overrides: Partial<M7SupernaturalRuinView> = {}): M7SupernaturalRuinView {
  return {
    ruinId: GATE_RUIN_ID,
    blueprintId: 'shinobi-m7:ruin-cairn-of-the-first-blade',
    provinceId: GATE_PROVINCE,
    status: 'open',
    wardBroken: true,
    explorationCount: 0,
    erosionMonths: 0,
    heldArtifactId: null,
    remainingRelicBlueprintId: null,
    ...overrides,
  };
}

function makeRealm(overrides: Partial<M7SupernaturalRealmView> = {}): M7SupernaturalRealmView {
  return {
    realmId: REALM_ID,
    blueprintId: 'shinobi-m7:realm-ember-ward',
    gateRuinId: GATE_RUIN_ID,
    realmLocationId: REALM_LOCATION,
    status: 'open',
    visitorCharacterId: null,
    enteredMonthIndex: null,
    monthsInside: 0,
    trapMonths: 0,
    trialPasses: 0,
    fails: 0,
    hiddenRelicBlueprintId: HIDDEN_BLUEPRINT,
    ...overrides,
  };
}

function makeCharacter(overrides: Partial<RealmCharacterProjection> = {}): RealmCharacterProjection {
  return {
    characterId: 'actor_1',
    status: 'living',
    locationId: GATE_PROVINCE,
    imprisoned: false,
    activeActivityId: null,
    hasAcceptedContract: false,
    permissions: ['account.spend:settle-b'],
    ...overrides,
  };
}

function makeSettlement(overrides: Partial<RealmSettlementProjection> = {}): RealmSettlementProjection {
  return {
    settlementId: 'settle-b',
    provinceId: GATE_PROVINCE,
    population: 900,
    ...overrides,
  };
}

function makeAccount(overrides: Partial<RealmAccountProjection> = {}): RealmAccountProjection {
  return {
    settlementId: 'settle-b',
    resourceId: MATERIALS,
    balance: 10,
    ...overrides,
  };
}

function makeEnterInput(overrides: Partial<RealmEnterInput> = {}): RealmEnterInput {
  const province = (locationId: string): string | null => {
    if (locationId === GATE_PROVINCE || locationId === OTHER_PROVINCE) return locationId;
    if (locationId === 'settle-b') return GATE_PROVINCE;
    return null;
  };
  return {
    monthIndex: 17,
    actingCharacterId: 'actor_1',
    realmId: REALM_ID,
    realms: [makeRealm()],
    ruins: [makeRuin()],
    characters: [makeCharacter({ permissions: ['account.spend:settle-b'] })],
    settlements: [
      makeSettlement({ settlementId: 'settle-a', population: 500 }),
      makeSettlement({ settlementId: 'settle-b', population: 900 }),
      makeSettlement({ settlementId: 'settle-c', provinceId: OTHER_PROVINCE, population: 5_000 }),
    ],
    accounts: [
      makeAccount({ settlementId: 'settle-a', balance: 10 }),
      makeAccount({ settlementId: 'settle-b', balance: 10 }),
      makeAccount({ settlementId: 'settle-c', balance: 99 }),
    ],
    resolveProvinceId: province,
    config: CONFIG,
    ...overrides,
  };
}

/** Deterministic source normalizing arbitrary integers through modulo into [0, bound). */
class SequenceRng implements RealmRngSource {
  readonly draws: { stream: string; bound: number }[] = [];
  private readonly values: number[];
  private cursor = 0;

  constructor(values: readonly number[]) {
    this.values = [...values];
  }

  nextInt(stream: string, bound: number): number {
    this.draws.push({ stream, bound });
    const raw = this.values[this.cursor] ?? 0;
    this.cursor += 1;
    return raw % bound;
  }
}

interface RealmSimulation {
  realms: M7SupernaturalRealmView[];
  characters: RealmCharacterProjection[];
  artifacts: M7SupernaturalArtifactView[];
  events: RealmEventDraft[];
}

function runMonth(sim: RealmSimulation, monthIndex: number, rng: RealmRngSource): void {
  const result = resolveRealmMonthly({
    monthIndex,
    realms: sim.realms,
    ruins: [makeRuin()],
    artifacts: sim.artifacts,
    characters: sim.characters,
    artifactBlueprints: BLUEPRINTS,
    config: CONFIG,
    rng,
    deriveArtifactId: m7ArtifactId,
  });
  if (result.realm !== null) {
    const updated = result.realm;
    sim.realms = sim.realms.map((realm) => (realm.realmId === updated.realmId ? updated : realm));
  }
  if (result.characterLocation !== null) {
    const patch = result.characterLocation;
    sim.characters = sim.characters.map((character) => (character.characterId === patch.characterId
      ? { ...character, locationId: patch.locationId }
      : character));
  }
  if (result.artifact !== null) {
    const grant = result.artifact;
    sim.artifacts = [...sim.artifacts, {
      artifactId: grant.artifactId,
      blueprintId: grant.blueprintId,
      status: 'intact',
      holder: grant.holder,
      provenance: [{
        monthIndex: grant.provenanceEntry.monthIndex,
        eventId: 'evt_scripted',
        kind: grant.provenanceEntry.kind,
        fromRef: grant.provenanceEntry.fromRef,
        toRef: grant.provenanceEntry.toRef,
      }],
    }];
  }
  sim.events.push(...result.events);
}

function makeSimulation(realmOverrides: Partial<M7SupernaturalRealmView> = {}): RealmSimulation {
  return {
    realms: [makeRealm({ visitorCharacterId: 'actor_1', enteredMonthIndex: 0, ...realmOverrides })],
    characters: [makeCharacter({ locationId: REALM_LOCATION })],
    artifacts: [],
    events: [],
  };
}

function eventReason(event: RealmEventDraft): string | null {
  if (event.type === 'realm_exited') return event.payload.reason;
  return null;
}

function eventTrapMonths(event: RealmEventDraft): number | null {
  if (event.type === 'realm_trapped') return event.payload.trapMonths;
  return null;
}

describe('M7-C7 realm property tests (fast-check)', () => {
  it('property: any realm holding a visitor rejects every new entry with REALM_OCCUPIED', () => {
    fc.assert(fc.property(
      fc.boolean(),
      fc.integer({ min: 1, max: 10_000 }),
      fc.integer({ min: 0, max: 1_000 }),
      (occupiedInTarget, visitorSeed, population) => {
        const visitorId = `visitor_${visitorSeed}`;
        const target = makeRealm(occupiedInTarget ? { visitorCharacterId: visitorId } : {});
        const other = makeRealm({
          realmId: 'shinobi-m7:realm-tide-mirror-test',
          blueprintId: 'shinobi-m7:realm-tide-mirror',
          gateRuinId: 'ruin_gate_tide',
          realmLocationId: OTHER_REALM_LOCATION,
          ...(occupiedInTarget ? {} : { visitorCharacterId: visitorId }),
        });
        const result = planEnterRealm(makeEnterInput({
          realms: [target, other],
          settlements: [makeSettlement({ settlementId: 'settle-b', population })],
          accounts: [makeAccount({ settlementId: 'settle-b', balance: 10 })],
          characters: [makeCharacter({ permissions: ['account.spend:settle-b'] })],
        }));
        expect(result).toEqual({ ok: false, code: 'REALM_OCCUPIED' });
      },
    ), { seed: 20261219, numRuns: 60 });
  });

  it('property: trapped visitors never leave, untrapped visitors leave and restore the gate province', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: M7_REALM_MAX_TRAP_MONTHS }),
      fc.integer({ min: 0, max: M7_REALM_MAX_STAY_MONTHS - 1 }),
      fc.integer({ min: 0, max: M7_REALM_TRIALS_TO_BLESSING }),
      fc.integer({ min: 0, max: M7_REALM_MAX_FAILS }),
      (trapMonths, monthsInside, trialPasses, fails) => {
        const realm = makeRealm({
          visitorCharacterId: 'actor_1',
          enteredMonthIndex: 3,
          monthsInside,
          trapMonths,
          trialPasses,
          fails,
        });
        const input: RealmLeaveInput = {
          actingCharacterId: 'actor_1',
          realmId: REALM_ID,
          realms: [realm],
          ruins: [makeRuin()],
        };
        const result = planLeaveRealm(input);
        if (trapMonths > 0) {
          expect(result).toEqual({ ok: false, code: 'REALM_TRAPPED' });
        } else {
          expect(result.ok).toBe(true);
          if (!result.ok) return;
          expect(result.realm).toEqual(makeRealm());
          expect(result.realm.status).toBe('open');
          expect(result.characterLocation).toEqual({ characterId: 'actor_1', locationId: GATE_PROVINCE });
          expect(result.event).toMatchObject({
            type: 'realm_exited',
            budgetClass: 'public_command',
            payload: { reason: 'player' },
          });
        }
      },
    ), { seed: 20261220, numRuns: 100 });
  });

  it('property: no visitor survives past 12 months inside and the forced exit clears counters and restores the gate province', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: M7_REALM_MAX_STAY_MONTHS - 1 }),
      fc.integer({ min: 0, max: M7_REALM_MAX_TRAP_MONTHS }),
      fc.integer({ min: 0, max: M7_REALM_MAX_FAILS - 1 }),
      fc.integer({ min: 0, max: M7_REALM_TRIALS_TO_BLESSING }),
      fc.array(fc.tuple(
        fc.integer({ min: 0, max: 9_999 }),
        fc.integer({ min: 0, max: 9_999 }),
        fc.integer({ min: 0, max: 1 }),
      ), { minLength: 45, maxLength: 45 }),
      (startMonths, startTrap, startFails, startTrials, draws) => {
        const rng = new SequenceRng(draws.flatMap((entry) => [...entry]));
        const sim = makeSimulation({
          monthsInside: startMonths,
          trapMonths: startTrap,
          fails: startFails,
          trialPasses: startTrials,
        });
        let exitMonth: number | null = null;
        for (let step = 0; step < 13 && exitMonth === null; step += 1) {
          runMonth(sim, step, rng);
          const realm = sim.realms[0]!;
          expect(realm.monthsInside).toBeLessThanOrEqual(M7_REALM_MAX_STAY_MONTHS);
          if (realm.visitorCharacterId === null) exitMonth = step;
        }
        expect(exitMonth).not.toBeNull();
        expect(sim.realms[0]).toEqual(makeRealm());
        expect(sim.characters[0]!.locationId).toBe(GATE_PROVINCE);
        const exits = sim.events.filter((event) => event.type === 'realm_exited');
        expect(exits).toHaveLength(1);
        expect(['timeout', 'ejected']).toContain(eventReason(exits[0]!));
        if (startFails === 0 && exitMonth === M7_REALM_MAX_STAY_MONTHS - startMonths - 1) {
          expect(eventReason(exits[0]!)).toBe('timeout');
        }
        for (const event of sim.events.filter((candidate) => candidate.type === 'realm_trapped')) {
          const trapMonths = eventTrapMonths(event);
          expect(trapMonths).not.toBeNull();
          expect(trapMonths!).toBeGreaterThanOrEqual(1);
          expect(trapMonths!).toBeLessThanOrEqual(M7_REALM_MAX_TRAP_MONTHS);
        }
      },
    ), { seed: 20261221, numRuns: 80 });
  });

  it('property: three failed trials always eject and emit the failing outcome before the exit', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: M7_REALM_MAX_FAILS - 1 }),
      fc.integer({ min: 0, max: 4 }),
      fc.integer({ min: 0, max: M7_REALM_TRIALS_TO_BLESSING }),
      (startFails, startMonths, startTrials) => {
        const rng = new SequenceRng([1_500, 9_000, 1_500, 9_000, 1_500, 9_000, 1_500, 9_000]);
        const sim = makeSimulation({
          monthsInside: startMonths,
          fails: startFails,
          trialPasses: startTrials,
        });
        let months = 0;
        while (sim.realms[0]!.visitorCharacterId !== null && months < 8) {
          runMonth(sim, months, rng);
          months += 1;
        }
        expect(months).toBe(M7_REALM_MAX_FAILS - startFails);
        expect(sim.realms[0]).toEqual(makeRealm());
        expect(sim.characters[0]!.locationId).toBe(GATE_PROVINCE);
        const resolved = sim.events.filter((event) => event.type === 'realm_trial_resolved');
        expect(resolved).toHaveLength(M7_REALM_MAX_FAILS - startFails);
        expect(resolved.at(-1)).toMatchObject({ payload: { outcome: 'failed', fails: M7_REALM_MAX_FAILS } });
        const exit = sim.events.at(-1);
        expect(exit).toMatchObject({ type: 'realm_exited', payload: { reason: 'ejected' } });
      },
    ), { seed: 20261222, numRuns: 60 });
  });

  it('property: a visitor who died this month is exited as visitor_died without any draw or trial', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: M7_REALM_MAX_STAY_MONTHS }),
      fc.integer({ min: 0, max: M7_REALM_MAX_TRAP_MONTHS }),
      fc.integer({ min: 0, max: M7_REALM_TRIALS_TO_BLESSING }),
      fc.integer({ min: 0, max: M7_REALM_MAX_FAILS }),
      fc.integer({ min: 0, max: 10_000 }),
      (monthsInside, trapMonths, trialPasses, fails, monthIndex) => {
        const rng = new SequenceRng([]);
        const sim: RealmSimulation = {
          realms: [makeRealm({
            visitorCharacterId: 'actor_1',
            enteredMonthIndex: 0,
            monthsInside,
            trapMonths,
            trialPasses,
            fails,
          })],
          characters: [makeCharacter({ status: 'deceased', locationId: REALM_LOCATION })],
          artifacts: [],
          events: [],
        };
        runMonth(sim, monthIndex, rng);
        expect(rng.draws).toEqual([]);
        expect(sim.events).toEqual([expect.objectContaining({
          type: 'realm_exited',
          payload: expect.objectContaining({ reason: 'visitor_died' }),
        })]);
        expect(sim.realms[0]).toEqual(makeRealm());
        expect(sim.characters[0]!.locationId).toBe(GATE_PROVINCE);
      },
    ), { seed: 20261223, numRuns: 60 });
  });

  it('property: traps land in 1..2 and a trap-decrement month never draws or emits events', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: M7_REALM_TRAP_BP - 1 }),
      fc.integer({ min: 0, max: M7_REALM_MAX_TRAP_MONTHS - 1 }),
      fc.integer({ min: 0, max: M7_REALM_MAX_STAY_MONTHS - 2 }),
      (trapRoll, extra, monthsInside) => {
        const rng = new SequenceRng([trapRoll, extra]);
        const triggered = resolveRealmMonthly({
          monthIndex: 10,
          realms: [makeRealm({ visitorCharacterId: 'actor_1', enteredMonthIndex: 0, monthsInside })],
          ruins: [makeRuin()],
          artifacts: [],
          characters: [makeCharacter({ locationId: REALM_LOCATION })],
          artifactBlueprints: BLUEPRINTS,
          config: CONFIG,
          rng,
          deriveArtifactId: m7ArtifactId,
        });
        expect(triggered.realm).not.toBeNull();
        expect(triggered.events).toHaveLength(1);
        const trapMonths = triggered.realm!.trapMonths;
        expect(trapMonths).toBeGreaterThanOrEqual(1);
        expect(trapMonths).toBeLessThanOrEqual(M7_REALM_MAX_TRAP_MONTHS);
        expect(triggered.events[0]).toMatchObject({
          type: 'realm_trapped',
          budgetClass: 'realm_monthly',
          payload: { realmId: REALM_ID, visitorCharacterId: 'actor_1', trapMonths },
        });
        expect(triggered.realm!.monthsInside).toBe(monthsInside + 1);

        const decrementRng = new SequenceRng([]);
        const decremented = resolveRealmMonthly({
          monthIndex: 11,
          realms: [makeRealm({
            visitorCharacterId: 'actor_1',
            enteredMonthIndex: 0,
            monthsInside,
            trapMonths,
          })],
          ruins: [makeRuin()],
          artifacts: [],
          characters: [makeCharacter({ locationId: REALM_LOCATION })],
          artifactBlueprints: BLUEPRINTS,
          config: CONFIG,
          rng: decrementRng,
          deriveArtifactId: m7ArtifactId,
        });
        expect(decrementRng.draws).toEqual([]);
        expect(decremented.events).toEqual([]);
        expect(decremented.realm!.trapMonths).toBe(trapMonths - 1);
        expect(decremented.realm!.monthsInside).toBe(monthsInside + 1);
      },
    ), { seed: 20261224, numRuns: 60 });
  });

  it('property: a realm blesses its hidden relic at most once across repeated visits and arbitrary run lengths', () => {
    fc.assert(fc.property(
      fc.integer({ min: 3, max: 40 }),
      fc.array(fc.integer({ min: 0, max: 1 }), { minLength: 40, maxLength: 40 }),
      (totalMonths, padding) => {
        const drawBits: number[] = [];
        for (let index = 0; index < 200; index += 1) {
          drawBits.push(index % 2 === 0 ? 2_000 : padding[index % padding.length] === 1 ? 5_000 : 0);
        }
        const rng = new SequenceRng(drawBits);
        const sim: RealmSimulation = {
          realms: [makeRealm({ visitorCharacterId: 'visitor_0', enteredMonthIndex: 0 })],
          characters: [makeCharacter({ characterId: 'visitor_0', locationId: REALM_LOCATION })],
          artifacts: [],
          events: [],
        };
        let visitorSerial = 0;
        for (let month = 0; month < totalMonths; month += 1) {
          if (sim.realms[0]!.visitorCharacterId === null) {
            visitorSerial += 1;
            const visitorId = `visitor_${visitorSerial}`;
            sim.realms = [makeRealm({ visitorCharacterId: visitorId, enteredMonthIndex: month })];
            sim.characters = [makeCharacter({ characterId: visitorId, locationId: REALM_LOCATION })];
          }
          runMonth(sim, month, rng);
        }
        const recorded = sim.events.filter((event) => event.type === 'artifact_recorded');
        expect(recorded).toHaveLength(1);
        expect(sim.artifacts.filter((artifact) => artifact.blueprintId === HIDDEN_BLUEPRINT)).toHaveLength(1);
        const blessings = sim.events.filter((event) =>
          event.type === 'realm_trial_resolved' && event.payload.outcome === 'blessing');
        expect(blessings).toHaveLength(1);
      },
    ), { seed: 20261225, numRuns: 40 });
  });

  it('property: arbitrary draw sequences never record more than one artifact per realm and keep event shapes bounded', () => {
    let blessingRuns = 0;
    fc.assert(fc.property(
      fc.constantFrom('random', 'passing'),
      fc.array(fc.tuple(
        fc.integer({ min: 0, max: 9_999 }),
        fc.integer({ min: 0, max: 9_999 }),
      ), { minLength: 80, maxLength: 80 }),
      (mode, pairs) => {
        const values = mode === 'passing'
          ? Array.from({ length: 160 }, (_, index) => (index % 2 === 0 ? 2_000 : 0))
          : pairs.flatMap((pair) => [...pair]);
        const rng = new SequenceRng(values);
        const sim: RealmSimulation = {
          realms: [makeRealm({ visitorCharacterId: 'visitor_0', enteredMonthIndex: 0 })],
          characters: [makeCharacter({ characterId: 'visitor_0', locationId: REALM_LOCATION })],
          artifacts: [],
          events: [],
        };
        let visitorSerial = 0;
        for (let month = 0; month < 30; month += 1) {
          if (sim.realms[0]!.visitorCharacterId === null) {
            visitorSerial += 1;
            const visitorId = `visitor_${visitorSerial}`;
            sim.realms = [makeRealm({ visitorCharacterId: visitorId, enteredMonthIndex: month })];
            sim.characters = [makeCharacter({ characterId: visitorId, locationId: REALM_LOCATION })];
          }
          const eventsBefore = sim.events.length;
          runMonth(sim, month, rng);
          const monthEvents = sim.events.slice(eventsBefore);
          const trialCount = monthEvents.filter((event) => event.type === 'realm_trial_resolved').length;
          const trappedCount = monthEvents.filter((event) => event.type === 'realm_trapped').length;
          expect(trialCount).toBeLessThanOrEqual(1);
          expect(trappedCount).toBeLessThanOrEqual(1);
          expect(trialCount + trappedCount).toBeLessThanOrEqual(1);
          for (const event of monthEvents) {
            if (event.type === 'artifact_recorded') {
              expect(monthEvents.some((candidate) =>
                candidate.type === 'realm_trial_resolved' && candidate.payload.outcome === 'blessing')).toBe(true);
            }
          }
          if (sim.realms[0]!.visitorCharacterId === null) {
            expect(sim.realms[0]).toEqual(makeRealm());
            expect(sim.characters[0]!.locationId).toBe(GATE_PROVINCE);
          }
        }
        const recorded = sim.events.filter((event) => event.type === 'artifact_recorded');
        expect(recorded.length).toBeLessThanOrEqual(1);
        const realm = sim.realms[0]!;
        expect(realm.monthsInside).toBeLessThanOrEqual(M7_REALM_MAX_STAY_MONTHS);
        expect(realm.trapMonths).toBeLessThanOrEqual(M7_REALM_MAX_TRAP_MONTHS);
        expect(realm.trialPasses).toBeLessThanOrEqual(M7_REALM_TRIALS_TO_BLESSING);
        expect(realm.fails).toBeLessThanOrEqual(M7_REALM_MAX_FAILS);
        if (realm.visitorCharacterId === null) {
          expect(realm.monthsInside).toBe(0);
          expect(realm.trapMonths).toBe(0);
          expect(realm.trialPasses).toBe(0);
          expect(realm.fails).toBe(0);
        }
        if (sim.events.some((event) =>
          event.type === 'realm_trial_resolved' && event.payload.outcome === 'blessing')) {
          blessingRuns += 1;
        }
      },
    ), { seed: 20261226, numRuns: 30 });
    expect(blessingRuns).toBeGreaterThan(0);
  });

  it('property: a sealed realm rejects entry with REALM_SEALED and isolation flags open iff the gate ward is broken', () => {
    fc.assert(fc.property(
      fc.boolean(),
      fc.boolean(),
      fc.integer({ min: 0, max: 999 }),
      (open, wardBroken, population) => {
        const realm = makeRealm({ status: open ? 'open' : 'sealed' });
        const ruin = makeRuin({ wardBroken, status: wardBroken ? 'open' : 'sealed' });
        const enter = planEnterRealm(makeEnterInput({
          realms: [realm],
          ruins: [ruin],
          settlements: [makeSettlement({ settlementId: 'settle-b', population })],
          accounts: [makeAccount({ settlementId: 'settle-b', balance: 10 })],
          characters: [makeCharacter({ permissions: ['account.spend:settle-b'] })],
        }));
        if (open) {
          expect(enter.ok).toBe(true);
        } else {
          expect(enter).toEqual({ ok: false, code: 'REALM_SEALED' });
        }
        const violations = auditRealmIsolation({
          realms: [realm],
          ruins: [ruin],
          characters: [],
          goals: [],
          activities: [],
          contracts: [],
          config: CONFIG,
        });
        const mismatch = violations.some((violation) => violation.code === 'REALM_OPEN_WARD_MISMATCH');
        expect(mismatch).toBe(open !== wardBroken);
      },
    ), { seed: 20261227, numRuns: 40 });
  });

  it('property: isolation flags an occupant at a realm location exactly when a non-visitor stands there, and realm-bound matches visitor membership', () => {
    fc.assert(fc.property(
      fc.array(fc.constantFrom(GATE_PROVINCE, OTHER_PROVINCE, REALM_LOCATION), { minLength: 1, maxLength: 5 }),
      fc.integer({ min: 0, max: 1_000 }),
      (locations, visitorSeed) => {
        const ids = locations.map((_, index) => `character_${index}`);
        const visitorId = ids[visitorSeed % ids.length]!;
        const realms = [makeRealm({ visitorCharacterId: visitorId, enteredMonthIndex: 5, monthsInside: 1 })];
        const characters = locations.map((locationId, index) => ({
          characterId: ids[index]!,
          status: 'living' as const,
          locationId,
          activeActivityId: null,
          hasAcceptedContract: false,
        }));
        const input: RealmIsolationInput = {
          realms,
          ruins: [makeRuin()],
          characters,
          goals: [],
          activities: [],
          contracts: [],
          config: CONFIG,
        };
        const violations = auditRealmIsolation(input);
        const occupantExists = locations.some((locationId, index) =>
          locationId === REALM_LOCATION && ids[index] !== visitorId);
        expect(violations.some((violation) => violation.code === 'REALM_LOCATION_OCCUPIED_BY_NON_VISITOR'))
          .toBe(occupantExists);
        for (const id of ids) {
          expect(isRealmBound(realms, id)).toBe(id === visitorId);
        }
        expect(isRealmBound(realms, 'outsider')).toBe(false);
      },
    ), { seed: 20261228, numRuns: 80 });
  });

  it('property: isolation flags goal, activity and contract realm-location references exactly when present', () => {
    fc.assert(fc.property(
      fc.array(fc.constantFrom(GATE_PROVINCE, OTHER_PROVINCE, REALM_LOCATION), { minLength: 0, maxLength: 4 }),
      fc.array(fc.constantFrom(GATE_PROVINCE, OTHER_PROVINCE, REALM_LOCATION), { minLength: 0, maxLength: 4 }),
      fc.array(fc.constantFrom(GATE_PROVINCE, OTHER_PROVINCE, REALM_LOCATION), { minLength: 0, maxLength: 4 }),
      (goalRefs, activityRefs, contractRefs) => {
        const goals = goalRefs.map((ref, index) => ({
          goalId: `goal_${index}`,
          targetId: index % 2 === 0 ? ref : null,
          targetProvinceId: index % 2 === 0 ? null : ref,
        }));
        const activities = activityRefs.map((ref, index) => ({ activityId: `activity_${index}`, targetId: ref }));
        const contracts = contractRefs.map((ref, index) => ({
          contractId: `contract_${index}`,
          status: 'offered',
          recipientCharacterId: 'actor_2',
          targetProvinceId: ref,
        }));
        const violations = auditRealmIsolation({
          realms: [makeRealm({ visitorCharacterId: 'actor_1', enteredMonthIndex: 5, monthsInside: 1 })],
          ruins: [makeRuin()],
          characters: [
            {
              characterId: 'actor_1',
              status: 'living',
              locationId: REALM_LOCATION,
              activeActivityId: null,
              hasAcceptedContract: false,
            },
          ],
          goals,
          activities,
          contracts,
          config: CONFIG,
        });
        const expectedGoalRefs = goalRefs.filter((ref) => ref === REALM_LOCATION).length;
        const expectedActivityRefs = activityRefs.filter((ref) => ref === REALM_LOCATION).length;
        const expectedContractRefs = contractRefs.filter((ref) => ref === REALM_LOCATION).length;
        expect(violations.filter((violation) => violation.code === 'REALM_GOAL_REFERENCES_LOCATION'))
          .toHaveLength(expectedGoalRefs);
        expect(violations.filter((violation) => violation.code === 'REALM_ACTIVITY_REFERENCES_LOCATION'))
          .toHaveLength(expectedActivityRefs);
        expect(violations.filter((violation) => violation.code === 'REALM_CONTRACT_REFERENCES_LOCATION'))
          .toHaveLength(expectedContractRefs);
      },
    ), { seed: 20261229, numRuns: 60 });
  });

  it('property: enter_realm selects the max-population settlement with smallest id on ties, then checks authority and balance', () => {
    fc.assert(fc.property(
      fc.array(fc.tuple(
        fc.integer({ min: 0, max: 4 }),
        fc.integer({ min: 0, max: 500 }),
        fc.integer({ min: 0, max: 12 }),
      ), { minLength: 0, maxLength: 5 }),
      fc.array(fc.integer({ min: 0, max: 4 }), { minLength: 0, maxLength: 5 }),
      fc.integer({ min: 0, max: 2_000 }),
      (rows, permissionIndexes, foreignPopulation) => {
        const byId = new Map<string, { settlementId: string; population: number; balance: number }>();
        for (const [index, population, balance] of rows) {
          const settlementId = `settle-${index}`;
          if (!byId.has(settlementId)) byId.set(settlementId, { settlementId, population, balance });
        }
        const provinceSettlements = [...byId.values()];
        const actorPermissions = permissionIndexes.map((index) => `account.spend:settle-${index}`);
        const result = planEnterRealm(makeEnterInput({
          settlements: [
            ...provinceSettlements.map((settlement) => ({
              settlementId: settlement.settlementId,
              provinceId: GATE_PROVINCE,
              population: settlement.population,
            })),
            makeSettlement({
              settlementId: 'settle-foreign',
              provinceId: OTHER_PROVINCE,
              population: foreignPopulation,
            }),
          ],
          accounts: [
            ...provinceSettlements.map((settlement) => makeAccount({
              settlementId: settlement.settlementId,
              balance: settlement.balance,
            })),
            makeAccount({ settlementId: 'settle-foreign', balance: 100 }),
          ],
          characters: [makeCharacter({ permissions: actorPermissions })],
        }));
        let expected: { settlementId: string; population: number; balance: number } | null = null;
        for (const candidate of provinceSettlements) {
          if (expected === null
            || candidate.population > expected.population
            || (candidate.population === expected.population && candidate.settlementId < expected.settlementId)) {
            expected = candidate;
          }
        }
        if (expected === null) {
          expect(result).toEqual({ ok: false, code: 'REALM_GATE_AHEAD' });
          return;
        }
        if (!actorPermissions.includes(`account.spend:${expected.settlementId}`)) {
          expect(result).toEqual({ ok: false, code: 'NO_DEBIT_AUTHORITY' });
          return;
        }
        if (expected.balance < M7_REALM_ENTRY_COST_MATERIALS) {
          expect(result).toEqual({ ok: false, code: 'INSUFFICIENT_STOCK' });
          return;
        }
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.economyOperation).toEqual({
          kind: 'consumption',
          settlementId: expected.settlementId,
          resourceId: MATERIALS,
          amount: M7_REALM_ENTRY_COST_MATERIALS,
        });
        expect(result.event.payload.settlementId).toBe(expected.settlementId);
        expect(result.event.payload.costMaterials).toBe(M7_REALM_ENTRY_COST_MATERIALS);
        expect(result.realm.visitorCharacterId).toBe('actor_1');
        expect(result.realm.enteredMonthIndex).toBe(17);
      },
    ), { seed: 20261230, numRuns: 100 });
  });

  it('property: entry followed by leave round-trips to the gate province with the realm still open and cleared', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 500_000 }),
      fc.boolean(),
      (monthIndex, useSettlementLocation) => {
        const actorLocationId = useSettlementLocation ? 'settle-b' : GATE_PROVINCE;
        const entered = planEnterRealm(makeEnterInput({
          monthIndex,
          characters: [makeCharacter({ locationId: actorLocationId })],
        }));
        expect(entered.ok).toBe(true);
        if (!entered.ok) return;
        expect(entered.realm.visitorCharacterId).toBe('actor_1');
        expect(entered.realm.enteredMonthIndex).toBe(monthIndex);
        expect(entered.realm.status).toBe('open');
        expect(entered.characterLocation).toEqual({ characterId: 'actor_1', locationId: REALM_LOCATION });
        const left = planLeaveRealm({
          actingCharacterId: 'actor_1',
          realmId: REALM_ID,
          realms: [entered.realm],
          ruins: [makeRuin()],
        });
        expect(left.ok).toBe(true);
        if (!left.ok) return;
        expect(left.realm).toEqual(makeRealm());
        expect(left.characterLocation).toEqual({ characterId: 'actor_1', locationId: GATE_PROVINCE });
        expect(left.event).toMatchObject({
          type: 'realm_exited',
          budgetClass: 'public_command',
          payload: { reason: 'player' },
        });
      },
    ), { seed: 20261231, numRuns: 60 });
  });
});
