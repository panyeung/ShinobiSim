import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { PortResult } from '../../src/ui/adapters/port';
import type { FamilyDomainDto, SkillsDomainDto } from '../../src/ui/domains';
import type {
  DashboardDto,
  PersonDetailDto,
  PersonDeveloperDto,
  PersonSummaryDto,
  SessionScope,
  UiSnapshot,
  UiSession,
} from '../../src/ui/model';
import PersonPage, {
  PERSON_NON_CONTROLLED_GAP,
  acceptPersonRead,
  beginPersonRead,
  initialPersonReadState,
  personEntityKey,
  personView,
  type PersonBioLocalState,
  type PersonReadState,
} from '../../src/ui/pages/person';

type ActiveSession = Exclude<UiSession, { readonly kind: 'none' }>;

const SCOPE: SessionScope = { engine: 'm9', worldId: 'world_a', branchId: 'main' };
const CHARACTER_ID = 'character_000001';

const SUMMARY: PersonSummaryDto = {
  characterId: CHARACTER_ID,
  name: '沈青',
  ageMonths: 240,
  lifeStatus: 'living',
  locationId: 'province_01',
  locationName: '霜原',
  professionId: 'profession_swordsman',
  professionLabel: '剑客',
  health: { vitality: 700, energy: 500, injuryCount: 0, captive: false },
};

const DEV_DETAIL: PersonDeveloperDto = {
  goalIds: ['goal_1', 'goal_2'],
  genes: { trait_fire: [120, 380], trait_water: [200, 500] },
  utility: [{ kind: 'goal', id: 'goal_1', score: 120, month: 12 }],
  attributes: { strength: 500 },
  skills: { sword: { xp: 100 } },
  aptitudeBP: 10000,
};

function dashboardOf(): DashboardDto {
  return {
    scope: SCOPE,
    revision: 3,
    month: 12,
    controlledCharacterId: CHARACTER_ID,
    controlledCharacter: SUMMARY,
    controlledActivityLabel: '修行',
    population: { livingCharacters: 2, totalCharacters: 2, settlementPopulation: 100 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
  };
}

function sessionOf(overrides: Partial<ActiveSession> = {}): ActiveSession {
  return {
    kind: 'm9',
    epoch: 1,
    scope: SCOPE,
    capabilities: ['standard-legacy'],
    revision: 3,
    dashboard: dashboardOf(),
    lock: 'owned',
    ...overrides,
  };
}

function snapshotOf(options: {
  readonly session?: UiSession;
  readonly characterId?: string | null;
  readonly developer?: boolean;
} = {}): UiSnapshot {
  const params: Record<string, string> = {};
  if (options.characterId !== null) params.characterId = options.characterId ?? CHARACTER_ID;
  return {
    route: { id: 'person', params },
    session: options.session ?? sessionOf(),
    operation: { status: 'idle' },
    notices: [],
    prefs: { schemaVersion: 1, developer: options.developer === true, motion: 'system', helpSeen: false },
    catalog: [],
    selection: { characterId: null },
    developer: options.developer === true,
  };
}

function detailOf(overrides: Partial<PersonDetailDto> = {}): PersonDetailDto {
  return {
    scope: SCOPE,
    revision: 3,
    characterId: CHARACTER_ID,
    name: '沈青',
    ageMonths: 240,
    lifeStatus: 'living',
    deathMonth: null,
    deathCause: null,
    locationId: 'province_01',
    locationName: '霜原',
    professionId: 'profession_swordsman',
    professionLabel: '剑客',
    health: { vitality: 700, energy: 500, injuryCount: 0, captive: false },
    activityLabel: '修行',
    developer: null,
    ...overrides,
  };
}

function okDetail(value: PersonDetailDto | null): PortResult<PersonDetailDto | null> {
  return { ok: true, value };
}

function failedDetail(code = 'READ_FAILED'): PortResult<PersonDetailDto | null> {
  return {
    ok: false,
    code,
    dataStatus: 'unchanged',
    message: '读取人物详情失败；未写入、未改变任何数据。',
    nextStep: '未发生持久变更；修正后重试即可。',
  };
}

function visibleStrings(value: unknown, out: string[] = []): string[] {
  if (typeof value === 'string') {
    out.push(value);
  } else if (Array.isArray(value)) {
    for (const item of value) visibleStrings(item, out);
  } else if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) visibleStrings(item, out);
  }
  return out;
}

