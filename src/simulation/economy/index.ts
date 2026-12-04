import { MAX_MONTH_INDEX } from '../core/clock';
import { compareStableIds, deriveStableId, formatSequenceId } from '../core/ids';
import { checkM3LedgerDetailSuffixBudget, checkM3LedgerMonthBudget } from '../core/m3Budget';
import { compactM3Ledger } from '../core/m3Rules';
import { commandIdSchema, m3ResourceIdSchema, type M3WorldState } from '../core/types';

/**
 * Pure M3 economy owner.
 *
 * The engine stages commands and months by calling `applyEconomyOperations` and
 * `settleEconomyMonth`, then installs the returned economy slice. This module
 * never reads or writes persistence, characters, politics, contracts or events;
 * it returns typed transfer facts and settlement summaries for the engine to
 * turn into event drafts.
 *
 * Invariants preserved on every successful result:
 * - exactly one settlement account per settlement/resource pair;
 * - settlement and escrow identities derive from their owning key;
 * - no balance is negative or above 1,000,000,000;
 * - every generic transfer is exact and atomic, while contract delivery is
 *   `min(available, requested)` and reports the shortfall;
 * - currency is only moved, never produced or consumed, so settlement treasury
 *   plus escrow stays at 144;
 * - the ledger retains whole months only and stays within the shared month and
 *   suffix budgets.
 */

export type EconomyState = M3WorldState['economy'];
export type EconomyAccount = EconomyState['accounts'][number];
export type SettlementAccount = Extract<EconomyAccount, { kind: 'settlement' }>;
export type EconomyLedgerEntry = EconomyState['ledger'][number];
export type EconomyResourceId = EconomyAccount['resourceId'];

export type EconomyRejectionCode =
  | 'INVALID_STATE'
  | 'INVALID_MONTH'
  | 'INVALID_AMOUNT'
  | 'INVALID_COMMAND_EXECUTION_ID'
  | 'UNKNOWN_ACCOUNT'
  | 'INVALID_ACCOUNT'
  | 'SAME_ACCOUNT'
  | 'RESOURCE_MISMATCH'
  | 'INSUFFICIENT_RESOURCES'
  | 'ACCOUNT_OVERFLOW'
  | 'DELIVERY_DESTINATION_MISMATCH'
  | 'DELIVERY_EXCEEDS_REMAINING'
  | 'INVALID_SETTLEMENT_CONTENT'
  | 'CURRENCY_PRODUCTION_NOT_ALLOWED'
  | 'BUDGET_HISTORY_INCOMPLETE'
  | 'LEDGER_MONTH_BUDGET_EXCEEDED';

const MAX_AMOUNT = 1_000_000_000;
const CURRENCY_RESOURCE_ID = 'shinobi-m3:resource-currency';
const RESOURCE_IDS = [
  'shinobi-m3:resource-food',
  'shinobi-m3:resource-materials',
  'shinobi-m3:resource-currency',
] as const satisfies readonly EconomyResourceId[];
const REQUIRED_SETTLEMENT_COUNT = 6;

type Failure = { readonly ok: false; readonly code: EconomyRejectionCode };

const fail = (code: EconomyRejectionCode): Failure => ({ ok: false, code });

function isResourceId(value: string): value is EconomyResourceId {
  return m3ResourceIdSchema.safeParse(value).success;
}

function isValidAmount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0 && value <= MAX_AMOUNT;
}

function isValidPositiveAmount(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 1 && value <= MAX_AMOUNT;
}

function isValidMonthIndex(value: number, minimum: number): boolean {
  return Number.isSafeInteger(value) && value >= minimum && value <= MAX_MONTH_INDEX;
}

function isValidCommandExecutionId(value: string | null): boolean {
  return value === null || commandIdSchema.safeParse(value).success;
}

