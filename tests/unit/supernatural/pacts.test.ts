import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { compareStableIds, deriveStableId, formatSequenceId } from '../../../src/simulation/core/ids';
import { RngStreams } from '../../../src/simulation/core/rng';
import { m7CommandSchema, M7_ONLY_REJECTION_CODES } from '../../../src/simulation/core/m7Commands';
import {
  M7_CREATURE_SPECIES_IDS,
  M7_PACT_RULE_IDS,
  M7_REALM_BLUEPRINT_IDS,
  M7_RUIN_BLUEPRINT_IDS,
  m7Content,
} from '../../../src/simulation/core/m7Content';
import {
  M7_CREATURE_MEMORY_CAP,
  M7_MAX_ACTIVE_PACTS,
  M7_MAX_ACTIVE_PACTS_PER_PATRON_REALM,
  M7_MAX_ACTIVE_PACTS_PER_PATRON_RUIN,
  M7_MAX_PACTS_PER_CHARACTER,
  M7_MAX_PACTS_PER_CREATURE,
  M7_PACT_BREACH_LIMIT,
  M7_PACT_GRANT_BP,
  M7_PACT_MAX_TERM_MONTHS,
  M7_PACT_MONTHLY_CAP,
  m7ArchiveEventSchema,
  m7CreatureId,
  m7MemoryId,
  m7RealmId,
  m7RuinId,
} from '../../../src/simulation/core/m7Types';
import { M7_RNG_STREAMS } from '../../../src/simulation/supernatural/streams';
import {
  M7_CREATURE_MEMORY_KINDS,
  M7_CREATURE_OBLIGATION_KINDS,
  M7_PACT_KINDS,
  M7_REALM_STATUSES,
  M7_RUIN_STATUSES,
  type M7CreatureGoalKind,
  type M7SupernaturalCreatureGoalView,
  type M7SupernaturalCreatureMemoryView,
  type M7SupernaturalCreatureObligationView,
  type M7SupernaturalCreatureView,
  type M7SupernaturalPactView,
  type M7SupernaturalRealmView,
  type M7SupernaturalRuinView,
  type M7TitheResourceId,
} from '../../../src/simulation/supernatural/types';
import {
  effectivePactGrantBP,
  breakPact,
  listNpcPactCandidates,
  offerPact,
  resolvePactMonth,
  type PactAuthority,
  type PactBreakInput,
  type PactCharacterProjection,
  type PactContentProjection,
  type PactCreatureUpdate,
  type PactEntityRef,
  type PactEventDraft,
  type PactLimits,
  type PactMonthInput,
  type PactOfferInput,
  type PactRejectionCode,
  type PactResult,
  type PactRng,
  type PactStateProjection,
} from '../../../src/simulation/supernatural/pacts';

// ---------------------------------------------------------------------------
// Frozen fixtures (m7 design §3.5, §4.1, §5.1-§5.3)
// ---------------------------------------------------------------------------

const CONTENT = m7Content();

const LIMITS: PactLimits = {
  maxActivePacts: M7_MAX_ACTIVE_PACTS,
  maxPactsPerCharacter: M7_MAX_PACTS_PER_CHARACTER,
  maxPactsPerCreaturePatron: M7_MAX_PACTS_PER_CREATURE,
  maxPactsPerRuinPatron: M7_MAX_ACTIVE_PACTS_PER_PATRON_RUIN,
  maxPactsPerRealmPatron: M7_MAX_ACTIVE_PACTS_PER_PATRON_REALM,
  breachLimit: M7_PACT_BREACH_LIMIT,
  creatureMemoryCap: M7_CREATURE_MEMORY_CAP,
  maxPactMonthlyEvents: M7_PACT_MONTHLY_CAP,
};

const PACT_CONTENT: PactContentProjection = {
  pactRule: (kind) => CONTENT.pactRule(kind),
};

/** Province ids come from the frozen M1/M3 map catalog (via M7 content pack binding). */
const PROVINCES = ['P1', 'P2', 'P3', 'P4', 'P5', 'P6', 'P7', 'P8'] as const;
const P = (index: number): string => PROVINCES[index % PROVINCES.length]!;

const CHAR = (index: number): string => formatSequenceId('char', index);
const S1 = 'shinobi-m3:settlement-s1';
const S2 = 'shinobi-m3:settlement-s2';
const S3 = 'shinobi-m3:settlement-s3';
const SETTLEMENT_IDS = [S1, S2, S3] as const;

const CREATURE_IDS = M7_CREATURE_SPECIES_IDS.map(m7CreatureId);
const RUIN_IDS = M7_RUIN_BLUEPRINT_IDS.map(m7RuinId);
const REALM_IDS = M7_REALM_BLUEPRINT_IDS.map(m7RealmId);
const REALM_LOCATIONS = M7_REALM_BLUEPRINT_IDS.map((id) => CONTENT.realmBlueprint(id).realmLocationId);

const RUIN_IDS_BY_KIND = {
  cairn: RUIN_IDS[0]!,
  tide: RUIN_IDS[1]!,
  ash: RUIN_IDS[2]!,
  bell: RUIN_IDS[3]!,
} as const;

// Independent literal oracle from M7_DESIGN §3.5 (not read back from the module under test).
const PACT_ORACLE = {
  beast_bond: { patronKind: 'creature', titheResourceId: 'food', titheAmount: 2, termMonths: 24 },
  spirit_covenant: { patronKind: 'ruin', titheResourceId: 'materials', titheAmount: 2, termMonths: 12 },
  guardian_ward: { patronKind: 'creature', titheResourceId: 'food', titheAmount: 1, termMonths: 12 },
  forbidden_bargain: { patronKind: 'realm', titheResourceId: 'materials', titheAmount: 3, termMonths: 6 },
} as const;

// ---------------------------------------------------------------------------
// Fixture builders
// ---------------------------------------------------------------------------

function character(
  characterId: string,
  provinceId: string | null,
  overrides: Partial<PactCharacterProjection> = {},
): PactCharacterProjection {
  return {
    characterId,
    status: 'living',
    provinceId,
    realmBound: false,
    imprisoned: false,
    ...overrides,
  };
}

function authority(entries: readonly (readonly [string, string])[]): PactAuthority {
  const allowed = new Set(entries.map(([characterId, settlementId]) => `${characterId}|${settlementId}`));
  return { canSpend: (characterId, settlementId) => allowed.has(`${characterId}|${settlementId}`) };
}

const NO_AUTHORITY: PactAuthority = { canSpend: () => false };

function memoryEntry(
  creatureId: string,
  monthIndex: number,
  index: number,
  overrides: Partial<M7SupernaturalCreatureMemoryView> = {},
): M7SupernaturalCreatureMemoryView {
  return {
    memoryId: m7MemoryId(creatureId, monthIndex, index),
    monthIndex,
    kind: 'sighted',
    characterId: null,
    settlementId: null,
    ...overrides,
  };
}

function seekPactGoal(creatureId: string, monthIndex = 0): M7SupernaturalCreatureGoalView {
  return {
    goalId: deriveStableId('goal', `${creatureId}|${monthIndex}|seek_pact`),
    kind: 'seek_pact',
    targetRef: null,
    startedMonthIndex: monthIndex,
    expiresMonthIndex: null,
  };
}

function goalOfKind(creatureId: string, kind: M7CreatureGoalKind, monthIndex = 0): M7SupernaturalCreatureGoalView {
  return {
    goalId: deriveStableId('goal', `${creatureId}|${monthIndex}|${kind}`),
    kind,
    targetRef: null,
    startedMonthIndex: monthIndex,
    expiresMonthIndex: null,
  };
}

function creature(
  index: number,
  provinceId: string,
  overrides: Partial<M7SupernaturalCreatureView> = {},
): M7SupernaturalCreatureView {
  return {
    creatureId: CREATURE_IDS[index]!,
    speciesId: M7_CREATURE_SPECIES_IDS[index]!,
    provinceId,
    status: 'active',
    goals: [seekPactGoal(CREATURE_IDS[index]!)],
    memory: [],
    obligations: [],
    cooldownUntilMonthIndex: null,
    ...overrides,
  };
}

function ruin(
  index: number,
  provinceId: string,
  overrides: Partial<M7SupernaturalRuinView> = {},
): M7SupernaturalRuinView {
  return {
    ruinId: RUIN_IDS[index]!,
    blueprintId: M7_RUIN_BLUEPRINT_IDS[index]!,
    provinceId,
    status: 'open',
    wardBroken: true,
    explorationCount: 0,
    erosionMonths: 0,
    heldArtifactId: null,
    remainingRelicBlueprintId: null,
    ...overrides,
  };
}

function realm(
  index: number,
  gateRuinId: string,
  overrides: Partial<M7SupernaturalRealmView> = {},
): M7SupernaturalRealmView {
  return {
    realmId: REALM_IDS[index]!,
    blueprintId: M7_REALM_BLUEPRINT_IDS[index]!,
    gateRuinId,
    realmLocationId: REALM_LOCATIONS[index]!,
    status: 'open',
    visitorCharacterId: null,
    enteredMonthIndex: null,
    monthsInside: 0,
    trapMonths: 0,
    trialPasses: 0,
    fails: 0,
    hiddenRelicBlueprintId: null,
    ...overrides,
  };
}

function pact(overrides: Partial<M7SupernaturalPactView> = {}): M7SupernaturalPactView {
  const kind = overrides.kind ?? 'beast_bond';
  const rule = CONTENT.pactRule(kind);
  const patronId = rule.patronKind === 'creature'
    ? CREATURE_IDS[0]!
    : rule.patronKind === 'ruin'
      ? RUIN_IDS[0]!
      : REALM_IDS[0]!;
  return {
    pactId: formatSequenceId('pact', 1),
    kind,
    patronRef: { kind: rule.patronKind, id: patronId },
    partnerCharacterId: CHAR(1),
    settlementId: S1,
    titheResourceId: rule.titheResourceId,
    titheAmount: rule.titheAmount,
    startedMonthIndex: 0,
    termMonths: rule.termMonths,
    breachCount: 0,
    trigger: 'player',
    ...overrides,
  };
}

function baseState(overrides: Partial<PactStateProjection> = {}): PactStateProjection {
  return {
    monthIndex: 5,
    characters: [character(CHAR(1), P(0))],
    ruins: [ruin(0, P(0))],
    creatures: [creature(0, P(0))],
    pacts: [],
    realms: [realm(0, RUIN_IDS[0]!)],
    nextPactSerial: 1,
    settlementIds: [...SETTLEMENT_IDS],
    accounts: [
      { settlementId: S1, resourceId: 'food', balance: 100 },
      { settlementId: S1, resourceId: 'materials', balance: 100 },
      { settlementId: S2, resourceId: 'food', balance: 100 },
      { settlementId: S2, resourceId: 'materials', balance: 100 },
    ],
    ...overrides,
  };
}

function offerInput(overrides: Partial<PactOfferInput> = {}): PactOfferInput {
  return {
    state: baseState(),
    content: PACT_CONTENT,
    limits: LIMITS,
    authority: authority([[CHAR(1), S1]]),
    actingCharacterId: CHAR(1),
    kind: 'beast_bond',
    patronRef: { kind: 'creature', id: CREATURE_IDS[0]! },
    settlementId: S1,
    ...overrides,
  };
}

function breakInput(overrides: Partial<PactBreakInput> = {}): PactBreakInput {
  return {
    state: baseState({ pacts: [pact()] }),
    limits: LIMITS,
    actingCharacterId: CHAR(1),
    pactId: formatSequenceId('pact', 1),
    ...overrides,
  };
}

/** A deterministic, recording `PactRng` so tests can assert stream single-source and draw counts. */
class RecordingRng implements PactRng {
  readonly calls: { readonly streamName: string; readonly maxExclusive: number }[] = [];

  constructor(private readonly nextValue: (maxExclusive: number) => number = () => 0) {}

  nextInt(streamName: string, maxExclusive: number): number {
    this.calls.push({ streamName, maxExclusive });
    return this.nextValue(maxExclusive);
  }
}

function monthlyInput(overrides: Partial<PactMonthInput> = {}): PactMonthInput {
  return {
    state: baseState(),
    content: PACT_CONTENT,
    limits: LIMITS,
    authority: NO_AUTHORITY,
    rng: new RecordingRng(),
    ...overrides,
  };
}

const VALID_COMMAND_ID = 'cmd_000001';

/** Wraps a draft in the v7 envelope and validates it against the frozen C1 event schema. */
function expectDraftValid(draft: PactEventDraft, monthIndex: number, index: number): void {
  const event = {
    eventFormatVersion: 7,
    id: formatSequenceId('evt', index + 1),
    monthIndex,
    sequence: index + 1,
    participants: draft.participants,
    causalRefs: [],
    visibility: 'objective',
    budgetClass: draft.budgetClass,
    commandExecutionId: VALID_COMMAND_ID,
    type: draft.type,
    payload: draft.payload,
  };
  const parsed = m7ArchiveEventSchema.safeParse(event);
  expect(parsed.success, `${draft.type}: ${parsed.success ? '' : parsed.error.message}`).toBe(true);
}

function expectAllDraftsValid(result: PactResult, monthIndex: number): void {
  result.events.forEach((draft, index) => expectDraftValid(draft, monthIndex, index));
}

