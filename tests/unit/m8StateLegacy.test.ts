import { readFileSync } from 'node:fs';

import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { normalizeM2Source } from '../../src/persistence/m3Source';
import {
  migrateM0ArchiveToM7,
  migrateM1ArchiveToM7,
  migrateM2SourceToM7,
} from '../../src/persistence/m7Migration';
import { createM8World } from '../../src/simulation/core/m8WorldCreation';
import { upgradeM7StateToM8 } from '../../src/simulation/core/m8WorldCreation';
import { validateM8WorldState } from '../../src/simulation/core/m8Engine';
import { canonicalJson, hashCanonical, sha256Hex } from '../../src/simulation/core/hash';
import { deriveStableId, formatSequenceId } from '../../src/simulation/core/ids';
import { createM7ContentRegistry } from '../../src/simulation/core/m7Content';
import {
  M7_MAX_UNCLASSIFIED_LEGACY_EVENTS,
  M7_SCHEMA_VERSION,
  m7ArchiveEventSchema,
  type M7WorldState,
} from '../../src/simulation/core/m7Types';
import { createM8ContentRegistry } from '../../src/simulation/core/m8Content';
import {
  createM8WorldStateSchema,
  deriveM8ControllerId,
  deriveM8WorldId,
  hashM8WorldState,
  type M8WorldState,
} from '../../src/simulation/core/m8State';
import {
  M8_CONTENT_PACK_VERSION,
  M8_ENGINE_VERSION,
  M8_EVENT_BUDGET_CLASSES,
  M8_EVENT_FORMAT_VERSION,
  M8_MAX_INITIALIZATION_EVENTS,
  M8_MONTH_ZERO_ENVELOPE,
  M8_PUBLIC_COMMAND_MONTH_ZERO_CAP,
  M8_SCHEMA_VERSION,
  m8ArchiveEventSchema,
  m8EmittedEventSchema,
} from '../../src/simulation/core/m8Types';
import { createM1Registry } from '../../src/simulation/core/registry';
import { createWorld } from '../../src/simulation/core/state';

const M7_REGISTRY = createM7ContentRegistry();
const M8_REGISTRY = createM8ContentRegistry();
const M8_MANIFEST = M8_REGISTRY.manifest();
const SCHEMA = createM8WorldStateSchema();

function readFixture(name: string): string {
  return readFileSync(new URL(`../fixtures/${name}`, import.meta.url), 'utf8');
}

interface IssueLike {
  readonly path: readonly PropertyKey[];
  readonly message: string;
}

function issueText(issues: readonly IssueLike[]): string {
  return issues.map((issue) => `${issue.path.map(String).join('.')}: ${issue.message}`).join(' | ');
}

function issueMessages(issues: readonly IssueLike[]): string[] {
  return issues.map((issue) => issue.message);
}

function parseM0ToM7(): M7WorldState {
  const raw = JSON.parse(readFixture('m0-v1-save.json')) as unknown;
  return migrateM0ArchiveToM7(raw, { registry: M7_REGISTRY }).state;
}

interface M1ArchiveLike {
  engineVersion: string;
  contentManifestHash: string;
  checksum: string;
  state: {
    engineVersion: string;
    schemaVersion: number;
    content: unknown;
    seed: string;
    worldId: string;
    controllerId: string;
    [key: string]: unknown;
  };
  [key: string]: unknown;
}

/**
 * Mirrors tests/tools/m7CompatFixtures.test.ts: the frozen M1 fixture carries
 * the m1test pack, which the frozen M2→M3 migration refuses.
 */
function reBindM1Fixture(raw: M1ArchiveLike): Record<string, unknown> {
  const content = createM1Registry().manifest();
  const state = structuredClone(raw.state);
  state.content = content;
  state.worldId = deriveStableId('world', `${state.engineVersion}|${state.schemaVersion}|${content.hash}|${state.seed}`);
  state.controllerId = deriveStableId('player', `${state.engineVersion}|${state.worldId}|controller|${state.seed}`);
  const archive: Record<string, unknown> = {
    ...raw,
    contentManifestHash: content.hash,
    state,
  };
  archive.checksum = hashCanonical(state);
  return archive;
}

function parseM1ToM7(): M7WorldState {
  const raw = JSON.parse(readFixture('m1-v2-save.json')) as M1ArchiveLike;
  return migrateM1ArchiveToM7(reBindM1Fixture(raw), { registry: M7_REGISTRY }).state;
}

