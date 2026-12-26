import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import type {
  DashboardDto,
  OperationState,
  UiSession,
  UiSnapshot,
} from '../../src/ui/model';
import DeveloperPage, {
  DEVELOPER_SETTINGS_HASH,
  developerView,
} from '../../src/ui/pages/developer';

const SCOPE = { engine: 'm9' as const, worldId: 'world_dev_01', branchId: 'main' };

function dash(): DashboardDto {
  return {
    scope: SCOPE,
    revision: 7,
    month: 3,
    controlledCharacterId: null,
    controlledCharacter: null,
    controlledActivityLabel: null,
    population: { livingCharacters: 2, totalCharacters: 2, settlementPopulation: 0 },
    recentEvents: [],
    archiveGap: { archiveFloor: 1, legacyUnavailable: 0, complete: true },
  };
}

function activeSession(): UiSession {
  return {
    kind: 'm9',
    epoch: 1,
    scope: SCOPE,
    capabilities: ['standard-legacy'],
    revision: 7,
    dashboard: dash(),
    lock: 'owned',
  };
}

function snapshotOf(overrides: Partial<UiSnapshot> = {}): UiSnapshot {
  return {
    route: { id: 'developer', params: {} },
    session: activeSession(),
    operation: { status: 'idle' },
    notices: [],
    prefs: { schemaVersion: 1, developer: true, motion: 'system', helpSeen: false },
    catalog: [],
    selection: { characterId: null },
    developer: true,
    ...overrides,
  };
}

describe('M10 developer page: default-off guard (S1-10)', () => {
  it('exports a page component and a pure view-model', () => {
    expect(typeof DeveloperPage).toBe('function');
    expect(typeof developerView).toBe('function');
  });

  it('refuses to render sensitive content and points to settings while developer=false', () => {
    const view = developerView(snapshotOf({ developer: false }));
    expect(view.allowed).toBe(false);
    expect(view.omniscient).toBeNull();
    expect(view.session).toBeNull();
    expect(view.technical).toBeNull();
    expect(view.legacyEntry).toBeNull();
    expect(view.denial).not.toBeNull();
    expect(view.denial?.title).toBe('开发者模式未开启');
    expect(view.denial?.what).toContain('默认不加载');
    expect(view.denial?.what).toContain('拒绝');
    expect(view.denial?.dataStatus).toContain('未改动');
    expect(view.denial?.nextStep).toContain('设置');
    expect(view.denial?.code).toBe('DEVELOPER_OFF');
    expect(view.denial?.settingsHash).toBe(DEVELOPER_SETTINGS_HASH);
    expect(view.denial?.settingsLabel).toBe('前往设置');
  });

  it('denies even when a session exists and the legacy route was reached directly', () => {
    const view = developerView(snapshotOf({
      developer: false,
      prefs: { schemaVersion: 1, developer: false, motion: 'system', helpSeen: false },
      session: activeSession(),
    }));
    expect(view.allowed).toBe(false);
    expect(view.technical).toBeNull();
    expect(view.legacyEntry).toBeNull();
    expect(JSON.stringify({ omniscient: view.omniscient, session: view.session, technical: view.technical, legacyEntry: view.legacyEntry }))
      .toBe('{"omniscient":null,"session":null,"technical":null,"legacyEntry":null}');
  });

  it('never embeds a legacy view or links a legacy LOG from ordinary pages', () => {
    const on = developerView(snapshotOf());
    const off = developerView(snapshotOf({ developer: false }));
    expect(on.isolation.embedsLegacyView).toBe(false);
    expect(on.isolation.linksLegacyLogFromOrdinaryPages).toBe(false);
    expect(off.isolation.embedsLegacyView).toBe(false);
    expect(off.isolation.linksLegacyLogFromOrdinaryPages).toBe(false);
  });
});

