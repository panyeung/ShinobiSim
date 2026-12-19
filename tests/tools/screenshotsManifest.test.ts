import { createHash } from 'node:crypto';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';

// @ts-expect-error The screenshot hash manifest CLI is a .mts module exporting pure helpers.
import { buildScreenshotManifest } from '../../tools/screenshot-hash-manifest.mts';

const PROJECT_ROOT = process.cwd();
const M6_EVIDENCE_DIR = 'artifacts/m6-playtest-2026-12-18';
const tempDirs: string[] = [];

afterEach(async () => {
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

interface ManifestEntry {
  readonly hash: string;
  readonly file: string;
}

function sha256Bytes(bytes: Buffer | string): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function parseAndVerifyManifest(manifestText: string, rootRelative: string): ManifestEntry[] {
  if (manifestText.length === 0) return [];
  expect(manifestText.endsWith('\n'), 'manifest must end with a newline').toBe(true);
  const rootAbsolute = path.resolve(PROJECT_ROOT, rootRelative);
  const seen = new Set<string>();
  const entries: ManifestEntry[] = [];
  for (const line of manifestText.slice(0, -1).split('\n')) {
    const match = /^([0-9a-f]{64}) {2}(.+)$/u.exec(line);
    expect(match, `malformed manifest line: ${JSON.stringify(line)}`).not.toBeNull();
    const [, hash, file] = match!;
    expect(seen.has(file!), `duplicate manifest path: ${file}`).toBe(false);
    seen.add(file!);
    expect(file!.includes('\\'), `manifest path must be POSIX: ${file}`).toBe(false);
    const absolute = path.resolve(rootAbsolute, file!);
    expect(absolute.startsWith(`${rootAbsolute}${path.sep}`), `manifest path escapes root: ${file}`).toBe(true);
    expect(existsSync(absolute), `manifest file missing: ${file}`).toBe(true);
    expect(statSync(absolute).isFile(), `manifest path is not a file: ${file}`).toBe(true);
    expect(sha256Bytes(readFileSync(absolute)), `manifest hash does not match current bytes: ${file}`).toBe(hash!);
    entries.push({ hash: hash!, file: file! });
  }
  expect(entries.map((entry) => entry.file)).toEqual(entries.map((entry) => entry.file).sort());
  return entries;
}

describe('M6 committed screenshot manifests', () => {
  it('locks artifacts/m6-playtest-2026-12-18/screenshots.sha256 to the current smoke PNG bytes', async () => {
    const committedBytes = await readFile(path.join(PROJECT_ROOT, M6_EVIDENCE_DIR, 'screenshots.sha256'));
    const generated = buildScreenshotManifest({ root: M6_EVIDENCE_DIR, include: ['smoke-m5', 'smoke-m6'] });
    expect(Buffer.compare(Buffer.from(generated, 'utf8'), committedBytes)).toBe(0);

    const entries = parseAndVerifyManifest(committedBytes.toString('utf8'), M6_EVIDENCE_DIR);
    expect(entries).toHaveLength(58);
    expect(new Set(entries.map((entry) => entry.file)).size).toBe(58);
    expect(entries.filter((entry) => entry.file.startsWith('smoke-m5/'))).toHaveLength(36);
    expect(entries.filter((entry) => entry.file.startsWith('smoke-m6/'))).toHaveLength(22);
  });

  it('locks artifacts/m6-playtest-2026-12-18/reviewer-browser/screenshots.sha256 to the current PNG bytes', async () => {
    const root = `${M6_EVIDENCE_DIR}/reviewer-browser`;
    const committedBytes = await readFile(path.join(PROJECT_ROOT, root, 'screenshots.sha256'));
    const generated = buildScreenshotManifest({ root, include: ['.'] });
    expect(Buffer.compare(Buffer.from(generated, 'utf8'), committedBytes)).toBe(0);

    const entries = parseAndVerifyManifest(committedBytes.toString('utf8'), root);
    expect(entries).toHaveLength(23);
    expect(new Set(entries.map((entry) => entry.file)).size).toBe(23);
  });
});

describe('buildScreenshotManifest', () => {
  it('returns an empty string for an empty include directory', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'shinobi-shot-manifest-'));
    tempDirs.push(root);
    await mkdir(path.join(root, 'empty'));
    expect(buildScreenshotManifest({ root, include: ['empty'] })).toBe('');
  });

  it('hashes nested PNGs in POSIX relative-path order, deduplicates overlaps, and ignores non-PNG files', async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), 'shinobi-shot-manifest-'));
    tempDirs.push(root);
    const files: Record<string, string> = {
      'a/x.png': 'x-bytes',
      'a/notes.txt': 'ignored',
      'b/z.png': 'z-bytes',
      'b/nested/a.png': 'nested-bytes',
      'b/upper.PNG': 'ignored-extension',
    };
    await Promise.all(Object.entries(files).map(async ([file, contents]) => {
      const absolute = path.join(root, file);
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, contents, 'utf8');
    }));

    const manifest = buildScreenshotManifest({ root, include: ['.', 'a', 'b'] });
    expect(manifest.endsWith('\n')).toBe(true);
    expect(manifest).toBe([
      `${sha256Bytes('x-bytes')}  a/x.png`,
      `${sha256Bytes('nested-bytes')}  b/nested/a.png`,
      `${sha256Bytes('z-bytes')}  b/z.png`,
      '',
    ].join('\n'));
  });
});
