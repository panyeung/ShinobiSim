import { describe, expect, it } from 'vitest';

import { compareStableIds, deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import { M6_COMMAND_EVENT_CAPS } from '../../src/simulation/core/m6Commands';
import {
  M6_BUDGET_SOURCE_CLASSES,
  M6_MONTHLY_CLASS_CAPS,
  checkM6EventBudget,
  type M6BudgetEmission,
} from '../../src/simulation/core/m6Budget';
import {
  executeM6Command,
  type M6ArchiveBudgetContext,
} from '../../src/simulation/core/m6Engine';
import { createM6WorldStateSchema, hashM6WorldState } from '../../src/simulation/core/m6State';
import {
  M6_MAX_COMBAT_COMMAND_EVENTS,
  m6EmittedEventSchema,
  type M6ArchiveEvent,
  type M6BudgetClass,
  type M6WorldState,
} from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import { M5_OFFICE_PROVINCE_BY_ID } from '../../src/simulation/core/m5State';
import {
  CIVICS_BLUEPRINT_IDS,
  CIVICS_BLUEPRINT_SLOT_IDS,
} from '../../src/simulation/civics/types';

const REGISTRY = createM6ContentRegistry();
const SCHEMA = createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
const S1 = 'shinobi-m3:settlement-s1';
const S2 = 'shinobi-m3:settlement-s2';
const S3 = 'shinobi-m3:settlement-s3';
const S4 = 'shinobi-m3:settlement-s4';
const S5 = 'shinobi-m3:settlement-s5';
const S6 = 'shinobi-m3:settlement-s6';
const NATION_1 = formatSequenceId('nation', 1);
const NATION_2 = formatSequenceId('nation', 2);
const NATION_3 = formatSequenceId('nation', 3);
const RIVER_CROSSING = 'shinobi-m1:location-river-crossing';
const HIDDEN_LEAF = 'shinobi-m1:location-hidden-leaf';
const CURRENCY = 'shinobi-m3:resource-currency';
const FOOD = 'shinobi-m3:resource-food';
const MATERIALS = 'shinobi-m3:resource-materials';
const BLUEPRINT_GRANARY = 'shinobi-m6:blueprint-granary';
const BLUEPRINT_WORKSHOP = 'shinobi-m6:blueprint-workshop';
const BLUEPRINT_ACADEMY = 'shinobi-m6:blueprint-academy';
const BLUEPRINT_ARCHIVE = 'shinobi-m6:blueprint-archive';

function assertValid(state: M6WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

function stage(base: M6WorldState, mutate: (draft: M6WorldState) => void): M6WorldState {
  const draft = structuredClone(base) as M6WorldState;
  mutate(draft);
  assertValid(draft);
  return draft;
}

function freshWorld(seed: string): M6WorldState {
  return createM6World({ seed, registry: REGISTRY });
}

function accountIdOf(settlementId: string, resourceId: string): string {
  return deriveStableId('account', `${settlementId}|${resourceId}`);
}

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
    const candidate = event as { budgetClass?: M6BudgetClass; commandExecutionId?: string | null };
    if (candidate.budgetClass === undefined || candidate.commandExecutionId === undefined) {
      unclassifiedLegacyEvents += 1;
      continue;
    }
    const { budgetClass, commandExecutionId } = candidate;
    let source: M6BudgetEmission['source'];
    if (commandExecutionId === null) {
      source = budgetClass === 'initialization'
        ? 'initialization'
        : budgetClass === 'migration'
          ? 'migration'
          : 'ordinary_command';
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
    const payload = (event as { payload?: Record<string, unknown> }).payload ?? {};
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

function send(
  state: M6WorldState,
  kind: string,
  payload: Record<string, unknown>,
  commandId: string,
  options: { readonly actorId?: string; readonly expectedRevision?: number } = {},
) {
  const outcome = executeM6Command(state, {
    commandId,
    actorId: options.actorId ?? state.politics.controlledCharacterId,
    expectedRevision: options.expectedRevision ?? state.revision,
    kind,
    payload,
  }, currentArchive(state));
  if (outcome.result.status === 'rejected') {
    expect(outcome.state).toBe(state);
  }
  return outcome;
}

interface EmittedV6Event {
  readonly id: string;
  readonly type: string;
  readonly eventFormatVersion: number;
  readonly budgetClass: string;
  readonly commandExecutionId: string | null;
  readonly payload: Record<string, unknown>;
}

function emittedEvents(events: readonly unknown[]): EmittedV6Event[] {
  return events.map((event) => {
    const parsed = m6EmittedEventSchema.parse(event) as unknown as {
      readonly id: string;
      readonly type: string;
      readonly eventFormatVersion?: number;
      readonly budgetClass?: string;
      readonly commandExecutionId?: string | null;
      readonly payload: Record<string, unknown>;
    };
    if (parsed.eventFormatVersion !== 6) throw new Error(`expected a v6 emitted event, got format ${String(parsed.eventFormatVersion)}`);
    return {
      id: parsed.id,
      type: parsed.type,
      eventFormatVersion: 6,
      budgetClass: parsed.budgetClass ?? '',
      commandExecutionId: parsed.commandExecutionId ?? null,
      payload: parsed.payload,
    };
  });
}

function controlledId(state: M6WorldState): string {
  if (state.politics.controlledCharacterId === null) throw new Error('missing controlled character');
  return String(state.politics.controlledCharacterId);
}

function character(state: M6WorldState, characterId: string): M6WorldState['characters'][number] {
  const found = state.characters.find((candidate) => String(candidate.characterId) === characterId);
  if (!found) throw new Error(`missing character ${characterId}`);
  return found;
}

function settlement(state: M6WorldState, settlementId: string): M6WorldState['economy']['settlements'][number] {
  const found = state.economy.settlements.find((candidate) => candidate.settlementId === settlementId);
  if (!found) throw new Error(`missing settlement ${settlementId}`);
  return found;
}

function balanceOf(state: M6WorldState, settlementId: string, resourceId: string): number {
  return state.economy.accounts.find((account) =>
    account.kind === 'settlement' && account.accountId === accountIdOf(settlementId, resourceId))?.balance ?? 0;
}

function currencyTotal(state: M6WorldState): number {
  return state.economy.accounts.reduce((sum, account) => sum + (account.resourceId === CURRENCY ? account.balance : 0), 0);
}

function populationTotal(state: M6WorldState): number {
  return state.economy.settlements.reduce((sum, entry) => sum + entry.population, 0);
}

function moveControlled(state: M6WorldState, locationId: string): M6WorldState {
  return stage(state, (draft) => {
    character(draft, controlledId(draft)).locationId = locationId;
  });
}

function eligibleGovernor(state: M6WorldState, parentSettlementId: string, targetProvinceId: string): string {
  const parent = settlement(state, parentSettlementId);
  const officeHolders = new Set(state.politics.offices.map((office) => office.holderId).filter((id) => id !== null).map(String));
  const actorId = controlledId(state);
  const candidates = state.characters
    .filter((candidate) => candidate.status === 'living'
      && candidate.ageMonths >= 192
      && String(candidate.characterId) !== actorId
      && !officeHolders.has(String(candidate.characterId))
      && state.politics.clanMemberships.some((membership) =>
        String(membership.characterId) === String(candidate.characterId) && membership.status === 'active'))
    .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)));
  const located = candidates.find((candidate) =>
    candidate.locationId === parent.provinceId || candidate.locationId === targetProvinceId);
  if (located) return String(located.characterId);
  const fallback = candidates[0];
  if (!fallback) throw new Error('no eligible governor candidate');
  fallback.locationId = targetProvinceId;
  return String(fallback.characterId);
}

