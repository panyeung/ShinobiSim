import { z } from 'zod';

import { canonicalJson } from './hash';
import { MAX_MONTH_INDEX } from './clock';
import { compareStableIds } from './ids';
import {
  commandIdSchema,
  eventIdSchema,
  m3ArchiveEventSchema,
  worldIdSchema,
  type M3EntityRef,
  type M3WorldEvent,
} from './types';

export const M4_ENGINE_VERSION = '0.6.0';
export const M4_SCHEMA_VERSION = 6;
export const M4_EVENT_FORMAT_VERSION = 4;
export const M4_MAX_EVENTS = 1_200;
export const M4_MONTH_EVENT_CAP = 1_200;

const SHA256_HEX = /^[0-9a-f]{64}$/;
const HASH = /^sha256:[0-9a-f]{64}$/;
const ENCOUNTER_ID = /^encounter_[0-9a-f]{12}$/;
const M4_PERMISSION = /^(?:account\.spend|contract\.issue|combat\.command):[a-z][a-z0-9:-]{0,63}$/;
const MAX_EVENT_BYTES = 4_096;
const ID = z.string().min(1).max(64);

export const M4_EVENT_BUDGET_CLASSES = [
  'initialization', 'migration', 'inherited_pipeline', 'economy_monthly', 'contract_monthly',
  'politics_monthly', 'public_command', 'combat', 'captivity', 'health_monthly',
] as const;
export type M4BudgetClass = typeof M4_EVENT_BUDGET_CLASSES[number];
const M3_EVENT_BUDGET_CLASSES = [
  'inherited_pipeline', 'economy_monthly', 'contract_monthly', 'politics_monthly',
  'public_command', 'initialization', 'migration',
] as const satisfies readonly M4BudgetClass[];

const INJURY_AREAS = ['arm', 'head', 'leg', 'torso'] as const;
const COMBAT_DISTANCES = ['close', 'far', 'middle'] as const;
const COMBAT_ACTIONS = [
  'advance', 'assist', 'feint', 'finish', 'guard', 'restrain', 'retreat', 'strike',
] as const;

const m4EventEnvelope = {
  eventFormatVersion: z.literal(M4_EVENT_FORMAT_VERSION),
  id: eventIdSchema,
  monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  sequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
  participants: z.array(z.object({
    kind: z.enum(['character', 'province', 'settlement', 'account', 'office', 'clan', 'contract', 'delegation']),
    id: z.string().min(1).max(64),
  }).strict()).max(32) satisfies z.ZodType<M3EntityRef[]>,
  causalRefs: z.array(eventIdSchema).max(64),
  visibility: z.literal('objective'),
  budgetClass: z.enum(M4_EVENT_BUDGET_CLASSES),
  commandExecutionId: commandIdSchema.nullable(),
};

type EnvelopeCheckEvent = {
  readonly budgetClass: M4BudgetClass;
  readonly commandExecutionId: string | null;
  readonly participants: readonly M3EntityRef[];
};

