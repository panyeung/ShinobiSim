/**
 * Director-approved M2 baseline rule values (docs/M2_DESIGN.md, 2026-11-29).
 * The registry publishes this baseline as `core:m2-rules`, pinning it into
 * each new world's content manifest and identity.
 */
export const M2_RULES_BASELINE = {
  minBiologicalParentAgeMonths: 180,
  mutationNumerator: 1,
  mutationDenominator: 1000,
  mutationDeltaMin: -100,
  mutationDeltaMax: 100,
  teachingDurationMonths: 12,
  teacherMinXp: 100,
  teachingXpMultiplierBP: 15000,
  completionLearnerToTeacherTrustDelta: 50,
  completionLearnerToTeacherObligationDelta: 25,
  completionTeacherToLearnerAffectionDelta: 25,
  interruptionSurvivorToDeceasedTrustDelta: -100,
  mortalityBands: [
    { maxAgeMonthsExclusive: 720, hazardBP: 0 },
    { maxAgeMonthsExclusive: 840, hazardBP: 20 },
    { maxAgeMonthsExclusive: 960, hazardBP: 100 },
    { maxAgeMonthsExclusive: null, hazardBP: 500 },
  ],
} as const;
