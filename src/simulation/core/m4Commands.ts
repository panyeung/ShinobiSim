import { z } from 'zod';

import { MAX_MONTH_INDEX } from './clock';
import { compareStableIds } from './ids';
import { m4ArchiveEventSchema, type M4ArchiveEvent } from './m4Types';
import { type M3RejectionCode } from './commands';
import { actorIdSchema, commandIdSchema, eventIdSchema, m3ResourceIdSchema } from './types';

/** Maximum characters on either side of one M4 encounter. */
export const M4_MAX_TEAM_SIZE = 3;
/** Maximum ordered rules per character, ending in the guard fallback. */
export const M4_MAX_COMBAT_ORDERS = 8;
/** Rejection literals introduced by M4 without widening the frozen M3 union. */
export const M4_ONLY_REJECTION_CODES = ['INVALID_STATE'] as const;
export type M4RejectionCode = M3RejectionCode | (typeof M4_ONLY_REJECTION_CODES)[number];

/**
 * The frozen M3 rejection literals as data. A complete record forces every
 * M3RejectionCode member to appear without editing the frozen union.
 */
const M3_REJECTION_CODE_MAP = {
  INVALID_COMMAND: true,
  STALE_REVISION: true,
  UNAUTHORIZED_ACTOR: true,
  COMMAND_ID_REUSED: true,
  CALENDAR_OVERFLOW: true,
  INVARIANT_VIOLATION: true,
  BUSY: true,
  INTERNAL_ERROR: true,
  UNKNOWN_CHARACTER: true,
  UNKNOWN_TEMPLATE: true,
  UNKNOWN_LOCATION: true,
  LOCATION_NOT_ALLOWED: true,
  INVALID_PARENTAGE: true,
  PARENT_DECEASED: true,
  PARENT_TOO_YOUNG: true,
  CHARACTER_CAP: true,
  BIRTH_MONTH_CAP: true,
  CHARACTER_DECEASED: true,
  ACTORS_NOT_DISTINCT: true,
  CHARACTER_BUSY: true,
  CHARACTERS_NOT_COLOCATED: true,
  UNKNOWN_SKILL: true,
  TEACHER_SKILL_UNREGISTERED: true,
  TEACHER_SKILL_BELOW_THRESHOLD: true,
  LEARNER_SKILL_UNREGISTERED: true,
  LEARNER_GOAL_MISSING: true,
  FOCUS_TARGET_DECEASED: true,
  FOCUS_ALREADY_SET: true,
  LIVING_CHARACTER_CAP: true,
  ACTIVE_CONTRACT_CAP: true,
  ACTIVE_DELEGATION_CAP: true,
  GOAL_CAPACITY: true,
  NO_REWARD_ACCOUNT: true,
  DELIVERY_ID_REUSED: true,
  CONTROLLED_ACTOR_MISMATCH: true,
  OFFICE_PERMISSION_DENIED: true,
  CONTRACT_ALREADY_TERMINAL: true,
  MONTH_EVENT_BUDGET_EXCEEDED: true,
  BUDGET_HISTORY_INCOMPLETE: true,
  LEDGER_MONTH_BUDGET_EXCEEDED: true,
  PUBLIC_COMMAND_BUDGET_EXCEEDED: true,
  DELIVERY_EXCEEDS_REMAINING: true,
} as const satisfies Record<M3RejectionCode, true>;

/** Every rejection literal a strict M4 command result may carry. */
export const M4_REJECTION_CODES: readonly M4RejectionCode[] = [
  ...(Object.keys(M3_REJECTION_CODE_MAP) as M3RejectionCode[]),
  ...M4_ONLY_REJECTION_CODES,
];

export const M4_COMBAT_ACTION_IDS = [
  'advance', 'assist', 'feint', 'finish', 'guard', 'restrain', 'retreat', 'strike',
] as const;
export type M4CombatActionId = (typeof M4_COMBAT_ACTION_IDS)[number];

