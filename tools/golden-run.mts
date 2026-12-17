import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';

import {
  GOLDEN_SCENARIO_SEEDS,
  GOLDEN_UPDATE_HINT,
  diffSnapshots,
  formatGoldenMismatch,
  parseGoldenCliArgs,
  runGoldenScenario,
  type GoldenScenarioId,
  type GoldenSnapshot,
} from './golden-run-lib';

function fixturePath(scenario: GoldenScenarioId): string {
  return path.join('tests', 'fixtures', `golden-run-${scenario}.json`);
}

function serialize(snapshot: GoldenSnapshot): string {
  return `${JSON.stringify(snapshot, null, 2)}\n`;
}

function formatElapsed(ms: number): string {
  return ms >= 1_000 ? `${(ms / 1_000).toFixed(1)}s` : `${Math.round(ms)}ms`;
}

interface ResultRow {
  readonly scenario: string;
  readonly seed: string;
  readonly hash: string;
  readonly elapsed: string;
  readonly result: 'PASS' | 'FAIL';
}

function main(): number {
  let options;
  try {
    options = parseGoldenCliArgs(process.argv.slice(2));
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    return 1;
  }
  const rows: ResultRow[] = [];
  const failures: string[] = [];
  for (const scenario of options.scenarios) {
    const target = options.out ?? fixturePath(scenario);
    const started = performance.now();
    let snapshot: GoldenSnapshot;
    try {
      snapshot = runGoldenScenario(scenario);
    } catch (error) {
      rows.push({
        scenario,
        seed: GOLDEN_SCENARIO_SEEDS[scenario],
        hash: '-',
        elapsed: formatElapsed(performance.now() - started),
        result: 'FAIL',
      });
      failures.push(`[${scenario}] 运行失败: ${error instanceof Error ? error.message : String(error)}`);
      continue;
    }
    const elapsed = formatElapsed(performance.now() - started);
    if (options.mode === 'update') {
      mkdirSync(path.dirname(path.resolve(target)), { recursive: true });
      writeFileSync(target, serialize(snapshot), 'utf8');
      rows.push({ scenario, seed: snapshot.seed, hash: snapshot.final.hash, elapsed, result: 'PASS' });
      console.log(`已写入快照: ${target}`);
      continue;
    }
    let expected: GoldenSnapshot;
    try {
      expected = JSON.parse(readFileSync(target, 'utf8')) as GoldenSnapshot;
    } catch (error) {
      rows.push({ scenario, seed: snapshot.seed, hash: snapshot.final.hash, elapsed, result: 'FAIL' });
      failures.push(`[${scenario}] 无法读取快照 ${target}: ${error instanceof Error ? error.message : String(error)}\n${GOLDEN_UPDATE_HINT}`);
      continue;
    }
    const diff = diffSnapshots(expected, snapshot);
    if (diff === null) {
      rows.push({ scenario, seed: snapshot.seed, hash: snapshot.final.hash, elapsed, result: 'PASS' });
    } else {
      rows.push({ scenario, seed: snapshot.seed, hash: snapshot.final.hash, elapsed, result: 'FAIL' });
      failures.push(formatGoldenMismatch(diff, scenario));
    }
  }

  console.log('');
  console.log('场景｜种子｜最终哈希｜耗时｜结果');
  console.log('---|---|---|---|---');
  for (const row of rows) {
    console.log(`${row.scenario}｜${row.seed}｜${row.hash}｜${row.elapsed}｜${row.result}`);
  }
  if (failures.length > 0) {
    console.log('');
    for (const failure of failures) console.log(failure);
    return 1;
  }
  return 0;
}

process.exitCode = main();
