import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { isEntrypoint } from './entrypoint';
import {
  BOOTSTRAP_NOTICE,
  evaluateGateV2,
  formatToolsDiffStat,
  hasV2Contract,
  parseUnifiedDiff,
  selectCiRun,
} from './v2-gate';
import {
  NIGHTLY_ARTIFACT_NAME,
  NIGHTLY_BOOTSTRAP_NOTICE,
  NIGHTLY_DISPATCH_TIMEOUT_MINUTES,
  NIGHTLY_POLL_INTERVAL_MS,
  NIGHTLY_RESULT_FILE,
  NIGHTLY_WORKFLOW_FILE,
  ensureNightlyFreshness,
  formatNightlyBootstrapAudit,
  nightlyBlockingReasons,
} from './nightly-gate';
import type { DefaultBranchInfo, NightlyGhResult } from './nightly-gate';

interface CommandResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

const MAIN_TOOLS_ENV = 'GATE_MERGE_MAIN_TOOLS';

type MainToolsProbe =
  | { ok: true; dir: string; hasV2Contract: boolean }
  | { ok: false; reason: string };

function usage(message?: string): never {
  if (message) console.error(message);
  console.error('Usage: npm run gate:merge -- <milestone> <pr-number>');
  process.exit(2);
}

function parseArgs(args: readonly string[]): { milestone: string; prNumber: number } {
  if (args.length !== 2) usage();
  const [milestone, prRaw] = args as [string, string];
  if (milestone.length === 0 || milestone.startsWith('--')) usage('milestone 参数非法');
  if (!/^[1-9]\d*$/u.test(prRaw)) usage('pr-number 必须是正整数');
  const prNumber = Number(prRaw);
  if (!Number.isSafeInteger(prNumber)) usage('pr-number 必须是正整数');
  return { milestone, prNumber };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function runCommand(command: string, args: readonly string[]): CommandResult {
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error ? result.error.message : undefined,
  };
}

function probeMainTools(): MainToolsProbe {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'merge-gate-main-tools-'));
  const cleanup = (): void => rmSync(tempDir, { recursive: true, force: true });
  const archive = spawnSync('git', ['archive', '--format=tar', 'origin/main', 'tools'], {
    cwd: process.cwd(),
    maxBuffer: 64 * 1024 * 1024,
  });
  if (archive.error || archive.status !== 0) {
    const stderr = archive.stderr === undefined ? '' : archive.stderr.toString('utf8').trim();
    const detail = archive.error !== undefined
      ? archive.error.message
      : (stderr.length > 0 ? stderr : `exit ${archive.status ?? 'null'}`);
    cleanup();
    return { ok: false, reason: `git archive origin/main tools 失败: ${detail}` };
  }
  const extract = spawnSync('tar', ['-x', '-C', tempDir], {
    input: archive.stdout,
    maxBuffer: 64 * 1024 * 1024,
  });
  if (extract.error || extract.status !== 0) {
    const stderr = extract.stderr === undefined ? '' : extract.stderr.toString('utf8').trim();
    const detail = extract.error !== undefined
      ? extract.error.message
      : (stderr.length > 0 ? stderr : `exit ${extract.status ?? 'null'}`);
    cleanup();
    return { ok: false, reason: `解压 origin/main tools 失败: ${detail}` };
  }
  let source: string;
  const v2GatePath = path.join(tempDir, 'tools', 'v2-gate.ts');
  try {
    source = readFileSync(v2GatePath, 'utf8');
  } catch {
    source = '';
  }
  return { ok: true, dir: tempDir, hasV2Contract: hasV2Contract(source) };
}

