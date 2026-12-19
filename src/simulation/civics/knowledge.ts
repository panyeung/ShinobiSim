/**
 * M6 civics pure knowledge and research rules (design §3.3, §3.5 gate 3,
 * §4.2 I-07/I-08, §5 M6-1/M6-2, §10).
 *
 * Covers:
 * - research project start (shared by the player command path and NPC start);
 * - monthly research economics: materials consumption merged per
 *   (settlement, materials), scholar points, stall tracking and overshoot;
 * - the M6-2 knowledge stage: carrier cleanup, teaching and academy
 *   transmission, archive loading, breakthrough draws and invention,
 *   reinvention, loss detection with prerequisite closure cascade, and
 *   research cancellation.
 *
 * Every function is pure: it never mutates inputs and returns the state-patch
 * + economy-operations + event-drafts triple the engine applies. Content and
 * world-state projections are injected, so this module never imports the
 * engine, persistence, workers, app or `../core/m6*`. Randomness is only the
 * injected RNG source and only the `m6_research` stream; every candidate list
 * is ordered by stable IDs first.
 */
import { compareStableIds, formatSequenceId } from '../core/ids';
import { M6_RNG_STREAMS } from './streams';
import {
  CIVICS_BLUEPRINT_REQUIRED_KNOWLEDGE,
  type CivicsBlueprintId,
  type CivicsInstitution,
  type CivicsKnowledge,
  type CivicsKnowledgeId,
  type CivicsResearch,
} from './types';
import {
  CIVICS_RESOURCE_IDS,
  type CivicsAccountProjection,
  type CivicsBlueprintEffectContent,
  type CivicsEconomyOperation,
  type CivicsKnowledgeEffectContent,
} from './economyEffects';
import type { CivicsRngSource } from './institutions';

export interface CivicsKnowledgeRuleConfig {
  readonly minScholarSkillXP: number;
  readonly skillXpDivisor: number;
  readonly pointsBase: number;
  readonly pointsMaxPerScholarPerMonth: number;
  readonly breakthroughBaseBP: number;
  readonly breakthroughStepBP: number;
  readonly breakthroughMaxBP: number;
  readonly stallCancelMonths: number;
  readonly academyTransmissionIntervalMonths: number;
  readonly academyTransmissionKnowledgePerCycle: number;
  readonly archiveCapacityBase: number;
  readonly archiveCapacityWithSealingLore: number;
  readonly maxKnowledgeCarriers: number;
  readonly maxResearchProjects: number;
  readonly probabilityScaleBP: number;
}

export interface CivicsKnowledgeBlueprintContent {
  readonly blueprintId: CivicsBlueprintId;
  readonly effect: CivicsBlueprintEffectContent;
}

export interface CivicsKnowledgeContentEntry {
  readonly knowledgeId: CivicsKnowledgeId;
  readonly prerequisiteIds: readonly CivicsKnowledgeId[];
  readonly researchPoints: number | null;
  readonly materialsPerMonth: number | null;
  readonly effect: CivicsKnowledgeEffectContent;
}

export interface CivicsKnowledgeCharacterProjection {
  readonly characterId: string;
  readonly alive: boolean;
  readonly skillXP: number;
}

/**
 * R4 verified against `src/simulation/characters/monthly.ts`: `completeTeaching`
 * emits `education_completed` with `payload.teacherId` and `payload.learnerId`
 * (the line 586 helper `m2Event` carries the event shape), and
 * `state.completedTeachings` records the same `{teacherId, learnerId}` pair.
 * The payload shape therefore matches and this module accepts the pair from
 * either projection; no `completedTeachings` diff fallback was needed.
 */
export interface CivicsTeachingCompletion {
  readonly teacherId: string;
  readonly learnerId: string;
}

export type CivicsKnowledgeEventDraft =
  | {
      readonly type: 'research_started';
      readonly payload: {
        readonly projectId: string;
        readonly institutionId: string;
        readonly knowledgeId: CivicsKnowledgeId;
        readonly scholarIds: readonly string[];
        readonly trigger: 'player' | 'emergence';
      };
    }
  | {
      readonly type: 'research_cancelled';
      readonly payload: {
        readonly projectId: string;
        readonly reason: 'stalled' | 'institution_dissolved' | 'invented_elsewhere';
      };
    }
  | {
      readonly type: 'knowledge_invented';
      readonly payload: {
        readonly knowledgeId: CivicsKnowledgeId;
        readonly origin: 'initial' | 'research' | 'reinvention';
        readonly inventorId: string | null;
        readonly projectId: string | null;
        readonly carrierIds: readonly string[];
      };
    }
  | {
      readonly type: 'knowledge_transmitted';
      readonly payload: {
        readonly knowledgeId: CivicsKnowledgeId;
        readonly learnerId: string;
        readonly teacherId: string | null;
        readonly via: 'teaching' | 'academy';
      };
    }
  | {
      readonly type: 'knowledge_lost';
      readonly payload: {
        readonly knowledgeId: CivicsKnowledgeId;
        readonly reason: 'carriers_dead' | 'archive_dissolved';
      };
    };

