import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  M7_AWAKENED_DECAY_START_MONTHS,
  M7_ESCALATION_CAP_BP,
  M7_MAX_ARTIFACTS_PER_CHARACTER,
  M7_MAX_PACTS_PER_CHARACTER,
  M7_NON_AWAKENED_CAP_BP,
  M7_PACT_GRANT_BP,
  M7_TIER_BONUS_BP,
} from '../../../src/simulation/core/m7Types';
import { compareStableIds, formatSequenceId } from '../../../src/simulation/core/ids';
import {
  effectiveTierBonusBP,
  escalationBreakdown,
  escalationTotalBP,
  type M7PowerArtifactBandContent,
  type M7PowerRuleConfig,
  type M7PowerStateView,
} from '../../../src/simulation/supernatural/power';
import type {
  M7SupernaturalArtifactView,
  M7SupernaturalAwakenedView,
  M7SupernaturalPactView,
} from '../../../src/simulation/supernatural/types';

const TARGET = 'character_0001';
const OTHER = 'character_0002';
const S1 = 'shinobi-m3:settlement-s1';
const SPIRIT = 'shinobi-m7:path-spirit-awakening';

const RULES: M7PowerRuleConfig = {
  tierBonusBP: M7_TIER_BONUS_BP,
  awakenedDecayStartMonths: M7_AWAKENED_DECAY_START_MONTHS,
  pactGrantBP: M7_PACT_GRANT_BP,
  escalationCapBP: M7_ESCALATION_CAP_BP,
  nonAwakenedCapBP: M7_NON_AWAKENED_CAP_BP,
  maxArtifactsPerCharacter: M7_MAX_ARTIFACTS_PER_CHARACTER,
  maxActivePactsPerCharacter: M7_MAX_PACTS_PER_CHARACTER,
};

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
  partnerCharacterId: string,
  breachCount: number,
): M7SupernaturalPactView {
  return {
    pactId: formatSequenceId('pact', serial),
    kind: 'beast_bond',
    patronRef: { kind: 'creature', id: formatSequenceId('creature', 1) },
    partnerCharacterId,
    settlementId: S1,
    titheResourceId: 'food',
    titheAmount: 1,
    startedMonthIndex: 1,
    termMonths: 12,
    breachCount,
    trigger: 'player',
  };
}

function makeAwakened(
  serial: number,
  characterId: string,
  status: M7SupernaturalAwakenedView['status'],
  wearMonths: number,
): M7SupernaturalAwakenedView {
  return {
    breakthroughId: formatSequenceId('breakthrough', serial),
    characterId,
    pathId: SPIRIT,
    tier: 1,
    achievedMonthIndex: 0,
    wearMonths,
    status,
    endedMonthIndex: status === 'ended' ? 5 : null,
    endReason: status === 'ended' ? 'aged' : null,
  };
}

