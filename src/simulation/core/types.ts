import { z } from 'zod';

import { canonicalJson } from './hash';
import { compareStableIds, deriveStableId, formatSequenceId } from './ids';
import { MAX_MONTH_INDEX } from './clock';
import { contentManifestSchema } from './registry';
import { rngSnapshotSchema } from './rng';

export const SCHEMA_VERSION = 4;
export const ENGINE_VERSION = '0.4.0';
export const M3_SCHEMA_VERSION = 5;
export const M3_ENGINE_VERSION = '0.5.0';
export const MAX_EVENTS = 1000;
export const MAX_MONTHS_PER_COMMAND = 600;
export const MAX_COMMAND_LOG = 1000;
export const MAX_CHARACTERS = 32;
export const MAX_GOALS_PER_CHARACTER = 8;
export const MAX_COMPLETED_GOALS_PER_CHARACTER = 32;
export const MAX_RECENT_DECISIONS = 32;
export const MAX_EVENTS_PER_MONTH = 97;
export const M3_MAX_CHARACTER_RECORDS = 256;
export const M3_MAX_LIVING_CHARACTERS = 64;
export const M3_MAX_COMPLETED_TEACHINGS = M3_MAX_CHARACTER_RECORDS * (M3_MAX_CHARACTER_RECORDS - 1);
export const MAX_BIRTHS_PER_MONTH = 32;
export const MAX_RELATIONSHIPS = 8192;
export const MAX_MENTOR_LINKS = 8192;
export const MAX_MEMORIES_PER_CHARACTER = 64;
/** One first record per ordered pair, so 32 characters bound the projection at 992. */
export const MAX_COMPLETED_TEACHINGS = MAX_CHARACTERS * (MAX_CHARACTERS - 1);
const MAX_CHARACTER_RECORDS = 256;
export const MAX_MEMORIES = MAX_CHARACTER_RECORDS * MAX_MEMORIES_PER_CHARACTER;

const HASH = /^sha256:[0-9a-f]{64}$/;
const FACTOR = z.number().int().min(0).max(10000);
const ID = z.string().min(1).max(64);
const OBJECTIVE_ENVELOPE = {
  eventFormatVersion: z.literal(1),
  id: z.string().regex(/^evt_[0-9a-z]{6,32}$/),
  monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  sequence: z.number().int().min(1),
  participants: z.array(ID).max(32),
  causalRefs: z.array(z.string().regex(/^evt_[0-9a-z]{6,32}$/)).max(64),
  visibility: z.literal('objective'),
};
const M2_OBJECTIVE_ENVELOPE = { ...OBJECTIVE_ENVELOPE, eventFormatVersion: z.literal(2) };
const EVENT_ID = z.string().regex(/^evt_[0-9a-z]{6,32}$/);
const DIMENSION = z.number().int().min(-10000).max(10000);
const relationshipDimensionsSchema = z.object({
  trust: DIMENSION,
  affection: DIMENSION,
  fear: DIMENSION,
  obligation: DIMENSION,
  rivalry: DIMENSION,
}).strict();
export const RELATIONSHIP_DIMENSION_NAMES = ['trust', 'affection', 'fear', 'obligation', 'rivalry'] as const;

export const worldIdSchema = z.string().regex(/^world_[0-9a-f]{12}$/).brand<'WorldId'>();
export const actorIdSchema = z.string().regex(/^[a-z][a-z0-9]*_[a-z0-9]{3,32}$/).brand<'ActorId'>();
export const eventIdSchema = z.string().regex(/^evt_[0-9a-z]{6,32}$/).brand<'EventId'>();
export const commandIdSchema = z
  .string()
  .regex(/^[A-Za-z0-9][A-Za-z0-9._:#-]{0,159}$/, 'command id must be a short opaque token')
  .brand<'CommandId'>();

export type WorldId = z.infer<typeof worldIdSchema>;
export type ActorId = z.infer<typeof actorIdSchema>;
export type EventId = z.infer<typeof eventIdSchema>;
export type CommandId = z.infer<typeof commandIdSchema>;

/**
 * One directed relationship edge. The reverse direction is a separate record
 * and is never implied; a missing edge means every dimension is zero.
 */
export const relationshipSchema = relationshipDimensionsSchema
  .extend({
    fromId: actorIdSchema,
    toId: actorIdSchema,
    updatedMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
    lastEventId: z.string().regex(/^evt_[0-9a-z]{6,32}$/),
  })
  .strict()
  .refine((edge) => edge.fromId !== edge.toId, { message: 'relationship cannot be a self-edge' });
export type Relationship = z.infer<typeof relationshipSchema>;

/**
 * An event reference owned by a character. Memories point at durable objective
 * events; they never replace or delete the event history.
 */
export const memorySchema = z.object({
  ownerId: actorIdSchema,
  eventId: z.string().regex(/^evt_[0-9a-z]{6,32}$/),
  salience: z.number().int().min(0).max(10000),
  confidence: z.number().int().min(0).max(10000),
  recordedMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
}).strict();
export type Memory = z.infer<typeof memorySchema>;

/**
 * One ordered teacher-learner mentor link. The first successful course fixes
 * the link for the pair; later courses never replace its event or month.
 */
export const mentorLinkSchema = z.object({
  teacherId: actorIdSchema,
  learnerId: actorIdSchema,
  establishedMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  educationEventId: z.string().regex(/^evt_[0-9a-z]{6,32}$/),
}).strict().refine((link) => link.teacherId !== link.learnerId, { message: 'mentor link must name two characters' });
export type MentorLink = z.infer<typeof mentorLinkSchema>;

/**
 * Durable evidence that a teacher completed a course for a learner. The first
 * record per ordered pair survives rolling-window eviction and defines
 * disciple eligibility even when the mentor link was skipped at capacity.
 */
export const completedTeachingSchema = z.object({
  teacherId: actorIdSchema,
  learnerId: actorIdSchema,
  eventId: z.string().regex(/^evt_[0-9a-z]{6,32}$/),
  completedMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
}).strict().refine((record) => record.teacherId !== record.learnerId, { message: 'completed teaching must name two characters' });
export type CompletedTeaching = z.infer<typeof completedTeachingSchema>;

const legacyMonthAdvancedSchema = z
  .object({
    id: eventIdSchema,
    monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
    sequence: z.number().int().min(1),
    type: z.literal('month_advanced'),
    payload: z.object({
      year: z.number().int().min(1).max(9999),
      month: z.number().int().min(1).max(12),
      pulse: z.number().int().min(0).max(9999),
    }).strict(),
  })
  .strict();

const m1MonthAdvancedSchema = z.object({
  ...OBJECTIVE_ENVELOPE,
  type: z.literal('month_advanced'),
  payload: z.object({
    year: z.number().int().min(1).max(9999),
    month: z.number().int().min(1).max(12),
    pulse: z.number().int().min(0).max(9999),
  }).strict(),
}).strict();

const objectiveEventSchemas = [
  z.object({ ...OBJECTIVE_ENVELOPE, type: z.literal('character_initialized'), payload: z.object({ characterId: ID, templateId: ID }).strict() }).strict(),
  z.object({ ...OBJECTIVE_ENVELOPE, type: z.literal('goal_selected'), payload: z.object({ characterId: ID, goalId: ID, score: z.number().int().min(0).max(10000), reasonCodes: z.array(z.string().min(1)).max(8) }).strict() }).strict(),
  z.object({ ...OBJECTIVE_ENVELOPE, type: z.literal('activity_started'), payload: z.object({ characterId: ID, goalId: ID, activityId: ID, kind: z.enum(['train', 'travel']), targetId: ID }).strict() }).strict(),
  z.object({ ...OBJECTIVE_ENVELOPE, type: z.literal('skill_progressed'), payload: z.object({ characterId: ID, activityId: ID, skillId: ID, xpDelta: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), xpTotal: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) }).strict() }).strict(),
  z.object({ ...OBJECTIVE_ENVELOPE, type: z.literal('travel_edge_arrived'), payload: z.object({ characterId: ID, activityId: ID, edgeId: ID, fromLocationId: ID, toLocationId: ID }).strict() }).strict(),
  z.object({ ...OBJECTIVE_ENVELOPE, type: z.literal('activity_completed'), payload: z.object({ characterId: ID, activityId: ID, goalId: ID, outcome: z.literal('completed') }).strict() }).strict(),
  z.object({ ...OBJECTIVE_ENVELOPE, type: z.literal('goal_cycle_completed'), payload: z.object({ characterId: ID, templateGoalId: ID, completedGoalId: ID, nextGoalId: ID, cycleIndex: z.number().int().nonnegative() }).strict() }).strict(),
  z.object({ ...OBJECTIVE_ENVELOPE, type: z.literal('world_migrated'), payload: z.object({ sourceWorldId: ID, sourceChecksum: z.string().regex(HASH), sourceEngineVersion: z.string().min(1), sourceSchemaVersion: z.number().int().positive(), targetEngineVersion: z.string().min(1), targetSchemaVersion: z.number().int().positive() }).strict() }).strict(),
 ] as const;

const m2ObjectiveEventSchemas = [
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('character_born'), payload: z.object({ characterId: ID, templateId: ID, locationId: ID }).strict() }).strict(),
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('parentage_established'), payload: z.object({ childId: ID, biologicalParentIds: z.array(ID).max(2), socialParentIds: z.array(ID).max(4) }).strict() }).strict(),
  z.object({
    ...M2_OBJECTIVE_ENVELOPE,
    type: z.literal('relationship_changed'),
    payload: z.object({
      fromId: ID,
      toId: ID,
      before: relationshipDimensionsSchema,
      after: relationshipDimensionsSchema,
      causalEventIds: z.array(EVENT_ID).max(64),
    }).strict(),
  }).strict(),
  z.object({
    ...M2_OBJECTIVE_ENVELOPE,
    type: z.literal('relationship_effect_skipped'),
    payload: z.object({
      fromId: ID,
      toId: ID,
      dimensions: z.array(z.enum(RELATIONSHIP_DIMENSION_NAMES)).min(1),
      reason: z.literal('RELATIONSHIP_CAP'),
      sourceEventId: EVENT_ID,
    }).strict(),
  }).strict(),
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('education_started'), payload: z.object({ activityId: ID, teacherId: ID, learnerId: ID, skillId: ID, durationMonths: z.number().int().positive().max(1200) }).strict() }).strict(),
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('education_progressed'), payload: z.object({ activityId: ID, teacherId: ID, learnerId: ID, skillId: ID, xpDelta: z.number().int().positive().max(Number.MAX_SAFE_INTEGER), xpTotal: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER), remainingMonths: z.number().int().min(0).max(1200) }).strict() }).strict(),
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('education_completed'), payload: z.object({ activityId: ID, teacherId: ID, learnerId: ID, skillId: ID, outcome: z.enum(['completed', 'goal_reached']), goalId: ID }).strict() }).strict(),
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('mentor_link_skipped'), payload: z.object({ teacherId: ID, learnerId: ID, educationEventId: EVENT_ID, reason: z.literal('MENTOR_LINK_CAP') }).strict() }).strict(),
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('character_died'), payload: z.object({ characterId: ID, deathMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX), cause: z.literal('age'), cancelledGoalIds: z.array(ID).max(64), endedActivityIds: z.array(ID).max(64), wasFocused: z.boolean() }).strict() }).strict(),
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('activity_interrupted'), payload: z.object({ activityId: ID, actorId: ID, reason: z.enum(['teacher_died', 'learner_died']) }).strict() }).strict(),
  z.object({ ...M2_OBJECTIVE_ENVELOPE, type: z.literal('legacy_focus_changed'), payload: z.object({ previousId: ID.nullable(), currentId: ID.nullable(), reason: z.enum(['observer_selected', 'observer_cleared', 'succession', 'no_eligible_heir']) }).strict() }).strict(),
 ] as const;

