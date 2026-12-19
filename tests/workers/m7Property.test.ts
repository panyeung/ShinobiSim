import { IDBFactory } from 'fake-indexeddb';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { openM7SaveStore } from '../../src/persistence/m7Store';
import { createM7ContentRegistry } from '../../src/simulation/core/m7Content';
import { hashCanonical } from '../../src/simulation/core/hash';
import { M7EngineService } from '../../src/workers/m7EngineService';
import type { M7AdvanceProgress } from '../../src/workers/m7Protocol';

const REGISTRY = createM7ContentRegistry();
const S1 = 'shinobi-m3:settlement-s1';

type M7Kind =
  | 'explore_ruin'
  | 'confront_creature'
  | 'offer_pact'
  | 'break_pact'
  | 'transfer_artifact'
  | 'enter_realm'
  | 'leave_realm'
  | 'advance';

const M7_KINDS: readonly M7Kind[] = [
  'explore_ruin',
  'confront_creature',
  'offer_pact',
  'break_pact',
  'transfer_artifact',
  'enter_realm',
  'leave_realm',
  'advance',
];

function serviceOn(factory: IDBFactory, dbName: string): M7EngineService {
  return new M7EngineService({
    store: openM7SaveStore({ indexedDB: factory, dbName, now: () => 1_000 }),
    registry: REGISTRY,
  });
}

function commandFor(kind: M7Kind, params: {
  readonly actorId: string;
  readonly otherId: string;
  readonly commandId: string;
  readonly expectedRevision: number;
}): Record<string, unknown> {
  const { actorId, otherId, commandId, expectedRevision } = params;
  const envelope = { commandId, actorId, expectedRevision };
  switch (kind) {
    case 'explore_ruin':
      return { ...envelope, kind, payload: { actingCharacterId: actorId, ruinId: 'ruin_000001', approach: 'cautious' } };
    case 'confront_creature':
      return { ...envelope, kind, payload: { actingCharacterId: actorId, creatureId: 'creature_000001', approach: 'drive_off' } };
    case 'offer_pact':
      return {
        ...envelope,
        kind,
        payload: {
          actingCharacterId: actorId,
          kind: 'spirit_covenant',
          patronRef: { kind: 'ruin', id: 'ruin_000001' },
          settlementId: S1,
        },
      };
    case 'break_pact':
      return { ...envelope, kind, payload: { actingCharacterId: actorId, pactId: 'pact_000001' } };
    case 'transfer_artifact':
      return {
        ...envelope,
        kind,
        payload: { actingCharacterId: actorId, artifactId: 'artifact_000001', recipientCharacterId: otherId },
      };
    case 'enter_realm':
      return { ...envelope, kind, payload: { actingCharacterId: actorId, realmId: 'realm_000001' } };
    case 'leave_realm':
      return { ...envelope, kind, payload: { actingCharacterId: actorId, realmId: 'realm_000001' } };
    case 'advance':
      return { ...envelope, kind, payload: { months: 1, interruptionPolicy: 'none' } };
  }
}

function otherLivingId(state: Awaited<ReturnType<M7EngineService['create']>>, exclude: string): string {
  const found = state.characters.find((candidate) => candidate.status === 'living'
    && String(candidate.characterId) !== exclude);
  if (!found) throw new Error('no other living character');
  return String(found.characterId);
}

describe('[M7-C11] worker protocol and service properties (fast-check)', () => {
  it('[M7-PROP-01] stale expectedRevision is rejected for generated revisions across every M7 command kind without side effects', { timeout: 180_000 }, async () => {
    let checked = 0;
    const kinds: readonly M7Kind[] = [...M7_KINDS];
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-z0-9]{1,6}$/),
        fc.record({
          warmup: fc.integer({ min: 0, max: 1 }),
          staleRevision: fc.integer({ min: 0, max: 4 }),
          kind: fc.constantFrom(...kinds),
        }).filter(({ warmup, staleRevision }) => (warmup === 0 ? staleRevision !== 0 : staleRevision !== warmup)),
        async (seedTag, plan) => {
          const service = serviceOn(new IDBFactory(), `m7-prop-stale-${seedTag}`);
          const created = await service.create(`m7-prop-stale-world-${seedTag}`);
          const worldId = created.worldId;
          const actorId = String(created.politics.controlledCharacterId);
          const otherId = otherLivingId(created, actorId);
          for (let step = 0; step < plan.warmup; step += 1) {
            const result = await service.execute(commandFor('advance', {
              actorId,
              otherId,
              commandId: `cmd-prop-warmup-${step}`,
              expectedRevision: step,
            }));
            expect(result.status).toBe('applied');
          }
          const before = await service.load(worldId);
          expect(before.revision).toBe(plan.warmup);
          expect(plan.staleRevision).not.toBe(before.revision);

          const stale = await service.execute(commandFor(plan.kind, {
            actorId,
            otherId,
            commandId: 'cmd-prop-stale',
            expectedRevision: plan.staleRevision,
          }));
          expect(stale).toMatchObject({
            status: 'rejected',
            commandId: 'cmd-prop-stale',
            revision: before.revision,
            code: 'STALE_REVISION',
          });
          const after = await service.load(worldId);
          expect(after.revision).toBe(before.revision);
          expect(hashCanonical(after)).toBe(hashCanonical(before));

          const control = await service.execute(commandFor(plan.kind, {
            actorId,
            otherId,
            commandId: 'cmd-prop-stale-control',
            expectedRevision: before.revision,
          }));
          if (control.status === 'rejected') expect(control.code).not.toBe('STALE_REVISION');
          checked += 1;
          service.close();
        },
      ),
      { numRuns: 4 },
    );
    expect(checked).toBe(4);
  });

  it('[M7-PROP-02] cancelling an advance at generated month boundaries and resuming yields the same final state as an uninterrupted advance', { timeout: 240_000 }, async () => {
    let checked = 0;
    const plans = fc.record({
      months: fc.integer({ min: 2, max: 3 }),
      cancelAfter: fc.integer({ min: 1, max: 2 }),
    }).map(({ months, cancelAfter }) => ({ months, cancelAt: Math.min(cancelAfter, months - 1) }));
    await fc.assert(
      fc.asyncProperty(
        fc.stringMatching(/^[a-z0-9]{1,6}$/),
        plans,
        async (seedTag, plan) => {
          const uninterrupted = serviceOn(new IDBFactory(), `m7-prop-cancel-a-${seedTag}`);
          const cancelledRun = serviceOn(new IDBFactory(), `m7-prop-cancel-b-${seedTag}`);
          const seed = `m7-prop-cancel-world-${seedTag}`;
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

          const progress: M7AdvanceProgress[] = [];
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
          expect(progress).toHaveLength(plan.cancelAt);
          const mid = await cancelledRun.load(worldB.worldId);
          expect(mid.revision).toBe(plan.cancelAt);
          expect(mid.clock.monthIndex).toBe(plan.cancelAt);

          const resumeProgress: M7AdvanceProgress[] = [];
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
          expect(finalB.clock.monthIndex).toBe(plan.months);
          expect(finalB.revision).toBe(plan.months);
          expect(hashCanonical(finalB)).toBe(hashCanonical(finalA));
          checked += 1;
          uninterrupted.close();
          cancelledRun.close();
        },
      ),
      { numRuns: 2 },
    );
    expect(checked).toBe(2);
  });
});
