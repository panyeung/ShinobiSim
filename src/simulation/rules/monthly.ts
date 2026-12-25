import { compareStableIds } from '../core/ids';
import type { M9RulesState, RuleFiredEvent } from '../core/m9Types';
import {
  applyRuleChoiceEffects,
  readM9RuleMeterDefinitions,
  type M9RuleContentRegistryView,
  type M9RuleLimitCode,
} from './effects';
import {
  createRuleStepCounter,
  evaluateRule,
  resolveProvinceIdFromRegistry,
  selectEligibleCharacters,
  triggerMatches,
  type M9RuleArtifactView,
  type M9RuleAwakenedView,
  type M9RuleCharacterView,
  type M9RuleKnowledgeView,
  type M9RuleMembershipView,
  type M9RuleMonthEventView,
  type M9RuleStateProjection,
} from './evaluate';
import { M9_RULE_MONTHLY_CAP } from './types';
import type { M9RuleRecord } from './validate';

// ---------------------------------------------------------------------------
// M9 monthly rule stage orchestration (design §5.5–§5.6, I-32, I-38)
//
// Pure function: rules sorted by definition id, living characters sorted by
// character id, outer loop rules / inner loop characters. Only `draft.rules`
// is written and `push('rule_fired', draftEvent)` is called after a fully
// accepted month; any limit rejection leaves the draft and push surface
// untouched (the engine discards the month draft atomically). No RNG, clock
// or storage access; meter definitions and the province projection come from
// the injected pinned-content registry view.
// ---------------------------------------------------------------------------

export interface M9RuleStageDraft {
  readonly clock: { readonly monthIndex: number };
  readonly characters: readonly M9RuleCharacterView[];
  readonly politics: {
    readonly controlledCharacterId: string | null;
    readonly memberships: readonly M9RuleMembershipView[];
  };
  readonly civics: { readonly knowledge: readonly M9RuleKnowledgeView[] };
  readonly supernatural: {
    readonly artifacts: readonly M9RuleArtifactView[];
    readonly awakened: readonly M9RuleAwakenedView[];
  };
  readonly rules: M9RulesState;
}

export interface M9RuleSet {
  readonly rules: readonly M9RuleRecord[];
}

/** Event fields the stage supplies; the engine allocates `id`, `sequence` and `eventFormatVersion`. */
export type M9RuleFiredEventDraft = Omit<RuleFiredEvent, 'id' | 'sequence' | 'eventFormatVersion'>;

export type M9RuleEventPush = (type: 'rule_fired', event: M9RuleFiredEventDraft) => void;

export interface M9RuleStageInput {
  readonly draft: M9RuleStageDraft;
  readonly monthIndex: number;
  readonly monthlyId: string;
  readonly retainedMonthEvents: readonly M9RuleMonthEventView[];
  readonly ruleSet: M9RuleSet;
  readonly registry: M9RuleContentRegistryView;
  readonly push: M9RuleEventPush;
}

export type M9RuleStageResult =
  | { readonly status: 'ok'; readonly firedCount: number; readonly steps: number }
  | {
    readonly status: 'rejected';
    readonly code: M9RuleLimitCode;
    readonly message: string;
    readonly firedCount: number;
    readonly steps: number;
  };

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function assertStageInput(input: M9RuleStageInput): void {
  if (!isRecord(input)) throw new RangeError('M9 rule stage input must be an object');
  const { draft, monthIndex, monthlyId, retainedMonthEvents, ruleSet, registry, push } = input;
  if (!Number.isSafeInteger(monthIndex) || monthIndex < 0) {
    throw new RangeError('M9 rule stage monthIndex must be a non-negative safe integer');
  }
  if (!isRecord(draft)) throw new RangeError('M9 rule stage draft must be an object');
  if (!isRecord(draft.clock) || draft.clock.monthIndex !== monthIndex) {
    throw new RangeError('M9 rule stage monthIndex must equal draft.clock.monthIndex');
  }
  if (!Array.isArray(draft.characters)) {
    throw new RangeError('M9 rule stage draft.characters must be an array');
  }
  if (!isRecord(draft.politics) || !Array.isArray(draft.politics.memberships)) {
    throw new RangeError('M9 rule stage draft.politics.memberships must be an array');
  }
  if (!isRecord(draft.civics) || !Array.isArray(draft.civics.knowledge)) {
    throw new RangeError('M9 rule stage draft.civics.knowledge must be an array');
  }
  if (!isRecord(draft.supernatural)
    || !Array.isArray(draft.supernatural.artifacts)
    || !Array.isArray(draft.supernatural.awakened)) {
    throw new RangeError('M9 rule stage draft.supernatural slices must be arrays');
  }
  if (!isRecord(draft.rules)
    || !isRecord(draft.rules.traitIdsByCharacterId)
    || !isRecord(draft.rules.metersByCharacterId)
    || !isRecord(draft.rules.ruleFireCounts)) {
    throw new RangeError('M9 rule stage draft.rules must carry the three rules-slice records');
  }
  if (typeof monthlyId !== 'string' || monthlyId.length === 0) {
    throw new RangeError('M9 rule stage monthlyId must be a non-empty string');
  }
  if (!Array.isArray(retainedMonthEvents)) {
    throw new RangeError('M9 rule stage retainedMonthEvents must be an array');
  }
  if (!isRecord(ruleSet) || !Array.isArray(ruleSet.rules)) {
    throw new RangeError('M9 rule stage ruleSet.rules must be an array');
  }
  if (!isRecord(registry) || typeof registry.definitions !== 'function') {
    throw new RangeError('M9 rule stage registry must expose definitions()');
  }
  if (typeof push !== 'function') {
    throw new RangeError('M9 rule stage push must be a function');
  }
}