/** Structural validation of the economy slice before and after a staged write. */
function validateEconomy(state: EconomyState): boolean {
  if (!state || typeof state !== 'object'
    || !Array.isArray(state.settlements) || state.settlements.length !== REQUIRED_SETTLEMENT_COUNT
    || !Array.isArray(state.accounts) || !Array.isArray(state.ledger)
    || !state.ledgerCheckpoint || typeof state.ledgerCheckpoint !== 'object'
    || !state.ledgerCheckpoint.balancesByAccountId
    || typeof state.ledgerCheckpoint.balancesByAccountId !== 'object') return false;

  const settlementIds = new Set<string>();
  for (const settlement of state.settlements) {
    if (!settlement || typeof settlement.settlementId !== 'string'
      || settlementIds.has(settlement.settlementId)) return false;
    settlementIds.add(settlement.settlementId);
  }
  if (settlementIds.size !== REQUIRED_SETTLEMENT_COUNT) return false;

  const accountsById = new Map<string, EconomyAccount>();
  for (const account of state.accounts) {
    if (!account || typeof account.accountId !== 'string' || accountsById.has(account.accountId)
      || !isResourceId(account.resourceId) || !isValidAmount(account.balance)) return false;
    if (account.kind === 'settlement') {
      if (!settlementIds.has(account.settlementId)
        || account.accountId !== deriveStableId('account', `${account.settlementId}|${account.resourceId}`)) return false;
    } else if (account.kind === 'escrow') {
      if (typeof account.contractId !== 'string' || account.contractId.length === 0
        || account.balance < 1
        || account.accountId !== deriveStableId('account', `escrow|${account.contractId}|${account.resourceId}`)) return false;
    } else {
      return false;
    }
    accountsById.set(account.accountId, account);
  }
  for (const settlementId of settlementIds) {
    for (const resourceId of RESOURCE_IDS) {
      if (!accountsById.has(deriveStableId('account', `${settlementId}|${resourceId}`))) return false;
    }
  }

  const checkpoint = state.ledgerCheckpoint;
  if (!Number.isSafeInteger(checkpoint.throughSequence) || checkpoint.throughSequence < 0
    || (checkpoint.throughMonthIndex !== null && !isValidMonthIndex(checkpoint.throughMonthIndex, 0))
    || (checkpoint.throughMonthIndex === null && checkpoint.throughSequence !== 0)) return false;
  for (const balance of Object.values(checkpoint.balancesByAccountId)) {
    if (!isValidAmount(balance)) return false;
  }
  if (state.ledgerSequence !== checkpoint.throughSequence + state.ledger.length) return false;

  let previousMonth = checkpoint.throughMonthIndex ?? -1;
  const netByAccountId = new Map<string, number>();
  for (const [index, entry] of state.ledger.entries()) {
    if (!entry || entry.entryId !== formatSequenceId('ledger', checkpoint.throughSequence + index + 1)
      || !isValidMonthIndex(entry.monthIndex, 0)
      || entry.monthIndex < previousMonth
      || (checkpoint.throughMonthIndex !== null && entry.monthIndex <= checkpoint.throughMonthIndex)
      || !isResourceId(entry.resourceId)
      || !Number.isSafeInteger(entry.delta) || entry.delta === 0 || Math.abs(entry.delta) > MAX_AMOUNT) return false;
    const account = accountsById.get(entry.accountId);
    if (account) {
      if (account.resourceId !== entry.resourceId) return false;
    } else if (entry.contractId === null || !entry.reason.startsWith('escrow_')
      || entry.accountId !== deriveStableId('account', `escrow|${entry.contractId}|${entry.resourceId}`)) {
      return false;
    }
    if (entry.counterpartyAccountId !== null) {
      const counterparty = accountsById.get(entry.counterpartyAccountId);
      if (counterparty) {
        if (counterparty.resourceId !== entry.resourceId) return false;
      } else if (entry.contractId === null || !entry.reason.startsWith('escrow_')
        || entry.counterpartyAccountId !== deriveStableId('account', `escrow|${entry.contractId}|${entry.resourceId}`)) {
        return false;
      }
    }
    previousMonth = entry.monthIndex;
    netByAccountId.set(entry.accountId, (netByAccountId.get(entry.accountId) ?? 0) + entry.delta);
  }
  for (const account of state.accounts) {
    const reconstructed = (checkpoint.balancesByAccountId[account.accountId] ?? 0)
      + (netByAccountId.get(account.accountId) ?? 0);
    if (reconstructed !== account.balance) return false;
  }
  for (const accountId of new Set([...Object.keys(checkpoint.balancesByAccountId), ...netByAccountId.keys()])) {
    if (accountsById.has(accountId)) continue;
    if ((checkpoint.balancesByAccountId[accountId] ?? 0) + (netByAccountId.get(accountId) ?? 0) !== 0
      || !netByAccountId.has(accountId)) return false;
  }
  const currencyTotal = state.accounts.reduce((sum, account) =>
    account.resourceId === CURRENCY_RESOURCE_ID ? sum + account.balance : sum, 0);
  return currencyTotal === 144;
}

