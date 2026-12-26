import { PHRASE_DATA } from '../content/phrases';

/**
 * 同一件事的多种说法。这里登记每句话用在哪里、能用哪些 {槽位}；句子本身在 content/phrases/ 里。
 * form：subject 必须以 {me} 开头，小传里会省去主语；free 是完整的一句；clause 是半句，不带句末标点。
 * sample：槽位的示例值，只写与 SAMPLES 不同的；用在写作说明和检查里。带数字的值要连单位一起给，句子里不再写单位。
 */
export interface PhraseSpec { note: string; slots: readonly string[]; form: 'subject' | 'free' | 'clause'; sample?: Readonly<Record<string, string>> }
/** 各处通用的示例值。 */
export const SAMPLES: Readonly<Record<string, string>> = {
  me: '风见澄', other: '川濑渡', third: '赤穗言', child: '风见遥', lead: '风见澄', dead: '川濑渡', parents: '风见岚与川濑言',
  place: '砺石谷', town: '渡津町', where: '遗迹', ruin: '观潮窟', realm: '潮镜界', from: '砺国', to: '云国', winner: '砺国', loser: '云国', clan: '风见氏',
  age: '72 岁', when: '12 年 3 月', span: '3 个月', pay: '3 枚钱币', goods: '4 份粮食', toll: '12 人', damage: '180 点伤害', chance: '35%', times: '第 2 次', gap: '三年',
  skill: '忍术', technique: '流火', knowledge: '冶炼', career: '医师', rank: '二级', role: '学士', path: '灵性觉醒', blood: '水镜', artifact: '潮镜片', creature: '河蛟', patron: '灰狐', pact: '灵约',
  wish: '学会「流火」', kind: '护送', title: '一碗酒', news: '川濑渡在砺石谷', illness: '热病', ailment: '手臂伤势', area: '腿部', areas: '手臂、腿部', cause: '因病去世', traits: '重情守诺，又步步为营', fame: '在乡里颇受敬重',
};
export const PHRASES = {
  'event.protagonist': { note: '故事从 me 讲起', slots: ['me'], form: 'free' },
  'event.control_inherited': { note: 'me 去世或退隐后，other 成为新的主角', slots: ['me', 'other'], form: 'free' },
  'event.control_retired': { note: '主角退隐，没有继承人，故事到此为止', slots: ['me'], form: 'subject' },
  'event.control_ended': { note: '主角去世，没有继承人，故事到此为止', slots: ['me'], form: 'subject' },
  'event.death_age': { note: '有人寿终；age 带单位', slots: ['me', 'age'], form: 'subject' },
  'event.death_illness': { note: '有人病逝；age 带单位，也可能是婴儿的几个月', slots: ['me', 'age'], form: 'subject' },
  'event.death_combat': { note: '有人死于战斗；age 带单位', slots: ['me', 'age'], form: 'subject' },
  'event.awakening': { note: '有人经历觉醒；path 是觉醒的名称', slots: ['me', 'path'], form: 'subject' },
  'event.awakening_weakened': { note: '觉醒的力量开始减退', slots: ['me', 'path'], form: 'subject' },
  'event.awakening_ended': { note: '觉醒的力量完全消失，人还活着', slots: ['me', 'path'], form: 'subject' },
  'event.awakening_buried': { note: '有觉醒力量的人去世，力量随之消失', slots: ['me', 'path'], form: 'subject' },
  'event.artifact_inherited': { note: 'other 从去世的 me 那里继承文物', slots: ['me', 'other', 'artifact'], form: 'free' },
  'event.artifact_gifted': { note: 'me 把文物送给 other', slots: ['me', 'artifact', 'other'], form: 'subject' },
  'event.artifact_recovered': { note: '从遗迹里取回文物', slots: ['me', 'artifact'], form: 'subject' },
  'event.artifact_lost': { note: 'me 去世，带着的文物不知所终', slots: ['me', 'artifact'], form: 'free' },
  'event.artifact_given': { note: '在一件事里得到文物，正文已经写过怎样得来', slots: ['me', 'artifact'], form: 'subject' },
  'event.artifact_found': { note: '在 where（遗迹或灵界）得到文物', slots: ['me', 'where', 'artifact'], form: 'subject', sample: { where: '灵界' } },
  'event.artifact_destroyed': { note: '文物毁于遗迹坍塌', slots: ['artifact'], form: 'free' },
  'event.captured': { note: 'me 被 other 俘获', slots: ['me', 'other'], form: 'subject' },
  'event.captive_released': { note: '被俘的 me 由对方放走', slots: ['me'], form: 'subject' },
  'event.captive_released_captor_died': { note: '看守 me 的人死了，me 因此脱身', slots: ['me'], form: 'subject' },
  'event.captive_released_captor_captured': { note: '看守 me 的人自己被俘，me 因此脱身', slots: ['me'], form: 'subject' },
  'event.captive_released_sentenced': { note: 'me 服完劳役后获释', slots: ['me'], form: 'subject' },
  'event.escape_succeeded': { note: 'me 从 other 手中逃脱', slots: ['me', 'other'], form: 'subject' },
  'event.escape_failed': { note: '被俘的 me 想逃，没有成功；chance 是当时的成算', slots: ['me', 'chance'], form: 'subject' },
  'event.injury_healed': { note: '伤势痊愈；areas 是一处或几处部位', slots: ['me', 'areas'], form: 'subject' },
  'event.illness': { note: '患病，不算重；illness 是病名', slots: ['me', 'illness'], form: 'subject' },
  'event.illness_bad': { note: '患病，病情不轻', slots: ['me', 'illness'], form: 'subject' },
  'event.illness_grave': { note: '患病，病情危重', slots: ['me', 'illness'], form: 'subject' },
  'event.illness_ended': { note: '病好了', slots: ['me', 'illness'], form: 'subject' },
  'event.outbreak': { note: '一地出现热病，me 是最早病倒的人', slots: ['me', 'place'], form: 'free' },
  'event.treatment_better': { note: 'me 为 other 医治，见效；ailment 是伤或病', slots: ['me', 'other', 'ailment'], form: 'subject' },
  'event.treatment_same': { note: 'me 为 other 医治，没有见效；ailment 是伤或病', slots: ['me', 'other', 'ailment'], form: 'subject' },
  'event.treatment_self_better': { note: 'me 为自己医治，见效', slots: ['me', 'ailment'], form: 'subject' },
  'event.treatment_self_same': { note: 'me 为自己医治，没有见效', slots: ['me', 'ailment'], form: 'subject' },
  'event.food_shortage': { note: '一地粮食不足', slots: ['town'], form: 'free' },
  'event.realm_entered': { note: '踏入灵界', slots: ['me', 'realm'], form: 'subject' },
  'event.realm_left': { note: '自己离开灵界', slots: ['me', 'realm'], form: 'subject' },
  'event.realm_left_ejected': { note: '被驱逐出灵界', slots: ['me', 'realm'], form: 'subject' },
  'event.realm_left_timeout': { note: '灵界的入口不再容人停留，只得离开', slots: ['me', 'realm'], form: 'subject' },
  'event.realm_left_visitor_died': { note: '死在灵界里', slots: ['me', 'realm'], form: 'subject' },
  'event.realm_trapped': { note: '被困在灵界；span 是至少要困多久', slots: ['me', 'realm', 'span'], form: 'subject', sample: { span: '3 个月' } },
  'event.realm_trial_passed': { note: '通过灵界的试炼', slots: ['me', 'realm'], form: 'subject' },
  'event.realm_trial_failed': { note: '没有通过灵界的试炼', slots: ['me', 'realm'], form: 'subject' },
  'event.qualified': { note: '取得某个行当的资格；rank 是级别，career 是行当', slots: ['me', 'rank', 'career'], form: 'subject' },
  'event.pact_made': { note: '与 patron 立约；pact 是约的名称', slots: ['me', 'patron', 'pact'], form: 'subject' },
  'event.pact_breached': { note: '没能按约供奉 patron；times 是第几次失约', slots: ['me', 'patron', 'times'], form: 'subject' },
  'event.pact_ended': { note: '约终止，原因不在失约，例如 patron 已经不在', slots: ['me', 'patron', 'pact'], form: 'subject' },
  'event.pact_ended_fulfilled': { note: '约期满', slots: ['me', 'patron', 'pact'], form: 'subject' },
  'event.pact_ended_broken': { note: '因多次失约，约破裂', slots: ['me', 'patron', 'pact'], form: 'subject' },
  'event.travel_started': { note: '动身去别处；span 是路上要走多久', slots: ['me', 'place', 'span'], form: 'subject', sample: { span: '2 个月' } },
  'event.arrived': { note: '走到了目的地', slots: ['me', 'place'], form: 'subject' },
  'event.teaching_started': { note: 'me 开始教 other 一门技能', slots: ['me', 'other', 'skill'], form: 'subject' },
  'event.teaching_finished': { note: 'me 跟 other 学完一门技能，me 是学的人', slots: ['me', 'other', 'skill'], form: 'subject' },
  'event.technique_learned': { note: '自己领会一招', slots: ['me', 'technique'], form: 'subject' },
  'event.technique_taught': { note: '从 other 处学到秘传', slots: ['me', 'other', 'technique'], form: 'subject' },
  'event.training_stopped_coins': { note: '苦修要花钱，钱不够，停了', slots: ['me'], form: 'subject' },
  'event.training_stopped_tired': { note: '太累，停下修行', slots: ['me'], form: 'subject' },
  'event.training_done': { note: '按计划修习完一段', slots: ['me', 'skill'], form: 'subject' },
  'event.rest_done': { note: '按计划休养完', slots: ['me'], form: 'subject' },
  'event.couple_formed': { note: '两人结为伴侣', slots: ['me', 'other'], form: 'subject' },
  'event.couple_ended': { note: '两人分开，不再是伴侣', slots: ['me', 'other'], form: 'subject' },
  'event.birth': { note: 'me 与 other 迎来孩子 child', slots: ['me', 'other', 'child'], form: 'subject' },
  'event.birth_alone': { note: 'me 出生，父母不详', slots: ['me'], form: 'subject' },
  'event.expecting': { note: 'me 与 other 将有孩子，还没有出生', slots: ['me', 'other'], form: 'subject' },
  'event.newcomer': { note: 'me 搬来定居，擅长 skill', slots: ['me', 'town', 'skill'], form: 'subject' },
  'event.good_time': { note: '两人相处愉快', slots: ['me', 'other'], form: 'subject' },
  'event.bad_time': { note: '两人话不投机', slots: ['me', 'other'], form: 'subject' },
  'event.combat_spar_win': { note: '两边切磋，lead 一方胜出。me、other 可能是几个人', slots: ['me', 'place', 'other', 'lead'], form: 'clause', sample: { me: '风见澄、霜月岚' } },
  'event.combat_spar_lose': { note: '两边切磋，lead 一方落败。me、other 可能是几个人', slots: ['me', 'place', 'other', 'lead'], form: 'clause', sample: { me: '风见澄、霜月岚' } },
  'event.combat_spar_draw': { note: '两边切磋，不分胜负。me、other 可能是几个人', slots: ['me', 'place', 'other'], form: 'clause', sample: { me: '风见澄、霜月岚' } },
  'event.combat_spar_escaped': { note: '切磋到一半，lead 一方抽身离开', slots: ['me', 'place', 'other', 'lead'], form: 'clause', sample: { me: '风见澄、霜月岚' } },
  'event.combat_fight_win': { note: '两边敌对交手，lead 一方胜出。me、other 可能是几个人。后面可能接“，某某死于此战”', slots: ['me', 'place', 'other', 'lead'], form: 'clause', sample: { me: '风见澄、霜月岚' } },
  'event.combat_fight_lose': { note: '两边敌对交手，lead 一方落败。me、other 可能是几个人。后面可能接“，某某死于此战”', slots: ['me', 'place', 'other', 'lead'], form: 'clause', sample: { me: '风见澄、霜月岚' } },
  'event.combat_fight_draw': { note: '两边敌对交手，不分胜负。me、other 可能是几个人。后面可能接“，某某死于此战”', slots: ['me', 'place', 'other'], form: 'clause', sample: { me: '风见澄、霜月岚' } },
  'event.combat_fight_escaped': { note: '两边敌对交手，lead 一方脱身。后面可能接“，某某死于此战”', slots: ['me', 'place', 'other', 'lead'], form: 'clause', sample: { me: '风见澄、霜月岚' } },
  'event.combat_deaths': { note: '接在交手的结果后面，写谁死了；dead 是一人或几人', slots: ['dead'], form: 'clause' },
  'event.contract_created': { note: '一地发布合约；kind 如护送、寻人，pay 是酬金，带单位', slots: ['town', 'kind', 'pay'], form: 'free' },
  'event.contract_accepted': { note: '接下合约', slots: ['me', 'town', 'kind'], form: 'subject' },
  'event.contract_loaded': { note: '为运送合约装货；goods 是数量和货物，带单位', slots: ['me', 'town', 'goods'], form: 'subject' },
  'event.contract_completed': { note: '完成合约；kind 如护送、寻人，pay 是酬金，带单位', slots: ['me', 'town', 'kind', 'pay'], form: 'subject' },
  'event.contract_ended': { note: '合约结束，没有写明原因', slots: ['town', 'kind'], form: 'free' },
  'event.contract_ended_taker_died': { note: '接合约的人去世，合约作罢', slots: ['town', 'kind'], form: 'free' },
  'event.contract_ended_expired': { note: '一直没有人接，合约过期', slots: ['town', 'kind'], form: 'free' },
  'event.contract_ended_late': { note: '接下的人没能在期限内完成', slots: ['town', 'kind'], form: 'free' },
  'event.contract_ended_abandoned': { note: '接下的人自己放弃', slots: ['town', 'kind'], form: 'free' },
  'event.contract_ended_robbed': { note: '货物在路上被劫，合约落空', slots: ['town', 'kind'], form: 'free' },
  'event.contract_ended_beaten': { note: '接下的人打不过对方，合约作罢', slots: ['town', 'kind'], form: 'free' },
  'event.contract_ended_botched': { note: '接下的人把事情办砸了，合约作罢', slots: ['town', 'kind'], form: 'free', sample: { kind: '修桥' } },
  'event.contract_ended_exposed': { note: '潜入败露，合约作废', slots: ['town', 'kind'], form: 'free' },
  'event.contract_ended_target_died': { note: '要找、要捉或要调解的人去世，合约作罢', slots: ['town', 'kind'], form: 'free' },
  'event.contract_ended_reunited': { note: '寻人的人和要找的人已经重逢，合约作罢', slots: ['town', 'kind'], form: 'free', sample: { kind: '寻人' } },
  'event.contract_ended_withdrawn': { note: '发布的一方撤回', slots: ['town', 'kind'], form: 'free' },
  'event.contract_ended_target_held': { note: '要捉的人已被别人拿下', slots: ['town', 'kind'], form: 'free', sample: { kind: '追捕' } },
  'event.contract_ended_moved_on': { note: '当事人已经离开，合约作罢', slots: ['town', 'kind'], form: 'free' },
  'event.contract_ended_settled': { note: '要调解的两人自己和好了', slots: ['town', 'kind'], form: 'free', sample: { kind: '调解' } },
  'event.patrol_injury': { note: '巡逻时受伤；area 是部位', slots: ['me', 'area'], form: 'subject' },
  'event.ambush_repelled': { note: '护送途中遇上劫匪，打退了', slots: ['me'], form: 'subject' },
  'event.ambush_robbed': { note: '护送途中遇上劫匪，货物被抢', slots: ['me'], form: 'subject' },
  'event.person_found': { note: '受托寻人，找到了 other', slots: ['me', 'place', 'other'], form: 'subject' },
  'event.lead_found': { note: '受托寻人，没找到，只打听到 other 去了 place', slots: ['me', 'other', 'place'], form: 'subject' },
  'event.mediated': { note: 'me 调解 other 与 third 的积怨，谈成了', slots: ['me', 'other', 'third'], form: 'subject' },
  'event.mediated_failed': { note: 'me 调解 other 与 third 的积怨，这次没有谈成', slots: ['me', 'other', 'third'], form: 'subject' },
  'event.sentenced': { note: 'me 被 other 押到 town 受审', slots: ['me', 'other', 'town'], form: 'subject' },
  'event.infiltrated_done': { note: '潜入 town，摸清了底细', slots: ['me', 'town'], form: 'subject' },
  'event.infiltrated_hurt': { note: '潜入 town 时败露，受伤逃出', slots: ['me', 'town'], form: 'subject' },
  'event.infiltrated_caught': { note: '潜入 town 时被人认出', slots: ['me', 'town'], form: 'subject' },
  'event.rumor': { note: '从 other 口中听来一个消息，不一定是真的；news 是半句话', slots: ['other', 'news'], form: 'free' },
  'event.ruin_explored': { note: '探索遗迹，没有特别的结果', slots: ['me', 'ruin'], form: 'subject' },
  'event.ruin_explored_loot': { note: '探索遗迹，发现文物', slots: ['me', 'ruin'], form: 'subject' },
  'event.ruin_explored_open': { note: '探索遗迹，打开封印', slots: ['me', 'ruin'], form: 'subject' },
  'event.ruin_explored_recover': { note: '探索遗迹，取回先前封存在里面的文物', slots: ['me', 'ruin'], form: 'subject' },
  'event.ruin_explored_lore': { note: '探索遗迹，读到旧日刻文', slots: ['me', 'ruin'], form: 'subject' },
  'event.ruin_explored_wound': { note: '探索遗迹时受伤', slots: ['me', 'ruin'], form: 'subject' },
  'event.ruin_opened': { note: '打开遗迹，通往灵界的入口显现', slots: ['me', 'ruin', 'realm'], form: 'subject' },
  'event.ruin_collapsed': { note: '遗迹坍塌', slots: ['ruin'], form: 'free' },
  'event.creature_slain': { note: '杀死异兽', slots: ['me', 'creature'], form: 'subject' },
  'event.creature_mauled': { note: '遇上异兽，受了伤', slots: ['me', 'creature'], form: 'subject' },
  'event.creature_repelled': { note: '遇上异兽，把它赶走', slots: ['me', 'creature'], form: 'subject' },
  'event.creature_saved': { note: '异兽正要伤 other，me 把它赶走了', slots: ['me', 'other', 'creature'], form: 'subject' },
  'event.clan_leader': { note: '成为一族之首；clan 是家族名', slots: ['me', 'clan'], form: 'subject' },
  'event.office_filled': { note: '做了一地的主事', slots: ['me', 'town'], form: 'subject' },
  'event.delegated': { note: 'me 把 town 的事务交给 other 代理', slots: ['me', 'other', 'town'], form: 'subject' },
  'event.resigned': { note: '辞去职务', slots: ['me'], form: 'subject' },
  'event.role_filled': { note: '到学院、医馆之类任职；role 是职位，place 是其名称', slots: ['me', 'town', 'place', 'role'], form: 'subject', sample: { place: '学院' } },
  'event.institution_founded': { note: '建起学院、医馆之类；place 是其名称', slots: ['me', 'town', 'place'], form: 'subject', sample: { place: '学院' } },
  'event.institution_declined': { note: '学院、医馆之类开始衰落；place 是其名称', slots: ['town', 'place'], form: 'free', sample: { place: '学院' } },
  'event.institution_recovered': { note: '衰落的学院、医馆之类恢复；place 是其名称', slots: ['town', 'place'], form: 'free', sample: { place: '学院' } },
  'event.institution_vacant': { note: '因长久无人任职，学院、医馆之类关门', slots: ['town', 'place'], form: 'free', sample: { place: '学院' } },
  'event.institution_unpaid': { note: '因付不出开销，学院、医馆之类关门', slots: ['town', 'place'], form: 'free', sample: { place: '学院' } },
  'event.knowledge_taught': { note: '学会一项知识', slots: ['me', 'town', 'knowledge'], form: 'subject' },
  'event.research_started': { note: '开始研究一项知识', slots: ['me', 'town', 'knowledge'], form: 'subject' },
  'event.research_cancelled': { note: '研究中止', slots: ['town', 'knowledge'], form: 'free' },
  'event.knowledge_invented': { note: '发明一项知识', slots: ['me', 'town', 'knowledge'], form: 'subject' },
  'event.knowledge_rediscovered': { note: '重新发现一项失传的知识', slots: ['me', 'town', 'knowledge'], form: 'subject' },
  'event.knowledge_archived': { note: '档案馆抄录知识，留作保存', slots: ['town', 'knowledge'], form: 'free' },
  'event.knowledge_lost': { note: '知识失传', slots: ['knowledge'], form: 'free' },
  'event.village_founded': { note: '带人建起新村；name 是村名', slots: ['me', 'place', 'name'], form: 'subject', sample: { name: '云下村' } },
  'event.nation_formed': { note: '脱离旧国，自立新国', slots: ['me', 'town', 'from', 'name'], form: 'free', sample: { name: '霜国' } },
  'event.nation_joined': { note: '一国归附另一国', slots: ['name', 'to'], form: 'free', sample: { name: '霜国' } },
  'event.nation_dissolved': { note: '一国灭亡或并入别国', slots: ['name'], form: 'free', sample: { name: '霜国' } },
  'event.war_declared': { note: '两国开战，from 先宣战', slots: ['from', 'to'], form: 'free' },
  'event.war_campaign': { note: '一场战役；winner 胜，loser 败，toll 是双方伤亡合计，带单位', slots: ['winner', 'town', 'loser', 'toll'], form: 'free' },
  'event.war_shortage': { note: '交战的一国军需不足', slots: ['name'], form: 'free', sample: { name: '霜国' } },
  'event.war_ended': { note: '两国罢兵，没有胜负；span 是打了多久，toll 是死伤合计，都带单位', slots: ['from', 'to', 'span', 'toll'], form: 'free', sample: { span: '1 年 4 个月' } },
  'event.war_won': { note: '两国之战分出胜负；span 是打了多久，toll 是死伤合计，都带单位', slots: ['from', 'to', 'span', 'winner', 'toll'], form: 'free', sample: { span: '1 年 4 个月' } },
  'event.settlement_taken': { note: '因战争，一地从 from 归入 to', slots: ['town', 'from', 'to'], form: 'free' },
  'event.transfer': { note: '主事者在两地之间调拨物资；goods 是数量和物资，带单位', slots: ['me', 'goods', 'from', 'to'], form: 'subject', sample: { from: '渡津町', to: '霜岭堡' } },
  'event.wish_received': { note: 'me 接手时接下先人 other 的遗愿；wish 是要办的事', slots: ['me', 'other', 'wish'], form: 'subject' },
  'event.wish_fulfilled': { note: 'me 办成了先人 other 的遗愿', slots: ['me', 'other', 'wish'], form: 'subject' },
  'event.wish_lapsed': { note: '先人 other 的遗愿没办成，就此作罢', slots: ['me', 'other', 'wish'], form: 'subject' },
  'event.retired': { note: '自己决定退隐', slots: ['me'], form: 'subject' },
  'event.life_lapsed': { note: '一件事还悬着，牵涉的 other 已经去世；title 是那件事的名称', slots: ['title', 'other'], form: 'free' },
  'event.story_begun': { note: '遇上一段连环故事；title 是故事的名称', slots: ['me', 'title'], form: 'subject' },
  'event.story_passed': { note: '继承人接着经历先人没有走完的故事', slots: ['me', 'title'], form: 'subject' },
  'event.story_lapsed': { note: '拖得太久，故事没有了下文', slots: ['me', 'title'], form: 'subject' },
  'event.story_lapsed_dropped': { note: '自己放下了一段故事', slots: ['me', 'title'], form: 'subject' },
  'event.story_lapsed_gone': { note: '故事里的人已经去世，没有了下文', slots: ['me', 'title'], form: 'free' },
  'event.story_lapsed_passed': { note: '主角去世或退隐，故事没有人接着经历', slots: ['me', 'title'], form: 'free' },
  'event.life_late': { note: '接在一个选择前面：拖了很久才拿定主意。后面由程序接冒号和那句话', slots: [], form: 'clause' },
  'combat.guard': { note: '这一回合只防守', slots: ['me'], form: 'subject' },
  'combat.advance': { note: 'me 朝 other 靠近一步，还没有出手', slots: ['me', 'other'], form: 'subject' },
  'combat.feint': { note: 'me 虚晃一招，other 露出破绽，没有受伤', slots: ['me', 'other'], form: 'subject' },
  'combat.assist': { note: 'me 扶起倒地的同伴 other', slots: ['me', 'other'], form: 'subject' },
  'combat.restrain': { note: 'me 制住已经倒地的 other', slots: ['me', 'other'], form: 'subject' },
  'combat.finish': { note: 'me 杀死已经倒地的 other', slots: ['me', 'other'], form: 'subject' },
  'combat.retreat': { note: 'me 撤出战斗，成功', slots: ['me'], form: 'subject' },
  'combat.retreat_failed': { note: 'me 想撤出战斗，没有成功', slots: ['me'], form: 'subject' },
  'combat.taijutsu_light': { note: '体术打中，伤得轻；technique 是招式，damage 带单位', slots: ['me', 'technique', 'other', 'damage'], form: 'free' },
  'combat.taijutsu_medium': { note: '体术打中，伤得不轻不重', slots: ['me', 'technique', 'other', 'damage'], form: 'free' },
  'combat.taijutsu_heavy': { note: '体术打中，伤得重', slots: ['me', 'technique', 'other', 'damage'], form: 'free' },
  'combat.taijutsu_miss': { note: '体术落空，没有造成伤害', slots: ['me', 'technique', 'other'], form: 'free' },
  'combat.ninjutsu_light': { note: '忍术打中，伤得轻；technique 可能是飞镖、火或影子一类', slots: ['me', 'technique', 'other', 'damage'], form: 'free' },
  'combat.ninjutsu_medium': { note: '忍术打中，伤得不轻不重；technique 可能是飞镖、火或影子一类', slots: ['me', 'technique', 'other', 'damage'], form: 'free' },
  'combat.ninjutsu_heavy': { note: '忍术打中，伤得重；technique 可能是飞镖、火或影子一类', slots: ['me', 'technique', 'other', 'damage'], form: 'free' },
  'combat.ninjutsu_miss': { note: '忍术落空，没有造成伤害', slots: ['me', 'technique', 'other'], form: 'free' },
  'combat.genjutsu_light': { note: '幻术生效，伤得轻；幻术伤的是心神', slots: ['me', 'technique', 'other', 'damage'], form: 'free' },
  'combat.genjutsu_medium': { note: '幻术生效，伤得不轻不重；幻术伤的是心神', slots: ['me', 'technique', 'other', 'damage'], form: 'free' },
  'combat.genjutsu_heavy': { note: '幻术生效，伤得重；幻术伤的是心神', slots: ['me', 'technique', 'other', 'damage'], form: 'free' },
  'combat.genjutsu_miss': { note: '幻术没有生效，没有造成伤害', slots: ['me', 'technique', 'other'], form: 'free' },
  'combat.other_light': { note: '用医者或匠人的手段打中，伤得轻；technique 如点穴、机关索', slots: ['me', 'technique', 'other', 'damage'], form: 'free', sample: { technique: '机关索' } },
  'combat.other_medium': { note: '用医者或匠人的手段打中，伤得不轻不重；technique 如点穴、机关索', slots: ['me', 'technique', 'other', 'damage'], form: 'free', sample: { technique: '机关索' } },
  'combat.other_heavy': { note: '用医者或匠人的手段打中，伤得重；technique 如点穴、机关索', slots: ['me', 'technique', 'other', 'damage'], form: 'free', sample: { technique: '机关索' } },
  'combat.other_miss': { note: '用医者或匠人的手段，落空；technique 如点穴、机关索', slots: ['me', 'technique', 'other'], form: 'free', sample: { technique: '机关索' } },
  'story.age': { note: '隔了多年，用年纪起头；age 是中文数字', slots: ['age'], form: 'clause', sample: { age: '三十五' } },
  'story.same_year': { note: '与上一件事同年', slots: [], form: 'clause' },
  'story.next_year': { note: '在上一件事的次年', slots: [], form: 'clause' },
  'story.later': { note: '过了几年；gap 如“三年”', slots: ['gap'], form: 'clause' },
  'story.born_here': { note: '开头：生在编年史之内；clan 如“，是风见氏的人”，也可能为空，所以要放在句末', slots: ['me', 'when', 'place', 'clan'], form: 'subject', sample: { clan: '，是风见氏的人' } },
  'story.born_before': { note: '开头：生在编年史之前；clan 如“，是风见氏的人”，也可能为空，所以要放在句末', slots: ['me', 'clan'], form: 'subject', sample: { clan: '，是风见氏的人' } },
  'story.parents': { note: '接在出生之后：父母是谁；parents 如“风见岚与川濑言”，也可能只有一人', slots: ['parents'], form: 'free' },
  'story.arrival': { note: '搬来定居', slots: ['when', 'town'], form: 'free' },
  'story.bloodline': { note: '身负血脉；接在出身之后', slots: ['blood'], form: 'free' },
  'story.captor': { note: '一生中的一件事：me 俘获了 other', slots: ['me', 'other'], form: 'subject' },
  'story.arrest': { note: '一生中的一件事：me 捉住 other，押到 town 受审', slots: ['me', 'other', 'town'], form: 'subject' },
  'story.learned': { note: '一生中的一件事：me 跟 other 学完一门技能', slots: ['me', 'other', 'skill'], form: 'subject' },
  'story.office': { note: '一生中的一件事：做了一地的主事', slots: ['me', 'town'], form: 'subject' },
  'story.fight_win': { note: '一生中的一件事：敌对交手，me 胜了；other 是一人，或“某某等人”。后面可能接“，某某死于此战”', slots: ['me', 'place', 'other'], form: 'clause', sample: { other: '川濑渡等人' } },
  'story.fight_lose': { note: '一生中的一件事：敌对交手，me 败了；other 是一人，或“某某等人”。后面可能接“，某某死于此战”', slots: ['me', 'place', 'other'], form: 'clause', sample: { other: '川濑渡等人' } },
  'story.fight_draw': { note: '一生中的一件事：敌对交手，未分胜负；other 是一人，或“某某等人”。后面可能接“，某某死于此战”', slots: ['me', 'place', 'other'], form: 'clause', sample: { other: '川濑渡等人' } },
  'story.fight_escaped': { note: '一生中的一件事：敌对交手，其中一方脱身，没有写是哪一方；other 是一人，或“某某等人”', slots: ['me', 'place', 'other'], form: 'clause', sample: { other: '川濑渡等人' } },
  'story.best_skill': { note: '最拿手的技能；前面可能接人名', slots: ['skill'], form: 'free' },
  'story.contracts': { note: '完成过多少合约；count 如“两份”，前面可能接人名', slots: ['count'], form: 'free', sample: { count: '两份' } },
  'story.children': { note: '有几个孩子；count 如“两个”，names 是名字，可能以“等人”结尾；前面可能接人名', slots: ['count', 'names'], form: 'free', sample: { count: '两个', names: '风见遥、风见岚' } },
  'story.childless': { note: '有过伴侣，没有子女；前面可能接人名', slots: [], form: 'free' },
  'story.pupils': { note: '教过几名弟子；count 如“两名”，names 是名字，可能以“等人”结尾；前面可能接人名', slots: ['count', 'names'], form: 'free', sample: { count: '两名', names: '霜月岚、川濑言' } },
  'story.nature': { note: '旁人眼里的性情；traits 如“重情守诺，又步步为营”', slots: ['traits'], form: 'free' },
  'story.unfinished': { note: '在世者的结尾；age 是中文数字', slots: ['me', 'age'], form: 'subject', sample: { age: '三十五' } },
  'story.end_age': { note: '结尾：何时寿终；age 是中文数字', slots: ['me', 'when', 'age'], form: 'free', sample: { age: '七十二' } },
  'story.end_illness': { note: '结尾：何时病逝；age 是中文数字', slots: ['me', 'when', 'age'], form: 'free', sample: { age: '七十二' } },
  'story.end_combat': { note: '结尾：何时死于战斗；age 是中文数字', slots: ['me', 'when', 'age'], form: 'free', sample: { age: '三十五' } },
  'story.end_infant': { note: '结尾：不满一岁就夭折', slots: ['me', 'when', 'cause'], form: 'free' },
  'story.remembered': { note: '结尾：去世时的名声；fame 是半句话，如“在乡里颇受敬重”', slots: ['fame'], form: 'free' },
  'story.fame_high': { note: '名声极好，嵌在“那时，……。”里', slots: [], form: 'clause' },
  'story.fame_good': { note: '名声不错，嵌在“那时，……。”里', slots: [], form: 'clause' },
  'story.fame_none': { note: '默默无闻，嵌在“那时，……。”里', slots: [], form: 'clause' },
  'story.fame_bad': { note: '名声不好，嵌在“那时，……。”里', slots: [], form: 'clause' },
  'story.fame_worst': { note: '名声极坏，嵌在“那时，……。”里', slots: [], form: 'clause' },
  'story.handed': { note: '结尾：故事由继承人 other 接着讲', slots: ['other'], form: 'free' },
} as const satisfies Record<string, PhraseSpec>;
export type PhraseKey = keyof typeof PHRASES;

