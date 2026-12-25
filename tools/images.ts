// 检查图像：npm run images。其余用法见 docs/IMAGES.md：list、auto、view、add。
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import sharp from 'sharp';
import { IMAGE_KINDS, imageIssues, type ImageKindId, MAX_BYTES } from '../src/ui/image-spec';
import { draw } from './image-auto';
import { imageIds } from './image-ids';
import { imagePage } from './image-view';
import { HOME, wants } from './image-wants';

/** 以点开头的和 Thumbs.db 是系统留下的文件，不看。 */
const walk = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((item) => !item.name.startsWith('.') && item.name !== 'Thumbs.db').flatMap((item) => (item.isDirectory() ? walk(join(dir, item.name)) : [join(dir, item.name)])).sort() : []);
const inside = (dir: string, file: string): string => relative(dir, file).split(sep).join('/');

async function check(): Promise<void> {
  let count = 0;
  let bad = 0;
  const people = new Map<string, string[]>();
  for (const file of walk(HOME)) {
    const path = inside(HOME, file);
    if (path === 'look.txt') continue;
    count += 1;
    let issues: string[];
    try {
      const { width, height, format } = await sharp(file).metadata();
      issues = imageIssues({ path, width: width!, height: height!, bytes: statSync(file).size }, imageIds);
      if (path.endsWith('.webp') && format !== 'webp') issues.push(`扩展名是 webp，实际是 ${format}`);
    } catch {
      issues = ['不是能读懂的图像'];
    }
    const [kind, set, stage] = path.split('/');
    if (kind === 'people' && stage !== undefined) people.set(set, [...(people.get(set) ?? []), stage]);
    for (const issue of issues) console.log(`错误 ${HOME}/${path}：${issue}`);
    bad += issues.length;
  }
  for (const [set, stages] of people) if (!stages.includes('adult.webp')) {
    console.log(`错误 ${HOME}/people/${set}：缺少 adult.webp`);
    bad += 1;
  }
  if (bad > 0) {
    console.log(`共 ${bad} 处错误。`);
    process.exitCode = 1;
  } else console.log(`图像检查通过，共 ${count} 张。`);
}

/** 裁到合适的比例，缩小，转成 webp，并去掉拍摄信息。人物靠上裁，免得裁掉头。 */
async function add(from: string): Promise<void> {
  if (!existsSync(from) || !statSync(from).isDirectory()) throw new Error(`没有文件夹 ${from}`);
  // 在原地收，原图会留下来一直报错，已经收好的又会再压一遍。
  if (`${resolve(from)}${sep}`.startsWith(`${resolve(HOME)}${sep}`)) throw new Error(`${HOME} 是收好的图放的地方。把还没有转换的图移到别的文件夹，再从那里收`);
  const files = walk(from);
  if (files.length === 0) {
    console.log(`${from} 里没有图。`);
    process.exitCode = 1;
  }
  const taken = new Map<string, string>();
  for (const file of files) {
    if (!/\.(png|jpe?g|webp|avif)$/i.test(file)) {
      console.log(`略过 ${inside(from, file)}：只收 png、jpg、webp、avif`);
      process.exitCode = 1;
      continue;
    }
    const path = inside(from, file).replace(/\.\w+$/, '.webp');
    if (taken.has(path)) {
      console.log(`略过 ${inside(from, file)}：与 ${taken.get(path)!} 是同一个位置，只留一张再收`);
      process.exitCode = 1;
      continue;
    }
    taken.set(path, inside(from, file));
    const kind = path.split('/')[0] as ImageKindId;
    const size = Object.hasOwn(IMAGE_KINDS, kind) ? IMAGE_KINDS[kind] : { width: 1, height: 1 };
    const issues = imageIssues({ path, ...size, bytes: 0 }, imageIds);
    if (issues.length > 0) {
      console.log(`略过 ${inside(from, file)}：${issues.join('；')}`);
      process.exitCode = 1;
      continue;
    }
    let image = Buffer.alloc(0);
    let width: number;
    let height: number;
    try {
      const source = sharp(readFileSync(file)).rotate();
      ({ width = 0, height = 0 } = await sharp(readFileSync(file)).metadata());
      for (const quality of [82, 70, 55, 40, 25, 10, 1]) {
        image = await source.clone().resize({ width: size.width, height: size.height, fit: 'cover', position: kind === 'people' ? 'top' : 'centre' }).webp({ quality }).toBuffer();
        if (image.length <= MAX_BYTES) break;
      }
    } catch {
      console.log(`略过 ${inside(from, file)}：不是能读懂的图像，或者没有下载完整`);
      process.exitCode = 1;
      continue;
    }
    if (Math.max(width, height) < Math.max(size.width, size.height)) console.log(`提醒 ${inside(from, file)}：只有 ${width}×${height}，放大后会模糊`);
    const target = join(HOME, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, image);
    console.log(`写入 ${target}，${Math.ceil(image.length / 1024)} KB`);
  }
  await check();
}

const [mode, first, ...rest] = process.argv.slice(2);
const count = rest[0] === undefined ? undefined : Number(rest[0]);
try {
  if (rest.length > 1 || (count !== undefined && !(Number.isInteger(count) && count > 0))) throw new Error('件数要写成大于零的整数');
  if (mode === undefined) await check();
  else if (mode === 'add' && first !== undefined) await add(first);
  // 一行一张，供脚本读取。
  else if (mode === 'list') for (const item of wants(first, count)) console.log(JSON.stringify(item));
  else if (mode === 'auto' && first !== undefined) await draw(first, count);
  else if (mode === 'view') console.log(`写入 ${imagePage()}，用浏览器打开`);
  else throw new Error(['用法：', 'npm run images                      检查', 'npm run -s images -- list [种类]    待画清单，一行一张', 'npm run images -- auto 种类 [张数]  请图像模型画', 'npm run images -- add 文件夹        收进来', 'npm run images -- view              验收页'].join('\n'));
} catch (error) {
  console.error((error as Error).message);
  process.exitCode = 1;
}
