/**
 * M10 开发者页 (design §5.1, §5.2, D52/D55; card M10-C4).
 *
 * Default-off: the route is guarded by `routes.ts` (`developerOnly`) and the
 * page re-checks `snapshot.developer === true` itself — without it the page
 * renders the denial copy plus a link to settings and no sensitive content.
 * Stage 1's only legacy entry lives here behind an explicit `parts/Dialog`
 * confirmation (`actions.openLegacy` ends the unified session and releases the
 * lock first). No legacy view is embedded and no legacy LOG is linked from
 * ordinary pages.
 */
import type { ComponentChildren } from 'preact';
import { useState } from 'preact/hooks';

import type { PageProps, UiSnapshot } from '../model';
import { Button } from '../parts/button';
import { Card } from '../parts/card';
import { Dialog } from '../parts/dialog';
import { ErrorPanel } from '../parts/error-panel';
import { routeHash } from '../routes';

export const DEVELOPER_SETTINGS_HASH = '#/game/settings';
export const DEVELOPER_CAPABILITY_LABELS: Readonly<Record<string, string>> = Object.freeze({
  'standard-legacy': '标准与传承',
  'career-combat': '职业与交锋',
  civilization: '文明与治理',
});

export interface DeveloperLocalState {
  /** Dialog visibility is component-local; the view-model only describes the confirm contract. */
  readonly confirmOpen?: boolean;
}

export interface DeveloperDenialView {
  readonly title: string;
  readonly what: string;
  readonly dataStatus: string;
  readonly nextStep: string;
  readonly code: string;
  readonly settingsLabel: string;
  readonly settingsHash: string;
}

export interface DeveloperTechnicalLine {
  readonly label: string;
  readonly value: string;
  /** Long unbroken strings wrap instead of overflowing or being truncated. */
  readonly wrap: 'anywhere';
  readonly className: string;
}

export interface DeveloperLegacyEntryView {
  readonly label: string;
  readonly confirmRequired: true;
  readonly confirmTitle: string;
  readonly confirmDescription: string;
  readonly confirmLabel: string;
  readonly cancelLabel: string;
  readonly riskNotice: string;
  readonly saveHint: string;
  readonly disabledReason: string | null;
}

export interface DeveloperView {
  readonly allowed: boolean;
  readonly denial: DeveloperDenialView | null;
  readonly omniscient: { readonly badge: string; readonly description: string } | null;
  readonly session: {
    readonly heading: string;
    readonly summary: string;
    readonly lockLabel: string;
    readonly capabilityLabels: readonly string[];
  } | null;
  readonly technical: {
    readonly summary: string;
    readonly wrapPolicy: 'anywhere';
    readonly lines: readonly DeveloperTechnicalLine[];
  } | null;
  readonly legacyEntry: DeveloperLegacyEntryView | null;
  /** Negative guarantees (S1-10): no embedded legacy view, no legacy LOG on ordinary pages. */
  readonly isolation: {
    readonly embedsLegacyView: false;
    readonly linksLegacyLogFromOrdinaryPages: false;
  };
  readonly focusOrder: readonly string[];
  readonly layout: 'stacked';
}

function lockLabel(snapshot: UiSnapshot): string {
  if (snapshot.session.kind === 'none') return '无会话';
  if (snapshot.session.lock === 'owned') return '可写';
  if (snapshot.session.lock === 'read-only') return '只读（另一个标签页正在写入）';
  return '不支持单写者锁';
}

function capabilityLabel(value: string): string {
  return DEVELOPER_CAPABILITY_LABELS[value] ?? '未注册能力';
}

export function developerView(snapshot: UiSnapshot): DeveloperView {
  const allowed = snapshot.developer === true;
  const base = {
    isolation: {
      embedsLegacyView: false as const,
      linksLegacyLogFromOrdinaryPages: false as const,
    },
    focusOrder: ['developer-session', 'developer-technical', 'developer-legacy', 'developer-settings-link'],
    layout: 'stacked' as const,
  };

  if (!allowed) {
    return {
      ...base,
      allowed: false,
      denial: {
        title: '开发者模式未开启',
        what: '开发者页面默认不加载；当前没有开启开发者模式，因此拒绝显示全知信息、内部技术标识与旧版入口。',
        dataStatus: '未改动任何存档或世界数据。',
        nextStep: '请先在设置页开启开发者模式，再访问开发者页面。',
        code: 'DEVELOPER_OFF',
        settingsLabel: '前往设置',
        settingsHash: DEVELOPER_SETTINGS_HASH,
      },
      omniscient: null,
      session: null,
      technical: null,
      legacyEntry: null,
    };
  }

  const session = snapshot.session;
  const operation = snapshot.operation;
  const scopeValue = session.kind === 'none'
    ? '（尚未打开世界）'
    : `${session.scope.engine}/${session.scope.worldId}/${session.scope.branchId}`;

  let legacyDisabledReason: string | null = null;
  if (operation.status === 'running') {
    legacyDisabledReason = `正在${operation.label}，完成后再打开旧版入口。`;
  } else if (operation.status === 'failed' && operation.dataStatus === 'unknown') {
    legacyDisabledReason = '上次操作的数据状态无法确认，暂不能结束会话打开旧版入口。';
  }

  return {
    ...base,
    allowed: true,
    denial: null,
    omniscient: {
      badge: '全知标记',
      description: '开发者模式显示全知信息与内部技术标识；这些内容不代表普通玩家视角，也不会写入世界状态。',
    },
    session: {
      heading: '当前会话',
      summary: session.kind === 'none'
        ? '尚未打开世界'
        : `第 ${session.dashboard.month} 月 · 修订 ${session.revision}`,
      lockLabel: lockLabel(snapshot),
      capabilityLabels: session.kind === 'none'
        ? []
        : session.capabilities.map(capabilityLabel),
    },
    technical: {
      summary: '技术信息',
      wrapPolicy: 'anywhere',
      lines: [
        { label: '当前地址', value: routeHash(snapshot.route), wrap: 'anywhere', className: 'ui-error-code' },
        { label: '世界作用域', value: scopeValue, wrap: 'anywhere', className: 'ui-error-code' },
        {
          label: '当前修订',
          value: session.kind === 'none' ? '无' : `${session.revision}`,
          wrap: 'anywhere',
          className: 'ui-error-code',
        },
        {
          label: '会话能力',
          value: session.kind === 'none' ? '无' : session.capabilities.join(', '),
          wrap: 'anywhere',
          className: 'ui-error-code',
        },
        {
          label: '锁状态',
          value: lockLabel(snapshot),
          wrap: 'anywhere',
          className: 'ui-error-code',
        },
        {
          label: '开发者开关',
          value: '开启',
          wrap: 'anywhere',
          className: 'ui-error-code',
        },
      ],
    },
    legacyEntry: {
      label: '打开旧版入口（legacy）',
      confirmRequired: true,
      confirmTitle: '打开旧版入口？',
      confirmDescription: '将先结束当前统一会话并释放锁，然后跳转到旧版独立入口。旧版入口使用独立存档，不与当前统一会话共享；取消则留在本页，当前会话不受影响。',
      confirmLabel: '结束会话并打开旧版',
      cancelLabel: '取消',
      riskNotice: '旧版入口是阶段 1 唯一的 legacy 入口；进入后不会回到当前统一会话，也不会自动转换当前存档。',
      saveHint: '若当前世界有未保存的进度，请先在存档页保存或导出，再进入旧版入口。',
      disabledReason: legacyDisabledReason,
    },
  };
}