function canonicalRefs(refs: readonly M3EntityRef[]): M3EntityRef[] {
  const byKey = new Map<string, M3EntityRef>();
  for (const ref of refs) byKey.set(`${ref.kind}\u0000${ref.id}`, ref);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function hasCanonicalParticipants(participants: readonly M3EntityRef[]): boolean {
  return participants.every((ref, index) => index === 0
    || compareStableIds(participants[index - 1]!.kind, ref.kind) < 0
    || (participants[index - 1]!.kind === ref.kind && compareStableIds(participants[index - 1]!.id, ref.id) < 0));
}

function hasExactRefs(participants: readonly M3EntityRef[], refs: readonly M3EntityRef[]): boolean {
  const expected = canonicalRefs(refs);
  return participants.length === expected.length
    && expected.every((ref, index) => participants[index]!.kind === ref.kind && participants[index]!.id === ref.id);
}

function characterRef(id: string): M3EntityRef {
  return { kind: 'character', id };
}

function checkEnvelope(
  event: EnvelopeCheckEvent,
  context: z.RefinementCtx,
  allowedClasses: readonly M4BudgetClass[],
): void {
  if (!allowedClasses.includes(event.budgetClass)) {
    context.addIssue({ code: 'custom', path: ['budgetClass'], message: 'Invalid budget class for event variant' });
  }
  const hasExecutionId = event.commandExecutionId !== null;
  const requiresExecutionId = event.budgetClass !== 'initialization' && event.budgetClass !== 'migration';
  if (hasExecutionId !== requiresExecutionId) {
    context.addIssue({
      code: 'custom',
      path: ['commandExecutionId'],
      message: 'Only initialization and migration events may omit a command execution ID',
    });
  }
  if (!hasCanonicalParticipants(event.participants)) {
    context.addIssue({
      code: 'custom',
      path: ['participants'],
      message: 'Participants must be unique and sorted by kind then stable ID',
    });
  }
  try {
    if (new TextEncoder().encode(canonicalJson(event)).byteLength > MAX_EVENT_BYTES) {
      context.addIssue({ code: 'custom', message: 'Canonical M4 event exceeds 4,096 UTF-8 bytes' });
    }
  } catch {
    context.addIssue({ code: 'custom', message: 'M4 event cannot be canonically serialized' });
  }
}

function m4Event<T extends z.ZodTypeAny, P extends z.ZodTypeAny>(
  type: T,
  payload: P,
  allowedClasses: readonly M4BudgetClass[],
) {
  return z.object({ ...m4EventEnvelope, type, payload }).strict().superRefine((event, context) => {
    checkEnvelope(event, context, allowedClasses);
  });
}

function sortedUniqueIds(max: number, min = 0) {
  return z.array(ID).min(min).max(max).refine(
    (ids) => ids.every((id, index) => index === 0 || compareStableIds(ids[index - 1]!, id) < 0),
    'IDs must be unique and sorted by stable ID',
  );
}

const m4WorldUpgradedSchema = z.object({
  ...m4EventEnvelope,
  type: z.literal('world_upgraded'),
  budgetClass: z.literal('migration'),
  commandExecutionId: z.null(),
  participants: z.tuple([]),
  payload: z.object({
    sourceWorldId: worldIdSchema,
    sourceEngineVersion: z.literal('0.5.0'),
    sourceSchemaVersion: z.literal(5),
    sourceArchiveFloorSequence: z.number().int().min(1).max(Number.MAX_SAFE_INTEGER),
    sourceLegacyEventsUnavailable: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    sourceHistoryDigest: z.string().regex(SHA256_HEX),
    targetEngineVersion: z.literal(M4_ENGINE_VERSION),
    targetSchemaVersion: z.literal(M4_SCHEMA_VERSION),
    targetOrigin: z.union([
      z.literal('new'),
      z.string().regex(/^migrated:[0-9a-f]{64}$/),
    ]),
    targetContentVersion: z.literal('shinobi-m4@1.0.0'),
    targetContentHash: z.string().regex(HASH),
    migrationId: z.string().regex(SHA256_HEX),
  }).strict(),
}).strict().superRefine((event, context) => {
  checkEnvelope(event, context, ['migration']);
  if (event.payload.sourceLegacyEventsUnavailable !== event.payload.sourceArchiveFloorSequence - 1) {
    context.addIssue({
      code: 'custom',
      path: ['payload', 'sourceLegacyEventsUnavailable'],
      message: 'Unavailable source history must match its archive floor',
    });
  }
  if (event.payload.targetOrigin !== 'new'
    && event.payload.targetOrigin !== `migrated:${event.payload.migrationId}`) {
    context.addIssue({
      code: 'custom',
      path: ['payload', 'targetOrigin'],
      message: 'Migrated origin must embed the migration ID',
    });
  }
});

/**
 * Re-emits a frozen M3 strict variant under the v4 envelope. The M4 envelope
 * checks run first, then the original v3 record is validated by the frozen M3
 * union so payload shape and original budget class stay authoritative.
 */
type VersionedBridgeEvent<E> = E extends { eventFormatVersion: 3 }
  ? Omit<E, 'eventFormatVersion'> & { eventFormatVersion: typeof M4_EVENT_FORMAT_VERSION }
  : never;
type M4BridgeEvent = VersionedBridgeEvent<M3WorldEvent>;

const m4BridgeVariantSchema = z.object({
  ...m4EventEnvelope,
  type: z.string().min(1).max(64),
  payload: z.unknown(),
}).strict().superRefine((event, context) => {
  checkEnvelope(event, context, M3_EVENT_BUDGET_CLASSES);
  if (event.type === 'character_died'
    || event.type === 'delegation_granted'
    || event.type === 'delegation_revoked') {
    context.addIssue({
      code: 'custom',
      path: ['type'],
      message: 'This v4 variant must use its dedicated strict schema',
    });
    return;
  }
  const bridged = m3ArchiveEventSchema.safeParse({ ...event, eventFormatVersion: 3 });
  if (!bridged.success) {
    context.addIssue({
      code: 'custom',
      message: bridged.error.issues[0]?.message ?? 'M4 event is not a re-emitted M3 strict variant',
    });
  }
}) as unknown as z.ZodType<M4BridgeEvent>;

const m4CombatActionSchema = z.object({
  actorId: ID,
  targetId: ID.nullable(),
  actionId: z.enum(COMBAT_ACTIONS),
  techniqueId: ID.nullable(),
  hit: z.boolean().nullable(),
  damage: z.number().int().min(0).max(250),
  energyAfter: z.number().int().min(0).max(1_000),
  targetVitalityAfter: z.number().int().min(0).max(1_000).nullable(),
  distanceAfter: z.enum(COMBAT_DISTANCES).nullable(),
}).strict().superRefine((action, context) => {
  if (action.actionId === 'advance') {
    if (action.targetId === null) {
      context.addIssue({ code: 'custom', path: ['targetId'], message: 'advance requires a target' });
    }
    if (action.distanceAfter === null) {
      context.addIssue({ code: 'custom', path: ['distanceAfter'], message: 'advance requires the updated pair distance' });
    }
  } else if (action.distanceAfter !== null) {
    context.addIssue({ code: 'custom', path: ['distanceAfter'], message: 'Only advance records a distance' });
  }
  if (action.actionId === 'assist') {
    if (action.targetId === null) {
      context.addIssue({ code: 'custom', path: ['targetId'], message: 'assist requires a target' });
    }
    if (action.targetVitalityAfter === null) {
      context.addIssue({ code: 'custom', path: ['targetVitalityAfter'], message: 'assist records the revived vitality' });
    }
  } else if (action.targetVitalityAfter !== null) {
    context.addIssue({ code: 'custom', path: ['targetVitalityAfter'], message: 'Only assist records target vitality' });
  }
  if ((action.actionId === 'guard' || action.actionId === 'retreat') && action.targetId !== null) {
    context.addIssue({ code: 'custom', path: ['targetId'], message: 'guard and retreat do not take a target' });
  }
});

const m4CombatEncounterStartedSchema = m4Event(z.literal('combat_encounter_started'), z.object({
  encounterId: z.string().regex(ENCOUNTER_ID),
  provinceId: ID,
  arenaId: ID,
  mode: z.enum(['sparring', 'hostile']),
  objectiveKind: z.enum(['defeat', 'escape', 'capture', 'protect']),
  objectiveCharacterId: ID.nullable(),
  allyIds: sortedUniqueIds(3, 1),
  opponentIds: sortedUniqueIds(3, 1),
  initialDistance: z.enum(COMBAT_DISTANCES),
}).strict(), ['combat'])
  .refine(
    (event) => (event.payload.objectiveKind === 'defeat') === (event.payload.objectiveCharacterId === null),
    { path: ['payload', 'objectiveCharacterId'], message: 'Only a defeat objective omits its character' },
  )
  .refine(
    (event) => !event.payload.allyIds.some((id) => event.payload.opponentIds.includes(id)),
    { path: ['payload', 'opponentIds'], message: 'Ally and opponent teams must be disjoint' },
  )
  .refine(
    (event) => event.payload.objectiveCharacterId === null
      || (event.payload.objectiveKind === 'capture'
        ? event.payload.opponentIds.includes(event.payload.objectiveCharacterId)
        : event.payload.allyIds.includes(event.payload.objectiveCharacterId)),
    { path: ['payload', 'objectiveCharacterId'], message: 'Capture targets an opponent; escape and protect target an ally' },
  )
  .refine(
    (event) => event.payload.mode !== 'sparring' || event.payload.objectiveKind !== 'capture',
    { path: ['payload', 'objectiveKind'], message: 'Sparring cannot target capture' },
  )
  .refine(
    (event) => hasExactRefs(event.participants, [
      ...[...event.payload.allyIds, ...event.payload.opponentIds].map(characterRef),
      { kind: 'province', id: event.payload.provinceId },
    ]),
    { path: ['participants'], message: 'Participants must be the combatants and province exactly' },
  );

const m4CombatRoundResolvedSchema = m4Event(z.literal('combat_round_resolved'), z.object({
  encounterId: z.string().regex(ENCOUNTER_ID),
  roundIndex: z.number().int().min(1).max(8),
  actions: z.array(m4CombatActionSchema).min(1).max(6).refine(
    (actions) => new Set(actions.map((action) => action.actorId)).size === actions.length,
    'Each character acts at most once per round',
  ),
}).strict(), ['combat'])
  .refine(
    (event) => hasExactRefs(event.participants, [
      ...new Set(event.payload.actions.flatMap((action) =>
        action.targetId === null ? [action.actorId] : [action.actorId, action.targetId])),
    ].map(characterRef)),
    { path: ['participants'], message: 'Participants must be the round actors and targets exactly' },
  );

const m4CombatInjuryAppliedSchema = m4Event(z.literal('combat_injury_applied'), z.object({
  encounterId: z.string().regex(ENCOUNTER_ID),
  characterId: ID,
  area: z.enum(INJURY_AREAS),
  level: z.number().int().min(1).max(3),
  recoveryMonths: z.number().int().min(2).max(8),
  cumulativeDamage: z.number().int().min(250),
}).strict(), ['combat'])
  .refine(
    (event) => event.payload.recoveryMonths === [0, 2, 4, 8][event.payload.level],
    { path: ['payload', 'recoveryMonths'], message: 'Injury level determines its recovery months' },
  )
  .refine(
    (event) => event.payload.level === Math.min(3, Math.floor(event.payload.cumulativeDamage / 250)),
    { path: ['payload', 'level'], message: 'Injury level follows cumulative encounter damage' },
  )
  .refine(
    (event) => hasExactRefs(event.participants, [characterRef(event.payload.characterId)]),
    { path: ['participants'], message: 'The injured character is the only participant' },
  );

const m4CombatCaptureCreatedSchema = m4Event(z.literal('combat_capture_created'), z.object({
  encounterId: z.string().regex(ENCOUNTER_ID),
  provinceId: ID,
  captorCharacterId: ID,
  captiveCharacterId: ID,
  capturedMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
}).strict().refine(
  (payload) => payload.captorCharacterId !== payload.captiveCharacterId,
  'A captor cannot capture itself',
), ['combat'])
  .refine(
    (event) => event.payload.capturedMonthIndex === event.monthIndex,
    { path: ['payload', 'capturedMonthIndex'], message: 'Capture month must equal the envelope month' },
  )
  .refine(
    (event) => hasExactRefs(event.participants, [
      { kind: 'province', id: event.payload.provinceId },
      characterRef(event.payload.captorCharacterId),
      characterRef(event.payload.captiveCharacterId),
    ]),
    { path: ['participants'], message: 'Participants must be the province, captor and captive exactly' },
  );

const m4CombatEncounterResolvedSchema = m4Event(z.literal('combat_encounter_resolved'), z.object({
  encounterId: z.string().regex(ENCOUNTER_ID),
  roundCount: z.number().int().min(1).max(8),
  outcome: z.enum(['objective_succeeded', 'objective_failed', 'stalemate']),
  objectiveKind: z.enum(['defeat', 'escape', 'capture', 'protect']),
  objectiveCharacterId: ID.nullable(),
  escapedCharacterIds: sortedUniqueIds(6),
  capturedCharacterIds: sortedUniqueIds(6),
  deadCharacterIds: sortedUniqueIds(6),
}).strict(), ['combat'])
  .refine(
    (event) => (event.payload.objectiveKind === 'defeat') === (event.payload.objectiveCharacterId === null),
    { path: ['payload', 'objectiveCharacterId'], message: 'Only a defeat objective omits its character' },
  )
  .refine((event) => {
    const lists = [
      event.payload.escapedCharacterIds,
      event.payload.capturedCharacterIds,
      event.payload.deadCharacterIds,
    ];
    const ids = lists.flat();
    return new Set(ids).size === ids.length;
  }, { path: ['payload', 'capturedCharacterIds'], message: 'Result lists must be mutually exclusive' })
  .refine((event) => {
    const characterIds = new Set(event.participants
      .filter((ref) => ref.kind === 'character')
      .map((ref) => ref.id));
    return event.participants.every((ref) => ref.kind === 'character')
      && event.participants.length >= 1
      && event.participants.length <= 6
      && [...event.payload.escapedCharacterIds, ...event.payload.capturedCharacterIds, ...event.payload.deadCharacterIds]
        .every((id) => characterIds.has(id))
      && (event.payload.objectiveCharacterId === null || characterIds.has(event.payload.objectiveCharacterId));
  }, { path: ['participants'], message: 'Participants must be the combatants named by the resolved event' })
  .refine((event) => {
    const { objectiveKind, objectiveCharacterId, outcome, escapedCharacterIds } = event.payload;
    if (objectiveKind !== 'escape') return escapedCharacterIds.length === 0;
    return outcome === 'objective_succeeded'
      ? escapedCharacterIds.length === 1 && escapedCharacterIds[0] === objectiveCharacterId
      : escapedCharacterIds.length === 0;
  }, { path: ['payload', 'escapedCharacterIds'], message: 'Only the successful escape target may be recorded as escaped' })
  .refine((event) => {
    const { objectiveKind, objectiveCharacterId, outcome, capturedCharacterIds } = event.payload;
    if (objectiveKind !== 'capture' || objectiveCharacterId === null) return true;
    return capturedCharacterIds.includes(objectiveCharacterId) === (outcome === 'objective_succeeded');
  }, { path: ['payload', 'capturedCharacterIds'], message: 'A capture target is captured exactly when the objective succeeds' })
  .refine((event) => {
    const { objectiveKind, objectiveCharacterId, outcome, capturedCharacterIds, deadCharacterIds } = event.payload;
    if (objectiveKind !== 'protect' || objectiveCharacterId === null) return true;
    const targetLost = capturedCharacterIds.includes(objectiveCharacterId)
      || deadCharacterIds.includes(objectiveCharacterId);
    return outcome === 'objective_succeeded' ? !targetLost : outcome === 'objective_failed' ? targetLost : true;
  }, { path: ['payload', 'objectiveCharacterId'], message: 'A protect objective fails exactly when its target is captured or dead' })
  .refine((event) => {
    const { objectiveKind, objectiveCharacterId, outcome, capturedCharacterIds, deadCharacterIds } = event.payload;
    if (outcome !== 'stalemate' || objectiveKind === 'defeat' || objectiveCharacterId === null) return true;
    return !capturedCharacterIds.includes(objectiveCharacterId)
      && !deadCharacterIds.includes(objectiveCharacterId);
  }, { path: ['payload', 'objectiveCharacterId'], message: 'A lost non-defeat target resolves before stalemate' });

const m4InjuryRecoveredSchema = m4Event(z.literal('injury_recovered'), z.object({
  characterId: ID,
  changes: z.array(z.object({
    area: z.enum(INJURY_AREAS),
    remainingRecoveryMonths: z.number().int().min(0).max(7),
  }).strict()).min(1).max(4).refine(
    (changes) => changes.every((change, index) => index === 0
      || compareStableIds(changes[index - 1]!.area, change.area) < 0),
    'Injury changes must use unique areas sorted by area ID',
  ),
}).strict(), ['health_monthly'])
  .refine(
    (event) => hasExactRefs(event.participants, [characterRef(event.payload.characterId)]),
    { path: ['participants'], message: 'The recovering character is the only participant' },
  );

const m4CaptiveEscapePayload = z.object({
  captiveCharacterId: ID,
  captorCharacterId: ID,
  attemptKind: z.enum(['player', 'npc']),
  chanceBP: z.number().int().min(0).max(10_000),
  rollBP: z.number().int().min(0).max(9_999).nullable(),
  attemptMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
}).strict().refine(
  (payload) => payload.captorCharacterId !== payload.captiveCharacterId,
  'A captor cannot be the captive',
);

function escapeEvent(type: 'captive_escape_succeeded' | 'captive_escape_failed', succeeds: boolean) {
  return m4Event(z.literal(type), m4CaptiveEscapePayload, ['captivity'])
    .refine(
      (event) => event.payload.attemptMonthIndex === event.monthIndex,
      { path: ['payload', 'attemptMonthIndex'], message: 'Escape attempt month must equal the envelope month' },
    )
    .refine(
      (event) => hasExactRefs(event.participants, [
        characterRef(event.payload.captiveCharacterId),
        characterRef(event.payload.captorCharacterId),
      ]),
      { path: ['participants'], message: 'Participants must be the captive and captor exactly' },
    )
    .refine((event) => {
      const { chanceBP, rollBP } = event.payload;
      if (rollBP === null) return succeeds && chanceBP === 10_000;
      return chanceBP >= 500 && chanceBP <= 9_000
        && (succeeds ? rollBP < chanceBP : rollBP >= chanceBP);
    }, { path: ['payload', 'rollBP'], message: 'Escape result must match the recorded roll' });
}

const m4CaptiveEscapeSucceededSchema = escapeEvent('captive_escape_succeeded', true);
const m4CaptiveEscapeFailedSchema = escapeEvent('captive_escape_failed', false);

const m4CaptiveReleasedSchema = m4Event(z.literal('captive_released'), z.object({
  captiveCharacterId: ID,
  captorCharacterId: ID,
  reason: z.enum(['captor_died', 'captor_captured', 'authorized_command']),
  releaseMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
}).strict().refine(
  (payload) => payload.captorCharacterId !== payload.captiveCharacterId,
  'A captor cannot be the captive',
), ['captivity'])
  .refine(
    (event) => event.payload.releaseMonthIndex === event.monthIndex,
    { path: ['payload', 'releaseMonthIndex'], message: 'Release month must equal the envelope month' },
  )
  .refine(
    (event) => hasExactRefs(event.participants, [
      characterRef(event.payload.captiveCharacterId),
      characterRef(event.payload.captorCharacterId),
    ]),
    { path: ['participants'], message: 'Participants must be the captive and captor exactly' },
  );

const m4CharacterDiedSchema = m4Event(z.literal('character_died'), z.object({
  characterId: ID,
  deathMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  cause: z.enum(['age', 'combat']),
  cancelledGoalIds: z.array(ID).max(64),
  endedActivityIds: z.array(ID).max(64),
  wasFocused: z.boolean(),
}).strict(), ['inherited_pipeline'])
  .refine(
    (event) => event.payload.deathMonthIndex === event.monthIndex,
    { path: ['payload', 'deathMonthIndex'], message: 'Death month must equal the envelope month' },
  )
  .refine(
    (event) => event.participants.some((ref) =>
      ref.kind === 'character' && ref.id === event.payload.characterId),
    { path: ['participants'], message: 'The deceased character must be a participant' },
  );

const m4DelegationPermissions = z.array(z.string().regex(M4_PERMISSION)).min(1).max(2).refine(
  (permissions) => permissions.every((permission, index) =>
    index === 0 || compareStableIds(permissions[index - 1]!, permission) < 0),
  'Delegation permissions must be unique and sorted',
);

const m4DelegationBase = {
  delegationId: ID,
  officeId: ID,
  grantorId: ID,
  delegateId: ID,
  permissions: m4DelegationPermissions,
  expiresMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX).nullable(),
};

