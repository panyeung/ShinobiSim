import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  M7_AWAKENED_DECAY_START_MONTHS,
  M7_AWAKENED_END_MONTHS,
  M7_BREAKTHROUGH_BASE_BP,
  M7_BREAKTHROUGH_MONTHLY_CAP,
  M7_MAX_AWAKENED_BEINGS,
  M7_MAX_AWAKENED_PER_CHARACTER,
} from '../../../src/simulation/core/m7Types';
import { compareStableIds, formatSequenceId } from '../../../src/simulation/core/ids';
import {
  evaluateBreakthroughPath,
  resolveBreakthroughMonthly,
  type M7BreakthroughArtifactCapabilityContent,
  type M7BreakthroughCharacterView,
  type M7BreakthroughKnowledgeView,
  type M7BreakthroughMonthlyInput,
  type M7BreakthroughPathInput,
  type M7BreakthroughPathRule,
  type M7BreakthroughRuleConfig,
} from '../../../src/simulation/supernatural/breakthroughs';
import { M7_RNG_STREAMS, type M7RngStreamName } from '../../../src/simulation/supernatural/streams';
import type {
  M7ArtifactCapability,
  M7SupernaturalArtifactView,
  M7SupernaturalAwakenedView,
  M7SupernaturalPactView,
} from '../../../src/simulation/supernatural/types';

const SPIRIT = 'shinobi-m7:path-spirit-awakening';
const BEAST = 'shinobi-m7:path-beast-bond';
const FORBIDDEN = 'shinobi-m7:path-forbidden-insight';
const KNOWLEDGE_12 = 'shinobi-m6:knowledge-12';
const S1 = 'shinobi-m3:settlement-s1';
const RUIN_1 = formatSequenceId('ruin', 1);

const PATHS: readonly M7BreakthroughPathRule[] = [
  { pathId: SPIRIT, prerequisite: { kind: 'holds_artifact_capability', capability: 'insight' } },
  { pathId: BEAST, prerequisite: { kind: 'active_pact_partner', pactKind: 'beast_bond' } },
  { pathId: FORBIDDEN, prerequisite: { kind: 'known_knowledge_carrier', knowledgeId: KNOWLEDGE_12 } },
];

const RULES: M7BreakthroughRuleConfig = {
  paths: PATHS,
  breakthroughBaseBP: M7_BREAKTHROUGH_BASE_BP,
  probabilityScaleBP: 10_000,
  maxAwakenedBeings: M7_MAX_AWAKENED_BEINGS,
  maxAwakenedPerCharacter: M7_MAX_AWAKENED_PER_CHARACTER,
  monthlyAchievementCap: M7_BREAKTHROUGH_MONTHLY_CAP,
  decayStartMonths: M7_AWAKENED_DECAY_START_MONTHS,
  endMonths: M7_AWAKENED_END_MONTHS,
};

const CAPABILITIES: readonly M7ArtifactCapability[] = [
  'sealing', 'warding', 'insight', 'binding', 'sustaining',
];

const BLUEPRINTS: readonly M7BreakthroughArtifactCapabilityContent[] = CAPABILITIES.map((capability) => ({
  blueprintId: `bp-${capability}`,
  capability,
}));

const BLUEPRINT_BY_CAPABILITY = new Map(BLUEPRINTS.map((entry) => [entry.capability, entry.blueprintId]));

function blueprintFor(capability: M7ArtifactCapability): string {
  return BLUEPRINT_BY_CAPABILITY.get(capability)!;
}

function makeArtifact(
  serial: number,
  blueprintId: string,
  holder: M7SupernaturalArtifactView['holder'],
  status: M7SupernaturalArtifactView['status'] = 'intact',
): M7SupernaturalArtifactView {
  return { artifactId: formatSequenceId('artifact', serial), blueprintId, status, holder, provenance: [] };
}

