import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { PortResult } from '../../src/ui/adapters/port';
import type { LoreDomainDto, LoreEntryDto } from '../../src/ui/domains';
import type {
  DashboardDto,
  SessionScope,
  UiSession,
  UiSnapshot,
} from '../../src/ui/model';
import LorePage, {
  acceptLoreRead,
  beginLoreRead,
  initialLoreReadState,
  loreQuery,
  loreQueryKey,
  loreView,
  type LoreReadState,
} from '../../src/ui/pages/lore';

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
    route: { id: 'lore', params: {} },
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

const ENTRIES: readonly LoreEntryDto[] = [
  { id: 'province_01', kind: 'province', kindLabel: '省份', label: '隐叶', detail: '相邻省份：河畔渡口', source: 'm6' },
  { id: 'skill_01', kind: 'skill', kindLabel: '技能', label: '基础剑术', detail: '可修行技能', source: 'm6' },
  { id: 'knowledge_01', kind: 'knowledge', kindLabel: '知识', label: '农学', detail: '已掌握', source: 'm6' },
  { id: 'blueprint_01', kind: 'blueprint', kindLabel: '制度蓝图', label: '学馆', detail: '每月消耗：物资 1', source: 'm6' },
  { id: 'province_02', kind: 'province', kindLabel: '省份', label: '河畔渡口', detail: '相邻省份：隐叶', source: 'm6' },
];

function loreDtoOf(overrides: Partial<LoreDomainDto> = {}): LoreDomainDto {
  return {
    domain: 'lore',
    scope: null,
    revision: 3,
    targets: [],
    actions: [],
    entries: ENTRIES,
    ...overrides,
  };
}

function outcome(
  requestId: number,
  queryKey: string,
  result: PortResult<LoreDomainDto>,
): { requestId: number; queryKey: string; result: PortResult<LoreDomainDto> } {
  return { requestId, queryKey, result };
}

