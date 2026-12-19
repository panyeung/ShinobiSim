/**
 * M7 supernatural pure rules: pacts (design §3.5, §4.1, §4.2 I-06/I-11/I-12,
 * §5.1 offer_pact/break_pact, §5.2 M7-3, §5.3 clean-up responsibilities).
 *
 * Layer boundary: this module imports only pure helpers (`../core/ids`),
 * the frozen supernatural vocabulary (`./types`) and the frozen stream names
 * (`./streams`). Pact rules, state projections, settlement authority and the
 * RNG are injected; no engine/persistence/worker/app or `core/m7*` import
 * exists here. The result bundle is a pact/creature state patch plus economy
 * operations plus event drafts for `m7Engine.ts` / `monthCore.ts` to apply.
 *
 * Interpretations recorded for the reviewer (design text is brief):
 * - `offer_pact`/`break_pact` execution order: acting character availability
 *   (alive, not realm-bound, not imprisoned) is checked first; then for offers
 *   settlement spend authority, patron-kind match, per-character cap, global
 *   active cap (8), per-patron caps (2 for creatures/ruins/realms) and the
 *   patron's own gates. The global active-pact cap reuses `PACT_PATRON_LIMIT`
 *   because the closed M7 rejection vocabulary has no separate total cap code.
 * - `resolvePactMonth` follows the frozen order: (1) clean up pacts whose
 *   partner is no longer pact-capable (deceased or realm-bound; I-06 requires a
 *   living non-realm-bound partner) or whose patron is no longer available
 *   (dead creature patron, I-16), emitting `pact_ended(partner_died)` and
 *   writing `pact_broken` memory; (2) at most one NPC autonomous formation,
 *   chosen by one `m7_pact` draw over the stable-ordered eligible candidate
 *   list; (3) tithe each active pact in `pactId` order (full payment ->
 *   one merged `consumption` operation per pact; balance below tithe amount ->
 *   no partial debit, `pact_tithe_shortfall` + `breachCount+1` +
 *   `pact_breached(tithe_shortfall)` + `pact_broken` memory, `pact_ended(broken)`
 *   at the breach limit); (4) expiry `monthIndex >= startedMonthIndex +
 *   termMonths` -> `pact_ended(fulfilled)`. The newly formed NPC pact is
 *   active for step (3) in the same month (fixed stage order).
 * - `pact_monthly` event budget (I-13, §6.2; `M7_PACT_MONTHLY_CAP = 24 = 8 x 3`,
 *   injected through `limits.maxPactMonthlyEvents`): the engine rejects a whole
 *   month atomically when a budget class exceeds its cap, so `resolvePactMonth`
 *   self-limits its own `pact_monthly` drafts. Before step (2) it computes a
 *   deterministic worst-case event count: one `pact_ended` per clean-up ending
 *   plus, for each surviving pact, the worst tithe path (shortfall + breached +
 *   at most one ending: `pact_ended(broken)` when the breach reaches the limit,
 *   otherwise `pact_ended(fulfilled)` only if the pact is already due to
 *   expire) — at most 3 events per pact; an NPC formation would add at most 3
 *   events (`pact_formed` + its own shortfall, which cannot end in the same
 *   month because content `termMonths >= 1`; the shortfall itself is
 *   `pact_tithe_shortfall` + `pact_breached`, or 3 when `breachLimit <= 1`).
 *   When `worstExisting + worstNew > maxPactMonthlyEvents` the month skips NPC
 *   formation (design says at most 1/month, so 0 is legal), and the `m7_pact`
 *   draw is NOT taken — the same replayable behaviour as "no candidates" —
 *   while candidate ordering and the draw itself are unchanged whenever
 *   formation runs. Without formation, valid I-06 inputs stay within the cap:
 *   `c + 3 * (8 - c) <= 24` because each clean-up ending frees a slot, so the
 *   estimate is never over-conservative below the reachable 24-event maximum
 *   (the fixed 24-event test still hits exactly 24).
 * - `partner_died` clean-up also writes `pact_broken` memory (design §5.2
 *   "清 obligation/感情" and the card's clean-up note); fulfilled expiry keeps
 *   memory unchanged. Only non-fulfilled endings write `pact_broken`.
 * - `pact_ended` / `pact_breached` / `pact_tithe_shortfall` remove the pact
 *   from `pacts[]` and strip every creature obligation that references it.
 * - Formation memory (`pacted`) follows the §3.5 table: `beast_bond` records it
 *   on its patron creature; `spirit_covenant` records it on active creatures in
 *   the patron ruin's province; `guardian_ward` and `forbidden_bargain` add no
 *   formation memory. Breach memory (`pact_broken`) targets the patron creature
 *   or, for ruin/realm patrons, the active creatures in the patron's seat
 *   province (ruin province or the realm gate ruin's province).
 * - Memory ids use `deriveStableId('memory', '<creatureId>|<monthIndex>|<i>')`
 *   with the first unused index for that creature+month, then sort by
 *   `(monthIndex, memoryId)` and drop the oldest entries beyond the injected
 *   cap. This stays collision-free with other M7 stages writing memory in the
 *   same month and matches `m7MemoryId` in `core/m7Types.ts`.
 * - Currency is never a tithe resource: only injected `food`/`materials`
 *   accounts are debited and every consumption operation names one of them.
 */

