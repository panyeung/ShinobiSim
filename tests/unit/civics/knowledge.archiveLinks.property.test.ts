import { describe, expect, it } from 'vitest';
import * as fc from 'fast-check';

import {
  CIVICS_BLUEPRINT_IDS,
  CIVICS_KNOWLEDGE_IDS,
  type CivicsBlueprintId,
  type CivicsInstitution,
  type CivicsInstitutionStatus,
  type CivicsKnowledge,
  type CivicsKnowledgeStatus,
} from '../../../src/simulation/civics/types';
import { compareStableIds, formatSequenceId } from '../../../src/simulation/core/ids';
import { m6Content } from '../../../src/simulation/core/m6Content';
import {
  detachInactiveArchiveLinks,
  type CivicsKnowledgeBlueprintContent,
} from '../../../src/simulation/civics/knowledge';

const BLUEPRINTS = m6Content().blueprints() as readonly CivicsKnowledgeBlueprintContent[];
const ARCHIVE_BLUEPRINT = 'shinobi-m6:blueprint-archive' as const;
const CHARACTER_IDS = ['character-1', 'character-2', 'character-3'] as const;

type Sample<A> = A extends fc.Arbitrary<infer T> ? T : never;

function makeInstitution(
  serial: number,
  blueprintId: CivicsBlueprintId,
  status: CivicsInstitutionStatus,
): CivicsInstitution {
  return {
    institutionId: formatSequenceId('institution', serial),
    blueprintId,
    settlementId: 'shinobi-m3:settlement-s1',
    status,
    foundedMonthIndex: 0,
    roles: {},
    unpaidMonths: 0,
    vacantMonths: 0,
    decliningMonths: 0,
  };
}

describe('property: detachInactiveArchiveLinks clears only links that fail the active-archive predicate', () => {
  const arb = fc.record({
    institutionCount: fc.integer({ min: 0, max: 4 }),
    blueprintPicks: fc.array(fc.integer({ min: 0, max: CIVICS_BLUEPRINT_IDS.length - 1 }), {
      minLength: 4,
      maxLength: 4,
    }),
    statusPicks: fc.array(fc.boolean(), { minLength: 4, maxLength: 4 }),
    knowledgeSpecs: fc.array(fc.record({
      status: fc.constantFrom<CivicsKnowledgeStatus>('known', 'unknown', 'lost'),
      inventedMonthIndex: fc.option(fc.integer({ min: 0, max: 60 }), { nil: null }),
      inventorId: fc.option(fc.constantFrom(...CHARACTER_IDS), { nil: null }),
      carrierPicks: fc.subarray([...CHARACTER_IDS], { minLength: 0, maxLength: 3 }),
      archiveSerial: fc.integer({ min: 0, max: 8 }),
    }), { minLength: CIVICS_KNOWLEDGE_IDS.length, maxLength: CIVICS_KNOWLEDGE_IDS.length }),
  });

  const coverage = {
    activeArchive: 0,
    decliningArchive: 0,
    missing: 0,
    activeNonArchive: 0,
    nonArchiveNonActive: 0,
    keptActiveArchive: 0,
  };

  const run = (input: Sample<typeof arb>) => {
    const institutions: CivicsInstitution[] = [];
    for (let index = 0; index < input.institutionCount; index += 1) {
      institutions.push(makeInstitution(
        index + 1,
        CIVICS_BLUEPRINT_IDS[input.blueprintPicks[index]!]!,
        input.statusPicks[index] ? 'active' : 'declining',
      ));
    }
    const institutionById = new Map(institutions.map((institution) => [institution.institutionId, institution]));
    const knowledge: CivicsKnowledge[] = CIVICS_KNOWLEDGE_IDS.map((knowledgeId, index) => {
      const spec = input.knowledgeSpecs[index]!;
      return {
        knowledgeId,
        status: spec.status,
        inventedMonthIndex: spec.inventedMonthIndex,
        inventorId: spec.inventorId,
        carrierIds: [...new Set(spec.carrierPicks)].sort(compareStableIds),
        archivedInInstitutionId: spec.archiveSerial === 0
          ? null
          : formatSequenceId('institution', spec.archiveSerial),
      };
    });
    const knowledgeSnapshot = structuredClone(knowledge);

    const output = detachInactiveArchiveLinks({ knowledge, institutions, blueprints: BLUEPRINTS });

    expect(output.map((entry) => entry.knowledgeId)).toEqual(CIVICS_KNOWLEDGE_IDS);
    for (let index = 0; index < knowledge.length; index += 1) {
      const before = knowledge[index]!;
      const after = output[index]!;
      expect(after.knowledgeId).toBe(before.knowledgeId);
      expect(after.status).toBe(before.status);
      expect(after.carrierIds).toEqual(before.carrierIds);
      expect(after.inventedMonthIndex).toBe(before.inventedMonthIndex);
      expect(after.inventorId).toBe(before.inventorId);
      if (before.archivedInInstitutionId === null) {
        expect(after.archivedInInstitutionId).toBeNull();
        continue;
      }
      const target = institutionById.get(before.archivedInInstitutionId);
      if (target === undefined) {
        coverage.missing += 1;
        expect(after.archivedInInstitutionId).toBeNull();
        continue;
      }
      const isArchiveBlueprint = target.blueprintId === ARCHIVE_BLUEPRINT;
      if (target.status !== 'active') {
        if (isArchiveBlueprint) coverage.decliningArchive += 1;
        else coverage.nonArchiveNonActive += 1;
        expect(after.archivedInInstitutionId).toBeNull();
      } else if (!isArchiveBlueprint) {
        coverage.activeNonArchive += 1;
        expect(after.archivedInInstitutionId).toBeNull();
      } else {
        coverage.activeArchive += 1;
        expect(after.archivedInInstitutionId).toBe(before.archivedInInstitutionId);
        coverage.keptActiveArchive += 1;
      }
    }
    for (const entry of output) {
      if (entry.archivedInInstitutionId === null) continue;
      const target = institutionById.get(entry.archivedInInstitutionId);
      expect(target).toBeDefined();
      expect(target!.status).toBe('active');
      expect(target!.blueprintId).toBe(ARCHIVE_BLUEPRINT);
    }

    const second = detachInactiveArchiveLinks({ knowledge: output, institutions, blueprints: BLUEPRINTS });
    expect(second).toEqual(output);
    expect(knowledge).toEqual(knowledgeSnapshot);
  };

  it('holds across generated knowledge and institution states', () => {
    fc.assert(fc.property(arb, (input) => {
      run(input);
    }), { seed: 20261217, numRuns: 160 });

    expect(coverage.activeArchive).toBeGreaterThan(0);
    expect(coverage.keptActiveArchive).toBeGreaterThan(0);
    expect(coverage.decliningArchive).toBeGreaterThan(0);
    expect(coverage.missing).toBeGreaterThan(0);
    expect(coverage.activeNonArchive).toBeGreaterThan(0);
    expect(coverage.nonArchiveNonActive).toBeGreaterThan(0);
  });
});