const PAYLOAD_ID = z.string().min(1).max(64);
const M4_PERMISSION = /^(?:account\.spend|contract\.issue|combat\.command):[a-z][a-z0-9:-]{0,63}$/;
const amount = z.number().int().min(1).max(1_000_000_000);
const commandEnvelope = {
  commandId: commandIdSchema,
  actorId: actorIdSchema,
  expectedRevision: z.number().int().min(0),
};

export const m4ScopedPermissionSchema = z.string().regex(M4_PERMISSION);
export type M4ScopedPermission = z.infer<typeof m4ScopedPermissionSchema>;

const m4DelegationPermissions = z.array(m4ScopedPermissionSchema).min(1).max(2).refine(
  (permissions) => permissions.every((permission, index) => index === 0
    || compareStableIds(permissions[index - 1]!, permission) < 0),
  'Delegation permissions must be unique and sorted',
);

export const m4CombatOrderConditionSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('energy_below'), thresholdBP: z.number().int().min(0).max(10_000) }).strict(),
  z.object({ kind: z.literal('vitality_below'), thresholdBP: z.number().int().min(0).max(10_000) }).strict(),
  z.object({ kind: z.literal('ally_incapacitated') }).strict(),
  z.object({ kind: z.literal('target_exposed') }).strict(),
  z.object({ kind: z.literal('exit_open') }).strict(),
  z.object({ kind: z.literal('always') }).strict(),
]);
export type M4CombatOrderCondition = z.infer<typeof m4CombatOrderConditionSchema>;

export const m4CombatOrderRuleSchema = z.object({
  condition: m4CombatOrderConditionSchema,
  actionId: z.enum(M4_COMBAT_ACTION_IDS),
  techniqueId: PAYLOAD_ID.nullable(),
  targetId: actorIdSchema.nullable(),
}).strict().superRefine((rule, context) => {
  if ((rule.actionId === 'guard' || rule.actionId === 'retreat') && rule.targetId !== null) {
    context.addIssue({ code: 'custom', path: ['targetId'], message: 'guard and retreat take no target' });
  }
});
export type M4CombatOrderRule = z.infer<typeof m4CombatOrderRuleSchema>;

const m4CombatOrderListSchema = z.array(m4CombatOrderRuleSchema).min(1).max(M4_MAX_COMBAT_ORDERS).refine(
  (rules) => {
    const last = rules[rules.length - 1];
    return last !== undefined && last.condition.kind === 'always' && last.actionId === 'guard';
  },
  'Combat orders must end with an unconditional guard fallback',
);

export const m4CombatObjectiveSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('defeat') }).strict(),
  z.object({ kind: z.literal('escape'), characterId: actorIdSchema }).strict(),
  z.object({ kind: z.literal('capture'), characterId: actorIdSchema }).strict(),
  z.object({ kind: z.literal('protect'), characterId: actorIdSchema }).strict(),
]);
export type M4CombatObjective = z.infer<typeof m4CombatObjectiveSchema>;

function sortedUniqueTeamIds(min: number, max: number) {
  return z.array(actorIdSchema).min(min).max(max).refine(
    (ids) => ids.every((id, index) => index === 0 || compareStableIds(ids[index - 1]!, id) < 0),
    'Team IDs must be unique and sorted by stable ID',
  );
}