function stagePlayerAndGovernor(
  state: M6WorldState,
  targetProvinceId: string,
  parentSettlementId = S1,
): { readonly state: M6WorldState; readonly governorId: string } {
  const moved = moveControlled(state, targetProvinceId);
  const governorId = eligibleGovernor(moved, parentSettlementId, targetProvinceId);
  return { state: moved, governorId };
}

interface VillageStageSpec {
  readonly serial: number;
  readonly parentSettlementId: string;
  readonly provinceId: string;
}

function withVillages(base: M6WorldState, specs: readonly VillageStageSpec[]): M6WorldState {
  const officeHolders = new Set(base.politics.offices.map((office) => office.holderId).filter((id) => id !== null).map(String));
  const actorId = controlledId(base);
  const governors = base.characters
    .filter((candidate) => candidate.status === 'living'
      && candidate.ageMonths >= 192
      && String(candidate.characterId) !== actorId
      && !officeHolders.has(String(candidate.characterId))
      && base.politics.clanMemberships.some((membership) =>
        String(membership.characterId) === String(candidate.characterId) && membership.status === 'active'))
    .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)))
    .slice(0, specs.length);
  return stage(base, (draft) => {
    specs.forEach((spec, index) => {
      const governor = governors[index];
      if (!governor) throw new Error('insufficient staged governors');
      const settlementId = `shinobi-m6:settlement-v${spec.serial}`;
      const officeId = `shinobi-m6:office-authority-v${spec.serial}`;
      const parent = settlement(draft, spec.parentSettlementId);
      parent.population -= 200;
      draft.economy.settlements.push({ settlementId, provinceId: spec.provinceId, population: 200 });
      for (const resourceId of [CURRENCY, FOOD, MATERIALS] as const) {
        draft.economy.accounts.push({
          kind: 'settlement',
          accountId: accountIdOf(settlementId, resourceId),
          settlementId,
          resourceId,
          balance: 0,
        });
      }
      draft.politics.offices.push({
        officeId,
        settlementId,
        holderId: governor.characterId,
        mutuallyExclusiveGroupId: 'shinobi-m3:authority-office',
      });
      draft.politics.memberships.push({ officeId, characterId: governor.characterId, status: 'active' });
      draft.politics.settlementAuthorityById[settlementId] = officeId;
      draft.civics.villages.push({
        settlementId,
        serial: spec.serial,
        parentSettlementId: spec.parentSettlementId,
        provinceId: spec.provinceId,
        officeId,
        governorCharacterId: String(governor.characterId),
        foundedMonthIndex: 0,
      });
      const nation = draft.civics.nations.find((entry) => entry.memberSettlementIds.includes(spec.parentSettlementId));
      if (!nation) throw new Error('staged village parent has no nation');
      nation.memberSettlementIds = [...nation.memberSettlementIds, settlementId].sort(compareStableIds);
      const stagedGovernor = character(draft, String(governor.characterId));
      stagedGovernor.locationId = spec.provinceId;
    });
  });
}

