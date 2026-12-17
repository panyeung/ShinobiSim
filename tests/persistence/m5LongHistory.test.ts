import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { ArchiveError } from '../../src/persistence/archive';
import {
  M5_ARCHIVE_CONTENT_VERSION,
  M5_PORTABLE_HISTORY_INNER_FORMAT_VERSION,
  computeM5MigrationId,
  computeM5SourceHistoryDigest,
  m5PortableHistoryChecksum,
  validateM5PortableHistoryV4,
  type M5PortableHistoryV4,
} from '../../src/persistence/m5Archive';
import { createM5ContentRegistry } from '../../src/simulation/core/m5Content';
import { HASH_VERSION } from '../../src/simulation/core/hash';
import { compareStableIds, formatSequenceId } from '../../src/simulation/core/ids';
import {
  M5_ENGINE_VERSION,
  M5_EVENT_FORMAT_VERSION,
  M5_MAX_EVENTS,
  M5_SCHEMA_VERSION,
  type M5ArchiveEvent,
  type M5WorldState,
} from '../../src/simulation/core/m5Types';
import { createM5World } from '../../src/simulation/core/m5WorldCreation';
import { validateM5HistoryAgainstState } from '../../tools/m5-harness';

/**
 * Compressed equivalent of the 150-year campaign history (~305k events).
 * 102 months x 1,280 events + the marker = 130,561 events, which exceeds
 * V8's ~124,315 argument spread limit and reaches the same frame as the real
 * run while keeping the regression test bounded.
 */
const LONG_MONTHS = 102;
const MONTHLY_FILL = 1_280;

type SyntheticHistoryOptions = {
  readonly months: number;
  readonly worldId: string;
  readonly targetContentHash: string;
  readonly dense?: boolean;
};

function buildSyntheticHistory(options: SyntheticHistoryOptions): M5PortableHistoryV4 {
  const { months, worldId, targetContentHash, dense = true } = options;
  const sourceWorldId = 'world_0123456789ab';
  const sourceHistoryDigest = computeM5SourceHistoryDigest(1, 0, []);
  const migrationId = computeM5MigrationId(
    sourceWorldId,
    1,
    0,
    sourceHistoryDigest,
    targetContentHash,
  );
  const events: Record<string, unknown>[] = [];
  let sequence = 0;
  const push = (monthIndex: number, event: Record<string, unknown>) => {
    sequence += 1;
    events.push({
      eventFormatVersion: M5_EVENT_FORMAT_VERSION,
      id: formatSequenceId('evt', sequence),
      monthIndex,
      sequence,
      participants: [],
      causalRefs: [],
      visibility: 'objective',
      ...event,
    });
  };

  push(0, {
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId,
      sourceEngineVersion: '0.5.0',
      sourceSchemaVersion: 5,
      sourceArchiveFloorSequence: 1,
      sourceLegacyEventsUnavailable: 0,
      sourceHistoryDigest,
      targetEngineVersion: M5_ENGINE_VERSION,
      targetSchemaVersion: M5_SCHEMA_VERSION,
      targetOrigin: 'new',
      targetContentVersion: M5_ARCHIVE_CONTENT_VERSION,
      targetContentHash,
      migrationId,
    },
  });

  const resources = [
    'shinobi-m3:resource-currency',
    'shinobi-m3:resource-food',
    'shinobi-m3:resource-materials',
  ].map((resourceId) => ({
    resourceId,
    produced: 0,
    requested: 0,
    consumed: 0,
    shortfall: 0,
    balanceAfter: 0,
  }));

  for (let monthIndex = 1; monthIndex <= months; monthIndex += 1) {
    const advanceId = `cmd_advance_${monthIndex}`;
    push(monthIndex, {
      budgetClass: 'inherited_pipeline',
      commandExecutionId: advanceId,
      type: 'month_advanced',
      payload: {
        year: 1 + Math.floor((monthIndex - 1) / 12),
        month: ((monthIndex - 1) % 12) + 1,
        pulse: 0,
      },
    });
    for (let index = 0; index < 6; index += 1) {
      const settlementId = `shinobi-m3:settlement-s${index + 1}`;
      push(monthIndex, {
        budgetClass: 'economy_monthly',
        commandExecutionId: advanceId,
        type: 'settlement_month_settled',
        participants: [{ kind: 'settlement', id: settlementId }],
        payload: { settlementId, resources },
      });
    }
    if (!dense) continue;
    for (let index = 1; index < 642; index += 1) {
      push(monthIndex, {
        budgetClass: 'inherited_pipeline',
        commandExecutionId: advanceId,
        type: 'legacy_focus_changed',
        payload: { previousId: null, currentId: null, reason: 'observer_selected' },
      });
    }
    for (let index = 0; index < 240; index += 1) {
      push(monthIndex, {
        budgetClass: 'contract_monthly',
        commandExecutionId: advanceId,
        type: 'contract_failed',
        payload: {
          contractId: 'contract_synthetic',
          outcome: 'failed',
          reason: 'deadline',
          settledAmount: 0,
          settledResourceId: 'shinobi-m3:resource-food',
          issuerAccountId: 'account_synthetic',
          recipientCharacterId: null,
          recipientAccountId: null,
        },
      });
    }
    for (let index = 0; index < 77; index += 1) {
      push(monthIndex, {
        budgetClass: 'politics_monthly',
        commandExecutionId: advanceId,
        type: 'office_vacated',
        payload: {
          officeId: 'shinobi-m3:office-authority-s1',
          previousHolderId: 'character_synthetic',
          reason: 'holder_death',
        },
      });
    }
    for (let group = 0; group < 63; group += 1) {
      const executionId = `cmd_public_${monthIndex}_${group}`;
      for (let index = 0; index < 5; index += 1) {
        push(monthIndex, {
          budgetClass: 'public_command',
          commandExecutionId: executionId,
          type: 'legacy_focus_changed',
          payload: { previousId: null, currentId: null, reason: 'observer_selected' },
        });
      }
    }
  }

  const body = {
    formatVersion: M5_PORTABLE_HISTORY_INNER_FORMAT_VERSION,
    worldId,
    hashAlgorithm: HASH_VERSION,
    sourceWorldId,
    sourceArchiveFloorSequence: 1,
    sourceLegacyEventsUnavailable: 0,
    sourceHistoryDigest,
    migrationId,
    worldUpgradedEventId: formatSequenceId('evt', 1),
    worldUpgradedSequence: 1,
    archiveFloorSequence: 1,
    headSequence: events.length,
    legacyEventsUnavailable: 0,
    contractFactsStartSequence: 1,
    events,
  };
  return {
    ...body,
    checksum: m5PortableHistoryChecksum(body as unknown as Omit<M5PortableHistoryV4, 'checksum'>),
  } as M5PortableHistoryV4;
}

