import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  executeM7Command,
  type M7ArchiveBudgetContext,
} from '../../src/simulation/core/m7Engine';
import { createM7ContentRegistry, m7Content } from '../../src/simulation/core/m7Content';
import { createM7WorldStateSchema, hashM7WorldState } from '../../src/simulation/core/m7State';
import { createM7World } from '../../src/simulation/core/m7WorldCreation';
import { compareStableIds, deriveStableId } from '../../src/simulation/core/ids';
import { M6_EVENT_BUDGET_CLASSES } from '../../src/simulation/core/m6Types';
import { derivePoliticsAuthority } from '../../src/simulation/politics/authority';
import type { M7BudgetClass, M7BudgetEmission, M7BudgetSource } from '../../src/simulation/core/m7Budget';
import type { M7ArchiveEvent, M7WorldState } from '../../src/simulation/core/m7Types';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const FIXTURE_PATH = path.join(ROOT, 'tests/fixtures/golden-run-m7-public-24m.json');

const REGISTRY = createM7ContentRegistry();
const SCHEMA = createM7WorldStateSchema(m7Content(REGISTRY));
const GOLDEN_SEED = 'm7-golden-public-1';
const GOLDEN_MONTHS = 24;
const SETTLEMENT_IDS = ['shinobi-m3:settlement-s1', 'shinobi-m3:settlement-s2', 'shinobi-m3:settlement-s3',
  'shinobi-m3:settlement-s4', 'shinobi-m3:settlement-s5', 'shinobi-m3:settlement-s6'] as const;

interface GoldenMonthRecord {
  readonly monthIndex: number;
  readonly revision: number;
  readonly hash: string;
  readonly eventCount: number;
  readonly eventsThisMonth: number;
  readonly commandStatuses: readonly string[];
}