const m4DelegationGrantedSchema = m4Event(
  z.literal('delegation_granted'),
  z.object(m4DelegationBase).strict(),
  ['public_command'],
).refine(
  (event) => hasExactRefs(event.participants, [
    { kind: 'office', id: event.payload.officeId },
    characterRef(event.payload.grantorId),
    characterRef(event.payload.delegateId),
    { kind: 'delegation', id: event.payload.delegationId },
  ]),
  { path: ['participants'], message: 'Participants must be the office, grantor, delegate and delegation exactly' },
);

const m4DelegationRevokedSchema = m4Event(z.literal('delegation_revoked'), z.object({
  ...m4DelegationBase,
  reason: z.enum(['explicit', 'death', 'expiry']),
}).strict(), ['public_command', 'politics_monthly']).refine(
  (event) => event.budgetClass === (event.payload.reason === 'explicit' ? 'public_command' : 'politics_monthly'),
  { path: ['budgetClass'], message: 'Delegation revocation class must match its trigger' },
).refine(
  (event) => hasExactRefs(event.participants, [
    { kind: 'office', id: event.payload.officeId },
    characterRef(event.payload.grantorId),
    characterRef(event.payload.delegateId),
    { kind: 'delegation', id: event.payload.delegationId },
  ]),
  { path: ['participants'], message: 'Participants must be the office, grantor, delegate and delegation exactly' },
);

const m4NewEventSchemas = [
  m4WorldUpgradedSchema,
  m4CombatEncounterStartedSchema,
  m4CombatRoundResolvedSchema,
  m4CombatInjuryAppliedSchema,
  m4CombatCaptureCreatedSchema,
  m4CombatEncounterResolvedSchema,
  m4InjuryRecoveredSchema,
  m4CaptiveEscapeSucceededSchema,
  m4CaptiveEscapeFailedSchema,
  m4CaptiveReleasedSchema,
  m4CharacterDiedSchema,
  m4DelegationGrantedSchema,
  m4DelegationRevokedSchema,
] as const;

const m4ArchiveEventSchemaImpl = z.union([
  m3ArchiveEventSchema,
  m4BridgeVariantSchema,
  ...m4NewEventSchemas,
]);

export const m4ArchiveEventSchema = m4ArchiveEventSchemaImpl;
export type M4ArchiveEvent = z.infer<typeof m4ArchiveEventSchema>;
export type M4WorldUpgradedEvent = z.infer<typeof m4WorldUpgradedSchema>;
