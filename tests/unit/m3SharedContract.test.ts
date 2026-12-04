import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  M3_OBJECTIVE_ARCHIVE_HEADER_FORMAT_VERSION,
  M3_PORTABLE_HISTORY_FORMAT_VERSION,
  OBJECTIVE_ARCHIVE_FORMAT_VERSION,
  createArchive,
  validatePortableHistory,
  checkM3ArchiveMonthBudget,
  summarizeValidatedM3ArchiveMonth,
  type M3ArchiveMonthEvent,
  type M3ArchiveParticipantContext,
  type M3ObjectiveArchiveHeaderV2,
} from '../../src/persistence/archive';
import { commandFingerprint, commandSchema, m3CommandSchema } from '../../src/simulation/core/commands';
import { createWorld } from '../../src/simulation/core/state';
import { hashCanonical } from '../../src/simulation/core/hash';
import { deriveStableId } from '../../src/simulation/core/ids';
import { checkM3EventParticipantRefs, checkWorldInvariants, createM3ParticipantResolver } from '../../src/simulation/core/invariants';
import { m3ArchiveEventSchema, worldEventSchema, worldStateSchema, type M3EntityRef, type M3WorldEvent, type M3WorldState, type WorldState } from '../../src/simulation/core/types';
import { monthlyContractBundles, publicCommandBundles } from './m3EventBudgetCatalog';

function header(floor: number, head: number): M3ObjectiveArchiveHeaderV2 {
  return {
    worldId: 'world_m3_archive_month',
    formatVersion: 2,
    archiveFloorSequence: floor,
    headSequence: head,
    contractFactsStartSequence: floor,
    legacyEventsUnavailable: floor - 1,
  };
}

function marker(sequence: number, monthIndex: number): M3ArchiveMonthEvent {
  return {
    eventFormatVersion: 3,
    id: `evt_${sequence.toString(36).padStart(6, '0')}`,
    monthIndex,
    sequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'inherited_pipeline',
    commandExecutionId: `exec-advance-${monthIndex}`,
    type: 'month_advanced',
    payload: { year: 1, month: monthIndex + 1, pulse: 0 },
  };
}

function birth(sequence: number, monthIndex: number) {
  return {
    eventFormatVersion: 3,
    id: `evt_${sequence.toString(36).padStart(6, '0')}`,
    monthIndex,
    sequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'public_command',
    commandExecutionId: 'exec-birth',
    type: 'character_born',
    payload: {
      characterId: 'character_m3_child',
      biologicalParentIds: [],
      socialParentIds: [],
      affiliationParentId: null,
      inheritedClanId: null,
      inheritedOfficeMembershipOfficeIds: [],
    },
  } satisfies M3ArchiveMonthEvent;
}

function focusCommand(sequence: number, monthIndex: number, commandExecutionId: string): M3ArchiveMonthEvent {
  return {
    eventFormatVersion: 3,
    id: `evt_${sequence.toString(36).padStart(6, '0')}`,
    monthIndex,
    sequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'public_command',
    commandExecutionId,
    type: 'legacy_focus_changed',
    payload: { previousId: null, currentId: `character_${commandExecutionId}`, reason: 'observer_selected' },
  };
}

function settlementSummary(sequence: number, monthIndex: number, settlementId: string): M3ArchiveMonthEvent {
  return {
    eventFormatVersion: 3,
    id: `evt_${sequence.toString(36).padStart(6, '0')}`,
    monthIndex,
    sequence,
    participants: [{ kind: 'settlement', id: settlementId }],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'economy_monthly',
    commandExecutionId: `exec-advance-${monthIndex}`,
    type: 'settlement_month_settled',
    payload: {
      settlementId,
      resources: ['currency', 'food', 'materials'].map((resourceId) => ({
        resourceId: `shinobi-m3:resource-${resourceId}`,
        produced: 0,
        requested: 0,
        consumed: 0,
        shortfall: 0,
        balanceAfter: 0,
      })),
    },
  };
}

function withExecutionId(event: M3ArchiveMonthEvent, commandExecutionId: string): M3ArchiveMonthEvent {
  return { ...event, commandExecutionId };
}

const emptyParticipantContext: M3ArchiveParticipantContext = {
  state: {
    characters: [],
    politics: { clans: [], offices: [], delegations: [] },
    economy: { settlements: [], accounts: [] },
    contracts: [],
  } as unknown as M3ArchiveParticipantContext['state'],
  contentEntities: [],
};
const budgetParticipantContext: M3ArchiveParticipantContext = {
  ...emptyParticipantContext,
  state: {
    ...emptyParticipantContext.state,
    economy: {
      settlements: Array.from({ length: 6 }, (_, index) => ({
        settlementId: `settlement_s${index + 1}`,
        provinceId: `province_p${index + 1}`,
        population: 0,
      })),
      accounts: [],
    },
  } as unknown as M3ArchiveParticipantContext['state'],
};