function withAccountBalance(state: EconomyState, accountId: string, balance: number): EconomyState {
  return {
    ...state,
    accounts: state.accounts.map((account) => account.accountId === accountId
      ? { ...account, balance }
      : account),
  };
}

interface LedgerEntryDraft {
  readonly monthIndex: number;
  readonly accountId: string;
  readonly resourceId: EconomyResourceId;
  readonly delta: number;
  readonly reason: EconomyLedgerEntry['reason'];
  readonly counterpartyAccountId: string | null;
  readonly contractId: string | null;
  readonly commandExecutionId: string | null;
}

/** Appends one atomic group of ledger entries or rejects the whole group. */
function appendLedger(
  state: EconomyState,
  monthIndex: number,
  drafts: readonly LedgerEntryDraft[],
  checkSuffix = true,
): { readonly ok: true; readonly state: EconomyState } | Failure {
  if (drafts.length === 0) return { ok: true, state };
  const monthCount = state.ledger.reduce((count, entry) => entry.monthIndex === monthIndex ? count + 1 : count, 0)
    + drafts.length;
  // Monthly settlement compacts through M-2 immediately after appending, so its
  // legal suffix is measured on the post-compaction ledger, not this transient
  // total. The command path never compacts and always checks the live suffix.
  if (!checkM3LedgerMonthBudget(monthIndex, monthCount, true).ok
    || (checkSuffix && !checkM3LedgerDetailSuffixBudget(monthIndex, state.ledger.length + drafts.length, true).ok)) {
    return fail('LEDGER_MONTH_BUDGET_EXCEEDED');
  }
  let sequence = state.ledgerSequence;
  const entries = drafts.map((draft) => {
    sequence += 1;
    return {
      ...draft,
      entryId: formatSequenceId('ledger', sequence),
      commandExecutionId: draft.commandExecutionId === null
        ? null
        : commandIdSchema.parse(draft.commandExecutionId),
    };
  });
  return {
    ok: true,
    state: { ...state, ledger: [...state.ledger, ...entries], ledgerSequence: sequence },
  };
}

/**
 * The frozen full-state schema requires every checkpoint account that is not a
 * live account to keep retained ledger evidence. Once a terminal escrow's whole
 * story is folded into the checkpoint, only a zero balance remains without
 * evidence, so drop that key. Reconstruction is unchanged because a missing
 * balance defaults to zero.
 */
function pruneOrphanCheckpointBalances(state: EconomyState): EconomyState {
  const liveAccountIds = new Set(state.accounts.map((account) => account.accountId));
  const retainedAccountIds = new Set(state.ledger.map((entry) => entry.accountId));
  const balancesByAccountId = { ...state.ledgerCheckpoint.balancesByAccountId };
  let pruned = false;
  for (const [accountId, balance] of Object.entries(balancesByAccountId)) {
    if (liveAccountIds.has(accountId) || retainedAccountIds.has(accountId) || balance !== 0) continue;
    delete balancesByAccountId[accountId];
    pruned = true;
  }
  return pruned
    ? { ...state, ledgerCheckpoint: { ...state.ledgerCheckpoint, balancesByAccountId } }
    : state;
}

export interface EconomyTransferEffect {
  readonly kind: 'transfer_resources' | 'contract_delivery';
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  readonly resourceId: EconomyResourceId;
  readonly requested: number;
  readonly transferred: number;
  readonly shortfall: number;
  readonly contractId: string | null;
}

export interface TransferResourcesOperation {
  readonly kind: 'transfer_resources';
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  readonly resourceId: EconomyResourceId;
  readonly quantity: number;
  readonly commandExecutionId: string | null;
}

export interface ContractDeliveryOperation {
  readonly kind: 'contract_delivery';
  readonly contractId: string;
  readonly sourceAccountId: string;
  readonly destinationAccountId: string;
  /** Issuer-named destination recorded on the active contract. */
  readonly contractDestinationAccountId: string;
  readonly resourceId: EconomyResourceId;
  readonly requested: number;
  readonly remainingQuantity: number;
  readonly commandExecutionId: string | null;
}

export interface EscrowDepositOperation {
  readonly kind: 'escrow_deposit';
  readonly contractId: string;
  readonly resourceId: EconomyResourceId;
  readonly sourceAccountId: string;
  readonly amount: number;
  readonly commandExecutionId: string | null;
}

