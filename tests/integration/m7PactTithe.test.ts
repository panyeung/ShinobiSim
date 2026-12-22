import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import {
  advanceM7Month,
  type M7ArchiveBudgetContext,
} from '../../src/simulation/core/m7Engine';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { createM7WorldStateSchema } from '../../src/simulation/core/m7State';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { compareStableIds, formatSequenceId } from '../../src/simulation/core/ids';
import { M6_RESOURCE_IDS } from '../../src/simulation/core/m6Types';
import {
  M7_PACT_GRANT_BP,
  type M7ArchiveEvent,
  type M7WorldState,
} from '../../src/simulation/core/m7Types';
import { listBreakthroughs } from '../../src/simulation/core/m7Queries';
import { derivePoliticsAuthority } from '../../src/simulation/politics/authority';
import { M7_PACT_KINDS } from '../../src/simulation/supernatural/types';

const REGISTRY = createM7ContentRegistry();
const PACK = m7Content(REGISTRY);
const SCHEMA = createM7WorldStateSchema(PACK);
const SETTLEMENT_IDS = ['shinobi-m3:settlement-s1', 'shinobi-m3:settlement-s2', 'shinobi-m3:settlement-s3',
  'shinobi-m3:settlement-s4', 'shinobi-m3:settlement-s5', 'shinobi-m3:settlement-s6'] as const;
const CURRENCY_RESOURCE_ID = M6_RESOURCE_IDS[2];
const CURRENCY_TOTAL = 144;
/** Patron-free province (no ruin, no realm gate, no creature habitat). */
const SAFE_PROVINCE_ID = 'shinobi-m3:province-p7';

type M7PactKind = (typeof M7_PACT_KINDS)[number];
type M7StatePact = M7WorldState['supernatural']['pacts'][number];

/**
 * Each frozen pact kind pins `titheResourceId` and `termMonths` (I-06), so the
 * four legal kinds are the generator's full input space: both tithe resources
 * (`food`, `materials`) and all three legal terms (24/12/6). The settlement
 * for each kind is chosen so the monthly baseline settlement keeps the account
 * stable (food: s2/s4, materials: s5/s6) while titheAmount stays free 1..4.
 */
const PACT_SCENARIOS: Readonly<Record<M7PactKind, {
  readonly settlementId: string;
  readonly m6ResourceId: string;
}>> = {
  beast_bond: { settlementId: 'shinobi-m3:settlement-s2', m6ResourceId: M6_RESOURCE_IDS[0] },
  guardian_ward: { settlementId: 'shinobi-m3:settlement-s4', m6ResourceId: M6_RESOURCE_IDS[0] },
  spirit_covenant: { settlementId: 'shinobi-m3:settlement-s5', m6ResourceId: M6_RESOURCE_IDS[1] },
  forbidden_bargain: { settlementId: 'shinobi-m3:settlement-s6', m6ResourceId: M6_RESOURCE_IDS[1] },
};

function contractFactsFor(state: M7WorldState): Record<string, unknown> {
  return Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }]));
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

function formatIssues(issues: readonly { readonly path: readonly PropertyKey[]; readonly message: string }[]): string {
  return issues.slice(0, 6).map((issue) => `${issue.path.map(String).join('.') || '<root>'}: ${issue.message}`).join('; ');
}

function assertValid(state: M7WorldState, label: string): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) throw new Error(`${label}: ${formatIssues(parsed.error.issues)}`);
}

/**
 * Advances one month. `advanceM7Month` already `schema.parse`s the finalized
 * draft inside `finalizeM7Month`, so the test does not re-parse every month.
 */
function advanceMonth(state: M7WorldState): { state: M7WorldState; events: M7ArchiveEvent[] } {
  const outcome = advanceM7Month({ state, archive: nextArchive(state), interruptionPolicy: 'none' });
  if (outcome.result.status === 'rejected') {
    throw new Error(`advance rejected: ${outcome.result.code} ${outcome.result.message}`);
  }
  if (outcome.result.status !== 'applied') throw new Error(`advance status ${outcome.result.status}`);
  return { state: outcome.state, events: outcome.result.events as M7ArchiveEvent[] };
}