function resealHistory(
  history: M5PortableHistoryV4,
  changes: Record<string, unknown>,
): M5PortableHistoryV4 {
  const body: Record<string, unknown> = { ...history };
  delete body.checksum;
  Object.assign(body, changes);
  return {
    ...body,
    checksum: m5PortableHistoryChecksum(body as unknown as Omit<M5PortableHistoryV4, 'checksum'>),
  } as M5PortableHistoryV4;
}

function stateForHistory(seed: string, history: M5PortableHistoryV4): M5WorldState {
  const state = structuredClone(createM5World({ seed, registry: createM5ContentRegistry() }));
  const clockMonth = history.events[history.events.length - 1]!.monthIndex;
  const retained = history.events.slice(-M5_MAX_EVENTS);
  const monthEvents = history.events.filter((event) => event.monthIndex === clockMonth);

  state.clock.monthIndex = clockMonth;
  state.tickCount = clockMonth;
  for (const character of state.characters) {
    character.ageMonths = clockMonth - character.birthMonthIndex;
  }
  state.worldUpgradedSequence = 1;
  state.archiveFloorSequence = 1;
  state.legacyEventsUnavailable = 0;
  state.contractFactsStartSequence = 1;
  state.eventSequence = history.events.length;
  state.events = retained as M5ArchiveEvent[];
  state.diagnostics.eventsDropped = state.eventSequence - retained.length;
  const escrow = state.economy.accounts.find((account) => account.kind === 'escrow');
  if (escrow !== undefined && escrow.kind === 'escrow') {
    const contract = state.contracts.find((candidate) => candidate.contractId === escrow.contractId);
    const issuer = contract === undefined
      ? undefined
      : state.economy.accounts.find((account) => account.accountId === contract.issuerAccountId);
    if (issuer !== undefined) (issuer as { balance: number }).balance += escrow.balance;
  }
  state.contracts = [];
  state.economy.accounts = state.economy.accounts.filter((account) => account.kind === 'settlement');
  state.economy.ledger = [];
  state.economy.ledgerSequence = 0;
  state.economy.ledgerCheckpoint = {
    throughMonthIndex: clockMonth >= 2 ? clockMonth - 2 : null,
    throughSequence: 0,
    balancesByAccountId: Object.fromEntries(state.economy.accounts.map((account) => [account.accountId, account.balance])),
  };
  state.currentMonthEventCount = monthEvents.length;
  state.currentMonthBirthCount = monthEvents.filter((event) => event.type === 'character_born').length;
  state.currentMonthCombatEncounterCount = monthEvents.filter((event) =>
    event.type === 'combat_encounter_started').length as 0 | 1;
  const commandIds = new Set<string>();
  for (const event of monthEvents) {
    const executionId = (event as { readonly commandExecutionId?: unknown }).commandExecutionId;
    if (typeof executionId === 'string') commandIds.add(executionId);
  }
  state.currentMonthCommandExecutionIds = (
    [...commandIds].sort(compareStableIds) as M5WorldState['currentMonthCommandExecutionIds']
  );
  return state;
}

function archiveErrorOf(fn: () => unknown): ArchiveError {
  try {
    fn();
  } catch (error) {
    expect(error).toBeInstanceOf(ArchiveError);
    return error as ArchiveError;
  }
  throw new Error('Expected archive validation to reject the candidate');
}