export interface EscrowTerminalOperation {
  readonly kind: 'escrow_payment' | 'escrow_refund';
  readonly contractId: string;
  readonly resourceId: EconomyResourceId;
  readonly destinationAccountId: string;
  readonly commandExecutionId: string | null;
}

export type EconomyOperation =
  | TransferResourcesOperation
  | ContractDeliveryOperation
  | EscrowDepositOperation
  | EscrowTerminalOperation;

export interface ApplyEconomyOperationsInput {
  readonly state: EconomyState;
  readonly monthIndex: number;
  /** The caller proved the retained ledger is contiguous with the checkpoint. */
  readonly historyComplete: boolean;
  readonly operations: readonly EconomyOperation[];
}

export type EconomyOperationResult =
  | {
      readonly ok: true;
      readonly state: EconomyState;
      readonly transfers: readonly EconomyTransferEffect[];
    }
  | Failure;

type StepResult =
  | { readonly ok: true; readonly state: EconomyState; readonly transfer: EconomyTransferEffect | null }
  | Failure;

function resolveSettlementAccount(
  state: EconomyState,
  accountId: string,
  resourceId: EconomyResourceId,
): { readonly ok: true; readonly account: SettlementAccount } | Failure {
  const account = state.accounts.find((candidate) => candidate.accountId === accountId);
  if (!account) return fail('UNKNOWN_ACCOUNT');
  if (account.kind !== 'settlement') return fail('INVALID_ACCOUNT');
  if (account.resourceId !== resourceId) return fail('RESOURCE_MISMATCH');
  return { ok: true, account };
}

function applyTransfer(
  state: EconomyState,
  monthIndex: number,
  operation: TransferResourcesOperation,
): StepResult {
  if (!isValidCommandExecutionId(operation.commandExecutionId)) return fail('INVALID_COMMAND_EXECUTION_ID');
  if (!isValidPositiveAmount(operation.quantity)) return fail('INVALID_AMOUNT');
  if (!isResourceId(operation.resourceId)) return fail('RESOURCE_MISMATCH');
  if (operation.sourceAccountId === operation.destinationAccountId) return fail('SAME_ACCOUNT');
  const source = resolveSettlementAccount(state, operation.sourceAccountId, operation.resourceId);
  if (!source.ok) return source;
  const destination = resolveSettlementAccount(state, operation.destinationAccountId, operation.resourceId);
  if (!destination.ok) return destination;
  if (source.account.balance < operation.quantity) return fail('INSUFFICIENT_RESOURCES');
  if (destination.account.balance + operation.quantity > MAX_AMOUNT) return fail('ACCOUNT_OVERFLOW');

  let draft = withAccountBalance(state, source.account.accountId, source.account.balance - operation.quantity);
  draft = withAccountBalance(draft, destination.account.accountId, destination.account.balance + operation.quantity);
  const appended = appendLedger(draft, monthIndex, [
    {
      monthIndex,
      accountId: source.account.accountId,
      resourceId: operation.resourceId,
      delta: -operation.quantity,
      reason: 'public_transfer',
      counterpartyAccountId: destination.account.accountId,
      contractId: null,
      commandExecutionId: operation.commandExecutionId,
    },
    {
      monthIndex,
      accountId: destination.account.accountId,
      resourceId: operation.resourceId,
      delta: operation.quantity,
      reason: 'public_transfer',
      counterpartyAccountId: source.account.accountId,
      contractId: null,
      commandExecutionId: operation.commandExecutionId,
    },
  ]);
  if (!appended.ok) return appended;
  return {
    ok: true,
    state: appended.state,
    transfer: {
      kind: 'transfer_resources',
      sourceAccountId: source.account.accountId,
      destinationAccountId: destination.account.accountId,
      resourceId: operation.resourceId,
      requested: operation.quantity,
      transferred: operation.quantity,
      shortfall: 0,
      contractId: null,
    },
  };
}

