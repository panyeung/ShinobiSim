/**
 * Field (design §6): label/hint/error are associated by id; the control keeps
 * the user's raw unsubmitted text (no trimming or silent clamping on input).
 */
import type { ComponentChildren, TargetedInputEvent } from 'preact';

import { cx } from './shared';

export interface FieldProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly onInput: (value: string) => void;
  readonly hint?: string;
  readonly error?: string;
  readonly type?: 'text' | 'number';
  readonly required?: boolean;
  readonly disabled?: boolean;
  readonly placeholder?: string;
  readonly name?: string;
  readonly maxLength?: number;
  readonly inputMode?: 'text' | 'numeric' | 'decimal' | 'search';
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  readonly class?: string;
}

export function Field(props: FieldProps): ComponentChildren {
  const hintId = props.hint ? `${props.id}-hint` : null;
  const errorId = props.error ? `${props.id}-error` : null;
  const describedBy = [hintId, errorId].filter((value): value is string => value !== null).join(' ') || undefined;
  const handleInput = (event: TargetedInputEvent<HTMLInputElement>): void => {
    props.onInput(event.currentTarget.value);
  };
  const shared = {
    id: props.id,
    class: 'ui-field-input',
    name: props.name,
    value: props.value,
    onInput: handleInput,
    required: props.required,
    disabled: props.disabled,
    placeholder: props.placeholder,
    maxLength: props.maxLength,
    inputMode: props.inputMode,
    'aria-required': props.required ? true : undefined,
    'aria-invalid': props.error ? ('true' as const) : undefined,
    'aria-describedby': describedBy,
  };

  return (
    <div class={cx('ui-field', props.class)}>
      <label class="ui-field-label" for={props.id}>
        {props.label}
        {props.required ? <span class="ui-field-required">（必填）</span> : null}
      </label>
      {props.hint ? (
        <p id={hintId ?? undefined} class="ui-field-hint">
          {props.hint}
        </p>
      ) : null}
      {props.type === 'number' ? (
        <input {...shared} type="number" min={props.min} max={props.max} step={props.step} />
      ) : (
        <input {...shared} type="text" />
      )}
      {props.error ? (
        <p id={errorId ?? undefined} class="ui-field-error" role="alert">
          {props.error}
        </p>
      ) : null}
    </div>
  );
}