function canonicalRefs(refs: readonly PactEntityRef[]): PactEntityRef[] {
  const byKey = new Map<string, PactEntityRef>();
  for (const ref of refs) byKey.set(`${ref.kind}|${ref.id}`, ref);
  return [...byKey.values()].sort((left, right) =>
    compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
}

function updateFor(result: PactResult, creatureId: string): PactCreatureUpdate | undefined {
  return result.patch.creatureUpdates.find((update) => update.creatureId === creatureId);
}

function expectRejection(
  outcome: { readonly ok: boolean; readonly code?: PactRejectionCode },
  code: PactRejectionCode,
): void {
  expect(outcome.ok).toBe(false);
  expect(outcome.code).toBe(code);
}

function pactSerial(pactId: string): number | null {
  if (!pactId.startsWith('pact_')) return null;
  const value = Number.parseInt(pactId.slice('pact_'.length), 36);
  return Number.isFinite(value) ? value : null;
}

/** Structural invariants every returned active-pact set must satisfy (design §4.2 I-06/I-02). */
function assertActivePactCollection(
  pacts: readonly M7SupernaturalPactView[],
  nextPactSerial: number,
  state: PactStateProjection,
): void {
  expect(pacts.length).toBeLessThanOrEqual(LIMITS.maxActivePacts);
  const ids = pacts.map((entry) => entry.pactId);
  expect(ids).toEqual([...ids].sort(compareStableIds));
  expect(new Set(ids).size).toBe(ids.length);
  const perCharacter = new Map<string, number>();
  const perPatron = new Map<string, number>();
  const characterById = new Map(state.characters.map((entry) => [entry.characterId, entry]));
  const creatureById = new Map(state.creatures.map((entry) => [entry.creatureId, entry]));
  const ruinById = new Map(state.ruins.map((entry) => [entry.ruinId, entry]));
  const realmById = new Map(state.realms.map((entry) => [entry.realmId, entry]));
  for (const entry of pacts) {
    const rule = PACT_ORACLE[entry.kind];
    expect(entry.patronRef.kind).toBe(rule.patronKind);
    expect(entry.titheResourceId).toBe(rule.titheResourceId);
    expect(entry.titheResourceId === 'food' || entry.titheResourceId === 'materials').toBe(true);
    expect(entry.titheAmount).toBeGreaterThanOrEqual(1);
    expect(entry.titheAmount).toBeLessThanOrEqual(4);
    expect(entry.termMonths).toBeGreaterThanOrEqual(1);
    expect(entry.termMonths).toBeLessThanOrEqual(M7_PACT_MAX_TERM_MONTHS);
    expect(entry.breachCount).toBeGreaterThanOrEqual(0);
    expect(entry.breachCount).toBeLessThanOrEqual(LIMITS.breachLimit);
    expect(entry.startedMonthIndex).toBeLessThanOrEqual(state.monthIndex);
    const serial = pactSerial(entry.pactId);
    expect(serial).not.toBeNull();
    expect(serial!).toBeLessThan(nextPactSerial);
    perCharacter.set(entry.partnerCharacterId, (perCharacter.get(entry.partnerCharacterId) ?? 0) + 1);
    const patronKey = `${entry.patronRef.kind}:${entry.patronRef.id}`;
    perPatron.set(patronKey, (perPatron.get(patronKey) ?? 0) + 1);
    if (entry.patronRef.kind === 'creature') {
      expect(creatureById.get(entry.patronRef.id)?.status).toBe('active');
    } else if (entry.patronRef.kind === 'ruin') {
      expect(ruinById.get(entry.patronRef.id)?.wardBroken).toBe(true);
    } else {
      expect(realmById.get(entry.patronRef.id)?.status).toBe('open');
    }
    const partner = characterById.get(entry.partnerCharacterId);
    expect(partner?.status).toBe('living');
    expect(partner?.realmBound).toBe(false);
  }
  for (const count of perCharacter.values()) {
    expect(count).toBeLessThanOrEqual(LIMITS.maxPactsPerCharacter);
  }
  for (const [key, count] of perPatron.entries()) {
    const patronKind = key.slice(0, key.indexOf(':'));
    const cap = patronKind === 'creature'
      ? LIMITS.maxPactsPerCreaturePatron
      : patronKind === 'ruin'
        ? LIMITS.maxPactsPerRuinPatron
        : LIMITS.maxPactsPerRealmPatron;
    expect(count).toBeLessThanOrEqual(cap);
  }
}

function assertCreatureMemorySorted(update: PactCreatureUpdate | undefined): void {
  if (update === undefined) return;
  expect(update.memory.length).toBeLessThanOrEqual(LIMITS.creatureMemoryCap);
  for (let index = 1; index < update.memory.length; index += 1) {
    const previous = update.memory[index - 1]!;
    const current = update.memory[index]!;
    const order = previous.monthIndex !== current.monthIndex
      ? previous.monthIndex - current.monthIndex
      : compareStableIds(previous.memoryId, current.memoryId);
    expect(order).toBeLessThan(0);
  }
}

// ---------------------------------------------------------------------------
// I-06 legal M7-3 pact_monthly generator
// ---------------------------------------------------------------------------

type PatronSlot = { readonly patronKind: 'creature' | 'ruin' | 'realm'; readonly patronId: string };

/**
 * Legal I-06 patron slots: every patron appears at most twice (the per-patron
 * cap is 2 for creatures, ruins and realms), so sampling distinct slots can
 * never put three pacts on one patron. Creature slots pick between `beast_bond`
 * and `guardian_ward`; ruin slots are `spirit_covenant`; realm slots are
 * `forbidden_bargain`.
 */
const PATRON_SLOTS: readonly PatronSlot[] = [
  { patronKind: 'creature', patronId: CREATURE_IDS[0]! },
  { patronKind: 'creature', patronId: CREATURE_IDS[0]! },
  { patronKind: 'creature', patronId: CREATURE_IDS[1]! },
  { patronKind: 'creature', patronId: CREATURE_IDS[1]! },
  { patronKind: 'ruin', patronId: RUIN_IDS[0]! },
  { patronKind: 'ruin', patronId: RUIN_IDS[0]! },
  { patronKind: 'ruin', patronId: RUIN_IDS[1]! },
  { patronKind: 'ruin', patronId: RUIN_IDS[1]! },
  { patronKind: 'realm', patronId: REALM_IDS[0]! },
  { patronKind: 'realm', patronId: REALM_IDS[0]! },
  { patronKind: 'realm', patronId: REALM_IDS[1]! },
  { patronKind: 'realm', patronId: REALM_IDS[1]! },
];

interface GeneratedPactSpec {
  readonly partnerAlive: boolean;
  readonly breachCount: number;
  readonly expired: boolean;
  readonly creatureKind: 'beast_bond' | 'guardian_ward';
}

interface LegalPactMonthRaw {
  readonly slots: readonly PatronSlot[];
  readonly perPact: readonly GeneratedPactSpec[];
  readonly s1Food: number;
  readonly s1Materials: number;
  readonly s2Food: number;
  readonly s2Materials: number;
  readonly npcAuthorityGranted: boolean;
  readonly npcAuthoritySlot: number;
}

const legalPactMonthArb: fc.Arbitrary<LegalPactMonthRaw> = fc.record({
  slots: fc.shuffledSubarray([...PATRON_SLOTS], { minLength: 1, maxLength: M7_MAX_ACTIVE_PACTS }),
  perPact: fc.array(
    fc.record({
      partnerAlive: fc.boolean(),
      breachCount: fc.integer({ min: 0, max: M7_PACT_BREACH_LIMIT - 1 }),
      expired: fc.boolean(),
      creatureKind: fc.constantFrom('beast_bond' as const, 'guardian_ward' as const),
    }),
    { minLength: M7_MAX_ACTIVE_PACTS, maxLength: M7_MAX_ACTIVE_PACTS },
  ),
  s1Food: fc.integer({ min: 0, max: 24 }),
  s1Materials: fc.integer({ min: 0, max: 24 }),
  s2Food: fc.integer({ min: 0, max: 24 }),
  s2Materials: fc.integer({ min: 0, max: 24 }),
  npcAuthorityGranted: fc.boolean(),
  npcAuthoritySlot: fc.integer({ min: 0, max: 11 }),
});

/**
 * Worst-pressure family: a full 8-pact roster (legal slots), one partner dead
 * this month (clean-up frees one slot), breachCount at limit-1, zero balances
 * on every tithe account, an NPC candidate with spend authority. This is the
 * class where clean-up + NPC formation + shortfalls used to exceed 24 drafts.
 */
const pressurePactMonthArb: fc.Arbitrary<LegalPactMonthRaw> = fc.record({
  slots: fc.shuffledSubarray([...PATRON_SLOTS], {
    minLength: M7_MAX_ACTIVE_PACTS,
    maxLength: M7_MAX_ACTIVE_PACTS,
  }),
  deadIndex: fc.integer({ min: 0, max: M7_MAX_ACTIVE_PACTS - 1 }),
  expired: fc.boolean(),
  creatureKind: fc.constantFrom('beast_bond' as const, 'guardian_ward' as const),
  npcAuthoritySlot: fc.integer({ min: 0, max: 11 }),
}).map((raw): LegalPactMonthRaw => ({
  slots: raw.slots,
  perPact: Array.from({ length: M7_MAX_ACTIVE_PACTS }, (_, index) => ({
    partnerAlive: index !== raw.deadIndex,
    breachCount: M7_PACT_BREACH_LIMIT - 1,
    expired: raw.expired,
    creatureKind: raw.creatureKind,
  })),
  s1Food: 0,
  s1Materials: 0,
  s2Food: 0,
  s2Materials: 0,
  npcAuthorityGranted: true,
  npcAuthoritySlot: raw.npcAuthoritySlot,
}));

const capPactMonthArb: fc.Arbitrary<LegalPactMonthRaw> = fc.oneof(
  { weight: 3, arbitrary: legalPactMonthArb },
  { weight: 1, arbitrary: pressurePactMonthArb },
);

function isPressurePactMonthCase(raw: LegalPactMonthRaw): boolean {
  const used = raw.perPact.slice(0, raw.slots.length);
  return raw.slots.length === M7_MAX_ACTIVE_PACTS
    && used.filter((entry) => !entry.partnerAlive).length === 1
    && used.every((entry) => entry.breachCount === LIMITS.breachLimit - 1)
    && [raw.s1Food, raw.s1Materials, raw.s2Food, raw.s2Materials].every((balance) => balance === 0)
    && raw.npcAuthorityGranted;
}

function buildLegalPactMonth(raw: LegalPactMonthRaw): { state: PactStateProjection; auth: PactAuthority } {
  const pactCount = raw.slots.length;
  const characters = Array.from({ length: 12 }, (_, index) => {
    const spec = raw.perPact[index];
    const alive = index >= pactCount || spec === undefined || spec.partnerAlive;
    return character(CHAR(index + 1), P(0), alive ? {} : { status: 'deceased' });
  });
  const pacts: M7SupernaturalPactView[] = raw.slots.map((slot, index) => {
    const spec = raw.perPact[index]!;
    const kind = slot.patronKind === 'creature'
      ? spec.creatureKind
      : slot.patronKind === 'ruin'
        ? 'spirit_covenant'
        : 'forbidden_bargain';
    const rule = PACT_ORACLE[kind];
    return {
      pactId: formatSequenceId('pact', index + 1),
      kind,
      patronRef: { kind: rule.patronKind, id: slot.patronId },
      partnerCharacterId: CHAR(index + 1),
      settlementId: index % 2 === 0 ? S1 : S2,
      titheResourceId: rule.titheResourceId,
      titheAmount: rule.titheAmount,
      startedMonthIndex: 0,
      termMonths: spec.expired ? 1 : M7_PACT_MAX_TERM_MONTHS,
      breachCount: spec.breachCount,
      trigger: 'player',
    };
  });
  const state: PactStateProjection = {
    monthIndex: 5,
    characters,
    creatures: [0, 1].map((index) => creature(index, P(0))),
    ruins: [0, 1].map((index) => ruin(index, P(0), { wardBroken: true })),
    realms: [0, 1].map((index) => realm(index, RUIN_IDS[index]!, { status: 'open' })),
    pacts,
    nextPactSerial: pactCount + 1,
    settlementIds: [S1, S2],
    accounts: [
      { settlementId: S1, resourceId: 'food', balance: raw.s1Food },
      { settlementId: S1, resourceId: 'materials', balance: raw.s1Materials },
      { settlementId: S2, resourceId: 'food', balance: raw.s2Food },
      { settlementId: S2, resourceId: 'materials', balance: raw.s2Materials },
    ],
  };
  const pactlessCount = 12 - pactCount;
  const npcCharacterId = CHAR(pactCount + (raw.npcAuthoritySlot % pactlessCount) + 1);
  const auth = raw.npcAuthorityGranted ? authority([[npcCharacterId, S1]]) : NO_AUTHORITY;
  return { state, auth };
}

/** Asserts the generated month state only contains I-06 legal pact inputs. */
function assertLegalPactMonthInput(state: PactStateProjection): void {
  expect(state.pacts.length).toBeLessThanOrEqual(LIMITS.maxActivePacts);
  const perCharacter = new Map<string, number>();
  const perPatron = new Map<string, number>();
  const characterIds = new Set(state.characters.map((entry) => entry.characterId));
  for (const entry of state.pacts) {
    const rule = PACT_ORACLE[entry.kind];
    expect(entry.patronRef.kind).toBe(rule.patronKind);
    expect(entry.titheResourceId).toBe(rule.titheResourceId);
    expect(entry.breachCount).toBeGreaterThanOrEqual(0);
    expect(entry.breachCount).toBeLessThan(LIMITS.breachLimit);
    expect(entry.startedMonthIndex).toBeLessThanOrEqual(state.monthIndex);
    expect(entry.termMonths).toBeGreaterThanOrEqual(1);
    expect(entry.termMonths).toBeLessThanOrEqual(M7_PACT_MAX_TERM_MONTHS);
    expect(characterIds.has(entry.partnerCharacterId)).toBe(true);
    perCharacter.set(entry.partnerCharacterId, (perCharacter.get(entry.partnerCharacterId) ?? 0) + 1);
    const patronKey = `${entry.patronRef.kind}:${entry.patronRef.id}`;
    perPatron.set(patronKey, (perPatron.get(patronKey) ?? 0) + 1);
  }
  for (const count of perCharacter.values()) {
    expect(count).toBeLessThanOrEqual(LIMITS.maxPactsPerCharacter);
  }
  for (const [key, count] of perPatron.entries()) {
    const patronKind = key.slice(0, key.indexOf(':'));
    const cap = patronKind === 'creature'
      ? LIMITS.maxPactsPerCreaturePatron
      : patronKind === 'ruin'
        ? LIMITS.maxPactsPerRuinPatron
        : LIMITS.maxPactsPerRealmPatron;
    expect(count).toBeLessThanOrEqual(cap);
  }
  const settlementIds = new Set(state.settlementIds);
  for (const account of state.accounts) {
    expect(settlementIds.has(account.settlementId)).toBe(true);
    expect(account.balance).toBeGreaterThanOrEqual(0);
  }
  for (const entry of state.characters) {
    expect(entry.status === 'living' || entry.status === 'deceased').toBe(true);
  }
}

/** Shared property check: legal input -> bounded, valid, one outcome event per pact. */
function checkLegalPactMonthCase(raw: LegalPactMonthRaw): PactResult {
  const { state, auth } = buildLegalPactMonth(raw);
  assertLegalPactMonthInput(state);
  const rng = new RecordingRng();
  const result = resolvePactMonth(monthlyInput({ state, authority: auth, rng }));
  expect(result.events.length).toBeLessThanOrEqual(M7_PACT_MONTHLY_CAP);
  expect(result.events.every((event) => event.budgetClass === 'pact_monthly')).toBe(true);
  const formed = result.events.filter((event) => event.type === 'pact_formed');
  expect(formed.length).toBeLessThanOrEqual(1);
  for (const type of ['pact_tithe_shortfall', 'pact_breached', 'pact_ended'] as const) {
    const ids = result.events.filter((event) => event.type === type)
      .map((event) => (event.payload as { readonly pactId: string }).pactId);
    expect(new Set(ids).size).toBe(ids.length);
  }
  // every removed original pact has exactly one pact_ended; formed pacts are only from NPC step
  const removed = state.pacts.filter((entry) => !result.patch.pacts.some((after) => after.pactId === entry.pactId));
  const endedOriginal = result.events.filter((event) =>
    event.type === 'pact_ended' && state.pacts.some((entry) => entry.pactId === event.payload.pactId));
  expect(endedOriginal).toHaveLength(removed.length);
  expect(result.patch.pacts.length).toBeLessThanOrEqual(M7_MAX_ACTIVE_PACTS);
  assertActivePactCollection(result.patch.pacts, result.patch.nextPactSerial, state);
  expectAllDraftsValid(result, state.monthIndex);
  return result;
}

// ---------------------------------------------------------------------------
// offer_pact
// ---------------------------------------------------------------------------

describe('M7-C6 pact offer_pact pure rules', () => {
  it('forms a beast_bond from content rule values with pact_formed and patron pacted memory', () => {
    const state = baseState();
    const outcome = offerPact(offerInput({ state }));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const { patch, economyOperations, events } = outcome.result;
    expect(economyOperations).toEqual([]);
    expect(patch.nextPactSerial).toBe(2);
    expect(patch.pacts).toHaveLength(1);
    const formed = patch.pacts[0]!;
    expect(formed).toEqual({
      pactId: formatSequenceId('pact', 1),
      kind: 'beast_bond',
      patronRef: { kind: 'creature', id: CREATURE_IDS[0]! },
      partnerCharacterId: CHAR(1),
      settlementId: S1,
      titheResourceId: 'food',
      titheAmount: 2,
      startedMonthIndex: state.monthIndex,
      termMonths: 24,
      breachCount: 0,
      trigger: 'player',
    });
    expect(events).toHaveLength(1);
    const draft = events[0]!;
    expect(draft.type).toBe('pact_formed');
    expect(draft.budgetClass).toBe('public_command');
    if (draft.type === 'pact_formed') {
      expect(draft.payload).toEqual({
        pactId: formatSequenceId('pact', 1),
        kind: 'beast_bond',
        patronRef: { kind: 'creature', id: CREATURE_IDS[0]! },
        partnerCharacterId: CHAR(1),
        settlementId: S1,
        titheResourceId: 'food',
        titheAmount: 2,
        termMonths: 24,
        trigger: 'player',
      });
    }
    expect(draft.participants).toEqual(canonicalRefs([
      { kind: 'pact', id: formatSequenceId('pact', 1) },
      { kind: 'creature', id: CREATURE_IDS[0]! },
      { kind: 'character', id: CHAR(1) },
      { kind: 'settlement', id: S1 },
    ]));
    // memory: the patron creature is in the same province as the partner
    const update = updateFor(outcome.result, CREATURE_IDS[0]!);
    expect(update).toBeDefined();
    expect(update!.memory).toHaveLength(1);
    expect(update!.memory[0]).toEqual({
      memoryId: m7MemoryId(CREATURE_IDS[0]!, state.monthIndex, 0),
      monthIndex: state.monthIndex,
      kind: 'pacted',
      characterId: CHAR(1),
      settlementId: S1,
    });
    expect(update!.obligations).toEqual([]);
    expectDraftValid(draft, state.monthIndex, 0);
  });

  it('forms a spirit_covenant on a broken-ward ruin and writes pacted memory only to same-province creatures', () => {
    const sameProvinceCreature = creature(0, P(1));
    const otherProvinceCreature = creature(1, P(2));
    const state = baseState({
      characters: [character(CHAR(1), P(2))],
      ruins: [ruin(0, P(1), { wardBroken: true })],
      creatures: [sameProvinceCreature, otherProvinceCreature],
    });
    const outcome = offerPact(offerInput({
      state,
      authority: authority([[CHAR(1), S1]]),
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: RUIN_IDS[0]! },
    }));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    expect(outcome.result.patch.pacts[0]).toMatchObject({
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: RUIN_IDS[0]! },
      titheResourceId: 'materials',
      titheAmount: 2,
      termMonths: 12,
      trigger: 'player',
    });
    expect(updateFor(outcome.result, sameProvinceCreature.creatureId)?.memory.map((entry) => entry.kind))
      .toEqual(['pacted']);
    expect(updateFor(outcome.result, otherProvinceCreature.creatureId)).toBeUndefined();
    expectAllDraftsValid(outcome.result, state.monthIndex);
  });

  it.each([
    ['beast_bond', 'creature', 'food', 2, 24, true],
    ['spirit_covenant', 'ruin', 'materials', 2, 12, true],
    ['guardian_ward', 'creature', 'food', 1, 12, false],
    ['forbidden_bargain', 'realm', 'materials', 3, 6, false],
  ] as const)(
    'matches frozen §3.5 values for %s',
    (kind, patronKind, titheResourceId, titheAmount, termMonths, writesPactedMemory) => {
      const patronId = patronKind === 'creature'
        ? CREATURE_IDS[0]!
        : patronKind === 'ruin'
          ? RUIN_IDS[0]!
          : REALM_IDS[0]!;
      const state = baseState({
        characters: [character(CHAR(1), P(0))],
        ruins: [ruin(0, P(0), { wardBroken: true })],
        creatures: [creature(0, P(0), { goals: [seekPactGoal(CREATURE_IDS[0]!)] })],
        realms: [realm(0, RUIN_IDS[0]!, { status: 'open' })],
      });
      const outcome = offerPact(offerInput({
        state,
        authority: authority([[CHAR(1), S1]]),
        kind,
        patronRef: { kind: patronKind, id: patronId },
      }));
      expect(outcome.ok).toBe(true);
      if (!outcome.ok) return;
      const formed = outcome.result.patch.pacts[0]!;
      expect(formed.kind).toBe(kind);
      expect(formed.patronRef).toEqual({ kind: patronKind, id: patronId });
      expect(formed.titheResourceId).toBe(titheResourceId);
      expect(formed.titheAmount).toBe(titheAmount);
      expect(formed.termMonths).toBe(termMonths);
      expect(formed.breachCount).toBe(0);
      expect(formed.trigger).toBe('player');
      expect(formed.titheResourceId).not.toBe('currency');
      const update = updateFor(outcome.result, CREATURE_IDS[0]!);
      if (writesPactedMemory) {
        expect(update?.memory.filter((entry) => entry.kind === 'pacted')).toHaveLength(1);
      } else {
        expect(update).toBeUndefined();
      }
      expectAllDraftsValid(outcome.result, state.monthIndex);
    },
  );

  it('rejects an offer_pact payload carrying termMonths (strict C1 command schema)', () => {
    const basePayload = {
      commandId: VALID_COMMAND_ID,
      actorId: CHAR(1),
      expectedRevision: 0,
      kind: 'offer_pact',
      payload: {
        actingCharacterId: CHAR(1),
        kind: 'beast_bond',
        patronRef: { kind: 'creature', id: CREATURE_IDS[0]! },
        settlementId: S1,
      },
    };
    expect(m7CommandSchema.safeParse(basePayload).success).toBe(true);
    expect(m7CommandSchema.safeParse({
      ...basePayload,
      payload: { ...basePayload.payload, termMonths: 24 },
    }).success).toBe(false);
  });

  it('rejects every precondition with its closed M7 rejection code', () => {
    const creaturePatron = { kind: 'creature' as const, id: CREATURE_IDS[0]! };
    const ruinPatron = { kind: 'ruin' as const, id: RUIN_IDS[0]! };
    const realmPatron = { kind: 'realm' as const, id: REALM_IDS[0]! };

    expectRejection(offerPact(offerInput({
      state: baseState({ characters: [] }),
    })), 'CHARACTER_UNAVAILABLE');
    expectRejection(offerPact(offerInput({
      state: baseState({ characters: [character(CHAR(1), P(0), { status: 'deceased' })] }),
    })), 'CHARACTER_UNAVAILABLE');
    expectRejection(offerPact(offerInput({
      state: baseState({ characters: [character(CHAR(1), P(0), { realmBound: true, provinceId: null })] }),
    })), 'CHARACTER_UNAVAILABLE');
    expectRejection(offerPact(offerInput({
      state: baseState({ characters: [character(CHAR(1), P(0), { imprisoned: true })] }),
    })), 'CHARACTER_UNAVAILABLE');
    expectRejection(offerPact(offerInput({
      authority: authority([]),
    })), 'NO_DEBIT_AUTHORITY');
    expectRejection(offerPact(offerInput({
      kind: 'beast_bond',
      patronRef: ruinPatron,
    })), 'PACT_KIND_MISMATCH');
    expectRejection(offerPact(offerInput({
      kind: 'spirit_covenant',
      patronRef: creaturePatron,
    })), 'PACT_KIND_MISMATCH');
    expectRejection(offerPact(offerInput({
      kind: 'forbidden_bargain',
      patronRef: creaturePatron,
    })), 'PACT_KIND_MISMATCH');
    expectRejection(offerPact(offerInput({
      kind: 'guardian_ward',
      patronRef: ruinPatron,
    })), 'PACT_KIND_MISMATCH');
    expectRejection(offerPact(offerInput({
      state: baseState({ pacts: [pact()] }),
    })), 'PACT_PARTNER_LIMIT');

    // per creature patron cap 2 (a third character wants the same creature)
    const twoCreaturePacts = [
      pact({ pactId: formatSequenceId('pact', 1), partnerCharacterId: CHAR(1), patronRef: creaturePatron }),
      pact({ pactId: formatSequenceId('pact', 2), partnerCharacterId: CHAR(2), patronRef: creaturePatron }),
    ];
    expectRejection(offerPact(offerInput({
      state: baseState({
        characters: [
          character(CHAR(2), P(0)),
          character(CHAR(3), P(0)),
          character(CHAR(1), P(0)),
        ],
        pacts: twoCreaturePacts,
        nextPactSerial: 3,
      }),
      actingCharacterId: CHAR(3),
      authority: authority([[CHAR(3), S1]]),
      patronRef: creaturePatron,
    })), 'PACT_PATRON_LIMIT');

    // per ruin patron cap 2
    const twoRuinPacts = [
      pact({ pactId: formatSequenceId('pact', 1), kind: 'spirit_covenant', partnerCharacterId: CHAR(1), patronRef: ruinPatron }),
      pact({ pactId: formatSequenceId('pact', 2), kind: 'spirit_covenant', partnerCharacterId: CHAR(2), patronRef: ruinPatron }),
    ];
    expectRejection(offerPact(offerInput({
      state: baseState({
        characters: [character(CHAR(1), P(0)), character(CHAR(2), P(0)), character(CHAR(3), P(0))],
        pacts: twoRuinPacts,
        nextPactSerial: 3,
      }),
      actingCharacterId: CHAR(3),
      authority: authority([[CHAR(3), S1]]),
      kind: 'spirit_covenant',
      patronRef: ruinPatron,
    })), 'PACT_PATRON_LIMIT');

    // per realm patron cap 2
    const twoRealmPacts = [
      pact({ pactId: formatSequenceId('pact', 1), kind: 'forbidden_bargain', partnerCharacterId: CHAR(1), patronRef: realmPatron }),
      pact({ pactId: formatSequenceId('pact', 2), kind: 'forbidden_bargain', partnerCharacterId: CHAR(2), patronRef: realmPatron }),
    ];
    expectRejection(offerPact(offerInput({
      state: baseState({
        characters: [character(CHAR(1), P(0)), character(CHAR(2), P(0)), character(CHAR(3), P(0))],
        pacts: twoRealmPacts,
        nextPactSerial: 3,
      }),
      actingCharacterId: CHAR(3),
      authority: authority([[CHAR(3), S1]]),
      kind: 'forbidden_bargain',
      patronRef: realmPatron,
    })), 'PACT_PATRON_LIMIT');

    // global cap 8: two creature patrons x2 + two ruin patrons x2 = 8, then a third realm patron is still under its per-patron cap
    const creatures4 = [0, 1].map((index) => creature(index, P(0)));
    const ruins2 = [0, 1].map((index) => ruin(index, P(0)));
    const realms2 = [0, 1].map((index) => realm(index, RUIN_IDS[index]!));
    const eightPacts: M7SupernaturalPactView[] = [
      ...creatures4.flatMap((entry, index) => [
        pact({ pactId: formatSequenceId('pact', 1 + index * 2), patronRef: { kind: 'creature', id: entry.creatureId }, partnerCharacterId: CHAR(10 + index * 2) }),
        pact({ pactId: formatSequenceId('pact', 2 + index * 2), patronRef: { kind: 'creature', id: entry.creatureId }, partnerCharacterId: CHAR(11 + index * 2) }),
      ]),
      ...ruins2.flatMap((entry, index) => [
        pact({ pactId: formatSequenceId('pact', 5 + index * 2), kind: 'spirit_covenant', patronRef: { kind: 'ruin', id: entry.ruinId }, partnerCharacterId: CHAR(14 + index * 2) }),
        pact({ pactId: formatSequenceId('pact', 6 + index * 2), kind: 'spirit_covenant', patronRef: { kind: 'ruin', id: entry.ruinId }, partnerCharacterId: CHAR(15 + index * 2) }),
      ]),
    ];
    const charactersMany = Array.from({ length: 9 }, (_, index) => character(CHAR(index + 1), P(0)));
    const stateAtCap = baseState({
      characters: charactersMany,
      creatures: creatures4,
      ruins: ruins2,
      realms: realms2,
      pacts: eightPacts,
      nextPactSerial: 9,
    });
    expectRejection(offerPact(offerInput({
      state: stateAtCap,
      actingCharacterId: CHAR(9),
      authority: authority([[CHAR(9), S1]]),
      kind: 'forbidden_bargain',
      patronRef: { kind: 'realm', id: REALM_IDS[0]! },
    })), 'PACT_PATRON_LIMIT');

    // beast_bond / guardian_ward patron availability
    expectRejection(offerPact(offerInput({
      state: baseState({ creatures: [creature(0, P(1))] }),
    })), 'PATRON_UNAVAILABLE');
    expectRejection(offerPact(offerInput({
      state: baseState({ creatures: [creature(0, P(0), { status: 'dead' })] }),
    })), 'PATRON_UNAVAILABLE');
    expectRejection(offerPact(offerInput({
      state: baseState({ creatures: [creature(0, P(0), { goals: [goalOfKind(CREATURE_IDS[0]!, 'guard')] })] }),
    })), 'PATRON_UNAVAILABLE');
    expectRejection(offerPact(offerInput({
      state: baseState({ creatures: [] }),
    })), 'PATRON_UNAVAILABLE');
    // spirit_covenant requires wardBroken
    expectRejection(offerPact(offerInput({
      state: baseState({ ruins: [ruin(0, P(0), { wardBroken: false })] }),
      kind: 'spirit_covenant',
      patronRef: ruinPatron,
    })), 'PATRON_UNAVAILABLE');
    expectRejection(offerPact(offerInput({
      state: baseState({ ruins: [] }),
      kind: 'spirit_covenant',
      patronRef: ruinPatron,
    })), 'PATRON_UNAVAILABLE');
    // forbidden_bargain requires open realm and actor at gate ruin province
    expectRejection(offerPact(offerInput({
      state: baseState({ realms: [realm(0, RUIN_IDS[0]!, { status: 'sealed' })] }),
      kind: 'forbidden_bargain',
      patronRef: realmPatron,
    })), 'PATRON_UNAVAILABLE');
    expectRejection(offerPact(offerInput({
      state: baseState({ characters: [character(CHAR(1), P(3))] }),
      kind: 'forbidden_bargain',
      patronRef: realmPatron,
    })), 'PATRON_UNAVAILABLE');
    expectRejection(offerPact(offerInput({
      state: baseState({ realms: [] }),
      kind: 'forbidden_bargain',
      patronRef: realmPatron,
    })), 'PATRON_UNAVAILABLE');

    // the closed rejection vocabulary is a subset of the frozen M7-only list
    const used: readonly PactRejectionCode[] = [
      'CHARACTER_UNAVAILABLE',
      'NO_DEBIT_AUTHORITY',
      'PACT_KIND_MISMATCH',
      'PACT_PARTNER_LIMIT',
      'PACT_PATRON_LIMIT',
      'PATRON_UNAVAILABLE',
      'PACT_NOT_FOUND',
      'NOT_PACT_PARTNER',
    ];
    expect(used.every((code) => (M7_ONLY_REJECTION_CODES as readonly string[]).includes(code))).toBe(true);
  });

  it('enforces the pact caps and content bounds across generated offer attempts', () => {
    const arb = fc.record({
      monthIndex: fc.integer({ min: 0, max: 600 }),
      nextPactSerial: fc.integer({ min: 1, max: 500 }),
      kind: fc.constantFrom(...M7_PACT_KINDS),
      actorIndex: fc.integer({ min: 1, max: 12 }),
      actorProvince: fc.integer({ min: 0, max: 7 }),
      existingCount: fc.integer({ min: 0, max: 8 }),
      seed: fc.integer({ min: 0, max: 1_000_000 }),
    });

    let accepted = 0;
    let rejected = 0;
    fc.assert(
      fc.property(arb, ({ monthIndex, nextPactSerial, kind, actorIndex, actorProvince, existingCount, seed }) => {
        const province = P(actorProvince);
        // Build pre-existing pacts that already satisfy the caps (so an accepted
        // offer can be checked against the full I-06 collection invariant).
        const existingPacts: M7SupernaturalPactView[] = [];
        const usedPartners = new Set<string>();
        const patronCounts = new Map<string, number>();
        const maxBySerial = nextPactSerial - 1;
        for (let cursor = 0; existingPacts.length < Math.min(existingCount, maxBySerial, 8); cursor += 1) {
          const slot = (seed + cursor * 37) % 1000;
          const partnerIndex = ((slot % 12) + 1) > 12 ? 1 : (slot % 12) + 1;
          const partnerId = CHAR(partnerIndex);
          if (usedPartners.has(partnerId)) {
            if (cursor > 30) break;
            continue;
          }
          const pactKind = M7_PACT_KINDS[(slot >> 3) % M7_PACT_KINDS.length]!;
          const rule = PACT_ORACLE[pactKind];
          const patronSlot = (slot >> 5) % 4;
          const patronId = rule.patronKind === 'creature'
            ? CREATURE_IDS[patronSlot]!
            : rule.patronKind === 'ruin'
              ? RUIN_IDS[patronSlot]!
              : REALM_IDS[patronSlot]!;
          const patronKey = `${rule.patronKind}:${patronId}`;
          if ((patronCounts.get(patronKey) ?? 0) >= 2) {
            if (cursor > 30) break;
            continue;
          }
          existingPacts.push({
            pactId: formatSequenceId('pact', existingPacts.length + 1),
            kind: pactKind,
            patronRef: { kind: rule.patronKind, id: patronId },
            partnerCharacterId: partnerId,
            settlementId: S1,
            titheResourceId: rule.titheResourceId,
            titheAmount: rule.titheAmount,
            startedMonthIndex: 0,
            termMonths: rule.termMonths,
            breachCount: 0,
            trigger: 'player',
          });
          usedPartners.add(partnerId);
          patronCounts.set(patronKey, (patronCounts.get(patronKey) ?? 0) + 1);
          cursor += 1;
        }
        const actorId = CHAR(actorIndex);
        const actorRule = PACT_ORACLE[kind];
        const actorPatronId = actorRule.patronKind === 'creature'
          ? CREATURE_IDS[0]!
          : actorRule.patronKind === 'ruin'
            ? RUIN_IDS[0]!
            : REALM_IDS[0]!;
        const state: PactStateProjection = {
          monthIndex,
          characters: Array.from({ length: 12 }, (_, index) => character(CHAR(index + 1), province)),
          ruins: [0, 1, 2, 3].map((index) => ruin(index, province, { wardBroken: true })),
          creatures: [0, 1, 2, 3].map((index) => creature(index, province)),
          pacts: existingPacts,
          realms: [0, 1, 2, 3].map((index) => realm(index, RUIN_IDS[index]!, { status: 'open' })),
          nextPactSerial,
          settlementIds: [...SETTLEMENT_IDS],
          accounts: [],
        };
        const outcome = offerPact({
          state,
          content: PACT_CONTENT,
          limits: LIMITS,
          authority: authority([[actorId, S1]]),
          actingCharacterId: actorId,
          kind,
          patronRef: { kind: actorRule.patronKind, id: actorPatronId },
          settlementId: S1,
        });
        if (outcome.ok) {
          accepted += 1;
          expect(outcome.result.patch.pacts.length).toBeLessThanOrEqual(M7_MAX_ACTIVE_PACTS);
          assertActivePactCollection(outcome.result.patch.pacts, outcome.result.patch.nextPactSerial, state);
          for (const update of outcome.result.patch.creatureUpdates) assertCreatureMemorySorted(update);
          expectAllDraftsValid(outcome.result, monthIndex);
        } else {
          rejected += 1;
          expect((M7_ONLY_REJECTION_CODES as readonly string[]).includes(outcome.code)).toBe(true);
        }
      }),
      { numRuns: 200 },
    );
    expect(accepted).toBeGreaterThan(0);
    expect(rejected).toBeGreaterThan(0);
  });

  it('keeps a formed pact strictly within the frozen bounds across generated kind/province/serial combinations', () => {
    const arb = fc.record({
      kind: fc.constantFrom(...M7_PACT_KINDS),
      monthIndex: fc.integer({ min: 0, max: 1_200 }),
      nextPactSerial: fc.integer({ min: 1, max: 1_000_000 }),
      partnerProvince: fc.integer({ min: 0, max: 7 }),
      settlementIndex: fc.integer({ min: 0, max: 2 }),
    });
    fc.assert(
      fc.property(arb, ({ kind, monthIndex, nextPactSerial, partnerProvince, settlementIndex }) => {
        const rule = PACT_ORACLE[kind];
        const patronId = rule.patronKind === 'creature'
          ? CREATURE_IDS[0]!
          : rule.patronKind === 'ruin'
            ? RUIN_IDS[0]!
            : REALM_IDS[0]!;
        const settlementId = SETTLEMENT_IDS[settlementIndex]!;
        const province = P(partnerProvince);
        const state = baseState({
          monthIndex,
          nextPactSerial,
          characters: [character(CHAR(1), province)],
          ruins: [ruin(0, province, { wardBroken: true })],
          creatures: [creature(0, province, { goals: [seekPactGoal(CREATURE_IDS[0]!, monthIndex)] })],
          realms: [realm(0, RUIN_IDS[0]!, { status: 'open' })],
        });
        const outcome = offerPact(offerInput({
          state,
          authority: authority([[CHAR(1), settlementId]]),
          kind,
          patronRef: { kind: rule.patronKind, id: patronId },
          settlementId,
        }));
        expect(outcome.ok).toBe(true);
        if (!outcome.ok) return;
        const formed = outcome.result.patch.pacts[0]!;
        expect(formed.pactId).toBe(formatSequenceId('pact', nextPactSerial));
        expect(outcome.result.patch.nextPactSerial).toBe(nextPactSerial + 1);
        expect(formed.termMonths).toBe(rule.termMonths);
        expect(formed.titheAmount).toBe(rule.titheAmount);
        expect(formed.titheResourceId).toBe(rule.titheResourceId);
        expect(formed.startedMonthIndex).toBe(monthIndex);
        expect(formed.breachCount).toBe(0);
        expect(formed.titheResourceId === 'food' || formed.titheResourceId === 'materials').toBe(true);
        assertActivePactCollection(outcome.result.patch.pacts, outcome.result.patch.nextPactSerial, state);
        expectAllDraftsValid(outcome.result, monthIndex);
      }),
      { numRuns: 120 },
    );
  });
});

