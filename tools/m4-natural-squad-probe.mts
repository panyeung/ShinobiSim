import { openSync, writeFileSync, closeSync } from 'node:fs';
import assert from 'node:assert/strict';

import { createM4World } from '../src/persistence/m4Migration';
import { compareStableIds, deriveStableId } from '../src/simulation/core/ids';
import { M4_EVENT_BUDGET_CLASSES, m4ArchiveEventSchema, type M4ArchiveEvent, type M4BudgetClass } from '../src/simulation/core/m4Types';
import { M4_ARENA_PROVINCE_IDS, createM4Registry, m4Content } from '../src/simulation/core/m4Content';
import type { M4WorldState } from '../src/simulation/core/m4State';
import { checkM4EventBudget, type M4BudgetEmission, type M4BudgetSource } from '../src/simulation/core/m4Budget';
import { advanceM4Month, executeM4Command, type M4ArchiveBudgetContext } from '../src/simulation/core/engine';

const registry = createM4Registry();
const args = process.argv.slice(2);
function option(name: string): string | undefined {
  const index = args.indexOf(name);
  if (index < 0) return undefined;
  if (index === args.length - 1 || args.indexOf(name, index + 1) >= 0) throw new Error(`Invalid ${name} argument`);
  return args[index + 1];
}
function positiveInteger(name: string, fallback: number): number {
  const value = Number(option(name) ?? fallback);
  if (!Number.isSafeInteger(value) || value < 1) throw new Error(`${name} must be a positive integer`);
  return value;
}
if (args.length % 2 !== 0 || args.some((arg, index) => index % 2 === 0
  && !['--output', '--seeds', '--contracts', '--months', '--combat-encounter'].includes(arg))) {
  throw new Error('Usage: npx tsx tools/m4-natural-squad-probe.mts --output new-path.json [--seeds N --contracts N --months N --combat-encounter 0|1]');
}
const outputPath = option('--output');
if (!outputPath) throw new Error('Usage: npx tsx tools/m4-natural-squad-probe.mts --output new-path.json [--seeds N --contracts N --months N --combat-encounter 0|1]');
const seeds = positiveInteger('--seeds', 12);
const contractsPerSeed = positiveInteger('--contracts', 5);
const months = positiveInteger('--months', 30);
const combatEncounter = option('--combat-encounter') ?? '0';
if (combatEncounter !== '0' && combatEncounter !== '1') throw new Error('--combat-encounter must be 0 or 1');

function contractIdOf(event: M4ArchiveEvent): string | null {
  const participant = 'participants' in event
    ? event.participants.find((candidate) => typeof candidate === 'object'
      && candidate !== null && 'kind' in candidate && candidate.kind === 'contract') : undefined;
  if (participant && typeof participant === 'object' && 'id' in participant && typeof participant.id === 'string') {
    return participant.id;
  }
  return 'contractId' in event.payload
    ? String(event.payload.contractId) : null;
}

function emissionFor(event: M4ArchiveEvent, monthlyId: string, groupIsCombat: ReadonlySet<string>): M4BudgetEmission | null {
  if (!('budgetClass' in event)) return null;
  const budgetClass = event.budgetClass as M4BudgetClass;
  const commandExecutionId = 'commandExecutionId' in event ? event.commandExecutionId : null;
  const source: M4BudgetSource = commandExecutionId === null
    ? budgetClass === 'initialization' ? 'initialization' : 'migration'
    : commandExecutionId === monthlyId ? 'advance'
      : budgetClass === 'combat' || groupIsCombat.has(commandExecutionId) ? 'combat_command'
        : budgetClass === 'captivity' ? 'captivity_command' : 'ordinary_command';
  return {
    budgetClass,
    source,
    commandExecutionId,
      contractId: budgetClass === 'contract_monthly' ? contractIdOf(event) : null,
    settlementId: budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
      ? event.payload.settlementId : null,
  };
}