function applyContractDelivery(
  state: EconomyState,
  monthIndex: number,
  operation: ContractDeliveryOperation,
): StepResult {
  if (!isValidCommandExecutionId(operation.commandExecutionId)) return fail('INVALID_COMMAND_EXECUTION_ID');
  if (!isValidPositiveAmount(operation.requested) || !isValidAmount(operation.remainingQuantity)) {
    return fail('INVALID_AMOUNT');
  }
  if (operation.destinationAccountId !== operation.contractDestinationAccountId) {
    return fail('DELIVERY_DESTINATION_MISMATCH');
  }
  if (operation.requested > operation.remainingQuantity) return fail('DELIVERY_EXCEEDS_REMAINING');
  if (!isResourceId(operation.resourceId)) return fail('RESOURCE_MISMATCH');
  if (operation.sourceAccountId === operation.destinationAccountId) return fail('SAME_ACCOUNT');
  const source = resolveSettlementAccount(state, operation.sourceAccountId, operation.resourceId);
  if (!source.ok) return source;
  const destination = resolveSettlementAccount(state, operation.destinationAccountId, operation.resourceId);
  if (!destination.ok) return destination;

  const transferred = Math.min(source.account.balance, operation.requested);
  const shortfall = operation.requested - transferred;
  if (destination.account.balance + transferred > MAX_AMOUNT) return fail('ACCOUNT_OVERFLOW');

  let draft = withAccountBalance(state, source.account.accountId, source.account.balance - transferred);
  draft = withAccountBalance(draft, destination.account.accountId, destination.account.balance + transferred);
  const appended = appendLedger(draft, monthIndex, transferred === 0 ? [] : [
    {
      monthIndex,
      accountId: source.account.accountId,
      resourceId: operation.resourceId,
      delta: -transferred,
      reason: 'contract_delivery',
      counterpartyAccountId: destination.account.accountId,
      contractId: operation.contractId,
      commandExecutionId: operation.commandExecutionId,
    },
    {
      monthIndex,
      accountId: destination.account.accountId,
      resourceId: operation.resourceId,
      delta: transferred,
      reason: 'contract_delivery',
      counterpartyAccountId: source.account.accountId,
      contractId: operation.contractId,
      commandExecutionId: operation.commandExecutionId,
    },
  ]);
  if (!appended.ok) return appended;
  return {
    ok: true,
    state: appended.state,
    transfer: {
      kind: 'contract_delivery',
      sourceAccountId: source.account.accountId,
      destinationAccountId: destination.account.accountId,
      resourceId: operation.resourceId,
      requested: operation.requested,
      transferred,
      shortfall,
      contractId: operation.contractId,
    },
  };
}

function applyEscrowDeposit(
  state: EconomyState,
  monthIndex: number,
  operation: EscrowDepositOperation,
): StepResult {
  if (!isValidCommandExecutionId(operation.commandExecutionId)) return fail('INVALID_COMMAND_EXECUTION_ID');
  if (!isValidPositiveAmount(operation.amount)) return fail('INVALID_AMOUNT');
  if (!isResourceId(operation.resourceId)) return fail('RESOURCE_MISMATCH');
  if (typeof operation.contractId !== 'string' || operation.contractId.length === 0) return fail('INVALID_STATE');
  const source = resolveSettlementAccount(state, operation.sourceAccountId, operation.resourceId);
  if (!source.ok) return source;
  if (source.account.balance < operation.amount) return fail('INSUFFICIENT_RESOURCES');

  const escrowId = deriveStableId('account', `escrow|${operation.contractId}|${operation.resourceId}`);
  const existing = state.accounts.find((account) => account.accountId === escrowId);
  const priorBalance = existing?.kind === 'escrow' ? existing.balance : 0;
  if (existing && (existing.kind !== 'escrow'
    || existing.contractId !== operation.contractId
    || existing.resourceId !== operation.resourceId)) {
    return fail('INVALID_ACCOUNT');
  }
  if (priorBalance + operation.amount > MAX_AMOUNT) return fail('ACCOUNT_OVERFLOW');

  let draft = withAccountBalance(state, source.account.accountId, source.account.balance - operation.amount);
  draft = existing
    ? withAccountBalance(draft, escrowId, priorBalance + operation.amount)
    : {
        ...draft,
        accounts: [...draft.accounts, {
          kind: 'escrow',
          accountId: escrowId,
          contractId: operation.contractId,
          resourceId: operation.resourceId,
          balance: operation.amount,
        }],
      };
  const appended = appendLedger(draft, monthIndex, [
    {
      monthIndex,
      accountId: source.account.accountId,
      resourceId: operation.resourceId,
      delta: -operation.amount,
      reason: 'escrow_deposit',
      counterpartyAccountId: escrowId,
      contractId: operation.contractId,
      commandExecutionId: operation.commandExecutionId,
    },
    {
      monthIndex,
      accountId: escrowId,
      resourceId: operation.resourceId,
      delta: operation.amount,
      reason: 'escrow_deposit',
      counterpartyAccountId: source.account.accountId,
      contractId: operation.contractId,
      commandExecutionId: operation.commandExecutionId,
    },
  ]);
  if (!appended.ok) return appended;
  return { ok: true, state: appended.state, transfer: null };
}

