import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { canonicalJson } from '../../src/simulation/core/hash';
import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import {
  advanceM6Month,
  executeM6Command,
  type M6ArchiveBudgetContext,
} from '../../src/simulation/core/m6Engine';
import {
  checkM6WorldInvariants,
} from '../../src/simulation/core/m6State';
import {
  M6_ENGINE_VERSION,
  M6_EVENT_FORMAT_VERSION,
  M6_MAX_EVENTS,
  M6_MAX_INSTITUTIONS,
  M6_MAX_KNOWLEDGE_CARRIERS,
  M6_MAX_RESEARCH_PROJECTS,
  M6_MAX_SETTLEMENTS_PER_PROVINCE,
  M6_MAX_WARS,
  M6_MONTH_ZERO_ENVELOPE,
  M6_SCHEMA_VERSION,
  M6_TOTAL_CURRENCY,
  M6_INITIAL_TOTAL_POPULATION,
  M6_WAR_SCORE_LIMIT,
  type M6ArchiveEvent,
  type M6BudgetClass,
  type M6WorldState,
} from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import {
  CIVICS_BLUEPRINT_IDS,
  CIVICS_BLUEPRINT_REQUIRED_KNOWLEDGE,
  CIVICS_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_PREREQUISITES,
} from '../../src/simulation/civics/types';
import { M6_MONTHLY_CLASS_CAPS, type M6BudgetEmission } from '../../src/simulation/core/m6Budget';

const REGISTRY = createM6ContentRegistry();
const AIR = 'shinobi-m3:resource-currency';
const FOOD = 'shinobi-m3:resource-food';
const MATERIALS = 'shinobi-m3:resource-materials';
const RESOURCES = [AIR, FOOD, MATERIALS] as const;

function contractFactsFor(state: M6WorldState): NonNullable<M6ArchiveBudgetContext['contractFactsById']> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as unknown as NonNullable<M6ArchiveBudgetContext['contractFactsById']>;
}

function currentArchive(state: M6WorldState): M6ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const monthlyId = deriveStableId('cmd', `m6-month|${state.worldId}|${monthIndex}`);
  const current = state.events.filter((event) => event.monthIndex === monthIndex);
  const groups = new Map<string, M6ArchiveEvent[]>();
  for (const event of current) {
    const candidate = event as { budgetClass?: M6BudgetClass; commandExecutionId?: string | null };
    if (candidate.budgetClass === undefined || candidate.commandExecutionId === undefined || candidate.commandExecutionId === null) continue;
    const group = groups.get(candidate.commandExecutionId) ?? [];
    group.push(event);
    groups.set(candidate.commandExecutionId, group);
  }
  const emissions: M6BudgetEmission[] = [];
  let unclassifiedLegacyEvents = 0;
  for (const event of current) {
    const candidate = event as { budgetClass?: M6BudgetClass; commandExecutionId?: string | null; payload?: Record<string, unknown> };
    if (candidate.budgetClass === undefined || candidate.commandExecutionId === undefined) {
      unclassifiedLegacyEvents += 1;
      continue;
    }
    const { budgetClass, commandExecutionId } = candidate;
    let source: M6BudgetEmission['source'];
    if (commandExecutionId === null) {
      source = budgetClass === 'initialization' ? 'initialization' : budgetClass === 'migration' ? 'migration' : 'ordinary_command';
    } else if (commandExecutionId === monthlyId) {
      source = 'advance';
    } else if (budgetClass === 'player_action') {
      source = 'player_action_command';
    } else if (budgetClass === 'sandbox') {
      source = 'sandbox_command';
    } else if (budgetClass === 'captivity') {
      source = 'captivity_command';
    } else if (groups.get(commandExecutionId)?.some((entry) => entry.type === 'combat_encounter_started')) {
      source = 'combat_command';
    } else {
      source = 'ordinary_command';
    }
    const payload = candidate.payload ?? {};
    const contractId = budgetClass === 'contract_monthly'
      ? (typeof payload.contractId === 'string'
        ? payload.contractId
        : (event as { participants?: readonly { kind: string; id: string }[] }).participants?.find((p) => p.kind === 'contract')?.id ?? null)
      : null;
    emissions.push({
      budgetClass,
      source,
      commandExecutionId,
      contractId,
      settlementId: budgetClass === 'economy_monthly' && event.type === 'settlement_month_settled'
        ? String(payload.settlementId ?? '')
        : null,
    });
  }
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state),
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents,
      emissions,
      activeContractIdsAtMonthEntry: state.contracts.map(({ contractId }) => contractId).sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