function runMainToolsGate(mainToolsDir: string, args: readonly string[]): number {
  const mainGate = path.join(mainToolsDir, 'tools', 'merge-gate.mts');
  if (!existsSync(mainGate)) {
    console.log('GATE NOT GREEN:');
    console.log('- origin/main tools 缺少 tools/merge-gate.mts');
    return 1;
  }
  const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const tsxCli = path.join(projectRoot, 'node_modules', 'tsx', 'dist', 'cli.mjs');
  if (!existsSync(tsxCli)) {
    console.log('GATE NOT GREEN:');
    console.log(`- 找不到 tsx，无法执行 origin/main tools: ${tsxCli}`);
    return 1;
  }
  const result = spawnSync(process.execPath, [tsxCli, mainGate, ...args], {
    cwd: process.cwd(),
    env: { ...process.env, [MAIN_TOOLS_ENV]: '1' },
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  });
  if (result.error) {
    console.log('GATE NOT GREEN:');
    console.log(`- 执行 origin/main tools 失败: ${result.error.message}`);
    return 1;
  }
  const stdout = result.stdout ?? '';
  const stderr = result.stderr ?? '';
  if (stdout.length > 0) process.stdout.write(stdout);
  if (stderr.length > 0) process.stderr.write(stderr);
  const status = typeof result.status === 'number' ? result.status : 1;
  if (status !== 0) return status;
  const hasGreen = stdout.includes('GATE GREEN');
  const hasNotGreen = stdout.includes('GATE NOT GREEN');
  if (!hasGreen && !hasNotGreen) {
    console.log('GATE NOT GREEN:');
    console.log('- main-tools gate 无有效输出（可能未执行）');
    return 1;
  }
  if (!hasGreen) return 1;
  return 0;
}

function fetchPrHead(prNumber: number): { ok: true; head: string } | { ok: false; reason: string } {
  const result = runCommand('gh', ['pr', 'view', String(prNumber), '--json', 'headRefOid', '--jq', '.headRefOid']);
  if (result.error || result.status !== 0) {
    const detail = result.error ?? (result.stderr.trim() || `exit ${result.status ?? 'null'}`);
    return { ok: false, reason: `gh 调用失败: gh pr view ${prNumber}: ${detail}` };
  }
  const head = result.stdout.trim();
  if (head.length === 0) return { ok: false, reason: `gh 调用失败: gh pr view ${prNumber} 返回空 head` };
  return { ok: true, head };
}

function fetchPrReviewComments(
  prNumber: number,
): { ok: true; comments: unknown; body: unknown } | { ok: false; reason: string } {
  const result = runCommand('gh', ['pr', 'view', String(prNumber), '--json', 'comments,body']);
  const stdout = result.stdout.trim();
  if (!result.error && result.status === 0 && stdout.length > 0) {
    try {
      const parsed: unknown = JSON.parse(stdout);
      if (isRecord(parsed) && Array.isArray(parsed.comments)) {
        return { ok: true, comments: parsed.comments, body: parsed.body };
      }
    } catch {
      // Fall through to the failure reason below.
    }
  }
  const detail = result.error
    ?? `${result.stderr.trim() || (stdout.length === 0 ? 'stdout 为空' : 'stdout 不是包含 comments 的 JSON 对象')} (exit ${result.status ?? 'null'})`;
  return { ok: false, reason: `gh 调用失败: gh pr view ${prNumber} --json comments,body: ${detail}` };
}

function fetchPrDiff(prNumber: number, prHead: unknown): PrDiffResult {
  const result = runCommand('gh', ['pr', 'diff', String(prNumber)]);
  if (!result.error && result.status === 0) return { ok: true, diff: result.stdout };
  const ghFailure = `gh 调用失败: gh pr diff ${prNumber}: ${commandDetail(result)}`;
  const failureText = `${result.error ?? ''}\n${result.stdout}\n${result.stderr}`;
  if (!isDiffTooLargeError(failureText)) return { ok: false, reason: ghFailure };
  return fallbackLocalGitDiff(prNumber, prHead, ghFailure);
}

const DIFF_TOO_LARGE_ERROR = /(exceeded the maximum number of files|PullRequest\.diff too_large|diff too large)/iu;

export function isDiffTooLargeError(text: string): boolean {
  return typeof text === 'string' && DIFF_TOO_LARGE_ERROR.test(text);
}

export type PrDiffResult =
  | { ok: true; diff: string; fallback?: { base: string; prHead: string } }
  | { ok: false; reason: string };

