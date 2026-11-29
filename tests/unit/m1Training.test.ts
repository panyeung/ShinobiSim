import { describe, expect, it } from 'vitest';

type M1TrainingContract = {
  calculateTrainingXp(aptitudeBP: number, ageMonths: number): number;
  calculateMasteryBP(xp: number): number;
  addSkillXp(currentXp: number, deltaXp: number): number;
};

async function loadTrainingContract(): Promise<M1TrainingContract | null> {
  const modulePath = '../../src/simulation/characters/training.ts';
  return await import(modulePath).catch(() => null) as M1TrainingContract | null;
}

describe('M1 pure training arithmetic contract', () => {
  it('[M1-TRAIN-01] applies nested floors at every aptitude and age-band edge', async () => {
    const training = await loadTrainingContract();
    expect(training).not.toBeNull();
    if (!training) return;

    const ages = [0, 143, 144, 239, 240, 719, 720, 1199, 1200];
    const aptitudeValues = [5000, 10000, 15000];
    const factorAt = (age: number): number => {
      if (age <= 143 || age >= 1200) return 5000;
      if (age <= 239 || age >= 720) return 7500;
      return 10000;
    };

    for (const aptitudeBP of aptitudeValues) {
      for (const ageMonths of ages) {
        const practiceAfterAptitude = Math.floor((100 * aptitudeBP) / 10000);
        const expected = Math.max(
          1,
          Math.floor((practiceAfterAptitude * factorAt(ageMonths)) / 10000),
        );
        expect(training.calculateTrainingXp(aptitudeBP, ageMonths)).toBe(expected);
      }
    }
  });

  it('[M1-TRAIN-01] keeps mastery exact, monotone and diminishing through maximum-safe XP', async () => {
    const training = await loadTrainingContract();
    expect(training).not.toBeNull();
    if (!training) return;

    const samples = [0, 1, 100, 1000, 10000, 1000000, Number.MAX_SAFE_INTEGER];
    const mastery = samples.map((xp) => training.calculateMasteryBP(xp));
    expect(mastery).toEqual([...mastery].sort((a, b) => a - b));
    expect(mastery.at(-1)).toBe(
      Number((10000n * BigInt(Number.MAX_SAFE_INTEGER)) /
        (BigInt(Number.MAX_SAFE_INTEGER) + 1000n)),
    );
    const earlyGain = training.calculateMasteryBP(1000) - training.calculateMasteryBP(0);
    const lateGain = training.calculateMasteryBP(1000000) - training.calculateMasteryBP(999000);
    expect(lateGain).toBeLessThan(earlyGain);
    expect(mastery.at(-1)).toBeLessThan(10000);
  });

  it('[M1-TRAIN-01] rejects XP addition that would exceed safe integer storage', async () => {
    const training = await loadTrainingContract();
    expect(training).not.toBeNull();
    if (!training) return;

    expect(training.addSkillXp(Number.MAX_SAFE_INTEGER - 1, 1)).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    expect(() => training.addSkillXp(Number.MAX_SAFE_INTEGER, 1)).toThrow(
      /UNSAFE_SKILL_XP/,
    );
  });
});