function stageAcademy(base: M6WorldState, skillXP = 60): M6WorldState {
  const actorId = controlledId(base);
  return stage(base, (draft) => {
    const other = draft.characters
      .filter((candidate) => candidate.status === 'living' && String(candidate.characterId) !== actorId)
      .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)))[0]!;
    const actor = character(draft, actorId);
    actor.skills.taijutsu = { xp: skillXP };
    actor.skills.ninjutsu = { xp: 0 };
    actor.skills.genjutsu = { xp: 0 };
    draft.civics.institutions.push({
      institutionId: formatSequenceId('institution', 1),
      blueprintId: BLUEPRINT_ACADEMY,
      settlementId: S1,
      status: 'active',
      foundedMonthIndex: 0,
      roles: { 'scholar-1': actorId, 'scholar-2': String(other.characterId) },
      unpaidMonths: 0,
      vacantMonths: 0,
      decliningMonths: 0,
    });
    draft.civics.nextInstitutionSerial = 2;
  });
}

function withWar(base: M6WorldState, score: number, declaredMonthIndex: number): M6WorldState {
  return stage(base, (draft) => {
    draft.civics.wars.push({
      warId: formatSequenceId('war', 1),
      aggressorNationId: NATION_1,
      defenderNationId: NATION_2,
      declaredMonthIndex,
      score,
      cost: { foodA: 0, matsA: 0, foodD: 0, matsD: 0, casualtiesA: 0, casualtiesD: 0 },
      vacantMonthsA: 0,
      vacantMonthsD: 0,
    });
    draft.civics.nextWarSerial = 2;
  });
}

function rejectedCode(outcome: ReturnType<typeof send>): string {
  if (outcome.result.status !== 'rejected') throw new Error(`expected rejection, got ${outcome.result.status}`);
  return outcome.result.code;
}

describe('M6 command envelope semantics', () => {
  it('applies once, replays duplicates, rejects reused ids, stale revisions and malformed envelopes atomically', () => {
    const state = freshWorld('m6-command-envelope');
    const actorId = controlledId(state);
    const payload = { actingCharacterId: actorId, settlementId: S1, blueprintId: BLUEPRINT_GRANARY };
    const applied = send(state, 'found_institution', payload, 'cmd-m6-envelope-1');
    expect(applied.result.status).toBe('applied');
    if (applied.result.status !== 'applied') return;
    const after = applied.state;
    const afterHash = hashM6WorldState(after);
    expect(after.revision).toBe(state.revision + 1);
    expect(after.commandLog.some((entry) => String(entry.commandId) === 'cmd-m6-envelope-1')).toBe(true);

    const duplicate = send(after, 'found_institution', payload, 'cmd-m6-envelope-1');
    expect(duplicate.result.status).toBe('duplicate');
    expect(duplicate.state).toBe(after);
    expect(hashM6WorldState(duplicate.state)).toBe(afterHash);

    const reused = send(after, 'found_institution', { ...payload, blueprintId: BLUEPRINT_WORKSHOP }, 'cmd-m6-envelope-1');
    expect(rejectedCode(reused)).toBe('COMMAND_ID_REUSED');

    const stale = send(after, 'found_institution', payload, 'cmd-m6-envelope-2', { expectedRevision: state.revision });
    expect(rejectedCode(stale)).toBe('STALE_REVISION');

    const malformed = executeM6Command(after, { commandId: 'cmd-m6-envelope-3', kind: 'found_institution' }, currentArchive(after));
    expect(rejectedCode(malformed)).toBe('INVALID_COMMAND');

    const wrongActor = send(after, 'found_institution', payload, 'cmd-m6-envelope-4', { actorId: 'character_000001' });
    expect(rejectedCode(wrongActor)).toBe('UNAUTHORIZED_ACTOR');
  });
});