const M3_BUDGET_CLASSES = [
  'inherited_pipeline', 'economy_monthly', 'contract_monthly', 'politics_monthly',
  'public_command', 'initialization', 'migration',
] as const;
type M3BudgetClass = typeof M3_BUDGET_CLASSES[number];
const M3_RESOURCE_IDS = [
  'shinobi-m3:resource-food', 'shinobi-m3:resource-materials', 'shinobi-m3:resource-currency',
] as const;
const M3_AMOUNT = z.number().int().min(0).max(1_000_000_000);
const M3_POSITIVE_AMOUNT = z.number().int().min(1).max(1_000_000_000);
export const m3ResourceIdSchema = z.enum(M3_RESOURCE_IDS);
const m3EntityRefSchema = z.object({
  kind: z.enum(['character', 'province', 'settlement', 'account', 'office', 'clan', 'contract', 'delegation']),
  id: ID,
}).strict();
export type M3EntityRef = z.infer<typeof m3EntityRefSchema>;
const m3Envelope = {
  eventFormatVersion: z.literal(3),
  id: eventIdSchema,
  monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  sequence: z.number().int().min(1),
  participants: z.array(m3EntityRefSchema).max(32),
  causalRefs: z.array(eventIdSchema).max(64),
  visibility: z.literal('objective'),
  budgetClass: z.enum(M3_BUDGET_CLASSES),
  commandExecutionId: commandIdSchema.nullable(),
};

function sortedIds(max: number) {
  return z.array(ID).max(max).refine(
    (ids) => ids.every((id, index) => index === 0 || compareStableIds(ids[index - 1]!, id) < 0),
    'IDs must be unique and sorted by stable ID',
  );
}

function m3Event<T extends z.ZodTypeAny, P extends z.ZodTypeAny>(
  type: T,
  payload: P,
  allowedClasses: readonly M3BudgetClass[],
) {
  return z.object({ ...m3Envelope, type, payload }).strict().superRefine((event, context) => {
    if (!allowedClasses.includes(event.budgetClass)) {
      context.addIssue({ code: 'custom', path: ['budgetClass'], message: 'Invalid budget class for event variant' });
    }
    const hasExecutionId = event.commandExecutionId !== null;
    const requiresExecutionId = event.budgetClass !== 'initialization' && event.budgetClass !== 'migration';
    if (hasExecutionId !== requiresExecutionId) {
      context.addIssue({ code: 'custom', path: ['commandExecutionId'], message: 'Only initialization and migration events may omit a command execution ID' });
    }
    try {
      if (new TextEncoder().encode(canonicalJson(event)).byteLength > 4096) {
        context.addIssue({ code: 'custom', message: 'Canonical M3 event exceeds 4,096 UTF-8 bytes' });
      }
    } catch {
      context.addIssue({ code: 'custom', message: 'M3 event cannot be canonically serialized' });
    }
  });
}

const m3WorldMigratedSchema = m3Event(z.literal('world_migrated'), z.object({
  sourceWorldId: worldIdSchema,
  sourceChecksum: z.string().regex(HASH),
  sourceEngineVersion: z.literal(ENGINE_VERSION),
  sourceSchemaVersion: z.literal(SCHEMA_VERSION),
  targetEngineVersion: z.literal('0.5.0'),
  targetSchemaVersion: z.literal(5),
  officeAssignments: z.array(z.object({ officeId: ID, characterId: ID }).strict()).max(6).refine(
    (items) => items.every((item, index) => index === 0 || compareStableIds(items[index - 1]!.officeId, item.officeId) < 0)
      && new Set(items.map((item) => item.characterId)).size === items.length,
    'Office assignments must be sorted by office ID with unique characters',
  ),
}).strict(), ['migration']);

const m3CharacterInitializedSchema = m3Event(z.literal('character_initialized'), z.object({
  characterId: ID,
  templateId: ID,
  clanId: ID.nullable(),
  officeMembershipOfficeIds: sortedIds(6),
}).strict(), ['initialization', 'migration', 'public_command']);

const m3CharacterBornSchema = m3Event(z.literal('character_born'), z.object({
  characterId: ID,
  biologicalParentIds: sortedIds(2),
  socialParentIds: sortedIds(4),
  affiliationParentId: ID.nullable(),
  inheritedClanId: ID.nullable(),
  inheritedOfficeMembershipOfficeIds: sortedIds(6),
}).strict().refine(
  (event) => event.affiliationParentId === null
    || [...event.biologicalParentIds, ...event.socialParentIds].includes(event.affiliationParentId),
  'Affiliation parent must be included in the biological or social parent list',
), ['public_command']);

const m3ParentageEstablishedSchema = m3Event(z.literal('parentage_established'), z.object({
  childCharacterId: ID,
  biologicalParentIds: z.array(ID).max(2),
  socialParentIds: z.array(ID).max(4),
}).strict(), ['public_command']);

const m3SettlementMonthSettledSchema = m3Event(z.literal('settlement_month_settled'), z.object({
  settlementId: ID,
  resources: z.array(z.object({
    resourceId: m3ResourceIdSchema,
    produced: M3_AMOUNT,
    requested: M3_AMOUNT,
    consumed: M3_AMOUNT,
    shortfall: M3_AMOUNT,
    balanceAfter: M3_AMOUNT,
  }).strict()).length(3).refine(
    (rows) => rows.every((row, index) => row.consumed <= row.requested
      && row.shortfall === row.requested - row.consumed
      && (index === 0 || compareStableIds(rows[index - 1]!.resourceId, row.resourceId) < 0)),
    'Resources must be sorted, unique and reconcile requested, consumed and shortfall',
  ),
}).strict(), ['economy_monthly']);

const m3ResourcesTransferredSchema = m3Event(z.literal('resources_transferred'), z.object({
  sourceAccountId: ID,
  destinationAccountId: ID,
  resourceId: m3ResourceIdSchema,
  requested: M3_POSITIVE_AMOUNT,
  transferred: M3_AMOUNT,
  shortfall: M3_AMOUNT,
  contractId: ID.nullable(),
  deliveryId: ID.nullable(),
  receiptFingerprint: z.string().regex(HASH).nullable(),
}).strict().refine((event) => event.sourceAccountId !== event.destinationAccountId
  && event.transferred <= event.requested
  && event.shortfall === event.requested - event.transferred
  && ((event.contractId === null && event.deliveryId === null && event.receiptFingerprint === null
      && event.transferred === event.requested && event.shortfall === 0)
    || (event.contractId !== null && event.deliveryId !== null && event.receiptFingerprint !== null)),
'Transfer endpoints, quantity and receipt fields must reconcile'), ['public_command', 'contract_monthly']);

const m3ContractObjectiveSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('reach_province'), targetProvinceId: ID }).strict(),
  z.object({ kind: z.literal('deliver_resource'), resourceId: m3ResourceIdSchema, quantity: M3_POSITIVE_AMOUNT, destinationAccountId: ID }).strict(),
]);

const m3ContractCreatedSchema = m3Event(z.literal('contract_created'), z.object({
  contractId: ID,
  issuerCharacterId: ID,
  issuerOfficeId: ID,
  issuerAccountId: ID,
  escrowAccountId: ID,
  objective: m3ContractObjectiveSchema,
  deadlineMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  rewardResourceId: m3ResourceIdSchema,
  rewardQuantity: M3_POSITIVE_AMOUNT,
}).strict(), ['public_command']);

const m3ContractAcceptedSchema = m3Event(z.literal('contract_accepted'), z.object({
  contractId: ID,
  recipientCharacterId: ID,
  rewardAccountId: ID,
}).strict(), ['public_command', 'contract_monthly']);

const m3ContractDeliveryProgressedSchema = m3Event(z.literal('contract_delivery_progressed'), z.object({
  contractId: ID,
  deliveryId: ID,
  requested: M3_POSITIVE_AMOUNT,
  transferred: M3_AMOUNT,
  shortfall: M3_AMOUNT,
  cumulativeDelivered: M3_AMOUNT,
}).strict().refine((event) => event.transferred <= event.requested
  && event.shortfall === event.requested - event.transferred,
'Delivery progress quantities must reconcile'), ['public_command', 'contract_monthly']);

const m3ContractCompletedSchema = m3Event(z.literal('contract_completed'), z.object({
  contractId: ID,
  outcome: z.literal('completed'),
  settledAmount: M3_AMOUNT,
  settledResourceId: m3ResourceIdSchema,
  issuerAccountId: ID,
  recipientCharacterId: ID,
  recipientAccountId: ID,
}).strict(), ['public_command', 'contract_monthly']);

const m3ContractFailedSchema = m3Event(z.literal('contract_failed'), z.object({
  contractId: ID,
  outcome: z.literal('failed'),
  reason: z.enum(['deadline', 'recipient_death']),
  settledAmount: M3_AMOUNT,
  settledResourceId: m3ResourceIdSchema,
  issuerAccountId: ID,
  recipientCharacterId: ID.nullable(),
  recipientAccountId: ID.nullable(),
}).strict().refine((event) => (event.recipientCharacterId === null) === (event.recipientAccountId === null)
  && (event.reason !== 'recipient_death' || event.recipientCharacterId !== null),
'Failed-contract recipient fields must agree with acceptance state'), ['contract_monthly']);

const m3ContractCancelledSchema = m3Event(z.literal('contract_cancelled'), z.object({
  contractId: ID,
  outcome: z.literal('cancelled'),
  reason: z.enum(['issuer_request', 'recipient_request']),
  cancelledByCharacterId: ID,
  settledAmount: M3_AMOUNT,
  settledResourceId: m3ResourceIdSchema,
  issuerAccountId: ID,
  recipientCharacterId: ID.nullable(),
  recipientAccountId: ID.nullable(),
}).strict().refine((event) => (event.recipientCharacterId === null) === (event.recipientAccountId === null)
  && (event.reason !== 'recipient_request' || event.recipientCharacterId !== null),
'Cancelled-contract recipient fields must agree with cancellation reason'), ['public_command']);

const m3ContractSettledSchema = m3Event(z.literal('contract_settled'), z.object({
  contractId: ID,
  outcome: z.enum(['completed', 'failed', 'cancelled']),
  amount: M3_AMOUNT,
  resourceId: m3ResourceIdSchema,
  sourceAccountId: ID,
  destinationAccountId: ID,
}).strict().refine((event) => event.sourceAccountId !== event.destinationAccountId, 'Settlement accounts must differ'), ['public_command', 'contract_monthly']);

