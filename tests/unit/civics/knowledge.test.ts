import { describe, expect, it } from 'vitest';

import {
  CIVICS_INITIAL_KNOWLEDGE_IDS,
  CIVICS_KNOWLEDGE_IDS,
  type CivicsBlueprintId,
  type CivicsInstitution,
  type CivicsKnowledge,
  type CivicsKnowledgeId,
  type CivicsResearch,
} from '../../../src/simulation/civics/types';
import { M6_CONTENT_RULES, m6Content } from '../../../src/simulation/core/m6Content';
import {
  M6_MAX_KNOWLEDGE_CARRIERS,
  M6_MAX_RESEARCH_PROJECTS,
} from '../../../src/simulation/core/m6Types';
import { compareStableIds, formatSequenceId } from '../../../src/simulation/core/ids';
import { RngStreams } from '../../../src/simulation/core/rng';
import { M6_RNG_STREAMS } from '../../../src/simulation/civics/streams';
import {
  CIVICS_RESOURCE_IDS,
  resolveInstitutionEconomyMonth,
  type CivicsAccountProjection,
} from '../../../src/simulation/civics/economyEffects';
import type { CivicsRngSource } from '../../../src/simulation/civics/institutions';
import {
  advanceResearchMonth,
  breakthroughProbabilityBP,
  researchPointsForScholar,
  resolveKnowledgeMonthly,
  startResearch,
  type CivicsKnowledgeBlueprintContent,
  type CivicsKnowledgeCharacterProjection,
  type CivicsKnowledgeContentEntry,
  type CivicsKnowledgeEventDraft,
  type CivicsKnowledgeRuleConfig,
} from '../../../src/simulation/civics/knowledge';

const CONTENT = m6Content();
const BLUEPRINTS = CONTENT.blueprints();
const KNOWLEDGE_ENTRIES = CONTENT.knowledgeEntries();
const RULES: CivicsKnowledgeRuleConfig = {
  minScholarSkillXP: M6_CONTENT_RULES.research.minScholarSkillXP,
  skillXpDivisor: M6_CONTENT_RULES.research.skillXpDivisor,
  pointsBase: M6_CONTENT_RULES.research.pointsBase,
  pointsMaxPerScholarPerMonth: M6_CONTENT_RULES.research.pointsMaxPerScholarPerMonth,
  breakthroughBaseBP: M6_CONTENT_RULES.research.breakthroughBaseBP,
  breakthroughStepBP: M6_CONTENT_RULES.research.breakthroughStepBP,
  breakthroughMaxBP: M6_CONTENT_RULES.research.breakthroughMaxBP,
  stallCancelMonths: M6_CONTENT_RULES.research.stallCancelMonths,
  academyTransmissionIntervalMonths: M6_CONTENT_RULES.research.academyTransmissionIntervalMonths,
  academyTransmissionKnowledgePerCycle: M6_CONTENT_RULES.research.academyTransmissionKnowledgePerCycle,
  archiveCapacityBase: M6_CONTENT_RULES.research.archiveCapacityBase,
  archiveCapacityWithSealingLore: M6_CONTENT_RULES.research.archiveCapacityWithSealingLore,
  maxKnowledgeCarriers: M6_MAX_KNOWLEDGE_CARRIERS,
  maxResearchProjects: M6_MAX_RESEARCH_PROJECTS,
  probabilityScaleBP: 10_000,
};

const ACADEMY = 'shinobi-m6:blueprint-academy' as const;
const ARCHIVE = 'shinobi-m6:blueprint-archive' as const;
const GRANARY = 'shinobi-m6:blueprint-granary' as const;
const S1 = 'shinobi-m3:settlement-s1';
const INST_1 = formatSequenceId('institution', 1);
const INST_2 = formatSequenceId('institution', 2);

const K01 = 'shinobi-m6:knowledge-01' as const;
const K02 = 'shinobi-m6:knowledge-02' as const;
const K03 = 'shinobi-m6:knowledge-03' as const;
const K04 = 'shinobi-m6:knowledge-04' as const;
const K05 = 'shinobi-m6:knowledge-05' as const;
const K07 = 'shinobi-m6:knowledge-07' as const;
const K10 = 'shinobi-m6:knowledge-10' as const;
const K11 = 'shinobi-m6:knowledge-11' as const;

const MATERIALS = CIVICS_RESOURCE_IDS.materials;

type MonthlyInput = Parameters<typeof resolveKnowledgeMonthly>[0];
type AdvanceInput = Parameters<typeof advanceResearchMonth>[0];
type StartInput = Parameters<typeof startResearch>[0];

function makeInstitution(
  blueprintId: CivicsBlueprintId,
  serial: number,
  overrides: Partial<CivicsInstitution> = {},
): CivicsInstitution {
  return {
    institutionId: formatSequenceId('institution', serial),
    blueprintId,
    settlementId: S1,
    status: 'active',
    foundedMonthIndex: 0,
    roles: {},
    unpaidMonths: 0,
    vacantMonths: 0,
    decliningMonths: 0,
    ...overrides,
  };
}

function makeAcademy(
  serial: number,
  scholar1: string | null,
  scholar2: string | null,
  overrides: Partial<CivicsInstitution> = {},
): CivicsInstitution {
  return makeInstitution(ACADEMY, serial, {
    roles: { 'scholar-1': scholar1, 'scholar-2': scholar2 },
    ...overrides,
  });
}

function makeArchive(serial: number, overrides: Partial<CivicsInstitution> = {}): CivicsInstitution {
  return makeInstitution(ARCHIVE, serial, { roles: { keeper: null }, ...overrides });
}

function knowledgeState(options: {
  readonly known?: readonly CivicsKnowledgeId[];
  readonly lost?: readonly CivicsKnowledgeId[];
  readonly carriers?: Partial<Record<CivicsKnowledgeId, readonly string[]>>;
  readonly archived?: Partial<Record<CivicsKnowledgeId, string>>;
} = {}): CivicsKnowledge[] {
  const knownSet = new Set<string>(options.known ?? CIVICS_INITIAL_KNOWLEDGE_IDS);
  const lostSet = new Set<string>(options.lost ?? []);
  const initialSet = new Set<string>(CIVICS_INITIAL_KNOWLEDGE_IDS);
  return CIVICS_KNOWLEDGE_IDS.map((knowledgeId) => {
    const status: CivicsKnowledge['status'] = knownSet.has(knowledgeId)
      ? 'known'
      : lostSet.has(knowledgeId)
        ? 'lost'
        : 'unknown';
    const carriers = status === 'unknown' ? [] : [...new Set(options.carriers?.[knowledgeId] ?? [])].sort(compareStableIds);
    return {
      knowledgeId,
      status,
      inventedMonthIndex: status === 'unknown' ? null : status === 'lost' ? 1 : 0,
      inventorId: status === 'unknown' ? null : initialSet.has(knowledgeId) ? null : 'character-1',
      carrierIds: status === 'lost' && (options.carriers?.[knowledgeId] ?? []).length === 0 ? [] : carriers,
      archivedInInstitutionId: status === 'unknown' ? null : options.archived?.[knowledgeId] ?? null,
    } satisfies CivicsKnowledge;
  });
}