function currentArchive(state: M4WorldState): M4ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m4-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M4ArchiveEvent[]>();
  for (const raw of current) {
    const parsed = m4ArchiveEventSchema.safeParse(raw);
    if (!parsed.success || !('commandExecutionId' in parsed.data) || parsed.data.commandExecutionId === null) continue;
    const list = groups.get(parsed.data.commandExecutionId) ?? [];
    list.push(parsed.data);
    groups.set(parsed.data.commandExecutionId, list);
  }
  const combatGroups = new Set([...groups].filter(([, events]) => events.some((event) => event.type === 'combat_encounter_started')).map(([id]) => id));
  const emissions: M4BudgetEmission[] = [];
  let unclassifiedLegacyEvents = 0;
  for (const raw of current) {
    const parsed = m4ArchiveEventSchema.safeParse(raw);
    if (!parsed.success || !('budgetClass' in parsed.data)) { unclassifiedLegacyEvents += 1; continue; }
    const emission = emissionFor(parsed.data, monthlyId, combatGroups);
    if (emission) emissions.push(emission);
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: {},
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents,
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

function nextArchive(state: M4WorldState): M4ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
      headRevision: state.revision, terminalSettlement: null, deliveryReceipt: null,
    }])),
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

function monthlyBudgetProfile(state: M4WorldState) {
  const { budget } = currentArchive(state);
  const checked = checkM4EventBudget({
    monthIndex: budget.monthIndex,
    historyComplete: true,
    unclassifiedLegacyEvents: budget.unclassifiedLegacyEvents,
    emissions: budget.emissions,
  });
  assert.equal(checked.ok, true, `Month ${budget.monthIndex} failed the real producer budget guard: ${JSON.stringify(checked)}`);
  const counts = Object.fromEntries(M4_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass, 0])) as Record<M4BudgetClass, number>;
  for (const emission of budget.emissions) counts[emission.budgetClass] += 1;
  return {
    monthIndex: budget.monthIndex,
    eventCount: budget.emissions.length + budget.unclassifiedLegacyEvents,
    executionCount: new Set(budget.emissions.flatMap(({ commandExecutionId }) => commandExecutionId === null ? [] : [commandExecutionId])).size,
    counts,
  };
}