function nextArchive(state: M6WorldState): M6ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex + 1;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById: contractFactsFor(state),
    budget: {
      monthIndex,
      targetMonthStatus: 'next',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map(({ contractId }) => contractId).sort(compareStableIds),
      ledgerEntryCount: 0,
      retainedLedgerSuffixCount: state.economy.ledger.filter((entry) => entry.monthIndex >= monthIndex - 1).length,
    },
  };
}

function serialOf(id: string, prefix: string): number {
  const head = `${prefix}_`;
  if (!id.startsWith(head)) return Number.NaN;
  return Number.parseInt(id.slice(head.length), 36);
}

/**
 * Full I-01..I-12 invariant set. `checkM6WorldInvariants` (the strict schema
 * parse) already enforces every rule; the direct checks below repeat each
 * listed invariant against the raw state so a schema regression cannot make
 * the property silently vacuous.
 */
function invariantFailures(state: M6WorldState, context: string): string[] {
  const failures: string[] = checkM6WorldInvariants(state).map((issue) => `[${context}] schema: ${issue}`);
  const add = (condition: boolean, message: string): void => {
    if (!condition) failures.push(`[${context}] ${message}`);
  };

  // I-01 identity and version.
  add(state.schemaVersion === 8, 'I-01 schemaVersion must be 8');
  add(state.engineVersion === '0.8.0', 'I-01 engineVersion must be 0.8.0');
  const expectedWorldId = deriveStableId('world', canonicalJson([
    M6_ENGINE_VERSION, M6_SCHEMA_VERSION, state.content.hash, state.seed, state.origin,
  ]));
  add(state.worldId === expectedWorldId, 'I-01 worldId must derive from version/content/seed/origin');
  add(state.controllerId === deriveStableId('player', `${M6_ENGINE_VERSION}|${state.worldId}|controller|${state.seed}`),
    'I-01 controllerId must derive from worldId/seed');

  // I-02 settlements, villages, offices and accounts.
  const settlements = state.economy.settlements;
  add(settlements.length >= 6 && settlements.length <= 10, 'I-02 settlement count must be 6..10');
  add(settlements.length === 6 + state.civics.villages.length, 'I-02 settlements must equal 6 frozen plus villages');
  const provinceCounts = new Map<string, number>();
  for (const settlement of settlements) {
    provinceCounts.set(settlement.provinceId, (provinceCounts.get(settlement.provinceId) ?? 0) + 1);
  }
  add([...provinceCounts.values()].every((count) => count <= M6_MAX_SETTLEMENTS_PER_PROVINCE),
    'I-02 province settlement cap is 2');
  add(state.politics.offices.length === settlements.length, 'I-02 every settlement has exactly one office');
  add(new Set(state.politics.offices.map((office) => office.settlementId)).size === settlements.length,
    'I-02 office to settlement mapping is one-to-one');
  for (const settlement of settlements) {
    const accounts = state.economy.accounts.filter((account) =>
      account.kind === 'settlement' && account.settlementId === settlement.settlementId);
    add(accounts.length === 3 && new Set(accounts.map((account) => account.resourceId)).size === 3,
      `I-02 settlement ${settlement.settlementId} must have three resource accounts`);
  }

  // I-03 currency conservation.
  const currencyTotal = state.economy.accounts.reduce((sum, account) =>
    sum + (account.resourceId === AIR ? account.balance : 0), 0);
  add(currencyTotal === M6_TOTAL_CURRENCY, `I-03 currency total must be ${M6_TOTAL_CURRENCY}, got ${currencyTotal}`);

  // I-04 population + casualties conservation.
  const population = settlements.reduce((sum, settlement) => sum + settlement.population, 0);
  add(population + state.civics.casualtiesTotal === M6_INITIAL_TOTAL_POPULATION,
    `I-04 population + casualties must be ${M6_INITIAL_TOTAL_POPULATION}, got ${population + state.civics.casualtiesTotal}`);
  add(settlements.every((settlement) => settlement.population >= 0), 'I-04 population must be non-negative');

  // I-05 nations.
  const settlementIds = new Set(settlements.map((settlement) => settlement.settlementId));
  const claimed = new Map<string, number>();
  const clanIds = new Set(state.politics.clans.map((clan) => clan.clanId));
  const nationIds = new Set<string>();
  add(state.civics.nations.length <= 8, 'I-05 at most 8 active nations');
  for (const nation of state.civics.nations) {
    add(!nationIds.has(nation.nationId), `I-05 duplicate nation ${nation.nationId}`);
    nationIds.add(nation.nationId);
    add(Number.isFinite(serialOf(nation.nationId, 'nation')) && serialOf(nation.nationId, 'nation') < state.civics.nextNationSerial,
      `I-05 nation ${nation.nationId} serial must be below nextNationSerial`);
    add(clanIds.has(nation.rulingClanId), `I-05 ruling clan ${nation.rulingClanId} must exist`);
    add(nation.memberSettlementIds.includes(nation.capitalSettlementId), `I-05 capital of ${nation.nationId} must be a member`);
    add([...nation.memberSettlementIds].sort(compareStableIds).every((id, index) => id === nation.memberSettlementIds[index])
      && new Set(nation.memberSettlementIds).size === nation.memberSettlementIds.length,
    `I-05 members of ${nation.nationId} must be sorted and unique`);
    for (const memberId of nation.memberSettlementIds) {
      add(settlementIds.has(memberId), `I-05 member ${memberId} must exist`);
      claimed.set(memberId, (claimed.get(memberId) ?? 0) + 1);
    }
  }
  for (const settlement of settlements) {
    add(claimed.get(settlement.settlementId) === 1,
      `I-05 settlement ${settlement.settlementId} must belong to exactly one active nation`);
  }

  // I-06 institutions.
  add(state.civics.institutions.length <= M6_MAX_INSTITUTIONS, 'I-06 at most 30 institutions');
  const institutionPairs = new Set<string>();
  const institutionIds = new Set<string>();
  const roleHolders = new Set<string>();
  const characterIds = new Set(state.characters.map((character) => String(character.characterId)));
  const knowledgeStatus = new Map(state.civics.knowledge.map((entry) => [entry.knowledgeId, entry.status]));
  for (const institution of state.civics.institutions) {
    add(!institutionIds.has(institution.institutionId), `I-06 duplicate institution ${institution.institutionId}`);
    institutionIds.add(institution.institutionId);
    add(Number.isFinite(serialOf(institution.institutionId, 'institution'))
      && serialOf(institution.institutionId, 'institution') < state.civics.nextInstitutionSerial,
    `I-06 institution ${institution.institutionId} serial must be below nextInstitutionSerial`);
    const pair = `${institution.settlementId}|${institution.blueprintId}`;
    add(!institutionPairs.has(pair), `I-06 duplicate (settlement, blueprint) ${pair}`);
    institutionPairs.add(pair);
    add(settlementIds.has(institution.settlementId), `I-06 host ${institution.settlementId} must exist`);
    if (institution.status === 'active') {
      const required = CIVICS_BLUEPRINT_REQUIRED_KNOWLEDGE[institution.blueprintId];
      add(required === null || knowledgeStatus.get(required) === 'known', `I-06 active ${institution.institutionId} requires ${String(required)}`);
    }
    for (const holderId of Object.values(institution.roles)) {
      if (holderId === null) continue;
      add(characterIds.has(holderId), `I-06 role holder ${holderId} must reference a character`);
      add(!roleHolders.has(holderId), `I-06 character ${holderId} may hold at most one institution role`);
      roleHolders.add(holderId);
    }
  }

  // I-07 knowledge.
  add(state.civics.knowledge.length === 12, 'I-07 must list 12 knowledge entries');
  state.civics.knowledge.forEach((entry, index) => {
    add(entry.knowledgeId === CIVICS_KNOWLEDGE_IDS[index], `I-07 entry ${index} must follow content order`);
    add(entry.carrierIds.length <= M6_MAX_KNOWLEDGE_CARRIERS, `I-07 ${entry.knowledgeId} carriers must be <= 8`);
    add(new Set(entry.carrierIds).size === entry.carrierIds.length
      && entry.carrierIds.every((id, carrierIndex) => id === [...entry.carrierIds].sort(compareStableIds)[carrierIndex]),
    `I-07 ${entry.knowledgeId} carriers must be sorted and unique`);
    add(entry.carrierIds.every((id) => characterIds.has(id)), `I-07 ${entry.knowledgeId} carriers must reference characters`);
    if (entry.archivedInInstitutionId !== null) {
      const archive = state.civics.institutions.find((item) => item.institutionId === entry.archivedInInstitutionId);
      add(archive?.status === 'active' && archive.blueprintId === 'shinobi-m6:blueprint-archive',
        `I-07 ${entry.knowledgeId} archive link must point at an active archive`);
    }
    if (entry.status === 'known') {
      add(entry.inventedMonthIndex !== null, `I-07 known ${entry.knowledgeId} requires inventedMonthIndex`);
      for (const prerequisiteId of CIVICS_KNOWLEDGE_PREREQUISITES[entry.knowledgeId] ?? []) {
        add(knowledgeStatus.get(prerequisiteId) === 'known',
          `I-07 known ${entry.knowledgeId} requires prerequisite ${prerequisiteId} known`);
      }
    }
  });

  // I-08 research.
  add(state.civics.research.length <= M6_MAX_RESEARCH_PROJECTS, 'I-08 at most 10 research projects');
  const academyProjects = new Set<string>();
  const knowledgeProjects = new Set<string>();
  const projectIds = new Set<string>();
  for (const project of state.civics.research) {
    add(!projectIds.has(project.projectId), `I-08 duplicate project ${project.projectId}`);
    projectIds.add(project.projectId);
    add(Number.isFinite(serialOf(project.projectId, 'project')) && serialOf(project.projectId, 'project') < state.civics.nextProjectSerial,
      `I-08 project ${project.projectId} serial must be below nextProjectSerial`);
    const host = state.civics.institutions.find((item) => item.institutionId === project.institutionId);
    add(host?.status === 'active' && host.blueprintId === 'shinobi-m6:blueprint-academy',
      `I-08 host ${project.institutionId} must be an active academy`);
    add(!academyProjects.has(project.institutionId), `I-08 academy ${project.institutionId} hosts at most one project`);
    academyProjects.add(project.institutionId);
    add(!knowledgeProjects.has(project.knowledgeId), `I-08 knowledge ${project.knowledgeId} has at most one project`);
    knowledgeProjects.add(project.knowledgeId);
    add(knowledgeStatus.get(project.knowledgeId) !== 'known', `I-08 research target ${project.knowledgeId} cannot be known`);
    for (const prerequisiteId of CIVICS_KNOWLEDGE_PREREQUISITES[project.knowledgeId] ?? []) {
      add(knowledgeStatus.get(prerequisiteId) === 'known', `I-08 prereq ${prerequisiteId} must be known`);
    }
    add(project.points >= 0, `I-08 points of ${project.projectId} must be >= 0`);
  }

  // I-09 wars and truces.
  add(state.civics.wars.length <= M6_MAX_WARS, 'I-09 at most 4 wars');
  const atWar = new Set<string>();
  const warIds = new Set<string>();
  for (const war of state.civics.wars) {
    add(!warIds.has(war.warId), `I-09 duplicate war ${war.warId}`);
    warIds.add(war.warId);
    add(Number.isFinite(serialOf(war.warId, 'war')) && serialOf(war.warId, 'war') < state.civics.nextWarSerial,
      `I-09 war ${war.warId} serial must be below nextWarSerial`);
    add(war.aggressorNationId !== war.defenderNationId, 'I-09 belligerents must differ');
    for (const nationId of [war.aggressorNationId, war.defenderNationId]) {
      add(nationIds.has(nationId), `I-09 belligerent ${nationId} must be an active nation`);
      add(!atWar.has(nationId), `I-09 nation ${nationId} fights at most one war`);
      atWar.add(nationId);
    }
    add(Math.abs(war.score) <= M6_WAR_SCORE_LIMIT, `I-09 |score| must be <= ${M6_WAR_SCORE_LIMIT}`);
  }
  add(state.civics.truces.length <= 16, 'I-09 at most 16 truces');
  const trucePairs = new Set<string>();
  for (const truce of state.civics.truces) {
    add(compareStableIds(truce.nationIdLow, truce.nationIdHigh) < 0, 'I-09 truce pair must be ordered');
    const pair = `${truce.nationIdLow}|${truce.nationIdHigh}`;
    add(!trucePairs.has(pair), `I-09 duplicate truce pair ${pair}`);
    trucePairs.add(pair);
    add(truce.untilMonthIndex > state.clock.monthIndex, 'I-09 truce must end after the current month');
  }

  // I-10 ledger bounds.
  const ledgerMonthCounts = new Map<number, number>();
  for (const entry of state.economy.ledger) {
    ledgerMonthCounts.set(entry.monthIndex, (ledgerMonthCounts.get(entry.monthIndex) ?? 0) + 1);
  }
  for (const [monthIndex, count] of ledgerMonthCounts) {
    const cap = monthIndex === 0 ? 256 : 540;
    add(count <= cap, `I-10 ledger month ${monthIndex} exceeds ${cap}`);
  }
  add(state.economy.ledger.length <= 1080, 'I-10 retained ledger detail must be <= 1080');

  // I-11 event boundary and envelope.
  const markerEvents = state.events.filter((event) =>
    (event as unknown as { type: string }).type === 'world_upgraded'
    && (event as unknown as { eventFormatVersion: number }).eventFormatVersion === 6);
  add(markerEvents.length === 1 && markerEvents[0]!.sequence === state.worldUpgradedSequence,
    'I-11 exactly one v6 world_upgraded marker at worldUpgradedSequence');
  for (const event of state.events) {
    const format = (event as unknown as { eventFormatVersion: number }).eventFormatVersion;
    if (event.sequence > state.worldUpgradedSequence) {
      add(format === M6_EVENT_FORMAT_VERSION, `I-11 v6 event ${event.id} must use format 6`);
      add(canonicalJson(event).length <= 4096, `I-11 event ${event.id} must be <= 4096 bytes`);
    }
  }
  add(state.currentMonthEventCount <= (state.clock.monthIndex === 0 ? M6_MONTH_ZERO_ENVELOPE : M6_MAX_EVENTS),
    'I-11 currentMonthEventCount must fit its envelope');
  const currentMonthEvents = state.events.filter((event) => event.monthIndex === state.clock.monthIndex).length;
  add(currentMonthEvents <= (state.clock.monthIndex === 0 ? M6_MONTH_ZERO_ENVELOPE : M6_MAX_EVENTS),
    'I-11 retained month events must fit the month envelope');

  // I-12 sequence counters and dissolved/ended absence.
  const serialChecks: Array<[string, number, readonly string[]]> = [
    ['nextNationSerial', state.civics.nextNationSerial, state.civics.nations.map((nation) => nation.nationId)],
    ['nextInstitutionSerial', state.civics.nextInstitutionSerial, state.civics.institutions.map((item) => item.institutionId)],
    ['nextWarSerial', state.civics.nextWarSerial, state.civics.wars.map((war) => war.warId)],
    ['nextProjectSerial', state.civics.nextProjectSerial, state.civics.research.map((project) => project.projectId)],
  ];
  serialChecks.forEach(([name, value, ids], index) => {
    const prefix = ['nation', 'institution', 'war', 'project'][index]!;
    const maxSerial = Math.max(0, ...ids.map((id) => serialOf(id, prefix)).filter(Number.isFinite));
    add(value > maxSerial, `I-12 ${name} must exceed max observed serial ${maxSerial}`);
  });
  add(state.civics.institutions.every((item) => item.status === 'active' || item.status === 'declining'),
    'I-12 dissolved institutions must not remain in state');
  add(new Set(state.civics.wars.map((war) => war.warId)).size === state.civics.wars.length,
    'I-12 ended wars must be unique/absent');
  add(M6_MONTHLY_CLASS_CAPS !== undefined, 'budget caps table');
  add(Object.keys(M6_MONTHLY_CLASS_CAPS).length === 18, 'I-11 18 monthly budget classes must be defined');
  return failures;
}