// ---------------------------------------------------------------------------
// break_pact
// ---------------------------------------------------------------------------

describe('M7-C6 pact break_pact pure rules', () => {
  it('breaks a pact with partner_break + pact_ended(broken) and cleans obligations/memory', () => {
    const otherPact = pact({
      pactId: formatSequenceId('pact', 2),
      partnerCharacterId: CHAR(2),
      patronRef: { kind: 'creature', id: CREATURE_IDS[1]! },
    });
    const obligations: M7SupernaturalCreatureObligationView[] = [
      { pactId: formatSequenceId('pact', 1), kind: 'tithe_watch', dueMonthIndex: 6 },
      { pactId: formatSequenceId('pact', 2), kind: 'tithe_watch', dueMonthIndex: 6 },
    ];
    const state = baseState({
      characters: [character(CHAR(1), P(0)), character(CHAR(2), P(0))],
      creatures: [
        creature(0, P(0), { obligations, memory: [memoryEntry(CREATURE_IDS[0]!, 4, 0)] }),
        creature(1, P(0), { obligations: [obligations[1]!] }),
      ],
      pacts: [pact(), otherPact],
      nextPactSerial: 3,
    });
    const outcome = breakPact(breakInput({
      state,
      actingCharacterId: CHAR(1),
      pactId: formatSequenceId('pact', 1),
    }));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const { patch, economyOperations, events } = outcome.result;
    expect(economyOperations).toEqual([]);
    expect(patch.pacts).toEqual([otherPact]);
    expect(patch.nextPactSerial).toBe(3);
    expect(events).toHaveLength(2);
    expect(events.map((event) => event.type)).toEqual(['pact_breached', 'pact_ended']);
    expect(events[0]).toMatchObject({
      type: 'pact_breached',
      budgetClass: 'public_command',
      participants: [{ kind: 'pact', id: formatSequenceId('pact', 1) }],
      payload: { pactId: formatSequenceId('pact', 1), reason: 'partner_break', breachCount: 1 },
    });
    expect(events[1]).toMatchObject({
      type: 'pact_ended',
      budgetClass: 'public_command',
      participants: [{ kind: 'pact', id: formatSequenceId('pact', 1) }],
      payload: { pactId: formatSequenceId('pact', 1), reason: 'broken', endedMonthIndex: state.monthIndex },
    });
    // patron creature pacted memory written, obligations to ended pact removed, orders preserved
    const patronUpdate = updateFor(outcome.result, CREATURE_IDS[0]!);
    expect(patronUpdate).toBeDefined();
    expect(patronUpdate!.obligations).toEqual([obligations[1]!]);
    expect(patronUpdate!.memory.at(-1)).toMatchObject({
      monthIndex: state.monthIndex,
      kind: 'pact_broken',
      characterId: CHAR(1),
      settlementId: S1,
    });
    const secondUpdate = updateFor(outcome.result, CREATURE_IDS[1]!);
    expect(secondUpdate).toBeUndefined();
    expectAllDraftsValid(outcome.result, state.monthIndex);
  });

  it.each([
    {
      label: 'missing actor',
      characters: [] as readonly PactCharacterProjection[],
      pacts: [pact()],
      actingCharacterId: CHAR(1),
      code: 'CHARACTER_UNAVAILABLE' as PactRejectionCode,
    },
    {
      label: 'deceased actor',
      characters: [character(CHAR(1), P(0), { status: 'deceased' })],
      pacts: [pact()],
      actingCharacterId: CHAR(1),
      code: 'CHARACTER_UNAVAILABLE' as PactRejectionCode,
    },
    {
      label: 'realm-bound actor',
      characters: [character(CHAR(1), P(0), { realmBound: true, provinceId: null })],
      pacts: [pact()],
      actingCharacterId: CHAR(1),
      code: 'CHARACTER_UNAVAILABLE' as PactRejectionCode,
    },
    {
      label: 'imprisoned actor',
      characters: [character(CHAR(1), P(0), { imprisoned: true })],
      pacts: [pact()],
      actingCharacterId: CHAR(1),
      code: 'CHARACTER_UNAVAILABLE' as PactRejectionCode,
    },
    {
      label: 'missing pact',
      characters: [character(CHAR(1), P(0))],
      pacts: [] as readonly M7SupernaturalPactView[],
      actingCharacterId: CHAR(1),
      code: 'PACT_NOT_FOUND' as PactRejectionCode,
    },
    {
      label: 'non-partner actor',
      characters: [character(CHAR(1), P(0)), character(CHAR(2), P(0))],
      pacts: [pact()],
      actingCharacterId: CHAR(2),
      code: 'NOT_PACT_PARTNER' as PactRejectionCode,
    },
  ])('rejects break_pact: $label -> $code', ({ characters, pacts, actingCharacterId, code }) => {
    const outcome = breakPact(breakInput({
      state: baseState({ characters, pacts }),
      actingCharacterId,
      pactId: formatSequenceId('pact', 1),
    }));
    expectRejection(outcome, code);
  });

  it('writes pact_broken memory to creatures at the patron seat province for ruin/realm patrons on break', () => {
    const ruinPact = pact({
      pactId: formatSequenceId('pact', 1),
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: RUIN_IDS[0]! },
    });
    const realmPact = pact({
      pactId: formatSequenceId('pact', 2),
      kind: 'forbidden_bargain',
      patronRef: { kind: 'realm', id: REALM_IDS[0]! },
      partnerCharacterId: CHAR(2),
    });
    const state = baseState({
      characters: [character(CHAR(1), P(3)), character(CHAR(2), P(3))],
      // ruin 0 sits in P(0); realm 0's gate ruin 0 also sits in P(0).
      ruins: [ruin(0, P(0), { wardBroken: true })],
      realms: [realm(0, RUIN_IDS[0]!, { status: 'open' })],
      creatures: [
        creature(0, P(0)),
        creature(1, P(2)),
      ],
      pacts: [ruinPact, realmPact],
      nextPactSerial: 3,
    });
    const ruinBreak = breakPact(breakInput({
      state,
      actingCharacterId: CHAR(1),
      pactId: ruinPact.pactId,
    }));
    expect(ruinBreak.ok).toBe(true);
    if (ruinBreak.ok) {
      expect(updateFor(ruinBreak.result, CREATURE_IDS[0]!)?.memory.at(-1)).toMatchObject({
        monthIndex: state.monthIndex,
        kind: 'pact_broken',
        characterId: CHAR(1),
        settlementId: ruinPact.settlementId,
      });
      expect(updateFor(ruinBreak.result, CREATURE_IDS[1]!)).toBeUndefined();
      expectAllDraftsValid(ruinBreak.result, state.monthIndex);
    }
    const realmBreak = breakPact(breakInput({
      state,
      actingCharacterId: CHAR(2),
      pactId: realmPact.pactId,
    }));
    expect(realmBreak.ok).toBe(true);
    if (realmBreak.ok) {
      expect(updateFor(realmBreak.result, CREATURE_IDS[0]!)?.memory.at(-1)).toMatchObject({
        kind: 'pact_broken',
        characterId: CHAR(2),
      });
      expect(updateFor(realmBreak.result, CREATURE_IDS[1]!)).toBeUndefined();
      expectAllDraftsValid(realmBreak.result, state.monthIndex);
    }
  });

  it('always ends the pact with a breach count capped at the limit and zero grant', () => {
    const arb = fc.record({
      breachCount: fc.integer({ min: 0, max: M7_PACT_BREACH_LIMIT - 1 }),
      kind: fc.constantFrom(...M7_PACT_KINDS),
      monthIndex: fc.integer({ min: 0, max: 1_000 }),
      serial: fc.integer({ min: 1, max: 100_000 }),
    });
    fc.assert(
      fc.property(arb, ({ breachCount, kind, monthIndex, serial }) => {
        const rule = PACT_ORACLE[kind];
        const patronId = rule.patronKind === 'creature'
          ? CREATURE_IDS[0]!
          : rule.patronKind === 'ruin'
            ? RUIN_IDS[0]!
            : REALM_IDS[0]!;
        const target = pact({
          pactId: formatSequenceId('pact', serial),
          kind,
          patronRef: { kind: rule.patronKind, id: patronId },
          breachCount,
        });
        const other = pact({
          pactId: formatSequenceId('pact', serial + 1),
          partnerCharacterId: CHAR(2),
        });
        const state = baseState({
          monthIndex,
          characters: [character(CHAR(1), P(0)), character(CHAR(2), P(0))],
          pacts: [target, other],
          nextPactSerial: serial + 2,
        });
        const outcome = breakPact(breakInput({
          state,
          actingCharacterId: CHAR(1),
          pactId: target.pactId,
        }));
        expect(outcome.ok).toBe(true);
        if (!outcome.ok) return;
        expect(outcome.result.events.length).toBeLessThanOrEqual(2);
        expect(outcome.result.events.map((event) => event.type)).toEqual(['pact_breached', 'pact_ended']);
        const breached = outcome.result.events[0]!;
        expect(breached.type).toBe('pact_breached');
        if (breached.type === 'pact_breached') {
          expect(breached.payload.breachCount).toBe(Math.min(LIMITS.breachLimit, breachCount + 1));
          expect(breached.payload.reason).toBe('partner_break');
        }
        expect(outcome.result.economyOperations).toEqual([]);
        expect(outcome.result.patch.pacts.map((entry) => entry.pactId)).toEqual([other.pactId]);
        // grant is dead once breachCount > 0
        expect(effectivePactGrantBP({ breachCount: Math.min(LIMITS.breachLimit, breachCount + 1) }, M7_PACT_GRANT_BP)).toBe(0);
        expectAllDraftsValid(outcome.result, monthIndex);
      }),
      { numRuns: 120 },
    );
  });
});