/** 开发者页: guard denial, omniscient badge, technical details and the only legacy entry. */
export default function DeveloperPage(props: PageProps): ComponentChildren {
  const { snapshot, actions } = props;
  const view = developerView(snapshot);
  const [confirmOpen, setConfirmOpen] = useState(false);

  if (!view.allowed || view.denial !== null) {
    const denial = view.denial;
    return (
      <div class="ui-developer-page">
        <ErrorPanel
          title={denial?.title ?? '开发者模式未开启'}
          message={denial?.what ?? '开发者模式未开启，已拒绝显示开发者内容。'}
          dataStatus={denial?.dataStatus ?? '未改动任何存档或世界数据。'}
          nextStep={denial?.nextStep ?? '请先在设置页开启开发者模式，再访问开发者页面。'}
          code={denial?.code ?? 'DEVELOPER_OFF'}
          actions={
            <a
              class="ui-button ui-button-primary"
              href={view.denial?.settingsHash ?? DEVELOPER_SETTINGS_HASH}
              onClick={(event) => {
                event.preventDefault();
                actions.navigate(view.denial?.settingsHash ?? DEVELOPER_SETTINGS_HASH);
              }}
            >
              {view.denial?.settingsLabel ?? '前往设置'}
            </a>
          }
        />
      </div>
    );
  }

  const legacy = view.legacyEntry;
  return (
    <div class="ui-developer-page">
      <Card id="developer-session" title={view.omniscient?.badge ?? '全知标记'} headingLevel="h2" subtitle={view.omniscient?.description}>
        <p>{view.session?.heading}：{view.session?.summary}</p>
        <p>锁状态：{view.session?.lockLabel}</p>
        {view.session !== null && view.session.capabilityLabels.length > 0 ? (
          <p>玩法能力：{view.session.capabilityLabels.join('、')}</p>
        ) : null}
      </Card>

      {view.technical !== null ? (
        <Card id="developer-technical" title="技术信息" headingLevel="h2">
          <details class="ui-developer-details">
            <summary>{view.technical.summary}（默认折叠）</summary>
            <dl class="ui-developer-tech-list">
              {view.technical.lines.map((line) => (
                <div key={line.label}>
                  <dt>{line.label}</dt>
                  <dd>
                    <code class={line.className} data-wrap={line.wrap}>
                      {line.value}
                    </code>
                  </dd>
                </div>
              ))}
            </dl>
          </details>
        </Card>
      ) : null}

      {legacy !== null ? (
        <Card id="developer-legacy" title="旧版入口" headingLevel="h2" subtitle={legacy.riskNotice}>
          <p>{legacy.saveHint}</p>
          {legacy.disabledReason === null ? (
            <Button id="developer-legacy-open" variant="danger" onClick={() => setConfirmOpen(true)}>
              {legacy.label}
            </Button>
          ) : (
            <Button
              id="developer-legacy-open"
              variant="danger"
              disabled
              disabledReason={legacy.disabledReason}
              onClick={() => setConfirmOpen(true)}
            >
              {legacy.label}
            </Button>
          )}
        </Card>
      ) : null}

      <a
        id="developer-settings-link"
        class="ui-button ui-button-secondary"
        href={DEVELOPER_SETTINGS_HASH}
        onClick={(event) => {
          event.preventDefault();
          actions.navigate(DEVELOPER_SETTINGS_HASH);
        }}
      >
        返回设置
      </a>

      {legacy !== null ? (
        <Dialog
          id="developer-legacy-dialog"
          open={confirmOpen}
          title={legacy.confirmTitle}
          description={legacy.confirmDescription}
          cancelLabel={legacy.cancelLabel}
          confirmLabel={legacy.confirmLabel}
          onCancel={() => setConfirmOpen(false)}
          onConfirm={() => {
            setConfirmOpen(false);
            void actions.openLegacy();
          }}
        />
      ) : null}
    </div>
  );
}