describe('M5 long-history validation (M5-90F2)', () => {
  it('[M5-90F2] validates a full-history fixture above the V8 spread-argument limit through validateM5HistoryAgainstState', () => {
    const seed = 'm5-long-history';
    const base = createM5World({ seed, registry: createM5ContentRegistry() });
    const history = buildSyntheticHistory({
      months: LONG_MONTHS,
      worldId: base.worldId,
      targetContentHash: base.content.hash,
    });
    const state = stateForHistory(seed, history);

    expect(history.events).toHaveLength(LONG_MONTHS * MONTHLY_FILL + 1);
    expect(() => validateM5HistoryAgainstState(state, history.events)).not.toThrow();
  }, 300_000);

  it('[M5-90F2] accepts a valid small synthetic history', () => {
    const seed = 'm5-small-history';
    const base = createM5World({ seed, registry: createM5ContentRegistry() });
    const history = buildSyntheticHistory({
      months: 2,
      worldId: base.worldId,
      targetContentHash: base.content.hash,
      dense: false,
    });

    const validated = validateM5PortableHistoryV4(history);
    expect(validated.events).toHaveLength(1 + 2 * 7);
  });

  it('[M5-90F2] rejects a truncated month that lost a settlement event', () => {
    const seed = 'm5-truncated-history';
    const base = createM5World({ seed, registry: createM5ContentRegistry() });
    const history = buildSyntheticHistory({
      months: 2,
      worldId: base.worldId,
      targetContentHash: base.content.hash,
      dense: false,
    });
    const truncated = resealHistory(history, {
      events: history.events.slice(0, -1),
      headSequence: history.events.length - 1,
    });

    const error = archiveErrorOf(() => validateM5PortableHistoryV4(truncated));
    expect(error.code).toBe('IMPORT_INVALID_STATE');
    expect(error.message).toContain('M5 month 2 must contain one advance and six distinct settlement events');
  });

  it('[M5-90F2] rejects tampered checksums and unresolved causal references', () => {
    const seed = 'm5-tampered-history';
    const base = createM5World({ seed, registry: createM5ContentRegistry() });
    const history = buildSyntheticHistory({
      months: 1,
      worldId: base.worldId,
      targetContentHash: base.content.hash,
      dense: false,
    });

    const badChecksum = {
      ...history,
      checksum: `sha256:${'0'.repeat(64)}`,
    } as M5PortableHistoryV4;
    expect(archiveErrorOf(() => validateM5PortableHistoryV4(badChecksum)).code).toBe(
      'IMPORT_CHECKSUM_MISMATCH',
    );

    const tamperedEvents = structuredClone(history.events) as unknown as Record<string, unknown>[];
    tamperedEvents[2]!.causalRefs = ['evt_000999'];
    const unresolved = resealHistory(history, { events: tamperedEvents });
    const error = archiveErrorOf(() => validateM5PortableHistoryV4(unresolved));
    expect(error.code).toBe('IMPORT_INVALID_STATE');
    expect(error.message).toContain('invalid causal references');
  });

  it('[M5-90F2] keeps strict rejection across generated small-history tampering', () => {
    const seed = 'm5-strict-property';
    const base = createM5World({ seed, registry: createM5ContentRegistry() });
    const history = buildSyntheticHistory({
      months: 2,
      worldId: base.worldId,
      targetContentHash: base.content.hash,
      dense: false,
    });

    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 5 }),
        fc.integer({ min: 0, max: history.events.length - 1 }),
        (mode, rawIndex) => {
          const index = rawIndex % history.events.length;
          if (mode === 0) {
            expect(() => validateM5PortableHistoryV4(history)).not.toThrow();
            return;
          }
          if (mode === 1) {
            const badChecksum = {
              ...history,
              checksum: `sha256:${'0'.repeat(64)}`,
            } as M5PortableHistoryV4;
            expect(archiveErrorOf(() => validateM5PortableHistoryV4(badChecksum)).code).toBe(
              'IMPORT_CHECKSUM_MISMATCH',
            );
            return;
          }
          if (mode === 4) {
            const truncated = resealHistory(history, {
              events: history.events.slice(0, -1),
              headSequence: history.events.length - 1,
            });
            const error = archiveErrorOf(() => validateM5PortableHistoryV4(truncated));
            expect(error.code).toBe('IMPORT_INVALID_STATE');
            expect(error.message).toContain('six distinct settlement events');
            return;
          }
          const events = structuredClone(history.events) as unknown as Record<string, unknown>[];
          if (mode === 2) {
            events[index]!.sequence = Number(events[index]!.sequence) + 1;
          } else if (mode === 3) {
            events[index]!.budgetClass = 'public_command';
          } else {
            events[index]!.causalRefs = ['evt_000999'];
          }
          const candidate = resealHistory(history, { events });
          const error = archiveErrorOf(() => validateM5PortableHistoryV4(candidate));
          expect(error.code).toBe('IMPORT_INVALID_STATE');
        },
      ),
      { numRuns: 40 },
    );
  });
});
