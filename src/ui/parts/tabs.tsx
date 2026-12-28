/**
 * Tabs (design §6): role=tablist/tab/tabpanel, aria-selected, associated
 * panels, ArrowLeft/ArrowRight/Home/End navigation that skips disabled tabs.
 * The tab list wraps on narrow screens instead of scrolling horizontally.
 */
import type { ComponentChildren, TargetedKeyboardEvent } from 'preact';

import { cx } from './shared';

export interface TabItem {
  readonly id: string;
  readonly label: string;
  readonly disabled?: boolean;
  readonly disabledReason?: string;
}

export interface TabsProps {
  readonly id: string;
  readonly label: string;
  readonly items: readonly TabItem[];
  readonly activeId: string;
  readonly onChange: (id: string) => void;
  readonly children?: ComponentChildren;
  readonly class?: string;
}

export function nextEnabledTab(items: readonly TabItem[], currentIndex: number, key: string): number {
  const enabledIndexes = items
    .map((item, index) => (item.disabled === true ? -1 : index))
    .filter((index) => index >= 0);
  if (enabledIndexes.length === 0) return currentIndex;
  if (key === 'Home') return enabledIndexes[0]!;
  if (key === 'End') return enabledIndexes[enabledIndexes.length - 1]!;
  if (key !== 'ArrowRight' && key !== 'ArrowLeft') return currentIndex;
  const position = enabledIndexes.indexOf(currentIndex);
  const delta = key === 'ArrowLeft' ? -1 : 1;
  const start = position < 0 ? 0 : position;
  return enabledIndexes[(start + delta + enabledIndexes.length) % enabledIndexes.length]!;
}

function resolveActiveId(items: readonly TabItem[], activeId: string): string {
  if (items.some((item) => item.id === activeId && item.disabled !== true)) return activeId;
  return items.find((item) => item.disabled !== true)?.id ?? '';
}

export function Tabs(props: TabsProps): ComponentChildren {
  const activeId = resolveActiveId(props.items, props.activeId);
  const handleKeyDown = (event: TargetedKeyboardEvent<HTMLDivElement>): void => {
    const currentIndex = props.items.findIndex((item) => item.id === activeId);
    const nextIndex = nextEnabledTab(props.items, currentIndex, event.key);
    if (nextIndex === currentIndex) return;
    const nextItem = props.items[nextIndex];
    if (nextItem === undefined || nextItem.disabled === true) return;
    event.preventDefault();
    props.onChange(nextItem.id);
    if (typeof document !== 'undefined') {
      document.getElementById(`${props.id}-tab-${nextItem.id}`)?.focus();
    }
  };

  return (
    <div class={cx('ui-tabs', props.class)}>
      <div class="ui-tablist" role="tablist" aria-label={props.label} onKeyDown={handleKeyDown}>
        {props.items.map((item) => {
          const selected = item.id === activeId;
          return (
            <button
              key={item.id}
              type="button"
              role="tab"
              id={`${props.id}-tab-${item.id}`}
              class={cx('ui-tab', selected && 'ui-tab-active')}
              aria-selected={selected ? 'true' : 'false'}
              aria-controls={`${props.id}-panel-${item.id}`}
              aria-disabled={item.disabled === true ? 'true' : undefined}
              tabIndex={selected ? 0 : -1}
              disabled={item.disabled === true}
              onClick={() => {
                if (item.disabled !== true) props.onChange(item.id);
              }}
            >
              {item.label}
              {item.disabled === true && item.disabledReason ? (
                <span class="ui-tab-reason"> {item.disabledReason}</span>
              ) : null}
            </button>
          );
        })}
      </div>
      <div
        class="ui-tabpanel"
        role="tabpanel"
        id={`${props.id}-panel-${activeId}`}
        aria-labelledby={`${props.id}-tab-${activeId}`}
        tabIndex={0}
      >
        {props.children}
      </div>
    </div>
  );
}
