import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { LifeDef } from '../../src/engine/life';

let dir = '';
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'content-'));
  cpSync('content', join(dir, 'content'), { recursive: true });
  cpSync('src/content', join(dir, 'src/content'), { recursive: true });
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const check = (): { code: number | null; text: string } => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [resolve('node_modules/tsx/dist/cli.mjs'), resolve('tools/content.ts'), '--check'], { cwd: dir, encoding: 'utf8' });
  return { code: status, text: stdout + stderr };
};

it('已经发布的、会留给后人的回响不能改成不留，否则继承过它的存档打不开', { timeout: 60_000 }, () => {
  expect(check()).toMatchObject({ code: 0 });
  const file = join(dir, 'content/life/oath.json');
  const event = JSON.parse(readFileSync(file, 'utf8')) as LifeDef;
  delete event.options.find((item) => item.id === 'swear')!.echo!.legacy;
  writeFileSync(file, JSON.stringify(event));
  const { code, text } = check();
  expect(code).toBe(1);
  expect(text).toContain('options.swear');
  expect(text).toContain('留给后人');
});