describe('M7-C8 property: escalation formula matches the published sum', () => {
  const artifactSpecArb = fc.record({
    blueprintIndex: fc.integer({ min: 0, max: 3 }),
    holder: fc.constantFrom<'target' | 'other' | 'ruin' | 'none'>('target', 'other', 'ruin', 'none'),
    status: fc.constantFrom<'intact' | 'destroyed'>('intact', 'destroyed'),
  });
  const pactSpecArb = fc.record({
    partner: fc.constantFrom<'target' | 'other'>('target', 'other'),
    breachCount: fc.integer({ min: 0, max: 3 }),
  });
  const awakenedSpecArb = fc.record({
    character: fc.constantFrom<'target' | 'other' | 'third'>('target', 'other', 'third'),
    status: fc.constantFrom<'active' | 'ended'>('active', 'ended'),
    wearMonths: fc.oneof(
      fc.constantFrom(0, 59, 60, 119, 120),
      fc.integer({ min: 0, max: 130 }),
    ),
  });
  const scenarioArb = fc.record({
    bands: fc.array(fc.integer({ min: 0, max: 2_000 }), { minLength: 4, maxLength: 4 }),
    artifacts: fc.array(artifactSpecArb, { maxLength: 6 }),
    pacts: fc.array(pactSpecArb, { maxLength: 4 }),
    awakened: fc.array(awakenedSpecArb, { maxLength: 3 }),
  });

  it('recomputes every breakdown component independently of the implementation', () => {
    fc.assert(fc.property(scenarioArb, (scenario) => {
      const blueprints: M7PowerArtifactBandContent[] = scenario.bands.map((bandBP, index) => ({
        blueprintId: `bp-${index}`,
        bandBP,
      }));
      const bandOf = new Map(blueprints.map((entry) => [entry.blueprintId, entry.bandBP]));
      const artifacts = scenario.artifacts.map((spec, index) => makeArtifact(
        index + 1,
        `bp-${spec.blueprintIndex}`,
        spec.holder === 'target'
          ? { kind: 'character', id: TARGET }
          : spec.holder === 'other'
            ? { kind: 'character', id: OTHER }
            : spec.holder === 'ruin'
              ? { kind: 'ruin', id: formatSequenceId('ruin', 1) }
              : { kind: 'none', id: null },
        spec.status,
      ));
      const pacts = scenario.pacts.map((spec, index) => makePact(
        index + 1,
        spec.partner === 'target' ? TARGET : OTHER,
        spec.breachCount,
      ));
      const awakened = scenario.awakened.map((spec, index) => makeAwakened(
        index + 1,
        spec.character === 'target' ? TARGET : spec.character === 'other' ? OTHER : 'character_0003',
        spec.status,
        spec.wearMonths,
      ));
      const state: M7PowerStateView = { supernatural: { awakened, artifacts, pacts } };
      const input = { rules: RULES, artifactBlueprints: blueprints };

      const qualifying = awakened
        .filter((record) => record.characterId === TARGET
          && record.status === 'active'
          && record.wearMonths < M7_AWAKENED_DECAY_START_MONTHS)
        .sort((left, right) => compareStableIds(left.breakthroughId, right.breakthroughId));
      const awakenedBonusBP = qualifying.length * M7_TIER_BONUS_BP;
      const effectiveBreakthroughId = qualifying[0]?.breakthroughId ?? null;
      const heldArtifacts = artifacts
        .filter((artifact) => artifact.status === 'intact'
          && artifact.holder.kind === 'character'
          && artifact.holder.id === TARGET)
        .sort((left, right) => compareStableIds(left.artifactId, right.artifactId))
        .map((artifact) => ({
          artifactId: artifact.artifactId,
          blueprintId: artifact.blueprintId,
          bandBP: bandOf.get(artifact.blueprintId)!,
        }));
      const artifactBP = heldArtifacts.reduce((sum, entry) => sum + entry.bandBP, 0);
      const partnerPacts = pacts.filter((pact) => pact.partnerCharacterId === TARGET);
      const grantPacts = partnerPacts
        .filter((pact) => pact.breachCount === 0)
        .sort((left, right) => compareStableIds(left.pactId, right.pactId));
      const pactGrantBP = grantPacts.length * M7_PACT_GRANT_BP;
      const capBP = qualifying.length > 0 ? M7_ESCALATION_CAP_BP : M7_NON_AWAKENED_CAP_BP;
      const totalBP = awakenedBonusBP + artifactBP + pactGrantBP;
      const withinEscalationCap = totalBP <= capBP;
      const withinArtifactLimit = heldArtifacts.length <= M7_MAX_ARTIFACTS_PER_CHARACTER;
      const withinPactLimit = partnerPacts.length <= M7_MAX_PACTS_PER_CHARACTER;

      const breakdown = escalationBreakdown(state, TARGET, input);
      expect(breakdown).toEqual({
        characterId: TARGET,
        awakenedBonusBP,
        effectiveBreakthroughId,
        artifactBP,
        artifactCount: heldArtifacts.length,
        artifactContributions: heldArtifacts,
        pactGrantBP,
        pactCount: partnerPacts.length,
        pactGrantIds: grantPacts.map((pact) => pact.pactId),
        totalBP,
        capBP,
        withinEscalationCap,
        withinArtifactLimit,
        withinPactLimit,
        withinBounds: withinEscalationCap && withinArtifactLimit && withinPactLimit,
      });
      expect(escalationTotalBP(state, TARGET, input)).toBe(totalBP);
    }), { numRuns: 250 });
  });
});