describe('M6 found_institution command', () => {
  it('founds a granary at S1, deducts cost, emits strict v6 events and updates queries', () => {
    const state = freshWorld('m6-found-institution');
    const actorId = controlledId(state);
    const outcome = send(state, 'found_institution', {
      actingCharacterId: actorId,
      settlementId: S1,
      blueprintId: BLUEPRINT_GRANARY,
    }, 'cmd-m6-found-1');
    expect(outcome.result.status).toBe('applied');
    if (outcome.result.status !== 'applied') return;
    const after = outcome.state;
    assertValid(after);
    const events = emittedEvents(outcome.result.events);
    expect(events.length).toBeGreaterThanOrEqual(1);
    expect(events.length).toBeLessThanOrEqual(M6_COMMAND_EVENT_CAPS.found_institution);
    expect(events[0]!.type).toBe('institution_founded');
    expect(events[0]!.eventFormatVersion).toBe(6);
    expect(events[0]!.budgetClass).toBe('public_command');
    expect(events[0]!.commandExecutionId).toBe('cmd-m6-found-1');
    expect(events[0]!.payload).toMatchObject({
      institutionId: 'institution_000001',
      blueprintId: BLUEPRINT_GRANARY,
      settlementId: S1,
      founderCharacterId: actorId,
      trigger: 'player',
    });
    expect(after.civics.institutions).toHaveLength(1);
    expect(after.civics.nextInstitutionSerial).toBe(2);
    expect(balanceOf(after, S1, FOOD)).toBe(balanceOf(state, S1, FOOD) - 10);
    expect(after.economy.ledger.filter((entry) => entry.commandExecutionId === 'cmd-m6-found-1').length).toBeGreaterThan(0);
    expect(hashM6WorldState(after)).not.toBe(hashM6WorldState(state));
  });

  it('rejects INSTITUTION_EXISTS, BLUEPRINT_LOCKED, INSTITUTION_CAP, INSUFFICIENT_STOCK and OFFICE_PERMISSION_DENIED atomically', () => {
    const state = freshWorld('m6-found-institution-rejections');
    const actorId = controlledId(state);

    const found = send(state, 'found_institution', {
      actingCharacterId: actorId, settlementId: S1, blueprintId: BLUEPRINT_GRANARY,
    }, 'cmd-m6-fi-setup');
    expect(found.result.status).toBe('applied');
    if (found.result.status !== 'applied') return;
    const duplicate = send(found.state, 'found_institution', {
      actingCharacterId: actorId, settlementId: S1, blueprintId: BLUEPRINT_GRANARY,
    }, 'cmd-m6-fi-exists');
    expect(rejectedCode(duplicate)).toBe('INSTITUTION_EXISTS');
    expect(duplicate.state).toBe(found.state);

    const locked = stage(state, (draft) => {
      const entry = draft.civics.knowledge.find((item) => item.knowledgeId === 'shinobi-m6:knowledge-03')!;
      Object.assign(entry, { status: 'unknown', inventedMonthIndex: null, inventorId: null, carrierIds: [] });
    });
    const lockedOutcome = send(locked, 'found_institution', {
      actingCharacterId: actorId, settlementId: S1, blueprintId: BLUEPRINT_ARCHIVE,
    }, 'cmd-m6-fi-locked');
    expect(rejectedCode(lockedOutcome)).toBe('BLUEPRINT_LOCKED');

    const full = stage(state, (draft) => {
      const settlements = [...draft.economy.settlements].sort((left, right) => compareStableIds(left.settlementId, right.settlementId));
      const blueprints = [...CIVICS_BLUEPRINT_IDS].sort(compareStableIds);
      let serial = 1;
      outer: for (const host of settlements) {
        for (const blueprintId of blueprints) {
          if (serial > 30) break outer;
          if (host.settlementId === S1 && blueprintId === BLUEPRINT_GRANARY) continue;
          draft.civics.institutions.push({
            institutionId: formatSequenceId('institution', serial),
            blueprintId,
            settlementId: host.settlementId,
            status: 'declining',
            foundedMonthIndex: 0,
            roles: Object.fromEntries(CIVICS_BLUEPRINT_SLOT_IDS[blueprintId].map((slot) => [slot, null])),
            unpaidMonths: 0,
            vacantMonths: 0,
            decliningMonths: 0,
          });
          serial += 1;
        }
      }
      draft.civics.nextInstitutionSerial = 31;
    });
    expect(full.civics.institutions).toHaveLength(30);
    const fullOutcome = send(full, 'found_institution', {
      actingCharacterId: actorId, settlementId: S1, blueprintId: BLUEPRINT_GRANARY,
    }, 'cmd-m6-fi-cap');
    expect(rejectedCode(fullOutcome)).toBe('INSTITUTION_CAP');

    const drained = send(state, 'transfer_resources', {
      actingCharacterId: actorId,
      sourceAccountId: accountIdOf(S1, FOOD),
      destinationAccountId: accountIdOf(S2, FOOD),
      resourceId: FOOD,
      quantity: 40,
    }, 'cmd-m6-fi-drain');
    expect(drained.result.status).toBe('applied');
    const broke = send(drained.state, 'found_institution', {
      actingCharacterId: actorId, settlementId: S1, blueprintId: BLUEPRINT_WORKSHOP,
    }, 'cmd-m6-fi-broke');
    expect(rejectedCode(broke)).toBe('INSUFFICIENT_STOCK');

    const otherActor = stage(state, (draft) => {
      const officeHolders = new Set(draft.politics.offices.map((office) => office.holderId).filter((id) => id !== null).map(String));
      const replacement = draft.characters
        .filter((candidate) => candidate.status === 'living'
          && String(candidate.characterId) !== actorId
          && officeHolders.has(String(candidate.characterId)))
        .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)))[0]!;
      draft.politics.controlledCharacterId = replacement.characterId;
    });
    const replacementId = controlledId(otherActor);
    const unauthorized = send(otherActor, 'found_institution', {
      actingCharacterId: replacementId, settlementId: S1, blueprintId: BLUEPRINT_GRANARY,
    }, 'cmd-m6-fi-unauthorized');
    expect(rejectedCode(unauthorized)).toBe('OFFICE_PERMISSION_DENIED');
  });
});

