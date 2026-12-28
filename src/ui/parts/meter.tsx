/** Meter (design §6): value + unit + range text, never only a colour bar. */
import type { ComponentChildren } from 'preact';

import { cx } from './shared';

export interface MeterProps {
  readonly label: string;
  readonly value: number;
  readonly min?: number;
  readonly max: number;
  readonly unit?: string;
  readonly class?: string;
}

export function Meter(props: MeterProps): ComponentChildren {
  const min = props.min ?? 0;
  const unit = props.unit !== undefined && props.unit.length > 0 ? ` ${props.unit}` : '';
  return (
    <div class={cx('ui-meter', props.class)}>
      <div class="ui-meter-head">
        <span class="ui-meter-label">{props.label}</span>
        <span class="ui-meter-value">
          {props.value}
          {unit}
        </span>
      </div>
      <meter
        class="ui-meter-bar"
        min={min}
        max={props.max}
        value={props.value}
        aria-label={`${props.label}：${props.value}${unit}（范围 ${min}–${props.max}${unit}）`}
      />
      <p class="ui-meter-range">
        范围 {min}–{props.max}
        {unit}
      </p>
    </div>
  );
}