function characters(
  entries: readonly { readonly characterId: string; readonly alive?: boolean; readonly skillXP?: number }[],
): CivicsKnowledgeCharacterProjection[] {
  return entries.map((entry) => ({
    characterId: entry.characterId,
    alive: entry.alive ?? true,
    skillXP: entry.skillXP ?? 160,
  }));
}

function accounts(materialsBalance: number): CivicsAccountProjection[] {
  return [
    { settlementId: S1, resourceId: CIVICS_RESOURCE_IDS.food, balance: 1000 },
    { settlementId: S1, resourceId: MATERIALS, balance: materialsBalance },
    { settlementId: S1, resourceId: CIVICS_RESOURCE_IDS.currency, balance: 0 },
  ];
}

function makeProject(
  serial: number,
  institutionId: string,
  knowledgeId: CivicsKnowledgeId,
  overrides: Partial<CivicsResearch> = {},
): CivicsResearch {
  return {
    projectId: formatSequenceId('project', serial),
    institutionId,
    knowledgeId,
    startedMonthIndex: 1,
    points: 0,
    stalledMonths: 0,
    overshootMonths: 0,
    ...overrides,
  };
}

function scriptedRng(draws: readonly number[]): {
  readonly rng: CivicsRngSource;
  readonly seen: { readonly stream: string; readonly maxExclusive: number }[];
  readonly drawCount: () => number;
} {
  const seen: { stream: string; maxExclusive: number }[] = [];
  let cursor = 0;
  return {
    rng: {
      nextInt(stream, maxExclusive) {
        seen.push({ stream, maxExclusive });
        const value = draws[Math.min(cursor, draws.length - 1)] ?? 0;
        cursor += 1;
        return value;
      },
    },
    seen,
    drawCount: () => cursor,
  };
}

function eventsOfType<T extends CivicsKnowledgeEventDraft['type']>(
  events: readonly CivicsKnowledgeEventDraft[],
  type: T,
): Extract<CivicsKnowledgeEventDraft, { type: T }>[] {
  return events.filter((event): event is Extract<CivicsKnowledgeEventDraft, { type: T }> => event.type === type);
}

const DEFAULT_CHARACTERS: CivicsKnowledgeCharacterProjection[] = characters([
  { characterId: 'character-1', skillXP: 100 },
  { characterId: 'character-2', skillXP: 160 },
  { characterId: 'character-3', skillXP: 80 },
]);

function monthlyInput(overrides: Partial<MonthlyInput> = {}): MonthlyInput {
  return {
    monthIndex: 1,
    knowledge: knowledgeState({
      carriers: {
        [K01]: ['character-1'],
        [K02]: ['character-1'],
        [K03]: ['character-1'],
        [K04]: ['character-1'],
      },
    }),
    research: [],
    institutions: [],
    blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
    characters: DEFAULT_CHARACTERS,
    knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
    teachingCompletions: [],
    rules: RULES,
    rng: scriptedRng([9999]).rng,
    ...overrides,
  };
}

function advanceInput(overrides: Partial<AdvanceInput> = {}): AdvanceInput {
  return {
    monthIndex: 1,
    research: [],
    institutions: [],
    blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
    characters: DEFAULT_CHARACTERS,
    knowledge: knowledgeState(),
    knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
    accounts: accounts(1000),
    rules: RULES,
    ...overrides,
  };
}

function startInput(overrides: Partial<StartInput> = {}): StartInput {
  return {
    monthIndex: 5,
    research: [],
    nextProjectSerial: 1,
    institutions: [makeAcademy(1, 'character-1', 'character-2')],
    blueprints: BLUEPRINTS as readonly CivicsKnowledgeBlueprintContent[],
    characters: characters([
      { characterId: 'character-1', skillXP: 160 },
      { characterId: 'character-2', skillXP: 70 },
    ]),
    knowledge: knowledgeState(),
    knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
    accounts: accounts(100),
    rules: RULES,
    request: { actorId: 'character-1', institutionId: INST_1, knowledgeId: K05, trigger: 'player' },
    ...overrides,
  };
}

describe('research points and breakthrough probability helpers', () => {
  it('computes scholar points as min(12, 4 + floor(skillXP / 100)) gated at 60 skill XP', () => {
    expect(RULES.minScholarSkillXP).toBe(60);
    expect(researchPointsForScholar(0, RULES)).toBe(0);
    expect(researchPointsForScholar(59, RULES)).toBe(0);
    expect(researchPointsForScholar(60, RULES)).toBe(4);
    expect(researchPointsForScholar(99, RULES)).toBe(4);
    expect(researchPointsForScholar(100, RULES)).toBe(5);
    expect(researchPointsForScholar(799, RULES)).toBe(11);
    expect(researchPointsForScholar(800, RULES)).toBe(12);
    expect(researchPointsForScholar(100_000, RULES)).toBe(12);
  });

  it('computes breakthrough BP as 3500 + 1500 * overshoot capped at 10000', () => {
    expect(RULES.breakthroughBaseBP).toBe(3500);
    expect(breakthroughProbabilityBP(0, RULES)).toBe(3500);
    expect(breakthroughProbabilityBP(1, RULES)).toBe(5000);
    expect(breakthroughProbabilityBP(2, RULES)).toBe(6500);
    expect(breakthroughProbabilityBP(3, RULES)).toBe(8000);
    expect(breakthroughProbabilityBP(4, RULES)).toBe(9500);
    expect(breakthroughProbabilityBP(5, RULES)).toBe(10000);
    expect(breakthroughProbabilityBP(100, RULES)).toBe(10000);
    expect(breakthroughProbabilityBP(-3, RULES)).toBe(3500);
  });
});