export const startCombatCommandSchema = z.object({
  ...commandEnvelope,
  kind: z.literal('start_combat'),
  payload: z.object({
    arenaId: PAYLOAD_ID,
    mode: z.enum(['sparring', 'hostile']),
    objective: m4CombatObjectiveSchema,
    allyIds: sortedUniqueTeamIds(1, M4_MAX_TEAM_SIZE),
    opponentIds: sortedUniqueTeamIds(1, M4_MAX_TEAM_SIZE),
    ordersByCharacterId: z.record(actorIdSchema, m4CombatOrderListSchema),
    interruptionPolicy: z.enum(['none', 'important-events']),
  }).strict().superRefine((payload, context) => {
    if (payload.allyIds.some((id) => payload.opponentIds.includes(id))) {
      context.addIssue({ code: 'custom', path: ['opponentIds'], message: 'Ally and opponent teams must be disjoint' });
    }
    const { objective } = payload;
    if (payload.mode === 'sparring' && objective.kind === 'capture') {
      context.addIssue({ code: 'custom', path: ['objective'], message: 'Sparring cannot target capture' });
    }
    if (objective.kind === 'capture') {
      if (!payload.opponentIds.includes(objective.characterId)) {
        context.addIssue({ code: 'custom', path: ['objective', 'characterId'], message: 'Capture targets an opponent' });
      }
    } else if (objective.kind !== 'defeat' && !payload.allyIds.includes(objective.characterId)) {
      context.addIssue({ code: 'custom', path: ['objective', 'characterId'], message: 'Escape and protect target an ally' });
    }
    for (const characterId of Object.keys(payload.ordersByCharacterId)) {
      if (!payload.allyIds.some((allyId) => allyId === characterId)) {
        context.addIssue({ code: 'custom', path: ['ordersByCharacterId', characterId], message: 'Orders may only cover allies' });
      }
    }
  }),
}).strict().superRefine((command, context) => {
  if (!command.payload.allyIds.includes(command.actorId)) {
    context.addIssue({ code: 'custom', path: ['actorId'], message: 'The acting controlled character must be an ally' });
  }
});

export const attemptEscapeCommandSchema = z.object({
  ...commandEnvelope,
  kind: z.literal('attempt_escape'),
  payload: z.object({ captiveCharacterId: actorIdSchema }).strict(),
}).strict().refine(
  (command) => command.actorId === command.payload.captiveCharacterId,
  { path: ['actorId'], message: 'The acting character must be the captive' },
);

export const releaseCaptiveCommandSchema = z.object({
  ...commandEnvelope,
  kind: z.literal('release_captive'),
  payload: z.object({ captiveCharacterId: actorIdSchema }).strict(),
}).strict();

const m3ContractObjective = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('reach_province'), targetProvinceId: PAYLOAD_ID }).strict(),
  z.object({ kind: z.literal('deliver_resource'), resourceId: m3ResourceIdSchema, quantity: amount, destinationAccountId: PAYLOAD_ID }).strict(),
]);

export const m4CommandSchema = z.discriminatedUnion('kind', [
  z.object({ ...commandEnvelope, kind: z.literal('start_travel'), payload: z.object({ actingCharacterId: actorIdSchema, contractId: PAYLOAD_ID }).strict() }).strict(),
  z.object({
    ...commandEnvelope,
    kind: z.literal('create_contract'),
    payload: z.object({
      actingCharacterId: actorIdSchema,
      issuerAccountId: PAYLOAD_ID,
      objective: m3ContractObjective,
      deadlineMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX),
      rewardResourceId: m3ResourceIdSchema,
      rewardQuantity: amount,
    }).strict(),
  }).strict(),
  z.object({ ...commandEnvelope, kind: z.literal('accept_contract'), payload: z.object({ actingCharacterId: actorIdSchema, contractId: PAYLOAD_ID }).strict() }).strict(),
  z.object({
    ...commandEnvelope,
    kind: z.literal('transfer_resources'),
    payload: z.object({
      actingCharacterId: actorIdSchema,
      sourceAccountId: PAYLOAD_ID,
      destinationAccountId: PAYLOAD_ID,
      resourceId: m3ResourceIdSchema,
      quantity: amount,
      contractId: PAYLOAD_ID.optional(),
      deliveryId: PAYLOAD_ID.optional(),
    }).strict().superRefine((payload, context) => {
      if ((payload.contractId === undefined) !== (payload.deliveryId === undefined)) {
        context.addIssue({ code: 'custom', path: ['deliveryId'], message: 'Contract-linked delivery requires both contractId and deliveryId' });
      }
    }),
  }).strict(),
  z.object({ ...commandEnvelope, kind: z.literal('cancel_contract'), payload: z.object({ actingCharacterId: actorIdSchema, contractId: PAYLOAD_ID }).strict() }).strict(),
  z.object({
    ...commandEnvelope,
    kind: z.literal('set_delegation'),
    payload: z.object({
      actingCharacterId: actorIdSchema,
      officeId: PAYLOAD_ID,
      delegateId: actorIdSchema,
      permissions: m4DelegationPermissions,
      expiresMonthIndex: z.number().int().min(0).max(MAX_MONTH_INDEX).nullable(),
    }).strict(),
  }).strict(),
  z.object({ ...commandEnvelope, kind: z.literal('revoke_delegation'), payload: z.object({ actingCharacterId: actorIdSchema, delegationId: PAYLOAD_ID }).strict() }).strict(),
  startCombatCommandSchema,
  attemptEscapeCommandSchema,
  releaseCaptiveCommandSchema,
]);
export type M4PublicCommand = z.infer<typeof m4CommandSchema>;