describe('M7-C8 property: bounded escalation envelope (I-11)', () => {
  it('never exceeds 2800 with an effective awakened record and 2200 without, within caps', () => {
    const boundedArb = fc.record({
      record: fc.option(fc.record({
        status: fc.constantFrom<'active' | 'ended'>('active', 'ended'),
        wearMonths: fc.oneof(fc.constantFrom(0, 59, 60, 119, 120), fc.integer({ min: 0, max: 130 })),
      }), { nil: undefined }),
      artifacts: fc.array(fc.record({
        bandBP: fc.constantFrom(300, 600),
        intact: fc.boolean(),
      }), { maxLength: 3 }),
      pact: fc.option(fc.record({ breachCount: fc.integer({ min: 0, max: 3 }) }), { nil: undefined }),
      noise: fc.array(fc.record({
        bandBP: fc.constantFrom(300, 600),
        holder: fc.constantFrom<'other' | 'noise_ruin'>('other', 'noise_ruin'),
        status: fc.constantFrom<'intact' | 'destroyed'>('intact', 'destroyed'),
      }), { maxLength: 3 }),
    });

    fc.assert(fc.property(boundedArb, (scenario) => {
      const blueprints: M7PowerArtifactBandContent[] = [
        { blueprintId: 'bp-300', bandBP: 300 },
        { blueprintId: 'bp-600', bandBP: 600 },
      ];
      const artifacts: M7SupernaturalArtifactView[] = [
        ...scenario.artifacts.map((spec, index) => makeArtifact(
          index + 1,
          spec.bandBP === 600 ? 'bp-600' : 'bp-300',
          { kind: 'character', id: TARGET },
          spec.intact ? 'intact' : 'destroyed',
        )),
        ...scenario.noise.map((spec, index) => makeArtifact(
          100 + index,
          spec.bandBP === 600 ? 'bp-600' : 'bp-300',
          spec.holder === 'other'
            ? { kind: 'character', id: OTHER }
            : { kind: 'ruin', id: formatSequenceId('ruin', 1) },
          spec.status,
        )),
      ];
      const pacts: M7SupernaturalPactView[] = scenario.pact === undefined
        ? []
        : [makePact(1, TARGET, scenario.pact.breachCount), makePact(2, OTHER, 0)];
      const awakened: M7SupernaturalAwakenedView[] = scenario.record === undefined
        ? []
        : [makeAwakened(1, TARGET, scenario.record.status, scenario.record.wearMonths)];
      const state: M7PowerStateView = { supernatural: { awakened, artifacts, pacts } };
      const breakdown = escalationBreakdown(state, TARGET, { rules: RULES, artifactBlueprints: blueprints });

      const hasEffectiveAwakened = scenario.record !== undefined
        && scenario.record.status === 'active'
        && scenario.record.wearMonths < M7_AWAKENED_DECAY_START_MONTHS;
      const cap = hasEffectiveAwakened ? M7_ESCALATION_CAP_BP : M7_NON_AWAKENED_CAP_BP;
      expect(breakdown.capBP).toBe(cap);
      expect(breakdown.totalBP).toBeLessThanOrEqual(cap);
      expect(breakdown.withinBounds).toBe(true);
    }), { numRuns: 250 });
  });

  it('flags a 4th held artifact or a 2nd active partner pact past the per-character limits', () => {
    const violationArb = fc.record({
      mode: fc.constantFrom<'none' | 'fourth_artifact' | 'second_pact'>('none', 'fourth_artifact', 'second_pact'),
      bands: fc.array(fc.constantFrom(300, 600), { minLength: 4, maxLength: 4 }),
      hasAwakened: fc.boolean(),
    });
    fc.assert(fc.property(violationArb, ({ mode, bands, hasAwakened }) => {
      const blueprints: M7PowerArtifactBandContent[] = [
        { blueprintId: 'bp-300', bandBP: 300 },
        { blueprintId: 'bp-600', bandBP: 600 },
      ];
      const artifactCount = mode === 'fourth_artifact' ? 4 : 3;
      const artifacts = bands.slice(0, artifactCount).map((band, index) =>
        makeArtifact(index + 1, band === 600 ? 'bp-600' : 'bp-300', { kind: 'character', id: TARGET }));
      const pacts = [makePact(1, TARGET, 0)];
      if (mode === 'second_pact') pacts.push(makePact(2, TARGET, 0));
      const awakened = hasAwakened ? [makeAwakened(1, TARGET, 'active', 0)] : [];
      const breakdown = escalationBreakdown(
        { supernatural: { awakened, artifacts, pacts } },
        TARGET,
        { rules: RULES, artifactBlueprints: blueprints },
      );
      expect(breakdown.withinArtifactLimit).toBe(mode !== 'fourth_artifact');
      expect(breakdown.withinPactLimit).toBe(mode !== 'second_pact');
      expect(breakdown.withinBounds).toBe(mode === 'none');
    }), { numRuns: 150 });
  });
});