import { compareStableIds, deriveStableId, formatSequenceId } from '../core/ids';
import { M7_RNG_STREAMS } from './streams';
import {
  M7_PACT_KINDS,
  type M7CreatureMemoryKind,
  type M7PatronKind,
  type M7PactKind,
  type M7PactTrigger,
  type M7SupernaturalCreatureMemoryView,
  type M7SupernaturalCreatureObligationView,
  type M7SupernaturalCreatureView,
  type M7SupernaturalPactView,
  type M7SupernaturalRealmView,
  type M7SupernaturalRuinView,
  type M7TitheResourceId,
} from './types';

// ---------------------------------------------------------------------------
// Public vocabulary
// ---------------------------------------------------------------------------

/** One pact rule record projected from the injected M7 content pack (§3.5). */
export interface PactRuleSource {
  readonly patronKind: M7PatronKind;
  readonly titheResourceId: M7TitheResourceId;
  readonly titheAmount: number;
  readonly termMonths: number;
  readonly grantBP: number;
}

/** Injected content surface; `m7Content()` satisfies it structurally. */
export interface PactContentProjection {
  pactRule(pactKind: M7PactKind): PactRuleSource;
}

/** Injected frozen limits (single source: `core/m7Types.ts` constants). */
export interface PactLimits {
  readonly maxActivePacts: number;
  readonly maxPactsPerCharacter: number;
  readonly maxPactsPerCreaturePatron: number;
  readonly maxPactsPerRuinPatron: number;
  readonly maxPactsPerRealmPatron: number;
  readonly breachLimit: number;
  readonly creatureMemoryCap: number;
  /** `pact_monthly` event budget (§6.2, single source `M7_PACT_MONTHLY_CAP = 24`). */
  readonly maxPactMonthlyEvents: number;
}

/** Injected `derivePoliticsAuthority` spend-authority口径（`account.spend:<settlementId>`). */
export interface PactAuthority {
  canSpend(characterId: string, settlementId: string): boolean;
}

/** Injected RNG surface; `RngStreams` satisfies it structurally. */
export interface PactRng {
  nextInt(streamName: string, maxExclusive: number): number;
}

export interface PactCharacterProjection {
  readonly characterId: string;
  readonly status: 'living' | 'deceased';
  readonly provinceId: string | null;
  readonly realmBound: boolean;
  readonly imprisoned: boolean;
}

export interface PactAccountProjection {
  readonly settlementId: string;
  /** `food` / `materials` are tithed; any other resource (e.g. currency) is never debited. */
  readonly resourceId: string;
  readonly balance: number;
}

export interface PactStateProjection {
  readonly monthIndex: number;
  readonly characters: readonly PactCharacterProjection[];
  readonly ruins: readonly M7SupernaturalRuinView[];
  readonly creatures: readonly M7SupernaturalCreatureView[];
  readonly pacts: readonly M7SupernaturalPactView[];
  readonly realms: readonly M7SupernaturalRealmView[];
  readonly nextPactSerial: number;
  readonly settlementIds: readonly string[];
  readonly accounts: readonly PactAccountProjection[];
}

export type PactRejectionCode =
  | 'CHARACTER_UNAVAILABLE'
  | 'NO_DEBIT_AUTHORITY'
  | 'PACT_KIND_MISMATCH'
  | 'PACT_PATRON_LIMIT'
  | 'PACT_PARTNER_LIMIT'
  | 'PATRON_UNAVAILABLE'
  | 'PACT_NOT_FOUND'
  | 'NOT_PACT_PARTNER';

export interface PactRejection {
  readonly ok: false;
  readonly code: PactRejectionCode;
}

export type PactEntityKind = 'pact' | 'creature' | 'ruin' | 'realm' | 'character' | 'settlement';

export interface PactEntityRef {
  readonly kind: PactEntityKind;
  readonly id: string;
}

export interface PactConsumptionOperation {
  readonly kind: 'consumption';
  readonly settlementId: string;
  readonly resourceId: M7TitheResourceId;
  readonly amount: number;
}

export interface PactFormedEventDraft {
  readonly type: 'pact_formed';
  readonly budgetClass: 'public_command' | 'pact_monthly';
  readonly participants: readonly PactEntityRef[];
  readonly payload: {
    readonly pactId: string;
    readonly kind: M7PactKind;
    readonly patronRef: { readonly kind: M7PatronKind; readonly id: string };
    readonly partnerCharacterId: string;
    readonly settlementId: string;
    readonly titheResourceId: M7TitheResourceId;
    readonly titheAmount: number;
    readonly termMonths: number;
    readonly trigger: M7PactTrigger;
  };
}

export interface PactTitheShortfallEventDraft {
  readonly type: 'pact_tithe_shortfall';
  readonly budgetClass: 'pact_monthly';
  readonly participants: readonly PactEntityRef[];
  readonly payload: {
    readonly pactId: string;
    readonly settlementId: string;
    readonly resourceId: M7TitheResourceId;
    readonly required: number;
    readonly available: number;
    readonly breachCount: number;
  };
}