function parseM2ToM7(): M7WorldState {
  const base = createWorld({ seed: 'm8-chain-m2', registry: createM1Registry() });
  return migrateM2SourceToM7(normalizeM2Source(base, base.events), { registry: M7_REGISTRY }).state;
}

function missingBudgetClassCount(state: M7WorldState): number {
  return state.events.filter((event) =>
    (event as unknown as { readonly budgetClass?: unknown }).budgetClass === undefined).length;
}

function assertChainUpgrade(label: string, m7: M7WorldState, expectedMissing: number): void {
  const missing = m7.events.filter((event) =>
    (event as unknown as { readonly budgetClass?: unknown }).budgetClass === undefined);
  expect(missing.length, `${label} source missing budgetClass`).toBeGreaterThanOrEqual(1);
  expect(missing.length).toBe(expectedMissing);
  expect(missingBudgetClassCount(m7)).toBe(expectedMissing);

  const sourceSnapshot = canonicalJson(m7);
  const upgraded = upgradeM7StateToM8(m7, { registry: M8_REGISTRY });
  expect(canonicalJson(m7), `${label} source must not be mutated`).toBe(sourceSnapshot);

  const parsed = SCHEMA.safeParse(upgraded);
  expect(parsed.success, `${label} schema: ${parsed.success ? '' : issueText(parsed.error.issues)}`).toBe(true);
  expect(validateM8WorldState(upgraded), `${label} validateM8WorldState`).toBeNull();

  expect(upgraded.events.length).toBe(m7.events.length + 1);
  expect(canonicalJson(upgraded.events.slice(0, m7.events.length))).toBe(canonicalJson(m7.events));

  upgraded.events.slice(0, m7.events.length).forEach((event, index) => {
    const kept = event as unknown as { readonly budgetClass?: unknown; readonly eventFormatVersion?: unknown };
    const source = m7.events[index] as unknown as { readonly budgetClass?: unknown; readonly eventFormatVersion?: unknown };
    expect(kept.budgetClass, `${label} event ${index} budgetClass`).toBe(source.budgetClass);
    expect(kept.eventFormatVersion, `${label} event ${index} eventFormatVersion`).toBe(source.eventFormatVersion);
  });

  const v8Markers = upgraded.events.filter((event) => {
    const view = event as unknown as { readonly eventFormatVersion?: unknown; readonly type?: unknown };
    return view.eventFormatVersion === M8_EVENT_FORMAT_VERSION && view.type === 'world_upgraded';
  });
  expect(v8Markers).toHaveLength(1);
  expect(upgraded.worldUpgradedSequence).toBe(m7.eventSequence + 1);
  expect((v8Markers[0] as unknown as { readonly sequence: number }).sequence).toBe(upgraded.worldUpgradedSequence);

  const again = upgradeM7StateToM8(structuredClone(m7), { registry: M8_REGISTRY });
  expect(hashM8WorldState(upgraded)).toBe(hashM8WorldState(again));
}

const M0_M7 = parseM0ToM7();
const M1_M7 = parseM1ToM7();
const M2_M7 = parseM2ToM7();

describe('M8 legacy chain regression: M0/M1/M2 → M7 → M8 pre-marker unclassified events (I-20, ruling A)', () => {
  it('M0 fixture chain upgrades and validates with its 7 unclassified legacy events preserved', () => {
    expect(M0_M7.schemaVersion).toBe(M7_SCHEMA_VERSION);
    assertChainUpgrade('M0', M0_M7, 7);
  });

  it('M1 fixture chain upgrades and validates with its 4 format-1 unclassified legacy events preserved', () => {
    expect(M1_M7.schemaVersion).toBe(M7_SCHEMA_VERSION);
    assertChainUpgrade('M1', M1_M7, 4);
  });

  it('M2 source chain upgrades and validates with its 3 format-1 unclassified legacy events preserved', () => {
    expect(M2_M7.schemaVersion).toBe(M7_SCHEMA_VERSION);
    assertChainUpgrade('M2', M2_M7, 3);
  });
});

// ---------------------------------------------------------------------------
// Property generator: valid M8 candidates carrying pre-marker unclassified
// legacy events built from the frozen M0→M7 world (month 3, all pre-marker
// events are legacy). Sequence numbers stay contiguous, event ids match their
// sequence, month order stays non-decreasing and all old event-id references
// in cloned slices are remapped.
// ---------------------------------------------------------------------------