// ---------------------------------------------------------------------------
// "not free power": grant only at breachCount === 0
// ---------------------------------------------------------------------------

describe('M7-C6 pact grant gating (I-11)', () => {
  it('counts the frozen 400 BP grant only while breachCount === 0', () => {
    expect(M7_PACT_GRANT_BP).toBe(400);
    for (const kind of M7_PACT_KINDS) {
      expect(CONTENT.pactRule(kind).grantBP).toBe(400);
    }
    fc.assert(
      fc.property(
        fc.integer({ min: 0, max: 3 }),
        fc.integer({ min: 0, max: 2_000 }),
        (breachCount, grantBP) => {
          expect(effectivePactGrantBP({ breachCount }, grantBP)).toBe(breachCount === 0 ? grantBP : 0);
        },
      ),
      { numRuns: 120 },
    );
  });

  it('does not auto-restore the grant after a breach (full payment keeps breachCount)', () => {
    const breached = pact({ breachCount: 1 });
    const state = baseState({
      monthIndex: 6,
      pacts: [breached],
      nextPactSerial: 2,
      accounts: [{ settlementId: S1, resourceId: 'food', balance: 50 }],
    });
    const result = resolvePactMonth(monthlyInput({ state }));
    expect(result.economyOperations).toEqual([
      { kind: 'consumption', settlementId: S1, resourceId: 'food', amount: 2 },
    ]);
    expect(result.events).toEqual([]);
    const after = result.patch.pacts[0]!;
    expect(after.breachCount).toBe(1);
    expect(effectivePactGrantBP(after, M7_PACT_GRANT_BP)).toBe(0);
    expectAllDraftsValid(result, 6);
  });
});

