import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  advanceM7Month,
  executeM7Command,
  type M7ArchiveBudgetContext,
  type M7CommandOutcome,
} from '../../src/simulation/core/m7Engine';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { createM7WorldStateSchema, hashM7WorldState } from '../../src/simulation/core/m7State';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { rngSnapshotSchema, splitmix64Next } from '../../src/simulation/core/rng';
import { M6_EVENT_BUDGET_CLASSES } from '../../src/simulation/core/m6Types';
import { M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP } from '../../src/simulation/core/m5Types';
import {
  m7GoalId,
  type M7ArchiveEvent,
  type M7WorldState,
} from '../../src/simulation/core/m7Types';
import { M7_PACT_KINDS } from '../../src/simulation/supernatural/types';
import type { M7BudgetClass, M7BudgetEmission, M7BudgetSource } from '../../src/simulation/core/m7Budget';
import {
  listArtifacts,
  listBreakthroughs,
  listCreatures,
  listPacts,
  listRealms,
  listRuins,
} from '../../src/simulation/core/m7Queries';
import { derivePoliticsAuthority } from '../../src/simulation/politics/authority';

const REGISTRY = createM7ContentRegistry();
const PACK = m7Content(REGISTRY);
const SCHEMA = createM7WorldStateSchema(PACK);
const SETTLEMENT_IDS = ['shinobi-m3:settlement-s1', 'shinobi-m3:settlement-s2', 'shinobi-m3:settlement-s3',
  'shinobi-m3:settlement-s4', 'shinobi-m3:settlement-s5', 'shinobi-m3:settlement-s6'] as const;

function freshWorld(seed: string): M7WorldState {
  const state = createM7World({ seed, registry: REGISTRY });
  expect(SCHEMA.safeParse(state).success).toBe(true);
  return state;
}

function contractFactsFor(state: M7WorldState): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
}

