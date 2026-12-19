import type { z } from 'zod';

import { canonicalJson, hashCanonical } from './hash';
import { compareStableIds, deriveStableId, formatSequenceId } from './ids';
import { InvariantError } from './invariants';
import { M5_OFFICE_PROVINCE_BY_ID } from './m5State';
import {
  M6_INITIAL_TOTAL_POPULATION,
  M6_RESOURCE_IDS,
  M6_TOTAL_CURRENCY,
} from './m6Types';
import {
  M7_ARTIFACT_CAPABILITIES,
  M7_AWAKENED_DECAY_START_MONTHS,
  M7_ESCALATION_CAP_BP,
  M7_EVENT_BUDGET_CLASSES,
  M7_EVENT_BUDGET_CLASSES_BY_TYPE,
  M7_EVENT_TYPES,
  M7_LEDGER_MONTH_ZERO_CAP,
  M7_LEDGER_MONTHLY_CAP,
  M7_MAX_ARTIFACTS_PER_CHARACTER,
  M7_MAX_AWAKENED_BEINGS,
  M7_MAX_EVENTS,
  M7_MAX_LEDGER_ENTRIES,
  M7_MAX_LIVING_CHARACTERS,
  M7_MAX_MIGRATION_EVENTS,
  M7_MAX_PACTS_PER_CHARACTER,
  M7_MAX_PACTS_PER_CREATURE,
  M7_MAX_ACTIVE_PACTS_PER_PATRON_REALM,
  M7_MAX_ACTIVE_PACTS_PER_PATRON_RUIN,
  M7_MAX_REALM_VISITORS,
  M7_MONTH_EVENT_CAP,
  M7_MONTH_ZERO_ENVELOPE,
  M7_NON_AWAKENED_CAP_BP,
  M7_PACT_GRANT_BP,
  M7_TIER_BONUS_BP,
  m7ArtifactId,
  m7CreatureId,
  m7GoalId,
  m7RealmId,
  m7RuinId,
  m7WorldStateObjectSchema,
  type M7BudgetClass,
  type M7WorldState,
} from './m7Types';
import { M7_MONTHLY_CLASS_CAPS } from './m7Budget';
import {
  refineM3GoalActivityReferences,
  refineM3InheritedHistory,
  refineM3ParentageReferences,
  refineM3PoliticsReferences,
  refineWorldStateReferences,
  type RefinementEvent,
} from './types';
import { derivePoliticsAuthority } from '../politics/authority';
import {
  type M7ArtifactCapability,
  type M7PactKind,
  type M7PatronKind,
  type M7TitheResourceId,
} from '../supernatural/types';

// ---------------------------------------------------------------------------
// Injected content source for state invariants (design §2.5, §4.2)
// ---------------------------------------------------------------------------

export interface M7RuinBlueprintSource {
  readonly blueprintId: string;
  readonly candidateProvinceIds: readonly [string, string];
  readonly realmBlueprintId: string;
  readonly initialArtifactBlueprintId: string;
  readonly remainingRelicBlueprintId: string | null;
}

export interface M7ArtifactBlueprintSource {
  readonly blueprintId: string;
  readonly bandBP: number;
  readonly capability: M7ArtifactCapability;
}

export interface M7CreatureSpeciesSource {
  readonly speciesId: string;
  readonly habitatProvinceIds: readonly [string, string];
}

export interface M7RealmBlueprintSource {
  readonly blueprintId: string;
  readonly gateRuinBlueprintId: string;
  readonly realmLocationId: string;
  readonly hiddenRelicBlueprintId: string | null;
}

export interface M7PactRuleSource {
  readonly patronKind: M7PatronKind;
  readonly titheResourceId: M7TitheResourceId;
  readonly termMonths: number;
}

/**
 * Contractual content view consumed by the strict state validator. C3's
 * `m7Content.ts` supplies it (or a resolver keyed by world content hash) so
 * state invariants never hard-code blueprint IDs, candidates or bands.
 */
export interface M7StateContentSource {
  readonly ruinBlueprints: readonly M7RuinBlueprintSource[];
  readonly artifactBlueprints: readonly M7ArtifactBlueprintSource[];
  readonly creatureSpecies: readonly M7CreatureSpeciesSource[];
  readonly realmBlueprints: readonly M7RealmBlueprintSource[];
  readonly breakthroughPathIds: readonly string[];
  readonly pactRules: Readonly<Record<M7PactKind, M7PactRuleSource>>;
}

export type M7StateContentResolver = (
  state: { readonly content: { readonly hash: string } },
) => M7StateContentSource | null;

export interface M7WorldIdInput {
  readonly contentHash: string;
  readonly seed: string;
  readonly origin: M7WorldState['origin'];
}

export function deriveM7WorldId(input: M7WorldIdInput): string {
  return deriveStableId('world', canonicalJson([
    '0.9.0', 9, input.contentHash, input.seed, input.origin,
  ]));
}

export function deriveM7ControllerId(worldId: string, seed: string): string {
  return deriveStableId('player', `0.9.0|${worldId}|controller|${seed}`);
}

type AddIssue = (path: (string | number)[], message: string) => void;

const CURRENCY_RESOURCE_ID = 'shinobi-m3:resource-currency';
const RESOURCE_IDS = M6_RESOURCE_IDS as readonly string[];
const M7_MONTH_ZERO_CLASSES = [
  'initialization', 'migration', 'public_command', 'sandbox', 'player_action',
] as const;
const M7_DEDICATED_TYPES = new Set<string>(M7_EVENT_TYPES);

function isM7CountedEventFormat(event: RefinementEvent): boolean {
  return event.eventFormatVersion === 3 || event.eventFormatVersion === 4
    || event.eventFormatVersion === 5 || event.eventFormatVersion === 6
    || event.eventFormatVersion === 7;
}

function serialOf(id: string, prefix: string): number | null {
  const head = `${prefix}_`;
  if (!id.startsWith(head)) return null;
  const tail = id.slice(head.length);
  if (tail.length < 6 || !/^[0-9a-z]+$/u.test(tail)) return null;
  const serial = Number.parseInt(tail, 36);
  if (!Number.isSafeInteger(serial) || serial < 1) return null;
  return formatSequenceId(prefix, serial) === id ? serial : null;
}

function refEquals(
  left: { readonly kind: string; readonly id: string | null },
  right: { readonly kind: string; readonly id: string | null },
): boolean {
  return left.kind === right.kind && left.id === right.id;
}

function createAddIssue(context: z.RefinementCtx): AddIssue {
  return (path, message) => context.addIssue({ code: 'custom', path, message });
}

// ---------------------------------------------------------------------------
// I-01 identity and event-format boundary
// ---------------------------------------------------------------------------

function refineM7Identity(state: M7WorldState, add: AddIssue): void {
  const expectedWorldId = deriveM7WorldId({
    contentHash: state.content.hash,
    seed: state.seed,
    origin: state.origin,
  });
  if (state.worldId !== expectedWorldId) {
    add(['worldId'], '[I-01] M7 world ID must derive from version, content, seed and origin');
  }
  const expectedControllerId = deriveM7ControllerId(state.worldId, state.seed);
  if (state.controllerId !== expectedControllerId) {
    add(['controllerId'], '[I-01] Controller ID must derive from M7 world ID and seed');
  }
}

function refineM7Boundary(state: M7WorldState, add: AddIssue): void {
  const markerSequence = state.worldUpgradedSequence;
  if (markerSequence < state.archiveFloorSequence || markerSequence > state.eventSequence) {
    add(['worldUpgradedSequence'], '[I-01] v7 world upgrade marker must lie inside the complete available archive');
  }
  state.events.forEach((event, index) => {
    const format = (event as { readonly eventFormatVersion?: number }).eventFormatVersion;
    const isV7 = format === 7;
    if (event.sequence < markerSequence && isV7) {
      add(['events', index], '[I-01] No v7 event may precede the world upgrade marker');
    }
    if (event.sequence > markerSequence && !isV7) {
      add(['events', index], '[I-01] Every event after the world upgrade marker must be v7');
    }
    if (event.sequence === markerSequence) {
      if (event.type !== 'world_upgraded' || !isV7) {
        add(['events', index], '[I-01] The world upgrade sequence must hold the v7 world_upgraded marker');
        return;
      }
      const payload = (event as unknown as {
        readonly payload?: {
          readonly sourceEngineVersion?: unknown;
          readonly sourceSchemaVersion?: unknown;
          readonly targetEngineVersion?: unknown;
          readonly targetSchemaVersion?: unknown;
          readonly targetOrigin?: unknown;
          readonly targetContentHash?: unknown;
          readonly targetContentVersion?: unknown;
        };
      }).payload;
      if (payload?.sourceEngineVersion !== '0.8.0' || payload.sourceSchemaVersion !== 8) {
        add(['events', index, 'payload'], '[I-01] The v7 upgrade marker must name source engine 0.8.0 / schema 8');
      }
      if (payload?.targetEngineVersion !== '0.9.0' || payload.targetSchemaVersion !== 9) {
        add(['events', index, 'payload'], '[I-01] The v7 upgrade marker must target engine 0.9.0 / schema 9');
      }
      if (payload?.targetOrigin !== state.origin) {
        add(['events', index, 'payload', 'targetOrigin'], '[I-01] Upgrade marker origin must match the world origin');
      }
      if (payload?.targetContentHash !== state.content.hash) {
        add(['events', index, 'payload', 'targetContentHash'], '[I-01] Upgrade marker content hash must match the manifest');
      }
      if (payload?.targetContentVersion !== 'shinobi-m7@1.0.0') {
        add(['events', index, 'payload', 'targetContentVersion'], '[I-01] Upgrade marker must target content pack shinobi-m7@1.0.0');
      }
    }
    if (isV7 && event.type === 'world_upgraded' && event.sequence !== markerSequence) {
      add(['events', index], '[I-01] Only the pinned v7 world_upgraded marker may use v7 world_upgraded');
    }
  });
}

// ---------------------------------------------------------------------------
// Frozen history window, health and death parity (M7 constants)
// ---------------------------------------------------------------------------

