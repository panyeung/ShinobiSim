/**
 * M7 supernatural artifact pure rules (design §3.3, §4.2 I-04/I-05, §5.1
 * `transfer_artifact`, §5.3 death-month cleanup).
 *
 * Every function is pure: it never mutates its inputs and returns the state
 * patch + economy operations + event drafts the engine applies. The artifact
 * state slice and its content are injected, so this module only imports
 * `./types` and pure `core/ids` utilities — never `core/m*`, persistence,
 * workers or app. Band and capability are read from the injected blueprint and
 * never stored on or accepted from the instance.
 */
import { compareStableIds, deriveStableId } from '../core/ids';
import {
  M7_ARTIFACT_CAPABILITIES,
  M7_PROVENANCE_KINDS,
  M7_PROVENANCE_REF_KINDS,
  type M7ArtifactCapability,
  type M7SupernaturalArtifactView,
  type M7SupernaturalProvenanceEntryView,
  type M7SupernaturalRefView,
} from './types';

// ---------------------------------------------------------------------------
// Public projections and injected rule constants
// ---------------------------------------------------------------------------

export type M7ArtifactOrigin = 'initial' | 'ruin_loot' | 'realm_blessing';

/** Artifact blueprint projection consumed by the rules (design §3.3). */
export interface M7ArtifactBlueprintRule {
  readonly blueprintId: string;
  readonly bandBP: number;
  readonly capability: M7ArtifactCapability;
  readonly source: { readonly kind: M7ArtifactOrigin };
}

/** Frozen limits injected by the engine (C1 constants or tests). */
export interface M7ArtifactRules {
  readonly provenanceCap: number;
  readonly maxHeldPerCharacter: number;
  readonly minBandBP: number;
  readonly maxBandBP: number;
}

export interface M7ArtifactRulePatch {
  /** Artifact records to upsert by `artifactId`; records are never removed. */
  readonly artifacts: readonly M7SupernaturalArtifactView[];
}

/**
 * Artifact rules never touch the ledger: every command and stage here is free,
 * so the economy list is structurally empty (kept for the triple contract).
 */
export type M7ArtifactRuleResult = {
  readonly patch: M7ArtifactRulePatch;
  readonly economy: readonly never[];
  readonly events: readonly M7ArtifactEventDraft[];
};

export type M7ArtifactRecordedEventDraft = {
  readonly eventId: string;
  readonly type: 'artifact_recorded';
  readonly payload: {
    readonly artifactId: string;
    readonly blueprintId: string;
    readonly origin: M7ArtifactOrigin;
    readonly holderRef: M7SupernaturalRefView;
    readonly bandBP: number;
    readonly capability: M7ArtifactCapability;
  };
};

export type M7ArtifactMovedEventDraft = {
  readonly eventId: string;
  readonly type: 'artifact_moved';
  readonly payload: {
    readonly artifactId: string;
    readonly fromRef: M7SupernaturalRefView;
    readonly toRef: M7SupernaturalRefView;
    readonly reason: 'inherited' | 'gifted' | 'lost';
  };
};

export type M7ArtifactDestroyedEventDraft = {
  readonly eventId: string;
  readonly type: 'artifact_destroyed';
  readonly payload: {
    readonly artifactId: string;
    readonly reason: 'ruin_collapsed';
  };
};

export type M7ArtifactEventDraft =
  | M7ArtifactRecordedEventDraft
  | M7ArtifactMovedEventDraft
  | M7ArtifactDestroyedEventDraft;

export interface M7ArtifactCharacterView {
  readonly characterId: string;
  readonly alive: boolean;
  readonly realmBound: boolean;
}

const NONE_REF: M7SupernaturalRefView = Object.freeze({ kind: 'none', id: null });
const PROVENANCE_KIND_SET = new Set<string>(M7_PROVENANCE_KINDS);
const REF_KIND_SET = new Set<string>(M7_PROVENANCE_REF_KINDS);
const CAPABILITY_SET = new Set<string>(M7_ARTIFACT_CAPABILITIES);
const ORIGIN_SET = new Set<string>(['initial', 'ruin_loot', 'realm_blessing']);

