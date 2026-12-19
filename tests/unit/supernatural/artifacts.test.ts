import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { deriveStableId, formatSequenceId } from '../../../src/simulation/core/ids';
import { m7Content } from '../../../src/simulation/core/m7Content';
import {
  M7_ARTIFACT_MAX_BAND_BP,
  M7_ARTIFACT_MIN_BAND_BP,
  M7_ARTIFACT_PROVENANCE_CAP,
  M7_MAX_ARTIFACTS_PER_CHARACTER,
  m7ArtifactId,
} from '../../../src/simulation/core/m7Types';
import {
  appendProvenanceEntry,
  artifactInstanceId,
  countIntactArtifacts,
  resolveArtifactDeathCleanup,
  resolveArtifactDestroyed,
  resolveArtifactGift,
  resolveArtifactRecorded,
  validateArtifactProvenance,
  type M7ArtifactBlueprintRule,
  type M7ArtifactCharacterView,
  type M7ArtifactEventDraft,
  type M7ArtifactOrigin,
  type M7ArtifactRules,
} from '../../../src/simulation/supernatural/artifacts';
import type {
  M7SupernaturalArtifactView,
  M7SupernaturalProvenanceEntryView,
  M7SupernaturalRefView,
} from '../../../src/simulation/supernatural/types';

// ---------------------------------------------------------------------------
// Fixtures: rules come from the frozen C1 contract constants, content from C3.
// ---------------------------------------------------------------------------

const RULES: M7ArtifactRules = {
  provenanceCap: M7_ARTIFACT_PROVENANCE_CAP,
  maxHeldPerCharacter: M7_MAX_ARTIFACTS_PER_CHARACTER,
  minBandBP: M7_ARTIFACT_MIN_BAND_BP,
  maxBandBP: M7_ARTIFACT_MAX_BAND_BP,
};

const CONTENT = m7Content();
const BLUEPRINTS: readonly M7ArtifactBlueprintRule[] = CONTENT.artifactBlueprints.map((record) => ({
  blueprintId: record.blueprintId,
  bandBP: record.bandBP,
  capability: record.capability,
  source: { kind: record.source.kind },
}));
const ORIGINS: readonly M7ArtifactOrigin[] = ['initial', 'ruin_loot', 'realm_blessing'];
const CHARS = ['c0', 'c1', 'c2', 'c3', 'c4'] as const;
const NONE_REF: M7SupernaturalRefView = { kind: 'none', id: null };

const blueprint = (index: number): M7ArtifactBlueprintRule => BLUEPRINTS[index % BLUEPRINTS.length]!;
const charRef = (id: string): M7SupernaturalRefView => ({ kind: 'character', id });
const ruinRef = (id: string): M7SupernaturalRefView => ({ kind: 'ruin', id });

function eventAllocator(start = 0): () => string {
  let seq = start;
  return () => formatSequenceId('evt', ++seq);
}

function entry(
  kind: M7SupernaturalProvenanceEntryView['kind'],
  monthIndex: number,
  eventId: string,
  fromRef: M7SupernaturalRefView,
  toRef: M7SupernaturalRefView,
): M7SupernaturalProvenanceEntryView {
  return { monthIndex, eventId, kind, fromRef, toRef };
}

function byId(artifacts: readonly M7SupernaturalArtifactView[]): Map<string, M7SupernaturalArtifactView> {
  return new Map(artifacts.map((artifact) => [artifact.artifactId, artifact]));
}

function upsert(
  artifacts: readonly M7SupernaturalArtifactView[],
  records: readonly M7SupernaturalArtifactView[],
): M7SupernaturalArtifactView[] {
  const map = byId(artifacts);
  for (const record of records) map.set(record.artifactId, record);
  return [...map.values()].sort((a, b) => (a.artifactId < b.artifactId ? -1 : a.artifactId > b.artifactId ? 1 : 0));
}

function recordOn(
  artifacts: readonly M7SupernaturalArtifactView[],
  blueprintIndex: number,
  holder: M7SupernaturalRefView,
  monthIndex = 0,
  eventId = formatSequenceId('evt', 1),
  origin?: M7ArtifactOrigin,
): ReturnType<typeof resolveArtifactRecorded> {
  const bp = blueprint(blueprintIndex);
  return resolveArtifactRecorded({
    blueprint: bp,
    origin: origin ?? bp.source.kind,
    holder,
    artifacts,
    monthIndex,
    eventId,
    rules: RULES,
  });
}

function artifactOf(result: ReturnType<typeof resolveArtifactRecorded>): M7SupernaturalArtifactView {
  if (!result.ok) throw new Error(`expected record success, got ${result.code}`);
  expect(result.patch.artifacts).toHaveLength(1);
  return result.patch.artifacts[0]!;
}

function chainOfLength(length: number): M7SupernaturalProvenanceEntryView[] {
  const provenance: M7SupernaturalProvenanceEntryView[] = [];
  let ok = true;
  provenance.push(entry('recorded', 0, formatSequenceId('evt', 1), NONE_REF, charRef('c0')));
  for (let index = 1; index < length; index += 1) {
    const from = charRef(`c${(index - 1) % CHARS.length}`);
    const to = charRef(`c${index % CHARS.length}`);
    const step = appendProvenanceEntry(
      provenance,
      entry('gifted', index, formatSequenceId('evt', index + 1), from, to),
      Math.max(RULES.provenanceCap, length),
    );
    if (!step.ok) {
      ok = false;
      break;
    }
    provenance.push(...step.provenance.slice(provenance.length));
  }
  expect(ok).toBe(true);
  expect(provenance).toHaveLength(length);
  return provenance;
}

function artifactWithChain(
  blueprintIndex: number,
  length: number,
  options: { status?: 'intact' | 'destroyed'; holder?: M7SupernaturalRefView } = {},
): M7SupernaturalArtifactView {
  const bp = blueprint(blueprintIndex);
  const provenance = chainOfLength(length);
  const last = provenance[provenance.length - 1]!;
  return {
    artifactId: artifactInstanceId(bp.blueprintId),
    blueprintId: bp.blueprintId,
    status: options.status ?? 'intact',
    holder: options.holder ?? last.toRef,
    provenance,
  };
}

// ---------------------------------------------------------------------------
// Invariant oracle shared by the sequence properties
// ---------------------------------------------------------------------------

