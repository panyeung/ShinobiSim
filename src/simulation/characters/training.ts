const MAX_SAFE_XP = Number.MAX_SAFE_INTEGER;

function assertSafeInteger(value: number, label: string): void {
  if (!Number.isSafeInteger(value) || value < 0) throw new RangeError(`INVALID_${label}`);
}

export function calculateTrainingXp(aptitudeBP: number, ageMonths: number): number {
  if (!Number.isInteger(aptitudeBP) || aptitudeBP < 5000 || aptitudeBP > 15000) {
    throw new RangeError('INVALID_APTITUDE');
  }
  if (!Number.isSafeInteger(ageMonths) || ageMonths < 0) throw new RangeError('INVALID_AGE');
  const ageFactorBP = ageMonths <= 143 || ageMonths >= 1200
    ? 5000
    : ageMonths <= 239 || ageMonths >= 720
      ? 7500
      : 10000;
  const practiceAfterAptitude = Math.floor((100 * aptitudeBP) / 10000);
  return Math.max(1, Math.floor((practiceAfterAptitude * ageFactorBP) / 10000));
}

export function calculateMasteryBP(xp: number): number {
  assertSafeInteger(xp, 'SKILL_XP');
  const value = BigInt(xp);
  return Number((10000n * value) / (value + 1000n));
}

export function addSkillXp(currentXp: number, deltaXp: number): number {
  assertSafeInteger(currentXp, 'SKILL_XP');
  assertSafeInteger(deltaXp, 'SKILL_XP_DELTA');
  if (currentXp > MAX_SAFE_XP - deltaXp) throw new RangeError('UNSAFE_SKILL_XP');
  return currentXp + deltaXp;
}
