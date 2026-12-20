import { describe, expect, it } from 'vitest';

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
import { M7_RNG_STREAMS } from '../../../src/simulation/supernatural/streams';
import type {
  M7ArtifactCapability,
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
  type RealmIsolationActivity,
  type RealmIsolationCharacter,
  type RealmIsolationContract,
  type RealmIsolationGoal,
  type RealmIsolationInput,
  type RealmLeaveInput,
  type RealmMonthlyInput,
  type RealmRngSource,
  type RealmRuleConfig,
  type RealmSettlementProjection,
} from '../../../src/simulation/supernatural/realms';

const GATE_PROVINCE = 'shinobi-m1:location-hidden-leaf';
const OTHER_PROVINCE = 'shinobi-m1:location-river-crossing';
const REALM_ID = 'shinobi-m7:realm-ember-ward-test';
const GATE_RUIN_ID = 'ruin_gate_ember';
const REALM_LOCATION = 'shinobi-m7:realm-location-ember-ward';
const MATERIALS = M6_RESOURCE_IDS[1];
const HIDDEN_BLUEPRINT = 'shinobi-m7:artifact-ember-core';
const STREAM = M7_RNG_STREAMS.realm;

function makeConfig(overrides: Partial<RealmRuleConfig> = {}): RealmRuleConfig {
  return {
    trapBP: M7_REALM_TRAP_BP,
    trialBP: M7_REALM_TRIAL_BP,
    trialsToBlessing: M7_REALM_TRIALS_TO_BLESSING,
    maxFails: M7_REALM_MAX_FAILS,
    maxStayMonths: M7_REALM_MAX_STAY_MONTHS,
    maxTrapMonths: M7_REALM_MAX_TRAP_MONTHS,
    entryCostMaterials: M7_REALM_ENTRY_COST_MATERIALS,
    materialsResourceId: MATERIALS,
    ...overrides,
  };
}

const CONFIG = makeConfig();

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

const SETTLEMENTS: readonly RealmSettlementProjection[] = [
  makeSettlement({ settlementId: 'settle-a', population: 500 }),
  makeSettlement({ settlementId: 'settle-b', population: 900 }),
  makeSettlement({ settlementId: 'settle-c', provinceId: OTHER_PROVINCE, population: 5_000 }),
];
const ACCOUNTS: readonly RealmAccountProjection[] = [
  makeAccount({ settlementId: 'settle-a', balance: 10 }),
  makeAccount({ settlementId: 'settle-b', balance: 10 }),
  makeAccount({ settlementId: 'settle-c', balance: 99 }),
];

function makeEnterInput(overrides: Partial<RealmEnterInput> = {}): RealmEnterInput {
  return {
    monthIndex: 17,
    actingCharacterId: 'actor_1',
    realmId: REALM_ID,
    realms: [makeRealm()],
    ruins: [makeRuin()],
    characters: [makeCharacter()],
    settlements: SETTLEMENTS,
    accounts: ACCOUNTS,
    resolveProvinceId: (locationId) => (locationId === GATE_PROVINCE || locationId === OTHER_PROVINCE ? locationId : null),
    config: CONFIG,
    ...overrides,
  };
}

class ScriptedRng implements RealmRngSource {
  readonly draws: { stream: string; bound: number }[] = [];
  private readonly values: number[];

  constructor(values: readonly number[]) {
    this.values = [...values];
  }

  nextInt(stream: string, bound: number): number {
    this.draws.push({ stream, bound });
    const next = this.values.shift();
    if (next === undefined) throw new Error(`ScriptedRng exhausted at bound ${bound}`);
    if (!Number.isInteger(next) || next < 0 || next >= bound) throw new Error(`ScriptedRng value ${next} out of [0, ${bound})`);
    return next;
  }
}

function makeArtifactBlueprint(
  overrides: Partial<RealmArtifactBlueprintProjection> = {},
): RealmArtifactBlueprintProjection {
  return { blueprintId: HIDDEN_BLUEPRINT, bandBP: 600, capability: 'sealing', ...overrides };
}

function makeArtifact(overrides: Partial<M7SupernaturalArtifactView> = {}): M7SupernaturalArtifactView {
  return {
    artifactId: m7ArtifactId(HIDDEN_BLUEPRINT),
    blueprintId: HIDDEN_BLUEPRINT,
    status: 'intact',
    holder: { kind: 'character', id: 'actor_1' },
    provenance: [],
    ...overrides,
  };
}