function refineM7BaseHistory(state: M7WorldState, add: AddIssue): void {
  if (state.tickCount !== state.clock.monthIndex) {
    add(['tickCount'], 'Tick count must match the M7 month index');
  }
  for (const [index, character] of state.characters.entries()) {
    if (character.ageMonths !== state.clock.monthIndex - character.birthMonthIndex
      || character.birthMonthIndex > state.clock.monthIndex) {
      add(['characters', index, 'ageMonths'], 'Character age must match its birth month and the M7 month index');
    }
  }
  const livingCount = state.characters.filter((character) => character.status === 'living').length;
  if (livingCount > M7_MAX_LIVING_CHARACTERS) {
    add(['characters'], `M7 keeps the D32 ${M7_MAX_LIVING_CHARACTERS} living-character cap`);
  }
  if (state.archiveFloorSequence > state.contractFactsStartSequence) {
    add(['archiveFloorSequence'], 'Archive floor must not pass the contract fact start sequence');
  }
  if (state.contractFactsStartSequence > state.eventSequence) {
    add(['contractFactsStartSequence'], 'Contract fact start sequence must not exceed the event head');
  }
  if (state.origin === 'new' && state.contractFactsStartSequence !== 1) {
    add(['contractFactsStartSequence'], 'New-world contract facts start at the first initialization event');
  }
  const firstRetainedSequence = state.eventSequence - state.events.length + 1;
  let previousEventMonth = -1;
  for (const [index, event] of state.events.entries()) {
    const refinement = event as unknown as RefinementEvent;
    if (event.sequence >= state.contractFactsStartSequence && !isM7CountedEventFormat(refinement)) {
      add(['events', index], 'M2 events cannot follow the M3 fact boundary');
    }
    if (event.sequence !== firstRetainedSequence + index) {
      add(['events', index, 'sequence'], 'Retained events must be contiguous and ordered');
    }
    if (event.id !== formatSequenceId('evt', event.sequence)) {
      add(['events', index, 'id'], 'Event ID must match its sequence');
    }
    if (event.monthIndex < previousEventMonth || event.monthIndex > state.clock.monthIndex) {
      add(['events', index, 'monthIndex'], 'Event months must be ordered and no later than the current month');
    }
    previousEventMonth = event.monthIndex;
  }
  if (state.legacyEventsUnavailable !== state.archiveFloorSequence - 1) {
    add(['legacyEventsUnavailable'], 'Unavailable legacy history must match the archive floor');
  }
  const availableEvents = Math.max(0, state.eventSequence - state.archiveFloorSequence + 1);
  const expectedRetainedEvents = Math.min(availableEvents, M7_MAX_EVENTS);
  if (state.events.length !== expectedRetainedEvents
    || state.events.length + state.diagnostics.eventsDropped !== state.eventSequence) {
    add(['events'], 'Retained event window and dropped count must match the event head');
  }
  if (state.eventSequence > 0 && state.eventSequence - state.events.length + 1 < state.archiveFloorSequence) {
    add(['archiveFloorSequence'], 'Archive floor cannot follow retained M7 state history');
  }
  if (state.currentMonthEventCount > state.eventSequence || state.currentMonthBirthCount > state.currentMonthEventCount) {
    add(['currentMonthEventCount'], 'Current-month counters exceed their event history');
  }
  const retainedCurrentMonthEvents = state.events.filter((event) => event.monthIndex === state.clock.monthIndex);
  if (state.currentMonthEventCount > (state.clock.monthIndex === 0 ? M7_MONTH_ZERO_ENVELOPE : M7_MONTH_EVENT_CAP)) {
    add(['currentMonthEventCount'], 'Current-month event count exceeds the M7 event envelope');
  }
  if (state.currentMonthEventCount !== retainedCurrentMonthEvents.length) {
    add(['currentMonthEventCount'], 'Current-month event count must match its complete retained month');
  }
  const retainedBirthCount = retainedCurrentMonthEvents.filter((event) => event.type === 'character_born').length;
  if (state.currentMonthBirthCount !== retainedBirthCount) {
    add(['currentMonthBirthCount'], 'Current-month birth count must match its complete retained month');
  }
  for (const [index, contract] of state.contracts.entries()) {
    if (contract.objective.kind === 'deliver_resource' && contract.deliveredQuantity > contract.objective.quantity) {
      add(['contracts', index, 'deliveredQuantity'], 'Delivery progress cannot exceed its objective quantity');
    }
    if (contract.objective.kind === 'reach_province' && contract.deliveredQuantity !== 0) {
      add(['contracts', index, 'deliveredQuantity'], 'Travel contracts cannot have delivery progress');
    }
  }
  // Health parity with the frozen M4/M6 rules (every character has one entry).
  const characterById = new Map(state.characters.map((character) => [character.characterId as string, character]));
  const healthEntries = Object.entries(state.healthByCharacterId);
  if (healthEntries.length !== state.characters.length) {
    add(['healthByCharacterId'], 'Every character record needs exactly one health entry');
  }
  for (const [key, health] of healthEntries) {
    const character = characterById.get(key);
    if (health.characterId !== key || character === undefined) {
      add(['healthByCharacterId', key], 'Health key must equal its character ID and resolve to a character');
    }
    if (character?.status === 'deceased'
      && (health.vitality !== 0 || health.energy !== 0 || health.captivity !== null || health.injuries.length !== 0)) {
      add(['healthByCharacterId', key], 'Deceased characters have zero vitality and energy, no captivity and no injuries');
    }
    for (const field of ['lastEscapeAttemptMonthIndex', 'lastCaptivityExitMonthIndex'] as const) {
      const month = health[field];
      if (month !== null && month > state.clock.monthIndex) {
        add(['healthByCharacterId', key, field], 'Health month indices cannot be future-dated');
      }
    }
    if (health.captivity === null) continue;
    const captorId = health.captivity.captorCharacterId;
    const captor = characterById.get(captorId);
    const captorHealth = state.healthByCharacterId[captorId];
    if (captorId === key || !captor || captor.status !== 'living') {
      add(['healthByCharacterId', key, 'captivity', 'captorCharacterId'], 'An active captor must be a distinct living character');
    }
    if (captorHealth?.captivity) {
      add(['healthByCharacterId', key, 'captivity', 'captorCharacterId'], 'An active captor cannot itself be captured');
    }
    if (health.captivity.capturedMonthIndex > state.clock.monthIndex) {
      add(['healthByCharacterId', key, 'captivity', 'capturedMonthIndex'], 'Capture month cannot be future-dated');
    }
  }
}

function isRetainedDeathEvent(event: M7WorldState['events'][number]): boolean {
  const candidate = event as { readonly eventFormatVersion?: number | undefined; readonly type: string };
  return candidate.eventFormatVersion !== undefined
    && candidate.eventFormatVersion >= 4 && candidate.eventFormatVersion <= 7
    && candidate.type === 'character_died';
}

function refineM7DeathConsistency(state: M7WorldState, add: AddIssue): void {
  const characterById = new Map(state.characters.map((character) => [character.characterId as string, character]));
  state.events.forEach((event, index) => {
    if (!isRetainedDeathEvent(event)) return;
    const payload = (event as unknown as {
      readonly payload: { readonly characterId: string; readonly deathMonthIndex: number; readonly cause: string };
    }).payload;
    const character = characterById.get(payload.characterId);
    if (character === undefined) {
      add(['events', index, 'payload', 'characterId'], 'A retained death event must name a known character record');
      return;
    }
    if (character.status !== 'deceased'
      || character.deathMonthIndex !== payload.deathMonthIndex
      || character.deathCause !== payload.cause) {
      add(['events', index, 'payload', 'characterId'], 'A retained death event must agree with the character death state');
    }
  });
}

// ---------------------------------------------------------------------------
// I-12 conservation: economy ledger, population and currency
// ---------------------------------------------------------------------------