function assertInvariants(state: M6WorldState, context: string): void {
  const failures = invariantFailures(state, context);
  if (failures.length > 0) throw new Error(failures.slice(0, 8).join('\n'));
}

type Action =
  | { readonly kind: 'advance'; readonly months: number }
  | { readonly kind: 'found_institution'; readonly blueprintIndex: number; readonly settlementIndex: number }
  | { readonly kind: 'start_research'; readonly knowledgeIndex: number; readonly institutionIndex: number }
  | { readonly kind: 'found_village'; readonly parentIndex: number; readonly provinceIndex: number; readonly governorIndex: number }
  | { readonly kind: 'declare_war'; readonly targetNationIndex: number }
  | { readonly kind: 'propose_peace'; readonly warIndex: number }
  | { readonly kind: 'transfer_resources'; readonly sourceIndex: number; readonly destinationIndex: number; readonly resourceIndex: number; readonly quantity: number };

const KIND_TOKENS = [
  'advance', 'advance', 'advance',
  'found_institution', 'found_institution', 'found_institution', 'found_institution',
  'start_research',
  'found_village', 'found_village',
  'declare_war', 'declare_war', 'declare_war',
  'propose_peace', 'propose_peace',
  'transfer_resources',
] as const;

const actionArbitrary: fc.Arbitrary<Action> = fc.tuple(
  fc.constantFrom(...KIND_TOKENS),
  fc.integer({ min: 1, max: 2 }),
  fc.integer({ min: 0, max: 11 }),
  fc.integer({ min: 0, max: 11 }),
  fc.integer({ min: 0, max: 11 }),
  fc.integer({ min: 1, max: 5 }),
).map(([kind, first, second, third, fourth, quantity]) => {
  switch (kind) {
    case 'advance':
      return { kind: 'advance', months: first };
    case 'found_institution':
      return { kind: 'found_institution', blueprintIndex: second, settlementIndex: third };
    case 'start_research':
      return { kind: 'start_research', knowledgeIndex: second, institutionIndex: third };
    case 'found_village':
      return { kind: 'found_village', parentIndex: second, provinceIndex: third, governorIndex: fourth };
    case 'declare_war':
      return { kind: 'declare_war', targetNationIndex: second };
    case 'propose_peace':
      return { kind: 'propose_peace', warIndex: second };
    default:
      return {
        kind: 'transfer_resources',
        sourceIndex: second,
        destinationIndex: third,
        resourceIndex: fourth,
        quantity,
      };
  }
});

