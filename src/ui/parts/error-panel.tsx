/**
 * ErrorPanel (design §6): three-part error copy plus actions; technical codes
 * and details live inside a collapsed `<details>` element by default.
 */
import type { ComponentChildren } from 'preact';

import { cx } from './shared';

export interface ErrorPanelProps {
  readonly title?: string;
  readonly message: string;
  readonly dataStatus?: string;
  readonly nextStep?: string;
  readonly code?: string;
  readonly detail?: string | null;
  readonly actions?: ComponentChildren;
  readonly class?: string;
}

export function ErrorPanel(props: ErrorPanelProps): ComponentChildren {
  const hasTechnical = props.code !== undefined || (props.detail !== undefined && props.detail !== null);
  return (
    <div class={cx('ui-error-panel', props.class)} role="alert" data-state="error">
      <h2 class="ui-error-title">{props.title ?? '出错了'}</h2>
      <p class="ui-error-message">{props.message}</p>
      {props.dataStatus !== undefined ? <p class="ui-error-data-status">{props.dataStatus}</p> : null}
      {props.nextStep !== undefined ? <p class="ui-error-next-step">{props.nextStep}</p> : null}
      {props.actions !== undefined ? <div class="ui-error-actions">{props.actions}</div> : null}
      {hasTechnical ? (
        <details class="ui-error-tech">
          <summary>技术信息</summary>
          {props.code !== undefined ? <code class="ui-error-code">{props.code}</code> : null}
          {props.detail !== undefined && props.detail !== null ? <pre class="ui-error-detail">{props.detail}</pre> : null}
        </details>
      ) : null}
    </div>
  );
}
