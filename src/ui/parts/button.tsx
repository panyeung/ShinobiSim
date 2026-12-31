/**
 * Button (design §6): primary/secondary/quiet/danger; `disabledReason` is
 * required whenever `disabled`; busy label is 「正在…」; repeated clicks are
 * suppressed while pending; the reason is always-visible text (never a hover
 * tooltip) referenced by aria-describedby.
 */
import type { ComponentChildren, TargetedMouseEvent } from 'preact';

import { cx } from './shared';

export type ButtonVariant = 'primary' | 'secondary' | 'quiet' | 'danger';

interface ButtonBaseProps {
  readonly children?: ComponentChildren;
  readonly variant?: ButtonVariant;
  readonly type?: 'button' | 'submit' | 'reset';
  readonly busy?: boolean;
  readonly busyLabel?: string;
  readonly onClick?: (event: TargetedMouseEvent<HTMLButtonElement>) => void;
  readonly class?: string;
  readonly id?: string;
  readonly name?: string;
  readonly value?: string;
  readonly form?: string;
  readonly title?: string;
  readonly autofocus?: boolean;
  /** Stable M11 smoke control locator (`data-m11-control`); absent when omitted. */
  readonly control?: string;
  readonly 'aria-label'?: string;
  readonly 'aria-describedby'?: string;
}

export type ButtonProps =
  | (ButtonBaseProps & { readonly disabled?: false; readonly disabledReason?: string })
  | (ButtonBaseProps & { readonly disabled: true; readonly disabledReason: string });

export interface ResolvedButtonState {
  readonly disabled: boolean;
  readonly busy: boolean;
  readonly label: ComponentChildren;
  readonly reason: string | null;
  readonly reasonId: string | null;
  readonly describedBy: string | undefined;
}

let fallbackButtonId = 0;

export function resolveButtonState(props: ButtonProps, baseId?: string): ResolvedButtonState {
  const busy = props.busy === true;
  const disabled = props.disabled === true || busy;
  const base = baseId ?? props.id ?? `ui-button-${++fallbackButtonId}`;
  const label = busy ? (props.busyLabel ?? '正在…') : props.children;
  const reason = disabled ? (props.disabledReason ?? (busy ? '正在处理，请稍候' : '当前不可用')) : null;
  const reasonId = reason === null ? null : `${base}-reason`;
  const describedBy = [props['aria-describedby'], reasonId].filter(
    (value): value is string => typeof value === 'string' && value.length > 0,
  ).join(' ') || undefined;
  return { disabled, busy, label, reason, reasonId, describedBy };
}

const clickLocks = new WeakSet<object>();

function buttonClassName(variant: ButtonVariant, propsClass: string | undefined): string {
  return cx('ui-button', `ui-button-${variant}`, propsClass);
}

export function Button(props: ButtonProps): ComponentChildren {
  const variant = props.variant ?? 'primary';
  const base = props.id ?? `ui-button-${++fallbackButtonId}`;
  const state = resolveButtonState(props, base);

  const handleClick = (event: TargetedMouseEvent<HTMLButtonElement>): void => {
    if (state.disabled) return;
    if (props.onClick === undefined) return;
    const target: unknown = event.currentTarget;
    if (typeof target === 'object' && target !== null) {
      if (clickLocks.has(target)) return;
      clickLocks.add(target);
      setTimeout(() => {
        clickLocks.delete(target);
      }, 0);
    }
    props.onClick(event);
  };

  return (
    <span class="ui-button-field">
      <button
        id={base}
        type={props.type ?? 'button'}
        class={buttonClassName(variant, props.class)}
        data-m11-control={props.control}
        disabled={state.disabled}
        aria-busy={state.busy ? true : undefined}
        aria-describedby={state.describedBy}
        aria-label={props['aria-label']}
        title={props.title}
        name={props.name}
        value={props.value}
        form={props.form}
        autofocus={props.autofocus}
        onClick={props.onClick === undefined ? undefined : handleClick}
      >
        {state.label}
      </button>
      {state.reason !== null ? (
        <span id={state.reasonId ?? undefined} class="ui-button-reason">
          {state.reason}
        </span>
      ) : null}
    </span>
  );
}