type LegacyVariant = 'unversioned' | 'format1';
const LEGACY_VARIANTS: readonly LegacyVariant[] = ['unversioned', 'format1'];

type MutableEvent = Record<string, unknown> & {
  sequence: number;
  monthIndex: number;
  id: string;
};

type MutableCandidate = Record<string, unknown> & {
  events: MutableEvent[];
  eventSequence: number;
  worldUpgradedSequence: number;
  currentMonthEventCount: number;
  diagnostics: Record<string, unknown>;
};

function legacyMonthAdvancedEvent(sequence: number, monthIndex: number, variant: LegacyVariant): Record<string, unknown> {
  const id = formatSequenceId('evt', sequence);
  const payload = {
    year: 1 + Math.floor(monthIndex / 12),
    month: (monthIndex % 12) + 1,
    pulse: 1000 + (sequence % 1000),
  };
  if (variant === 'unversioned') {
    return { id, monthIndex, sequence, type: 'month_advanced', payload };
  }
  return {
    eventFormatVersion: 1,
    id,
    monthIndex,
    sequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    type: 'month_advanced',
    payload,
  };
}

function replaceEventIds(value: unknown, idMap: ReadonlyMap<string, string>): unknown {
  if (typeof value === 'string') return idMap.get(value) ?? value;
  if (Array.isArray(value)) return value.map((entry) => replaceEventIds(entry, idMap));
  if (value !== null && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
      out[key] = replaceEventIds(entry, idMap);
    }
    return out;
  }
  return value;
}

const LEGACY_BASE = M0_M7;
const LEGACY_CURRENT_MONTH = LEGACY_BASE.clock.monthIndex;
const LEGACY_MONTHS = [...new Set(LEGACY_BASE.events.map((event) => event.monthIndex))].sort((a, b) => a - b);
const BASE_UNCLASSIFIED_BY_MONTH = new Map<number, number>();
for (const event of LEGACY_BASE.events) {
  const view = event as unknown as { readonly budgetClass?: unknown };
  if (view.budgetClass === undefined) {
    BASE_UNCLASSIFIED_BY_MONTH.set(event.monthIndex, (BASE_UNCLASSIFIED_BY_MONTH.get(event.monthIndex) ?? 0) + 1);
  }
}

interface LegacyCandidateBuild {
  readonly candidate: MutableCandidate;
  readonly generatedSequences: number[];
}