function assertArtifactInvariants(artifacts: readonly M7SupernaturalArtifactView[]): void {
  const blueprintIds = new Set<string>();
  for (const artifact of artifacts) {
    expect(blueprintIds.has(artifact.blueprintId)).toBe(false);
    blueprintIds.add(artifact.blueprintId);
    expect(artifact.artifactId).toBe(artifactInstanceId(artifact.blueprintId));
    expect(artifact.artifactId).toBe(m7ArtifactId(artifact.blueprintId));
    expect(validateArtifactProvenance(artifact, RULES)).toBe(true);
    const last = artifact.provenance[artifact.provenance.length - 1]!;
    if (artifact.status === 'destroyed') {
      expect(artifact.holder).toEqual(NONE_REF);
      expect(last.kind).toBe('destroyed');
    }
    if (last.kind === 'lost') {
      expect(artifact.holder).toEqual(NONE_REF);
    }
    if (artifact.holder.kind === 'character') {
      const count = countIntactArtifacts(artifacts, artifact.holder);
      expect(count).toBeLessThanOrEqual(RULES.maxHeldPerCharacter);
    }
  }
  for (const characterId of CHARS) {
    expect(countIntactArtifacts(artifacts, charRef(characterId))).toBeLessThanOrEqual(RULES.maxHeldPerCharacter);
  }
}

// ---------------------------------------------------------------------------
// 1. Identity, blueprint-derived traits, unique instance
// ---------------------------------------------------------------------------

describe('M7 artifacts: identity, traits and unique instance', () => {
  it('derives artifactId from the blueprint with deriveStableId (contract m7ArtifactId)', () => {
    for (const bp of BLUEPRINTS) {
      expect(artifactInstanceId(bp.blueprintId)).toBe(deriveStableId('artifact', bp.blueprintId));
      expect(artifactInstanceId(bp.blueprintId)).toBe(m7ArtifactId(bp.blueprintId));
    }
  });

  it('recorded artifact carries the blueprint band/capability and a recorded-from-none provenance head', () => {
    for (const bp of BLUEPRINTS) {
      const holder = bp.source.kind === 'initial' ? ruinRef('ruin_x') : charRef('c0');
      const result = recordOn([], BLUEPRINTS.indexOf(bp), holder, 7, formatSequenceId('evt', 9), bp.source.kind);
      expect(result.ok).toBe(true);
      if (!result.ok) continue;
      expect(result.economy).toEqual([]);
      expect(result.patch.artifacts).toHaveLength(1);
      const artifact = result.patch.artifacts[0]!;
      expect(artifact).toEqual({
        artifactId: m7ArtifactId(bp.blueprintId),
        blueprintId: bp.blueprintId,
        status: 'intact',
        holder,
        provenance: [entry('recorded', 7, formatSequenceId('evt', 9), NONE_REF, holder)],
      });
      expect(validateArtifactProvenance(artifact, RULES)).toBe(true);
      expect(result.events).toHaveLength(1);
      const draft = result.events[0]!;
      expect(draft.type).toBe('artifact_recorded');
      expect(draft.eventId).toBe(formatSequenceId('evt', 9));
      expect(draft.payload).toEqual({
        artifactId: m7ArtifactId(bp.blueprintId),
        blueprintId: bp.blueprintId,
        origin: bp.source.kind,
        holderRef: holder,
        bandBP: bp.bandBP,
        capability: bp.capability,
      });
    }
  });

  it('property: band/capability come from whichever blueprint is injected (300/600 x 5 capabilities)', () => {
    const capabilities = ['sealing', 'warding', 'insight', 'binding', 'sustaining'] as const;
    fc.assert(
      fc.property(
        fc.constantFrom(300, 600),
        fc.constantFrom(...capabilities),
        fc.integer({ min: 0, max: 9_000 }),
        (bandBP, capability, monthIndex) => {
          const custom: M7ArtifactBlueprintRule = {
            blueprintId: 'shinobi-m7:artifact-test',
            bandBP,
            capability,
            source: { kind: 'ruin_loot' },
          };
          const result = resolveArtifactRecorded({
            blueprint: custom,
            origin: 'ruin_loot',
            holder: charRef('c0'),
            artifacts: [],
            monthIndex,
            eventId: formatSequenceId('evt', monthIndex + 1),
            rules: RULES,
          });
          expect(result.ok).toBe(true);
          if (!result.ok) return;
          const draft = result.events[0]!;
          expect(draft.type).toBe('artifact_recorded');
          if (draft.type !== 'artifact_recorded') return;
          expect(draft.payload.bandBP).toBe(bandBP);
          expect(draft.payload.capability).toBe(capability);
        },
      ),
      { numRuns: 80 },
    );
  });

  it('rejects a blueprint band outside {min,max} and a second instance for the same blueprint forever', () => {
    const bad = { ...blueprint(0), bandBP: 450 };
    expect(() => resolveArtifactRecorded({
      blueprint: bad,
      origin: 'initial',
      holder: ruinRef('ruin_x'),
      artifacts: [],
      monthIndex: 0,
      eventId: formatSequenceId('evt', 1),
      rules: RULES,
    })).toThrow(RangeError);

    const first = artifactOf(recordOn([], 0, ruinRef('ruin_x')));
    const duplicate = recordOn([first], 0, ruinRef('ruin_y'), 1, formatSequenceId('evt', 2));
    expect(duplicate).toEqual({ ok: false, code: 'ARTIFACT_BLUEPRINT_EXISTS' });
    const destroyed = resolveArtifactDestroyed({
      artifact: first,
      monthIndex: 1,
      eventId: formatSequenceId('evt', 2),
      rules: RULES,
    });
    expect(destroyed.ok).toBe(true);
    const afterDestroyed = recordOn([first, ...(destroyed.ok ? destroyed.patch.artifacts : [])], 0, charRef('c0'), 2, formatSequenceId('evt', 3));
    expect(afterDestroyed).toEqual({ ok: false, code: 'ARTIFACT_BLUEPRINT_EXISTS' });
  });

  it('rejects an origin that does not match the blueprint source', () => {
    for (const bp of BLUEPRINTS) {
      const wrongOrigin = ORIGINS.find((origin) => origin !== bp.source.kind)!;
      const result = recordOn([], BLUEPRINTS.indexOf(bp), charRef('c0'), 0, formatSequenceId('evt', 1), wrongOrigin);
      expect(result).toEqual({ ok: false, code: 'ARTIFACT_ORIGIN_MISMATCH' });
    }
  });

  it('enforces the per-character intact cap of 3 on creation while leave other holders untouched', () => {
    let artifacts: M7SupernaturalArtifactView[] = [];
    for (const index of [4, 5, 6]) {
      const bp = blueprint(index);
      const result = resolveArtifactRecorded({
        blueprint: bp,
        origin: bp.source.kind,
        holder: charRef('c2'),
        artifacts,
        monthIndex: index,
        eventId: formatSequenceId('evt', index),
        rules: RULES,
      });
      expect(result.ok).toBe(true);
      if (result.ok) artifacts = upsert(artifacts, result.patch.artifacts);
    }
    expect(countIntactArtifacts(artifacts, charRef('c2'))).toBe(3);

    // fourth distinct blueprint to c2 is rejected
    const available = BLUEPRINTS[7]!;
    const fourth = resolveArtifactRecorded({
      blueprint: available,
      origin: available.source.kind,
      holder: charRef('c2'),
      artifacts,
      monthIndex: 4,
      eventId: formatSequenceId('evt', 5),
      rules: RULES,
    });
    expect(fourth).toEqual({ ok: false, code: 'ARTIFACT_HOLDER_CAP' });
    // another character can still receive it
    const toOther = resolveArtifactRecorded({
      blueprint: available,
      origin: available.source.kind,
      holder: charRef('c3'),
      artifacts,
      monthIndex: 4,
      eventId: formatSequenceId('evt', 5),
      rules: RULES,
    });
    expect(toOther.ok).toBe(true);
  });
});