function spenderFor(state: M7WorldState, settlementId: string): string {
  for (const character of state.characters) {
    if (character.status !== 'living') continue;
    const permissions = derivePoliticsAuthority({
      politics: state.politics,
      characters: state.characters.map((entry) => ({
        characterId: entry.characterId,
        status: entry.status,
        birthMonthIndex: entry.birthMonthIndex,
      })),
      characterId: character.characterId as Parameters<typeof derivePoliticsAuthority>[0]['characterId'],
      monthIndex: state.clock.monthIndex,
    }).permissions;
    if (permissions.includes(`account.spend:${settlementId}`)) return character.characterId;
  }
  throw new Error(`no spender for ${settlementId}`);
}

function openRuinInStage(state: M7WorldState, ruinId: string): void {
  state.supernatural.ruins = state.supernatural.ruins.map((ruin) => ruin.ruinId === ruinId
    ? { ...ruin, status: 'open' as const, wardBroken: true }
    : ruin);
  state.supernatural.realms = state.supernatural.realms.map((realm) => realm.gateRuinId === ruinId
    ? { ...realm, status: 'open' as const }
    : realm);
}

/** Mirrors the M7 scenario tooling: keep the ledger checkpoint reconciled with the staged balance. */
function setAccountBalance(state: M7WorldState, accountId: string, target: number): void {
  const account = state.economy.accounts.find((candidate) => candidate.accountId === accountId);
  if (account === undefined) throw new Error(`unknown account ${accountId}`);
  const delta = target - account.balance;
  (account as { balance: number }).balance = target;
  const checkpoint = state.economy.ledgerCheckpoint.balancesByAccountId;
  (checkpoint as Record<string, number>)[accountId] = (checkpoint[accountId] ?? 0) + delta;
}

interface StagedPact {
  readonly state: M7WorldState;
  readonly pactId: string;
  readonly partnerCharacterId: string;
  readonly settlementId: string;
  readonly m6ResourceId: string;
  readonly titheResourceId: 'food' | 'materials';
  readonly titheAmount: number;
  readonly termMonths: number;
  readonly accountId: string;
}

/**
 * Stages one legal player pact (I-06) on a clean world: non-patron creatures
 * are dead and the other five settlement spenders sit in the patron-free p7 so
 * no NPC pact can compete for the pact account during the test horizon. The
 * pact account is set to the requested `balance` with the ledger checkpoint
 * kept reconciled.
 */
function stagePactWorld(input: {
  readonly seed: string;
  readonly kind: M7PactKind;
  readonly titheAmount: number;
  readonly balance: number;
  readonly withObligation?: boolean;
}): StagedPact {
  const { seed, kind, titheAmount, balance } = input;
  const state = createM7World({ seed, registry: REGISTRY });
  const scenario = PACT_SCENARIOS[kind];
  const rule = PACK.pactRule(kind);
  const partner = spenderFor(state, scenario.settlementId);
  const allSpenders = new Set(SETTLEMENT_IDS.map((settlementId) => spenderFor(state, settlementId)));

  let patronRef: M7StatePact['patronRef'];
  if (rule.patronKind === 'creature') {
    const creature = [...state.supernatural.creatures].sort((left, right) => compareStableIds(left.creatureId, right.creatureId))[0]!;
    patronRef = { kind: 'creature', id: creature.creatureId };
  } else if (rule.patronKind === 'ruin') {
    const ruin = [...state.supernatural.ruins].sort((left, right) => compareStableIds(left.ruinId, right.ruinId))[0]!;
    openRuinInStage(state, ruin.ruinId);
    patronRef = { kind: 'ruin', id: ruin.ruinId };
  } else {
    const realm = [...state.supernatural.realms].sort((left, right) => compareStableIds(left.realmId, right.realmId))[0]!;
    openRuinInStage(state, realm.gateRuinId);
    patronRef = { kind: 'realm', id: realm.realmId };
  }

  state.supernatural.creatures = state.supernatural.creatures.map((creature) =>
    creature.status === 'active' && !(patronRef.kind === 'creature' && creature.creatureId === patronRef.id)
      ? { ...creature, status: 'dead' as const, goals: [], obligations: [], cooldownUntilMonthIndex: null }
      : creature);
  state.characters = state.characters.map((character) =>
    allSpenders.has(character.characterId) && character.characterId !== partner
      ? { ...character, locationId: SAFE_PROVINCE_ID }
      : character);

  const account = state.economy.accounts.find((candidate) =>
    candidate.kind === 'settlement'
    && candidate.settlementId === scenario.settlementId
    && candidate.resourceId === scenario.m6ResourceId);
  if (account === undefined) throw new Error(`missing settlement account ${scenario.settlementId}`);
  setAccountBalance(state, account.accountId, balance);

  const pactId = formatSequenceId('pact', state.supernatural.nextPactSerial);
  const pact: M7StatePact = {
    pactId,
    kind,
    patronRef,
    partnerCharacterId: partner,
    settlementId: scenario.settlementId,
    titheResourceId: rule.titheResourceId,
    titheAmount,
    startedMonthIndex: state.clock.monthIndex,
    termMonths: rule.termMonths,
    breachCount: 0,
    trigger: 'player',
  };
  state.supernatural.pacts = [...state.supernatural.pacts, pact]
    .sort((left, right) => compareStableIds(left.pactId, right.pactId));
  state.supernatural.nextPactSerial += 1;

  if (input.withObligation === true) {
    const patronCreature = state.supernatural.creatures.find((creature) => creature.status === 'active');
    if (patronCreature === undefined) throw new Error('no active patron creature for obligation staging');
    state.supernatural.creatures = state.supernatural.creatures.map((creature) => creature.creatureId === patronCreature.creatureId
      ? { ...creature, obligations: [...creature.obligations, { pactId, kind: 'tithe_watch' as const, dueMonthIndex: null }] }
      : creature);
  }

  assertValid(state, `staged ${kind}`);
  return {
    state,
    pactId,
    partnerCharacterId: partner,
    settlementId: scenario.settlementId,
    m6ResourceId: scenario.m6ResourceId,
    titheResourceId: rule.titheResourceId,
    titheAmount,
    termMonths: rule.termMonths,
    accountId: account.accountId,
  };
}