const m3ControlledCharacterChangedSchema = m3Event(z.literal('controlled_character_changed'), z.object({
  previousCharacterId: ID,
  nextCharacterId: ID.nullable(),
  reason: z.literal('succession'),
}).strict(), ['politics_monthly']);

const m3OfficeVacatedSchema = m3Event(z.literal('office_vacated'), z.object({
  officeId: ID,
  previousHolderId: ID,
  reason: z.literal('holder_death'),
}).strict(), ['politics_monthly']);

const m3OfficeFilledSchema = m3Event(z.literal('office_filled'), z.object({
  officeId: ID,
  nextHolderId: ID,
  reason: z.literal('succession'),
}).strict(), ['politics_monthly']);

const m3DelegationPermissions = z.array(z.string()
  .regex(/^(?:account\.spend|contract\.issue):[a-z][a-z0-9:-]{0,63}$/)
  .max(128)).min(1).max(2).refine(
  (permissions) => permissions.every((permission, index) => index === 0 || compareStableIds(permissions[index - 1]!, permission) < 0),
  'Delegation permissions must be unique and sorted',
);
const m3DelegationBase = {
  delegationId: ID,
  officeId: ID,
  grantorId: ID,
  delegateId: ID,
  permissions: m3DelegationPermissions,
  expiresMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX).nullable(),
};
const m3DelegationGrantedSchema = m3Event(z.literal('delegation_granted'), z.object(m3DelegationBase).strict(), ['public_command']);
const m3DelegationRevokedSchema = m3Event(z.literal('delegation_revoked'), z.object({
  ...m3DelegationBase,
  reason: z.enum(['explicit', 'death', 'expiry']),
}).strict(), ['public_command', 'politics_monthly']).superRefine((event, context) => {
  const expectedClass = event.payload.reason === 'explicit' ? 'public_command' : 'politics_monthly';
  if (event.budgetClass !== expectedClass) {
    context.addIssue({ code: 'custom', path: ['budgetClass'], message: 'Delegation revocation class must match its trigger' });
  }
});

const m3ActivityInterruptedSchema = z.union([
  m3Event(z.literal('activity_interrupted'), z.object({
    activityId: ID,
    actorId: ID,
    reason: z.enum(['teacher_died', 'learner_died']),
  }).strict(), ['inherited_pipeline']),
  m3Event(z.literal('activity_interrupted'), z.object({
    activityId: ID,
    actorId: ID,
    reason: z.literal('CONTRACT_TERMINAL'),
    contractId: ID,
  }).strict(), ['public_command', 'contract_monthly']),
]);

function versionM2PayloadForM3<
  Type extends z.ZodTypeAny,
  Payload extends z.ZodTypeAny,
  Shape extends z.ZodRawShape & { type: Type; payload: Payload },
>(
  schema: z.ZodObject<Shape>,
  allowedClasses: readonly M3BudgetClass[],
) {
  return m3Event(schema.shape.type, schema.shape.payload, allowedClasses);
}

const [, m2GoalSelected, m2ActivityStarted, m2SkillProgressed,
  m2TravelEdgeArrived, m2ActivityCompleted, m2GoalCycleCompleted] = objectiveEventSchemas;
const [,, m2RelationshipChanged, m2RelationshipSkipped,
  m2EducationStarted, m2EducationProgressed, m2EducationCompleted, m2MentorLinkSkipped,
  m2CharacterDied, m2ActivityInterrupted, m2LegacyFocusChanged] = m2ObjectiveEventSchemas;

const m3InheritedEventSchemas = [
  versionM2PayloadForM3(m1MonthAdvancedSchema, ['inherited_pipeline']),
  versionM2PayloadForM3(m2GoalSelected, ['inherited_pipeline']),
  versionM2PayloadForM3(m2ActivityStarted, ['inherited_pipeline', 'contract_monthly', 'public_command']),
  versionM2PayloadForM3(m2SkillProgressed, ['inherited_pipeline']),
  versionM2PayloadForM3(m2TravelEdgeArrived, ['inherited_pipeline']),
  versionM2PayloadForM3(m2ActivityCompleted, ['inherited_pipeline']),
  versionM2PayloadForM3(m2GoalCycleCompleted, ['inherited_pipeline']),
  versionM2PayloadForM3(m2RelationshipChanged, ['inherited_pipeline']),
  versionM2PayloadForM3(m2RelationshipSkipped, ['inherited_pipeline']),
  versionM2PayloadForM3(m2EducationStarted, ['public_command']),
  versionM2PayloadForM3(m2EducationProgressed, ['inherited_pipeline']),
  versionM2PayloadForM3(m2EducationCompleted, ['inherited_pipeline']),
  versionM2PayloadForM3(m2MentorLinkSkipped, ['inherited_pipeline']),
  versionM2PayloadForM3(m2CharacterDied, ['inherited_pipeline']),
  versionM2PayloadForM3(m2ActivityInterrupted, ['inherited_pipeline']),
  versionM2PayloadForM3(m2LegacyFocusChanged, ['inherited_pipeline', 'public_command']),
] as const;

const m3ObjectiveEventSchemas = [
  m3WorldMigratedSchema,
  m3CharacterInitializedSchema,
  m3CharacterBornSchema,
  m3ParentageEstablishedSchema,
  m3SettlementMonthSettledSchema,
  m3ResourcesTransferredSchema,
  m3ContractCreatedSchema,
  m3ContractAcceptedSchema,
  m3ContractDeliveryProgressedSchema,
  m3ContractCompletedSchema,
  m3ContractFailedSchema,
  m3ContractCancelledSchema,
  m3ContractSettledSchema,
  m3ControlledCharacterChangedSchema,
  m3OfficeVacatedSchema,
  m3OfficeFilledSchema,
  m3DelegationGrantedSchema,
  m3DelegationRevokedSchema,
  m3ActivityInterruptedSchema,
];

const historicalWorldEventSchemaImpl = z.union([
  legacyMonthAdvancedSchema,
  m1MonthAdvancedSchema,
  ...objectiveEventSchemas,
  ...m2ObjectiveEventSchemas,
]);

const m3ArchiveEventSchemaImpl = z.union([
  legacyMonthAdvancedSchema,
  m1MonthAdvancedSchema,
  ...objectiveEventSchemas,
  ...m2ObjectiveEventSchemas,
  ...m3InheritedEventSchemas,
  ...m3ObjectiveEventSchemas,
]);

type HistoricalWorldEvent = z.infer<typeof legacyMonthAdvancedSchema>
  | z.infer<typeof m1MonthAdvancedSchema>
  | z.infer<(typeof objectiveEventSchemas)[number]>
  | z.infer<(typeof m2ObjectiveEventSchemas)[number]>;
type M3InheritedSourceEvent = Exclude<HistoricalWorldEvent, {
  type: 'character_initialized' | 'world_migrated' | 'character_born' | 'parentage_established'
}>;
type M3EnvelopeOutput = {
  eventFormatVersion: 3;
  id: z.infer<typeof eventIdSchema>;
  monthIndex: number;
  sequence: number;
  participants: Array<z.infer<typeof m3EntityRefSchema>>;
  causalRefs: Array<z.infer<typeof eventIdSchema>>;
  visibility: 'objective';
  budgetClass: M3BudgetClass;
  commandExecutionId: CommandId | null;
};
type VersionedM3Event<E> = E extends { type: infer Type; payload: infer Payload }
  ? Omit<E, 'eventFormatVersion' | 'id' | 'monthIndex' | 'sequence' | 'participants' | 'causalRefs' | 'visibility'>
    & M3EnvelopeOutput & { type: Type; payload: Payload }
  : never;
type M3NewEvent = z.infer<(typeof m3ObjectiveEventSchemas)[number]>;
export type WorldEvent = HistoricalWorldEvent;
export type M3WorldEvent = VersionedM3Event<M3InheritedSourceEvent> | M3NewEvent;
export type AnyWorldEvent = WorldEvent | M3WorldEvent;
export const worldEventSchema = historicalWorldEventSchemaImpl;
export const m3ArchiveEventSchema = m3ArchiveEventSchemaImpl as z.ZodType<AnyWorldEvent>;

const goalReasonSchema = z.enum([
  'GOAL_PROGRESS', 'GOAL_URGENCY', 'GOAL_FEASIBILITY', 'GOAL_CONTINUITY',
  'GOAL_STARVATION_OVERRIDE', 'TIE_SEEDED', 'NO_VALID_GOAL', 'NO_VALID_ACTION',
  'NO_ROUTE', 'ALREADY_AT_TARGET', 'INVALID_TARGET', 'ACTIVITY_ALREADY_ACTIVE',
]);

const goalFactorsSchema = z.object({
  progress: FACTOR,
  urgency: FACTOR,
  feasibility: FACTOR,
  continuity: FACTOR,
}).strict();
const actionFactorsSchema = z.object({
  goalFit: FACTOR,
  expectedProgress: FACTOR,
  durationCost: FACTOR,
  feasibility: FACTOR,
}).strict();

const goalCandidateSchema = z.object({
  goalId: ID,
  score: FACTOR,
  factors: goalFactorsSchema,
}).strict();
const actionCandidateSchema = z.object({
  actionId: ID,
  kind: z.enum(['train', 'travel']),
  targetId: ID,
  durationMonths: z.number().int().positive().max(1200),
  progressDelta: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  remainingGoal: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
  score: FACTOR,
  factors: actionFactorsSchema,
}).strict();

export const decisionEvidenceSchema = z.object({
  monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  weightsVersion: z.literal('m1-selector-v1'),
  goalCandidates: z.array(goalCandidateSchema).max(8),
  actionCandidates: z.array(actionCandidateSchema).max(8),
  selectedGoalId: ID,
  selectedActionId: ID.nullable(),
  selectedGoalCycleIndex: z.number().int().nonnegative(),
  selectedActionCycleIndex: z.number().int().nonnegative().nullable(),
  tieIndex: z.number().int().nonnegative().optional(),
  rngStateAfterTie: z.string().regex(/^[0-9a-f]{16}$/).optional(),
  reasonCodes: z.array(goalReasonSchema).max(8),
}).strict();

const skillMapSchema = z.record(ID, z.object({ xp: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER) }).strict()).superRefine((skills, context) => {
  if (Object.keys(skills).length > 16) context.addIssue({ code: 'custom', message: 'a character can have at most 16 skills' });
});

export const characterObjectSchema = z.object({
  characterId: actorIdSchema,
  templateId: ID,
  controller: z.literal('ai'),
  birthMonthIndex: z.number().int().min(-1200).max(MAX_MONTH_INDEX),
  ageMonths: z.number().int().nonnegative(),
  aptitudeBP: z.number().int().min(5000).max(15000),
  locationId: ID,
  attributes: z.record(ID, z.number().int().min(0).max(10000)),
  skills: skillMapSchema,
  goalIds: z.array(ID).max(8),
  activeActivityId: ID.nullable(),
  status: z.enum(['living', 'deceased']),
  deathMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX).nullable(),
  deathCause: z.literal('age').nullable(),
  recentDecisionIds: z.array(z.object({
    decisionId: ID,
    monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
    goalId: ID,
    actionId: ID,
  }).strict()).max(MAX_RECENT_DECISIONS),
  lastDecision: decisionEvidenceSchema.nullable(),
  heritableTraits: z.record(ID, z.tuple([
    z.number().int().min(0).max(15000),
    z.number().int().min(0).max(15000),
  ])),
}).strict();

