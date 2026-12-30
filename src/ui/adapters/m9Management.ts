/**
 * M11 M9 management operations (design §5.3 ManageOp, D43): twelve write
 * operations across snapshots (create/delete/restore), branches
 * (create/rename/delete/open) and mods (install/enable/disable/remove/export).
 *
 * - Restore always opens a NEW branch; the source branch is never rewritten
 *   (the store's `restoreSnapshot` creates the branch and returns it).
 * - Restore/open switch the active scope: the adapter installs the new scope
 *   (epoch + 1, lock swap) and the action layer registers the catalog entry
 *   from the returned `label`.
 * - Mod management works without a session (`scope === null`); snapshot and
 *   branch management require the active M9 session.
 * - Mod validation is read-only and lives in `readDomain('mods', payload)`.
 */
import type { UiEngineResult } from '../../workers/uiEngineTransport';
import type {
  ManageOp,
  ManageOutcome,
  ModExportOutcome,
  SessionScope,
} from '../model';
import type { DataStatus, PortResult } from './port';
import { uiFailureNextStep } from './labels';

export const M9_MANAGE_LABEL_MAX_LENGTH = 40;

const M9_KNOWN_MANAGE_OPS: ReadonlySet<string> = new Set<string>([
  'snapshot.create', 'snapshot.delete', 'snapshot.restore',
  'branch.create', 'branch.rename', 'branch.delete', 'branch.open',
  'mod.install', 'mod.enable', 'mod.disable', 'mod.remove', 'mod.export',
]);

const M9_MOD_IN_USE_MESSAGE = '该模组正被存档世界固定使用，不能停用或删除。';
const M9_MOD_SESSION_REASON =
  '当前是「生涯与天下」M6 会话：模组管理仅适用于「标准与传承」世界或开始页；请返回开始页。';

/** Structural client subset used by management (satisfied by the M9 adapter client). */
export interface M9ManageClientPort {
  createSnapshot(input: { worldId: string; branchId: string; label: string }): Promise<UiEngineResult<{ readonly label: string }>>;
  deleteSnapshot(input: { worldId: string; branchId: string; snapshotId: string }): Promise<UiEngineResult<boolean>>;
  restoreSnapshot(input: { worldId: string; branchId: string; snapshotId: string; label: string }): Promise<UiEngineResult<{ readonly branchId: string; readonly label: string }>>;
  createBranch(input: { worldId: string; branchId: string; label: string; from: 'head' | { readonly snapshotId: string } }): Promise<UiEngineResult<{ readonly branchId: string; readonly label: string }>>;
  listBranches(worldId: string): Promise<UiEngineResult<readonly { readonly branchId: string; readonly label: string; readonly compatibility: string }[]>>;
  renameBranch(input: { worldId: string; branchId: string; label: string }): Promise<UiEngineResult<{ readonly label: string }>>;
  deleteBranch(input: { worldId: string; branchId: string }): Promise<UiEngineResult<boolean>>;
  installMod(base64: string, fileName?: string): Promise<UiEngineResult<unknown>>;
  listMods(): Promise<UiEngineResult<readonly { readonly modId: string; readonly enabled: boolean }[]>>;
  removeMod(modId: string): Promise<UiEngineResult<boolean>>;
  setModEnabled(modId: string, enabled: boolean): Promise<UiEngineResult<unknown>>;
  exportMod(modId: string): Promise<UiEngineResult<{
    readonly fileName: string;
    readonly base64: string;
    readonly sha256: string;
    readonly byteLength: number;
  }>>;
}

export interface M9ManageSwitchRequest {
  readonly worldId: string;
  readonly branchId: string;
}