/**
 * Rejection codes returned by `startResearch`. `KNOWLEDGE_NOT_RESEARCHABLE`,
 * `RESEARCH_SLOT_BUSY` and `INSUFFICIENT_STOCK` are the design's M6 codes;
 * `UNAUTHORIZED_ACTOR` is the existing M3 code and covers "the actor is not a
 * living scholar of that active academy with skillXP >= minScholarSkillXP"
 * (and a missing/declining/non-academy host), which the design table leaves
 * without a dedicated literal.
 */
export type CivicsResearchRejectionCode =
  | 'UNAUTHORIZED_ACTOR'
  | 'KNOWLEDGE_NOT_RESEARCHABLE'
  | 'RESEARCH_SLOT_BUSY'
  | 'INSUFFICIENT_STOCK';

export interface StartResearchRequest {
  readonly actorId: string;
  readonly institutionId: string;
  readonly knowledgeId: CivicsKnowledgeId;
  readonly trigger: 'player' | 'emergence';
}

export interface StartResearchInput {
  readonly monthIndex: number;
  readonly research: readonly CivicsResearch[];
  readonly nextProjectSerial: number;
  readonly institutions: readonly CivicsInstitution[];
  readonly blueprints: readonly CivicsKnowledgeBlueprintContent[];
  readonly characters: readonly CivicsKnowledgeCharacterProjection[];
  readonly knowledge: readonly CivicsKnowledge[];
  readonly knowledgeEntries: readonly CivicsKnowledgeContentEntry[];
  readonly accounts: readonly CivicsAccountProjection[];
  readonly rules: CivicsKnowledgeRuleConfig;
  readonly request: StartResearchRequest;
}

export interface CivicsResearchStartPatch {
  readonly knowledge: readonly CivicsKnowledge[];
  readonly research: readonly CivicsResearch[];
  readonly nextProjectSerial: number;
}

export type StartResearchResult =
  | {
      readonly ok: true;
      readonly patch: CivicsResearchStartPatch;
      readonly economy: readonly CivicsEconomyOperation[];
      readonly events: readonly CivicsKnowledgeEventDraft[];
    }
  | { readonly ok: false; readonly code: CivicsResearchRejectionCode };

export interface ResearchMonthlyInput {
  readonly monthIndex: number;
  readonly research: readonly CivicsResearch[];
  readonly institutions: readonly CivicsInstitution[];
  readonly blueprints: readonly CivicsKnowledgeBlueprintContent[];
  readonly characters: readonly CivicsKnowledgeCharacterProjection[];
  readonly knowledge: readonly CivicsKnowledge[];
  readonly knowledgeEntries: readonly CivicsKnowledgeContentEntry[];
  readonly accounts: readonly CivicsAccountProjection[];
  readonly rules: CivicsKnowledgeRuleConfig;
}

export interface CivicsResearchAdvanceResult {
  readonly patch: { readonly research: readonly CivicsResearch[] };
  readonly economy: readonly CivicsEconomyOperation[];
  readonly events: readonly CivicsKnowledgeEventDraft[];
}

export interface KnowledgeMonthlyInput {
  readonly monthIndex: number;
  readonly knowledge: readonly CivicsKnowledge[];
  readonly research: readonly CivicsResearch[];
  readonly institutions: readonly CivicsInstitution[];
  readonly blueprints: readonly CivicsKnowledgeBlueprintContent[];
  readonly characters: readonly CivicsKnowledgeCharacterProjection[];
  readonly knowledgeEntries: readonly CivicsKnowledgeContentEntry[];
  readonly teachingCompletions: readonly CivicsTeachingCompletion[];
  readonly rules: CivicsKnowledgeRuleConfig;
  readonly rng: CivicsRngSource;
}

export interface CivicsKnowledgeMonthlyResult {
  readonly patch: {
    readonly knowledge: readonly CivicsKnowledge[];
    readonly research: readonly CivicsResearch[];
  };
  readonly economy: readonly CivicsEconomyOperation[];
  readonly events: readonly CivicsKnowledgeEventDraft[];
}

const ACCOUNT_KEY_SEPARATOR = '\u0000';

/**
 * Monthly transmission bucket of the frozen `knowledge_monthly` budget class:
 * `M6_KNOWLEDGE_MONTHLY_CAP` (m6Types.ts, design §7) is
 * `10 cancel + 10 invention + 12 transmission + 12 loss + 10 NPC research-start`,
 * and M6-AC-12 caps each knowledge item at one transmitted event per month.
 */
const KNOWLEDGE_MONTHLY_TRANSMISSION_CAP = 12;

function accountKey(settlementId: string, resourceId: string): string {
  return `${settlementId}${ACCOUNT_KEY_SEPARATOR}${resourceId}`;
}

function byProjectId(left: CivicsResearch, right: CivicsResearch): number {
  return compareStableIds(left.projectId, right.projectId);
}

function byInstitutionId(left: CivicsInstitution, right: CivicsInstitution): number {
  return compareStableIds(left.institutionId, right.institutionId);
}