// ---------------------------------------------------------------------------
// M7-3 pact_monthly
// ---------------------------------------------------------------------------

describe('M7-C6 pact_monthly (M7-3)', () => {
  it('pays each active pact from its settlement account in one consumption ledger entry per pact', () => {
    const beast = pact({
      pactId: formatSequenceId('pact', 1),
      kind: 'beast_bond',
      patronRef: { kind: 'creature', id: CREATURE_IDS[0]! },
      partnerCharacterId: CHAR(1),
      settlementId: S1,
      titheResourceId: 'food',
      titheAmount: 2,
    });
    const spirit = pact({
      pactId: formatSequenceId('pact', 2),
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: RUIN_IDS[0]! },
      partnerCharacterId: CHAR(2),
      settlementId: S2,
      titheResourceId: 'materials',
      titheAmount: 2,
    });
    const state = baseState({
      monthIndex: 5,
      characters: [character(CHAR(1), P(0)), character(CHAR(2), P(0))],
      pacts: [beast, spirit],
      nextPactSerial: 3,
      accounts: [
        { settlementId: S1, resourceId: 'food', balance: 5 },
        { settlementId: S1, resourceId: 'materials', balance: 5 },
        { settlementId: S2, resourceId: 'food', balance: 5 },
        { settlementId: S2, resourceId: 'materials', balance: 5 },
        { settlementId: S1, resourceId: 'currency', balance: 144 },
      ],
    });
    const rng = new RecordingRng();
    const result = resolvePactMonth(monthlyInput({ state, rng }));
    expect(result.events).toEqual([]);
    expect(result.economyOperations).toEqual([
      { kind: 'consumption', settlementId: S1, resourceId: 'food', amount: 2 },
      { kind: 'consumption', settlementId: S2, resourceId: 'materials', amount: 2 },
    ]);
    expect(result.economyOperations.reduce((sum, op) => sum + op.amount, 0)).toBe(4);
    expect(result.economyOperations.every((op) => op.resourceId === 'food' || op.resourceId === 'materials')).toBe(true);
    expect(result.patch.pacts).toEqual([beast, spirit]);
    expect(result.patch.nextPactSerial).toBe(3);
    // no NPC candidate exists (no authority) -> the pact stream is never drawn
    expect(rng.calls).toEqual([]);
    expectAllDraftsValid(result, 5);
  });

  it('never partially debits on tithe shortfall: breachCount+1, events, memory and grant stop', () => {
    const target = pact({ pactId: formatSequenceId('pact', 1), breachCount: 0 });
    const state = baseState({
      monthIndex: 5,
      pacts: [target],
      nextPactSerial: 2,
      instructions: undefined,
      accounts: [
        { settlementId: S1, resourceId: 'food', balance: 1 },
        { settlementId: S1, resourceId: 'materials', balance: 100 },
      ],
      creatures: [creature(0, P(0))],
    } as Partial<PactStateProjection>);
    const result = resolvePactMonth(monthlyInput({ state }));
    expect(result.economyOperations).toEqual([]);
    expect(result.events.map((event) => event.type)).toEqual(['pact_tithe_shortfall', 'pact_breached']);
    expect(result.events[0]).toMatchObject({
      type: 'pact_tithe_shortfall',
      budgetClass: 'pact_monthly',
      payload: {
        pactId: target.pactId,
        settlementId: S1,
        resourceId: 'food',
        required: 2,
        available: 1,
        breachCount: 1,
      },
    });
    expect(result.events[1]).toMatchObject({
      type: 'pact_breached',
      budgetClass: 'pact_monthly',
      payload: { pactId: target.pactId, reason: 'tithe_shortfall', breachCount: 1 },
    });
    expect(result.patch.pacts).toHaveLength(1);
    expect(result.patch.pacts[0]!.breachCount).toBe(1);
    expect(effectivePactGrantBP(result.patch.pacts[0]!, M7_PACT_GRANT_BP)).toBe(0);
    const update = updateFor(result, CREATURE_IDS[0]!);
    expect(update?.memory.at(-1)).toMatchObject({
      monthIndex: 5,
      kind: 'pact_broken',
      characterId: CHAR(1),
      settlementId: S1,
    });
    expectAllDraftsValid(result, 5);
  });

  it('ends a pact as broken on the third shortfall and cleans its obligations', () => {
    const obligations: M7SupernaturalCreatureObligationView[] = [
      { pactId: formatSequenceId('pact', 1), kind: 'tithe_watch', dueMonthIndex: 6 },
    ];
    const target = pact({ pactId: formatSequenceId('pact', 1), breachCount: 2 });
    const state = baseState({
      monthIndex: 5,
      pacts: [target],
      nextPactSerial: 2,
      accounts: [{ settlementId: S1, resourceId: 'food', balance: 0 }],
      creatures: [creature(0, P(0), { obligations })],
    });
    const result = resolvePactMonth(monthlyInput({ state }));
    expect(result.economyOperations).toEqual([]);
    expect(result.events.map((event) => event.type)).toEqual([
      'pact_tithe_shortfall',
      'pact_breached',
      'pact_ended',
    ]);
    expect(result.events[2]).toMatchObject({
      type: 'pact_ended',
      budgetClass: 'pact_monthly',
      payload: { pactId: target.pactId, reason: 'broken', endedMonthIndex: 5 },
    });
    expect(result.patch.pacts).toEqual([]);
    expect(updateFor(result, CREATURE_IDS[0]!)?.obligations).toEqual([]);
    expectAllDraftsValid(result, 5);
  });

  it('ends a pact as fulfilled at monthIndex >= startedMonthIndex + termMonths after paying the final tithe', () => {
    const target = pact({
      pactId: formatSequenceId('pact', 1),
      kind: 'spirit_covenant',
      patronRef: { kind: 'ruin', id: RUIN_IDS[0]! },
      titheResourceId: 'materials',
      titheAmount: 2,
      startedMonthIndex: 10,
      termMonths: 12,
      breachCount: 0,
    });
    const obligations: M7SupernaturalCreatureObligationView[] = [
      { pactId: target.pactId, kind: 'tithe_watch', dueMonthIndex: 22 },
    ];
    const before = baseState({
      monthIndex: 21,
      pacts: [target],
      nextPactSerial: 2,
      characters: [character(CHAR(1), P(0))],
      accounts: [{ settlementId: S1, resourceId: 'materials', balance: 10 }],
      creatures: [creature(0, P(0), { obligations })],
    });
    const notYet = resolvePactMonth(monthlyInput({ state: before }));
    expect(notYet.events).toEqual([]);
    expect(notYet.patch.pacts).toHaveLength(1);
    expect(notYet.economyOperations).toEqual([
      { kind: 'consumption', settlementId: S1, resourceId: 'materials', amount: 2 },
    ]);

    const due = resolvePactMonth(monthlyInput({ state: { ...before, monthIndex: 22 } }));
    expect(due.events.map((event) => event.type)).toEqual(['pact_ended']);
    expect(due.events[0]).toMatchObject({
      type: 'pact_ended',
      budgetClass: 'pact_monthly',
      payload: { pactId: target.pactId, reason: 'fulfilled', endedMonthIndex: 22 },
    });
    expect(due.patch.pacts).toEqual([]);
    // the final month's tithe is charged before expiry
    expect(due.economyOperations).toEqual([
      { kind: 'consumption', settlementId: S1, resourceId: 'materials', amount: 2 },
    ]);
    expect(updateFor(due, CREATURE_IDS[0]!)?.obligations).toEqual([]);
    expectAllDraftsValid(due, 22);
  });

  it('cleans up a dead partner before tithe, writes pact_broken memory and never charges its tax', () => {
    const deadPartnerPact = pact({
      pactId: formatSequenceId('pact', 1),
      partnerCharacterId: CHAR(1),
      patronRef: { kind: 'creature', id: CREATURE_IDS[0]! },
    });
    const alivePact = pact({
      pactId: formatSequenceId('pact', 2),
      kind: 'guardian_ward',
      partnerCharacterId: CHAR(2),
      patronRef: { kind: 'creature', id: CREATURE_IDS[1]! },
      titheResourceId: 'food',
      titheAmount: 1,
    });
    const obligations: M7SupernaturalCreatureObligationView[] = [
      { pactId: deadPartnerPact.pactId, kind: 'pact_service', dueMonthIndex: null },
      { pactId: alivePact.pactId, kind: 'tithe_watch', dueMonthIndex: 6 },
    ];
    const state = baseState({
      monthIndex: 5,
      characters: [
        character(CHAR(1), P(0), { status: 'deceased' }),
        character(CHAR(2), P(0)),
      ],
      creatures: [
        creature(0, P(0), { obligations }),
        creature(1, P(0), { obligations: [obligations[1]!] }),
      ],
      pacts: [deadPartnerPact, alivePact],
      nextPactSerial: 3,
      accounts: [{ settlementId: S1, resourceId: 'food', balance: 10 }],
    });
    const result = resolvePactMonth(monthlyInput({ state }));
    expect(result.events.map((event) => event.type)).toEqual(['pact_ended']);
    expect(result.events[0]).toMatchObject({
      type: 'pact_ended',
      budgetClass: 'pact_monthly',
      payload: { pactId: deadPartnerPact.pactId, reason: 'partner_died', endedMonthIndex: 5 },
    });
    expect(result.patch.pacts.map((entry) => entry.pactId)).toEqual([alivePact.pactId]);
    expect(result.economyOperations).toEqual([
      { kind: 'consumption', settlementId: S1, resourceId: 'food', amount: 1 },
    ]);
    const patronUpdate = updateFor(result, CREATURE_IDS[0]!);
    expect(patronUpdate!.obligations).toEqual([obligations[1]!]);
    expect(patronUpdate!.memory.at(-1)).toMatchObject({
      monthIndex: 5,
      kind: 'pact_broken',
      characterId: CHAR(1),
      settlementId: S1,
    });
    expect(updateFor(result, CREATURE_IDS[1]!)).toBeUndefined();
    expectAllDraftsValid(result, 5);
  });

  it('cleans up a dead creature patron pact in the same month (I-16 no dangling patron)', () => {
    const target = pact({
      pactId: formatSequenceId('pact', 1),
      patronRef: { kind: 'creature', id: CREATURE_IDS[0]! },
    });
    const state = baseState({
      monthIndex: 5,
      creatures: [creature(0, P(0), { status: 'dead' })],
      pacts: [target],
      nextPactSerial: 2,
      accounts: [{ settlementId: S1, resourceId: 'food', balance: 10 }],
    });
    const result = resolvePactMonth(monthlyInput({ state }));
    expect(result.events.map((event) => event.type)).toEqual(['pact_ended']);
    expect(result.events[0]).toMatchObject({
      type: 'pact_ended',
      payload: { pactId: target.pactId, reason: 'partner_died', endedMonthIndex: 5 },
    });
    expect(result.patch.pacts).toEqual([]);
    expect(result.economyOperations).toEqual([]);
    expectAllDraftsValid(result, 5);
  });

  it('cleans up a realm-bound partner pact instead of leaving an invalid I-06 record', () => {
    const target = pact({ pactId: formatSequenceId('pact', 1) });
    const state = baseState({
      monthIndex: 5,
      characters: [character(CHAR(1), null, { realmBound: true })],
      pacts: [target],
      nextPactSerial: 2,
    });
    const result = resolvePactMonth(monthlyInput({ state }));
    expect(result.events.map((event) => event.type)).toEqual(['pact_ended']);
    expect(result.events[0]).toMatchObject({ payload: { reason: 'partner_died' } });
    expect(result.patch.pacts).toEqual([]);
  });

  it('lists NPC autonomous pact candidates in stable order (same province, authority, no active pact)', () => {
    const state = baseState({
      monthIndex: 5,
      characters: [
        character(CHAR(3), P(0)),
        character(CHAR(1), P(0)),
        character(CHAR(2), P(0)),
        character(CHAR(4), P(1)),
        character(CHAR(5), P(0), { realmBound: true, provinceId: null }),
        character(CHAR(6), P(0), { imprisoned: true }),
        character(CHAR(7), P(0), { status: 'deceased' }),
        character(CHAR(8), P(0)),
      ],
      creatures: [
        creature(0, P(0)),
        creature(1, P(0), { goals: [goalOfKind(CREATURE_IDS[1]!, 'guard')] }),
      ],
      ruins: [
        ruin(0, P(0), { wardBroken: true }),
        ruin(1, P(0), { wardBroken: false }),
      ],
      realms: [
        realm(0, RUIN_IDS[0]!, { status: 'open' }),
        realm(1, RUIN_IDS[3]!, { status: 'sealed' }),
      ],
      pacts: [pact({ pactId: formatSequenceId('pact', 1), partnerCharacterId: CHAR(3) })],
      nextPactSerial: 2,
    });
    const auth = authority([
      [CHAR(1), S1],
      [CHAR(1), S2],
      [CHAR(8), S3],
    ]);
    const candidates = listNpcPactCandidates({
      state,
      content: PACT_CONTENT,
      limits: LIMITS,
      authority: auth,
    });
    // CHAR(3) already has an active pact; CHAR(4) is elsewhere; CHAR(5..7) unavailable; CHAR(2) lacks authority.
    // Eligible candidates: CHAR(1) in P(0) with smallest authorized settlement S1: creature 0 (beast_bond, guardian_ward),
    // ruin 0 (spirit_covenant); realm 0's gate ruin is RUIN_IDS[0] in P(0), realm 0 is open (forbidden_bargain).
    // CHAR(8) in P(0) with S3 gets the same four forms.
    expect(candidates.map((entry) => `${entry.characterId}|${entry.kind}|${entry.patronRef.kind}:${entry.patronRef.id}|${entry.settlementId}`))
      .toEqual([
        `${CHAR(1)}|beast_bond|creature:${CREATURE_IDS[0]}|${S1}`,
        `${CHAR(1)}|forbidden_bargain|realm:${REALM_IDS[0]}|${S1}`,
        `${CHAR(1)}|guardian_ward|creature:${CREATURE_IDS[0]}|${S1}`,
        `${CHAR(1)}|spirit_covenant|ruin:${RUIN_IDS[0]}|${S1}`,
        `${CHAR(8)}|beast_bond|creature:${CREATURE_IDS[0]}|${S3}`,
        `${CHAR(8)}|forbidden_bargain|realm:${REALM_IDS[0]}|${S3}`,
        `${CHAR(8)}|guardian_ward|creature:${CREATURE_IDS[0]}|${S3}`,
        `${CHAR(8)}|spirit_covenant|ruin:${RUIN_IDS[0]}|${S3}`,
      ]);
    expect(candidates.every((entry) => entry.patronRef.kind !== 'creature' || entry.kind !== 'spirit_covenant')).toBe(true);
  });

  it('forms at most one NPC pact per month via exactly one m7_pact draw, then tithes it in the same month', () => {
    const npcState = baseState({
      monthIndex: 5,
      characters: [
        character(CHAR(1), P(0)),
        character(CHAR(2), P(0)),
      ],
      creatures: [
        creature(0, P(0)),
        creature(1, P(1)),
      ],
      ruins: [
        ruin(0, P(0), { wardBroken: true }),
        ruin(1, P(1), { wardBroken: false }),
      ],
      realms: [
        realm(0, RUIN_IDS[0]!, { status: 'open' }),
      ],
      pacts: [],
      nextPactSerial: 1,
      accounts: [
        { settlementId: S1, resourceId: 'food', balance: 100 },
        { settlementId: S1, resourceId: 'materials', balance: 100 },
        { settlementId: S2, resourceId: 'food', balance: 100 },
        { settlementId: S2, resourceId: 'materials', balance: 100 },
      ],
    });
    const auth = authority([[CHAR(1), S1], [CHAR(2), S2]]);
    const candidates = listNpcPactCandidates({
      state: npcState,
      content: PACT_CONTENT,
      limits: LIMITS,
      authority: auth,
    });
    expect(candidates.length).toBeGreaterThan(1);
    const chosenIndex = 1;
    const rng = new RecordingRng((maxExclusive) => chosenIndex % maxExclusive);
    const result = resolvePactMonth(monthlyInput({ state: npcState, authority: auth, rng }));
    expect(rng.calls).toEqual([{ streamName: M7_RNG_STREAMS.pact, maxExclusive: candidates.length }]);
    const formedEvents = result.events.filter((event) => event.type === 'pact_formed');
    expect(formedEvents).toHaveLength(1);
    const formedDraft = formedEvents[0]!;
    expect(formedDraft).toMatchObject({ type: 'pact_formed', budgetClass: 'pact_monthly' });
    const chosen = candidates[chosenIndex % candidates.length]!;
    if (formedDraft.type === 'pact_formed') {
      expect(formedDraft.payload).toMatchObject({
        kind: chosen.kind,
        patronRef: chosen.patronRef,
        partnerCharacterId: chosen.characterId,
        settlementId: chosen.settlementId,
        trigger: 'npc',
      });
      expect(formedDraft.payload.pactId).toBe(formatSequenceId('pact', 1));
    }
    expect(result.patch.nextPactSerial).toBe(2);
    expect(result.patch.pacts).toHaveLength(1);
    expect(result.patch.pacts[0]).toMatchObject({
      pactId: formatSequenceId('pact', 1),
      kind: chosen.kind,
      trigger: 'npc',
      startedMonthIndex: 5,
      breachCount: 0,
    });
    // the newly formed pact is tithed in the same month (step 3 follows step 2)
    const rule = CONTENT.pactRule(chosen.kind);
    expect(result.economyOperations).toEqual([
      {
        kind: 'consumption',
        settlementId: chosen.settlementId,
        resourceId: rule.titheResourceId,
        amount: rule.titheAmount,
      },
    ]);
    expectAllDraftsValid(result, 5);

    // no eligible candidates -> no formation and no stream draw
    const noRng = new RecordingRng();
    const empty = resolvePactMonth(monthlyInput({ state: npcState, authority: NO_AUTHORITY, rng: noRng }));
    expect(noRng.calls).toEqual([]);
    expect(empty.events).toEqual([]);
    expect(empty.patch.pacts).toEqual([]);
  });

  it('is deterministic for the same state and RNG snapshot and uses only the m7_pact stream', () => {
    const state = baseState({
      monthIndex: 8,
      characters: [character(CHAR(1), P(0)), character(CHAR(2), P(0))],
      creatures: [creature(0, P(0))],
      ruins: [ruin(0, P(0), { wardBroken: true })],
      realms: [realm(0, RUIN_IDS[0]!, { status: 'open' })],
      pacts: [],
      nextPactSerial: 1,
    });
    const auth = authority([[CHAR(1), S1], [CHAR(2), S1]]);
    const snapshot = RngStreams.fromSeed('pacts-determinism', [M7_RNG_STREAMS.pact]).snapshot();
    const runOnce = (): { result: PactResult; calls: string[] } => {
      const streams = RngStreams.fromSnapshot(snapshot);
      const calls: string[] = [];
      const rng: PactRng = {
        nextInt(streamName, maxExclusive) {
          calls.push(streamName);
          return streams.nextInt(streamName, maxExclusive);
        },
      };
      return {
        result: resolvePactMonth(monthlyInput({ state, authority: auth, rng })),
        calls,
      };
    };
    const first = runOnce();
    const second = runOnce();
    expect(first.result).toEqual(second.result);
    expect(first.calls.every((name) => name === M7_RNG_STREAMS.pact)).toBe(true);
    expect(first.result.events.filter((event) => event.type === 'pact_formed')).toHaveLength(1);
  });

  it('pays or shortfalls every active pact exactly once, never overdraws and never touches currency', () => {
    const arb = fc.record({
      monthIndex: fc.integer({ min: 0, max: 100 }),
      accountFood: fc.integer({ min: 0, max: 12 }),
      accountMaterials: fc.integer({ min: 0, max: 12 }),
      currency: fc.integer({ min: 0, max: 144 }),
      pacts: fc.array(
        fc.record({
          kind: fc.constantFrom(...M7_PACT_KINDS),
          settlementIndex: fc.integer({ min: 0, max: 1 }),
          breachCount: fc.integer({ min: 0, max: 2 }),
          patronSlot: fc.integer({ min: 0, max: 1 }),
        }),
        { minLength: 1, maxLength: 8 },
      ),
    });
    let sawPayment = 0;
    let sawShortfall = 0;
    fc.assert(
      fc.property(arb, ({ monthIndex, accountFood, accountMaterials, currency, pacts: rawPacts }) => {
        const characters = Array.from({ length: 12 }, (_, index) => character(CHAR(index + 1), P(0)));
        const creatures = [0, 1].map((index) => creature(index, P(0)));
        const ruins = [0, 1].map((index) => ruin(index, P(0), { wardBroken: true }));
        const realms = [0, 1].map((index) => realm(index, RUIN_IDS[index]!, { status: 'open' }));
        const pacts: M7SupernaturalPactView[] = rawPacts.map((raw, index) => {
          const rule = PACT_ORACLE[raw.kind];
          const patronId = rule.patronKind === 'creature'
            ? creatures[raw.patronSlot % creatures.length]!.creatureId
            : rule.patronKind === 'ruin'
              ? ruins[raw.patronSlot % ruins.length]!.ruinId
              : realms[raw.patronSlot % realms.length]!.realmId;
          return {
            pactId: formatSequenceId('pact', index + 1),
            kind: raw.kind,
            patronRef: { kind: rule.patronKind, id: patronId },
            partnerCharacterId: CHAR((index % 12) + 1),
            settlementId: raw.settlementIndex === 0 ? S1 : S2,
            titheResourceId: rule.titheResourceId,
            titheAmount: rule.titheAmount,
            startedMonthIndex: 0,
            termMonths: 24,
            breachCount: raw.breachCount,
            trigger: 'player',
          };
        });
        const state: PactStateProjection = {
          monthIndex,
          characters,
          creatures,
          ruins,
          realms,
          pacts,
          nextPactSerial: pacts.length + 1,
          settlementIds: [S1, S2],
          accounts: [
            { settlementId: S1, resourceId: 'food', balance: accountFood },
            { settlementId: S1, resourceId: 'materials', balance: accountMaterials },
            { settlementId: S2, resourceId: 'food', balance: accountFood },
            { settlementId: S2, resourceId: 'materials', balance: accountMaterials },
            { settlementId: S1, resourceId: 'currency', balance: currency },
          ],
        };
        const result = resolvePactMonth(monthlyInput({ state }));
        const shortfalls = result.events.filter((event) => event.type === 'pact_tithe_shortfall');
        if (result.economyOperations.length > 0) sawPayment += 1;
        if (shortfalls.length > 0) sawShortfall += 1;
        expect(result.economyOperations.length).toBeLessThanOrEqual(M7_MAX_ACTIVE_PACTS);
        expect(shortfalls.length).toBeLessThanOrEqual(M7_MAX_ACTIVE_PACTS);
        expect(result.economyOperations.length + shortfalls.length).toBe(pacts.length);
        for (const op of result.economyOperations) {
          expect(op.kind).toBe('consumption');
          expect(op.resourceId === 'food' || op.resourceId === 'materials').toBe(true);
          expect(op.amount).toBeGreaterThanOrEqual(1);
          expect(op.amount).toBeLessThanOrEqual(4);
        }
        const debitByAccount = new Map<string, number>();
        for (const op of result.economyOperations) {
          const key = `${op.settlementId}|${op.resourceId}`;
          debitByAccount.set(key, (debitByAccount.get(key) ?? 0) + op.amount);
        }
        for (const settlementId of [S1, S2]) {
          expect(debitByAccount.get(`${settlementId}|food`) ?? 0).toBeLessThanOrEqual(accountFood);
          expect(debitByAccount.get(`${settlementId}|materials`) ?? 0).toBeLessThanOrEqual(accountMaterials);
          expect(debitByAccount.get(`${settlementId}|currency`) ?? 0).toBe(0);
        }
        for (const draft of shortfalls) {
          if (draft.type !== 'pact_tithe_shortfall') continue;
          expect(draft.payload.available).toBeLessThan(draft.payload.required);
          expect(draft.payload.breachCount).toBeGreaterThanOrEqual(1);
          expect(draft.payload.breachCount).toBeLessThanOrEqual(LIMITS.breachLimit);
          const original = pacts.find((entry) => entry.pactId === draft.payload.pactId);
          expect(original).toBeDefined();
          expect(draft.payload.breachCount).toBe(original!.breachCount + 1);
        }
        expect(result.patch.pacts.length).toBeLessThanOrEqual(M7_MAX_ACTIVE_PACTS);
        expectAllDraftsValid(result, monthIndex);
      }),
      { numRuns: 150 },
    );
    expect(sawPayment).toBeGreaterThan(0);
    expect(sawShortfall).toBeGreaterThan(0);
  });

  it('handles shared settlement accounts sequentially in pactId order without overdrawing', () => {
    // Two pacts at the same settlement (different partners). Only the first can be paid in full.
    const first = pact({
      pactId: formatSequenceId('pact', 1),
      partnerCharacterId: CHAR(1),
      patronRef: { kind: 'creature', id: CREATURE_IDS[0]! },
      settlementId: S1,
      titheResourceId: 'food',
      titheAmount: 2,
    });
    const second = pact({
      pactId: formatSequenceId('pact', 2),
      partnerCharacterId: CHAR(2),
      patronRef: { kind: 'creature', id: CREATURE_IDS[1]! },
      settlementId: S1,
      titheResourceId: 'food',
      titheAmount: 2,
    });
    const state = baseState({
      monthIndex: 5,
      characters: [character(CHAR(1), P(0)), character(CHAR(2), P(0))],
      creatures: [creature(0, P(0)), creature(1, P(0))],
      pacts: [first, second],
      nextPactSerial: 3,
      accounts: [{ settlementId: S1, resourceId: 'food', balance: 3 }],
    });
    const result = resolvePactMonth(monthlyInput({ state }));
    expect(result.economyOperations).toEqual([
      { kind: 'consumption', settlementId: S1, resourceId: 'food', amount: 2 },
    ]);
    expect(result.events.map((event) => event.type)).toEqual(['pact_tithe_shortfall', 'pact_breached']);
    if (result.events[0]!.type === 'pact_tithe_shortfall') {
      expect(result.events[0]!.payload.available).toBe(1);
    }
    expect(result.patch.pacts.map((entry) => [entry.pactId, entry.breachCount])).toEqual([
      [first.pactId, 0],
      [second.pactId, 1],
    ]);
    expectAllDraftsValid(result, 5);
  });

  it('terminates pacts at exactly the term boundary and emits one pact_ended per removed pact', () => {
    const arb = fc.record({
      startedMonthIndex: fc.integer({ min: 0, max: 80 }),
      termMonths: fc.integer({ min: 1, max: 24 }),
      delta: fc.integer({ min: -5, max: 30 }),
    });
    fc.assert(
      fc.property(arb, ({ startedMonthIndex, termMonths, delta }) => {
        const monthIndex = startedMonthIndex + termMonths + delta;
        if (monthIndex < startedMonthIndex) return;
        const kind = 'spirit_covenant' as const;
        const rule = PACT_ORACLE[kind];
        const target: M7SupernaturalPactView = {
          pactId: formatSequenceId('pact', 1),
          kind,
          patronRef: { kind: 'ruin', id: RUIN_IDS[0]! },
          partnerCharacterId: CHAR(1),
          settlementId: S1,
          titheResourceId: rule.titheResourceId,
          titheAmount: rule.titheAmount,
          startedMonthIndex,
          termMonths,
          breachCount: 0,
          trigger: 'player',
        };
        const state = baseState({
          monthIndex,
          characters: [character(CHAR(1), P(0))],
          ruins: [ruin(0, P(0), { wardBroken: true })],
          creatures: [creature(0, P(1))],
          pacts: [target],
          nextPactSerial: 2,
          accounts: [{ settlementId: S1, resourceId: 'materials', balance: 1_000 }],
        });
        const result = resolvePactMonth(monthlyInput({ state }));
        const ended = result.events.filter((event) => event.type === 'pact_ended');
        const due = monthIndex >= startedMonthIndex + termMonths;
        if (due) {
          expect(ended).toHaveLength(1);
          expect(ended[0]).toMatchObject({
            payload: { pactId: target.pactId, reason: 'fulfilled', endedMonthIndex: monthIndex },
          });
          expect(result.patch.pacts).toEqual([]);
        } else {
          expect(ended).toEqual([]);
          expect(result.patch.pacts.map((entry) => entry.pactId)).toEqual([target.pactId]);
        }
        // the final month's tithe is always charged before expiry
        expect(result.economyOperations).toEqual([
          { kind: 'consumption', settlementId: S1, resourceId: 'materials', amount: rule.titheAmount },
        ]);
        expectAllDraftsValid(result, monthIndex);
      }),
      { numRuns: 150 },
    );
  });

  it('treats a breach-limit ending as broken even when the term also expires that month (no duplicate ended)', () => {
    const target = pact({
      pactId: formatSequenceId('pact', 1),
      kind: 'forbidden_bargain',
      patronRef: { kind: 'realm', id: REALM_IDS[0]! },
      titheResourceId: 'materials',
      titheAmount: 3,
      startedMonthIndex: 0,
      termMonths: 6,
      breachCount: 2,
    });
    const state = baseState({
      monthIndex: 6,
      characters: [character(CHAR(1), P(0))],
      realms: [realm(0, RUIN_IDS[0]!, { status: 'open' })],
      ruins: [ruin(0, P(0), { wardBroken: true })],
      pacts: [target],
      nextPactSerial: 2,
      accounts: [{ settlementId: S1, resourceId: 'materials', balance: 0 }],
    });
    const result = resolvePactMonth(monthlyInput({ state }));
    const ended = result.events.filter((event) => event.type === 'pact_ended');
    expect(ended).toHaveLength(1);
    expect(ended[0]).toMatchObject({ payload: { reason: 'broken', endedMonthIndex: 6 } });
    expect(result.patch.pacts).toEqual([]);
    expectAllDraftsValid(result, 6);
  });

  it('keeps creature memory at or below the cap, sorted and dropping the oldest entries across generated runs', () => {
    const arb = fc.record({
      monthIndex: fc.integer({ min: 1, max: 100 }),
      existingCount: fc.integer({ min: 0, max: M7_CREATURE_MEMORY_CAP }),
      breachCount: fc.integer({ min: 0, max: 1 }),
      oldMonthSeed: fc.integer({ min: 0, max: 1000 }),
    });
    fc.assert(
      fc.property(arb, ({ monthIndex, existingCount, breachCount, oldMonthSeed }) => {
        const creatureId = CREATURE_IDS[0]!;
        const existing: M7SupernaturalCreatureMemoryView[] = Array.from({ length: existingCount }, (_, index) => {
          // Include entries written earlier in the same month (e.g. another stage's
          // memory) so the new pact memory must pick the next free index.
          const month = (oldMonthSeed + index) % (monthIndex + 1);
          return memoryEntry(creatureId, month, index, {
            kind: M7_CREATURE_MEMORY_KINDS[(oldMonthSeed + index) % M7_CREATURE_MEMORY_KINDS.length]!,
          });
        }).sort((left, right) =>
          left.monthIndex - right.monthIndex || compareStableIds(left.memoryId, right.memoryId));
        const target = pact({ pactId: formatSequenceId('pact', 1), breachCount });
        const state = baseState({
          monthIndex,
          characters: [character(CHAR(1), P(0))],
          creatures: [creature(0, P(0), { memory: existing })],
          pacts: [target],
          nextPactSerial: 2,
          accounts: [{ settlementId: S1, resourceId: 'food', balance: 0 }],
        });
        const result = resolvePactMonth(monthlyInput({ state }));
        const update = updateFor(result, creatureId);
        expect(update).toBeDefined();
        assertCreatureMemorySorted(update);
        expect(update!.memory.length).toBeLessThanOrEqual(LIMITS.creatureMemoryCap);
        expect(new Set(update!.memory.map((entry) => entry.memoryId)).size).toBe(update!.memory.length);
        // the newly written memory (current month) always survives the drop-oldest trim
        expect(update!.memory.some((entry) => entry.monthIndex === monthIndex && entry.kind === 'pact_broken')).toBe(true);
        if (existingCount === LIMITS.creatureMemoryCap) {
          expect(update!.memory).toHaveLength(LIMITS.creatureMemoryCap);
        }
        expectAllDraftsValid(result, monthIndex);
      }),
      { numRuns: 120 },
    );
  });

  it('hits the 24-event pact_monthly cap exactly in the worst case (7 ending pacts + 1 NPC formed pact)', () => {
    const kinds = M7_PACT_KINDS;
    const creatures = [0, 1].map((index) => creature(index, P(0)));
    const ruins = [0, 1].map((index) => ruin(index, P(0), { wardBroken: true }));
    const existing: M7SupernaturalPactView[] = Array.from({ length: 7 }, (_, index) => {
      const kind = kinds[index % kinds.length]!;
      const rule = PACT_ORACLE[kind];
      const patronId = rule.patronKind === 'creature'
        ? creatures[index % creatures.length]!.creatureId
        : rule.patronKind === 'ruin'
          ? ruins[index % ruins.length]!.ruinId
          : REALM_IDS[index % REALM_IDS.length]!;
      return {
        pactId: formatSequenceId('pact', index + 1),
        kind,
        patronRef: { kind: rule.patronKind, id: patronId },
        partnerCharacterId: CHAR(index + 1),
        settlementId: S1,
        titheResourceId: rule.titheResourceId,
        titheAmount: rule.titheAmount,
        startedMonthIndex: 0,
        termMonths: 24,
        breachCount: 2,
        trigger: 'player',
      };
    });
    const state = baseState({
      monthIndex: 5,
      characters: Array.from({ length: 9 }, (_, index) => character(CHAR(index + 1), P(0))),
      creatures,
      ruins,
      realms: REALM_IDS.map((_, index) => realm(index, RUIN_IDS[index]!, { status: 'open' })),
      pacts: existing,
      nextPactSerial: 8,
      settlementIds: [S1],
      accounts: [
        { settlementId: S1, resourceId: 'food', balance: 0 },
        { settlementId: S1, resourceId: 'materials', balance: 0 },
      ],
    });
    const handlers = Array.from({ length: 9 }, (_, index) => [CHAR(index + 1), S1] as const);
    const candidates = listNpcPactCandidates({
      state,
      content: PACT_CONTENT,
      limits: LIMITS,
      authority: authority(handlers),
    });
    // Seven existing pacts x 3 events (shortfall, breached, ended broken) = 21
    // + one NPC pact_formed = 22 + its shortfall/breached (breach 1, not ended) = 24.
    expect(candidates.length).toBeGreaterThan(0);
    const rng = new RecordingRng(() => 0);
    const result = resolvePactMonth(monthlyInput({
      state,
      authority: authority(handlers),
      rng,
    }));
    const types = result.events.map((event) => event.type);
    expect(types.filter((type) => type === 'pact_formed')).toHaveLength(1);
    expect(types.filter((type) => type === 'pact_tithe_shortfall')).toHaveLength(8);
    expect(types.filter((type) => type === 'pact_breached')).toHaveLength(8);
    expect(types.filter((type) => type === 'pact_ended')).toHaveLength(7);
    expect(result.events).toHaveLength(24);
    expect(result.economyOperations).toEqual([]);
    expect(result.patch.pacts).toHaveLength(1);
    expect(result.patch.pacts[0]!.breachCount).toBe(1);
    expectAllDraftsValid(result, 5);
  });

  it('skips NPC formation without an m7_pact draw when clean-up + 8 worst-case pacts would exceed 24', () => {
    // Reviewer repro: 8 legal pacts (breach 2, accounts 0), partner CHAR(1) dead
    // -> clean-up 1 + 7 x 3 = 22; an NPC formation would add 3 -> 25 > 24.
    const creatures = [0, 1].map((index) => creature(index, P(0)));
    const ruins = [0, 1].map((index) => ruin(index, P(0), { wardBroken: true }));
    const slotPlan = [
      { kind: 'beast_bond', patronId: creatures[0]!.creatureId },
      { kind: 'beast_bond', patronId: creatures[1]!.creatureId },
      { kind: 'guardian_ward', patronId: creatures[0]!.creatureId },
      { kind: 'guardian_ward', patronId: creatures[1]!.creatureId },
      { kind: 'spirit_covenant', patronId: ruins[0]!.ruinId },
      { kind: 'spirit_covenant', patronId: ruins[1]!.ruinId },
      { kind: 'forbidden_bargain', patronId: REALM_IDS[0]! },
      { kind: 'forbidden_bargain', patronId: REALM_IDS[1]! },
    ] as const;
    const existing: M7SupernaturalPactView[] = slotPlan.map((slot, index) => {
      const rule = PACT_ORACLE[slot.kind];
      return {
        pactId: formatSequenceId('pact', index + 1),
        kind: slot.kind,
        patronRef: { kind: rule.patronKind, id: slot.patronId },
        partnerCharacterId: CHAR(index + 1),
        settlementId: S1,
        titheResourceId: rule.titheResourceId,
        titheAmount: rule.titheAmount,
        startedMonthIndex: 0,
        termMonths: 24,
        breachCount: 2,
        trigger: 'player',
      };
    });
    const auth = authority([[CHAR(9), S1]]);
    const state = baseState({
      monthIndex: 5,
      characters: Array.from({ length: 9 }, (_, index) => character(
        CHAR(index + 1),
        P(0),
        index === 0 ? { status: 'deceased' } : {},
      )),
      creatures,
      ruins,
      realms: REALM_IDS.slice(0, 2).map((_, index) => realm(index, RUIN_IDS[index]!, { status: 'open' })),
      pacts: existing,
      nextPactSerial: 9,
      settlementIds: [S1],
      accounts: [
        { settlementId: S1, resourceId: 'food', balance: 0 },
        { settlementId: S1, resourceId: 'materials', balance: 0 },
      ],
    });
    // after clean-up removes pact 1, an NPC candidate with authority exists
    const candidates = listNpcPactCandidates({
      state: { ...state, pacts: existing.slice(1) },
      content: PACT_CONTENT,
      limits: LIMITS,
      authority: auth,
    });
    expect(candidates.length).toBeGreaterThan(0);
    const rng = new RecordingRng();
    const result = resolvePactMonth(monthlyInput({ state, authority: auth, rng }));
    expect(rng.calls).toEqual([]);
    expect(result.events.filter((event) => event.type === 'pact_formed')).toHaveLength(0);
    expect(result.events).toHaveLength(22);
    expect(result.events.length).toBeLessThanOrEqual(M7_PACT_MONTHLY_CAP);
    expect(result.patch.pacts).toEqual([]);
    expect(result.patch.nextPactSerial).toBe(9);
    expectAllDraftsValid(result, 5);
  });

  it('cleans only obligations that reference ended pacts and leaves active-pact obligations intact', () => {
    const arb = fc.record({
      activeKind: fc.constantFrom('beast_bond', 'spirit_covenant', 'guardian_ward', 'forbidden_bargain'),
      ending: fc.constantFrom('partner_dead', 'expiry', 'shortfall_limit'),
      obligationCount: fc.integer({ min: 0, max: 4 }),
    });
    fc.assert(
      fc.property(arb, ({ activeKind, ending, obligationCount }) => {
        const endingPact = pact({
          pactId: formatSequenceId('pact', 1),
          kind: 'beast_bond',
          partnerCharacterId: CHAR(1),
          patronRef: { kind: 'creature', id: CREATURE_IDS[0]! },
          ...(ending === 'expiry' ? { startedMonthIndex: 0, termMonths: 6 } : {}),
          ...(ending === 'shortfall_limit' ? { breachCount: 2 } : {}),
        });
        const activeRule = PACT_ORACLE[activeKind];
        const activePatronId = activeRule.patronKind === 'creature'
          ? CREATURE_IDS[1]!
          : activeRule.patronKind === 'ruin'
            ? RUIN_IDS[0]!
            : REALM_IDS[0]!;
        const activePact: M7SupernaturalPactView = {
          pactId: formatSequenceId('pact', 2),
          kind: activeKind,
          patronRef: { kind: activeRule.patronKind, id: activePatronId },
          partnerCharacterId: CHAR(2),
          settlementId: S2,
          titheResourceId: activeRule.titheResourceId,
          titheAmount: activeRule.titheAmount,
          startedMonthIndex: 4,
          termMonths: 24,
          breachCount: 0,
          trigger: 'player',
        };
        const obligationKinds = M7_CREATURE_OBLIGATION_KINDS;
        const obligations: M7SupernaturalCreatureObligationView[] = Array.from(
          { length: obligationCount },
          (_, index) => ({
            pactId: index % 2 === 0 ? endingPact.pactId : activePact.pactId,
            kind: obligationKinds[index % obligationKinds.length]!,
            dueMonthIndex: index % 2 === 0 ? null : 30,
          }),
        );
        const state = baseState({
          monthIndex: 6,
          characters: [
            character(CHAR(1), P(0), ending === 'partner_dead' ? { status: 'deceased' } : {}),
            character(CHAR(2), P(0)),
          ],
          creatures: [
            creature(0, P(0), { obligations }),
            creature(1, P(0), { obligations: [obligations.find((entry) => entry.pactId === endingPact.pactId) ?? { pactId: endingPact.pactId, kind: 'tithe_watch', dueMonthIndex: null }] }),
          ],
          ruins: [ruin(0, P(0), { wardBroken: true })],
          realms: [realm(0, RUIN_IDS[0]!, { status: 'open' })],
          pacts: [endingPact, activePact],
          nextPactSerial: 3,
          accounts: [
            { settlementId: S1, resourceId: 'food', balance: ending === 'shortfall_limit' ? 0 : 100 },
            { settlementId: S2, resourceId: activeRule.titheResourceId, balance: 100 },
          ],
        });
        const result = resolvePactMonth(monthlyInput({ state }));
        const remainingIds = new Set(result.patch.pacts.map((entry) => entry.pactId));
        expect(remainingIds.has(endingPact.pactId)).toBe(false);
        expect(remainingIds.has(activePact.pactId)).toBe(true);
        for (const update of result.patch.creatureUpdates) {
          for (const obligation of update.obligations) {
            expect(remainingIds.has(obligation.pactId)).toBe(true);
          }
        }
        // active-pact obligations are never dropped
        for (const creatureId of [CREATURE_IDS[0]!, CREATURE_IDS[1]!]) {
          const original = state.creatures.find((entry) => entry.creatureId === creatureId)!;
          const keptActive = original.obligations.filter((entry) => entry.pactId === activePact.pactId);
          const update = updateFor(result, creatureId);
          const after = update?.obligations ?? original.obligations;
          expect(after.filter((entry) => entry.pactId === activePact.pactId)).toEqual(keptActive);
        }
        expectAllDraftsValid(result, 6);
      }),
      { numRuns: 120 },
    );
  });

  it('never exceeds the pact_monthly event caps (24 = 8 x 3) and emits one outcome event per pact', () => {
    fc.assert(
      fc.property(legalPactMonthArb, (raw) => {
        checkLegalPactMonthCase(raw);
      }),
      { numRuns: 120 },
    );
  });

  it('self-limits pact_monthly drafts to M7_PACT_MONTHLY_CAP when clean-up frees a slot in a full roster with NPC authority', () => {
    let sawPressureClass = 0;
    fc.assert(
      fc.property(capPactMonthArb, (raw) => {
        checkLegalPactMonthCase(raw);
        if (isPressurePactMonthCase(raw)) sawPressureClass += 1;
      }),
      { numRuns: 120 },
    );
    // the generator really reaches cleanup + 8 pacts + breach 2 + zero balances + NPC authority
    expect(sawPressureClass).toBeGreaterThan(0);
  });

  it('replays the pinned seed -865440383 with only I-06 legal inputs and the cap held', () => {
    fc.assert(
      fc.property(capPactMonthArb, (raw) => {
        checkLegalPactMonthCase(raw);
      }),
      { numRuns: 120, seed: -865440383 },
    );
  });
});