function refEquals(left: M7SupernaturalRefView, right: M7SupernaturalRefView): boolean {
  return left.kind === right.kind && left.id === right.id;
}

function isNoneRef(ref: M7SupernaturalRefView): boolean {
  return ref.kind === 'none' && ref.id === null;
}

function isValidRefShape(ref: M7SupernaturalRefView): boolean {
  return REF_KIND_SET.has(ref.kind) && (ref.kind === 'none') === (ref.id === null);
}

function isTerminalKind(kind: M7SupernaturalProvenanceEntryView['kind']): boolean {
  return kind === 'lost' || kind === 'destroyed';
}

// ---------------------------------------------------------------------------
// Identity and holdings
// ---------------------------------------------------------------------------

/** `artifactId = deriveStableId('artifact', blueprintId)` — one per blueprint. */
export function artifactInstanceId(blueprintId: string): string {
  return deriveStableId('artifact', blueprintId);
}

/** Counts intact artifacts held by one reference (character or ruin). */
export function countIntactArtifacts(
  artifacts: readonly M7SupernaturalArtifactView[],
  holder: M7SupernaturalRefView,
): number {
  return artifacts.filter((artifact) => artifact.status === 'intact' && refEquals(artifact.holder, holder)).length;
}

// ---------------------------------------------------------------------------
// Provenance chain append and validation (design §3.3, I-04)
// ---------------------------------------------------------------------------

export type M7ArtifactChainViolation =
  | 'PROVENANCE_START'
  | 'PROVENANCE_KIND'
  | 'PROVENANCE_LINK'
  | 'PROVENANCE_ORDER'
  | 'PROVENANCE_TERMINAL'
  | 'PROVENANCE_TARGET'
  | 'PROVENANCE_CAP';

export type M7AppendProvenanceResult =
  | { readonly ok: true; readonly provenance: readonly M7SupernaturalProvenanceEntryView[] }
  | { readonly ok: false; readonly code: M7ArtifactChainViolation };

/**
 * Appends one provenance entry without mutating the chain. Enforces the closed
 * kind set, recorded-from-none head, adjacent `toRef === fromRef`, strict
 * `(monthIndex, eventId)` ordering, terminal `lost`/`destroyed` ends (no
 * revival) and the cap.
 */
export function appendProvenanceEntry(
  provenance: readonly M7SupernaturalProvenanceEntryView[],
  entry: M7SupernaturalProvenanceEntryView,
  provenanceCap: number,
): M7AppendProvenanceResult {
  if (!PROVENANCE_KIND_SET.has(entry.kind)) return { ok: false, code: 'PROVENANCE_KIND' };
  if (!isValidRefShape(entry.fromRef) || !isValidRefShape(entry.toRef)) {
    return { ok: false, code: 'PROVENANCE_TARGET' };
  }

  if (provenance.length === 0) {
    if (entry.kind !== 'recorded' || !isNoneRef(entry.fromRef)) {
      return { ok: false, code: 'PROVENANCE_START' };
    }
  } else {
    const previous = provenance[provenance.length - 1]!;
    if (previous.kind === 'lost' || previous.kind === 'destroyed') {
      return { ok: false, code: 'PROVENANCE_TERMINAL' };
    }
    if (entry.kind === 'recorded') return { ok: false, code: 'PROVENANCE_KIND' };
    if (!refEquals(entry.fromRef, previous.toRef)) return { ok: false, code: 'PROVENANCE_LINK' };
    const later = entry.monthIndex > previous.monthIndex
      || (entry.monthIndex === previous.monthIndex && compareStableIds(previous.eventId, entry.eventId) < 0);
    if (!later) return { ok: false, code: 'PROVENANCE_ORDER' };
  }

  const terminal = isTerminalKind(entry.kind);
  if (terminal !== isNoneRef(entry.toRef)) return { ok: false, code: 'PROVENANCE_TARGET' };
  if (provenance.length >= provenanceCap) return { ok: false, code: 'PROVENANCE_CAP' };
  return { ok: true, provenance: [...provenance, entry] };
}

