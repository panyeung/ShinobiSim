/**
 * M10 设置页 (design §5.1, §5.2; card M10-C4).
 *
 * Motion preference (system/reduced), developer mode switch, help copy and
 * back-to-menu. A failed preference write is stated explicitly as
 * 「仅本次有效」; turning developer mode off while on the developer route lands
 * on settings.
 */
import type { ComponentChildren } from 'preact';

import type { Notice, PageProps, RouteId, UiSnapshot } from '../model';
import { Button } from '../parts/button';
import { Card } from '../parts/card';

export const SETTINGS_MENU_HASH = '#/menu';
export const SETTINGS_DEVELOPER_HASH = '#/game/developer';
export const SETTINGS_DEVELOPER_OFF_LANDING = '#/game/settings';
export const SETTINGS_PREFS_WRITE_FAILED_CODE = 'PREFS_WRITE_FAILED';
export const SETTINGS_PREFS_WRITE_FAILED_INLINE = '偏好未能写入浏览器存储：以下设置仅本次有效，重启后会恢复上次保存的设置。';

export interface SettingsMotionOptionView {
  readonly value: 'system' | 'reduced';
  readonly label: string;
  readonly description: string;
  readonly selected: boolean;
  readonly buttonId: string;
}

export interface SettingsDeveloperView {
  readonly label: string;
  readonly enabled: boolean;
  readonly stateLabel: string;
  readonly toggleLabel: string;
  readonly buttonId: string;
  readonly hint: string;
  readonly riskNotice: string | null;
  readonly enterLabel: string | null;
  readonly enterHash: string | null;
}

export interface SettingsPrefsFailureView {
  readonly message: string;
  readonly inlineWarning: string;
  readonly code: string;
  readonly persistent: true;
}

export interface SettingsView {
  readonly motion: {
    readonly label: string;
    readonly hint: string;
    readonly groupLabel: string;
    readonly options: readonly SettingsMotionOptionView[];
  };
  readonly developer: SettingsDeveloperView;
  readonly prefsWriteFailure: SettingsPrefsFailureView | null;
  readonly backToMenu: { readonly label: string; readonly hash: string };
  readonly help: readonly string[];
  readonly afterDeveloperChange: {
    readonly offOnDeveloperRoute: { readonly hash: string; readonly reason: string };
  };
  readonly focusOrder: readonly string[];
  readonly layout: 'stacked';
}

/**
 * Where the shell should land after toggling developer mode. Turning it off on
 * the developer route returns to settings (the action layer also enforces it;
 * this pure rule keeps the page contract testable).
 */
export function settingsRouteAfterDeveloperToggle(currentRouteId: RouteId, nextDeveloper: boolean): string | null {
  if (!nextDeveloper && currentRouteId === 'developer') return SETTINGS_DEVELOPER_OFF_LANDING;
  return null;
}

function prefsWriteFailureNotice(snapshot: UiSnapshot): Notice | null {
  for (let index = snapshot.notices.length - 1; index >= 0; index -= 1) {
    const notice = snapshot.notices[index]!;
    if (notice.kind === 'error' && notice.code === SETTINGS_PREFS_WRITE_FAILED_CODE) return notice;
  }
  return null;
}

export function settingsView(snapshot: UiSnapshot): SettingsView {
  const motion = snapshot.prefs.motion === 'reduced' ? 'reduced' : 'system';
  const enabled = snapshot.prefs.developer === true || snapshot.developer === true;
  const failure = prefsWriteFailureNotice(snapshot);

  return {
    motion: {
      label: '动效',
      groupLabel: '动效偏好',
      hint: '选择界面动效强度；「减少动效」会尽量关闭过渡与动画。',
      options: [
        {
          value: 'system',
          label: '跟随系统',
          description: '按系统设置自动决定动效强度。',
          selected: motion === 'system',
          buttonId: 'settings-motion-system',
        },
        {
          value: 'reduced',
          label: '减少动效',
          description: '尽量关闭过渡与动画，适合对动效敏感的使用者。',
          selected: motion === 'reduced',
          buttonId: 'settings-motion-reduced',
        },
      ],
    },
    developer: {
      label: '开发者模式',
      enabled,
      stateLabel: enabled ? '已开启' : '已关闭',
      toggleLabel: enabled ? '关闭开发者模式' : '开启开发者模式',
      buttonId: 'settings-developer-toggle',
      hint: '开发者模式默认关闭，每次冷启动都会重置为关闭；开启后可访问开发者页面与旧版独立入口。',
      riskNotice: enabled
        ? '开发者模式已开启：可看到全知信息与独立旧版入口；旧版入口会先结束当前统一会话并释放锁，旧版独立存档与当前存档不互通。'
        : null,
      enterLabel: enabled ? '进入开发者页面' : null,
      enterHash: enabled ? SETTINGS_DEVELOPER_HASH : null,
    },
    prefsWriteFailure: failure === null
      ? null
      : {
          message: failure.message,
          inlineWarning: SETTINGS_PREFS_WRITE_FAILED_INLINE,
          code: failure.code ?? SETTINGS_PREFS_WRITE_FAILED_CODE,
          persistent: true,
        },
    backToMenu: { label: '返回开始页', hash: SETTINGS_MENU_HASH },
    help: [
      '这里只影响界面显示与开发者可见性，不改变世界规则或存档数据。',
      '偏好保存在本机浏览器；清除浏览器数据或配额不足时可能无法保存，界面会提示「仅本次有效」。',
      '阶段 1 只开放「标准与传承」玩法；其它玩法与页面在阶段 2 接入。',
    ],
    afterDeveloperChange: {
      offOnDeveloperRoute: {
        hash: SETTINGS_DEVELOPER_OFF_LANDING,
        reason: '在开发者页面关闭开发者模式后会返回设置页。',
      },
    },
    focusOrder: ['settings-motion-system', 'settings-motion-reduced', 'settings-developer-toggle', 'settings-back-menu'],
    layout: 'stacked',
  };
}

