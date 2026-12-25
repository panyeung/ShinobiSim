// 检查图像：npm run images。收进图像：npm run images -- add 文件夹。
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import sharp from 'sharp';
import { BASE } from '../src/engine/content';
import { LIFE } from '../src/engine/life';
import { LORE_DATA } from '../src/content/lore';
import { IMAGE_KINDS, imageIssues, type ImageKindId, MAX_BYTES } from '../src/ui/image-spec';

const HOME = 'content/images';
export const imageIds = {
  places: BASE.provinces.map((item) => item.id), events: LIFE.map((item) => item.id), clans: BASE.clans.map((item) => item.id), ruins: BASE.ruins.map((item) => item.id),
  creatures: BASE.creatures.map((item) => item.id), realms: BASE.realms.map((item) => item.id), artifacts: BASE.artifacts.map((item) => item.id), lore: LORE_DATA.map((item) => item.id),
};
const walk = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).flatMap((item) => (item.isDirectory() ? walk(join(dir, item.name)) : [join(dir, item.name)])).sort() : []);
const inside = (dir: string, file: string): string => relative(dir, file).split(sep).join('/');

async function check(): Promise<void> {
  let count = 0;
  let bad = 0;
  const people = new Map<string, string[]>();
  for (const file of walk(HOME)) {
    const path = inside(HOME, file);
    if (path === '.gitkeep') continue;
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
  if (!existsSync(from)) throw new Error(`没有文件夹 ${from}`);
  for (const file of walk(from).filter((name) => /\.(png|jpe?g|webp|avif)$/i.test(name))) {
    const path = inside(from, file).replace(/\.\w+$/, '.webp');
    const kind = path.split('/')[0] as ImageKindId;
    const size = Object.hasOwn(IMAGE_KINDS, kind) ? IMAGE_KINDS[kind] : { width: 1, height: 1 };
    const issues = imageIssues({ path, ...size, bytes: 0 }, imageIds);
    if (issues.length > 0) {
      console.log(`略过 ${inside(from, file)}：${issues.join('；')}`);
      process.exitCode = 1;
      continue;
    }
    const source = sharp(readFileSync(file)).rotate();
    const { width = 0, height = 0 } = await sharp(readFileSync(file)).metadata();
    if (Math.max(width, height) < Math.max(size.width, size.height)) console.log(`提醒 ${inside(from, file)}：只有 ${width}×${height}，放大后会模糊`);
    const target = join(HOME, path);
    mkdirSync(dirname(target), { recursive: true });
    for (const quality of [82, 70, 55, 40]) {
      await source.clone().resize({ width: size.width, height: size.height, fit: 'cover', position: kind === 'people' ? 'top' : 'centre' }).webp({ quality }).toFile(target);
      if (statSync(target).size <= MAX_BYTES) break;
    }
    console.log(`写入 ${target}，${Math.round(statSync(target).size / 1024)} KB`);
  }
  await check();
}

const [mode, from] = process.argv.slice(2);
if (mode === 'add' && from !== undefined) await add(from);
else if (mode === undefined) await check();
else {
  console.error('用法：npm run images，或 npm run images -- add 文件夹');
  process.exitCode = 1;
}