describe('M7-C8 property: effectiveTierBonusBP decay', () => {
  it('is the configured bonus iff active and below the injected threshold, and never rises with wear', () => {
    const arb = fc.record({
      status: fc.constantFrom<'active' | 'ended'>('active', 'ended'),
      wearMonths: fc.oneof(
        fc.constantFrom(0, 58, 59, 60, 61, 119, 120, 121),
        fc.integer({ min: 0, max: 200 }),
      ),
      tierBonusBP: fc.integer({ min: 0, max: 1_000 }),
      threshold: fc.oneof(fc.constantFrom(60), fc.integer({ min: 1, max: 120 })),
    });
    fc.assert(fc.property(arb, ({ status, wearMonths, tierBonusBP, threshold }) => {
      const config = { tierBonusBP, awakenedDecayStartMonths: threshold };
      const record = makeAwakened(1, TARGET, status, wearMonths);
      const bonus = effectiveTierBonusBP(record, config);
      expect(bonus).toBe(status === 'active' && wearMonths < threshold ? tierBonusBP : 0);
      const later = effectiveTierBonusBP(makeAwakened(1, TARGET, status, wearMonths + 1), config);
      expect(later).toBeLessThanOrEqual(bonus);
    }), { numRuns: 250 });
  });
});

describe('M7-C8 property: non-inheritance', () => {
  it('gives a fresh character zero escalation regardless of an awakened parent', () => {
    const arb = fc.record({
      parentStatus: fc.constantFrom<'active' | 'ended'>('active', 'ended'),
      parentWear: fc.oneof(fc.constantFrom(0, 59, 60, 120), fc.integer({ min: 0, max: 130 })),
      parentArtifactBand: fc.constantFrom(300, 600),
      parentBreach: fc.integer({ min: 0, max: 3 }),
    });
    fc.assert(fc.property(arb, ({ parentStatus, parentWear, parentArtifactBand, parentBreach }) => {
      const blueprints: M7PowerArtifactBandContent[] = [
        { blueprintId: 'bp-300', bandBP: 300 },
        { blueprintId: 'bp-600', bandBP: 600 },
      ];
      const state: M7PowerStateView = {
        supernatural: {
          awakened: [makeAwakened(1, TARGET, parentStatus, parentWear)],
          artifacts: [makeArtifact(1, parentArtifactBand === 600 ? 'bp-600' : 'bp-300', {
            kind: 'character', id: TARGET,
          })],
          pacts: [makePact(1, TARGET, parentBreach)],
        },
      };
      const input = { rules: RULES, artifactBlueprints: blueprints };
      for (const childId of ['character_9001', 'character_00010', 'character_0002']) {
        const breakdown = escalationBreakdown(state, childId, input);
        expect(breakdown.characterId).toBe(childId);
        expect(breakdown.awakenedBonusBP).toBe(0);
        expect(breakdown.effectiveBreakthroughId).toBeNull();
        expect(breakdown.artifactBP).toBe(0);
        expect(breakdown.pactGrantBP).toBe(0);
        expect(breakdown.totalBP).toBe(0);
        expect(breakdown.capBP).toBe(M7_NON_AWAKENED_CAP_BP);
        expect(breakdown.withinBounds).toBe(true);
      }
    }), { numRuns: 120 });
  });
});