describe('M10 person view: empty, missing, not-found and rejected states', () => {
  it('default-exports a page component for the static route glob', () => {
    expect(typeof PersonPage).toBe('function');
  });

  it('returns an explicit missing-id empty state when the route has no valid character id', () => {
    const view = personView(snapshotOf({ characterId: null }), undefined);
    expect(view.state).toBe('missing-id');
    expect(view.person).toBeNull();
    expect(view.developer).toBeNull();
    expect(view.message.length).toBeGreaterThan(0);
    expect(view.returnHash).toBe('#/game/people');
    expect(view.returnLabel).toContain('人物列表');

    const invalid = personView(snapshotOf({ characterId: 'bad id' }), detailOf());
    expect(invalid.state).toBe('missing-id');
    expect(invalid.person).toBeNull();
  });

  it('treats undefined detail as no projection yet (not a not-found result)', () => {
    const view = personView(snapshotOf(), undefined);
    expect(view.state).toBe('no-detail');
    expect(view.person).toBeNull();
    expect(view.death).toBeNull();
    expect(view.message.length).toBeGreaterThan(0);
    expect(view.returnHash).toBe('#/game/people');
  });

  it('treats null detail as 「对象已不在」 with a reachable return control', () => {
    const view = personView(snapshotOf(), null);
    expect(view.state).toBe('not-found');
    expect(view.message).toContain('对象已不在');
    expect(view.returnHash).toBe('#/game/people');
    expect(view.returnLabel).toContain('人物列表');
    expect(view.person).toBeNull();
    expect(view.developer).toBeNull();
  });

  it('reports no-session and mismatched scope/character detail without crashing', () => {
    const noSession = personView(snapshotOf({ session: { kind: 'none' } }), detailOf());
    expect(noSession.state).toBe('no-session');
    expect(noSession.returnHash).toBe('#/menu');
    expect(noSession.message).toContain('尚未打开');

    const otherScope = personView(
      snapshotOf(),
      detailOf({ scope: { engine: 'm9', worldId: 'world_b', branchId: 'main' } }),
    );
    expect(otherScope.state).toBe('rejected');
    expect(otherScope.person).toBeNull();
    expect(otherScope.returnHash).toBe('#/game/people');

    const wrongCharacter = personView(snapshotOf(), detailOf({ characterId: 'character_000099' }));
    expect(wrongCharacter.state).toBe('rejected');
    expect(wrongCharacter.person).toBeNull();
  });
});

