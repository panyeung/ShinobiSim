import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { createUiActions, type PrefsStorage } from '../../src/ui/actions';
import type { UiPort } from '../../src/ui/adapters/port';
import type { CapabilityLabel, UiSnapshot } from '../../src/ui/model';
import SettingsPage, {
  SETTINGS_DEVELOPER_HASH,
  SETTINGS_MENU_HASH,
  SETTINGS_PREFS_WRITE_FAILED_CODE,
  settingsRouteAfterDeveloperToggle,
  settingsView,
} from '../../src/ui/pages/settings';
import { createUiStore } from '../../src/ui/store';

function snapshotOf(overrides: Partial<UiSnapshot> = {}): UiSnapshot {
  return {
    route: { id: 'settings', params: {} },
    session: { kind: 'none' },
    operation: { status: 'idle' },
    notices: [],
    prefs: { schemaVersion: 1, developer: false, motion: 'system', helpSeen: false },
    catalog: [],
    selection: { characterId: null },
    developer: false,
    ...overrides,
  };
}

describe('M10 settings page: motion, developer switch and back-to-menu', () => {
  it('exports a page component and a pure view-model', () => {
    expect(typeof SettingsPage).toBe('function');
    expect(typeof settingsView).toBe('function');
  });

  it('offers system/reduced motion with exactly one selected option', () => {
    const system = settingsView(snapshotOf());
    expect(system.motion.options.map((option) => option.value)).toEqual(['system', 'reduced']);
    expect(system.motion.options.map((option) => option.label)).toEqual(['跟随系统', '减少动效']);
    expect(system.motion.options.filter((option) => option.selected).map((option) => option.value)).toEqual(['system']);
    expect(system.motion.options[0]?.buttonId).toBe('settings-motion-system');
    expect(system.motion.options[1]?.buttonId).toBe('settings-motion-reduced');
    expect(system.motion.hint.length).toBeGreaterThan(0);

    const reduced = settingsView(snapshotOf({
      prefs: { schemaVersion: 1, developer: false, motion: 'reduced', helpSeen: false },
    }));
    expect(reduced.motion.options.filter((option) => option.selected).map((option) => option.value)).toEqual(['reduced']);
  });

  it('states developer mode default-off and warns about omniscient / separate-save risk when on', () => {
    const off = settingsView(snapshotOf());
    expect(off.developer.enabled).toBe(false);
    expect(off.developer.stateLabel).toBe('已关闭');
    expect(off.developer.toggleLabel).toBe('开启开发者模式');
    expect(off.developer.riskNotice).toBeNull();
    expect(off.developer.enterLabel).toBeNull();
    expect(off.developer.enterHash).toBeNull();
    expect(off.developer.hint).toContain('默认关闭');

    const on = settingsView(snapshotOf({
      developer: true,
      prefs: { schemaVersion: 1, developer: true, motion: 'system', helpSeen: false },
    }));
    expect(on.developer.enabled).toBe(true);
    expect(on.developer.stateLabel).toBe('已开启');
    expect(on.developer.toggleLabel).toBe('关闭开发者模式');
    expect(on.developer.riskNotice).not.toBeNull();
    expect(on.developer.riskNotice).toContain('全知');
    expect(on.developer.riskNotice).toContain('独立');
    expect(on.developer.riskNotice).toContain('释放锁');
    expect(on.developer.enterLabel).toBe('进入开发者页面');
    expect(on.developer.enterHash).toBe(SETTINGS_DEVELOPER_HASH);
  });

  it('has a back-to-menu link and stacked layout', () => {
    const view = settingsView(snapshotOf());
    expect(view.backToMenu.hash).toBe(SETTINGS_MENU_HASH);
    expect(view.backToMenu.label).toBe('返回开始页');
    expect(view.layout).toBe('stacked');
    expect(view.focusOrder).toContain('settings-developer-toggle');
    expect(view.focusOrder[view.focusOrder.length - 1]).toBe('settings-back-menu');
  });
});

