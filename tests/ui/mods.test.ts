import { readFileSync } from 'node:fs';

import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type { DataStatus, PortResult, UiActions } from '../../src/ui/adapters/port';
import { decodeStrictBase64 } from '../../src/ui/adapters/portable';
import type { DomainActionDto, DomainQuery, ModDto, ModsDomainDto, ScenarioDto } from '../../src/ui/domains';
import type {
  DashboardDto,
  ManageOp,
  ManageOutcome,
  ModExportOutcome,
  ModManageOp,
  OperationState,
  PersonSummaryDto,
  SessionScope,
  UiSession,
  UiSnapshot,
} from '../../src/ui/model';
import ModsPage, {
  MODS_CONTROLS,
  MODS_FILE_ACCEPT,
  MODS_REMOVE_DIALOG_ID,
  MODS_RETURN_HASH,
  acceptModsRead,
  applyManageResult,
  applyValidationResult,
  beginModsRead,
  decodeModExportText,
  deliverModExport,
  initialModsReadState,
  modFileToBase64,
  modPackageFromBytes,
  modsQuery,
  modsQueryKey,
  modsView,
  runModsExport,
  runModsInstall,
  runModsValidation,
  type ModsReadState,
} from '../../src/ui/pages/mods';

type ActiveSession = Exclude<UiSession, { readonly kind: 'none' }>;

const M9_SCOPE: SessionScope = { engine: 'm9', worldId: 'world_m9', branchId: 'main' };
const M6_SCOPE: SessionScope = { engine: 'm6', worldId: 'world_m6', branchId: 'main' };

const CONTROLLED: PersonSummaryDto = {
  characterId: 'character_000001',
  name: '沈青',
  ageMonths: 240,
  lifeStatus: 'living',
  locationId: 'shinobi-m1:location-hidden-leaf',
  locationName: '隐叶村',
  professionId: 'shinobi-m5:profession-1',
  professionLabel: '剑客',
  health: { vitality: 700, energy: 500, injuryCount: 0, captive: false },
};

const MOD_TRAIT: ModDto = {
  modId: 'mod_trait',
  name: '修行包',
  version: '1.2.0',
  enabled: true,
  mode: 'content',
  pinnedByWorld: false,
  dependencies: [],
  conflicts: [],
};

const MOD_PINNED: ModDto = {
  modId: 'mod_pinned',
  name: '固定包',
  version: '2.0.0',
  enabled: true,
  mode: 'total-conversion',
  pinnedByWorld: true,
  dependencies: ['mod_trait'],
  conflicts: [],
};

const SCENARIO_READY: ScenarioDto = {
  scenarioId: 'scenario_mod',
  label: '模组时代',
  modIds: ['mod_trait'],
  modClosureReady: true,
  reason: null,
  supportsHistorical: false,
};

const SCENARIO_BROKEN: ScenarioDto = {
  scenarioId: 'scenario_missing',
  label: '缺包场景',
  modIds: ['mod_missing'],
  modClosureReady: false,
  reason: '缺少模组 mod_missing',
  supportsHistorical: false,
};

const ENABLED_ACTIONS: readonly DomainActionDto[] = [
  { kind: 'mod.install', enabled: true, reason: null },
  { kind: 'mod.enable', enabled: true, reason: null },
  { kind: 'mod.disable', enabled: true, reason: null },
  { kind: 'mod.remove', enabled: true, reason: null },
  { kind: 'mod.export', enabled: true, reason: null },
];

function modsDtoOf(overrides: Partial<ModsDomainDto> = {}): ModsDomainDto {
  const mods = overrides.mods ?? [MOD_TRAIT, MOD_PINNED];
  return {
    domain: 'mods',
    scope: M9_SCOPE,
    revision: 3,
    targets: mods.map((mod) => ({
      kind: 'mod',
      id: mod.modId,
      label: `${mod.name} · ${mod.version}`,
      ...(mod.pinnedByWorld ? { detail: '被当前世界固定，不能停用或删除。' } : {}),
    })),
    actions: ENABLED_ACTIONS,
    mods,
    scenarios: [SCENARIO_READY, SCENARIO_BROKEN],
    validation: null,
    sessionEngine: 'm9',
    modManagementAllowed: true,
    modManagementReason: null,
    ...overrides,
  };
}

function noSessionDto(overrides: Partial<ModsDomainDto> = {}): ModsDomainDto {
  return modsDtoOf({ scope: null, sessionEngine: null, revision: 0, ...overrides });
}

function m6SessionDto(): ModsDomainDto {
  const reason = '当前是「生涯与天下」M6 会话：模组管理仅适用于「标准与传承」世界或开始页；请返回开始页。';
  return modsDtoOf({
    scope: M6_SCOPE,
    sessionEngine: 'm6',
    mods: [],
    scenarios: [],
    targets: [],
    modManagementAllowed: false,
    modManagementReason: reason,
    actions: [
      { kind: 'mod.install', enabled: false, reason },
      { kind: 'mod.enable', enabled: false, reason },
      { kind: 'mod.disable', enabled: false, reason },
      { kind: 'mod.remove', enabled: false, reason },
      { kind: 'mod.export', enabled: false, reason },
    ],
  });
}