function currentArchive(state: M7WorldState): M7ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m7-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const fieldsOf = (event: M7ArchiveEvent): { budgetClass: string; commandExecutionId: string | null } | null => {
    const candidate = event as { readonly budgetClass?: unknown; readonly commandExecutionId?: unknown };
    if (typeof candidate.budgetClass !== 'string') return null;
    return {
      budgetClass: candidate.budgetClass,
      commandExecutionId: typeof candidate.commandExecutionId === 'string' ? candidate.commandExecutionId : null,
    };
  };
  const groups = new Map<string, M7ArchiveEvent[]>();
  for (const event of current) {
    const entry = fieldsOf(event);
    if (!entry || entry.commandExecutionId === null) continue;
    const group = groups.get(entry.commandExecutionId) ?? [];
    group.push(event);
    groups.set(entry.commandExecutionId, group);
  }
  const emissions: M7BudgetEmission[] = [];
  for (const event of current) {
    const entry = fieldsOf(event);
    if (!entry || !(M6_EVENT_BUDGET_CLASSES as readonly string[]).includes(entry.budgetClass)) continue;
    const payload = (event as { readonly payload?: Record<string, unknown> }).payload;
    let source: M7BudgetSource;
    if (entry.commandExecutionId === null) {
      source = entry.budgetClass === 'migration' ? 'migration' : 'initialization';
    } else if (entry.commandExecutionId === monthlyId) {
      source = 'advance';
    } else if (entry.budgetClass === 'player_action') {
      source = 'player_action_command';
    } else if (entry.budgetClass === 'sandbox') {
      source = 'sandbox_command';
    } else if (entry.budgetClass === 'captivity') {
      source = 'captivity_command';
    } else if (groups.get(entry.commandExecutionId)?.some((candidate) => candidate.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    const contractParticipant = ((event as { readonly participants?: readonly { readonly kind?: string; readonly id?: string }[] }).participants ?? [])
      .find((participant) => participant.kind === 'contract' && typeof participant.id === 'string');
    emissions.push({
      budgetClass: entry.budgetClass as M7BudgetClass,
      source,
      commandExecutionId: entry.commandExecutionId,
      contractId: entry.budgetClass === 'contract_monthly'
        ? (contractParticipant?.id ?? (typeof payload?.contractId === 'string' ? payload.contractId : null))
        : null,
      settlementId: entry.budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
        ? (typeof payload?.settlementId === 'string' ? payload.settlementId : null)
        : null,
    });
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state) as M7ArchiveBudgetContext['contractFactsById'],
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents: 0,
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

function nextArchive(state: M7WorldState): M7ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state) as M7ArchiveBudgetContext['contractFactsById'],
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function actorOf(state: M7WorldState): string {
  const actor = state.politics.controlledCharacterId;
  if (actor === null) throw new Error('M7 property world has no controlled character');
  return actor;
}

function permissionsOf(state: M7WorldState, characterId: string): readonly string[] {
  return derivePoliticsAuthority({
    politics: state.politics,
    characters: state.characters.map((character) => ({
      characterId: character.characterId,
      status: character.status,
      birthMonthIndex: character.birthMonthIndex,
    })),
    characterId: characterId as Parameters<typeof derivePoliticsAuthority>[0]['characterId'],
    monthIndex: state.clock.monthIndex,
  }).permissions;
}

function spenderFor(state: M7WorldState, settlementId: string): string {
  for (const character of state.characters) {
    if (character.status !== 'living') continue;
    if (permissionsOf(state, character.characterId).includes(`account.spend:${settlementId}`)) return character.characterId;
  }
  throw new Error(`no spender for ${settlementId}`);
}

function spendableSettlement(state: M7WorldState, characterId: string): string {
  const permissions = permissionsOf(state, characterId);
  const settlementId = SETTLEMENT_IDS.find((id) => permissions.includes(`account.spend:${id}`));
  if (settlementId === undefined) throw new Error(`no spendable settlement for ${characterId}`);
  return settlementId;
}

function setLifeRoll(state: M7WorldState, characterId: string, predicate: (roll: number) => boolean): void {
  let encoded: string | null = null;
  for (let candidate = 1n; candidate < 2_000_000n && encoded === null; candidate += 1n) {
    const next = splitmix64Next(candidate);
    const value = Number(next.value >> 11n);
    if (predicate(value % 10_000)) encoded = candidate.toString(16).padStart(16, '0');
  }
  if (encoded === null) throw new Error(`no life roll state for ${characterId}`);
  state.rng = rngSnapshotSchema.parse({
    ...state.rng,
    streams: { ...state.rng.streams, [`character.life.${characterId}`]: encoded },
  });
}

function forceMortality(state: M7WorldState, dyingCharacterIds: readonly string[]): void {
  const dying = new Set(dyingCharacterIds);
  for (const character of state.characters) {
    setLifeRoll(state, character.characterId, (roll) => dying.has(character.characterId) ? roll < 50 : roll >= 9_000);
  }
}

function openRuinInStage(state: M7WorldState, ruinId: string): void {
  state.supernatural.ruins = state.supernatural.ruins.map((ruin) => ruin.ruinId === ruinId
    ? { ...ruin, status: 'open' as const, wardBroken: true }
    : ruin);
  state.supernatural.realms = state.supernatural.realms.map((realm) => realm.gateRuinId === ruinId
    ? { ...realm, status: 'open' as const }
    : realm);
}

function moveArtifactToCharacter(state: M7WorldState, artifactId: string, characterId: string): void {
  const artifact = state.supernatural.artifacts.find((candidate) => candidate.artifactId === artifactId);
  if (!artifact) throw new Error(`artifact ${artifactId} not found`);
  const fromRef = artifact.holder;
  if (fromRef.kind === 'ruin' && fromRef.id !== null) {
    state.supernatural.ruins = state.supernatural.ruins.map((ruin) => ruin.ruinId === fromRef.id
      ? { ...ruin, heldArtifactId: null }
      : ruin);
  }
  const nextSequence = state.eventSequence + 1;
  artifact.holder = { kind: 'character', id: characterId };
  artifact.provenance = [...artifact.provenance, {
    monthIndex: state.clock.monthIndex,
    eventId: formatSequenceId('evt', nextSequence) as never,
    kind: 'gifted',
    fromRef,
    toRef: { kind: 'character', id: characterId },
  }];
}

function stageVisitorInRealm(state: M7WorldState, realmId: string, characterId: string): void {
  state.supernatural.realms = state.supernatural.realms.map((realm) => realm.realmId === realmId
    ? {
      ...realm,
      status: 'open' as const,
      visitorCharacterId: characterId,
      enteredMonthIndex: state.clock.monthIndex,
      monthsInside: 0,
      trapMonths: 0,
      trialPasses: 0,
      fails: 0,
    }
    : realm);
  const realm = state.supernatural.realms.find((candidate) => candidate.realmId === realmId)!;
  const gateRuin = state.supernatural.ruins.find((candidate) => candidate.ruinId === realm.gateRuinId)!;
  if (!gateRuin.wardBroken) openRuinInStage(state, gateRuin.ruinId);
  state.characters.find((character) => character.characterId === characterId)!.locationId = realm.realmLocationId;
}

function assertValid(state: M7WorldState, context: string): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(`${context}: ${parsed.error.issues.slice(0, 6).map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; ')}`);
  }
}

