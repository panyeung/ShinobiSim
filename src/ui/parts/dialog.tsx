/**
 * Dialog (design §6): native `<dialog>` modal with title/description, initial
 * focus on the first safe action (cancel by default), Tab containment,
 * Esc=cancel and focus restoration to the trigger (or the next logical page
 * element when the trigger is gone). While busy, dismissal is refused.
 */
import type { ComponentChildren, TargetedKeyboardEvent } from 'preact';
import { useEffect, useRef } from 'preact/hooks';

import { cx } from './shared';

export interface DialogProps {
  readonly open: boolean;
  readonly id?: string;
  readonly title: string;
  readonly description?: string;
  readonly children?: ComponentChildren;
  readonly onCancel: () => void;
  readonly onConfirm?: () => void;
  readonly cancelLabel?: string;
  readonly confirmLabel?: string;
  readonly initialFocus?: 'cancel' | 'confirm';
  readonly busy?: boolean;
  readonly trigger?: HTMLElement | null;
  readonly class?: string;
}

export interface DialogIds {
  readonly dialogId: string;
  readonly titleId: string;
  readonly descriptionId: string;
}

export function dialogIds(id: string): DialogIds {
  return { dialogId: id, titleId: `${id}-title`, descriptionId: `${id}-description` };
}

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(', ');

function restoreFocus(trigger: HTMLElement | null): void {
  if (typeof document === 'undefined') return;
  if (trigger !== null && trigger.isConnected) {
    trigger.focus();
    return;
  }
  const fallback = document.querySelector<HTMLElement>('[data-ui-return], main h1[tabindex], h1[tabindex]');
  fallback?.focus();
}

export function Dialog(props: DialogProps): ComponentChildren {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLElement | null>(null);
  const ids = dialogIds(props.id ?? 'ui-dialog');
  const busy = props.busy === true;
  const busyReasonId = `${ids.dialogId}-busy-reason`;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog === null) return;
    if (props.open) {
      if (!dialog.open) {
        if (props.trigger !== undefined) {
          triggerRef.current = props.trigger;
        } else if (typeof document !== 'undefined') {
          triggerRef.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
        }
        if (typeof dialog.showModal === 'function') dialog.showModal();
        else dialog.setAttribute('open', '');
      }
      const preferred = props.initialFocus === 'confirm'
        ? (confirmRef.current ?? cancelRef.current)
        : (cancelRef.current ?? confirmRef.current);
      (preferred ?? dialog).focus();
    } else if (dialog.open) {
      if (typeof dialog.close === 'function') dialog.close();
      else dialog.removeAttribute('open');
      restoreFocus(triggerRef.current);
      triggerRef.current = null;
    }
  }, [props.open, props.initialFocus, props.trigger]);

  useEffect(() => () => {
    restoreFocus(triggerRef.current);
    triggerRef.current = null;
  }, []);

  const requestCancel = (): void => {
    if (busy) return;
    props.onCancel();
  };

  const handleKeyDown = (event: TargetedKeyboardEvent<HTMLDialogElement>): void => {
    if (event.key === 'Escape') {
      event.preventDefault();
      requestCancel();
      return;
    }
    if (event.key !== 'Tab') return;
    const dialog = dialogRef.current;
    if (dialog === null) return;
    const focusable = Array.from(dialog.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR));
    if (focusable.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = focusable[0]!;
    const last = focusable[focusable.length - 1]!;
    const active = typeof document !== 'undefined' ? document.activeElement : null;
    if (event.shiftKey && (active === first || active === dialog)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && active === last) {
      event.preventDefault();
      first.focus();
    }
  };

  return (
    <dialog
      ref={dialogRef}
      id={ids.dialogId}
      class={cx('ui-dialog', props.class)}
      tabIndex={-1}
      aria-modal="true"
      aria-labelledby={ids.titleId}
      aria-describedby={props.description !== undefined ? ids.descriptionId : undefined}
      onCancel={(event) => {
        event.preventDefault();
        requestCancel();
      }}
      onKeyDown={handleKeyDown}
    >
      <div class="ui-dialog-body">
        <h2 id={ids.titleId} class="ui-dialog-title" tabIndex={-1}>
          {props.title}
        </h2>
        {props.description !== undefined ? (
          <p id={ids.descriptionId} class="ui-dialog-description">
            {props.description}
          </p>
        ) : null}
        {props.children}
        {busy ? (
          <p id={busyReasonId} class="ui-dialog-busy-reason">
            操作进行中，暂不能关闭。
          </p>
        ) : null}
        <div class="ui-dialog-actions">
          <button
            ref={cancelRef}
            type="button"
            class="ui-button ui-button-secondary"
            disabled={busy}
            aria-describedby={busy ? busyReasonId : undefined}
            onClick={requestCancel}
          >
            {busy ? '正在…' : (props.cancelLabel ?? '取消')}
          </button>
          {props.onConfirm !== undefined ? (
            <button
              ref={confirmRef}
              type="button"
              class="ui-button ui-button-danger"
              disabled={busy}
              aria-describedby={busy ? busyReasonId : undefined}
              onClick={() => {
                if (!busy) props.onConfirm?.();
              }}
            >
              {busy ? '正在…' : (props.confirmLabel ?? '确认')}
            </button>
          ) : null}
        </div>
      </div>
    </dialog>
  );
}
