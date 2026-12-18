import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import { compareStableIds, formatSequenceId } from '../../../src/simulation/core/ids';
import { RngStreams } from '../../../src/simulation/core/rng';
import { createM5World } from '../../../src/simulation/core/m5WorldCreation';
import { createM5ContentRegistry } from '../../../src/simulation/core/m5Content';
import { m6Content } from '../../../src/simulation/core/m6Content';
import { M6_EVENT_FORMAT_VERSION, m6EmittedEventSchema } from '../../../src/simulation/core/m6Types';
import { M6_RNG_STREAMS, M6_RNG_STREAM_NAMES } from '../../../src/simulation/civics/streams';
import {
  CIVICS_KNOWLEDGE_IDS,
  type CivicsInstitution,
  type CivicsKnowledge,
  type CivicsNation,
  type CivicsTruce,
  type CivicsVillage,
  type CivicsWar,
} from '../../../src/simulation/civics/types';
import {
  assignSettlementToNation,
  buildInitialNationFormedDrafts,
  clampLegitimacy,
  computeNationLegitimacyDelta,
  computeSecessionThresholdBP,
  createInitialCivics,
  deriveNationRuler,
  resolveConquest,
  resolveNationsMonth,
  type NationsCharacter,
  type NationsClan,
  type NationsClanMembership,
  type NationsContent,
  type NationsEntityRef,
  type NationsEventDraft,
  type NationsRng,
  type NationsRules,
  type NationsStateProjection,
} from '../../../src/simulation/civics/nations';

const CONTENT: NationsContent = m6Content();
const BASE_RULES: NationsRules = CONTENT.rules();
const N1 = formatSequenceId('nation', 1);
const N2 = formatSequenceId('nation', 2);
const N3 = formatSequenceId('nation', 3);
const S = (index: number) => `shinobi-m3:settlement-s${index}`;
const W = (index: number) => `shinobi-m3:settlement-w${index}`;
const C = (index: number) => `shinobi-m3:clan-${String.fromCharCode(97 + index)}`;
const CHAR = (index: number) => `char_${String(index).padStart(4, '0')}`;
const COUNCIL_BLUEPRINT: CivicsInstitution['blueprintId'] = 'shinobi-m6:blueprint-council';
const CENSUS_KNOWLEDGE: CivicsKnowledge['knowledgeId'] = 'shinobi-m6:knowledge-09';
const LAW_CODES_KNOWLEDGE: CivicsKnowledge['knowledgeId'] = 'shinobi-m6:knowledge-10';

function contentWith(overrides: {
  readonly legitimacy?: Partial<NationsRules['legitimacy']>;
  readonly secession?: Partial<NationsRules['secession']>;
} = {}): NationsContent {
  return {
    rules: () => ({
      ...BASE_RULES,
      legitimacy: { ...BASE_RULES.legitimacy, ...(overrides.legitimacy ?? {}) },
      secession: { ...BASE_RULES.secession, ...(overrides.secession ?? {}) },
    }),
  };
}

function parseDraft(draft: NationsEventDraft, monthIndex = 0) {
  return m6EmittedEventSchema.parse({
    eventFormatVersion: M6_EVENT_FORMAT_VERSION,
    id: formatSequenceId('evt', 1),
    monthIndex,
    sequence: 1,
    participants: draft.participants,
    causalRefs: draft.causalRefs ?? [],
    visibility: 'objective',
    budgetClass: draft.budgetClass,
    commandExecutionId: draft.budgetClass === 'initialization' || draft.budgetClass === 'migration'
      ? null
      : 'cmd_000001',
    type: draft.type,
    payload: draft.payload,
  });
}

interface StubRng {
  readonly rng: NationsRng;
  readonly calls: { streamName: string; maxExclusive: number }[];
}

function stubRng(...draws: number[]): StubRng {
  const calls: { streamName: string; maxExclusive: number }[] = [];
  let index = 0;
  const rng: NationsRng = {
    nextInt(streamName, maxExclusive) {
      calls.push({ streamName, maxExclusive });
      const value = draws[Math.min(index, draws.length - 1)];
      index += 1;
      if (value === undefined) throw new Error('unexpected secession draw');
      return value;
    },
  };
  return { rng, calls };
}

function baseKnowledge(): CivicsKnowledge[] {
  return CIVICS_KNOWLEDGE_IDS.map((knowledgeId) => ({
    knowledgeId,
    status: 'unknown' as const,
    inventedMonthIndex: null,
    inventorId: null,
    carrierIds: [],
    archivedInInstitutionId: null,
  }));
}

function knowledgeWithKnown(knownIds: readonly CivicsKnowledge['knowledgeId'][]): CivicsKnowledge[] {
  return baseKnowledge().map((entry) => (knownIds.includes(entry.knowledgeId)
    ? { ...entry, status: 'known' as const, inventedMonthIndex: 0 }
    : entry));
}

interface WorldParts {
  readonly settlements: readonly { settlementId: string; provinceId: string; population: number }[];
  readonly nations: readonly CivicsNation[];
  readonly nextNationSerial: number;
  readonly clans: readonly NationsClan[];
  readonly characters: readonly NationsCharacter[];
  readonly clanMemberships: readonly NationsClanMembership[];
  readonly officeHolders?: Readonly<Record<string, string | null>>;
  readonly institutions?: readonly CivicsInstitution[];
  readonly knowledge?: readonly CivicsKnowledge[];
  readonly villages?: readonly CivicsVillage[];
  readonly wars?: readonly CivicsWar[];
  readonly truces?: readonly CivicsTruce[];
  readonly monthIndex?: number;
}

function buildWorld(parts: WorldParts): NationsStateProjection {
  const settlements = parts.settlements.map((settlement) => ({ ...settlement }));
  const offices = settlements.map((settlement, index) => ({
    officeId: `office_${String(index).padStart(2, '0')}`,
    settlementId: settlement.settlementId,
  }));
  const settlementAuthorityById: Record<string, string> = {};
  for (const office of offices) settlementAuthorityById[office.settlementId] = office.officeId;
  const memberships: { officeId: string; characterId: string; status: 'active' }[] = [];
  for (const [settlementId, characterId] of Object.entries(parts.officeHolders ?? {})) {
    if (characterId === null) continue;
    const officeId = settlementAuthorityById[settlementId];
    if (officeId === undefined) continue;
    memberships.push({ officeId, characterId, status: 'active' });
  }
  return {
    clock: { monthIndex: parts.monthIndex ?? 0 },
    characters: parts.characters,
    politics: {
      clans: parts.clans,
      clanMemberships: parts.clanMemberships,
      offices,
      memberships,
      settlementAuthorityById,
    },
    economy: { settlements },
    civics: {
      nations: parts.nations,
      nextNationSerial: parts.nextNationSerial,
      villages: parts.villages ?? [],
      institutions: parts.institutions ?? [],
      knowledge: parts.knowledge ?? baseKnowledge(),
      wars: parts.wars ?? [],
      truces: parts.truces ?? [],
    },
  };
}

function nationRecord(input: {
  readonly nationId: string;
  readonly members: readonly string[];
  readonly capital?: string;
  readonly rulingClanId: string;
  readonly legitimacyBP?: number;
  readonly lastKnownRulerId?: string | null;
  readonly vacantMonths?: number;
  readonly foundedMonthIndex?: number;
  readonly lastSecessionMonthIndex?: number | null;
}): CivicsNation {
  const members = [...new Set(input.members)].sort(compareStableIds);
  return {
    nationId: input.nationId,
    capitalSettlementId: input.capital ?? members[0]!,
    memberSettlementIds: members,
    rulingClanId: input.rulingClanId,
    legitimacyBP: input.legitimacyBP ?? BASE_RULES.legitimacy.initialBP,
    lastKnownRulerId: input.lastKnownRulerId ?? null,
    vacantMonths: input.vacantMonths ?? 0,
    foundedMonthIndex: input.foundedMonthIndex ?? 0,
    lastSecessionMonthIndex: input.lastSecessionMonthIndex ?? null,
  };
}

function settlementRecords(ids: readonly string[], populations: readonly number[] = []): {
  settlementId: string;
  provinceId: string;
  population: number;
}[] {
  return ids.map((settlementId, index) => ({
    settlementId,
    provinceId: 'shinobi-m3:province-p1',
    population: populations[index] ?? 1000,
  }));
}

function standardTwoNationParts(overrides: Partial<WorldParts> & {
  readonly nation1LegitimacyBP?: number;
  readonly lastSecessionMonthIndex?: number | null;
  readonly knowledge?: readonly CivicsKnowledge[];
  readonly monthIndex?: number;
} = {}): WorldParts {
  const monthIndex = overrides.monthIndex ?? 10;
  return {
    settlements: settlementRecords([S(0), S(1), S(2), S(3), S(4), S(5)]),
    nations: [
      nationRecord({
        nationId: N1,
        members: [S(0), S(1), S(2)],
        capital: S(0),
        rulingClanId: C(0),
        legitimacyBP: overrides.nation1LegitimacyBP ?? 2500,
        lastKnownRulerId: CHAR(0),
        lastSecessionMonthIndex: overrides.lastSecessionMonthIndex === undefined
          ? null
          : overrides.lastSecessionMonthIndex,
      }),
      nationRecord({
        nationId: N2,
        members: [S(3), S(4), S(5)],
        capital: S(3),
        rulingClanId: C(1),
        legitimacyBP: 6000,
        lastKnownRulerId: CHAR(1),
      }),
    ],
    nextNationSerial: 3,
    clans: [
      { clanId: C(0), leaderCharacterId: CHAR(0) },
      { clanId: C(1), leaderCharacterId: CHAR(1) },
    ],
    characters: [
      { characterId: CHAR(0), status: 'living' },
      { characterId: CHAR(1), status: 'living' },
      { characterId: CHAR(2), status: 'living' },
    ],
    clanMemberships: [
      { clanId: C(0), characterId: CHAR(0), status: 'active' },
      { clanId: C(1), characterId: CHAR(1), status: 'active' },
      { clanId: C(1), characterId: CHAR(2), status: 'active' },
    ],
    officeHolders: { [S(1)]: CHAR(2) },
    knowledge: overrides.knowledge ?? baseKnowledge(),
    monthIndex,
  };
}

function serialOfNationId(id: string): number {
  const head = 'nation_';
  expect(id.startsWith(head)).toBe(true);
  const serial = Number.parseInt(id.slice(head.length), 36);
  expect(formatSequenceId('nation', serial)).toBe(id);
  return serial;
}