function refineM7Economy(state: M7WorldState, add: AddIssue): void {
  const settlements = state.economy.settlements;
  const settlementsById = new Map(settlements.map((settlement) => [settlement.settlementId, settlement]));
  const accountsById = new Map<string, (typeof state.economy.accounts)[number]>();
  const settlementResourceKeys = new Set<string>();
  for (const [index, account] of state.economy.accounts.entries()) {
    if (accountsById.has(account.accountId)) {
      add(['economy', 'accounts', index, 'accountId'], '[I-12] Account IDs must be unique');
    }
    accountsById.set(account.accountId, account);
    if (account.kind === 'settlement') {
      const key = JSON.stringify([account.settlementId, account.resourceId]);
      if (!settlementsById.has(account.settlementId)
        || account.accountId !== deriveStableId('account', `${account.settlementId}|${account.resourceId}`)
        || settlementResourceKeys.has(key)) {
        add(['economy', 'accounts', index], '[I-12] Settlement account identity and ownership must be unique and derived');
      }
      settlementResourceKeys.add(key);
    } else if (account.accountId !== deriveStableId('account', `escrow|${account.contractId}|${account.resourceId}`)) {
      add(['economy', 'accounts', index, 'accountId'], '[I-12] Escrow account ID must derive from its contract and resource');
    }
  }
  for (const settlement of settlements) {
    for (const resourceId of RESOURCE_IDS) {
      if (!settlementResourceKeys.has(JSON.stringify([settlement.settlementId, resourceId]))) {
        add(['economy', 'accounts'], `[I-12] Missing ${resourceId} account for ${settlement.settlementId}`);
      }
    }
  }
  const checkpoint = state.economy.ledgerCheckpoint;
  const expectedCheckpointMonth = state.clock.monthIndex >= 2 ? state.clock.monthIndex - 2 : null;
  if (checkpoint.throughMonthIndex !== expectedCheckpointMonth) {
    add(['economy', 'ledgerCheckpoint', 'throughMonthIndex'], '[I-12] Ledger checkpoint must align to the complete-month retention boundary');
  }
  if (checkpoint.throughMonthIndex === null && checkpoint.throughSequence !== 0) {
    add(['economy', 'ledgerCheckpoint', 'throughSequence'], '[I-12] An un-compacted ledger checkpoint must have sequence zero');
  }
  if (checkpoint.throughMonthIndex !== null && checkpoint.throughMonthIndex >= state.clock.monthIndex) {
    add(['economy', 'ledgerCheckpoint', 'throughMonthIndex'], '[I-12] Ledger checkpoint must precede the current month');
  }
  if (checkpoint.throughSequence + state.economy.ledger.length !== state.economy.ledgerSequence) {
    add(['economy', 'ledgerSequence'], '[I-12] Ledger sequence must reconcile checkpoint and retained detail');
  }
  if (state.economy.ledger.length > M7_MAX_LEDGER_ENTRIES) {
    add(['economy', 'ledger'], `[I-12] Retained ledger entries exceed ${M7_MAX_LEDGER_ENTRIES}`);
  }
  const ledgerAccounts = new Map(state.economy.accounts.map((account) => [account.accountId, account]));
  const ledgerResourceByAccountId = new Map<string, string>();
  const monthEntryCounts = new Map<number, number>();
  const netByAccountId = new Map<string, number>();
  const transferPairDeltas = new Map<string, Map<string, number>>();
  const transferPairAccounts = new Map<string, readonly [string, string]>();
  let previousMonth = checkpoint.throughMonthIndex ?? -1;
  state.economy.ledger.forEach((entry, index) => {
    const expectedSequence = checkpoint.throughSequence + index + 1;
    if (entry.entryId !== formatSequenceId('ledger', expectedSequence)) {
      add(['economy', 'ledger', index, 'entryId'], '[I-12] Ledger entry ID must match its global sequence');
    }
    if (entry.monthIndex < previousMonth || entry.monthIndex > state.clock.monthIndex) {
      add(['economy', 'ledger', index, 'monthIndex'], '[I-12] Ledger months must be ordered and no later than the current month');
    }
    if (checkpoint.throughMonthIndex !== null && entry.monthIndex <= checkpoint.throughMonthIndex) {
      add(['economy', 'ledger', index, 'monthIndex'], '[I-12] Retained ledger detail must follow the checkpoint month');
    }
    if (entry.monthIndex < Math.max(0, state.clock.monthIndex - 1)) {
      add(['economy', 'ledger', index, 'monthIndex'], '[I-12] Ledger detail may contain only the current and prior month');
    }
    previousMonth = entry.monthIndex;
    monthEntryCounts.set(entry.monthIndex, (monthEntryCounts.get(entry.monthIndex) ?? 0) + 1);
    const account = ledgerAccounts.get(entry.accountId);
    const priorResourceId = ledgerResourceByAccountId.get(entry.accountId);
    if ((account && account.resourceId !== entry.resourceId) || (priorResourceId !== undefined && priorResourceId !== entry.resourceId)) {
      add(['economy', 'ledger', index, 'accountId'], '[I-12] Ledger entry must reference an account with the same resource');
    }
    if (!account && (!entry.contractId || !entry.reason.startsWith('escrow_'))) {
      add(['economy', 'ledger', index, 'accountId'], '[I-12] Only a terminal escrow may be absent from active accounts');
    }
    ledgerResourceByAccountId.set(entry.accountId, entry.resourceId);
    netByAccountId.set(entry.accountId, (netByAccountId.get(entry.accountId) ?? 0) + entry.delta);
    const pairedReason = entry.reason === 'public_transfer' || entry.reason === 'escrow_deposit'
      || entry.reason === 'escrow_payment' || entry.reason === 'escrow_refund' || entry.reason === 'contract_delivery';
    if (pairedReason !== (entry.counterpartyAccountId !== null)
      || (entry.counterpartyAccountId !== null && entry.counterpartyAccountId === entry.accountId)
      || (entry.reason === 'public_transfer' && entry.contractId !== null)
      || (entry.reason !== 'public_transfer' && entry.reason !== 'production' && entry.reason !== 'consumption' && entry.contractId === null)) {
      add(['economy', 'ledger', index], '[I-12] Ledger counterparty and contract fields must match the operation');
    }
    if (entry.counterpartyAccountId !== null) {
      const [firstAccountId, secondAccountId] = [entry.accountId, entry.counterpartyAccountId].sort(compareStableIds);
      const pairKey = JSON.stringify([
        entry.monthIndex, entry.resourceId, entry.reason, entry.contractId, entry.commandExecutionId,
        firstAccountId, secondAccountId, Math.abs(entry.delta),
      ]);
      const accountDeltas = transferPairDeltas.get(pairKey) ?? new Map<string, number>();
      accountDeltas.set(entry.accountId, (accountDeltas.get(entry.accountId) ?? 0) + entry.delta);
      transferPairDeltas.set(pairKey, accountDeltas);
      transferPairAccounts.set(pairKey, [firstAccountId, secondAccountId]);
    }
  });
  for (const [pairKey, accountDeltas] of transferPairDeltas) {
    const [firstAccountId, secondAccountId] = transferPairAccounts.get(pairKey)!;
    if (accountDeltas.size !== 2 || !accountDeltas.has(firstAccountId) || !accountDeltas.has(secondAccountId)
      || [...accountDeltas.values()].reduce((sum, delta) => sum + delta, 0) !== 0) {
      add(['economy', 'ledger'], `[I-12] Transfer pair ${pairKey} does not conserve its resource`);
    }
  }
  for (const [monthIndex, count] of monthEntryCounts) {
    const cap = monthIndex === 0 ? M7_LEDGER_MONTH_ZERO_CAP : M7_LEDGER_MONTHLY_CAP;
    if (count > cap) {
      add(['economy', 'ledger'], `[I-12] Month ${monthIndex} exceeds its M7 ledger detail bound ${cap}`);
    }
  }
  for (const account of state.economy.accounts) {
    const expectedBalance = (checkpoint.balancesByAccountId[account.accountId] ?? 0)
      + (netByAccountId.get(account.accountId) ?? 0);
    if (account.balance !== expectedBalance) {
      add(['economy', 'accounts'], `[I-12] Account ${account.accountId} does not reconcile with checkpoint and ledger`);
    }
  }
  const totalCurrency = state.economy.accounts.reduce((sum, account) =>
    account.resourceId === CURRENCY_RESOURCE_ID ? sum + account.balance : sum, 0);
  if (totalCurrency !== M6_TOTAL_CURRENCY) {
    add(['economy', 'accounts'], '[I-12] Settlement treasury plus escrow currency must total 144');
  }
  const population = settlements.reduce((sum, settlement) => sum + settlement.population, 0);
  if (population + state.civics.casualtiesTotal !== M6_INITIAL_TOTAL_POPULATION) {
    add(['civics', 'casualtiesTotal'], '[I-12] Settlement population plus casualtiesTotal must total 6000');
  }
  if (state.supernatural.pacts.some((pact) => pact.titheResourceId !== 'food' && pact.titheResourceId !== 'materials')) {
    add(['supernatural', 'pacts'], '[I-12] M7 pacts may only tithe food or materials, never currency');
  }
}

// ---------------------------------------------------------------------------
// I-13 per-month budget class caps and envelopes over retained events
// ---------------------------------------------------------------------------

function refineM7EventBudgets(state: M7WorldState, add: AddIssue): void {
  const countsByMonth = new Map<number, Map<M7BudgetClass, number>>();
  const totalsByMonth = new Map<number, number>();
  let migrationTotal = 0;
  for (const event of state.events) {
    const budgetClass = (event as { readonly budgetClass?: unknown }).budgetClass;
    if (typeof budgetClass !== 'string' || !(M7_EVENT_BUDGET_CLASSES as readonly string[]).includes(budgetClass)) {
      continue;
    }
    if (budgetClass === 'migration') migrationTotal += 1;
    if (event.monthIndex === 0 && !(M7_MONTH_ZERO_CLASSES as readonly string[]).includes(budgetClass)) {
      add(['events'], `[I-13] Month 0 cannot carry ${budgetClass} events`);
      continue;
    }
    const monthCounts = countsByMonth.get(event.monthIndex) ?? new Map<M7BudgetClass, number>();
    countsByMonth.set(event.monthIndex, monthCounts);
    const count = (monthCounts.get(budgetClass as M7BudgetClass) ?? 0) + 1;
    monthCounts.set(budgetClass as M7BudgetClass, count);
    totalsByMonth.set(event.monthIndex, (totalsByMonth.get(event.monthIndex) ?? 0) + 1);
    const cap = budgetClass === 'public_command' && event.monthIndex === 0
      ? 320
      : M7_MONTHLY_CLASS_CAPS[budgetClass as M7BudgetClass];
    if (count > cap) {
      add(['events'], `[I-13] Month ${event.monthIndex} exceeds ${budgetClass} cap ${cap}`);
    }
  }
  for (const [monthIndex, total] of totalsByMonth) {
    const envelope = monthIndex === 0 ? M7_MONTH_ZERO_ENVELOPE : M7_MONTH_EVENT_CAP;
    if (total > envelope) {
      add(['events'], `[I-13] Month ${monthIndex} exceeds its M7 event envelope ${envelope}`);
    }
  }
  if (migrationTotal > M7_MAX_MIGRATION_EVENTS) {
    add(['events'], `[I-13] Migration events exceed ${M7_MAX_MIGRATION_EVENTS}`);
  }
  // Any format-7 dedicated event must carry a budget class assigned to its type.
  state.events.forEach((event, index) => {
    const candidate = event as unknown as {
      readonly eventFormatVersion?: number;
      readonly type: string;
      readonly budgetClass?: unknown;
    };
    if (candidate.eventFormatVersion !== 7 || !M7_DEDICATED_TYPES.has(candidate.type)) return;
    const mapping = M7_EVENT_BUDGET_CLASSES_BY_TYPE[candidate.type as keyof typeof M7_EVENT_BUDGET_CLASSES_BY_TYPE];
    if (mapping === undefined || !mapping.includes(candidate.budgetClass as M7BudgetClass)) {
      add(['events', index, 'budgetClass'], `[I-13] Budget class ${String(candidate.budgetClass)} is not assigned to ${candidate.type}`);
    }
  });
}

// ---------------------------------------------------------------------------
// I-14 monthly counters and serials
// ---------------------------------------------------------------------------

