/**
 * M10 新游戏页 (design §5.1, §5.2; card M10-C4).
 *
 * Stage 1 creates a standard M9 world at month 0. The gameplay tag only shows
 * 「标准与传承」; the M9 implementation note stays inside a collapsed
 * `<details>`. Inputs keep the user's raw text (no silent clamping) and are
 * retained on failure (G2).
 */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

import type { DataStatus } from '../adapters/port';
import type { PageProps, UiSnapshot } from '../model';
import { Button } from '../parts/button';
import { Card } from '../parts/card';
import { ErrorPanel } from '../parts/error-panel';
import { Field } from '../parts/field';

export const NEW_NAME_MAX_LENGTH = 40;
export const NEW_SEED_MAX_LENGTH = 128;
export const NEW_CAPABILITY_LABEL = '标准与传承';
export const NEW_SCENARIO_LABEL = '标准场景';
export const NEW_START_MONTH_LABEL = '第 0 月（阶段 1 固定起点）';

export interface CreateDraft {
  readonly name: string;
  readonly seed: string;
}

export interface NewFieldView {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly hint: string;
  readonly error: string | null;
  readonly valid: boolean;
}

export interface NewErrorView {
  readonly title: string;
  readonly message: string;
  readonly dataStatus: string;
  readonly nextStep: string;
  readonly code: string;
  readonly retryLabel: string;
}

export interface NewView {
  readonly name: NewFieldView;
  readonly seed: NewFieldView;
  readonly capabilityLabel: string;
  readonly scenarioLabel: string;
  readonly startMonthLabel: string;
  readonly stageTwoNote: string;
  readonly technicalNote: string;
  readonly createLabel: string;
  readonly canCreate: boolean;
  readonly createDisabledReason: string | null;
  readonly pending: boolean;
  readonly pendingText: string | null;
  readonly error: NewErrorView | null;
  readonly focusOrder: readonly string[];
  readonly layout: 'stacked';
  readonly backLabel: string;
  readonly backHash: string;
  readonly backAction: string;
}

/** Mirrors `actions.createWorld` validation: name 1..40 (trimmed), seed 1..128 (raw). */
export function validateWorldName(name: string): string | null {
  const trimmed = name.trim();
  if (trimmed.length < 1) return '请填写世界名称（1..40 个字符）。';
  if (trimmed.length > NEW_NAME_MAX_LENGTH) {
    return `世界名称过长：最多 ${NEW_NAME_MAX_LENGTH} 个字符，当前 ${trimmed.length} 个。`;
  }
  return null;
}

export function validateWorldSeed(seed: string): string | null {
  if (seed.length < 1) return '请填写世界种子（1..128 个字符）。';
  if (seed.length > NEW_SEED_MAX_LENGTH) {
    return `世界种子过长：最多 ${NEW_SEED_MAX_LENGTH} 个字符，当前 ${seed.length} 个。`;
  }
  return null;
}

function dataStatusText(status: DataStatus): string {
  if (status === 'saved') return '已提交的数据已持久保存；未完成的步骤没有写入。';
  if (status === 'unchanged') return '数据未改变：没有创建世界，现有世界与存档保持不变。';
  return '数据状态无法确认：可能已写入，也可能未写入；请先检查存档列表或重新打开存档核验。';
}