// ---------------------------------------------------------------------------
// Content / contract cross-checks
// ---------------------------------------------------------------------------

describe('M7-C6 pact contract cross-checks', () => {
  it('reads every pact rule from the injected content and never hardcodes rule values', () => {
    const mutatedRules: Record<string, { patronKind: string; titheResourceId: M7TitheResourceId; titheAmount: number; termMonths: number; grantBP: number }> = {
      beast_bond: { patronKind: 'creature', titheResourceId: 'materials', titheAmount: 4, termMonths: 7, grantBP: 333 },
      spirit_covenant: { patronKind: 'ruin', titheResourceId: 'food', titheAmount: 1, termMonths: 3, grantBP: 222 },
      guardian_ward: { patronKind: 'creature', titheResourceId: 'materials', titheAmount: 3, termMonths: 2, grantBP: 111 },
      forbidden_bargain: { patronKind: 'realm', titheResourceId: 'food', titheAmount: 4, termMonths: 1, grantBP: 55 },
    };
    const mutatedContent: PactContentProjection = {
      pactRule: (kind) => ({
        pactRuleId: `mut:${kind}`,
        ...mutatedRules[kind]!,
      }) as ReturnType<PactContentProjection['pactRule']>,
    };
    const state = baseState();
    const outcome = offerPact(offerInput({ state, content: mutatedContent }));
    expect(outcome.ok).toBe(true);
    if (!outcome.ok) return;
    const formed = outcome.result.patch.pacts[0]!;
    expect(formed.titheResourceId).toBe('materials');
    expect(formed.titheAmount).toBe(4);
    expect(formed.termMonths).toBe(7);
    // effective grant comes from the passed rule value, not a module constant
    expect(effectivePactGrantBP(formed, 333)).toBe(333);
    expect(effectivePactGrantBP({ breachCount: 1 }, 333)).toBe(0);
  });

  it('pins the frozen pact rule ids in the content pack to the four pact kinds', () => {
    expect(M7_PACT_RULE_IDS).toHaveLength(4);
    expect(M7_PACT_KINDS).toHaveLength(4);
    expect(new Set(M7_PACT_KINDS).size).toBe(4);
    for (const kind of M7_PACT_KINDS) {
      const rule = CONTENT.pactRule(kind);
      const oracle = PACT_ORACLE[kind];
      expect(rule.patronKind).toBe(oracle.patronKind);
      expect(rule.titheResourceId).toBe(oracle.titheResourceId);
      expect(rule.titheAmount).toBe(oracle.titheAmount);
      expect(rule.termMonths).toBe(oracle.termMonths);
    }
    // sanity: statuses/limits used by the oracle exist and are closed
    expect(M7_RUIN_STATUSES).toContain('open');
    expect(M7_REALM_STATUSES).toContain('open');
    expect(M7_CREATURE_MEMORY_KINDS).toContain('pacted');
    expect(RUIN_IDS_BY_KIND.cairn).toBe(RUIN_IDS[0]);
  });
});