function buildLegacyCandidate(
  generatedByMonth: Readonly<Record<number, number>>,
  variants: readonly LegacyVariant[],
): LegacyCandidateBuild {
  const baseEvents = LEGACY_BASE.events as unknown as Record<string, unknown>[];
  const grouped = new Map<number, Record<string, unknown>[]>();
  for (const event of baseEvents) {
    const month = event.monthIndex as number;
    const list = grouped.get(month) ?? [];
    list.push(event);
    grouped.set(month, list);
  }

  interface OrderedBase { readonly kind: 'base'; readonly old: Record<string, unknown> }
  interface OrderedGenerated { readonly kind: 'generated'; readonly month: number }
  const ordered: Array<OrderedBase | OrderedGenerated> = [];
  for (const month of LEGACY_MONTHS) {
    for (const old of grouped.get(month) ?? []) ordered.push({ kind: 'base', old });
    const count = generatedByMonth[month] ?? 0;
    for (let index = 0; index < count; index += 1) ordered.push({ kind: 'generated', month });
  }

  const idMap = new Map<string, string>();
  let sequence = 0;
  for (const item of ordered) {
    sequence += 1;
    if (item.kind === 'base') {
      idMap.set(item.old.id as string, formatSequenceId('evt', sequence));
    }
  }

  const events: MutableEvent[] = [];
  const generatedSequences: number[] = [];
  let generatedIndex = 0;
  let nextSequence = 0;
  for (const item of ordered) {
    nextSequence += 1;
    if (item.kind === 'base') {
      const mapped = replaceEventIds(item.old, idMap) as MutableEvent;
      mapped.sequence = nextSequence;
      mapped.id = formatSequenceId('evt', nextSequence);
      events.push(mapped);
    } else {
      const variant = variants[generatedIndex % variants.length] ?? 'unversioned';
      generatedIndex += 1;
      generatedSequences.push(nextSequence);
      events.push(legacyMonthAdvancedEvent(nextSequence, item.month, variant) as MutableEvent);
    }
  }

  const sourceHistoryDigest = sha256Hex(canonicalJson(LEGACY_BASE.events));
  const migrationId = sha256Hex(canonicalJson([
    LEGACY_BASE.worldId,
    LEGACY_BASE.archiveFloorSequence,
    LEGACY_BASE.legacyEventsUnavailable,
    sourceHistoryDigest,
    M8_MANIFEST.hash,
  ]));
  const origin = `migrated:${migrationId}`;
  const worldId = deriveM8WorldId({ contentHash: M8_MANIFEST.hash, seed: LEGACY_BASE.seed, origin });
  const controllerId = deriveM8ControllerId(worldId, LEGACY_BASE.seed);
  const markerSequence = events.length + 1;
  const marker = m8EmittedEventSchema.parse({
    eventFormatVersion: M8_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', markerSequence),
    monthIndex: LEGACY_CURRENT_MONTH,
    sequence: markerSequence,
    participants: [],
    causalRefs: [],
    visibility: 'objective',
    budgetClass: 'migration',
    commandExecutionId: null,
    type: 'world_upgraded',
    payload: {
      sourceWorldId: LEGACY_BASE.worldId,
      sourceEngineVersion: '0.9.0',
      sourceSchemaVersion: 9,
      sourceArchiveFloorSequence: LEGACY_BASE.archiveFloorSequence,
      sourceLegacyEventsUnavailable: LEGACY_BASE.legacyEventsUnavailable,
      sourceHistoryDigest,
      targetEngineVersion: M8_ENGINE_VERSION,
      targetSchemaVersion: M8_SCHEMA_VERSION,
      targetOrigin: origin,
      targetContentVersion: M8_CONTENT_PACK_VERSION,
      targetContentHash: M8_MANIFEST.hash,
      migrationId,
    },
  }) as unknown as MutableEvent;

  const allEvents = [...events, marker];
  const slices = structuredClone(LEGACY_BASE) as unknown as Record<string, unknown>;
  delete slices.events;
  const remappedSlices = replaceEventIds(slices, idMap) as Record<string, unknown>;
  const candidate: MutableCandidate = {
    ...remappedSlices,
    schemaVersion: M8_SCHEMA_VERSION,
    engineVersion: M8_ENGINE_VERSION,
    worldId,
    controllerId,
    origin,
    content: M8_MANIFEST,
    events: allEvents,
    eventSequence: markerSequence,
    worldUpgradedSequence: markerSequence,
    diagnostics: { ...LEGACY_BASE.diagnostics, eventsDropped: markerSequence - allEvents.length },
    currentMonthEventCount: allEvents.filter((event) => event.monthIndex === LEGACY_CURRENT_MONTH).length,
  };
  return { candidate, generatedSequences };
}

function variantsFrom(bits: readonly boolean[]): LegacyVariant[] {
  return bits.map((bit) => (bit ? 'format1' : 'unversioned'));
}

function validate(candidate: MutableCandidate): readonly IssueLike[] | null {
  return validateM8WorldState(candidate as unknown as M8WorldState);
}