describe('M11 lore page: module boundaries and read-only contract', () => {
  it('default-exports a page component that only imports UI-layer modules and never embeds a confirmation dialog', () => {
    expect(typeof LorePage).toBe('function');
    const source = readFileSync(new URL('../../src/ui/pages/lore.tsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from ['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/import\(['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/from ['"]three['"]/);
    expect(source).not.toMatch(/intent-dialog/u);
    expect(source).not.toMatch(/actions\.(execute|preflight)\(/u);
  });

  it('builds session-bound reads whose key ignores revision and returns null without a session', () => {
    const snapshot = snapshotOf();
    const query = loreQuery(snapshot);
    expect(query).toEqual({ kind: 'lore' });
    const key = loreQueryKey(snapshot, query!);
    expect(key).toBe(JSON.stringify(['lore', 'm6', 1, 'm6', 'world_a', 'main']));
    expect(loreQueryKey(snapshotOf({ session: sessionOf({ revision: 99 }) }), { kind: 'lore' })).toBe(key);
    expect(loreQuery(snapshotOf({ session: { kind: 'none' } }))).toBeNull();
    expect(loreQueryKey(snapshotOf({ session: { kind: 'none' } }), { kind: 'lore' })).toBeNull();
  });

  it('exposes an explicit read-only explanation and marks the confirm-focus state as not applicable', () => {
    const view = loreView(snapshotOf(), loreDtoOf());
    expect(view.readOnly.title).toBe('只读');
    expect(view.readOnly.reason).toContain('只读');
    expect(view.confirmFocus.applicable).toBe(false);
    expect(view.confirmFocus.reason).toContain('只读');
    expect(view.confirmFocus.reason).toContain('确认');
    expect(view.objectiveNote).toContain('客观');
    expect(view.objectiveNote).toContain('不');
  });
});

describe('M11 lore page: read state machine', () => {
  it('transitions idle -> loading -> ready and ignores late responses for other requests or queries', () => {
    let state: LoreReadState = initialLoreReadState();
    expect(state.phase).toBe('idle');
    state = beginLoreRead(state, { queryKey: 'q1', requestId: 1 });
    expect(state.phase).toBe('loading');
    expect(acceptLoreRead(state, outcome(0, 'q1', { ok: true, value: loreDtoOf() }))).toBe(state);
    expect(acceptLoreRead(state, outcome(1, 'q0', { ok: true, value: loreDtoOf() }))).toBe(state);
    state = acceptLoreRead(state, outcome(1, 'q1', { ok: true, value: loreDtoOf() }));
    expect(state.phase).toBe('ready');
    expect(state.dto?.entries).toHaveLength(ENTRIES.length);
    expect(state.error).toBeNull();
    expect(state.stale).toBe(false);
  });

  it('keeps the previous projection marked stale when a same-query refresh fails and clears it on success', () => {
    let state = beginLoreRead(initialLoreReadState(), { queryKey: 'q1', requestId: 1 });
    state = acceptLoreRead(state, outcome(1, 'q1', { ok: true, value: loreDtoOf() }));
    state = beginLoreRead(state, { queryKey: 'q1', requestId: 2 });
    expect(state.phase).toBe('loading');
    expect(state.dto?.entries).toHaveLength(ENTRIES.length);
    state = acceptLoreRead(state, outcome(2, 'q1', {
      ok: false,
      code: 'WORKER_CRASHED',
      dataStatus: 'unchanged',
      message: '读取进程已停止',
      nextStep: '重试读取',
    }));
    expect(state.phase).toBe('error');
    expect(state.stale).toBe(true);
    expect(state.dto?.entries).toHaveLength(ENTRIES.length);
    expect(state.error?.code).toBe('WORKER_CRASHED');
    expect(state.error?.message).toBe('读取进程已停止');
    expect(state.error?.nextStep).toBe('重试读取');
    expect(state.error?.dataStatus).toBe('unchanged');

    state = beginLoreRead(state, { queryKey: 'q1', requestId: 3 });
    const recovered = acceptLoreRead(state, outcome(3, 'q1', { ok: true, value: loreDtoOf() }));
    expect(recovered.phase).toBe('ready');
    expect(recovered.stale).toBe(false);
    expect(recovered.error).toBeNull();
  });

  it('ignores STALE port results and drops the old projection when the query key changes', () => {
    let state = beginLoreRead(initialLoreReadState(), { queryKey: 'q1', requestId: 1 });
    state = acceptLoreRead(state, outcome(1, 'q1', { ok: true, value: loreDtoOf() }));
    state = beginLoreRead(state, { queryKey: 'q2', requestId: 2 });
    expect(state.dto).toBeNull();
    expect(state.stale).toBe(false);
    const stalePort = acceptLoreRead(state, outcome(2, 'q2', {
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
          const active = beginLoreRead(initialLoreReadState(), { queryKey: 'q', requestId: currentId });
          const result: PortResult<LoreDomainDto> = okResult
            ? { ok: true, value: loreDtoOf({ entries: ENTRIES.slice(0, 1) }) }
            : { ok: false, code: 'FAIL', dataStatus: 'unchanged', message: 'm', nextStep: 'n' };
          const next = acceptLoreRead(active, outcome(maybeId, 'q', result));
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

describe('M11 lore page: five states (normal / empty-or-disabled / error / in-progress / confirm focus)', () => {
  it('normal: groups worker entries by kind label in first-seen order, keeping every entry exactly once', () => {
    const view = loreView(snapshotOf(), loreDtoOf());
    expect(view.hasSession).toBe(true);
    expect(view.listState).toBe('ready');
    expect(view.entryCount).toBe(ENTRIES.length);
    expect(view.groups.map((group) => group.kindLabel)).toEqual(['省份', '技能', '知识', '制度蓝图']);
    expect(view.groups.map((group) => group.entries.length)).toEqual([2, 1, 1, 1]);
    // Every entry appears exactly once, and within each group the worker order is preserved.
    const flattened = view.groups.flatMap((group) => group.entries.map((entry) => entry.id));
    expect([...flattened].sort()).toEqual([...ENTRIES.map((entry) => entry.id)].sort());
    expect(new Set(flattened).size).toBe(ENTRIES.length);
    for (const group of view.groups) {
      const expectedOrder = ENTRIES.filter((entry) => entry.kindLabel === group.kindLabel).map((entry) => entry.id);
      expect(group.entries.map((entry) => entry.id)).toEqual(expectedOrder);
    }
    const byId = new Map(view.groups.flatMap((group) => group.entries.map((entry) => [entry.id, entry] as const)));
    for (const entry of ENTRIES) {
      expect(byId.get(entry.id)?.label).toBe(entry.label);
      expect(byId.get(entry.id)?.detail).toBe(entry.detail);
      expect(byId.get(entry.id)?.source).toBe(entry.source);
      expect(byId.get(entry.id)?.kindLabel).toBe(entry.kindLabel);
    }
    // Objective reference data only: no invented belief fields.
    const sample = view.groups[0]!.entries[0]!;
    expect(Object.keys(sample).sort()).toEqual(['detail', 'id', 'kind', 'kindLabel', 'label', 'source']);
    expect(JSON.stringify(view.groups)).not.toMatch(/"belief"|"doctrine"|"faith"|"creed"/u);
  });

  it('property: any worker entry list is grouped without loss or duplication in first-seen kind order (fast-check)', () => {
    const kindArb = fc.constantFrom(
      { kind: 'province', kindLabel: '省份' },
      { kind: 'skill', kindLabel: '技能' },
      { kind: 'knowledge', kindLabel: '知识' },
      { kind: 'template', kindLabel: '人物模板' },
    );
    const entryArb = fc.record({
      id: fc.string({ minLength: 1, maxLength: 10 }),
      kindInfo: kindArb,
      label: fc.string({ minLength: 1, maxLength: 12 }),
      detail: fc.string({ minLength: 1, maxLength: 20 }),
      source: fc.constantFrom('m6', 'm9'),
    });
    fc.assert(
      fc.property(fc.array(entryArb, { maxLength: 12 }), (raw) => {
        const entries: LoreEntryDto[] = raw.map((entry, index) => ({
          id: `${entry.id}#${index}`,
          kind: entry.kindInfo.kind,
          kindLabel: entry.kindInfo.kindLabel,
          label: entry.label,
          detail: entry.detail,
          source: entry.source,
        }));
        const view = loreView(snapshotOf(), loreDtoOf({ entries }));
        expect(view.entryCount).toBe(entries.length);
        expect(view.listState).toBe(entries.length === 0 ? 'empty' : 'ready');
        // No loss or duplication: the full multiset of ids is present, groups follow first-seen kind order.
        const expectedKindOrder = [...new Set(entries.map((entry) => entry.kindLabel))];
        expect(view.groups.map((group) => group.kindLabel)).toEqual(expectedKindOrder);
        const flattenedIds = view.groups.flatMap((group) => group.entries.map((entry) => entry.id));
        expect([...flattenedIds].sort()).toEqual([...entries.map((entry) => entry.id)].sort());
        for (const group of view.groups) {
          const expectedOrder = entries.filter((entry) => entry.kindLabel === group.kindLabel).map((entry) => entry.id);
          expect(group.entries.map((entry) => entry.id)).toEqual(expectedOrder);
        }
      }),
      { seed: 20261230, numRuns: 80 },
    );
  });

  it('empty-or-disabled: explains empty entries; a read-only page has no disabled actions (empty covers that alternative)', () => {
    const view = loreView(snapshotOf(), loreDtoOf({ entries: [] }));
    expect(view.listState).toBe('empty');
    expect(view.entryCount).toBe(0);
    expect(view.groups).toEqual([]);
    expect(view.emptyTitle.length).toBeGreaterThan(0);
    expect(view.emptyDescription).toContain('客观');
    expect(view.readOnly.title).toBe('只读');
    expect(view.confirmFocus.applicable).toBe(false);
  });

  it('error: reports no session, scope mismatch, invalid DTO and missing projection', () => {
    const noSession = loreView(snapshotOf({ session: { kind: 'none' } }), loreDtoOf());
    expect(noSession.hasSession).toBe(false);
    expect(noSession.sessionError?.code).toBe('NOT_OPENED');
    expect(noSession.sessionError?.message).toContain('尚未打开世界');
    expect(noSession.listState).toBe('none');
    expect(noSession.groups).toEqual([]);

    const otherScope: SessionScope = { engine: 'm6', worldId: 'world_other', branchId: 'main' };
    const mismatch = loreView(snapshotOf(), loreDtoOf({ scope: otherScope }));
    expect(mismatch.scopeRejected).toBe(true);
    expect(mismatch.listState).toBe('none');

    const badEntries = loreView(snapshotOf(), loreDtoOf({ entries: 'nope' as unknown as LoreEntryDto[] }));
    expect(badEntries.invalidDto).not.toBeNull();
    const badLabel = loreView(snapshotOf(), loreDtoOf({
      entries: [{ id: 'e1', kind: 'skill', kindLabel: '技能', label: 7 as unknown as string, detail: 'd', source: 'm6' }],
    }));
    expect(badLabel.invalidDto).not.toBeNull();
    const badKindLabel = loreView(snapshotOf(), loreDtoOf({
      entries: [{ id: 'e1', kind: 'skill', kindLabel: '', label: 'l', detail: 'd', source: 'm6' }],
    }));
    expect(badKindLabel.invalidDto).not.toBeNull();

    const missing = loreView(snapshotOf(), null);
    expect(missing.hasSession).toBe(true);
    expect(missing.listState).toBe('none');
    expect(missing.groups).toEqual([]);
  });

  it('in-progress: loading and refreshing states keep or hide entries without fabricating content', () => {
    const loading = beginLoreRead(initialLoreReadState(), { queryKey: 'q1', requestId: 1 });
    expect(loading.phase).toBe('loading');
    expect(loreView(snapshotOf(), loading.dto).listState).toBe('none');
    expect(loreView(snapshotOf(), loading.dto).groups).toEqual([]);

    const ready = acceptLoreRead(loading, outcome(1, 'q1', { ok: true, value: loreDtoOf() }));
    const refreshing = beginLoreRead(ready, { queryKey: 'q1', requestId: 2 });
    expect(refreshing.phase).toBe('loading');
    const view = loreView(snapshotOf(), refreshing.dto);
    expect(view.listState).toBe('ready');
    expect(view.entryCount).toBe(ENTRIES.length);
  });
});
