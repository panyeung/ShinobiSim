import type { Command } from './model';
import type { Page } from './store';

/** 入门的几步。学会一次就永远算学会，与哪个世界无关，因此存在本机偏好里，不进存档。 */
export interface Lesson { id: string; title: string; why: string; page: Page; go: string; by: readonly Command['type'][] }
export const LESSONS: readonly Lesson[] = [
  { id: 'who', title: '决定你是谁', why: '选一个人、从出生开始，或自己捏一个。直接过月就由默认的人继续。', page: 'home', go: '看看上面', by: ['selectStart', 'createProtagonist', 'observe'] },
  { id: 'train', title: '安排一次修习', why: '本领决定你能接什么合约、打得过谁、教得了谁。', page: 'skills', go: '去修行', by: ['train', 'requestLesson'] },
  { id: 'month', title: '过一个月', why: '安排好事情再推进时间。右上角的按钮随时可用，遇到要紧事会自己停下。', page: 'home', go: '用右上角的按钮', by: [] },
  { id: 'meet', title: '和身边的人相处', why: '点开一个同省的人。交情深了，对方会教你、帮你，也可能与你成家。', page: 'people', go: '去找人', by: ['spendTime'] },
  { id: 'work', title: '接一件合约', why: '钱和名声多半由此而来。有些要先走到发布的地方。', page: 'contracts', go: '去看合约', by: ['acceptContract'] },
  { id: 'travel', title: '出一次远门', why: '师父、合约、遗迹和仇家都散在各省。', page: 'map', go: '打开地图', by: ['travel', 'pursueContract'] },
  { id: 'spar', title: '找人切磋', why: '切磋不伤性命，可以试试自己的斤两，也能学着安排应对。', page: 'combat', go: '去交锋', by: ['fight'] },
  { id: 'choice', title: '替自己拿一次主意', why: '人生的岔路会自己找上门，出现在这一页。有些后果要过很多年才看得到。', page: 'home', go: '等它来', by: ['lifeChoice'] },
  { id: 'family', title: '看看谁会接着走下去', why: '你会老去。故事由继承人接着写，早些留意是谁。', page: 'family', go: '去看家族', by: [] },
];

/** 初次来到一页时的一句说明。 */
export const INTRO: Partial<Record<Page, string>> = {
  map: '点一个省份，看那里有谁、有什么，再决定要不要动身。',
  people: '点名字可以看资料、相处、请教或求亲。你只知道自己见过或听说的事。',
  skills: '选一门技能，安排几个月。跟着比你强的人学得更快。',
  contracts: '接下合约，做完领钱。灰色按钮下面写着还差什么。',
  combat: '先安排应对，再选对手。切磋点到为止，敌对交手会出人命。',
  family: '你的亲人、伴侣和继承顺序。你离开之后，由继承人接着走。',
  nations: '各国、定居点、机构与战争。有了公职，才能在这里发号施令。',
  mystery: '遗迹、异兽、契约与灵界。风险很大，先把本领练起来。',
  intel: '你相信的事，未必是真的。这里也可以切到全知视角。',
  chronicle: '发生过的事都记在这里，可以按人、按类翻找。',
  lore: '各地的风物人情。去过、做过、见过，才会知道得更多。',
  saves: '回到从前、另开一条分支，或把世界带走。',
  settings: '决定推进时为什么事停下，以及空闲时由谁替你安排。',
};

export const lessonsBy = (type: Command['type']): string[] => LESSONS.filter((item) => item.by.includes(type)).map((item) => item.id);
/** 接下来的几步：按顺序取还没学会的。 */
export const ahead = (learned: readonly string[], limit = 3): Lesson[] => LESSONS.filter((item) => !learned.includes(item.id)).slice(0, limit);