describe('M10 developer page: omniscient badge, session facts and legacy entry confirmation', () => {
  it('shows the omniscient badge and session facts when developer=true', () => {
    const view = developerView(snapshotOf());
    expect(view.allowed).toBe(true);
    expect(view.denial).toBeNull();
    expect(view.omniscient?.badge).toBe('全知标记');
    expect(view.omniscient?.description).toContain('全知');
    expect(view.session?.heading).toBe('当前会话');
    expect(view.session?.summary).toBe('第 3 月 · 修订 7');
    expect(view.session?.lockLabel).toBe('可写');
    expect(view.session?.capabilityLabels).toEqual(['标准与传承']);
    expect(view.technical?.summary).toBe('技术信息');
    const scopeLine = view.technical?.lines.find((line) => line.label === '世界作用域');
    expect(scopeLine?.value).toBe('m9/world_dev_01/main');
  });

  it('requires confirmation for the only stage-1 legacy entry and explains closing the session and lock', () => {
    const view = developerView(snapshotOf());
    const legacy = view.legacyEntry;
    expect(legacy).not.toBeNull();
    expect(legacy?.confirmRequired).toBe(true);
    expect(legacy?.label).toContain('旧版入口');
    expect(legacy?.confirmTitle.length).toBeGreaterThan(0);
    expect(legacy?.confirmDescription).toContain('结束当前统一会话');
    expect(legacy?.confirmDescription).toContain('释放锁');
    expect(legacy?.confirmDescription).toContain('取消');
    expect(legacy?.confirmLabel.length).toBeGreaterThan(0);
    expect(legacy?.cancelLabel).toBe('取消');
    expect(legacy?.riskNotice).toContain('唯一');
    expect(legacy?.saveHint).toContain('保存或导出');
    expect(legacy?.disabledReason).toBeNull();
  });

  it('disables the legacy entry while an operation runs or data status is unknown', () => {
    const running: OperationState = {
      status: 'running',
      id: 'ui-op-9',
      label: '推进月份',
      cancelSupported: true,
    };
    const busy = developerView(snapshotOf({ operation: running }));
    expect(busy.legacyEntry?.disabledReason).not.toBeNull();
    expect(busy.legacyEntry?.disabledReason).toContain('正在推进月份');

    const unknown: OperationState = {
      status: 'failed',
      code: 'DATA_UNKNOWN',
      dataStatus: 'unknown',
      message: '数据状态无法确认',
      nextStep: '重新打开存档核验',
    };
    const blocked = developerView(snapshotOf({ operation: unknown }));
    expect(blocked.legacyEntry?.disabledReason).not.toBeNull();
    expect(blocked.legacyEntry?.disabledReason).toContain('无法确认');
  });

  it('handles no-session developer view safely', () => {
    const view = developerView(snapshotOf({ session: { kind: 'none' } }));
    expect(view.allowed).toBe(true);
    expect(view.session?.summary).toBe('尚未打开世界');
    expect(view.session?.lockLabel).toBe('无会话');
    expect(view.session?.capabilityLabels).toEqual([]);
    expect(view.technical?.lines.find((line) => line.label === '世界作用域')?.value).toBe('（尚未打开世界）');
  });
});

describe('M10 developer page: long technical strings wrap, never truncate', () => {
  it('keeps long unbroken strings whole and marks them to wrap anywhere', () => {
    const longWorldId = 'world_'.concat('x'.repeat(200));
    const longBranchId = 'branch_'.concat('y'.repeat(200));
    const view = developerView(snapshotOf({
      session: {
        kind: 'm9',
        epoch: 1,
        scope: { engine: 'm9', worldId: longWorldId, branchId: longBranchId },
        capabilities: ['standard-legacy'],
        revision: 7,
        dashboard: dash(),
        lock: 'owned',
      },
    }));
    expect(view.technical?.wrapPolicy).toBe('anywhere');
    const lines = view.technical?.lines ?? [];
    expect(lines.length).toBeGreaterThan(0);
    for (const line of lines) {
      expect(line.wrap).toBe('anywhere');
      expect(line.className).toBe('ui-error-code');
      expect(line.value).not.toContain('…');
    }
    const scopeLine = lines.find((line) => line.label === '世界作用域');
    expect(scopeLine?.value).toBe(`m9/${longWorldId}/${longBranchId}`);
    expect(scopeLine?.value.length).toBe(longWorldId.length + longBranchId.length + 4);
  });

  it('property: developer flag strictly gates sensitive content and every line wraps (fast-check)', () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.string({ minLength: 1, maxLength: 300 }),
        fc.string({ minLength: 1, maxLength: 300 }),
        (developer, worldId, branchId) => {
          const view = developerView(snapshotOf({
            developer,
            prefs: { schemaVersion: 1, developer, motion: 'system', helpSeen: false },
            session: {
              kind: 'm9',
              epoch: 1,
              scope: { engine: 'm9', worldId, branchId },
              capabilities: ['standard-legacy'],
              revision: 1,
              dashboard: dash(),
              lock: 'owned',
            },
          }));
          expect(view.allowed).toBe(developer);
          if (!developer) {
            expect(view.omniscient).toBeNull();
            expect(view.session).toBeNull();
            expect(view.technical).toBeNull();
            expect(view.legacyEntry).toBeNull();
            expect(view.denial?.settingsHash).toBe(DEVELOPER_SETTINGS_HASH);
          } else {
            expect(view.denial).toBeNull();
            expect(view.legacyEntry?.confirmRequired).toBe(true);
            expect(view.omniscient?.badge.length).toBeGreaterThan(0);
            for (const line of view.technical?.lines ?? []) {
              expect(line.wrap).toBe('anywhere');
            }
            const scopeLine = view.technical?.lines.find((line) => line.label === '世界作用域');
            expect(scopeLine?.value).toBe(`m9/${worldId}/${branchId}`);
          }
        },
      ),
      { seed: 20261226, numRuns: 80 },
    );
  });
});