function byKnowledgeId(left: CivicsKnowledge, right: CivicsKnowledge): number {
  return compareStableIds(left.knowledgeId, right.knowledgeId);
}

function cloneKnowledge(entries: readonly CivicsKnowledge[]): CivicsKnowledge[] {
  return entries.map((entry) => ({ ...entry, carrierIds: [...entry.carrierIds] }));
}

function sortUnique(ids: readonly string[]): string[] {
  return [...new Set(ids)].sort(compareStableIds);
}

/** Scholar monthly research points: 0 below the skill gate, otherwise min(12, 4 + floor(skillXP/100)). */
export function researchPointsForScholar(skillXP: number, rules: CivicsKnowledgeRuleConfig): number {
  if (skillXP < rules.minScholarSkillXP) return 0;
  return Math.min(
    rules.pointsMaxPerScholarPerMonth,
    rules.pointsBase + Math.floor(skillXP / rules.skillXpDivisor),
  );
}

/** Monthly breakthrough probability: base + step * overshoot months, capped at max BP. */
export function breakthroughProbabilityBP(overshootMonths: number, rules: CivicsKnowledgeRuleConfig): number {
  const months = Math.max(0, overshootMonths);
  return Math.max(0, Math.min(
    rules.breakthroughMaxBP,
    rules.breakthroughBaseBP + rules.breakthroughStepBP * months,
  ));
}

function academyBlueprint(
  institution: CivicsInstitution,
  blueprintById: ReadonlyMap<string, CivicsKnowledgeBlueprintContent>,
): CivicsKnowledgeBlueprintContent | undefined {
  const blueprint = blueprintById.get(institution.blueprintId);
  if (!blueprint || blueprint.effect.kind !== 'research_and_transmission') return undefined;
  return blueprint;
}

function archiveBlueprint(
  institution: CivicsInstitution,
  blueprintById: ReadonlyMap<string, CivicsKnowledgeBlueprintContent>,
): CivicsKnowledgeBlueprintContent | undefined {
  const blueprint = blueprintById.get(institution.blueprintId);
  if (!blueprint || blueprint.effect.kind !== 'archive_storage') return undefined;
  return blueprint;
}

function eligibleScholars(
  institution: CivicsInstitution,
  characterById: ReadonlyMap<string, CivicsKnowledgeCharacterProjection>,
  rules: CivicsKnowledgeRuleConfig,
): string[] {
  const holders: string[] = [];
  for (const holder of Object.values(institution.roles)) {
    if (holder !== null) holders.push(holder);
  }
  return sortUnique(holders).filter((holderId) => {
    const character = characterById.get(holderId);
    return character !== undefined && character.alive && character.skillXP >= rules.minScholarSkillXP;
  });
}

function livingRoleHolders(
  institution: CivicsInstitution,
  characterById: ReadonlyMap<string, CivicsKnowledgeCharacterProjection>,
): string[] {
  const holders: string[] = [];
  for (const holder of institution.roles ? Object.values(institution.roles) : []) {
    if (holder === null) continue;
    if (characterById.get(holder)?.alive === true) holders.push(holder);
  }
  return sortUnique(holders);
}

function mapKnowledge(entries: readonly CivicsKnowledge[]): Map<string, CivicsKnowledge> {
  return new Map(entries.map((entry) => [entry.knowledgeId, entry]));
}

function mapContent(
  entries: readonly CivicsKnowledgeContentEntry[],
): Map<string, CivicsKnowledgeContentEntry> {
  return new Map(entries.map((entry) => [entry.knowledgeId, entry]));
}

/**
 * Shared start-research rule. The actor must be a living scholar of the active
 * academy with at least `minScholarSkillXP`; the target must be researchable,
 * not already known, have every prerequisite known and not be under another
 * project; every academy hosts at most one project and the cap is enforced.
 */