export function refineCharacterGoals(
  character: { readonly status: 'living' | 'deceased'; readonly goalIds: readonly string[] },
  context: z.RefinementCtx,
): void {
  if (character.status === 'living' && (character.goalIds.length < 2 || character.goalIds.length > MAX_GOALS_PER_CHARACTER)) {
    context.addIssue({ code: 'custom', path: ['goalIds'], message: 'a living character must have 2 to 8 open goals' });
  }
  if (character.status === 'deceased' && character.goalIds.length !== 0) {
    context.addIssue({ code: 'custom', path: ['goalIds'], message: 'a deceased character must have no open goals' });
  }
}

export const characterSchema = characterObjectSchema.superRefine(refineCharacterGoals);

const trainingGoalSchema = z.object({
  goalId: ID,
  templateGoalId: ID,
  actorId: actorIdSchema,
  kind: z.literal('improve_skill'),
  targetId: ID,
  status: z.enum(['open', 'completed', 'cancelled']),
  cycleIndex: z.number().int().nonnegative(),
  cycleStartXp: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  progress: z.number().int().nonnegative().max(1_000_000_000),
  targetXP: z.number().int().positive().max(1_000_000_000),
  createdMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  waitMonths: z.number().int().min(0).max(1_000_000),
}).strict();
const travelGoalSchema = z.object({
  goalId: ID,
  templateGoalId: ID,
  actorId: actorIdSchema,
  kind: z.literal('reach_location'),
  targetId: ID,
  status: z.enum(['open', 'completed', 'cancelled']),
  cycleIndex: z.number().int().nonnegative(),
  cycleOffset: z.number().int().nonnegative(),
  progress: z.number().int().min(0).max(1),
  createdMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  waitMonths: z.number().int().min(0).max(1_000_000),
}).strict();
export const goalSchema = z.discriminatedUnion('kind', [trainingGoalSchema, travelGoalSchema]);

const activityCommon = {
  activityId: ID,
  actorId: actorIdSchema,
  goalId: ID,
  targetId: ID,
  startMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  durationMonths: z.number().int().positive().max(1200),
  remainingMonths: z.number().int().positive().max(1200),
  progress: z.number().int().nonnegative().max(1200),
  status: z.literal('active'),
  outcome: z.null(),
  interruptionPolicy: z.literal('none'),
  resourceReservations: z.array(z.never()).max(0),
};
export const activitySchema = z.discriminatedUnion('kind', [
  z.object({ ...activityCommon, kind: z.literal('train') }).strict(),
  z.object({
    ...activityCommon,
    kind: z.literal('travel'),
    edgeIds: z.array(ID).min(1).max(64),
    currentLegIndex: z.number().int().nonnegative().max(63),
    currentLegRemaining: z.number().int().positive().max(1200),
  }).strict(),
  z.object({
    ...activityCommon,
    kind: z.literal('teach'),
    teacherId: actorIdSchema,
    learnerId: actorIdSchema,
    startEventId: EVENT_ID,
  }).strict(),
]);

export const parentageSchema = z.object({
  childId: actorIdSchema,
  biologicalParentIds: z.array(actorIdSchema).max(2),
  socialParentIds: z.array(actorIdSchema).max(4),
  establishedMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
}).strict();
export type Parentage = z.infer<typeof parentageSchema>;

export const migrationSourceSchema = z.object({
  worldId: ID,
  archiveChecksum: z.string().regex(HASH),
  engineVersion: z.string().min(1),
  schemaVersion: z.number().int().positive(),
  contentManifestHash: z.string().regex(HASH),
}).strict();

export const commandLogEntrySchema = z.object({
  commandId: commandIdSchema,
  fingerprint: z.string().regex(HASH),
  revisionAfter: z.number().int().min(0),
  monthsAdvanced: z.number().int().min(0).max(MAX_MONTHS_PER_COMMAND),
}).strict();
export type CommandLogEntry = z.infer<typeof commandLogEntrySchema>;

const m3AmountSchema = z.number().int().min(0).max(1_000_000_000);
const m3SettlementSchema = z.object({ settlementId: ID, provinceId: ID, population: z.number().int().min(0).max(1_000_000_000) }).strict();
const m3AccountSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('settlement'), accountId: ID, settlementId: ID, resourceId: m3ResourceIdSchema, balance: m3AmountSchema }).strict(),
  z.object({ kind: z.literal('escrow'), accountId: ID, contractId: ID, resourceId: m3ResourceIdSchema, balance: z.number().int().min(1).max(1_000_000_000) }).strict(),
]);
const m3LedgerEntrySchema = z.object({
  entryId: ID,
  monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  accountId: ID,
  resourceId: m3ResourceIdSchema,
  delta: z.number().int().min(-1_000_000_000).max(1_000_000_000).refine((delta) => delta !== 0),
  reason: z.enum(['production', 'consumption', 'public_transfer', 'escrow_deposit', 'escrow_payment', 'escrow_refund', 'contract_delivery']),
  counterpartyAccountId: ID.nullable(),
  contractId: ID.nullable(),
  commandExecutionId: commandIdSchema.nullable(),
}).strict();
export const m3PoliticsSchema = z.object({
  controlledCharacterId: actorIdSchema.nullable(),
  provinceControlById: z.record(ID, ID.nullable()),
  settlementAuthorityById: z.record(ID, ID),
  clans: z.array(z.object({ clanId: ID }).strict()).max(2),
  clanMemberships: z.array(z.object({ clanId: ID, characterId: actorIdSchema, status: z.enum(['active', 'inactive']) }).strict()).max(M3_MAX_CHARACTER_RECORDS),
  memberships: z.array(z.object({ officeId: ID, characterId: actorIdSchema, status: z.enum(['active', 'inactive']) }).strict()).max(M3_MAX_CHARACTER_RECORDS * 6),
  offices: z.array(z.object({ officeId: ID, settlementId: ID, holderId: actorIdSchema.nullable(), mutuallyExclusiveGroupId: ID }).strict()).length(6),
  delegations: z.array(z.object({
    delegationId: ID,
    officeId: ID,
    grantorId: actorIdSchema,
    delegateId: actorIdSchema,
    permissions: z.array(z.string().regex(/^(?:account\.spend|contract\.issue):[a-z][a-z0-9:-]{0,63}$/)).min(1).max(2),
    expiresMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX).nullable(),
  }).strict()).max(64),
}).strict();
const m3ActiveContractSchema = z.object({
  contractId: ID,
  issuerCharacterId: actorIdSchema,
  issuerOfficeId: ID,
  issuerAccountId: ID,
  recipientCharacterId: actorIdSchema.nullable(),
  recipientRewardAccountId: ID.nullable(),
  escrowAccountId: ID,
  objective: m3ContractObjectiveSchema,
  deadlineMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  rewardResourceId: m3ResourceIdSchema,
  rewardQuantity: z.number().int().min(1).max(1_000_000_000),
  status: z.enum(['open', 'accepted']),
  deliveredQuantity: m3AmountSchema,
}).strict().refine((contract) => (contract.status === 'open') === (contract.recipientCharacterId === null)
  && (contract.status === 'open') === (contract.recipientRewardAccountId === null), 'Contract acceptance fields must match status');

export const M3_REACH_PROVINCE_GOAL = z.object({
  goalId: ID,
  templateGoalId: ID,
  actorId: actorIdSchema,
  kind: z.literal('reach_province'),
  targetProvinceId: ID,
  contractId: ID,
  status: z.enum(['open', 'completed', 'cancelled']),
  cycleIndex: z.number().int().nonnegative(),
  progress: z.number().int().min(0).max(1),
  createdMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  waitMonths: z.number().int().min(0).max(1_000_000),
}).strict();
export const M3_BOUND_TRAVEL_ACTIVITY = z.object({
  activityId: ID,
  actorId: actorIdSchema,
  goalId: ID,
  targetId: ID,
  startMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
  durationMonths: z.number().int().positive().max(1200),
  remainingMonths: z.number().int().positive().max(1200),
  progress: z.number().int().nonnegative().max(1200),
  status: z.literal('active'),
  outcome: z.null(),
  interruptionPolicy: z.literal('contract_terminal'),
  resourceReservations: z.array(z.never()).max(0),
  kind: z.literal('travel'),
  edgeIds: z.array(ID).min(1).max(64),
  currentLegIndex: z.number().int().nonnegative().max(63),
  currentLegRemaining: z.number().int().positive().max(1200),
  contractId: ID,
}).strict();

const worldStateObjectSchema = z.object({
  schemaVersion: z.literal(SCHEMA_VERSION),
  engineVersion: z.literal(ENGINE_VERSION),
  worldId: worldIdSchema,
  seed: z.string().min(1).max(128),
  clock: z.object({ monthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX) }).strict(),
  revision: z.number().int().nonnegative(),
  tickCount: z.number().int().nonnegative(),
  controllerId: actorIdSchema,
  content: contentManifestSchema,
  rng: rngSnapshotSchema,
  eventSequence: z.number().int().nonnegative(),
  events: z.array(worldEventSchema).max(MAX_EVENTS),
  commandLog: z.array(commandLogEntrySchema).max(MAX_COMMAND_LOG),
  diagnostics: z.object({ lastPulse: z.number().int().min(0).max(9999), eventsDropped: z.number().int().nonnegative() }).strict(),
  characters: z.array(characterSchema).max(MAX_CHARACTERS),
  goals: z.array(goalSchema).max(MAX_CHARACTERS * (MAX_GOALS_PER_CHARACTER + MAX_COMPLETED_GOALS_PER_CHARACTER)),
  activities: z.array(activitySchema).max(MAX_CHARACTERS),
  focusCharacterId: actorIdSchema.nullable(),
  parentage: z.array(parentageSchema).max(MAX_CHARACTERS),
  relationships: z.array(relationshipSchema).max(MAX_RELATIONSHIPS),
  memories: z.array(memorySchema).max(MAX_MEMORIES),
  mentorLinks: z.array(mentorLinkSchema).max(MAX_MENTOR_LINKS),
  completedTeachings: z.array(completedTeachingSchema).max(MAX_COMPLETED_TEACHINGS),
  archiveFloorSequence: z.number().int().min(1),
  legacyEventsUnavailable: z.number().int().nonnegative(),
  migrationSource: migrationSourceSchema.optional(),
}).strict();

export type RefinementCharacter = Omit<Character, 'deathCause'>;
export type RefinementGoal = z.infer<typeof goalSchema> | z.infer<typeof M3_REACH_PROVINCE_GOAL>;
export type RefinementActivity = z.infer<typeof activitySchema> | z.infer<typeof M3_BOUND_TRAVEL_ACTIVITY>;