function makePact(
  serial: number,
  kind: M7SupernaturalPactView['kind'],
  partnerCharacterId: string,
): M7SupernaturalPactView {
  return {
    pactId: formatSequenceId('pact', serial),
    kind,
    patronRef: kind === 'beast_bond' || kind === 'guardian_ward'
      ? { kind: 'creature', id: formatSequenceId('creature', 1) }
      : kind === 'spirit_covenant'
        ? { kind: 'ruin', id: RUIN_1 }
        : { kind: 'realm', id: formatSequenceId('realm', 1) },
    partnerCharacterId,
    settlementId: S1,
    titheResourceId: 'food',
    titheAmount: 2,
    startedMonthIndex: 1,
    termMonths: 12,
    breachCount: 0,
    trigger: 'npc',
  };
}

function makeAwakened(
  serial: number,
  characterId: string,
  overrides: Partial<M7SupernaturalAwakenedView> = {},
): M7SupernaturalAwakenedView {
  return {
    breakthroughId: formatSequenceId('breakthrough', serial),
    characterId,
    pathId: SPIRIT,
    tier: 1,
    achievedMonthIndex: 0,
    wearMonths: 0,
    status: 'active',
    endedMonthIndex: null,
    endReason: null,
    ...overrides,
  };
}

interface RngCall {
  readonly stream: M7RngStreamName;
  readonly maxExclusive: number;
  readonly roll: number;
}

function scriptedRng(rolls: readonly number[]): {
  nextInt(stream: M7RngStreamName, maxExclusive: number): number;
  readonly calls: RngCall[];
} {
  const calls: RngCall[] = [];
  let index = 0;
  return {
    calls,
    nextInt(stream, maxExclusive) {
      const roll = rolls[index] ?? rolls[rolls.length - 1] ?? 0;
      index += 1;
      calls.push({ stream, maxExclusive, roll });
      if (!Number.isInteger(roll) || roll < 0 || roll >= maxExclusive) {
        throw new Error(`Scripted roll ${String(roll)} is outside [0, ${maxExclusive})`);
      }
      return roll;
    },
  };
}

const idArb = fc.constantFrom(
  'character_0001', 'character_0002', 'character_0003', 'character_0004',
  'character_0005', 'character_0006', 'character_0007', 'character_0008',
);