export function startResearch(input: StartResearchInput): StartResearchResult {
  const blueprintById = new Map<string, CivicsKnowledgeBlueprintContent>();
  for (const blueprint of input.blueprints) blueprintById.set(blueprint.blueprintId, blueprint);
  const characterById = new Map<string, CivicsKnowledgeCharacterProjection>();
  for (const character of input.characters) characterById.set(character.characterId, character);
  const institution = input.institutions.find((candidate) =>
    candidate.institutionId === input.request.institutionId);
  if (!institution || institution.status !== 'active' || !academyBlueprint(institution, blueprintById)) {
    return { ok: false, code: 'UNAUTHORIZED_ACTOR' };
  }
  const actor = characterById.get(input.request.actorId);
  const actorHoldsRole = Object.values(institution.roles).some((holder) => holder === input.request.actorId);
  if (!actor || !actor.alive || !actorHoldsRole || actor.skillXP < input.rules.minScholarSkillXP) {
    return { ok: false, code: 'UNAUTHORIZED_ACTOR' };
  }

  const entryById = mapContent(input.knowledgeEntries);
  const content = entryById.get(input.request.knowledgeId);
  const knowledgeById = mapKnowledge(input.knowledge);
  const target = knowledgeById.get(input.request.knowledgeId);
  if (!content
    || content.researchPoints === null
    || content.materialsPerMonth === null
    || !target
    || target.status === 'known'
    || !content.prerequisiteIds.every((prerequisiteId) =>
      knowledgeById.get(prerequisiteId)?.status === 'known')) {
    return { ok: false, code: 'KNOWLEDGE_NOT_RESEARCHABLE' };
  }

  const busy = input.research.some((project) => project.institutionId === institution.institutionId)
    || input.research.some((project) => project.knowledgeId === input.request.knowledgeId)
    || input.research.length >= input.rules.maxResearchProjects;
  if (busy) return { ok: false, code: 'RESEARCH_SLOT_BUSY' };

  const materialsBalance = input.accounts
    .find((account) =>
      account.settlementId === institution.settlementId
      && account.resourceId === CIVICS_RESOURCE_IDS.materials)?.balance ?? 0;
  if (materialsBalance < content.materialsPerMonth) {
    return { ok: false, code: 'INSUFFICIENT_STOCK' };
  }

  const scholars = eligibleScholars(institution, characterById, input.rules);
  const projectId = formatSequenceId('project', input.nextProjectSerial);
  const project: CivicsResearch = {
    projectId,
    institutionId: institution.institutionId,
    knowledgeId: input.request.knowledgeId,
    startedMonthIndex: input.monthIndex,
    points: 0,
    stalledMonths: 0,
    overshootMonths: 0,
  };
  const research = [...input.research, project].sort(byProjectId);
  return {
    ok: true,
    patch: {
      knowledge: cloneKnowledge(input.knowledge),
      research,
      nextProjectSerial: input.nextProjectSerial + 1,
    },
    economy: [],
    events: [
      {
        type: 'research_started',
        payload: {
          projectId,
          institutionId: institution.institutionId,
          knowledgeId: input.request.knowledgeId,
          scholarIds: scholars.slice(0, input.rules.maxKnowledgeCarriers),
          trigger: input.request.trigger,
        },
      },
    ],
  };
}

/**
 * M6-1 research economics slice: for every valid project whose host is an
 * active academy and whose target is not yet known, pay `materialsPerMonth`
 * from the host settlement (merged into at most one consumption operation per
 * settlement), add the eligible scholars' monthly points and track
 * `overshootMonths` once the target has been reached. An unpayable project
 * stalls without deduction or points; cancellation is emitted by the M6-2
 * stage. Projects with an invalid host or already-known target are left
 * untouched for M6-2 to cancel with an event.
 */
export function advanceResearchMonth(input: ResearchMonthlyInput): CivicsResearchAdvanceResult {
  const blueprintById = new Map<string, CivicsKnowledgeBlueprintContent>();
  for (const blueprint of input.blueprints) blueprintById.set(blueprint.blueprintId, blueprint);
  const institutionById = new Map<string, CivicsInstitution>();
  for (const institution of input.institutions) institutionById.set(institution.institutionId, institution);
  const characterById = new Map<string, CivicsKnowledgeCharacterProjection>();
  for (const character of input.characters) characterById.set(character.characterId, character);
  const entryById = mapContent(input.knowledgeEntries);
  const knownIds = new Set<string>();
  for (const entry of input.knowledge) {
    if (entry.status === 'known') knownIds.add(entry.knowledgeId);
  }
  const balances = new Map<string, number>();
  for (const account of input.accounts) {
    balances.set(accountKey(account.settlementId, account.resourceId), account.balance);
  }

  const consumption = new Map<string, { settlementId: string; amount: number }>();
  const updated: CivicsResearch[] = [];

  for (const project of [...input.research].sort(byProjectId)) {
    const institution = institutionById.get(project.institutionId);
    const content = entryById.get(project.knowledgeId);
    const validHost = institution !== undefined
      && institution.status === 'active'
      && academyBlueprint(institution, blueprintById) !== undefined;
    if (!validHost
      || knownIds.has(project.knowledgeId)
      || !content
      || content.researchPoints === null
      || content.materialsPerMonth === null) {
      updated.push({ ...project });
      continue;
    }

    const key = accountKey(institution.settlementId, CIVICS_RESOURCE_IDS.materials);
    const balance = balances.get(key) ?? 0;
    const cost = content.materialsPerMonth;
    if (balance < cost) {
      updated.push({ ...project, stalledMonths: project.stalledMonths + 1 });
      continue;
    }
    balances.set(key, balance - cost);
    if (cost > 0) {
      const existing = consumption.get(institution.settlementId);
      if (existing) existing.amount += cost;
      else consumption.set(institution.settlementId, { settlementId: institution.settlementId, amount: cost });
    }

    const scholarPoints = eligibleScholars(institution, characterById, input.rules)
      .reduce((sum, scholarId) => sum + researchPointsForScholar(characterById.get(scholarId)!.skillXP, input.rules), 0);
    const atTargetBefore = project.points >= content.researchPoints;
    updated.push({
      ...project,
      points: project.points + scholarPoints,
      stalledMonths: 0,
      overshootMonths: atTargetBefore ? project.overshootMonths + 1 : project.overshootMonths,
    });
  }

  const economy: CivicsEconomyOperation[] = [...consumption.values()]
    .sort((left, right) => compareStableIds(left.settlementId, right.settlementId))
    .map((entry) => ({
      kind: 'consumption' as const,
      settlementId: entry.settlementId,
      resourceId: CIVICS_RESOURCE_IDS.materials,
      amount: entry.amount,
    }));

  return {
    patch: { research: updated.sort(byProjectId) },
    economy,
    events: [],
  };
}

