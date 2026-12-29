/**
 * Unified intent confirmation component (design §5.2, §5.6).
 *
 * Consumes only a typed intent and DTO data (never native engine state, never
 * a second copy of the rules). Opening runs the engine preflight first; the
 * dialog shows cost, list-level reason, fixed caution and same-source odds,
 * then executes only while the preflight revision still matches the current
 * session revision (a stale revision forces a re-preflight). The pure
 * controller/view are node-testable; `IntentDialog` wires them to preact state.
 */
import type { ComponentChildren } from 'preact';
import { useEffect, useRef, useState } from 'preact/hooks';

import type { DomainActionDto } from '../domains';
import type {
  IntentOutcome,
  PreflightOdds,
  PreflightResult,
} from '../model';
import type { PortResult } from '../adapters/port';
import { uiIntentLabel } from '../adapters/labels';
import type { UiIntent } from '../intents';
import { Button } from './button';
import { Dialog } from './dialog';
import './intent-dialog.css';

export interface IntentDialogFailure {
  readonly code: string;
  readonly message: string;
  readonly nextStep: string;
}

export type IntentDialogPhase =
  | 'loading'
  | 'ready'
  | 'blocked'
  | 'submitting'
  | 'submitted'
  | 'failed';

export interface IntentDialogModel {
  readonly id: string;
  readonly title: string;
  readonly intent: UiIntent;
  readonly action: DomainActionDto | null;
  readonly costText: string | null;
  readonly phase: IntentDialogPhase;
  readonly preflight: PreflightResult | null;
  readonly oddsText: string | null;
  readonly reasonText: string | null;
  readonly cautionText: string | null;
  readonly failure: IntentDialogFailure | null;
  readonly canConfirm: boolean;
  readonly canRetry: boolean;
  readonly onClose: () => void;
  readonly onConfirm: () => void;
  readonly onRetry: () => void;
}

export type ConfirmGuard =
  | { readonly ok: true }
  | { readonly ok: false; readonly code: string; readonly reason: string };

export interface IntentDialogDeps {
  readonly id: string;
  readonly intent: UiIntent;
  readonly title?: string;
  readonly action: DomainActionDto | null;
  readonly costText: string | null;
  readonly preflight: (intent: UiIntent) => Promise<PortResult<PreflightResult>>;
  readonly execute: (intent: UiIntent) => Promise<PortResult<IntentOutcome>>;
  readonly onClose: () => void;
  readonly onExecuted?: (outcome: IntentOutcome) => void;
}

export interface IntentDialogController {
  model(): IntentDialogModel;
  open(): Promise<IntentDialogModel>;
  retry(): Promise<IntentDialogModel>;
  confirm(currentRevision: number): Promise<PortResult<IntentOutcome> | null>;
}

function formatPercentBP(bp: number): string {
  const clamped = Math.max(0, Math.min(10_000, bp));
  const percent = clamped / 100;
  const text = Number.isInteger(percent) ? String(percent) : percent.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
  return `${text}%`;
}

/** Human-readable same-source odds text (never a win rate for multi-step combat). */
export function formatPreflightOdds(odds: PreflightOdds): string {
  switch (odds.kind) {
    case 'none':
      return '确定（不显示概率）';
    case 'chance':
      return `成功率 ${formatPercentBP(odds.chanceBP)}`;
    case 'outcomes':
      return odds.outcomes.map((entry) => `${entry.label} ${formatPercentBP(entry.chanceBP)}`).join('；');
    case 'multi-step':
      return '多步模拟，不提供胜率';
    default:
      return '确定（不显示概率）';
  }
}

/**
 * Revision-checked confirmation guard: the dialog may execute only when the
 * intent is allowed by DTO/preflight AND the preflight revision equals the
 * current session revision (otherwise a re-preflight is required).
 */