function refineM7Counters(state: M7WorldState, add: AddIssue): void {
  const retainedCurrentMonthEvents = state.events.filter((event) => event.monthIndex === state.clock.monthIndex);
  if (state.currentMonthEventCount !== retainedCurrentMonthEvents.length) {
    add(['currentMonthEventCount'], '[I-14] currentMonthEventCount must equal the retained current-month event count');
  }
  const retainedBirthCount = retainedCurrentMonthEvents.filter((event) => event.type === 'character_born').length;
  if (state.currentMonthBirthCount !== retainedBirthCount) {
    add(['currentMonthBirthCount'], '[I-14] currentMonthBirthCount must equal retained current-month births');
  }
  const visibleCommandIds = new Set(retainedCurrentMonthEvents.flatMap((event) => {
    const refinement = event as unknown as RefinementEvent;
    return isM7CountedEventFormat(refinement) && refinement.commandExecutionId != null
      ? [refinement.commandExecutionId]
      : [];
  }));
  const expectedCommandIds = [...visibleCommandIds].sort(compareStableIds);
  if (expectedCommandIds.length !== state.currentMonthCommandExecutionIds.length
    || expectedCommandIds.some((id, index) => id !== state.currentMonthCommandExecutionIds[index])) {
    add(['currentMonthCommandExecutionIds'], '[I-14] currentMonthCommandExecutionIds must match the retained current month');
  }
  let maxPactSerial = 0;
  for (const pact of state.supernatural.pacts) {
    const serial = serialOf(pact.pactId, 'pact');
    if (serial === null) {
      add(['supernatural', 'pacts'], '[I-14] Pact IDs must use formatSequenceId("pact", serial)');
    } else if (serial > maxPactSerial) {
      maxPactSerial = serial;
    }
  }
  let maxBreakthroughSerial = 0;
  for (const record of state.supernatural.awakened) {
    const serial = serialOf(record.breakthroughId, 'breakthrough');
    if (serial === null) {
      add(['supernatural', 'awakened'], '[I-14] Breakthrough IDs must use formatSequenceId("breakthrough", serial)');
    } else if (serial > maxBreakthroughSerial) {
      maxBreakthroughSerial = serial;
    }
  }
  state.events.forEach((event, index) => {
    const candidate = event as { readonly eventFormatVersion?: number; readonly type: string; readonly payload?: unknown };
    if (candidate.eventFormatVersion !== 7 || candidate.payload === null || typeof candidate.payload !== 'object') return;
    if (candidate.type === 'pact_formed') {
      const pactId = (candidate.payload as { readonly pactId?: unknown }).pactId;
      if (typeof pactId === 'string') {
        const serial = serialOf(pactId, 'pact');
        if (serial === null) add(['events', index, 'payload', 'pactId'], '[I-14] pact_formed pactId must use the pact sequence format');
        else maxPactSerial = Math.max(maxPactSerial, serial);
      }
    }
    if (candidate.type === 'breakthrough_achieved') {
      const breakthroughId = (candidate.payload as { readonly breakthroughId?: unknown }).breakthroughId;
      if (typeof breakthroughId === 'string') {
        const serial = serialOf(breakthroughId, 'breakthrough');
        if (serial === null) {
          add(['events', index, 'payload', 'breakthroughId'], '[I-14] breakthrough_achieved ID must use the breakthrough sequence format');
        } else {
          maxBreakthroughSerial = Math.max(maxBreakthroughSerial, serial);
        }
      }
    }
  });
  if (state.supernatural.nextPactSerial <= maxPactSerial) {
    add(['supernatural', 'nextPactSerial'], '[I-14] nextPactSerial must be strictly greater than every observed pact serial');
  }
  if (state.supernatural.nextBreakthroughSerial <= maxBreakthroughSerial) {
    add(['supernatural', 'nextBreakthroughSerial'], '[I-14] nextBreakthroughSerial must be strictly greater than every observed breakthrough serial');
  }
}

// ---------------------------------------------------------------------------
// I-15 event reference integrity
// ---------------------------------------------------------------------------

function refineM7EventReferences(state: M7WorldState, add: AddIssue): void {
  const ruinsById = new Map(state.supernatural.ruins.map((ruin) => [ruin.ruinId, ruin]));
  const artifactsById = new Map(state.supernatural.artifacts.map((artifact) => [artifact.artifactId, artifact]));
  const creaturesById = new Map(state.supernatural.creatures.map((creature) => [creature.creatureId, creature]));
  const realmsById = new Map(state.supernatural.realms.map((realm) => [realm.realmId, realm]));
  const pactsById = new Map(state.supernatural.pacts.map((pact) => [pact.pactId, pact]));
  const charactersById = new Map(state.characters.map((character) => [character.characterId as string, character]));
  const settlementsById = new Map(state.economy.settlements.map((settlement) => [settlement.settlementId, settlement]));
  const endedPactIds = new Set<string>();
  for (const event of state.events) {
    const candidate = event as { readonly eventFormatVersion?: number; readonly type: string; readonly payload?: unknown };
    if (candidate.eventFormatVersion !== 7 || candidate.type !== 'pact_ended' || candidate.payload === null
      || typeof candidate.payload !== 'object') continue;
    const pactId = (candidate.payload as { readonly pactId?: unknown }).pactId;
    if (typeof pactId === 'string') endedPactIds.add(pactId);
  }
  const checkRef = (
    kind: string,
    id: unknown,
    index: number,
    field: string,
    allowEndedPact: boolean,
  ): void => {
    if (typeof id !== 'string') return;
    const exists = kind === 'character' ? charactersById.has(id)
      : kind === 'settlement' ? settlementsById.has(id)
        : kind === 'ruin' ? ruinsById.has(id)
          : kind === 'creature' ? creaturesById.has(id)
            : kind === 'pact' ? pactsById.has(id) || (allowEndedPact && endedPactIds.has(id))
              : kind === 'realm' ? realmsById.has(id)
                : kind === 'artifact' ? artifactsById.has(id)
                  : true;
    if (!exists) {
      add(['events', index, 'payload', field], `[I-15] Event references unknown ${kind} ${id}`);
    }
  };
  state.events.forEach((event, index) => {
    const candidate = event as {
      readonly eventFormatVersion?: number;
      readonly type: string;
      readonly payload?: Record<string, unknown>;
    };
    if (candidate.eventFormatVersion !== 7 || !M7_DEDICATED_TYPES.has(candidate.type)
      || candidate.payload === null || typeof candidate.payload !== 'object') return;
    const payload = candidate.payload;
    checkRef('ruin', payload.ruinId, index, 'ruinId', false);
    checkRef('ruin', payload.gateRuinId, index, 'gateRuinId', false);
    checkRef('creature', payload.creatureId, index, 'creatureId', false);
    checkRef('realm', payload.realmId, index, 'realmId', false);
    checkRef('character', payload.characterId, index, 'characterId', false);
    checkRef('character', payload.explorerCharacterId, index, 'explorerCharacterId', false);
    checkRef('character', payload.visitorCharacterId, index, 'visitorCharacterId', false);
    checkRef('character', payload.partnerCharacterId, index, 'partnerCharacterId', false);
    checkRef('character', payload.killerCharacterId, index, 'killerCharacterId', false);
    checkRef('settlement', payload.settlementId, index, 'settlementId', false);
    checkRef('pact', payload.pactId, index, 'pactId', true);
    if (Array.isArray(payload.destroyedArtifactIds)) {
      for (const artifactId of payload.destroyedArtifactIds) {
        checkRef('artifact', artifactId, index, 'destroyedArtifactIds', false);
      }
    }
    for (const field of ['holderRef', 'fromRef', 'toRef'] as const) {
      const entry = payload[field];
      if (entry !== null && typeof entry === 'object') {
        const kind = (entry as { readonly kind?: unknown }).kind;
        const id = (entry as { readonly id?: unknown }).id;
        if (typeof kind === 'string' && kind !== 'none') {
          checkRef(kind, id, index, field, false);
        }
      }
    }
    const patronRef = payload.patronRef;
    if (patronRef !== null && typeof patronRef === 'object') {
      const kind = (patronRef as { readonly kind?: unknown }).kind;
      const id = (patronRef as { readonly id?: unknown }).id;
      if (typeof kind === 'string') checkRef(kind, id, index, 'patronRef', false);
    }
  });
}

// ---------------------------------------------------------------------------
// I-02 .. I-11, I-16 supernatural refiners
// ---------------------------------------------------------------------------

type ResolvedContent = {
  readonly ruins: ReadonlyMap<string, M7RuinBlueprintSource>;
  readonly artifacts: ReadonlyMap<string, M7ArtifactBlueprintSource>;
  readonly species: ReadonlyMap<string, M7CreatureSpeciesSource>;
  readonly realms: ReadonlyMap<string, M7RealmBlueprintSource>;
  readonly paths: ReadonlySet<string>;
  readonly pactRules: Readonly<Record<M7PactKind, M7PactRuleSource>>;
  readonly realmLocationIds: ReadonlySet<string>;
};

function isStrictlySorted<T>(items: readonly T[], key: (item: T) => string): boolean {
  return items.every((item, index) => index === 0 || compareStableIds(key(items[index - 1]!), key(item)) < 0);
}

function forceSorted<T>(items: readonly T[], key: (item: T) => string): T[] {
  return [...items].sort((left, right) => compareStableIds(key(left), key(right)));
}

function resolveContent(content: M7StateContentSource): ResolvedContent {
  const ruins = new Map(forceSorted(content.ruinBlueprints, (entry) => entry.blueprintId)
    .map((entry) => [entry.blueprintId, entry]));
  const artifacts = new Map(forceSorted(content.artifactBlueprints, (entry) => entry.blueprintId)
    .map((entry) => [entry.blueprintId, entry]));
  const species = new Map(forceSorted(content.creatureSpecies, (entry) => entry.speciesId)
    .map((entry) => [entry.speciesId, entry]));
  const realms = new Map(forceSorted(content.realmBlueprints, (entry) => entry.blueprintId)
    .map((entry) => [entry.blueprintId, entry]));
  return {
    ruins,
    artifacts,
    species,
    realms,
    paths: new Set(content.breakthroughPathIds),
    pactRules: content.pactRules,
    realmLocationIds: new Set(content.realmBlueprints.map((entry) => entry.realmLocationId)),
  };
}