function applyEscrowTerminal(
  state: EconomyState,
  monthIndex: number,
  operation: EscrowTerminalOperation,
): StepResult {
  if (!isValidCommandExecutionId(operation.commandExecutionId)) return fail('INVALID_COMMAND_EXECUTION_ID');
  if (!isResourceId(operation.resourceId)) return fail('RESOURCE_MISMATCH');
  if (typeof operation.contractId !== 'string' || operation.contractId.length === 0) return fail('INVALID_STATE');
  const escrowId = deriveStableId('account', `escrow|${operation.contractId}|${operation.resourceId}`);
  const escrow = state.accounts.find((account) => account.accountId === escrowId);
  if (!escrow) return fail('UNKNOWN_ACCOUNT');
  if (escrow.kind !== 'escrow' || escrow.contractId !== operation.contractId
    || escrow.resourceId !== operation.resourceId) return fail('INVALID_ACCOUNT');
  const destination = resolveSettlementAccount(state, operation.destinationAccountId, operation.resourceId);
  if (!destination.ok) return destination;
  const amount = escrow.balance;
  if (destination.account.balance + amount > MAX_AMOUNT) return fail('ACCOUNT_OVERFLOW');

  let draft = withAccountBalance(state, destination.account.accountId, destination.account.balance + amount);
  draft = { ...draft, accounts: draft.accounts.filter((account) => account.accountId !== escrowId) };
  const appended = appendLedger(draft, monthIndex, [
    {
      monthIndex,
      accountId: escrowId,
      resourceId: operation.resourceId,
      delta: -amount,
      reason: operation.kind,
      counterpartyAccountId: destination.account.accountId,
      contractId: operation.contractId,
      commandExecutionId: operation.commandExecutionId,
    },
    {
      monthIndex,
      accountId: destination.account.accountId,
      resourceId: operation.resourceId,
      delta: amount,
      reason: operation.kind,
      counterpartyAccountId: escrowId,
      contractId: operation.contractId,
      commandExecutionId: operation.commandExecutionId,
    },
  ]);
  if (!appended.ok) return appended;
  return { ok: true, state: appended.state, transfer: null };
}

function applyOperation(state: EconomyState, monthIndex: number, operation: EconomyOperation): StepResult {
  switch (operation.kind) {
    case 'transfer_resources':
      return applyTransfer(state, monthIndex, operation);
    case 'contract_delivery':
      return applyContractDelivery(state, monthIndex, operation);
    case 'escrow_deposit':
      return applyEscrowDeposit(state, monthIndex, operation);
    case 'escrow_payment':
    case 'escrow_refund':
      return applyEscrowTerminal(state, monthIndex, operation);
    default:
      return fail('INVALID_STATE');
  }
}

/**
 * Applies a command's staged economy operations in request order against the
 * staged balances. Any rejection discards every operation, account write and
 * ledger entry from this call. Ownership and account-kind checks are structural;
 * office/delegation authorization belongs to the politics owner.
 */
export function applyEconomyOperations(input: ApplyEconomyOperationsInput): EconomyOperationResult {
  if (!input.historyComplete) return fail('BUDGET_HISTORY_INCOMPLETE');
  if (!isValidMonthIndex(input.monthIndex, 0)) return fail('INVALID_MONTH');
  if (!Array.isArray(input.operations)) return fail('INVALID_STATE');
  if (!validateEconomy(input.state)) return fail('INVALID_STATE');

  let draft = structuredClone(input.state);
  const transfers: EconomyTransferEffect[] = [];
  for (const operation of input.operations) {
    const result = applyOperation(draft, input.monthIndex, operation);
    if (!result.ok) return result;
    draft = result.state;
    if (result.transfer !== null) transfers.push(result.transfer);
  }
  if (!validateEconomy(draft)) return fail('INVALID_STATE');
  return { ok: true, state: draft, transfers };
}

export interface MonthlySettlementResourceContent {
  readonly resourceId: EconomyResourceId;
  readonly productionPerMonth: number;
  readonly consumptionPerMonth: number;
}