describe('M10 person view: life status, stage-2 notices and fields', () => {
  it('projects the living person fields with categorized biography and no M10 stage-2 placeholder copy', () => {
    const view = personView(snapshotOf(), detailOf());
    expect(view.state).toBe('ready');
    expect(view.person).not.toBeNull();
    expect(view.person).toMatchObject({
      characterId: CHARACTER_ID,
      name: '沈青',
      ageText: '20 岁',
      locationName: '霜原',
      professionText: '剑客',
      activityText: '修行',
      lifeStatusLabel: '在世',
      deathText: null,
    });
    expect(view.person?.healthText).toContain('700');
    expect(view.death).toEqual({ deceased: false, label: '在世', detailText: null });
    expect(view.biography.map((category) => category.id)).toEqual(['basic', 'skills', 'relations', 'life']);
    expect(view.biography.map((category) => category.title)).toEqual(['基本档案', '技能', '关系', '生平与结局']);
    const strings = visibleStrings(view).join('\n');
    expect(strings).not.toContain('阶段2');
    expect(strings).not.toContain('阶段 2');
    expect(strings).not.toContain('无技能');
    expect(strings).not.toContain('无亲属');
    expect(strings).not.toContain('无关系');
  });

  it('makes deceased status explicit with month/cause text and remains non-crashing', () => {
    const view = personView(snapshotOf(), detailOf({
      lifeStatus: 'deceased',
      deathMonth: 15,
      deathCause: 'combat',
      health: { vitality: 0, energy: 0, injuryCount: 4, captive: false },
    }));
    expect(view.state).toBe('ready');
    expect(view.death).not.toBeNull();
    expect(view.death?.deceased).toBe(true);
    expect(view.death?.label).toBe('已故');
    expect(view.death?.detailText).toContain('第 15 月');
    expect(view.death?.detailText).toContain('战伤');
    expect(view.person?.lifeStatusLabel).toBe('已故');
    expect(view.person?.deathText).toBe(view.death?.detailText);
    expect(view.returnHash).toBe('#/game/people');

    const ageDeath = personView(snapshotOf(), detailOf({ lifeStatus: 'deceased', deathMonth: 300, deathCause: 'age' }));
    expect(ageDeath.death?.detailText).toContain('寿终');
    const unknownDeath = personView(snapshotOf(), detailOf({ lifeStatus: 'deceased', deathMonth: null, deathCause: null }));
    expect(unknownDeath.death?.deceased).toBe(true);
    expect(unknownDeath.death?.detailText).toContain('未记录');
    expect(unknownDeath.death?.detailText).not.toContain('null');
  });
});

describe('M10 person view: developer-only internal details', () => {
  it('never outputs goal/gene/utility fields when snapshot.developer is false', () => {
    const view = personView(snapshotOf({ developer: false }), detailOf({ developer: DEV_DETAIL }));
    expect(view.developerVisible).toBe(false);
    expect(view.developer).toBeNull();
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain('goalIds');
    expect(serialized).not.toContain('genes');
    expect(serialized).not.toContain('utility');
    expect(serialized).not.toContain('aptitudeBP');
    expect(serialized).not.toContain('trait_fire');
    expect(serialized).not.toContain('goal_1');
  });

  it('outputs goal/gene/utility fields only when snapshot.developer is true and the DTO carries them', () => {
    const view = personView(snapshotOf({ developer: true }), detailOf({ developer: DEV_DETAIL }));
    expect(view.developerVisible).toBe(true);
    expect(view.developer).not.toBeNull();
    expect(view.developer?.goalIds).toEqual(['goal_1', 'goal_2']);
    expect(view.developer?.genes).toEqual([
      { key: 'trait_fire', min: 120, max: 380 },
      { key: 'trait_water', min: 200, max: 500 },
    ]);
    expect(view.developer?.utility).toHaveLength(1);
    expect(view.developer?.utility[0]).toMatchObject({
      kind: 'goal',
      kindLabel: '目标',
      id: 'goal_1',
      score: 120,
      month: 12,
      monthText: '第 12 月',
    });
    expect(view.developer?.attributes).toEqual([{ key: 'strength', value: 500 }]);
    expect(view.developer?.skills).toEqual([{ key: 'sword', xp: 100 }]);
    expect(view.developer?.aptitudeBP).toBe(10000);

    const noDevPayload = personView(snapshotOf({ developer: true }), detailOf({ developer: null }));
    expect(noDevPayload.developer).toBeNull();
    expect(noDevPayload.developerVisible).toBe(false);
  });

  it('hides old developer content immediately on the same render when developer toggles off', () => {
    const detail = detailOf({ developer: DEV_DETAIL });
    const developerOn = personView(snapshotOf({ developer: true }), detail);
    expect(developerOn.developer).not.toBeNull();
    const developerOff = personView(snapshotOf({ developer: false }), detail);
    expect(developerOff.developer).toBeNull();
    expect(developerOff.developerVisible).toBe(false);
    expect(JSON.stringify(developerOff)).not.toContain('trait_fire');
    expect(JSON.stringify(developerOff)).not.toContain('goal_1');
  });

  it('property: developer content is never visible unless snapshot.developer is true (fast-check)', () => {
    fc.assert(
      fc.property(fc.boolean(), fc.boolean(), (snapshotDeveloper, hasDevPayload) => {
        const detail = detailOf({ developer: hasDevPayload ? DEV_DETAIL : null });
        const view = personView(snapshotOf({ developer: snapshotDeveloper }), detail);
        if (!snapshotDeveloper || !hasDevPayload) {
          expect(view.developer).toBeNull();
          expect(view.developerVisible).toBe(false);
          expect(JSON.stringify(view)).not.toContain('trait_fire');
        } else {
          expect(view.developer).not.toBeNull();
          expect(view.developerVisible).toBe(true);
        }
      }),
      { seed: 20261226, numRuns: 60 },
    );
  });
});