const PROVINCES = [
  'shinobi-m1:location-hidden-leaf',
  'shinobi-m1:location-river-crossing',
  'shinobi-m1:location-training-ground',
  'shinobi-m3:province-p4',
  'shinobi-m3:province-p5',
  'shinobi-m3:province-p6',
  'shinobi-m3:province-p7',
  'shinobi-m3:province-p8',
] as const;

function accountIdOf(settlementId: string, resourceId: string): string {
  return deriveStableId('account', `${settlementId}|${resourceId}`);
}

interface Coverage {
  advanceMonths: number;
  applied: Record<string, number>;
  rejectedCodes: Record<string, number>;
  rejectedChecked: number;
}

function runGeneratedSequence(seed: string, actions: readonly Action[], coverage: Coverage): void {
  let state = createM6World({ seed, registry: REGISTRY });
  assertInvariants(state, `${seed}:genesis`);
  let commandCounter = 0;
  actions.forEach((action, actionIndex) => {
    const context = `${seed}:step-${actionIndex}:${action.kind}`;
    if (action.kind === 'advance') {
      for (let month = 0; month < action.months; month += 1) {
        const outcome = advanceM6Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
        if (outcome.result.status !== 'applied') {
          const code = outcome.result.status === 'rejected' ? `advance:${outcome.result.code}` : 'advance:interrupted';
          coverage.rejectedCodes[code] = (coverage.rejectedCodes[code] ?? 0) + 1;
          break;
        }
        state = outcome.state;
        coverage.advanceMonths += 1;
        assertInvariants(state, `${context}:month-${month + 1}`);
      }
      return;
    }
    const actor = state.politics.controlledCharacterId;
    if (actor === null) return;
    const actorId = String(actor);
    const settlements = state.economy.settlements;
    const living = state.characters.filter((character) => character.status === 'living');
    let kind: string;
    let payload: Record<string, unknown>;
    switch (action.kind) {
      case 'found_institution': {
        kind = 'found_institution';
        payload = {
          actingCharacterId: actorId,
          settlementId: settlements[action.settlementIndex % settlements.length]!.settlementId,
          blueprintId: CIVICS_BLUEPRINT_IDS[action.blueprintIndex % CIVICS_BLUEPRINT_IDS.length],
        };
        break;
      }
      case 'start_research': {
        kind = 'start_research';
        const host = state.civics.institutions[action.institutionIndex % Math.max(1, state.civics.institutions.length)];
        payload = {
          actingCharacterId: actorId,
          institutionId: host?.institutionId ?? formatSequenceId('institution', 1),
          knowledgeId: CIVICS_KNOWLEDGE_IDS[action.knowledgeIndex % CIVICS_KNOWLEDGE_IDS.length],
        };
        break;
      }
      case 'found_village': {
        kind = 'found_village';
        const parent = settlements[action.parentIndex % settlements.length]!;
        const provinceId = PROVINCES[action.provinceIndex % PROVINCES.length]!;
        const governor = living[action.governorIndex % living.length]!.characterId;
        payload = {
          actingCharacterId: actorId,
          parentSettlementId: parent.settlementId,
          provinceId,
          governorCharacterId: String(governor) === actorId
            ? String(living[(action.governorIndex + 1) % living.length]!.characterId)
            : String(governor),
        };
        break;
      }
      case 'declare_war': {
        kind = 'declare_war';
        const target = state.civics.nations[action.targetNationIndex % Math.max(1, state.civics.nations.length)];
        payload = {
          actingCharacterId: actorId,
          targetNationId: target?.nationId ?? formatSequenceId('nation', 1),
        };
        break;
      }
      case 'propose_peace': {
        kind = 'propose_peace';
        const war = state.civics.wars[action.warIndex % Math.max(1, state.civics.wars.length)];
        payload = {
          actingCharacterId: actorId,
          warId: war?.warId ?? formatSequenceId('war', 1),
        };
        break;
      }
      default: {
        kind = 'transfer_resources';
        const source = settlements[action.sourceIndex % settlements.length]!;
        const destination = settlements[action.destinationIndex % settlements.length]!;
        const resourceId = RESOURCES[action.resourceIndex % RESOURCES.length]!;
        payload = {
          actingCharacterId: actorId,
          sourceAccountId: accountIdOf(source.settlementId, resourceId),
          destinationAccountId: accountIdOf(destination.settlementId, resourceId),
          resourceId,
          quantity: action.quantity,
        };
      }
    }
    const commandId = `cmd-m6-prop-${commandCounter}`;
    commandCounter += 1;
    const outcome = executeM6Command(state, {
      commandId,
      actorId,
      expectedRevision: state.revision,
      kind,
      payload,
    }, currentArchive(state));
    if (outcome.result.status === 'rejected') {
      coverage.rejectedCodes[outcome.result.code] = (coverage.rejectedCodes[outcome.result.code] ?? 0) + 1;
      coverage.rejectedChecked += 1;
      expect(outcome.state).toBe(state);
      expect(outcome.state.revision).toBe(state.revision);
      assertInvariants(state, `${context}:rejected`);
      return;
    }
    if (outcome.result.status === 'duplicate') {
      coverage.rejectedCodes.duplicate = (coverage.rejectedCodes.duplicate ?? 0) + 1;
      return;
    }
    if (outcome.result.status !== 'applied') {
      coverage.rejectedCodes.interrupted = (coverage.rejectedCodes.interrupted ?? 0) + 1;
      return;
    }
    state = outcome.state;
    coverage.applied[kind] = (coverage.applied[kind] ?? 0) + 1;
    assertInvariants(state, `${context}:applied`);
  });
}