describe('startResearch', () => {
  it('starts a player research project with the scholars of the active academy', () => {
    const result = startResearch(startInput());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.patch.nextProjectSerial).toBe(2);
    expect(result.patch.knowledge).toEqual(startInput().knowledge);
    expect(result.patch.research).toEqual([
      makeProject(1, INST_1, K05, { startedMonthIndex: 5 }),
    ]);
    expect(result.economy).toEqual([]);
    expect(result.events).toEqual([
      {
        type: 'research_started',
        payload: {
          projectId: formatSequenceId('project', 1),
          institutionId: INST_1,
          knowledgeId: K05,
          scholarIds: ['character-1', 'character-2'],
          trigger: 'player',
        },
      },
    ]);
  });

  it('carries the emergence trigger and sorts scholars by stable id', () => {
    const result = startResearch(startInput({
      characters: characters([
        { characterId: 'character-2', skillXP: 70 },
        { characterId: 'character-1', skillXP: 160 },
      ]),
      request: { actorId: 'character-2', institutionId: INST_1, knowledgeId: K05, trigger: 'emergence' },
    }));
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    const started = eventsOfType(result.events, 'research_started')[0]!;
    expect(started.payload.scholarIds).toEqual(['character-1', 'character-2']);
    expect(started.payload.trigger).toBe('emergence');
  });

  it('rejects non-scholars, dead scholars, low-skill actors and non-active hosts as UNAUTHORIZED_ACTOR', () => {
    expect(startResearch(startInput({
      request: { actorId: 'character-3', institutionId: INST_1, knowledgeId: K05, trigger: 'player' },
    }))).toEqual({ ok: false, code: 'UNAUTHORIZED_ACTOR' });

    expect(startResearch(startInput({
      characters: characters([
        { characterId: 'character-1', alive: false, skillXP: 160 },
        { characterId: 'character-2', skillXP: 70 },
      ]),
    }))).toEqual({ ok: false, code: 'UNAUTHORIZED_ACTOR' });

    expect(startResearch(startInput({
      characters: characters([
        { characterId: 'character-1', skillXP: 59 },
        { characterId: 'character-2', skillXP: 70 },
      ]),
    }))).toEqual({ ok: false, code: 'UNAUTHORIZED_ACTOR' });

    const declining = makeAcademy(1, 'character-1', 'character-2', { status: 'declining' });
    expect(startResearch(startInput({ institutions: [declining] })))
      .toEqual({ ok: false, code: 'UNAUTHORIZED_ACTOR' });

    const granary = makeInstitution(GRANARY, 1, { roles: { steward: 'character-1' } });
    expect(startResearch(startInput({ institutions: [granary] })))
      .toEqual({ ok: false, code: 'UNAUTHORIZED_ACTOR' });
  });

  it('rejects known, non-researchable or prerequisite-blocked knowledge as KNOWLEDGE_NOT_RESEARCHABLE', () => {
    expect(startResearch(startInput({
      knowledge: knowledgeState({ known: [...CIVICS_INITIAL_KNOWLEDGE_IDS, K05] }),
    }))).toEqual({ ok: false, code: 'KNOWLEDGE_NOT_RESEARCHABLE' });

    expect(startResearch(startInput({
      request: { actorId: 'character-1', institutionId: INST_1, knowledgeId: K01, trigger: 'player' },
    }))).toEqual({ ok: false, code: 'KNOWLEDGE_NOT_RESEARCHABLE' });

    expect(startResearch(startInput({
      request: { actorId: 'character-1', institutionId: INST_1, knowledgeId: K10, trigger: 'player' },
    }))).toEqual({ ok: false, code: 'KNOWLEDGE_NOT_RESEARCHABLE' });
  });

  it('rejects busy academies, duplicate knowledge projects and the ten-project cap as RESEARCH_SLOT_BUSY', () => {
    expect(startResearch(startInput({
      research: [makeProject(1, INST_1, K07)],
      nextProjectSerial: 2,
    }))).toEqual({ ok: false, code: 'RESEARCH_SLOT_BUSY' });

    expect(startResearch(startInput({
      institutions: [makeAcademy(1, 'character-1', 'character-2'), makeAcademy(2, 'character-2', 'character-1')],
      research: [makeProject(1, INST_2, K05)],
      nextProjectSerial: 2,
      request: { actorId: 'character-1', institutionId: INST_1, knowledgeId: K05, trigger: 'player' },
    }))).toEqual({ ok: false, code: 'RESEARCH_SLOT_BUSY' });

    const full = Array.from({ length: M6_MAX_RESEARCH_PROJECTS }, (_, index) =>
      makeProject(index + 1, formatSequenceId('institution', index + 2), K07));
    expect(startResearch(startInput({
      research: full,
      nextProjectSerial: M6_MAX_RESEARCH_PROJECTS + 1,
    }))).toEqual({ ok: false, code: 'RESEARCH_SLOT_BUSY' });
  });

  it('rejects insufficient materials stock as INSUFFICIENT_STOCK', () => {
    expect(startResearch(startInput({ accounts: accounts(1) })))
      .toEqual({ ok: false, code: 'INSUFFICIENT_STOCK' });
    expect(startResearch(startInput({ accounts: accounts(2) })).ok).toBe(true);
  });

  it('allows researching a lost knowledge entry', () => {
    const result = startResearch(startInput({
      knowledge: knowledgeState({ lost: [K05] }),
    }));
    expect(result.ok).toBe(true);
  });
});