export function prDiffForGate(result: PrDiffResult): { prDiff: string | undefined; reason: string | null } {
  return result.ok
    ? { prDiff: result.diff, reason: null }
    : { prDiff: undefined, reason: result.reason };
}

function fallbackLocalGitDiff(prNumber: number, prHead: unknown, ghFailure: string): PrDiffResult {
  const fail = (step: string, detail: string): PrDiffResult => ({
    ok: false,
    reason: `${ghFailure}; git diff 回退失败: ${step}: ${detail}`,
  });

  if (typeof prHead !== 'string' || !validCommitSha(prHead)) {
    return fail('PR head sha 非法', String(prHead));
  }
  const headRef = fetchPrHeadRefName(prNumber);
  if (!headRef.ok) return fail('取 PR headRefName', headRef.reason);
  const branch = headRef.name;
  if (
    !/^[A-Za-z0-9._/-]+$/u.test(branch)
    || branch.startsWith('-')
    || branch.startsWith('/')
    || branch.endsWith('/')
    || branch.includes('..')
  ) {
    return fail('PR headRefName 非法', branch);
  }

  const fetchMain = runCommand('git', ['fetch', 'origin', 'main']);
  if (fetchMain.error || fetchMain.status !== 0) {
    return fail('git fetch origin main', commandDetail(fetchMain));
  }
  const localMainResult = runCommand('git', ['rev-parse', '--verify', 'origin/main']);
  if (localMainResult.error || localMainResult.status !== 0) {
    return fail('git rev-parse --verify origin/main', commandDetail(localMainResult));
  }
  const localMain = localMainResult.stdout.trim();
  if (!validCommitSha(localMain)) {
    return fail('git rev-parse --verify origin/main', `输出不是 commit sha: ${localMain.length > 0 ? localMain : '(empty)'}`);
  }
  const remoteMain = resolveRemoteMainHead();
  if (!remoteMain.ok) return fail('解析远端 main head', remoteMain.reason);
  if (remoteMain.sha !== localMain) {
    return fail('origin/main 与远端 main head 不一致', `origin/main=${localMain} remote=${remoteMain.sha}`);
  }

  const fetchHead = runCommand('git', ['fetch', 'origin', `refs/heads/${branch}`]);
  if (fetchHead.error || fetchHead.status !== 0) {
    return fail(`git fetch origin refs/heads/${branch}`, commandDetail(fetchHead));
  }
  const fetchedHeadResult = runCommand('git', ['rev-parse', '--verify', 'FETCH_HEAD']);
  if (fetchedHeadResult.error || fetchedHeadResult.status !== 0) {
    return fail('git rev-parse FETCH_HEAD', commandDetail(fetchedHeadResult));
  }
  const fetchedHead = fetchedHeadResult.stdout.trim();
  if (!validCommitSha(fetchedHead)) {
    return fail('git rev-parse FETCH_HEAD', `输出不是 commit sha: ${fetchedHead.length > 0 ? fetchedHead : '(empty)'}`);
  }
  if (fetchedHead !== prHead) {
    return fail('FETCH_HEAD 与 PR head sha 不一致', `FETCH_HEAD=${fetchedHead} prHead=${prHead}`);
  }

  const mergeBaseResult = runCommand('git', ['merge-base', 'origin/main', prHead]);
  if (mergeBaseResult.error || mergeBaseResult.status !== 0) {
    return fail('git merge-base origin/main <prHead>', commandDetail(mergeBaseResult));
  }
  const base = mergeBaseResult.stdout.trim();
  if (!validCommitSha(base)) {
    return fail('git merge-base origin/main <prHead>', `输出不是 commit sha: ${base.length > 0 ? base : '(empty)'}`);
  }

  const diffResult = runCommand('git', ['diff', '--no-color', '--no-ext-diff', '--find-renames', base, prHead]);
  if (diffResult.error || diffResult.status !== 0) {
    return fail('git diff --no-color --no-ext-diff --find-renames', commandDetail(diffResult));
  }
  return { ok: true, diff: diffResult.stdout, fallback: { base, prHead } };
}

