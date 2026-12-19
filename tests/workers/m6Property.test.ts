import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { createM6ContentRegistry } from '../../src/simulation/core/m6Content';
import { createM6WorldStateSchema } from '../../src/simulation/core/m6State';
import { M5_OFFICE_PROVINCE_BY_ID } from '../../src/simulation/core/m5State';
import type { M6WorldState } from '../../src/simulation/core/m6Types';
import { createM6World } from '../../src/simulation/core/m6WorldCreation';
import { deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { hashCanonical } from '../../src/simulation/core/hash';
import { openM6SaveStore } from '../../src/persistence/m6Store';
import { M6EngineService } from '../../src/workers/m6EngineService';
import type { M6AdvanceProgress } from '../../src/workers/m6Protocol';

const REGISTRY = createM6ContentRegistry();
const SCHEMA = createM6WorldStateSchema(M5_OFFICE_PROVINCE_BY_ID);
const S1 = 'shinobi-m3:settlement-s1';
const S2 = 'shinobi-m3:settlement-s2';
const FOOD = 'shinobi-m3:resource-food';
const NATION_2 = formatSequenceId('nation', 2);
const RIVER_CROSSING = 'shinobi-m1:location-river-crossing';
const BLUEPRINT_GRANARY = 'shinobi-m6:blueprint-granary';

type CommandKind =
  | 'found_institution'
  | 'start_research'
  | 'found_village'
  | 'declare_war'
  | 'propose_peace'
  | 'transfer_resources'
  | 'set_sandbox_settings'
  | 'advance'
  | 'bogus_kind';

const NEW_KINDS: readonly CommandKind[] = [
  'found_institution', 'start_research', 'found_village', 'declare_war', 'propose_peace',
];
const VALID_KINDS: readonly CommandKind[] = [
  ...NEW_KINDS, 'transfer_resources', 'set_sandbox_settings', 'advance',
];
const ACTOR_KINDS: readonly CommandKind[] = [...NEW_KINDS, 'transfer_resources', 'set_sandbox_settings'];
const ALL_KINDS: readonly CommandKind[] = [...VALID_KINDS, 'bogus_kind'];

function serviceOn(factory: IDBFactory, dbName: string): M6EngineService {
  return new M6EngineService({
    store: openM6SaveStore({ indexedDB: factory, dbName, now: () => 1_000 }),
    registry: REGISTRY,
  });
}

function assertValid(state: M6WorldState): void {
  const parsed = SCHEMA.safeParse(state);
  if (!parsed.success) {
    throw new Error(parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`).join('; '));
  }
}

function otherLivingId(state: M6WorldState): string {
  const controlled = String(state.politics.controlledCharacterId);
  const found = state.characters.find((candidate) =>
    candidate.status === 'living' && String(candidate.characterId) !== controlled);
  if (!found) throw new Error('no other living character');
  return String(found.characterId);
}

function accountIdOf(settlementId: string, resourceId: string): string {
  return deriveStableId('account', `${settlementId}|${resourceId}`);
}

function buildCommand(params: {
  readonly kind: CommandKind;
  readonly commandId: string;
  readonly actorId: string;
  readonly actingCharacterId: string;
  readonly expectedRevision: number;
  readonly otherId: string;
  readonly payloadMode: 'valid' | 'malformed' | 'extra' | 'forbidden';
}): Record<string, unknown> {
  const { kind, actorId, actingCharacterId, expectedRevision, otherId, payloadMode } = params;
  const validPayload = (): Record<string, unknown> => {
    switch (kind) {
      case 'found_institution':
        return { actingCharacterId, settlementId: S1, blueprintId: BLUEPRINT_GRANARY };
      case 'start_research':
        return { actingCharacterId, institutionId: formatSequenceId('institution', 1), knowledgeId: 'shinobi-m6:knowledge-05' };
      case 'found_village':
        return {
          actingCharacterId,
          parentSettlementId: S1,
          provinceId: RIVER_CROSSING,
          // The schema forbids the acting character from also governing the village.
          governorCharacterId: actingCharacterId === otherId ? 'character_999998' : otherId,
        };
      case 'declare_war':
        return { actingCharacterId, targetNationId: NATION_2 };
      case 'propose_peace':
        return { actingCharacterId, warId: formatSequenceId('war', 1) };
      case 'transfer_resources':
        return {
          actingCharacterId,
          sourceAccountId: accountIdOf(S1, FOOD),
          destinationAccountId: accountIdOf(S2, FOOD),
          resourceId: FOOD,
          quantity: 1,
        };
      case 'set_sandbox_settings':
        return { actingCharacterId, lifespanScaleBp: 2_500 };
      case 'advance':
        return { months: 1, interruptionPolicy: 'none' };
      case 'bogus_kind':
        return { actingCharacterId };
    }
  };
  const base = validPayload();
  const payload = payloadMode === 'valid'
    ? base
    : payloadMode === 'malformed'
      ? { unexpected: true }
      : payloadMode === 'extra'
        ? { ...base, unexpected: true }
        : { ...base, settlementId: S2 };
  return {
    commandId: params.commandId,
    actorId,
    expectedRevision,
    kind,
    payload,
  };
}

async function createServiceWorld(
  service: M6EngineService,
  seed: string,
): Promise<{ readonly worldId: string; readonly state: M6WorldState }> {
  const created = await service.create(seed);
  return { worldId: created.worldId, state: created };
}

describe('M6 worker protocol and service properties (fast-check)', () => {
  it('[M6-PROP-01] generated command sequences that include stale revision, unauthorized actor, malformed payload and idempotent replay preserve revision monotonicity and never mutate state on rejection', { timeout: 180_000 }, async () => {
    const coverage = {
      applied: 0,
      rejected: 0,
      duplicate: 0,
      staleRevision: 0,
      unauthorizedActor: 0,
      invalidCommand: 0,
      domainCodes: new Set<string>(),
    };
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 10 }).map((value) => value.replace(/[^a-zA-Z0-9]/g, '') || 'seed'),
        fc.constantFrom(-3, -2, -1, 1, 2, 3),
        fc.constantFrom('other_actor', 'acting_mismatch', 'stranger'),
        fc.constantFrom(...NEW_KINDS),
        fc.constantFrom(...NEW_KINDS),
        fc.record({
          kind: fc.constantFrom(...ALL_KINDS),
          commandIdSlot: fc.integer({ min: 0, max: 2 }),
          revisionMode: fc.constantFrom('current', 'stale'),
          actorMode: fc.constantFrom('controlled', 'other', 'stranger'),
          payloadMode: fc.constantFrom('valid', 'malformed', 'extra', 'forbidden'),
        }),
        async (seedTag, staleOffset, unauthorizedMode, staleKind, invalidKind, arbitrary) => {
          const factory = new IDBFactory();
          const service = serviceOn(factory, `m6-prop-sequence-${seedTag}`);
          const { worldId } = await createServiceWorld(service, `m6-prop-seq-${seedTag}`);

          let previous = await service.load(worldId);
          const assertTransition = async (
            result: Awaited<ReturnType<M6EngineService['execute']>>,
            expectedExactHash: boolean,
          ): Promise<M6WorldState> => {
            const next = await service.load(worldId);
            assertValid(next);
            expect(next.revision).toBeGreaterThanOrEqual(previous.revision);
            if (result.status === 'rejected' || result.status === 'duplicate') {
              if (expectedExactHash) expect(hashCanonical(next)).toBe(hashCanonical(previous));
              expect(next.revision).toBe(previous.revision);
            } else {
              expect(result.status).toBe('applied');
              expect(next.revision).toBeGreaterThan(previous.revision);
            }
            previous = next;
            return next;
          };

          // Step 1: a guaranteed applied command establishes a nonzero revision.
          const setupActor = String(previous.politics.controlledCharacterId);
          const setupResult = await service.execute({
            commandId: 'cmd-prop-setup',
            actorId: setupActor,
            expectedRevision: 0,
            kind: 'set_sandbox_settings',
            payload: { actingCharacterId: setupActor, lifespanScaleBp: 2_500 },
          });
          expect(setupResult.status).toBe('applied');
          coverage.applied += 1;
          await assertTransition(setupResult, false);

          // Step 2: stale revision with a schema-valid fresh command must be rejected with zero side effects.
          const staleActor = String(previous.politics.controlledCharacterId);
          const staleExpected = staleOffset < 0
            ? Math.max(0, previous.revision + staleOffset)
            : previous.revision + staleOffset;
          expect(staleExpected).not.toBe(previous.revision);
          const staleResult = await service.execute(buildCommand({
            kind: staleKind,
            commandId: 'cmd-prop-stale',
            actorId: staleActor,
            actingCharacterId: staleActor,
            expectedRevision: staleExpected,
            otherId: otherLivingId(previous),
            payloadMode: 'valid',
          }));
          expect(staleResult).toMatchObject({ status: 'rejected', code: 'STALE_REVISION' });
          coverage.rejected += 1;
          coverage.staleRevision += 1;
          await assertTransition(staleResult, true);

          // Step 3: unauthorized actor must be rejected with zero side effects.
          const controlled = String(previous.politics.controlledCharacterId);
          const other = otherLivingId(previous);
          const unauthorizedActor = unauthorizedMode === 'stranger' ? 'character_999999' : other;
          const unauthorizedActing = unauthorizedMode === 'acting_mismatch' ? other : unauthorizedActor;
          const unauthorizedResult = await service.execute(buildCommand({
            kind: 'found_institution',
            commandId: 'cmd-prop-unauthorized',
            actorId: unauthorizedMode === 'acting_mismatch' ? controlled : unauthorizedActor,
            actingCharacterId: unauthorizedActing,
            expectedRevision: previous.revision,
            otherId: other,
            payloadMode: 'valid',
          }));
          expect(unauthorizedResult).toMatchObject({ status: 'rejected', code: 'UNAUTHORIZED_ACTOR' });
          coverage.rejected += 1;
          coverage.unauthorizedActor += 1;
          await assertTransition(unauthorizedResult, true);

          // Step 4: malformed payload must be rejected atomically as INVALID_COMMAND.
          const invalidResult = await service.execute(buildCommand({
            kind: invalidKind,
            commandId: 'cmd-prop-invalid',
            actorId: controlled,
            actingCharacterId: controlled,
            expectedRevision: previous.revision,
            otherId: other,
            payloadMode: 'malformed',
          }));
          expect(invalidResult).toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND' });
          coverage.rejected += 1;
          coverage.invalidCommand += 1;
          await assertTransition(invalidResult, true);

          // Step 5: replaying the setup command id+payload is idempotent.
          const duplicateResult = await service.execute({
            commandId: 'cmd-prop-setup',
            actorId: setupActor,
            expectedRevision: 0,
            kind: 'set_sandbox_settings',
            payload: { actingCharacterId: setupActor, lifespanScaleBp: 2_500 },
          });
          expect(duplicateResult).toMatchObject({ status: 'duplicate', duplicate: true });
          coverage.duplicate += 1;
          await assertTransition(duplicateResult, true);

          // Step 6: arbitrary generated command (may apply, reject or reuse a command id).
          const actorId = arbitrary.actorMode === 'stranger'
            ? 'character_999999'
            : arbitrary.actorMode === 'other'
              ? other
              : controlled;
          const actingCharacterId = actorId === 'character_999999' ? 'character_999999' : actorId;
          const expectedRevision = arbitrary.revisionMode === 'current'
            ? previous.revision
            : Math.max(0, previous.revision - 1) === previous.revision
              ? previous.revision + 1
              : Math.max(0, previous.revision - 1);
          const arbitraryResult = await service.execute(buildCommand({
            kind: arbitrary.kind,
            commandId: `cmd-prop-arb-${arbitrary.commandIdSlot}`,
            actorId,
            actingCharacterId,
            expectedRevision,
            otherId: other,
            payloadMode: arbitrary.payloadMode,
          }));
          if (arbitraryResult.status === 'applied') coverage.applied += 1;
          if (arbitraryResult.status === 'duplicate') coverage.duplicate += 1;
          if (arbitraryResult.status === 'rejected') {
            coverage.rejected += 1;
            if (!['STALE_REVISION', 'UNAUTHORIZED_ACTOR', 'INVALID_COMMAND', 'COMMAND_ID_REUSED'].includes(arbitraryResult.code)) {
              coverage.domainCodes.add(arbitraryResult.code);
            }
          }
          await assertTransition(arbitraryResult, true);
          service.close();
        },
      ),
      { numRuns: 4 },
    );
    expect(coverage.applied).toBeGreaterThan(0);
    expect(coverage.rejected).toBeGreaterThan(0);
    expect(coverage.duplicate).toBeGreaterThan(0);
    expect(coverage.staleRevision).toBeGreaterThan(0);
    expect(coverage.unauthorizedActor).toBeGreaterThan(0);
    expect(coverage.invalidCommand).toBeGreaterThan(0);
  });

  it('[M6-PROP-02] stale expectedRevision is rejected for generated revisions across every command kind without side effects', { timeout: 120_000 }, async () => {
    let checked = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 8 }).map((value) => value.replace(/[^a-zA-Z0-9]/g, '') || 'seed'),
        fc.integer({ min: 1, max: 3 }),
        fc.integer({ min: -5, max: 4 }).filter((offset) => offset !== 0),
        fc.constantFrom(...VALID_KINDS),
        async (seedTag, warmup, offset, kind) => {
          const service = serviceOn(new IDBFactory(), `m6-prop-stale-${seedTag}`);
          const { worldId } = await createServiceWorld(service, `m6-prop-stale-world-${seedTag}`);
          const created = await service.load(worldId);
          const controlled = String(created.politics.controlledCharacterId);
          for (let step = 0; step < warmup; step += 1) {
            const result = await service.execute({
              commandId: `cmd-prop-warmup-${step}`,
              actorId: controlled,
              expectedRevision: step,
              kind: 'set_sandbox_settings',
              payload: { actingCharacterId: controlled, lifespanScaleBp: 2_000 + step * 100 },
            });
            expect(result.status).toBe('applied');
          }
          const before = await service.load(worldId);
          expect(before.revision).toBe(warmup);
          const stale = offset < 0 ? Math.max(0, before.revision + offset) : before.revision + offset;
          expect(stale).not.toBe(before.revision);
          const other = otherLivingId(before);
          const result = await service.execute(buildCommand({
            kind,
            commandId: 'cmd-prop-stale-fresh',
            actorId: controlled,
            actingCharacterId: controlled,
            expectedRevision: stale,
            otherId: other,
            payloadMode: 'valid',
          }));
          expect(result).toMatchObject({ status: 'rejected', code: 'STALE_REVISION', revision: before.revision });
          const after = await service.load(worldId);
          expect(after.revision).toBe(before.revision);
          expect(hashCanonical(after)).toBe(hashCanonical(before));
          // Control: the same command with the current revision is no longer stale.
          const fresh = await service.execute(buildCommand({
            kind: 'set_sandbox_settings',
            commandId: 'cmd-prop-stale-control',
            actorId: controlled,
            actingCharacterId: controlled,
            expectedRevision: before.revision,
            otherId: other,
            payloadMode: 'valid',
          }));
          expect(fresh.status).toBe('applied');
          checked += 1;
          service.close();
        },
      ),
      { numRuns: 6 },
    );
    expect(checked).toBe(6);
  });

  it('[M6-PROP-03] unauthorized actors and missing office authority reject without mutating state for generated kind/actor pairs', { timeout: 120_000 }, async () => {
    let unauthorizedCount = 0;
    let permissionCount = 0;
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 8 }).map((value) => value.replace(/[^a-zA-Z0-9]/g, '') || 'seed'),
        fc.constantFrom(...ACTOR_KINDS),
        fc.constantFrom('other_actor', 'acting_mismatch', 'stranger'),
        async (seedTag, kind, mode) => {
          const service = serviceOn(new IDBFactory(), `m6-prop-auth-${seedTag}`);
          const { worldId } = await createServiceWorld(service, `m6-prop-auth-world-${seedTag}`);
          const before = await service.load(worldId);
          const controlled = String(before.politics.controlledCharacterId);
          const other = otherLivingId(before);
          const actor = mode === 'stranger' ? 'character_999999' : other;
          const acting = mode === 'acting_mismatch' ? other : actor;
          const result = await service.execute(buildCommand({
            kind,
            commandId: 'cmd-prop-auth',
            actorId: mode === 'acting_mismatch' ? controlled : actor,
            actingCharacterId: acting,
            expectedRevision: before.revision,
            otherId: other,
            payloadMode: 'valid',
          }));
          expect(result).toMatchObject({ status: 'rejected', code: 'UNAUTHORIZED_ACTOR', revision: before.revision });
          const after = await service.load(worldId);
          expect(hashCanonical(after)).toBe(hashCanonical(before));
          unauthorizedCount += 1;

          // Domain-level unauthorized actor: the controlled character lacks the S2 office.
          const forbidden = await service.execute(buildCommand({
            kind: 'found_institution',
            commandId: 'cmd-prop-auth-office',
            actorId: controlled,
            actingCharacterId: controlled,
            expectedRevision: before.revision,
            otherId: other,
            payloadMode: 'forbidden',
          }));
          expect(forbidden).toMatchObject({ status: 'rejected', code: 'OFFICE_PERMISSION_DENIED', revision: before.revision });
          const afterForbidden = await service.load(worldId);
          expect(hashCanonical(afterForbidden)).toBe(hashCanonical(before));
          permissionCount += 1;
          service.close();
        },
      ),
      { numRuns: 6 },
    );
    expect(unauthorizedCount).toBe(6);
    expect(permissionCount).toBe(6);
  });

  it('[M6-PROP-04] malformed command payloads are rejected as INVALID_COMMAND without mutating state', { timeout: 120_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 8 }).map((value) => value.replace(/[^a-zA-Z0-9]/g, '') || 'seed'),
        fc.constantFrom(...ALL_KINDS),
        fc.oneof(
          fc.record({ unexpected: fc.oneof(fc.integer(), fc.string(), fc.boolean(), fc.constant(null)) }),
          fc.constant(null),
          fc.constant([]),
          fc.constant('not-an-object'),
        ),
        async (seedTag, kind, payload) => {
          const service = serviceOn(new IDBFactory(), `m6-prop-invalid-${seedTag}`);
          const { worldId } = await createServiceWorld(service, `m6-prop-invalid-world-${seedTag}`);
          const before = await service.load(worldId);
          const controlled = String(before.politics.controlledCharacterId);
          const result = await service.execute({
            commandId: 'cmd-prop-invalid-payload',
            actorId: controlled,
            expectedRevision: before.revision,
            kind,
            payload,
          });
          expect(result).toMatchObject({ status: 'rejected', code: 'INVALID_COMMAND', revision: before.revision });
          const after = await service.load(worldId);
          expect(hashCanonical(after)).toBe(hashCanonical(before));
          service.close();
        },
      ),
      { numRuns: 4 },
    );
  });

  it('[M6-PROP-05] arbitrary command sequences preserve revision monotonicity, schema validity and side-effect-free rejections', { timeout: 180_000 }, async () => {
    const coverage = { applied: 0, rejected: 0, duplicate: 0, steps: 0 };
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 8 }).map((value) => value.replace(/[^a-zA-Z0-9]/g, '') || 'seed'),
        fc.array(
          fc.record({
            kind: fc.constantFrom(...ALL_KINDS),
            commandIdSlot: fc.integer({ min: 0, max: 2 }),
            revisionMode: fc.constantFrom('current', 'stale'),
            actorMode: fc.constantFrom('controlled', 'other', 'stranger'),
            payloadMode: fc.constantFrom('valid', 'malformed', 'extra', 'forbidden'),
          }),
          { minLength: 1, maxLength: 3 },
        ),
        async (seedTag, steps) => {
          const service = serviceOn(new IDBFactory(), `m6-prop-arb-${seedTag}`);
          const { worldId } = await createServiceWorld(service, `m6-prop-arb-world-${seedTag}`);
          let previous = await service.load(worldId);
          const controlled = String(previous.politics.controlledCharacterId);
          const setup = await service.execute({
            commandId: 'cmd-prop-arb-setup',
            actorId: controlled,
            expectedRevision: 0,
            kind: 'set_sandbox_settings',
            payload: { actingCharacterId: controlled, lifespanScaleBp: 2_500 },
          });
          expect(setup.status).toBe('applied');
          coverage.applied += 1;
          previous = await service.load(worldId);

          for (const [index, step] of steps.entries()) {
            const other = otherLivingId(previous);
            const actorId = step.actorMode === 'stranger'
              ? 'character_999999'
              : step.actorMode === 'other'
                ? other
                : String(previous.politics.controlledCharacterId);
            const acting = actorId === 'character_999999' ? 'character_999999' : actorId;
            const expectedRevision = step.revisionMode === 'current'
              ? previous.revision
              : previous.revision === 0 ? 1 : previous.revision - 1;
            const result = await service.execute(buildCommand({
              kind: step.kind,
              commandId: `cmd-prop-arb-${step.commandIdSlot}`,
              actorId,
              actingCharacterId: acting,
              expectedRevision,
              otherId: other,
              payloadMode: step.payloadMode,
            }));
            const next = await service.load(worldId);
            assertValid(next);
            expect(next.revision).toBeGreaterThanOrEqual(previous.revision);
            if (result.status === 'rejected' || result.status === 'duplicate') {
              expect(hashCanonical(next)).toBe(hashCanonical(previous));
              expect(next.revision).toBe(previous.revision);
              coverage[result.status] += 1;
            } else {
              expect(result.status).toBe('applied');
              expect(next.revision).toBe(previous.revision + 1);
              coverage.applied += 1;
            }
            coverage.steps += 1;
            previous = next;
            void index;
          }
          service.close();
        },
      ),
      { numRuns: 4 },
    );
    expect(coverage.steps).toBeGreaterThan(0);
    expect(coverage.applied).toBeGreaterThan(0);
  });

  it('[M6-PROP-06] cancelling an advance at generated month boundaries and resuming yields the same final state as an uninterrupted advance', { timeout: 180_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 8 }).map((value) => value.replace(/[^a-zA-Z0-9]/g, '') || 'seed'),
        fc.record({
          months: fc.integer({ min: 2, max: 3 }),
          cancelAfter: fc.integer({ min: 1, max: 2 }),
        }).map(({ months, cancelAfter }) => ({ months, cancelAt: Math.min(cancelAfter, months - 1) })),
        async (seedTag, plan) => {
          const uninterrupted = serviceOn(new IDBFactory(), `m6-prop-cancel-a-${seedTag}`);
          const cancelledRun = serviceOn(new IDBFactory(), `m6-prop-cancel-b-${seedTag}`);
          const seed = `m6-prop-cancel-world-${seedTag}`;
          const worldA = await uninterrupted.create(seed);
          const worldB = await cancelledRun.create(seed);
          expect(worldA.worldId).toBe(worldB.worldId);
          const actorId = String(worldA.politics.controlledCharacterId);
          const command = {
            commandId: 'cmd-prop-cancel',
            actorId,
            expectedRevision: 0,
            kind: 'advance' as const,
            payload: { months: plan.months, interruptionPolicy: 'none' as const },
          };

          const applied = await uninterrupted.advance(command);
          expect(applied).toMatchObject({ status: 'applied', revision: plan.months });

          const progress: M6AdvanceProgress[] = [];
          const cancelled = await cancelledRun.advance(command, async (entry) => {
            progress.push(entry);
            if (entry.completedMonths === plan.cancelAt) {
              await expect(cancelledRun.handle({ type: 'cancel', commandId: 'cmd-prop-cancel' })).resolves.toBe(true);
            }
          });
          expect(cancelled).toMatchObject({
            status: 'cancelled',
            commandId: 'cmd-prop-cancel',
            monthsCompleted: plan.cancelAt,
            monthsRequested: plan.months,
            revision: plan.cancelAt,
          });
          const mid = await cancelledRun.load(worldB.worldId);
          expect(mid.revision).toBe(plan.cancelAt);
          expect(mid.clock.monthIndex).toBe(plan.cancelAt);

          const resumeProgress: M6AdvanceProgress[] = [];
          const resumed = await cancelledRun.advance(
            { ...command, expectedRevision: plan.cancelAt },
            (entry) => { resumeProgress.push(entry); },
          );
          expect(resumed).toMatchObject({ status: 'applied', revision: plan.months });
          expect(resumeProgress.map((entry) => entry.completedMonths)).toEqual(
            Array.from({ length: plan.months - plan.cancelAt }, (_, index) => plan.cancelAt + index + 1),
          );
          const finalA = await uninterrupted.load(worldA.worldId);
          const finalB = await cancelledRun.load(worldB.worldId);
          expect(hashCanonical(finalB)).toBe(hashCanonical(finalA));
          uninterrupted.close();
          cancelledRun.close();
        },
      ),
      { numRuns: 2 },
    );
  });

  it('[M6-PROP-07] advance command-id identity survives service reload: identical retries duplicate and changed payloads are COMMAND_ID_REUSED', { timeout: 120_000 }, async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.string({ minLength: 1, maxLength: 8 }).map((value) => value.replace(/[^a-zA-Z0-9]/g, '') || 'seed'),
        fc.integer({ min: 1, max: 2 }),
        fc.constantFrom('none' as const, 'important-events' as const),
        async (seedTag, months, policy) => {
          const factory = new IDBFactory();
          const dbName = `m6-prop-reload-${seedTag}`;
          const first = serviceOn(factory, dbName);
          const created = await first.create(`m6-prop-reload-world-${seedTag}`);
          const actorId = String(created.politics.controlledCharacterId);
          const applied = await first.advance({
            commandId: 'cmd-prop-reload',
            actorId,
            expectedRevision: 0,
            kind: 'advance',
            payload: { months, interruptionPolicy: policy },
          });
          expect(applied).toMatchObject({ status: 'applied', revision: months });
          first.close();

          const second = serviceOn(factory, dbName);
          const loaded = await second.load(created.worldId);
          expect(loaded.revision).toBe(months);

          const duplicate = await second.advance({
            commandId: 'cmd-prop-reload',
            actorId,
            expectedRevision: months,
            kind: 'advance',
            payload: { months, interruptionPolicy: policy },
          });
          expect(duplicate).toEqual({ status: 'duplicate', commandId: 'cmd-prop-reload', revision: months, duplicate: true });

          const changedMonths = await second.advance({
            commandId: 'cmd-prop-reload',
            actorId,
            expectedRevision: months,
            kind: 'advance',
            payload: { months: months + 1, interruptionPolicy: policy },
          });
          expect(changedMonths).toMatchObject({ status: 'rejected', code: 'COMMAND_ID_REUSED', revision: months });

          const flippedPolicy = policy === 'none' ? 'important-events' : 'none';
          const changedPolicy = await second.advance({
            commandId: 'cmd-prop-reload',
            actorId,
            expectedRevision: months,
            kind: 'advance',
            payload: { months, interruptionPolicy: flippedPolicy },
          });
          expect(changedPolicy).toMatchObject({ status: 'rejected', code: 'COMMAND_ID_REUSED', revision: months });

          const otherActor = otherLivingId(loaded);
          const changedActor = await second.advance({
            commandId: 'cmd-prop-reload',
            actorId: otherActor,
            expectedRevision: months,
            kind: 'advance',
            payload: { months, interruptionPolicy: policy },
          });
          expect(changedActor).toMatchObject({ status: 'rejected', code: 'COMMAND_ID_REUSED', revision: months });
          expect((await second.load(created.worldId)).revision).toBe(months);
          second.close();
        },
      ),
      { numRuns: 2 },
    );
  });

  it('shares the M6 world creation contract used by worker tests', () => {
    const state = createM6World({ seed: 'm6-prop-contract', registry: REGISTRY });
    assertValid(state);
    expect(hashCanonical(createM6World({ seed: 'm6-prop-contract', registry: REGISTRY }))).toBe(hashCanonical(state));
  });
});