function refineSupernatural(
  state: M7WorldState,
  content: ResolvedContent,
  add: AddIssue,
): void {
  const slice = state.supernatural;
  const characterById = new Map(state.characters.map((character) => [character.characterId as string, character]));
  const livingCharacterIds = new Set(state.characters
    .filter((character) => character.status === 'living')
    .map((character) => character.characterId as string));
  const settlementsById = new Map(state.economy.settlements.map((settlement) => [settlement.settlementId, settlement]));
  const ruinsById = new Map(slice.ruins.map((ruin) => [ruin.ruinId, ruin]));
  const artifactsById = new Map(slice.artifacts.map((artifact) => [artifact.artifactId, artifact]));
  const creaturesById = new Map(slice.creatures.map((creature) => [creature.creatureId, creature]));
  const pactsById = new Map(slice.pacts.map((pact) => [pact.pactId, pact]));
  const realmsById = new Map(slice.realms.map((realm) => [realm.realmId, realm]));

  // ---- I-02: strict slice shape, ordering, uniqueness and caps ----
  if (slice.ruins.length !== 4) add(['supernatural', 'ruins'], '[I-02] M7 keeps exactly 4 ruin records');
  if (slice.creatures.length !== 4) add(['supernatural', 'creatures'], '[I-02] M7 keeps exactly 4 creature records');
  if (slice.realms.length !== 4) add(['supernatural', 'realms'], '[I-02] M7 keeps exactly 4 realm records');
  if (slice.artifacts.length > 8) add(['supernatural', 'artifacts'], '[I-02] M7 allows at most 8 artifact instances');
  if (slice.pacts.length > 8) add(['supernatural', 'pacts'], '[I-02] M7 allows at most 8 active pacts');
  if (slice.awakened.length > M7_MAX_AWAKENED_BEINGS) {
    add(['supernatural', 'awakened'], '[I-02] M7 allows at most 6 lifetime awakened records');
  }
  if (!isStrictlySorted(slice.ruins, (ruin) => ruin.ruinId)) {
    add(['supernatural', 'ruins'], '[I-02] Ruins must be unique and strictly sorted by ruinId');
  }
  if (!isStrictlySorted(slice.artifacts, (artifact) => artifact.artifactId)) {
    add(['supernatural', 'artifacts'], '[I-02] Artifacts must be unique and strictly sorted by artifactId');
  }
  if (!isStrictlySorted(slice.creatures, (creature) => creature.creatureId)) {
    add(['supernatural', 'creatures'], '[I-02] Creatures must be unique and strictly sorted by creatureId');
  }
  if (!isStrictlySorted(slice.pacts, (pact) => pact.pactId)) {
    add(['supernatural', 'pacts'], '[I-02] Pacts must be unique and strictly sorted by pactId');
  }
  if (!isStrictlySorted(slice.realms, (realm) => realm.realmId)) {
    add(['supernatural', 'realms'], '[I-02] Realms must be unique and strictly sorted by realmId');
  }
  if (!isStrictlySorted(slice.awakened, (record) => record.breakthroughId)) {
    add(['supernatural', 'awakened'], '[I-02] Awakened records must be unique and strictly sorted by breakthroughId');
  }
  const ruinBlueprintsSeen = new Set<string>();
  for (const [index, ruin] of slice.ruins.entries()) {
    const blueprint = content.ruins.get(ruin.blueprintId);
    if (!blueprint) {
      add(['supernatural', 'ruins', index, 'blueprintId'], `[I-02] Unknown ruin blueprint ${ruin.blueprintId}`);
    }
    if (ruin.ruinId !== m7RuinId(ruin.blueprintId)) {
      add(['supernatural', 'ruins', index, 'ruinId'], '[I-02] Ruin ID must derive from its blueprint ID');
    }
    if (ruinBlueprintsSeen.has(ruin.blueprintId)) {
      add(['supernatural', 'ruins', index, 'blueprintId'], '[I-02] Each ruin blueprint appears exactly once');
    }
    ruinBlueprintsSeen.add(ruin.blueprintId);
  }
  if (ruinBlueprintsSeen.size !== content.ruins.size) {
    add(['supernatural', 'ruins'], '[I-02] Ruins must cover exactly the 4 content ruin blueprints');
  }
  const artifactBlueprintsSeen = new Set<string>();
  for (const [index, artifact] of slice.artifacts.entries()) {
    if (!content.artifacts.has(artifact.blueprintId)) {
      add(['supernatural', 'artifacts', index, 'blueprintId'], `[I-02] Unknown artifact blueprint ${artifact.blueprintId}`);
    }
    if (artifact.artifactId !== m7ArtifactId(artifact.blueprintId)) {
      add(['supernatural', 'artifacts', index, 'artifactId'], '[I-02] Artifact ID must derive from its blueprint ID');
    }
    if (artifactBlueprintsSeen.has(artifact.blueprintId)) {
      add(['supernatural', 'artifacts', index, 'blueprintId'], '[I-02] Each artifact blueprint has at most one instance');
    }
    artifactBlueprintsSeen.add(artifact.blueprintId);
  }
  const speciesSeen = new Set<string>();
  for (const [index, creature] of slice.creatures.entries()) {
    if (!content.species.has(creature.speciesId)) {
      add(['supernatural', 'creatures', index, 'speciesId'], `[I-02] Unknown creature species ${creature.speciesId}`);
    }
    if (creature.creatureId !== m7CreatureId(creature.speciesId)) {
      add(['supernatural', 'creatures', index, 'creatureId'], '[I-02] Creature ID must derive from its species ID');
    }
    if (speciesSeen.has(creature.speciesId)) {
      add(['supernatural', 'creatures', index, 'speciesId'], '[I-02] Each creature species appears exactly once');
    }
    speciesSeen.add(creature.speciesId);
  }
  if (speciesSeen.size !== content.species.size) {
    add(['supernatural', 'creatures'], '[I-02] Creatures must cover exactly the 4 content species');
  }
  const realmBlueprintsSeen = new Set<string>();
  for (const [index, realm] of slice.realms.entries()) {
    const blueprint = content.realms.get(realm.blueprintId);
    if (!blueprint) {
      add(['supernatural', 'realms', index, 'blueprintId'], `[I-02] Unknown realm blueprint ${realm.blueprintId}`);
    }
    if (realm.realmId !== m7RealmId(realm.blueprintId)) {
      add(['supernatural', 'realms', index, 'realmId'], '[I-02] Realm ID must derive from its blueprint ID');
    }
    if (realmBlueprintsSeen.has(realm.blueprintId)) {
      add(['supernatural', 'realms', index, 'blueprintId'], '[I-02] Each realm blueprint appears exactly once');
    }
    realmBlueprintsSeen.add(realm.blueprintId);
    if (blueprint) {
      if (realm.gateRuinId !== m7RuinId(blueprint.gateRuinBlueprintId)) {
        add(['supernatural', 'realms', index, 'gateRuinId'], '[I-02] Realm gate ruin must match its blueprint mapping');
      }
      if (realm.hiddenRelicBlueprintId !== blueprint.hiddenRelicBlueprintId) {
        add(['supernatural', 'realms', index, 'hiddenRelicBlueprintId'], '[I-02] Realm hidden relic must match its blueprint');
      }
    }
    if (!content.realms.has(realm.blueprintId)) continue;
    const contentRealm = content.realms.get(realm.blueprintId)!;
    if (realm.realmLocationId !== contentRealm.realmLocationId) {
      add(['supernatural', 'realms', index, 'realmLocationId'], '[I-02] Realm location ID must match its blueprint');
    }
  }
  if (realmBlueprintsSeen.size !== content.realms.size) {
    add(['supernatural', 'realms'], '[I-02] Realms must cover exactly the 4 content realm blueprints');
  }

  // ---- I-03: ruins ----
  const ruinProvinces = new Set<string>();
  for (const [index, ruin] of slice.ruins.entries()) {
    const blueprint = content.ruins.get(ruin.blueprintId);
    if (blueprint) {
      if (!blueprint.candidateProvinceIds.includes(ruin.provinceId)) {
        add(['supernatural', 'ruins', index, 'provinceId'], '[I-03] Ruin province must be in its blueprint candidate pair');
      }
      if (ruin.remainingRelicBlueprintId !== null
        && ruin.remainingRelicBlueprintId !== blueprint.remainingRelicBlueprintId) {
        add(['supernatural', 'ruins', index, 'remainingRelicBlueprintId'], '[I-03] Ruin remaining relic must match its blueprint content');
      }
    }
    if (ruinProvinces.has(ruin.provinceId)) {
      add(['supernatural', 'ruins', index, 'provinceId'], '[I-03] The 4 ruins must occupy 4 distinct provinces');
    }
    ruinProvinces.add(ruin.provinceId);
    if (ruin.wardBroken !== (ruin.status !== 'sealed')) {
      add(['supernatural', 'ruins', index, 'wardBroken'], '[I-03] Ruin wardBroken must match its non-sealed status');
    }
    if (ruin.status === 'collapsed'
      && (ruin.remainingRelicBlueprintId !== null || ruin.heldArtifactId !== null)) {
      add(['supernatural', 'ruins', index], '[I-03] A collapsed ruin has no remaining relic and holds no artifact');
    }
    if (ruin.remainingRelicBlueprintId !== null
      && slice.artifacts.some((artifact) => artifact.blueprintId === ruin.remainingRelicBlueprintId)) {
      add(['supernatural', 'ruins', index, 'remainingRelicBlueprintId'], '[I-03] A pending relic blueprint must not have an instance yet');
    }
    if (ruin.heldArtifactId === null) {
      const holding = slice.artifacts.filter((artifact) =>
        artifact.holder.kind === 'ruin' && artifact.holder.id === ruin.ruinId);
      if (holding.length > 0) {
        add(['supernatural', 'ruins', index, 'heldArtifactId'], '[I-03] A ruin must list every artifact it holds');
      }
    } else {
      const held = artifactsById.get(ruin.heldArtifactId);
      if (!held || held.holder.kind !== 'ruin' || held.holder.id !== ruin.ruinId || held.status !== 'intact') {
        add(['supernatural', 'ruins', index, 'heldArtifactId'], '[I-03] heldArtifactId must name an intact artifact held by this ruin');
      }
    }
  }

  // ---- I-04: artifact provenance and holder integrity ----
  const referenceExists = (entry: { readonly kind: string; readonly id: string | null }): boolean => {
    if (entry.kind === 'none') return entry.id === null;
    if (entry.id === null) return false;
    if (entry.kind === 'character') return characterById.has(entry.id);
    if (entry.kind === 'settlement') return settlementsById.has(entry.id);
    if (entry.kind === 'ruin') return ruinsById.has(entry.id);
    if (entry.kind === 'creature') return creaturesById.has(entry.id);
    return false;
  };
  const aliveHolder = (entry: { readonly kind: string; readonly id: string | null }): boolean => {
    if (entry.kind === 'none') return entry.id === null;
    if (entry.kind === 'character') return entry.id !== null && livingCharacterIds.has(entry.id);
    if (entry.kind === 'settlement') return entry.id !== null && settlementsById.has(entry.id);
    if (entry.kind === 'ruin') return entry.id !== null && ruinsById.has(entry.id);
    if (entry.kind === 'creature') return entry.id !== null && creaturesById.has(entry.id);
    return false;
  };
  const artifactBand = new Map<string, number>();
  for (const artifact of slice.artifacts) {
    artifactBand.set(artifact.artifactId, content.artifacts.get(artifact.blueprintId)?.bandBP ?? 0);
  }
  for (const [index, artifact] of slice.artifacts.entries()) {
    const provenance = artifact.provenance;
    if (provenance.length === 0) {
      add(['supernatural', 'artifacts', index, 'provenance'], '[I-04] Provenance must not be empty');
      continue;
    }
    const first = provenance[0]!;
    if (first.kind !== 'recorded' || !refEquals(first.fromRef, { kind: 'none', id: null })) {
      add(['supernatural', 'artifacts', index, 'provenance', 0], '[I-04] Provenance must start with recorded from none');
    }
    let previous = first;
    for (let entryIndex = 1; entryIndex < provenance.length; entryIndex += 1) {
      const entry = provenance[entryIndex]!;
      if (entry.monthIndex < previous.monthIndex
        || (entry.monthIndex === previous.monthIndex && compareStableIds(previous.eventId, entry.eventId) >= 0)) {
        add(['supernatural', 'artifacts', index, 'provenance', entryIndex], '[I-04] Provenance must be strictly ordered by (monthIndex, eventId)');
      }
      if (!refEquals(previous.toRef, entry.fromRef)) {
        add(['supernatural', 'artifacts', index, 'provenance', entryIndex], '[I-04] Provenance links must chain toRef into fromRef');
      }
      previous = entry;
    }
    for (const [entryIndex, entry] of provenance.entries()) {
      if (entry.monthIndex > state.clock.monthIndex) {
        add(['supernatural', 'artifacts', index, 'provenance', entryIndex, 'monthIndex'], '[I-04] Provenance months cannot be future-dated');
      }
      if (!referenceExists(entry.fromRef) || !referenceExists(entry.toRef)) {
        add(['supernatural', 'artifacts', index, 'provenance', entryIndex], '[I-04] Provenance references must resolve to existing records');
      }
      if (entry.kind === 'destroyed' && entryIndex !== provenance.length - 1) {
        add(['supernatural', 'artifacts', index, 'provenance', entryIndex, 'kind'], '[I-04] A destroyed provenance entry must be last');
      }
    }
    const last = provenance[provenance.length - 1]!;
    if (!refEquals(last.toRef, artifact.holder)) {
      add(['supernatural', 'artifacts', index, 'holder'], '[I-04] Artifact holder must equal the final provenance toRef');
    }
    if (!aliveHolder(artifact.holder)) {
      add(['supernatural', 'artifacts', index, 'holder'], '[I-04] Artifact holder must resolve to a live record');
    }
    if (artifact.status === 'destroyed') {
      if (artifact.holder.kind !== 'none' || artifact.holder.id !== null || last.kind !== 'destroyed') {
        add(['supernatural', 'artifacts', index, 'status'], '[I-04] A destroyed artifact has holder none and a final destroyed entry');
      }
    } else if (last.kind === 'destroyed') {
      add(['supernatural', 'artifacts', index, 'status'], '[I-04] A destroyed provenance entry requires destroyed status');
    }
  }

  // ---- I-05: artifact content band/capability and per-character cap ----
  for (const blueprint of content.artifacts.values()) {
    if (blueprint.bandBP < 300 || blueprint.bandBP > 600) {
      add(['supernatural'], `[I-05] Artifact blueprint ${blueprint.blueprintId} bandBP is outside 300..600`);
    }
    if (!(M7_ARTIFACT_CAPABILITIES as readonly string[]).includes(blueprint.capability)) {
      add(['supernatural'], `[I-05] Artifact blueprint ${blueprint.blueprintId} capability is outside the closed enum`);
    }
  }
  const intactByCharacter = new Map<string, number>();
  for (const artifact of slice.artifacts) {
    if (artifact.status !== 'intact' || artifact.holder.kind !== 'character' || artifact.holder.id === null) continue;
    const count = (intactByCharacter.get(artifact.holder.id) ?? 0) + 1;
    intactByCharacter.set(artifact.holder.id, count);
    if (count > M7_MAX_ARTIFACTS_PER_CHARACTER) {
      add(['supernatural', 'artifacts'], `[I-05] A character may hold at most ${M7_MAX_ARTIFACTS_PER_CHARACTER} intact artifacts`);
    }
  }

  // ---- I-06: pacts ----
  const pactsByCharacter = new Map<string, number>();
  const pactsByCreature = new Map<string, number>();
  const pactsByPatron = new Map<string, number>();
  for (const [index, pact] of slice.pacts.entries()) {
    const rule = content.pactRules[pact.kind];
    if (!rule) {
      add(['supernatural', 'pacts', index, 'kind'], '[I-06] Pact kind must be one of the 4 frozen kinds');
    } else {
      if (pact.patronRef.kind !== rule.patronKind) {
        add(['supernatural', 'pacts', index, 'patronRef', 'kind'], '[I-06] Pact patron kind must match the pact kind');
      }
      if (pact.titheResourceId !== rule.titheResourceId) {
        add(['supernatural', 'pacts', index, 'titheResourceId'], '[I-06] Pact tithe resource must match its kind');
      }
      if (pact.termMonths !== rule.termMonths) {
        add(['supernatural', 'pacts', index, 'termMonths'], '[I-06] Pact term must equal the content term for its kind');
      }
    }
    const patronAlive = pact.patronRef.kind === 'creature'
      ? creaturesById.get(pact.patronRef.id)?.status === 'active'
      : pact.patronRef.kind === 'ruin'
        ? ruinsById.get(pact.patronRef.id)?.wardBroken === true
        : pact.patronRef.kind === 'realm'
          ? realmsById.get(pact.patronRef.id)?.status === 'open'
          : false;
    if (!patronAlive) {
      add(['supernatural', 'pacts', index, 'patronRef'], '[I-06] Pact patron must be an active creature, broken-ward ruin or open realm');
    }
    const partner = characterById.get(pact.partnerCharacterId);
    if (!partner || partner.status !== 'living') {
      add(['supernatural', 'pacts', index, 'partnerCharacterId'], '[I-06] Pact partner must be a living character');
    } else {
      const realmBound = content.realmLocationIds.has(partner.locationId)
        || slice.realms.some((realm) => realm.visitorCharacterId === pact.partnerCharacterId);
      if (realmBound) {
        add(['supernatural', 'pacts', index, 'partnerCharacterId'], '[I-06] Pact partner must not be realm-bound');
      }
      const authority = derivePoliticsAuthority({
        politics: state.politics,
        characters: state.characters.map((character) => ({
          characterId: character.characterId,
          status: character.status,
          birthMonthIndex: character.birthMonthIndex,
        })),
        characterId: pact.partnerCharacterId as Parameters<typeof derivePoliticsAuthority>[0]['characterId'],
        monthIndex: state.clock.monthIndex,
      });
      if (!authority.permissions.includes(`account.spend:${pact.settlementId}`)) {
        add(['supernatural', 'pacts', index, 'settlementId'], '[I-06] Pact partner must hold account.spend authority for the settlement');
      }
    }
    if (!settlementsById.has(pact.settlementId)) {
      add(['supernatural', 'pacts', index, 'settlementId'], '[I-06] Pact settlement must exist');
    }
    if (pact.startedMonthIndex > state.clock.monthIndex) {
      add(['supernatural', 'pacts', index, 'startedMonthIndex'], '[I-06] Pact start month cannot be future-dated');
    }
    if (pact.patronRef.kind === 'creature') {
      const count = (pactsByCreature.get(pact.patronRef.id) ?? 0) + 1;
      pactsByCreature.set(pact.patronRef.id, count);
      if (count > M7_MAX_PACTS_PER_CREATURE) {
        add(['supernatural', 'pacts', index, 'patronRef'], '[I-06] A creature patron supports at most 2 active pacts');
      }
    } else {
      const key = `${pact.patronRef.kind}:${pact.patronRef.id}`;
      const count = (pactsByPatron.get(key) ?? 0) + 1;
      pactsByPatron.set(key, count);
      const cap = pact.patronRef.kind === 'ruin'
        ? M7_MAX_ACTIVE_PACTS_PER_PATRON_RUIN
        : M7_MAX_ACTIVE_PACTS_PER_PATRON_REALM;
      if (count > cap) {
        add(['supernatural', 'pacts', index, 'patronRef'], `[I-06] A ${pact.patronRef.kind} patron supports at most ${cap} active pacts`);
      }
    }
    const characterCount = (pactsByCharacter.get(pact.partnerCharacterId) ?? 0) + 1;
    pactsByCharacter.set(pact.partnerCharacterId, characterCount);
    if (characterCount > M7_MAX_PACTS_PER_CHARACTER) {
      add(['supernatural', 'pacts', index, 'partnerCharacterId'], '[I-06] A character may be partner to at most 1 active pact');
    }
    if (serialOf(pact.pactId, 'pact') === null) {
      add(['supernatural', 'pacts', index, 'pactId'], '[I-06] Pact IDs must use the pact sequence format');
    } else if (serialOf(pact.pactId, 'pact')! >= slice.nextPactSerial) {
      add(['supernatural', 'pacts', index, 'pactId'], '[I-06] Pact serial must be below nextPactSerial');
    }
  }

  // ---- I-07: realms and isolation ----
  const realmLocations = new Set<string>([
    ...content.realmLocationIds,
    ...slice.realms.map((realm) => realm.realmLocationId),
  ]);
  const visitors = slice.realms.filter((realm) => realm.visitorCharacterId !== null);
  if (visitors.length > M7_MAX_REALM_VISITORS) {
    add(['supernatural', 'realms'], '[I-07] At most one realm may hold a visitor');
  }
  for (const [index, realm] of slice.realms.entries()) {
    const blueprint = content.realms.get(realm.blueprintId);
    const gateRuin = ruinsById.get(realm.gateRuinId);
    if (!gateRuin) {
      add(['supernatural', 'realms', index, 'gateRuinId'], '[I-07] Realm gate ruin must exist');
    }
    if (blueprint && gateRuin && gateRuin.blueprintId !== blueprint.gateRuinBlueprintId) {
      add(['supernatural', 'realms', index, 'gateRuinId'], '[I-07] Realm must bind the gate ruin of its blueprint');
    }
    if ((realm.status === 'open') !== (gateRuin?.wardBroken === true)) {
      add(['supernatural', 'realms', index, 'status'], '[I-07] Realm is open iff its gate ruin ward is broken');
    }
    const visitorId = realm.visitorCharacterId;
    if (visitorId === null) {
      if (realm.enteredMonthIndex !== null || realm.monthsInside !== 0 || realm.trapMonths !== 0
        || realm.trialPasses !== 0 || realm.fails !== 0) {
        add(['supernatural', 'realms', index], '[I-07] A realm without a visitor keeps zero counters');
      }
    } else {
      const visitor = characterById.get(visitorId);
      if (!visitor || visitor.status !== 'living') {
        add(['supernatural', 'realms', index, 'visitorCharacterId'], '[I-07] Realm visitor must be a living character');
      } else {
        if (visitor.locationId !== realm.realmLocationId) {
          add(['supernatural', 'realms', index, 'visitorCharacterId'], '[I-07] A realm visitor must be located at the realm location');
        }
        if (visitor.activeActivityId !== null) {
          add(['supernatural', 'realms', index, 'visitorCharacterId'], '[I-07] A realm visitor must not have an active activity');
        }
        if (state.contracts.some((contract) => contract.status === 'accepted'
          && contract.recipientCharacterId === visitorId)) {
          add(['supernatural', 'realms', index, 'visitorCharacterId'], '[I-07] A realm visitor must not hold an accepted contract');
        }
      }
      if (realm.enteredMonthIndex === null || realm.enteredMonthIndex > state.clock.monthIndex) {
        add(['supernatural', 'realms', index, 'enteredMonthIndex'], '[I-07] A realm visitor needs a valid entry month');
      }
    }
  }
  for (const [index, character] of state.characters.entries()) {
    if (!realmLocations.has(character.locationId)) continue;
    const owner = slice.realms.find((realm) => realm.realmLocationId === character.locationId
      && realm.visitorCharacterId === character.characterId);
    if (!owner) {
      add(['characters', index, 'locationId'], '[I-07] Only the realm visitor may stand at a realm location');
    }
  }
  state.goals.forEach((goal, index) => {
    const targetId = 'targetId' in goal ? goal.targetId : null;
    const targetProvinceId = 'targetProvinceId' in goal ? goal.targetProvinceId : null;
    if ((targetId !== null && realmLocations.has(targetId))
      || (targetProvinceId !== null && realmLocations.has(targetProvinceId))) {
      add(['goals', index], '[I-07] No goal may reference a realm location');
    }
  });
  state.activities.forEach((activity, index) => {
    if (realmLocations.has(activity.targetId)) {
      add(['activities', index, 'targetId'], '[I-07] No activity may reference a realm location');
    }
  });
  state.contracts.forEach((contract, index) => {
    if (contract.objective.kind === 'reach_province' && realmLocations.has(contract.objective.targetProvinceId)) {
      add(['contracts', index, 'objective', 'targetProvinceId'], '[I-07] No contract may reference a realm location');
    }
  });

  // ---- I-08: creatures ----
  for (const [index, creature] of slice.creatures.entries()) {
    const species = content.species.get(creature.speciesId);
    if (species && !species.habitatProvinceIds.includes(creature.provinceId)) {
      add(['supernatural', 'creatures', index, 'provinceId'], '[I-08] Creature province must be one of its two habitat provinces');
    }
    if (creature.status === 'dead'
      && (creature.goals.length !== 0 || creature.obligations.length !== 0 || creature.cooldownUntilMonthIndex !== null)) {
      add(['supernatural', 'creatures', index], '[I-08] A dead creature keeps no goals, obligations or cooldown');
    }
    for (const [goalIndex, goal] of creature.goals.entries()) {
      if (goal.goalId !== m7GoalId(creature.creatureId, goal.startedMonthIndex, goal.kind)) {
        add(['supernatural', 'creatures', index, 'goals', goalIndex, 'goalId'], '[I-08] Goal IDs derive from creature, start month and kind');
      }
      if (goal.startedMonthIndex > state.clock.monthIndex) {
        add(['supernatural', 'creatures', index, 'goals', goalIndex, 'startedMonthIndex'], '[I-08] Goal start month cannot be future-dated');
      }
      if (goal.kind === 'wander' || goal.kind === 'seek_pact') {
        if (goal.targetRef !== null) {
          add(['supernatural', 'creatures', index, 'goals', goalIndex, 'targetRef'], '[I-08] Wander and seek_pact goals carry no target');
        }
      } else if (goal.kind === 'hunt') {
        if (goal.targetRef === null || goal.targetRef.kind !== 'character' || goal.targetRef.id === null
          || !livingCharacterIds.has(goal.targetRef.id)) {
          add(['supernatural', 'creatures', index, 'goals', goalIndex, 'targetRef'], '[I-08] A hunt target must be a living character');
        }
      } else if (goal.kind === 'guard' || goal.kind === 'hoard') {
        const target = goal.targetRef !== null && goal.targetRef.kind === 'ruin' && goal.targetRef.id !== null
          ? ruinsById.get(goal.targetRef.id)
          : undefined;
        if (!target || target.provinceId !== creature.provinceId) {
          add(['supernatural', 'creatures', index, 'goals', goalIndex, 'targetRef'], '[I-08] A guard or hoard target must be a ruin in the creature province');
        }
      }
    }
    let previousMemoryKey: readonly [number, string] | null = null;
    for (const [memoryIndex, memory] of creature.memory.entries()) {
      if (memory.monthIndex > state.clock.monthIndex) {
        add(['supernatural', 'creatures', index, 'memory', memoryIndex, 'monthIndex'], '[I-08] Memory months cannot be future-dated');
      }
      if (previousMemoryKey !== null
        && (memory.monthIndex < previousMemoryKey[0]
          || (memory.monthIndex === previousMemoryKey[0] && compareStableIds(previousMemoryKey[1], memory.memoryId) >= 0))) {
        add(['supernatural', 'creatures', index, 'memory', memoryIndex], '[I-08] Memory must be sorted by (monthIndex, memoryId)');
      }
      previousMemoryKey = [memory.monthIndex, memory.memoryId];
      if (memory.characterId !== null && !characterById.has(memory.characterId)) {
        add(['supernatural', 'creatures', index, 'memory', memoryIndex, 'characterId'], '[I-08] Memory character must resolve to a character record');
      }
      if (memory.settlementId !== null && !settlementsById.has(memory.settlementId)) {
        add(['supernatural', 'creatures', index, 'memory', memoryIndex, 'settlementId'], '[I-08] Memory settlement must resolve to a settlement');
      }
    }
    for (const [obligationIndex, obligation] of creature.obligations.entries()) {
      if (!pactsById.has(obligation.pactId)) {
        add(['supernatural', 'creatures', index, 'obligations', obligationIndex, 'pactId'], '[I-08] Creature obligations must reference an active pact');
      }
    }
  }

  // ---- I-09: awakened records ----
  const awakenedByCharacter = new Map<string, number>();
  for (const [index, record] of slice.awakened.entries()) {
    const character = characterById.get(record.characterId);
    if (!character) {
      add(['supernatural', 'awakened', index, 'characterId'], '[I-09] Awakened character must resolve to a character record');
    }
    if (!content.paths.has(record.pathId)) {
      add(['supernatural', 'awakened', index, 'pathId'], '[I-09] Awakened path must be one of the 3 content paths');
    }
    const count = (awakenedByCharacter.get(record.characterId) ?? 0) + 1;
    awakenedByCharacter.set(record.characterId, count);
    if (count > 1) {
      add(['supernatural', 'awakened', index, 'characterId'], '[I-09] A character has at most one lifetime awakened record');
    }
    const endedFields = record.endedMonthIndex !== null && record.endReason !== null;
    if (record.status === 'ended') {
      if (!endedFields) {
        add(['supernatural', 'awakened', index], '[I-09] Ended awakened records carry endedMonthIndex and endReason');
      } else if (record.endedMonthIndex! < record.achievedMonthIndex || record.endedMonthIndex! > state.clock.monthIndex) {
        add(['supernatural', 'awakened', index, 'endedMonthIndex'], '[I-09] Ended month must lie between achievement and the current month');
      }
    } else {
      if (record.endedMonthIndex !== null || record.endReason !== null) {
        add(['supernatural', 'awakened', index], '[I-09] Active awakened records carry no ended fields');
      }
      if (character && character.status !== 'living') {
        add(['supernatural', 'awakened', index, 'characterId'], '[I-09] Active awakened records require a living character');
      }
    }
    if (record.achievedMonthIndex > state.clock.monthIndex) {
      add(['supernatural', 'awakened', index, 'achievedMonthIndex'], '[I-09] Achievement month cannot be future-dated');
    }
    if (character && record.achievedMonthIndex < character.birthMonthIndex) {
      add(['supernatural', 'awakened', index, 'achievedMonthIndex'], '[I-09] Achievement cannot predate birth');
    }
    if (serialOf(record.breakthroughId, 'breakthrough') === null) {
      add(['supernatural', 'awakened', index, 'breakthroughId'], '[I-09] Breakthrough IDs must use the breakthrough sequence format');
    } else if (serialOf(record.breakthroughId, 'breakthrough')! >= slice.nextBreakthroughSerial) {
      add(['supernatural', 'awakened', index, 'breakthroughId'], '[I-09] Breakthrough serial must be below nextBreakthroughSerial');
    }
  }

  // ---- I-10: rarity, wear and non-inheritance ----
  const achievementCountByMonth = new Map<number, number>();
  const weakenedByRecord = new Map<string, number>();
  for (const event of state.events) {
    const candidate = event as {
      readonly eventFormatVersion?: number;
      readonly monthIndex: number;
      readonly type: string;
      readonly payload?: unknown;
    };
    if (candidate.eventFormatVersion !== 7 || candidate.payload === null || typeof candidate.payload !== 'object') continue;
    if (candidate.type === 'breakthrough_achieved') {
      if (candidate.monthIndex === 0) {
        add(['events'], '[I-10] Month 0 cannot contain a breakthrough_achieved event');
      }
      const count = (achievementCountByMonth.get(candidate.monthIndex) ?? 0) + 1;
      achievementCountByMonth.set(candidate.monthIndex, count);
      if (count > 1) {
        add(['events'], '[I-10] At most one breakthrough_achieved per world month');
      }
    }
    if (candidate.type === 'breakthrough_weakened') {
      const breakthroughId = (candidate.payload as { readonly breakthroughId?: unknown }).breakthroughId;
      if (typeof breakthroughId === 'string') {
        const count = (weakenedByRecord.get(breakthroughId) ?? 0) + 1;
        weakenedByRecord.set(breakthroughId, count);
        if (count > 1) {
          add(['events'], '[I-10] At most one breakthrough_weakened per record per world');
        }
      }
    }
  }
  for (const [index, record] of slice.awakened.entries()) {
    const character = characterById.get(record.characterId);
    if (character && record.achievedMonthIndex <= character.birthMonthIndex) {
      add(['supernatural', 'awakened', index, 'achievedMonthIndex'], '[I-10] Newborns cannot awaken in their birth month (non-inheritance)');
    }
    const horizon = record.status === 'ended' && record.endedMonthIndex !== null
      ? record.endedMonthIndex
      : state.clock.monthIndex;
    if (record.wearMonths > horizon - record.achievedMonthIndex) {
      add(['supernatural', 'awakened', index, 'wearMonths'], '[I-10] Awakened wearMonths cannot exceed the month difference');
    }
  }

  // ---- I-11: bounded escalation ----
  for (const character of state.characters) {
    if (character.status !== 'living') continue;
    const characterId = character.characterId as string;
    const activeAwakened = slice.awakened.filter((record) => record.characterId === characterId
      && record.status === 'active' && record.wearMonths < M7_AWAKENED_DECAY_START_MONTHS);
    const bonus = activeAwakened.length > 0 ? M7_TIER_BONUS_BP : 0;
    const artifactTotal = slice.artifacts
      .filter((artifact) => artifact.holder.kind === 'character' && artifact.holder.id === characterId
        && artifact.status === 'intact')
      .reduce((sum, artifact) => sum + (artifactBand.get(artifact.artifactId) ?? 0), 0);
    const pactTotal = slice.pacts
      .filter((pact) => pact.partnerCharacterId === characterId && pact.breachCount === 0)
      .reduce((sum) => sum + M7_PACT_GRANT_BP, 0);
    const total = bonus + artifactTotal + pactTotal;
    if (total > M7_ESCALATION_CAP_BP) {
      add(['supernatural', 'awakened'], `[I-11] ${characterId} escalationTotalBP ${total} exceeds ${M7_ESCALATION_CAP_BP}`);
    }
    if (activeAwakened.length === 0 && total > M7_NON_AWAKENED_CAP_BP) {
      add(['supernatural', 'awakened'], `[I-11] Non-awakened ${characterId} escalationTotalBP ${total} exceeds ${M7_NON_AWAKENED_CAP_BP}`);
    }
  }

  // ---- I-16: no dangling active references at month end ----
  for (const [index, pact] of slice.pacts.entries()) {
    if (pact.patronRef.kind === 'creature') {
      const creature = creaturesById.get(pact.patronRef.id);
      if (!creature || creature.status !== 'active') {
        add(['supernatural', 'pacts', index, 'patronRef'], '[I-16] Active pact references a dead or missing patron creature');
      }
    } else if (pact.patronRef.kind === 'ruin' && !ruinsById.has(pact.patronRef.id)) {
      add(['supernatural', 'pacts', index, 'patronRef'], '[I-16] Active pact references a missing patron ruin');
    } else if (pact.patronRef.kind === 'realm' && !realmsById.has(pact.patronRef.id)) {
      add(['supernatural', 'pacts', index, 'patronRef'], '[I-16] Active pact references a missing patron realm');
    }
    if (!livingCharacterIds.has(pact.partnerCharacterId)) {
      add(['supernatural', 'pacts', index, 'partnerCharacterId'], '[I-16] Active pact references a dead or missing partner');
    }
  }
  const activityIds = new Set(state.activities.map((activity) => activity.activityId));
  for (const [index, character] of state.characters.entries()) {
    if (character.activeActivityId !== null && !activityIds.has(character.activeActivityId)) {
      add(['characters', index, 'activeActivityId'], '[I-16] Active activityId must reference an existing activity');
    }
  }
  for (const [index, contract] of state.contracts.entries()) {
    if (contract.status !== 'accepted') continue;
    const recipientId = contract.recipientCharacterId;
    const recipient = recipientId === null ? undefined : characterById.get(recipientId);
    if (!recipient || recipient.status !== 'living') {
      add(['contracts', index, 'recipientCharacterId'], '[I-16] Accepted contract recipient must be a living character');
    } else if (realmLocations.has(recipient.locationId)) {
      add(['contracts', index, 'recipientCharacterId'], '[I-16] No accepted contract may hold a realm-bound recipient');
    }
  }
  for (const [index, creature] of slice.creatures.entries()) {
    for (const [obligationIndex, obligation] of creature.obligations.entries()) {
      if (!pactsById.has(obligation.pactId)) {
        add(['supernatural', 'creatures', index, 'obligations', obligationIndex, 'pactId'], '[I-16] Creature obligation references a missing pact');
      }
    }
  }
  for (const [index, ruin] of slice.ruins.entries()) {
    if (ruin.heldArtifactId === null) continue;
    const held = artifactsById.get(ruin.heldArtifactId);
    if (!held || held.holder.kind !== 'ruin' || held.holder.id !== ruin.ruinId) {
      add(['supernatural', 'ruins', index, 'heldArtifactId'], '[I-16] Ruin heldArtifactId must reference an artifact it holds');
    }
  }
  for (const [index, record] of slice.awakened.entries()) {
    if (record.status === 'active' && !livingCharacterIds.has(record.characterId)) {
      add(['supernatural', 'awakened', index, 'characterId'], '[I-16] Active awakened record references a dead character');
    }
  }
  for (const [index, artifact] of slice.artifacts.entries()) {
    if (artifact.holder.kind === 'character'
      && (artifact.holder.id === null || !livingCharacterIds.has(artifact.holder.id))) {
      add(['supernatural', 'artifacts', index, 'holder'], '[I-16] Artifact holder character must be living');
    }
  }
  for (const [index, realm] of slice.realms.entries()) {
    if (realm.visitorCharacterId !== null && !livingCharacterIds.has(realm.visitorCharacterId)) {
      add(['supernatural', 'realms', index, 'visitorCharacterId'], '[I-16] Realm visitor must be living');
    }
  }
}

