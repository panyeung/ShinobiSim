import type { Axis, Relation, Skill } from './types';

/**
 * 人生事件的内容。文字里可用 {me}（经历此事的人）、{other}（牵涉的人）、{from}（留下这段往事的先人）。
 * 正文与选项对着玩家说话，past 与回响用第三人称，写进编年史。
 */
export interface LifeEffects {
  temper?: Partial<Record<Axis, number>>;
  /** 名声增减。 */
  renown?: number;
  /** 我对对方、对方对我。对方已故时不生效。 */
  mine?: Partial<Relation>;
  theirs?: Partial<Relation>;
  /** 正数是付出，负数是得到；付出方不够时有多少给多少。 */
  coins?: { with: 'other' | 'town'; pay: number };
  energy?: number;
  hurt?: number;
  stress?: number;
  /** best 是自己最好的技能，theirs 是对方最好的技能。 */
  xp?: { skill: Skill | 'best' | 'theirs'; amount: number };
  /** 对方在我最好的技能上长进。 */
  teach?: number;
  /** 对方恢复生命。 */
  care?: number;
  otherTemper?: Partial<Record<Axis, number>>;
  /** 结为师徒：master 是对方作我师父，pupil 是对方作我弟子。 */
  bond?: 'master' | 'pupil';
  /** 我恢复生命。 */
  heal?: number;
  /** 与对方结为伴侣。只能由受控角色亲自决定。 */
  wed?: true;
  /** 停下手头的事，休养若干月。 */
  mourn?: number;
  /** 与所有人的怨怼减半，双向。 */
  reconcile?: true;
}

export interface Echo {
  /** 选择之后 after 至 after + spread 个月之间发生。 */
  after: number;
  spread: number;
  text: string;
  effects: LifeEffects;
  /** 不是一句话，而是引出另一件要决定的事。 */
  next?: string;
  /** 对方已故时改用这一段；没有则不再发生。 */
  alone?: { text: string; effects: LifeEffects };
  /** 当事人先去世时，由继承人遇到。 */
  legacy?: string;
  /** 只在两人仍是伴侣时发生。 */
  partner?: true;
  /** 与当初牵涉的人无关。 */
  aside?: true;
}

export interface LifeOption {
  id: string;
  label: string;
  past: string;
  /** 旁人对受控角色这样做时，改为请受控角色回应这一件事，由回应决定后果。 */
  reply?: string;
  /** 旁人对受控角色这样做时，无须回应，照常发生。两者都没有则作罢。 */
  quiet?: true;
  /** 旁人按性格选择时的倾向。 */
  lean: Partial<Record<Axis, number>>;
  effects: LifeEffects;
  echo?: Echo;
}

export const CASTS = ['child_nearby', 'master', 'own_child', 'fallen', 'enemy', 'pupil', 'neighbour', 'friend', 'successor'] as const;
export type Cast = (typeof CASTS)[number];

export interface LifeDef {
  id: string;
  title: string;
  body: string;
  /** stage 到了年纪就可能遇到；moment 由某件事当场引出；chain 只由回响引出；visit 由旁人找上受控角色。 */
  kind: 'stage' | 'moment' | 'chain' | 'visit';
  from: number;
  to: number;
  /** null 表示一生一次，否则是再次遇到前至少相隔的月数。 */
  every: number | null;
  cast: Cast | null;
  /** 牵涉的人已经去世（丧亲）。 */
  dead?: true;
  /** 名声的绝对值至少要有这么多。 */
  known?: number;
  options: LifeOption[];
}

const EVER = 9999;
/** 每人最多记住这么多次选择。 */
export const MAX_MARKS = 40;