export function confirmGuard(
  preflight: PreflightResult | null,
  currentRevision: number,
  action: DomainActionDto | null,
): ConfirmGuard {
  if (action !== null && (!action.enabled || action.reason !== null)) {
    return {
      ok: false,
      code: 'ACTION_DISABLED',
      reason: action.reason ?? '该行动当前不可用。',
    };
  }
  if (preflight === null) {
    return { ok: false, code: 'NO_PREFLIGHT', reason: '尚未完成引擎预检，不能执行。' };
  }
  if (!preflight.allowed) {
    return {
      ok: false,
      code: 'PREFLIGHT_REJECTED',
      reason: preflight.reason ?? '引擎预检拒绝了该行动。',
    };
  }
  if (preflight.revision !== currentRevision) {
    return {
      ok: false,
      code: 'STALE_REVISION',
      reason: '世界已更新（修订版不一致），请重新预检后再确认。',
    };
  }
  return { ok: true };
}

function reasonTextOf(
  action: DomainActionDto | null,
  preflight: PreflightResult | null,
  phase: IntentDialogPhase,
): string | null {
  if (action !== null && (!action.enabled || action.reason !== null)) {
    return action.reason ?? '该行动当前不可用。';
  }
  if (preflight !== null) {
    if (!preflight.allowed) return preflight.reason ?? '引擎预检拒绝了该行动。';
    return '引擎预检通过。';
  }
  return phase === 'loading' ? '正在请求引擎预检…' : null;
}

export function createIntentDialogController(deps: IntentDialogDeps): IntentDialogController {
  let phase: IntentDialogPhase = 'loading';
  let preflight: PreflightResult | null = null;
  let failure: IntentDialogFailure | null = null;
  let outcome: IntentOutcome | null = null;
  let canRetry = false;

  const title = deps.title ?? uiIntentLabel(deps.intent.kind);

  function currentModel(): IntentDialogModel {
    const oddsText = preflight === null ? null : formatPreflightOdds(preflight.odds);
    const reasonText = reasonTextOf(deps.action, preflight, phase);
    const guard = confirmGuard(preflight, preflight === null ? -1 : preflight.revision, deps.action);
    const canConfirm = (phase === 'ready' || phase === 'blocked') && guard.ok;
    return {
      id: deps.id,
      title,
      intent: deps.intent,
      action: deps.action,
      costText: deps.costText,
      phase,
      preflight,
      oddsText,
      reasonText,
      cautionText: preflight?.caution ?? null,
      failure,
      canConfirm,
      canRetry: canRetry && phase === 'failed',
      onClose: deps.onClose,
      onConfirm: () => undefined,
      onRetry: () => undefined,
    };
  }

  async function runPreflight(): Promise<IntentDialogModel> {
    phase = 'loading';
    failure = null;
    outcome = null;
    canRetry = false;
    let result: PortResult<PreflightResult>;
    try {
      result = await deps.preflight(deps.intent);
    } catch (error) {
      phase = 'failed';
      failure = {
        code: 'UI_UNEXPECTED',
        message: `预检异常：${error instanceof Error ? error.message : String(error)}`,
        nextStep: '未执行任何行动；可重试预检。',
      };
      canRetry = true;
      return currentModel();
    }
    if (!result.ok) {
      phase = 'failed';
      failure = {
        code: result.code,
        message: result.message,
        nextStep: result.nextStep,
      };
      canRetry = true;
      return currentModel();
    }
    preflight = result.value;
    phase = result.value.allowed ? 'ready' : 'blocked';
    if (!result.value.allowed) canRetry = true;
    return currentModel();
  }

  return {
    model: currentModel,
    open: runPreflight,
    retry: runPreflight,
    async confirm(currentRevision: number): Promise<PortResult<IntentOutcome> | null> {
      if (phase === 'submitting' || phase === 'submitted' || phase === 'loading') return null;
      const guard = confirmGuard(preflight, currentRevision, deps.action);
      if (!guard.ok) {
        phase = 'failed';
        failure = {
          code: guard.code,
          message: guard.reason,
          nextStep: '请重新预检后再确认，未执行任何行动。',
        };
        canRetry = true;
        return null;
      }
      phase = 'submitting';
      failure = null;
      let result: PortResult<IntentOutcome>;
      try {
        result = await deps.execute(deps.intent);
      } catch (error) {
        phase = 'failed';
        failure = {
          code: 'UI_UNEXPECTED',
          message: `执行异常：${error instanceof Error ? error.message : String(error)}`,
          nextStep: '请重新读取当前世界状态后再操作。',
        };
        canRetry = true;
        return null;
      }
      if (!result.ok) {
        phase = 'failed';
        failure = { code: result.code, message: result.message, nextStep: result.nextStep };
        canRetry = true;
        return result;
      }
      outcome = result.value;
      phase = 'submitted';
      canRetry = false;
      deps.onExecuted?.(outcome);
      return result;
    },
  };
}

