import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';

import ts from 'typescript';

import {
  analyzeExports,
  formatReport,
  parseAllowlist,
  type AllowlistEntry,
} from './dead-code-lib';

const ALLOWLIST_RELATIVE_PATH = 'tools/dead-code-allowlist.json';

async function collectTypeFiles(directory: string, files: string[]): Promise<void> {
  const entries = await readdir(directory, { withFileTypes: true });
  for (const entry of entries) {
    const absolute = path.join(directory, entry.name);
    if (entry.isDirectory()) await collectTypeFiles(absolute, files);
    else if (/\.m?ts$/u.test(entry.name)) files.push(absolute);
  }
}

const root = process.cwd();
const config = ts.readConfigFile(path.join(root, 'tsconfig.json'), ts.sys.readFile);
const parsedConfig = ts.parseJsonConfigFileContent(config.config, ts.sys, root);
const rootNames: string[] = [];
for (const directory of ['src', 'tests', 'tools']) {
  await collectTypeFiles(path.join(root, directory), rootNames);
}
rootNames.sort();
const program = ts.createProgram({
  rootNames,
  options: { ...parsedConfig.options, noEmit: true },
});

let allowlistEntries: AllowlistEntry[] = [];
const parseErrors: string[] = [];
try {
  const parsed = parseAllowlist(JSON.parse(await readFile(path.join(root, ALLOWLIST_RELATIVE_PATH), 'utf8')) as unknown);
  allowlistEntries = parsed.entries;
  parseErrors.push(...parsed.errors);
} catch (error) {
  const message = error instanceof Error ? error.message : String(error);
  parseErrors.push(`allowlist: failed to read ${ALLOWLIST_RELATIVE_PATH} (${message})`);
}

const analysis = analyzeExports(program, { projectRoot: root, allowlist: allowlistEntries });
const report = { ...analysis, allowlistErrors: [...parseErrors, ...analysis.allowlistErrors] };
process.stdout.write(formatReport(report));
if (report.dead.length > 0 || report.allowlistErrors.length > 0) process.exitCode = 1;