function assertPartitionInvariants(world: {
  readonly settlements: readonly { readonly settlementId: string }[];
  readonly nations: readonly CivicsNation[];
  readonly clans: readonly NationsClan[];
}): void {
  expect(world.nations.length).toBeLessThanOrEqual(8);
  const nationIds = new Set<string>();
  const ownerBySettlement = new Map<string, string>();
  const knownSettlementIds = new Set(world.settlements.map((settlement) => settlement.settlementId));
  for (const nation of world.nations) {
    expect(nationIds.has(nation.nationId)).toBe(false);
    nationIds.add(nation.nationId);
    serialOfNationId(nation.nationId);
    expect(nation.memberSettlementIds.length).toBeGreaterThan(0);
    expect(nation.memberSettlementIds).toEqual([...new Set(nation.memberSettlementIds)].sort(compareStableIds));
    expect(nation.memberSettlementIds).toContain(nation.capitalSettlementId);
    expect(world.clans.some((clan) => clan.clanId === nation.rulingClanId)).toBe(true);
    expect(nation.legitimacyBP).toBeGreaterThanOrEqual(0);
    expect(nation.legitimacyBP).toBeLessThanOrEqual(10_000);
    for (const memberId of nation.memberSettlementIds) {
      expect(knownSettlementIds.has(memberId)).toBe(true);
      expect(ownerBySettlement.has(memberId)).toBe(false);
      ownerBySettlement.set(memberId, nation.nationId);
    }
  }
  expect(ownerBySettlement.size).toBe(world.settlements.length);
}

// ---------------------------------------------------------------------------
// createInitialCivics
// ---------------------------------------------------------------------------

describe('createInitialCivics', () => {
  it('produces the two frozen M3-clan nations, four initial knowledge entries and empty civics', () => {
    const m5 = createM5World({ seed: 'm6-c5-initial', registry: createM5ContentRegistry() });
    const content = m6Content();
    const civics = createInitialCivics(m5, content);
    const rules = content.rules();
    const leaderByClan = new Map(m5.politics.clans.map((clan) => [clan.clanId, clan.leaderCharacterId]));

    expect(civics.nations).toHaveLength(2);
    expect(civics.nations.map((nation) => nation.nationId)).toEqual([N1, N2]);
    expect(civics.nations[0]).toMatchObject({
      nationId: N1,
      memberSettlementIds: ['shinobi-m3:settlement-s1', 'shinobi-m3:settlement-s2', 'shinobi-m3:settlement-s3'],
      capitalSettlementId: 'shinobi-m3:settlement-s1',
      rulingClanId: 'shinobi-m3:clan-s1-s3',
      legitimacyBP: 6000,
      lastKnownRulerId: leaderByClan.get('shinobi-m3:clan-s1-s3') ?? null,
      vacantMonths: 0,
      foundedMonthIndex: m5.clock.monthIndex,
      lastSecessionMonthIndex: null,
    });
    expect(civics.nations[1]).toMatchObject({
      nationId: N2,
      memberSettlementIds: ['shinobi-m3:settlement-s4', 'shinobi-m3:settlement-s5', 'shinobi-m3:settlement-s6'],
      capitalSettlementId: 'shinobi-m3:settlement-s4',
      rulingClanId: 'shinobi-m3:clan-s4-s6',
      legitimacyBP: 6000,
      lastKnownRulerId: leaderByClan.get('shinobi-m3:clan-s4-s6') ?? null,
      vacantMonths: 0,
      foundedMonthIndex: m5.clock.monthIndex,
      lastSecessionMonthIndex: null,
    });
    expect(civics.nextNationSerial).toBe(3);
    expect(civics.nextInstitutionSerial).toBe(1);
    expect(civics.nextWarSerial).toBe(1);
    expect(civics.nextProjectSerial).toBe(1);
    expect(civics.villages).toEqual([]);
    expect(civics.institutions).toEqual([]);
    expect(civics.research).toEqual([]);
    expect(civics.wars).toEqual([]);
    expect(civics.truces).toEqual([]);
    expect(civics.casualtiesTotal).toBe(0);
    expect(civics.lastVillageFoundedMonthIndex).toBeNull();
    expect(civics.parentCooldowns).toEqual([]);

    expect(civics.knowledge.map((entry) => entry.knowledgeId)).toEqual([...CIVICS_KNOWLEDGE_IDS]);
    for (let index = 0; index < 4; index += 1) {
      const clanId = rules.initialNations[index % 2]!.rulingClanId;
      const expectedCarriers = m5.politics.clanMemberships
        .filter((membership) => membership.clanId === clanId && membership.status === 'active')
        .map((membership) => membership.characterId as string)
        .filter((characterId) => m5.characters.some((character) =>
          character.characterId === characterId && character.status === 'living'))
        .sort(compareStableIds)
        .slice(0, 2);
      expect(expectedCarriers.length).toBeGreaterThan(0);
      expect(civics.knowledge[index]).toMatchObject({
        knowledgeId: CIVICS_KNOWLEDGE_IDS[index],
        status: 'known',
        inventedMonthIndex: m5.clock.monthIndex,
        inventorId: null,
        carrierIds: expectedCarriers,
        archivedInInstitutionId: null,
      });
    }
    for (let index = 4; index < CIVICS_KNOWLEDGE_IDS.length; index += 1) {
      expect(civics.knowledge[index]).toEqual({
        knowledgeId: CIVICS_KNOWLEDGE_IDS[index],
        status: 'unknown',
        inventedMonthIndex: null,
        inventorId: null,
        carrierIds: [],
        archivedInInstitutionId: null,
      });
    }
  });

  it('marks initial knowledge lost when a clan has no living active member, using the state month', () => {
    const monthIndex = 7;
    const state = {
      clock: { monthIndex },
      characters: [],
      politics: {
        clans: [
          { clanId: 'shinobi-m3:clan-s1-s3', leaderCharacterId: null },
          { clanId: 'shinobi-m3:clan-s4-s6', leaderCharacterId: null },
        ],
        clanMemberships: [],
      },
    };
    const civics = createInitialCivics(state, CONTENT);
    expect(civics.nations.map((nation) => nation.nationId)).toEqual([N1, N2]);
    expect(civics.nations[0]!.foundedMonthIndex).toBe(monthIndex);
    expect(civics.nations[0]!.lastKnownRulerId).toBeNull();
    for (let index = 0; index < 4; index += 1) {
      expect(civics.knowledge[index]).toMatchObject({
        status: 'lost',
        inventedMonthIndex: monthIndex,
        inventorId: null,
        carrierIds: [],
      });
    }
    expect(civics.nextNationSerial).toBe(3);
  });

  it('builds schema-valid initial nation_formed drafts with canonical participants', () => {
    const m5 = createM5World({ seed: 'm6-c5-initial-drafts', registry: createM5ContentRegistry() });
    const civics = createInitialCivics(m5, m6Content());
    for (const budgetClass of ['initialization', 'migration'] as const) {
      const drafts = buildInitialNationFormedDrafts(civics.nations, budgetClass);
      expect(drafts).toHaveLength(2);
      drafts.forEach((draft, index) => {
        expect(draft.type).toBe('nation_formed');
        expect(draft.budgetClass).toBe(budgetClass);
        expect(draft.payload.reason).toBe('initial');
        expect(draft.payload.nationId).toBe(civics.nations[index]!.nationId);
        expect(draft.payload.memberSettlementIds).toEqual(civics.nations[index]!.memberSettlementIds);
        const parsed = parseDraft(draft, 0);
        expect(parsed.type).toBe('nation_formed');
      });
    }
  });
});

// ---------------------------------------------------------------------------
// Ruler derivation and monthly ruler changes
// ---------------------------------------------------------------------------