describe('M7-C8 property: path eligibility follows the three frozen paths', () => {
  it('matches an independent published-rule oracle for arbitrary state facts', () => {
    const artifactFactArb = fc.record({
      capability: fc.constantFrom(...CAPABILITIES),
      holder: fc.constantFrom<'target' | 'other' | 'ruin'>('target', 'other', 'ruin'),
      status: fc.constantFrom<'intact' | 'destroyed'>('intact', 'destroyed'),
    });
    const pactFactArb = fc.record({
      kind: fc.constantFrom<M7SupernaturalPactView['kind']>(
        'beast_bond', 'spirit_covenant', 'guardian_ward', 'forbidden_bargain',
      ),
      partner: fc.constantFrom<'target' | 'other'>('target', 'other'),
    });
    const factArb = fc.record({
      present: fc.boolean(),
      living: fc.boolean(),
      hasRecord: fc.boolean(),
      recordStatus: fc.constantFrom<'active' | 'ended'>('active', 'ended'),
      artifacts: fc.array(artifactFactArb, { maxLength: 4 }),
      pacts: fc.array(pactFactArb, { maxLength: 3 }),
      knowledgePresent: fc.boolean(),
      knowledgeStatus: fc.constantFrom<'known' | 'unknown' | 'lost'>('known', 'unknown', 'lost'),
      carrier: fc.boolean(),
    });

    fc.assert(fc.property(factArb, (facts) => {
      const target = 'character_0001';
      const other = 'character_0002';
      const characters: M7BreakthroughCharacterView[] = facts.present
        ? [{ characterId: target, status: facts.living ? 'living' : 'deceased' }, { characterId: other, status: 'living' }]
        : [{ characterId: other, status: 'living' }];
      const artifacts = facts.artifacts.map((fact, index) => makeArtifact(
        index + 1,
        blueprintFor(fact.capability),
        fact.holder === 'target'
          ? { kind: 'character', id: target }
          : fact.holder === 'other'
            ? { kind: 'character', id: other }
            : { kind: 'ruin', id: RUIN_1 },
        fact.status,
      ));
      const pacts = facts.pacts.map((fact, index) => makePact(
        index + 1,
        fact.kind,
        fact.partner === 'target' ? target : other,
      ));
      const knowledge: M7BreakthroughKnowledgeView[] = facts.knowledgePresent
        ? [{ knowledgeId: KNOWLEDGE_12, status: facts.knowledgeStatus, carrierIds: facts.carrier ? [target] : [other] }]
        : [];
      const awakened = facts.hasRecord
        ? [makeAwakened(1, target, facts.recordStatus === 'ended'
          ? { status: 'ended', endedMonthIndex: 5, endReason: 'aged', wearMonths: 5, achievedMonthIndex: 0 }
          : {})]
        : [];
      const input: M7BreakthroughPathInput = {
        characterId: target, rules: RULES, characters, awakened, artifacts, pacts, knowledge,
        artifactBlueprints: BLUEPRINTS,
      };

      const living = facts.present && facts.living;
      const hasRecord = facts.hasRecord;
      const canAwaken = living && !hasRecord;
      const spirit = canAwaken && facts.artifacts.some((fact) =>
        fact.capability === 'insight' && fact.holder === 'target' && fact.status === 'intact');
      const beast = canAwaken && facts.pacts.some((fact) => fact.kind === 'beast_bond' && fact.partner === 'target');
      const forbidden = canAwaken && facts.knowledgePresent && facts.knowledgeStatus === 'known' && facts.carrier;
      const satisfied = [spirit ? SPIRIT : null, beast ? BEAST : null, forbidden ? FORBIDDEN : null]
        .filter((pathId): pathId is string => pathId !== null);

      const evaluation = evaluateBreakthroughPath(input);
      expect(evaluation.living).toBe(living);
      expect(evaluation.existingBreakthroughId).toBe(hasRecord ? formatSequenceId('breakthrough', 1) : null);
      expect(evaluation.satisfiedPathIds).toEqual(satisfied);
      expect(evaluation.eligiblePathId).toBe(satisfied[0] ?? null);
    }), { numRuns: 300 });
  });

  it('covers each of the three paths as a satisfiable branch', () => {
    const forcedArb = fc.record({
      path: fc.constantFrom(SPIRIT, BEAST, FORBIDDEN),
      living: fc.boolean(),
      hasRecord: fc.boolean(),
    });
    fc.assert(fc.property(forcedArb, ({ path, living, hasRecord }) => {
      const target = 'character_0001';
      const artifacts = path === SPIRIT ? [makeArtifact(1, blueprintFor('insight'), { kind: 'character', id: target })] : [];
      const pacts = path === BEAST ? [makePact(1, 'beast_bond', target)] : [];
      const knowledge = path === FORBIDDEN
        ? [{ knowledgeId: KNOWLEDGE_12, status: 'known' as const, carrierIds: [target] }]
        : [];
      const evaluation = evaluateBreakthroughPath({
        characterId: target,
        rules: RULES,
        characters: [{ characterId: target, status: living ? 'living' : 'deceased' }],
        awakened: hasRecord ? [makeAwakened(1, target)] : [],
        artifacts,
        pacts,
        knowledge,
        artifactBlueprints: BLUEPRINTS,
      });
      expect(evaluation.eligiblePathId).toBe(living && !hasRecord ? path : null);
    }), { numRuns: 60 });
  });
});