// ---------------------------------------------------------------------------
// 2. Provenance append / validation
// ---------------------------------------------------------------------------

describe('M7 artifacts: provenance chain append and validation', () => {
  it('appends a linked entry without mutating the input array', () => {
    const base = [entry('recorded', 0, formatSequenceId('evt', 1), NONE_REF, charRef('c0'))];
    const frozen = [...base];
    const next = appendProvenanceEntry(
      base,
      entry('gifted', 1, formatSequenceId('evt', 2), charRef('c0'), charRef('c1')),
      RULES.provenanceCap,
    );
    expect(next).toEqual({
      ok: true,
      provenance: [
        ...base,
        entry('gifted', 1, formatSequenceId('evt', 2), charRef('c0'), charRef('c1')),
      ],
    });
    expect(base).toEqual(frozen);
  });

  it('rejects every malformed append with a stable code', () => {
    const base = [entry('recorded', 0, formatSequenceId('evt', 1), NONE_REF, charRef('c0'))];
    expect(appendProvenanceEntry(
      base,
      entry('gifted', 1, formatSequenceId('evt', 2), charRef('c9'), charRef('c1')),
      RULES.provenanceCap,
    )).toEqual({ ok: false, code: 'PROVENANCE_LINK' });

    expect(appendProvenanceEntry(
      base,
      entry('gifted', 0, formatSequenceId('evt', 1), charRef('c0'), charRef('c1')),
      RULES.provenanceCap,
    )).toEqual({ ok: false, code: 'PROVENANCE_ORDER' });
    expect(appendProvenanceEntry(
      base,
      entry('gifted', 0, formatSequenceId('evt', 0), charRef('c0'), charRef('c1')),
      RULES.provenanceCap,
    )).toEqual({ ok: false, code: 'PROVENANCE_ORDER' });
    // a strictly later event in the same month is valid ordering
    expect(appendProvenanceEntry(
      base,
      entry('gifted', 0, formatSequenceId('evt', 2), charRef('c0'), charRef('c1')),
      RULES.provenanceCap,
    ).ok).toBe(true);
    const ordered = [
      ...base,
      entry('gifted', 1, formatSequenceId('evt', 2), charRef('c0'), charRef('c1')),
    ];
    expect(appendProvenanceEntry(
      ordered,
      entry('gifted', 1, formatSequenceId('evt', 2), charRef('c1'), charRef('c2')),
      RULES.provenanceCap,
    )).toEqual({ ok: false, code: 'PROVENANCE_ORDER' });

    expect(appendProvenanceEntry(
      base,
      entry('recorded', 1, formatSequenceId('evt', 2), charRef('c0'), charRef('c1')),
      RULES.provenanceCap,
    )).toEqual({ ok: false, code: 'PROVENANCE_KIND' });
    expect(appendProvenanceEntry(
      base,
      entry('forged' as M7SupernaturalProvenanceEntryView['kind'], 1, formatSequenceId('evt', 2), charRef('c0'), charRef('c1')),
      RULES.provenanceCap,
    )).toEqual({ ok: false, code: 'PROVENANCE_KIND' });

    expect(appendProvenanceEntry(
      base,
      entry('lost', 1, formatSequenceId('evt', 2), charRef('c0'), charRef('c1')),
      RULES.provenanceCap,
    )).toEqual({ ok: false, code: 'PROVENANCE_TARGET' });
    expect(appendProvenanceEntry(
      base,
      entry('gifted', 1, formatSequenceId('evt', 2), charRef('c0'), NONE_REF),
      RULES.provenanceCap,
    )).toEqual({ ok: false, code: 'PROVENANCE_TARGET' });

    expect(appendProvenanceEntry(
      [],
      entry('gifted', 0, formatSequenceId('evt', 1), NONE_REF, charRef('c1')),
      RULES.provenanceCap,
    )).toEqual({ ok: false, code: 'PROVENANCE_START' });
    expect(appendProvenanceEntry(
      [],
      entry('recorded', 0, formatSequenceId('evt', 1), charRef('c0'), charRef('c1')),
      RULES.provenanceCap,
    )).toEqual({ ok: false, code: 'PROVENANCE_START' });

    const lost = [
      ...base,
      entry('lost', 1, formatSequenceId('evt', 2), charRef('c0'), NONE_REF),
    ];
    expect(appendProvenanceEntry(
      lost,
      entry('gifted', 2, formatSequenceId('evt', 3), NONE_REF, charRef('c2')),
      RULES.provenanceCap,
    )).toEqual({ ok: false, code: 'PROVENANCE_TERMINAL' });
    const destroyed = [
      ...base,
      entry('destroyed', 1, formatSequenceId('evt', 2), charRef('c0'), NONE_REF),
    ];
    expect(appendProvenanceEntry(
      destroyed,
      entry('gifted', 2, formatSequenceId('evt', 3), NONE_REF, charRef('c2')),
      RULES.provenanceCap,
    )).toEqual({ ok: false, code: 'PROVENANCE_TERMINAL' });

    const full = chainOfLength(RULES.provenanceCap);
    expect(appendProvenanceEntry(
      full,
      entry('gifted', RULES.provenanceCap, formatSequenceId('evt', RULES.provenanceCap + 1), full[full.length - 1]!.toRef, charRef('c4')),
      RULES.provenanceCap,
    )).toEqual({ ok: false, code: 'PROVENANCE_CAP' });
  });

  it('validateArtifactProvenance accepts valid chains and rejects each tampering class', () => {
    const base = artifactOf(recordOn([], 4, charRef('c0'), 0, formatSequenceId('evt', 1)));
    expect(validateArtifactProvenance(base, RULES)).toBe(true);
    const valid = artifactWithChain(4, 4);

    expect(validateArtifactProvenance({
      ...valid,
      provenance: [{ ...valid.provenance[0]!, kind: 'gifted' }, ...valid.provenance.slice(1)],
    }, RULES)).toBe(false);
    expect(validateArtifactProvenance({
      ...valid,
      provenance: [{ ...valid.provenance[0]!, fromRef: charRef('c0') }, ...valid.provenance.slice(1)],
    }, RULES)).toBe(false);
    expect(validateArtifactProvenance({
      ...valid,
      provenance: valid.provenance.map((item, index) =>
        index === 2 ? { ...item, fromRef: charRef('c9') } : item),
    }, RULES)).toBe(false);
    expect(validateArtifactProvenance({
      ...valid,
      provenance: [valid.provenance[0]!, { ...valid.provenance[2]! }, valid.provenance[1]!],
    }, RULES)).toBe(false);
    expect(validateArtifactProvenance({ ...valid, holder: charRef('c9') }, RULES)).toBe(false);
    expect(validateArtifactProvenance({
      ...valid,
      provenance: valid.provenance.slice(0, -1),
    }, RULES)).toBe(false);
    expect(validateArtifactProvenance({
      ...valid,
      provenance: [...valid.provenance, entry('destroyed', 9, formatSequenceId('evt', 99), valid.holder, NONE_REF)],
    }, RULES)).toBe(false);

    const destroyed = [
      ...valid.provenance,
      entry('destroyed', 5, formatSequenceId('evt', 6), valid.holder, NONE_REF),
    ];
    expect(validateArtifactProvenance({
      ...valid,
      provenance: destroyed,
      holder: NONE_REF,
    }, RULES)).toBe(false);
    expect(validateArtifactProvenance({
      ...valid,
      status: 'destroyed',
      provenance: destroyed,
      holder: NONE_REF,
    }, RULES)).toBe(true);
    expect(validateArtifactProvenance({
      ...valid,
      provenance: [...valid.provenance, entry('destroyed', 5, formatSequenceId('evt', 6), valid.holder, NONE_REF)],
      status: 'destroyed',
      holder: charRef('c0'),
    }, RULES)).toBe(false);

    const old = artifactWithChain(4, RULES.provenanceCap + 1);
    expect(validateArtifactProvenance(old, RULES)).toBe(false);
  });

  it('property: chain append preserves continuity, strict ordering and the closed kind set', () => {
    const refArb = fc.constantFrom(...CHARS.map(charRef));
    const entryArb = fc.record({
      kind: fc.constantFrom('gifted', 'inherited', 'lost'),
      monthIndex: fc.integer({ min: 0, max: 50 }),
      seq: fc.integer({ min: 1, max: 50 }),
      fromRef: refArb,
      toRef: refArb,
    });
    fc.assert(
      fc.property(fc.array(entryArb, { minLength: 1, maxLength: 12 }), (steps) => {
        let provenance: M7SupernaturalProvenanceEntryView[] = [
          entry('recorded', 0, formatSequenceId('evt', 1), NONE_REF, charRef('c0')),
        ];
        let held = charRef('c0');
        for (const step of steps) {
          const toRef = step.kind === 'lost' ? NONE_REF : step.toRef;
          const candidate = entry(step.kind, step.monthIndex, formatSequenceId('evt', step.seq), held, toRef);
          const result = appendProvenanceEntry(provenance, candidate, RULES.provenanceCap);
          if (!result.ok) {
            expect(['PROVENANCE_LINK', 'PROVENANCE_ORDER', 'PROVENANCE_TERMINAL', 'PROVENANCE_TARGET', 'PROVENANCE_CAP']).toContain(result.code);
            continue;
          }
          provenance = [...result.provenance];
          held = toRef;
          const artifact: M7SupernaturalArtifactView = {
            artifactId: artifactInstanceId(blueprint(4).blueprintId),
            blueprintId: blueprint(4).blueprintId,
            status: 'intact',
            holder: held,
            provenance,
          };
          expect(validateArtifactProvenance(artifact, RULES)).toBe(true);
        }
      }),
      { numRuns: 150 },
    );
  });
});