describe('M10 person view: entity keys, read race handling and state adoption', () => {
  it('builds entity keys from scope/epoch/character id and requires a valid session/id', () => {
    const key = personEntityKey(snapshotOf(), CHARACTER_ID);
    expect(key).not.toBeNull();
    expect(personEntityKey(snapshotOf({ session: sessionOf({ revision: 99 }) }), CHARACTER_ID)).toBe(key);
    expect(personEntityKey(snapshotOf({ session: sessionOf({ epoch: 2 }) }), CHARACTER_ID)).not.toBe(key);
    expect(personEntityKey(snapshotOf({
      session: sessionOf({ scope: { engine: 'm9', worldId: 'world_b', branchId: 'main' } }),
    }), CHARACTER_ID)).not.toBe(key);
    expect(personEntityKey(snapshotOf(), 'character_000002')).not.toBe(key);
    expect(personEntityKey(snapshotOf({ characterId: null }), null)).toBeNull();
    expect(personEntityKey(snapshotOf({ characterId: 'bad id' }), 'bad id')).toBeNull();
    expect(personEntityKey(snapshotOf({ session: { kind: 'none' } }), CHARACTER_ID)).toBeNull();
  });

  it('ignores out-of-order responses across entity changes and clears the old detail', () => {
    let state: PersonReadState = initialPersonReadState();
    state = beginPersonRead(state, { queryKey: 'e1', requestId: 1 });
    expect(state.phase).toBe('loading');
    expect(state.detail).toBeUndefined();

    state = beginPersonRead(state, { queryKey: 'e2', requestId: 2 });
    expect(state.detail).toBeUndefined();

    state = acceptPersonRead(state, {
      requestId: 1,
      queryKey: 'e1',
      result: okDetail(detailOf({ characterId: 'character_000001' })),
    });
    expect(state.detail).toBeUndefined();
    expect(state.phase).toBe('loading');

    state = acceptPersonRead(state, {
      requestId: 2,
      queryKey: 'e2',
      result: okDetail(detailOf({ characterId: 'character_000002' })),
    });
    expect(state.phase).toBe('ready');
    expect(state.detail?.characterId).toBe('character_000002');
    expect(state.stale).toBe(false);
  });

  it('adopts null detail as an explicit not-found projection', () => {
    let state = beginPersonRead(initialPersonReadState(), { queryKey: 'e1', requestId: 1 });
    state = acceptPersonRead(state, { requestId: 1, queryKey: 'e1', result: okDetail(null) });
    expect(state.phase).toBe('ready');
    expect(state.detail).toBeNull();
    expect(state.stale).toBe(false);
    expect(state.error).toBeNull();
    const view = personView(snapshotOf(), state.detail);
    expect(view.state).toBe('not-found');
  });

  it('keeps the old detail on same-entity failure as not-latest and drops it on entity change', () => {
    let state = beginPersonRead(initialPersonReadState(), { queryKey: 'e1', requestId: 1 });
    state = acceptPersonRead(state, { requestId: 1, queryKey: 'e1', result: okDetail(detailOf()) });
    state = beginPersonRead(state, { queryKey: 'e1', requestId: 2 });
    expect(state.detail?.characterId).toBe(CHARACTER_ID);
    state = acceptPersonRead(state, { requestId: 2, queryKey: 'e1', result: failedDetail() });
    expect(state.phase).toBe('error');
    expect(state.detail?.characterId).toBe(CHARACTER_ID);
    expect(state.stale).toBe(true);
    expect(state.error).toEqual({
      code: 'READ_FAILED',
      dataStatus: 'unchanged',
      message: '读取人物详情失败；未写入、未改变任何数据。',
      nextStep: '未发生持久变更；修正后重试即可。',
    });

    state = beginPersonRead(state, { queryKey: 'e2', requestId: 3 });
    expect(state.detail).toBeUndefined();
    expect(state.stale).toBe(false);
    expect(state.error).toBeNull();
    state = acceptPersonRead(state, { requestId: 3, queryKey: 'e2', result: failedDetail('OTHER') });
    expect(state.phase).toBe('error');
    expect(state.detail).toBeUndefined();
    expect(state.stale).toBe(false);
  });

  it('drops a late developer response after toggling developer off and ignores STALE results', () => {
    let state = beginPersonRead(initialPersonReadState(), { queryKey: 'e1', requestId: 1 });
    state = acceptPersonRead(state, { requestId: 1, queryKey: 'e1', result: okDetail(detailOf({ developer: DEV_DETAIL })) });
    expect(state.detail?.developer).not.toBeNull();

    // Developer toggled off: same entity refresh with a new request id.
    state = beginPersonRead(state, { queryKey: 'e1', requestId: 2 });
    expect(state.detail?.developer).not.toBeNull();
    // Still the same old detail object, but personView hides developer content for developer=false.
    expect(personView(snapshotOf({ developer: false }), state.detail).developer).toBeNull();

    const lateDev: PortResult<PersonDetailDto | null> = okDetail(detailOf({ developer: DEV_DETAIL }));
    state = acceptPersonRead(state, { requestId: 1, queryKey: 'e1', result: lateDev });
    expect(state.detail?.developer).not.toBeNull();
    expect(state.phase).toBe('loading');

    state = acceptPersonRead(state, {
      requestId: 2,
      queryKey: 'e1',
      result: okDetail(detailOf({ developer: null })),
    });
    expect(state.phase).toBe('ready');
    expect(state.detail?.developer).toBeNull();
    expect(personView(snapshotOf({ developer: false }), state.detail).developer).toBeNull();

    state = beginPersonRead(state, { queryKey: 'e1', requestId: 3 });
    state = acceptPersonRead(state, {
      requestId: 3,
      queryKey: 'e1',
      result: {
        ok: false,
        code: 'STALE',
        dataStatus: 'unchanged',
        message: '读取结果已过期：会话或数据版本已变化，旧结果已丢弃。',
        nextStep: '请按当前会话重新读取。',
      },
    });
    expect(state.detail?.characterId).toBe(CHARACTER_ID);
    expect(state.error).toBeNull();
    expect(state.phase).toBe('loading');
  });

  it('property: late responses from a non-current request id never replace the adopted detail (fast-check)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 0, max: 40 }), (currentId, offset) => {
        let state = beginPersonRead(initialPersonReadState(), { queryKey: 'e', requestId: currentId });
        state = acceptPersonRead(state, { requestId: currentId, queryKey: 'e', result: okDetail(detailOf()) });
        const before: PersonReadState = state;
        const after = acceptPersonRead(state, {
          requestId: currentId + offset + 1,
          queryKey: 'e',
          result: okDetail(detailOf({ name: '另一个人' })),
        });
        expect(after).toEqual(before);
        expect(after.detail?.name).toBe('沈青');
      }),
      { seed: 20261226, numRuns: 60 },
    );
  });
});

