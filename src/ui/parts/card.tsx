/** Card (design §6): consistent content surface and heading hierarchy. */
import type { ComponentChildren } from 'preact';

import { cx } from './shared';

export interface CardProps {
  readonly title?: string;
  readonly headingLevel?: 'h2' | 'h3';
  readonly subtitle?: string;
  readonly actions?: ComponentChildren;
  readonly children?: ComponentChildren;
  readonly class?: string;
  readonly id?: string;
}

export function Card(props: CardProps): ComponentChildren {
  const headingLevel = props.headingLevel ?? 'h2';
  const headingId = props.title !== undefined && props.id !== undefined ? `${props.id}-title` : undefined;
  return (
    <section class={cx('ui-card', props.class)} id={props.id} aria-labelledby={headingId}>
      {props.title !== undefined || props.subtitle !== undefined || props.actions !== undefined ? (
        <header class="ui-card-header">
          <div class="ui-card-heading">
            {props.title !== undefined ? (
              headingLevel === 'h3' ? (
                <h3 id={headingId} class="ui-card-title">
                  {props.title}
                </h3>
              ) : (
                <h2 id={headingId} class="ui-card-title">
                  {props.title}
                </h2>
              )
            ) : null}
            {props.subtitle !== undefined ? <p class="ui-card-subtitle">{props.subtitle}</p> : null}
          </div>
          {props.actions !== undefined ? <div class="ui-card-actions">{props.actions}</div> : null}
        </header>
      ) : null}
      <div class="ui-card-body">{props.children}</div>
    </section>
  );
}