describe('deriveNationRuler and ruler changes', () => {
  it('derives the current living clan leader and rejects missing or dead leaders', () => {
    const nation = nationRecord({ nationId: N1, members: [S(0)], rulingClanId: C(0) });
    const characters: NationsCharacter[] = [
      { characterId: CHAR(0), status: 'living' },
      { characterId: CHAR(1), status: 'deceased' },
    ];
    expect(deriveNationRuler(nation, [{ clanId: C(0), leaderCharacterId: CHAR(0) }], characters)).toBe(CHAR(0));
    expect(deriveNationRuler(nation, [{ clanId: C(0), leaderCharacterId: CHAR(1) }], characters)).toBeNull();
    expect(deriveNationRuler(nation, [{ clanId: C(0), leaderCharacterId: null }], characters)).toBeNull();
    expect(deriveNationRuler(nation, [{ clanId: C(1), leaderCharacterId: CHAR(0) }], characters)).toBeNull();
    expect(deriveNationRuler(nation, [{ clanId: C(0), leaderCharacterId: CHAR(2) }], characters)).toBeNull();
  });

  it('emits nation_ruler_changed on vacancy and succession with canonical participants', () => {
    const baseParts = standardTwoNationParts({ nation1LegitimacyBP: 6000, monthIndex: 5 });
    const initialLeader = CHAR(0);
    const newLeader = CHAR(5);
    const baseState = buildWorld({
      ...baseParts,
      characters: [
        ...baseParts.characters,
        { characterId: newLeader, status: 'living' },
      ],
      clanMemberships: [
        ...baseParts.clanMemberships,
        { clanId: C(0), characterId: newLeader, status: 'active' },
      ],
    });
    const noDraw = stubRng();

    const vacantState: NationsStateProjection = {
      ...baseState,
      politics: {
        ...baseState.politics,
        clans: baseState.politics.clans.map((clan) => (clan.clanId === C(0)
          ? { ...clan, leaderCharacterId: null }
          : clan)),
      },
    };
    const vacant = resolveNationsMonth({ state: vacantState, content: CONTENT, rng: noDraw.rng });
    expect(noDraw.calls).toHaveLength(0);
    expect(vacant.events).toHaveLength(1);
    const vacatedEvent = vacant.events[0]!;
    expect(vacatedEvent.type).toBe('nation_ruler_changed');
    expect(vacatedEvent.payload).toEqual({
      nationId: N1,
      previousRulerId: initialLeader,
      rulerId: null,
    });
    expect(vacatedEvent.participants).toEqual([
      { kind: 'character', id: initialLeader },
      { kind: 'nation', id: N1 },
    ]);
    expect(parseDraft(vacatedEvent, 5).type).toBe('nation_ruler_changed');
    const vacantNation = vacant.patch.nations.find((nation) => nation.nationId === N1)!;
    expect(vacantNation.lastKnownRulerId).toBeNull();
    expect(vacantNation.vacantMonths).toBe(1);
    expect(vacantNation.legitimacyBP).toBe(6000 - 300);

    const successionState: NationsStateProjection = {
      ...vacantState,
      clock: { monthIndex: 6 },
      civics: { ...vacantState.civics, nations: vacant.patch.nations },
      politics: {
        ...vacantState.politics,
        clans: vacantState.politics.clans.map((clan) => (clan.clanId === C(0)
          ? { ...clan, leaderCharacterId: newLeader }
          : clan)),
      },
    };
    const succession = resolveNationsMonth({ state: successionState, content: CONTENT, rng: stubRng().rng });
    expect(succession.events).toHaveLength(1);
    const successionEvent = succession.events[0]!;
    expect(successionEvent.type).toBe('nation_ruler_changed');
    expect(successionEvent.payload).toEqual({
      nationId: N1,
      previousRulerId: null,
      rulerId: newLeader,
    });
    expect(parseDraft(successionEvent, 6).type).toBe('nation_ruler_changed');
    const restored = succession.patch.nations.find((nation) => nation.nationId === N1)!;
    expect(restored.lastKnownRulerId).toBe(newLeader);
    expect(restored.vacantMonths).toBe(0);
    expect(restored.legitimacyBP).toBe(5700 + 50);
  });

  it('property: derived ruler equals the current clan leader and every change emits exactly one event', () => {
    const coverage = { changed: 0, vacant: 0, stable: 0 };
    const arbCase = fc.record({
      monthIndex: fc.integer({ min: 0, max: 500 }),
      clanStates: fc.array(
        fc.constantFrom<'present' | 'vacant' | 'dead'>('present', 'vacant', 'dead'),
        { minLength: 1, maxLength: 4 },
      ),
      nationClanIndexes: fc.array(fc.integer({ min: 0, max: 3 }), { minLength: 1, maxLength: 4 }),
      previousRulers: fc.array(fc.constantFrom<'none' | 'leader' | 'other'>('none', 'leader', 'other'), { minLength: 1, maxLength: 4 }),
      vacantMonths: fc.array(fc.integer({ min: 0, max: 20 }), { minLength: 4, maxLength: 4 }),
    });
    fc.assert(
      fc.property(arbCase, (scenario) => {
        const clanCount = scenario.clanStates.length;
        const clans: NationsClan[] = [];
        const characters: NationsCharacter[] = [];
        const clanMemberships: NationsClanMembership[] = [];
        const leaderByClanIndex: (string | null)[] = [];
        scenario.clanStates.forEach((state, index) => {
          const leaderId = CHAR(index);
          if (state === 'present') {
            clans.push({ clanId: C(index), leaderCharacterId: leaderId });
            characters.push({ characterId: leaderId, status: 'living' });
            clanMemberships.push({ clanId: C(index), characterId: leaderId, status: 'active' });
            leaderByClanIndex.push(leaderId);
          } else if (state === 'dead') {
            clans.push({ clanId: C(index), leaderCharacterId: leaderId });
            characters.push({ characterId: leaderId, status: 'deceased' });
            leaderByClanIndex.push(null);
          } else {
            clans.push({ clanId: C(index), leaderCharacterId: null });
            leaderByClanIndex.push(null);
          }
        });
        const extraCharacter = CHAR(50);
        characters.push({ characterId: extraCharacter, status: 'living' });

        const nationCount = scenario.nationClanIndexes.length;
        const settlements = settlementRecords(Array.from({ length: nationCount }, (_, index) => S(index)));
        const nations: CivicsNation[] = scenario.nationClanIndexes.map((rawClanIndex, index) => {
          const clanIndex = rawClanIndex % clanCount;
          const derived = leaderByClanIndex[clanIndex] ?? null;
          const previousKind = scenario.previousRulers[index % scenario.previousRulers.length]!;
          const previous = previousKind === 'leader'
            ? derived
            : previousKind === 'other'
              ? extraCharacter
              : null;
          return nationRecord({
            nationId: formatSequenceId('nation', index + 1),
            members: [S(index)],
            capital: S(index),
            rulingClanId: C(clanIndex),
            legitimacyBP: 6000,
            lastKnownRulerId: previous,
            vacantMonths: scenario.vacantMonths[index % scenario.vacantMonths.length] ?? 0,
          });
        });
        const state = buildWorld({
          settlements,
          nations,
          nextNationSerial: nationCount + 1,
          clans,
          characters,
          clanMemberships,
          monthIndex: scenario.monthIndex,
        });
        const result = resolveNationsMonth({ state, content: CONTENT, rng: stubRng().rng });
        const rulerEvents = result.events.filter((event) => event.type === 'nation_ruler_changed');
        const expectedEvents: NationsEventDraft[] = [];
        for (let index = 0; index < nationCount; index += 1) {
          const nation = nations[index]!;
          const clanIndex = scenario.nationClanIndexes[index]! % clanCount;
          const derived = leaderByClanIndex[clanIndex] ?? null;
          const updated = result.patch.nations.find((entry) => entry.nationId === nation.nationId)!;
          expect(deriveNationRuler(nation, clans, characters)).toBe(derived);
          expect(updated.lastKnownRulerId).toBe(derived);
          expect(updated.vacantMonths).toBe(derived === null ? nation.vacantMonths + 1 : 0);
          if (derived === null) coverage.vacant += 1;
          if (nation.lastKnownRulerId !== derived) {
            coverage.changed += 1;
            const participants: NationsEntityRef[] = [
              ...(nation.lastKnownRulerId === null ? [] : [{ kind: 'character' as const, id: nation.lastKnownRulerId }]),
              ...(derived === null ? [] : [{ kind: 'character' as const, id: derived }]),
              { kind: 'nation' as const, id: nation.nationId },
            ];
            participants.sort((left, right) =>
              compareStableIds(left.kind, right.kind) || compareStableIds(left.id, right.id));
            expectedEvents.push({
              type: 'nation_ruler_changed',
              budgetClass: 'nation_monthly',
              participants,
              payload: {
                nationId: nation.nationId,
                previousRulerId: nation.lastKnownRulerId,
                rulerId: derived,
              },
            });
          } else {
            coverage.stable += 1;
          }
        }
        expect(rulerEvents).toEqual(expectedEvents);
        expect(result.events).toHaveLength(expectedEvents.length);
        for (const event of rulerEvents) parseDraft(event, scenario.monthIndex);
      }),
      { numRuns: 120 },
    );
    expect(coverage.changed).toBeGreaterThan(0);
    expect(coverage.vacant).toBeGreaterThan(0);
    expect(coverage.stable).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Legitimacy
// ---------------------------------------------------------------------------

describe('legitimacy', () => {
  it('pins the frozen monthly legitimacy deltas and clamping bounds', () => {
    const rules = BASE_RULES.legitimacy;
    const base = {
      rulerPresent: true,
      capitalCouncilActive: false,
      censusKnown: false,
      supplyShortage: false,
      campaignLoser: false,
      warWinner: false,
    };
    expect(computeNationLegitimacyDelta({ ...base, rules })).toBe(50);
    expect(computeNationLegitimacyDelta({ ...base, rulerPresent: false, rules })).toBe(-300);
    expect(computeNationLegitimacyDelta({ ...base, capitalCouncilActive: true, rules })).toBe(150);
    expect(computeNationLegitimacyDelta({ ...base, capitalCouncilActive: true, censusKnown: true, rules })).toBe(175);
    expect(computeNationLegitimacyDelta({ ...base, censusKnown: true, rules })).toBe(50);
    expect(computeNationLegitimacyDelta({
      ...base,
      capitalCouncilActive: true,
      censusKnown: true,
      supplyShortage: true,
      campaignLoser: true,
      warWinner: true,
      rules,
    })).toBe(50 + 100 + 25 - 200 - 300 + 200);
    expect(computeNationLegitimacyDelta({
      ...base,
      rulerPresent: false,
      supplyShortage: true,
      campaignLoser: true,
      rules,
    })).toBe(-300 - 200 - 300);
    expect(clampLegitimacy(-500, rules)).toBe(0);
    expect(clampLegitimacy(0, rules)).toBe(0);
    expect(clampLegitimacy(10_250, rules)).toBe(10_000);
    expect(clampLegitimacy(4321, rules)).toBe(4321);
  });

  it('applies capital council, census k-09 and war flags monthly with clamping', () => {
    const councilAtCapital: CivicsInstitution = {
      institutionId: 'shinobi-m6:institution-1',
      blueprintId: COUNCIL_BLUEPRINT,
      settlementId: S(0),
      status: 'active',
      foundedMonthIndex: 0,
      roles: { speaker: CHAR(0) },
      unpaidMonths: 0,
      vacantMonths: 0,
      decliningMonths: 0,
    };
    const councilElsewhere: CivicsInstitution = {
      ...councilAtCapital,
      institutionId: 'shinobi-m6:institution-2',
      settlementId: S(3),
    };
    const parts = standardTwoNationParts({
      nation1LegitimacyBP: 6000,
      knowledge: knowledgeWithKnown([CENSUS_KNOWLEDGE]),
    });
    const state = buildWorld({
      ...parts,
      institutions: [councilAtCapital, councilElsewhere],
    });
    const result = resolveNationsMonth({
      state,
      content: CONTENT,
      rng: stubRng().rng,
      adjustments: [{ nationId: N1, supplyShortage: true, campaignLoser: true, warWinner: true }],
    });
    const n1 = result.patch.nations.find((nation) => nation.nationId === N1)!;
    expect(n1.legitimacyBP).toBe(6000 + 50 + 100 + 25 - 200 - 300 + 200);
    expect(result.events).toEqual([]);

    const highState = buildWorld({
      ...parts,
      nations: parts.nations.map((nation) => (nation.nationId === N1
        ? { ...nation, legitimacyBP: 9900, lastKnownRulerId: CHAR(0) }
        : nation)),
      institutions: [councilAtCapital],
    });
    const high = resolveNationsMonth({
      state: highState,
      content: CONTENT,
      rng: stubRng().rng,
      adjustments: [{ nationId: N1, warWinner: true }],
    });
    expect(high.patch.nations.find((nation) => nation.nationId === N1)!.legitimacyBP).toBe(10_000);

    const lowState = buildWorld({
      ...parts,
      clans: [
        { clanId: C(0), leaderCharacterId: null },
        { clanId: C(1), leaderCharacterId: CHAR(1) },
      ],
      nations: parts.nations.map((nation) => (nation.nationId === N1
        ? { ...nation, legitimacyBP: 100, lastKnownRulerId: CHAR(0) }
        : nation)),
    });
    const low = resolveNationsMonth({
      state: lowState,
      content: CONTENT,
      rng: stubRng(9999).rng,
    });
    expect(low.patch.nations.find((nation) => nation.nationId === N1)!.legitimacyBP).toBe(0);
  });

  it('property: monthly legitimacy equals the clamped sum of the frozen deltas', () => {
    const coverage = { clampedLow: 0, clampedHigh: 0, interior: 0 };
    const arbCase = fc.record({
      baseLegitimacyBP: fc.oneof(
        fc.integer({ min: 0, max: 10_000 }),
        fc.constantFrom(0, 1, 60, 9900, 9999, 10_000),
      ),
      rulerPresent: fc.boolean(),
      capitalCouncilActive: fc.boolean(),
      councilActiveElsewhere: fc.boolean(),
      censusKnown: fc.boolean(),
      supplyShortage: fc.boolean(),
      campaignLoser: fc.boolean(),
      warWinner: fc.boolean(),
    });
    fc.assert(
      fc.property(arbCase, (scenario) => {
        const parts = standardTwoNationParts({ nation1LegitimacyBP: scenario.baseLegitimacyBP });
        const institutions: CivicsInstitution[] = [];
        if (scenario.capitalCouncilActive) {
          institutions.push({
            institutionId: 'shinobi-m6:institution-1',
            blueprintId: COUNCIL_BLUEPRINT,
            settlementId: S(0),
            status: 'active',
            foundedMonthIndex: 0,
            roles: { speaker: CHAR(0) },
            unpaidMonths: 0,
            vacantMonths: 0,
            decliningMonths: 0,
          });
        }
        if (scenario.councilActiveElsewhere) {
          institutions.push({
            institutionId: 'shinobi-m6:institution-2',
            blueprintId: COUNCIL_BLUEPRINT,
            settlementId: S(3),
            status: 'active',
            foundedMonthIndex: 0,
            roles: { speaker: CHAR(1) },
            unpaidMonths: 0,
            vacantMonths: 0,
            decliningMonths: 0,
          });
        }
        const state = buildWorld({
          ...parts,
          institutions,
          knowledge: scenario.censusKnown ? knowledgeWithKnown([CENSUS_KNOWLEDGE]) : baseKnowledge(),
          clans: [
            { clanId: C(0), leaderCharacterId: scenario.rulerPresent ? CHAR(0) : null },
            { clanId: C(1), leaderCharacterId: CHAR(1) },
          ],
        });
        const expectedDelta = computeNationLegitimacyDelta({
          rulerPresent: scenario.rulerPresent,
          capitalCouncilActive: scenario.capitalCouncilActive,
          censusKnown: scenario.censusKnown,
          supplyShortage: scenario.supplyShortage,
          campaignLoser: scenario.campaignLoser,
          warWinner: scenario.warWinner,
          rules: BASE_RULES.legitimacy,
        });
        const explicitDelta =
          (scenario.rulerPresent ? 50 : -300)
          + (scenario.capitalCouncilActive ? 100 : 0)
          + (scenario.capitalCouncilActive && scenario.censusKnown ? 25 : 0)
          - (scenario.supplyShortage ? 200 : 0)
          - (scenario.campaignLoser ? 300 : 0)
          + (scenario.warWinner ? 200 : 0);
        expect(expectedDelta).toBe(explicitDelta);
        const result = resolveNationsMonth({
          state,
          content: CONTENT,
          rng: stubRng(9999).rng,
          adjustments: [{
            nationId: N1,
            supplyShortage: scenario.supplyShortage,
            campaignLoser: scenario.campaignLoser,
            warWinner: scenario.warWinner,
          }],
        });
        const updated = result.patch.nations.find((nation) => nation.nationId === N1)!;
        const raw = scenario.baseLegitimacyBP + explicitDelta;
        const expected = Math.max(0, Math.min(10_000, raw));
        expect(updated.legitimacyBP).toBe(expected);
        expect(updated.legitimacyBP).toBeGreaterThanOrEqual(0);
        expect(updated.legitimacyBP).toBeLessThanOrEqual(10_000);
        if (raw < 0) coverage.clampedLow += 1;
        else if (raw > 10_000) coverage.clampedHigh += 1;
        else coverage.interior += 1;
      }),
      { numRuns: 200 },
    );
    expect(coverage.clampedLow).toBeGreaterThan(0);
    expect(coverage.clampedHigh).toBeGreaterThan(0);
    expect(coverage.interior).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Secession
// ---------------------------------------------------------------------------

describe('secession', () => {
  it('forms a new nation with the holder clan, candidate capital and 5000 legitimacy', () => {
    const state = buildWorld(standardTwoNationParts({
      nation1LegitimacyBP: 2500,
      monthIndex: 10,
    }));
    const stub = stubRng(0);
    const result = resolveNationsMonth({ state, content: CONTENT, rng: stub.rng });

    expect(stub.calls).toEqual([{ streamName: M6_RNG_STREAMS.secession, maxExclusive: 10_000 }]);
    expect(result.patch.nextNationSerial).toBe(4);
    expect(result.patch.nations).toHaveLength(3);
    expect(result.economyOperations).toEqual([]);
    const formed = result.patch.nations.find((nation) => nation.nationId === N3)!;
    expect(formed).toEqual({
      nationId: N3,
      capitalSettlementId: S(1),
      memberSettlementIds: [S(1)],
      rulingClanId: C(1),
      legitimacyBP: 5000,
      lastKnownRulerId: CHAR(1),
      vacantMonths: 0,
      foundedMonthIndex: 10,
      lastSecessionMonthIndex: null,
    });
    const parent = result.patch.nations.find((nation) => nation.nationId === N1)!;
    expect(parent.memberSettlementIds).toEqual([S(0), S(2)]);
    expect(parent.capitalSettlementId).toBe(S(0));
    expect(parent.lastSecessionMonthIndex).toBe(10);
    expect(parent.legitimacyBP).toBe(2550);
    expect(result.events.map((event) => event.type)).toEqual(['nation_formed', 'settlement_nation_changed']);
    const formedEvent = result.events[0]!;
    expect(formedEvent.type).toBe('nation_formed');
    if (formedEvent.type === 'nation_formed') {
      expect(formedEvent.payload).toEqual({
        nationId: N3,
        capitalSettlementId: S(1),
        rulingClanId: C(1),
        memberSettlementIds: [S(1)],
        reason: 'secession',
      });
    }
    expect(formedEvent.participants).toEqual([
      { kind: 'clan', id: C(1) },
      { kind: 'nation', id: N3 },
      { kind: 'settlement', id: S(1) },
    ]);
    const changedEvent = result.events[1]!;
    expect(changedEvent.type).toBe('settlement_nation_changed');
    if (changedEvent.type === 'settlement_nation_changed') {
      expect(changedEvent.payload).toEqual({
        settlementId: S(1),
        fromNationId: N1,
        toNationId: N3,
        reason: 'secession',
      });
    }
    expect(changedEvent.participants).toEqual([
      { kind: 'nation', id: N1 },
      { kind: 'nation', id: N3 },
      { kind: 'settlement', id: S(1) },
    ]);
    for (const event of result.events) parseDraft(event, 10);
    assertPartitionInvariants({
      settlements: state.economy.settlements,
      nations: result.patch.nations,
      clans: state.politics.clans,
    });
  });

  it('does nothing when the draw fails, while still consuming exactly one eligible draw', () => {
    const state = buildWorld(standardTwoNationParts({ nation1LegitimacyBP: 2500, monthIndex: 10 }));
    const stub = stubRng(800);
    const result = resolveNationsMonth({ state, content: CONTENT, rng: stub.rng });
    expect(stub.calls).toHaveLength(1);
    expect(result.patch.nations).toHaveLength(2);
    expect(result.patch.nextNationSerial).toBe(3);
    expect(result.events).toEqual([]);
  });

  it('pins the 3000 / k-10 2000 thresholds and the 24-month nation cooldown boundaries', () => {
    const probe = (options: {
      readonly postLegitimacy: number;
      readonly lawCodes?: boolean;
      readonly monthIndex?: number;
      readonly lastSecessionMonthIndex?: number | null;
      readonly draw?: number;
    }) => {
      const monthIndex = options.monthIndex ?? 100;
      const base = standardTwoNationParts({
        nation1LegitimacyBP: options.postLegitimacy - 50,
        lastSecessionMonthIndex: options.lastSecessionMonthIndex === undefined
          ? null
          : options.lastSecessionMonthIndex,
        knowledge: options.lawCodes ? knowledgeWithKnown([LAW_CODES_KNOWLEDGE]) : baseKnowledge(),
        monthIndex,
      });
      const state = buildWorld(base);
      const stub = stubRng(options.draw ?? 0);
      const result = resolveNationsMonth({ state, content: CONTENT, rng: stub.rng });
      return { result, stub, monthIndex };
    };

    expect(probe({ postLegitimacy: 3000 }).result.patch.nations).toHaveLength(2);
    expect(probe({ postLegitimacy: 2999 }).result.patch.nations).toHaveLength(3);
    expect(probe({ postLegitimacy: 2500, lawCodes: true }).result.patch.nations).toHaveLength(2);
    expect(probe({ postLegitimacy: 2000, lawCodes: true }).result.patch.nations).toHaveLength(2);
    expect(probe({ postLegitimacy: 1999, lawCodes: true }).result.patch.nations).toHaveLength(3);
    expect(probe({ postLegitimacy: 2500, draw: 799 }).result.patch.nations).toHaveLength(3);
    expect(probe({ postLegitimacy: 2500, draw: 800 }).result.patch.nations).toHaveLength(2);

    const month = 100;
    const recent = probe({ postLegitimacy: 2000, monthIndex: month, lastSecessionMonthIndex: month - 23 });
    expect(recent.result.patch.nations).toHaveLength(2);
    expect(recent.stub.calls).toHaveLength(0);
    const expired = probe({ postLegitimacy: 2000, monthIndex: month, lastSecessionMonthIndex: month - 24 });
    expect(expired.result.patch.nations).toHaveLength(3);
    expect(expired.stub.calls).toHaveLength(1);

    expect(computeSecessionThresholdBP(false, BASE_RULES.secession)).toBe(3000);
    expect(computeSecessionThresholdBP(true, BASE_RULES.secession)).toBe(2000);
  });

  it('skips ineligible candidates without drawing and draws eligible candidates in stable ID order', () => {
    const parts = standardTwoNationParts({ nation1LegitimacyBP: 2500, monthIndex: 10 });
    // nation-2 also gets an eligible non-capital candidate (S4 holder in clan C(0) whose leader is alive)
    const state = buildWorld({
      ...parts,
      clans: [
        ...parts.clans,
        { clanId: C(2), leaderCharacterId: CHAR(3) },
      ],
      characters: [
        ...parts.characters,
        { characterId: CHAR(3), status: 'living' },
        { characterId: CHAR(4), status: 'living' },
      ],
      clanMemberships: [
        ...parts.clanMemberships,
        { clanId: C(2), characterId: CHAR(3), status: 'active' },
        { clanId: C(0), characterId: CHAR(4), status: 'active' },
      ],
      officeHolders: { [S(1)]: CHAR(2), [S(4)]: CHAR(4) },
      nations: parts.nations.map((nation) => (nation.nationId === N2
        ? { ...nation, legitimacyBP: 2500 }
        : nation)),
    });
    // Nation 1 leaders: both present, legitimacy +50 => N1 2550, N2 2550 < 3000.
    // First candidate: N1's S1 (smallest settlement ID among eligible). Its draw fails with 850;
    // second candidate: N2's S4 succeeds with 100.
    const stub = stubRng(850, 100);
    const result = resolveNationsMonth({ state, content: CONTENT, rng: stub.rng });
    expect(stub.calls).toHaveLength(2);
    const formed = result.patch.nations.find((nation) => nation.nationId === N3)!;
    expect(formed.capitalSettlementId).toBe(S(4));
    expect(formed.rulingClanId).toBe(C(0));
    const n2 = result.patch.nations.find((nation) => nation.nationId === N2)!;
    expect(n2.memberSettlementIds).toEqual([S(3), S(5)]);
    expect(n2.lastSecessionMonthIndex).toBe(10);

    // At most one secession per month: even when the first draw succeeds, the second candidate is not drawn.
    const single = stubRng(0, 0);
    const oneOnly = resolveNationsMonth({ state, content: CONTENT, rng: single.rng });
    expect(single.calls).toHaveLength(1);
    expect(oneOnly.patch.nations).toHaveLength(3);
    expect(oneOnly.patch.nations.find((nation) => nation.nationId === N3)!.capitalSettlementId).toBe(S(1));
  });

  it('rejects a candidate inside the injected war-front cooldown set', () => {
    const state = buildWorld(standardTwoNationParts({ nation1LegitimacyBP: 2500, monthIndex: 10 }));
    const stub = stubRng(0);
    const result = resolveNationsMonth({
      state,
      content: CONTENT,
      rng: stub.rng,
      warFrontCooldownSettlementIds: [S(1)],
    });
    expect(stub.calls).toHaveLength(0);
    expect(result.patch.nations).toHaveLength(2);
    expect(result.events).toEqual([]);
  });

  it('rejects candidates with a vacant office, a dead/absent holder or a dead holder-clan leader', () => {
    const base = standardTwoNationParts({ nation1LegitimacyBP: 2500, monthIndex: 10 });
    const variants: WorldParts[] = [
      { ...base, officeHolders: {} },
      { ...base, officeHolders: { [S(1)]: CHAR(2) }, characters: base.characters.map((character) => (character.characterId === CHAR(2) ? { ...character, status: 'deceased' as const } : character)) },
      {
        ...base,
        clanMemberships: base.clanMemberships.map((membership) => (membership.characterId === CHAR(2) ? { ...membership, status: 'inactive' as const } : membership)),
      },
      {
        ...base,
        clans: [...base.clans, { clanId: C(2), leaderCharacterId: CHAR(7) }],
        characters: [...base.characters, { characterId: CHAR(7), status: 'deceased' as const }],
        clanMemberships: [
          ...base.clanMemberships.filter((membership) => membership.characterId !== CHAR(2)),
          { clanId: C(2), characterId: CHAR(2), status: 'active' as const },
        ],
      },
    ];
    for (const parts of variants) {
      const stub = stubRng(0);
      const result = resolveNationsMonth({ state: buildWorld(parts), content: CONTENT, rng: stub.rng });
      expect(stub.calls).toHaveLength(0);
      expect(result.patch.nations).toHaveLength(2);
      expect(result.events).toEqual([]);
    }
  });

  it('property: boundary conditions decide whether a secession occurs, without empty nations or dangling members', () => {
    const coverage = {
      success: 0,
      memberTooFew: 0,
      capital: 0,
      legitimacy: 0,
      sameClan: 0,
      holderDead: 0,
      noActiveMembership: 0,
      leaderNotAlive: 0,
      cooldown: 0,
      warFront: 0,
      drawFail: 0,
    };
    const mostlyTrue = fc.integer({ min: 0, max: 3 }).map((value) => value !== 0);
    const mostlyFalse = fc.integer({ min: 0, max: 3 }).map((value) => value === 0);
    const arbCase = fc.record({
      memberCount: fc.integer({ min: 1, max: 4 }),
      candidateIsCapital: mostlyFalse,
      postLegitimacy: fc.oneof(fc.integer({ min: 50, max: 1900 }), fc.integer({ min: 50, max: 3400 })),
      lawCodesKnown: fc.boolean(),
      sameClan: mostlyFalse,
      holderClanLeader: fc.constantFrom<'present' | 'vacant' | 'dead'>('present', 'present', 'present', 'vacant', 'dead'),
      holderLiving: mostlyTrue,
      holderActiveMembership: mostlyTrue,
      cooldown: fc.constantFrom<'never' | 'recent' | 'expired'>('never', 'never', 'expired', 'expired', 'recent'),
      warFront: mostlyFalse,
      drawPass: mostlyTrue,
      monthIndex: fc.integer({ min: 24, max: 500 }),
    });
    fc.assert(
      fc.property(arbCase, (scenario) => {
        const candidateSettlement = S(0);
        const memberIds = Array.from({ length: scenario.memberCount }, (_, index) => S(index));
        const candidateIsCapital = scenario.memberCount === 1 ? true : scenario.candidateIsCapital;
        const capitalId = candidateIsCapital ? candidateSettlement : memberIds[1]!;
        const otherSettlement = S(9);
        const settlements = settlementRecords([...memberIds, otherSettlement]);
        const rulingClanId = C(0);
        const holderClanId = scenario.sameClan ? C(0) : C(1);
        const holderCharacter = CHAR(5);
        const holderClanLeaderState = scenario.sameClan ? 'present' : scenario.holderClanLeader;
        const clans: NationsClan[] = [
          { clanId: C(0), leaderCharacterId: CHAR(0) },
          {
            clanId: C(1),
            leaderCharacterId: holderClanLeaderState === 'vacant' ? null : CHAR(3),
          },
          { clanId: C(2), leaderCharacterId: CHAR(1) },
        ];
        const characters: NationsCharacter[] = [
          { characterId: CHAR(0), status: 'living' },
          { characterId: CHAR(1), status: 'living' },
          { characterId: CHAR(3), status: holderClanLeaderState === 'present' ? 'living' : 'deceased' },
          { characterId: holderCharacter, status: scenario.holderLiving ? 'living' : 'deceased' },
        ];
        const clanMemberships: NationsClanMembership[] = [
          { clanId: C(0), characterId: CHAR(0), status: 'active' },
          { clanId: C(2), characterId: CHAR(1), status: 'active' },
          {
            clanId: holderClanId,
            characterId: holderCharacter,
            status: scenario.holderActiveMembership ? 'active' : 'inactive',
          },
        ];
        const lastSecessionMonthIndex = scenario.cooldown === 'never'
          ? null
          : scenario.cooldown === 'recent'
            ? scenario.monthIndex - 23
            : scenario.monthIndex - 24;
        const nations: CivicsNation[] = [
          nationRecord({
            nationId: N1,
            members: memberIds,
            capital: capitalId,
            rulingClanId,
            legitimacyBP: scenario.postLegitimacy - 50,
            lastKnownRulerId: CHAR(0),
            lastSecessionMonthIndex,
          }),
          nationRecord({
            nationId: N2,
            members: [otherSettlement],
            capital: otherSettlement,
            rulingClanId: C(2),
            legitimacyBP: 6000,
            lastKnownRulerId: CHAR(1),
          }),
        ];
        const state = buildWorld({
          settlements,
          nations,
          nextNationSerial: 3,
          clans,
          characters,
          clanMemberships,
          officeHolders: { [candidateSettlement]: holderCharacter },
          knowledge: scenario.lawCodesKnown ? knowledgeWithKnown([LAW_CODES_KNOWLEDGE]) : baseKnowledge(),
          monthIndex: scenario.monthIndex,
        });
        const drawValue = scenario.drawPass ? 799 : 800;
        const stub = stubRng(drawValue);
        const result = resolveNationsMonth({
          state,
          content: CONTENT,
          rng: stub.rng,
          warFrontCooldownSettlementIds: scenario.warFront ? [candidateSettlement] : [],
        });

        const threshold = scenario.lawCodesKnown ? 2000 : 3000;
        const memberTooFew = scenario.memberCount < 2;
        const atCapital = candidateIsCapital;
        const legitimacyFails = scenario.postLegitimacy >= threshold;
        const sameClanFails = scenario.sameClan;
        const holderDead = !scenario.holderLiving;
        const noActiveMembership = !scenario.holderActiveMembership;
        const leaderNotAlive = holderClanLeaderState !== 'present';
        const cooldownFails = scenario.cooldown === 'recent';
        const warFrontFails = scenario.warFront;
        const drawFails = drawValue >= 800;
        const eligible = !memberTooFew && !atCapital && !legitimacyFails && !sameClanFails
          && !holderDead && !noActiveMembership && !leaderNotAlive && !cooldownFails && !warFrontFails;
        const expectedSecession = eligible && !drawFails;

        if (expectedSecession) coverage.success += 1;
        if (memberTooFew) coverage.memberTooFew += 1;
        if (atCapital) coverage.capital += 1;
        if (legitimacyFails) coverage.legitimacy += 1;
        if (sameClanFails) coverage.sameClan += 1;
        if (holderDead) coverage.holderDead += 1;
        if (noActiveMembership) coverage.noActiveMembership += 1;
        if (leaderNotAlive) coverage.leaderNotAlive += 1;
        if (cooldownFails) coverage.cooldown += 1;
        if (warFrontFails) coverage.warFront += 1;
        if (eligible && drawFails) coverage.drawFail += 1;

        expect(stub.calls).toHaveLength(eligible ? 1 : 0);
        expect(result.patch.nations).toHaveLength(expectedSecession ? 3 : 2);
        expect(result.patch.nextNationSerial).toBe(expectedSecession ? 4 : 3);
        expect(result.events).toHaveLength(expectedSecession ? 2 : 0);
        if (expectedSecession) {
          const formed = result.patch.nations.find((nation) => nation.nationId === N3)!;
          expect(formed.capitalSettlementId).toBe(candidateSettlement);
          expect(formed.memberSettlementIds).toEqual([candidateSettlement]);
          expect(formed.rulingClanId).toBe(holderClanId);
          expect(formed.legitimacyBP).toBe(5000);
          expect(formed.foundedMonthIndex).toBe(scenario.monthIndex);
          expect(formed.lastKnownRulerId).toBe(CHAR(3));
          const parent = result.patch.nations.find((nation) => nation.nationId === N1)!;
          expect(parent.memberSettlementIds).not.toContain(candidateSettlement);
          expect(parent.memberSettlementIds.length).toBeGreaterThan(0);
          expect(parent.lastSecessionMonthIndex).toBe(scenario.monthIndex);
          expect(result.events.map((event) => event.type)).toEqual(['nation_formed', 'settlement_nation_changed']);
          for (const event of result.events) parseDraft(event, scenario.monthIndex);
        }
        assertPartitionInvariants({
          settlements: state.economy.settlements,
          nations: result.patch.nations,
          clans: state.politics.clans,
        });
      }),
      { numRuns: 1500 },
    );
    expect(coverage.success).toBeGreaterThan(0);
    for (const count of Object.values(coverage)) expect(count).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Conquest, dissolution and founding membership
// ---------------------------------------------------------------------------

describe('resolveConquest', () => {
  it('replaces a conquered capital by the largest remaining population, ties by smallest ID', () => {
    const parts = standardTwoNationParts({ monthIndex: 10 });
    const state = buildWorld({
      ...parts,
      settlements: settlementRecords([S(0), S(1), S(2), S(3), S(4)], [500, 100, 900, 400, 400]),
      nations: [
        nationRecord({ nationId: N1, members: [S(0), S(1), S(2)], capital: S(0), rulingClanId: C(0), lastKnownRulerId: CHAR(0) }),
        nationRecord({ nationId: N2, members: [S(3), S(4)], capital: S(3), rulingClanId: C(1), lastKnownRulerId: CHAR(1) }),
      ],
    });
    const result = resolveConquest({ state, settlementId: S(0), winnerNationId: N2 });
    const owner = result.patch.nations.find((nation) => nation.nationId === N1)!;
    expect(owner.memberSettlementIds).toEqual([S(1), S(2)]);
    expect(owner.capitalSettlementId).toBe(S(2));
    const winner = result.patch.nations.find((nation) => nation.nationId === N2)!;
    expect(winner.memberSettlementIds).toEqual([S(0), S(3), S(4)]);
    expect(winner.capitalSettlementId).toBe(S(3));
    expect(result.events.map((event) => event.type)).toEqual(['settlement_nation_changed']);
    expect(result.events[0]!.payload).toEqual({
      settlementId: S(0),
      fromNationId: N1,
      toNationId: N2,
      reason: 'conquest',
    });
    expect(parseDraft(result.events[0]!, 10).type).toBe('settlement_nation_changed');
    expect(result.economyOperations).toEqual([]);

    const tieState = buildWorld({
      ...parts,
      settlements: settlementRecords([S(0), S(1), S(2), S(3), S(4)], [500, 900, 900, 400, 400]),
    });
    const tie = resolveConquest({ state: tieState, settlementId: S(0), winnerNationId: N2 });
    expect(tie.patch.nations.find((nation) => nation.nationId === N1)!.capitalSettlementId).toBe(S(1));
  });

  it('keeps the capital when a non-capital settlement is conquered', () => {
    const state = buildWorld(standardTwoNationParts());
    const result = resolveConquest({ state, settlementId: S(1), winnerNationId: N2 });
    const owner = result.patch.nations.find((nation) => nation.nationId === N1)!;
    expect(owner.capitalSettlementId).toBe(S(0));
    expect(owner.memberSettlementIds).toEqual([S(0), S(2)]);
    expect(result.events).toHaveLength(1);
  });

  it('annexes a whole nation when its last settlement is conquered', () => {
    const state = buildWorld({
      settlements: settlementRecords([S(0), S(3), S(4)]),
      nations: [
        nationRecord({ nationId: N1, members: [S(0)], capital: S(0), rulingClanId: C(0), lastKnownRulerId: CHAR(0) }),
        nationRecord({ nationId: N2, members: [S(3), S(4)], capital: S(3), rulingClanId: C(1), lastKnownRulerId: CHAR(1) }),
      ],
      nextNationSerial: 3,
      clans: [
        { clanId: C(0), leaderCharacterId: CHAR(0) },
        { clanId: C(1), leaderCharacterId: CHAR(1) },
      ],
      characters: [
        { characterId: CHAR(0), status: 'living' },
        { characterId: CHAR(1), status: 'living' },
      ],
      clanMemberships: [
        { clanId: C(0), characterId: CHAR(0), status: 'active' },
        { clanId: C(1), characterId: CHAR(1), status: 'active' },
      ],
      monthIndex: 12,
    });
    const result = resolveConquest({ state, settlementId: S(0), winnerNationId: N2 });
    expect(result.patch.nations.map((nation) => nation.nationId)).toEqual([N2]);
    expect(result.patch.nations[0]!.memberSettlementIds).toEqual([S(0), S(3), S(4)]);
    expect(result.patch.nextNationSerial).toBe(3);
    expect(result.events.map((event) => event.type)).toEqual(['settlement_nation_changed', 'nation_dissolved']);
    expect(result.events[1]!.payload).toEqual({ nationId: N1, reason: 'annexed' });
    for (const event of result.events) parseDraft(event, 12);
  });

  it('is a no-op for an unknown settlement, unknown winner or same owner as winner', () => {
    const state = buildWorld(standardTwoNationParts());
    for (const input of [
      { settlementId: 'shinobi-m3:settlement-unknown', winnerNationId: N2 },
      { settlementId: S(1), winnerNationId: 'nation_000099' },
      { settlementId: S(1), winnerNationId: N1 },
    ]) {
      const result = resolveConquest({ state, ...input });
      expect(result.patch.nations).toEqual(state.civics.nations);
      expect(result.patch.nextNationSerial).toBe(3);
      expect(result.events).toEqual([]);
      expect(result.economyOperations).toEqual([]);
    }
  });

  it('property: conquest preserves one-owner-per-settlement and the capital rule', () => {
    const coverage = { capitalReassigned: 0, capitalKept: 0, annexed: 0, tieBreak: 0 };
    const arbCase = fc.record({
      ownerMemberCount: fc.integer({ min: 1, max: 5 }),
      capitalIndex: fc.integer({ min: 0, max: 4 }),
      targetIndex: fc.integer({ min: 0, max: 4 }),
      ownerPopulations: fc.array(fc.oneof(fc.integer({ min: 0, max: 2 }), fc.integer({ min: 0, max: 1000 })), { minLength: 5, maxLength: 5 }),
      allOwnerPopulationsEqual: fc.boolean(),
      winnerMemberCount: fc.integer({ min: 1, max: 3 }),
      winnerPopulations: fc.array(fc.integer({ min: 0, max: 1000 }), { minLength: 3, maxLength: 3 }),
    });
    fc.assert(
      fc.property(arbCase, (scenario) => {
        const ownerIds = Array.from({ length: scenario.ownerMemberCount }, (_, index) => S(index));
        const winnerIds = Array.from({ length: scenario.winnerMemberCount }, (_, index) => W(index));
        const capitalId = ownerIds[scenario.capitalIndex % ownerIds.length]!;
        const targetId = ownerIds[scenario.targetIndex % ownerIds.length]!;
        const ownerPopulations = scenario.allOwnerPopulationsEqual
          ? ownerIds.map(() => 400)
          : ownerIds.map((_, index) => scenario.ownerPopulations[index % scenario.ownerPopulations.length]!);
        const settlements = settlementRecords(
          [...ownerIds, ...winnerIds],
          [...ownerPopulations,
            ...winnerIds.map((_, index) => scenario.winnerPopulations[index % scenario.winnerPopulations.length]!)],
        );
        const state = buildWorld({
          settlements,
          nations: [
            nationRecord({
              nationId: N1,
              members: ownerIds,
              capital: capitalId,
              rulingClanId: C(0),
              legitimacyBP: 5000,
              lastKnownRulerId: CHAR(0),
            }),
            nationRecord({
              nationId: N2,
              members: winnerIds,
              capital: winnerIds[0]!,
              rulingClanId: C(1),
              legitimacyBP: 5000,
              lastKnownRulerId: CHAR(1),
            }),
          ],
          nextNationSerial: 3,
          clans: [
            { clanId: C(0), leaderCharacterId: CHAR(0) },
            { clanId: C(1), leaderCharacterId: CHAR(1) },
          ],
          characters: [
            { characterId: CHAR(0), status: 'living' },
            { characterId: CHAR(1), status: 'living' },
          ],
          clanMemberships: [
            { clanId: C(0), characterId: CHAR(0), status: 'active' },
            { clanId: C(1), characterId: CHAR(1), status: 'active' },
          ],
          monthIndex: 20,
        });
        const result = resolveConquest({ state, settlementId: targetId, winnerNationId: N2 });
        const remaining = ownerIds.filter((id) => id !== targetId);
        const ownerAfter = result.patch.nations.find((nation) => nation.nationId === N1);
        const winnerAfter = result.patch.nations.find((nation) => nation.nationId === N2)!;
        expect(winnerAfter.memberSettlementIds).toContain(targetId);
        expect(winnerAfter.memberSettlementIds).toEqual([...new Set([...winnerIds, targetId])].sort(compareStableIds));
        expect(winnerAfter.capitalSettlementId).toBe(winnerIds[0]);
        if (remaining.length === 0) {
          coverage.annexed += 1;
          expect(ownerAfter).toBeUndefined();
          expect(result.events.map((event) => event.type)).toEqual(['settlement_nation_changed', 'nation_dissolved']);
          expect(result.events[1]!.payload).toEqual({ nationId: N1, reason: 'annexed' });
        } else {
          expect(ownerAfter).toBeDefined();
          expect(ownerAfter!.memberSettlementIds).toEqual(remaining);
          let expectedCapital = capitalId;
          if (targetId === capitalId) {
            coverage.capitalReassigned += 1;
            const populationOf = (id: string) => settlements.find((entry) => entry.settlementId === id)!.population;
            const maxPopulation = Math.max(...remaining.map(populationOf));
            const tied = remaining.filter((id) => populationOf(id) === maxPopulation).sort(compareStableIds);
            if (tied.length > 1) coverage.tieBreak += 1;
            expectedCapital = tied[0]!;
          } else {
            coverage.capitalKept += 1;
          }
          expect(ownerAfter!.capitalSettlementId).toBe(expectedCapital);
          expect(ownerAfter!.memberSettlementIds).toContain(ownerAfter!.capitalSettlementId);
          expect(result.events.map((event) => event.type)).toEqual(['settlement_nation_changed']);
        }
        expect(result.events[0]!.payload).toEqual({
          settlementId: targetId,
          fromNationId: N1,
          toNationId: N2,
          reason: 'conquest',
        });
        for (const event of result.events) parseDraft(event, 20);
        assertPartitionInvariants({
          settlements,
          nations: result.patch.nations,
          clans: state.politics.clans,
        });
      }),
      { numRuns: 250 },
    );
    expect(coverage.capitalReassigned).toBeGreaterThan(0);
    expect(coverage.capitalKept).toBeGreaterThan(0);
    expect(coverage.annexed).toBeGreaterThan(0);
    expect(coverage.tieBreak).toBeGreaterThan(0);
  });

  it('dissolves empty nations with no_settlements at the monthly stage', () => {
    const parts = standardTwoNationParts({ nation1LegitimacyBP: 6000, monthIndex: 15 });
    const state = buildWorld({
      ...parts,
      nations: [
        ...parts.nations,
        nationRecord({
          nationId: N3,
          members: [],
          capital: S(9),
          rulingClanId: C(0),
          legitimacyBP: 4000,
          lastKnownRulerId: CHAR(0),
        }),
      ],
      nextNationSerial: 4,
    });
    const result = resolveNationsMonth({ state, content: CONTENT, rng: stubRng().rng });
    expect(result.patch.nations.map((nation) => nation.nationId)).toEqual([N1, N2]);
    const dissolved = result.events.filter((event) => event.type === 'nation_dissolved');
    expect(dissolved).toHaveLength(1);
    expect(dissolved[0]!.payload).toEqual({ nationId: N3, reason: 'no_settlements' });
    expect(dissolved[0]!.participants).toEqual([{ kind: 'nation', id: N3 }]);
    expect(parseDraft(dissolved[0]!, 15).type).toBe('nation_dissolved');
  });
});

describe('assignSettlementToNation (founding nation-side update)', () => {
  it('assigns an unowned settlement once, keeping members sorted, and rejects double ownership', () => {
    const nations = [
      nationRecord({ nationId: N1, members: [S(0), S(2)], rulingClanId: C(0) }),
      nationRecord({ nationId: N2, members: [S(3)], rulingClanId: C(1) }),
    ];
    const added = assignSettlementToNation({ nations, nationId: N1, settlementId: S(1) });
    expect(added.assigned).toBe(true);
    expect(added.nations.find((nation) => nation.nationId === N1)!.memberSettlementIds).toEqual([S(0), S(1), S(2)]);
    expect(added.nations.find((nation) => nation.nationId === N2)!.memberSettlementIds).toEqual([S(3)]);

    const duplicate = assignSettlementToNation({ nations, nationId: N2, settlementId: S(2) });
    expect(duplicate.assigned).toBe(false);
    expect(duplicate.nations).toEqual(nations);

    const alreadyThere = assignSettlementToNation({ nations, nationId: N1, settlementId: S(0) });
    expect(alreadyThere.assigned).toBe(false);
    expect(alreadyThere.nations).toEqual(nations);

    const unknownNation = assignSettlementToNation({ nations, nationId: 'nation_000099', settlementId: S(8) });
    expect(unknownNation.assigned).toBe(false);
    expect(unknownNation.nations).toEqual(nations);
  });
});

// ---------------------------------------------------------------------------
// Property 1: arbitrary event sequences keep a complete, disjoint partition
// ---------------------------------------------------------------------------

describe('property: arbitrary nation event sequences', () => {
  it('every settlement belongs to exactly one non-empty active nation after arbitrary operations', () => {
    const coverage = { months: 0, secessions: 0, conquestChanges: 0, foundings: 0, annexations: 0 };

    interface RuntimeWorld {
      monthIndex: number;
      settlements: { settlementId: string; provinceId: string; population: number }[];
      nations: CivicsNation[];
      nextNationSerial: number;
      clans: NationsClan[];
      characters: NationsCharacter[];
      clanMemberships: NationsClanMembership[];
      officeHolders: Record<string, string | null>;
      knowledge: CivicsKnowledge[];
      institutions: CivicsInstitution[];
      villages: CivicsVillage[];
      wars: CivicsWar[];
      truces: CivicsTruce[];
      seenNationIds: Set<string>;
      foundSerial: number;
    }

    const toState = (world: RuntimeWorld): NationsStateProjection => buildWorld({
      settlements: world.settlements,
      nations: world.nations,
      nextNationSerial: world.nextNationSerial,
      clans: world.clans,
      characters: world.characters,
      clanMemberships: world.clanMemberships,
      officeHolders: world.officeHolders,
      institutions: world.institutions,
      knowledge: world.knowledge,
      villages: world.villages,
      wars: world.wars,
      truces: world.truces,
      monthIndex: world.monthIndex,
    });

    const worldSeedArb = fc.integer({ min: 2, max: 5 }).chain((nationCount) =>
      fc.integer({ min: nationCount, max: 10 }).chain((settlementCount) =>
        fc.record({
          nationCount: fc.constant(nationCount),
          settlementCount: fc.constant(settlementCount),
          extraAssignments: fc.array(
            fc.integer({ min: 0, max: nationCount - 1 }),
            { minLength: settlementCount - nationCount, maxLength: settlementCount - nationCount },
          ),
          populations: fc.array(fc.integer({ min: 0, max: 5000 }), {
            minLength: settlementCount,
            maxLength: settlementCount,
          }),
          leaderStates: fc.array(
            fc.constantFrom<'present' | 'vacant' | 'dead'>('present', 'vacant', 'dead'),
            { minLength: nationCount + 1, maxLength: nationCount + 1 },
          ),
          holderClanIndexes: fc.array(fc.integer({ min: 0, max: nationCount }), {
            minLength: settlementCount,
            maxLength: settlementCount,
          }),
          nationLegitimacies: fc.array(fc.integer({ min: 0, max: 7000 }), {
            minLength: nationCount,
            maxLength: nationCount,
          }),
          cooldowns: fc.array(
            fc.constantFrom<'none' | 'recent' | 'expired'>('none', 'recent', 'expired'),
            { minLength: nationCount, maxLength: nationCount },
          ),
          monthOffset: fc.integer({ min: 0, max: 5 }),
          serialOffset: fc.integer({ min: 0, max: 3 }),
        }),
      ),
    );

    const arbOp = fc.oneof(
      fc.record({
        kind: fc.constant('month' as const),
        probabilityBP: fc.constantFrom(200, 800, 4000, 10_000),
        flags: fc.array(fc.record({
          nationIndex: fc.integer({ min: 0, max: 5 }),
          shortage: fc.boolean(),
          loser: fc.boolean(),
          winner: fc.boolean(),
        }), { maxLength: 4 }),
        warFrontIndexes: fc.array(fc.integer({ min: 0, max: 9 }), { maxLength: 2 }),
      }),
      fc.record({
        kind: fc.constant('conquest' as const),
        settlementIndex: fc.integer({ min: 0, max: 9 }),
        winnerIndex: fc.integer({ min: 0, max: 5 }),
      }),
      fc.record({
        kind: fc.constant('found' as const),
        nationIndex: fc.integer({ min: 0, max: 5 }),
      }),
    );

    const arbRun = fc.tuple(
      worldSeedArb,
      fc.string({ minLength: 1, maxLength: 24 }),
      fc.array(arbOp, { minLength: 1, maxLength: 10 }),
    );

    fc.assert(
      fc.property(arbRun, ([seedSpec, rngSeed, ops]) => {
        const nationCount = seedSpec.nationCount;
        const settlementCount = seedSpec.settlementCount;
        const clanCount = nationCount + 1;
        const clans: NationsClan[] = [];
        const characters: NationsCharacter[] = [];
        const clanMemberships: NationsClanMembership[] = [];
        const leaderByClan: (string | null)[] = [];
        for (let index = 0; index < clanCount; index += 1) {
          const leaderState = seedSpec.leaderStates[index]!;
          const leaderId = CHAR(index);
          if (leaderState === 'present') {
            clans.push({ clanId: C(index), leaderCharacterId: leaderId });
            characters.push({ characterId: leaderId, status: 'living' });
            clanMemberships.push({ clanId: C(index), characterId: leaderId, status: 'active' });
            leaderByClan.push(leaderId);
          } else if (leaderState === 'dead') {
            clans.push({ clanId: C(index), leaderCharacterId: leaderId });
            characters.push({ characterId: leaderId, status: 'deceased' });
            leaderByClan.push(null);
          } else {
            clans.push({ clanId: C(index), leaderCharacterId: null });
            leaderByClan.push(null);
          }
        }
        const settlementIds = Array.from({ length: settlementCount }, (_, index) => S(index));
        const officeHolders: Record<string, string | null> = {};
        const membersByNation: string[][] = Array.from({ length: nationCount }, () => []);
        for (let index = 0; index < settlementCount; index += 1) {
          const holderId = CHAR(100 + index);
          characters.push({ characterId: holderId, status: 'living' });
          officeHolders[settlementIds[index]!] = holderId;
          const holderClanIndex = seedSpec.holderClanIndexes[index]! % clanCount;
          clanMemberships.push({ clanId: C(holderClanIndex), characterId: holderId, status: 'active' });
          const nationIndex = index < nationCount
            ? index
            : seedSpec.extraAssignments[index - nationCount]!;
          membersByNation[nationIndex]!.push(settlementIds[index]!);
        }
        const startMonth = 100 + seedSpec.monthOffset;
        const nations: CivicsNation[] = membersByNation.map((members, index) => {
          const cooldown = seedSpec.cooldowns[index]!;
          return nationRecord({
            nationId: formatSequenceId('nation', index + 1),
            members,
            capital: [...members].sort(compareStableIds)[0]!,
            rulingClanId: C(index),
            legitimacyBP: seedSpec.nationLegitimacies[index]!,
            lastKnownRulerId: leaderByClan[index] ?? null,
            lastSecessionMonthIndex: cooldown === 'none'
              ? null
              : cooldown === 'recent'
                ? startMonth - 23
                : startMonth - 24,
          });
        });
        const world: RuntimeWorld = {
          monthIndex: startMonth,
          settlements: settlementRecords(settlementIds, seedSpec.populations),
          nations,
          nextNationSerial: nationCount + 1 + seedSpec.serialOffset,
          clans,
          characters,
          clanMemberships,
          officeHolders,
          knowledge: baseKnowledge(),
          institutions: [],
          villages: [],
          wars: [],
          truces: [],
          seenNationIds: new Set(nations.map((nation) => nation.nationId)),
          foundSerial: 1,
        };
        const rng = RngStreams.fromSeed(rngSeed, M6_RNG_STREAM_NAMES);
        assertPartitionInvariants(world);

        for (const op of ops) {
          if (op.kind === 'month') {
            const state = toState(world);
            const adjustments = op.flags.map((flag) => ({
              nationId: world.nations[flag.nationIndex % world.nations.length]!.nationId,
              supplyShortage: flag.shortage,
              campaignLoser: flag.loser,
              warWinner: flag.winner,
            }));
            const warFrontCooldownSettlementIds = op.warFrontIndexes.map((index) =>
              world.settlements[index % world.settlements.length]!.settlementId);
            const result = resolveNationsMonth({
              state,
              content: contentWith({ secession: { probabilityBP: op.probabilityBP } }),
              rng,
              adjustments,
              warFrontCooldownSettlementIds,
            });
            coverage.months += 1;
            world.monthIndex += 1;
            world.nations = result.patch.nations.map((nation) => ({ ...nation, memberSettlementIds: [...nation.memberSettlementIds] }));
            world.nextNationSerial = result.patch.nextNationSerial;
            for (const event of result.events) {
              if (event.type === 'nation_formed') {
                coverage.secessions += 1;
                world.seenNationIds.add(event.payload.nationId);
              } else if (event.type === 'nation_dissolved') {
                coverage.annexations += 1;
              }
            }
            for (const event of result.events) parseDraft(event, state.clock.monthIndex);
          } else if (op.kind === 'conquest') {
            const state = toState(world);
            const target = world.settlements[op.settlementIndex % world.settlements.length]!;
            const winner = world.nations[op.winnerIndex % world.nations.length]!.nationId;
            const ownerBefore = world.nations.find((nation) => nation.memberSettlementIds.includes(target.settlementId));
            const result = resolveConquest({ state, settlementId: target.settlementId, winnerNationId: winner });
            const winnerAfter = result.patch.nations.find((nation) => nation.nationId === winner);
            if (ownerBefore !== undefined && ownerBefore.nationId !== winner
              && result.events.some((event) => event.type === 'settlement_nation_changed')) {
              coverage.conquestChanges += 1;
              if (result.events.some((event) => event.type === 'nation_dissolved')) coverage.annexations += 1;
            }
            expect(winnerAfter).toBeDefined();
            world.nations = result.patch.nations.map((nation) => ({ ...nation, memberSettlementIds: [...nation.memberSettlementIds] }));
            world.nextNationSerial = result.patch.nextNationSerial;
            for (const event of result.events) parseDraft(event, state.clock.monthIndex);
          } else {
            const nation = world.nations[op.nationIndex % world.nations.length]!;
            const settlementId = `shinobi-m6:settlement-v${world.foundSerial}`;
            const assigned = assignSettlementToNation({
              nations: world.nations,
              nationId: nation.nationId,
              settlementId,
            });
            if (assigned.assigned) {
              coverage.foundings += 1;
              world.foundSerial += 1;
              world.settlements.push({ settlementId, provinceId: 'shinobi-m3:province-p1', population: 200 });
              world.nations = assigned.nations.map((entry) => ({
                ...entry,
                memberSettlementIds: [...entry.memberSettlementIds],
              }));
            }
          }
          assertPartitionInvariants(world);
          let maxSeenSerial = 0;
          for (const nationId of world.seenNationIds) {
            maxSeenSerial = Math.max(maxSeenSerial, serialOfNationId(nationId));
          }
          for (const nation of world.nations) serialOfNationId(nation.nationId);
          expect(world.nextNationSerial).toBeGreaterThan(maxSeenSerial);
        }
      }),
      { numRuns: 120 },
    );
    expect(coverage.months).toBeGreaterThan(0);
    expect(coverage.secessions).toBeGreaterThan(0);
    expect(coverage.conquestChanges).toBeGreaterThan(0);
    expect(coverage.foundings).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Property 6: active nation cap and serial monotonicity
// ---------------------------------------------------------------------------

describe('property: active nation cap and serial strictness', () => {
  it('never exceeds 8 active nations and keeps nextNationSerial strictly above every observed serial', () => {
    const coverage = { capReached: 0, secessionMonths: 0 };
    const arbScenario = fc.record({
      nationCount: fc.integer({ min: 2, max: 8 }),
      extraSettlementCount: fc.integer({ min: 0, max: 2 }),
      monthCount: fc.integer({ min: 2, max: 6 }),
      seed: fc.string({ minLength: 1, maxLength: 24 }),
    });
    fc.assert(
      fc.property(arbScenario, (scenario) => {
        const extraSettlementCount = Math.min(scenario.extraSettlementCount, 10 - scenario.nationCount);
        const settlementCount = scenario.nationCount + extraSettlementCount;
        const clanCount = scenario.nationCount + 1;
        const characters: NationsCharacter[] = [];
        const clans: NationsClan[] = [];
        const clanMemberships: NationsClanMembership[] = [];
        for (let index = 0; index < clanCount; index += 1) {
          characters.push({ characterId: CHAR(index), status: 'living' });
          clans.push({ clanId: C(index), leaderCharacterId: CHAR(index) });
          clanMemberships.push({ clanId: C(index), characterId: CHAR(index), status: 'active' });
        }
        const settlementIds = Array.from({ length: settlementCount }, (_, index) => S(index));
        const nationMembers: string[][] = Array.from({ length: scenario.nationCount }, () => []);
        const officeHolders: Record<string, string | null> = {};
        for (let index = 0; index < settlementCount; index += 1) {
          const nationIndex = index < scenario.nationCount ? index : index % scenario.nationCount;
          nationMembers[nationIndex]!.push(settlementIds[index]!);
          const holderId = CHAR(100 + index);
          characters.push({ characterId: holderId, status: 'living' });
          officeHolders[settlementIds[index]!] = holderId;
          const holderClanId = C((nationIndex + 1) % clanCount);
          clanMemberships.push({ clanId: holderClanId, characterId: holderId, status: 'active' });
        }
        let nations: CivicsNation[] = nationMembers.map((members, index) => nationRecord({
          nationId: formatSequenceId('nation', index + 1),
          members,
          capital: [...members].sort(compareStableIds)[0]!,
          rulingClanId: C(index),
          legitimacyBP: 1000,
          lastKnownRulerId: CHAR(index),
        }));
        expect(nations).toHaveLength(scenario.nationCount);
        let nextNationSerial = scenario.nationCount + 1;
        let monthIndex = 100;
        let secessionCount = 0;
        const settlements = settlementRecords(settlementIds);
        const seen = new Set(nations.map((nation) => nation.nationId));
        const rng = RngStreams.fromSeed(scenario.seed, M6_RNG_STREAM_NAMES);
        if (scenario.nationCount === 8) coverage.capReached += 1;
        assertPartitionInvariants({ settlements, nations, clans });

        for (let month = 0; month < scenario.monthCount; month += 1) {
          const state = buildWorld({
            settlements,
            nations,
            nextNationSerial,
            clans,
            characters,
            clanMemberships,
            officeHolders,
            monthIndex,
          });
          const result = resolveNationsMonth({
            state,
            content: contentWith({ secession: { probabilityBP: 10_000 } }),
            rng,
          });
          nations = result.patch.nations.map((nation) => ({
            ...nation,
            memberSettlementIds: [...nation.memberSettlementIds],
          }));
          nextNationSerial = result.patch.nextNationSerial;
          monthIndex += 1;
          for (const event of result.events) {
            if (event.type === 'nation_formed') {
              seen.add(event.payload.nationId);
              secessionCount += 1;
              coverage.secessionMonths += 1;
            }
            parseDraft(event, monthIndex - 1);
          }
          expect(nations.length).toBeLessThanOrEqual(8);
          if (nations.length === 8) coverage.capReached += 1;
          assertPartitionInvariants({ settlements, nations, clans });
          let maxSeen = 0;
          for (const nationId of seen) maxSeen = Math.max(maxSeen, serialOfNationId(nationId));
          for (const nation of nations) {
            expect(serialOfNationId(nation.nationId)).toBeLessThan(nextNationSerial);
          }
          expect(nextNationSerial).toBeGreaterThan(maxSeen);
          expect(nextNationSerial).toBe(scenario.nationCount + 1 + secessionCount);
        }
        if (scenario.nationCount === 8) {
          expect(nations).toHaveLength(8);
          expect(secessionCount).toBe(0);
          expect(nextNationSerial).toBe(9);
        }
        // Every initial nation with an extra settlement may secede once (24-month parent cooldown),
        // unless the active-nation cap of 8 already blocks it.
        const expectedSecessions = Math.min(
          nationMembers.filter((members) => members.length >= 2).length,
          Math.max(0, 8 - scenario.nationCount),
        );
        expect(secessionCount).toBe(expectedSecessions);
      }),
      { numRuns: 120 },
    );
    expect(coverage.capReached).toBeGreaterThan(0);
    expect(coverage.secessionMonths).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// Event draft schema coverage
// ---------------------------------------------------------------------------

describe('nation event drafts', () => {
  it('covers every nation event variant with schema-valid payloads and canonical participants', () => {
    const drafts: NationsEventDraft[] = [];
    const m5 = createM5World({ seed: 'm6-c5-draft-coverage', registry: createM5ContentRegistry() });
    const initial = createInitialCivics(m5, m6Content());
    drafts.push(...buildInitialNationFormedDrafts(initial.nations, 'initialization'));

    const secessionState = buildWorld(standardTwoNationParts({ nation1LegitimacyBP: 2500, monthIndex: 10 }));
    drafts.push(...resolveNationsMonth({ state: secessionState, content: CONTENT, rng: stubRng(0).rng }).events);

    const rulerState: NationsStateProjection = {
      ...secessionState,
      politics: {
        ...secessionState.politics,
        clans: secessionState.politics.clans.map((clan) => (clan.clanId === C(0)
          ? { ...clan, leaderCharacterId: null }
          : clan)),
      },
    };
    drafts.push(...resolveNationsMonth({ state: rulerState, content: CONTENT, rng: stubRng(9999).rng }).events);

    const capitalConquest = buildWorld(standardTwoNationParts({ monthIndex: 10 }));
    drafts.push(...resolveConquest({ state: capitalConquest, settlementId: S(0), winnerNationId: N2 }).events);

    const annexState = buildWorld({
      settlements: settlementRecords([S(0), S(3), S(4)]),
      nations: [
        nationRecord({ nationId: N1, members: [S(0)], capital: S(0), rulingClanId: C(0), lastKnownRulerId: CHAR(0) }),
        nationRecord({ nationId: N2, members: [S(3), S(4)], capital: S(3), rulingClanId: C(1), lastKnownRulerId: CHAR(1) }),
      ],
      nextNationSerial: 3,
      clans: [
        { clanId: C(0), leaderCharacterId: CHAR(0) },
        { clanId: C(1), leaderCharacterId: CHAR(1) },
      ],
      characters: [
        { characterId: CHAR(0), status: 'living' },
        { characterId: CHAR(1), status: 'living' },
      ],
      clanMemberships: [
        { clanId: C(0), characterId: CHAR(0), status: 'active' },
        { clanId: C(1), characterId: CHAR(1), status: 'active' },
      ],
      monthIndex: 12,
    });
    drafts.push(...resolveConquest({ state: annexState, settlementId: S(0), winnerNationId: N2 }).events);

    const emptyParts = standardTwoNationParts({ nation1LegitimacyBP: 6000, monthIndex: 15 });
    const emptyState = buildWorld({
      ...emptyParts,
      nations: [
        ...emptyParts.nations,
        nationRecord({ nationId: N3, members: [], capital: S(9), rulingClanId: C(0), lastKnownRulerId: CHAR(0) }),
      ],
      nextNationSerial: 4,
    });
    drafts.push(...resolveNationsMonth({ state: emptyState, content: CONTENT, rng: stubRng().rng }).events);

    const foundingDraft: NationsEventDraft = {
      type: 'settlement_nation_changed',
      budgetClass: 'nation_monthly',
      participants: [
        { kind: 'nation', id: N1 },
        { kind: 'settlement', id: 'shinobi-m6:settlement-v1' },
      ],
      payload: {
        settlementId: 'shinobi-m6:settlement-v1',
        fromNationId: null,
        toNationId: N1,
        reason: 'founding',
      },
    };
    drafts.push(foundingDraft);

    const types = new Set(drafts.map((draft) => draft.type));
    expect(types).toEqual(new Set([
      'nation_formed',
      'nation_dissolved',
      'settlement_nation_changed',
      'nation_ruler_changed',
    ]));
    const reasons = new Set(drafts.flatMap((draft) => (draft.type === 'settlement_nation_changed'
      ? [draft.payload.reason]
      : [])));
    expect(reasons).toEqual(new Set(['founding', 'secession', 'conquest']));
    const dissolutionReasons = new Set(drafts.flatMap((draft) => (draft.type === 'nation_dissolved'
      ? [draft.payload.reason]
      : [])));
    expect(dissolutionReasons).toEqual(new Set(['no_settlements', 'annexed']));
    const formedReasons = new Set(drafts.flatMap((draft) => (draft.type === 'nation_formed'
      ? [draft.payload.reason]
      : [])));
    expect(formedReasons).toEqual(new Set(['initial', 'secession']));
    for (const draft of drafts) parseDraft(draft, 0);
  });
});