function dashboardOf(overrides: Partial<DashboardDto> = {}): DashboardDto {
  return {
    scope: M9_SCOPE,
    revision: 3,
    month: 4,
    controlledCharacterId: CONTROLLED.characterId,
    controlledCharacter: CONTROLLED,
    controlledActivityLabel: null,
    population: { livingCharacters: 10, totalCharacters: 12, settlementPopulation: 800 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
    ...overrides,
  };
}

function sessionOf(overrides: Partial<ActiveSession> = {}): ActiveSession {
  return {
    kind: 'm9',
    epoch: 1,
    scope: M9_SCOPE,
    capabilities: ['standard-legacy'],
    revision: 3,
    dashboard: dashboardOf(),
    lock: 'owned',
    ...overrides,
  };
}

function snapshotOf(overrides: Partial<UiSnapshot> = {}): UiSnapshot {
  return {
    route: { id: 'mods', params: {} },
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

function noSessionSnapshot(): UiSnapshot {
  return snapshotOf({ session: { kind: 'none' } });
}

function m6Snapshot(): UiSnapshot {
  return snapshotOf({
    session: sessionOf({
      kind: 'm6',
      scope: M6_SCOPE,
      capabilities: ['career-combat', 'civilization'],
      dashboard: dashboardOf({ scope: M6_SCOPE }),
    }),
  });
}

function okDto(value: ModsDomainDto): PortResult<ModsDomainDto> {
  return { ok: true, value };
}

function failedRead(code = 'READ_FAILED', dataStatus: DataStatus = 'unchanged'): PortResult<ModsDomainDto> {
  return {
    ok: false,
    code,
    dataStatus,
    message: '读取模组与场景失败；未写入、未改变任何数据。',
    nextStep: '未发生持久变更；修正后重试即可。',
  };
}

function outcomeOf(op: ManageOp['kind'] = 'mod.install', exportOutcome: ModExportOutcome | null = null): PortResult<ManageOutcome> {
  return {
    ok: true,
    value: {
      op,
      switched: false,
      scope: M9_SCOPE,
      revision: 3,
      dashboard: null,
      label: null,
      export: exportOutcome,
    },
  };
}

function failedManage(code = 'MOD_IN_USE', dataStatus: DataStatus = 'unchanged'): PortResult<ManageOutcome> {
  return {
    ok: false,
    code,
    dataStatus,
    message: `管理操作失败：${code}；未写入、未改变任何数据。`,
    nextStep: '未发生持久变更；修正后重试即可。',
  };
}

function managePort(
  result: PortResult<ManageOutcome>,
  seen: ManageOp[],
): Pick<UiActions, 'manage'> {
  return {
    manage: async (op: ManageOp) => {
      seen.push(op);
      return result;
    },
  };
}

const VALIDATION_OK = {
  ok: true,
  code: null,
  lines: ['校验通过：修行包 v1.2.0，依赖闭包 0 项。'],
  packageHash: 'abc123',
  contentHash: 'def456',
} as const;

const VALIDATION_BAD = {
  ok: false,
  code: 'MOD_INVALID_JSON',
  lines: ['校验失败：接口错误：内容不是有效 JSON'],
  packageHash: null,
  contentHash: null,
} as const;

describe('M11 mods page: module boundaries and ledger controls', () => {
  it('default-exports a page component that only imports UI-layer modules', () => {
    expect(typeof ModsPage).toBe('function');
    const source = readFileSync(new URL('../../src/ui/pages/mods.tsx', import.meta.url), 'utf8');
    expect(source).not.toMatch(/from ['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/import\(['"][^'"]*\/(app|simulation|workers|persistence)\//);
    expect(source).not.toMatch(/from ['"]three['"]/);
    expect(source).toContain('data-m11-control');
    expect(source).not.toContain('style.css');
  });

  it('declares the ledger control locators for the five mod manage ops and validation', () => {
    expect(MODS_CONTROLS).toEqual({
      validate: 'mods.mod-validate-submit',
      install: 'mods.mod.install-submit',
      enable: 'mods.mod.enable-toggle',
      disable: 'mods.mod.disable-toggle',
      remove: 'mods.mod.remove-confirm',
      export: 'mods.mod.export-submit',
    });
    expect(MODS_REMOVE_DIALOG_ID).toBe('mods-remove-dialog');
    expect(MODS_RETURN_HASH).toBe('#/menu');
    expect(MODS_FILE_ACCEPT).toBe('.json,application/json');
  });
});

describe('M11 mods page: read state and query keys', () => {
  it('reads the session-free mods domain and rebuilds the key on epoch/scope changes only', () => {
    expect(modsQuery()).toEqual({ kind: 'mods' });
    const key = modsQueryKey(snapshotOf());
    expect(key).not.toBeNull();
    expect(modsQueryKey(snapshotOf({ session: sessionOf({ revision: 99 }) }))).toBe(key);
    expect(modsQueryKey(snapshotOf({ session: sessionOf({ epoch: 2 }) }))).not.toBe(key);
    expect(modsQueryKey(snapshotOf({ session: sessionOf({ scope: { ...M9_SCOPE, branchId: 'branch_2' } }) }))).not.toBe(key);
    expect(modsQueryKey(noSessionSnapshot())).not.toBeNull();
    expect(modsQueryKey(m6Snapshot())).not.toBe(key);
  });

  it('ignores out-of-order reads and keeps the old projection as not-latest on failure', () => {
    let state: ModsReadState = initialModsReadState();
    state = beginModsRead(state, { queryKey: 'q1', requestId: 1 });
    state = beginModsRead(state, { queryKey: 'q2', requestId: 2 });
    state = acceptModsRead(state, { requestId: 1, queryKey: 'q1', result: okDto(modsDtoOf({ revision: 9 })) });
    expect(state.dto).toBeNull();
    expect(state.phase).toBe('loading');
    state = acceptModsRead(state, { requestId: 2, queryKey: 'q2', result: okDto(modsDtoOf({ revision: 4 })) });
    expect(state.phase).toBe('ready');
    expect(state.dto?.revision).toBe(4);

    state = beginModsRead(state, { queryKey: 'q2', requestId: 3 });
    state = acceptModsRead(state, { requestId: 3, queryKey: 'q2', result: failedRead() });
    expect(state.phase).toBe('error');
    expect(state.dto?.revision).toBe(4);
    expect(state.stale).toBe(true);
    expect(state.error?.code).toBe('READ_FAILED');
  });

  it('property: late responses for another request id never land in the mods state (fast-check)', () => {
    fc.assert(
      fc.property(fc.integer({ min: 1, max: 20 }), fc.integer({ min: 0, max: 40 }), (currentId, offset) => {
        let scoped = beginModsRead(initialModsReadState(), { queryKey: 'q', requestId: currentId });
        scoped = acceptModsRead(scoped, { requestId: currentId, queryKey: 'q', result: okDto(modsDtoOf({ revision: 2 })) });
        const before = scoped;
        const after = acceptModsRead(scoped, {
          requestId: currentId + offset + 1,
          queryKey: 'q',
          result: okDto(modsDtoOf({ revision: 8 })),
        });
        expect(after).toEqual(before);
        expect(after.dto?.revision).toBe(2);
      }),
      { seed: 20261230, numRuns: 40 },
    );
  });
});

describe('M11 mods page: package encoding and export handoff', () => {
  it('property: package bytes round-trip through base64 and back (fast-check)', () => {
    fc.assert(
      fc.property(fc.uint8Array({ minLength: 1, maxLength: 96 }), (bytes) => {
        const base64 = modFileToBase64(bytes);
        const decoded = decodeStrictBase64(base64);
        expect(decoded).not.toBeNull();
        expect(Array.from(decoded ?? [])).toEqual(Array.from(bytes));
        const pkg = modPackageFromBytes(bytes, 'pkg.json');
        expect(pkg).toEqual({ fileName: 'pkg.json', base64, byteLength: bytes.byteLength });
      }),
      { seed: 20261230, numRuns: 60 },
    );
  });

  it('property: export text decodes back to the exact UTF-8 package text (fast-check)', () => {
    const textArb = fc.array(
      fc.oneof(
        fc.integer({ min: 0x20, max: 0x7e }),
        fc.integer({ min: 0x4e00, max: 0x9fff }),
      ),
      { minLength: 1, maxLength: 80 },
    ).map((codes) => codes.map((code) => String.fromCodePoint(code)).join(''));
    fc.assert(
      fc.property(textArb, (text) => {
        const bytes = new TextEncoder().encode(text);
        const base64 = modFileToBase64(bytes);
        expect(decodeModExportText(base64)).toBe(text);
        expect(decodeModExportText('***not base64***')).toBeNull();
      }),
      { seed: 20261230, numRuns: 50 },
    );
  });

  it('property: deliverModExport hands the decoded file text to the handler exactly once (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.string({ minLength: 1, maxLength: 120 }),
        fc.string({ minLength: 1, maxLength: 24 }).filter((value) => value.trim().length > 0),
        (payloadText, fileName) => {
          const text = `{"nameKey":"${payloadText.replace(/[\\"\n]/gu, 'x')}"}`;
          const bytes = new TextEncoder().encode(text);
          const outcome: ModExportOutcome = {
            fileName: `${fileName.trim()}.json`,
            base64: modFileToBase64(bytes),
            sha256: '0'.repeat(64),
            byteLength: bytes.byteLength,
          };
          const seen: { fileName: string; text: string }[] = [];
          const delivery = deliverModExport(outcome, (name, body) => seen.push({ fileName: name, text: body }));
          expect(delivery).toEqual({
            fileName: outcome.fileName,
            byteLength: bytes.byteLength,
            textLength: text.length,
            delivered: true,
          });
          expect(seen).toEqual([{ fileName: outcome.fileName, text }]);
          const unwired = deliverModExport(outcome, null);
          expect(unwired?.delivered).toBe(false);
          expect(deliverModExport({ ...outcome, base64: '***' }, (name, body) => seen.push({ fileName: name, text: body }))).toBeNull();
          expect(seen).toHaveLength(1);
        },
      ),
      { seed: 20261230, numRuns: 40 },
    );
  });
});

describe('M11 mods page: validation and manage runners', () => {
  it('mod validate is read-only through readDomain', async () => {
    const calls: DomainQuery[] = [];
    const port = {
      readDomain: async (query: DomainQuery) => {
        calls.push(query);
        return okDto(modsDtoOf({ validation: VALIDATION_OK }));
      },
    } as unknown as Pick<UiActions, 'readDomain'>;
    const result = await runModsValidation(port, 'AQID');
    expect(result.ok).toBe(true);
    expect(calls).toEqual([{ kind: 'mods', payload: 'AQID' }]);
    expect(Object.keys(port)).toEqual(['readDomain']);
  });

  it('mod.install rejects bad packages and installs valid ones', async () => {
    const seen: ManageOp[] = [];
    const badResult: PortResult<ManageOutcome> = {
      ok: false,
      code: 'MOD_INVALID_JSON',
      dataStatus: 'unchanged',
      message: '安装模组失败：接口错误：内容不是有效 JSON；未写入、未改变任何数据。',
      nextStep: '未发生持久变更；修正后重试即可。',
    };
    const badPort = managePort(badResult, seen);
    const rejected = await runModsInstall(badPort, { base64: 'AQID', fileName: 'bad.json' });
    expect(rejected.ok).toBe(false);
    expect(seen).toEqual([{ kind: 'mod.install', base64: 'AQID', fileName: 'bad.json' }]);
    let badState = applyValidationResult({}, { ok: true, value: modsDtoOf({ validation: VALIDATION_BAD }) });
    expect(badState.validation?.ok).toBe(false);
    badState = applyManageResult(badState, { kind: 'mod.install', base64: 'AQID', fileName: 'bad.json' }, rejected);
    expect(badState.actionFailure?.code).toBe('MOD_INVALID_JSON');
    expect(badState.actionFailure?.dataStatusText).toContain('未改变');
    expect(badState.lastSuccessText).toBeNull();
    expect(badState.validation?.ok).toBe(false);

    const validSeen: ManageOp[] = [];
    const validPort = managePort(outcomeOf('mod.install'), validSeen);
    const installed = await runModsInstall(validPort, { base64: 'BAUG' });
    expect(installed.ok).toBe(true);
    expect(validSeen).toEqual([{ kind: 'mod.install', base64: 'BAUG' }]);
    let goodState = applyValidationResult({}, { ok: true, value: modsDtoOf({ validation: VALIDATION_BAD }) });
    goodState = applyManageResult(goodState, { kind: 'mod.install', base64: 'BAUG' }, installed);
    expect(goodState.actionFailure).toBeNull();
    expect(goodState.lastSuccessText).toContain('已安装');
    expect(goodState.validation).toBeNull();
    expect(goodState.validationError).toBeNull();

    // View state before install: no package disables install with a visible reason.
    const noPackage = modsView(noSessionSnapshot(), noSessionDto(), {});
    expect(noPackage.installAction.enabled).toBe(false);
    expect(noPackage.installAction.reasonText).toContain('请先选择');
    const withPackage = modsView(noSessionSnapshot(), noSessionDto(), {
      package: { fileName: 'trait.json', base64: 'BAUG', byteLength: 3 },
    });
    expect(withPackage.installAction.enabled).toBe(true);
    expect(withPackage.installAction.reasonText).toBeNull();
  });

  it('mod.enable disables before click when fixed and clears old errors', () => {
    const pinnedReason = '被当前世界固定，不能停用或删除。';
    const view = modsView(snapshotOf(), modsDtoOf(), {});
    const pinned = view.rows.find((row) => row.modId === 'mod_pinned');
    expect(pinned?.pinnedByWorld).toBe(true);
    expect(pinned?.pinBadge).toContain('固定');
    expect(pinned?.pinReason).toBe(pinnedReason);
    expect(pinned?.disableAction.enabled).toBe(false);
    expect(pinned?.disableAction.reasonText).toBe(pinnedReason);
    expect(pinned?.removeAction.enabled).toBe(false);
    expect(pinned?.removeAction.reasonText).toBe(pinnedReason);
    const normal = view.rows.find((row) => row.modId === 'mod_trait');
    expect(normal?.disableAction.enabled).toBe(true);
    expect(normal?.removeAction.enabled).toBe(true);
    expect(normal?.removeAction.reasonText).toBeNull();

    let state = applyValidationResult({}, { ok: true, value: modsDtoOf({ validation: VALIDATION_BAD }) });
    state = { ...state, validationError: { code: 'READ_FAILED', dataStatus: 'unchanged', message: '读取失败', nextStep: '重试' } };
    const failed = applyManageResult(state, { kind: 'mod.enable', modId: 'mod_trait' }, failedManage('MOD_IN_USE'));
    expect(failed.validation?.ok).toBe(false);
    expect(failed.actionFailure?.code).toBe('MOD_IN_USE');
    const cleared = applyManageResult(state, { kind: 'mod.enable', modId: 'mod_trait' }, outcomeOf('mod.enable'), '修行包');
    expect(cleared.validation).toBeNull();
    expect(cleared.validationError).toBeNull();
    expect(cleared.lastSuccessText).toContain('已启用');
    expect(cleared.lastSuccessText).toContain('修行包');
  });

  it('property: any new successful manage clears the old validation error while failures keep it (fast-check)', () => {
    const ops: readonly ModManageOp[] = [
      { kind: 'mod.install', base64: 'AQID', fileName: 'pkg.json' },
      { kind: 'mod.enable', modId: 'mod_trait' },
      { kind: 'mod.disable', modId: 'mod_trait' },
      { kind: 'mod.remove', modId: 'mod_trait' },
      { kind: 'mod.export', modId: 'mod_trait' },
    ];
    const codes = ['MOD_INVALID_JSON', 'MOD_IN_USE', 'MOD_MISSING', 'READ_FAILED'];
    fc.assert(
      fc.property(
        fc.constantFrom(...ops.map((op) => op.kind)),
        fc.array(fc.string({ minLength: 1, maxLength: 30 }), { maxLength: 3 }),
        fc.constantFrom(...codes),
        (opKind, lines, failureCode) => {
          const op = ops.find((entry) => entry.kind === opKind)!;
          const base = applyValidationResult({}, {
            ok: true,
            value: modsDtoOf({
              validation: {
                ok: false,
                code: failureCode,
                lines,
                packageHash: null,
                contentHash: null,
              },
            }),
          });
          expect(base.validation?.ok).toBe(false);
          const kept = applyManageResult(base, op, failedManage(failureCode));
          expect(kept.validation).toEqual(base.validation);
          expect(kept.validationError).toEqual(base.validationError);
          const cleared = applyManageResult(base, op, outcomeOf(op.kind));
          expect(cleared.validation).toBeNull();
          expect(cleared.validationError).toBeNull();
          expect(cleared.actionFailure).toBeNull();
          expect((cleared.lastSuccessText ?? '').length).toBeGreaterThan(0);
        },
      ),
      { seed: 20261230, numRuns: 60 },
    );
  });

  it('mod.disable explains a world-fixed mod before the click', () => {
    const dto = modsDtoOf({
      mods: [MOD_PINNED, { ...MOD_TRAIT, enabled: false }],
    });
    const view = modsView(snapshotOf(), dto, {});
    const pinned = view.rows.find((row) => row.modId === 'mod_pinned');
    expect(pinned?.disableAction.enabled).toBe(false);
    expect(pinned?.disableAction.reasonText).toBe('被当前世界固定，不能停用或删除。');
    const disabledRow = view.rows.find((row) => row.modId === 'mod_trait');
    expect(disabledRow?.enableAction.enabled).toBe(true);
    expect(disabledRow?.disableAction.reasonText).toBe('该模组已停用。');

    const globalReason = '没有可停用的模组（被当前世界固定的模组不能停用）。';
    const blocked = modsView(snapshotOf(), modsDtoOf({
      actions: [
        { kind: 'mod.install', enabled: true, reason: null },
        { kind: 'mod.enable', enabled: true, reason: null },
        { kind: 'mod.disable', enabled: false, reason: globalReason },
        { kind: 'mod.remove', enabled: true, reason: null },
        { kind: 'mod.export', enabled: true, reason: null },
      ],
    }), {});
    const trait = blocked.rows.find((row) => row.modId === 'mod_trait');
    expect(trait?.disableAction.enabled).toBe(false);
    expect(trait?.disableAction.reasonText).toBe(globalReason);
  });

  it('mod.remove confirms impact and works without a session', () => {
    const noSession = modsView(noSessionSnapshot(), noSessionDto(), {});
    expect(noSession.hasSession).toBe(false);
    expect(noSession.m6Session).toBe(false);
    expect(noSession.modManagementAllowed).toBe(true);
    expect(noSession.listState).toBe('ready');
    expect(noSession.rows.find((row) => row.modId === 'mod_trait')?.removeAction.enabled).toBe(true);
    const traitRow = noSession.rows.find((row) => row.modId === 'mod_trait');
    expect(traitRow !== undefined && Object.hasOwn(traitRow, 'installAction')).toBe(false);

    const confirm = modsView(noSessionSnapshot(), noSessionDto(), { removeTargetId: 'mod_trait' });
    expect(confirm.removeConfirm?.open).toBe(true);
    expect(confirm.removeConfirm?.modId).toBe('mod_trait');
    expect(confirm.removeConfirm?.modName).toBe('修行包');
    expect(confirm.removeConfirm?.title).toContain('删除模组');
    expect(confirm.removeConfirm?.impactText).toContain('不会删除世界');
    expect(confirm.removeConfirm?.confirmLabel).toBe('确认删除');
    expect(confirm.removeConfirm?.cancelLabel).toBe('取消');
    expect(confirm.removeConfirm?.focusTarget).toBe('cancel');
    expect(confirm.removeConfirm?.confirmDisabledReason).toBeNull();

    const missing = modsView(noSessionSnapshot(), noSessionDto(), { removeTargetId: 'missing_id' });
    expect(missing.removeConfirm).toBeNull();

    const pinnedTarget = modsView(snapshotOf(), modsDtoOf(), { removeTargetId: 'mod_pinned' });
    expect(pinnedTarget.removeConfirm?.confirmDisabledReason).toBe('被当前世界固定，不能停用或删除。');

    const m6 = modsView(m6Snapshot(), m6SessionDto(), {});
    expect(m6.m6Session).toBe(true);
    expect(m6.modManagementAllowed).toBe(false);
    expect(m6.modManagementReason).toContain('返回开始页');
    expect(m6.returnToMenuHash).toBe('#/menu');
    expect(m6.installAction.enabled).toBe(false);
    expect(m6.installAction.reasonText).toBe(m6.modManagementReason);
    expect(m6.rows).toEqual([]);
  });

  it('mod.export reuses existing actions without duplicating save logic', async () => {
    const outcome = outcomeOf('mod.export', {
      fileName: 'trait-mod.json',
      base64: modFileToBase64(new TextEncoder().encode('{"ok":true}')),
      sha256: 'a'.repeat(64),
      byteLength: 11,
    });
    const seen: ManageOp[] = [];
    const result = await runModsExport(managePort(outcome, seen), 'mod_trait');
    expect(result.ok).toBe(true);
    expect(seen).toEqual([{ kind: 'mod.export', modId: 'mod_trait' }]);
    if (!result.ok || result.value.export === null) throw new Error('expected export outcome');
    const handed: { fileName: string; text: string }[] = [];
    const delivery = deliverModExport(result.value.export, (fileName, text) => handed.push({ fileName, text }));
    expect(delivery?.delivered).toBe(true);
    expect(handed).toEqual([{ fileName: 'trait-mod.json', text: '{"ok":true}' }]);
    const state = applyManageResult({}, { kind: 'mod.export', modId: 'mod_trait' }, result, '修行包');
    expect(state.lastSuccessText).toContain('已导出');
    expect(state.exportFileName).toBe('trait-mod.json');

    const view = modsView(snapshotOf(), modsDtoOf(), { ...state });
    expect(view.exportFileName).toBe('trait-mod.json');
    // Without a handler the file text stays on the page; the page never parses/rewrites the archive itself.
    const unwired = deliverModExport(result.value.export, null);
    expect(unwired?.delivered).toBe(false);
  });
});

describe('M11 mods page: five states (normal / empty-or-disabled / error / in-progress / confirm focus)', () => {
  it('normal: lists mods with pin badges, scenarios with ready reasons and a validation report', () => {
    const view = modsView(
      snapshotOf(),
      modsDtoOf({ validation: VALIDATION_OK }),
      { package: { fileName: 'trait.json', base64: 'BAUG', byteLength: 3 }, validationFileName: 'trait.json' },
    );
    expect(view.listState).toBe('ready');
    expect(view.rows.map((row) => `${row.name}:${row.version}:${row.enabledText}`)).toEqual([
      '修行包:1.2.0:已启用',
      '固定包:2.0.0:已启用',
    ]);
    expect(view.rows[0]?.modeLabel).toBe('内容包');
    expect(view.rows[1]?.dependenciesText).toContain('修行包');
    expect(view.rows[1]?.rawDependencies).toEqual(['mod_trait']);
    expect(view.rows[1]?.conflictsText).toBe('无');
    expect(view.scenariosState).toBe('ready');
    const ready = view.scenarios.find((row) => row.scenarioId === 'scenario_mod');
    expect(ready?.createEnabled).toBe(true);
    expect(ready?.createDisabledReason).toBeNull();
    expect(ready?.targetHash).toBe('#/new');
    expect(ready?.historicalNote).toContain('不支持历史起点');
    const broken = view.scenarios.find((row) => row.scenarioId === 'scenario_missing');
    expect(broken?.createEnabled).toBe(false);
    expect(broken?.createDisabledReason).toContain('缺少模组 mod_missing');
    expect(broken?.modsText).toContain('缺少模组 mod_missing');
    expect(view.validation?.ok).toBe(true);
    expect(view.validation?.statusText).toBe('校验通过');
    expect(view.validation?.lines).toHaveLength(1);
    expect(view.validation?.packageHash).toBe('abc123');
    expect(view.validation?.contentHash).toBe('def456');
    expect(view.validationFileName).toBe('trait.json');
    expect(view.fileField.fileName).toBe('trait.json');
    expect(view.fileField.hasPackage).toBe(true);
    expect(view.validateAction.enabled).toBe(true);
    expect(view.installAction.enabled).toBe(true);
    expect(view.focusOrder).toEqual([
      'mods-package-file',
      'mods-validate-submit',
      'mods-validation',
      'mods-install-submit',
      'mods-mod-list',
      'mods-scenario-list',
    ]);
    expect(view.controls).toEqual(MODS_CONTROLS);
  });

  it('empty-or-disabled: explains an empty list, no scenarios and disabled actions with reasons', () => {
    const empty = modsView(noSessionSnapshot(), noSessionDto({
      mods: [],
      scenarios: [],
      targets: [],
      actions: [
        { kind: 'mod.install', enabled: true, reason: null },
        { kind: 'mod.enable', enabled: false, reason: '没有可启用的模组。' },
        { kind: 'mod.disable', enabled: false, reason: '没有可停用的模组（被当前世界固定的模组不能停用）。' },
        { kind: 'mod.remove', enabled: false, reason: '没有可删除的模组（被当前世界固定的模组不能删除）。' },
        { kind: 'mod.export', enabled: false, reason: '还没有已安装的模组。' },
      ],
    }), {});
    expect(empty.listState).toBe('empty');
    expect(empty.emptyTitle.length).toBeGreaterThan(0);
    expect(empty.emptyDescription).toContain('模组包');
    expect(empty.rows).toEqual([]);
    expect(empty.scenariosState).toBe('empty');
    expect(empty.scenariosEmptyText.length).toBeGreaterThan(0);
    expect(empty.validateAction.enabled).toBe(false);
    expect(empty.validateAction.reasonText).toContain('请先选择');
    expect(empty.installAction.enabled).toBe(false);
    expect(empty.installAction.reasonText).toContain('请先选择');

    const actionDisabled = modsView(snapshotOf(), modsDtoOf({
      actions: [
        { kind: 'mod.install', enabled: false, reason: '模组管理当前不可用。' },
        { kind: 'mod.enable', enabled: true, reason: null },
        { kind: 'mod.disable', enabled: true, reason: null },
        { kind: 'mod.remove', enabled: true, reason: null },
        { kind: 'mod.export', enabled: true, reason: null },
      ],
    }), { package: { fileName: 'trait.json', base64: 'BAUG', byteLength: 3 } });
    expect(actionDisabled.installAction.enabled).toBe(false);
    expect(actionDisabled.installAction.reasonText).toBe('模组管理当前不可用。');
  });

  it('error: surfaces read, validation and manage failures without losing the last projection', () => {
    const invalid = applyValidationResult({}, { ok: true, value: modsDtoOf({ validation: VALIDATION_BAD }) });
    const view = modsView(snapshotOf(), modsDtoOf({ validation: VALIDATION_BAD }), invalid);
    expect(view.validation?.ok).toBe(false);
    expect(view.validation?.statusText).toBe('校验未通过');
    expect(view.validation?.code).toBe('MOD_INVALID_JSON');
    expect(view.validation?.lines[0]).toContain('校验失败');

    const readFailed = applyValidationResult(applyValidationResult({}, {
      ok: true,
      value: modsDtoOf({ validation: VALIDATION_BAD }),
    }), failedRead('MOD_VALIDATE_FAILED'));
    expect(readFailed.validation?.ok).toBe(false);
    expect(readFailed.validationError?.code).toBe('MOD_VALIDATE_FAILED');
    expect(readFailed.validationStale).toBe(true);
    const staleView = modsView(snapshotOf(), modsDtoOf(), readFailed);
    expect(staleView.validationStale).toBe(true);
    expect(staleView.validationError?.code).toBe('MOD_VALIDATE_FAILED');

    const missingValidation = applyValidationResult({}, okDto(modsDtoOf({ validation: null })));
    expect(missingValidation.validationError?.code).toBe('MOD_VALIDATION_MISSING');

    const manageFailed = applyManageResult({}, { kind: 'mod.disable', modId: 'mod_pinned' }, failedManage('MOD_IN_USE', 'unknown'), '固定包');
    const failedView = modsView(snapshotOf(), modsDtoOf(), manageFailed);
    expect(failedView.actionFailure?.code).toBe('MOD_IN_USE');
    expect(failedView.actionFailure?.dataStatus).toBe('unknown');
    expect(failedView.actionFailure?.dataStatusText).toContain('无法确认');
    expect(failedView.actionFailure?.nextStep.length).toBeGreaterThan(0);
    expect(failedView.rows).toHaveLength(2);
  });

  it('in-progress: disables every write with the running operation label', () => {
    const running: OperationState = { status: 'running', id: 'op-1', label: '管理操作', cancelSupported: false };
    const view = modsView(snapshotOf({ operation: running }), modsDtoOf(), {
      package: { fileName: 'trait.json', base64: 'BAUG', byteLength: 3 },
      removeTargetId: 'mod_trait',
    });
    expect(view.operationRunning).toBe(true);
    expect(view.operationLabel).toBe('管理操作');
    expect(view.writeGateReason).toContain('管理操作');
    expect(view.installAction.enabled).toBe(false);
    expect(view.installAction.reasonText).toContain('管理操作');
    expect(view.validateAction.enabled).toBe(false);
    expect(view.validateAction.reasonText).toContain('管理操作');
    for (const row of view.rows) {
      expect(row.disableAction.enabled).toBe(false);
      expect(row.removeAction.enabled).toBe(false);
      expect(row.exportAction.enabled).toBe(false);
      expect(row.disableAction.reasonText).toContain('管理操作');
    }
    expect(view.removeConfirm?.confirmDisabledReason).toContain('管理操作');
  });

  it('property: any running operation disables every mod write with its label (fast-check)', () => {
    const labels = ['管理操作', '执行行动', '推进月份', '导入存档'];
    fc.assert(
      fc.property(fc.constantFrom(...labels), (label) => {
        const running: OperationState = { status: 'running', id: 'op', label, cancelSupported: false };
        const view = modsView(snapshotOf({ operation: running }), modsDtoOf(), {
          package: { fileName: 'trait.json', base64: 'BAUG', byteLength: 3 },
          removeTargetId: 'mod_trait',
        });
        expect(view.installAction.enabled).toBe(false);
        expect(view.installAction.reasonText).toContain(label);
        expect(view.validateAction.enabled).toBe(false);
        expect(view.validateAction.reasonText).toContain(label);
        for (const row of view.rows) {
          expect(row.enableAction.enabled).toBe(false);
          expect(row.disableAction.enabled).toBe(false);
          expect(row.removeAction.enabled).toBe(false);
          expect(row.exportAction.enabled).toBe(false);
          expect(row.exportAction.reasonText).toContain(label);
        }
        expect(view.removeConfirm?.confirmDisabledReason).toContain(label);
      }),
      { seed: 20261230, numRuns: 20 },
    );
  });

  it('property: a world-pinned row is never offered enable/disable/remove without a visible reason (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.boolean(),
        fc.boolean(),
        fc.constantFrom('', '  ', '模组管理当前不可用。'),
        (pinned, enabled, actionEnabled, reason) => {
          const mod: ModDto = { ...MOD_TRAIT, enabled, pinnedByWorld: pinned };
          const actionReason = reason.trim().length > 0 ? reason : null;
          const dto = modsDtoOf({
            mods: [mod],
            targets: pinned
              ? [{ kind: 'mod', id: mod.modId, label: mod.name, detail: '被当前世界固定，不能停用或删除。' }]
              : [{ kind: 'mod', id: mod.modId, label: mod.name }],
            actions: [
              { kind: 'mod.install', enabled: true, reason: null },
              { kind: 'mod.enable', enabled: actionEnabled, reason: actionReason },
              { kind: 'mod.disable', enabled: actionEnabled, reason: actionReason },
              { kind: 'mod.remove', enabled: actionEnabled, reason: actionReason },
              { kind: 'mod.export', enabled: true, reason: null },
            ],
          });
          const row = modsView(snapshotOf(), dto, {}).rows[0]!;
          if (pinned) {
            expect(row.disableAction.enabled).toBe(false);
            expect(row.removeAction.enabled).toBe(false);
            expect(row.removeAction.reasonText).toBe('被当前世界固定，不能停用或删除。');
            if (enabled) expect(row.disableAction.reasonText).toBe('被当前世界固定，不能停用或删除。');
            else expect((row.disableAction.reasonText ?? '').length).toBeGreaterThan(0);
          } else {
            expect(row.disableAction.enabled).toBe(enabled && actionEnabled);
            if (!row.disableAction.enabled) expect((row.disableAction.reasonText ?? '').length).toBeGreaterThan(0);
            expect(row.removeAction.enabled).toBe(actionEnabled);
            if (!row.removeAction.enabled) expect((row.removeAction.reasonText ?? '').length).toBeGreaterThan(0);
          }
        },
      ),
      { seed: 20261230, numRuns: 60 },
    );
  });

  it('confirm focus: removal requires an explicit confirmation and never opens without a matching row', () => {
    const open = modsView(snapshotOf(), modsDtoOf(), { removeTargetId: 'mod_trait' });
    expect(open.removeConfirm?.open).toBe(true);
    expect(open.removeConfirm?.focusTarget).toBe('cancel');
    expect(open.removeConfirm?.title).toBe('删除模组「修行包」？');
    const closed = modsView(snapshotOf(), modsDtoOf(), {});
    expect(closed.removeConfirm).toBeNull();
    const noDto = modsView(snapshotOf(), null, { removeTargetId: 'mod_trait' });
    expect(noDto.removeConfirm).toBeNull();
    expect(noDto.listState).toBe('none');
  });
});