export interface PactBreachedEventDraft {
  readonly type: 'pact_breached';
  readonly budgetClass: 'public_command' | 'pact_monthly';
  readonly participants: readonly PactEntityRef[];
  readonly payload: {
    readonly pactId: string;
    readonly reason: 'tithe_shortfall' | 'partner_break';
    readonly breachCount: number;
  };
}

export interface PactEndedEventDraft {
  readonly type: 'pact_ended';
  readonly budgetClass: 'public_command' | 'pact_monthly';
  readonly participants: readonly PactEntityRef[];
  readonly payload: {
    readonly pactId: string;
    readonly reason: 'fulfilled' | 'broken' | 'partner_died';
    readonly endedMonthIndex: number;
  };
}

export type PactEventDraft =
  | PactFormedEventDraft
  | PactTitheShortfallEventDraft
  | PactBreachedEventDraft
  | PactEndedEventDraft;

export interface PactCreatureUpdate {
  readonly creatureId: string;
  readonly memory: readonly M7SupernaturalCreatureMemoryView[];
  readonly obligations: readonly M7SupernaturalCreatureObligationView[];
}

export interface PactPatch {
  readonly pacts: readonly M7SupernaturalPactView[];
  readonly nextPactSerial: number;
  readonly creatureUpdates: readonly PactCreatureUpdate[];
}

export interface PactResult {
  readonly patch: PactPatch;
  readonly economyOperations: readonly PactConsumptionOperation[];
  readonly events: readonly PactEventDraft[];
}

export type PactCommandOutcome =
  | { readonly ok: true; readonly result: PactResult }
  | PactRejection;

export interface NpcPactCandidate {
  readonly characterId: string;
  readonly kind: M7PactKind;
  readonly patronRef: { readonly kind: M7PatronKind; readonly id: string };
  readonly settlementId: string;
}

export interface PactOfferInput {
  readonly state: PactStateProjection;
  readonly content: PactContentProjection;
  readonly limits: PactLimits;
  readonly authority: PactAuthority;
  readonly actingCharacterId: string;
  readonly kind: M7PactKind;
  readonly patronRef: { readonly kind: M7PatronKind; readonly id: string };
  readonly settlementId: string;
}

export interface PactBreakInput {
  readonly state: PactStateProjection;
  readonly limits: PactLimits;
  readonly actingCharacterId: string;
  readonly pactId: string;
}

export interface PactMonthInput {
  readonly state: PactStateProjection;
  readonly content: PactContentProjection;
  readonly limits: PactLimits;
  readonly authority: PactAuthority;
  readonly rng: PactRng;
}

export interface NpcPactCandidateInput {
  readonly state: PactStateProjection;
  readonly content: PactContentProjection;
  readonly limits: PactLimits;
  readonly authority: PactAuthority;
}

// ---------------------------------------------------------------------------
// Internal projections and helpers
// ---------------------------------------------------------------------------

interface WorkingCreature {
  readonly creature: M7SupernaturalCreatureView;
  memory: M7SupernaturalCreatureMemoryView[];
  obligations: M7SupernaturalCreatureObligationView[];
  changed: boolean;
}

interface StateLookup {
  readonly characterById: ReadonlyMap<string, PactCharacterProjection>;
  readonly creatureById: ReadonlyMap<string, M7SupernaturalCreatureView>;
  readonly ruinById: ReadonlyMap<string, M7SupernaturalRuinView>;
  readonly realmById: ReadonlyMap<string, M7SupernaturalRealmView>;
}

function lookupState(state: PactStateProjection): StateLookup {
  return {
    characterById: new Map(state.characters.map((entry) => [entry.characterId, entry])),
    creatureById: new Map(state.creatures.map((entry) => [entry.creatureId, entry])),
    ruinById: new Map(state.ruins.map((entry) => [entry.ruinId, entry])),
    realmById: new Map(state.realms.map((entry) => [entry.realmId, entry])),
  };
}

function sortPacts(pacts: readonly M7SupernaturalPactView[]): M7SupernaturalPactView[] {
  return [...pacts].sort((left, right) => compareStableIds(left.pactId, right.pactId));
}