/** 同一颗种子总是选中同一句，重看时文字不变。turn 逐次加一时依次轮换，相邻的两句不会相同。 */
export function phrase(key: PhraseKey, seed: number, turn = 0): string {
  const lines = PHRASE_DATA[key];
  let hash = 2166136261;
  for (const char of `${key}:${seed}`) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  return lines[(((hash ^ (hash >>> 15)) >>> 0) + turn) % lines.length];
}
/** 同一件事因缘由不同而有不同的写法：有「用处_缘由」就用它，没有就用「用处」本身。 */
export const variant = (base: PhraseKey, reason: unknown): PhraseKey => {
  const key = `${base}_${String(reason)}`;
  return Object.hasOwn(PHRASE_DATA, key) ? key as PhraseKey : base;
};

/** 数字与相邻的汉字之间空一格：槽位的值以数字开头或结尾时由此补上。 */
export const spaced = (before: string, after: string): string =>
  ((/\p{Script=Han}$/u.test(before) && /^\d/.test(after)) || (/\d$/.test(before) && /^\p{Script=Han}/u.test(after)) ? ' ' : '');
/** 一处用处的全部示例值。 */
export const samplesOf = (key: string): Record<string, string> => {
  const { slots, sample } = (PHRASES as Record<string, PhraseSpec>)[key];
  return Object.fromEntries(slots.map((slot) => [slot, sample?.[slot] ?? SAMPLES[slot] ?? '']));
};
/** 用示例值填好的一句，与游戏里读到的样子一致。 */
export function readSample(key: string, line: string): string {
  const cast = samplesOf(key);
  return line.split(/\{(\w+)\}/).map((part, index) => (index % 2 === 0 ? part : cast[part] ?? '')).reduce((text, part) => `${text}${spaced(text, part)}${part}`, '');
}