function makeMonthlyInput(overrides: Partial<RealmMonthlyInput> = {}): RealmMonthlyInput {
  return {
    monthIndex: 20,
    realms: [makeRealm({ visitorCharacterId: 'actor_1', enteredMonthIndex: 10 })],
    ruins: [makeRuin()],
    artifacts: [],
    characters: [makeCharacter()],
    artifactBlueprints: [makeArtifactBlueprint()],
    config: CONFIG,
    rng: new ScriptedRng([1_500, 5_000]),
    deriveArtifactId: m7ArtifactId,
    ...overrides,
  };
}

describe('M7-C7 enter_realm pure rules', () => {
  it('enters an open unoccupied realm, paying materials from the most populous settlement account', () => {
    const result = planEnterRealm(makeEnterInput());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.realm).toEqual(makeRealm({
      visitorCharacterId: 'actor_1',
      enteredMonthIndex: 17,
      monthsInside: 0,
      trapMonths: 0,
      trialPasses: 0,
      fails: 0,
    }));
    expect(result.characterLocation).toEqual({ characterId: 'actor_1', locationId: REALM_LOCATION });
    expect(result.economyOperation).toEqual({
      kind: 'consumption',
      settlementId: 'settle-b',
      resourceId: MATERIALS,
      amount: 4,
    });
    expect(result.event).toEqual({
      type: 'realm_entered',
      budgetClass: 'public_command',
      participants: [
        { kind: 'character', id: 'actor_1' },
        { kind: 'realm', id: REALM_ID },
        { kind: 'settlement', id: 'settle-b' },
      ],
      payload: {
        realmId: REALM_ID,
        visitorCharacterId: 'actor_1',
        settlementId: 'settle-b',
        costMaterials: 4,
      },
    });
  });

  it('breaks equal-population ties by the smallest settlementId', () => {
    const settlements: readonly RealmSettlementProjection[] = [
      makeSettlement({ settlementId: 'settle-z', population: 900 }),
      makeSettlement({ settlementId: 'settle-a', population: 900 }),
      makeSettlement({ settlementId: 'settle-m', population: 400 }),
    ];
    const accounts: readonly RealmAccountProjection[] = [
      makeAccount({ settlementId: 'settle-z', balance: 10 }),
      makeAccount({ settlementId: 'settle-a', balance: 10 }),
      makeAccount({ settlementId: 'settle-m', balance: 10 }),
    ];
    const result = planEnterRealm(makeEnterInput({
      settlements,
      accounts,
      characters: [makeCharacter({ permissions: ['account.spend:settle-a'] })],
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.economyOperation.settlementId).toBe('settle-a');
    expect(result.event.payload.settlementId).toBe('settle-a');
  });

  it('resolves the actor location through the injected province mapping before matching the gate province', () => {
    const resolveProvinceId = (locationId: string): string | null => {
      if (locationId === 'settle-a') return GATE_PROVINCE;
      if (locationId === GATE_PROVINCE || locationId === OTHER_PROVINCE) return locationId;
      return null;
    };
    const result = planEnterRealm(makeEnterInput({
      characters: [makeCharacter({ locationId: 'settle-a' })],
      resolveProvinceId,
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.economyOperation.settlementId).toBe('settle-b');

    const wrong = planEnterRealm(makeEnterInput({
      characters: [makeCharacter({ locationId: 'somewhere-unknown' })],
      resolveProvinceId,
    }));
    expect(wrong).toEqual({ ok: false, code: 'NOT_AT_GATE_PROVINCE' });
  });

  it('ignores settlements in other provinces even when they are much larger', () => {
    const result = planEnterRealm(makeEnterInput({
      characters: [makeCharacter({ permissions: ['account.spend:settle-b', 'account.spend:settle-c'] })],
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.economyOperation.settlementId).toBe('settle-b');
  });

  it('rejects unknown realms with REALM_NOT_FOUND', () => {
    expect(planEnterRealm(makeEnterInput({ realmId: 'no-such-realm' })))
      .toEqual({ ok: false, code: 'REALM_NOT_FOUND' });
  });

  it('rejects sealed realms with REALM_SEALED even with every other precondition met', () => {
    expect(planEnterRealm(makeEnterInput({
      realms: [makeRealm({ status: 'sealed' })],
      ruins: [makeRuin({ status: 'sealed', wardBroken: false })],
    }))).toEqual({ ok: false, code: 'REALM_SEALED' });
  });

  it('rejects any occupied realm (target occupied or another realm occupied) with REALM_OCCUPIED', () => {
    const targetOccupied = planEnterRealm(makeEnterInput({
      realms: [makeRealm({ visitorCharacterId: 'someone_else' })],
    }));
    expect(targetOccupied).toEqual({ ok: false, code: 'REALM_OCCUPIED' });

    const otherRealm = makeRealm({
      realmId: 'shinobi-m7:realm-tide-mirror-test',
      blueprintId: 'shinobi-m7:realm-tide-mirror',
      gateRuinId: 'ruin_gate_tide',
      realmLocationId: 'shinobi-m7:realm-location-tide-mirror',
      visitorCharacterId: 'someone_else',
    });
    const otherOccupied = planEnterRealm(makeEnterInput({ realms: [makeRealm(), otherRealm] }));
    expect(otherOccupied).toEqual({ ok: false, code: 'REALM_OCCUPIED' });
  });

  it('rejects unavailable actors (dead, imprisoned, busy, accepted contract, already realm-bound)', () => {
    const cases: readonly Partial<RealmCharacterProjection>[] = [
      { status: 'deceased' },
      { imprisoned: true },
      { activeActivityId: 'activity_1' },
      { hasAcceptedContract: true },
    ];
    for (const override of cases) {
      expect(planEnterRealm(makeEnterInput({ characters: [makeCharacter(override)] })))
        .toEqual({ ok: false, code: 'CHARACTER_UNAVAILABLE' });
    }
    const missing = planEnterRealm(makeEnterInput({ characters: [] }));
    expect(missing).toEqual({ ok: false, code: 'CHARACTER_UNAVAILABLE' });

    const otherRealm = makeRealm({
      realmId: 'shinobi-m7:realm-tide-mirror-test',
      gateRuinId: 'ruin_gate_tide',
      realmLocationId: 'shinobi-m7:realm-location-tide-mirror',
      visitorCharacterId: 'actor_1',
    });
    expect(planEnterRealm(makeEnterInput({ realms: [makeRealm(), otherRealm] })))
      .toEqual({ ok: false, code: 'CHARACTER_UNAVAILABLE' });
  });

  it('rejects actors outside the gate ruin province with NOT_AT_GATE_PROVINCE', () => {
    expect(planEnterRealm(makeEnterInput({
      characters: [makeCharacter({ locationId: OTHER_PROVINCE })],
    }))).toEqual({ ok: false, code: 'NOT_AT_GATE_PROVINCE' });
  });

  it('rejects a gate province without a settlement materials account with REALM_GATE_AHEAD', () => {
    expect(planEnterRealm(makeEnterInput({ settlements: [], accounts: [] })))
      .toEqual({ ok: false, code: 'REALM_GATE_AHEAD' });
    expect(planEnterRealm(makeEnterInput({
      settlements: [makeSettlement()],
      accounts: [makeAccount({ resourceId: M6_RESOURCE_IDS[0] })],
    }))).toEqual({ ok: false, code: 'REALM_GATE_AHEAD' });
    expect(planEnterRealm(makeEnterInput({ ruins: [] })))
      .toEqual({ ok: false, code: 'REALM_GATE_AHEAD' });
  });

  it('requires account.spend:<selected settlement> before checking the balance', () => {
    const noAuthority = planEnterRealm(makeEnterInput({
      characters: [makeCharacter({ permissions: ['account.spend:settle-a', 'account.spend:settle-c'] })],
    }));
    expect(noAuthority).toEqual({ ok: false, code: 'NO_DEBIT_AUTHORITY' });

    const insufficient = planEnterRealm(makeEnterInput({
      accounts: [makeAccount({ balance: 3 })],
    }));
    expect(insufficient).toEqual({ ok: false, code: 'INSUFFICIENT_STOCK' });
  });
});

describe('M7-C7 leave_realm pure rules', () => {
  function makeLeaveInput(overrides: Partial<RealmLeaveInput> = {}): RealmLeaveInput {
    return {
      actingCharacterId: 'actor_1',
      realmId: REALM_ID,
      realms: [makeRealm({
        visitorCharacterId: 'actor_1',
        enteredMonthIndex: 4,
        monthsInside: 3,
        trapMonths: 0,
        trialPasses: 1,
        fails: 1,
      })],
      ruins: [makeRuin()],
      ...overrides,
    };
  }

  it('exits on the player request, clearing the visitor fields and restoring the gate province', () => {
    const result = planLeaveRealm(makeLeaveInput());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.realm).toEqual(makeRealm());
    expect(result.characterLocation).toEqual({ characterId: 'actor_1', locationId: GATE_PROVINCE });
    expect(result.event).toEqual({
      type: 'realm_exited',
      budgetClass: 'public_command',
      participants: [
        { kind: 'character', id: 'actor_1' },
        { kind: 'realm', id: REALM_ID },
      ],
      payload: { realmId: REALM_ID, visitorCharacterId: 'actor_1', reason: 'player' },
    });
  });

  it('refuses to leave while trapped', () => {
    expect(planLeaveRealm(makeLeaveInput({
      realms: [makeRealm({ visitorCharacterId: 'actor_1', enteredMonthIndex: 4, trapMonths: 2 })],
    }))).toEqual({ ok: false, code: 'REALM_TRAPPED' });
    expect(planLeaveRealm(makeLeaveInput({
      realms: [makeRealm({ visitorCharacterId: 'actor_1', enteredMonthIndex: 4, trapMonths: 1 })],
    }))).toEqual({ ok: false, code: 'REALM_TRAPPED' });
  });

  it('rejects actors who are not the realm visitor and unknown realms', () => {
    expect(planLeaveRealm(makeLeaveInput({ actingCharacterId: 'someone_else' })))
      .toEqual({ ok: false, code: 'NOT_REALM_VISITOR' });
    expect(planLeaveRealm(makeLeaveInput({ realms: [makeRealm()] })))
      .toEqual({ ok: false, code: 'NOT_REALM_VISITOR' });
    expect(planLeaveRealm(makeLeaveInput({ realmId: 'no-such-realm' })))
      .toEqual({ ok: false, code: 'REALM_NOT_FOUND' });
  });
});

describe('M7-C7 realm_monthly pure rules (M7-4)', () => {
  it('does nothing when no realm holds a visitor', () => {
    const result = resolveRealmMonthly(makeMonthlyInput({
      realms: [makeRealm()],
      rng: new ScriptedRng([]),
    }));
    expect(result).toEqual({ realm: null, characterLocation: null, artifact: null, events: [] });
  });

  it('draws a trap below the trap threshold and sets trapMonths to 1..2', () => {
    const rngTwo = new ScriptedRng([1_499, 1]);
    const resultTwo = resolveRealmMonthly(makeMonthlyInput({ rng: rngTwo }));
    expect(resultTwo.realm).toEqual(makeRealm({
      visitorCharacterId: 'actor_1',
      enteredMonthIndex: 10,
      monthsInside: 1,
      trapMonths: 2,
    }));
    expect(resultTwo.characterLocation).toBeNull();
    expect(resultTwo.artifact).toBeNull();
    expect(resultTwo.events).toEqual([{
      type: 'realm_trapped',
      budgetClass: 'realm_monthly',
      participants: [
        { kind: 'character', id: 'actor_1' },
        { kind: 'realm', id: REALM_ID },
      ],
      payload: { realmId: REALM_ID, visitorCharacterId: 'actor_1', trapMonths: 2 },
    }]);
    expect(rngTwo.draws).toEqual([
      { stream: STREAM, bound: 10_000 },
      { stream: STREAM, bound: 2 },
    ]);

    const rngOne = new ScriptedRng([0, 0]);
    const resultOne = resolveRealmMonthly(makeMonthlyInput({ rng: rngOne }));
    expect(resultOne.realm?.trapMonths).toBe(1);
    expect(resultOne.events[0]).toMatchObject({ type: 'realm_trapped', payload: { trapMonths: 1 } });
  });

  it('decrements a pending trap and skips trial and draws for that month', () => {
    const rng = new ScriptedRng([]);
    const result = resolveRealmMonthly(makeMonthlyInput({
      realms: [makeRealm({
        visitorCharacterId: 'actor_1',
        enteredMonthIndex: 10,
        monthsInside: 2,
        trapMonths: 2,
        trialPasses: 1,
        fails: 1,
      })],
      rng,
    }));
    expect(result.realm).toEqual(makeRealm({
      visitorCharacterId: 'actor_1',
      enteredMonthIndex: 10,
      monthsInside: 3,
      trapMonths: 1,
      trialPasses: 1,
      fails: 1,
    }));
    expect(result.events).toEqual([]);
    expect(rng.draws).toEqual([]);
  });

  it('resolves trials at the exact pass/fail boundary and the trap threshold boundary', () => {
    const passed = resolveRealmMonthly(makeMonthlyInput({ rng: new ScriptedRng([1_500, 5_000]) }));
    expect(passed.realm).toEqual(makeRealm({
      visitorCharacterId: 'actor_1',
      enteredMonthIndex: 10,
      monthsInside: 1,
      trialPasses: 1,
    }));
    expect(passed.events).toEqual([{
      type: 'realm_trial_resolved',
      budgetClass: 'realm_monthly',
      participants: [
        { kind: 'character', id: 'actor_1' },
        { kind: 'realm', id: REALM_ID },
      ],
      payload: { realmId: REALM_ID, visitorCharacterId: 'actor_1', outcome: 'passed', trialPasses: 1, fails: 0 },
    }]);

    const failed = resolveRealmMonthly(makeMonthlyInput({ rng: new ScriptedRng([1_500, 5_001]) }));
    expect(failed.realm).toEqual(makeRealm({
      visitorCharacterId: 'actor_1',
      enteredMonthIndex: 10,
      monthsInside: 1,
      fails: 1,
    }));
    expect(failed.events).toEqual([{
      type: 'realm_trial_resolved',
      budgetClass: 'realm_monthly',
      participants: [
        { kind: 'character', id: 'actor_1' },
        { kind: 'realm', id: REALM_ID },
      ],
      payload: { realmId: REALM_ID, visitorCharacterId: 'actor_1', outcome: 'failed', trialPasses: 0, fails: 1 },
    }]);

    const trapped = resolveRealmMonthly(makeMonthlyInput({ rng: new ScriptedRng([1_499, 0]) }));
    expect(trapped.events.map((event) => event.type)).toEqual(['realm_trapped']);
  });

  it('grants the hidden relic on the third trial pass as a blessing outcome and a recorded artifact', () => {
    const result = resolveRealmMonthly(makeMonthlyInput({
      monthIndex: 33,
      realms: [makeRealm({
        visitorCharacterId: 'actor_1',
        enteredMonthIndex: 20,
        monthsInside: 5,
        trialPasses: 2,
      })],
      rng: new ScriptedRng([2_000, 3_000]),
    }));
    const artifactId = m7ArtifactId(HIDDEN_BLUEPRINT);
    expect(result.realm).toEqual(makeRealm({
      visitorCharacterId: 'actor_1',
      enteredMonthIndex: 20,
      monthsInside: 6,
      trialPasses: 3,
    }));
    expect(result.artifact).toEqual({
      artifactId,
      blueprintId: HIDDEN_BLUEPRINT,
      bandBP: 600,
      capability: 'sealing' as M7ArtifactCapability,
      holder: { kind: 'character', id: 'actor_1' },
      provenanceEntry: {
        monthIndex: 33,
        kind: 'recorded',
        fromRef: { kind: 'none', id: null },
        toRef: { kind: 'character', id: 'actor_1' },
      },
    });
    expect(result.events).toEqual([
      {
        type: 'realm_trial_resolved',
        budgetClass: 'realm_monthly',
        participants: [
          { kind: 'character', id: 'actor_1' },
          { kind: 'realm', id: REALM_ID },
        ],
        payload: { realmId: REALM_ID, visitorCharacterId: 'actor_1', outcome: 'blessing', trialPasses: 3, fails: 0 },
      },
      {
        type: 'artifact_recorded',
        budgetClass: 'realm_monthly',
        participants: [
          { kind: 'artifact', id: artifactId },
          { kind: 'character', id: 'actor_1' },
        ],
        payload: {
          artifactId,
          blueprintId: HIDDEN_BLUEPRINT,
          origin: 'realm_blessing',
          holderRef: { kind: 'character', id: 'actor_1' },
          bandBP: 600,
          capability: 'sealing',
        },
      },
    ]);
  });

  it('never grants a relic when the realm has no hidden blueprint, the blueprint already has an instance, or the trial is already blessed', () => {
    const noHidden = resolveRealmMonthly(makeMonthlyInput({
      realms: [makeRealm({
        visitorCharacterId: 'actor_1',
        enteredMonthIndex: 20,
        monthsInside: 5,
        trialPasses: 2,
        hiddenRelicBlueprintId: null,
      })],
      rng: new ScriptedRng([2_000, 3_000]),
    }));
    expect(noHidden.artifact).toBeNull();
    expect(noHidden.events.map((event) => event.type)).toEqual(['realm_trial_resolved']);
    expect(noHidden.events[0]).toMatchObject({ payload: { outcome: 'passed', trialPasses: 3 } });

    const existing = resolveRealmMonthly(makeMonthlyInput({
      realms: [makeRealm({
        visitorCharacterId: 'actor_1',
        enteredMonthIndex: 20,
        monthsInside: 5,
        trialPasses: 2,
      })],
      artifacts: [makeArtifact()],
      rng: new ScriptedRng([2_000, 3_000]),
    }));
    expect(existing.artifact).toBeNull();
    expect(existing.events.map((event) => event.type)).toEqual(['realm_trial_resolved']);
    expect(existing.events[0]).toMatchObject({ payload: { outcome: 'passed', trialPasses: 3 } });

    const alreadyBlessed = resolveRealmMonthly(makeMonthlyInput({
      realms: [makeRealm({
        visitorCharacterId: 'actor_1',
        enteredMonthIndex: 20,
        monthsInside: 7,
        trialPasses: 3,
      })],
      artifacts: [makeArtifact()],
      rng: new ScriptedRng([2_000, 3_000]),
    }));
    expect(alreadyBlessed.realm?.trialPasses).toBe(3);
    expect(alreadyBlessed.artifact).toBeNull();
    expect(alreadyBlessed.events.map((event) => event.type)).toEqual(['realm_trial_resolved']);
    expect(alreadyBlessed.events[0]).toMatchObject({ payload: { outcome: 'passed', trialPasses: 3 } });
  });

  it('forces a timeout exit at 12 months inside after resolving the final month and restores the gate province', () => {
    const result = resolveRealmMonthly(makeMonthlyInput({
      monthIndex: 40,
      realms: [makeRealm({
        visitorCharacterId: 'actor_1',
        enteredMonthIndex: 28,
        monthsInside: 11,
        trialPasses: 1,
      })],
      rng: new ScriptedRng([2_000, 5_000]),
    }));
    expect(result.realm).toEqual(makeRealm());
    expect(result.characterLocation).toEqual({ characterId: 'actor_1', locationId: GATE_PROVINCE });
    expect(result.artifact).toBeNull();
    expect(result.events.map((event) => event.type)).toEqual(['realm_trial_resolved', 'realm_exited']);
    expect(result.events[0]).toMatchObject({ payload: { outcome: 'passed', trialPasses: 2 } });
    expect(result.events[1]).toEqual({
      type: 'realm_exited',
      budgetClass: 'realm_monthly',
      participants: [
        { kind: 'character', id: 'actor_1' },
        { kind: 'realm', id: REALM_ID },
      ],
      payload: { realmId: REALM_ID, visitorCharacterId: 'actor_1', reason: 'timeout' },
    });
  });

  it('appends realm_exited timeout after a trap drawn in the twelfth month', () => {
    const result = resolveRealmMonthly(makeMonthlyInput({
      realms: [makeRealm({
        visitorCharacterId: 'actor_1',
        enteredMonthIndex: 28,
        monthsInside: 11,
      })],
      rng: new ScriptedRng([100, 1]),
    }));
    expect(result.events.map((event) => event.type)).toEqual(['realm_trapped', 'realm_exited']);
    expect(result.events[1]).toMatchObject({ payload: { reason: 'timeout' } });
    expect(result.realm).toEqual(makeRealm());
    expect(result.characterLocation).toEqual({ characterId: 'actor_1', locationId: GATE_PROVINCE });
  });

  it('ejects on the third failed trial, still emitting the failed trial outcome first', () => {
    const result = resolveRealmMonthly(makeMonthlyInput({
      realms: [makeRealm({
        visitorCharacterId: 'actor_1',
        enteredMonthIndex: 20,
        monthsInside: 4,
        fails: 2,
      })],
      rng: new ScriptedRng([2_000, 7_000]),
    }));
    expect(result.realm).toEqual(makeRealm());
    expect(result.characterLocation).toEqual({ characterId: 'actor_1', locationId: GATE_PROVINCE });
    expect(result.events.map((event) => event.type)).toEqual(['realm_trial_resolved', 'realm_exited']);
    expect(result.events[0]).toMatchObject({
      payload: { outcome: 'failed', trialPasses: 0, fails: 3 },
    });
    expect(result.events[1]).toMatchObject({ payload: { reason: 'ejected' } });
  });

  it('forces visitor_died without drawing when the visitor died in the same month', () => {
    const rng = new ScriptedRng([]);
    const result = resolveRealmMonthly(makeMonthlyInput({
      realms: [makeRealm({
        visitorCharacterId: 'actor_1',
        enteredMonthIndex: 28,
        monthsInside: 11,
        trapMonths: 2,
      })],
      characters: [makeCharacter({ status: 'deceased', locationId: REALM_LOCATION })],
      rng,
    }));
    expect(result.realm).toEqual(makeRealm());
    expect(result.characterLocation).toEqual({ characterId: 'actor_1', locationId: GATE_PROVINCE });
    expect(result.artifact).toBeNull();
    expect(result.events).toEqual([{
      type: 'realm_exited',
      budgetClass: 'realm_monthly',
      participants: [
        { kind: 'character', id: 'actor_1' },
        { kind: 'realm', id: REALM_ID },
      ],
      payload: { realmId: REALM_ID, visitorCharacterId: 'actor_1', reason: 'visitor_died' },
    }]);
    expect(rng.draws).toEqual([]);
  });

  it('handles a missing visitor projection as visitor_died and exits states already at a forced-exit boundary without drawing', () => {
    const missing = resolveRealmMonthly(makeMonthlyInput({
      characters: [],
      rng: new ScriptedRng([]),
    }));
    expect(missing.events).toHaveLength(1);
    expect(missing.events[0]).toMatchObject({ type: 'realm_exited', payload: { reason: 'visitor_died' } });

    const boundaryTimeout = resolveRealmMonthly(makeMonthlyInput({
      realms: [makeRealm({ visitorCharacterId: 'actor_1', enteredMonthIndex: 0, monthsInside: 12 })],
      rng: new ScriptedRng([]),
    }));
    expect(boundaryTimeout.events).toEqual([expect.objectContaining({
      type: 'realm_exited',
      payload: expect.objectContaining({ reason: 'timeout' }),
    })]);

    const boundaryEjected = resolveRealmMonthly(makeMonthlyInput({
      realms: [makeRealm({ visitorCharacterId: 'actor_1', enteredMonthIndex: 0, monthsInside: 1, fails: 3 })],
      rng: new ScriptedRng([]),
    }));
    expect(boundaryEjected.events).toEqual([expect.objectContaining({
      type: 'realm_exited',
      payload: expect.objectContaining({ reason: 'ejected' }),
    })]);
  });
});

describe('M7-C7 realm isolation projection', () => {
  it('marks only the realm visitor as realm-bound', () => {
    const realms = [
      makeRealm({ visitorCharacterId: 'actor_1' }),
      makeRealm({
        realmId: 'shinobi-m7:realm-tide-mirror-test',
        realmLocationId: 'shinobi-m7:realm-location-tide-mirror',
        status: 'sealed',
      }),
    ];
    expect(isRealmBound(realms, 'actor_1')).toBe(true);
    expect(isRealmBound(realms, 'actor_2')).toBe(false);
    expect(isRealmBound([makeRealm()], 'actor_1')).toBe(false);
  });

  function makeIsolationInput(overrides: Partial<RealmIsolationInput> = {}): RealmIsolationInput {
    const realm = makeRealm({ visitorCharacterId: 'actor_1', enteredMonthIndex: 5, monthsInside: 2 });
    return {
      realms: [realm],
      ruins: [makeRuin()],
      characters: [
        {
          characterId: 'actor_1',
          status: 'living',
          locationId: REALM_LOCATION,
          activeActivityId: null,
          hasAcceptedContract: false,
        },
        {
          characterId: 'actor_2',
          status: 'living',
          locationId: OTHER_PROVINCE,
          activeActivityId: null,
          hasAcceptedContract: false,
        },
      ],
      goals: [{ goalId: 'goal_1', targetId: null, targetProvinceId: OTHER_PROVINCE }],
      activities: [{ activityId: 'activity_1', targetId: OTHER_PROVINCE }],
      contracts: [{
        contractId: 'contract_1',
        status: 'accepted',
        recipientCharacterId: 'actor_2',
        targetProvinceId: OTHER_PROVINCE,
      }] as readonly RealmIsolationContract[],
      config: CONFIG,
      ...overrides,
    };
  }

  const makeIsolationCharacter = (overrides: Partial<RealmIsolationCharacter> = {}): RealmIsolationCharacter => ({
    characterId: 'actor_2',
    status: 'living',
    locationId: REALM_LOCATION,
    activeActivityId: null,
    hasAcceptedContract: false,
    ...overrides,
  });

  it('accepts a fully isolated state', () => {
    expect(auditRealmIsolation(makeIsolationInput())).toEqual([]);
  });

  it('reports second characters at a realm location and any goal/activity/contract location reference', () => {
    const secondCharacter = auditRealmIsolation(makeIsolationInput({
      characters: [
        ...makeIsolationInput().characters,
        makeIsolationCharacter(),
      ],
    }));
    expect(secondCharacter.map((violation) => violation.code)).toEqual(['REALM_LOCATION_OCCUPIED_BY_NON_VISITOR']);

    const goals: readonly RealmIsolationGoal[] = [
      { goalId: 'goal_1', targetId: REALM_LOCATION, targetProvinceId: null },
      { goalId: 'goal_2', targetId: null, targetProvinceId: REALM_LOCATION },
    ];
    expect(auditRealmIsolation(makeIsolationInput({ goals })).map((violation) => violation.code))
      .toEqual(['REALM_GOAL_REFERENCES_LOCATION', 'REALM_GOAL_REFERENCES_LOCATION']);

    const activities: readonly RealmIsolationActivity[] = [{ activityId: 'activity_1', targetId: REALM_LOCATION }];
    expect(auditRealmIsolation(makeIsolationInput({ activities })).map((violation) => violation.code))
      .toEqual(['REALM_ACTIVITY_REFERENCES_LOCATION']);

    const contracts: readonly RealmIsolationContract[] = [{
      contractId: 'contract_1',
      status: 'offered',
      recipientCharacterId: 'actor_2',
      targetProvinceId: REALM_LOCATION,
    }];
    expect(auditRealmIsolation(makeIsolationInput({ contracts })).map((violation) => violation.code))
      .toEqual(['REALM_CONTRACT_REFERENCES_LOCATION']);
  });

  it('reports realm status, gate ruin, visitor and counter invariant breaks', () => {
    expect(auditRealmIsolation(makeIsolationInput({
      realms: [makeRealm({ visitorCharacterId: 'actor_1', enteredMonthIndex: 5, status: 'sealed' })],
    })).map((violation) => violation.code)).toEqual(['REALM_OPEN_WARD_MISMATCH']);

    expect(auditRealmIsolation(makeIsolationInput({ ruins: [] })).map((violation) => violation.code))
      .toContain('REALM_GATE_RUIN_MISSING');

    expect(auditRealmIsolation(makeIsolationInput({
      characters: [
        { ...makeIsolationInput().characters[0]!, status: 'deceased' },
        ...makeIsolationInput().characters.slice(1),
      ],
    })).map((violation) => violation.code)).toEqual(['REALM_VISITOR_NOT_LIVING']);

    expect(auditRealmIsolation(makeIsolationInput({
      characters: [
        { ...makeIsolationInput().characters[0]!, locationId: OTHER_PROVINCE, activeActivityId: 'activity_1', hasAcceptedContract: true },
        ...makeIsolationInput().characters.slice(1),
      ],
    })).map((violation) => violation.code)).toEqual([
      'REALM_VISITOR_WRONG_LOCATION',
      'REALM_VISITOR_ACTIVE_ACTIVITY',
      'REALM_VISITOR_ACCEPTED_CONTRACT',
    ]);

    expect(auditRealmIsolation(makeIsolationInput({
      realms: [
        makeRealm({ visitorCharacterId: 'actor_1', enteredMonthIndex: 5 }),
        makeRealm({
          realmId: 'shinobi-m7:realm-tide-mirror-test',
          realmLocationId: 'shinobi-m7:realm-location-tide-mirror',
          visitorCharacterId: 'actor_2',
          enteredMonthIndex: 5,
        }),
      ],
    })).map((violation) => violation.code)).toContain('REALM_MULTIPLE_VISITORS');

    expect(auditRealmIsolation(makeIsolationInput({
      realms: [makeRealm({ visitorCharacterId: null, enteredMonthIndex: 5, monthsInside: 1 })],
    })).map((violation) => violation.code)).toContain('REALM_COUNTERS_WITHOUT_VISITOR');

    expect(auditRealmIsolation(makeIsolationInput({
      realms: [makeRealm({ visitorCharacterId: 'actor_1', enteredMonthIndex: 5, monthsInside: 13, trapMonths: 3, trialPasses: 4, fails: 4 })],
    })).map((violation) => violation.code)).toEqual(['REALM_COUNTER_OUT_OF_RANGE']);

    expect(auditRealmIsolation(makeIsolationInput({
      realms: [makeRealm({ visitorCharacterId: 'actor_1', enteredMonthIndex: null, monthsInside: 1 })],
    })).map((violation) => violation.code)).toEqual(['REALM_COUNTER_OUT_OF_RANGE']);
  });
});