// ---------------------------------------------------------------------------
// Public schema factory, hashing and invariant helpers
// ---------------------------------------------------------------------------

export { m7WorldStateObjectSchema } from './m7Types';
export type { M7WorldState } from './m7Types';

/**
 * Builds the strict schema-9 M7 world validator. It reuses the frozen exported
 * reference refinements, replays the M6 history/health/conservation rules
 * under M7 constants, pins the single v7 world_upgraded boundary, and checks
 * the supernatural invariants I-01..I-16 (design §4.2).
 *
 * Content-dependent clauses take blueprint IDs, candidates, bands, paths and
 * pact rules from the injected content source. When omitted the validator
 * fails closed with an explicit content-source issue; C3 supplies the real
 * source (or a resolver keyed by `state.content.hash`) once m7Content lands.
 */
export function createM7WorldStateSchema(
  content?: M7StateContentSource | M7StateContentResolver,
) {
  return m7WorldStateObjectSchema.superRefine((state, context) => {
    const add = createAddIssue(context);
    const source = typeof content === 'function' ? content(state) : content ?? null;
    refineM7Identity(state, add);
    refineWorldStateReferences(state, context);
    refineM3ParentageReferences(state, context);
    refineM3InheritedHistory(state, context);
    refineM3GoalActivityReferences(state, context);
    refineM3PoliticsReferences(state, context, {
      officeProvinceById: new Map(Object.entries(M5_OFFICE_PROVINCE_BY_ID)),
    });
    refineM7BaseHistory(state, add);
    refineM7DeathConsistency(state, add);
    refineM7Boundary(state, add);
    refineM7Counters(state, add);
    refineM7EventBudgets(state, add);
    refineM7EventReferences(state, add);
    refineM7Economy(state, add);
    if (!source) {
      context.addIssue({
        code: 'custom',
        path: ['supernatural'],
        message: '[I-02] M7 state content source is required; pass a content source or resolver to createM7WorldStateSchema',
      });
      return;
    }
    refineSupernatural(state, resolveContent(source), add);
  });
}

export function hashM7WorldState(state: M7WorldState): string {
  return hashCanonical(state);
}

export function checkM7WorldInvariants(
  state: M7WorldState,
  content: M7StateContentSource | M7StateContentResolver,
): string[] {
  const parsed = createM7WorldStateSchema(content).safeParse(state);
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
}

export function assertM7WorldInvariants(
  state: M7WorldState,
  content: M7StateContentSource | M7StateContentResolver,
): void {
  const problems = checkM7WorldInvariants(state, content);
  if (problems.length > 0) throw new InvariantError(problems);
}