describe('M3 archive-backed month summary', () => {
  it('keeps v3 events out of schema-4 M2 worlds', () => {
    const world = createWorld({ seed: 'm3-schema-version-boundary' });
    const event = marker(1, 0);
    fc.assert(fc.property(
      fc.constantFrom('character', 'province', 'settlement', 'account', 'office', 'clan', 'contract', 'delegation'),
      (kind) => {
        const candidate = {
          ...world,
          eventSequence: 1,
          events: [{ ...event, participants: [{ kind, id: `entity-${kind}` }] }],
        };
        expect(worldStateSchema.safeParse(candidate).success).toBe(false);
        expect(() => createArchive(candidate as unknown as WorldState, 0)).toThrow();
        expect(() => validatePortableHistory({
          ...candidate,
          events: [event] as unknown as WorldState['events'],
        } as WorldState, [event])).toThrow();
        const invariantProblems = checkWorldInvariants(candidate as unknown as ReturnType<typeof createWorld>);
        expect(invariantProblems.some((problem) => problem.includes('unknown participant'))).toBe(false);
        expect(invariantProblems.some((problem) => problem.includes('M3 event in an M2 world state'))).toBe(true);
      },
    ), { seed: 20261202, numRuns: 24 });
  });

  it('accepts only the documented budget classes for every M3 event variant', () => {
    const classes = [
      'inherited_pipeline', 'economy_monthly', 'contract_monthly', 'politics_monthly',
      'public_command', 'initialization', 'migration',
    ] as const;
    const inherited = ['inherited_pipeline'] as const;
    const publicCommand = ['public_command'] as const;
    const contract = ['public_command', 'contract_monthly'] as const;
    const politics = ['politics_monthly'] as const;
    const actor = 'character_m3_actor';
    const activity = 'activity_m3_route';
    const goal = 'goal_m3_route';
    const contractId = 'contract_m3_1';
    const resource = 'shinobi-m3:resource-food';
    const zeroDimensions = { trust: 0, affection: 0, fear: 0, obligation: 0, rivalry: 0 };
    const settlementResources = [
      'shinobi-m3:resource-currency', 'shinobi-m3:resource-food', 'shinobi-m3:resource-materials',
    ].map((resourceId) => ({ resourceId, produced: 0, requested: 0, consumed: 0, shortfall: 0, balanceAfter: 0 }));
    const migration = ['migration'] as const;
    const initialization = ['initialization', 'migration', 'public_command'] as const;
    const eventCases: Array<{ type: string; payload: Record<string, unknown>; allowed: readonly string[] }> = [
      { type: 'month_advanced', payload: { year: 1, month: 2, pulse: 0 }, allowed: inherited },
      { type: 'goal_selected', payload: { characterId: actor, goalId: goal, score: 0, reasonCodes: [] }, allowed: inherited },
      { type: 'activity_started', payload: { characterId: actor, goalId: goal, activityId: activity, kind: 'travel', targetId: 'shinobi-m3:province-p8' }, allowed: ['inherited_pipeline', 'contract_monthly', 'public_command'] },
      { type: 'skill_progressed', payload: { characterId: actor, activityId: activity, skillId: 'skill_m3_1', xpDelta: 1, xpTotal: 1 }, allowed: inherited },
      { type: 'travel_edge_arrived', payload: { characterId: actor, activityId: activity, edgeId: 'edge_m3_1', fromLocationId: 'shinobi-m3:province-p1', toLocationId: 'shinobi-m3:province-p2' }, allowed: inherited },
      { type: 'activity_completed', payload: { characterId: actor, activityId: activity, goalId: goal, outcome: 'completed' }, allowed: inherited },
      { type: 'goal_cycle_completed', payload: { characterId: actor, templateGoalId: 'goal-template-route', completedGoalId: goal, nextGoalId: 'goal_m3_next', cycleIndex: 1 }, allowed: ['inherited_pipeline', 'contract_monthly', 'public_command'] },
      { type: 'relationship_changed', payload: { fromId: actor, toId: 'character_m3_other', before: zeroDimensions, after: zeroDimensions, causalEventIds: [] }, allowed: inherited },
      { type: 'relationship_effect_skipped', payload: { fromId: actor, toId: 'character_m3_other', dimensions: ['trust'], reason: 'RELATIONSHIP_CAP', sourceEventId: 'evt_000002' }, allowed: inherited },
      { type: 'education_started', payload: { activityId: 'activity_m3_teaching', teacherId: actor, learnerId: 'character_m3_learner', skillId: 'skill_m3_1', durationMonths: 1 }, allowed: publicCommand },
      { type: 'education_progressed', payload: { activityId: 'activity_m3_teaching', teacherId: actor, learnerId: 'character_m3_learner', skillId: 'skill_m3_1', xpDelta: 1, xpTotal: 1, remainingMonths: 0 }, allowed: inherited },
      { type: 'education_completed', payload: { activityId: 'activity_m3_teaching', teacherId: actor, learnerId: 'character_m3_learner', skillId: 'skill_m3_1', outcome: 'completed', goalId: goal }, allowed: inherited },
      { type: 'mentor_link_skipped', payload: { teacherId: actor, learnerId: 'character_m3_learner', educationEventId: 'evt_000002', reason: 'MENTOR_LINK_CAP' }, allowed: inherited },
      { type: 'character_died', payload: { characterId: actor, deathMonthIndex: 1, cause: 'age', cancelledGoalIds: [], endedActivityIds: [], wasFocused: false }, allowed: inherited },
      { type: 'activity_interrupted', payload: { activityId: activity, actorId: actor, reason: 'teacher_died' }, allowed: inherited },
      { type: 'activity_interrupted', payload: { activityId: activity, actorId: actor, reason: 'CONTRACT_TERMINAL', contractId }, allowed: ['public_command', 'contract_monthly'] },
      { type: 'legacy_focus_changed', payload: { previousId: null, currentId: actor, reason: 'observer_selected' }, allowed: ['inherited_pipeline', 'public_command'] },
      { type: 'world_migrated', payload: { sourceWorldId: 'world_0123456789ab', sourceChecksum: `sha256:${'0'.repeat(64)}`, sourceEngineVersion: '0.4.0', sourceSchemaVersion: 4, targetEngineVersion: '0.5.0', targetSchemaVersion: 5, officeAssignments: [] }, allowed: migration },
      { type: 'character_initialized', payload: { characterId: actor, templateId: 'template_m3_1', clanId: null, officeMembershipOfficeIds: [] }, allowed: initialization },
      { type: 'character_born', payload: { characterId: 'character_m3_child', biologicalParentIds: [], socialParentIds: [], affiliationParentId: null, inheritedClanId: null, inheritedOfficeMembershipOfficeIds: [] }, allowed: publicCommand },
      { type: 'parentage_established', payload: { childCharacterId: 'character_m3_child', biologicalParentIds: [], socialParentIds: [] }, allowed: publicCommand },
      { type: 'settlement_month_settled', payload: { settlementId: 'shinobi-m3:settlement-s1', resources: settlementResources }, allowed: ['economy_monthly'] },
      { type: 'resources_transferred', payload: { sourceAccountId: 'account_m3_source', destinationAccountId: 'account_m3_dest', resourceId: resource, requested: 1, transferred: 1, shortfall: 0, contractId: null, deliveryId: null, receiptFingerprint: null }, allowed: contract },
      { type: 'contract_created', payload: { contractId, issuerCharacterId: actor, issuerOfficeId: 'office_m3_s1', issuerAccountId: 'account_m3_issuer', escrowAccountId: 'account_m3_escrow', objective: { kind: 'reach_province', targetProvinceId: 'shinobi-m3:province-p8' }, deadlineMonthIndex: 12, rewardResourceId: resource, rewardQuantity: 1 }, allowed: publicCommand },
      { type: 'contract_accepted', payload: { contractId, recipientCharacterId: 'character_m3_recipient', rewardAccountId: 'account_m3_reward' }, allowed: contract },
      { type: 'contract_delivery_progressed', payload: { contractId, deliveryId: 'delivery_m3_1', requested: 1, transferred: 1, shortfall: 0, cumulativeDelivered: 1 }, allowed: contract },
      { type: 'contract_completed', payload: { contractId, outcome: 'completed', settledAmount: 1, settledResourceId: resource, issuerAccountId: 'account_m3_issuer', recipientCharacterId: 'character_m3_recipient', recipientAccountId: 'account_m3_reward' }, allowed: contract },
      { type: 'contract_failed', payload: { contractId, outcome: 'failed', reason: 'deadline', settledAmount: 1, settledResourceId: resource, issuerAccountId: 'account_m3_issuer', recipientCharacterId: null, recipientAccountId: null }, allowed: ['contract_monthly'] },
      { type: 'contract_cancelled', payload: { contractId, outcome: 'cancelled', reason: 'issuer_request', cancelledByCharacterId: actor, settledAmount: 1, settledResourceId: resource, issuerAccountId: 'account_m3_issuer', recipientCharacterId: null, recipientAccountId: null }, allowed: publicCommand },
      { type: 'contract_settled', payload: { contractId, outcome: 'failed', amount: 1, resourceId: resource, sourceAccountId: 'account_m3_escrow', destinationAccountId: 'account_m3_issuer' }, allowed: contract },
      { type: 'controlled_character_changed', payload: { previousCharacterId: actor, nextCharacterId: 'character_m3_heir', reason: 'succession' }, allowed: politics },
      { type: 'office_vacated', payload: { officeId: 'office_m3_s1', previousHolderId: actor, reason: 'holder_death' }, allowed: politics },
      { type: 'office_filled', payload: { officeId: 'office_m3_s1', nextHolderId: 'character_m3_heir', reason: 'succession' }, allowed: politics },
      { type: 'delegation_granted', payload: { delegationId: 'delegation_m3_1', officeId: 'office_m3_s1', grantorId: actor, delegateId: 'character_m3_delegate', permissions: ['account.spend:shinobi-m3:settlement-s1'], expiresMonthIndex: 2 }, allowed: publicCommand },
      { type: 'delegation_revoked', payload: { delegationId: 'delegation_m3_1', officeId: 'office_m3_s1', grantorId: actor, delegateId: 'character_m3_delegate', permissions: ['account.spend:shinobi-m3:settlement-s1'], expiresMonthIndex: 2, reason: 'explicit' }, allowed: publicCommand },
      { type: 'delegation_revoked', payload: { delegationId: 'delegation_m3_1', officeId: 'office_m3_s1', grantorId: actor, delegateId: 'character_m3_delegate', permissions: ['account.spend:shinobi-m3:settlement-s1'], expiresMonthIndex: 2, reason: 'death' }, allowed: politics },
      { type: 'delegation_revoked', payload: { delegationId: 'delegation_m3_1', officeId: 'office_m3_s1', grantorId: actor, delegateId: 'character_m3_delegate', permissions: ['account.spend:shinobi-m3:settlement-s1'], expiresMonthIndex: 2, reason: 'expiry' }, allowed: politics },
    ];
    const makeEvent = (index: number, budgetClass: typeof classes[number], monthIndex: number, sequence: number) => ({
      eventFormatVersion: 3,
      id: `evt_${sequence.toString(36).padStart(6, '0')}`,
      monthIndex,
      sequence,
      participants: [],
      causalRefs: [],
      visibility: 'objective',
      budgetClass,
      commandExecutionId: budgetClass === 'initialization' || budgetClass === 'migration' ? null : `exec-${sequence}`,
      type: eventCases[index]!.type,
      payload: eventCases[index]!.payload,
    });

    for (const [index, row] of eventCases.entries()) {
      for (const [classIndex, budgetClass] of classes.entries()) {
        expect(m3ArchiveEventSchema.safeParse(makeEvent(index, budgetClass, 1, 100 + index * classes.length + classIndex)).success)
          .toBe(row.allowed.includes(budgetClass));
      }
    }
    let catalogSequence = 20_000;
    for (const event of [...publicCommandBundles, ...monthlyContractBundles].flatMap(({ events, timeline }) => [...events, ...(timeline ?? [])])) {
      const classIndex = classes.indexOf(event.budgetClass as typeof classes[number]);
      const eventCaseIndex = eventCases.findIndex((row) => row.type === event.type
        && row.allowed.includes(event.budgetClass));
      expect(classIndex, `${event.type}:${event.budgetClass} must be a known class`).toBeGreaterThanOrEqual(0);
      expect(eventCaseIndex, `${event.type}:${event.budgetClass} must have an event-schema fixture`).toBeGreaterThanOrEqual(0);
      if (classIndex >= 0 && eventCaseIndex >= 0) {
        expect(m3ArchiveEventSchema.safeParse(makeEvent(
          eventCaseIndex,
          classes[classIndex]!,
          1,
          catalogSequence,
        )).success, `${event.type}:${event.budgetClass} catalog signature must parse`).toBe(true);
      }
      catalogSequence += 1;
    }
    fc.assert(fc.property(
      fc.integer({ min: 0, max: eventCases.length - 1 }),
      fc.integer({ min: 0, max: classes.length - 1 }),
      fc.integer({ min: 0, max: 119_987 }),
      (eventIndex, classIndex, monthIndex) => {
        const row = eventCases[eventIndex]!;
        const budgetClass = classes[classIndex]!;
        expect(m3ArchiveEventSchema.safeParse(makeEvent(eventIndex, budgetClass, monthIndex, 10_000 + eventIndex * classes.length + classIndex)).success)
          .toBe(row.allowed.includes(budgetClass));
      },
    ), { seed: 20261202, numRuns: 256 });
  });

  it('validates every selected M3 public command shape and linked-delivery identifiers', () => {
    const envelope = { commandId: 'm3-command-1', actorId: 'controller_001', expectedRevision: 0 };
    const commands = [
      { ...envelope, kind: 'start_travel', payload: { actingCharacterId: 'character_001', contractId: 'contract_001' } },
      { ...envelope, kind: 'create_contract', payload: {
        actingCharacterId: 'character_001', issuerAccountId: 'account_001',
        objective: { kind: 'reach_province', targetProvinceId: 'province_001' },
        deadlineMonthIndex: 12, rewardResourceId: 'shinobi-m3:resource-food', rewardQuantity: 5,
      } },
      { ...envelope, kind: 'create_contract', payload: {
        actingCharacterId: 'character_001', issuerAccountId: 'account_001',
        objective: { kind: 'deliver_resource', resourceId: 'shinobi-m3:resource-food', quantity: 5, destinationAccountId: 'account_002' },
        deadlineMonthIndex: 12, rewardResourceId: 'shinobi-m3:resource-currency', rewardQuantity: 2,
      } },
      { ...envelope, kind: 'accept_contract', payload: { actingCharacterId: 'character_001', contractId: 'contract_001' } },
      { ...envelope, kind: 'transfer_resources', payload: {
        actingCharacterId: 'character_001', sourceAccountId: 'account_001', destinationAccountId: 'account_002',
        resourceId: 'shinobi-m3:resource-food', quantity: 5,
      } },
      { ...envelope, kind: 'transfer_resources', payload: {
        actingCharacterId: 'character_001', sourceAccountId: 'account_001', destinationAccountId: 'account_002',
        resourceId: 'shinobi-m3:resource-food', quantity: 5, contractId: 'contract_001', deliveryId: 'delivery_001',
      } },
      { ...envelope, kind: 'cancel_contract', payload: { actingCharacterId: 'character_001', contractId: 'contract_001' } },
      { ...envelope, kind: 'set_delegation', payload: {
        actingCharacterId: 'character_001', officeId: 'office_001', delegateId: 'character_002',
        permissions: ['account.spend:shinobi-m3:settlement-s1'], expiresMonthIndex: 5,
      } },
      { ...envelope, kind: 'revoke_delegation', payload: { actingCharacterId: 'character_001', delegationId: 'delegation_001' } },
    ];
    for (const command of commands) expect(m3CommandSchema.safeParse(command).success).toBe(true);

    const transfer = commands[4]!;
    expect(m3CommandSchema.safeParse({ ...commands[5], payload: { ...commands[5]!.payload, deliveryId: undefined } }).success).toBe(false);
    expect(m3CommandSchema.safeParse({ ...transfer, payload: { ...transfer.payload, deliveryId: 'delivery_001' } }).success).toBe(false);
    expect(m3CommandSchema.safeParse({ ...transfer, payload: { ...transfer.payload, quantity: 0 } }).success).toBe(false);
    expect(m3CommandSchema.safeParse({ ...transfer, payload: { ...transfer.payload, quantity: 1_000_000_001 } }).success).toBe(false);
    expect(m3CommandSchema.safeParse({ ...transfer, extra: true }).success).toBe(false);
    fc.assert(fc.property(fc.stringMatching(/^[a-z]{1,12}$/), (suffix) => {
      const unknownResourceId = `shinobi-m3:resource-unknown-${suffix}`;
      expect(m3CommandSchema.safeParse({
        ...transfer,
        payload: { ...transfer.payload, resourceId: unknownResourceId },
      }).success).toBe(false);
      expect(m3CommandSchema.safeParse({
        ...commands[1],
        payload: { ...commands[1]!.payload, rewardResourceId: unknownResourceId },
      }).success).toBe(false);
      expect(m3CommandSchema.safeParse({
        ...commands[2],
        payload: {
          ...commands[2]!.payload,
          objective: { ...commands[2]!.payload.objective, resourceId: unknownResourceId },
        },
      }).success).toBe(false);
    }), { seed: 20261203, numRuns: 24, examples: [['a']] });
    const delegation = commands[7]!;
    expect(m3CommandSchema.safeParse({
      ...delegation,
      payload: { ...delegation.payload, permissions: ['account.spend:shinobi-m3:settlement-s1', 'account.spend:shinobi-m3:settlement-s1'] },
    }).success).toBe(false);
    fc.assert(fc.property(
      fc.constantFrom('account.spend:shinobi-m3:settlement-s1', 'contract.issue:shinobi-m3:settlement-s1'),
      (permission) => {
        expect(m3CommandSchema.safeParse({
          ...delegation,
          payload: { ...delegation.payload, permissions: [permission, permission] },
        }).success).toBe(false);
      },
    ), { seed: 20261202, numRuns: 32 });
    const scopedPermissions = [
      'account.spend:shinobi-m3:settlement-s1',
      'contract.issue:shinobi-m3:settlement-s1',
    ];
    fc.assert(fc.property(fc.boolean(), (reverseOrder) => {
      const permissions = reverseOrder ? [...scopedPermissions].reverse() : scopedPermissions;
      expect(m3CommandSchema.safeParse({
        ...delegation,
        payload: { ...delegation.payload, permissions },
      }).success).toBe(!reverseOrder);
    }), { seed: 20261203, numRuns: 20, examples: [[true]] });

    fc.assert(fc.property(fc.integer({ min: 1, max: 1_000_000_000 }), (quantity) => {
      const valid = m3CommandSchema.parse({ ...transfer, payload: { ...transfer.payload, quantity } });
      expect(commandFingerprint(valid)).toBe(commandFingerprint({ ...valid, expectedRevision: 10 }));
    }), { seed: 20261202, numRuns: 48 });
    const legacy = commandSchema.parse({
      commandId: 'm2-command-1', actorId: 'controller_001', expectedRevision: 4,
      kind: 'set_focus', payload: { characterId: null },
    });
    expect(commandFingerprint(legacy)).toBe(hashCanonical({ actorId: legacy.actorId, kind: legacy.kind, payload: legacy.payload }));
  });

  it('validates the version-3 event envelope and typed participants', () => {
    const event = {
      eventFormatVersion: 3,
      id: 'evt_000001',
      monthIndex: 1,
      sequence: 7,
      participants: [{ kind: 'province', id: 'shinobi-m3:province-p1' }],
      causalRefs: ['evt_000006'],
      visibility: 'objective',
      budgetClass: 'inherited_pipeline',
      commandExecutionId: 'cmd-advance-1',
      type: 'month_advanced',
      payload: { year: 1, month: 2, pulse: 0 },
    };

    expect(m3ArchiveEventSchema.safeParse(event).success).toBe(true);
    expect(m3ArchiveEventSchema.safeParse({ ...event, participants: ['shinobi-m3:province-p1'] }).success).toBe(false);
    expect(m3ArchiveEventSchema.safeParse({ ...event, budgetClass: 'unknown' }).success).toBe(false);
    expect(m3ArchiveEventSchema.safeParse({ ...event, extra: true }).success).toBe(false);
    expect(m3ArchiveEventSchema.safeParse({ ...event, commandExecutionId: null }).success).toBe(false);
    expect(worldEventSchema.safeParse(event).success).toBe(false);
  });

  it('rejects migration markers that do not identify the accepted M2 source version', () => {
    const event = {
      ...marker(1, 0),
      budgetClass: 'migration',
      commandExecutionId: null,
      type: 'world_migrated',
      payload: {
        sourceWorldId: 'world_0123456789ab',
        sourceChecksum: `sha256:${'0'.repeat(64)}`,
        sourceEngineVersion: '0.4.0',
        sourceSchemaVersion: 4,
        targetEngineVersion: '0.5.0',
        targetSchemaVersion: 5,
        officeAssignments: [],
      },
    };
    fc.assert(fc.property(
      fc.constantFrom(
        { sourceEngineVersion: '0.4.1', sourceSchemaVersion: 4 },
        { sourceEngineVersion: '0.4.0', sourceSchemaVersion: 3 },
        { sourceEngineVersion: '0.5.0', sourceSchemaVersion: 4 },
      ),
      (source) => {
        expect(m3ArchiveEventSchema.safeParse({ ...event, payload: { ...event.payload, ...source } }).success).toBe(false);
      },
    ), { seed: 20261203, numRuns: 12, examples: [[{ sourceEngineVersion: '0.4.1', sourceSchemaVersion: 4 }]] });
    expect(m3ArchiveEventSchema.safeParse(event).success).toBe(true);
  });

  it('resolves M3 participants by their entity kind', () => {
    fc.assert(fc.property(
      fc.constantFrom('character', 'province', 'settlement', 'account', 'office', 'clan', 'contract', 'delegation'),
      fc.string({ minLength: 1, maxLength: 32 }),
      fc.boolean(),
      (kind, id, isKnown) => {
        const event = m3ArchiveEventSchema.parse({ ...marker(1, 0), participants: [{ kind, id }] }) as M3WorldEvent;
        const problems = checkM3EventParticipantRefs([event], (participant) => isKnown && participant.kind === kind && participant.id === id);
        expect(problems.length).toBe(isKnown ? 0 : 1);
        if (!isKnown) expect(problems[0]).toContain(`unknown ${kind} participant ${id}`);
      },
    ), { seed: 20261202, numRuns: 64 });
  });

  it('builds participant resolution from active M3 state and pinned history', () => {
    const state = {
      characters: [{ characterId: 'character_known' }],
      politics: {
        provinceControlById: { province_state_only: null },
        clans: [{ clanId: 'clan_known' }],
        offices: [{ officeId: 'office_known' }],
        delegations: [{ delegationId: 'delegation_active' }],
      },
      economy: {
        settlements: [{ settlementId: 'settlement_known' }],
        accounts: [{ accountId: 'account_known' }],
      },
      contracts: [{ contractId: 'contract_active' }],
    } as unknown as Pick<M3WorldState, 'characters' | 'politics' | 'economy' | 'contracts'>;
    const historicalEvents = [
      m3ArchiveEventSchema.parse({
        ...marker(1, 0),
        type: 'contract_created',
        budgetClass: 'public_command',
        payload: {
          contractId: 'contract_historical',
          issuerCharacterId: 'character_known',
          issuerOfficeId: 'office_known',
          issuerAccountId: 'account_known',
          escrowAccountId: deriveStableId('account', 'escrow|contract_historical|shinobi-m3:resource-food'),
          objective: { kind: 'reach_province', targetProvinceId: 'province_known' },
          deadlineMonthIndex: 1,
          rewardResourceId: 'shinobi-m3:resource-food',
          rewardQuantity: 1,
        },
      }) as M3WorldEvent,
      m3ArchiveEventSchema.parse({
        ...marker(4, 0),
        type: 'contract_created',
        budgetClass: 'public_command',
        payload: {
          contractId: 'contract_bad_escrow',
          issuerCharacterId: 'character_known',
          issuerOfficeId: 'office_known',
          issuerAccountId: 'account_known',
          escrowAccountId: 'account_forged_escrow',
          objective: { kind: 'reach_province', targetProvinceId: 'province_known' },
          deadlineMonthIndex: 1,
          rewardResourceId: 'shinobi-m3:resource-food',
          rewardQuantity: 1,
        },
      }) as M3WorldEvent,
      m3ArchiveEventSchema.parse({
        ...marker(2, 0),
        type: 'delegation_granted',
        budgetClass: 'public_command',
        commandExecutionId: 'exec-delegation',
        payload: {
          delegationId: 'delegation_historical',
          officeId: 'office_known',
          grantorId: 'character_known',
          delegateId: 'character_known',
          permissions: ['account.spend:settlement-known'],
          expiresMonthIndex: null,
        },
      }) as M3WorldEvent,
    ];
    const contentEntities: M3EntityRef[] = [
      { kind: 'province', id: 'province_known' },
      { kind: 'province', id: 'province_content' },
    ];
    const isKnown = createM3ParticipantResolver(state, contentEntities, historicalEvents);
    const idsByKind: Record<M3EntityRef['kind'], string> = {
      character: 'character_known',
      province: 'province_content',
      settlement: 'settlement_known',
      account: 'account_known',
      office: 'office_known',
      clan: 'clan_known',
      contract: 'contract_historical',
      delegation: 'delegation_historical',
    };

    fc.assert(fc.property(
      fc.constantFrom(...Object.keys(idsByKind) as M3EntityRef['kind'][]),
      fc.boolean(),
      (kind, exists) => {
        const id = idsByKind[kind];
        const participant = { kind, id: exists ? id : `${id}_unknown` } as M3EntityRef;
        expect(isKnown(participant)).toBe(exists);
        const event = m3ArchiveEventSchema.parse({ ...marker(3, 0), participants: [participant] }) as M3WorldEvent;
        expect(checkM3EventParticipantRefs([event], isKnown)).toHaveLength(exists ? 0 : 1);
      },
    ), { seed: 20261215, numRuns: 64 });

    expect(isKnown({ kind: 'delegation', id: 'delegation_active' })).toBe(true);
    expect(isKnown({ kind: 'contract', id: 'contract_active' })).toBe(true);
    expect(isKnown({ kind: 'province', id: 'province_state_only' })).toBe(false);
    expect(isKnown({
      kind: 'account',
      id: deriveStableId('account', 'escrow|contract_historical|shinobi-m3:resource-food'),
    })).toBe(true);
    expect(isKnown({ kind: 'account', id: 'escrow_historical' })).toBe(false);
    expect(isKnown({ kind: 'account', id: 'account_forged_escrow' })).toBe(false);
    expect(isKnown({ kind: 'account', id: deriveStableId('account', 'escrow|contract_bad_escrow|shinobi-m3:resource-food') })).toBe(false);
    const wrongSource = createM3ParticipantResolver(
      state,
      [{ kind: 'account', id: 'contract_forged' }],
      historicalEvents,
    );
    expect(wrongSource({ kind: 'contract', id: 'contract_forged' })).toBe(false);
    expect(wrongSource({ kind: 'province', id: 'contract_forged' })).toBe(false);
    expect(wrongSource({ kind: 'account', id: 'contract_forged' })).toBe(false);
  });

  it('rejects duplicate, unsorted, or unrelated birth affiliation facts', () => {
    fc.assert(fc.property(fc.string({ minLength: 1, maxLength: 32 }), (parentId) => {
      const event = {
        ...birth(1, 0),
        payload: {
          ...birth(1, 0).payload,
          biologicalParentIds: [parentId, parentId],
          affiliationParentId: parentId,
        },
      };
      expect(m3ArchiveEventSchema.safeParse(event).success).toBe(false);
      expect(m3ArchiveEventSchema.safeParse({
        ...birth(1, 0),
        payload: { ...birth(1, 0).payload, biologicalParentIds: ['character_z', 'character_a'] },
      }).success).toBe(false);
      expect(m3ArchiveEventSchema.safeParse({
        ...birth(1, 0),
        payload: { ...birth(1, 0).payload, affiliationParentId: 'character_unrelated' },
      }).success).toBe(false);
    }), { seed: 20261202, numRuns: 48 });
  });

  it('accepts only the two documented scoped delegation permissions', () => {
    const base = { ...marker(1, 0), type: 'delegation_granted', budgetClass: 'public_command' };
    const payload = {
      delegationId: 'delegation_m3_test',
      officeId: 'office_m3_test',
      grantorId: 'character_m3_grantor',
      delegateId: 'character_m3_delegate',
      permissions: ['account.spend:shinobi-m3:settlement-s1'],
      expiresMonthIndex: 1,
    };
    fc.assert(fc.property(fc.constantFrom('account.spend', 'contract.issue'), fc.integer({ min: 1, max: 6 }), (permission, number) => {
      expect(m3ArchiveEventSchema.safeParse({
        ...base,
        payload: { ...payload, permissions: [`${permission}:shinobi-m3:settlement-s${number}`] },
      }).success).toBe(true);
    }), { seed: 20261202, numRuns: 24 });
    expect(m3ArchiveEventSchema.safeParse({
      ...base,
      payload: { ...payload, permissions: ['not-a-scoped-permission'] },
    }).success).toBe(false);
  });

  it('enforces the canonical UTF-8 event byte limit across generated payload sizes', () => {
    fc.assert(fc.property(fc.integer({ min: 3_700, max: 4_300 }), (versionLength) => {
      const event = {
        eventFormatVersion: 3,
        id: 'evt_000001',
        monthIndex: 0,
        sequence: 1,
        participants: [],
        causalRefs: [],
        visibility: 'objective',
        budgetClass: 'migration',
        commandExecutionId: null,
        type: 'world_migrated',
        payload: {
          sourceWorldId: 'world_000000000001',
          sourceChecksum: `sha256:${'a'.repeat(64)}`,
          sourceEngineVersion: 'x'.repeat(versionLength),
          sourceSchemaVersion: 4,
          targetEngineVersion: '0.5.0',
          targetSchemaVersion: 5,
          officeAssignments: [],
        },
      };
      const withinLimit = new TextEncoder().encode(JSON.stringify(event)).byteLength <= 4_096;
      expect(m3ArchiveEventSchema.safeParse(event).success).toBe(withinLimit);
    }), { seed: 20261202, numRuns: 100 });
  });

  it('keeps M3 header/history versions separate from the accepted M2 archive version', () => {
    expect(M3_OBJECTIVE_ARCHIVE_HEADER_FORMAT_VERSION).toBe(2);
    expect(M3_PORTABLE_HISTORY_FORMAT_VERSION).toBe(2);
    expect(OBJECTIVE_ARCHIVE_FORMAT_VERSION).toBe(1);
  });

  it('counts a validated v3 month from its retained first marker and deduplicates execution IDs', () => {
    const events = [
      marker(7, 4),
      withExecutionId(birth(8, 4), 'exec-birth'),
      withExecutionId(birth(9, 4), 'exec-birth'),
      withExecutionId(marker(10, 5), 'exec-advance'),
    ];

    expect(summarizeValidatedM3ArchiveMonth(header(7, 10), events, 4, emptyParticipantContext)).toEqual({
      complete: true,
      eventCount: 3,
      birthCount: 2,
      commandExecutionIds: ['exec-advance-4', 'exec-birth'],
    });
  });

  it('rejects generated archive participants that do not resolve to the state, content, or archive', () => {
    expect(summarizeValidatedM3ArchiveMonth(header(1, 1), [{
      ...marker(1, 1),
      participants: [{ kind: 'character', id: 'character_unknown' }],
    }], 1, emptyParticipantContext).complete).toBe(false);

    fc.assert(fc.property(
      fc.constantFrom('character', 'province', 'settlement', 'account', 'office', 'clan', 'contract', 'delegation'),
      fc.nat({ max: 1_000_000 }),
      (kind, suffix) => {
        const event = {
          ...marker(1, 1),
          participants: [{ kind, id: `unknown_${suffix}` }],
        };
        const result = summarizeValidatedM3ArchiveMonth(header(1, 1), [event], 1, emptyParticipantContext);
        expect(result.complete).toBe(false);
      },
    ), { seed: 20261202, numRuns: 64 });
  });

  it('accepts participants resolved from pinned province content and complete contract history', () => {
    const contractId = 'contract_archived';
    const rewardResourceId = 'shinobi-m3:resource-food';
    const escrowAccountId = deriveStableId('account', `escrow|${contractId}|${rewardResourceId}`);
    const contractEvent = m3ArchiveEventSchema.parse({
      ...marker(2, 1),
      type: 'contract_created',
      budgetClass: 'public_command',
      commandExecutionId: 'exec-create-contract',
      participants: [
        { kind: 'character', id: 'character_issuer' },
        { kind: 'province', id: 'province_p8' },
        { kind: 'contract', id: contractId },
        { kind: 'account', id: escrowAccountId },
      ],
      payload: {
        contractId,
        issuerCharacterId: 'character_issuer',
        issuerOfficeId: 'office_s1',
        issuerAccountId: 'account_s1_currency',
        escrowAccountId,
        objective: { kind: 'reach_province', targetProvinceId: 'province_p8' },
        deadlineMonthIndex: 2,
        rewardResourceId,
        rewardQuantity: 12,
      },
    }) as unknown as M3ArchiveMonthEvent;
    const delegationEvent = m3ArchiveEventSchema.parse({
      ...marker(3, 1),
      type: 'delegation_granted',
      budgetClass: 'public_command',
      commandExecutionId: 'exec-delegation',
      participants: [{ kind: 'delegation', id: 'delegation_archived' }],
      payload: {
        delegationId: 'delegation_archived',
        officeId: 'office_s1',
        grantorId: 'character_issuer',
        delegateId: 'character_delegate',
        permissions: ['account.spend:shinobi-m3:settlement-s1'],
        expiresMonthIndex: 2,
      },
    }) as unknown as M3ArchiveMonthEvent;
    const state = {
      characters: [{ characterId: 'character_issuer' }],
      politics: { clans: [], offices: [], delegations: [] },
      economy: { settlements: [], accounts: [] },
      contracts: [],
    } as unknown as M3ArchiveParticipantContext['state'];

    expect(summarizeValidatedM3ArchiveMonth(
      header(1, 3),
      [marker(1, 1), contractEvent, delegationEvent],
      1,
      { state, contentEntities: [{ kind: 'province', id: 'province_p8' }] },
    ).complete).toBe(true);
  });

  it('does not count a contract created after the month entry marker as active for that month', () => {
    const contractId = 'contract_created_after_advance';
    const escrowAccountId = deriveStableId('account', `escrow|${contractId}|shinobi-m3:resource-food`);
    const state = {
      characters: [{ characterId: 'character_issuer' }, { characterId: 'character_recipient' }],
      politics: { clans: [], offices: [{ officeId: 'office_s1' }], delegations: [] },
      economy: {
        settlements: Array.from({ length: 6 }, (_, index) => ({ settlementId: `settlement_s${index + 1}` })),
        accounts: [{ accountId: 'account_s1_currency' }, { accountId: escrowAccountId }],
      },
      contracts: [],
    } as unknown as M3ArchiveParticipantContext['state'];
    const context = { state, contentEntities: [{ kind: 'province', id: 'province_p8' } satisfies M3EntityRef] };
    const accepted = m3ArchiveEventSchema.parse({
      ...marker(8, 1),
      type: 'contract_accepted',
      budgetClass: 'contract_monthly',
      participants: [
        { kind: 'character', id: 'character_recipient' },
        { kind: 'contract', id: contractId },
        { kind: 'account', id: 'account_s1_currency' },
      ],
      payload: { contractId, recipientCharacterId: 'character_recipient', rewardAccountId: 'account_s1_currency' },
    }) as unknown as M3ArchiveMonthEvent;
    const created = m3ArchiveEventSchema.parse({
      ...marker(9, 1),
      type: 'contract_created',
      budgetClass: 'public_command',
      commandExecutionId: 'exec-create-contract',
      participants: [
        { kind: 'character', id: 'character_issuer' },
        { kind: 'office', id: 'office_s1' },
        { kind: 'contract', id: contractId },
        { kind: 'account', id: escrowAccountId },
        { kind: 'province', id: 'province_p8' },
      ],
      payload: {
        contractId,
        issuerCharacterId: 'character_issuer',
        issuerOfficeId: 'office_s1',
        issuerAccountId: 'account_s1_currency',
        escrowAccountId,
        objective: { kind: 'reach_province', targetProvinceId: 'province_p8' },
        deadlineMonthIndex: 12,
        rewardResourceId: 'shinobi-m3:resource-food',
        rewardQuantity: 1,
      },
    }) as unknown as M3ArchiveMonthEvent;
    const events = [
      marker(1, 1),
      ...Array.from({ length: 6 }, (_, index) => settlementSummary(index + 2, 1, `settlement_s${index + 1}`)),
      accepted,
      created,
    ];
    const activeAtEntryEvents = [
      { ...created, id: 'evt_000001', monthIndex: 0, sequence: 1 },
      marker(2, 1),
      ...Array.from({ length: 6 }, (_, index) => settlementSummary(index + 3, 1, `settlement_s${index + 1}`)),
      { ...accepted, id: 'evt_000009', sequence: 9 },
    ];

    expect(summarizeValidatedM3ArchiveMonth(header(1, 9), events, 1, context).complete).toBe(true);
    expect(checkM3ArchiveMonthBudget(header(1, 9), events, 1, context)).toEqual({
      ok: false,
      code: 'MONTH_EVENT_BUDGET_EXCEEDED',
    });
    expect(checkM3ArchiveMonthBudget(header(1, 9), activeAtEntryEvents, 1, context)).toEqual({ ok: true });
  });

  it('rejects generated contract facts created after the month-entry marker', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 12 }), (paddingCount) => {
      const contractId = 'contract_created_after_advance';
      const escrowAccountId = deriveStableId('account', `escrow|${contractId}|shinobi-m3:resource-food`);
      const state = {
        characters: [{ characterId: 'character_issuer' }, { characterId: 'character_recipient' }],
        politics: { clans: [], offices: [{ officeId: 'office_s1' }], delegations: [] },
        economy: {
          settlements: Array.from({ length: 6 }, (_, index) => ({ settlementId: `settlement_s${index + 1}` })),
          accounts: [{ accountId: 'account_s1_currency' }, { accountId: escrowAccountId }],
        },
        contracts: [],
      } as unknown as M3ArchiveParticipantContext['state'];
      const context = { state, contentEntities: [{ kind: 'province', id: 'province_p8' } satisfies M3EntityRef] };
      const createdSequence = 8 + paddingCount;
      const created = m3ArchiveEventSchema.parse({
        ...marker(createdSequence, 1),
        type: 'contract_created',
        budgetClass: 'public_command',
        commandExecutionId: 'exec-create-contract',
        participants: [
          { kind: 'character', id: 'character_issuer' },
          { kind: 'office', id: 'office_s1' },
          { kind: 'contract', id: contractId },
          { kind: 'account', id: escrowAccountId },
          { kind: 'province', id: 'province_p8' },
        ],
        payload: {
          contractId,
          issuerCharacterId: 'character_issuer',
          issuerOfficeId: 'office_s1',
          issuerAccountId: 'account_s1_currency',
          escrowAccountId,
          objective: { kind: 'reach_province', targetProvinceId: 'province_p8' },
          deadlineMonthIndex: 12,
          rewardResourceId: 'shinobi-m3:resource-food',
          rewardQuantity: 1,
        },
      }) as unknown as M3ArchiveMonthEvent;
      const acceptedSequence = createdSequence + 1;
      const accepted = m3ArchiveEventSchema.parse({
        ...marker(acceptedSequence, 1),
        type: 'contract_accepted',
        budgetClass: 'contract_monthly',
        participants: [
          { kind: 'character', id: 'character_recipient' },
          { kind: 'contract', id: contractId },
          { kind: 'account', id: 'account_s1_currency' },
        ],
        payload: { contractId, recipientCharacterId: 'character_recipient', rewardAccountId: 'account_s1_currency' },
      }) as unknown as M3ArchiveMonthEvent;
      const events = [
        marker(1, 1),
        ...Array.from({ length: 6 }, (_, index) => settlementSummary(index + 2, 1, `settlement_s${index + 1}`)),
        ...Array.from({ length: paddingCount }, (_, index) => focusCommand(index + 8, 1, `exec-padding-${index}`)),
        created,
        accepted,
      ];

      expect(checkM3ArchiveMonthBudget(header(1, events.length), events, 1, context)).toEqual({
        ok: false,
        code: 'MONTH_EVENT_BUDGET_EXCEEDED',
      });
    }), { seed: 20261203, numRuns: 32, examples: [[0]] });
  });

  it('rejects a later monthly contract event when prior history has an unsettled terminal fact', () => {
    fc.assert(fc.property(
      fc.constantFrom('completed', 'failed', 'cancelled'),
      fc.nat({ max: 1_000 }),
      (outcome, suffix) => {
      const contractId = `contract_unsettled_terminal_${suffix}`;
      const escrowAccountId = deriveStableId('account', `escrow|${contractId}|shinobi-m3:resource-food`);
      const context = {
        ...budgetParticipantContext,
        state: {
          ...budgetParticipantContext.state,
          characters: [{ characterId: 'character_issuer' }, { characterId: 'character_recipient' }],
          politics: { clans: [], offices: [{ officeId: 'office_s1' }], delegations: [] },
          economy: {
            ...budgetParticipantContext.state.economy,
            accounts: [
              { accountId: 'account_s1_currency' },
              { accountId: 'account_s1_reward' },
              { accountId: escrowAccountId },
            ],
          },
        },
        contentEntities: [{ kind: 'province', id: 'province_p8' } satisfies M3EntityRef],
      } as unknown as M3ArchiveParticipantContext;
      const created = m3ArchiveEventSchema.parse({
        ...marker(1, 0),
        type: 'contract_created',
        budgetClass: 'public_command',
        commandExecutionId: 'exec-create-contract',
        participants: [
          { kind: 'character', id: 'character_issuer' },
          { kind: 'office', id: 'office_s1' },
          { kind: 'contract', id: contractId },
          { kind: 'account', id: escrowAccountId },
          { kind: 'province', id: 'province_p8' },
        ],
        payload: {
          contractId,
          issuerCharacterId: 'character_issuer',
          issuerOfficeId: 'office_s1',
          issuerAccountId: 'account_s1_currency',
          escrowAccountId,
          objective: { kind: 'reach_province', targetProvinceId: 'province_p8' },
          deadlineMonthIndex: 12,
          rewardResourceId: 'shinobi-m3:resource-food',
          rewardQuantity: 1,
        },
      }) as M3ArchiveMonthEvent;
      const terminalPayload = outcome === 'completed'
        ? {
            contractId,
            outcome,
            settledAmount: 1,
            settledResourceId: 'shinobi-m3:resource-food',
            issuerAccountId: 'account_s1_currency',
            recipientCharacterId: 'character_recipient',
            recipientAccountId: 'account_s1_reward',
          }
        : outcome === 'failed'
          ? {
              contractId,
              outcome,
              reason: 'deadline',
              settledAmount: 1,
              settledResourceId: 'shinobi-m3:resource-food',
              issuerAccountId: 'account_s1_currency',
              recipientCharacterId: null,
              recipientAccountId: null,
            }
          : {
              contractId,
              outcome,
              reason: 'issuer_request',
              cancelledByCharacterId: 'character_issuer',
              settledAmount: 1,
              settledResourceId: 'shinobi-m3:resource-food',
              issuerAccountId: 'account_s1_currency',
              recipientCharacterId: null,
              recipientAccountId: null,
            };
      const terminal = m3ArchiveEventSchema.parse({
        ...marker(9, 1),
        type: `contract_${outcome}`,
        budgetClass: outcome === 'cancelled' ? 'public_command' : 'contract_monthly',
        commandExecutionId: outcome === 'cancelled' ? 'exec-cancel-contract' : 'exec-advance-1',
        participants: [{ kind: 'contract', id: contractId }],
        payload: terminalPayload,
      }) as M3ArchiveMonthEvent;
      const laterContractEvent = m3ArchiveEventSchema.parse({
        ...marker(17, 2),
        type: 'contract_accepted',
        budgetClass: 'contract_monthly',
        participants: [
          { kind: 'character', id: 'character_recipient' },
          { kind: 'contract', id: contractId },
          { kind: 'account', id: 'account_s1_reward' },
        ],
        payload: {
          contractId,
          recipientCharacterId: 'character_recipient',
          rewardAccountId: 'account_s1_reward',
        },
      }) as M3ArchiveMonthEvent;
      const events = [
        created,
        marker(2, 1),
        ...Array.from({ length: 6 }, (_, index) => settlementSummary(index + 3, 1, `settlement_s${index + 1}`)),
        terminal,
        marker(10, 2),
        ...Array.from({ length: 6 }, (_, index) => settlementSummary(index + 11, 2, `settlement_s${index + 1}`)),
        laterContractEvent,
      ];

      expect(checkM3ArchiveMonthBudget(
        header(1, events.length), events, 2, context,
      )).toEqual({ ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' });

      const terminalAtArchiveHead = { ...terminal, id: 'evt_00000g', monthIndex: 2, sequence: 16 };
      const latestMonthEvents = [
        ...events.slice(0, 8),
        marker(9, 2),
        ...Array.from({ length: 6 }, (_, index) => settlementSummary(index + 10, 2, `settlement_s${index + 1}`)),
        terminalAtArchiveHead,
      ];
      expect(checkM3ArchiveMonthBudget(
        header(1, latestMonthEvents.length), latestMonthEvents, 2, context,
      )).toEqual({ ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' });

      const settlement = (settledOutcome: typeof outcome) => m3ArchiveEventSchema.parse({
        ...marker(10, 1),
        type: 'contract_settled',
        budgetClass: 'contract_monthly',
        participants: [
          { kind: 'contract', id: contractId },
          { kind: 'account', id: escrowAccountId },
          { kind: 'account', id: 'account_s1_currency' },
        ],
        payload: {
          contractId,
          outcome: settledOutcome,
          amount: 1,
          resourceId: 'shinobi-m3:resource-food',
          sourceAccountId: escrowAccountId,
          destinationAccountId: 'account_s1_currency',
        },
      }) as M3ArchiveMonthEvent;
      const historyWithPriorEvents = (priorEvents: readonly M3ArchiveMonthEvent[]) => [
        ...events.slice(0, 9),
        ...priorEvents,
        ...events.slice(9).map((event) => {
          const sequence = event.sequence + priorEvents.length;
          return { ...event, id: `evt_${sequence.toString(36).padStart(6, '0')}`, sequence };
        }),
      ];
      expect(checkM3ArchiveMonthBudget(
        header(1, events.length + 1), historyWithPriorEvents([settlement(outcome)]), 2, context,
      )).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
      const mismatchedOutcome = outcome === 'completed' ? 'failed' : 'completed';
      expect(checkM3ArchiveMonthBudget(
        header(1, events.length + 1), historyWithPriorEvents([settlement(mismatchedOutcome)]), 2, context,
      )).toEqual({ ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' });
      const duplicateTerminal = { ...terminal, id: 'evt_00000a', sequence: 10 };
      expect(checkM3ArchiveMonthBudget(
        header(1, events.length + 1), historyWithPriorEvents([duplicateTerminal]), 2, context,
      )).toEqual({ ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' });
      const firstSettlement = settlement(outcome);
      const duplicateSettlement = { ...firstSettlement, id: 'evt_00000b', sequence: 11 };
      expect(checkM3ArchiveMonthBudget(
        header(1, events.length + 2), historyWithPriorEvents([firstSettlement, duplicateSettlement]), 2, context,
      )).toEqual({ ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' });
    }), { seed: 20261203, numRuns: 24, examples: [['completed', 0], ['failed', 0], ['cancelled', 0]] });
  });

  it('rejects an unsettled terminal contract in month zero', () => {
    const contractId = 'contract_month_zero_terminal';
    const created = m3ArchiveEventSchema.parse({
      ...marker(1, 0),
      type: 'contract_created',
      budgetClass: 'public_command',
      commandExecutionId: 'exec-create-month-zero',
      payload: {
        contractId,
        issuerCharacterId: 'character_issuer',
        issuerOfficeId: 'office_s1',
        issuerAccountId: 'account_s1_currency',
        escrowAccountId: 'account_escrow_month_zero',
        objective: { kind: 'reach_province', targetProvinceId: 'province_p8' },
        deadlineMonthIndex: 12,
        rewardResourceId: 'shinobi-m3:resource-food',
        rewardQuantity: 1,
      },
    }) as M3ArchiveMonthEvent;
    const completed = m3ArchiveEventSchema.parse({
      ...marker(2, 0),
      type: 'contract_completed',
      budgetClass: 'public_command',
      commandExecutionId: 'exec-complete-month-zero',
      payload: {
        contractId,
        outcome: 'completed',
        settledAmount: 1,
        settledResourceId: 'shinobi-m3:resource-food',
        issuerAccountId: 'account_s1_currency',
        recipientCharacterId: 'character_recipient',
        recipientAccountId: 'account_s1_reward',
      },
    }) as M3ArchiveMonthEvent;

    expect(checkM3ArchiveMonthBudget(
      header(1, 2), [created, completed], 0, emptyParticipantContext,
    )).toEqual({ ok: false, code: 'BUDGET_HISTORY_INCOMPLETE' });
  });

  it('preserves string participants on copied M2 events in a migrated archive', () => {
    const copiedM2Event = {
      eventFormatVersion: 2,
      id: 'evt_000002',
      monthIndex: 1,
      sequence: 2,
      participants: ['character_legacy_teacher', 'character_legacy_learner'],
      causalRefs: [],
      visibility: 'objective',
      type: 'education_started',
      payload: {
        activityId: 'activity_legacy',
        teacherId: 'character_legacy_teacher',
        learnerId: 'character_legacy_learner',
        skillId: 'skill_legacy',
        durationMonths: 12,
      },
    } satisfies M3ArchiveMonthEvent;

    expect(summarizeValidatedM3ArchiveMonth(
      header(1, 2),
      [marker(1, 1), copiedM2Event],
      1,
      emptyParticipantContext,
    ).complete).toBe(true);
  });

  it('treats a month as incomplete when its first marker falls just before the archive floor', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 119_987 }),
      fc.integer({ min: 1, max: 4 }),
      (monthIndex, laterEvents) => {
        const markerSequence = 10;
        const events = Array.from({ length: laterEvents }, (_, index) => birth(markerSequence + index + 1, monthIndex));

        expect(summarizeValidatedM3ArchiveMonth(
          header(markerSequence + 1, markerSequence + laterEvents),
          events,
          monthIndex,
          emptyParticipantContext,
        )).toEqual({ complete: false, eventCount: 0, birthCount: 0, commandExecutionIds: [] });
      },
    ), { seed: 20261202, numRuns: 50 });
  });

  it('accepts the marker exactly at the floor and rejects gaps or inconsistent archive bounds', () => {
    const monthEvents = [marker(10, 3), birth(11, 3)];
    expect(summarizeValidatedM3ArchiveMonth(header(10, 11), monthEvents, 3, emptyParticipantContext)).toEqual({
      complete: true,
      eventCount: 2,
      birthCount: 1,
      commandExecutionIds: ['exec-advance-3', 'exec-birth'],
    });
    expect(summarizeValidatedM3ArchiveMonth(header(10, 12), monthEvents, 3, emptyParticipantContext).complete).toBe(false);
    expect(summarizeValidatedM3ArchiveMonth(header(1, 11), [monthEvents[0]!, monthEvents[1]!], 3, emptyParticipantContext).complete).toBe(false);
    expect(summarizeValidatedM3ArchiveMonth(
      header(10, 12),
      [marker(10, 3), birth(12, 3), birth(12, 3)],
      3,
      emptyParticipantContext,
    ).complete).toBe(false);
    expect(summarizeValidatedM3ArchiveMonth({ ...header(10, 11), contractFactsStartSequence: 9 }, monthEvents, 3, emptyParticipantContext).complete).toBe(false);
    expect(summarizeValidatedM3ArchiveMonth(
      { ...header(10, 11), formatVersion: 1 } as unknown as M3ObjectiveArchiveHeaderV2,
      monthEvents,
      3,
      emptyParticipantContext,
    ).complete).toBe(false);
    expect(summarizeValidatedM3ArchiveMonth(header(10, 11), [birth(10, 3), marker(11, 3)], 3, emptyParticipantContext).complete).toBe(false);
    expect(summarizeValidatedM3ArchiveMonth(header(10, 11), [marker(10, 3), marker(11, 3)], 3, emptyParticipantContext).complete).toBe(false);
  });

  it('counts month zero only when the archive starts at sequence one', () => {
    expect(summarizeValidatedM3ArchiveMonth(header(1, 2), [birth(1, 0), birth(2, 0)], 0, emptyParticipantContext)).toEqual({
      complete: true,
      eventCount: 2,
      birthCount: 2,
      commandExecutionIds: ['exec-birth'],
    });
    expect(summarizeValidatedM3ArchiveMonth(header(2, 2), [birth(2, 0)], 0, emptyParticipantContext)).toEqual({
      complete: false,
      eventCount: 0,
      birthCount: 0,
      commandExecutionIds: [],
    });
    expect(summarizeValidatedM3ArchiveMonth(header(1, 2), [marker(1, 0), marker(2, 0)], 0, emptyParticipantContext).complete).toBe(false);
  });

  it('checks generated archive-backed command execution limits at the month seam', () => {
    fc.assert(fc.property(fc.integer({ min: 0, max: 64 }), (commandCount) => {
      const events = [
        marker(1, 1),
        ...Array.from({ length: 6 }, (_, index) => settlementSummary(index + 2, 1, `settlement_s${index + 1}`)),
        ...Array.from({ length: commandCount }, (_, index) =>
          focusCommand(index + 8, 1, `exec-focus-${index}`)),
      ];
      const result = checkM3ArchiveMonthBudget(
        header(1, events.length),
        events,
        1,
        budgetParticipantContext,
      );
      expect(result).toEqual(commandCount <= 63
        ? { ok: true }
        : { ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });
    }), { seed: 20261202, numRuns: 65 });

    const oneOver = [
      marker(1, 1),
      ...Array.from({ length: 6 }, (_, index) => settlementSummary(index + 2, 1, `settlement_s${index + 1}`)),
      ...Array.from({ length: 64 }, (_, index) => focusCommand(index + 8, 1, `exec-focus-${index}`)),
    ];
    expect(checkM3ArchiveMonthBudget(
      header(1, oneOver.length), oneOver, 1, budgetParticipantContext,
    )).toEqual({ ok: false, code: 'PUBLIC_COMMAND_BUDGET_EXCEEDED' });
  });

  it('rejects generated contract events whose payload and typed participant disagree', () => {
    fc.assert(fc.property(fc.nat({ max: 1_000_000 }), (suffix) => {
      const participantContractId = `contract_participant_${suffix}`;
      const payloadContractId = `contract_payload_${suffix}`;
      const state = {
        ...budgetParticipantContext.state,
        contracts: [{ contractId: participantContractId }],
      } as unknown as M3ArchiveParticipantContext['state'];
      const context = { ...budgetParticipantContext, state };
      const events = [
        marker(1, 1),
        ...Array.from({ length: 6 }, (_, index) => settlementSummary(index + 2, 1, `settlement_s${index + 1}`)),
        m3ArchiveEventSchema.parse({
          eventFormatVersion: 3,
          id: 'evt_000008',
          monthIndex: 1,
          sequence: 8,
          participants: [{ kind: 'contract', id: participantContractId }],
          causalRefs: [],
          visibility: 'objective',
          budgetClass: 'contract_monthly',
          commandExecutionId: 'exec-advance-1',
          type: 'contract_accepted',
          payload: {
            contractId: payloadContractId,
            recipientCharacterId: 'character_recipient',
            rewardAccountId: 'account_destination',
          },
        }) as unknown as M3ArchiveMonthEvent,
      ];

      expect(checkM3ArchiveMonthBudget(
        header(1, events.length), events, 1, context,
      )).toEqual({ ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    }), { seed: 20261202, numRuns: 64, examples: [[0]] });
  });

  it('counts copied v2 events in the migration-month budget', () => {
    fc.assert(fc.property(fc.integer({ min: 1, max: 98 }), (legacyCount) => {
      const events: M3ArchiveMonthEvent[] = [{
        eventFormatVersion: 1,
        id: 'evt_000001',
        monthIndex: 1,
        sequence: 1,
        participants: [],
        causalRefs: [],
        visibility: 'objective',
        type: 'month_advanced',
        payload: { year: 1, month: 2, pulse: 0 },
      }];
      for (let index = 1; index < legacyCount; index += 1) {
        events.push({
          eventFormatVersion: 2,
          id: `evt_${(index + 1).toString(36).padStart(6, '0')}`,
          monthIndex: 1,
          sequence: index + 1,
          participants: ['character_legacy_teacher', 'character_legacy_learner'],
          causalRefs: [],
          visibility: 'objective',
          type: 'education_started',
          payload: {
            activityId: `activity_legacy_${index}`,
            teacherId: 'character_legacy_teacher',
            learnerId: 'character_legacy_learner',
            skillId: 'skill_legacy',
            durationMonths: 12,
          },
        });
      }
      events.push(m3ArchiveEventSchema.parse({
        eventFormatVersion: 3,
        id: `evt_${(legacyCount + 1).toString(36).padStart(6, '0')}`,
        monthIndex: 1,
        sequence: legacyCount + 1,
        participants: [],
        causalRefs: [],
        visibility: 'objective',
        budgetClass: 'migration',
        commandExecutionId: null,
        type: 'world_migrated',
        payload: {
          sourceWorldId: 'world_012345abcdef',
          sourceChecksum: `sha256:${'a'.repeat(64)}`,
          sourceEngineVersion: '0.4.0',
          sourceSchemaVersion: 4,
          targetEngineVersion: '0.5.0',
          targetSchemaVersion: 5,
          officeAssignments: [],
        },
      }) as M3ArchiveMonthEvent);

      expect(checkM3ArchiveMonthBudget(
        { ...header(1, legacyCount + 1), contractFactsStartSequence: legacyCount + 1 },
        events,
        1,
        emptyParticipantContext,
      )).toEqual(legacyCount <= 97
        ? { ok: true }
        : { ok: false, code: 'MONTH_EVENT_BUDGET_EXCEEDED' });
    }), { seed: 20261202, numRuns: 98, examples: [[97], [98]] });
  });
});