function bioOf(overrides: Partial<PersonBioLocalState> = {}): PersonBioLocalState {
  return {
    skillsPhase: 'ready',
    skills: skillsDomainOf(),
    skillsError: null,
    familyPhase: 'ready',
    family: familyDomainOf(),
    familyError: null,
    ...overrides,
  };
}

function skillsDomainOf(): SkillsDomainDto {
  return {
    domain: 'skills',
    scope: SCOPE,
    revision: 3,
    actions: [],
    profession: { id: 'profession_swordsman', label: '剑客' },
    skills: [
      { id: 'skill_sword', label: '剑术', xp: 120, known: true },
      { id: 'skill_stealth', label: '潜行', xp: 40, known: true },
    ],
    controlledActivity: null,
    teachingMinXp: 100,
    knowledgeIds: [],
  };
}

function familyDomainOf(): FamilyDomainDto {
  return {
    domain: 'family',
    scope: SCOPE,
    revision: 3,
    actions: [],
    controlledCharacterId: CHARACTER_ID,
    kin: [
      { characterId: 'character_000002', label: '沈霜', relation: '女儿', status: 'living' },
      { characterId: 'character_000003', label: '沈岩', relation: '父亲', status: 'deceased' },
    ],
    succession: [
      { characterId: 'character_000002', label: '沈霜', order: 1, tier: '直系' },
    ],
    clans: [],
    delegations: [],
    delegationOptions: { minExpiresMonthIndex: 0, offices: [], delegates: [] },
  };
}