type WorldStateReferenceFields = {
  readonly characters: readonly RefinementCharacter[];
  readonly relationships: readonly z.infer<typeof relationshipSchema>[];
  readonly memories: readonly z.infer<typeof memorySchema>[];
  readonly mentorLinks: readonly z.infer<typeof mentorLinkSchema>[];
  readonly completedTeachings: readonly z.infer<typeof completedTeachingSchema>[];
};

export function refineWorldStateReferences(state: WorldStateReferenceFields, ctx: z.RefinementCtx): void {
  const characterIds = new Set(state.characters.map((character) => character.characterId));
  state.relationships.forEach((edge, index) => {
    for (const [field, endpoint] of [['fromId', edge.fromId], ['toId', edge.toId]] as const) {
      if (!characterIds.has(endpoint)) {
        ctx.addIssue({ code: 'custom', path: ['relationships', index, field], message: `relationship names an unknown endpoint ${endpoint}` });
      }
    }
  });
  state.memories.forEach((memory, index) => {
    if (!characterIds.has(memory.ownerId)) {
      ctx.addIssue({ code: 'custom', path: ['memories', index, 'ownerId'], message: `memory names an unknown owner ${memory.ownerId}` });
    }
  });
  state.mentorLinks.forEach((link, index) => {
    for (const [field, endpoint] of [['teacherId', link.teacherId], ['learnerId', link.learnerId]] as const) {
      if (!characterIds.has(endpoint)) {
        ctx.addIssue({ code: 'custom', path: ['mentorLinks', index, field], message: `mentor link names an unknown endpoint ${endpoint}` });
      }
    }
  });
  const completedTeachingPairs = new Set<string>();
  state.completedTeachings.forEach((record, index) => {
    const pair = `${record.teacherId}->${record.learnerId}`;
    if (completedTeachingPairs.has(pair)) {
      ctx.addIssue({ code: 'custom', path: ['completedTeachings', index], message: `duplicate completed teaching ${pair}` });
    }
    completedTeachingPairs.add(pair);
    for (const [field, endpoint] of [['teacherId', record.teacherId], ['learnerId', record.learnerId]] as const) {
      if (!characterIds.has(endpoint)) {
        ctx.addIssue({ code: 'custom', path: ['completedTeachings', index, field], message: `completed teaching names an unknown endpoint ${endpoint}` });
      }
    }
  });
}

export function refineM3ParentageReferences(
  state: {
    readonly clock: { monthIndex: number };
    readonly characters: readonly RefinementCharacter[];
    readonly parentage: readonly z.infer<typeof parentageSchema>[];
  },
  context: z.RefinementCtx,
): void {
  const characterIds = new Set(state.characters.map((character) => character.characterId));
  const children = new Set<string>();
  const biologicalParentsByChild = new Map<string, readonly string[]>();
  state.parentage.forEach((record, index) => {
    if (children.has(record.childId)) {
      context.addIssue({ code: 'custom', path: ['parentage', index, 'childId'], message: `duplicate parentage for ${record.childId}` });
    }
    children.add(record.childId);
    if (!characterIds.has(record.childId)) {
      context.addIssue({ code: 'custom', path: ['parentage', index, 'childId'], message: `parentage names an unknown child ${record.childId}` });
    }
    if (record.establishedMonthIndex > state.clock.monthIndex) {
      context.addIssue({ code: 'custom', path: ['parentage', index, 'establishedMonthIndex'], message: 'parentage cannot be established after the current month' });
    }
    biologicalParentsByChild.set(record.childId, record.biologicalParentIds);
    for (const [field, parentIds] of [
      ['biologicalParentIds', record.biologicalParentIds],
      ['socialParentIds', record.socialParentIds],
    ] as const) {
      parentIds.forEach((parentId, parentIndex) => {
        if (!characterIds.has(parentId)) {
          context.addIssue({ code: 'custom', path: ['parentage', index, field, parentIndex], message: `parentage names an unknown parent ${parentId}` });
        }
        if (parentId === record.childId) {
          context.addIssue({ code: 'custom', path: ['parentage', index, field, parentIndex], message: 'parentage cannot name the child as its own parent' });
        }
      });
    }
  });

  const visiting = new Set<string>();
  const visited = new Set<string>();
  const hasCycle = (characterId: string): boolean => {
    if (visiting.has(characterId)) return true;
    if (visited.has(characterId)) return false;
    visiting.add(characterId);
    for (const parentId of biologicalParentsByChild.get(characterId) ?? []) {
      if (hasCycle(parentId)) return true;
    }
    visiting.delete(characterId);
    visited.add(characterId);
    return false;
  };
  if ([...biologicalParentsByChild.keys()].some(hasCycle)) {
    context.addIssue({ code: 'custom', path: ['parentage'], message: 'biological parentage cannot contain an ancestry cycle' });
  }
}

export function refineM3InheritedHistory(
  state: {
    readonly clock: { monthIndex: number };
    readonly relationships: readonly z.infer<typeof relationshipSchema>[];
    readonly memories: readonly z.infer<typeof memorySchema>[];
    readonly mentorLinks: readonly z.infer<typeof mentorLinkSchema>[];
    readonly completedTeachings: readonly z.infer<typeof completedTeachingSchema>[];
  },
  context: z.RefinementCtx,
): void {
  const memoryCounts = new Map<string, number>();
  state.relationships.forEach((edge, index) => {
    if (edge.updatedMonthIndex > state.clock.monthIndex) {
      context.addIssue({ code: 'custom', path: ['relationships', index, 'updatedMonthIndex'], message: 'relationship cannot be updated after the current month' });
    }
  });
  state.memories.forEach((memory, index) => {
    if (memory.recordedMonthIndex > state.clock.monthIndex) {
      context.addIssue({ code: 'custom', path: ['memories', index, 'recordedMonthIndex'], message: 'memory cannot be recorded after the current month' });
    }
    const count = (memoryCounts.get(memory.ownerId) ?? 0) + 1;
    memoryCounts.set(memory.ownerId, count);
    if (count > MAX_MEMORIES_PER_CHARACTER) {
      context.addIssue({ code: 'custom', path: ['memories', index, 'ownerId'], message: `character exceeds ${MAX_MEMORIES_PER_CHARACTER} retained memories` });
    }
  });
  state.mentorLinks.forEach((link, index) => {
    if (link.establishedMonthIndex > state.clock.monthIndex) {
      context.addIssue({ code: 'custom', path: ['mentorLinks', index, 'establishedMonthIndex'], message: 'mentor link cannot be established after the current month' });
    }
  });
  state.completedTeachings.forEach((record, index) => {
    if (record.completedMonthIndex > state.clock.monthIndex) {
      context.addIssue({ code: 'custom', path: ['completedTeachings', index, 'completedMonthIndex'], message: 'completed teaching cannot be recorded after the current month' });
    }
  });
}

export function refineM3GoalActivityReferences(
  state: {
    readonly characters: readonly RefinementCharacter[];
    readonly goals: readonly RefinementGoal[];
    readonly activities: readonly RefinementActivity[];
  },
  context: z.RefinementCtx,
): void {
  const charactersById = new Map(state.characters.map((character) => [character.characterId, character]));
  const goalsById = new Map<string, (typeof state.goals)[number]>();
  state.goals.forEach((goal, index) => {
    if (goalsById.has(goal.goalId)) {
      context.addIssue({ code: 'custom', path: ['goals', index, 'goalId'], message: `duplicate goal ${goal.goalId}` });
    }
    goalsById.set(goal.goalId, goal);
    if (!charactersById.has(goal.actorId)) {
      context.addIssue({ code: 'custom', path: ['goals', index, 'actorId'], message: `goal names an unknown actor ${goal.actorId}` });
    }
  });

  const openGoalIdsByActor = new Map<string, string[]>();
  for (const goal of state.goals) {
    if (goal.status !== 'open') continue;
    const ids = openGoalIdsByActor.get(goal.actorId) ?? [];
    ids.push(goal.goalId);
    openGoalIdsByActor.set(goal.actorId, ids);
  }
  state.characters.forEach((character, index) => {
    const expected = [...(openGoalIdsByActor.get(character.characterId) ?? [])].sort(compareStableIds);
    const actual = [...character.goalIds].sort(compareStableIds);
    if (actual.length !== expected.length || actual.some((goalId, goalIndex) => goalId !== expected[goalIndex])) {
      context.addIssue({ code: 'custom', path: ['characters', index, 'goalIds'], message: 'Character goal IDs must match its open goal records' });
    }
  });

  const activitiesById = new Map<string, (typeof state.activities)[number]>();
  const activeActors = new Set<string>();
  state.activities.forEach((activity, index) => {
    if (activitiesById.has(activity.activityId)) {
      context.addIssue({ code: 'custom', path: ['activities', index, 'activityId'], message: `duplicate activity ${activity.activityId}` });
    }
    activitiesById.set(activity.activityId, activity);
    const actor = charactersById.get(activity.actorId);
    const goal = goalsById.get(activity.goalId);
    if (!actor || actor.activeActivityId !== activity.activityId) {
      context.addIssue({ code: 'custom', path: ['activities', index, 'actorId'], message: 'Activity must match its actor activeActivityId' });
    }
    if (!goal || goal.actorId !== activity.actorId || goal.status !== 'open') {
      context.addIssue({ code: 'custom', path: ['activities', index, 'goalId'], message: 'Activity must reference an open goal belonging to its actor' });
    }
    if (activeActors.has(activity.actorId)) {
      context.addIssue({ code: 'custom', path: ['activities', index, 'actorId'], message: 'Character may have only one active activity' });
    }
    activeActors.add(activity.actorId);
    if (activity.kind === 'teach') {
      const teacher = charactersById.get(activity.teacherId);
      if (activity.learnerId !== activity.actorId || !teacher || teacher.activeActivityId !== activity.activityId
        || teacher.status !== 'living' || actor?.status !== 'living' || teacher.locationId !== actor.locationId) {
        context.addIssue({ code: 'custom', path: ['activities', index], message: 'Teaching activity must match its living, co-located teacher and learner' });
      }
      if (activeActors.has(activity.teacherId)) {
        context.addIssue({ code: 'custom', path: ['activities', index, 'teacherId'], message: 'Character may have only one active activity' });
      }
      activeActors.add(activity.teacherId);
    }
  });
  state.characters.forEach((character, index) => {
    const activity = character.activeActivityId === null ? undefined : activitiesById.get(character.activeActivityId);
    if (character.activeActivityId !== null && !activity) {
      context.addIssue({ code: 'custom', path: ['characters', index, 'activeActivityId'], message: 'Character references an unknown active activity' });
    } else if (activity && activity.actorId !== character.characterId
      && !(activity.kind === 'teach' && activity.teacherId === character.characterId)) {
      context.addIssue({ code: 'custom', path: ['characters', index, 'activeActivityId'], message: "Character cannot reference another character's activity" });
    }
  });
}

export const worldStateSchema = worldStateObjectSchema.superRefine(refineWorldStateReferences);

export type M3PoliticsRefinementOptions = {
  /** M4 callers supply the pinned office-to-combat-province overlay; M3 omits it. */
  readonly officeProvinceById?: ReadonlyMap<string, string>;
};