/** Full I-04 chain check: head, links, ordering, holder == last toRef, status. */
export function validateArtifactProvenance(
  artifact: Pick<M7SupernaturalArtifactView, 'status' | 'holder' | 'provenance'>,
  rules: Pick<M7ArtifactRules, 'provenanceCap'>,
): boolean {
  const { provenance, holder, status } = artifact;
  if (provenance.length === 0 || provenance.length > rules.provenanceCap) return false;
  const first = provenance[0]!;
  if (first.kind !== 'recorded' || !isNoneRef(first.fromRef) || isNoneRef(first.toRef)) return false;
  if (!isValidRefShape(first.fromRef) || !isValidRefShape(first.toRef)) return false;
  let previous = first;
  for (let index = 1; index < provenance.length; index += 1) {
    const entry = provenance[index]!;
    if (!PROVENANCE_KIND_SET.has(entry.kind) || entry.kind === 'recorded') return false;
    if (previous.kind === 'lost' || previous.kind === 'destroyed') return false;
    if (!isValidRefShape(entry.fromRef) || !isValidRefShape(entry.toRef)) return false;
    if (!refEquals(previous.toRef, entry.fromRef)) return false;
    const later = entry.monthIndex > previous.monthIndex
      || (entry.monthIndex === previous.monthIndex && compareStableIds(previous.eventId, entry.eventId) < 0);
    if (!later) return false;
    if (isTerminalKind(entry.kind) !== isNoneRef(entry.toRef)) return false;
    previous = entry;
  }
  const last = provenance[provenance.length - 1]!;
  if (!refEquals(last.toRef, holder)) return false;
  if (status === 'destroyed') {
    return isNoneRef(holder) && last.kind === 'destroyed';
  }
  return last.kind !== 'destroyed';
}

function assertBlueprint(blueprint: M7ArtifactBlueprintRule, rules: M7ArtifactRules): void {
  if (blueprint.bandBP !== rules.minBandBP && blueprint.bandBP !== rules.maxBandBP) {
    throw new RangeError('M7_ARTIFACT_INVALID_BLUEPRINT_BAND');
  }
  if (!CAPABILITY_SET.has(blueprint.capability)) {
    throw new RangeError('M7_ARTIFACT_INVALID_BLUEPRINT_CAPABILITY');
  }
  if (!ORIGIN_SET.has(blueprint.source.kind)) {
    throw new RangeError('M7_ARTIFACT_INVALID_BLUEPRINT_SOURCE');
  }
}

// ---------------------------------------------------------------------------
// record: initial placement / ruin loot / realm blessing
// ---------------------------------------------------------------------------

export interface M7ArtifactRecordInput {
  readonly blueprint: M7ArtifactBlueprintRule;
  readonly origin: M7ArtifactOrigin;
  readonly holder: M7SupernaturalRefView;
  readonly artifacts: readonly M7SupernaturalArtifactView[];
  readonly monthIndex: number;
  readonly eventId: string;
  readonly rules: M7ArtifactRules;
}

export type M7ArtifactRecordRejectionCode =
  | 'ARTIFACT_BLUEPRINT_EXISTS'
  | 'ARTIFACT_ORIGIN_MISMATCH'
  | 'ARTIFACT_HOLDER_UNAVAILABLE'
  | 'ARTIFACT_HOLDER_CAP'
  | 'ARTIFACT_PROVENANCE_CAP';

export type M7ArtifactRecordResult =
  | ({ readonly ok: true } & M7ArtifactRuleResult)
  | { readonly ok: false; readonly code: M7ArtifactRecordRejectionCode };

/**
 * Creates the single instance of an artifact blueprint. The chain starts with
 * `{kind:'recorded', fromRef:{kind:'none'}}` (I-04); the event `origin` records
 * whether it came from initial placement, ruin loot or a realm blessing.
 */