/** Pure render of the confirmation dialog from a model (no hooks, node-testable). */
export function intentDialogView(model: IntentDialogModel): ComponentChildren {
  const busy = model.phase === 'submitting' || model.phase === 'loading';
  const disabled = !model.canConfirm || busy;
  const disabledReason = busy
    ? '正在处理，请稍候'
    : (model.reasonText ?? '尚未完成预检，不能执行。');
  return (
    <Dialog
      open
      id={model.id}
      title={model.title}
      description={model.costText ?? '确认执行此行动。'}
      onCancel={model.onClose}
      busy={busy}
      class="ui-intent-dialog"
    >
      <dl class="ui-intent-summary">
        <dt>行动</dt>
        <dd>{model.title}</dd>
        <dt>成本</dt>
        <dd>{model.costText ?? '无额外成本'}</dd>
        <dt>理由</dt>
        <dd>{model.reasonText ?? '完成预检后显示'}</dd>
        <dt>概率</dt>
        <dd>{model.oddsText ?? '完成预检后显示'}</dd>
      </dl>
      {model.phase === 'loading' ? (
        <p class="ui-intent-status" role="status" aria-live="polite">正在预检…</p>
      ) : null}
      {model.cautionText !== null ? (
        <p class="ui-intent-caution" role="note">提醒：{model.cautionText}</p>
      ) : null}
      {model.failure !== null ? (
        <p class="ui-intent-failure" role="alert">
          {model.failure.message} {model.failure.nextStep}
        </p>
      ) : null}
      {model.phase === 'submitted' ? (
        <p class="ui-intent-status" role="status" aria-live="polite">已完成执行。</p>
      ) : null}
      <div class="ui-intent-actions">
        {disabled ? (
          <Button
            id={`${model.id}-confirm`}
            variant="primary"
            busy={busy}
            disabled
            disabledReason={disabledReason}
            onClick={model.onConfirm}
          >
            确认执行
          </Button>
        ) : (
          <Button
            id={`${model.id}-confirm`}
            variant="primary"
            onClick={model.onConfirm}
          >
            确认执行
          </Button>
        )}
        {model.canRetry ? (
          <Button id={`${model.id}-retry`} variant="secondary" onClick={model.onRetry}>
            重新预检
          </Button>
        ) : null}
      </div>
    </Dialog>
  );
}

export interface IntentDialogProps extends IntentDialogDeps {
  /** Current session revision; confirmation is refused if it differs from preflight.revision. */
  readonly currentRevision: number;
}

/** Stateful preact wrapper: runs preflight on open and executes with revision check. */
export function IntentDialog(props: IntentDialogProps): ComponentChildren {
  const controllerRef = useRef<IntentDialogController | null>(null);
  const [model, setModel] = useState<IntentDialogModel | null>(null);

  useEffect(() => {
    const controller = createIntentDialogController(props);
    controllerRef.current = controller;
    setModel(controller.model());
    let alive = true;
    void controller.open().then((next) => {
      if (alive) setModel(next);
    });
    return () => {
      alive = false;
    };
  }, [props.id, props.currentRevision]);

  if (model === null) {
    return (
      <Dialog
        open
        id={props.id}
        title={props.title ?? uiIntentLabel(props.intent.kind)}
        onCancel={props.onClose}
        busy
      >
        <p role="status">正在预检…</p>
      </Dialog>
    );
  }

  const view: IntentDialogModel = {
    ...model,
    onClose: props.onClose,
    onConfirm: () => {
      const controller = controllerRef.current;
      if (controller === null) return;
      setModel({ ...controller.model(), phase: 'submitting' });
      void controller.confirm(props.currentRevision).then(() => {
        const current = controllerRef.current;
        if (current !== null) setModel(current.model());
      });
    },
    onRetry: () => {
      const controller = controllerRef.current;
      if (controller === null) return;
      setModel({ ...controller.model(), phase: 'loading', failure: null });
      void controller.retry().then((next) => setModel(next));
    },
  };
  return intentDialogView(view);
}