export function refineM3PoliticsReferences(
  state: {
    readonly clock: { monthIndex: number };
    readonly characters: readonly RefinementCharacter[];
    readonly politics: z.infer<typeof m3PoliticsSchema>;
    readonly economy: { readonly settlements: readonly z.infer<typeof m3SettlementSchema>[] };
  },
  context: z.RefinementCtx,
  options?: M3PoliticsRefinementOptions,
): void {
  const characterById = new Map(state.characters.map((character) => [character.characterId, character]));
  const clanIds = new Set(state.politics.clans.map((clan) => clan.clanId));
  const officeById = new Map(state.politics.offices.map((office) => [office.officeId, office]));
  const settlementIds = new Set(state.economy.settlements.map((settlement) => settlement.settlementId));
  const addIssue = (path: (string | number)[], message: string) => context.addIssue({ code: 'custom', path, message });
  const hasUnique = (ids: readonly string[]) => new Set(ids).size === ids.length;

  if (!hasUnique(state.politics.clans.map((clan) => clan.clanId))) addIssue(['politics', 'clans'], 'clan IDs must be unique');
  if (!hasUnique(state.politics.offices.map((office) => office.officeId))) addIssue(['politics', 'offices'], 'office IDs must be unique');
  if (!hasUnique(state.politics.offices.map((office) => office.settlementId))) addIssue(['politics', 'offices'], 'each settlement may have only one authority office');
  if (state.politics.controlledCharacterId !== null
    && characterById.get(state.politics.controlledCharacterId)?.status !== 'living') {
    addIssue(['politics', 'controlledCharacterId'], 'controlled character must be living');
  }

  const authorityEntries = Object.entries(state.politics.settlementAuthorityById);
  if (authorityEntries.length !== settlementIds.size || authorityEntries.some(([settlementId, officeId]) =>
    !settlementIds.has(settlementId) || officeById.get(officeId)?.settlementId !== settlementId)) {
    addIssue(['politics', 'settlementAuthorityById'], 'settlement authority must map each settlement to its matching office');
  }
  if (state.politics.offices.some((office) => !settlementIds.has(office.settlementId))) {
    addIssue(['politics', 'offices'], 'authority office names an unknown settlement');
  }
  for (const [provinceId, clanId] of Object.entries(state.politics.provinceControlById)) {
    if (clanId !== null && !clanIds.has(clanId)) {
      addIssue(['politics', 'provinceControlById', provinceId], `province names an unknown controlling clan ${clanId}`);
    }
  }

  const membershipKeys = state.politics.memberships.map(({ officeId, characterId }) => `${officeId}\u0000${characterId}`);
  if (!hasUnique(membershipKeys)) addIssue(['politics', 'memberships'], 'office memberships must be unique by office and character');
  state.politics.memberships.forEach((membership, index) => {
    if (!officeById.has(membership.officeId)) addIssue(['politics', 'memberships', index, 'officeId'], 'membership names an unknown office');
    if (!characterById.has(membership.characterId)) addIssue(['politics', 'memberships', index, 'characterId'], 'membership names an unknown character');
  });

  const holdersByGroup = new Map<string, Set<string>>();
  state.politics.offices.forEach((office, index) => {
    if (office.holderId === null) return;
    if (characterById.get(office.holderId)?.status !== 'living') {
      addIssue(['politics', 'offices', index, 'holderId'], 'office holder must be a living character');
    }
    if (!state.politics.memberships.some((membership) => membership.officeId === office.officeId
      && membership.characterId === office.holderId && membership.status === 'active')) {
      addIssue(['politics', 'offices', index, 'holderId'], 'office holder must have active membership in its authority');
    }
    const groupHolders = holdersByGroup.get(office.mutuallyExclusiveGroupId) ?? new Set<string>();
    if (groupHolders.has(office.holderId)) {
      addIssue(['politics', 'offices', index, 'holderId'], 'character holds mutually exclusive offices');
    }
    groupHolders.add(office.holderId);
    holdersByGroup.set(office.mutuallyExclusiveGroupId, groupHolders);
  });

  const clanMembershipKeys = state.politics.clanMemberships.map(({ clanId, characterId }) => `${clanId}\u0000${characterId}`);
  if (!hasUnique(clanMembershipKeys)) addIssue(['politics', 'clanMemberships'], 'clan memberships must be unique by clan and character');
  const activeClanByCharacter = new Set<string>();
  state.politics.clanMemberships.forEach((membership, index) => {
    if (!clanIds.has(membership.clanId)) addIssue(['politics', 'clanMemberships', index, 'clanId'], 'membership names an unknown clan');
    if (!characterById.has(membership.characterId)) addIssue(['politics', 'clanMemberships', index, 'characterId'], 'membership names an unknown character');
    if (membership.status === 'active') {
      if (activeClanByCharacter.has(membership.characterId)) {
        addIssue(['politics', 'clanMemberships', index], 'character may have only one active clan membership');
      }
      activeClanByCharacter.add(membership.characterId);
    }
  });

  const delegationKeys = state.politics.delegations.map(({ officeId, delegateId }) => `${officeId}\u0000${delegateId}`);
  if (!hasUnique(delegationKeys)) addIssue(['politics', 'delegations'], 'delegations must be unique by office and delegate');
  if (!hasUnique(state.politics.delegations.map(({ delegationId }) => delegationId))) {
    addIssue(['politics', 'delegations'], 'delegation IDs must be unique');
  }
  state.politics.delegations.forEach((delegation, index) => {
    const office = officeById.get(delegation.officeId);
    if (!office || office.holderId !== delegation.grantorId) {
      addIssue(['politics', 'delegations', index, 'grantorId'], 'delegation grantor must hold its office');
    }
    if (characterById.get(delegation.grantorId)?.status !== 'living'
      || characterById.get(delegation.delegateId)?.status !== 'living'
      || delegation.grantorId === delegation.delegateId) {
      addIssue(['politics', 'delegations', index], 'delegation parties must be distinct living characters');
    }
    if (delegation.expiresMonthIndex !== null && delegation.expiresMonthIndex < state.clock.monthIndex) {
      addIssue(['politics', 'delegations', index, 'expiresMonthIndex'], 'expired delegation must be removed before commit');
    }
    const allowed = office ? new Set([
      `account.spend:${office.settlementId}`,
      `contract.issue:${office.settlementId}`,
    ]) : new Set<string>();
    if (office && options?.officeProvinceById) {
      const combatProvinceId = options.officeProvinceById.get(office.officeId);
      if (combatProvinceId !== undefined) allowed.add(`combat.command:${combatProvinceId}`);
    }
    if (!hasUnique(delegation.permissions) || delegation.permissions.some((permission) => !allowed.has(permission))) {
      addIssue(['politics', 'delegations', index, 'permissions'], 'delegation permissions must be unique and within its office settlement scope');
    }
  });
}

export const m3WorldStateObjectSchema = worldStateObjectSchema.extend({
  schemaVersion: z.literal(M3_SCHEMA_VERSION),
  engineVersion: z.literal(M3_ENGINE_VERSION),
  events: z.array(m3ArchiveEventSchema).max(MAX_EVENTS),
  characters: z.array(characterSchema).max(M3_MAX_CHARACTER_RECORDS),
  goals: z.array(z.union([goalSchema, M3_REACH_PROVINCE_GOAL])).max(8_704),
  activities: z.array(z.union([activitySchema, M3_BOUND_TRAVEL_ACTIVITY])).max(64),
  parentage: z.array(parentageSchema).max(M3_MAX_CHARACTER_RECORDS),
  relationships: z.array(relationshipSchema).max(MAX_RELATIONSHIPS),
  memories: z.array(memorySchema).max(M3_MAX_CHARACTER_RECORDS * MAX_MEMORIES_PER_CHARACTER),
  mentorLinks: z.array(mentorLinkSchema).max(MAX_MENTOR_LINKS),
  completedTeachings: z.array(completedTeachingSchema).max(M3_MAX_COMPLETED_TEACHINGS),
  origin: z.union([z.literal('new'), z.string().regex(/^migrated:[0-9a-f]{64}$/)]),
  politics: m3PoliticsSchema,
  economy: z.object({
    settlements: z.array(m3SettlementSchema).length(6),
    accounts: z.array(m3AccountSchema).max(66),
    ledgerCheckpoint: z.object({
      throughMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX).nullable(),
      throughSequence: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      balancesByAccountId: z.record(ID, m3AmountSchema),
    }).strict(),
    ledger: z.array(m3LedgerEntrySchema).max(936),
    ledgerSequence: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  }).strict(),
  contracts: z.array(m3ActiveContractSchema).max(48),
  contractFactsStartSequence: z.number().int().min(1),
  currentMonthEventCount: z.number().int().min(0).max(1_000),
  currentMonthBirthCount: z.number().int().min(0).max(MAX_BIRTHS_PER_MONTH),
  currentMonthCommandExecutionIds: z.array(commandIdSchema).max(64).refine(
    (ids) => ids.every((id, index) => index === 0 || compareStableIds(ids[index - 1]!, id) < 0),
    'Command execution IDs must be unique and sorted by stable ID',
  ),
});

export type M3WorldStateObject = z.infer<typeof m3WorldStateObjectSchema>;

export type RefinementEvent = {
  readonly eventFormatVersion?: number | undefined;
  readonly id: string;
  readonly monthIndex: number;
  readonly sequence: number;
  readonly type: string;
  readonly commandExecutionId?: string | null | undefined;
};

export type WorldStateRefinementInput<E extends RefinementEvent> = Omit<
  M3WorldStateObject,
  'events' | 'characters' | 'schemaVersion' | 'engineVersion'
> & {
  readonly schemaVersion: number;
  readonly engineVersion: string;
  readonly events: readonly E[];
  readonly characters: readonly RefinementCharacter[];
};

export type M3WorldStateRefinementOptions = {
  /** M4 passes its larger rolling window; M3 keeps the frozen 1,000-event cap. */
  readonly maxEvents?: number;
  /** Whether an event at or after the contract fact boundary uses an allowed format. */
  readonly isAllowedHistoricalEvent?: (event: RefinementEvent) => boolean;
  /** Whether the event's command execution id counts toward the current month. */
  readonly countsCommandExecution?: (event: RefinementEvent) => boolean;
  /** M4 callers supply the pinned office-to-combat-province overlay; M3 omits it. */
  readonly officeProvinceById?: ReadonlyMap<string, string>;
};