/**
 * Detaches archive links that no longer point at an active archive institution
 * (missing institution, non-active status or non-archive blueprint). Pure and
 * idempotent: input is not mutated, order and every other field are preserved.
 */
export function detachInactiveArchiveLinks(input: {
  readonly knowledge: readonly CivicsKnowledge[];
  readonly institutions: readonly CivicsInstitution[];
  readonly blueprints: readonly CivicsKnowledgeBlueprintContent[];
}): CivicsKnowledge[] {
  const blueprintById = new Map<string, CivicsKnowledgeBlueprintContent>();
  for (const blueprint of input.blueprints) blueprintById.set(blueprint.blueprintId, blueprint);
  const institutionById = new Map<string, CivicsInstitution>();
  for (const institution of input.institutions) institutionById.set(institution.institutionId, institution);
  const working = cloneKnowledge(input.knowledge);
  for (const entry of working) {
    if (entry.archivedInInstitutionId === null) continue;
    const institution = institutionById.get(entry.archivedInInstitutionId);
    if (!institution
      || institution.status !== 'active'
      || archiveBlueprint(institution, blueprintById) === undefined) {
      entry.archivedInInstitutionId = null;
    }
  }
  return working;
}

/**
 * Cancels research projects whose host is no longer a valid host (missing
 * institution, non-active status or non-academy blueprint), mirroring the
 * active-academy host rule used by research advance and the M6-2 stage. Pure
 * and idempotent: input is not mutated, retained projects keep input order and
 * fields, and cancelled entries are sorted by `projectId`.
 */
export function cancelInactiveResearchProjects(input: {
  readonly research: readonly CivicsResearch[];
  readonly institutions: readonly CivicsInstitution[];
  readonly blueprints: readonly CivicsKnowledgeBlueprintContent[];
}): { research: CivicsResearch[]; cancelled: { projectId: string; reason: 'institution_dissolved' }[] } {
  const blueprintById = new Map<string, CivicsKnowledgeBlueprintContent>();
  for (const blueprint of input.blueprints) blueprintById.set(blueprint.blueprintId, blueprint);
  const institutionById = new Map<string, CivicsInstitution>();
  for (const institution of input.institutions) institutionById.set(institution.institutionId, institution);
  const research: CivicsResearch[] = [];
  const cancelled: { projectId: string; reason: 'institution_dissolved' }[] = [];
  for (const project of input.research) {
    const institution = institutionById.get(project.institutionId);
    if (institution !== undefined
      && institution.status === 'active'
      && academyBlueprint(institution, blueprintById) !== undefined) {
      research.push({ ...project });
      continue;
    }
    cancelled.push({ projectId: project.projectId, reason: 'institution_dissolved' });
  }
  cancelled.sort((left, right) => compareStableIds(left.projectId, right.projectId));
  return { research, cancelled };
}

/**
 * M6-2 knowledge stage. Phase order (design §5):
 * 1. normalize/clean carriers (dead or missing characters are removed);
 * 2. cancel invalid research (dissolved host, known target, stalled >= 3,
 *    missing prerequisite);
 * 3. teaching transmissions (each knowledge at most once per month; a carrier
 *    teacher teaches every eligible knowledge it holds);
 * 4. academy transmissions every `academyTransmissionIntervalMonths`, sharing
 *    the same monthly transmitted set and 12-event bucket;
 * 5. archive maintenance: clear dissolved links, enforce capacity (the
 *    archive's own required knowledge is protected from eviction), force-place
 *    an active archive's blueprint required knowledge when it has no carrier
 *    and no active-archive link (evicting the archive's most-carried
 *    non-required entry when full), then load free slots most vulnerable
 *    first;
 * 6. breakthrough draws on `m6_research` and invention (origin research or
 *    reinvention);
 * 7. loss detection with a same-month cascade across the prerequisite DAG:
 *    a known entry whose prerequisite is no longer known is lost too so
 *    I-07 stays closed; cascaded entries drop carriers and archive links;
 * 8. cancel projects whose prerequisites were lost in step 7.
 */
