/**
 * Generates and verifies the PNG SHA-256 manifest used as screenshot evidence
 * (`<root>/screenshots.sha256`).
 *
 * Usage:
 *   npx tsx tools/screenshot-hash-manifest.mts --root <dir> --include <sub> [--include <sub>...] [--write]
 *
 * Without `--write` the manifest is printed to stdout. With `--write` it is
 * written to `<root>/screenshots.sha256`.
 */
import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

export function buildScreenshotManifest({
  root,
  include,
}: {
  root: string;
  include: readonly string[];
}): string {
  const rootAbsolute = path.resolve(process.cwd(), root);
  assertDirectory(rootAbsolute, `root 目录不存在或不是目录: ${root}`);
  const filesByRelativePath = new Map<string, string>();
  for (const subdirectory of include) {
    const includeAbsolute = path.resolve(rootAbsolute, subdirectory);
    assertDirectory(includeAbsolute, `include 目录不存在或不是目录: ${subdirectory}`);
    collectPngFiles(includeAbsolute, rootAbsolute, filesByRelativePath);
  }
  const relativePaths = [...filesByRelativePath.keys()].sort();
  return relativePaths
    .map((relativePath) => {
      const absolutePath = filesByRelativePath.get(relativePath)!;
      return `${sha256File(absolutePath)}  ${relativePath}\n`;
    })
    .join('');
}

function assertDirectory(directory: string, message: string): void {
  if (!statSync(directory, { throwIfNoEntry: false })?.isDirectory()) {
    throw new Error(message);
  }
}

function collectPngFiles(directory: string, rootAbsolute: string, filesByRelativePath: Map<string, string>): void {
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const absolutePath = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      collectPngFiles(absolutePath, rootAbsolute, filesByRelativePath);
    } else if (entry.isFile() && entry.name.endsWith('.png')) {
      const relativePath = path.relative(rootAbsolute, absolutePath).split(path.sep).join('/');
      if (!filesByRelativePath.has(relativePath)) filesByRelativePath.set(relativePath, absolutePath);
    }
  }
}

function sha256File(absolutePath: string): string {
  return createHash('sha256').update(readFileSync(absolutePath)).digest('hex');
}

function usageError(message: string): never {
  process.stderr.write(`${message}\n`);
  process.stderr.write(
    'Usage: npx tsx tools/screenshot-hash-manifest.mts --root <dir> --include <sub> [--include <sub>...] [--write]\n',
  );
  process.exit(2);
}

interface CliOptions {
  readonly root: string;
  readonly include: readonly string[];
  readonly write: boolean;
}

function parseArgs(args: readonly string[]): CliOptions {
  let root: string | undefined;
  const include: string[] = [];
  let write = false;
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index]!;
    if (arg === '--root') {
      const value = args[index + 1];
      if (value === undefined || value.length === 0) usageError('--root 缺少目录参数');
      root = value;
      index += 1;
    } else if (arg === '--include') {
      const value = args[index + 1];
      if (value === undefined || value.length === 0) usageError('--include 缺少子目录参数');
      include.push(value);
      index += 1;
    } else if (arg === '--write') {
      write = true;
    } else {
      usageError(`未知参数: ${arg}`);
    }
  }
  if (root === undefined) usageError('缺少 --root');
  if (include.length === 0) usageError('缺少 --include（至少一个）');
  return { root, include, write };
}

function isEntrypoint(): boolean {
  const entry = process.argv[1];
  return entry !== undefined && path.resolve(entry) === fileURLToPath(import.meta.url);
}

function main(): number {
  const options = parseArgs(process.argv.slice(2));
  let manifest: string;
  try {
    manifest = buildScreenshotManifest({ root: options.root, include: options.include });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    process.stderr.write(`${message}\n`);
    return 2;
  }
  if (!options.write) {
    process.stdout.write(manifest);
    return 0;
  }
  const outputPath = path.join(path.resolve(process.cwd(), options.root), 'screenshots.sha256');
  writeFileSync(outputPath, manifest, 'utf8');
  return 0;
}

if (isEntrypoint()) {
  process.exitCode = main();
}
