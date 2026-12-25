// 检查声音文件：npm run audio。收进声音文件：npm run audio -- add 文件夹。
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { type AudioKind, limitIssues, type Mp3, pathIssues, soundHints } from '../src/ui/audio-spec';
import { otherFormat, readMp3 } from './mp3';

const HOME = 'content/audio';
/** 以点开头的是系统留下的文件，不看。 */
const walk = (dir: string): string[] => (existsSync(dir) ? readdirSync(dir, { withFileTypes: true }).filter((item) => !item.name.startsWith('.')).flatMap((item) => (item.isDirectory() ? walk(join(dir, item.name)) : [join(dir, item.name)])).sort() : []);
const inside = (dir: string, file: string): string => relative(dir, file).split(sep).join('/');

interface Look { issues: string[]; hints: string[]; sound: Mp3 | null; bytes: number }
/** 一个文件的全部问题。 */
function look(path: string, file: string): Look {
  const data = readFileSync(file);
  const issues = pathIssues(path);
  const sound = readMp3(data);
  const other = otherFormat(data);
  if (other !== null || sound === null) issues.push(other === null ? '不是能读懂的 MP3，请重新导出成 mp3' : `实际是 ${other} 文件，请在制作它的软件里导出成 mp3`);
  else {
    if (!/\.mp3$/iu.test(path)) issues.push('扩展名要写成 .mp3');
    const kind = path.split('/')[0];
    if (kind === 'cues' || kind === 'music') issues.push(...limitIssues(kind satisfies AudioKind, sound, data.length));
  }
  return { issues, hints: issues.length > 0 || sound === null ? [] : soundHints(sound), sound, bytes: data.length };
}
const about = ({ sound, bytes }: Look): string => `${sound!.seconds.toFixed(1)} 秒，${sound!.rate} 赫兹，${sound!.kbps} kbps，${Math.ceil(bytes / 1024)} KB`;

function check(): void {
  const files = walk(HOME);
  let bad = 0;
  for (const file of files) {
    const path = inside(HOME, file);
    const found = look(path, file);
    if (found.issues.length === 0 && !path.endsWith('.mp3')) found.issues.push('扩展名要用小写的 .mp3');
    for (const issue of found.issues) console.log(`错误 ${HOME}/${path}：${issue}`);
    for (const hint of found.hints) console.log(`提醒 ${HOME}/${path}：${hint}`);
    bad += found.issues.length;
  }
  if (bad > 0) {
    console.log(`共 ${bad} 处错误。`);
    process.exitCode = 1;
  } else console.log(`声音文件检查通过，共 ${files.length} 个。`);
}

/** 原样抄进来，不改动声音。有问题的不收。 */
function add(from: string): void {
  if (!existsSync(from) || !statSync(from).isDirectory()) {
    console.error(`没有文件夹 ${from}`);
    process.exitCode = 1;
    return;
  }
  const files = walk(from);
  if (files.length === 0) {
    console.log(`${from} 里没有文件。提示声放在它的 cues 文件夹，音乐放在 music 文件夹。`);
    process.exitCode = 1;
  }
  for (const file of files) {
    const path = inside(from, file);
    const found = look(path, file);
    if (found.issues.length > 0) {
      console.log(`略过 ${path}：${found.issues.join('；')}`);
      process.exitCode = 1;
      continue;
    }
    const target = join(HOME, path.replace(/\.mp3$/iu, '.mp3'));
    mkdirSync(dirname(target), { recursive: true });
    copyFileSync(file, target);
    console.log(`写入 ${target}，${about(found)}`);
  }
  check();
}

const [mode, from] = process.argv.slice(2);
if (mode === 'add' && from !== undefined) add(from);
else if (mode === undefined) check();
else {
  console.error('用法：npm run audio，或 npm run audio -- add 文件夹');
  process.exitCode = 1;
}