// ---------------------------------------------------------------------------
// 3. Gift (transfer_artifact) and destruction
// ---------------------------------------------------------------------------

describe('M7 artifacts: gift transfer and ruin-collapse destruction', () => {
  it('gift moves an intact artifact from its holder to a living non-realm-bound recipient', () => {
    const artifact = artifactOf(recordOn([], 4, charRef('c0'), 2, formatSequenceId('evt', 1)));
    const eventId = formatSequenceId('evt', 2);
    const result = resolveArtifactGift({
      artifacts: [artifact],
      artifactId: artifact.artifactId,
      actingCharacterId: 'c0',
      recipient: { characterId: 'c1', alive: true, realmBound: false },
      monthIndex: 3,
      eventId,
      rules: RULES,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.economy).toEqual([]);
    expect(result.patch.artifacts).toHaveLength(1);
    const moved = result.patch.artifacts[0]!;
    expect(moved.holder).toEqual(charRef('c1'));
    expect(moved.status).toBe('intact');
    expect(moved.provenance).toHaveLength(2);
    expect(moved.provenance[1]).toEqual(entry('gifted', 3, eventId, charRef('c0'), charRef('c1')));
    expect(validateArtifactProvenance(moved, RULES)).toBe(true);
    expect(result.events).toEqual([{
      eventId,
      type: 'artifact_moved',
      payload: { artifactId: artifact.artifactId, fromRef: charRef('c0'), toRef: charRef('c1'), reason: 'gifted' },
    }]);
    // original record is untouched
    expect(artifact.holder).toEqual(charRef('c0'));
    expect(artifact.provenance).toHaveLength(1);
  });

  it('gift rejects every precondition with the frozen transfer rejection codes', () => {
    const held = artifactOf(recordOn([], 4, charRef('c0'), 0, formatSequenceId('evt', 1)));
    const recipient = { characterId: 'c1', alive: true, realmBound: false };
    const base = {
      artifacts: [held],
      artifactId: held.artifactId,
      actingCharacterId: 'c0',
      recipient,
      monthIndex: 1,
      eventId: formatSequenceId('evt', 2),
      rules: RULES,
    } as const;

    expect(resolveArtifactGift({ ...base, artifactId: 'artifact_does_not_exist' })).toEqual({ ok: false, code: 'ARTIFACT_NOT_FOUND' });
    expect(resolveArtifactGift({ ...base, actingCharacterId: 'c2' })).toEqual({ ok: false, code: 'ARTIFACT_NOT_HELD' });
    expect(resolveArtifactGift({ ...base, recipient: { ...recipient, alive: false } })).toEqual({ ok: false, code: 'RECIPIENT_UNAVAILABLE' });
    expect(resolveArtifactGift({ ...base, recipient: { ...recipient, realmBound: true } })).toEqual({ ok: false, code: 'RECIPIENT_UNAVAILABLE' });
    expect(resolveArtifactGift({ ...base, recipient: { ...recipient, characterId: 'c0' } })).toEqual({ ok: false, code: 'RECIPIENT_UNAVAILABLE' });

    const destroyed = resolveArtifactDestroyed({ artifact: held, monthIndex: 1, eventId: formatSequenceId('evt', 2), rules: RULES });
    expect(destroyed.ok).toBe(true);
    const dead = destroyed.ok ? destroyed.patch.artifacts[0]! : held;
    expect(resolveArtifactGift({ ...base, artifacts: [dead] })).toEqual({ ok: false, code: 'ARTIFACT_NOT_HELD' });

    const ruinHeld = artifactOf(recordOn([], 0, ruinRef('ruin_x'), 0, formatSequenceId('evt', 1)));
    expect(resolveArtifactGift({ ...base, artifacts: [ruinHeld], artifactId: ruinHeld.artifactId })).toEqual({ ok: false, code: 'ARTIFACT_NOT_HELD' });

    const three = [0, 1, 2].map((index) => artifactOf(recordOn([], 4 + index, charRef('c1'), 0, formatSequenceId('evt', index + 1))));
    expect(resolveArtifactGift({ ...base, artifacts: [held, ...three] })).toEqual({ ok: false, code: 'ARTIFACT_HOLDER_CAP' });

    const full = artifactWithChain(4, RULES.provenanceCap);
    expect(resolveArtifactGift({
      ...base,
      artifacts: [full],
      artifactId: full.artifactId,
      actingCharacterId: full.holder.id!,
      recipient: { characterId: 'c2', alive: true, realmBound: false },
      monthIndex: RULES.provenanceCap,
    })).toEqual({ ok: false, code: 'ARTIFACT_PROVENANCE_CAP' });
  });

  it('gift is allowed to fill the third slot but never a fourth', () => {
    const held = artifactOf(recordOn([], 4, charRef('c0'), 0, formatSequenceId('evt', 1)));
    const two = [5, 6].map((index) => artifactOf(recordOn([], index, charRef('c1'), 0, formatSequenceId('evt', index + 2))));
    const ok = resolveArtifactGift({
      artifacts: [held, ...two],
      artifactId: held.artifactId,
      actingCharacterId: 'c0',
      recipient: { characterId: 'c1', alive: true, realmBound: false },
      monthIndex: 5,
      eventId: formatSequenceId('evt', 10),
      rules: RULES,
    });
    expect(ok.ok).toBe(true);
    if (ok.ok) {
      const all = [...two, ...ok.patch.artifacts];
      expect(countIntactArtifacts(all, charRef('c1'))).toBe(3);
      expect(validateArtifactProvenance(ok.patch.artifacts[0]!, RULES)).toBe(true);
    }
    const three = [5, 6, 7].map((index) => artifactOf(recordOn([], index, charRef('c1'), 0, formatSequenceId('evt', index + 2))));
    expect(resolveArtifactGift({
      artifacts: [held, ...three],
      artifactId: held.artifactId,
      actingCharacterId: 'c0',
      recipient: { characterId: 'c1', alive: true, realmBound: false },
      monthIndex: 5,
      eventId: formatSequenceId('evt', 10),
      rules: RULES,
    })).toEqual({ ok: false, code: 'ARTIFACT_HOLDER_CAP' });
  });

  it('ruin collapse destroys a held artifact and makes revival impossible', () => {
    const held = artifactOf(recordOn([], 0, ruinRef('ruin_x'), 0, formatSequenceId('evt', 1)));
    const eventId = formatSequenceId('evt', 2);
    const destroyed = resolveArtifactDestroyed({ artifact: held, monthIndex: 120, eventId, rules: RULES });
    expect(destroyed.ok).toBe(true);
    if (!destroyed.ok) return;
    expect(destroyed.economy).toEqual([]);
    const record = destroyed.patch.artifacts[0]!;
    expect(record.status).toBe('destroyed');
    expect(record.holder).toEqual(NONE_REF);
    expect(record.provenance[record.provenance.length - 1]).toEqual(entry('destroyed', 120, eventId, ruinRef('ruin_x'), NONE_REF));
    expect(validateArtifactProvenance(record, RULES)).toBe(true);
    expect(destroyed.events).toEqual([{
      eventId,
      type: 'artifact_destroyed',
      payload: { artifactId: held.artifactId, reason: 'ruin_collapsed' },
    }]);

    expect(resolveArtifactDestroyed({ artifact: record, monthIndex: 121, eventId: formatSequenceId('evt', 3), rules: RULES }))
      .toEqual({ ok: false, code: 'ARTIFACT_NOT_INTACT' });
    // destroyed can never be gifted, inherited or re-recorded
    expect(resolveArtifactGift({
      artifacts: [record], artifactId: record.artifactId, actingCharacterId: 'ruin_x',
      recipient: { characterId: 'c1', alive: true, realmBound: false },
      monthIndex: 121, eventId: formatSequenceId('evt', 3), rules: RULES,
    })).toEqual({ ok: false, code: 'ARTIFACT_NOT_HELD' });
    expect(recordOn([record], 0, charRef('c1'), 121, formatSequenceId('evt', 3)))
      .toEqual({ ok: false, code: 'ARTIFACT_BLUEPRINT_EXISTS' });
    const cleanup = resolveArtifactDeathCleanup({
      artifacts: [record],
      deadCharacterIds: ['c0'],
      heirs: [{ deceasedCharacterId: 'c0', heirCharacterId: 'c1' }],
      characters: CHARS.map((id) => ({ characterId: id, alive: true, realmBound: false })),
      monthIndex: 121,
      allocateEventId: eventAllocator(10),
      rules: RULES,
    });
    expect(cleanup.ok).toBe(true);
    if (cleanup.ok) {
      expect(cleanup.events).toEqual([]);
      expect(cleanup.patch.artifacts).toEqual([]);
    }
  });

  it('a lost artifact has holder none and no acquisition path in M7', () => {
    const held = artifactOf(recordOn([], 4, charRef('c0'), 0, formatSequenceId('evt', 1)));
    const cleanup = resolveArtifactDeathCleanup({
      artifacts: [held],
      deadCharacterIds: ['c0'],
      heirs: [{ deceasedCharacterId: 'c0', heirCharacterId: null }],
      characters: CHARS.map((id) => ({ characterId: id, alive: true, realmBound: false })),
      monthIndex: 1,
      allocateEventId: eventAllocator(0),
      rules: RULES,
    });
    expect(cleanup.ok).toBe(true);
    if (!cleanup.ok) return;
    const lost = cleanup.patch.artifacts[0]!;
    expect(lost.holder).toEqual(NONE_REF);
    expect(lost.status).toBe('intact');
    expect(lost.provenance[lost.provenance.length - 1]).toEqual(entry('lost', 1, formatSequenceId('evt', 1), charRef('c0'), NONE_REF));
    expect(validateArtifactProvenance(lost, RULES)).toBe(true);
    expect(resolveArtifactGift({
      artifacts: [lost], artifactId: lost.artifactId, actingCharacterId: 'c0',
      recipient: { characterId: 'c1', alive: true, realmBound: false },
      monthIndex: 2, eventId: formatSequenceId('evt', 2), rules: RULES,
    })).toEqual({ ok: false, code: 'ARTIFACT_NOT_HELD' });
    expect(resolveArtifactDestroyed({ artifact: lost, monthIndex: 2, eventId: formatSequenceId('evt', 2), rules: RULES }))
      .toEqual({ ok: false, code: 'ARTIFACT_ALREADY_LOST' });
    expect(recordOn([lost], 4, charRef('c1'), 2, formatSequenceId('evt', 2), 'ruin_loot'))
      .toEqual({ ok: false, code: 'ARTIFACT_BLUEPRINT_EXISTS' });
  });
});

// ---------------------------------------------------------------------------
// 4. Death-month cleanup
// ---------------------------------------------------------------------------

describe('M7 artifacts: death-month cleanup', () => {
  it('inherits to a living heir and loses when no heir exists', () => {
    const a1 = artifactOf(recordOn([], 4, charRef('c0'), 0, formatSequenceId('evt', 1)));
    const a2 = artifactOf(recordOn([], 5, charRef('c0'), 0, formatSequenceId('evt', 2)));
    const a3 = artifactOf(recordOn([], 6, charRef('c1'), 0, formatSequenceId('evt', 3)));
    const a4 = artifactOf(recordOn([], 0, ruinRef('ruin_x'), 0, formatSequenceId('evt', 4)));
    const artifacts = [a1, a2, a3, a4].sort((a, b) => (a.artifactId < b.artifactId ? -1 : 1));
    const events: M7ArtifactEventDraft[] = [];
    const cleanup = resolveArtifactDeathCleanup({
      artifacts,
      deadCharacterIds: ['c0', 'c1'],
      heirs: [
        { deceasedCharacterId: 'c0', heirCharacterId: 'c2' },
        { deceasedCharacterId: 'c1', heirCharacterId: null },
      ],
      characters: CHARS.map((id) => ({ characterId: id, alive: true, realmBound: false })),
      monthIndex: 8,
      allocateEventId: () => {
        const id = formatSequenceId('evt', 10 + events.length);
        return id;
      },
      rules: RULES,
    });
    expect(cleanup.ok).toBe(true);
    if (!cleanup.ok) return;
    expect(cleanup.economy).toEqual([]);
    const after = upsert(artifacts, cleanup.patch.artifacts);
    assertArtifactInvariants(after);
    expect(after.find((a) => a.artifactId === a1.artifactId)!.holder).toEqual(charRef('c2'));
    expect(after.find((a) => a.artifactId === a2.artifactId)!.holder).toEqual(charRef('c2'));
    expect(after.find((a) => a.artifactId === a3.artifactId)!.holder).toEqual(NONE_REF);
    expect(after.find((a) => a.artifactId === a4.artifactId)).toEqual(a4);
    expect(cleanup.events.map((draft) => draft.payload)).toEqual(expect.arrayContaining([
      { artifactId: a1.artifactId, fromRef: charRef('c0'), toRef: charRef('c2'), reason: 'inherited' },
      { artifactId: a2.artifactId, fromRef: charRef('c0'), toRef: charRef('c2'), reason: 'inherited' },
      { artifactId: a3.artifactId, fromRef: charRef('c1'), toRef: NONE_REF, reason: 'lost' },
    ]));
    expect(countIntactArtifacts(after, charRef('c2'))).toBe(2);
    for (const draft of cleanup.events) {
      const record = after.find((a) => a.artifactId === draft.payload.artifactId)!;
      const last = record.provenance[record.provenance.length - 1]!;
      expect(last.eventId).toBe(draft.eventId);
      expect(last.kind).toBe(draft.payload.reason);
    }
  });

  it('routes artifacts in stable artifactId order and loses overflow past the per-character cap', () => {
    const held = [4, 5, 6].map((index) => artifactOf(recordOn([], index, charRef('c0'), 0, formatSequenceId('evt', index))));
    const heirHeld = [0, 1].map((index) => artifactOf(recordOn([], index, charRef('c2'), 0, formatSequenceId('evt', index + 10))));
    // c2 holds 2 intact; can receive exactly one more
    const artifacts = [...held, ...heirHeld].sort((a, b) => (a.artifactId < b.artifactId ? -1 : a.artifactId > b.artifactId ? 1 : 0));
    const cleanup = resolveArtifactDeathCleanup({
      artifacts,
      deadCharacterIds: ['c0'],
      heirs: [{ deceasedCharacterId: 'c0', heirCharacterId: 'c2' }],
      characters: CHARS.map((id) => ({ characterId: id, alive: true, realmBound: false })),
      monthIndex: 3,
      allocateEventId: eventAllocator(20),
      rules: RULES,
    });
    expect(cleanup.ok).toBe(true);
    if (!cleanup.ok) return;
    const after = upsert(artifacts, cleanup.patch.artifacts);
    assertArtifactInvariants(after);
    expect(countIntactArtifacts(after, charRef('c2'))).toBe(3);
    expect(countIntactArtifacts(after, charRef('c0'))).toBe(0);
    const reasons = cleanup.events.map((draft) => draft.payload.reason);
    expect(reasons.filter((reason) => reason === 'inherited')).toHaveLength(1);
    expect(reasons.filter((reason) => reason === 'lost')).toHaveLength(2);
    // the inherited one is the smallest held artifactId
    const heldSorted = held.map((a) => a.artifactId).sort();
    const inheritedEvent = cleanup.events.find((draft) => draft.payload.reason === 'inherited')!;
    expect(inheritedEvent.payload.artifactId).toBe(heldSorted[0]);
  });

  it('treats a dead, unknown or self heir as no heir (lost)', () => {
    for (const heirCase of [
      { heirCharacterId: 'c1', alive: ['c0', 'c1'].filter(() => false) },
      { heirCharacterId: 'c9', alive: ['c0', 'c1', 'c2', 'c3', 'c4'] },
      { heirCharacterId: 'c0', alive: ['c0', 'c1', 'c2', 'c3', 'c4'] },
    ]) {
      const held = artifactOf(recordOn([], 4, charRef('c0'), 0, formatSequenceId('evt', 1)));
      const aliveSet = new Set(heirCase.alive);
      const cleanup = resolveArtifactDeathCleanup({
        artifacts: [held],
        deadCharacterIds: ['c0'],
        heirs: [{ deceasedCharacterId: 'c0', heirCharacterId: heirCase.heirCharacterId }],
        characters: CHARS.map((id) => ({ characterId: id, alive: aliveSet.has(id), realmBound: false })),
        monthIndex: 2,
        allocateEventId: eventAllocator(0),
        rules: RULES,
      });
      expect(cleanup.ok).toBe(true);
      if (!cleanup.ok) continue;
      expect(cleanup.patch.artifacts[0]!.holder).toEqual(NONE_REF);
      expect(cleanup.events).toHaveLength(1);
      expect(cleanup.events[0]!.payload.reason).toBe('lost');
    }
  });

  it('fails closed when an artifact chain cannot take another entry', () => {
    const full = artifactWithChain(4, RULES.provenanceCap);
    const cleanup = resolveArtifactDeathCleanup({
      artifacts: [full],
      deadCharacterIds: [full.holder.id!],
      heirs: [{ deceasedCharacterId: full.holder.id!, heirCharacterId: 'c4' }],
      characters: CHARS.map((id) => ({ characterId: id, alive: true, realmBound: false })),
      monthIndex: RULES.provenanceCap,
      allocateEventId: eventAllocator(0),
      rules: RULES,
    });
    expect(cleanup).toEqual({ ok: false, code: 'ARTIFACT_PROVENANCE_CAP', artifactId: full.artifactId });
  });
});

// ---------------------------------------------------------------------------
// 5. Arbitrary transfer sequences (records -> gifts -> destructions -> deaths)
// ---------------------------------------------------------------------------

type SeqOp =
  | { readonly kind: 'record'; readonly blueprintIndex: number; readonly originIndex: number; readonly holderSlot: number }
  | { readonly kind: 'gift'; readonly artifactIndex: number; readonly recipientIndex: number; readonly recipientRealmBound: boolean }
  | { readonly kind: 'destroy'; readonly artifactIndex: number }
  | { readonly kind: 'death'; readonly deadIndex: number; readonly heirIndex: number };

const seqOpArb: fc.Arbitrary<SeqOp> = fc.oneof(
  {
    weight: 6,
    arbitrary: fc.constantFrom(
      { kind: 'record' as const, blueprintIndex: 4, originIndex: 1, holderSlot: 0 },
      { kind: 'record' as const, blueprintIndex: 5, originIndex: 1, holderSlot: 0 },
      { kind: 'record' as const, blueprintIndex: 6, originIndex: 2, holderSlot: 0 },
      { kind: 'record' as const, blueprintIndex: 7, originIndex: 2, holderSlot: 0 },
    ),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('record' as const),
      blueprintIndex: fc.integer({ min: 0, max: 11 }),
      originIndex: fc.integer({ min: 0, max: 2 }),
      holderSlot: fc.integer({ min: 0, max: 6 }),
    }),
  },
  {
    weight: 3,
    arbitrary: fc.record({
      kind: fc.constant('gift' as const),
      artifactIndex: fc.integer({ min: 0, max: 11 }),
      recipientIndex: fc.integer({ min: 0, max: 6 }),
      recipientRealmBound: fc.boolean(),
    }),
  },
  {
    weight: 1,
    arbitrary: fc.record({
      kind: fc.constant('destroy' as const),
      artifactIndex: fc.integer({ min: 0, max: 11 }),
    }),
  },
  {
    weight: 2,
    arbitrary: fc.record({
      kind: fc.constant('death' as const),
      deadIndex: fc.integer({ min: 0, max: 4 }),
      heirIndex: fc.integer({ min: 0, max: 5 }),
    }),
  },
);