describe('advanceResearchMonth', () => {
  it('consumes materials and accumulates scholar points, tracking overshoot months', () => {
    const institution = makeAcademy(1, 'character-1', 'character-2');
    const project = makeProject(1, institution.institutionId, K05);
    const first = advanceResearchMonth(advanceInput({
      monthIndex: 1,
      research: [project],
      institutions: [institution],
    }));
    expect(first.economy).toEqual([
      { kind: 'consumption', settlementId: S1, resourceId: MATERIALS, amount: 2 },
    ]);
    expect(first.events).toEqual([]);
    expect(first.patch.research[0]).toEqual({ ...project, points: 10, overshootMonths: 0, stalledMonths: 0 });

    const atTarget = advanceResearchMonth(advanceInput({
      monthIndex: 2,
      research: [{ ...project, points: 48 }],
      institutions: [institution],
    }));
    expect(atTarget.patch.research[0]).toEqual({
      ...project, points: 58, overshootMonths: 1, stalledMonths: 0,
    });
  });

  it('stalls without deducting when materials are insufficient and resets stalls on payment', () => {
    const institution = makeAcademy(1, 'character-1', 'character-2');
    const project = makeProject(1, institution.institutionId, K05, { points: 10, stalledMonths: 1 });
    const stalled = advanceResearchMonth(advanceInput({
      research: [project],
      institutions: [institution],
      accounts: accounts(1),
    }));
    expect(stalled.economy).toEqual([]);
    expect(stalled.patch.research[0]).toEqual({ ...project, stalledMonths: 2, points: 10 });

    const paid = advanceResearchMonth(advanceInput({
      research: [project],
      institutions: [institution],
      accounts: accounts(2),
    }));
    expect(paid.economy).toEqual([
      { kind: 'consumption', settlementId: S1, resourceId: MATERIALS, amount: 2 },
    ]);
    expect(paid.patch.research[0]).toEqual({
      ...project, stalledMonths: 0, points: 20, overshootMonths: 0,
    });
  });

  it('merges research material consumption per settlement and never overdraws', () => {
    const first = makeAcademy(1, 'character-1', 'character-2');
    const second = makeAcademy(2, 'character-2', 'character-1');
    const research = [
      makeProject(2, second.institutionId, K07),
      makeProject(1, first.institutionId, K05),
    ];
    const merged = advanceResearchMonth(advanceInput({
      research,
      institutions: [second, first],
      accounts: accounts(4),
    }));
    expect(merged.economy).toEqual([
      { kind: 'consumption', settlementId: S1, resourceId: MATERIALS, amount: 4 },
    ]);
    expect(merged.patch.research.map((entry) => entry.stalledMonths)).toEqual([0, 0]);

    const short = advanceResearchMonth(advanceInput({
      research,
      institutions: [second, first],
      accounts: accounts(3),
    }));
    expect(short.economy).toEqual([
      { kind: 'consumption', settlementId: S1, resourceId: MATERIALS, amount: 2 },
    ]);
    expect(short.patch.research.find((entry) => entry.projectId === formatSequenceId('project', 1))!.stalledMonths).toBe(0);
    expect(short.patch.research.find((entry) => entry.projectId === formatSequenceId('project', 2))!.stalledMonths).toBe(1);
  });

  it('leaves cancelled candidates untouched: missing host, non-active host or already-known knowledge', () => {
    const institution = makeAcademy(1, 'character-1', 'character-2');
    const missingHost = makeProject(1, formatSequenceId('institution', 9), K05, { points: 5 });
    const declined = makeAcademy(2, 'character-1', 'character-2', { status: 'declining' });
    const declinedProject = makeProject(2, declined.institutionId, K07, { points: 5 });
    const knownProject = makeProject(3, institution.institutionId, K05, { points: 5 });
    const result = advanceResearchMonth(advanceInput({
      research: [missingHost, declinedProject, knownProject],
      institutions: [institution, declined],
      knowledge: knowledgeState({ known: [...CIVICS_INITIAL_KNOWLEDGE_IDS, K05] }),
    }));
    expect(result.economy).toEqual([]);
    expect(result.patch.research).toEqual([missingHost, declinedProject, knownProject]);
  });
});

describe('resolveKnowledgeMonthly: research cancellation', () => {
  it('cancels projects whose academy dissolved or is no longer active', () => {
    const institution = makeAcademy(1, 'character-1', 'character-2', { status: 'declining' });
    const project = makeProject(1, institution.institutionId, K05);
    const result = resolveKnowledgeMonthly(monthlyInput({
      research: [project],
      institutions: [institution],
    }));
    expect(result.patch.research).toEqual([]);
    expect(eventsOfType(result.events, 'research_cancelled')).toEqual([
      { type: 'research_cancelled', payload: { projectId: project.projectId, reason: 'institution_dissolved' } },
    ]);
  });

  it('cancels projects for knowledge invented elsewhere', () => {
    const institution = makeAcademy(1, 'character-1', 'character-2');
    const project = makeProject(1, institution.institutionId, K05);
    const result = resolveKnowledgeMonthly(monthlyInput({
      research: [project],
      institutions: [institution],
      knowledge: knowledgeState({
        known: [...CIVICS_INITIAL_KNOWLEDGE_IDS, K05],
        carriers: { [K01]: ['character-1'], [K02]: ['character-1'], [K03]: ['character-1'], [K04]: ['character-1'] },
      }),
    }));
    expect(result.patch.research).toEqual([]);
    expect(eventsOfType(result.events, 'research_cancelled')).toEqual([
      { type: 'research_cancelled', payload: { projectId: project.projectId, reason: 'invented_elsewhere' } },
    ]);
  });

  it('cancels a project after three consecutive stalled months and clears its progress', () => {
    const institution = makeAcademy(1, 'character-1', 'character-2');
    let project: CivicsResearch = makeProject(1, institution.institutionId, K05, { points: 40 });
    const knowledge = knowledgeState({
      carriers: {
        [K01]: ['character-1'],
        [K02]: ['character-1'],
        [K03]: ['character-1'],
        [K04]: ['character-1'],
      },
    });
    for (let month = 1; month <= 2; month += 1) {
      const advanced = advanceResearchMonth(advanceInput({
        monthIndex: month,
        research: [project],
        institutions: [institution],
        knowledge,
        accounts: accounts(1),
      }));
      project = advanced.patch.research[0]!;
      const monthly = resolveKnowledgeMonthly(monthlyInput({
        monthIndex: month,
        research: [project],
        institutions: [institution],
        knowledge,
      }));
      expect(eventsOfType(monthly.events, 'research_cancelled')).toEqual([]);
      expect(monthly.patch.research).toHaveLength(1);
    }
    expect(project.stalledMonths).toBe(2);
    const thirdAdvance = advanceResearchMonth(advanceInput({
      monthIndex: 3,
      research: [project],
      institutions: [institution],
      knowledge,
      accounts: accounts(1),
    }));
    const third = resolveKnowledgeMonthly(monthlyInput({
      monthIndex: 3,
      research: thirdAdvance.patch.research,
      institutions: [institution],
      knowledge,
    }));
    expect(thirdAdvance.economy).toEqual([]);
    expect(third.patch.research).toEqual([]);
    expect(eventsOfType(third.events, 'research_cancelled')).toEqual([
      { type: 'research_cancelled', payload: { projectId: project.projectId, reason: 'stalled' } },
    ]);
    const restart = startResearch(startInput({
      research: [],
      knowledge,
    }));
    expect(restart.ok).toBe(true);
    if (restart.ok) expect(restart.patch.research[0]!.points).toBe(0);
  });
});