describe('M11 person view: categorized biography, skills and relationships (B22)', () => {
  it('shows the controlled character skills and relationships from the domain DTOs', () => {
    const view = personView(snapshotOf(), detailOf(), { bio: bioOf() });
    expect(view.state).toBe('ready');
    expect(view.isControlled).toBe(true);
    const skills = view.biography.find((category) => category.id === 'skills');
    expect(skills?.note).toBeNull();
    const skillsText = skills?.entries.map((entry) => `${entry.label} ${entry.value}`).join(' ') ?? '';
    expect(skillsText).toContain('剑术');
    expect(skillsText).toContain('120');
    expect(skillsText).toContain('潜行');

    const relations = view.biography.find((category) => category.id === 'relations');
    expect(relations?.note).toBeNull();
    const relationText = relations?.entries.map((entry) => `${entry.label} ${entry.value}`).join(' ') ?? '';
    expect(relationText).toContain('沈霜');
    expect(relationText).toContain('女儿');
    expect(relationText).toContain('在世');
    expect(relationText).toContain('沈岩');
    expect(relationText).toContain('已故');
    expect(relationText).toContain('第 1 顺位');
  });

  it('explains the missing archive honestly for a non-controlled person instead of faking empty values', () => {
    const otherSnapshot = snapshotOf({ characterId: 'character_000099' });
    const otherDetail = detailOf({ characterId: 'character_000099' });
    const other = personView(otherSnapshot, otherDetail, { bio: bioOf() });
    expect(other.state).toBe('ready');
    expect(other.isControlled).toBe(false);
    const skills = other.biography.find((category) => category.id === 'skills');
    const relations = other.biography.find((category) => category.id === 'relations');
    expect(skills?.note).toContain('缺档说明');
    expect(skills?.note).toContain('不代表该人物没有技能');
    expect(relations?.note).toContain('缺档说明');
    expect(relations?.note).toContain('不代表该人物没有');
    expect(skills?.entries.some((entry) => entry.value.includes('剑术'))).toBe(false);
  });

  it('explains loading and read failure for the controlled character without fabricating entries', () => {
    const loading = personView(snapshotOf(), detailOf(), {
      bio: bioOf({ skillsPhase: 'loading', skills: null, skillsError: null, familyPhase: 'loading', family: null, familyError: null }),
    });
    expect(loading.biography.find((category) => category.id === 'skills')?.note).toContain('正在读取');
    expect(loading.biography.find((category) => category.id === 'relations')?.note).toContain('正在读取');
    expect(loading.biography.find((category) => category.id === 'skills')?.entries).toEqual([]);

    const failed = personView(snapshotOf(), detailOf(), {
      bio: bioOf({ skillsPhase: 'error', skills: null, skillsError: '读取技能领域失败。', familyPhase: 'error', family: null, familyError: '读取家族领域失败。' }),
    });
    const skills = failed.biography.find((category) => category.id === 'skills');
    const relations = failed.biography.find((category) => category.id === 'relations');
    expect(skills?.note).toContain('读取技能领域失败');
    expect(skills?.canRetry).toBe(true);
    expect(relations?.note).toContain('读取家族领域失败');
    expect(relations?.canRetry).toBe(true);
  });

  it('property: non-controlled people never receive fabricated skills/relations from the controlled DTOs (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 12 }).filter((value) => /^[a-z0-9_]+$/u.test(value) && value !== CHARACTER_ID),
        fc.boolean(),
        (otherId, withBio) => {
          const snap = snapshotOf({ characterId: otherId });
          const detail = detailOf({ characterId: otherId });
          const view = personView(snap, detail, withBio ? { bio: bioOf() } : {});
          if (view.state !== 'ready') return;
          expect(view.isControlled).toBe(false);
          const skills = view.biography.find((category) => category.id === 'skills');
          const relations = view.biography.find((category) => category.id === 'relations');
          expect(skills?.note).toBe(PERSON_NON_CONTROLLED_GAP);
          expect(relations?.note).toBe(PERSON_NON_CONTROLLED_GAP);
          expect(skills?.entries).toEqual([]);
          expect(relations?.entries).toEqual([]);
        },
      ),
      { seed: 20261229, numRuns: 60 },
    );
  });

  it('property: developer-only skills never leak into the ordinary skills category (fast-check)', () => {
    fc.assert(
      fc.property(fc.boolean(), (developer) => {
        const detail = detailOf({ developer: DEV_DETAIL });
        const view = personView(snapshotOf({ developer }), detail, { bio: bioOf() });
        const skillsText = JSON.stringify(view.biography.find((category) => category.id === 'skills'));
        expect(skillsText).not.toContain('sword');
        expect(skillsText).not.toContain('goal_1');
        if (!developer) expect(JSON.stringify(view)).not.toContain('goal_1');
      }),
      { seed: 20261229, numRuns: 40 },
    );
  });
});

