import { describe, expect, it } from 'vitest';

import { compareStableIds } from '../../src/simulation/core/ids';
import {
  executeM6Command,
  type M6ArchiveBudgetContext,
} from '../../src/simulation/core/m6Engine';
import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import { hashM6WorldState } from '../../src/simulation/core/m6State';
import {
  listInstitutions,
  listKnowledge,
  listNations,
  listResearch,
  listSettlementsCivics,
  listWars,
} from '../../src/simulation/core/m6Queries';
import type { M6WorldState } from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import type { M3ArchivedContractFacts } from '../../src/simulation/contracts/archiveFacts';

function archiveContext(state: M6WorldState): M6ArchiveBudgetContext {
  const monthIndex = state.clock.monthIndex;
  const contractFactsById = Object.fromEntries(state.contracts.map((contract) => [contract.contractId, {
    headRevision: state.revision,
    terminalSettlement: null,
    deliveryReceipt: null,
  }])) as unknown as Readonly<Record<string, M3ArchivedContractFacts>>;
  return {
    worldId: state.worldId,
    headRevision: state.revision,
    contractFactsById,
    budget: {
      monthIndex,
      targetMonthStatus: 'current',
      unclassifiedLegacyEvents: 0,
      emissions: [],
      activeContractIdsAtMonthEntry: state.contracts.map((contract) => contract.contractId).sort(compareStableIds),
      ledgerEntryCount: state.economy.ledger.filter((entry) => entry.monthIndex === monthIndex).length,
      retainedLedgerSuffixCount: state.economy.ledger.length,
    },
  };
}

describe('found_institution rejection mapping', () => {
  it('maps an unauthorized founder to OFFICE_PERMISSION_DENIED without mutating the world', () => {
    const registry = createM6ContentRegistry();
    const state = createM6World({ seed: 'm6-institution-rejection', registry });
    const controlledId = state.politics.controlledCharacterId;
    expect(controlledId).not.toBeNull();
    const actorId = String(controlledId);
    const controlled = state.characters.find((character) => character.characterId === actorId);
    expect(controlled?.status).toBe('living');

    const settlementId = 'shinobi-m3:settlement-s2';
    const authorityOfficeId = state.politics.settlementAuthorityById[settlementId];
    expect(authorityOfficeId).toBeDefined();
    const authorityOffice = state.politics.offices.find((office) => office.officeId === authorityOfficeId);
    expect(authorityOffice?.holderId).not.toBe(actorId);

    const beforeHash = hashM6WorldState(state);
    const beforeRevision = state.revision;
    const beforeQueries = {
      nations: listNations(state),
      settlements: listSettlementsCivics(state),
      institutions: listInstitutions(state),
      knowledge: listKnowledge(state),
      research: listResearch(state),
      wars: listWars(state),
    };
    expect(beforeQueries.nations).toHaveLength(state.civics.nations.length);
    expect(beforeQueries.settlements).toHaveLength(state.economy.settlements.length);
    expect(beforeQueries.institutions).toEqual([]);
    expect(beforeQueries.research).toEqual([]);
    expect(beforeQueries.wars).toEqual([]);
    expect(beforeQueries.knowledge.map((row) => row.knowledgeId)).toEqual(
      state.civics.knowledge.map((entry) => entry.knowledgeId),
    );
    const outcome = executeM6Command(state, {
      commandId: 'cmd-m6-institution-rejection',
      actorId,
      expectedRevision: state.revision,
      kind: 'found_institution',
      payload: {
        actingCharacterId: actorId,
        settlementId,
        blueprintId: 'shinobi-m6:blueprint-granary',
      },
    }, archiveContext(state));

    expect(outcome.result.status).toBe('rejected');
    if (outcome.result.status === 'rejected') {
      expect(outcome.result.code).toBe('OFFICE_PERMISSION_DENIED');
      expect(outcome.result.commandId).toBe('cmd-m6-institution-rejection');
    }
    expect(hashM6WorldState(outcome.state)).toBe(beforeHash);
    expect(outcome.state.revision).toBe(beforeRevision);
    expect({
      nations: listNations(outcome.state),
      settlements: listSettlementsCivics(outcome.state),
      institutions: listInstitutions(outcome.state),
      knowledge: listKnowledge(outcome.state),
      research: listResearch(outcome.state),
      wars: listWars(outcome.state),
    }).toEqual(beforeQueries);
  });
});