describe('resolveKnowledgeMonthly: transmissions', () => {
  it('teaches from a carrier teacher to a living learner at most once per knowledge per month', () => {
    const knowledge = knowledgeState({
      carriers: {
        [K01]: ['character-1'],
        [K02]: ['character-3'],
        [K03]: ['character-3'],
        [K04]: ['character-3'],
      },
    });
    const result = resolveKnowledgeMonthly(monthlyInput({
      knowledge,
      teachingCompletions: [
        { teacherId: 'character-1', learnerId: 'character-2' },
        { teacherId: 'character-1', learnerId: 'character-3' },
      ],
    }));
    const transmitted = eventsOfType(result.events, 'knowledge_transmitted');
    expect(transmitted).toHaveLength(1);
    expect(transmitted[0]!.payload.via).toBe('teaching');
    expect(transmitted[0]!.payload.teacherId).toBe('character-1');
    expect(transmitted[0]!.payload.learnerId).toBe('character-2');
    expect(transmitted[0]!.payload.knowledgeId).toBe(K01);
    const output = result.patch.knowledge.find((entry) => entry.knowledgeId === K01)!;
    expect(output.carrierIds).toEqual(['character-1', 'character-2']);
  });

  it('ignores non-carrier teachers, dead learners, self teaching and existing carriers', () => {
    const result = resolveKnowledgeMonthly(monthlyInput({
      knowledge: knowledgeState({
        carriers: {
          [K01]: ['character-1'],
          [K02]: ['character-1'],
          [K03]: ['character-1'],
          [K04]: ['character-1'],
        },
      }),
      characters: characters([
        { characterId: 'character-1', skillXP: 100 },
        { characterId: 'character-2', skillXP: 100 },
        { characterId: 'character-3', alive: false, skillXP: 100 },
        { characterId: 'character-4', skillXP: 100 },
      ]),
      teachingCompletions: [
        { teacherId: 'character-2', learnerId: 'character-4' },
        { teacherId: 'character-1', learnerId: 'character-3' },
        { teacherId: 'character-1', learnerId: 'character-1' },
        { teacherId: 'character-1', learnerId: 'character-1' },
      ],
    }));
    expect(eventsOfType(result.events, 'knowledge_transmitted')).toEqual([]);
  });

  it('teaches every knowledge a carrier teacher holds that the learner lacks, one event per knowledge', () => {
    const knowledge = knowledgeState({
      carriers: {
        [K01]: ['character-1'],
        [K02]: ['character-1'],
        [K03]: ['character-1'],
        [K04]: ['character-1'],
      },
    });
    const result = resolveKnowledgeMonthly(monthlyInput({
      knowledge,
      teachingCompletions: [{ teacherId: 'character-1', learnerId: 'character-2' }],
    }));
    const transmitted = eventsOfType(result.events, 'knowledge_transmitted');
    expect(transmitted.map((event) => event.payload)).toEqual([
      { knowledgeId: K01, learnerId: 'character-2', teacherId: 'character-1', via: 'teaching' },
      { knowledgeId: K02, learnerId: 'character-2', teacherId: 'character-1', via: 'teaching' },
      { knowledgeId: K03, learnerId: 'character-2', teacherId: 'character-1', via: 'teaching' },
      { knowledgeId: K04, learnerId: 'character-2', teacherId: 'character-1', via: 'teaching' },
    ]);
    for (const knowledgeId of [K01, K02, K03, K04]) {
      const output = result.patch.knowledge.find((entry) => entry.knowledgeId === knowledgeId)!;
      expect(output.carrierIds).toEqual(['character-1', 'character-2']);
    }
  });

  it('shares one monthly transmitted set across every active academy so a knowledge is transmitted once', () => {
    const fullCarriers = ['character-1', 'character-2', 'character-3', 'character-4', 'character-5', 'character-6', 'character-7', 'character-8'];
    const knowledge = knowledgeState({
      carriers: {
        [K01]: ['character-1'],
        [K02]: fullCarriers,
        [K03]: fullCarriers,
        [K04]: fullCarriers,
      },
    });
    const academyA = makeAcademy(1, 'character-1', 'character-9');
    const academyB = makeAcademy(2, 'character-1', 'character-10');
    const result = resolveKnowledgeMonthly(monthlyInput({
      monthIndex: 6,
      knowledge,
      characters: characters([
        ...fullCarriers.map((characterId) => ({ characterId })),
        { characterId: 'character-9' },
        { characterId: 'character-10' },
      ]),
      institutions: [academyB, academyA],
    }));
    const transmitted = eventsOfType(result.events, 'knowledge_transmitted');
    expect(transmitted.map((event) => event.payload)).toEqual([
      { knowledgeId: K01, learnerId: 'character-9', teacherId: null, via: 'academy' },
    ]);
    const k01 = result.patch.knowledge.find((entry) => entry.knowledgeId === K01)!;
    expect(k01.carrierIds).toEqual(['character-1', 'character-9']);
  });

  it('stops the month at 12 transmissions across completions and academy phases', () => {
    const knowledge = knowledgeState({
      known: CIVICS_KNOWLEDGE_IDS,
      carriers: Object.fromEntries(CIVICS_KNOWLEDGE_IDS.map((knowledgeId) => [knowledgeId, ['character-1']])),
    });
    const result = resolveKnowledgeMonthly(monthlyInput({
      monthIndex: 6,
      knowledge,
      characters: characters([
        { characterId: 'character-1' },
        { characterId: 'character-2' },
        { characterId: 'character-3' },
      ]),
      institutions: [makeAcademy(1, 'character-1', 'character-2')],
      teachingCompletions: [
        { teacherId: 'character-1', learnerId: 'character-2' },
        { teacherId: 'character-1', learnerId: 'character-3' },
      ],
    }));
    const transmitted = eventsOfType(result.events, 'knowledge_transmitted');
    expect(transmitted).toHaveLength(12);
    expect(transmitted.every((event) => event.payload.via === 'teaching')).toBe(true);
    expect(transmitted.every((event) => event.payload.learnerId === 'character-2')).toBe(true);
    expect(transmitted.map((event) => event.payload.knowledgeId)).toEqual([...CIVICS_KNOWLEDGE_IDS].sort(compareStableIds));
  });

  it('transmits one knowledge per active academy every six months with a scholar learner', () => {
    const academy = makeAcademy(1, 'character-1', 'character-2');
    const knowledge = knowledgeState({
      carriers: {
        [K01]: ['character-1'],
        [K02]: ['character-1'],
        [K03]: ['character-1'],
        [K04]: ['character-1'],
      },
    });
    const before = resolveKnowledgeMonthly(monthlyInput({
      monthIndex: 5,
      institutions: [academy],
      knowledge,
    }));
    expect(eventsOfType(before.events, 'knowledge_transmitted')).toEqual([]);

    const cycle = resolveKnowledgeMonthly(monthlyInput({
      monthIndex: 6,
      institutions: [academy],
      knowledge,
    }));
    const transmitted = eventsOfType(cycle.events, 'knowledge_transmitted');
    expect(transmitted).toHaveLength(1);
    expect(transmitted[0]!.payload.teacherId).toBeNull();
    expect(transmitted[0]!.payload.via).toBe('academy');
    expect(['character-1', 'character-2']).toContain(transmitted[0]!.payload.learnerId);
    const output = cycle.patch.knowledge.find((entry) => entry.knowledgeId === transmitted[0]!.payload.knowledgeId)!;
    expect(output.carrierIds).toContain(transmitted[0]!.payload.learnerId);
  });

  it('never grows carriers past 8 and skips teaching or academy transmission when full', () => {
    const fullCarriers = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'];
    const chars = [
      ...fullCarriers.map((id) => ({ characterId: id, skillXP: 100 })),
      { characterId: 'c9', skillXP: 100 },
    ];
    const academy = makeAcademy(1, 'c1', 'c9');
    const knowledge = knowledgeState({
      carriers: {
        [K01]: fullCarriers,
        [K02]: ['c1'],
        [K03]: ['c1'],
        [K04]: ['c1'],
      },
    });
    const result = resolveKnowledgeMonthly(monthlyInput({
      monthIndex: 6,
      institutions: [academy],
      knowledge,
      characters: characters(chars),
      teachingCompletions: [{ teacherId: 'c1', learnerId: 'c9' }],
    }));
    const k01 = result.patch.knowledge.find((entry) => entry.knowledgeId === K01)!;
    expect(k01.carrierIds).toEqual(fullCarriers);
    for (const entry of result.patch.knowledge) {
      expect(entry.carrierIds.length).toBeLessThanOrEqual(RULES.maxKnowledgeCarriers);
    }
    for (const event of eventsOfType(result.events, 'knowledge_transmitted')) {
      expect(event.payload.knowledgeId).not.toBe(K01);
    }
  });
});