function balanceOf(state: M7WorldState, accountId: string): number {
  const account = state.economy.accounts.find((candidate) => candidate.accountId === accountId);
  if (account === undefined) throw new Error(`unknown account ${accountId}`);
  return account.balance;
}

function entriesForMonth(state: M7WorldState, accountId: string, monthIndex: number) {
  return state.economy.ledger
    .filter((entry) => entry.monthIndex === monthIndex && entry.accountId === accountId)
    .sort((left, right) => compareStableIds(left.entryId, right.entryId));
}

function currencyTotal(state: M7WorldState): number {
  return state.economy.accounts
    .filter((account) => account.resourceId === CURRENCY_RESOURCE_ID)
    .reduce((sum, account) => sum + account.balance, 0);
}

function pactEventsOf(events: readonly M7ArchiveEvent[], pactId: string): M7ArchiveEvent[] {
  return events.filter((event) =>
    event.type.startsWith('pact_')
    && (event.payload as { readonly pactId?: unknown }).pactId === pactId);
}

function payloadOf<T>(event: M7ArchiveEvent | undefined): T {
  if (event === undefined) throw new Error('missing expected event');
  return event.payload as T;
}

function escalationRowOf(state: M7WorldState, characterId: string) {
  const row = listBreakthroughs(state).escalations.find((candidate) => candidate.characterId === characterId);
  if (row === undefined) throw new Error(`missing escalation row for ${characterId}`);
  return row;
}

function hasObligationFor(state: M7WorldState, pactId: string): boolean {
  return state.supernatural.creatures.some((creature) =>
    creature.obligations.some((obligation) => obligation.pactId === pactId));
}