describe('M6 found_village command', () => {
  it('founds village-v1 from S1 into the adjacent province and conserves currency and population', () => {
    const base = freshWorld('m6-found-village');
    const actorId = controlledId(base);
    const prepared = stagePlayerAndGovernor(base, RIVER_CROSSING);
    const outcome = send(prepared.state, 'found_village', {
      actingCharacterId: actorId,
      parentSettlementId: S1,
      provinceId: RIVER_CROSSING,
      governorCharacterId: prepared.governorId,
    }, 'cmd-m6-village-1');
    expect(outcome.result.status).toBe('applied');
    if (outcome.result.status !== 'applied') return;
    const after = outcome.state;
    assertValid(after);
    const events = emittedEvents(outcome.result.events);
    expect(events).toHaveLength(1);
    expect(events[0]!.type).toBe('village_founded');
    expect(events[0]!.budgetClass).toBe('public_command');
    expect(events[0]!.eventFormatVersion).toBe(6);
    expect(events[0]!.payload).toMatchObject({
      settlementId: 'shinobi-m6:settlement-v1',
      parentSettlementId: S1,
      provinceId: RIVER_CROSSING,
      governorCharacterId: prepared.governorId,
      officeId: 'shinobi-m6:office-authority-v1',
      nationId: NATION_1,
      migrants: 200,
      transferred: { currency: 12, food: 12 },
      trigger: 'player',
    });
    expect(settlement(after, 'shinobi-m6:settlement-v1').population).toBe(200);
    expect(settlement(after, S1).population).toBe(800);
    expect(populationTotal(after)).toBe(6000);
    expect(currencyTotal(after)).toBe(144);
    expect(balanceOf(after, S1, CURRENCY)).toBe(balanceOf(base, S1, CURRENCY) - 12);
    expect(balanceOf(after, S1, FOOD)).toBe(balanceOf(base, S1, FOOD) - 12);
    expect(balanceOf(after, 'shinobi-m6:settlement-v1', CURRENCY)).toBe(12);
    expect(balanceOf(after, 'shinobi-m6:settlement-v1', FOOD)).toBe(12);
    expect(after.economy.settlements).toHaveLength(7);
    expect(after.politics.offices).toHaveLength(7);
    expect(after.politics.settlementAuthorityById['shinobi-m6:settlement-v1']).toBe('shinobi-m6:office-authority-v1');
    expect(after.civics.villages).toHaveLength(1);
    expect(after.civics.villages[0]).toMatchObject({
      settlementId: 'shinobi-m6:settlement-v1',
      serial: 1,
      parentSettlementId: S1,
      provinceId: RIVER_CROSSING,
      officeId: 'shinobi-m6:office-authority-v1',
      governorCharacterId: prepared.governorId,
      foundedMonthIndex: 0,
    });
    expect(after.civics.lastVillageFoundedMonthIndex).toBe(0);
    expect(after.civics.parentCooldowns).toEqual([{ settlementId: S1, untilMonthIndex: 12 }]);
    expect(after.civics.nations.find((nation) => nation.nationId === NATION_1)!.memberSettlementIds)
      .toContain('shinobi-m6:settlement-v1');
    const transferEntries = after.economy.ledger.filter((entry) =>
      entry.commandExecutionId === 'cmd-m6-village-1' && entry.reason === 'public_transfer');
    expect(transferEntries).toHaveLength(4);
    const budget = checkM6EventBudget({
      monthIndex: after.clock.monthIndex,
      historyComplete: true,
      unclassifiedLegacyEvents: currentArchive(after).budget.unclassifiedLegacyEvents,
      emissions: currentArchive(after).budget.emissions,
    });
    expect(budget).toEqual({ ok: true });
  });

  it('rejects every frozen village rejection code without mutating the world', () => {
    const state = freshWorld('m6-found-village-rejections');
    const actorId = controlledId(state);
    const atTarget = moveControlled(state, RIVER_CROSSING);
    const validGovernor = eligibleGovernor(atTarget, S1, RIVER_CROSSING);

    const noPermission = send(state, 'found_village', {
      actingCharacterId: actorId,
      parentSettlementId: S2,
      provinceId: HIDDEN_LEAF,
      governorCharacterId: validGovernor,
    }, 'cmd-m6-v-no-permission');
    expect(rejectedCode(noPermission)).toBe('OFFICE_PERMISSION_DENIED');

    const wrongLocation = send(state, 'found_village', {
      actingCharacterId: actorId,
      parentSettlementId: S1,
      provinceId: RIVER_CROSSING,
      governorCharacterId: validGovernor,
    }, 'cmd-m6-v-location');
    expect(rejectedCode(wrongLocation)).toBe('LOCATION_NOT_ALLOWED');

    const badSite = send(state, 'found_village', {
      actingCharacterId: actorId,
      parentSettlementId: S1,
      provinceId: HIDDEN_LEAF,
      governorCharacterId: validGovernor,
    }, 'cmd-m6-v-site');
    expect(rejectedCode(badSite)).toBe('FOUNDING_SITE_INVALID');

    const cooldown = stage(atTarget, (draft) => {
      draft.civics.lastVillageFoundedMonthIndex = 0;
    });
    const cooldownOutcome = send(cooldown, 'found_village', {
      actingCharacterId: actorId,
      parentSettlementId: S1,
      provinceId: RIVER_CROSSING,
      governorCharacterId: validGovernor,
    }, 'cmd-m6-v-cooldown');
    expect(rejectedCode(cooldownOutcome)).toBe('FOUNDING_COOLDOWN');

    const oneVillage = withVillages(atTarget, [{ serial: 1, parentSettlementId: S1, provinceId: RIVER_CROSSING }]);
    const provinceCapGovernor = eligibleGovernor(oneVillage, S1, RIVER_CROSSING);
    const provinceCapOutcome = send(oneVillage, 'found_village', {
      actingCharacterId: actorId,
      parentSettlementId: S1,
      provinceId: RIVER_CROSSING,
      governorCharacterId: provinceCapGovernor,
    }, 'cmd-m6-v-province-cap');
    expect(rejectedCode(provinceCapOutcome)).toBe('PROVINCE_SETTLEMENT_CAP');

    const fourVillages = withVillages(atTarget, [
      { serial: 1, parentSettlementId: S1, provinceId: RIVER_CROSSING },
      { serial: 2, parentSettlementId: S1, provinceId: 'shinobi-m1:location-training-ground' },
      { serial: 3, parentSettlementId: S1, provinceId: 'shinobi-m3:province-p4' },
      { serial: 4, parentSettlementId: S1, provinceId: 'shinobi-m3:province-p5' },
    ]);
    const capGovernor = eligibleGovernor(fourVillages, S1, RIVER_CROSSING);
    const capOutcome = send(fourVillages, 'found_village', {
      actingCharacterId: actorId,
      parentSettlementId: S1,
      provinceId: RIVER_CROSSING,
      governorCharacterId: capGovernor,
    }, 'cmd-m6-v-cap');
    expect(rejectedCode(capOutcome)).toBe('SETTLEMENT_CAP');

    const lowPopulation = stage(atTarget, (draft) => {
      settlement(draft, S1).population = 500;
      settlement(draft, S2).population = 1500;
    });
    const lowPopOutcome = send(lowPopulation, 'found_village', {
      actingCharacterId: actorId,
      parentSettlementId: S1,
      provinceId: RIVER_CROSSING,
      governorCharacterId: validGovernor,
    }, 'cmd-m6-v-pop');
    expect(rejectedCode(lowPopOutcome)).toBe('FOUNDING_POPULATION_TOO_LOW');

    const ineligibleGovernorId = String(state.politics.offices.find((office) => String(office.holderId) !== actorId)!.holderId);
    const noGovernor = send(atTarget, 'found_village', {
      actingCharacterId: actorId,
      parentSettlementId: S1,
      provinceId: RIVER_CROSSING,
      governorCharacterId: ineligibleGovernorId,
    }, 'cmd-m6-v-governor');
    expect(rejectedCode(noGovernor)).toBe('NO_ELIGIBLE_GOVERNOR');

    const drained = send(atTarget, 'transfer_resources', {
      actingCharacterId: actorId,
      sourceAccountId: accountIdOf(S1, CURRENCY),
      destinationAccountId: accountIdOf(S2, CURRENCY),
      resourceId: CURRENCY,
      quantity: 15,
    }, 'cmd-m6-v-drain');
    expect(drained.result.status).toBe('applied');
    const broke = send(drained.state, 'found_village', {
      actingCharacterId: actorId,
      parentSettlementId: S1,
      provinceId: RIVER_CROSSING,
      governorCharacterId: validGovernor,
    }, 'cmd-m6-v-broke');
    expect(rejectedCode(broke)).toBe('INSUFFICIENT_STOCK');
  });
});