export function resolveArtifactRecorded(input: M7ArtifactRecordInput): M7ArtifactRecordResult {
  const { blueprint, origin, holder, artifacts, monthIndex, eventId, rules } = input;
  assertBlueprint(blueprint, rules);
  if (blueprint.source.kind !== origin) {
    return { ok: false, code: 'ARTIFACT_ORIGIN_MISMATCH' };
  }
  const artifactId = artifactInstanceId(blueprint.blueprintId);
  if (artifacts.some((artifact) => artifact.blueprintId === blueprint.blueprintId || artifact.artifactId === artifactId)) {
    return { ok: false, code: 'ARTIFACT_BLUEPRINT_EXISTS' };
  }
  if ((holder.kind !== 'character' && holder.kind !== 'ruin') || !isValidRefShape(holder)) {
    return { ok: false, code: 'ARTIFACT_HOLDER_UNAVAILABLE' };
  }
  if (holder.kind === 'character' && countIntactArtifacts(artifacts, holder) >= rules.maxHeldPerCharacter) {
    return { ok: false, code: 'ARTIFACT_HOLDER_CAP' };
  }
  const appended = appendProvenanceEntry([], {
    monthIndex,
    eventId,
    kind: 'recorded',
    fromRef: NONE_REF,
    toRef: holder,
  }, rules.provenanceCap);
  if (!appended.ok) {
    return {
      ok: false,
      code: appended.code === 'PROVENANCE_CAP' ? 'ARTIFACT_PROVENANCE_CAP' : 'ARTIFACT_HOLDER_UNAVAILABLE',
    };
  }
  const artifact: M7SupernaturalArtifactView = {
    artifactId,
    blueprintId: blueprint.blueprintId,
    status: 'intact',
    holder,
    provenance: appended.provenance,
  };
  return {
    ok: true,
    patch: { artifacts: [artifact] },
    economy: [],
    events: [{
      eventId,
      type: 'artifact_recorded',
      payload: {
        artifactId,
        blueprintId: blueprint.blueprintId,
        origin,
        holderRef: holder,
        bandBP: blueprint.bandBP,
        capability: blueprint.capability,
      },
    }],
  };
}

// ---------------------------------------------------------------------------
// transfer_artifact: gifted
// ---------------------------------------------------------------------------

export interface M7ArtifactGiftInput {
  readonly artifacts: readonly M7SupernaturalArtifactView[];
  readonly artifactId: string;
  readonly actingCharacterId: string;
  readonly recipient: M7ArtifactCharacterView;
  readonly monthIndex: number;
  readonly eventId: string;
  readonly rules: M7ArtifactRules;
}

export type M7ArtifactGiftRejectionCode =
  | 'ARTIFACT_NOT_FOUND'
  | 'ARTIFACT_NOT_HELD'
  | 'RECIPIENT_UNAVAILABLE'
  | 'ARTIFACT_HOLDER_CAP'
  | 'ARTIFACT_PROVENANCE_CAP';

export type M7ArtifactGiftResult =
  | ({ readonly ok: true } & M7ArtifactRuleResult)
  | { readonly ok: false; readonly code: M7ArtifactGiftRejectionCode };

/**
 * `transfer_artifact` settlement: the acting character must be the intact
 * artifact's current holder; the recipient must be another living,
 * non-realm-bound character holding at most `maxHeldPerCharacter - 1` intact
 * artifacts. Emits exactly one `artifact_moved(reason:'gifted')`.
 */
export function resolveArtifactGift(input: M7ArtifactGiftInput): M7ArtifactGiftResult {
  const { artifacts, artifactId, actingCharacterId, recipient, monthIndex, eventId, rules } = input;
  const artifact = artifacts.find((candidate) => candidate.artifactId === artifactId);
  if (!artifact) return { ok: false, code: 'ARTIFACT_NOT_FOUND' };
  if (artifact.status !== 'intact'
    || artifact.holder.kind !== 'character'
    || artifact.holder.id === null
    || artifact.holder.id !== actingCharacterId) {
    return { ok: false, code: 'ARTIFACT_NOT_HELD' };
  }
  const recipientId = recipient.characterId;
  if (recipientId === actingCharacterId || !recipient.alive || recipient.realmBound) {
    return { ok: false, code: 'RECIPIENT_UNAVAILABLE' };
  }
  const toRef: M7SupernaturalRefView = { kind: 'character', id: recipientId };
  if (countIntactArtifacts(artifacts, toRef) >= rules.maxHeldPerCharacter) {
    return { ok: false, code: 'ARTIFACT_HOLDER_CAP' };
  }
  const appended = appendProvenanceEntry(artifact.provenance, {
    monthIndex,
    eventId,
    kind: 'gifted',
    fromRef: artifact.holder,
    toRef,
  }, rules.provenanceCap);
  if (!appended.ok) {
    return {
      ok: false,
      code: appended.code === 'PROVENANCE_CAP' ? 'ARTIFACT_PROVENANCE_CAP' : 'ARTIFACT_NOT_HELD',
    };
  }
  const moved: M7SupernaturalArtifactView = { ...artifact, holder: toRef, provenance: appended.provenance };
  return {
    ok: true,
    patch: { artifacts: [moved] },
    economy: [],
    events: [{
      eventId,
      type: 'artifact_moved',
      payload: { artifactId, fromRef: artifact.holder, toRef, reason: 'gifted' },
    }],
  };
}

