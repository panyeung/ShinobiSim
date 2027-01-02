import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { PortResult } from '../../src/ui/adapters/port';
import type { IntelDomainDto, IntelFactDto } from '../../src/ui/domains';
import type {
  DashboardDto,
  SessionScope,
  UiSession,
  UiSnapshot,
} from '../../src/ui/model';
import IntelPage, {
  acceptIntelRead,
  beginIntelRead,
  initialIntelReadState,
  intelQuery,
  intelQueryKey,
  intelView,
  type IntelReadState,
} from '../../src/ui/pages/intel';

type ActiveSession = Exclude<UiSession, { readonly kind: 'none' }>;

const SCOPE: SessionScope = { engine: 'm6', worldId: 'world_a', branchId: 'main' };

function dash(revision = 3): DashboardDto {
  return {
    scope: SCOPE,
    revision,
    month: 3,
    controlledCharacterId: 'character_000001',
    controlledCharacter: null,
    controlledActivityLabel: null,
    population: { livingCharacters: 2, totalCharacters: 2, settlementPopulation: 0 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
  };
}

function sessionOf(overrides: Partial<ActiveSession> = {}): ActiveSession {
  return {
    kind: 'm6',
    epoch: 1,
    scope: SCOPE,
    capabilities: ['career-combat', 'civilization'],
    revision: 3,
    dashboard: dash(),
    lock: 'owned',
    ...overrides,
  };
}

function snapshotOf(overrides: Partial<UiSnapshot> = {}): UiSnapshot {
  return {
    route: { id: 'intel', params: {} },
    session: sessionOf(),
    operation: { status: 'idle' },
    notices: [],
    prefs: { schemaVersion: 1, developer: false, motion: 'system', helpSeen: false },
    catalog: [],
    selection: { characterId: null },
    developer: false,
    ...overrides,
  };
}

const FACTS: readonly IntelFactDto[] = [
  { id: 'm6:month', label: '当前月份', detail: '第 3 月', monthIndex: 3, source: 'm6' },
  { id: 'm6:population', label: '在世人口', detail: '2 / 2', monthIndex: 3, source: 'm6' },
  { id: 'm6:nations', label: '国家数量', detail: '1', monthIndex: 3, source: 'm6' },
  { id: 'm6:controlled', label: '受控角色', detail: '沈青', monthIndex: 3, source: 'm6' },
];

function intelDtoOf(overrides: Partial<IntelDomainDto> = {}): IntelDomainDto {
  return {
    domain: 'intel',
    scope: null,
    revision: 3,
    targets: [],
    actions: [],
    facts: FACTS,
    ...overrides,
  };
}

function outcome(
  requestId: number,
  queryKey: string,
  result: PortResult<IntelDomainDto>,
): { requestId: number; queryKey: string; result: PortResult<IntelDomainDto> } {
  return { requestId, queryKey, result };
}

describe('M11 intel page: module boundaries and read-only contract', () => {
  it('default-exports a page component that only imports UI-layer modules and never embeds a confirmation dialog', () => {
    expect(typeof IntelPage).toBe('function');
    const source = readFileSync(new URL('../../src/ui/pages/intel.tsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from ['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/import\(['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/from ['"]three['"]/);
    expect(source).not.toMatch(/intent-dialog/u);
    expect(source).not.toMatch(/actions\.(execute|preflight)\(/u);
  });

  it('builds session-bound reads whose key ignores revision and returns null without a session', () => {
    const snapshot = snapshotOf();
    const query = intelQuery(snapshot);
    expect(query).toEqual({ kind: 'intel' });
    const key = intelQueryKey(snapshot, query!);
    expect(key).toBe(JSON.stringify(['intel', 'm6', 1, 'm6', 'world_a', 'main']));
    expect(intelQueryKey(snapshotOf({ session: sessionOf({ revision: 99, epoch: 1 }) }), { kind: 'intel' })).toBe(key);
    expect(intelQuery(snapshotOf({ session: { kind: 'none' } }))).toBeNull();
    expect(intelQueryKey(snapshotOf({ session: { kind: 'none' } }), { kind: 'intel' })).toBeNull();
  });

  it('exposes an explicit read-only explanation and marks the confirm-focus state as not applicable', () => {
    const view = intelView(snapshotOf(), intelDtoOf());
    expect(view.readOnly.title).toBe('只读');
    expect(view.readOnly.reason).toContain('只读');
    expect(view.readOnly.reason).toContain('不改变');
    expect(view.confirmFocus.applicable).toBe(false);
    expect(view.confirmFocus.reason).toContain('只读');
    expect(view.confirmFocus.reason).toContain('确认');
    expect(view.objectiveNote).toContain('客观');
    expect(view.objectiveNote).toContain('不');
  });
});

describe('M11 intel page: read state machine', () => {
  it('transitions idle -> loading -> ready and ignores late responses for other requests or queries', () => {
    let state: IntelReadState = initialIntelReadState();
    expect(state.phase).toBe('idle');
    state = beginIntelRead(state, { queryKey: 'q1', requestId: 1 });
    expect(state.phase).toBe('loading');
    expect(state.queryKey).toBe('q1');

    const stale = acceptIntelRead(state, outcome(0, 'q1', { ok: true, value: intelDtoOf() }));
    expect(stale).toBe(state);
    const wrongKey = acceptIntelRead(state, outcome(1, 'q0', { ok: true, value: intelDtoOf() }));
    expect(wrongKey).toBe(state);

    state = acceptIntelRead(state, outcome(1, 'q1', { ok: true, value: intelDtoOf() }));
    expect(state.phase).toBe('ready');
    expect(state.dto?.facts).toHaveLength(FACTS.length);
    expect(state.error).toBeNull();
    expect(state.stale).toBe(false);
  });

  it('keeps the previous projection marked stale when a same-query refresh fails and clears it on success', () => {
    let state = beginIntelRead(initialIntelReadState(), { queryKey: 'q1', requestId: 1 });
    state = acceptIntelRead(state, outcome(1, 'q1', { ok: true, value: intelDtoOf() }));
    state = beginIntelRead(state, { queryKey: 'q1', requestId: 2 });
    expect(state.phase).toBe('loading');
    expect(state.dto?.facts).toHaveLength(FACTS.length);
    state = acceptIntelRead(state, outcome(2, 'q1', {
      ok: false,
      code: 'WORKER_CRASHED',
      dataStatus: 'unchanged',
      message: '读取进程已停止',
      nextStep: '重试读取',
    }));
    expect(state.phase).toBe('error');
    expect(state.stale).toBe(true);
    expect(state.dto?.facts).toHaveLength(FACTS.length);
    expect(state.error?.code).toBe('WORKER_CRASHED');
    expect(state.error?.message).toBe('读取进程已停止');
    expect(state.error?.nextStep).toBe('重试读取');
    expect(state.error?.dataStatus).toBe('unchanged');

    state = beginIntelRead(state, { queryKey: 'q1', requestId: 3 });
    const recovered = acceptIntelRead(state, outcome(3, 'q1', { ok: true, value: intelDtoOf() }));
    expect(recovered.phase).toBe('ready');
    expect(recovered.stale).toBe(false);
    expect(recovered.error).toBeNull();
  });

  it('ignores STALE port results and switches projection when the query key changes', () => {
    let state = beginIntelRead(initialIntelReadState(), { queryKey: 'q1', requestId: 1 });
    state = acceptIntelRead(state, outcome(1, 'q1', { ok: true, value: intelDtoOf() }));
    state = beginIntelRead(state, { queryKey: 'q2', requestId: 2 });
    expect(state.dto).toBeNull();
    expect(state.stale).toBe(false);
    const stalePort = acceptIntelRead(state, outcome(2, 'q2', {
      ok: false,
      code: 'STALE',
      dataStatus: 'unchanged',
      message: 'stale',
      nextStep: 'retry',
    }));
    expect(stalePort).toBe(state);
  });

  it('property: only the latest request for the current query key can land (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.integer({ min: 1, max: 20 }),
        fc.integer({ min: 0, max: 25 }),
        fc.boolean(),
        (currentId, maybeId, okResult) => {
          const loading = beginIntelRead(initialIntelReadState(), { queryKey: 'q', requestId: 30 });
          const active = beginIntelRead(loading, { queryKey: 'q', requestId: currentId });
          const result: PortResult<IntelDomainDto> = okResult
            ? { ok: true, value: intelDtoOf({ facts: FACTS.slice(0, 1) }) }
            : { ok: false, code: 'FAIL', dataStatus: 'unchanged', message: 'm', nextStep: 'n' };
          const next = acceptIntelRead(active, outcome(maybeId, 'q', result));
          if (maybeId !== currentId) {
            expect(next).toBe(active);
          } else {
            expect(next.phase).toBe(okResult ? 'ready' : 'error');
            expect(next.acceptedRequestId).toBe(currentId);
          }
        },
      ),
      { seed: 20261230, numRuns: 60 },
    );
  });
});

describe('M11 intel page: five states (normal / empty-or-disabled / error / in-progress / confirm focus)', () => {
  it('normal: lists worker facts verbatim in order with month and source, inventing no belief system', () => {
    const view = intelView(snapshotOf(), intelDtoOf());
    expect(view.hasSession).toBe(true);
    expect(view.listState).toBe('ready');
    expect(view.scopeRejected).toBe(false);
    expect(view.invalidDto).toBeNull();
    expect(view.facts).toHaveLength(FACTS.length);
    expect(view.facts.map((fact) => fact.id)).toEqual(FACTS.map((fact) => fact.id));
    expect(view.facts.map((fact) => fact.label)).toEqual(FACTS.map((fact) => fact.label));
    expect(view.facts.map((fact) => fact.detail)).toEqual(FACTS.map((fact) => fact.detail));
    expect(view.facts.map((fact) => fact.source)).toEqual(FACTS.map((fact) => fact.source));
    expect(view.facts.every((fact) => fact.monthText === '第 3 月')).toBe(true);
    // The page only renders objective facts from the worker DTO: no invented belief fields.
    expect(Object.keys(view.facts[0]!).sort()).toEqual(['detail', 'id', 'label', 'monthIndex', 'monthText', 'source']);
    expect(JSON.stringify(view.facts)).not.toMatch(/"belief"|"doctrine"|"faith"|"creed"/u);
    expect(view.objectiveNote).toContain('不');
    const nullMonth = intelView(snapshotOf(), intelDtoOf({
      facts: [{ id: 'f1', label: '标签', detail: '明细', monthIndex: null, source: 'm6' }],
    }));
    expect(nullMonth.facts[0]?.monthText).toBeNull();
  });

  it('property: every worker fact list is projected one-to-one and in order (fast-check)', () => {
    const factArb = fc.record({
      id: fc.string({ minLength: 1, maxLength: 12 }),
      label: fc.string({ minLength: 1, maxLength: 12 }),
      detail: fc.string({ minLength: 1, maxLength: 24 }),
      monthIndex: fc.option(fc.integer({ min: 0, max: 10_000 }), { nil: null }),
      source: fc.constantFrom('m6', 'm9'),
    });
    fc.assert(
      fc.property(fc.array(factArb, { maxLength: 8 }), (facts) => {
        const view = intelView(snapshotOf(), intelDtoOf({ facts }));
        expect(view.listState).toBe(facts.length === 0 ? 'empty' : 'ready');
        expect(view.facts.map((fact) => fact.id)).toEqual(facts.map((fact) => fact.id));
        for (const [index, fact] of facts.entries()) {
          const projected = view.facts[index]!;
          expect(projected.label).toBe(fact.label);
          expect(projected.detail).toBe(fact.detail);
          expect(projected.source).toBe(fact.source);
          expect(projected.monthText).toBe(fact.monthIndex === null ? null : `第 ${fact.monthIndex} 月`);
        }
      }),
      { seed: 20261230, numRuns: 80 },
    );
  });

  it('empty-or-disabled: explains empty facts; a read-only page has no disabled actions (empty covers that alternative)', () => {
    const view = intelView(snapshotOf(), intelDtoOf({ facts: [] }));
    expect(view.listState).toBe('empty');
    expect(view.emptyTitle.length).toBeGreaterThan(0);
    expect(view.emptyDescription).toContain('客观');
    expect(view.facts).toEqual([]);
    expect(view.readOnly.title).toBe('只读');
    // Only a read-only note is offered; there is no action list that could be disabled.
    expect(view.confirmFocus.applicable).toBe(false);
  });

  it('error: reports no session, scope mismatch, invalid DTO and missing projection', () => {
    const noSession = intelView(snapshotOf({ session: { kind: 'none' } }), intelDtoOf());
    expect(noSession.hasSession).toBe(false);
    expect(noSession.sessionError?.code).toBe('NOT_OPENED');
    expect(noSession.sessionError?.message).toContain('尚未打开世界');
    expect(noSession.listState).toBe('none');
    expect(noSession.facts).toEqual([]);

    const otherScope: SessionScope = { engine: 'm6', worldId: 'world_other', branchId: 'main' };
    const mismatch = intelView(snapshotOf(), intelDtoOf({ scope: otherScope }));
    expect(mismatch.scopeRejected).toBe(true);
    expect(mismatch.listState).toBe('none');

    const badFacts = intelView(snapshotOf(), intelDtoOf({ facts: 'nope' as unknown as IntelFactDto[] }));
    expect(badFacts.invalidDto).not.toBeNull();
    const badDetail = intelView(snapshotOf(), intelDtoOf({
      facts: [{ id: 'f1', label: '标签', detail: 7 as unknown as string, monthIndex: null, source: 'm6' }],
    }));
    expect(badDetail.invalidDto).not.toBeNull();
    const badMonth = intelView(snapshotOf(), intelDtoOf({
      facts: [{ id: 'f1', label: '标签', detail: '明细', monthIndex: -1, source: 'm6' }],
    }));
    expect(badMonth.invalidDto).not.toBeNull();

    const missing = intelView(snapshotOf(), null);
    expect(missing.hasSession).toBe(true);
    expect(missing.listState).toBe('none');
    expect(missing.facts).toEqual([]);
  });

  it('in-progress: loading and refreshing states keep or hide facts without fabricating content', () => {
    const loading = beginIntelRead(initialIntelReadState(), { queryKey: 'q1', requestId: 1 });
    expect(loading.phase).toBe('loading');
    expect(intelView(snapshotOf(), loading.dto).listState).toBe('none');
    expect(intelView(snapshotOf(), loading.dto).facts).toEqual([]);

    const ready = acceptIntelRead(loading, outcome(1, 'q1', { ok: true, value: intelDtoOf() }));
    const refreshing = beginIntelRead(ready, { queryKey: 'q1', requestId: 2 });
    expect(refreshing.phase).toBe('loading');
    const view = intelView(snapshotOf(), refreshing.dto);
    expect(view.listState).toBe('ready');
    expect(view.facts).toHaveLength(FACTS.length);
  });
});
