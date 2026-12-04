import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { compactM3Ledger, deriveM3BirthAffiliation } from '../../src/simulation/core/m3Rules';
import { formatSequenceId } from '../../src/simulation/core/ids';

describe('M3 shared rules', () => {
  it('derives birth affiliation from the lowest stable-ID living parent without mutating inputs', () => {
    fc.assert(fc.property(
      fc.uniqueArray(fc.integer({ min: 0, max: 30 }), { minLength: 1, maxLength: 12 }),
      fc.array(fc.boolean(), { minLength: 12, maxLength: 12 }),
      (ranks, livingFlags) => {
        const parents = ranks.map((rank, index) => ({
          characterId: `character_${rank.toString().padStart(2, '0')}`,
          status: livingFlags[index] ? 'living' as const : 'deceased' as const,
        }));
        const biologicalParentIds = parents.filter((_, index) => index % 2 === 0).map((parent) => parent.characterId);
        const socialParentIds = [
          ...parents.filter((_, index) => index % 2 === 1).map((parent) => parent.characterId),
          ...biologicalParentIds.slice(0, 1),
        ];
        const clanMemberships = parents.filter((_, index) => index % 2 === 0).map((parent) => ({
          characterId: parent.characterId,
          clanId: `clan_${parent.characterId.slice(-2)}`,
          status: 'active' as const,
        }));
        const memberships = parents.filter((_, index) => index % 3 !== 0).map((parent, index) => ({
          characterId: parent.characterId,
          officeId: `office_${(index % 6) + 1}`,
          status: 'active' as const,
        }));
        const input = { biologicalParentIds, socialParentIds, parents, clanMemberships, memberships };
        const before = structuredClone(input);
        const livingParentIds = parents.filter((parent) => parent.status === 'living')
          .map((parent) => parent.characterId).sort();
        const selectedId = livingParentIds[0] ?? null;
        const expectedClan = clanMemberships.find((membership) => membership.characterId === selectedId)?.clanId ?? null;
        const expectedOffices = memberships.filter((membership) => membership.characterId === selectedId)
          .map((membership) => membership.officeId).sort();

        expect(deriveM3BirthAffiliation(input)).toEqual({
          affiliationParentId: selectedId,
          inheritedClanId: expectedClan,
          inheritedOfficeMembershipOfficeIds: expectedOffices,
        });
        expect(input).toEqual(before);
      },
    ), { seed: 20261203, numRuns: 100 });
  });

  it('does not fall through when the selected parent has no active affiliations', () => {
    expect(deriveM3BirthAffiliation({
      biologicalParentIds: ['character_a', 'character_z'],
      socialParentIds: [],
      parents: [
        { characterId: 'character_z', status: 'living' },
        { characterId: 'character_a', status: 'living' },
      ],
      clanMemberships: [{ characterId: 'character_z', clanId: 'clan_z', status: 'active' }],
      memberships: [{ characterId: 'character_z', officeId: 'office_z', status: 'active' }],
    })).toEqual({
      affiliationParentId: 'character_a',
      inheritedClanId: null,
      inheritedOfficeMembershipOfficeIds: [],
    });
  });

  it('returns empty affiliation facts when every listed parent is dead or missing', () => {
    expect(deriveM3BirthAffiliation({
      biologicalParentIds: ['character_dead', 'character_missing'],
      socialParentIds: [],
      parents: [{ characterId: 'character_dead', status: 'deceased' }],
      clanMemberships: [{ characterId: 'character_dead', clanId: 'clan_a', status: 'active' }],
      memberships: [{ characterId: 'character_dead', officeId: 'office_a', status: 'active' }],
    })).toEqual({
      affiliationParentId: null,
      inheritedClanId: null,
      inheritedOfficeMembershipOfficeIds: [],
    });
  });

  it('returns empty affiliation facts when no parent is listed', () => {
    expect(deriveM3BirthAffiliation({
      biologicalParentIds: [],
      socialParentIds: [],
      parents: [],
      clanMemberships: [],
      memberships: [],
    })).toEqual({
      affiliationParentId: null,
      inheritedClanId: null,
      inheritedOfficeMembershipOfficeIds: [],
    });
  });

  it('folds complete old ledger months into the checkpoint without changing reconstructed balances', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 8 }),
      fc.array(fc.integer({ min: 0, max: 100 }), { minLength: 9, maxLength: 9 }),
      (currentMonthIndex, counts) => {
        let entriesSoFar = 0;
        const accountEventCounts = [0, 0, 0];
        const entries = counts.slice(0, currentMonthIndex + 1).flatMap((count, monthIndex) =>
          Array.from({ length: count }, () => {
            entriesSoFar += 1;
            const accountIndex = entriesSoFar % accountEventCounts.length;
            accountEventCounts[accountIndex]! += 1;
            return {
              entryId: formatSequenceId('ledger', entriesSoFar),
              monthIndex,
              accountId: `account_${accountIndex}`,
              resourceId: 'shinobi-m3:resource-food' as const,
              delta: accountEventCounts[accountIndex]! % 2 === 1 ? 1 : -1,
              reason: 'production' as const,
              counterpartyAccountId: null,
              contractId: null,
              commandExecutionId: null,
            };
          }));
        const checkpoint = {
          throughMonthIndex: null,
          throughSequence: 0,
          balancesByAccountId: { account_0: 1, account_1: 1, account_2: 1 },
        };
        const before = structuredClone({ checkpoint, entries });
        const result = compactM3Ledger({ currentMonthIndex, checkpoint, entries, historyComplete: true });

        expect(result.ok).toBe(true);
        if (!result.ok) return;
        for (const accountId of ['account_0', 'account_1', 'account_2']) {
          const retainedDelta = result.entries.filter((entry) => entry.accountId === accountId)
            .reduce((sum, entry) => sum + entry.delta, 0);
          const fullDelta = entries.filter((entry) => entry.accountId === accountId)
            .reduce((sum, entry) => sum + entry.delta, 0);
          expect(result.checkpoint.balancesByAccountId[accountId]! + retainedDelta).toBe(1 + fullDelta);
        }
        expect(result.checkpoint.throughMonthIndex).toBe(currentMonthIndex >= 2 ? currentMonthIndex - 2 : null);
        if (currentMonthIndex < 2) expect(result.entries).toEqual(entries);
        expect({ checkpoint, entries }).toEqual(before);
      },
    ), { seed: 20261203, numRuns: 100 });
  });

  it('accepts the exact two-month ledger suffix and rejects one entry over a monthly cap', () => {
    const makeEntries = (counts: readonly number[]) => {
      let sequence = 0;
      return counts.flatMap((count, monthIndex) =>
        Array.from({ length: count }, () => {
          sequence += 1;
          return {
            entryId: formatSequenceId('ledger', sequence),
            monthIndex,
            accountId: 'account_a',
            resourceId: 'shinobi-m3:resource-food' as const,
            delta: 1,
            reason: 'production' as const,
            counterpartyAccountId: null,
            contractId: null,
            commandExecutionId: null,
          };
        }));
    };
    const checkpoint = { throughMonthIndex: null, throughSequence: 0, balancesByAccountId: { account_a: 0 } };
    const exact = compactM3Ledger({ currentMonthIndex: 2, checkpoint, entries: makeEntries([256, 468, 468]), historyComplete: true });
    expect(exact.ok).toBe(true);
    if (exact.ok) expect(exact.entries).toHaveLength(936);

    const over = compactM3Ledger({ currentMonthIndex: 2, checkpoint, entries: makeEntries([256, 468, 469]), historyComplete: true });
    expect(over).toEqual({ ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });

  });

  it('rejects compaction when the validated ledger history is incomplete', () => {
    expect(compactM3Ledger({
      currentMonthIndex: 2,
      checkpoint: { throughMonthIndex: null, throughSequence: 0, balancesByAccountId: {} },
      entries: [],
      historyComplete: false,
    })).toEqual({ ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' });
  });

  it('rejects a checkpoint that has already compacted the month M-1 detail', () => {
    expect(compactM3Ledger({
      currentMonthIndex: 2,
      checkpoint: { throughMonthIndex: 1, throughSequence: 1, balancesByAccountId: { account_a: 1 } },
      entries: [{
        entryId: formatSequenceId('ledger', 2),
        monthIndex: 2,
        accountId: 'account_a',
        resourceId: 'shinobi-m3:resource-food' as const,
        delta: 1,
        reason: 'production' as const,
        counterpartyAccountId: null,
        contractId: null,
        commandExecutionId: null,
      }],
      historyComplete: true,
    })).toEqual({ ok: false, code: 'LEDGER_MONTH_BUDGET_EXCEEDED' });
  });

  it('rejects compacted balance overflow without changing the checkpoint or suffix', () => {
    const checkpoint = { throughMonthIndex: null, throughSequence: 0, balancesByAccountId: { account_a: 1_000_000_000 } };
    const entries = [{
      entryId: formatSequenceId('ledger', 1),
      monthIndex: 0,
      accountId: 'account_a',
      resourceId: 'shinobi-m3:resource-food' as const,
      delta: 1,
      reason: 'production' as const,
      counterpartyAccountId: null,
      contractId: null,
      commandExecutionId: null,
    }];
    const before = structuredClone({ checkpoint, entries });
    expect(compactM3Ledger({ currentMonthIndex: 2, checkpoint, entries, historyComplete: true })).toEqual({
      ok: false,
      code: 'LEDGER_MONTH_BUDGET_EXCEEDED',
    });
    expect({ checkpoint, entries }).toEqual(before);

    const retainedOverflow = [
      { ...entries[0]!, entryId: formatSequenceId('ledger', 1), monthIndex: 0, delta: 1_000_000_000 },
      { ...entries[0]!, entryId: formatSequenceId('ledger', 2), monthIndex: 2, delta: 1 },
    ];
    expect(compactM3Ledger({ currentMonthIndex: 2, checkpoint: { ...checkpoint, balancesByAccountId: { account_a: 0 } }, entries: retainedOverflow, historyComplete: true })).toEqual({
      ok: false,
      code: 'LEDGER_MONTH_BUDGET_EXCEEDED',
    });
  });
});