describe('M6 start_research command', () => {
  it('starts a project in an active academy for an eligible scholar', () => {
    const state = stageAcademy(freshWorld('m6-start-research'));
    const actorId = controlledId(state);
    const outcome = send(state, 'start_research', {
      actingCharacterId: actorId,
      institutionId: 'institution_000001',
      knowledgeId: 'shinobi-m6:knowledge-05',
    }, 'cmd-m6-research-1');
    expect(outcome.result.status).toBe('applied');
    if (outcome.result.status !== 'applied') return;
    const after = outcome.state;
    assertValid(after);
    const events = emittedEvents(outcome.result.events);
    expect(events).toHaveLength(1);
    expect(events[0]!.type).toBe('research_started');
    expect(events[0]!.budgetClass).toBe('public_command');
    expect(events[0]!.eventFormatVersion).toBe(6);
    expect(events[0]!.payload).toMatchObject({
      projectId: 'project_000001',
      institutionId: 'institution_000001',
      knowledgeId: 'shinobi-m6:knowledge-05',
      trigger: 'player',
    });
    expect(after.civics.research).toHaveLength(1);
    expect(after.civics.research[0]).toMatchObject({
      projectId: 'project_000001',
      institutionId: 'institution_000001',
      knowledgeId: 'shinobi-m6:knowledge-05',
      startedMonthIndex: 0,
      points: 0,
    });
    expect(after.civics.nextProjectSerial).toBe(2);
  });

  it('rejects non-researchable targets, busy slots, insufficient stock and unauthorized actors', () => {
    const base = stageAcademy(freshWorld('m6-start-research-rejections'));
    const actorId = controlledId(base);

    const known = send(base, 'start_research', {
      actingCharacterId: actorId, institutionId: 'institution_000001', knowledgeId: 'shinobi-m6:knowledge-01',
    }, 'cmd-m6-r-known');
    expect(rejectedCode(known)).toBe('KNOWLEDGE_NOT_RESEARCHABLE');

    const prereq = send(base, 'start_research', {
      actingCharacterId: actorId, institutionId: 'institution_000001', knowledgeId: 'shinobi-m6:knowledge-10',
    }, 'cmd-m6-r-prereq');
    expect(rejectedCode(prereq)).toBe('KNOWLEDGE_NOT_RESEARCHABLE');

    const started = send(base, 'start_research', {
      actingCharacterId: actorId, institutionId: 'institution_000001', knowledgeId: 'shinobi-m6:knowledge-05',
    }, 'cmd-m6-r-setup');
    expect(started.result.status).toBe('applied');
    if (started.result.status !== 'applied') return;
    const busy = send(started.state, 'start_research', {
      actingCharacterId: actorId, institutionId: 'institution_000001', knowledgeId: 'shinobi-m6:knowledge-06',
    }, 'cmd-m6-r-busy');
    expect(rejectedCode(busy)).toBe('RESEARCH_SLOT_BUSY');

    const drained = send(base, 'transfer_resources', {
      actingCharacterId: actorId,
      sourceAccountId: accountIdOf(S1, MATERIALS),
      destinationAccountId: accountIdOf(S2, MATERIALS),
      resourceId: MATERIALS,
      quantity: 5,
    }, 'cmd-m6-r-drain');
    expect(drained.result.status).toBe('applied');
    const broke = send(drained.state, 'start_research', {
      actingCharacterId: actorId, institutionId: 'institution_000001', knowledgeId: 'shinobi-m6:knowledge-05',
    }, 'cmd-m6-r-broke');
    expect(rejectedCode(broke)).toBe('INSUFFICIENT_STOCK');

    const lowSkill = stageAcademy(freshWorld('m6-start-research-low-skill'), 59);
    const lowSkillOutcome = send(lowSkill, 'start_research', {
      actingCharacterId: actorId, institutionId: 'institution_000001', knowledgeId: 'shinobi-m6:knowledge-05',
    }, 'cmd-m6-r-low-skill');
    expect(rejectedCode(lowSkillOutcome)).toBe('UNAUTHORIZED_ACTOR');
  });
});

