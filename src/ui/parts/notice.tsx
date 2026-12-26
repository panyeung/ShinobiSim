/**
 * Notice (design §6): success is a polite status; errors are assertive alerts
 * and stay persistent until handled (this component never auto-dismisses).
 */
import type { ComponentChildren } from 'preact';

import { cx } from './shared';

export interface NoticeProps {
  readonly kind: 'success' | 'error';
  readonly message: string;
  readonly persistent?: boolean;
  readonly code?: string;
  readonly onDismiss?: () => void;
  readonly dismissLabel?: string;
  readonly class?: string;
}

export function Notice(props: NoticeProps): ComponentChildren {
  const isError = props.kind === 'error';
  const persistent = props.persistent ?? isError;
  return (
    <div
      class={cx('ui-notice', `ui-notice-${props.kind}`, props.class)}
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
      aria-atomic="true"
      data-persistent={persistent ? 'true' : undefined}
    >
      <p class="ui-notice-message">{props.message}</p>
      {props.code ? (
        <details class="ui-notice-tech">
          <summary>技术信息</summary>
          <code>{props.code}</code>
        </details>
      ) : null}
      {props.onDismiss ? (
        <button type="button" class="ui-notice-dismiss" onClick={props.onDismiss}>
          {props.dismissLabel ?? '关闭提示'}
        </button>
      ) : null}
    </div>
  );
}