export function refineM3WorldState<E extends RefinementEvent>(
  state: WorldStateRefinementInput<E>,
  context: z.RefinementCtx,
  options: M3WorldStateRefinementOptions = {},
): void {
  refineWorldStateReferences(state, context);
  refineM3ParentageReferences(state, context);
  refineM3InheritedHistory(state, context);
  refineM3GoalActivityReferences(state, context);
  const relationshipPairs = new Set<string>();
  state.relationships.forEach((edge, index) => {
    const pair = `${edge.fromId}->${edge.toId}`;
    if (relationshipPairs.has(pair)) {
      context.addIssue({ code: 'custom', path: ['relationships', index], message: `duplicate relationship ${pair}` });
    }
    relationshipPairs.add(pair);
  });
  const mentorPairs = new Set<string>();
  state.mentorLinks.forEach((link, index) => {
    const pair = `${link.teacherId}->${link.learnerId}`;
    if (mentorPairs.has(pair)) {
      context.addIssue({ code: 'custom', path: ['mentorLinks', index], message: `duplicate mentor link ${pair}` });
    }
    mentorPairs.add(pair);
  });
  refineM3PoliticsReferences(state, context, { officeProvinceById: options.officeProvinceById });
  if (state.tickCount !== state.clock.monthIndex) {
    context.addIssue({ code: 'custom', path: ['tickCount'], message: 'Tick count must match the M3 month index' });
  }
  for (const [index, character] of state.characters.entries()) {
    if (character.ageMonths !== state.clock.monthIndex - character.birthMonthIndex
      || character.birthMonthIndex > state.clock.monthIndex) {
      context.addIssue({ code: 'custom', path: ['characters', index, 'ageMonths'], message: 'Character age must match its birth month and the M3 month index' });
    }
  }
  const livingCount = state.characters.filter((character) => character.status === 'living').length;
  if (livingCount > M3_MAX_LIVING_CHARACTERS) {
    context.addIssue({ code: 'custom', path: ['characters'], message: `M3 allows at most ${M3_MAX_LIVING_CHARACTERS} living characters` });
  }
  if (state.archiveFloorSequence > state.contractFactsStartSequence) {
    context.addIssue({ code: 'custom', path: ['archiveFloorSequence'], message: 'Archive floor must not pass the contract fact start sequence' });
  }
  if (state.contractFactsStartSequence > state.eventSequence) {
    context.addIssue({ code: 'custom', path: ['contractFactsStartSequence'], message: 'Contract fact start sequence must not exceed the event head' });
  }
  if (state.origin === 'new' && state.contractFactsStartSequence !== 1) {
    context.addIssue({ code: 'custom', path: ['contractFactsStartSequence'], message: 'New-world contract facts start at the first initialization event' });
  }
  const firstRetainedSequence = state.eventSequence - state.events.length + 1;
  const isAllowedHistoricalEvent = options.isAllowedHistoricalEvent
    ?? ((event: RefinementEvent) => event.eventFormatVersion === 3);
  let previousEventMonth = -1;
  for (const [index, event] of state.events.entries()) {
    if (event.sequence >= state.contractFactsStartSequence && !isAllowedHistoricalEvent(event)) {
      context.addIssue({ code: 'custom', path: ['events', index], message: 'M2 events cannot follow the M3 fact boundary' });
    }
    if (event.sequence !== firstRetainedSequence + index) {
      context.addIssue({ code: 'custom', path: ['events', index, 'sequence'], message: 'Retained events must be contiguous and ordered' });
    }
    if (event.id !== formatSequenceId('evt', event.sequence)) {
      context.addIssue({ code: 'custom', path: ['events', index, 'id'], message: 'Event ID must match its sequence' });
    }
    if (event.monthIndex < previousEventMonth || event.monthIndex > state.clock.monthIndex) {
      context.addIssue({ code: 'custom', path: ['events', index, 'monthIndex'], message: 'Event months must be ordered and no later than the current month' });
    }
    previousEventMonth = event.monthIndex;
  }
  if (state.legacyEventsUnavailable !== state.archiveFloorSequence - 1) {
    context.addIssue({ code: 'custom', path: ['legacyEventsUnavailable'], message: 'Unavailable legacy history must match the archive floor' });
  }
  const availableEvents = Math.max(0, state.eventSequence - state.archiveFloorSequence + 1);
  const expectedRetainedEvents = Math.min(availableEvents, options.maxEvents ?? MAX_EVENTS);
  if (state.events.length !== expectedRetainedEvents
    || state.events.length + state.diagnostics.eventsDropped !== state.eventSequence) {
    context.addIssue({ code: 'custom', path: ['events'], message: 'Retained event window and dropped count must match the event head' });
  }
  if (state.eventSequence > 0 && state.eventSequence - state.events.length + 1 < state.archiveFloorSequence) {
    context.addIssue({ code: 'custom', path: ['archiveFloorSequence'], message: 'Archive floor cannot follow retained M3 state history' });
  }
  if (state.currentMonthEventCount > state.eventSequence || state.currentMonthBirthCount > state.currentMonthEventCount) {
    context.addIssue({ code: 'custom', path: ['currentMonthEventCount'], message: 'Current-month counters exceed their event history' });
  }
  const retainedCurrentMonthEvents = state.events.filter((event) => event.monthIndex === state.clock.monthIndex);
  if (state.currentMonthEventCount !== retainedCurrentMonthEvents.length) {
    context.addIssue({ code: 'custom', path: ['currentMonthEventCount'], message: 'Current-month event count must match its complete retained month' });
  }
  const retainedBirthCount = retainedCurrentMonthEvents.filter((event) => event.type === 'character_born').length;
  if (state.currentMonthBirthCount !== retainedBirthCount) {
    context.addIssue({ code: 'custom', path: ['currentMonthBirthCount'], message: 'Current-month birth count must match its complete retained month' });
  }
  const countsCommandExecution = options.countsCommandExecution
    ?? ((event: RefinementEvent) => event.eventFormatVersion === 3);
  const visibleCommandIds = new Set(retainedCurrentMonthEvents.flatMap((event) =>
    countsCommandExecution(event) && event.commandExecutionId != null
      ? [event.commandExecutionId]
      : []));
  const expectedCommandIds = [...visibleCommandIds].sort(compareStableIds);
  if (expectedCommandIds.length !== state.currentMonthCommandExecutionIds.length
    || expectedCommandIds.some((id, index) => id !== state.currentMonthCommandExecutionIds[index])) {
    context.addIssue({ code: 'custom', path: ['currentMonthCommandExecutionIds'], message: 'Current-month command IDs must match the complete retained month' });
  }
  for (const [index, contract] of state.contracts.entries()) {
    if (contract.objective.kind === 'deliver_resource' && contract.deliveredQuantity > contract.objective.quantity) {
      context.addIssue({ code: 'custom', path: ['contracts', index, 'deliveredQuantity'], message: 'Delivery progress cannot exceed its objective quantity' });
    }
    if (contract.objective.kind === 'reach_province' && contract.deliveredQuantity !== 0) {
      context.addIssue({ code: 'custom', path: ['contracts', index, 'deliveredQuantity'], message: 'Travel contracts cannot have delivery progress' });
    }
  }
  const settlementIds = new Set(state.economy.settlements.map((settlement) => settlement.settlementId));
  const characterIds = new Set(state.characters.map((character) => character.characterId));
  const officesById = new Map(state.politics.offices.map((office) => [office.officeId, office]));
  const accountsById = new Map<string, (typeof state.economy.accounts)[number]>();
  const settlementResourceKeys = new Set<string>();
  for (const [index, account] of state.economy.accounts.entries()) {
    if (accountsById.has(account.accountId)) {
      context.addIssue({ code: 'custom', path: ['economy', 'accounts', index, 'accountId'], message: 'Account IDs must be unique' });
    }
    accountsById.set(account.accountId, account);
    if (account.kind === 'settlement') {
      const key = JSON.stringify([account.settlementId, account.resourceId]);
      if (!settlementIds.has(account.settlementId)
        || account.accountId !== deriveStableId('account', `${account.settlementId}|${account.resourceId}`)
        || settlementResourceKeys.has(key)) {
        context.addIssue({ code: 'custom', path: ['economy', 'accounts', index], message: 'Settlement account identity and ownership must be unique and derived' });
      }
      settlementResourceKeys.add(key);
    } else if (account.accountId !== deriveStableId('account', `escrow|${account.contractId}|${account.resourceId}`)) {
      context.addIssue({ code: 'custom', path: ['economy', 'accounts', index, 'accountId'], message: 'Escrow account ID must derive from its contract and resource' });
    }
  }
  for (const settlement of state.economy.settlements) {
    for (const resourceId of M3_RESOURCE_IDS) {
      if (!settlementResourceKeys.has(JSON.stringify([settlement.settlementId, resourceId]))) {
        context.addIssue({ code: 'custom', path: ['economy', 'accounts'], message: `Missing ${resourceId} account for ${settlement.settlementId}` });
      }
    }
  }
  const contractsById = new Map<string, (typeof state.contracts)[number]>();
  for (const [index, contract] of state.contracts.entries()) {
    if (contractsById.has(contract.contractId)) {
      context.addIssue({ code: 'custom', path: ['contracts', index, 'contractId'], message: 'Active contract IDs must be unique' });
    }
    contractsById.set(contract.contractId, contract);
    const issuerOffice = officesById.get(contract.issuerOfficeId);
    const issuerAccount = accountsById.get(contract.issuerAccountId);
    const rewardAccount = contract.recipientRewardAccountId === null
      ? null
      : accountsById.get(contract.recipientRewardAccountId);
    const escrowAccount = accountsById.get(contract.escrowAccountId);
    const expectedEscrowId = deriveStableId('account', `escrow|${contract.contractId}|${contract.rewardResourceId}`);
    if (issuerAccount?.kind !== 'settlement' || issuerAccount.resourceId !== contract.rewardResourceId
      || !characterIds.has(contract.issuerCharacterId)
      || issuerOffice?.settlementId !== issuerAccount.settlementId
      || contract.escrowAccountId !== expectedEscrowId
      || escrowAccount?.kind !== 'escrow' || escrowAccount.contractId !== contract.contractId
      || escrowAccount.resourceId !== contract.rewardResourceId || escrowAccount.balance !== contract.rewardQuantity) {
      context.addIssue({ code: 'custom', path: ['contracts', index], message: 'Active contract funding must match its settlement issuer and derived escrow account' });
    }
    if (contract.recipientRewardAccountId !== null
      && (rewardAccount?.kind !== 'settlement' || rewardAccount.resourceId !== contract.rewardResourceId)) {
      context.addIssue({ code: 'custom', path: ['contracts', index, 'recipientRewardAccountId'], message: 'Recipient reward account must be a settlement account for the reward resource' });
    }
    const recipient = contract.recipientCharacterId === null
      ? null
      : state.characters.find((character) => character.characterId === contract.recipientCharacterId);
    if (contract.recipientCharacterId !== null && (!recipient || recipient.status !== 'living')) {
      context.addIssue({ code: 'custom', path: ['contracts', index, 'recipientCharacterId'], message: 'Contract recipient must resolve to a living character' });
    }
    if (contract.objective.kind === 'deliver_resource') {
      const destinationAccount = accountsById.get(contract.objective.destinationAccountId);
      if (contract.objective.destinationAccountId === contract.issuerAccountId
        || destinationAccount?.kind !== 'settlement' || destinationAccount.resourceId !== contract.objective.resourceId) {
        context.addIssue({ code: 'custom', path: ['contracts', index, 'objective', 'destinationAccountId'], message: 'Delivery destination must be a settlement account for the objective resource' });
      }
    }
  }
  for (const [index, account] of state.economy.accounts.entries()) {
    if (account.kind === 'escrow') {
      const contract = contractsById.get(account.contractId);
      if (!contract || contract.escrowAccountId !== account.accountId
        || contract.rewardResourceId !== account.resourceId || contract.rewardQuantity !== account.balance) {
        context.addIssue({ code: 'custom', path: ['economy', 'accounts', index], message: 'Every active escrow must match exactly one active contract' });
      }
    }
  }
  const checkpoint = state.economy.ledgerCheckpoint;
  const expectedCheckpointMonth = state.clock.monthIndex >= 2 ? state.clock.monthIndex - 2 : null;
  if (checkpoint.throughMonthIndex !== expectedCheckpointMonth) {
    context.addIssue({ code: 'custom', path: ['economy', 'ledgerCheckpoint', 'throughMonthIndex'], message: 'Ledger checkpoint must align to the complete-month retention boundary' });
  }
  if (checkpoint.throughMonthIndex === null && checkpoint.throughSequence !== 0) {
    context.addIssue({ code: 'custom', path: ['economy', 'ledgerCheckpoint', 'throughSequence'], message: 'An un-compacted ledger checkpoint must have sequence zero' });
  }
  if (checkpoint.throughMonthIndex !== null && checkpoint.throughMonthIndex >= state.clock.monthIndex) {
    context.addIssue({ code: 'custom', path: ['economy', 'ledgerCheckpoint', 'throughMonthIndex'], message: 'Ledger checkpoint must precede the current month' });
  }
  if (checkpoint.throughSequence + state.economy.ledger.length !== state.economy.ledgerSequence) {
    context.addIssue({ code: 'custom', path: ['economy', 'ledgerSequence'], message: 'Ledger sequence must reconcile checkpoint and retained detail' });
  }
  const ledgerAccounts = new Map(state.economy.accounts.map((account) => [account.accountId, account]));
  const ledgerResourceByAccountId = new Map<string, string>();
  const monthEntryCounts = new Map<number, number>();
  const netByAccountId = new Map<string, number>();
  const transferPairDeltas = new Map<string, Map<string, number>>();
  const transferPairAccounts = new Map<string, readonly [string, string]>();
  let previousMonth = checkpoint.throughMonthIndex ?? -1;
  state.economy.ledger.forEach((entry, index) => {
    const expectedSequence = checkpoint.throughSequence + index + 1;
    if (entry.entryId !== formatSequenceId('ledger', expectedSequence)) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'entryId'], message: 'Ledger entry ID must match its global sequence' });
    }
    if (entry.monthIndex < previousMonth || entry.monthIndex > state.clock.monthIndex) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'monthIndex'], message: 'Ledger months must be ordered and no later than the current month' });
    }
    if (checkpoint.throughMonthIndex !== null && entry.monthIndex <= checkpoint.throughMonthIndex) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'monthIndex'], message: 'Retained ledger detail must follow the checkpoint month' });
    }
    if (entry.monthIndex < Math.max(0, state.clock.monthIndex - 1)) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'monthIndex'], message: 'Ledger detail may contain only the current and prior month' });
    }
    previousMonth = entry.monthIndex;
    monthEntryCounts.set(entry.monthIndex, (monthEntryCounts.get(entry.monthIndex) ?? 0) + 1);
    const account = ledgerAccounts.get(entry.accountId);
    const priorResourceId = ledgerResourceByAccountId.get(entry.accountId);
    if ((account && account.resourceId !== entry.resourceId) || (priorResourceId !== undefined && priorResourceId !== entry.resourceId)) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'accountId'], message: 'Ledger entry must reference an account with the same resource' });
    }
    if (!account && (!entry.contractId || !entry.reason.startsWith('escrow_'))) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'accountId'], message: 'Only a terminal escrow may be absent from active accounts' });
    }
    if (!account && entry.contractId !== null
      && (entry.accountId !== deriveStableId('account', `escrow|${entry.contractId}|${entry.resourceId}`)
        || state.contracts.some((contract) => contract.contractId === entry.contractId))) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index, 'accountId'], message: 'A removed escrow ID must match a terminal contract' });
    }
    ledgerResourceByAccountId.set(entry.accountId, entry.resourceId);
    netByAccountId.set(entry.accountId, (netByAccountId.get(entry.accountId) ?? 0) + entry.delta);
    const pairedReason = entry.reason === 'public_transfer' || entry.reason === 'escrow_deposit'
      || entry.reason === 'escrow_payment' || entry.reason === 'escrow_refund' || entry.reason === 'contract_delivery';
    if (pairedReason !== (entry.counterpartyAccountId !== null)
      || (entry.counterpartyAccountId !== null && entry.counterpartyAccountId === entry.accountId)
      || (entry.reason === 'public_transfer' && entry.contractId !== null)
      || (entry.reason !== 'public_transfer' && entry.reason !== 'production' && entry.reason !== 'consumption' && entry.contractId === null)) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger', index], message: 'Ledger counterparty and contract fields must match the operation' });
    }
    if (entry.counterpartyAccountId !== null) {
      const [firstAccountId, secondAccountId] = [entry.accountId, entry.counterpartyAccountId].sort(compareStableIds);
      const pairKey = JSON.stringify([entry.monthIndex, entry.resourceId, entry.reason, entry.contractId, entry.commandExecutionId,
        firstAccountId, secondAccountId, Math.abs(entry.delta)]);
      const accountDeltas = transferPairDeltas.get(pairKey) ?? new Map<string, number>();
      accountDeltas.set(entry.accountId, (accountDeltas.get(entry.accountId) ?? 0) + entry.delta);
      transferPairDeltas.set(pairKey, accountDeltas);
      transferPairAccounts.set(pairKey, [firstAccountId, secondAccountId]);
    }
    if (entry.reason === 'public_transfer' || entry.reason === 'contract_delivery') {
      const other = entry.counterpartyAccountId ? ledgerAccounts.get(entry.counterpartyAccountId) : undefined;
      if (account?.kind !== 'settlement' || other?.kind !== 'settlement') {
        context.addIssue({ code: 'custom', path: ['economy', 'ledger', index], message: 'Public and delivery transfers require settlement accounts' });
      }
    }
    if (entry.reason.startsWith('escrow_')) {
      const escrowId = entry.contractId === null
        ? null
        : deriveStableId('account', `escrow|${entry.contractId}|${entry.resourceId}`);
      const isEscrowEntry = escrowId !== null && entry.accountId === escrowId;
      const pointsToEscrow = escrowId !== null && entry.counterpartyAccountId === escrowId;
      const activeContract = state.contracts.find((contract) => contract.contractId === entry.contractId);
      const escrowAccount = escrowId === null ? undefined : ledgerAccounts.get(escrowId);
      const depositSource = isEscrowEntry ? ledgerAccounts.get(entry.counterpartyAccountId ?? '') : account;
      if (!escrowId || (!isEscrowEntry && !pointsToEscrow)) {
        context.addIssue({ code: 'custom', path: ['economy', 'ledger', index], message: 'Escrow operations must reference the contract-derived escrow account' });
      } else if (entry.reason === 'escrow_deposit') {
        if (depositSource?.kind !== 'settlement' || (activeContract && (activeContract.escrowAccountId !== escrowId || escrowAccount?.kind !== 'escrow'
          || escrowAccount.contractId !== entry.contractId))
          || (isEscrowEntry ? entry.delta <= 0 : entry.delta >= 0)) {
          context.addIssue({ code: 'custom', path: ['economy', 'ledger', index], message: 'Escrow deposits must fund the active contract escrow' });
        }
      } else if (activeContract || escrowAccount || (isEscrowEntry ? entry.delta >= 0 : entry.delta <= 0)) {
        context.addIssue({ code: 'custom', path: ['economy', 'ledger', index], message: 'Escrow payment and refund entries require a terminal zero-balance escrow' });
      }
    }
  });
  for (const [pairKey, accountDeltas] of transferPairDeltas) {
    const [firstAccountId, secondAccountId] = transferPairAccounts.get(pairKey)!;
    if (accountDeltas.size !== 2 || !accountDeltas.has(firstAccountId) || !accountDeltas.has(secondAccountId)
      || [...accountDeltas.values()].reduce((sum, delta) => sum + delta, 0) !== 0) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledger'], message: `Transfer pair ${pairKey} does not conserve its resource` });
    }
  }
  for (const [monthIndex, count] of monthEntryCounts) {
    const cap = monthIndex === 0 ? 256 : 468;
    if (count > cap) context.addIssue({ code: 'custom', path: ['economy', 'ledger'], message: `Month ${monthIndex} exceeds its ledger detail bound ${cap}` });
  }
  for (const account of state.economy.accounts) {
    const expectedBalance = (checkpoint.balancesByAccountId[account.accountId] ?? 0) + (netByAccountId.get(account.accountId) ?? 0);
    if (account.balance !== expectedBalance) {
      context.addIssue({ code: 'custom', path: ['economy', 'accounts'], message: `Account ${account.accountId} does not reconcile with checkpoint and ledger` });
    }
  }
  const totalCurrency = state.economy.accounts.reduce((sum, account) =>
    account.resourceId === 'shinobi-m3:resource-currency' ? sum + account.balance : sum, 0);
  if (totalCurrency !== 144) {
    context.addIssue({ code: 'custom', path: ['economy', 'accounts'], message: 'Settlement treasury plus escrow currency must total 144' });
  }
  const knownAccountIds = new Set(ledgerAccounts.keys());
  for (const accountId of new Set([...Object.keys(checkpoint.balancesByAccountId), ...ledgerResourceByAccountId.keys()])) {
    if (knownAccountIds.has(accountId)) continue;
    const reconstructedBalance = (checkpoint.balancesByAccountId[accountId] ?? 0) + (netByAccountId.get(accountId) ?? 0);
    if (reconstructedBalance !== 0 || !ledgerResourceByAccountId.has(accountId)) {
      context.addIssue({ code: 'custom', path: ['economy', 'ledgerCheckpoint', 'balancesByAccountId', accountId], message: 'A removed escrow must have zero reconstructed balance and ledger evidence' });
    }
  }
  const expectedWorldId = deriveStableId('world', canonicalJson([
    state.engineVersion, state.schemaVersion, state.content.hash, state.seed, state.origin,
  ]));
  if (state.worldId !== expectedWorldId) {
    context.addIssue({ code: 'custom', path: ['worldId'], message: 'M3 world ID must derive from version, content, seed and origin' });
  }
  const expectedControllerId = deriveStableId(
    'player', `${state.engineVersion}|${state.worldId}|controller|${state.seed}`,
  );
  if (state.controllerId !== expectedControllerId) {
    context.addIssue({ code: 'custom', path: ['controllerId'], message: 'Controller ID must derive from M3 world ID and seed' });
  }
}

export const m3WorldStateSchema = m3WorldStateObjectSchema.superRefine((state, context) => {
  refineM3WorldState(state, context);
});

export type Character = z.infer<typeof characterSchema>;
export type Goal = z.infer<typeof goalSchema>;
export type Activity = z.infer<typeof activitySchema>;
export type DecisionEvidence = z.infer<typeof decisionEvidenceSchema>;
export type WorldState = z.infer<typeof worldStateSchema>;
export type M3WorldState = z.infer<typeof m3WorldStateSchema>;