/** 一句话的全部问题。 */
export function phraseIssues(key: string, line: string): string[] {
  const spec = (PHRASES as Record<string, PhraseSpec>)[key];
  if (spec === undefined) return [`没有「${key}」这个用处；可用的见 src/ui/phrases.ts`];
  const out: string[] = [];
  const used = [...line.matchAll(/\{([^{}]*)\}/g)].map((match) => match[1]);
  for (const name of new Set(used)) if (!spec.slots.includes(name)) out.push(`不能用 {${name}}，只能用 ${spec.slots.map((slot) => `{${slot}}`).join('、') || '纯文字'}`);
  for (const slot of spec.slots) if (!used.includes(slot)) out.push(`漏了 {${slot}}`);
  if (/[{}]/.test(line.replace(/\{[^{}]*\}/g, ''))) out.push('有不成对的花括号');
  if (spec.form === 'subject' && !line.startsWith('{me}')) out.push('必须以 {me} 开头');
  if (out.length === 0) {
    const read = readSample(key, line);
    if (/[，。、；：！？]{2}/u.test(read)) out.push(`标点重复，读出来是「${read}」`);
    if (/(岁|个月|份|枚|人|钱币|伤害|合约|资格)\1/u.test(read)) out.push(`用词重复，槽位的值里已经有了，读出来是「${read}」`);
  }
  if (spec.form === 'clause' ? /[，。、；：！？]$/u.test(line) : !line.endsWith('。')) out.push(spec.form === 'clause' ? '是半句话，结尾不要标点' : '要以句号结尾');
  return out;
}