describe('M11 person view: five states and N/A confirmation focus', () => {
  it('normal: ready detail exposes categorized biography and return control', () => {
    const view = personView(snapshotOf(), detailOf(), { bio: bioOf() });
    expect(view.biography).toHaveLength(4);
    expect(view.returnHash).toBe('#/game/people');
    expect(view.returnLabel).toContain('人物列表');
  });

  it('empty/missing: missing id, no detail and not-found are explicit empty states', () => {
    expect(personView(snapshotOf({ characterId: null }), undefined).state).toBe('missing-id');
    expect(personView(snapshotOf(), undefined).state).toBe('no-detail');
    expect(personView(snapshotOf(), null).state).toBe('not-found');
    const emptySkillsBio = bioOf({
      skills: { ...skillsDomainOf(), skills: [] },
      family: { ...familyDomainOf(), kin: [], succession: [] },
    });
    const view = personView(snapshotOf(), detailOf(), { bio: emptySkillsBio });
    expect(view.biography.find((category) => category.id === 'skills')?.emptyText).toBeTruthy();
    expect(view.biography.find((category) => category.id === 'relations')?.emptyText).toBeTruthy();
  });

  it('error: read failures are retryable on the biography categories', () => {
    const view = personView(snapshotOf(), detailOf(), {
      bio: bioOf({ skillsPhase: 'error', skills: null, skillsError: '技能读取失败', familyPhase: 'error', family: null, familyError: '关系读取失败' }),
    });
    expect(view.biography.find((category) => category.id === 'skills')?.canRetry).toBe(true);
    expect(view.biography.find((category) => category.id === 'relations')?.canRetry).toBe(true);
  });

  it('loading: detail not yet loaded is a distinct state, never an empty person', () => {
    const view = personView(snapshotOf(), undefined);
    expect(view.state).toBe('no-detail');
    expect(view.person).toBeNull();
    expect(view.message).toContain('正在读取');
  });

  it('confirmation focus is N/A on this read page: no write or confirm controls are exposed', () => {
    const view = personView(snapshotOf(), detailOf(), { bio: bioOf() });
    // A read-only page has no destructive confirmation dialog; "focus" is the return control.
    const serialized = JSON.stringify(view);
    expect(serialized).not.toContain('confirmRequired');
    expect(serialized).not.toContain('onConfirm');
    expect(serialized).not.toContain('确认执行');
  });
});