describe('M8 legacy unclassified events: fast-check properties (I-20, ruling A)', () => {
  it('property: any valid pre-marker unclassified legacy prefix (1..97 total, current and older months) validates', () => {
    const baseTotal = [...BASE_UNCLASSIFIED_BY_MONTH.values()].reduce((sum, count) => sum + count, 0);
    expect(LEGACY_MONTHS).toEqual([1, 2, 3]);
    expect(LEGACY_CURRENT_MONTH).toBe(3);
    expect(baseTotal).toBe(7);
    fc.assert(fc.property(
      fc.integer({ min: 1, max: M7_MAX_UNCLASSIFIED_LEGACY_EVENTS }),
      fc.integer({ min: 0, max: 10_000 }),
      fc.integer({ min: 0, max: 10_000 }),
      fc.array(fc.boolean(), { minLength: 1, maxLength: 32 }),
      (targetTotal, first, second, bits) => {
        const extra = Math.max(0, targetTotal - baseTotal);
        const k1 = Math.min(first % (extra + 1), extra);
        const k2 = Math.min(second % (extra + 1), extra - k1);
        const k3 = extra - k1 - k2;
        const { candidate, generatedSequences } = buildLegacyCandidate(
          { 1: k1, 2: k2, 3: k3 },
          variantsFrom(bits),
        );
        expect(generatedSequences.length).toBe(k1 + k2 + k3);
        for (const sequence of generatedSequences) {
          const event = candidate.events[sequence - 1]!;
          expect(m7ArchiveEventSchema.safeParse(event).success).toBe(true);
          expect(event.budgetClass).toBeUndefined();
        }
        const issues = validate(candidate);
        expect(issues, `target=${targetTotal} k=${k1}/${k2}/${k3}: ${issues === null ? '' : issueText(issues)}`).toBeNull();
      },
    ), { seed: -1995528928, numRuns: 40 });
  });

  it('property: each base month accepts exactly 97 unclassified legacy events and rejects 98 with [I-20]', () => {
    fc.assert(fc.property(
      fc.constantFrom(...LEGACY_MONTHS),
      fc.array(fc.boolean(), { minLength: 1, maxLength: 16 }),
      (month, bits) => {
        const baseCount = BASE_UNCLASSIFIED_BY_MONTH.get(month) ?? 0;
        const accepted = buildLegacyCandidate({ [month]: 97 - baseCount }, variantsFrom(bits));
        expect(validate(accepted.candidate)).toBeNull();

        const rejected = buildLegacyCandidate({ [month]: 98 - baseCount }, variantsFrom(bits));
        const issues = validate(rejected.candidate);
        expect(issues, `month ${month} with 98 unclassified must be rejected`).not.toBeNull();
        const capIssue = (issues ?? []).find((issue) => issue.message.includes('unclassified legacy'));
        expect(capIssue, issueText(issues ?? [])).toBeDefined();
        expect(capIssue!.path.map(String)).toEqual(['events']);
        expect(capIssue!.message).toContain('[I-20]');
        expect(capIssue!.message).toContain(`Month ${month}`);
        expect(capIssue!.message).toContain('97');
      },
    ), { seed: 2015764879, numRuns: 40 });
  });

  it('property: two months each at or below 97 are accepted even when their combined unclassified total exceeds 97', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 96 }),
      fc.integer({ min: 0, max: 91 }),
      fc.array(fc.boolean(), { minLength: 1, maxLength: 16 }),
      (generatedMonth1, offset, bits) => {
        const minMonth3Generated = Math.max(1, 91 - generatedMonth1);
        const generatedMonth3 = minMonth3Generated + (offset % (93 - minMonth3Generated));
        const month1Total = 1 + generatedMonth1;
        const month3Total = 5 + generatedMonth3;
        expect(month1Total).toBeLessThanOrEqual(M7_MAX_UNCLASSIFIED_LEGACY_EVENTS);
        expect(month3Total).toBeLessThanOrEqual(M7_MAX_UNCLASSIFIED_LEGACY_EVENTS);
        const combined = month1Total + 1 + month3Total;
        expect(combined).toBeGreaterThan(M7_MAX_UNCLASSIFIED_LEGACY_EVENTS);
        const { candidate } = buildLegacyCandidate({ 1: generatedMonth1, 3: generatedMonth3 }, variantsFrom(bits));
        const issues = validate(candidate);
        expect(issues, `combined=${combined}: ${issues === null ? '' : issueText(issues)}`).toBeNull();
      },
    ), { seed: -313919339, numRuns: 40 });
  });

  it('property: the month-0 envelope counts unclassified legacy events on top of classified events', () => {
    const month0Base = createM8World({ seed: 'm8-legacy-month0', registry: M8_REGISTRY });
    expect(month0Base.clock.monthIndex).toBe(0);
    const baseEvents = month0Base.events as unknown as MutableEvent[];
    const baseInit = baseEvents.filter((event) => event.budgetClass === 'initialization').length;
    const basePublic = baseEvents.filter((event) => event.budgetClass === 'public_command').length;
    const initAdd = M8_MAX_INITIALIZATION_EVENTS - baseInit;
    const living = month0Base.characters.find((character) => character.status === 'living');
    if (living === undefined) throw new Error('month-0 base has no living character');
    const characterId = living.characterId as string;

    const buildMonthZero = (classifiedTotal: number, unclassified: number, variant: LegacyVariant): MutableCandidate => {
      const marker = baseEvents[baseEvents.length - 1]!;
      const prefix = baseEvents.slice(0, -1);
      const publicAdd = classifiedTotal - baseEvents.length - initAdd;
      expect(basePublic + publicAdd).toBeLessThanOrEqual(M8_PUBLIC_COMMAND_MONTH_ZERO_CAP);
      let sequence = prefix.length;
      const added: MutableEvent[] = [];
      for (let index = 0; index < initAdd; index += 1) {
        sequence += 1;
        added.push({
          eventFormatVersion: 3,
          id: formatSequenceId('evt', sequence),
          monthIndex: 0,
          sequence,
          participants: [{ kind: 'character', id: characterId }],
          causalRefs: [],
          visibility: 'objective',
          budgetClass: 'initialization',
          commandExecutionId: null,
          type: 'character_initialized',
          payload: { characterId, templateId: 'shinobi-m1:character-ren', clanId: null, officeMembershipOfficeIds: [] },
        } as MutableEvent);
      }
      for (let index = 0; index < publicAdd; index += 1) {
        sequence += 1;
        added.push({
          eventFormatVersion: 3,
          id: formatSequenceId('evt', sequence),
          monthIndex: 0,
          sequence,
          participants: [{ kind: 'character', id: characterId }],
          causalRefs: [],
          visibility: 'objective',
          budgetClass: 'public_command',
          commandExecutionId: `cmd_legacy_probe_${index}`,
          type: 'character_initialized',
          payload: { characterId, templateId: 'shinobi-m1:character-ren', clanId: null, officeMembershipOfficeIds: [] },
        } as MutableEvent);
      }
      const legacy: MutableEvent[] = [];
      for (let index = 0; index < unclassified; index += 1) {
        sequence += 1;
        legacy.push(legacyMonthAdvancedEvent(sequence, 0, variant) as MutableEvent);
      }
      sequence += 1;
      const newMarker: MutableEvent = { ...marker, sequence, id: formatSequenceId('evt', sequence) };
      const events = [...prefix, ...added, ...legacy, newMarker];
      return {
        ...(structuredClone(month0Base) as unknown as Record<string, unknown>),
        events,
        eventSequence: sequence,
        worldUpgradedSequence: sequence,
        diagnostics: { ...month0Base.diagnostics, eventsDropped: 0 },
        currentMonthEventCount: events.length,
      } as MutableCandidate;
    };

    fc.assert(fc.property(
      fc.constantFrom(850, 851),
      fc.integer({ min: 0, max: M7_MAX_UNCLASSIFIED_LEGACY_EVENTS }),
      fc.constantFrom<LegacyVariant>('unversioned', 'format1'),
      (classifiedTotal, unclassified, variant) => {
        const candidate = buildMonthZero(classifiedTotal, unclassified, variant);
        const total = classifiedTotal + unclassified;
        const issues = validate(candidate);
        if (total <= M8_MONTH_ZERO_ENVELOPE) {
          expect(issues, `classified=${classifiedTotal} unclassified=${unclassified}: ${issues === null ? '' : issueText(issues)}`).toBeNull();
        } else {
          expect(issues, `classified=${classifiedTotal} unclassified=${unclassified} must be rejected`).not.toBeNull();
          const messages = issueMessages(issues ?? []);
          expect(messages.some((message) =>
            message.includes(`[I-20] Month 0 exceeds its M8 event envelope ${M8_MONTH_ZERO_ENVELOPE}`))).toBe(true);
        }
      },
    ), { seed: -1372139832, numRuns: 40 });
  }, 120_000);

  it('property: tampering currentMonthEventCount on a valid legacy candidate is rejected with [I-20]', () => {
    fc.assert(fc.property(
      fc.constantFrom(...LEGACY_MONTHS),
      fc.integer({ min: 1, max: 4 }),
      fc.integer({ min: -10, max: 10 }).filter((delta) => delta !== 0),
      (month, generated, delta) => {
        const { candidate } = buildLegacyCandidate({ [month]: generated }, LEGACY_VARIANTS);
        const tampered = structuredClone(candidate);
        tampered.currentMonthEventCount += delta;
        expect(tampered.currentMonthEventCount).not.toBe(candidate.currentMonthEventCount);
        expect(tampered.currentMonthEventCount).toBeGreaterThanOrEqual(0);
        const issues = validate(tampered);
        expect(issues).not.toBeNull();
        expect(issueMessages(issues ?? []).some((message) => message.includes('[I-20]'))).toBe(true);
      },
    ), { numRuns: 40 });
  });

  it('property: a v8 event missing budgetClass is rejected with [I-20] Unknown M8 budget class: undefined', () => {
    fc.assert(fc.property(
      fc.integer({ min: 0, max: 8 }),
      fc.array(fc.boolean(), { minLength: 1, maxLength: 16 }),
      (generated, bits) => {
        const { candidate } = buildLegacyCandidate({ 1: generated }, variantsFrom(bits));
        const tampered = structuredClone(candidate);
        const marker = tampered.events[tampered.events.length - 1]!;
        expect(marker.eventFormatVersion).toBe(M8_EVENT_FORMAT_VERSION);
        delete marker.budgetClass;
        const issues = validate(tampered);
        expect(issues).not.toBeNull();
        const messages = issueMessages(issues ?? []);
        expect(messages.some((message) =>
          message.includes('[I-20] Unknown M8 budget class: undefined'))).toBe(true);
      },
    ), { seed: 397186913, numRuns: 40 });
  });

  it('property: a v8 event with an unknown budget class is rejected with [I-20]', () => {
    const invalidClasses = ['m8_monthly', 'constructor', 'toString', 'Migration', ''];
    fc.assert(fc.property(
      fc.constantFrom(...invalidClasses),
      fc.integer({ min: 0, max: 4 }),
      (badClass, generated) => {
        expect((M8_EVENT_BUDGET_CLASSES as readonly string[]).includes(badClass)).toBe(false);
        const { candidate } = buildLegacyCandidate({ 1: generated }, LEGACY_VARIANTS);
        const tampered = structuredClone(candidate);
        tampered.events[tampered.events.length - 1]!.budgetClass = badClass;
        const issues = validate(tampered);
        expect(issues).not.toBeNull();
        const messages = issueMessages(issues ?? []);
        expect(messages.some((message) => message.includes(`[I-20] Unknown M8 budget class: ${badClass}`))).toBe(true);
      },
    ), { seed: -75210312, numRuns: 40 });
  });

  it('property: legacy events with an explicit null or unknown budgetClass are rejected at the base archive schema layer', () => {
    const invalidClasses: unknown[] = [null, 'm8_monthly', 'constructor', 'toString', ''];
    fc.assert(fc.property(
      fc.constantFrom(...invalidClasses),
      fc.constantFrom<LegacyVariant>('unversioned', 'format1'),
      fc.integer({ min: 1, max: 4 }),
      (badClass, variant, generated) => {
        const { candidate, generatedSequences } = buildLegacyCandidate({ 1: generated }, [variant]);
        const sequence = generatedSequences[0]!;
        const tampered = structuredClone(candidate);
        const event = tampered.events[sequence - 1]!;
        expect(event.budgetClass).toBeUndefined();
        event.budgetClass = badClass;
        // Frozen archive event union (strict legacy schemas) rejects this event,
        // so the failure happens at the base m8ArchiveEventSchema layer.
        expect(m8ArchiveEventSchema.safeParse(event).success).toBe(false);
        const issues = validate(tampered);
        expect(issues, `explicit class ${String(badClass)} must be rejected`).not.toBeNull();
      },
    ), { numRuns: 40 });
  });

  it('property: an unclassified legacy event after the v8 marker is still rejected by I-18', () => {
    fc.assert(fc.property(
      fc.integer({ min: 1, max: 4 }),
      fc.constantFrom<LegacyVariant>('unversioned', 'format1'),
      (count, variant) => {
        const { candidate } = buildLegacyCandidate({ 1: 1 }, [variant]);
        const tampered = structuredClone(candidate);
        const markerSequence = tampered.worldUpgradedSequence;
        let sequence = tampered.eventSequence;
        for (let index = 0; index < count; index += 1) {
          sequence += 1;
          tampered.events.push(
            legacyMonthAdvancedEvent(sequence, LEGACY_CURRENT_MONTH, variant) as MutableEvent,
          );
        }
        tampered.eventSequence = sequence;
        tampered.diagnostics = { ...tampered.diagnostics, eventsDropped: 0 };
        tampered.currentMonthEventCount = tampered.events.filter((event) =>
          event.monthIndex === LEGACY_CURRENT_MONTH).length;
        expect(sequence).toBeGreaterThan(markerSequence);
        const issues = validate(tampered);
        expect(issues).not.toBeNull();
        const messages = issueMessages(issues ?? []);
        expect(messages.some((message) => message.includes('[I-18]'))).toBe(true);
      },
    ), { numRuns: 40 });
  });
});