// ---------------------------------------------------------------------------
// Property 1: arbitrary command / advance sequences preserve I-01..I-16
// ---------------------------------------------------------------------------

interface PropertyStep {
  readonly action: number;
  readonly approach: number;
  readonly choice: number;
}

interface PropertyScenario {
  readonly seedInt: number;
  readonly moveTo: number;
  readonly openRuin: boolean;
  readonly steps: readonly PropertyStep[];
}

const coverage = {
  appliedKinds: new Set<string>(),
  rejectedCodes: new Set<string>(),
  events: new Set<string>(),
};

function buildStepOutcome(
  state: M7WorldState,
  step: PropertyStep,
  label: string,
): { readonly outcome: M7CommandOutcome; readonly commandId: string } {
  const actor = actorOf(state);
  const actorRecord = state.characters.find((character) => character.characterId === actor)!;
  const sortedRuins = [...state.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId));
  const sortedCreatures = [...state.supernatural.creatures].sort((left, right) => compareStableIds(left.creatureId, right.creatureId));
  const sortedRealms = [...state.supernatural.realms].sort((left, right) => compareStableIds(left.realmId, right.realmId));
  const sortedArtifacts = [...state.supernatural.artifacts].sort((left, right) => compareStableIds(left.artifactId, right.artifactId));
  const sortedPacts = [...state.supernatural.pacts].sort((left, right) => compareStableIds(left.pactId, right.pactId));
  const livingCharacters = state.characters.filter((character) => character.status === 'living');
  const commandId = `prop-${label}`;
  switch (step.action % 8) {
    case 0: {
      const home = sortedRuins.find((ruin) => ruin.provinceId === actorRecord.locationId) ?? sortedRuins[step.choice % sortedRuins.length]!;
      return {
        commandId,
        outcome: executeM7Command(state, {
          commandId, actorId: actor, expectedRevision: state.revision, kind: 'explore_ruin',
          payload: { actingCharacterId: actor, ruinId: home.ruinId, approach: step.approach % 2 === 0 ? 'cautious' : 'bold' },
        }, currentArchive(state)),
      };
    }
    case 1: {
      const here = sortedCreatures.find((creature) => creature.provinceId === actorRecord.locationId) ?? sortedCreatures[step.choice % sortedCreatures.length]!;
      return {
        commandId,
        outcome: executeM7Command(state, {
          commandId, actorId: actor, expectedRevision: state.revision, kind: 'confront_creature',
          payload: { actingCharacterId: actor, creatureId: here.creatureId, approach: step.approach % 2 === 0 ? 'drive_off' : 'slay' },
        }, currentArchive(state)),
      };
    }
    case 2: {
      const settlementId = SETTLEMENT_IDS.find((id) => permissionsOf(state, actor).includes(`account.spend:${id}`))
        ?? SETTLEMENT_IDS[step.choice % SETTLEMENT_IDS.length]!;
      const openRuin = sortedRuins.find((ruin) => ruin.wardBroken);
      const pactReadyCreature = sortedCreatures.find((creature) =>
        creature.status === 'active' && creature.goals.some((goal) => goal.kind === 'seek_pact'));
      let kind = M7_PACT_KINDS[step.choice % M7_PACT_KINDS.length]!;
      let patronRef: { kind: 'creature' | 'ruin' | 'realm'; id: string };
      if (openRuin !== undefined) {
        kind = 'spirit_covenant';
        patronRef = { kind: 'ruin', id: openRuin.ruinId };
      } else if (pactReadyCreature !== undefined) {
        kind = 'beast_bond';
        patronRef = { kind: 'creature', id: pactReadyCreature.creatureId };
      } else if (PACK.pactRule(kind).patronKind === 'ruin') {
        patronRef = { kind: 'ruin', id: sortedRuins[step.choice % sortedRuins.length]!.ruinId };
      } else if (PACK.pactRule(kind).patronKind === 'creature') {
        patronRef = { kind: 'creature', id: sortedCreatures[step.choice % sortedCreatures.length]!.creatureId };
      } else {
        patronRef = { kind: 'realm', id: sortedRealms[step.choice % sortedRealms.length]!.realmId };
      }
      return {
        commandId,
        outcome: executeM7Command(state, {
          commandId, actorId: actor, expectedRevision: state.revision, kind: 'offer_pact',
          payload: { actingCharacterId: actor, kind, patronRef, settlementId },
        }, currentArchive(state)),
      };
    }
    case 3: {
      const pactId = sortedPacts.length === 0 ? 'pact_missing' : sortedPacts[step.choice % sortedPacts.length]!.pactId;
      return {
        commandId,
        outcome: executeM7Command(state, {
          commandId, actorId: actor, expectedRevision: state.revision, kind: 'break_pact',
          payload: { actingCharacterId: actor, pactId },
        }, currentArchive(state)),
      };
    }
    case 4: {
      const held = sortedArtifacts.find((artifact) => artifact.holder.kind === 'character' && artifact.holder.id === actor)
        ?? sortedArtifacts[step.choice % sortedArtifacts.length]!;
      const others = livingCharacters.filter((character) => character.characterId !== actor);
      const recipient = others[step.choice % Math.max(1, others.length)] ?? actorRecord;
      return {
        commandId,
        outcome: executeM7Command(state, {
          commandId, actorId: actor, expectedRevision: state.revision, kind: 'transfer_artifact',
          payload: { actingCharacterId: actor, artifactId: held.artifactId, recipientCharacterId: recipient.characterId },
        }, currentArchive(state)),
      };
    }
    case 5: {
      const openRealm = sortedRealms.find((realm) => realm.status === 'open' && realm.visitorCharacterId === null
        && state.supernatural.ruins.some((ruin) => ruin.ruinId === realm.gateRuinId && ruin.provinceId === actorRecord.locationId))
        ?? sortedRealms[step.choice % sortedRealms.length]!;
      return {
        commandId,
        outcome: executeM7Command(state, {
          commandId, actorId: actor, expectedRevision: state.revision, kind: 'enter_realm',
          payload: { actingCharacterId: actor, realmId: openRealm.realmId },
        }, currentArchive(state)),
      };
    }
    case 6: {
      const realm = sortedRealms[step.choice % sortedRealms.length]!;
      return {
        commandId,
        outcome: executeM7Command(state, {
          commandId, actorId: actor, expectedRevision: state.revision, kind: 'leave_realm',
          payload: { actingCharacterId: actor, realmId: realm.realmId },
        }, currentArchive(state)),
      };
    }
    default: {
      return {
        commandId,
        outcome: executeM7Command(state, {
          commandId, actorId: actor, expectedRevision: state.revision, kind: 'advance',
          payload: { months: 1 + (step.choice % 2), interruptionPolicy: 'none' },
        }, currentArchive(state)),
      };
    }
  }
}