function setOwn<T>(record: Record<string, T>, key: string, value: T): void {
  Object.defineProperty(record, key, {
    value,
    enumerable: true,
    writable: true,
    configurable: true,
  });
}

function cloneRulesState(rules: M9RulesState): M9RulesState {
  const traitIdsByCharacterId: Record<string, string[]> = {};
  for (const [characterId, traitIds] of Object.entries(rules.traitIdsByCharacterId)) {
    setOwn(traitIdsByCharacterId, characterId, [...traitIds]);
  }
  const metersByCharacterId: Record<string, Record<string, number>> = {};
  for (const [characterId, meters] of Object.entries(rules.metersByCharacterId)) {
    const copied: Record<string, number> = {};
    for (const [meterId, value] of Object.entries(meters)) setOwn(copied, meterId, value);
    setOwn(metersByCharacterId, characterId, copied);
  }
  const ruleFireCounts: Record<string, number> = {};
  for (const [ruleId, count] of Object.entries(rules.ruleFireCounts)) {
    setOwn(ruleFireCounts, ruleId, count);
  }
  return { traitIdsByCharacterId, metersByCharacterId, ruleFireCounts };
}

function ownCount(record: Readonly<Record<string, number>>, key: string): number {
  return Object.hasOwn(record, key) ? record[key]! : 0;
}

/**
 * Runs the monthly M9 rule stage over the injected draft and content
 * projection. Returns `{ status: 'ok', firedCount, steps }` after committing
 * `draft.rules` and pushing every `rule_fired` draft in firing order, or
 * `{ status: 'rejected', code, message }` with `draft` and the push surface
 * untouched (`RULE_FIRE_LIMIT` >32 fires / month, `RULE_EVALUATION_LIMIT`
 * >65,664 steps / month, `RULE_STATE_LIMIT` >8 traits or >8 meters).
 */
export function runM9RuleStage(input: M9RuleStageInput): M9RuleStageResult {
  assertStageInput(input);
  const meters = readM9RuleMeterDefinitions(input.registry);
  const resolveProvinceId = resolveProvinceIdFromRegistry(input.registry);
  const working = cloneRulesState(input.draft.rules);
  const projection: M9RuleStateProjection = {
    monthIndex: input.monthIndex,
    controlledCharacterId: input.draft.politics.controlledCharacterId,
    characters: input.draft.characters,
    memberships: input.draft.politics.memberships,
    knowledge: input.draft.civics.knowledge,
    artifacts: input.draft.supernatural.artifacts,
    awakened: input.draft.supernatural.awakened,
    rules: working,
  };
  const orderedRules = [...input.ruleSet.rules]
    .sort((left, right) => compareStableIds(left.ruleId, right.ruleId));
  const steps = createRuleStepCounter();
  const events: M9RuleFiredEventDraft[] = [];
  let firedCount = 0;

  const reject = (code: M9RuleLimitCode, message: string): M9RuleStageResult => ({
    status: 'rejected',
    code,
    message: message.includes(`[${code}]`) ? message : `[${code}] ${message}`,
    firedCount,
    steps: steps.steps,
  });

  for (const ruleRecord of orderedRules) {
    const { ruleId, definition } = ruleRecord;
    if (!triggerMatches(definition.trigger, input.monthIndex, input.retainedMonthEvents)) continue;
    const eligibleCharacters = selectEligibleCharacters(definition, projection);
    for (const character of eligibleCharacters) {
      const currentCount = ownCount(working.ruleFireCounts, ruleId);
      if (currentCount >= definition.maxFiresPerWorld) break;
      const evaluation = evaluateRule({
        rule: ruleRecord,
        character,
        context: { state: projection, meters, ruleId, resolveProvinceId },
        steps,
      });
      if (evaluation.kind === 'rejected') {
        return reject('RULE_EVALUATION_LIMIT', evaluation.message);
      }
      if (evaluation.kind === 'not_fired') continue;
      if (firedCount >= M9_RULE_MONTHLY_CAP) {
        return reject(
          'RULE_FIRE_LIMIT',
          `Month ${input.monthIndex} would exceed ${M9_RULE_MONTHLY_CAP} rule fires`,
        );
      }
      const applied = applyRuleChoiceEffects({
        rules: working,
        meters,
        characterId: character.characterId,
        cost: evaluation.plan.cost,
        effects: evaluation.plan.effects,
      });
      if (!applied.ok) return reject('RULE_STATE_LIMIT', applied.message);

      working.ruleFireCounts[ruleId] = currentCount + 1;
      firedCount += 1;
      events.push({
        type: 'rule_fired',
        monthIndex: input.monthIndex,
        participants: [{ kind: 'character', id: character.characterId }],
        causalRefs: [],
        visibility: 'objective',
        budgetClass: 'rule_monthly',
        commandExecutionId: input.monthlyId as unknown as M9RuleFiredEventDraft['commandExecutionId'],
        payload: {
          ruleId,
          characterId: character.characterId,
          choiceId: evaluation.plan.choiceId,
          scoreBP: evaluation.plan.scoreBP,
          tie: evaluation.plan.tie,
          outcomes: {
            traitsAdded: [...applied.outcomes.traitsAdded],
            traitsRemoved: [...applied.outcomes.traitsRemoved],
            meterChanges: applied.outcomes.meterChanges.map((change) => ({ ...change })),
          },
        },
      });
    }
  }

  input.draft.rules.traitIdsByCharacterId = working.traitIdsByCharacterId;
  input.draft.rules.metersByCharacterId = working.metersByCharacterId;
  input.draft.rules.ruleFireCounts = working.ruleFireCounts;
  for (const event of events) input.push('rule_fired', event);
  return { status: 'ok', firedCount, steps: steps.steps };
}
