import { describe, expect, it } from 'vitest';

import {
  M7_AWAKENED_DECAY_START_MONTHS,
  M7_ESCALATION_CAP_BP,
  M7_MAX_ARTIFACTS_PER_CHARACTER,
  M7_MAX_PACTS_PER_CHARACTER,
  M7_NON_AWAKENED_CAP_BP,
  M7_PACT_GRANT_BP,
  M7_TIER_BONUS_BP,
} from '../../../src/simulation/core/m7Types';
import { formatSequenceId } from '../../../src/simulation/core/ids';
import {
  effectiveTierBonusBP,
  escalationBreakdown,
  escalationTotalBP,
  type M7EscalationInput,
  type M7PowerArtifactBandContent,
  type M7PowerRuleConfig,
  type M7PowerStateView,
} from '../../../src/simulation/supernatural/power';
import type {
  M7SupernaturalArtifactView,
  M7SupernaturalAwakenedView,
  M7SupernaturalPactView,
} from '../../../src/simulation/supernatural/types';

const C1 = 'character_0001';
const C2 = 'character_0002';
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

const BLUEPRINTS: readonly M7PowerArtifactBandContent[] = [
  { blueprintId: 'bp-band-300-a', bandBP: 300 },
  { blueprintId: 'bp-band-300-b', bandBP: 300 },
  { blueprintId: 'bp-band-600-a', bandBP: 600 },
  { blueprintId: 'bp-band-600-b', bandBP: 600 },
];

const INPUT: M7EscalationInput = { rules: RULES, artifactBlueprints: BLUEPRINTS };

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
  overrides: Partial<M7SupernaturalPactView> = {},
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
    breachCount: 0,
    trigger: 'player',
    ...overrides,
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

function state(overrides: {
  awakened?: readonly M7SupernaturalAwakenedView[];
  artifacts?: readonly M7SupernaturalArtifactView[];
  pacts?: readonly M7SupernaturalPactView[];
} = {}): M7PowerStateView {
  return {
    supernatural: {
      awakened: overrides.awakened ?? [],
      artifacts: overrides.artifacts ?? [],
      pacts: overrides.pacts ?? [],
    },
  };
}

const held = (_blueprintId: string, characterId: string = C1): M7SupernaturalArtifactView['holder'] =>
  ({ kind: 'character', id: characterId });

describe('M7 frozen escalation constants', () => {
  it('pins the single-source m7Types values', () => {
    expect(M7_TIER_BONUS_BP).toBe(600);
    expect(M7_AWAKENED_DECAY_START_MONTHS).toBe(60);
    expect(M7_PACT_GRANT_BP).toBe(400);
    expect(M7_ESCALATION_CAP_BP).toBe(2_800);
    expect(M7_NON_AWAKENED_CAP_BP).toBe(2_200);
    expect(M7_MAX_ARTIFACTS_PER_CHARACTER).toBe(3);
    expect(M7_MAX_PACTS_PER_CHARACTER).toBe(1);
  });
});

describe('effectiveTierBonusBP', () => {
  it('grants the tier bonus only while active and below the decay start', () => {
    const record = (status: M7SupernaturalAwakenedView['status'], wearMonths: number) =>
      makeAwakened(1, C1, { status, wearMonths });
    expect(effectiveTierBonusBP(record('active', 0), RULES)).toBe(600);
    expect(effectiveTierBonusBP(record('active', 59), RULES)).toBe(600);
    expect(effectiveTierBonusBP(record('active', 60), RULES)).toBe(0);
    expect(effectiveTierBonusBP(record('active', 61), RULES)).toBe(0);
    expect(effectiveTierBonusBP(record('active', 119), RULES)).toBe(0);
    expect(effectiveTierBonusBP(record('active', 120), RULES)).toBe(0);
    expect(effectiveTierBonusBP(record('ended', 0), RULES)).toBe(0);
    expect(effectiveTierBonusBP(record('ended', 59), RULES)).toBe(0);
  });

  it('uses the injected bonus and threshold rather than hard-coded literals', () => {
    const custom = { tierBonusBP: 700, awakenedDecayStartMonths: 10 };
    expect(effectiveTierBonusBP(makeAwakened(1, C1, { wearMonths: 9 }), custom)).toBe(700);
    expect(effectiveTierBonusBP(makeAwakened(1, C1, { wearMonths: 10 }), custom)).toBe(0);
  });
});

