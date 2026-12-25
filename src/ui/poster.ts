import type { Stitch } from './biography';
import { CANVAS, type Look } from './portrait';

const WIDE = 1080;
const EDGE = 96;
const DISPLAY = "'LXGW WenKai', 'Kaiti SC', STKaiti, KaiTi, BiauKai, serif";
const TEXT = "system-ui, 'PingFang SC', 'Hiragino Sans GB', 'Noto Sans SC', 'Microsoft YaHei', 'WenQuanYi Zen Hei', sans-serif";
const [CLOTH, THREAD, SOFT, YAMA] = ['#1d2f52', '#eef1ec', '#a9b6ca', '#edb02e'];
/** 不能出现在行首的标点。 */
const CLOSING = /^[，。、；：！？」』）》…]/;

/** 按宽度折行。标点不放在行首，数字与字母不拆开。 */
export function wrap(text: string, width: number, measure: (text: string) => number): string[] {
  const lines: string[] = [];
  let line = '';
  for (const piece of text.match(/[0-9A-Za-z.]+|[\s\S]/gu) ?? []) {
    if (line === '' || measure(line + piece) <= width || CLOSING.test(piece)) line += piece;
    else {
      lines.push(line.trimEnd());
      line = piece.trimStart();
    }
  }
  return line === '' ? lines : [...lines, line];
}

export interface Poster { name: string; years: string; paragraphs: string[]; thread: readonly Stitch[]; footer: string; doll: Look; face: string | null }

/** 右上角的木偶像：一块浅色布片，画法与页面上的 SVG 相同。 */
const PATCH = { left: WIDE - EDGE - 176, top: 70, width: 176, height: 214 } as const;
function drawDoll(pen: CanvasRenderingContext2D, { shapes, body }: Look): void {
  pen.fillStyle = '#dbe3ee';
  pen.fillRect(PATCH.left, PATCH.top, PATCH.width, PATCH.height);
  const scale = (PATCH.height - 24) / CANVAS.height;
  const inside = new Path2D(body);
  for (const { d, fill, stroke, width, dash, clip, at: [sx, sy, dx, dy] } of shapes) {
    pen.save();
    pen.lineCap = 'butt';
    pen.translate(PATCH.left + (PATCH.width - CANVAS.width * scale) / 2, PATCH.top + 12);
    pen.scale(scale, scale);
    if (clip) pen.clip(inside);
    pen.transform(sx, 0, 0, sy, dx, dy);
    const path = new Path2D(d);
    if (fill !== undefined) { pen.fillStyle = fill; pen.fill(path); }
    if (stroke !== undefined) { pen.strokeStyle = stroke; pen.lineWidth = width; pen.setLineDash([...(dash ?? [])]); pen.stroke(path); }
    pen.restore();
  }
}

async function drawFace(pen: CanvasRenderingContext2D, url: string): Promise<void> {
  const image = new Image();
  image.src = url;
  await image.decode();
  // 按布片的比例取图的上半部分。
  const width = Math.min(image.naturalWidth, (image.naturalHeight * PATCH.width) / PATCH.height);
  pen.drawImage(image, (image.naturalWidth - width) / 2, 0, width, (width * PATCH.height) / PATCH.width, PATCH.left, PATCH.top, PATCH.width, PATCH.height);
}

/** 把小传画成一张蓝染布面的图。全部在本机完成，不经过网络。 */
export async function poster({ name, years, paragraphs, thread, footer, doll, face }: Poster): Promise<Blob> {
  await document.fonts.ready;
  const canvas = document.createElement('canvas');
  const pen = canvas.getContext('2d')!;
  const inner = WIDE - EDGE * 2;
  pen.font = `34px ${TEXT}`;
  const blocks = paragraphs.map((text) => wrap(text, inner - 34, (part) => pen.measureText(part).width));
  const perRow = Math.floor((inner + 10) / 26);
  const rows = Math.ceil(thread.length / perRow);
  const top = 330 + rows * 44;
  canvas.width = WIDE;
  canvas.height = top + blocks.reduce((total, lines) => total + lines.length * 60 + 26, 0) + 150;
  pen.fillStyle = CLOTH;
  pen.fillRect(0, 0, WIDE, canvas.height);
  pen.strokeStyle = SOFT;
  pen.lineWidth = 4;
  pen.lineCap = 'round';
  pen.setLineDash([16, 14]);
  pen.strokeRect(38, 38, WIDE - 76, canvas.height - 76);
  pen.setLineDash([]);
  pen.textBaseline = 'alphabetic';
  pen.fillStyle = THREAD;
  pen.font = `600 92px ${DISPLAY}`;
  pen.fillText(name, EDGE, 190, inner - PATCH.width - 40);
  pen.fillStyle = SOFT;
  pen.font = `32px ${TEXT}`;
  pen.fillText(years, EDGE, 250, inner - PATCH.width - 40);
  if (face === null) drawDoll(pen, doll);
  else await drawFace(pen, face).catch(() => drawDoll(pen, doll));
  thread.forEach((kind, index) => {
    const x = EDGE + (index % perRow) * 26;
    const y = 312 + Math.floor(index / perRow) * 44;
    pen.strokeStyle = kind === 'choice' ? YAMA : kind === 'echo' ? THREAD : '#6f82a3';
    pen.lineWidth = 6;
    pen.beginPath();
    if (kind === 'plain') { pen.moveTo(x, y); pen.lineTo(x + 14, y); } else { pen.moveTo(x + 7, y - 12); pen.lineTo(x + 7, y + 12); }
    pen.stroke();
  });
  pen.font = `34px ${TEXT}`;
  pen.fillStyle = THREAD;
  let y = top + 30;
  for (const lines of blocks) {
    for (const line of lines) {
      pen.fillText(line, EDGE, y);
      y += 60;
    }
    y += 26;
  }
  pen.fillStyle = SOFT;
  pen.font = `28px ${DISPLAY}`;
  pen.fillText(footer, EDGE, canvas.height - 84, inner);
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob === null ? reject(new Error('图片没有生成')) : resolve(blob)), 'image/png'));
}