describe('M10 settings page: preference write failure says 「仅本次有效」', () => {
  it('surfaces a prefs write failure notice as an explicit this-session-only warning', () => {
    const view = settingsView(snapshotOf({
      notices: [{
        kind: 'error',
        message: '偏好保存失败，本次有效；重启后将恢复上次保存的设置。',
        persistent: true,
        code: SETTINGS_PREFS_WRITE_FAILED_CODE,
      }],
    }));
    expect(view.prefsWriteFailure).not.toBeNull();
    expect(view.prefsWriteFailure?.inlineWarning).toContain('仅本次有效');
    expect(view.prefsWriteFailure?.message).toContain('本次有效');
    expect(view.prefsWriteFailure?.code).toBe(SETTINGS_PREFS_WRITE_FAILED_CODE);
    expect(view.prefsWriteFailure?.persistent).toBe(true);
    expect(settingsView(snapshotOf()).prefsWriteFailure).toBeNull();
  });

  it('real action layer: a throwing prefs storage keeps the setting for this session and records the notice', () => {
    const store = createUiStore();
    const navigations: string[] = [];
    const throwingStorage: PrefsStorage = {
      read: () => null,
      write: () => {
        throw new Error('quota');
      },
    };
    const port = {
      capabilities: (): readonly CapabilityLabel[] => ['standard-legacy'],
      listCatalog: async () => ({ ok: true as const, value: [] }),
      dispose: async () => undefined,
    } as unknown as UiPort;
    const actions = createUiActions({
      port,
      store,
      navigate: (hash) => navigations.push(hash),
      prefsStorage: throwingStorage,
    });
    actions.setPref('motion', 'reduced');
    const snapshot = store.getSnapshot();
    expect(snapshot.prefs.motion).toBe('reduced');
    const view = settingsView({ ...snapshot, route: { id: 'settings', params: {} } });
    expect(view.prefsWriteFailure).not.toBeNull();
    expect(view.prefsWriteFailure?.inlineWarning).toContain('仅本次有效');
    expect(view.motion.options.find((option) => option.selected)?.value).toBe('reduced');
  });
});

describe('M10 settings page: turning developer off on the developer route returns to settings', () => {
  it('pure rule: developer route + off → settings hash', () => {
    expect(settingsRouteAfterDeveloperToggle('developer', false)).toBe('#/game/settings');
    expect(settingsRouteAfterDeveloperToggle('developer', true)).toBeNull();
    expect(settingsRouteAfterDeveloperToggle('settings', false)).toBeNull();
    expect(settingsRouteAfterDeveloperToggle('menu', false)).toBeNull();
    const view = settingsView(snapshotOf());
    expect(view.afterDeveloperChange.offOnDeveloperRoute.hash).toBe('#/game/settings');
    expect(view.afterDeveloperChange.offOnDeveloperRoute.reason).toContain('设置页');
  });

  it('real action layer: setPref(developer, false) on the developer route lands on settings', () => {
    const store = createUiStore();
    const navigations: string[] = [];
    const port = {
      capabilities: (): readonly CapabilityLabel[] => ['standard-legacy'],
      listCatalog: async () => ({ ok: true as const, value: [] }),
      dispose: async () => undefined,
    } as unknown as UiPort;
    const storage: PrefsStorage = { read: () => null, write: () => undefined };
    const actions = createUiActions({
      port,
      store,
      navigate: (hash) => navigations.push(hash),
      prefsStorage: storage,
    });
    actions.setPref('developer', true);
    expect(store.getSnapshot().developer).toBe(true);
    actions.navigate('#/game/developer');
    expect(store.getSnapshot().route).toEqual({ id: 'developer', params: {} });
    expect(navigations.at(-1)).toBe('#/game/developer');

    actions.setPref('developer', false);
    expect(store.getSnapshot().developer).toBe(false);
    expect(store.getSnapshot().route).toEqual({ id: 'settings', params: {} });
    expect(navigations.at(-1)).toBe('#/game/settings');
    expect(settingsRouteAfterDeveloperToggle('developer', false)).toBe(navigations.at(-1));
  });
});

describe('M10 settings page: property checks (fast-check)', () => {
  it('keeps exactly one selected motion option and gates risk copy on the developer toggle', () => {
    fc.assert(
      fc.property(
        fc.constantFrom<'system' | 'reduced'>('system', 'reduced'),
        fc.boolean(),
        fc.boolean(),
        (motion, developer, prefsDeveloper) => {
          const view = settingsView(snapshotOf({
            developer,
            prefs: { schemaVersion: 1, developer: prefsDeveloper, motion, helpSeen: false },
          }));
          const selected = view.motion.options.filter((option) => option.selected);
          expect(selected).toHaveLength(1);
          expect(selected[0]?.value).toBe(motion);
          const enabled = developer || prefsDeveloper;
          expect(view.developer.enabled).toBe(enabled);
          expect(view.developer.riskNotice === null).toBe(!enabled);
          expect(view.developer.enterHash === null).toBe(!enabled);
          if (enabled) expect(view.developer.riskNotice).toContain('全知');
        },
      ),
      { seed: 20261226, numRuns: 60 },
    );
  });
});
