import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import sharp from 'sharp';
import { HOME, wants, type Want } from './image-wants';

/** 画稿先放在这里，自己看过再收进来。 */
export const DRAFTS = '.tmp/images';

/** 按比例挑一个模型支持的尺寸。IMAGE_SIZES 依次写方、横、竖。 */
export function sizeFor({ width, height }: Pick<Want, 'width' | 'height'>, sizes = '1024x1024,1536x1024,1024x1536'): string {
  const list = sizes.split(',').map((item) => item.trim());
  if (list.length !== 3 || !list.every((item) => /^\d+x\d+$/.test(item))) throw new Error('IMAGE_SIZES 要依次写方、横、竖三个尺寸，例如 1024x1024,1536x1024,1024x1536');
  return list[width === height ? 0 : width > height ? 1 : 2];
}

/** 有的服务两项都写，没有的那一项是 null。 */
interface Reply { data?: { b64_json?: string | null; url?: string | null }[] }
async function picture(reply: Response): Promise<Buffer> {
  if (!reply.ok) throw new Error(`图像服务回答 ${reply.status}：${(await reply.text()).slice(0, 300)}`);
  let data: Reply | null;
  try {
    data = (await reply.json()) as Reply | null;
  } catch {
    throw new Error('图像服务的回答不是 JSON，看看 IMAGE_URL 写对没有，结尾常要带 /v1');
  }
  const item = data?.data?.[0];
  if (item?.b64_json) return Buffer.from(item.b64_json.replace(/^data:[^,]*,/, ''), 'base64');
  if (!item?.url) throw new Error('图像服务没有给出图');
  // 有的服务只给出路径，不带域名。
  const file = await fetch(new URL(item.url, reply.url), { signal: AbortSignal.timeout(120_000) });
  if (!file.ok) throw new Error(`下载画好的图失败：${file.status}`);
  return Buffer.from(await file.arrayBuffer());
}

/** 参考图可能已经收进来，也可能还是画稿。 */
const reference = (path: string): string | undefined => [`${HOME}/${path}.webp`, `${DRAFTS}/${path}.png`].find((file) => existsSync(file));

async function one(item: Want, env: NodeJS.ProcessEnv): Promise<Buffer> {
  const { IMAGE_URL, IMAGE_MODEL, IMAGE_KEY, IMAGE_SIZES } = env;
  const base = IMAGE_URL!.replace(/\/+$/, '');
  const auth: Record<string, string> = !IMAGE_KEY ? {} : { authorization: `Bearer ${IMAGE_KEY}` };
  const body = { model: IMAGE_MODEL!, prompt: item.prompt, size: sizeFor(item, IMAGE_SIZES), n: 1 };
  const signal = AbortSignal.timeout(300_000);
  if (item.refer === undefined) return picture(await fetch(`${base}/images/generations`, { method: 'POST', headers: { 'content-type': 'application/json', ...auth }, body: JSON.stringify(body), signal }));
  const source = reference(item.refer)!;
  const form = new FormData();
  for (const [key, value] of Object.entries(body)) form.set(key, String(value));
  form.set('image', new Blob([new Uint8Array(await sharp(readFileSync(source)).png().toBuffer())], { type: 'image/png' }), 'reference.png');
  return picture(await fetch(`${base}/images/edits`, { method: 'POST', headers: auth, body: form, signal }));
}

/** 一张一张画，画过的跳过，断了可以接着来。连着失败三张就停，免得白花钱。 */
export async function draw(kind: string, limit = 4, env: NodeJS.ProcessEnv = process.env): Promise<void> {
  if (!env.IMAGE_URL || !env.IMAGE_MODEL) throw new Error('先设好环境变量 IMAGE_URL 与 IMAGE_MODEL，见 docs/IMAGES.md');
  if (!/^https?:\/\/./i.test(env.IMAGE_URL)) throw new Error(`IMAGE_URL 要写完整的网址，以 https:// 或 http:// 开头，现在是 ${env.IMAGE_URL}`);
  const missing = wants(kind, kind === 'people' ? Math.ceil(limit / 4) + 200 : undefined).filter((item) => !existsSync(join(DRAFTS, item.file)));
  const todo = missing.slice(0, limit);
  let done = 0;
  let misses = 0;
  for (const item of todo) {
    // 成年的那张没画成，其余几张就画不了。没有花钱，不算失败，接着画下一个人。
    if (item.refer !== undefined && reference(item.refer) === undefined) {
      process.exitCode = 1;
      console.log(`略过 ${item.file}：还没有参考图 ${item.refer}`);
      continue;
    }
    try {
      // 重新编码一遍，确认真的是图，再落盘。
      const image = await sharp(await one(item, env)).png().toBuffer();
      const target = join(DRAFTS, item.file);
      mkdirSync(dirname(target), { recursive: true });
      writeFileSync(target, image);
      done += 1;
      misses = 0;
      console.log(`画好 ${target}`);
    } catch (error) {
      misses += 1;
      process.exitCode = 1;
      console.log(`没画成 ${item.file}：${(error as Error).message}`);
      if (misses === 3) {
        console.log('连着三张没画成，先停下。');
        break;
      }
    }
  }
  console.log(todo.length === 0 ? `没有要画的。画稿在 ${DRAFTS}/` : `画好 ${done} 张。看过之后收进来：npm run images -- add ${DRAFTS}`);
}