export function resolveKnowledgeMonthly(input: KnowledgeMonthlyInput): CivicsKnowledgeMonthlyResult {
  const blueprintById = new Map<string, CivicsKnowledgeBlueprintContent>();
  for (const blueprint of input.blueprints) blueprintById.set(blueprint.blueprintId, blueprint);
  const institutionById = new Map<string, CivicsInstitution>();
  for (const institution of input.institutions) institutionById.set(institution.institutionId, institution);
  const characterById = new Map<string, CivicsKnowledgeCharacterProjection>();
  for (const character of input.characters) characterById.set(character.characterId, character);
  const entryById = mapContent(input.knowledgeEntries);

  const activeAcademyIds = new Set<string>();
  for (const institution of [...input.institutions].sort(byInstitutionId)) {
    if (institution.status === 'active' && academyBlueprint(institution, blueprintById)) {
      activeAcademyIds.add(institution.institutionId);
    }
  }

  const working = cloneKnowledge(input.knowledge);
  const workingById = mapKnowledge(working);
  const events: CivicsKnowledgeEventDraft[] = [];
  // Snapshot before carrier cleanup: a known entry with no carriers at month
  // start was already unlinked by an archive dissolution/decline in an earlier
  // month, so losing it now is `archive_dissolved`, not `carriers_dead`.
  const zeroCarriersAtMonthStart = new Set(
    working.filter((entry) => entry.carrierIds.length === 0).map((entry) => entry.knowledgeId),
  );

  // -- Phase 1: clean dead carriers and normalize lost/unknown entries.
  for (const entry of working) {
    if (entry.status === 'unknown') {
      entry.carrierIds = [];
      entry.archivedInInstitutionId = null;
    } else if (entry.status === 'lost') {
      entry.carrierIds = [];
      entry.archivedInInstitutionId = null;
    } else {
      entry.carrierIds = sortUnique(entry.carrierIds)
        .filter((carrierId) => characterById.get(carrierId)?.alive === true)
        .slice(0, input.rules.maxKnowledgeCarriers);
    }
  }

  // -- Phase 2: cancel invalid research projects.
  let research: CivicsResearch[] = [];
  for (const project of [...input.research].sort(byProjectId)) {
    const cancel = (reason: 'stalled' | 'institution_dissolved' | 'invented_elsewhere') => {
      events.push({ type: 'research_cancelled', payload: { projectId: project.projectId, reason } });
    };
    if (!activeAcademyIds.has(project.institutionId)) {
      cancel('institution_dissolved');
      continue;
    }
    const target = workingById.get(project.knowledgeId);
    if (!target || target.status === 'known') {
      cancel('invented_elsewhere');
      continue;
    }
    const content = entryById.get(project.knowledgeId);
    if (project.stalledMonths >= input.rules.stallCancelMonths
      || !content
      || content.researchPoints === null
      || content.materialsPerMonth === null
      || !content.prerequisiteIds.every((prerequisiteId) =>
        workingById.get(prerequisiteId)?.status === 'known')) {
      cancel('stalled');
      continue;
    }
    research.push(project);
  }

  // -- Phase 3: teaching transmissions. One shared monthly set keeps each
  // knowledge at one event per month; a carrier teacher teaches every eligible
  // knowledge it holds until the monthly 12-event bucket is reached.
  const transmittedThisMonth = new Set<string>();
  const teachingCompletions = [...input.teachingCompletions].sort((left, right) =>
    compareStableIds(left.teacherId, right.teacherId) || compareStableIds(left.learnerId, right.learnerId));
  const knowledgeCandidates = [...working].sort(byKnowledgeId);
  for (const completion of teachingCompletions) {
    if (transmittedThisMonth.size >= KNOWLEDGE_MONTHLY_TRANSMISSION_CAP) break;
    const { teacherId, learnerId } = completion;
    if (teacherId === learnerId) continue;
    if (characterById.get(teacherId)?.alive !== true || characterById.get(learnerId)?.alive !== true) continue;
    for (const entry of knowledgeCandidates) {
      if (transmittedThisMonth.size >= KNOWLEDGE_MONTHLY_TRANSMISSION_CAP) break;
      if (entry.status !== 'known'
        || !entry.carrierIds.includes(teacherId)
        || entry.carrierIds.includes(learnerId)
        || entry.carrierIds.length >= input.rules.maxKnowledgeCarriers
        || transmittedThisMonth.has(entry.knowledgeId)) continue;
      entry.carrierIds = sortUnique([...entry.carrierIds, learnerId]);
      transmittedThisMonth.add(entry.knowledgeId);
      events.push({
        type: 'knowledge_transmitted',
        payload: { knowledgeId: entry.knowledgeId, learnerId, teacherId, via: 'teaching' },
      });
    }
  }

  // -- Phase 4: academy transmissions every N months for every active academy,
  // sharing the month's transmitted set and 12-event bucket.
  const interval = input.rules.academyTransmissionIntervalMonths;
  if (interval > 0 && input.monthIndex % interval === 0) {
    const academies = [...input.institutions]
      .filter((institution) => institution.status === 'active' && academyBlueprint(institution, blueprintById))
      .sort(byInstitutionId);
    for (const academy of academies) {
      const scholars = livingRoleHolders(academy, characterById);
      if (scholars.length === 0) continue;
      const perCycle = Math.max(0, input.rules.academyTransmissionKnowledgePerCycle);
      for (let index = 0; index < perCycle; index += 1) {
        if (transmittedThisMonth.size >= KNOWLEDGE_MONTHLY_TRANSMISSION_CAP) break;
        const candidates = working
          .filter((entry) =>
            entry.status === 'known'
            && entry.carrierIds.length < input.rules.maxKnowledgeCarriers
            && !transmittedThisMonth.has(entry.knowledgeId)
            && scholars.some((scholarId) => !entry.carrierIds.includes(scholarId)))
          .sort((left, right) =>
            left.carrierIds.length - right.carrierIds.length || compareStableIds(left.knowledgeId, right.knowledgeId));
        const chosen = candidates[0];
        if (!chosen) break;
        const learnerId = scholars.find((scholarId) => !chosen.carrierIds.includes(scholarId));
        if (!learnerId) break;
        chosen.carrierIds = sortUnique([...chosen.carrierIds, learnerId]);
        transmittedThisMonth.add(chosen.knowledgeId);
        events.push({
          type: 'knowledge_transmitted',
          payload: { knowledgeId: chosen.knowledgeId, learnerId, teacherId: null, via: 'academy' },
        });
      }
    }
  }

  // -- Phase 5: archive maintenance and loading.
  const activeArchives = [...input.institutions]
    .filter((institution) => institution.status === 'active' && archiveBlueprint(institution, blueprintById))
    .sort(byInstitutionId);
  const activeArchiveIds = new Set(activeArchives.map((archive) => archive.institutionId));
  const archiveDissolvedThisMonth = new Set<string>();
  for (const entry of working) {
    if (entry.archivedInInstitutionId === null) continue;
    if (entry.status !== 'known') {
      entry.archivedInInstitutionId = null;
      continue;
    }
    if (!activeArchiveIds.has(entry.archivedInInstitutionId)) {
      entry.archivedInInstitutionId = null;
      archiveDissolvedThisMonth.add(entry.knowledgeId);
    }
  }
  const sealingLoreKnown = working.some((entry) =>
    entry.status === 'known' && entryById.get(entry.knowledgeId)?.effect.kind === 'archive_capacity_override');
  const archiveCapacity = sealingLoreKnown
    ? input.rules.archiveCapacityWithSealingLore
    : input.rules.archiveCapacityBase;
  for (const archive of activeArchives) {
    const requiredKnowledgeId = CIVICS_BLUEPRINT_REQUIRED_KNOWLEDGE[archive.blueprintId];
    const linked = working
      .filter((entry) => entry.status === 'known' && entry.archivedInInstitutionId === archive.institutionId)
      .sort((left, right) => {
        // `slice(archiveCapacity)` drops the tail, so the archive's own required
        // knowledge sorts first to keep it last in eviction order.
        const leftRequired = requiredKnowledgeId !== null && left.knowledgeId === requiredKnowledgeId;
        const rightRequired = requiredKnowledgeId !== null && right.knowledgeId === requiredKnowledgeId;
        if (leftRequired !== rightRequired) return leftRequired ? -1 : 1;
        return left.carrierIds.length - right.carrierIds.length || compareStableIds(left.knowledgeId, right.knowledgeId);
      });
    for (const evicted of linked.slice(archiveCapacity)) evicted.archivedInInstitutionId = null;
  }
  // -- Phase 5b: protect each active archive's blueprint required knowledge.
  // A known required entry with no carrier and no active-archive link would be
  // lost in Phase 7; force it into the archive, evicting the most-carried
  // non-required linked entry when the archive is full (tie: larger id).
  for (const archive of activeArchives) {
    const requiredKnowledgeId = CIVICS_BLUEPRINT_REQUIRED_KNOWLEDGE[archive.blueprintId];
    if (requiredKnowledgeId === null) continue;
    const requiredEntry = workingById.get(requiredKnowledgeId);
    if (!requiredEntry
      || requiredEntry.status !== 'known'
      || requiredEntry.carrierIds.length > 0
      || requiredEntry.archivedInInstitutionId !== null) {
      continue;
    }
    const linkedKnown = working.filter((entry) =>
      entry.status === 'known'
      && entry.archivedInInstitutionId === archive.institutionId
      && entry.knowledgeId !== requiredKnowledgeId);
    if (linkedKnown.length < archiveCapacity) {
      requiredEntry.archivedInInstitutionId = archive.institutionId;
      continue;
    }
    const evicted = linkedKnown.sort((left, right) =>
      right.carrierIds.length - left.carrierIds.length
      || compareStableIds(right.knowledgeId, left.knowledgeId))[0];
    if (evicted === undefined) continue;
    evicted.archivedInInstitutionId = null;
    requiredEntry.archivedInInstitutionId = archive.institutionId;
  }
  const assignedThisFill = new Set<string>();
  for (const archive of activeArchives) {
    const linkedCount = working
      .filter((entry) => entry.status === 'known' && entry.archivedInInstitutionId === archive.institutionId).length;
    let freeSlots = Math.max(0, archiveCapacity - linkedCount);
    if (freeSlots === 0) continue;
    const candidates = working
      .filter((entry) =>
        entry.status === 'known'
        && entry.archivedInInstitutionId === null
        && !assignedThisFill.has(entry.knowledgeId))
      .sort((left, right) =>
        left.carrierIds.length - right.carrierIds.length || compareStableIds(left.knowledgeId, right.knowledgeId));
    for (const candidate of candidates) {
      if (freeSlots === 0) break;
      candidate.archivedInInstitutionId = archive.institutionId;
      assignedThisFill.add(candidate.knowledgeId);
      freeSlots -= 1;
    }
  }

  // -- Phase 6: breakthrough draws and invention.
  const survivors: CivicsResearch[] = [];
  for (const project of research) {
    const cancel = (reason: 'stalled' | 'institution_dissolved' | 'invented_elsewhere') => {
      events.push({ type: 'research_cancelled', payload: { projectId: project.projectId, reason } });
    };
    const academy = institutionById.get(project.institutionId);
    if (!academy || !activeAcademyIds.has(project.institutionId)) {
      cancel('institution_dissolved');
      continue;
    }
    const target = workingById.get(project.knowledgeId);
    if (!target || target.status === 'known') {
      cancel('invented_elsewhere');
      continue;
    }
    const content = entryById.get(project.knowledgeId);
    if (!content || content.researchPoints === null || content.materialsPerMonth === null) {
      cancel('stalled');
      continue;
    }
    if (project.points < content.researchPoints) {
      survivors.push(project);
      continue;
    }
    // A stalled project (unpaid materials this month) does not draw for breakthrough.
    if (project.stalledMonths > 0) {
      survivors.push(project);
      continue;
    }
    const scholars = eligibleScholars(academy, characterById, input.rules);
    if (scholars.length === 0) {
      survivors.push(project);
      continue;
    }
    const probability = breakthroughProbabilityBP(project.overshootMonths, input.rules);
    const roll = input.rng.nextInt(M6_RNG_STREAMS.research, input.rules.probabilityScaleBP);
    if (roll >= probability) {
      survivors.push(project);
      continue;
    }
    const carriers = scholars.slice(0, input.rules.maxKnowledgeCarriers);
    const inventorId = carriers[0]!;
    const origin: 'research' | 'reinvention' = target.status === 'lost' ? 'reinvention' : 'research';
    target.status = 'known';
    target.inventedMonthIndex = input.monthIndex;
    target.inventorId = inventorId;
    target.carrierIds = carriers;
    target.archivedInInstitutionId = null;
    events.push({
      type: 'knowledge_invented',
      payload: {
        knowledgeId: target.knowledgeId,
        origin,
        inventorId,
        projectId: project.projectId,
        carrierIds: carriers,
      },
    });
  }
  research = survivors;

  // -- Phase 7: loss detection with prerequisite-closure cascade.
  const lossReasonById = new Map<string, 'carriers_dead' | 'archive_dissolved'>();
  for (const entry of working) {
    if (entry.status !== 'known') continue;
    if (entry.carrierIds.length > 0 || entry.archivedInInstitutionId !== null) continue;
    const reason: 'carriers_dead' | 'archive_dissolved' = archiveDissolvedThisMonth.has(entry.knowledgeId)
      || zeroCarriersAtMonthStart.has(entry.knowledgeId)
      ? 'archive_dissolved'
      : 'carriers_dead';
    entry.status = 'lost';
    entry.carrierIds = [];
    entry.archivedInInstitutionId = null;
    lossReasonById.set(entry.knowledgeId, reason);
    events.push({ type: 'knowledge_lost', payload: { knowledgeId: entry.knowledgeId, reason } });
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const entry of working) {
      if (entry.status !== 'known') continue;
      const content = entryById.get(entry.knowledgeId);
      if (!content) continue;
      const brokenPrerequisites = content.prerequisiteIds
        .filter((prerequisiteId) => workingById.get(prerequisiteId)?.status !== 'known')
        .sort(compareStableIds);
      if (brokenPrerequisites.length === 0) continue;
      const reason = lossReasonById.get(brokenPrerequisites[0]!) ?? 'carriers_dead';
      entry.status = 'lost';
      entry.carrierIds = [];
      entry.archivedInInstitutionId = null;
      lossReasonById.set(entry.knowledgeId, reason);
      events.push({ type: 'knowledge_lost', payload: { knowledgeId: entry.knowledgeId, reason } });
      changed = true;
    }
  }

  // -- Phase 8: cancel projects invalidated by the loss cascade.
  const finalResearch: CivicsResearch[] = [];
  for (const project of research.sort(byProjectId)) {
    const cancel = (reason: 'stalled' | 'institution_dissolved' | 'invented_elsewhere') => {
      events.push({ type: 'research_cancelled', payload: { projectId: project.projectId, reason } });
    };
    if (!activeAcademyIds.has(project.institutionId)) {
      cancel('institution_dissolved');
      continue;
    }
    const target = workingById.get(project.knowledgeId);
    if (!target || target.status === 'known') {
      cancel('invented_elsewhere');
      continue;
    }
    const content = entryById.get(project.knowledgeId);
    if (!content
      || content.researchPoints === null
      || content.materialsPerMonth === null
      || !content.prerequisiteIds.every((prerequisiteId) =>
        workingById.get(prerequisiteId)?.status === 'known')) {
      cancel('stalled');
      continue;
    }
    finalResearch.push(project);
  }

  return {
    patch: { knowledge: working, research: finalResearch },
    economy: [],
    events,
  };
}