function commandDetail(result: CommandResult): string {
  return result.error ?? (result.stderr.trim() || `exit ${result.status ?? 'null'}`);
}

function validCommitSha(value: string): boolean {
  return /^[0-9a-f]{7,64}$/u.test(value);
}

function resolveRemoteMainHead(): { ok: true; sha: string } | { ok: false; reason: string } {
  const branch = resolveDefaultBranch();
  if (!branch.ok) return { ok: false, reason: branch.reason };
  if (branch.value.defaultBranch !== 'main') {
    return { ok: false, reason: `默认分支不是 main: ${branch.value.defaultBranch}` };
  }
  return { ok: true, sha: branch.value.headSha };
}

function fetchCiRuns(head: string): { ok: true; runs: unknown[] } | { ok: false; reason: string } {
  const result = runCommand('gh', [
    'run', 'list',
    '--workflow=ci.yml',
    '--commit', head,
    '--limit', '20',
    '--json', 'databaseId,headSha,status,conclusion',
  ]);
  const stdout = result.stdout.trim();
  if (!result.error && result.status === 0 && stdout.length > 0) {
    try {
      const parsed: unknown = JSON.parse(stdout);
      if (Array.isArray(parsed)) return { ok: true, runs: parsed };
    } catch {
      // Fall through to the failure reason below.
    }
  }
  const detail = result.error
    ?? `${result.stderr.trim() || (stdout.length === 0 ? 'stdout 为空' : 'stdout 不是 JSON 数组')} (exit ${result.status ?? 'null'})`;
  return { ok: false, reason: `gh 调用失败: gh run list --workflow=ci.yml --commit ${head}: ${detail}` };
}

function fetchPrChecks(prNumber: number): { ok: true; checks: unknown[] } | { ok: false; reason: string } {
  const result = runCommand('gh', ['pr', 'checks', String(prNumber), '--json', 'name,state']);
  const stdout = result.stdout.trim();
  if (!result.error && stdout.length > 0) {
    try {
      const parsed: unknown = JSON.parse(stdout);
      if (Array.isArray(parsed)) return { ok: true, checks: parsed };
    } catch {
      // Fall through to the gh failure reason below.
    }
  }
  const reasonText = result.error
    ?? `${result.stderr.trim() || 'stdout 为空或不是 JSON 数组'} (exit ${result.status ?? 'null'})`;
  return { ok: false, reason: `gh 调用失败: gh pr checks ${prNumber}: ${reasonText}` };
}

function findFilesNamed(directory: string, fileName: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...findFilesNamed(absolute, fileName));
    else if (entry.isFile() && entry.name === fileName) found.push(absolute);
  }
  return found;
}

function findManifestFiles(directory: string): string[] {
  return findFilesNamed(directory, 'manifest.json');
}

function fetchPrHeadRefName(prNumber: number): { ok: true; name: string } | { ok: false; reason: string } {
  const result = runCommand('gh', ['pr', 'view', String(prNumber), '--json', 'headRefName', '--jq', '.headRefName']);
  if (result.error || result.status !== 0) {
    const detail = result.error ?? (result.stderr.trim() || `exit ${result.status ?? 'null'}`);
    return { ok: false, reason: `gh 调用失败: gh pr view ${prNumber} --json headRefName: ${detail}` };
  }
  const name = result.stdout.trim();
  if (name.length === 0) return { ok: false, reason: `gh 调用失败: gh pr view ${prNumber} 返回空 headRefName` };
  return { ok: true, name };
}

function resolveMainHead(): string | null {
  const result = runCommand('git', ['rev-parse', '--verify', 'origin/main']);
  if (result.error || result.status !== 0) return null;
  const sha = result.stdout.trim();
  return sha.length > 0 ? sha : null;
}