const stepArb: fc.Arbitrary<PropertyStep> = fc.record({
  action: fc.integer({ min: 0, max: 15 }),
  approach: fc.integer({ min: 0, max: 3 }),
  choice: fc.integer({ min: 0, max: 9_999 }),
});

const scenarioArb: fc.Arbitrary<PropertyScenario> = fc.record({
  seedInt: fc.integer({ min: 0, max: 50_000 }),
  moveTo: fc.integer({ min: 0, max: 2 }),
  openRuin: fc.boolean(),
  steps: fc.array(stepArb, { minLength: 3, maxLength: 6 }),
});

describe('M7 invariant properties (I-01..I-16)', () => {
  it('holds I-01..I-16 after arbitrary command and advance sequences', { timeout: 300_000 }, () => {
    fc.assert(fc.property(scenarioArb, (scenario) => {
      let state = freshWorld(`m7-prop-${scenario.seedInt}`);
      const actor = actorOf(state);
      const sortedRuins = [...state.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId));
      const sortedCreatures = [...state.supernatural.creatures].sort((left, right) => compareStableIds(left.creatureId, right.creatureId));
      const pickedRuin = sortedRuins[scenario.seedInt % sortedRuins.length]!;
      if (scenario.moveTo === 1) {
        state.characters.find((character) => character.characterId === actor)!.locationId = pickedRuin.provinceId;
      } else if (scenario.moveTo === 2) {
        const pickedCreature = sortedCreatures[scenario.seedInt % sortedCreatures.length]!;
        state.characters.find((character) => character.characterId === actor)!.locationId = pickedCreature.provinceId;
      }
      if (scenario.openRuin) openRuinInStage(state, pickedRuin.ruinId);
      assertValid(state, 'staged property state');

      scenario.steps.forEach((step, index) => {
        const before = state;
        const { commandId, outcome } = buildStepOutcome(state, step, `${scenario.seedInt}-${index}`);
        if (outcome.result.status === 'rejected') {
          coverage.rejectedCodes.add(outcome.result.code);
          expect(outcome.state, `${commandId} rejected state identity`).toBe(before);
        } else if (outcome.result.status === 'duplicate') {
          expect(step.action % 8).not.toBe(7);
        } else {
          const expectedKind = ['explore_ruin', 'confront_creature', 'offer_pact', 'break_pact',
            'transfer_artifact', 'enter_realm', 'leave_realm', 'advance'][step.action % 8]!;
          coverage.appliedKinds.add(expectedKind);
          for (const event of outcome.result.events) coverage.events.add(event.type);
          state = outcome.state;
        }
        assertValid(state, `${commandId} after step ${index}`);
      });

      // Queries stay total and sorted on every reachable state.
      expect(listRuins(state).map((row) => row.ruinId)).toEqual([...listRuins(state).map((row) => row.ruinId)].sort(compareStableIds));
      expect(listArtifacts(state).map((row) => row.artifactId)).toEqual([...listArtifacts(state).map((row) => row.artifactId)].sort(compareStableIds));
      expect(listCreatures(state).map((row) => row.creatureId)).toEqual([...listCreatures(state).map((row) => row.creatureId)].sort(compareStableIds));
      expect(listPacts(state).map((row) => row.pactId)).toEqual([...listPacts(state).map((row) => row.pactId)].sort(compareStableIds));
      expect(listRealms(state).map((row) => row.realmId)).toEqual([...listRealms(state).map((row) => row.realmId)].sort(compareStableIds));
      expect(listBreakthroughs(state).escalations.every((row) => row.withinBounds)).toBe(true);
    }), { seed: 20261219, numRuns: 24 });

    // Non-vacuity: generated sequences genuinely reached applied commands, monthly
    // advances and rejections (not only rejected intents).
    expect([...coverage.appliedKinds]).toEqual(expect.arrayContaining(['explore_ruin', 'advance']));
    expect(coverage.appliedKinds.size).toBeGreaterThanOrEqual(3);
    expect(coverage.rejectedCodes.size).toBeGreaterThanOrEqual(2);
    expect(coverage.events.size).toBeGreaterThanOrEqual(3);
  });

  it('cleans every M7 attachment in the death month and leaves no dangling reference (I-16)', () => {
    const seenCleanup = new Set<string>();
    fc.assert(fc.property(
      fc.record({
        seedInt: fc.integer({ min: 0, max: 20_000 }),
        variant: fc.integer({ min: 0, max: 99 }),
      }),
      ({ seedInt, variant }) => {
        const staged = structuredClone(freshWorld(`m7-prop-death-${seedInt}`));
        staged.sandbox = { settingsVersion: 1, lifespanScaleBp: M5_SHORT_SCENARIO_LIFESPAN_SCALE_BP };
        const controlled = actorOf(staged);
        const spenders = SETTLEMENT_IDS.map((settlementId) => spenderFor(staged, settlementId))
          .filter((characterId) => characterId !== controlled);
        const victimA = spenders[variant % spenders.length]!;
        const victimB = spenders[(variant + 1 + (variant % Math.max(1, spenders.length - 2))) % spenders.length]!;
        if (victimA === victimB) return;

        const patronRuin = [...staged.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId))[0]!;
        openRuinInStage(staged, patronRuin.ruinId);
        const movableArtifact = staged.supernatural.artifacts.find((artifact) =>
          artifact.holder.kind === 'ruin' && artifact.holder.id !== patronRuin.ruinId)!;
        moveArtifactToCharacter(staged, movableArtifact.artifactId, victimA);

        const pactId = formatSequenceId('pact', staged.supernatural.nextPactSerial);
        const settlementId = spendableSettlement(staged, victimA);
        staged.supernatural.pacts = [...staged.supernatural.pacts, {
          pactId,
          kind: 'spirit_covenant',
          patronRef: { kind: 'ruin', id: patronRuin.ruinId },
          partnerCharacterId: victimA,
          settlementId,
          titheResourceId: 'materials',
          titheAmount: 2,
          startedMonthIndex: staged.clock.monthIndex,
          termMonths: 12,
          breachCount: 0,
          trigger: 'player',
        } as M7WorldState['supernatural']['pacts'][number]].sort((left, right) => compareStableIds(left.pactId, right.pactId));
        staged.supernatural.nextPactSerial += 1;

        const breakthroughId = formatSequenceId('breakthrough', staged.supernatural.nextBreakthroughSerial);
        staged.supernatural.awakened = [...staged.supernatural.awakened, {
          breakthroughId,
          characterId: victimA,
          pathId: PACK.breakthroughPaths[0]!.pathId,
          tier: 1,
          achievedMonthIndex: staged.clock.monthIndex,
          wearMonths: 0,
          status: 'active',
          endedMonthIndex: null,
          endReason: null,
        } as M7WorldState['supernatural']['awakened'][number]];
        staged.supernatural.nextBreakthroughSerial += 1;

        const visitorRealm = staged.supernatural.realms.find((realm) => realm.gateRuinId !== patronRuin.ruinId)!;
        stageVisitorInRealm(staged, visitorRealm.realmId, victimB);

        const huntCreature = [...staged.supernatural.creatures].sort((left, right) => compareStableIds(left.creatureId, right.creatureId))[0]!;
        const huntProvince = PACK.creatureSpeciesRecord(huntCreature.speciesId).habitatProvinceIds[0];
        staged.supernatural.creatures = staged.supernatural.creatures.map((creature) => creature.creatureId === huntCreature.creatureId
          ? {
            ...creature,
            provinceId: huntProvince,
            goals: [{
              goalId: m7GoalId(huntCreature.creatureId, 0, 'hunt'),
              kind: 'hunt' as const,
              targetRef: { kind: 'character' as const, id: victimA },
              startedMonthIndex: 0,
              expiresMonthIndex: null,
            }],
            cooldownUntilMonthIndex: null,
          }
          : creature);
        staged.characters.find((character) => character.characterId === victimA)!.locationId = huntProvince;
        assertValid(staged, 'staged death property');

        forceMortality(staged, [victimA, victimB]);
        const outcome = advanceM7Month({ state: staged, archive: nextArchive(staged), interruptionPolicy: 'none' });
        if (outcome.result.status !== 'applied') {
          throw new Error(`death month rejected: ${outcome.result.status} ${'code' in outcome.result ? outcome.result.code : ''}`);
        }
        const after = outcome.state;
        assertValid(after, 'after death month');
        for (const event of outcome.result.events) {
          if (['artifact_moved', 'pact_ended', 'realm_exited', 'breakthrough_ended'].includes(event.type)) seenCleanup.add(event.type);
        }
        // I-16: no M7 state reference may keep naming the dead characters.
        for (const victim of [victimA, victimB]) {
          expect(after.supernatural.artifacts.some((artifact) =>
            artifact.holder.kind === 'character' && artifact.holder.id === victim)).toBe(false);
          expect(after.supernatural.pacts.some((pact) => pact.partnerCharacterId === victim)).toBe(false);
          expect(after.supernatural.awakened.some((record) => record.characterId === victim && record.status === 'active')).toBe(false);
          expect(after.supernatural.realms.some((realm) => realm.visitorCharacterId === victim)).toBe(false);
          expect(after.supernatural.creatures.some((creature) =>
            creature.goals.some((goal) => goal.targetRef?.kind === 'character' && goal.targetRef.id === victim))).toBe(false);
        }
        const endedRecord = after.supernatural.awakened.find((record) => record.breakthroughId === breakthroughId)!;
        expect(endedRecord.status).toBe('ended');
        expect(endedRecord.endReason).toBe('deceased');
      },
    ), { seed: 20261219, numRuns: 8 });
    expect([...seenCleanup].sort()).toEqual(['artifact_moved', 'breakthrough_ended', 'pact_ended', 'realm_exited']);
  });

  it('rejects the whole month atomically with M7MonthFailure for any invalid archive budget', () => {
    const rejections = new Set<string>();
    fc.assert(fc.property(
      fc.record({
        seedInt: fc.integer({ min: 0, max: 20_000 }),
        mode: fc.integer({ min: 0, max: 3 }),
        amount: fc.integer({ min: 1, max: 97 }),
      }),
      ({ seedInt, mode, amount }) => {
        const state = freshWorld(`m7-prop-atomic-${seedInt}`);
        const beforeHash = hashM7WorldState(state);
        const snapshot = structuredClone(state);
        const archive = nextArchive(state);
        const badArchive: M7ArchiveBudgetContext = mode === 0
          ? { ...archive, budget: { ...archive.budget, migrationSourceMonthEventCount: amount } }
          : mode === 1
            ? { ...archive, budget: { ...archive.budget, unclassifiedLegacyEvents: amount } }
            : mode === 2
              ? { ...archive, budget: { ...archive.budget, monthIndex: archive.budget.monthIndex + 1 } }
              : { ...archive, headRevision: state.revision + 1 };
        const outcome = advanceM7Month({ state, archive: badArchive, interruptionPolicy: 'none' });
        expect(outcome.result.status).toBe('rejected');
        if (outcome.result.status === 'rejected') rejections.add(outcome.result.code);
        expect(outcome.state).toBe(state);
        expect(hashM7WorldState(outcome.state)).toBe(beforeHash);
        expect(outcome.state).toEqual(snapshot);
      },
    ), { seed: 20261219, numRuns: 10 });
    expect(rejections.has('MONTH_EVENT_BUDGET_EXCEEDED')).toBe(true);
    expect(rejections.has('BUDGET_HISTORY_INCOMPLETE')).toBe(true);
  });
});