export const LIFE: readonly LifeDef[] = [
  {
    id: 'cornered', title: '被围住的孩子', kind: 'stage', from: 84, to: 143, every: null, cast: 'child_nearby',
    body: '{other}被几个大孩子堵在墙角。旁边的人都看见了，没有人出声。',
    options: [
      {
        reply: 'rescued', id: 'stand', label: '站出去', past: '{me}站了出去，替{other}挨了几下。', lean: { empathy: 1500, caution: -1500 },
        effects: { hurt: 200, renown: 15, temper: { empathy: 300, caution: -300 }, mine: { affection: 500 }, theirs: { trust: 1500, affection: 1200, obligation: 1500 } },
        echo: {
          after: 120, spread: 120, text: '{other}还记得小时候墙角那件事，带着谢礼来看{me}。', legacy: '{other}带着谢礼来看{me}，说小时候欠{from}一份情。',
          effects: { coins: { with: 'other', pay: -4 }, renown: 25, mine: { trust: 1500, affection: 800 }, theirs: { trust: 500, affection: 500 } },
        },
      },
      {
        quiet: true, id: 'fetch', label: '去叫大人', past: '{me}跑去叫来大人，替{other}解了围。', lean: { caution: 1500, loyalty: 500 },
        effects: { temper: { caution: 300 }, theirs: { trust: 500, affection: -200 } },
      },
      {
        quiet: true, id: 'leave', label: '装作没看见', past: '{me}低头走开，没有理会被围住的{other}。', lean: { empathy: -1500, caution: 500 },
        effects: { stress: 60, temper: { empathy: -300 }, theirs: { trust: -800, rivalry: 800 } },
        echo: { after: 120, spread: 120, text: '酒席上，{other}当众说起{me}小时候袖手旁观的事。', effects: { renown: -40, stress: 80, theirs: { rivalry: 800 } } },
      },
    ],
  },
  {
    id: 'calling', title: '长大想做什么', kind: 'stage', from: 96, to: 167, every: null, cast: null,
    body: '大人们闲谈时问起你：长大想做什么？问的人未必当真，你却想了一夜。',
    options: [
      {
        id: 'strength', label: '做练武场上最强的人', past: '{me}说长大要做练武场上最强的人。', lean: { ambition: 1200, caution: -600 },
        effects: { xp: { skill: 'taijutsu', amount: 80 }, temper: { ambition: 300 } },
        echo: { after: 120, spread: 60, text: '{me}想起小时候说过要做最强的人，重新拾起当年的早课。', effects: { xp: { skill: 'taijutsu', amount: 150 }, stress: 40 } },
      },
      {
        id: 'books', label: '把天下的书读完', past: '{me}说长大要把天下的书读完。', lean: { curiosity: 1300 },
        effects: { xp: { skill: 'scholarship', amount: 80 }, temper: { curiosity: 300 } },
        echo: { after: 120, spread: 60, text: '{me}翻出小时候抄过的书页，又读了下去。', effects: { xp: { skill: 'scholarship', amount: 150 }, stress: -40 } },
      },
      {
        id: 'healing', label: '让生病的人好起来', past: '{me}说长大要让生病的人好起来。', lean: { empathy: 1300 },
        effects: { xp: { skill: 'medicine', amount: 80 }, temper: { empathy: 300 } },
        echo: { after: 120, spread: 60, text: '{me}又开始辨认草药，和小时候说过的一样。', effects: { xp: { skill: 'medicine', amount: 150 }, stress: -40 } },
      },
      {
        id: 'trade', label: '学一门养家的手艺', past: '{me}说长大要学一门养家的手艺。', lean: { caution: 1000, loyalty: 600 },
        effects: { xp: { skill: 'craft', amount: 80 }, temper: { loyalty: 200, caution: 200 } },
        echo: { after: 120, spread: 60, text: '{me}修好了家里的旧物件，手艺比小时候想的还要好。', effects: { xp: { skill: 'craft', amount: 150 }, stress: -40 } },
      },
    ],
  },
  {
    id: 'apprentice', title: '拜师', kind: 'stage', from: 132, to: 239, every: null, cast: 'master',
    body: '{other}看你练了几天，开口说愿意教你。条件是行拜师礼：日后师门有难处，你不能推辞。',
    options: [
      {
        reply: 'pupil', id: 'bow', label: '行拜师礼', past: '{me}向{other}行了拜师礼。', lean: { loyalty: 1500 },
        effects: { bond: 'master', xp: { skill: 'theirs', amount: 160 }, temper: { loyalty: 300 }, mine: { trust: 1500, affection: 500, obligation: 3000 }, theirs: { trust: 1500, affection: 1000 } },
        echo: {
          after: 96, spread: 96, text: '', effects: {}, next: 'summons',
          alone: { text: '{me}发觉自己说话的口气越来越像师父{other}，愣了很久。', effects: { stress: -60, temper: { loyalty: 200 } } },
        },
      },
      {
        id: 'fee', label: '帮工抵学费，只学不拜', past: '{me}在{other}那里帮工学艺，没有行拜师礼。', lean: { caution: 1200 },
        effects: { energy: 300, xp: { skill: 'theirs', amount: 100 }, temper: { caution: 200 }, theirs: { trust: 200 } },
      },
      {
        id: 'alone', label: '谢绝，自己摸索', past: '{me}谢绝了{other}，打算自己摸索。', lean: { ambition: 700, curiosity: 900, loyalty: -900 },
        effects: { xp: { skill: 'best', amount: 60 }, temper: { curiosity: 300, loyalty: -200 }, theirs: { trust: -500 } },
        echo: { after: 120, spread: 60, aside: true, text: '{me}独自琢磨出的路数渐渐成形，有人开始打听师承。', effects: { xp: { skill: 'best', amount: 120 }, renown: 30 } },
      },
    ],
  },
  {
    id: 'summons', title: '师门来信', kind: 'chain', from: 0, to: EVER, every: null, cast: null,
    body: '师父{other}托人带话来：身子大不如前，手头也紧，问你能不能帮一把。当年你行过拜师礼。',
    options: [
      {
        id: 'go', label: '放下手头的事去照应', past: '{me}去照应师父{other}，了却当年的承诺。', lean: { loyalty: 1500, empathy: 800 },
        effects: { energy: 350, care: 200, renown: 40, temper: { empathy: 200 }, mine: { obligation: -3000 }, theirs: { trust: 1000, affection: 1500 } },
      },
      {
        id: 'send', label: '托人捎两枚钱过去', past: '{me}托人给师父{other}捎去了钱。', lean: { caution: 900 },
        effects: { coins: { with: 'other', pay: 2 }, renown: 10, mine: { obligation: -1500 }, theirs: { trust: 300 } },
      },
      {
        id: 'refuse', label: '推说抽不开身', past: '{me}推说抽不开身，没有去看师父{other}。', lean: { ambition: 900, loyalty: -1500 },
        effects: { xp: { skill: 'best', amount: 60 }, stress: 60, renown: -40, temper: { loyalty: -300, ambition: 200 }, theirs: { trust: -3000, affection: -1500 } },
        echo: {
          after: 36, spread: 48, text: '有人替{other}抱不平，说{me}学成之后就忘了师门。', effects: { renown: -40, stress: 60 },
          alone: { text: '{me}听说师父{other}临终前还提起过自己。', effects: { stress: 200, temper: { empathy: 200 } } },
        },
      },
    ],
  },
  {
    id: 'overpaid', title: '多付的酬金', kind: 'moment', from: 144, to: EVER, every: null, cast: null,
    body: '合约交了差。临走时你数了数，账房多付了三枚钱币，对方还没有发觉。',
    options: [
      {
        id: 'return', label: '当场退回去', past: '{me}把账房多付的钱退了回去。', lean: { loyalty: 1300 },
        effects: { renown: 20, temper: { loyalty: 300 } },
        echo: { after: 36, spread: 48, text: '那位账房还记得{me}退回过多付的钱，托人送来一份谢礼。', effects: { coins: { with: 'town', pay: -4 }, renown: 20 } },
      },
      {
        id: 'keep', label: '悄悄收下', past: '{me}收下了账房多付的钱，没有声张。', lean: { loyalty: -1500, ambition: 600 },
        effects: { coins: { with: 'town', pay: -3 }, temper: { loyalty: -200, ambition: 100 } },
        echo: { after: 24, spread: 60, text: '旧账翻了出来，人们知道了{me}当年多拿过钱。', effects: { coins: { with: 'town', pay: 3 }, renown: -60 } },
      },
      {
        id: 'treat', label: '拿去请同行喝一顿', past: '{me}用多得的钱请同行喝了一顿。', lean: { empathy: 500, caution: -1100 },
        effects: { stress: -120, renown: 5, temper: { caution: -200 } },
      },
    ],
  },
  {
    id: 'bereaved', title: '丧亲', kind: 'moment', from: 72, to: EVER, every: 24, cast: null, dead: true,
    body: '{other}走了。用过的东西还摆在原处，来吊唁的人渐渐散了。',
    options: [
      {
        id: 'mourn', label: '守丧三个月', past: '{me}为{other}守丧三个月。', lean: { loyalty: 700, empathy: 900 },
        effects: { mourn: 3, stress: -250, renown: 10, temper: { empathy: 200 } },
      },
      {
        id: 'work', label: '照常做事', past: '{me}没有停下手里的事，像是什么也没有发生。', lean: { ambition: 1200, empathy: -600 },
        effects: { xp: { skill: 'best', amount: 80 }, stress: 120, temper: { ambition: 200, empathy: -200 } },
        echo: { after: 12, spread: 36, text: '{me}在路上看见一个像{other}的背影，在原地站了很久。', effects: { stress: 200, temper: { empathy: 200 } } },
      },
      {
        id: 'carry', label: '接过没做完的事', past: '{me}接过了{other}没做完的事。', lean: { loyalty: 1400, caution: -300 },
        effects: { energy: 250, stress: 40, renown: 15, temper: { loyalty: 300 } },
        echo: { after: 48, spread: 72, text: '人们说，{me}做事的样子越来越像{other}。', effects: { renown: 40, stress: -150 } },
      },
    ],
  },
  {
    id: 'newlywed', title: '新婚', kind: 'moment', from: 216, to: EVER, every: 12, cast: null,
    body: '婚事办完，客人散尽。{other}问：往后的日子，你想怎么过？',
    options: [
      {
        id: 'home', label: '守在一处', past: '{me}答应{other}，往后守在一处。', lean: { loyalty: 1200, ambition: -500 },
        effects: { stress: -150, temper: { loyalty: 300, ambition: -300 }, mine: { affection: 800 }, theirs: { affection: 1200, trust: 800 } },
        echo: { after: 96, spread: 48, partner: true, text: '{me}和{other}相伴多年，不必开口也知道对方要说什么。', effects: { stress: -150, mine: { affection: 800, trust: 800 }, theirs: { affection: 800, trust: 800 } } },
      },
      {
        id: 'road', label: '一起出去闯', past: '{me}和{other}说好，要一起出去闯。', lean: { curiosity: 1300, caution: -700 },
        effects: { energy: 300, temper: { curiosity: 300, caution: -200 }, mine: { trust: 800 }, theirs: { trust: 1200, affection: 400 } },
        echo: { after: 72, spread: 60, partner: true, text: '{me}和{other}说起早年一同闯荡的日子，笑得停不下来。', effects: { renown: 20, stress: -120, mine: { affection: 600 }, theirs: { affection: 800 } } },
      },
      {
        id: 'apart', label: '各忙各的，互不拖累', past: '{me}和{other}约定各忙各的。', lean: { ambition: 1300, loyalty: -600 },
        effects: { xp: { skill: 'best', amount: 80 }, temper: { ambition: 300 }, theirs: { affection: -800 } },
        echo: { after: 60, spread: 60, partner: true, text: '{other}对{me}说，这些年像是一个人过来的。', effects: { stress: 80, theirs: { affection: -1200, trust: -500 } } },
      },
    ],
  },
  {
    id: 'parent', title: '学你说话的孩子', kind: 'stage', from: 216, to: EVER, every: 72, cast: 'own_child',
    body: '{other}到了学大人说话的年纪，一举一动都像你。该怎么教？',
    options: [
      {
        reply: 'scolded', id: 'strict', label: '从严管教', past: '{me}对{other}管教很严。', lean: { ambition: 1200, empathy: -600 },
        effects: { teach: 80, otherTemper: { ambition: 300 }, theirs: { trust: 300, affection: -1200, fear: 800 } },
        echo: { after: 120, spread: 60, text: '{other}说，当年的严格没有白费，只是那时很怕{me}。', effects: { stress: 40, theirs: { trust: 1500, fear: -400 } } },
      },
      {
        id: 'free', label: '由着性子来', past: '{me}由着{other}的性子来。', lean: { curiosity: 1200, ambition: -300 },
        effects: { otherTemper: { curiosity: 400, loyalty: -200 }, theirs: { affection: 1000 } },
        echo: { after: 120, spread: 60, text: '{other}做了一件出格的事，回头对{me}说：是你教我不要怕的。', effects: { renown: -15, stress: -60, theirs: { affection: 800, trust: 800 } } },
      },
      {
        reply: 'outing', id: 'time', label: '推掉别的事多陪陪', past: '{me}推掉别的事，常陪着{other}。', lean: { empathy: 1400 },
        effects: { energy: 300, stress: -80, otherTemper: { empathy: 300 }, mine: { affection: 500 }, theirs: { affection: 1800, trust: 1500 } },
        echo: { after: 120, spread: 60, text: '{other}长大后仍常来看{me}，一坐就是半天。', effects: { stress: -150, theirs: { affection: 500 } } },
      },
    ],
  },
  {
    id: 'roadside', title: '路边的人', kind: 'stage', from: 192, to: EVER, every: 144, cast: 'fallen',
    body: '{other}倒在路边，情形不妙。你们素无来往，天色也不早了。',
    options: [
      {
        reply: 'tended', id: 'tend', label: '停下来照料', past: '{me}在路边照料了素不相识的{other}。', lean: { empathy: 1600 },
        effects: { energy: 250, care: 250, renown: 20, temper: { empathy: 200 }, theirs: { trust: 1500, affection: 800, obligation: 2500 } },
        echo: {
          after: 60, spread: 120, text: '{other}登门道谢，说这条命是{me}捡回来的。', legacy: '{other}登门向{me}道谢，说{from}当年在路边救过自己。',
          effects: { coins: { with: 'other', pay: -5 }, renown: 30, mine: { trust: 1500 }, theirs: { trust: 1000, affection: 500 } },
        },
      },
      {
        quiet: true, id: 'coins', label: '留下两枚钱', past: '{me}给倒在路边的{other}留下两枚钱，继续赶路。', lean: { caution: 800, empathy: 300 },
        effects: { coins: { with: 'other', pay: 2 }, theirs: { trust: 400, obligation: 800 } },
      },
      {
        quiet: true, id: 'pass', label: '当作没看见', past: '{me}从倒在路边的{other}身旁走了过去。', lean: { empathy: -1600 },
        effects: { stress: 40, temper: { empathy: -200 }, theirs: { trust: -300 } },
        echo: { after: 24, spread: 60, text: '{other}认出{me}就是那天从身旁走过去的人。', effects: { renown: -25, theirs: { trust: -1500, rivalry: 800 } } },
      },
    ],
  },
  {
    id: 'crossing', title: '冤家路窄', kind: 'stage', from: 192, to: EVER, every: 120, cast: 'enemy',
    body: '{other}就在前面，身边没有别人。你们之间的旧怨，谁也没有忘。',
    options: [
      {
        reply: 'olive', id: 'talk', label: '上前把话说开', past: '{me}上前和{other}把旧怨说开了。', lean: { empathy: 1300, caution: 300 },
        effects: { stress: 60, renown: 10, temper: { empathy: 200, ambition: -100 }, mine: { rivalry: -3000, trust: 800 }, theirs: { rivalry: -2000, trust: 800 } },
        echo: { after: 36, spread: 60, text: '{me}和{other}再见面时，已经能坐下来喝一杯。', effects: { stress: -80, mine: { rivalry: -2000, affection: 1000 }, theirs: { rivalry: -2000, affection: 1000 } } },
      },
      {
        reply: 'shamed', id: 'shame', label: '引来众人，当面羞辱', past: '{me}引来众人，当面羞辱了{other}。', lean: { ambition: 1200, empathy: -1200 },
        effects: { stress: -120, renown: 25, temper: { ambition: 300, empathy: -200 }, mine: { rivalry: -1000 }, theirs: { rivalry: 2500, fear: 1000, trust: -1500 } },
        echo: { after: 24, spread: 60, text: '{other}带人堵住{me}，把当年的羞辱还了回来。', effects: { hurt: 250, renown: -50, theirs: { rivalry: -1500, fear: -500 } } },
      },
      {
        quiet: true, id: 'avoid', label: '忍下来，绕道走', past: '{me}远远看见{other}，绕道走了。', lean: { caution: 1500 },
        effects: { stress: 100, temper: { caution: 300 } },
      },
    ],
  },
  {
    id: 'gossip', title: '街谈巷议', kind: 'stage', from: 192, to: EVER, every: 216, cast: null, known: 60,
    body: '街上的人在说你的事，有几分真，更多是添油加醋。',
    options: [
      {
        id: 'plain', label: '一五一十说明白', past: '{me}把街上传的事一五一十说明白了。', lean: { loyalty: 1200 },
        effects: { energy: 120, renown: 5, temper: { loyalty: 200 } },
        echo: { after: 36, spread: 48, text: '人们说，{me}从不夸口，说出的话信得过。', effects: { renown: 45 } },
      },
      {
        id: 'boast', label: '顺着说得更玄', past: '{me}把街上传的事说得更玄了。', lean: { ambition: 1400, loyalty: -700 },
        effects: { renown: 70, temper: { ambition: 200, loyalty: -200 } },
        echo: { after: 24, spread: 48, text: '{me}当年夸下的口，被人当面拆穿。', effects: { renown: -130, stress: 120 } },
      },
      {
        id: 'silent', label: '由着别人说', past: '{me}听见街上的议论，没有作声。', lean: { caution: 1100 },
        effects: { stress: 40, temper: { caution: 200 } },
      },
    ],
  },
  {
    id: 'pupil', title: '门外的人', kind: 'stage', from: 300, to: EVER, every: 240, cast: 'pupil',
    body: '{other}在门外站了一整天，想跟你学艺。',
    options: [
      {
        id: 'accept', label: '收作弟子', past: '{me}收了{other}作弟子。', lean: { empathy: 800, loyalty: 900 },
        effects: { energy: 300, teach: 160, bond: 'pupil', theirs: { trust: 1500, affection: 800, obligation: 2000 } },
        echo: {
          after: 96, spread: 96, text: '{other}出了师，逢人就说是{me}教出来的。', legacy: '{other}出了师，来看望{me}，说一身本事都是{from}教的。',
          effects: { renown: 45, stress: -80 },
        },
      },
      {
        id: 'chores', label: '先让对方干杂活看看', past: '{me}让{other}先干杂活，只偶尔指点几句。', lean: { caution: 1200 },
        effects: { teach: 40, stress: -60, temper: { caution: 200 }, otherTemper: { caution: 200 }, theirs: { trust: 200, affection: -500 } },
      },
      {
        id: 'refuse', label: '不收', past: '{me}没有收下{other}。', lean: { ambition: 1200, empathy: -700 },
        effects: { xp: { skill: 'best', amount: 60 }, theirs: { trust: -500, rivalry: 300 } },
        echo: { after: 96, spread: 96, text: '{other}在别处学成，当众说起{me}当年没有看上自己。', effects: { renown: -30, theirs: { rivalry: 500 } } },
      },
    ],
  },
  {
    id: 'overheard', title: '窗下听见的话', kind: 'stage', from: 192, to: EVER, every: 300, cast: 'neighbour',
    body: '你路过窗下，听见{other}正说着一件见不得人的事。屋里的人不知道你在外面。',
    options: [
      {
        id: 'keep', label: '当没听见', past: '{me}无意中听见{other}的私事，没有对任何人说。', lean: { caution: 900, loyalty: 700 },
        effects: { stress: 60, temper: { caution: 200 } },
        echo: { after: 48, spread: 72, text: '{other}后来得知{me}早就知情，却从没有说出去。', effects: { renown: 10, theirs: { trust: 2000, affection: 800 } } },
      },
      {
        reply: 'exposed', id: 'tell', label: '说出去', past: '{me}把{other}的私事说了出去。', lean: { ambition: 300, loyalty: -1400 },
        effects: { renown: 25, stress: -40, temper: { loyalty: -200 }, theirs: { trust: -2500, rivalry: 2000 } },
        echo: { after: 36, spread: 60, aside: true, text: '人们还记得{me}怎样把别人的私事说出去，说话时都留了心。', effects: { renown: -60 } },
      },
      {
        reply: 'pressed', id: 'press', label: '拿来要好处', past: '{me}拿听来的私事向{other}要好处。', lean: { ambition: 1000, empathy: -1200 },
        effects: { coins: { with: 'other', pay: -3 }, temper: { ambition: 200, empathy: -200 }, theirs: { trust: -2000, fear: 1500, rivalry: 1000 } },
        echo: { after: 24, spread: 60, text: '{other}不再忍让，把{me}要挟过自己的事抖了出来。', effects: { renown: -80, theirs: { fear: -1000 } } },
      },
    ],
  },
  {
    id: 'favour', title: '朋友开口', kind: 'stage', from: 204, to: EVER, every: 240, cast: 'friend',
    body: '{other}很少求人，这回却开了口：有件急事，想请你搭把手。你手头也正忙。',
    options: [
      {
        id: 'help', label: '答应下来', past: '{me}放下自己的事，帮了{other}一把。', lean: { loyalty: 1200, empathy: 500 },
        effects: { energy: 300, theirs: { trust: 1000, affection: 800, obligation: 2000 } },
        echo: { after: 48, spread: 72, text: '{me}碰上难处时，{other}二话不说赶了过来。', effects: { stress: -200, renown: 10, mine: { trust: 1500, affection: 800 }, theirs: { obligation: -1500 } } },
      },
      {
        id: 'later', label: '说明难处，改天再帮', past: '{me}对{other}说明难处，答应改天再帮。', lean: { caution: 1100 },
        effects: { energy: 100, temper: { caution: 200 }, theirs: { trust: 200 } },
      },
      {
        id: 'excuse', label: '找个借口推掉', past: '{me}找了个借口，没有帮{other}。', lean: { ambition: 900, loyalty: -900 },
        effects: { xp: { skill: 'best', amount: 60 }, stress: 40, theirs: { trust: -800, affection: -500 } },
        echo: { after: 48, spread: 72, text: '{me}碰上难处时想起{other}，终究没好意思开口。', effects: { stress: 150 } },
      },
    ],
  },
  {
    id: 'midlife', title: '半生', kind: 'stage', from: 432, to: 599, every: null, cast: null,
    body: '鬓边有了白发。前半生想做的事，有的做到了，有的再不做就来不及。',
    options: [
      {
        id: 'strive', label: '再搏一次', past: '{me}人到中年，决定再搏一次。', lean: { ambition: 1500 },
        effects: { hurt: 120, stress: 120, xp: { skill: 'best', amount: 160 }, temper: { ambition: 300 } },
        echo: { after: 48, spread: 48, text: '{me}中年时拼出来的本事，成了旁人口中的榜样。', effects: { renown: 45, xp: { skill: 'best', amount: 80 } } },
      },
      {
        id: 'steady', label: '把日子过稳', past: '{me}人到中年，只想把日子过稳。', lean: { caution: 1300 },
        effects: { stress: -300, temper: { caution: 300, ambition: -300 } },
      },
      {
        id: 'give', label: '替乡里修桥铺路', past: '{me}人到中年，替乡里修桥铺路。', lean: { empathy: 1200, loyalty: 500 },
        effects: { energy: 350, renown: 50, temper: { empathy: 300 } },
        echo: {
          after: 96, spread: 120, text: '乡里人还记得{me}当年修过的桥。', legacy: '乡里人说起{from}当年修过的桥，对{me}格外客气。',
          effects: { renown: 40, stress: -80 },
        },
      },
    ],
  },
  {
    id: 'twilight', title: '留下什么', kind: 'stage', from: 660, to: EVER, every: null, cast: 'successor',
    body: '年纪大了，夜里醒得早。{other}在院子里练功，你开始想，自己能留下什么。',
    options: [
      {
        reply: 'heirloom', id: 'teach', label: '把看家本领传下去', past: '{me}把看家本领传给了{other}。', lean: { empathy: 700, loyalty: 1000 },
        effects: { energy: 350, teach: 240, theirs: { trust: 1500, affection: 1000, obligation: 1500 } },
      },
      {
        quiet: true, id: 'write', label: '把一生写下来', past: '{me}开始把自己的一生写下来。', lean: { curiosity: 1300 },
        effects: { energy: 200, renown: 25, xp: { skill: 'scholarship', amount: 60 } },
        echo: {
          after: 60, spread: 120, aside: true, text: '有人慕名而来，想抄一份{me}写下的手记。', legacy: '{me}翻开{from}留下的手记，有些话像是写给自己的。',
          effects: { renown: 25, stress: -100, xp: { skill: 'best', amount: 100 } },
        },
      },
      {
        quiet: true, id: 'forgive', label: '找旧日的冤家和解', past: '{me}逐一去见旧日的冤家，把话说开。', lean: { empathy: 800, ambition: -900 },
        effects: { reconcile: true, stress: -250, renown: -15, temper: { empathy: 200, ambition: -300 } },
      },
    ],
  },
  // ---------- 别人的选择找上你 ----------
  {
    id: 'proposal', title: '登门求亲', kind: 'visit', from: 216, to: EVER, every: 36, cast: null,
    body: '{other}换了一身干净衣裳登门，说想和你共度余生，问你愿不愿意。',
    options: [
      {
        id: 'yes', label: '答应', past: '{other}登门求亲，{me}答应了。', lean: { loyalty: 900, empathy: 700 },
        effects: { wed: true, stress: -150, mine: { affection: 1500, trust: 1000 }, theirs: { affection: 1000 } },
      },
      {
        id: 'wait', label: '请对方再等等', past: '{other}登门求亲，{me}请对方再等等。', lean: { caution: 1300 },
        effects: { temper: { caution: 200 }, mine: { affection: 400 }, theirs: { affection: -300 } },
      },
      {
        id: 'no', label: '婉言谢绝', past: '{other}登门求亲，{me}婉言谢绝了。', lean: { ambition: 1100, loyalty: -500 },
        effects: { stress: 60, theirs: { affection: -2000, trust: -300 } },
        echo: { after: 36, spread: 60, text: '{me}听说{other}已经放下了当年求亲的事，心里松了一口气。', effects: { stress: -120, theirs: { affection: 600, trust: 800 } } },
      },
    ],
  },
  {
    id: 'oath', title: '一碗酒', kind: 'visit', from: 180, to: EVER, every: 240, cast: null,
    body: '{other}斟满两碗酒，说这些年最信得过的人就是你，想和你结拜。',
    options: [
      {
        id: 'swear', label: '喝下去，结为异姓手足', past: '{me}与{other}喝下一碗酒，结为异姓手足。', lean: { loyalty: 1400, caution: -300 },
        effects: { temper: { loyalty: 300 }, mine: { trust: 2000, affection: 1500, obligation: 2500 }, theirs: { trust: 2000, affection: 1500, obligation: 2500 } },
        echo: {
          after: 60, spread: 120, text: '{other}听说{me}日子难过，连夜赶来，说当年那碗酒不是白喝的。', legacy: '{other}来看望{me}，说{from}是自己的手足，手足的后人就是自己的家人。',
          effects: { stress: -250, renown: 20, coins: { with: 'other', pay: -4 }, mine: { trust: 1000, affection: 800 } },
          alone: { text: '{me}在{other}的墓前放了两碗酒。', effects: { stress: 100, renown: 15, temper: { loyalty: 200 } } },
        },
      },
      {
        id: 'drink', label: '喝酒，不提结拜', past: '{me}陪{other}喝了那碗酒，没有接结拜的话。', lean: { caution: 1100 },
        effects: { stress: -80, theirs: { affection: -300 } },
      },
      {
        id: 'decline', label: '说自己担不起', past: '{me}对{other}说，自己担不起这份情义。', lean: { ambition: 700, loyalty: -900 },
        effects: { temper: { loyalty: -200 }, theirs: { trust: -1000, affection: -1000 } },
      },
    ],
  },
  {
    id: 'shamed', title: '当众受辱', kind: 'visit', from: 144, to: EVER, every: 96, cast: null,
    body: '{other}在人最多的地方拦住你，把旧事一件件翻出来，说得很难听。众人都看着你。',
    options: [
      {
        id: 'bear', label: '忍下来，转身走开', past: '{other}当众羞辱{me}，{me}忍下来走开了。', lean: { caution: 1400 },
        effects: { stress: 160, renown: -20, temper: { caution: 300 }, mine: { rivalry: 1000 }, theirs: { rivalry: -800 } },
        echo: { after: 24, spread: 60, text: '人们再说起那天的事，都说{me}有气量，{other}反倒落了不是。', effects: { renown: 50, stress: -120 } },
      },
      {
        id: 'answer', label: '一句一句顶回去', past: '{other}当众羞辱{me}，{me}一句一句顶了回去。', lean: { ambition: 1200, caution: -900 },
        effects: { renown: 20, stress: -40, temper: { ambition: 200, caution: -200 }, mine: { rivalry: 1500 }, theirs: { rivalry: 1500 } },
        echo: { after: 24, spread: 60, text: '{me}与{other}在街上又吵了起来，旁人已经懒得劝。', effects: { stress: 100, renown: -25 } },
      },
      {
        id: 'admit', label: '错的地方当面认下', past: '{other}当众羞辱{me}，{me}把错的地方当面认下了。', lean: { empathy: 1100, loyalty: 700 },
        effects: { stress: 100, temper: { empathy: 300, ambition: -200 }, mine: { rivalry: -1500 }, theirs: { rivalry: -2500, trust: 800 } },
      },
    ],
  },
  {
    id: 'olive', title: '冤家登门', kind: 'visit', from: 144, to: EVER, every: 96, cast: null,
    body: '{other}一个人来见你，没有带兵器，说想把从前的事说开。',
    options: [
      {
        id: 'accept', label: '请进来，把话说开', past: '{other}登门求和，{me}请进屋里，把话说开了。', lean: { empathy: 1300 },
        effects: { stress: -100, renown: 10, temper: { empathy: 200 }, mine: { rivalry: -3000, trust: 800 }, theirs: { rivalry: -3000, trust: 1200 } },
        echo: { after: 36, spread: 60, text: '{me}家里有事，头一个来帮忙的竟是{other}。', effects: { stress: -120, mine: { trust: 1500, affection: 1000 } } },
      },
      {
        id: 'terms', label: '要对方先赔礼', past: '{other}登门求和，{me}要对方先赔礼。', lean: { ambition: 1100, caution: 500 },
        effects: { coins: { with: 'other', pay: -3 }, renown: 10, temper: { ambition: 200 }, mine: { rivalry: -2000 }, theirs: { rivalry: -500, trust: -300 } },
      },
      {
        id: 'shut', label: '关上门', past: '{other}登门求和，{me}关上了门。', lean: { empathy: -1300, loyalty: -300 },
        effects: { stress: 40, temper: { empathy: -300 }, theirs: { rivalry: 1500, trust: -1000 } },
        echo: { after: 36, spread: 60, text: '{other}再没有来过。{me}偶尔会想，那天要是开了门会怎样。', effects: { stress: 150, temper: { empathy: 200 } } },
      },
    ],
  },
  {
    id: 'tended', title: '陌生人的手', kind: 'visit', from: 84, to: EVER, every: 96, cast: null,
    body: '你撑不住倒在路边。醒来时{other}正在替你包扎，你们素无来往。',
    options: [
      {
        id: 'thank', label: '记下这份恩情', past: '{other}在路边救了{me}，{me}把这份恩情记在心里。', lean: { loyalty: 1200, empathy: 500 },
        effects: { heal: 250, temper: { loyalty: 200 }, mine: { trust: 2000, affection: 800, obligation: 2500 }, theirs: { trust: 800, affection: 800 } },
        echo: {
          after: 60, spread: 120, text: '{me}备了礼去看{other}，说当年若不是遇上，早就没命了。', effects: { renown: 25, stress: -100, theirs: { trust: 1500, affection: 1000 }, mine: { obligation: -2500 } },
          alone: { text: '{me}去道谢时才知道{other}已经不在了，把礼物留给了家里人。', effects: { stress: 120, temper: { empathy: 200 } } },
        },
      },
      {
        id: 'pay', label: '付三枚钱，两不相欠', past: '{other}在路边救了{me}，{me}付了三枚钱，两不相欠。', lean: { caution: 700, ambition: 700 },
        effects: { heal: 250, coins: { with: 'other', pay: 3 }, mine: { trust: 300 }, theirs: { trust: 200 } },
      },
      {
        id: 'push', label: '推开对方，自己走', past: '{other}想在路边救{me}，{me}推开对方自己走了。', lean: { ambition: 600, empathy: -1100 },
        effects: { heal: 50, stress: 60, temper: { caution: -200 }, theirs: { trust: -500, affection: -300 } },
      },
    ],
  },
  {
    id: 'exposed', title: '传开的私事', kind: 'visit', from: 144, to: EVER, every: 144, cast: null,
    body: '你最不愿人知道的那件事，一夜之间传遍了街巷。说出去的是{other}。',
    options: [
      {
        id: 'own', label: '坦然承认', past: '{other}说出{me}的私事，{me}坦然承认了。', lean: { loyalty: 900, caution: -700 },
        effects: { renown: -15, stress: 60, temper: { caution: -200 }, mine: { trust: -2000, rivalry: 800 } },
        echo: { after: 24, spread: 48, text: '那件事早已没人再提，人们只记得{me}当时没有躲。', effects: { renown: 45, stress: -100 } },
      },
      {
        id: 'confront', label: '找{other}当面理论', past: '{other}说出{me}的私事，{me}找上门去理论。', lean: { ambition: 1000, caution: -400 },
        effects: { renown: -20, stress: -40, mine: { trust: -2500, rivalry: 2000 }, theirs: { fear: 1200, rivalry: 500 } },
      },
      {
        id: 'hide', label: '闭门不出，等风头过去', past: '{other}说出{me}的私事，{me}闭门不出，等风头过去。', lean: { caution: 1300 },
        effects: { mourn: 2, renown: -25, stress: 40, temper: { caution: 200 }, mine: { trust: -2500, rivalry: 1000 } },
      },
    ],
  },
  {
    id: 'pressed', title: '要挟', kind: 'visit', from: 144, to: EVER, every: 144, cast: null,
    body: '{other}把你拉到僻静处，说出一件你以为没人知道的事，然后伸出手来。',
    options: [
      {
        id: 'pay', label: '给三枚钱', past: '{other}拿私事要挟{me}，{me}给了钱。', lean: { caution: 1300 },
        effects: { coins: { with: 'other', pay: 3 }, stress: 100, mine: { rivalry: 1500, fear: 800, trust: -2000 }, theirs: { fear: -300 } },
      },
      {
        id: 'tell', label: '自己先把事情说出去', past: '{other}拿私事要挟{me}，{me}索性自己把事情说了出去。', lean: { loyalty: 900, caution: -800 },
        effects: { renown: -25, stress: -60, temper: { caution: -300 }, mine: { trust: -2000, rivalry: 1000 } },
        echo: { after: 24, spread: 48, text: '{other}要挟过{me}的事也传了出来，人们都站在{me}这边。', effects: { renown: 50 } },
      },
      {
        id: 'threaten', label: '反过来吓住对方', past: '{other}拿私事要挟{me}，反被{me}吓住了。', lean: { ambition: 1100, empathy: -700 },
        effects: { energy: 150, temper: { empathy: -200, ambition: 200 }, mine: { rivalry: 1000, trust: -2000 }, theirs: { fear: 2500, rivalry: 1500 } },
        echo: { after: 24, spread: 60, text: '{other}缓过劲来，把{me}的私事连同那天的威吓一起抖了出来。', effects: { renown: -60, stress: 80 } },
      },
    ],
  },
  {
    id: 'heirloom', title: '看家本领', kind: 'visit', from: 120, to: 479, every: 120, cast: null,
    body: '{other}年事已高，关上门对你说，想把一辈子的本领传给你，只是要你立誓，日后也要传下去。',
    options: [
      {
        id: 'vow', label: '跪下立誓', past: '{me}在{other}面前立誓，接下了看家本领。', lean: { loyalty: 1500 },
        effects: { bond: 'master', energy: 250, xp: { skill: 'theirs', amount: 200 }, temper: { loyalty: 300 }, mine: { trust: 1500, affection: 1000, obligation: 2000 }, theirs: { trust: 1500, affection: 1000 } },
        echo: {
          after: 60, spread: 60, text: '{other}看{me}练完一遍，点了点头，说可以放心了。', effects: { renown: 30, stress: -120 },
          alone: { text: '{me}练到一半忽然停下。这一招，{other}当年也总在这里停一停。', effects: { xp: { skill: 'best', amount: 100 }, stress: -60 } },
        },
      },
      {
        id: 'learn', label: '愿意学，不肯立誓', past: '{me}随{other}学了几手，没有立誓。', lean: { curiosity: 1100 },
        effects: { energy: 200, xp: { skill: 'theirs', amount: 100 }, temper: { curiosity: 200 }, theirs: { trust: -300 } },
      },
      {
        id: 'refuse', label: '说自己另有打算', past: '{me}对{other}说自己另有打算，没有接下看家本领。', lean: { ambition: 1000, loyalty: -800 },
        effects: { xp: { skill: 'best', amount: 60 }, temper: { ambition: 200 }, theirs: { trust: -800, affection: -500 } },
        echo: {
          after: 60, spread: 60, text: '{other}把本领传给了别人，见到{me}时笑了笑，没有再提。', effects: { stress: 80 },
          alone: { text: '{other}的看家本领没有人接着练。{me}后来才明白那天推掉的是什么。', effects: { stress: 200, temper: { loyalty: 200 } } },
        },
      },
    ],
  },
  {
    id: 'scolded', title: '挨训', kind: 'visit', from: 60, to: 155, every: 48, cast: null,
    body: '{other}板着脸，说你这阵子太不像话，罚你把功课从头做一遍。',
    options: [
      {
        id: 'obey', label: '老老实实重做', past: '{me}挨了{other}的训，老老实实把功课重做一遍。', lean: { caution: 900, loyalty: 900 },
        effects: { energy: 150, xp: { skill: 'theirs', amount: 80 }, temper: { caution: 200 }, mine: { fear: 400 }, theirs: { trust: 500 } },
      },
      {
        id: 'argue', label: '顶嘴', past: '{me}挨了{other}的训，当场顶了嘴。', lean: { ambition: 1100, caution: -900 },
        effects: { stress: 60, temper: { ambition: 300, caution: -200 }, theirs: { trust: -400 } },
        echo: { after: 120, spread: 60, text: '{other}笑着对人说，{me}小时候就敢跟自己顶嘴。', effects: { stress: -80, mine: { affection: 800 }, theirs: { affection: 500 } } },
      },
      {
        id: 'sneak', label: '翻墙溜出去玩', past: '{me}挨了{other}的训，翻墙溜出去玩了一天。', lean: { curiosity: 1300 },
        effects: { hurt: 60, stress: -150, temper: { curiosity: 300 }, theirs: { trust: -500 } },
      },
    ],
  },
  {
    id: 'outing', title: '难得的一天', kind: 'visit', from: 60, to: 155, every: 48, cast: null,
    body: '{other}推掉了别的事，说今天一整天都归你，想去哪里都行。',
    options: [
      {
        id: 'match', label: '去看人比武', past: '{other}带{me}去看了一天比武。', lean: { ambition: 1000 },
        effects: { xp: { skill: 'taijutsu', amount: 80 }, temper: { ambition: 200 }, mine: { affection: 800 }, theirs: { affection: 500 } },
      },
      {
        id: 'market', label: '去集市，什么都看看', past: '{other}带{me}逛了一天集市。', lean: { curiosity: 1200 },
        effects: { stress: -200, temper: { curiosity: 300 }, mine: { affection: 1000 }, theirs: { affection: 500 } },
      },
      {
        id: 'stories', label: '哪儿也不去，听{other}讲从前', past: '{me}缠着{other}讲了一天从前的事。', lean: { empathy: 900, loyalty: 600 },
        effects: { xp: { skill: 'scholarship', amount: 60 }, temper: { loyalty: 200 }, mine: { affection: 1500, trust: 500 }, theirs: { affection: 800 } },
        echo: {
          after: 180, spread: 120, text: '{me}把小时候听{other}讲过的事，又讲给了别人听。', effects: { stress: -120, temper: { loyalty: 200 } },
          alone: { text: '{me}把小时候听{other}讲过的事，又讲给了别人听，讲到一半停了很久。', effects: { stress: 60, temper: { empathy: 200 } } },
        },
      },
    ],
  },
  {
    id: 'rescued', title: '替你出头的人', kind: 'visit', from: 60, to: 167, every: null, cast: null,
    body: '几个大孩子把你堵在墙角。{other}冲进来挡在你前面，挨了几下，回头问你有没有事。',
    options: [
      {
        id: 'join', label: '站到{other}身边一起打', past: '{other}替{me}出头，{me}也站上前去，两人都挂了彩。', lean: { ambition: 600, caution: -1100 },
        effects: { hurt: 120, renown: 10, temper: { caution: -300 }, mine: { trust: 1500, affection: 1500 }, theirs: { trust: 2000, affection: 1500 } },
      },
      {
        id: 'thank', label: '道谢，说以后会还', past: '{other}替{me}出头，{me}说以后一定会还。', lean: { loyalty: 1300 },
        effects: { temper: { loyalty: 300 }, mine: { trust: 1500, affection: 1200, obligation: 2000 }, theirs: { trust: 800, affection: 800 } },
        echo: {
          after: 120, spread: 120, text: '{me}找到{other}，把小时候欠下的那份情还上了。', effects: { renown: 25, stress: -100, mine: { obligation: -2000 }, theirs: { trust: 1500, affection: 1200 } },
        },
      },
      {
        id: 'deny', label: '嘴硬，说不用帮', past: '{other}替{me}出头，{me}却说自己不用帮。', lean: { ambition: 1000, empathy: -700 },
        effects: { stress: 60, temper: { ambition: 200 }, theirs: { trust: -500, rivalry: 300 } },
      },
    ],
  },
];

/** 模组可以添加的人生事件。编号带模组前缀，不会与内置的重复。 */
export interface LifeSource { readonly life: readonly LifeDef[] }
export const lifeDef = (content: LifeSource, id: string): LifeDef | undefined => LIFE.find((item) => item.id === id) ?? content.life.find((item) => item.id === id);
export const lifeOption = (content: LifeSource, event: string, option: string): LifeOption | undefined => lifeDef(content, event)?.options.find((item) => item.id === option);