function runSeed(seedIndex: number) {
  let state = createM4World({ seed: `m4-natural-squad-${seedIndex}`, registry });
  const actorId = state.politics.controlledCharacterId;
  if (!actorId) throw new Error(`Seed ${seedIndex} has no controlled character`);
  const actor = state.characters.find((character) => character.characterId === actorId)!;
  const destinationProvinceId = actor.locationId;
  const office = state.politics.offices.find((candidate) => candidate.holderId === actorId);
  const issuerAccount = state.economy.accounts.find((account) => account.kind === 'settlement'
    && account.settlementId === office?.settlementId && account.resourceId === 'shinobi-m3:resource-currency');
  if (!office || !issuerAccount) throw new Error(`Seed ${seedIndex} controller cannot post travel contracts`);
  const travelContractIds: string[] = [];
  for (let index = 0; index < contractsPerSeed; index += 1) {
    const commandId = deriveStableId('cmd', `natural-squad|${seedIndex}|${index}`);
    const archive = currentArchive(state);
    const result = executeM4Command(state, {
      commandId,
      actorId,
      expectedRevision: state.revision,
      kind: 'create_contract',
      payload: {
        actingCharacterId: actorId,
        issuerAccountId: issuerAccount.accountId,
        objective: { kind: 'reach_province', targetProvinceId: destinationProvinceId },
        deadlineMonthIndex: months,
        rewardResourceId: 'shinobi-m3:resource-currency',
        rewardQuantity: 1,
      },
    }, archive);
    if (result.result.status !== 'applied') throw new Error(`Seed ${seedIndex} contract ${index} rejected: ${result.result.status === 'rejected' ? `${result.result.code} ${result.result.message}` : result.result.status}`);
    state = result.state;
    const created = result.result.events.find((event) => event.type === 'contract_created');
    if (!created) throw new Error(`Seed ${seedIndex} contract ${index} emitted no contract_created`);
    travelContractIds.push(created.payload.contractId);
  }

  const budgetTimeline = [monthlyBudgetProfile(state)];
  let maxEligibleAtDestination = 0;
  let maxLivingAtDestination = 0;
  let firstSixMonth: number | null = null;
  const timeline: Array<{
    month: number;
    eligible: number;
    living: number;
    active: number;
    activeCharacters: Array<{ characterId: string; activityKind: string | null; contractId: string | null }>;
  }> = [];
  const counts = () => {
    const atDestination = state.characters.filter((character) => character.status === 'living'
      && character.locationId === destinationProvinceId);
    const eligible = atDestination.filter((character) => character.activeActivityId === null
      && state.healthByCharacterId[character.characterId]?.vitality > 0
      && state.healthByCharacterId[character.characterId]?.captivity === null);
    return { living: atDestination.length, eligible: eligible.length, active: atDestination.length - eligible.length };
  };
  for (let index = 0; index < months; index += 1) {
    const next = advanceM4Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
    if (next.result.status !== 'applied') throw new Error(`Seed ${seedIndex} month ${index + 1} rejected: ${next.result.status === 'rejected' ? next.result.code : next.result.status}`);
    state = next.state;
    budgetTimeline.push(monthlyBudgetProfile(state));
    const current = counts();
    maxEligibleAtDestination = Math.max(maxEligibleAtDestination, current.eligible);
    maxLivingAtDestination = Math.max(maxLivingAtDestination, current.living);
    if (current.eligible >= 6 && firstSixMonth === null) firstSixMonth = state.clock.monthIndex;
    timeline.push({
      month: state.clock.monthIndex,
      ...current,
      activeCharacters: state.characters.filter((character) => character.status === 'living'
        && character.locationId === destinationProvinceId && character.activeActivityId !== null)
        .map((character) => {
          const activity = state.activities.find((candidate) => candidate.activityId === character.activeActivityId);
          return {
            characterId: character.characterId,
            activityKind: activity?.kind ?? null,
            contractId: activity && 'contractId' in activity ? activity.contractId : null,
          };
        }),
    });
  }
  let combatEvents = 0;
  if (combatEncounter === '1') {
    const combatContent = m4Content(registry);
    const officeProvinceId = combatContent.combatProvinceByOffice(office.officeId);
    const arenaIndex = M4_ARENA_PROVINCE_IDS.indexOf(officeProvinceId as (typeof M4_ARENA_PROVINCE_IDS)[number]);
    if (arenaIndex < 0) throw new Error(`Seed ${seedIndex} controlled office has no combat arena`);
    const technique = combatContent.techniques()[0];
    if (!technique) throw new Error('M4 content has no strike technique');
    for (let index = 0; index < 5; index += 1) {
      const commandId = deriveStableId('cmd', `m4-budget-combat-public|${seedIndex}|${index}`);
      const result = executeM4Command(state, {
        commandId,
        actorId,
        expectedRevision: state.revision,
        kind: 'create_contract',
        payload: {
          actingCharacterId: actorId,
          issuerAccountId: issuerAccount.accountId,
          objective: { kind: 'reach_province', targetProvinceId: officeProvinceId! },
          deadlineMonthIndex: state.clock.monthIndex + 12,
          rewardResourceId: 'shinobi-m3:resource-currency',
          rewardQuantity: 1,
        },
      }, currentArchive(state));
      if (result.result.status !== 'applied') throw new Error(`Seed ${seedIndex} public command rejected: ${result.result.status}`);
      state = result.state;
    }
    const allyId = state.politics.controlledCharacterId;
    if (!allyId) throw new Error(`Seed ${seedIndex} has no controlled combatant`);
    const opponent = state.characters.filter((character) => character.status === 'living'
      && character.characterId !== allyId
      && state.healthByCharacterId[character.characterId]?.vitality > 0
      && state.healthByCharacterId[character.characterId]?.captivity === null)
      .sort((left, right) => compareStableIds(left.characterId, right.characterId))[0];
    if (!opponent) throw new Error(`Seed ${seedIndex} has no eligible combat opponent`);
    const participantIds = new Set([allyId, opponent.characterId]);
    state = {
      ...state,
      activities: state.activities.filter((activity) => !participantIds.has(activity.actorId)),
      characters: state.characters.map((character) => participantIds.has(character.characterId)
        ? { ...character, locationId: officeProvinceId!, activeActivityId: null }
        : character),
    };
    const result = executeM4Command(state, {
      commandId: deriveStableId('cmd', `m4-budget-combat-encounter|${seedIndex}`),
      actorId: allyId,
      expectedRevision: state.revision,
      kind: 'start_combat',
      payload: {
        arenaId: `shinobi-m4:arena-p${arenaIndex + 1}`,
        mode: 'hostile',
        objective: { kind: 'defeat' },
        allyIds: [allyId],
        opponentIds: [opponent.characterId],
        ordersByCharacterId: {
          [allyId]: [
            { condition: { kind: 'always' }, actionId: 'strike', techniqueId: technique.techniqueId },
            { condition: { kind: 'always' }, actionId: 'guard', techniqueId: null },
          ],
        },
        interruptionPolicy: 'none',
      },
    }, currentArchive(state));
    if (result.result.status !== 'applied') throw new Error(`Seed ${seedIndex} combat rejected: ${result.result.status}`);
    state = result.state;
    combatEvents = result.result.events.length;
    budgetTimeline.push(monthlyBudgetProfile(state));
  }
  return {
    seed: state.seed,
    destinationProvinceId,
    postedContracts: contractsPerSeed,
    recipients: state.events.filter((event) => event.type === 'contract_accepted'
      && travelContractIds.includes(event.payload.contractId)).length,
    maxEligibleAtDestination,
    maxLivingAtDestination,
    firstMonthWithSixEligible: firstSixMonth,
    combatEvents,
    budgetTimeline,
    timeline,
  };
}

