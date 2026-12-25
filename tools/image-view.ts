import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import { IMAGE_KINDS, type ImageKindId, STAGES } from '../src/ui/image-spec';
import { DRAFTS } from './image-auto';
import { HOME, wants, type Want } from './image-wants';

const escape = (text: string): string => text.replace(/[&<>"]/g, (char) => `&#${char.charCodeAt(0)};`);

/** 人物没有固定的套数，也可以自己取名，照文件夹里有的列。 */
function faces(): Pick<Want, 'file' | 'kind' | 'prompt'>[] {
  const sets = [HOME, DRAFTS].map((home) => `${home}/people`).filter((dir) => existsSync(dir)).flatMap((dir) => readdirSync(dir));
  return [...new Set(sets)].sort().flatMap((set) => Object.keys(STAGES).map((stage) => ({ file: `people/${set}/${stage}.png`, kind: 'people' as const, prompt: '' })));
}

/** 验收页：每个位置一格，有图看图，画稿标出来，缺的写着提示词。 */
export function imagePage(target = '.tmp/images.html'): string {
  const all = [...wants(undefined, 0, true), ...faces()].map((item) => {
    const done = `${HOME}/${item.file.replace(/\.png$/, '.webp')}`;
    const draft = `${DRAFTS}/${item.file}`;
    return { ...item, src: existsSync(done) ? done : existsSync(draft) ? draft : null, draft: !existsSync(done) };
  });
  const groups = (Object.keys(IMAGE_KINDS) as ImageKindId[]).map((kind) => {
    // 人物只列已经画了的。
    const items = all.filter((item) => item.kind === kind && (kind !== 'people' || item.src !== null));
    const { label, note, width, height } = IMAGE_KINDS[kind];
    return `<h2>${label}</h2><p>${note}。${width}×${height}，已收 ${items.filter((item) => item.src !== null && !item.draft).length} 张${kind === 'people' ? '' : `，共 ${items.length} 个位置`}。</p><div class="grid">${items.map((item) =>
      `<figure>${item.src === null ? `<p class="want">${escape(item.prompt)}</p>` : `<img loading="lazy" src="../${escape(item.src)}" alt="" style="aspect-ratio:${width}/${height}">`}<figcaption>${escape(item.file.replace(/\.png$/, ''))}${item.src !== null && item.draft ? '，画稿，还没有收' : ''}</figcaption></figure>`).join('')}</div>`;
  });
  mkdirSync('.tmp', { recursive: true });
  writeFileSync(target, `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>图像验收</title><style>
body{margin:2rem auto;max-width:75rem;padding:0 1rem;font:16px/1.7 sans-serif;color:#1f2a44;background:#f7f8fb}h2{margin:2.5rem 0 0}.grid{display:grid;grid-template-columns:repeat(auto-fill,minmax(17rem,1fr));gap:1.2rem}
figure{margin:0}img{width:100%;object-fit:cover;object-position:top;border-radius:4px;display:block}.want{margin:0;padding:.8rem;border:1px dashed #8a97b4;border-radius:4px;font-size:.8rem;max-height:11rem;overflow:auto}figcaption{font-size:.85rem;overflow-wrap:anywhere}
</style><h1>图像验收</h1><p>虚线框是还缺的，里面是提示词。</p>${groups.join('')}</html>`);
  return target;
}