describe('resolveKnowledgeMonthly: archives and loss', () => {
  it('loads known knowledge into an active archive up to capacity (6 with sealing lore)', () => {
    const archive = makeArchive(1);
    const knowledge = knowledgeState({
      known: [...CIVICS_INITIAL_KNOWLEDGE_IDS, K05, K07, K11],
      carriers: {
        [K01]: ['character-1'],
        [K02]: ['character-1', 'character-2'],
        [K03]: ['character-1', 'character-2', 'character-3'],
        [K04]: [],
        [K05]: [],
        [K07]: ['character-1'],
        [K11]: ['character-1', 'character-2'],
      },
    });
    const result = resolveKnowledgeMonthly(monthlyInput({ knowledge, institutions: [archive] }));
    const archived = result.patch.knowledge.filter((entry) => entry.archivedInInstitutionId === archive.institutionId);
    expect(archived.length).toBe(RULES.archiveCapacityWithSealingLore);
    // Lowest-carrier known entries load first; k-04 and k-05 tie on 0 carriers, then stable id.
    expect(archived.map((entry) => entry.knowledgeId)).toContain(K04);
    expect(archived.map((entry) => entry.knowledgeId)).toContain(K05);

    const withoutSealing = resolveKnowledgeMonthly(monthlyInput({
      knowledge: knowledgeState({
        carriers: {
          [K01]: ['character-1'],
          [K02]: ['character-1'],
          [K03]: ['character-1'],
          [K04]: ['character-1'],
        },
      }),
      institutions: [archive],
    }));
    expect(withoutSealing.patch.knowledge.filter((entry) => entry.archivedInInstitutionId !== null))
      .toHaveLength(RULES.archiveCapacityBase);
  });

  it('loses knowledge only when every carrier is dead and no active archive preserves it', () => {
    const archive = makeArchive(1);
    const baseCarriers = {
      [K01]: ['character-1', 'character-2'],
      [K02]: ['character-2'],
      [K03]: ['character-2'],
      [K04]: ['character-2'],
    };
    const partial = resolveKnowledgeMonthly(monthlyInput({
      knowledge: knowledgeState({ carriers: baseCarriers }),
      characters: characters([
        { characterId: 'character-1', alive: false },
        { characterId: 'character-2', alive: true },
      ]),
    }));
    const partialK01 = partial.patch.knowledge.find((entry) => entry.knowledgeId === K01)!;
    expect(partialK01.status).toBe('known');
    expect(partialK01.carrierIds).toEqual(['character-2']);
    expect(eventsOfType(partial.events, 'knowledge_lost')).toEqual([]);

    const protectedResult = resolveKnowledgeMonthly(monthlyInput({
      knowledge: knowledgeState({ carriers: baseCarriers, archived: { [K01]: archive.institutionId } }),
      characters: characters([{ characterId: 'character-1', alive: false }, { characterId: 'character-2', alive: false }]),
      institutions: [archive],
    }));
    const protectedK01 = protectedResult.patch.knowledge.find((entry) => entry.knowledgeId === K01)!;
    expect(protectedK01.status).toBe('known');
    expect(protectedK01.carrierIds).toEqual([]);
    expect(protectedK01.archivedInInstitutionId).toBe(archive.institutionId);
    expect(eventsOfType(protectedResult.events, 'knowledge_lost').some((event) => event.payload.knowledgeId === K01))
      .toBe(false);

    const deadResult = resolveKnowledgeMonthly(monthlyInput({
      knowledge: knowledgeState({
        known: [...CIVICS_INITIAL_KNOWLEDGE_IDS, K05],
        carriers: {
          [K01]: ['character-1'],
          [K02]: ['character-2'],
          [K03]: ['character-2'],
          [K04]: ['character-2'],
          [K05]: ['character-2'],
        },
        archived: { [K01]: archive.institutionId },
      }),
      characters: characters([
        { characterId: 'character-1', alive: true },
        { characterId: 'character-2', alive: false },
      ]),
      institutions: [archive],
    }));
    // K01 still has carrier character-1; K05 lost its only carrier and the archive is
    // already full with K01..K04, so K05 is lost.
    expect(deadResult.patch.knowledge.find((entry) => entry.knowledgeId === K05)!.status).toBe('lost');
    expect(eventsOfType(deadResult.events, 'knowledge_lost')).toEqual([
      { type: 'knowledge_lost', payload: { knowledgeId: K05, reason: 'carriers_dead' } },
    ]);
  });

  it('clears fingers to a dissolved archive and loses unprotected knowledge in the same month', () => {
    const dissolved = formatSequenceId('institution', 7);
    const result = resolveKnowledgeMonthly(monthlyInput({
      knowledge: knowledgeState({
        carriers: {
          [K01]: [],
          [K02]: ['character-1'],
          [K03]: ['character-1'],
          [K04]: ['character-1'],
        },
        archived: { [K01]: dissolved },
      }),
      institutions: [],
    }));
    const k01 = result.patch.knowledge.find((entry) => entry.knowledgeId === K01)!;
    expect(k01.status).toBe('lost');
    expect(k01.archivedInInstitutionId).toBeNull();
    expect(eventsOfType(result.events, 'knowledge_lost')).toEqual([
      { type: 'knowledge_lost', payload: { knowledgeId: K01, reason: 'archive_dissolved' } },
    ]);
  });

  it('keeps a dissolved-archive knowledge alive when it still has a living carrier', () => {
    const dissolved = formatSequenceId('institution', 7);
    const result = resolveKnowledgeMonthly(monthlyInput({
      knowledge: knowledgeState({
        carriers: {
          [K01]: ['character-1'],
          [K02]: ['character-1'],
          [K03]: ['character-1'],
          [K04]: ['character-1'],
        },
        archived: { [K01]: dissolved },
      }),
      institutions: [],
    }));
    const k01 = result.patch.knowledge.find((entry) => entry.knowledgeId === K01)!;
    expect(k01.status).toBe('known');
    expect(k01.archivedInInstitutionId).toBeNull();
    expect(eventsOfType(result.events, 'knowledge_lost')).toEqual([]);
  });

  it('cascades loss to known dependents so known prerequisites always stay known', () => {
    const result = resolveKnowledgeMonthly(monthlyInput({
      knowledge: knowledgeState({
        known: [...CIVICS_INITIAL_KNOWLEDGE_IDS, K05],
        carriers: {
          [K01]: ['character-1'],
          [K02]: ['character-1'],
          [K03]: ['character-1'],
          [K04]: ['character-1'],
          [K05]: ['character-2'],
        },
      }),
      characters: characters([
        { characterId: 'character-1', alive: false },
        { characterId: 'character-2', alive: true },
      ]),
    }));
    const k01 = result.patch.knowledge.find((entry) => entry.knowledgeId === K01)!;
    const k05 = result.patch.knowledge.find((entry) => entry.knowledgeId === K05)!;
    expect(k01.status).toBe('lost');
    expect(k05.status).toBe('lost');
    expect(k05.carrierIds).toEqual([]);
    expect(eventsOfType(result.events, 'knowledge_lost')).toEqual([
      { type: 'knowledge_lost', payload: { knowledgeId: K01, reason: 'carriers_dead' } },
      { type: 'knowledge_lost', payload: { knowledgeId: K02, reason: 'carriers_dead' } },
      { type: 'knowledge_lost', payload: { knowledgeId: K03, reason: 'carriers_dead' } },
      { type: 'knowledge_lost', payload: { knowledgeId: K04, reason: 'carriers_dead' } },
      { type: 'knowledge_lost', payload: { knowledgeId: K05, reason: 'carriers_dead' } },
    ]);
  });

  it('stops granting a lost knowledge bonus in the economy optimizer', () => {
    const granary = makeInstitution(GRANARY, 1, { roles: { steward: 'character-1' } });
    const known = resolveInstitutionEconomyMonth({
      institutions: [granary],
      blueprints: BLUEPRINTS,
      knowledgeState: knowledgeState({ carriers: { [K01]: ['character-1'] } }),
      knowledgeEntries: KNOWLEDGE_ENTRIES,
      accounts: accounts(100),
    });
    const lostKnowledge = knowledgeState({
      known: [K02, K03, K04],
      lost: [K01],
      carriers: { [K02]: ['character-1'], [K03]: ['character-1'], [K04]: ['character-1'] },
    });
    const lost = resolveInstitutionEconomyMonth({
      institutions: [granary],
      blueprints: BLUEPRINTS,
      knowledgeState: lostKnowledge,
      knowledgeEntries: KNOWLEDGE_ENTRIES,
      accounts: accounts(100),
    });
    const foodOf = (result: typeof known) => result.economy
      .filter((operation) => operation.kind === 'production' && operation.resourceId === CIVICS_RESOURCE_IDS.food)
      .reduce((sum, operation) => sum + operation.amount, 0);
    expect(foodOf(known)).toBe(4);
    expect(lostKnowledge.find((entry) => entry.knowledgeId === K01)!.status).toBe('lost');
    expect(foodOf(lost)).toBe(3);
  });
});