describe('M7 pact tithe resource-key projection (D1)', () => {
  it('pays the tithe from the mapped M6 full resource account for generated kinds, amounts and balances', { timeout: 300_000 }, () => {
    const arb = fc.record({
      seedIndex: fc.integer({ min: 0, max: 5 }),
      kind: fc.constantFrom(...M7_PACT_KINDS),
      titheAmount: fc.integer({ min: 1, max: 4 }),
    });
    const seenKinds = new Set<M7PactKind>();
    const seenAmounts = new Set<number>();
    let paidMonths = 0;
    fc.assert(fc.property(arb, ({ seedIndex, kind, titheAmount }) => {
      // Funded for several months plus a margin for the frozen M6 monthly economy
      // (its own production/consumption entries run before the M7 extra stage).
      const staged = stagePactWorld({
        seed: `m7-pact-tithe-paid-${seedIndex}`,
        kind,
        titheAmount,
        balance: titheAmount * 4 + 80,
      });
      seenKinds.add(kind);
      seenAmounts.add(titheAmount);
      // Non-vacuity: an unbreached pact grants M7_PACT_GRANT_BP to its partner.
      expect(escalationRowOf(staged.state, staged.partnerCharacterId).pactGrantBP).toBe(M7_PACT_GRANT_BP);

      let state = staged.state;
      for (let month = 1; month <= 2; month += 1) {
        const before = balanceOf(state, staged.accountId);
        const { state: after, events } = advanceMonth(state);
        expect(after.clock.monthIndex).toBe(month);

        const entries = entriesForMonth(after, staged.accountId, month);
        expect(entries.length).toBeGreaterThan(0);
        const ledgerDeltaSum = entries.reduce((sum, entry) => sum + entry.delta, 0);
        const afterBalance = balanceOf(after, staged.accountId);
        // Ledger conservation: after = before + frozen M6 deltas - tithe.
        expect(afterBalance).toBe(before + ledgerDeltaSum);
        // Currency is never tithed and stays conserved at 144 every month.
        expect(currencyTotal(after)).toBe(CURRENCY_TOTAL);

        const mine = pactEventsOf(events, staged.pactId);
        expect(mine.filter((event) => event.type === 'pact_tithe_shortfall')).toHaveLength(0);
        expect(mine.filter((event) => event.type === 'pact_breached')).toHaveLength(0);
        expect(mine.filter((event) => event.type === 'pact_ended')).toHaveLength(0);

        // The M7 extra stage runs after every frozen economy phase, so the last
        // entry on the account in the month is exactly the tithe consumption.
        const titheEntry = entries[entries.length - 1]!;
        expect(titheEntry).toMatchObject({
          monthIndex: month,
          reason: 'consumption',
          // I-06 tithe keys are short enums; M6 accounts use full resource ids.
          resourceId: staged.m6ResourceId,
          delta: -titheAmount,
        });
        expect(titheEntry.resourceId).not.toBe(CURRENCY_RESOURCE_ID);
        const frozenDeltaSum = ledgerDeltaSum - titheEntry.delta;
        expect(afterBalance).toBe(before + frozenDeltaSum - titheAmount);
        paidMonths += 1;

        const pactAfter = after.supernatural.pacts.find((pact) => pact.pactId === staged.pactId);
        expect(pactAfter?.breachCount).toBe(0);
        expect(escalationRowOf(after, staged.partnerCharacterId).pactGrantBP).toBe(M7_PACT_GRANT_BP);
        state = after;
      }
    }), { seed: 20261219, numRuns: 12 });

    // Non-vacuity: every legal kind, several amounts and both resources were paid.
    expect([...seenKinds].sort()).toEqual([...M7_PACT_KINDS].sort());
    expect(seenAmounts.size).toBeGreaterThanOrEqual(3);
    expect(paidMonths).toBeGreaterThanOrEqual(24);
  });

  it('keeps a shortfall month atomic and reports the real available balance for every resource key', { timeout: 300_000 }, () => {
    const arb = fc.record({
      seedIndex: fc.integer({ min: 0, max: 5 }),
      kind: fc.constantFrom(...M7_PACT_KINDS),
      titheAmount: fc.integer({ min: 1, max: 4 }),
      balanceOffset: fc.integer({ min: 0, max: 3 }),
    });
    const seenKinds = new Set<M7PactKind>();
    let positiveShortfalls = 0;
    let zeroShortfalls = 0;
    fc.assert(fc.property(arb, ({ seedIndex, kind, titheAmount, balanceOffset }) => {
      const balance = balanceOffset % titheAmount;
      const staged = stagePactWorld({ seed: `m7-pact-tithe-short-${seedIndex}`, kind, titheAmount, balance });
      seenKinds.add(kind);
      expect(escalationRowOf(staged.state, staged.partnerCharacterId).pactGrantBP).toBe(M7_PACT_GRANT_BP);

      const before = balanceOf(staged.state, staged.accountId);
      const { state: after, events } = advanceMonth(staged.state);
      expect(after.clock.monthIndex).toBe(1);
      const entries = entriesForMonth(after, staged.accountId, 1);
      const ledgerDeltaSum = entries.reduce((sum, entry) => sum + entry.delta, 0);
      const afterBalance = balanceOf(after, staged.accountId);
      expect(afterBalance).toBe(before + ledgerDeltaSum);
      expect(currencyTotal(after)).toBe(CURRENCY_TOTAL);

      const mine = pactEventsOf(events, staged.pactId);
      const shortfall = mine.find((event) => event.type === 'pact_tithe_shortfall');
      const breach = mine.find((event) => event.type === 'pact_breached');
      const payload = payloadOf<{
        readonly pactId: string;
        readonly settlementId: string;
        readonly resourceId: string;
        readonly required: number;
        readonly available: number;
        readonly breachCount: number;
      }>(shortfall);
      // The tithe key is the short enum; the real balance is the account balance
      // after the frozen M6 settle stage, and no partial debit may occur.
      expect(payload.pactId).toBe(staged.pactId);
      expect(payload.settlementId).toBe(staged.settlementId);
      expect(payload.resourceId).toBe(staged.titheResourceId);
      expect(payload.required).toBe(titheAmount);
      expect(payload.available).toBe(afterBalance);
      expect(payload.available).toBe(balance);
      expect(payload.available).toBeLessThan(titheAmount);
      expect(payload.breachCount).toBe(1);
      // No tithe ledger entry: only the frozen baseline pair touched the account.
      expect(entries).toHaveLength(2);
      expect(entries.map((entry) => entry.reason)).toEqual(['production', 'consumption']);
      expect(entries.every((entry) => entry.resourceId === staged.m6ResourceId)).toBe(true);
      expect(payloadOf<{ readonly pactId: string; readonly reason: string; readonly breachCount: number }>(breach)).toMatchObject({
        pactId: staged.pactId,
        reason: 'tithe_shortfall',
        breachCount: 1,
      });
      const pactAfter = after.supernatural.pacts.find((pact) => pact.pactId === staged.pactId);
      expect(pactAfter?.breachCount).toBe(1);
      // The first shortfall stops the pact grant (400 -> 0) for the rest of its life.
      const escalation = escalationRowOf(after, staged.partnerCharacterId);
      expect(escalation.pactGrantBP).toBe(0);
      expect(escalation.pactCount).toBe(1);

      if (payload.available > 0) positiveShortfalls += 1;
      else zeroShortfalls += 1;
    }), { seed: 20261220, numRuns: 24 });

    // Non-vacuity: all four legal kinds were generated and both zero and
    // positive-but-insufficient balances occurred (e.g. available 1 < required 2).
    expect([...seenKinds].sort()).toEqual([...M7_PACT_KINDS].sort());
    expect(positiveShortfalls).toBeGreaterThan(0);
    expect(zeroShortfalls).toBeGreaterThan(0);
  });

  it('reports the real positive shortfall balance, never partially debits, and breaks the pact after three consecutive shortfalls', { timeout: 300_000 }, () => {
    // Failure-class regression: a 1-unit balance against a 2-unit tithe used to
    // report available: 0 (wrong resource key) and shortfall every month.
    const staged = stagePactWorld({
      seed: 'm7-pact-tithe-partial',
      kind: 'beast_bond',
      titheAmount: 2,
      balance: 1,
      withObligation: true,
    });
    expect(staged.termMonths).toBe(24);
    expect(escalationRowOf(staged.state, staged.partnerCharacterId).pactGrantBP).toBe(M7_PACT_GRANT_BP);
    expect(hasObligationFor(staged.state, staged.pactId)).toBe(true);

    let state = staged.state;
    for (let month = 1; month <= 3; month += 1) {
      expect(balanceOf(state, staged.accountId)).toBe(1);
      const { state: after, events } = advanceMonth(state);
      const mine = pactEventsOf(events, staged.pactId);
      const payload = payloadOf<{ readonly resourceId: string; readonly required: number; readonly available: number; readonly breachCount: number }>(
        mine.find((event) => event.type === 'pact_tithe_shortfall'),
      );
      expect(payload).toMatchObject({
        resourceId: 'food',
        required: 2,
        available: 1,
        breachCount: month,
      });
      expect(payloadOf<{ readonly pactId: string; readonly reason: string; readonly breachCount: number }>(
        mine.find((event) => event.type === 'pact_breached'),
      )).toMatchObject({ pactId: staged.pactId, reason: 'tithe_shortfall', breachCount: month });

      // Atomic shortfall: no partial debit, the account stays untouched.
      expect(balanceOf(after, staged.accountId)).toBe(1);
      const entries = entriesForMonth(after, staged.accountId, month);
      expect(entries.map((entry) => [entry.reason, entry.delta])).toEqual([['production', 8], ['consumption', -8]]);

      const escalation = escalationRowOf(after, staged.partnerCharacterId);
      expect(escalation.pactGrantBP).toBe(0);
      const pactAfter = after.supernatural.pacts.find((pact) => pact.pactId === staged.pactId);
      if (month < 3) {
        expect(pactAfter?.breachCount).toBe(month);
        expect(escalation.pactCount).toBe(1);
        expect(mine.some((event) => event.type === 'pact_ended')).toBe(false);
      } else {
        expect(pactAfter).toBeUndefined();
        expect(escalation.pactCount).toBe(0);
        expect(payloadOf<{ readonly pactId: string; readonly reason: string; readonly endedMonthIndex: number }>(
          mine.find((event) => event.type === 'pact_ended'),
        )).toEqual({
          pactId: staged.pactId,
          reason: 'broken',
          endedMonthIndex: 3,
        });
        // Ended pact leaves no dangling obligation on any creature (I-16).
        expect(hasObligationFor(after, staged.pactId)).toBe(false);
        expect(SCHEMA.safeParse(after).success).toBe(true);
      }
      state = after;
    }
  });

  it('ends a fully paid pact with pact_ended(fulfilled) exactly at startedMonthIndex + termMonths for every legal kind', { timeout: 300_000 }, () => {
    for (const kind of M7_PACT_KINDS) {
      const rule = PACK.pactRule(kind);
      const staged = stagePactWorld({
        seed: 'm7-pact-tithe-fulfilled',
        kind,
        titheAmount: rule.titheAmount,
        balance: rule.titheAmount * rule.termMonths + 80,
        withObligation: rule.patronKind === 'creature',
      });
      expect(staged.termMonths).toBe(rule.termMonths);
      if (rule.patronKind === 'creature') expect(hasObligationFor(staged.state, staged.pactId)).toBe(true);

      let state = staged.state;
      let titheLedgerSum = 0;
      for (let month = 1; month <= rule.termMonths; month += 1) {
        const before = balanceOf(state, staged.accountId);
        const { state: after, events } = advanceMonth(state);
        expect(after.clock.monthIndex).toBe(month);

        const entries = entriesForMonth(after, staged.accountId, month);
        const ledgerDeltaSum = entries.reduce((sum, entry) => sum + entry.delta, 0);
        const afterBalance = balanceOf(after, staged.accountId);
        expect(afterBalance).toBe(before + ledgerDeltaSum);
        expect(currencyTotal(after)).toBe(CURRENCY_TOTAL);

        const mine = pactEventsOf(events, staged.pactId);
        expect(mine.filter((event) => event.type === 'pact_tithe_shortfall')).toHaveLength(0);
        expect(mine.filter((event) => event.type === 'pact_breached')).toHaveLength(0);

        const titheEntry = entries[entries.length - 1]!;
        expect(titheEntry).toMatchObject({
          monthIndex: month,
          reason: 'consumption',
          resourceId: staged.m6ResourceId,
          delta: -rule.titheAmount,
        });
        titheLedgerSum += titheEntry.delta;

        const pactAfter = after.supernatural.pacts.find((pact) => pact.pactId === staged.pactId);
        const ended = mine.filter((event) => event.type === 'pact_ended');
        if (month < rule.termMonths) {
          // Still active (never ended early) while the term has not elapsed.
          expect(ended).toHaveLength(0);
          expect(pactAfter?.breachCount).toBe(0);
          expect(escalationRowOf(after, staged.partnerCharacterId).pactGrantBP).toBe(M7_PACT_GRANT_BP);
        } else {
          // pact_ended(fulfilled) fires exactly at startedMonthIndex + termMonths.
          expect(month).toBe(staged.state.clock.monthIndex + staged.termMonths);
          expect(ended).toHaveLength(1);
          expect(ended[0]!.payload).toMatchObject({
            pactId: staged.pactId,
            reason: 'fulfilled',
            endedMonthIndex: rule.termMonths,
          });
          expect(pactAfter).toBeUndefined();
          expect(after.supernatural.pacts.some((pact) => pact.pactId === staged.pactId)).toBe(false);
          expect(escalationRowOf(after, staged.partnerCharacterId).pactGrantBP).toBe(0);
          expect(escalationRowOf(after, staged.partnerCharacterId).pactCount).toBe(0);
          if (rule.patronKind === 'creature') expect(hasObligationFor(after, staged.pactId)).toBe(false);
        }
        state = after;
      }
      expect(titheLedgerSum).toBe(-rule.titheAmount * rule.termMonths);
      expect(SCHEMA.safeParse(state).success).toBe(true);
    }
  });
});