export function newView(snapshot: UiSnapshot, draft: CreateDraft): NewView {
  const operation = snapshot.operation;
  const pending = operation.status === 'running';
  const nameError = validateWorldName(draft.name);
  const seedError = validateWorldSeed(draft.seed);
  const nameValid = nameError === null;
  const seedValid = seedError === null;
  const canCreate = nameValid && seedValid && !pending;

  let createDisabledReason: string | null = null;
  if (pending) createDisabledReason = `正在${operation.label}，请稍候。`;
  else if (!nameValid) createDisabledReason = nameError;
  else if (!seedValid) createDisabledReason = seedError;

  const error: NewErrorView | null = operation.status === 'failed'
    ? {
        title: '创建世界失败',
        message: operation.message,
        dataStatus: dataStatusText(operation.dataStatus),
        nextStep: operation.nextStep,
        code: operation.code,
        retryLabel: '重试创建',
      }
    : null;

  return {
    name: {
      id: 'new-name',
      label: '世界名称',
      value: draft.name,
      hint: `1..${NEW_NAME_MAX_LENGTH} 个字符，显示在存档列表中。`,
      error: nameError,
      valid: nameValid,
    },
    seed: {
      id: 'new-seed',
      label: '世界种子',
      value: draft.seed,
      hint: `1..${NEW_SEED_MAX_LENGTH} 个字符；相同种子生成相同的世界。`,
      error: seedError,
      valid: seedValid,
    },
    capabilityLabel: NEW_CAPABILITY_LABEL,
    scenarioLabel: NEW_SCENARIO_LABEL,
    startMonthLabel: NEW_START_MONTH_LABEL,
    stageTwoNote: '「职业与交锋」「文明与治理」以及历史起点、模组将在阶段 2 接入。',
    technicalNote: `技术细节：阶段 1 通过 M9 引擎创建标准场景（${NEW_CAPABILITY_LABEL}），起点为第 0 月。`,
    createLabel: '创建世界',
    canCreate,
    createDisabledReason,
    pending,
    pendingText: pending ? `正在${operation.label}，请稍候…` : null,
    error,
    focusOrder: ['new-name', 'new-seed', 'new-create'],
    layout: 'stacked',
    backLabel: '返回开始页',
    backHash: '#/menu',
    backAction: 'navigate',
  };
}

/** 新游戏页: name + seed + create; stage 1 fixes month 0 / standard scenario. */
export default function NewPage(props: PageProps): ComponentChildren {
  const { snapshot, actions } = props;
  const [draft, setDraft] = useState<CreateDraft>({ name: '', seed: '' });
  const view = newView(snapshot, draft);

  const onCreate = (): void => {
    if (!view.canCreate) return;
    void actions.createWorld({ name: draft.name, seed: draft.seed });
  };

  const goBack = (): void => {
    actions.navigate(view.backHash);
  };

  return (
    <div class="ui-new-page">
      <Card id="new-form" title="新游戏" headingLevel="h2" subtitle="阶段 1 只开放「标准与传承」玩法">
        {view.pendingText !== null ? (
          <p class="ui-new-pending" role="status" aria-live="polite">
            {view.pendingText}
          </p>
        ) : null}
        {view.error !== null ? (
          <ErrorPanel
            title={view.error.title}
            message={view.error.message}
            dataStatus={view.error.dataStatus}
            nextStep={view.error.nextStep}
            code={view.error.code}
            actions={
              <Button variant="primary" busy={view.pending} onClick={onCreate}>
                {view.error.retryLabel}
              </Button>
            }
          />
        ) : null}

        <Field
          id={view.name.id}
          label={view.name.label}
          value={draft.name}
          hint={view.name.hint}
          error={view.name.error ?? undefined}
          required
          onInput={(value) => setDraft((current) => ({ ...current, name: value }))}
        />
        <Field
          id={view.seed.id}
          label={view.seed.label}
          value={draft.seed}
          hint={view.seed.hint}
          error={view.seed.error ?? undefined}
          required
          onInput={(value) => setDraft((current) => ({ ...current, seed: value }))}
        />

        <div class="ui-new-fixed">
          <p>玩法：{view.capabilityLabel}</p>
          <p>场景：{view.scenarioLabel}</p>
          <p>起点：{view.startMonthLabel}</p>
          <p>{view.stageTwoNote}</p>
        </div>

        {view.createDisabledReason === null ? (
          <Button id="new-create" variant="primary" busy={view.pending} onClick={onCreate}>
            {view.createLabel}
          </Button>
        ) : (
          <Button
            id="new-create"
            variant="primary"
            disabled
            disabledReason={view.createDisabledReason}
            onClick={onCreate}
          >
            {view.createLabel}
          </Button>
        )}

        <details class="ui-new-tech">
          <summary>技术信息</summary>
          <p>{view.technicalNote}</p>
        </details>
      </Card>

      <a
        class="ui-button ui-button-secondary"
        href={view.backHash}
        onClick={(event) => {
          event.preventDefault();
          goBack();
        }}
      >
        {view.backLabel}
      </a>
    </div>
  );
}