export interface M9ManageContext {
  readonly client: M9ManageClientPort;
  readonly current: { readonly scope: SessionScope; readonly revision: number } | null;
  /** Loads the branch and installs the new scope (adapter epoch/lock lifecycle). */
  readonly switchBranch: (
    request: M9ManageSwitchRequest,
  ) => Promise<PortResult<{ readonly scope: SessionScope; readonly revision: number; readonly dashboard: ManageOutcome['dashboard'] }>>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function portFailure<T>(
  code: string,
  dataStatus: DataStatus,
  message: string,
  nextStep?: string,
): PortResult<T> {
  return {
    ok: false,
    code,
    dataStatus,
    message,
    nextStep: nextStep ?? uiFailureNextStep(dataStatus, code),
  };
}

function portFailureFromClient<T>(
  failure: { readonly code: string; readonly message: string; readonly dataStatus: 'unknown' | 'unchanged' },
  prefix: string,
): PortResult<T> {
  const dataStatus: DataStatus = failure.dataStatus === 'unknown' ? 'unknown' : 'unchanged';
  if (failure.code === 'MOD_IN_USE') {
    return portFailure('MOD_IN_USE', dataStatus, M9_MOD_IN_USE_MESSAGE);
  }
  const detail = failure.message.length > 0 ? failure.message : '引擎操作失败';
  return portFailure(failure.code, dataStatus, `${prefix}：${detail}`);
}

function sameScope(left: SessionScope, right: SessionScope): boolean {
  return left.engine === right.engine
    && left.worldId === right.worldId
    && left.branchId === right.branchId;
}

function labelError(label: unknown, field: string): string | null {
  if (typeof label !== 'string') return `${field} 必须为文本`;
  const trimmed = label.trim();
  if (trimmed.length < 1 || trimmed.length > M9_MANAGE_LABEL_MAX_LENGTH) {
    return `${field} 长度必须为 1..${M9_MANAGE_LABEL_MAX_LENGTH} 个字符`;
  }
  return null;
}

function idError(id: unknown, field: string): string | null {
  if (typeof id !== 'string' || id.length < 1 || id.length > 160) {
    return `${field}无效`;
  }
  return null;
}

function unchangedOutcome(
  op: ManageOp['kind'],
  scope: SessionScope | null,
  revision: number | null,
  dashboard: ManageOutcome['dashboard'],
  label: string | null = null,
  exportOutcome: ModExportOutcome | null = null,
): PortResult<ManageOutcome> {
  return {
    ok: true,
    value: {
      op,
      switched: false,
      scope,
      revision,
      dashboard,
      label,
      export: exportOutcome,
    },
  };
}

/**
 * Executes one M9 management operation. Validation happens before any client
 * call; scope-switching operations delegate the load/epoch/lock swap to the
 * adapter's `switchBranch` callback and never rewrite the source branch.
 */
export async function executeM9Manage(
  ctx: M9ManageContext,
  scope: SessionScope | null,
  op: ManageOp,
): Promise<PortResult<ManageOutcome>> {
  if (!isRecord(op) || typeof op.kind !== 'string' || !M9_KNOWN_MANAGE_OPS.has(op.kind)) {
    return portFailure('INVALID_REQUEST', 'unchanged', '管理操作无效：未知的操作类型。', '未写入任何数据。');
  }
  if (scope !== null && (!isRecord(scope) || scope.engine !== 'm9')) {
    return portFailure('UNSUPPORTED_OPERATION', 'unchanged', 'M9 适配器不能管理其它引擎的会话。');
  }
  const current = ctx.current;
  const sessionScope = current !== null && scope !== null && sameScope(current.scope, scope)
    ? current.scope
    : null;
  const requireSession = (): PortResult<never> | null => {
    if (sessionScope === null || current === null) {
      return portFailure(
        'NO_WORLD',
        'unchanged',
        '尚未打开「标准与传承」世界，无法管理快照或分支。',
        '请先创建或打开一个 M9 世界；未写入任何数据。',
      );
    }
    return null;
  };

  const kind = op.kind;
  if (kind.startsWith('mod.')) {
    if (scope !== null && scope.engine !== 'm9') {
      return portFailure('UNSUPPORTED_OPERATION', 'unchanged', M9_MOD_SESSION_REASON);
    }
    return manageMod(ctx, scope, op);
  }

  const missing = requireSession();
  if (missing !== null) return missing;
  if (current === null) {
    return portFailure('NO_WORLD', 'unchanged', '尚未打开「标准与传承」世界。');
  }
  const session = current;
  const worldId = session.scope.worldId;
  const branchId = session.scope.branchId;
  switch (op.kind) {
    case 'snapshot.create': {
      const err = labelError(op.label, '快照标签');
      if (err !== null) return portFailure('INVALID_REQUEST', 'unchanged', err);
      const label = op.label.trim();
      const result = await ctx.client.createSnapshot({ worldId, branchId, label });
      if (!result.ok) return portFailureFromClient(result, '创建快照失败');
      return unchangedOutcome(kind, session.scope, session.revision, null, result.value.label);
    }
    case 'snapshot.delete': {
      const err = idError(op.snapshotId, '快照编号');
      if (err !== null) return portFailure('INVALID_REQUEST', 'unchanged', err);
      const result = await ctx.client.deleteSnapshot({ worldId, branchId, snapshotId: op.snapshotId });
      if (!result.ok) return portFailureFromClient(result, '删除快照失败');
      if (result.value !== true) {
        return portFailure('DELETE_REFUSED', 'unchanged', '引擎未删除该快照。');
      }
      return unchangedOutcome(kind, session.scope, session.revision, null);
    }
    case 'snapshot.restore': {
      const idErr = idError(op.snapshotId, '快照编号');
      if (idErr !== null) return portFailure('INVALID_REQUEST', 'unchanged', idErr);
      const labelErr = labelError(op.label, '新分支标签');
      if (labelErr !== null) return portFailure('INVALID_REQUEST', 'unchanged', labelErr);
      const label = op.label.trim();
      // D43: restore always creates a NEW branch; the source branch is untouched.
      const restored = await ctx.client.restoreSnapshot({
        worldId,
        branchId,
        snapshotId: op.snapshotId,
        label,
      });
      if (!restored.ok) return portFailureFromClient(restored, '恢复快照失败');
      const switched = await ctx.switchBranch({ worldId, branchId: restored.value.branchId });
      if (!switched.ok) return switched;
      return {
        ok: true,
        value: {
          op: kind,
          switched: true,
          scope: switched.value.scope,
          revision: switched.value.revision,
          dashboard: switched.value.dashboard,
          label: restored.value.label,
          export: null,
        },
      };
    }
    case 'branch.create': {
      const err = labelError(op.label, '分支标签');
      if (err !== null) return portFailure('INVALID_REQUEST', 'unchanged', err);
      let from: 'head' | { readonly snapshotId: string };
      if (op.from.kind === 'head') {
        from = 'head';
      } else if (op.from.kind === 'snapshot') {
        const snapErr = idError(op.from.snapshotId, '快照编号');
        if (snapErr !== null) return portFailure('INVALID_REQUEST', 'unchanged', snapErr);
        from = { snapshotId: op.from.snapshotId };
      } else {
        return portFailure('INVALID_REQUEST', 'unchanged', '分支来源无效。');
      }
      const result = await ctx.client.createBranch({
        worldId,
        branchId,
        label: op.label.trim(),
        from,
      });
      if (!result.ok) return portFailureFromClient(result, '创建分支失败');
      return unchangedOutcome(kind, session.scope, session.revision, null, result.value.label);
    }
    case 'branch.rename': {
      const idErr = idError(op.branchId, '分支编号');
      if (idErr !== null) return portFailure('INVALID_REQUEST', 'unchanged', idErr);
      const labelErr = labelError(op.label, '分支标签');
      if (labelErr !== null) return portFailure('INVALID_REQUEST', 'unchanged', labelErr);
      const result = await ctx.client.renameBranch({
        worldId,
        branchId: op.branchId,
        label: op.label.trim(),
      });
      if (!result.ok) return portFailureFromClient(result, '重命名分支失败');
      return unchangedOutcome(kind, session.scope, session.revision, null, result.value.label);
    }
    case 'branch.delete': {
      const idErr = idError(op.branchId, '分支编号');
      if (idErr !== null) return portFailure('INVALID_REQUEST', 'unchanged', idErr);
      if (op.branchId === branchId) {
        return portFailure(
          'INVALID_REQUEST',
          'unchanged',
          '不能删除当前正在打开的分支；请先切换到其它分支。',
          '未写入任何数据。',
        );
      }
      const result = await ctx.client.deleteBranch({ worldId, branchId: op.branchId });
      if (!result.ok) return portFailureFromClient(result, '删除分支失败');
      if (result.value !== true) {
        return portFailure('DELETE_REFUSED', 'unchanged', '引擎未删除该分支。');
      }
      return unchangedOutcome(kind, session.scope, session.revision, null);
    }
    case 'branch.open': {
      const idErr = idError(op.branchId, '分支编号');
      if (idErr !== null) return portFailure('INVALID_REQUEST', 'unchanged', idErr);
      if (op.branchId === branchId) {
        return portFailure('INVALID_REQUEST', 'unchanged', '当前已经在打开该分支。', '未写入任何数据。');
      }
      const branches = await ctx.client.listBranches(worldId);
      if (!branches.ok) return portFailureFromClient(branches, '读取分支列表失败');
      const target = branches.value.find((entry) => entry.branchId === op.branchId);
      if (target === undefined) {
        return portFailure('BRANCH_NOT_FOUND', 'unchanged', '找不到要打开的分支。', '未写入任何数据。');
      }
      if (target.compatibility !== 'current') {
        return portFailure('BRANCH_UNAVAILABLE', 'unchanged', '该分支当前不可打开（兼容性不符或缺少存档）。', '未写入任何数据。');
      }
      const switched = await ctx.switchBranch({ worldId, branchId: op.branchId });
      if (!switched.ok) return switched;
      return {
        ok: true,
        value: {
          op: kind,
          switched: true,
          scope: switched.value.scope,
          revision: switched.value.revision,
          dashboard: switched.value.dashboard,
          label: target.label ?? null,
          export: null,
        },
      };
    }
    default:
      return portFailure('UNSUPPORTED_OPERATION', 'unchanged', `不支持的管理操作：${String(kind)}。`);
  }
}

async function manageMod(
  ctx: M9ManageContext,
  scope: SessionScope | null,
  op: ManageOp,
): Promise<PortResult<ManageOutcome>> {
  const sessionScope = ctx.current !== null && scope !== null
    && sameScope(ctx.current.scope, scope)
    ? ctx.current.scope
    : (scope ?? null);
  const revision = scope !== null && ctx.current !== null && sameScope(ctx.current.scope, scope)
    ? ctx.current.revision
    : null;
  switch (op.kind) {
    case 'mod.install': {
      if (typeof op.base64 !== 'string' || op.base64.length === 0) {
        return portFailure('INVALID_REQUEST', 'unchanged', '模组包内容为空。');
      }
      if (op.fileName !== undefined && (typeof op.fileName !== 'string' || op.fileName.length < 1 || op.fileName.length > 200)) {
        return portFailure('INVALID_REQUEST', 'unchanged', '模组文件名无效。');
      }
      const result = op.fileName === undefined
        ? await ctx.client.installMod(op.base64)
        : await ctx.client.installMod(op.base64, op.fileName);
      if (!result.ok) return portFailureFromClient(result, '安装模组失败');
      return unchangedOutcome(op.kind, sessionScope, revision, null);
    }
    case 'mod.enable':
    case 'mod.disable': {
      const err = idError(op.modId, '模组编号');
      if (err !== null) return portFailure('INVALID_REQUEST', 'unchanged', err);
      const result = await ctx.client.setModEnabled(op.modId, op.kind === 'mod.enable');
      if (!result.ok) return portFailureFromClient(result, op.kind === 'mod.enable' ? '启用模组失败' : '停用模组失败');
      return unchangedOutcome(op.kind, sessionScope, revision, null);
    }
    case 'mod.remove': {
      const err = idError(op.modId, '模组编号');
      if (err !== null) return portFailure('INVALID_REQUEST', 'unchanged', err);
      const result = await ctx.client.removeMod(op.modId);
      if (!result.ok) return portFailureFromClient(result, '删除模组失败');
      if (result.value !== true) {
        return portFailure('DELETE_REFUSED', 'unchanged', '引擎未删除该模组。');
      }
      return unchangedOutcome(op.kind, sessionScope, revision, null);
    }
    case 'mod.export': {
      const err = idError(op.modId, '模组编号');
      if (err !== null) return portFailure('INVALID_REQUEST', 'unchanged', err);
      const result = await ctx.client.exportMod(op.modId);
      if (!result.ok) return portFailureFromClient(result, '导出模组失败');
      return unchangedOutcome(op.kind, sessionScope, revision, null, null, {
        fileName: result.value.fileName,
        base64: result.value.base64,
        sha256: result.value.sha256,
        byteLength: result.value.byteLength,
      });
    }
    default:
      return portFailure('UNSUPPORTED_OPERATION', 'unchanged', `不支持的模组操作：${String(op.kind)}。`);
  }
}