export interface M4AppliedCommandResult {
  readonly status: 'applied';
  readonly commandId: string;
  readonly revision: number;
  readonly duplicate: false;
  readonly events: M4ArchiveEvent[];
}

export interface M4DuplicateCommandResult {
  readonly status: 'duplicate';
  readonly commandId: string;
  readonly revision: number;
  readonly duplicate: true;
}

export interface M4RejectedCommandResult {
  readonly status: 'rejected';
  readonly commandId: string;
  readonly revision: number;
  readonly code: M4RejectionCode;
  readonly message: string;
}

export interface M4InterruptedCommandResult {
  readonly status: 'interrupted';
  readonly commandId: string;
  readonly revision: number;
  readonly duplicate: false;
  readonly events: M4ArchiveEvent[];
  readonly pauseReason: 'CONTROLLED_CHARACTER_DIED' | 'FOCUSED_CHARACTER_DIED';
  readonly eventId: string;
}

export type M4CommandResult =
  | M4AppliedCommandResult
  | M4DuplicateCommandResult
  | M4RejectedCommandResult
  | M4InterruptedCommandResult;

const m4RejectionCodeSchema = z.custom<M4RejectionCode>((code) =>
  typeof code === 'string' && (M4_REJECTION_CODES as readonly string[]).includes(code));

const resultRevision = z.number().int().min(0);
const resultEvents = z.array(m4ArchiveEventSchema);

/**
 * Strict runtime shape for every committed M4 command result. Each branch is
 * closed: duplicate and rejected never carry events, and rejected never
 * carries advance months.
 */
export const m4CommandResultSchema: z.ZodType<M4CommandResult> = z.discriminatedUnion('status', [
  z.object({
    status: z.literal('applied'),
    commandId: commandIdSchema,
    revision: resultRevision,
    duplicate: z.literal(false),
    events: resultEvents,
  }).strict(),
  z.object({
    status: z.literal('duplicate'),
    commandId: commandIdSchema,
    revision: resultRevision,
    duplicate: z.literal(true),
  }).strict(),
  z.object({
    status: z.literal('rejected'),
    commandId: commandIdSchema,
    revision: resultRevision,
    code: m4RejectionCodeSchema,
    message: z.string(),
  }).strict(),
  z.object({
    status: z.literal('interrupted'),
    commandId: commandIdSchema,
    revision: resultRevision,
    duplicate: z.literal(false),
    events: resultEvents,
    pauseReason: z.enum(['CONTROLLED_CHARACTER_DIED', 'FOCUSED_CHARACTER_DIED']),
    eventId: eventIdSchema,
  }).strict(),
]);