function resolveDefaultBranch(): NightlyGhResult<DefaultBranchInfo> {
  const view = runCommand('gh', ['repo', 'view', '--json', 'nameWithOwner,defaultBranchRef']);
  if (view.error || view.status !== 0) {
    const detail = view.error ?? (view.stderr.trim() || `exit ${view.status ?? 'null'}`);
    return { ok: false, reason: `gh repo view --json nameWithOwner,defaultBranchRef 失败: ${detail}` };
  }
  let parsed: unknown;
  try {
    parsed = JSON.parse(view.stdout.trim());
  } catch {
    return { ok: false, reason: 'gh repo view 输出不是合法 JSON' };
  }
  if (!isRecord(parsed)) return { ok: false, reason: 'gh repo view 输出不是对象' };
  const nameWithOwner = typeof parsed.nameWithOwner === 'string' ? parsed.nameWithOwner.trim() : '';
  const ref = isRecord(parsed.defaultBranchRef) ? parsed.defaultBranchRef : null;
  const defaultBranch = ref !== null && typeof ref.name === 'string' ? ref.name.trim() : '';
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/u.test(nameWithOwner)) {
    return { ok: false, reason: 'gh repo view 缺少合法 nameWithOwner' };
  }
  if (defaultBranch.length === 0 || !/^[A-Za-z0-9._/-]+$/u.test(defaultBranch)) {
    return { ok: false, reason: 'gh repo view 缺少合法 defaultBranchRef.name' };
  }
  const branchRef = runCommand('gh', ['api', `repos/${nameWithOwner}/git/ref/heads/${defaultBranch}`]);
  if (branchRef.error || branchRef.status !== 0) {
    const detail = branchRef.error ?? (branchRef.stderr.trim() || `exit ${branchRef.status ?? 'null'}`);
    return { ok: false, reason: `gh api repos/${nameWithOwner}/git/ref/heads/${defaultBranch} 失败: ${detail}` };
  }
  let refParsed: unknown;
  try {
    refParsed = JSON.parse(branchRef.stdout.trim());
  } catch {
    return { ok: false, reason: 'gh api git/ref 输出不是合法 JSON' };
  }
  const object = isRecord(refParsed) && isRecord(refParsed.object) ? refParsed.object : null;
  const headSha = object !== null && typeof object.sha === 'string' ? object.sha.trim() : '';
  const objectType = object !== null && typeof object.type === 'string' ? object.type : '';
  if (!/^[0-9a-f]{7,64}$/u.test(headSha) || objectType !== 'commit') {
    return { ok: false, reason: 'gh api git/ref 缺少合法 commit sha' };
  }
  return { ok: true, value: { nameWithOwner, defaultBranch, headSha } };
}

const LS_TREE_ENTRY = /^(\d{6}) (blob|tree|commit) ([0-9a-f]{40,64})\t(.+)$/u;

type TreeListing =
  | { present: false }
  | { present: true; mode: string; type: 'blob' | 'tree' | 'commit' };

function probeGitTree(commit: string, filePath: string): NightlyGhResult<TreeListing> {
  if (!/^[0-9a-f]{7,64}$/u.test(commit)) {
    return { ok: false, reason: `非法 commit SHA: ${commit}` };
  }
  if (typeof filePath !== 'string' || filePath.length === 0) {
    return { ok: false, reason: '非法文件路径' };
  }
  const result = runCommand('git', ['ls-tree', commit, '--', filePath]);
  if (result.error || result.status !== 0) {
    const detail = result.error ?? (result.stderr.trim() || `exit ${result.status ?? 'null'}`);
    return { ok: false, reason: `git ls-tree ${commit} -- ${filePath} 失败: ${detail}` };
  }
  const trimmed = result.stdout.trim();
  if (trimmed.length === 0) return { ok: true, value: { present: false } };
  const lines = trimmed.split(/\r?\n/u);
  if (lines.length !== 1) {
    return { ok: false, reason: `git ls-tree ${commit} -- ${filePath} 返回 ${lines.length} 个条目` };
  }
  const match = LS_TREE_ENTRY.exec(lines[0]!);
  if (match === null || match[4] !== filePath) {
    return { ok: false, reason: `git ls-tree ${commit} -- ${filePath} 输出畸形: ${lines[0]}` };
  }
  return { ok: true, value: { present: true, mode: match[1]!, type: match[2] as 'blob' | 'tree' | 'commit' } };
}

