import { existsSync, mkdtempSync, readFileSync, rmSync, mkdirSync, cpSync, writeFileSync } from 'node:fs';
import { execFile } from 'node:child_process';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import sharp from 'sharp';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DRAFTS, draw, sizeFor } from '../../tools/image-auto';
import { imagePage } from '../../tools/image-view';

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

it('服务把没有的一项写成 null、只给路径，都照样收下；网址没写全时先说明', async () => {
  const png = await sharp({ create: { width: 30, height: 40, channels: 3, background: '#24407a' } }).png().toBuffer();
  answer = () => Promise.resolve({ code: 200, body: { data: [{ b64_json: null, url: `data:image/png;base64,${png.toString('base64')}` }] } });
  await draw('careers', 1, env);
  expect(existsSync(`${DRAFTS}/careers/warrior.png`)).toBe(true);
  answer = () => Promise.resolve({ code: 200, body: { data: [{ b64_json: null, url: '/files/a.png' }] } });
  asked.length = 0;
  await draw('careers', 1, env);
  expect(asked.map((item) => item.url)).toEqual(['/v1/images/generations', '/files/a.png']);
  await expect(draw('careers', 1, { ...env, IMAGE_URL: '127.0.0.1/v1' })).rejects.toThrow('完整的网址');
});

it('一个人的成年像没画成，略过其余三张，接着画下一个人', async () => {
  const good = answer;
  answer = () => { answer = good; return Promise.resolve({ code: 429, body: { error: '慢些' } }); };
  await draw('people', 5, env);
  expect(asked).toHaveLength(2);
  expect(existsSync(`${DRAFTS}/people/person-02/adult.png`)).toBe(true);
});

it('验收页列出全部人物，不限套数，也认自己取的名字', () => {
  for (const set of ['person-41', 'old-fisher']) {
    mkdirSync(`${DRAFTS}/people/${set}`, { recursive: true });
    writeFileSync(`${DRAFTS}/people/${set}/adult.png`, '');
  }
  const page = readFileSync(imagePage(), 'utf8');
  for (const set of ['person-41', 'old-fisher']) expect(page).toContain(`people/${set}/adult，画稿`);
});

it('收图：坏文件只略过那一张，再花的图也压到 300 KB 以内，不在原地收', async () => {
  const run = (...args: string[]) => new Promise<{ code: number; said: string }>((done) => {
    execFile(process.execPath, [join(back, 'node_modules/tsx/dist/cli.mjs'), join(back, 'tools/images.ts'), ...args], { cwd: home }, (error, out, err) => { done({ code: error === null ? 0 : 1, said: out + err }); });
  });
  for (const dir of ['places', 'cover']) mkdirSync(`画稿/${dir}`, { recursive: true });
  const noise = (width: number, height: number) => sharp({ create: { width, height, channels: 3, background: '#888', noise: { type: 'gaussian', mean: 128, sigma: 60 } } }).png().toBuffer();
  const whole = await noise(1200, 500);
  writeFileSync('画稿/places/p1.png', whole.subarray(0, whole.length / 2));
  writeFileSync('画稿/places/._p2.png', '系统文件');
  writeFileSync('画稿/places/p2.PNG', whole);
  writeFileSync('画稿/places/p3.gif', '');
  writeFileSync('画稿/places/p2.jpg', whole);
  writeFileSync('画稿/cover/menu.png', await noise(1200, 1600));
  const { code, said } = await run('add', '画稿');
  expect(code).toBe(1);
  expect(said).toContain('略过 places/p1.png：不是能读懂的图像');
  expect(said).toContain('略过 places/p3.gif：只收');
  expect(said).toContain('略过 places/p2.jpg：与 places/p2.PNG 是同一个位置');
  expect(said).toContain('图像检查通过，共 2 张');
  expect(existsSync(resolve('content/images/places/p1.webp'))).toBe(false);
  writeFileSync('content/images/.DS_Store', '');
  expect((await run()).code).toBe(0);
  expect((await run('add', 'content/images')).said).toContain('移到别的文件夹');
  expect((await run('add', '画稿/places/p2.PNG')).said).toContain('没有文件夹');
});