describe('M6 I-01..I-12 properties across arbitrary command and advance sequences', () => {
  it('holds every invariant after arbitrary legal command/advance sequences and rejects atomically', { timeout: 120_000 }, () => {
    const coverage: Coverage = { advanceMonths: 0, applied: {}, rejectedCodes: {}, rejectedChecked: 0 };
    fc.assert(fc.property(
      fc.tuple(
        fc.tuple(fc.integer({ min: 0, max: 999_999 }), fc.integer({ min: 0, max: 999_999 }))
          .map(([left, right]) => `m6-prop-${left}-${right}`),
        fc.array(actionArbitrary, { minLength: 2, maxLength: 3 }),
      ),
      ([seed, actions]) => {
        runGeneratedSequence(seed, actions, coverage);
      },
    ), { seed: 20261217, numRuns: 20 });

    // Non-vacuity witnesses: generated runs reached real advances, successful
    // commands and atomic rejections rather than only failing early.
    expect(coverage.advanceMonths).toBeGreaterThanOrEqual(6);
    expect(coverage.applied.found_institution ?? 0).toBeGreaterThanOrEqual(1);
    expect(coverage.applied.declare_war ?? 0).toBeGreaterThanOrEqual(1);
    expect(coverage.rejectedChecked).toBeGreaterThanOrEqual(1);
  });

  it('its invariant checker detects tampered conservation, nation and war counters', () => {
    const state = createM6World({ seed: 'm6-prop-tamper', registry: REGISTRY });
    expect(invariantFailures(state, 'baseline')).toEqual([]);

    const wealth = structuredClone(state) as M6WorldState;
    wealth.economy.accounts.find((account) => account.resourceId === AIR)!.balance += 1;
    expect(invariantFailures(wealth, 'wealth').join(' ')).toMatch(/I-03|144/);

    const population = structuredClone(state) as M6WorldState;
    population.economy.settlements[0]!.population += 1;
    expect(invariantFailures(population, 'population').join(' ')).toMatch(/I-04|6000/);

    const warfare = structuredClone(state) as M6WorldState;
    warfare.civics.wars.push({
      warId: formatSequenceId('war', 1),
      aggressorNationId: formatSequenceId('nation', 1),
      defenderNationId: formatSequenceId('nation', 2),
      declaredMonthIndex: 0,
      score: 4,
      cost: { foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 0, casualtiesD: 0 },
      vacantMonthsA: 0,
      vacantMonthsD: 0,
    });
    expect(invariantFailures(warfare, 'war').join(' ')).toMatch(/I-09/);

    const truce = structuredClone(state) as M6WorldState;
    truce.civics.truces.push({
      nationIdLow: formatSequenceId('nation', 1),
      nationIdHigh: formatSequenceId('nation', 2),
      untilMonthIndex: 0,
    });
    expect(invariantFailures(truce, 'truce').join(' ')).toMatch(/I-09/);
  });
});
