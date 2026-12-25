import { existsSync } from 'node:fs';
import { SOUND_DATA } from '../src/content/sounds';
import { AUDIO_KINDS, type AudioKind, type Mood, MOOD_IDS, MOODS } from '../src/ui/audio-spec';
import { CUE_IDS, CUES } from '../src/ui/cues';

export const haveAudio = (kind: AudioKind, id: string): boolean => existsSync(`content/audio/${kind}/${id}.mp3`);

/** 每种情境的心绪与乐器，写进给音乐模型的说明。 */
const MUSIC: Record<Mood, string> = {
  menu: '像翻开一本旧册子，安静里有一点期待。尺八独奏的长音，衬着低音的筝，中间留出许多空白。',
  realm: '陌生而悠远，不吓人。磬和小钟的余音，极慢的笙，远处像风又像水的声响。',
  captive: '压抑，克制，时间过得很慢。低沉的琵琶单音，偶尔一下木头轻响，几乎没有旋律。',
  grief: '失去亲人之后的安静，不煽情。一把胡弓或尺八，旋律极简，句与句之间停得很久。',
  war: '远处的不安，不是战场的喧闹。太鼓低而稀疏，三味线短促地重复，力度始终收着。',
  spring: '化雪之后的清晨，轻而明亮。筝的分解和音，短笛偶尔应一句，速度从容。',
  summer: '闷热午后的一阵凉意，慵懒。三味线轻拨，风铃，低处一层很淡的长音。',
  autumn: '收获之后渐凉的傍晚，温和里带一点惆怅。尺八与筝一问一答，速度略慢。',
  winter: '雪夜围着炭火，极静。筝的高音稀疏地落下，低音拖得很长，几乎没有节拍。',
  calm: '平常的日子，做活、走路、喝茶都合适。筝与尺八，旋律平缓，不喜也不悲。',
};
const WORLD = '世界观是虚构的山村与忍者，气质像蓝染的粗布：素净，克制，有手工的痕迹。';
const NEVER = '不要人声、念白和歌词，不要模仿或引用任何现有的作品、作者或游戏。';

/** 每个还没有的文件一段。 */
export function audioPrompts(): string {
  const music = MOOD_IDS.filter((id) => !haveAudio('music', id)).map((id) => `文件 music/${id}.mp3，长 90 到 180 秒，${AUDIO_KINDS.music.bytes / 1024 / 1024} MB 以内
游戏的背景音乐，用在：${MOODS[id].note}。${MUSIC[id]}${WORLD}只用原声乐器，音量平稳，没有突然的强音，不抢读文字的注意。要能无缝循环：结尾回到开头的调子、速度和力度，不渐弱收尾，头尾不留空白。${NEVER}`);
  const cues = CUE_IDS.filter((id) => !haveAudio('cues', id)).map((id) => {
    const seconds = Math.max(...SOUND_DATA[id].layers.map((layer) => layer.at + layer.length)) / 1000;
    return `文件 cues/${id}.mp3，长约 ${seconds.toFixed(1)} 秒，最长 ${AUDIO_KINDS.cues.to} 秒，${AUDIO_KINDS.cues.bytes / 1024} KB 以内
游戏的提示声，用在：${CUES[id].note}。听感：${SOUND_DATA[id].note}。${WORLD}单独一个声音，用木、竹、纸、铜、皮鼓、琴弦这类真实的东西发出，开头立刻响起，没有空白，尾音自然消失。不要电子游戏机的声音，不要背景音乐和环境杂音。${NEVER}`;
  });
  return [...music, ...cues].join('\n\n');
}