export interface MonthlySettlementContent {
  readonly settlementId: string;
  readonly resources: readonly MonthlySettlementResourceContent[];
}

export interface EconomySettlementResourceSummary {
  readonly resourceId: EconomyResourceId;
  readonly produced: number;
  readonly requested: number;
  readonly consumed: number;
  readonly shortfall: number;
  readonly balanceAfter: number;
}

export interface EconomySettlementSummary {
  readonly settlementId: string;
  readonly resources: readonly EconomySettlementResourceSummary[];
}

export interface SettleEconomyMonthInput {
  readonly state: EconomyState;
  readonly monthIndex: number;
  readonly settlements: readonly MonthlySettlementContent[];
  readonly commandExecutionId: string | null;
  readonly historyComplete: boolean;
}

export type EconomySettlementResult =
  | {
      readonly ok: true;
      readonly state: EconomyState;
      /** One payload-shaped summary per settlement, in stable settlement/resource order. */
      readonly summaries: readonly EconomySettlementSummary[];
    }
  | Failure;

interface NormalizedSettlement {
  readonly settlementId: string;
  readonly resources: readonly MonthlySettlementResourceContent[];
}

function normalizeMonthlyContent(
  state: EconomyState,
  content: readonly MonthlySettlementContent[],
): { readonly ok: true; readonly settlements: readonly NormalizedSettlement[] } | Failure {
  if (!Array.isArray(content) || content.length !== REQUIRED_SETTLEMENT_COUNT) {
    return fail('INVALID_SETTLEMENT_CONTENT');
  }
  const stateSettlementIds = new Set(state.settlements.map((settlement) => settlement.settlementId));
  const bySettlementId = new Map<string, Map<EconomyResourceId, MonthlySettlementResourceContent>>();
  for (const settlement of content) {
    if (!settlement || typeof settlement.settlementId !== 'string'
      || !stateSettlementIds.has(settlement.settlementId)
      || bySettlementId.has(settlement.settlementId)
      || !Array.isArray(settlement.resources)
      || settlement.resources.length !== RESOURCE_IDS.length) {
      return fail('INVALID_SETTLEMENT_CONTENT');
    }
    const resources = new Map<EconomyResourceId, MonthlySettlementResourceContent>();
    for (const resource of settlement.resources) {
      if (!resource || !isResourceId(resource.resourceId)
        || resources.has(resource.resourceId)
        || !isValidAmount(resource.productionPerMonth)
        || !isValidAmount(resource.consumptionPerMonth)) {
        return fail('INVALID_SETTLEMENT_CONTENT');
      }
      if (resource.resourceId === CURRENCY_RESOURCE_ID
        && (resource.productionPerMonth !== 0 || resource.consumptionPerMonth !== 0)) {
        return fail('CURRENCY_PRODUCTION_NOT_ALLOWED');
      }
      resources.set(resource.resourceId, resource);
    }
    if (resources.size !== RESOURCE_IDS.length) return fail('INVALID_SETTLEMENT_CONTENT');
    bySettlementId.set(settlement.settlementId, resources);
  }
  if (bySettlementId.size !== stateSettlementIds.size) return fail('INVALID_SETTLEMENT_CONTENT');

  return {
    ok: true,
    settlements: [...stateSettlementIds]
      .sort(compareStableIds)
      .map((settlementId) => ({
        settlementId,
        resources: [...RESOURCE_IDS].sort(compareStableIds)
          .map((resourceId) => bySettlementId.get(settlementId)!.get(resourceId)!),
      })),
  };
}

/**
 * Settles one advanced month: production then partial consumption for every
 * settlement/resource in stable order, followed by checkpoint compaction
 * through month M-2. The month is atomic; any overflow or ledger-budget breach
 * returns no state and no summaries.
 */