function probeMainTree(commit: string, filePath: string): NightlyGhResult<{ present: boolean }> {
  const listed = probeGitTree(commit, filePath);
  if (!listed.ok) return listed;
  return { ok: true, value: { present: listed.value.present } };
}

function probeHeadBlob(commit: string, filePath: string): NightlyGhResult<'blob' | 'other'> {
  const listed = probeGitTree(commit, filePath);
  if (!listed.ok) return listed;
  if (!listed.value.present) return { ok: true, value: 'other' };
  const isRegularBlob = listed.value.type === 'blob'
    && (listed.value.mode === '100644' || listed.value.mode === '100755');
  return { ok: true, value: isRegularBlob ? 'blob' : 'other' };
}

function fetchNightlyRuns(): NightlyGhResult<unknown> {
  const result = runCommand('gh', [
    'run', 'list',
    `--workflow=${NIGHTLY_WORKFLOW_FILE}`,
    '--limit', '30',
    '--json', 'databaseId,headSha,status,conclusion',
  ]);
  const stdout = result.stdout.trim();
  if (!result.error && result.status === 0 && stdout.length > 0) {
    try {
      const parsed: unknown = JSON.parse(stdout);
      if (Array.isArray(parsed)) return { ok: true, value: parsed };
    } catch {
      // Fall through to the failure reason below.
    }
  }
  const detail = result.error
    ?? `${result.stderr.trim() || (stdout.length === 0 ? 'stdout 为空' : 'stdout 不是 JSON 数组')} (exit ${result.status ?? 'null'})`;
  return {
    ok: false,
    reason: `gh 调用失败: gh run list --workflow=${NIGHTLY_WORKFLOW_FILE}: ${detail}`,
    command: { exitStatus: result.status, stderr: result.stderr, spawnError: result.error },
  };
}