// ---------------------------------------------------------------------------
// ruin collapse destruction
// ---------------------------------------------------------------------------

export interface M7ArtifactDestroyedInput {
  readonly artifact: M7SupernaturalArtifactView;
  readonly monthIndex: number;
  readonly eventId: string;
  readonly rules: M7ArtifactsDestroyedRules;
}

type M7ArtifactsDestroyedRules = Pick<M7ArtifactRules, 'provenanceCap'>;

export type M7ArtifactDestroyedRejectionCode =
  | 'ARTIFACT_NOT_INTACT'
  | 'ARTIFACT_ALREADY_LOST'
  | 'ARTIFACT_PROVENANCE_CAP';

export type M7ArtifactDestroyedResult =
  | ({ readonly ok: true } & M7ArtifactRuleResult)
  | { readonly ok: false; readonly code: M7ArtifactDestroyedRejectionCode };

/**
 * Destroys an intact artifact held by a ruin: terminal `destroyed` provenance
 * entry (holder `{kind:'none'}`) and one `artifact_destroyed` draft. Destroyed
 * and lost artifacts are terminal and reject every later append/transfer.
 */
export function resolveArtifactDestroyed(input: M7ArtifactDestroyedInput): M7ArtifactDestroyedResult {
  const { artifact, monthIndex, eventId, rules } = input;
  if (artifact.status !== 'intact') return { ok: false, code: 'ARTIFACT_NOT_INTACT' };
  const last = artifact.provenance[artifact.provenance.length - 1];
  if ((last !== undefined && last.kind === 'lost') || isNoneRef(artifact.holder)) {
    return { ok: false, code: 'ARTIFACT_ALREADY_LOST' };
  }
  const appended = appendProvenanceEntry(artifact.provenance, {
    monthIndex,
    eventId,
    kind: 'destroyed',
    fromRef: artifact.holder,
    toRef: NONE_REF,
  }, rules.provenanceCap);
  if (!appended.ok) {
    return {
      ok: false,
      code: appended.code === 'PROVENANCE_CAP' ? 'ARTIFACT_PROVENANCE_CAP' : 'ARTIFACT_NOT_INTACT',
    };
  }
  const destroyed: M7SupernaturalArtifactView = {
    ...artifact,
    status: 'destroyed',
    holder: NONE_REF,
    provenance: appended.provenance,
  };
  return {
    ok: true,
    patch: { artifacts: [destroyed] },
    economy: [],
    events: [{
      eventId,
      type: 'artifact_destroyed',
      payload: { artifactId: artifact.artifactId, reason: 'ruin_collapsed' },
    }],
  };
}

// ---------------------------------------------------------------------------
// death-month cleanup (design §5.3, I-16)
// ---------------------------------------------------------------------------

export interface M7ArtifactHeir {
  readonly deceasedCharacterId: string;
  readonly heirCharacterId: string | null;
}

export interface M7ArtifactDeathCleanupInput {
  readonly artifacts: readonly M7SupernaturalArtifactView[];
  /** Character IDs on the month's death roster (M5 mortality results). */
  readonly deadCharacterIds: readonly string[];
  /** Heir per deceased character from the frozen M5 succession ordering. */
  readonly heirs: readonly M7ArtifactHeir[];
  readonly characters: readonly M7ArtifactCharacterView[];
  readonly monthIndex: number;
  readonly allocateEventId: () => string;
  readonly rules: M7ArtifactRules;
}