/** 设置页: motion, developer switch, help copy and back-to-menu. */
export default function SettingsPage(props: PageProps): ComponentChildren {
  const { snapshot, actions } = props;
  const view = settingsView(snapshot);
  const busy = snapshot.operation.status === 'running';
  const busyReason = busy ? `正在${snapshot.operation.status === 'running' ? snapshot.operation.label : ''}，请稍候。` : null;

  return (
    <div class="ui-settings-page">
      {view.prefsWriteFailure !== null ? (
        <div id="settings-prefs-warning" class="ui-error-panel" role="alert">
          <p class="ui-error-message">{view.prefsWriteFailure.inlineWarning}</p>
          <details class="ui-error-tech">
            <summary>技术信息</summary>
            <code class="ui-error-code">{view.prefsWriteFailure.code}</code>
            <p>{view.prefsWriteFailure.message}</p>
          </details>
        </div>
      ) : null}

      <Card id="settings-motion" title={view.motion.label} headingLevel="h2" subtitle={view.motion.hint}>
        <div role="group" aria-label={view.motion.groupLabel} id="settings-motion-group">
          {view.motion.options.map((option) => (
            <button
              key={option.value}
              id={option.buttonId}
              type="button"
              class={option.selected ? 'ui-button ui-button-primary' : 'ui-button ui-button-secondary'}
              aria-pressed={option.selected ? 'true' : 'false'}
              aria-describedby={`${option.buttonId}-desc`}
              onClick={() => actions.setPref('motion', option.value)}
            >
              {option.label}
            </button>
          ))}
          {view.motion.options.map((option) => (
            <p key={`${option.value}-desc`} id={`${option.buttonId}-desc`} class="ui-field-hint">
              {option.label}：{option.description}
            </p>
          ))}
        </div>
      </Card>

      <Card id="settings-developer" title={view.developer.label} headingLevel="h2" subtitle={view.developer.hint}>
        {busyReason !== null ? (
          <p role="status" class="ui-settings-pending" aria-live="polite">
            {busyReason}
          </p>
        ) : null}
        <button
          id={view.developer.buttonId}
          type="button"
          role="switch"
          aria-checked={view.developer.enabled ? 'true' : 'false'}
          class={view.developer.enabled ? 'ui-button ui-button-danger' : 'ui-button ui-button-secondary'}
          disabled={busy}
          aria-describedby={busyReason !== null ? 'settings-developer-busy' : 'settings-developer-state'}
          onClick={() => actions.setPref('developer', !view.developer.enabled)}
        >
          {view.developer.toggleLabel}
        </button>
        <p id="settings-developer-state" role="status">
          {view.developer.label}：{view.developer.stateLabel}
        </p>
        {busyReason !== null ? (
          <p id="settings-developer-busy" class="ui-button-reason">
            {busyReason}
          </p>
        ) : null}
        {view.developer.riskNotice !== null ? (
          <p role="note" class="ui-settings-risk">
            {view.developer.riskNotice}
          </p>
        ) : null}
        {view.developer.enterLabel !== null && view.developer.enterHash !== null ? (
          <a
            id="settings-developer-link"
            class="ui-button ui-button-secondary"
            href={view.developer.enterHash}
            onClick={(event) => {
              event.preventDefault();
              actions.navigate(view.developer.enterHash ?? SETTINGS_DEVELOPER_HASH);
            }}
          >
            {view.developer.enterLabel}
          </a>
        ) : null}
      </Card>

      <Card id="settings-help" title="说明" headingLevel="h2">
        <ul>
          {view.help.map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </Card>

      <Button
        id="settings-back-menu"
        variant="secondary"
        onClick={() => actions.navigate(view.backToMenu.hash)}
      >
        {view.backToMenu.label}
      </Button>
    </div>
  );
}