describe('escalationBreakdown and escalationTotalBP formula', () => {
  it('returns the full zero breakdown for a character with nothing', () => {
    expect(escalationBreakdown(state(), C1, INPUT)).toEqual({
      characterId: C1,
      awakenedBonusBP: 0,
      effectiveBreakthroughId: null,
      artifactBP: 0,
      artifactCount: 0,
      artifactContributions: [],
      pactGrantBP: 0,
      pactCount: 0,
      pactGrantIds: [],
      totalBP: 0,
      capBP: 2_200,
      withinEscalationCap: true,
      withinArtifactLimit: true,
      withinPactLimit: true,
      withinBounds: true,
    });
    expect(escalationTotalBP(state(), C1, INPUT)).toBe(0);
  });

  it('sums only intact artifacts held by the character using blueprint bands', () => {
    const artifacts = [
      makeArtifact(1, 'bp-band-600-a', held('bp-band-600-a')),
      makeArtifact(2, 'bp-band-300-a', held('bp-band-300-a')),
      makeArtifact(3, 'bp-band-600-b', held('bp-band-600-b', C2)),
      makeArtifact(4, 'bp-band-600-a', held('bp-band-600-a'), 'destroyed'),
      makeArtifact(5, 'bp-band-600-a', { kind: 'ruin', id: formatSequenceId('ruin', 1) }),
      makeArtifact(6, 'bp-band-300-b', { kind: 'none', id: null }),
    ];
    const breakdown = escalationBreakdown(state({ artifacts }), C1, INPUT);
    expect(breakdown.artifactBP).toBe(900);
    expect(breakdown.artifactCount).toBe(2);
    expect(breakdown.artifactContributions).toEqual([
      { artifactId: formatSequenceId('artifact', 1), blueprintId: 'bp-band-600-a', bandBP: 600 },
      { artifactId: formatSequenceId('artifact', 2), blueprintId: 'bp-band-300-a', bandBP: 300 },
    ]);
    expect(breakdown.totalBP).toBe(900);
    expect(breakdown.capBP).toBe(2_200);
    expect(breakdown.withinBounds).toBe(true);
  });

  it('adds the tier bonus and switches the cap to 2800 only for active wear<60 records', () => {
    const active = escalationBreakdown(state({ awakened: [makeAwakened(1, C1, { wearMonths: 59 })] }), C1, INPUT);
    expect(active.awakenedBonusBP).toBe(600);
    expect(active.effectiveBreakthroughId).toBe(formatSequenceId('breakthrough', 1));
    expect(active.totalBP).toBe(600);
    expect(active.capBP).toBe(2_800);

    const weakened = escalationBreakdown(state({ awakened: [makeAwakened(1, C1, { wearMonths: 60 })] }), C1, INPUT);
    expect(weakened.awakenedBonusBP).toBe(0);
    expect(weakened.effectiveBreakthroughId).toBeNull();
    expect(weakened.capBP).toBe(2_200);

    const ended = escalationBreakdown(state({
      awakened: [makeAwakened(1, C1, { status: 'ended', endedMonthIndex: 10, endReason: 'aged', wearMonths: 5 })],
    }), C1, INPUT);
    expect(ended.awakenedBonusBP).toBe(0);
    expect(ended.effectiveBreakthroughId).toBeNull();
    expect(ended.capBP).toBe(2_200);
  });

  it('counts pact grants only for partner=pacts with breachCount 0 but counts every active pact for the limit', () => {
    const pacts = [
      makePact(1, C1),
      makePact(2, C2),
      makePact(3, C1, { breachCount: 1 }),
    ];
    const breakdown = escalationBreakdown(state({ pacts }), C1, INPUT);
    expect(breakdown.pactGrantBP).toBe(400);
    expect(breakdown.pactGrantIds).toEqual([formatSequenceId('pact', 1)]);
    expect(breakdown.pactCount).toBe(2);
    expect(breakdown.withinPactLimit).toBe(false);
    expect(breakdown.totalBP).toBe(400);

    const clean = escalationBreakdown(state({ pacts: [makePact(1, C1), makePact(2, C2)] }), C1, INPUT);
    expect(clean.pactGrantBP).toBe(400);
    expect(clean.pactCount).toBe(1);
    expect(clean.withinPactLimit).toBe(true);
    expect(clean.withinBounds).toBe(true);
  });

  it('reaches exactly 2800 with awakened + 3 high-band artifacts + 1 pact', () => {
    const breakdown = escalationBreakdown(state({
      awakened: [makeAwakened(1, C1)],
      artifacts: [
        makeArtifact(1, 'bp-band-600-a', held('bp-band-600-a')),
        makeArtifact(2, 'bp-band-600-a', held('bp-band-600-a')),
        makeArtifact(3, 'bp-band-600-b', held('bp-band-600-b')),
      ],
      pacts: [makePact(1, C1)],
    }), C1, INPUT);
    expect(breakdown.awakenedBonusBP).toBe(600);
    expect(breakdown.artifactBP).toBe(1_800);
    expect(breakdown.pactGrantBP).toBe(400);
    expect(breakdown.totalBP).toBe(2_800);
    expect(breakdown.capBP).toBe(2_800);
    expect(breakdown.withinEscalationCap).toBe(true);
    expect(breakdown.withinArtifactLimit).toBe(true);
    expect(breakdown.withinPactLimit).toBe(true);
    expect(breakdown.withinBounds).toBe(true);
    expect(escalationTotalBP(state({
      awakened: [makeAwakened(1, C1)],
      artifacts: [
        makeArtifact(1, 'bp-band-600-a', held('bp-band-600-a')),
        makeArtifact(2, 'bp-band-600-a', held('bp-band-600-a')),
        makeArtifact(3, 'bp-band-600-b', held('bp-band-600-b')),
      ],
      pacts: [makePact(1, C1)],
    }), C1, INPUT)).toBe(2_800);
  });

  it('flags totals above 2800 (2810 boundary) and above 2200 (2210 boundary)', () => {
    const overCap = escalationBreakdown(state({
      awakened: [makeAwakened(1, C1)],
      artifacts: [makeArtifact(1, 'bp-band-1810', held('bp-band-1810'))],
      pacts: [makePact(1, C1)],
    }), C1, {
      rules: RULES,
      artifactBlueprints: [...BLUEPRINTS, { blueprintId: 'bp-band-1810', bandBP: 1_810 }],
    });
    expect(overCap.totalBP).toBe(2_810);
    expect(overCap.capBP).toBe(2_800);
    expect(overCap.withinEscalationCap).toBe(false);
    expect(overCap.withinBounds).toBe(false);

    const atNonAwakened = escalationBreakdown(state({
      artifacts: [
        makeArtifact(1, 'bp-band-600-a', held('bp-band-600-a')),
        makeArtifact(2, 'bp-band-600-a', held('bp-band-600-a')),
        makeArtifact(3, 'bp-band-600-b', held('bp-band-600-b')),
      ],
      pacts: [makePact(1, C1)],
    }), C1, INPUT);
    expect(atNonAwakened.totalBP).toBe(2_200);
    expect(atNonAwakened.capBP).toBe(2_200);
    expect(atNonAwakened.withinEscalationCap).toBe(true);
    expect(atNonAwakened.withinBounds).toBe(true);

    const overNonAwakened = escalationBreakdown(state({
      artifacts: [
        makeArtifact(1, 'bp-band-600-a', held('bp-band-600-a')),
        makeArtifact(2, 'bp-band-600-a', held('bp-band-600-a')),
        makeArtifact(3, 'bp-band-610', held('bp-band-610')),
      ],
      pacts: [makePact(1, C1)],
    }), C1, {
      rules: RULES,
      artifactBlueprints: [...BLUEPRINTS, { blueprintId: 'bp-band-610', bandBP: 610 }],
    });
    expect(overNonAwakened.totalBP).toBe(2_210);
    expect(overNonAwakened.capBP).toBe(2_200);
    expect(overNonAwakened.withinEscalationCap).toBe(false);
    expect(overNonAwakened.withinBounds).toBe(false);
  });

  it('uses the 2800 cap when an effective awakened record exists even above 2200', () => {
    const withoutAwakened = escalationBreakdown(state({
      artifacts: [
        makeArtifact(1, 'bp-band-300-a', held('bp-band-300-a')),
        makeArtifact(2, 'bp-band-600-a', held('bp-band-600-a')),
        makeArtifact(3, 'bp-band-600-b', held('bp-band-600-b')),
      ],
      pacts: [makePact(1, C1), makePact(2, C1)],
    }), C1, INPUT);
    expect(withoutAwakened.totalBP).toBe(2_300);
    expect(withoutAwakened.capBP).toBe(2_200);
    expect(withoutAwakened.withinEscalationCap).toBe(false);

    const withAwakened = escalationBreakdown(state({
      awakened: [makeAwakened(1, C1)],
      artifacts: [
        makeArtifact(1, 'bp-band-300-a', held('bp-band-300-a')),
        makeArtifact(2, 'bp-band-300-a', held('bp-band-300-a')),
        makeArtifact(3, 'bp-band-300-b', held('bp-band-300-b')),
      ],
      pacts: [makePact(1, C1), makePact(2, C1)],
    }), C1, INPUT);
    expect(withAwakened.totalBP).toBe(2_300);
    expect(withAwakened.capBP).toBe(2_800);
    expect(withAwakened.withinEscalationCap).toBe(true);
    expect(withAwakened.withinPactLimit).toBe(false);
    expect(withAwakened.withinBounds).toBe(false);
  });

  it('enforces the per-character artifact limit of 3 intact artifacts', () => {
    const artifacts = [
      makeArtifact(1, 'bp-band-300-a', held('bp-band-300-a')),
      makeArtifact(2, 'bp-band-300-a', held('bp-band-300-a')),
      makeArtifact(3, 'bp-band-300-b', held('bp-band-300-b')),
      makeArtifact(4, 'bp-band-300-b', held('bp-band-300-b')),
      makeArtifact(5, 'bp-band-600-a', held('bp-band-600-a'), 'destroyed'),
    ];
    const breakdown = escalationBreakdown(state({ artifacts }), C1, INPUT);
    expect(breakdown.artifactCount).toBe(4);
    expect(breakdown.artifactBP).toBe(1_200);
    expect(breakdown.withinEscalationCap).toBe(true);
    expect(breakdown.withinArtifactLimit).toBe(false);
    expect(breakdown.withinBounds).toBe(false);
  });

  it('isolates characters: another character records, artifacts and pacts do not leak', () => {
    const breakdown = escalationBreakdown(state({
      awakened: [makeAwakened(1, C2)],
      artifacts: [makeArtifact(1, 'bp-band-600-a', held('bp-band-600-a', C2))],
      pacts: [makePact(1, C2), makePact(2, C2)],
    }), C1, INPUT);
    expect(breakdown.totalBP).toBe(0);
    expect(breakdown.capBP).toBe(2_200);
    expect(breakdown.withinBounds).toBe(true);
  });

  it('rejects an unknown artifact blueprint instead of counting zero silently', () => {
    expect(() => escalationBreakdown(state({
      artifacts: [makeArtifact(1, 'bp-missing', held('bp-missing'))],
    }), C1, INPUT)).toThrow(/Unknown M7 artifact blueprint/u);
  });
});