describe('M7-C8 property: M7-5 wear and lifecycle transitions', () => {
  const recordSpecArb = fc.record({
    status: fc.constantFrom<'active' | 'ended'>('active', 'ended'),
    wearMonths: fc.oneof(
      fc.constantFrom(0, 58, 59, 60, 118, 119, 120),
      fc.integer({ min: 0, max: 130 }),
    ),
    living: fc.boolean(),
  });

  it('increments active wear by one, weakens at 60, ages at 120 and ends the deceased', () => {
    const scenarioArb = fc.record({
      monthIndex: fc.integer({ min: 500, max: 900 }),
      records: fc.array(recordSpecArb, { minLength: 0, maxLength: 6 }),
    });
    fc.assert(fc.property(scenarioArb, ({ monthIndex, records }) => {
      const characters: M7BreakthroughCharacterView[] = records.map((spec, index) => ({
        characterId: `character_${String(index + 1).padStart(4, '0')}`,
        status: spec.living ? 'living' : 'deceased',
      }));
      const existing = records.map((spec, index) => makeAwakened(index + 1, characters[index]!.characterId, {
        status: spec.status,
        wearMonths: spec.wearMonths,
        achievedMonthIndex: 0,
        endedMonthIndex: spec.status === 'ended' ? 1 : null,
        endReason: spec.status === 'ended' ? 'aged' : null,
      }));
      const rng = scriptedRng([0]);
      const result = resolveBreakthroughMonthly({
        monthIndex,
        rules: RULES,
        awakened: existing,
        nextBreakthroughSerial: existing.length + 1,
        characters,
        artifacts: [],
        pacts: [],
        knowledge: [],
        artifactBlueprints: BLUEPRINTS,
        rng,
      });

      expect(rng.calls).toEqual([]);
      expect(result.patch.awakened).toHaveLength(existing.length);
      expect(result.patch.nextBreakthroughSerial).toBe(existing.length + 1);

      const expectedEvents: string[] = [];
      for (const [index, spec] of records.entries()) {
        const input = existing[index]!;
        const output = result.patch.awakened.find((record) => record.breakthroughId === input.breakthroughId)!;
        if (spec.status === 'ended') {
          expect(output, JSON.stringify(spec)).toEqual(input);
          continue;
        }
        const nextWear = spec.wearMonths + 1;
        if (nextWear >= M7_AWAKENED_END_MONTHS) {
          expect(output).toEqual({
            ...input,
            wearMonths: nextWear,
            status: 'ended',
            endedMonthIndex: monthIndex,
            endReason: 'aged',
          });
          expectedEvents.push(`ended:aged:${input.breakthroughId}`);
          continue;
        }
        if (nextWear === M7_AWAKENED_DECAY_START_MONTHS) {
          expectedEvents.push(`weakened:${input.breakthroughId}`);
        }
        if (!spec.living) {
          expect(output).toEqual({
            ...input,
            wearMonths: nextWear,
            status: 'ended',
            endedMonthIndex: monthIndex,
            endReason: 'deceased',
          });
          expectedEvents.push(`ended:deceased:${input.breakthroughId}`);
        } else {
          expect(output).toEqual({ ...input, wearMonths: nextWear });
        }
      }

      const actualEvents = result.events.map((event) => {
        if (event.type === 'breakthrough_weakened') {
          expect(event.payload.wearMonths).toBe(60);
          expect(event.payload.effectiveTierBP).toBe(0);
          return `weakened:${event.payload.breakthroughId}`;
        }
        expect(event.type).toBe('breakthrough_ended');
        if (event.type !== 'breakthrough_ended') throw new Error('unreachable');
        return `ended:${event.payload.reason}:${event.payload.breakthroughId}`;
      });
      expect(actualEvents).toEqual(expectedEvents);
      expect(result.events.length).toBeLessThanOrEqual(13);
      expect(result.events.filter((event) => event.type === 'breakthrough_weakened').length).toBeLessThanOrEqual(6);
      expect(result.events.filter((event) => event.type === 'breakthrough_ended').length).toBeLessThanOrEqual(6);
      for (const event of result.events) {
        expect(event.participants.every((ref) => ref.kind === 'breakthrough' || ref.kind === 'character')).toBe(true);
      }
      const ids = result.patch.awakened.map((record) => record.breakthroughId);
      expect(ids.every((id, index) => index === 0 || compareStableIds(ids[index - 1]!, id) < 0)).toBe(true);
    }), { numRuns: 250 });
  });
});

