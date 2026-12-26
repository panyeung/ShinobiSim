/**
 * Progress (design §6): completed/total and committed-month text plus whether
 * cancellation is supported. No fabricated numeric percentage; an unknown
 * range renders an indeterminate progress element.
 */
import type { ComponentChildren } from 'preact';

import { Button } from './button';
import { cx } from './shared';

export interface ProgressProps {
  readonly label?: string;
  readonly completed: number;
  readonly total: number;
  readonly committedMonths?: number;
  readonly cancelSupported?: boolean;
  readonly onCancel?: () => void;
  readonly busy?: boolean;
  readonly class?: string;
}

export function Progress(props: ProgressProps): ComponentChildren {
  const hasRange = Number.isFinite(props.total) && props.total > 0;
  const cancelSupported = props.cancelSupported === true;
  const label = props.label ?? '推进进度';
  return (
    <div class={cx('ui-progress', props.class)} role="group" aria-label={label}>
      {hasRange ? (
        <progress class="ui-progress-bar" max={props.total} value={props.completed} aria-label={`${label}：${props.completed}/${props.total}`} />
      ) : (
        <progress class="ui-progress-bar" aria-label={`${label}：进行中`} />
      )}
      <p class="ui-progress-text">
        {hasRange ? `已完成 ${props.completed}/${props.total}` : '进度进行中（范围未知，不显示百分比）'}
      </p>
      {props.committedMonths !== undefined ? (
        <p class="ui-progress-committed">已提交 {props.committedMonths} 个月</p>
      ) : null}
      <p class="ui-progress-cancel">{cancelSupported ? '支持取消' : '不支持取消'}</p>
      {cancelSupported && props.onCancel !== undefined ? (
        <Button variant="secondary" busy={props.busy === true} onClick={props.onCancel}>
          取消推进
        </Button>
      ) : null}
    </div>
  );
}
