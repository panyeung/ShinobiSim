import { existsSync, mkdtempSync, readFileSync, rmSync, mkdirSync, cpSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DRAFTS, draw, sizeFor } from '../../tools/image-auto';

let server: Server;
let env: NodeJS.ProcessEnv;
let home: string;
let answer: () => Promise<{ code: number; body: unknown }>;
const asked: { url: string; type: string; body: string; key: string | undefined }[] = [];
const back = process.cwd();

beforeEach(async () => {
  asked.length = 0;
  const png = (await sharp({ create: { width: 30, height: 40, channels: 3, background: '#24407a' } }).png().toBuffer()).toString('base64');
  answer = () => Promise.resolve({ code: 200, body: { data: [{ b64_json: png }] } });
  server = createServer((request, response) => {
    const parts: Buffer[] = [];
    request.on('data', (part: Buffer) => parts.push(part));
    request.on('end', () => void answer().then(({ code, body }) => {
      asked.push({ url: request.url!, type: request.headers['content-type'] ?? '', body: Buffer.concat(parts).toString('latin1'), key: request.headers.authorization });
      response.writeHead(code, { 'content-type': 'application/json' }).end(JSON.stringify(body));
    }));
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  env = { IMAGE_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/`, IMAGE_MODEL: 'painter', IMAGE_KEY: 'k' };
  // 在空文件夹里跑，不碰仓库里的图。
  home = mkdtempSync(join(tmpdir(), 'images-'));
  mkdirSync(join(home, 'content/images'), { recursive: true });
  cpSync('content/images/look.txt', join(home, 'content/images/look.txt'));
  process.chdir(home);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});
afterEach(() => {
  process.chdir(back);
  rmSync(home, { recursive: true });
  server.close();
  process.exitCode = 0;
  vi.restoreAllMocks();
});

it('画好放进画稿，再跑一次接着画没画过的；同一个人的其余几张附上参考图', async () => {
  await draw('people', 2, env);
  expect(asked.map((item) => item.url)).toEqual(['/v1/images/generations', '/v1/images/edits']);
  expect(asked[0].key).toBe('Bearer k');
  expect(JSON.parse(Buffer.from(asked[0].body, 'latin1').toString('utf8'))).toMatchObject({ model: 'painter', size: '1024x1536', n: 1 });
  expect(asked[1].type).toContain('multipart/form-data');
  expect(asked[1].body).toContain('reference.png');
  await draw('people', 2, env);
  for (const stage of ['adult', 'child', 'youth', 'elder']) expect((await sharp(readFileSync(`${DRAFTS}/people/person-01/${stage}.png`)).metadata()).format).toBe('png');
  expect(asked).toHaveLength(4);
});

it('连着三张没画成就停下，不留下坏文件', async () => {
  answer = () => Promise.resolve({ code: 500, body: { error: '忙' } });
  await draw('careers', 6, env);
  expect(asked).toHaveLength(3);
  answer = () => Promise.resolve({ code: 200, body: { data: [{ b64_json: Buffer.from('不是图').toString('base64') }] } });
  await draw('careers', 1, env);
  expect(existsSync(`${DRAFTS}/careers`)).toBe(false);
  await expect(draw('careers', 1, {})).rejects.toThrow('IMAGE_URL');
});

it('按比例挑尺寸', () => {
  expect([[1, 1], [2, 1], [1, 2]].map(([width, height]) => sizeFor({ width, height }, '512x512, 768x512,512x768'))).toEqual(['512x512', '768x512', '512x768']);
  expect(() => sizeFor({ width: 1, height: 1 }, '大')).toThrow('IMAGE_SIZES');
});