const results = Array.from({ length: seeds }, (_, index) => runSeed(index));
assert.equal(results.length, seeds);
const budgetProfiles = results.flatMap(({ budgetTimeline }) => budgetTimeline);
const budgetProfilesWithSeed = results.flatMap(({ seed, budgetTimeline }) => budgetTimeline.map((profile) => ({ seed, ...profile })));
const uniqueSeedMonthCount = new Set(budgetProfilesWithSeed.map(({ seed, monthIndex }) => `${seed}:${monthIndex}`)).size;
const maxMonthlyEvents = Math.max(...budgetProfiles.map(({ eventCount }) => eventCount));
const maxMonthlyExecutions = Math.max(...budgetProfiles.map(({ executionCount }) => executionCount));
const maxByClass = Object.fromEntries(M4_EVENT_BUDGET_CLASSES.map((budgetClass) => [budgetClass,
  Math.max(...budgetProfiles.map(({ counts }) => counts[budgetClass]))]));
const output = {
  method: `fresh createM4World; issue ${contractsPerSeed} public reach-province contracts to the controlled character province; advance ${months} real M4 months; count living, idle, non-captive characters at that province`,
  seeds,
  contractsPerSeed,
  months,
  budgetEvidence: {
    checkedBudgetSnapshotCount: budgetProfiles.length,
    uniqueSeedMonthCount,
    method: 'After setup, each monthly advance, and combat, rebuild archived M4 emissions and require checkM4EventBudget acceptance before recording a budget snapshot.',
    maxMonthlyEvents,
    maxMonthlyExecutions,
    maxByClass,
    peakBudgetSnapshots: budgetProfilesWithSeed.filter(({ eventCount }) => eventCount === maxMonthlyEvents),
    perClassPeakExamples: Object.fromEntries(M4_EVENT_BUDGET_CLASSES.map((budgetClass) => {
      const example = budgetProfilesWithSeed.find(({ counts }) => counts[budgetClass] === maxByClass[budgetClass]);
      return [budgetClass, example ? {
        seed: example.seed,
        monthIndex: example.monthIndex,
        eventCount: example.eventCount,
        executionCount: example.executionCount,
        count: maxByClass[budgetClass],
      } : null];
    })),
  },
  results,
  anyNatural3v3Window: results.some((result) => result.firstMonthWithSixEligible !== null),
};
const fd = openSync(outputPath, 'wx');
try { writeFileSync(fd, `${JSON.stringify(output, null, 2)}\n`); } finally { closeSync(fd); }
process.stdout.write(JSON.stringify({ outputPath, anyNatural3v3Window: output.anyNatural3v3Window,
  budgetEvidence: { checkedBudgetSnapshotCount: output.budgetEvidence.checkedBudgetSnapshotCount,
    uniqueSeedMonthCount, maxMonthlyEvents, maxMonthlyExecutions, maxByClass },
  seeds: results.map(({ seed, maxEligibleAtDestination, maxLivingAtDestination, firstMonthWithSixEligible }) => ({ seed, maxEligibleAtDestination, maxLivingAtDestination, firstMonthWithSixEligible })) }, null, 2) + '\n');