function downloadNightlyResult(runId: number): NightlyGhResult<unknown> {
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'nightly-gate-'));
  try {
    const result = runCommand('gh', ['run', 'download', String(runId), '--name', NIGHTLY_ARTIFACT_NAME, '--dir', tempDir]);
    if (result.error || result.status !== 0) {
      const detail = result.error ?? (result.stderr.trim() || `exit ${result.status ?? 'null'}`);
      return { ok: false, reason: `nightly run ${runId} 缺少 artifact ${NIGHTLY_ARTIFACT_NAME} 或下载失败: ${detail}` };
    }
    const files = findFilesNamed(tempDir, NIGHTLY_RESULT_FILE);
    if (files.length === 0) {
      return { ok: false, reason: `nightly run ${runId} 的 artifact ${NIGHTLY_ARTIFACT_NAME} 中未找到 ${NIGHTLY_RESULT_FILE}` };
    }
    if (files.length > 1) {
      return { ok: false, reason: `nightly run ${runId} 的 artifact ${NIGHTLY_ARTIFACT_NAME} 包含多个 ${NIGHTLY_RESULT_FILE} (${files.length})` };
    }
    try {
      return { ok: true, value: JSON.parse(readFileSync(files[0]!, 'utf8')) as unknown };
    } catch (error) {
      return {
        ok: false,
        reason: `nightly run ${runId} 的 ${NIGHTLY_RESULT_FILE} 解析失败: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function dispatchNightly(refName: string): NightlyGhResult<void> {
  const result = runCommand('gh', ['workflow', 'run', NIGHTLY_WORKFLOW_FILE, '--ref', refName]);
  if (result.error || result.status !== 0) {
    const detail = result.error ?? (result.stderr.trim() || `exit ${result.status ?? 'null'}`);
    return { ok: false, reason: `gh workflow run ${NIGHTLY_WORKFLOW_FILE} --ref ${refName}: ${detail}` };
  }
  return { ok: true, value: undefined };
}

function sleepMilliseconds(ms: number): void {
  if (ms <= 0) return;
  runCommand('sleep', [String(ms / 1000)]);
}

function positiveIntEnv(name: string): number | undefined {
  const raw = process.env[name];
  if (raw === undefined) return undefined;
  const trimmed = raw.trim();
  if (!/^[1-9]\d*$/u.test(trimmed)) return undefined;
  const value = Number(trimmed);
  return Number.isSafeInteger(value) ? value : undefined;
}

function downloadManifest(
  runId: number,
  milestone: string,
): { ok: true; manifest: unknown } | { ok: false; reason: string } {
  const artifactName = `evidence-manifest-${milestone}`;
  const tempDir = mkdtempSync(path.join(os.tmpdir(), 'merge-gate-'));
  try {
    const result = runCommand('gh', ['run', 'download', String(runId), '--name', artifactName, '--dir', tempDir]);
    if (result.error || result.status !== 0) {
      const detail = result.error ?? (result.stderr.trim() || `exit ${result.status ?? 'null'}`);
      return { ok: false, reason: `CI run ${runId} 缺少 artifact ${artifactName} 或下载失败: ${detail}` };
    }
    const manifests = findManifestFiles(tempDir);
    if (manifests.length === 0) {
      return { ok: false, reason: `CI run ${runId} 的 artifact ${artifactName} 中未找到 manifest.json` };
    }
    if (manifests.length > 1) {
      return { ok: false, reason: `CI run ${runId} 的 artifact ${artifactName} 包含多个 manifest.json (${manifests.length})` };
    }
    try {
      return { ok: true, manifest: JSON.parse(readFileSync(manifests[0]!, 'utf8')) as unknown };
    } catch (error) {
      return {
        ok: false,
        reason: `CI run ${runId} 的 artifact ${artifactName} manifest.json 解析失败: ${error instanceof Error ? error.message : String(error)}`,
      };
    }
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

function main(): number {
  const args = process.argv.slice(2);
  const { milestone, prNumber } = parseArgs(args);
  let bootstrap = false;

  if (process.env[MAIN_TOOLS_ENV] !== '1') {
    const probe = probeMainTools();
    if (!probe.ok) {
      console.log('GATE NOT GREEN:');
      console.log(`- ${probe.reason}`);
      return 1;
    }
    try {
      if (probe.hasV2Contract) return runMainToolsGate(probe.dir, args);
      bootstrap = true;
      console.log(BOOTSTRAP_NOTICE);
    } finally {
      rmSync(probe.dir, { recursive: true, force: true });
    }
  }

  const pause = existsSync(path.join(os.homedir(), '.hermes', 'PAUSE'));

  const extraReasons: string[] = [];
  let manifest: unknown = null;
  let ciRunForGate: unknown;

  const headResult = fetchPrHead(prNumber);
  let prHead: unknown;
  if (headResult.ok) {
    prHead = headResult.head;
  } else {
    extraReasons.push(headResult.reason);
    prHead = undefined;
  }

  if (typeof prHead === 'string' && prHead.length > 0) {
    const runsResult = fetchCiRuns(prHead);
    if (!runsResult.ok) {
      extraReasons.push(runsResult.reason);
    } else {
      const selected = selectCiRun(runsResult.runs, prHead);
      if (selected === null) {
        extraReasons.push(`CI run 缺失: PR head (${prHead}) 没有 ci.yml 运行记录`);
      } else {
        ciRunForGate = selected;
        if (selected.status !== 'completed' || selected.conclusion !== 'success') {
          extraReasons.push(`CI run ${selected.databaseId} 未通过 (status=${selected.status}, conclusion=${String(selected.conclusion)})`);
        } else {
          const downloaded = downloadManifest(selected.databaseId, milestone);
          if (downloaded.ok) {
            manifest = downloaded.manifest;
          } else {
            extraReasons.push(downloaded.reason);
          }
        }
      }
    }
  }

  const checksResult = fetchPrChecks(prNumber);
  let prChecks: unknown;
  if (checksResult.ok) {
    prChecks = checksResult.checks;
  } else {
    extraReasons.push(checksResult.reason);
    prChecks = undefined;
  }

  const reviewResult = fetchPrReviewComments(prNumber);
  let prComments: unknown;
  let prDescription: unknown;
  if (reviewResult.ok) {
    prComments = reviewResult.comments;
    prDescription = reviewResult.body;
  } else {
    extraReasons.push(reviewResult.reason);
    prComments = undefined;
    prDescription = undefined;
  }

  const diffResult = fetchPrDiff(prNumber, prHead);
  const diffForGate = prDiffForGate(diffResult);
  if (diffForGate.reason !== null) extraReasons.push(diffForGate.reason);
  const prDiff: unknown = diffForGate.prDiff;

  if (diffResult.ok && diffResult.fallback !== undefined) {
    console.log(
      `PR diff source: local git diff ${diffResult.fallback.base}...${diffResult.fallback.prHead} (gh pr diff too_large fallback)`,
    );
  }

  if (bootstrap) {
    if (diffResult.ok) console.log(formatToolsDiffStat(parseUnifiedDiff(diffResult.diff)));
    else console.log('tools/** diff stat: unavailable (PR diff missing)');
  }

  const verdict = evaluateGateV2({
    pause,
    milestone,
    manifest,
    prHead,
    prChecks,
    ciRun: ciRunForGate,
    prDiff,
    prComments,
    prDescription,
    bootstrap,
  });

  const prAddedPaths = diffResult.ok
    ? parseUnifiedDiff(diffResult.diff)
      .filter((change) => change.status === 'added' && change.newPath !== null)
      .map((change) => change.newPath as string)
    : null;

  const headRefResult = fetchPrHeadRefName(prNumber);
  const nightlyOutcome = ensureNightlyFreshness({
    prHead: typeof prHead === 'string' && prHead.length > 0 ? prHead : null,
    headRefName: headRefResult.ok ? headRefResult.name : null,
    mainHead: resolveMainHead(),
    now: () => Date.now(),
    sleep: sleepMilliseconds,
    timeoutMs: positiveIntEnv('NIGHTLY_GATE_TIMEOUT_MS') ?? NIGHTLY_DISPATCH_TIMEOUT_MINUTES * 60_000,
    pollMs: positiveIntEnv('NIGHTLY_GATE_POLL_MS') ?? NIGHTLY_POLL_INTERVAL_MS,
    listRuns: fetchNightlyRuns,
    downloadResult: downloadNightlyResult,
    dispatch: dispatchNightly,
    bootstrap,
    resolveDefaultBranch,
    probeMainTree,
    probeHeadBlob,
    prAddedPaths,
  });

  if (nightlyOutcome.status === 'not-applicable') {
    console.log(typeof nightlyOutcome.notice === 'string' && nightlyOutcome.notice.length > 0
      ? nightlyOutcome.notice
      : NIGHTLY_BOOTSTRAP_NOTICE);
    console.log(formatNightlyBootstrapAudit(nightlyOutcome));
  }

  const reasons = [...extraReasons, ...verdict.reasons, ...nightlyBlockingReasons(nightlyOutcome)];
  if (reasons.length === 0) {
    const greenRunId = isRecord(ciRunForGate) ? String(ciRunForGate.databaseId) : 'unknown';
    console.log(`manifest source: CI run ${greenRunId} artifact evidence-manifest-${milestone}`);
    if (nightlyOutcome.status === 'pass' && nightlyOutcome.source !== undefined) {
      console.log(`nightly source: ${nightlyOutcome.source}`);
    }
    console.log('GATE GREEN');
    return 0;
  }
  console.log('GATE NOT GREEN:');
  for (const reason of reasons) console.log(`- ${reason}`);
  if (reasons.some((reason) => reason.includes('目标 milestone 不受支持'))) {
    console.log('- 请先把 requiredCheckIds 里程碑登记经预登记 PR 合入 origin/main（见 TESTING.md）');
  }
  return 1;
}

if (isEntrypoint(import.meta.url)) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.log('GATE NOT GREEN:');
    console.log(`- 内部错误: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
