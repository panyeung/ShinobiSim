import { readdir, readFile, stat } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';
import process from 'node:process';

const root = process.cwd();
const packageJson = JSON.parse(await readFile(path.join(root, 'package.json'), 'utf8')) as {
  scripts: Record<string, string>;
};
const failures: string[] = [];
const inventory: { file: string; bytes: number }[] = [];

async function walk(directory: string): Promise<void> {
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    if (['.git', 'node_modules', 'dist'].includes(entry.name)) continue;
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) await walk(absolute);
    else if (/\.(md|mdc)$/i.test(entry.name)) {
      inventory.push({ file: path.relative(root, absolute).replaceAll('\\', '/'), bytes: (await stat(absolute)).size });
    }
  }
}

await walk(root);
inventory.sort((a, b) => a.file < b.file ? -1 : a.file > b.file ? 1 : 0);
const validationInventory = inventory.filter(({ file }) => !file.startsWith('artifacts/'));

const seenDocuments = new Map<string, string>();
for (const { file } of validationInventory) {
  const digest = createHash('sha256').update(await readFile(path.join(root, file))).digest('hex');
  const prior = seenDocuments.get(digest);
  if (prior) failures.push(`${file}: duplicates ${prior}`);
  else seenDocuments.set(digest, file);
}

for (const { file } of validationInventory) {
  const source = await readFile(path.join(root, file), 'utf8');
  for (const [, rawTarget] of source.matchAll(/!?(?:\[[^\]]*\])\(([^)]+)\)/g)) {
    const target = rawTarget.trim().split(/\s+/u, 1)[0]?.replaceAll('%20', ' ');
    if (!target || /^(?:https?:|mailto:|#|data:)/iu.test(target)) continue;
    const relative = target.split('#', 1)[0]?.split('?', 1)[0];
    if (!relative) continue;
    const resolved = path.resolve(path.dirname(path.join(root, file)), relative);
    try {
      await stat(resolved);
    } catch {
      failures.push(`${file}: broken local link ${target}`);
    }
  }
}

const decisions = await readFile(path.join(root, 'DECISIONS.md'), 'utf8');
const decisionIds = [...decisions.matchAll(/^\| D(\d{2}) \|/gmu)].map((match) => match[1]);
// 编号从 01 起连续不重复。两个分支各加了一条时，这里会报出来，后合并的一方改自己的编号。
const wrong = decisionIds.findIndex((id, index) => Number(id) !== index + 1);
if (decisionIds.length === 0 || wrong >= 0) {
  failures.push(`DECISIONS.md: decision rows must run D01, D02, … in order; row ${wrong + 1} is D${decisionIds[wrong] ?? '??'}`);
}

const readme = await readFile(path.join(root, 'README.md'), 'utf8');
for (const [, script] of readme.matchAll(/\bnpm run ([\w:-]+)/gu)) {
  if (!(script in packageJson.scripts)) failures.push(`README.md: npm script does not exist: ${script}`);
}

if (process.argv.includes('--inventory')) {
  for (const entry of inventory) process.stdout.write(`${entry.bytes}\t${entry.file}\n`);
}
if (failures.length > 0) {
  process.stderr.write(`${failures.join('\n')}\n`);
  process.exitCode = 1;
} else {
  process.stdout.write(`docs:check passed (${validationInventory.length} Markdown files, ${decisionIds.length} decisions, local links, README scripts)\n`);
}