describe('M6 declare_war and propose_peace commands', () => {
  it('declares war as the ruling clan leader and then accepts white peace', () => {
    const state = freshWorld('m6-war-commands');
    const actorId = controlledId(state);
    const declared = send(state, 'declare_war', {
      actingCharacterId: actorId,
      targetNationId: NATION_2,
    }, 'cmd-m6-war-declare');
    expect(declared.result.status).toBe('applied');
    if (declared.result.status !== 'applied') return;
    assertValid(declared.state);
    const declareEvents = emittedEvents(declared.result.events);
    expect(declareEvents).toHaveLength(1);
    expect(declareEvents[0]!.type).toBe('war_declared');
    expect(declareEvents[0]!.budgetClass).toBe('public_command');
    expect(declareEvents[0]!.payload).toEqual({
      warId: 'war_000001',
      aggressorNationId: NATION_1,
      defenderNationId: NATION_2,
      reason: 'player',
    });
    expect(declared.state.civics.wars).toHaveLength(1);
    expect(declared.state.civics.nextWarSerial).toBe(2);

    const peace = send(declared.state, 'propose_peace', {
      actingCharacterId: actorId,
      warId: 'war_000001',
    }, 'cmd-m6-war-peace');
    expect(peace.result.status).toBe('applied');
    if (peace.result.status !== 'applied') return;
    assertValid(peace.state);
    const peaceEvents = emittedEvents(peace.result.events);
    expect(peaceEvents).toHaveLength(1);
    expect(peaceEvents[0]!.type).toBe('war_ended');
    expect(peaceEvents[0]!.budgetClass).toBe('public_command');
    expect(peaceEvents[0]!.payload).toMatchObject({
      warId: 'war_000001',
      outcome: 'white_peace',
      winnerNationId: null,
      transferredSettlementId: null,
      indemnityCurrency: 0,
    });
    expect(peace.state.civics.wars).toEqual([]);
    expect(peace.state.civics.truces).toEqual([{ nationIdLow: NATION_1, nationIdHigh: NATION_2, untilMonthIndex: 12 }]);
  });

  it('rejects declare_war with NOT_NATION_RULER, NATION_AT_WAR, WAR_TRUCE_ACTIVE, NATIONS_NOT_ADJACENT and INSUFFICIENT_STOCK', () => {
    const state = freshWorld('m6-declare-war-rejections');
    const actorId = controlledId(state);

    const notRuler = stage(state, (draft) => {
      const officeHolders = new Set(draft.politics.offices.map((office) => office.holderId).filter((id) => id !== null).map(String));
      const replacement = draft.characters
        .filter((candidate) => candidate.status === 'living'
          && String(candidate.characterId) !== actorId
          && !officeHolders.has(String(candidate.characterId)))
        .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)))[0]!;
      draft.politics.controlledCharacterId = replacement.characterId;
    });
    const notRulerOutcome = send(notRuler, 'declare_war', {
      actingCharacterId: controlledId(notRuler), targetNationId: NATION_2,
    }, 'cmd-m6-dw-not-ruler');
    expect(rejectedCode(notRulerOutcome)).toBe('NOT_NATION_RULER');

    const atWar = withWar(state, 0, 0);
    const atWarOutcome = send(atWar, 'declare_war', {
      actingCharacterId: actorId, targetNationId: NATION_2,
    }, 'cmd-m6-dw-at-war');
    expect(rejectedCode(atWarOutcome)).toBe('NATION_AT_WAR');

    const truce = stage(state, (draft) => {
      draft.civics.truces.push({ nationIdLow: NATION_1, nationIdHigh: NATION_2, untilMonthIndex: 12 });
    });
    const truceOutcome = send(truce, 'declare_war', {
      actingCharacterId: actorId, targetNationId: NATION_2,
    }, 'cmd-m6-dw-truce');
    expect(rejectedCode(truceOutcome)).toBe('WAR_TRUCE_ACTIVE');

    const nonAdjacent = stage(state, (draft) => {
      const nation1 = draft.civics.nations.find((nation) => nation.nationId === NATION_1)!;
      const nation2 = draft.civics.nations.find((nation) => nation.nationId === NATION_2)!;
      nation1.memberSettlementIds = [S1, S3].sort(compareStableIds);
      nation1.capitalSettlementId = S1;
      nation2.memberSettlementIds = [S2, S4].sort(compareStableIds);
      nation2.capitalSettlementId = S2;
      draft.civics.nations.push({
        nationId: NATION_3,
        capitalSettlementId: S5,
        memberSettlementIds: [S5, S6].sort(compareStableIds),
        rulingClanId: 'shinobi-m5:clan-1',
        legitimacyBP: 6000,
        lastKnownRulerId: null,
        vacantMonths: 0,
        foundedMonthIndex: 0,
        lastSecessionMonthIndex: null,
      });
      draft.civics.nextNationSerial = 4;
    });
    const nonAdjacentOutcome = send(nonAdjacent, 'declare_war', {
      actingCharacterId: actorId, targetNationId: NATION_3,
    }, 'cmd-m6-dw-adjacency');
    expect(rejectedCode(nonAdjacentOutcome)).toBe('NATIONS_NOT_ADJACENT');

    const lowFood = send(state, 'transfer_resources', {
      actingCharacterId: actorId,
      sourceAccountId: accountIdOf(S1, FOOD),
      destinationAccountId: accountIdOf(S6, FOOD),
      resourceId: FOOD,
      quantity: 30,
    }, 'cmd-m6-dw-drain-food');
    expect(lowFood.result.status).toBe('applied');
    const lowFoodOutcome = send(lowFood.state, 'declare_war', {
      actingCharacterId: actorId, targetNationId: NATION_2,
    }, 'cmd-m6-dw-food');
    expect(rejectedCode(lowFoodOutcome)).toBe('INSUFFICIENT_STOCK');

    const lowMaterials = send(state, 'transfer_resources', {
      actingCharacterId: actorId,
      sourceAccountId: accountIdOf(S1, MATERIALS),
      destinationAccountId: accountIdOf(S6, MATERIALS),
      resourceId: MATERIALS,
      quantity: 4,
    }, 'cmd-m6-dw-drain-mats');
    expect(lowMaterials.result.status).toBe('applied');
    const lowMaterialsOutcome = send(lowMaterials.state, 'declare_war', {
      actingCharacterId: actorId, targetNationId: NATION_2,
    }, 'cmd-m6-dw-mats');
    expect(rejectedCode(lowMaterialsOutcome)).toBe('INSUFFICIENT_STOCK');
  });

  it('rejects propose_peace with WAR_NOT_FOUND, NOT_NATION_RULER and PEACE_REFUSED', () => {
    const state = freshWorld('m6-propose-peace-rejections');
    const actorId = controlledId(state);

    const missing = send(state, 'propose_peace', {
      actingCharacterId: actorId, warId: 'war_000001',
    }, 'cmd-m6-pp-missing');
    expect(rejectedCode(missing)).toBe('WAR_NOT_FOUND');

    const atWar = withWar(state, 1, 0);
    const notRuler = stage(atWar, (draft) => {
      const officeHolders = new Set(draft.politics.offices.map((office) => office.holderId).filter((id) => id !== null).map(String));
      const replacement = draft.characters
        .filter((candidate) => candidate.status === 'living'
          && String(candidate.characterId) !== actorId
          && !officeHolders.has(String(candidate.characterId)))
        .sort((left, right) => compareStableIds(String(left.characterId), String(right.characterId)))[0]!;
      draft.politics.controlledCharacterId = replacement.characterId;
    });
    const notRulerOutcome = send(notRuler, 'propose_peace', {
      actingCharacterId: controlledId(notRuler), warId: 'war_000001',
    }, 'cmd-m6-pp-not-ruler');
    expect(rejectedCode(notRulerOutcome)).toBe('NOT_NATION_RULER');

    const defenderLeader = state.politics.clans.find((clan) => clan.clanId === 'shinobi-m3:clan-s4-s6')!.leaderCharacterId!;
    const defenderControlled = stage(atWar, (draft) => {
      draft.politics.controlledCharacterId = defenderLeader;
    });
    const refused = send(defenderControlled, 'propose_peace', {
      actingCharacterId: String(defenderLeader), warId: 'war_000001',
    }, 'cmd-m6-pp-refused');
    expect(rejectedCode(refused)).toBe('PEACE_REFUSED');
  });

  it('keeps the start_combat pack cap at 342 events under the M6 budget guard', () => {
    expect(M6_COMMAND_EVENT_CAPS.start_combat).toBe(342);
    expect(M6_MAX_COMBAT_COMMAND_EVENTS).toBe(342);
    expect(M6_BUDGET_SOURCE_CLASSES.combat_command).toContain('politics_monthly');
    const item = (
      budgetClass: M6BudgetClass,
      contractId: string | null = null,
    ): M6BudgetEmission => ({
      budgetClass,
      source: 'combat_command',
      commandExecutionId: 'combat',
      contractId,
      settlementId: null,
    });
    const cascade = (extra: number): M6BudgetEmission[] => [
      ...Array.from({ length: 22 }, () => item('combat')),
      ...Array.from({ length: 7 }, () => item('inherited_pipeline')),
      ...Array.from({ length: 85 }, () => item('politics_monthly')),
      ...Array.from({ length: 96 }, (_, i) => item('contract_monthly', `contract_${Math.floor(i / 2)}`)),
      ...Array.from({ length: 128 }, () => item('captivity')),
      ...Array.from({ length: 4 }, () => item('clan_leadership')),
      ...Array.from({ length: extra }, () => item('captivity')),
    ];
    const monthOpen: M6BudgetEmission[] = [
      { budgetClass: 'inherited_pipeline', source: 'advance', commandExecutionId: 'advance', contractId: null, settlementId: null },
      ...Array.from({ length: 6 }, (_, i) => ({
        budgetClass: 'economy_monthly' as const,
        source: 'advance' as const,
        commandExecutionId: 'advance',
        contractId: null,
        settlementId: `settlement_${i}`,
      })),
    ];
    expect(Object.keys(M6_MONTHLY_CLASS_CAPS)).toHaveLength(18);
    expect(checkM6EventBudget({
      monthIndex: 1,
      historyComplete: true,
      unclassifiedLegacyEvents: 0,
      emissions: [...monthOpen, ...cascade(0)],
    })).toEqual({ ok: true });
    expect(checkM6EventBudget({
      monthIndex: 1,
      historyComplete: true,
      unclassifiedLegacyEvents: 0,
      emissions: [...monthOpen, ...cascade(1)],
    })).toMatchObject({ ok: false });
  });
});