export function settleEconomyMonth(input: SettleEconomyMonthInput): EconomySettlementResult {
  if (!input.historyComplete) return fail('BUDGET_HISTORY_INCOMPLETE');
  if (!isValidMonthIndex(input.monthIndex, 1)) return fail('INVALID_MONTH');
  if (!isValidCommandExecutionId(input.commandExecutionId)) return fail('INVALID_COMMAND_EXECUTION_ID');
  if (!validateEconomy(input.state)) return fail('INVALID_STATE');
  const normalized = normalizeMonthlyContent(input.state, input.settlements);
  if (!normalized.ok) return normalized;

  let draft = structuredClone(input.state);
  const pending: LedgerEntryDraft[] = [];
  const summaries: EconomySettlementSummary[] = [];
  for (const settlement of normalized.settlements) {
    const rows: EconomySettlementResourceSummary[] = [];
    for (const resource of settlement.resources) {
      const accountId = deriveStableId('account', `${settlement.settlementId}|${resource.resourceId}`);
      const account = draft.accounts.find((candidate) => candidate.accountId === accountId);
      if (!account || account.kind !== 'settlement') return fail('INVALID_STATE');
      const available = account.balance + resource.productionPerMonth;
      if (available > MAX_AMOUNT) return fail('ACCOUNT_OVERFLOW');
      const consumed = Math.min(available, resource.consumptionPerMonth);
      const shortfall = resource.consumptionPerMonth - consumed;
      const balanceAfter = available - consumed;
      draft = withAccountBalance(draft, accountId, balanceAfter);
      if (resource.productionPerMonth > 0) {
        pending.push({
          monthIndex: input.monthIndex,
          accountId,
          resourceId: resource.resourceId,
          delta: resource.productionPerMonth,
          reason: 'production',
          counterpartyAccountId: null,
          contractId: null,
          commandExecutionId: input.commandExecutionId,
        });
      }
      if (consumed > 0) {
        pending.push({
          monthIndex: input.monthIndex,
          accountId,
          resourceId: resource.resourceId,
          delta: -consumed,
          reason: 'consumption',
          counterpartyAccountId: null,
          contractId: null,
          commandExecutionId: input.commandExecutionId,
        });
      }
      rows.push({
        resourceId: resource.resourceId,
        produced: resource.productionPerMonth,
        requested: resource.consumptionPerMonth,
        consumed,
        shortfall,
        balanceAfter,
      });
    }
    summaries.push({ settlementId: settlement.settlementId, resources: rows });
  }

  const appended = appendLedger(draft, input.monthIndex, pending, false);
  if (!appended.ok) return appended;
  draft = appended.state;
  const compacted = compactM3Ledger({
    currentMonthIndex: input.monthIndex,
    checkpoint: draft.ledgerCheckpoint,
    entries: draft.ledger,
    historyComplete: true,
  });
  if (!compacted.ok) {
    return fail(compacted.code === 'BUDGET_HISTORY_INCOMPLETE' ? 'BUDGET_HISTORY_INCOMPLETE' : 'LEDGER_MONTH_BUDGET_EXCEEDED');
  }
  draft = pruneOrphanCheckpointBalances({
    ...draft,
    ledgerCheckpoint: compacted.checkpoint,
    ledger: [...compacted.entries],
  });
  if (!validateEconomy(draft)) return fail('INVALID_STATE');
  return { ok: true, state: draft, summaries };
}

export interface CompactEconomyLedgerInput {
  readonly state: EconomyState;
  readonly currentMonthIndex: number;
  readonly historyComplete: boolean;
}

export type EconomyCompactionResult =
  | { readonly ok: true; readonly state: EconomyState }
  | Failure;

/**
 * Folds whole months through M-2 into the balance checkpoint and retains the
 * current plus preceding complete month. Rejects incomplete history and any
 * month or suffix over its frozen entry budget.
 */
export function compactEconomyLedger(input: CompactEconomyLedgerInput): EconomyCompactionResult {
  if (!input.historyComplete) return fail('BUDGET_HISTORY_INCOMPLETE');
  if (!isValidMonthIndex(input.currentMonthIndex, 0)) return fail('INVALID_MONTH');
  if (!validateEconomy(input.state)) return fail('INVALID_STATE');
  const compacted = compactM3Ledger({
    currentMonthIndex: input.currentMonthIndex,
    checkpoint: input.state.ledgerCheckpoint,
    entries: input.state.ledger,
    historyComplete: true,
  });
  if (!compacted.ok) {
    return fail(compacted.code === 'BUDGET_HISTORY_INCOMPLETE' ? 'BUDGET_HISTORY_INCOMPLETE' : 'LEDGER_MONTH_BUDGET_EXCEEDED');
  }
  const next = pruneOrphanCheckpointBalances({
    ...input.state,
    ledgerCheckpoint: compacted.checkpoint,
    ledger: [...compacted.entries],
  });
  if (!validateEconomy(next)) return fail('INVALID_STATE');
  return { ok: true, state: next };
}