export type M7ArtifactDeathCleanupResult =
  | {
    readonly ok: true;
    readonly patch: M7ArtifactRulePatch;
    readonly economy: readonly never[];
    readonly events: readonly M7ArtifactMovedEventDraft[];
  }
  | { readonly ok: false; readonly code: 'ARTIFACT_PROVENANCE_CAP'; readonly artifactId: string };

/**
 * Death-month cleanup: every intact artifact held by a dead character moves in
 * stable `artifactId` order. With a living, non-dead heir that still has room
 * under the per-character cap it becomes `inherited`; otherwise (no heir,
 * unavailable heir, or heir already at the cap) it becomes `lost` (holder
 * `none`, never re-acquirable in M7). One `artifact_moved` draft per moved
 * artifact.
 */
export function resolveArtifactDeathCleanup(input: M7ArtifactDeathCleanupInput): M7ArtifactDeathCleanupResult {
  const { artifacts, deadCharacterIds, heirs, characters, monthIndex, allocateEventId, rules } = input;
  const dead = new Set(deadCharacterIds);
  const heirByDeceased = new Map<string, string | null>();
  for (const entry of heirs) heirByDeceased.set(entry.deceasedCharacterId, entry.heirCharacterId);
  const aliveById = new Map(characters.map((character) => [character.characterId, character.alive]));

  const sorted = [...artifacts].sort((left, right) => compareStableIds(left.artifactId, right.artifactId));
  const intactByCharacter = new Map<string, number>();
  for (const artifact of sorted) {
    if (artifact.status === 'intact' && artifact.holder.kind === 'character' && artifact.holder.id !== null) {
      intactByCharacter.set(artifact.holder.id, (intactByCharacter.get(artifact.holder.id) ?? 0) + 1);
    }
  }

  const updated: M7SupernaturalArtifactView[] = [];
  const events: M7ArtifactMovedEventDraft[] = [];
  for (const artifact of sorted) {
    if (artifact.status !== 'intact') continue;
    if (artifact.holder.kind !== 'character' || artifact.holder.id === null) continue;
    const deceasedId = artifact.holder.id;
    if (!dead.has(deceasedId)) continue;

    const candidateHeir = heirByDeceased.get(deceasedId) ?? null;
    const heirId = candidateHeir !== null
      && candidateHeir !== deceasedId
      && !dead.has(candidateHeir)
      && aliveById.get(candidateHeir) === true
      ? candidateHeir
      : null;
    const heirHasRoom = heirId !== null && (intactByCharacter.get(heirId) ?? 0) < rules.maxHeldPerCharacter;

    const toRef: M7SupernaturalRefView = heirHasRoom
      ? { kind: 'character', id: heirId! }
      : NONE_REF;
    const reason = heirHasRoom ? 'inherited' : 'lost';
    if (heirHasRoom) intactByCharacter.set(heirId!, (intactByCharacter.get(heirId!) ?? 0) + 1);
    intactByCharacter.set(deceasedId, Math.max(0, (intactByCharacter.get(deceasedId) ?? 1) - 1));

    const eventId = allocateEventId();
    const appended = appendProvenanceEntry(artifact.provenance, {
      monthIndex,
      eventId,
      kind: reason,
      fromRef: artifact.holder,
      toRef,
    }, rules.provenanceCap);
    if (!appended.ok) {
      if (appended.code === 'PROVENANCE_CAP') {
        return { ok: false, code: 'ARTIFACT_PROVENANCE_CAP', artifactId: artifact.artifactId };
      }
      throw new RangeError(`M7_ARTIFACT_CLEANUP_CHAIN_${appended.code}`);
    }
    updated.push({ ...artifact, holder: toRef, provenance: appended.provenance });
    events.push({
      eventId,
      type: 'artifact_moved',
      payload: { artifactId: artifact.artifactId, fromRef: artifact.holder, toRef, reason },
    });
  }

  return { ok: true, patch: { artifacts: updated }, economy: [], events };
}
