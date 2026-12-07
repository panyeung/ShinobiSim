import { openSync, writeFileSync, closeSync } from 'node:fs';
import assert from 'node:assert/strict';

import { createM4World } from '../src/persistence/m4Migration';
import { compareStableIds, deriveStableId } from '../src/simulation/core/ids';
import { m4ArchiveEventSchema, type M4ArchiveEvent, type M4BudgetClass } from '../src/simulation/core/m4Types';
import { createM4Registry } from '../src/simulation/core/m4Content';
import type { M4WorldState } from '../src/simulation/core/m4State';
import type { M4BudgetEmission, M4BudgetSource } from '../src/simulation/core/m4Budget';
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
  && !['--output', '--seeds', '--contracts', '--months'].includes(arg))) {
  throw new Error('Usage: npx tsx tools/m4-natural-squad-probe.mts --output new-path.json [--seeds N --contracts N --months N]');
}
const outputPath = option('--output');
if (!outputPath) throw new Error('Usage: npx tsx tools/m4-natural-squad-probe.mts --output new-path.json [--seeds N --contracts N --months N]');
const seeds = positiveInteger('--seeds', 12);
const contractsPerSeed = positiveInteger('--contracts', 5);
const months = positiveInteger('--months', 30);

function contractIdOf(event: M4ArchiveEvent): string | null {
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
  return {
    seed: state.seed,
    destinationProvinceId,
    postedContracts: contractsPerSeed,
    recipients: state.events.filter((event) => event.type === 'contract_accepted'
      && travelContractIds.includes(event.payload.contractId)).length,
    maxEligibleAtDestination,
    maxLivingAtDestination,
    firstMonthWithSixEligible: firstSixMonth,
    timeline,
  };
}

const results = Array.from({ length: seeds }, (_, index) => runSeed(index));
assert.equal(results.length, seeds);
const output = {
  method: `fresh createM4World; issue ${contractsPerSeed} public reach-province contracts to the controlled character province; advance ${months} real M4 months; count living, idle, non-captive characters at that province`,
  seeds,
  contractsPerSeed,
  months,
  results,
  anyNatural3v3Window: results.some((result) => result.firstMonthWithSixEligible !== null),
};
const fd = openSync(outputPath, 'wx');
try { writeFileSync(fd, `${JSON.stringify(output, null, 2)}\n`); } finally { closeSync(fd); }
process.stdout.write(JSON.stringify({ outputPath, anyNatural3v3Window: output.anyNatural3v3Window,
  seeds: results.map(({ seed, maxEligibleAtDestination, maxLivingAtDestination, firstMonthWithSixEligible }) => ({ seed, maxEligibleAtDestination, maxLivingAtDestination, firstMonthWithSixEligible })) }, null, 2) + '\n');