describe('M7-C8 property: monthly rarity, lifetime cap, ordering and event budget', () => {
  const planKindArb = fc.constantFrom<'none' | 'insight' | 'beast_bond' | 'guardian_ward' | 'knowledge_known' | 'knowledge_lost'>(
    'none', 'insight', 'beast_bond', 'guardian_ward', 'knowledge_known', 'knowledge_lost',
  );
  const scenarioArb = fc.record({
    monthIndex: fc.integer({ min: 1, max: 400 }),
    ids: fc.uniqueArray(idArb, { minLength: 1, maxLength: 8 }),
    living: fc.array(fc.boolean(), { minLength: 8, maxLength: 8 }),
    plans: fc.array(planKindArb, { minLength: 8, maxLength: 8 }),
    existingIndices: fc.uniqueArray(fc.integer({ min: 0, max: 7 }), { maxLength: 6 }),
    rolls: fc.array(fc.oneof(fc.constantFrom(0, 799, 800, 801), fc.integer({ min: 0, max: 9_999 })), {
      minLength: 8,
      maxLength: 8,
    }),
  });

  it('keeps at most one achievement per month, per-character uniqueness and the 6/13 lifetime and event caps', () => {
    fc.assert(fc.property(scenarioArb, (scenario) => {
      const count = scenario.ids.length;
      const characters: M7BreakthroughCharacterView[] = scenario.ids.map((characterId, index) => ({
        characterId,
        status: scenario.living[index] ? 'living' : 'deceased',
      }));
      const existingIndices = scenario.existingIndices.filter((index) => index < count);
      const existing = existingIndices.map((characterIndex, order) => {
        const achieved = scenario.monthIndex > 2 ? scenario.monthIndex - 2 : 1;
        const serial = order + 1;
        const wearMonths = Math.min(order === 0 ? 59 : order, scenario.monthIndex - achieved);
        return makeAwakened(serial, scenario.ids[characterIndex]!, {
          achievedMonthIndex: Math.min(achieved, scenario.monthIndex),
          wearMonths,
        });
      });
      const artifacts: M7SupernaturalArtifactView[] = [];
      const pacts: M7SupernaturalPactView[] = [];
      const carriers: string[] = [];
      let knowledgeStatus: 'known' | 'unknown' | 'lost' | null = null;
      let artifactSerial = 1;
      let pactSerial = 1;
      for (const [index, characterId] of scenario.ids.entries()) {
        const plan = scenario.plans[index];
        if (plan === 'insight') {
          artifacts.push(makeArtifact(artifactSerial, blueprintFor('insight'), { kind: 'character', id: characterId }));
          artifactSerial += 1;
        } else if (plan === 'beast_bond') {
          pacts.push(makePact(pactSerial, 'beast_bond', characterId));
          pactSerial += 1;
        } else if (plan === 'guardian_ward') {
          pacts.push(makePact(pactSerial, 'guardian_ward', characterId));
          pactSerial += 1;
        } else if (plan === 'knowledge_known') {
          carriers.push(characterId);
          knowledgeStatus = knowledgeStatus === 'lost' ? 'lost' : 'known';
        } else if (plan === 'knowledge_lost') {
          carriers.push(characterId);
          knowledgeStatus = 'lost';
        }
      }
      const knowledge: M7BreakthroughKnowledgeView[] = knowledgeStatus === null
        ? []
        : [{ knowledgeId: KNOWLEDGE_12, status: knowledgeStatus, carrierIds: carriers }];
      const nextSerial = existing.length + 1;
      const rng = scriptedRng(scenario.rolls);
      const input: M7BreakthroughMonthlyInput = {
        monthIndex: scenario.monthIndex,
        rules: RULES,
        awakened: existing,
        nextBreakthroughSerial: nextSerial,
        characters,
        artifacts,
        pacts,
        knowledge,
        artifactBlueprints: BLUEPRINTS,
        rng,
      };
      const result = resolveBreakthroughMonthly(input);

      const achievedEvents = result.events.filter((event) => event.type === 'breakthrough_achieved');
      const weakenedEvents = result.events.filter((event) => event.type === 'breakthrough_weakened');
      const endedEvents = result.events.filter((event) => event.type === 'breakthrough_ended');
      expect(achievedEvents.length).toBeLessThanOrEqual(1);
      expect(weakenedEvents.length).toBeLessThanOrEqual(6);
      expect(endedEvents.length).toBeLessThanOrEqual(6);
      expect(result.events.length).toBeLessThanOrEqual(13);

      expect(result.patch.awakened.length).toBeLessThanOrEqual(M7_MAX_AWAKENED_BEINGS);
      expect(result.patch.awakened.length).toBeGreaterThanOrEqual(existing.length);
      const outputIds = result.patch.awakened.map((record) => record.breakthroughId);
      expect(outputIds.every((id, index) => index === 0 || compareStableIds(outputIds[index - 1]!, id) < 0)).toBe(true);
      const characterIds = result.patch.awakened.map((record) => record.characterId);
      expect(new Set(characterIds).size).toBe(characterIds.length);

      expect(result.patch.nextBreakthroughSerial).toBe(nextSerial + achievedEvents.length);
      expect(result.achieved !== null).toBe(achievedEvents.length === 1);

      for (const call of rng.calls) {
        expect(call.stream).toBe(M7_RNG_STREAMS.breakthrough);
        expect(call.maxExclusive).toBe(10_000);
      }
      const livingWithoutRecord = characters.filter((character) => character.status === 'living'
        && !existing.some((record) => record.characterId === character.characterId));
      expect(rng.calls.length).toBeLessThanOrEqual(livingWithoutRecord.length);
      if (existing.length === M7_MAX_AWAKENED_BEINGS) {
        expect(rng.calls).toEqual([]);
        expect(result.achieved).toBeNull();
      }
      if (existing.some((record) => record.achievedMonthIndex === scenario.monthIndex)) {
        expect(rng.calls).toEqual([]);
        expect(result.achieved).toBeNull();
      }

      if (result.achieved !== null) {
        const newRecords = result.patch.awakened.filter((record) =>
          !existing.some((before) => before.breakthroughId === record.breakthroughId));
        expect(newRecords).toEqual([{
          breakthroughId: result.achieved.breakthroughId,
          characterId: result.achieved.characterId,
          pathId: result.achieved.pathId,
          tier: 1,
          achievedMonthIndex: scenario.monthIndex,
          wearMonths: 0,
          status: 'active',
          endedMonthIndex: null,
          endReason: null,
        }]);
        expect([SPIRIT, BEAST, FORBIDDEN]).toContain(result.achieved.pathId);
        expect(characters.find((character) => character.characterId === result.achieved!.characterId)?.status)
          .toBe('living');
        expect(result.achieved.breakthroughId).toBe(formatSequenceId('breakthrough', nextSerial));
        const lastCall = rng.calls[rng.calls.length - 1]!;
        expect(lastCall.roll).toBeLessThan(M7_BREAKTHROUGH_BASE_BP);
        for (const earlier of rng.calls.slice(0, -1)) {
          expect(earlier.roll).toBeGreaterThanOrEqual(M7_BREAKTHROUGH_BASE_BP);
        }

        const rerunRng = scriptedRng([0, 0, 0, 0, 0, 0, 0, 0]);
        const rerun = resolveBreakthroughMonthly({ ...input, awakened: result.patch.awakened, rng: rerunRng });
        expect(rerun.achieved).toBeNull();
        expect(rerun.events.filter((event) => event.type === 'breakthrough_achieved')).toEqual([]);
        expect(rerunRng.calls).toEqual([]);
      } else {
        for (const call of rng.calls) {
          expect(call.roll).toBeGreaterThanOrEqual(M7_BREAKTHROUGH_BASE_BP);
        }
      }
    }), { numRuns: 200 });
  });

  it('draws at most once per eligible character and stops drawing after success', () => {
    const eligibleArb = fc.record({
      rolls: fc.array(fc.oneof(fc.constantFrom(799, 800), fc.integer({ min: 0, max: 9_999 })), {
        minLength: 4,
        maxLength: 4,
      }),
    });
    fc.assert(fc.property(eligibleArb, ({ rolls }) => {
      const characters = [1, 2, 3, 4].map((index) => ({
        characterId: `character_${String(index).padStart(4, '0')}`,
        status: 'living' as const,
      }));
      const artifacts = characters.map((character, index) =>
        makeArtifact(index + 1, blueprintFor('insight'), { kind: 'character', id: character.characterId }));
      const rng = scriptedRng(rolls);
      const result = resolveBreakthroughMonthly({
        monthIndex: 10,
        rules: RULES,
        awakened: [],
        nextBreakthroughSerial: 1,
        characters,
        artifacts,
        pacts: [],
        knowledge: [],
        artifactBlueprints: BLUEPRINTS,
        rng,
      });
      const firstSuccessIndex = rolls.findIndex((roll) => roll < M7_BREAKTHROUGH_BASE_BP);
      const expectedDraws = firstSuccessIndex === -1 ? characters.length : firstSuccessIndex + 1;
      expect(rng.calls).toHaveLength(expectedDraws);
      if (firstSuccessIndex === -1) {
        expect(result.events.filter((event) => event.type === 'breakthrough_achieved')).toHaveLength(0);
        expect(result.achieved).toBeNull();
      } else {
        expect(result.events.filter((event) => event.type === 'breakthrough_achieved')).toHaveLength(1);
        expect(result.achieved?.characterId).toBe(characters[expectedDraws - 1]!.characterId);
      }
    }), { numRuns: 150 });
  });
});

