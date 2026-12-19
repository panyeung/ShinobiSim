import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

import { evaluateGate, selectCiRun } from './v2-gate';

interface CommandResult {
  status: number | null;
  stdout: string;
  stderr: string;
  error?: string;
}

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
  const result = spawnSync(command, args, { encoding: 'utf8', maxBuffer: 16 * 1024 * 1024 });
  return {
    status: result.status,
    stdout: result.stdout ?? '',
    stderr: result.stderr ?? '',
    error: result.error ? result.error.message : undefined,
  };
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

function findManifestFiles(directory: string): string[] {
  const found: string[] = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) found.push(...findManifestFiles(absolute));
    else if (entry.isFile() && entry.name === 'manifest.json') found.push(absolute);
  }
  return found;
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

function isEntrypoint(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && path.resolve(entry) === fileURLToPath(import.meta.url);
}

function main(): number {
  const { milestone, prNumber } = parseArgs(process.argv.slice(2));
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

  if (isRecord(manifest) && typeof manifest.milestone === 'string' && manifest.milestone !== milestone) {
    extraReasons.push(`manifest.milestone (${manifest.milestone}) 与参数 milestone (${milestone}) 不一致`);
  }

  const checksResult = fetchPrChecks(prNumber);
  let prChecks: unknown;
  if (checksResult.ok) {
    prChecks = checksResult.checks;
  } else {
    extraReasons.push(checksResult.reason);
    prChecks = undefined;
  }

  const verdict = evaluateGate({ pause, manifest, prHead, prChecks, ciRun: ciRunForGate });
  const reasons = [...extraReasons, ...verdict.reasons];
  if (reasons.length === 0) {
    const greenRunId = isRecord(ciRunForGate) ? String(ciRunForGate.databaseId) : 'unknown';
    console.log(`manifest source: CI run ${greenRunId} artifact evidence-manifest-${milestone}`);
    console.log('GATE GREEN');
    return 0;
  }
  console.log('GATE NOT GREEN:');
  for (const reason of reasons) console.log(`- ${reason}`);
  return 1;
}

if (isEntrypoint()) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.log('GATE NOT GREEN:');
    console.log(`- 内部错误: ${error instanceof Error ? error.message : String(error)}`);
    process.exitCode = 1;
  }
}