describe('resolveKnowledgeMonthly: breakthroughs and reinvention', () => {
  const academy = makeAcademy(1, 'character-1', 'character-2');

  it('turns a breakthrough draw into knowledge_invented with the project id and scholar carriers', () => {
    const project = makeProject(1, academy.institutionId, K05, { points: 48 });
    const script = scriptedRng([0]);
    const result = resolveKnowledgeMonthly(monthlyInput({
      monthIndex: 7,
      research: [project],
      institutions: [academy],
      rng: script.rng,
    }));
    expect(script.seen).toEqual([{ stream: M6_RNG_STREAMS.research, maxExclusive: 10_000 }]);
    expect(result.patch.research).toEqual([]);
    const k05 = result.patch.knowledge.find((entry) => entry.knowledgeId === K05)!;
    expect(k05.status).toBe('known');
    expect(k05.inventedMonthIndex).toBe(7);
    expect(k05.inventorId).toBe('character-1');
    expect(k05.carrierIds).toEqual(['character-1', 'character-2']);
    expect(k05.archivedInInstitutionId).toBeNull();
    expect(eventsOfType(result.events, 'knowledge_invented')).toEqual([
      {
        type: 'knowledge_invented',
        payload: {
          knowledgeId: K05,
          origin: 'research',
          inventorId: 'character-1',
          projectId: project.projectId,
          carrierIds: ['character-1', 'character-2'],
        },
      },
    ]);
  });

  it('keeps the project when the draw misses and respects the capped probability per overshoot month', () => {
    const project = makeProject(1, academy.institutionId, K05, { points: 48 });
    const miss = resolveKnowledgeMonthly(monthlyInput({
      research: [project],
      institutions: [academy],
      rng: scriptedRng([3500]).rng,
    }));
    expect(miss.patch.research).toEqual([project]);
    expect(eventsOfType(miss.events, 'knowledge_invented')).toEqual([]);

    const overshoot4 = makeProject(1, academy.institutionId, K05, { points: 48, overshootMonths: 4 });
    const miss9500 = resolveKnowledgeMonthly(monthlyInput({
      research: [overshoot4],
      institutions: [academy],
      rng: scriptedRng([9500]).rng,
    }));
    expect(eventsOfType(miss9500.events, 'knowledge_invented')).toEqual([]);
    const hit9499 = resolveKnowledgeMonthly(monthlyInput({
      research: [overshoot4],
      institutions: [academy],
      rng: scriptedRng([9499]).rng,
    }));
    expect(eventsOfType(hit9499.events, 'knowledge_invented')).toHaveLength(1);

    const capped = makeProject(1, academy.institutionId, K05, { points: 48, overshootMonths: 5 });
    const always = resolveKnowledgeMonthly(monthlyInput({
      research: [capped],
      institutions: [academy],
      rng: scriptedRng([9999]).rng,
    }));
    expect(eventsOfType(always.events, 'knowledge_invented')).toHaveLength(1);
  });

  it('does not draw before the target is reached or without an eligible scholar', () => {
    const below = makeProject(1, academy.institutionId, K05, { points: 47 });
    const noDraw = scriptedRng([0]);
    resolveKnowledgeMonthly(monthlyInput({
      research: [below],
      institutions: [academy],
      rng: noDraw.rng,
    }));
    expect(noDraw.drawCount()).toBe(0);

    const noScholar = makeAcademy(2, null, null);
    const project = makeProject(2, noScholar.institutionId, K07, { points: 48 });
    const noScholarDraw = scriptedRng([0]);
    const result = resolveKnowledgeMonthly(monthlyInput({
      research: [project],
      institutions: [noScholar],
      rng: noScholarDraw.rng,
    }));
    expect(noScholarDraw.drawCount()).toBe(0);
    expect(eventsOfType(result.events, 'knowledge_invented')).toEqual([]);
    expect(result.patch.research).toEqual([project]);
  });

  it('uses the reinvention origin after loss and allows the reinvented knowledge to be taught again', () => {
    const lostKnowledge = knowledgeState({
      known: CIVICS_INITIAL_KNOWLEDGE_IDS,
      lost: [K05],
      carriers: {
        [K01]: ['character-1'],
        [K02]: ['character-1'],
        [K03]: ['character-1'],
        [K04]: ['character-1'],
      },
    });
    const start = startResearch(startInput({
      research: [],
      knowledge: lostKnowledge,
      knowledgeEntries: KNOWLEDGE_ENTRIES as readonly CivicsKnowledgeContentEntry[],
    }));
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    const project = start.patch.research[0]!;
    const result = resolveKnowledgeMonthly(monthlyInput({
      monthIndex: 9,
      research: [{ ...project, points: 48 }],
      institutions: [makeAcademy(1, 'character-1', 'character-2')],
      knowledge: start.patch.knowledge,
      rng: scriptedRng([0]).rng,
    }));
    const invented = eventsOfType(result.events, 'knowledge_invented');
    expect(invented).toEqual([
      {
        type: 'knowledge_invented',
        payload: {
          knowledgeId: K05,
          origin: 'reinvention',
          inventorId: 'character-1',
          projectId: project.projectId,
          carrierIds: ['character-1', 'character-2'],
        },
      },
    ]);
    const k05 = result.patch.knowledge.find((entry) => entry.knowledgeId === K05)!;
    expect(k05.status).toBe('known');

    const taught = resolveKnowledgeMonthly(monthlyInput({
      monthIndex: 10,
      knowledge: result.patch.knowledge,
      teachingCompletions: [{ teacherId: 'character-2', learnerId: 'character-3' }],
    }));
    const transmitted = eventsOfType(taught.events, 'knowledge_transmitted');
    expect(transmitted).toHaveLength(1);
    expect(transmitted[0]!.payload.knowledgeId).toBe(K05);
    expect(taught.patch.knowledge.find((entry) => entry.knowledgeId === K05)!.carrierIds)
      .toEqual(['character-1', 'character-2', 'character-3']);
  });
});