describe('M7-C8 property: non-inheritance', () => {
  it('never creates records for unqualified newborns even when the parent awakened', () => {
    const arb = fc.record({
      parentSerial: fc.integer({ min: 1, max: 6 }),
      monthIndex: fc.integer({ min: 2, max: 300 }),
    });
    fc.assert(fc.property(arb, ({ parentSerial, monthIndex }) => {
      const parentId = 'character_0001';
      const children = ['character_9101', 'character_9102', 'character_9103'];
      const parent = makeAwakened(parentSerial, parentId, {
        achievedMonthIndex: 0,
        wearMonths: 0,
      });
      const characters: M7BreakthroughCharacterView[] = [
        { characterId: parentId, status: 'living' },
        ...children.map((characterId) => ({ characterId, status: 'living' as const })),
      ];
      const rng = scriptedRng([0, 0, 0, 0]);
      const result = resolveBreakthroughMonthly({
        monthIndex,
        rules: RULES,
        awakened: [parent],
        nextBreakthroughSerial: parentSerial + 1,
        characters,
        artifacts: [],
        pacts: [],
        knowledge: [],
        artifactBlueprints: BLUEPRINTS,
        rng,
      });
      expect(rng.calls).toEqual([]);
      expect(result.achieved).toBeNull();
      expect(result.patch.awakened).toHaveLength(1);
      expect(result.patch.awakened[0]!.characterId).toBe(parentId);
      expect(result.patch.nextBreakthroughSerial).toBe(parentSerial + 1);
      for (const childId of children) {
        expect(result.patch.awakened.some((record) => record.characterId === childId)).toBe(false);
        const evaluation = evaluateBreakthroughPath({
          characterId: childId,
          rules: RULES,
          characters,
          awakened: result.patch.awakened,
          artifacts: [],
          pacts: [],
          knowledge: [],
          artifactBlueprints: BLUEPRINTS,
        });
        expect(evaluation.eligiblePathId).toBeNull();
        expect(evaluation.existingBreakthroughId).toBeNull();
      }
    }), { numRuns: 80 });
  });
});