function canonicalParticipants(refs: readonly PactEntityRef[]): PactEntityRef[] {
  const byKey = new Map<string, PactEntityRef>();
  for (const ref of refs) byKey.set(`${ref.kind}\u0000${ref.id}`, ref);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function actorAvailable(state: PactStateProjection, actingCharacterId: string): PactCharacterProjection | null {
  const lookup = lookupState(state);
  const actor = lookup.characterById.get(actingCharacterId);
  if (actor === undefined) return null;
  if (actor.status !== 'living' || actor.realmBound || actor.imprisoned) return null;
  return actor;
}

function partnerCapable(partner: PactCharacterProjection | undefined): boolean {
  return partner !== undefined && partner.status === 'living' && !partner.realmBound;
}

function patronCap(kind: M7PatronKind, limits: PactLimits): number {
  if (kind === 'creature') return limits.maxPactsPerCreaturePatron;
  if (kind === 'ruin') return limits.maxPactsPerRuinPatron;
  return limits.maxPactsPerRealmPatron;
}

function countPatronPacts(
  pacts: readonly M7SupernaturalPactView[],
  patronRef: { readonly kind: M7PatronKind; readonly id: string },
): number {
  return pacts.filter((entry) =>
    entry.patronRef.kind === patronRef.kind && entry.patronRef.id === patronRef.id).length;
}

function patronAvailable(
  state: PactStateProjection,
  patronRef: { readonly kind: M7PatronKind; readonly id: string },
): boolean {
  const lookup = lookupState(state);
  if (patronRef.kind === 'creature') {
    return lookup.creatureById.get(patronRef.id)?.status === 'active';
  }
  if (patronRef.kind === 'ruin') {
    return lookup.ruinById.get(patronRef.id)?.wardBroken === true;
  }
  return lookup.realmById.get(patronRef.id)?.status === 'open';
}

function rejects(code: PactRejectionCode): PactRejection {
  return { ok: false, code };
}

/**
 * Shared offer eligibility (player command and NPC autonomous formation call
 * the same function; `trigger` only chooses the event budget class).
 */
function validateOfferEligibility(
  state: PactStateProjection,
  content: PactContentProjection,
  limits: PactLimits,
  authority: PactAuthority,
  actor: PactCharacterProjection,
  kind: M7PactKind,
  patronRef: { readonly kind: M7PatronKind; readonly id: string },
  settlementId: string,
): PactRejection | null {
  if (!authority.canSpend(actor.characterId, settlementId)) {
    return rejects('NO_DEBIT_AUTHORITY');
  }
  const rule = content.pactRule(kind);
  if (patronRef.kind !== rule.patronKind) {
    return rejects('PACT_KIND_MISMATCH');
  }
  if (state.pacts.filter((entry) => entry.partnerCharacterId === actor.characterId).length
    >= limits.maxPactsPerCharacter) {
    return rejects('PACT_PARTNER_LIMIT');
  }
  if (state.pacts.length >= limits.maxActivePacts) {
    return rejects('PACT_PATRON_LIMIT');
  }
  if (countPatronPacts(state.pacts, patronRef) >= patronCap(patronRef.kind, limits)) {
    return rejects('PACT_PATRON_LIMIT');
  }
  const lookup = lookupState(state);
  const actorProvinceId = actor.provinceId;
  if (patronRef.kind === 'creature') {
    const creature = lookup.creatureById.get(patronRef.id);
    if (creature === undefined || creature.status !== 'active') {
      return rejects('PATRON_UNAVAILABLE');
    }
    if (actorProvinceId === null || creature.provinceId !== actorProvinceId) {
      return rejects('PATRON_UNAVAILABLE');
    }
    if (!creature.goals.some((goal) => goal.kind === 'seek_pact')) {
      return rejects('PATRON_UNAVAILABLE');
    }
    return null;
  }
  if (patronRef.kind === 'ruin') {
    const ruin = lookup.ruinById.get(patronRef.id);
    if (ruin === undefined || !ruin.wardBroken) {
      return rejects('PATRON_UNAVAILABLE');
    }
    return null;
  }
  const realm = lookup.realmById.get(patronRef.id);
  if (realm === undefined || realm.status !== 'open') {
    return rejects('PATRON_UNAVAILABLE');
  }
  const gateRuin = lookup.ruinById.get(realm.gateRuinId);
  if (gateRuin === undefined || actorProvinceId === null || gateRuin.provinceId !== actorProvinceId) {
    return rejects('PATRON_UNAVAILABLE');
  }
  return null;
}

function createPactRecord(
  pactId: string,
  kind: M7PactKind,
  rule: PactRuleSource,
  patronRef: { readonly kind: M7PatronKind; readonly id: string },
  partnerCharacterId: string,
  settlementId: string,
  startedMonthIndex: number,
  trigger: M7PactTrigger,
): M7SupernaturalPactView {
  return {
    pactId,
    kind,
    patronRef: { kind: patronRef.kind, id: patronRef.id },
    partnerCharacterId,
    settlementId,
    titheResourceId: rule.titheResourceId,
    titheAmount: rule.titheAmount,
    startedMonthIndex,
    termMonths: rule.termMonths,
    breachCount: 0,
    trigger,
  };
}

function patronSeatProvinceId(
  state: PactStateProjection,
  patronRef: { readonly kind: M7PatronKind; readonly id: string },
): string | null {
  const lookup = lookupState(state);
  if (patronRef.kind === 'creature') {
    const creature = lookup.creatureById.get(patronRef.id);
    return creature !== undefined && creature.status === 'active' ? creature.provinceId : null;
  }
  if (patronRef.kind === 'ruin') {
    return lookup.ruinById.get(patronRef.id)?.provinceId ?? null;
  }
  const realm = lookup.realmById.get(patronRef.id);
  if (realm === undefined) return null;
  return lookup.ruinById.get(realm.gateRuinId)?.provinceId ?? null;
}

/** Active creatures that receive `pact_broken` memory for a breach/clean-up. */
function brokenMemoryTargets(state: PactStateProjection, pact: M7SupernaturalPactView): string[] {
  const lookup = lookupState(state);
  if (pact.patronRef.kind === 'creature') {
    const creature = lookup.creatureById.get(pact.patronRef.id);
    return creature !== undefined && creature.status === 'active' ? [creature.creatureId] : [];
  }
  const provinceId = patronSeatProvinceId(state, pact.patronRef);
  if (provinceId === null) return [];
  return state.creatures
    .filter((entry) => entry.status === 'active' && entry.provinceId === provinceId)
    .map((entry) => entry.creatureId)
    .sort(compareStableIds);
}

/** Active creatures that receive `pacted` formation memory (§3.5 table). */
function pactedMemoryTargets(state: PactStateProjection, pact: M7SupernaturalPactView): string[] {
  const lookup = lookupState(state);
  if (pact.kind === 'beast_bond') {
    const creature = lookup.creatureById.get(pact.patronRef.id);
    return creature !== undefined && creature.status === 'active' ? [creature.creatureId] : [];
  }
  if (pact.kind === 'spirit_covenant') {
    const ruin = lookup.ruinById.get(pact.patronRef.id);
    if (ruin === undefined) return [];
    return state.creatures
      .filter((entry) => entry.status === 'active' && entry.provinceId === ruin.provinceId)
      .map((entry) => entry.creatureId)
      .sort(compareStableIds);
  }
  return [];
}

function createWorkingCreatures(state: PactStateProjection): Map<string, WorkingCreature> {
  const working = new Map<string, WorkingCreature>();
  const sorted = [...state.creatures].sort((left, right) =>
    compareStableIds(left.creatureId, right.creatureId));
  for (const creature of sorted) {
    working.set(creature.creatureId, {
      creature,
      memory: [...creature.memory],
      obligations: [...creature.obligations],
      changed: false,
    });
  }
  return working;
}

function appendCreatureMemory(
  working: Map<string, WorkingCreature>,
  creatureId: string,
  monthIndex: number,
  kind: M7CreatureMemoryKind,
  characterId: string,
  settlementId: string,
  limits: PactLimits,
): void {
  const target = working.get(creatureId);
  if (target === undefined || target.creature.status !== 'active') return;
  let index = 0;
  let memoryId = deriveStableId('memory', `${creatureId}|${monthIndex}|${index}`);
  while (target.memory.some((entry) => entry.memoryId === memoryId)) {
    index += 1;
    memoryId = deriveStableId('memory', `${creatureId}|${monthIndex}|${index}`);
  }
  target.memory.push({
    memoryId,
    monthIndex,
    kind,
    characterId,
    settlementId,
  });
  target.memory.sort((left, right) =>
    left.monthIndex - right.monthIndex || compareStableIds(left.memoryId, right.memoryId));
  const cap = Math.max(0, limits.creatureMemoryCap);
  while (target.memory.length > cap) target.memory.shift();
  target.changed = true;
}

function writePactBrokenMemory(
  working: Map<string, WorkingCreature>,
  state: PactStateProjection,
  pact: M7SupernaturalPactView,
  limits: PactLimits,
): void {
  for (const creatureId of brokenMemoryTargets(state, pact)) {
    appendCreatureMemory(
      working,
      creatureId,
      state.monthIndex,
      'pact_broken',
      pact.partnerCharacterId,
      pact.settlementId,
      limits,
    );
  }
}

function writePactedMemory(
  working: Map<string, WorkingCreature>,
  state: PactStateProjection,
  pact: M7SupernaturalPactView,
  limits: PactLimits,
): void {
  for (const creatureId of pactedMemoryTargets(state, pact)) {
    appendCreatureMemory(
      working,
      creatureId,
      state.monthIndex,
      'pacted',
      pact.partnerCharacterId,
      pact.settlementId,
      limits,
    );
  }
}

function removePactObligations(working: Map<string, WorkingCreature>, pactId: string): void {
  for (const entry of working.values()) {
    const retained = entry.obligations.filter((obligation) => obligation.pactId !== pactId);
    if (retained.length !== entry.obligations.length) {
      entry.obligations = retained;
      entry.changed = true;
    }
  }
}

function collectCreatureUpdates(working: Map<string, WorkingCreature>): PactCreatureUpdate[] {
  return [...working.values()]
    .filter((entry) => entry.changed)
    .sort((left, right) => compareStableIds(left.creature.creatureId, right.creature.creatureId))
    .map((entry) => ({
      creatureId: entry.creature.creatureId,
      memory: entry.memory,
      obligations: entry.obligations,
    }));
}

// ---------------------------------------------------------------------------
// Event drafts
// ---------------------------------------------------------------------------

function pactFormedDraft(pact: M7SupernaturalPactView): PactFormedEventDraft {
  return {
    type: 'pact_formed',
    budgetClass: pact.trigger === 'player' ? 'public_command' : 'pact_monthly',
    participants: canonicalParticipants([
      { kind: 'pact', id: pact.pactId },
      { kind: pact.patronRef.kind, id: pact.patronRef.id },
      { kind: 'character', id: pact.partnerCharacterId },
      { kind: 'settlement', id: pact.settlementId },
    ]),
    payload: {
      pactId: pact.pactId,
      kind: pact.kind,
      patronRef: { kind: pact.patronRef.kind, id: pact.patronRef.id },
      partnerCharacterId: pact.partnerCharacterId,
      settlementId: pact.settlementId,
      titheResourceId: pact.titheResourceId,
      titheAmount: pact.titheAmount,
      termMonths: pact.termMonths,
      trigger: pact.trigger,
    },
  };
}

function pactTitheShortfallDraft(
  pact: M7SupernaturalPactView,
  available: number,
  breachCount: number,
): PactTitheShortfallEventDraft {
  return {
    type: 'pact_tithe_shortfall',
    budgetClass: 'pact_monthly',
    participants: canonicalParticipants([
      { kind: 'pact', id: pact.pactId },
      { kind: 'settlement', id: pact.settlementId },
    ]),
    payload: {
      pactId: pact.pactId,
      settlementId: pact.settlementId,
      resourceId: pact.titheResourceId,
      required: pact.titheAmount,
      available,
      breachCount,
    },
  };
}

function pactBreachedDraft(
  pactId: string,
  reason: 'tithe_shortfall' | 'partner_break',
  breachCount: number,
): PactBreachedEventDraft {
  return {
    type: 'pact_breached',
    budgetClass: reason === 'partner_break' ? 'public_command' : 'pact_monthly',
    participants: canonicalParticipants([{ kind: 'pact', id: pactId }]),
    payload: { pactId, reason, breachCount },
  };
}

function pactEndedDraft(
  pactId: string,
  reason: 'fulfilled' | 'broken' | 'partner_died',
  endedMonthIndex: number,
  budgetClass: 'public_command' | 'pact_monthly',
): PactEndedEventDraft {
  return {
    type: 'pact_ended',
    budgetClass,
    participants: canonicalParticipants([{ kind: 'pact', id: pactId }]),
    payload: { pactId, reason, endedMonthIndex },
  };
}

// ---------------------------------------------------------------------------
// offer_pact / break_pact
// ---------------------------------------------------------------------------

/**
 * `offer_pact` (design §5.1): the acting character offers itself as partner to
 * a creature/ruin/realm patron, paying the content rule's tithe from the named
 * settlement. Payloads carry no `termMonths`; the term and tithe always come
 * from the injected content rule.
 */
export function offerPact(input: PactOfferInput): PactCommandOutcome {
  const { state, content, limits, authority, actingCharacterId, kind, settlementId } = input;
  const actor = actorAvailable(state, actingCharacterId);
  if (actor === null) return rejects('CHARACTER_UNAVAILABLE');
  const rejection = validateOfferEligibility(
    state,
    content,
    limits,
    authority,
    actor,
    kind,
    input.patronRef,
    settlementId,
  );
  if (rejection !== null) return rejection;
  const rule = content.pactRule(kind);
  const pact = createPactRecord(
    formatSequenceId('pact', state.nextPactSerial),
    kind,
    rule,
    input.patronRef,
    actingCharacterId,
    settlementId,
    state.monthIndex,
    'player',
  );
  const working = createWorkingCreatures(state);
  writePactedMemory(working, state, pact, limits);
  return {
    ok: true,
    result: {
      patch: {
        pacts: sortPacts([...state.pacts, pact]),
        nextPactSerial: state.nextPactSerial + 1,
        creatureUpdates: collectCreatureUpdates(working),
      },
      economyOperations: [],
      events: [pactFormedDraft(pact)],
    },
  };
}

/**
 * `break_pact` (design §5.1): the partner voluntarily ends its own pact with
 * `pact_breached(partner_break)` + `pact_ended(broken)` (2 events), writes
 * `pact_broken` patron memory and strips linked creature obligations.
 */
export function breakPact(input: PactBreakInput): PactCommandOutcome {
  const { state, limits, actingCharacterId, pactId } = input;
  const actor = actorAvailable(state, actingCharacterId);
  if (actor === null) return rejects('CHARACTER_UNAVAILABLE');
  const pact = state.pacts.find((entry) => entry.pactId === pactId);
  if (pact === undefined) return rejects('PACT_NOT_FOUND');
  if (pact.partnerCharacterId !== actingCharacterId) return rejects('NOT_PACT_PARTNER');
  const breachCount = Math.min(limits.breachLimit, pact.breachCount + 1);
  const working = createWorkingCreatures(state);
  removePactObligations(working, pact.pactId);
  writePactBrokenMemory(working, state, pact, limits);
  return {
    ok: true,
    result: {
      patch: {
        pacts: sortPacts(state.pacts.filter((entry) => entry.pactId !== pact.pactId)),
        nextPactSerial: state.nextPactSerial,
        creatureUpdates: collectCreatureUpdates(working),
      },
      economyOperations: [],
      events: [
        pactBreachedDraft(pact.pactId, 'partner_break', breachCount),
        pactEndedDraft(pact.pactId, 'broken', state.monthIndex, 'public_command'),
      ],
    },
  };
}

// ---------------------------------------------------------------------------
// NPC autonomous formation candidates
// ---------------------------------------------------------------------------

/**
 * Eligible NPC autonomous pact candidates in stable order: living, available
 * characters without an active pact, holding spend authority for a settlement,
 * in the same province as the patron seat, grouped deterministically by
 * `(characterId, kind, patronRef.kind, patronRef.id, settlementId)`. For each
 * character the smallest authorized settlement is chosen.
 */
export function listNpcPactCandidates(input: NpcPactCandidateInput): readonly NpcPactCandidate[] {
  const { state, content, limits, authority } = input;
  const lookup = lookupState(state);
  const settlementIds = [...state.settlementIds].sort(compareStableIds);
  const creatures = [...state.creatures].sort((left, right) =>
    compareStableIds(left.creatureId, right.creatureId));
  const ruins = [...state.ruins].sort((left, right) =>
    compareStableIds(left.ruinId, right.ruinId));
  const realms = [...state.realms].sort((left, right) =>
    compareStableIds(left.realmId, right.realmId));
  const characters = [...state.characters].sort((left, right) =>
    compareStableIds(left.characterId, right.characterId));
  const candidates: NpcPactCandidate[] = [];
  for (const actor of characters) {
    if (actor.status !== 'living' || actor.realmBound || actor.imprisoned) continue;
    if (actor.provinceId === null) continue;
    if (state.pacts.some((entry) => entry.partnerCharacterId === actor.characterId)) continue;
    const settlementId = settlementIds.find((id) => authority.canSpend(actor.characterId, id));
    if (settlementId === undefined) continue;
    for (const kind of M7_PACT_KINDS) {
      const rule = content.pactRule(kind);
      const consider = (patronRef: { readonly kind: M7PatronKind; readonly id: string }): void => {
        if (validateOfferEligibility(
          state,
          content,
          limits,
          authority,
          actor,
          kind,
          patronRef,
          settlementId,
        ) !== null) return;
        candidates.push({ characterId: actor.characterId, kind, patronRef, settlementId });
      };
      if (rule.patronKind === 'creature') {
        for (const creature of creatures) {
          if (creature.status !== 'active') continue;
          if (creature.provinceId !== actor.provinceId) continue;
          consider({ kind: 'creature', id: creature.creatureId });
        }
      } else if (rule.patronKind === 'ruin') {
        for (const ruin of ruins) {
          if (!ruin.wardBroken) continue;
          if (ruin.provinceId !== actor.provinceId) continue;
          consider({ kind: 'ruin', id: ruin.ruinId });
        }
      } else {
        for (const realm of realms) {
          if (realm.status !== 'open') continue;
          const gateRuin = lookup.ruinById.get(realm.gateRuinId);
          if (gateRuin === undefined) continue;
          if (gateRuin.provinceId !== actor.provinceId) continue;
          consider({ kind: 'realm', id: realm.realmId });
        }
      }
    }
  }
  return candidates.sort((left, right) =>
    compareStableIds(left.characterId, right.characterId)
    || compareStableIds(left.kind, right.kind)
    || compareStableIds(left.patronRef.kind, right.patronRef.kind)
    || compareStableIds(left.patronRef.id, right.patronRef.id)
    || compareStableIds(left.settlementId, right.settlementId));
}

// ---------------------------------------------------------------------------
// M7-3 pact_monthly
// ---------------------------------------------------------------------------

function accountKey(settlementId: string, resourceId: string): string {
  return `${settlementId}\u0000${resourceId}`;
}

/**
 * Sound upper bound on the `pact_monthly` events one surviving pact can emit in
 * steps (3)/(4): either the shortfall path that reaches the breach limit
 * (shortfall + breached + ended broken = 3), or a non-ending shortfall
 * (shortfall + breached = 2) plus `pact_ended(fulfilled)` when the pact is
 * already due to expire (3). A fully paid pact emits at most the expiry event.
 */
function maxPactMonthlyEventsForPact(
  pact: Pick<M7SupernaturalPactView, 'breachCount' | 'startedMonthIndex' | 'termMonths'>,
  monthIndex: number,
  breachLimit: number,
): number {
  const nextBreach = Math.min(breachLimit, pact.breachCount + 1);
  if (nextBreach >= breachLimit) return 3;
  return monthIndex >= pact.startedMonthIndex + pact.termMonths ? 3 : 2;
}

/**
 * M7-3 `pact_monthly`: (1) clean-up dead/unavailable partners and patrons,
 * (2) at most one NPC autonomous formation via one `m7_pact` draw, (3) tithe
 * every active pact (no partial debit; shortfall breaches), (4) term expiry ->
 * `pact_ended(fulfilled)`. Self-limits `pact_monthly` drafts to
 * `limits.maxPactMonthlyEvents` by skipping NPC formation when the worst-case
 * month would exceed the injected cap (see the file header).
 */
export function resolvePactMonth(input: PactMonthInput): PactResult {
  const { state, content, limits, authority, rng } = input;
  const monthIndex = state.monthIndex;
  const lookup = lookupState(state);
  const working = createWorkingCreatures(state);
  const events: PactEventDraft[] = [];
  const economyOperations: PactConsumptionOperation[] = [];
  let nextPactSerial = state.nextPactSerial;

  const balances = new Map<string, number>();
  for (const account of state.accounts) {
    const key = accountKey(account.settlementId, account.resourceId);
    if (!balances.has(key)) balances.set(key, account.balance);
  }
  const balanceFor = (settlementId: string, resourceId: string): number =>
    balances.get(accountKey(settlementId, resourceId)) ?? 0;

  // ---- (1) clean-up ------------------------------------------------------
  const activeAfterCleanup: M7SupernaturalPactView[] = [];
  for (const pact of sortPacts(state.pacts)) {
    const partner = lookup.characterById.get(pact.partnerCharacterId);
    const valid = partnerCapable(partner) && patronAvailable(state, pact.patronRef);
    if (valid) {
      activeAfterCleanup.push(pact);
      continue;
    }
    events.push(pactEndedDraft(pact.pactId, 'partner_died', monthIndex, 'pact_monthly'));
    removePactObligations(working, pact.pactId);
    writePactBrokenMemory(working, state, pact, limits);
  }

  // ---- (2) NPC autonomous formation (<=1 per month, budget permitting) ----
  const candidateState: PactStateProjection = { ...state, pacts: activeAfterCleanup };
  const candidates = listNpcPactCandidates({ state: candidateState, content, limits, authority });
  if (candidates.length > 0) {
    const cleanupEvents = events.length;
    const worstExisting = activeAfterCleanup.reduce(
      (total, pact) => total + maxPactMonthlyEventsForPact(pact, monthIndex, limits.breachLimit),
      cleanupEvents,
    );
    // A formed pact starts at breachCount 0 with content termMonths >= 1, so it
    // never expires this month: 1 `pact_formed` + at most its own shortfall.
    const worstNewPact = 1 + maxPactMonthlyEventsForPact(
      { breachCount: 0, startedMonthIndex: monthIndex, termMonths: 1 },
      monthIndex,
      limits.breachLimit,
    );
    if (worstExisting + worstNewPact <= limits.maxPactMonthlyEvents) {
      const chosen = candidates[rng.nextInt(M7_RNG_STREAMS.pact, candidates.length)]!;
      const rule = content.pactRule(chosen.kind);
      const formed = createPactRecord(
        formatSequenceId('pact', nextPactSerial),
        chosen.kind,
        rule,
        chosen.patronRef,
        chosen.characterId,
        chosen.settlementId,
        monthIndex,
        'npc',
      );
      nextPactSerial += 1;
      activeAfterCleanup.push(formed);
      activeAfterCleanup.sort((left, right) => compareStableIds(left.pactId, right.pactId));
      events.push(pactFormedDraft(formed));
      writePactedMemory(working, state, formed, limits);
    }
  }

  // ---- (3) tithe ---------------------------------------------------------
  const activeAfterTax: M7SupernaturalPactView[] = [];
  for (const pact of activeAfterCleanup) {
    const available = balanceFor(pact.settlementId, pact.titheResourceId);
    if (available >= pact.titheAmount) {
      balances.set(accountKey(pact.settlementId, pact.titheResourceId), available - pact.titheAmount);
      economyOperations.push({
        kind: 'consumption',
        settlementId: pact.settlementId,
        resourceId: pact.titheResourceId,
        amount: pact.titheAmount,
      });
      activeAfterTax.push(pact);
      continue;
    }
    const breachCount = Math.min(limits.breachLimit, pact.breachCount + 1);
    events.push(pactTitheShortfallDraft(pact, available, breachCount));
    events.push(pactBreachedDraft(pact.pactId, 'tithe_shortfall', breachCount));
    writePactBrokenMemory(working, state, pact, limits);
    if (breachCount >= limits.breachLimit) {
      events.push(pactEndedDraft(pact.pactId, 'broken', monthIndex, 'pact_monthly'));
      removePactObligations(working, pact.pactId);
    } else {
      activeAfterTax.push({ ...pact, breachCount });
    }
  }

  // ---- (4) expiry --------------------------------------------------------
  const survivors: M7SupernaturalPactView[] = [];
  for (const pact of activeAfterTax) {
    if (monthIndex >= pact.startedMonthIndex + pact.termMonths) {
      events.push(pactEndedDraft(pact.pactId, 'fulfilled', monthIndex, 'pact_monthly'));
      removePactObligations(working, pact.pactId);
    } else {
      survivors.push(pact);
    }
  }

  return {
    patch: {
      pacts: sortPacts(survivors),
      nextPactSerial,
      creatureUpdates: collectCreatureUpdates(working),
    },
    economyOperations,
    events,
  };
}

/**
 * Operative pact grant contribution for `escalationTotalBP` (design §3.7,
 * I-11): the grant counts only while `breachCount === 0`; any breach stops it
 * for the rest of the pact's active life.
 */
export function effectivePactGrantBP(
  pact: Pick<M7SupernaturalPactView, 'breachCount'>,
  grantBP: number,
): number {
  return pact.breachCount === 0 ? grantBP : 0;
}