interface SequenceOutcome {
  readonly artifacts: readonly M7SupernaturalArtifactView[];
  readonly seen: ReadonlyMap<string, number>;
  readonly terminalSnapshots: ReadonlyMap<string, string>;
}

function runSequence(ops: readonly SeqOp[]): SequenceOutcome {
  let artifacts: M7SupernaturalArtifactView[] = [];
  const alive = new Map<string, boolean>(CHARS.map((id) => [id, true]));
  const seen = new Map<string, number>();
  const terminalSnapshots = new Map<string, string>();
  let seq = 0;
  const nextId = () => formatSequenceId('evt', ++seq);
  const bump = (key: string) => seen.set(key, (seen.get(key) ?? 0) + 1);
  const snapshotTerminals = () => {
    for (const artifact of artifacts) {
      const last = artifact.provenance[artifact.provenance.length - 1]!;
      if (last.kind === 'lost' || last.kind === 'destroyed') {
        const snapshot = JSON.stringify({ status: artifact.status, holder: artifact.holder, provenance: artifact.provenance });
        const previous = terminalSnapshots.get(artifact.artifactId);
        if (previous === undefined) terminalSnapshots.set(artifact.artifactId, snapshot);
        else expect(snapshot).toBe(previous);
      }
    }
  };

  for (const op of ops) {
    if (op.kind === 'record') {
      const bp = blueprint(op.blueprintIndex);
      const origin = ORIGINS[op.originIndex % ORIGINS.length]!;
      const holder = op.holderSlot < CHARS.length
        ? charRef(CHARS[op.holderSlot]!)
        : ruinRef(`ruin-${op.holderSlot - CHARS.length}`);
      if (op.holderSlot < CHARS.length && alive.get(CHARS[op.holderSlot]!) === false) continue;
      const result = resolveArtifactRecorded({
        blueprint: bp,
        origin,
        holder,
        artifacts,
        monthIndex: seq,
        eventId: nextId(),
        rules: RULES,
      });
      if (!result.ok) {
        bump(`record:${result.code}`);
      } else {
        bump('record:ok');
        artifacts = upsert(artifacts, result.patch.artifacts);
      }
    } else if (op.kind === 'gift') {
      if (artifacts.length === 0) continue;
      const target = artifacts[op.artifactIndex % artifacts.length]!;
      const actorId = target.holder.kind === 'character' && target.holder.id !== null ? target.holder.id : 'c0';
      const recipientId = CHARS[op.recipientIndex % CHARS.length]!;
      const result = resolveArtifactGift({
        artifacts,
        artifactId: target.artifactId,
        actingCharacterId: actorId,
        recipient: {
          characterId: recipientId,
          alive: alive.get(recipientId) === true,
          realmBound: op.recipientRealmBound,
        },
        monthIndex: seq,
        eventId: nextId(),
        rules: RULES,
      });
      if (!result.ok) {
        bump(`gift:${result.code}`);
      } else {
        bump('gift:ok');
        artifacts = upsert(artifacts, result.patch.artifacts);
        const moved = artifacts.find((artifact) => artifact.artifactId === target.artifactId)!;
        expect(moved.holder).toEqual(charRef(recipientId));
        expect(moved.provenance[moved.provenance.length - 1]!.eventId).toBe(result.events[0]!.eventId);
        expect(result.events[0]!.payload).toEqual({
          artifactId: target.artifactId,
          fromRef: target.holder,
          toRef: charRef(recipientId),
          reason: 'gifted',
        });
      }
    } else if (op.kind === 'destroy') {
      if (artifacts.length === 0) continue;
      const target = artifacts[op.artifactIndex % artifacts.length]!;
      const result = resolveArtifactDestroyed({ artifact: target, monthIndex: seq, eventId: nextId(), rules: RULES });
      if (!result.ok) {
        bump(`destroy:${result.code}`);
      } else {
        bump('destroy:ok');
        artifacts = upsert(artifacts, result.patch.artifacts);
      }
    } else {
      const deadId = CHARS[op.deadIndex % CHARS.length]!;
      if (alive.get(deadId) === false) continue;
      const heirId = op.heirIndex >= CHARS.length || CHARS[op.heirIndex % CHARS.length] === deadId
        ? null
        : CHARS[op.heirIndex % CHARS.length]!;
      const characters: M7ArtifactCharacterView[] = CHARS.map((id) => ({
        characterId: id,
        alive: alive.get(id) === true && id !== deadId,
        realmBound: false,
      }));
      const result = resolveArtifactDeathCleanup({
        artifacts,
        deadCharacterIds: [deadId],
        heirs: [{ deceasedCharacterId: deadId, heirCharacterId: heirId }],
        characters,
        monthIndex: seq,
        allocateEventId: nextId,
        rules: RULES,
      });
      if (!result.ok) {
        bump(`death:${result.code}`);
        continue;
      }
      if (result.patch.artifacts.length > 0) bump('death:moved');
      for (const draft of result.events) {
        if (draft.payload.reason === 'inherited') bump('death:inherited');
        if (draft.payload.reason === 'lost') bump('death:lost');
      }
      artifacts = upsert(artifacts, result.patch.artifacts);
      alive.set(deadId, false);
      for (const artifact of artifacts) {
        if (artifact.status === 'intact' && artifact.holder.kind === 'character') {
          expect(alive.get(artifact.holder.id!)).toBe(true);
        }
      }
    }
    assertArtifactInvariants(artifacts);
    snapshotTerminals();
    for (const artifact of artifacts) {
      if (artifact.status === 'intact') {
        for (const characterId of CHARS) {
          if (countIntactArtifacts(artifacts, charRef(characterId)) > RULES.maxHeldPerCharacter) {
            throw new Error(`character ${characterId} exceeded cap`);
          }
        }
      }
    }
  }
  return { artifacts, seen, terminalSnapshots };
}

