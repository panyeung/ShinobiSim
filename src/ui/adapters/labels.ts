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
export const UI_M9_CAPABILITIES: readonly CapabilityLabel[] = Object.freeze(['standard-legacy'] as const);
export const UI_STAGE1_CAPABILITIES: readonly CapabilityLabel[] = UI_M9_CAPABILITIES;
/** D57: M6 carries both career-combat and civilization labels. */
export const UI_M6_CAPABILITIES: readonly CapabilityLabel[] = Object.freeze([
  'career-combat',
  'civilization',
] as const);
/** D57: M5 worlds stay in the legacy entry; the unified UI never converts or writes them. */
export const UI_LEGACY_ENTRY_HINT = 'M5（旧版）世界请改用旧入口；统一界面不会创建、打开、导入或切换 M5 世界。';

export function uiCapabilityLabel(label: CapabilityLabel): string {
  return UI_CAPABILITY_LABELS[label] ?? label;
}

/** A11: human pause reason when an advance is interrupted by a death. */
export function uiPauseReasonLabel(reason: 'CONTROLLED_CHARACTER_DIED' | 'FOCUSED_CHARACTER_DIED' | null): string {
  if (reason === 'CONTROLLED_CHARACTER_DIED') return '受控主角死亡，推进已暂停';
  if (reason === 'FOCUSED_CHARACTER_DIED') return '焦点人物死亡，推进已暂停';
  return '推进已暂停';
}

/** Unified zh-CN action labels for every intent kind (pages never show raw kinds). */
export const UI_INTENT_LABELS: Readonly<Record<string, string>> = Object.freeze({
  start_free_travel: '自由旅行',
  start_travel: '按合约启程',
  start_training: '开始修行',
  start_teaching: '传授技能',
  create_contract: '发布合约',
  accept_contract: '接受合约',
  cancel_contract: '撤销合约',
  transfer_resources: '转移资源',
  start_combat: '发起交锋',
  avoid_conflict: '回避冲突',
  attempt_escape: '尝试逃脱',
  release_captive: '释放俘虏',
  set_delegation: '授权委托',
  revoke_delegation: '撤销委托',
  found_village: '建立村庄',
  found_institution: '建立机构',
  start_research: '开始研究',
  declare_war: '宣战',
  propose_peace: '议和',
  explore_ruin: '探索遗迹',
  confront_creature: '对抗异兽',
  offer_pact: '缔结契约',
  break_pact: '解除契约',
  transfer_artifact: '移交器物',
  enter_realm: '进入灵域',
  leave_realm: '离开灵域',
  select_start_character: '选择起点人物',
  create_birth: '降生新角色',
  set_focus: '切换焦点',
  set_sandbox_settings: '调整寿命沙盒',
});

export function uiIntentLabel(kind: string): string {
  return Object.hasOwn(UI_INTENT_LABELS, kind) ? (UI_INTENT_LABELS[kind] as string) : '行动';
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
      return UI_LEGACY_ENTRY_HINT;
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
