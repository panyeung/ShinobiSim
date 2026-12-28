/** Empty state (design §6): explicitly distinct from an error panel. */
import type { ComponentChildren } from 'preact';

import { cx } from './shared';

export interface EmptyProps {
  readonly title: string;
  readonly description: string;
  readonly action?: ComponentChildren;
  readonly class?: string;
}

export function Empty(props: EmptyProps): ComponentChildren {
  return (
    <div class={cx('ui-empty', props.class)} data-state="empty" role="status">
      <h2 class="ui-empty-title">{props.title}</h2>
      <p class="ui-empty-description">{props.description}</p>
      {props.action !== undefined ? <div class="ui-empty-action">{props.action}</div> : null}
    </div>
  );
}