interface GoldenFixture {
  readonly scenario: string;
  readonly seed: string;
  readonly engineVersion: string;
  readonly schemaVersion: number;
  readonly contentPack: string;
  readonly months: number;
  readonly finalMonthIndex: number;
  readonly finalRevision: number;
  readonly finalEventCount: number;
  readonly finalHash: string;
  readonly records: readonly GoldenMonthRecord[];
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

/**
 * M7 public-command bot scenario (design §9 golden `m7-public-24m`):
 * fixed seed `m7-golden-public-1`, 24 months of public M7 commands plus one
 * `advance` per month. The fixture pins the resulting per-month hashes and
 * revision/event counters (C12 registers this scenario in `tools/golden-run.mts`).
 */
function runM7Public24mScenario(): { fixture: GoldenFixture; finalState: M7WorldState } {
  let state = createM7World({ seed: GOLDEN_SEED, registry: REGISTRY });
  let counter = 0;
  const records: GoldenMonthRecord[] = [];
  for (let month = 0; month < GOLDEN_MONTHS; month += 1) {
    const statuses: string[] = [];
    const issue = (kind: string, payload: Record<string, unknown>): void => {
      counter += 1;
      const outcome = executeM7Command(state, {
        commandId: `m7-golden-public-1:${counter}`,
        actorId: state.politics.controlledCharacterId!,
        expectedRevision: state.revision,
        kind,
        payload,
      }, currentArchive(state));
      if (outcome.result.status === 'rejected') {
        statuses.push(`${kind}:rejected:${outcome.result.code}`);
      } else {
        statuses.push(`${kind}:${outcome.result.status}`);
        state = outcome.state;
      }
    };
    const actor = (): string => state.politics.controlledCharacterId!;
    const actorChar = () => state.characters.find((character) => character.characterId === actor())!;
    const visitedRealm = state.supernatural.realms.find((realm) => realm.visitorCharacterId === actor());
    if (visitedRealm !== undefined) {
      issue('leave_realm', { actingCharacterId: actor(), realmId: visitedRealm.realmId });
    } else {
      const here = actorChar();
      const homeRuin = state.supernatural.ruins.find((ruin) => ruin.provinceId === here.locationId);
      if (homeRuin !== undefined) {
        issue('explore_ruin', {
          actingCharacterId: actor(),
          ruinId: homeRuin.ruinId,
          approach: month % 2 === 0 ? 'cautious' : 'bold',
        });
      }
      const homeCreature = state.supernatural.creatures.find((creature) =>
        creature.provinceId === here.locationId && creature.status === 'active');
      if (homeCreature !== undefined) {
        issue('confront_creature', {
          actingCharacterId: actor(),
          creatureId: homeCreature.creatureId,
          approach: month % 3 === 0 ? 'slay' : 'drive_off',
        });
      }
      const ownPact = state.supernatural.pacts.find((pact) => pact.partnerCharacterId === actor());
      if (ownPact !== undefined) {
        issue('break_pact', { actingCharacterId: actor(), pactId: ownPact.pactId });
      } else {
        const patron = state.supernatural.ruins.find((ruin) =>
          ruin.provinceId === actorChar().locationId && ruin.wardBroken);
        const settlementId = SETTLEMENT_IDS.find((id) => permissionsOf(state, actor()).includes(`account.spend:${id}`));
        if (patron !== undefined && settlementId !== undefined) {
          issue('offer_pact', {
            actingCharacterId: actor(),
            kind: 'spirit_covenant',
            patronRef: { kind: 'ruin', id: patron.ruinId },
            settlementId,
          });
        }
      }
      const held = state.supernatural.artifacts.find((artifact) =>
        artifact.holder.kind === 'character' && artifact.holder.id === actor());
      if (held !== undefined) {
        const recipient = state.characters.find((character) =>
          character.characterId !== actor()
          && character.status === 'living'
          && !state.supernatural.realms.some((realm) => realm.realmLocationId === character.locationId));
        if (recipient !== undefined) {
          issue('transfer_artifact', {
            actingCharacterId: actor(),
            artifactId: held.artifactId,
            recipientCharacterId: recipient.characterId,
          });
        }
      }
      const entryRealm = state.supernatural.realms.find((realm) => {
        const gate = state.supernatural.ruins.find((ruin) => ruin.ruinId === realm.gateRuinId);
        return gate !== undefined && gate.provinceId === actorChar().locationId
          && realm.status === 'open' && realm.visitorCharacterId === null;
      });
      if (entryRealm !== undefined) {
        issue('enter_realm', { actingCharacterId: actor(), realmId: entryRealm.realmId });
      }
    }
    counter += 1;
    const advanceOutcome = executeM7Command(state, {
      commandId: `m7-golden-public-1:${counter}`,
      actorId: actor(),
      expectedRevision: state.revision,
      kind: 'advance',
      payload: { months: 1, interruptionPolicy: 'none' },
    }, currentArchive(state));
    expect(advanceOutcome.result.status).toBe('applied');
    if (advanceOutcome.result.status === 'applied') state = advanceOutcome.state;
    statuses.push(`advance:${advanceOutcome.result.status}`);
    records.push({
      monthIndex: state.clock.monthIndex,
      revision: state.revision,
      hash: hashM7WorldState(state),
      eventCount: state.events.length,
      eventsThisMonth: state.events.filter((event) => event.monthIndex === state.clock.monthIndex).length,
      commandStatuses: statuses,
    });
  }
  return {
    finalState: state,
    fixture: {
      scenario: 'm7-public-24m',
      seed: GOLDEN_SEED,
      engineVersion: state.engineVersion,
      schemaVersion: state.schemaVersion,
      contentPack: 'shinobi-m7@1.0.0',
      months: GOLDEN_MONTHS,
      finalMonthIndex: state.clock.monthIndex,
      finalRevision: state.revision,
      finalEventCount: state.events.length,
      finalHash: hashM7WorldState(state),
      records,
    },
  };
}

describe('M7 golden public-command 24-month scenario', () => {
  it('reproduces the committed deterministic hash baseline for seed m7-golden-public-1', { timeout: 600_000 }, () => {
    const committed = JSON.parse(readFileSync(FIXTURE_PATH, 'utf8')) as GoldenFixture;
    const { fixture, finalState } = runM7Public24mScenario();

    // Fixture metadata is the design's frozen M7 version contract.
    expect(committed).toMatchObject({
      scenario: 'm7-public-24m',
      seed: 'm7-golden-public-1',
      engineVersion: '0.9.0',
      schemaVersion: 9,
      contentPack: 'shinobi-m7@1.0.0',
      months: 24,
    });
    // The live run must match the committed baseline record-for-record.
    expect(fixture).toEqual(committed);
    expect(fixture.finalMonthIndex).toBe(24);
    expect(fixture.records).toHaveLength(24);
    expect(fixture.finalHash).toBe(committed.finalHash);
    expect(fixture.finalEventCount).toBe(committed.finalEventCount);

    // Non-vacuity: the bot applied real commands (not only rejections) and advanced all 24 months.
    const statuses = fixture.records.flatMap((record) => record.commandStatuses);
    expect(statuses.filter((status) => status === 'advance:applied')).toHaveLength(24);
    expect(statuses.filter((status) => status.endsWith(':applied') && !status.startsWith('advance:'))).not.toHaveLength(0);
    expect(statuses).toContain('explore_ruin:applied');
    expect(statuses).toContain('offer_pact:applied');
    expect(statuses).toContain('transfer_artifact:applied');
    // D1 fix: tithe now really debits materials from s1, so its materials balance drops below
    // M7_REALM_ENTRY_COST_MATERIALS (4) before the month-3 enter_realm attempt: every realm entry
    // in this fixed 24-month sequence is rejected for insufficient stock and leave_realm is never
    // issued. Realm apply coverage is not owned by this public golden: it lives in
    // tests/integration/m7Commands.test.ts (real-engine command matrix),
    // tests/unit/supernatural/realms.property.test.ts (13 realm properties) and the S-D report
    // (`npm run report:m7:scenarios -- --scenario realm`).
    expect(statuses).toContain('enter_realm:rejected:INSUFFICIENT_STOCK');
    expect(statuses.filter((status) => status === 'enter_realm:rejected:INSUFFICIENT_STOCK')).toHaveLength(22);
    expect(statuses).toContain('break_pact:applied');
    expect(fixture.records.every((record) => record.eventCount <= 2_119)).toBe(true);
    expect(new Set(fixture.records.map((record) => record.hash)).size).toBeGreaterThan(1);

    // The final state still satisfies every M7 invariant after 24 months.
    expect(SCHEMA.safeParse(finalState).success).toBe(true);
  });
});
