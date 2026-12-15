import { hashCanonical } from './hash';
import { InvariantError } from './invariants';
import { createM4Registry, m4Content } from './m4Content';
import {
  M5_BLOODLINE_IDS,
  M5_OFFICE_IDS,
  M5_PROFESSION_IDS,
  createM5WorldStateSchema as createFrozenM5WorldStateSchema,
  type M5WorldState,
} from './m5Types';
import type { z } from 'zod';

/**
 * Pinned `officeId -> combatProvinceId` authority overlay from the frozen M4
 * content pack. M5 reads the frozen M4 registries without editing them.
 */
const FROZEN_M4_CONTENT = m4Content(createM4Registry());
export const M5_OFFICE_PROVINCE_BY_ID: Readonly<Record<string, string>> = Object.freeze(
  Object.fromEntries(M5_OFFICE_IDS.flatMap((officeId) => {
    const provinceId = FROZEN_M4_CONTENT.combatProvinceByOffice(officeId);
    return provinceId === null ? [] : [[officeId, provinceId] as const];
  })),
);

export { m5WorldStateObjectSchema } from './m5Types';
export type { M5WorldState, M5WorldStateObject } from './m5Types';

function refineM5ContentReferences(state: M5WorldState, context: z.RefinementCtx): void {
  const bloodlines = new Set(M5_BLOODLINE_IDS);
  const professions = new Set(M5_PROFESSION_IDS);
  state.characters.forEach((character, index) => {
    if (character.bloodlineId !== null && !bloodlines.has(character.bloodlineId)) {
      context.addIssue({
        code: 'custom',
        path: ['characters', index, 'bloodlineId'],
        message: `Unknown M5 bloodline reference: ${character.bloodlineId}`,
      });
    }
    if (character.professionId !== null && !professions.has(character.professionId)) {
      context.addIssue({
        code: 'custom',
        path: ['characters', index, 'professionId'],
        message: `Unknown M5 profession reference: ${character.professionId}`,
      });
    }
  });
}

/**
 * Strict schema-7 M5 world validator: the frozen contract schema plus M5
 * bloodline/profession content references. `officeProvinceById` defaults to
 * the pinned frozen M4 overlay.
 */
export function createM5WorldStateSchema(
  officeProvinceById: Readonly<Record<string, string>> = M5_OFFICE_PROVINCE_BY_ID,
) {
  return createFrozenM5WorldStateSchema(officeProvinceById).superRefine(refineM5ContentReferences);
}

export const m5WorldStateSchema = createM5WorldStateSchema();

export function hashM5WorldState(state: M5WorldState): string {
  return hashCanonical(state);
}

export function checkM5WorldInvariants(state: M5WorldState): string[] {
  const parsed = m5WorldStateSchema.safeParse(state);
  if (parsed.success) return [];
  return parsed.error.issues.map((issue) => `${issue.path.join('.')}: ${issue.message}`);
}

export function assertM5WorldInvariants(state: M5WorldState): void {
  const problems = checkM5WorldInvariants(state);
  if (problems.length > 0) throw new InvariantError(problems);
}