describe('M7 artifacts: arbitrary transfer sequence invariants', () => {
  it('property: every record/gift/destroy/death sequence keeps chain, uniqueness, cap and terminal invariants', () => {
    fc.assert(
      fc.property(fc.array(seqOpArb, { minLength: 0, maxLength: 45 }), (ops) => {
        const before = structuredClone(ops);
        runSequence(ops);
        expect(ops).toEqual(before);
      }),
      { numRuns: 180, seed: 20261219 },
    );
  });

  it('generator reaches every transfer and rejection class (non-vacuous coverage)', () => {
    const seen = new Map<string, number>();
    const opsArb = fc.array(seqOpArb, { minLength: 20, maxLength: 45 });
    const samples = fc.sample(opsArb, { numRuns: 140, seed: 20261219 });
    for (const ops of samples) {
      const outcome = runSequence(ops);
      for (const [key, count] of outcome.seen) seen.set(key, (seen.get(key) ?? 0) + count);
    }
    for (const required of [
      'record:ok',
      'record:ARTIFACT_BLUEPRINT_EXISTS',
      'record:ARTIFACT_ORIGIN_MISMATCH',
      'record:ARTIFACT_HOLDER_CAP',
      'gift:ok',
      'gift:ARTIFACT_NOT_HELD',
      'gift:RECIPIENT_UNAVAILABLE',
      'gift:ARTIFACT_HOLDER_CAP',
      'destroy:ok',
      'destroy:ARTIFACT_NOT_INTACT',
      'destroy:ARTIFACT_ALREADY_LOST',
      'death:moved',
      'death:inherited',
      'death:lost',
    ]) {
      expect(seen.get(required) ?? 0, `expected generator to hit ${required}`).toBeGreaterThan(0);
    }
  });

  it('single artifact provenance never exceeds the cap across a long gift chain', () => {
    let artifact = artifactOf(recordOn([], 4, charRef('c0'), 0, formatSequenceId('evt', 1)));
    let seq = 1;
    for (let index = 0; index < RULES.provenanceCap + 20; index += 1) {
      const actor = artifact.holder.id!;
      const recipientId = CHARS.find((id) => id !== actor)!;
      const result = resolveArtifactGift({
        artifacts: [artifact],
        artifactId: artifact.artifactId,
        actingCharacterId: actor,
        recipient: { characterId: recipientId, alive: true, realmBound: false },
        monthIndex: index + 1,
        eventId: formatSequenceId('evt', ++seq),
        rules: RULES,
      });
      if (result.ok) {
        artifact = result.patch.artifacts[0]!;
        expect(artifact.provenance.length).toBeLessThanOrEqual(RULES.provenanceCap);
        expect(validateArtifactProvenance(artifact, RULES)).toBe(true);
      } else {
        expect(result.code).toBe('ARTIFACT_PROVENANCE_CAP');
        expect(artifact.provenance).toHaveLength(RULES.provenanceCap);
        expect(validateArtifactProvenance(artifact, RULES)).toBe(true);
      }
    }
    expect(artifact.provenance).toHaveLength(RULES.provenanceCap);
  });
});