describe('resolveKnowledgeMonthly determinism', () => {
  it('is independent of research and teaching input ordering and of RNG stream seeding', () => {
    const academyA = makeAcademy(1, 'character-1', 'character-2');
    const academyB = makeAcademy(2, 'character-2', 'character-3');
    const knowledge = knowledgeState({
      known: [...CIVICS_INITIAL_KNOWLEDGE_IDS, K05, K07],
      carriers: {
        [K01]: ['character-1'],
        [K02]: ['character-1'],
        [K03]: ['character-1'],
        [K04]: ['character-1'],
        [K05]: [],
        [K07]: [],
      },
    });
    const research = [
      makeProject(1, academyA.institutionId, K05, { points: 48 }),
      makeProject(2, academyB.institutionId, K07, { points: 48 }),
    ];
    const completions = [
      { teacherId: 'character-1', learnerId: 'character-2' },
      { teacherId: 'character-2', learnerId: 'character-3' },
    ];
    const forward = resolveKnowledgeMonthly(monthlyInput({
      monthIndex: 6,
      knowledge,
      research,
      institutions: [academyB, academyA],
      teachingCompletions: completions,
      rng: scriptedRng([6000, 100]).rng,
    }));
    const reversed = resolveKnowledgeMonthly(monthlyInput({
      monthIndex: 6,
      knowledge,
      research: [...research].reverse(),
      institutions: [academyA, academyB],
      teachingCompletions: [...completions].reverse(),
      rng: scriptedRng([6000, 100]).rng,
    }));
    expect(reversed).toEqual(forward);
  });

  it('only touches the m6_research stream when a breakthrough draw is made', () => {
    const academy = makeAcademy(1, 'character-1', 'character-2');
    const streams = RngStreams.fromSeed('m6-research-determinism', [M6_RNG_STREAMS.research]);
    const rng: CivicsRngSource = {
      nextInt(stream, maxExclusive) {
        expect(stream).toBe(M6_RNG_STREAMS.research);
        return streams.nextInt(stream, maxExclusive);
      },
    };
    const project = makeProject(1, academy.institutionId, K05, { points: 48 });
    const first = resolveKnowledgeMonthly(monthlyInput({
      research: [project],
      institutions: [academy],
      rng,
    }));
    const secondStreams = RngStreams.fromSeed('m6-research-determinism', [M6_RNG_STREAMS.research]);
    const second = resolveKnowledgeMonthly(monthlyInput({
      research: [project],
      institutions: [academy],
      rng: { nextInt: (stream, maxExclusive) => secondStreams.nextInt(stream, maxExclusive) },
    }));
    expect(second).toEqual(first);
  });
});
