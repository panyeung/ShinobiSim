/**
 * M10 Chinese labels, capability labels and error copy (design §4.1, §6, D52).
 *
 * Stage 1 exposes only the `standard-legacy` capability («标准与传承»).
 */
import type { CapabilityLabel } from '../model';
import type { DataStatus } from './port';

export type UiCapabilityLabel = CapabilityLabel;

export const UI_CAPABILITY_LABELS: Readonly<Record<CapabilityLabel, string>> = Object.freeze({
  'standard-legacy': '标准与传承',
  'career-combat': '职业与交锋',
  'civilization': '文明与治理',
});

/** D52: stage 1 only exposes standard-legacy. */
export const UI_STAGE1_CAPABILITIES: readonly CapabilityLabel[] = Object.freeze(['standard-legacy'] as const);

export function uiCapabilityLabel(label: CapabilityLabel): string {
  return UI_CAPABILITY_LABELS[label] ?? label;
}

export function uiDataStatusPhrase(status: DataStatus): string {
  if (status === 'saved') return '已提交的数据已持久保存';
  if (status === 'unchanged') return '未写入、未改变任何数据';
  return '数据状态无法确认';
}

export function uiFailureNextStep(status: DataStatus, code?: string): string {
  if (status === 'saved') {
    return '世界已持久保存；可继续操作、导出存档，或稍后重试列表登记。';
  }
  if (status === 'unchanged') {
    if (code === 'UNSUPPORTED_ENGINE') {
      return `阶段 1 仅开放能力「${uiCapabilityLabel('standard-legacy')}」；不会静默切换引擎。`;
    }
    return code === 'LOCKED' || code === 'LOCK_UNAVAILABLE'
      ? '请关闭占用该世界的其它标签页，或换用支持单写者锁的浏览器后重试。'
      : '未发生持久变更；修正后重试即可。';
  }
  return '请重新打开该存档核验当前状态；在确认前不要继续写入。';
}

export interface UiFailureThreePartInput {
  readonly what: string;
  readonly dataStatus: DataStatus;
  readonly code?: string;
  readonly nextStep?: string;
}

export interface UiFailureThreePart {
  readonly code: string;
  readonly dataStatus: DataStatus;
  readonly message: string;
  readonly nextStep: string;
}

/**
 * Three-part error copy: what happened / changed-unchanged-unknown / next step.
 * Technical codes stay folded in `code` and are never spliced into the prose.
 */
export function uiFailureThreePart(input: UiFailureThreePartInput): UiFailureThreePart {
  const what = input.what.trim().length > 0 ? input.what.trim() : '操作失败';
  const message = `${what}；${uiDataStatusPhrase(input.dataStatus)}。`;
  return {
    code: input.code ?? 'UI_ERROR',
    dataStatus: input.dataStatus,
    message,
    nextStep: input.nextStep ?? uiFailureNextStep(input.dataStatus, input.code),
  };
}

export const UI_CATALOG_WRITE_FAILED_MESSAGE = '世界已保存，列表登记失败。';
export const UI_CATALOG_WRITE_FAILED_NEXT = '可立即导出存档，或稍后重试列表登记；已保存的世界不会被删除。';
export const UI_PREFS_WRITE_FAILED_MESSAGE = '偏好保存失败，本次有效；重启后将恢复上次保存的设置。';
