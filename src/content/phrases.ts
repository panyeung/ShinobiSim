// 由 npm run content 从 content/ 生成，不要手改。
import type { PhraseKey } from '../ui/phrases';

export const PHRASE_DATA: Record<PhraseKey, readonly string[]> = {
  "combat.guard": [
    "{me}收势防守。",
    "{me}稳住身形，守住门户。",
    "{me}不急着出手，先护住自己。"
  ],
  "combat.advance": [
    "{me}向{other}逼近一步。",
    "{me}朝{other}踏前一步。",
    "{me}又近了{other}一步。"
  ],
  "combat.feint": [
    "{me}虚晃一招，{other}露出破绽。",
    "{me}佯装进攻，{other}上了当，门户大开。",
    "{me}肩头一动，引得{other}露出空当。"
  ],
  "combat.assist": [
    "{me}扶起{other}。",
    "{me}把倒地的{other}拉了起来。"
  ],
  "combat.restrain": [
    "{me}制服了{other}。",
    "{me}按住了倒地的{other}。"
  ],
  "combat.finish": [
    "{me}了结了{other}。",
    "{me}没有给倒地的{other}留活路。"
  ],
  "combat.retreat": [
    "{me}抽身离去。",
    "{me}寻到空隙，退出了战斗。"
  ],
  "combat.retreat_failed": [
    "{me}想要抽身，被拦下。",
    "{me}往后退去，又被截住。"
  ],
  "combat.taijutsu_light": [
    "{me}以「{technique}」擦中{other}，造成{damage}。",
    "{me}的「{technique}」没有吃实，只让{other}受了{damage}。",
    "{other}卸去大半力道，仍被{me}的「{technique}」带到，受了{damage}。"
  ],
  "combat.taijutsu_medium": [
    "{me}以「{technique}」击中{other}，造成{damage}。",
    "{other}没能避开{me}的「{technique}」，受了{damage}。",
    "{me}一记「{technique}」打在{other}身上，造成{damage}。"
  ],
  "combat.taijutsu_heavy": [
    "{me}以「{technique}」重重击中{other}，造成{damage}。",
    "{me}的「{technique}」结结实实落在{other}身上，造成{damage}。",
    "{other}被{me}的「{technique}」打得站立不稳，受了{damage}。"
  ],
  "combat.taijutsu_miss": [
    "{me}以「{technique}」攻向{other}，落空。",
    "{other}闪开了{me}的「{technique}」。",
    "{me}的「{technique}」慢了半拍，没有碰到{other}。"
  ],
  "combat.ninjutsu_light": [
    "{me}以「{technique}」擦中{other}，造成{damage}。",
    "{me}的「{technique}」大半落空，余势仍伤到{other}，造成{damage}。",
    "{other}避开了{me}的「{technique}」的锋头，还是受了{damage}。"
  ],
  "combat.ninjutsu_medium": [
    "{me}以「{technique}」击中{other}，造成{damage}。",
    "{me}抬手便是「{technique}」，{other}躲闪不及，受了{damage}。",
    "{me}的「{technique}」追上{other}，造成{damage}。"
  ],
  "combat.ninjutsu_heavy": [
    "{me}以「{technique}」重重击中{other}，造成{damage}。",
    "{me}的「{technique}」正中{other}，造成{damage}。",
    "{other}没能躲开，被{me}的「{technique}」打个正着，受了{damage}。"
  ],
  "combat.ninjutsu_miss": [
    "{me}以「{technique}」攻向{other}，落空。",
    "{me}使出「{technique}」，{other}已经不在原处。",
    "{other}看破了{me}的「{technique}」，没有受伤。"
  ],
  "combat.genjutsu_light": [
    "{me}以「{technique}」扰动{other}，造成{damage}。",
    "{other}在{me}的「{technique}」里恍惚了一瞬，受了{damage}。",
    "{other}很快挣脱{me}的「{technique}」，只受了{damage}。"
  ],
  "combat.genjutsu_medium": [
    "{me}以「{technique}」击中{other}，造成{damage}。",
    "{other}陷进{me}的「{technique}」，受了{damage}。",
    "{me}的「{technique}」乱了{other}的心神，造成{damage}。"
  ],
  "combat.genjutsu_heavy": [
    "{me}以「{technique}」重创{other}，造成{damage}。",
    "{other}在{me}的「{technique}」里分不清真假，受了{damage}。",
    "{me}的「{technique}」牢牢困住{other}的心神，造成{damage}。"
  ],
  "combat.genjutsu_miss": [
    "{me}以「{technique}」攻向{other}，落空。",
    "{other}没有被{me}的「{technique}」迷住。",
    "{me}施展「{technique}」，{other}不为所动。"
  ],
  "combat.other_light": [
    "{me}以「{technique}」擦中{other}，造成{damage}。",
    "{me}的「{technique}」偏了几分，{other}受了{damage}。"
  ],
  "combat.other_medium": [
    "{me}以「{technique}」击中{other}，造成{damage}。",
    "{other}着了{me}的「{technique}」，受了{damage}。",
    "{me}看准时机使出「{technique}」，{other}受了{damage}。"
  ],
  "combat.other_heavy": [
    "{me}以「{technique}」重重击中{other}，造成{damage}。",
    "{me}的「{technique}」正中要害，{other}受了{damage}。"
  ],
  "combat.other_miss": [
    "{me}以「{technique}」攻向{other}，落空。",
    "{other}识破了{me}的「{technique}」，避了过去。",
    "{me}使出「{technique}」，差了一点，{other}没有受伤。"
  ],
  "event.protagonist": [
    "故事从{me}开始讲起。"
  ],
  "event.control_inherited": [
    "{other}接过了{me}的人生。"
  ],
  "event.control_retired": [
    "{me}退隐，再无人继承这个故事。"
  ],
  "event.control_ended": [
    "{me}去世，再无人继承这个故事。"
  ],
  "event.death_age": [
    "{me}去世，享年{age}。",
    "{me}寿终，活了{age}。",
    "{me}走完了一生，享年{age}。",
    "{me}年老离世，享年{age}。"
  ],
  "event.death_illness": [
    "{me}去世，享年{age}，因病。",
    "{me}病故，享年{age}。",
    "{me}一病不起，去世时{age}。",
    "{me}没能熬过这场病，活了{age}。"
  ],
  "event.death_combat": [
    "{me}去世，享年{age}，死于战斗。",
    "{me}在交手中丧命，享年{age}。",
    "{me}没能从战斗中活下来，享年{age}。"
  ],
  "event.awakening": [
    "{me}经历了{path}。"
  ],
  "event.awakening_weakened": [
    "{me}的{path}开始衰退。"
  ],
  "event.awakening_ended": [
    "{me}失去了{path}的力量。"
  ],
  "event.awakening_buried": [
    "{me}带走了{path}的力量。"
  ],
  "event.artifact_inherited": [
    "{other}继承了{me}的{artifact}。"
  ],
  "event.artifact_gifted": [
    "{me}把{artifact}赠给{other}。"
  ],
  "event.artifact_recovered": [
    "{me}从遗迹深处取回了{artifact}。"
  ],
  "event.artifact_lost": [
    "{artifact}随{me}的死下落不明。"
  ],
  "event.artifact_given": [
    "{me}得到了{artifact}。",
    "{me}从此有了{artifact}。",
    "{me}收下了{artifact}。"
  ],
  "event.artifact_found": [
    "{me}在{where}中得到{artifact}。"
  ],
  "event.artifact_destroyed": [
    "{artifact}毁于遗迹坍塌。"
  ],
  "event.captured": [
    "{me}被{other}俘获。"
  ],
  "event.captive_released": [
    "{me}获释。"
  ],
  "event.captive_released_captor_died": [
    "{me}在看守者死去后得以脱身。"
  ],
  "event.captive_released_captor_captured": [
    "{me}在看守者自己被俘后得以脱身。"
  ],
  "event.captive_released_sentenced": [
    "{me}服过劳役，获释。"
  ],
  "event.escape_succeeded": [
    "{me}从{other}手中逃脱。"
  ],
  "event.escape_failed": [
    "{me}试图逃脱，没有成功（成算{chance}）。"
  ],
  "event.injury_healed": [
    "{me}的{areas}伤势痊愈。"
  ],
  "event.illness": [
    "{me}患上{illness}。"
  ],
  "event.illness_bad": [
    "{me}患上{illness}，病情不轻。"
  ],
  "event.illness_grave": [
    "{me}患上{illness}，病情危重。"
  ],
  "event.illness_ended": [
    "{me}的{illness}好了。"
  ],
  "event.outbreak": [
    "{place}出现热病，最早病倒的是{me}。"
  ],
  "event.treatment_better": [
    "{me}为{other}医治{ailment}，有所好转。",
    "{me}替{other}看{ailment}，见了效。",
    "{me}治过之后，{other}的{ailment}轻了些。"
  ],
  "event.treatment_same": [
    "{me}为{other}医治{ailment}，未见起色。",
    "{me}替{other}看{ailment}，没有见效。",
    "{me}治过之后，{other}的{ailment}还是老样子。"
  ],
  "event.treatment_self_better": [
    "{me}为自己医治{ailment}，有所好转。",
    "{me}给自己治{ailment}，见了效。"
  ],
  "event.treatment_self_same": [
    "{me}为自己医治{ailment}，未见起色。",
    "{me}给自己治{ailment}，没有见效。"
  ],
  "event.food_shortage": [
    "{town}粮食不够吃了。"
  ],
  "event.realm_entered": [
    "{me}踏入{realm}。"
  ],
  "event.realm_left": [
    "{me}离开了{realm}。"
  ],
  "event.realm_left_ejected": [
    "{me}离开了{realm}，是被驱逐出来的。"
  ],
  "event.realm_left_timeout": [
    "{me}离开了{realm}，入口不再容人停留。"
  ],
  "event.realm_left_visitor_died": [
    "{me}离开了{realm}，以死亡的方式。"
  ],
  "event.realm_trapped": [
    "{me}被困在{realm}，至少{span}。"
  ],
  "event.realm_trial_passed": [
    "{me}通过了{realm}的试炼。"
  ],
  "event.realm_trial_failed": [
    "{me}没能通过{realm}的试炼。"
  ],
  "event.qualified": [
    "{me}获得{rank}{career}资格。",
    "{me}通过考核，成了{rank}{career}。",
    "{me}拿到了{rank}{career}的资格。"
  ],
  "event.pact_made": [
    "{me}与{patron}立下{pact}。"
  ],
  "event.pact_breached": [
    "{me}没能按时供奉{patron}（{times}）。"
  ],
  "event.pact_ended": [
    "{me}与{patron}的{pact}终止。"
  ],
  "event.pact_ended_fulfilled": [
    "{me}与{patron}的{pact}期满。"
  ],
  "event.pact_ended_broken": [
    "{me}与{patron}的{pact}破裂。"
  ],
  "event.travel_started": [
    "{me}启程前往{place}，路上要{span}。",
    "{me}动身去{place}，要走{span}。",
    "{me}上路了，去{place}有{span}的路程。",
    "{me}收拾行装往{place}去，{span}后能到。"
  ],
  "event.arrived": [
    "{me}抵达{place}。",
    "{me}到了{place}。",
    "{me}一路走来，到了{place}。",
    "{me}走完这段路，进了{place}。"
  ],
  "event.teaching_started": [
    "{me}开始教{other}{skill}。",
    "{me}答应教{other}{skill}。",
    "{me}收{other}做学生，教{skill}。"
  ],
  "event.teaching_finished": [
    "{me}跟随{other}学完了{skill}课程。",
    "{me}在{other}门下学完了{skill}。",
    "{me}把{other}教的{skill}学完了。"
  ],
  "event.technique_learned": [
    "{me}领会了「{technique}」。",
    "{me}练成了「{technique}」。",
    "{me}自己琢磨出了「{technique}」的门道。"
  ],
  "event.technique_taught": [
    "{me}从{other}处学到秘传「{technique}」。",
    "{me}得{other}传授秘传「{technique}」。"
  ],
  "event.training_stopped_coins": [
    "{me}付不起苦修的开销，停了下来。",
    "{me}钱不够用，苦修只好作罢。",
    "{me}手头见底，停了苦修。"
  ],
  "event.training_stopped_tired": [
    "{me}精疲力尽，停下了修行。",
    "{me}练到没了力气，只好停下。",
    "{me}实在撑不住，把修行放下了。"
  ],
  "event.training_done": [
    "{me}结束了{skill}修习。",
    "{me}这一段{skill}练完了。",
    "{me}按时练完了{skill}。"
  ],
  "event.rest_done": [
    "{me}休养完毕。",
    "{me}歇够了。"
  ],
  "event.couple_formed": [
    "{me}与{other}结为伴侣。",
    "{me}和{other}成了一家人。",
    "{me}与{other}结了亲。",
    "{me}和{other}决定一起过日子。"
  ],
  "event.couple_ended": [
    "{me}与{other}分开了。",
    "{me}和{other}不再是伴侣。",
    "{me}与{other}各过各的了。"
  ],
  "event.birth": [
    "{me}与{other}迎来了孩子{child}。",
    "{me}和{other}有了孩子，取名{child}。",
    "{me}与{other}的孩子出生了，叫{child}。",
    "{me}和{other}家里添了{child}。"
  ],
  "event.birth_alone": [
    "{me}出生。"
  ],
  "event.expecting": [
    "{me}与{other}即将迎来孩子。"
  ],
  "event.newcomer": [
    "{me}来到{town}定居，擅长{skill}。"
  ],
  "event.good_time": [
    "{me}和{other}相处得很愉快。",
    "{me}和{other}聊到很晚才散。",
    "{me}和{other}说得投机。",
    "{me}和{other}一道坐了许久，有说有笑。"
  ],
  "event.bad_time": [
    "{me}和{other}话不投机。",
    "{me}和{other}没说几句就各自走开了。",
    "{me}和{other}说着说着争了起来。",
    "{me}和{other}见了面，彼此都没有好脸色。"
  ],
  "event.combat_spar_win": [
    "{me}在{place}与{other}切磋，{lead}一方胜出",
    "{me}与{other}在{place}过招，{lead}一方占了上风",
    "{me}在{place}同{other}比试，胜的是{lead}一方"
  ],
  "event.combat_spar_lose": [
    "{me}在{place}与{other}切磋，{lead}一方落败",
    "{me}与{other}在{place}过招，{lead}一方输了",
    "{me}在{place}同{other}比试，{lead}一方没能取胜"
  ],
  "event.combat_spar_draw": [
    "{me}在{place}与{other}切磋，未分胜负",
    "{me}在{place}同{other}比试，谁也没有占到便宜"
  ],
  "event.combat_spar_escaped": [
    "{me}在{place}与{other}切磋，{lead}一方脱身而去",
    "{me}在{place}同{other}比试，{lead}一方中途退走"
  ],
  "event.combat_fight_win": [
    "{me}在{place}与{other}交手，{lead}一方胜出",
    "{me}与{other}在{place}动了真格，{lead}一方得胜",
    "{me}在{place}对上{other}，打赢的是{lead}一方"
  ],
  "event.combat_fight_lose": [
    "{me}在{place}与{other}交手，{lead}一方落败",
    "{me}与{other}在{place}动了真格，{lead}一方败下阵来",
    "{me}在{place}对上{other}，{lead}一方没能打赢"
  ],
  "event.combat_fight_draw": [
    "{me}在{place}与{other}交手，未分胜负",
    "{me}在{place}对上{other}，谁也没能胜过谁"
  ],
  "event.combat_fight_escaped": [
    "{me}在{place}与{other}交手，{lead}一方脱身而去",
    "{me}在{place}对上{other}，{lead}一方且战且退，走脱了"
  ],
  "event.combat_deaths": [
    "{dead}死于此战"
  ],
  "event.contract_created": [
    "{town}发布了{kind}合约，酬金{pay}。",
    "{town}贴出{kind}合约，出价{pay}。",
    "{town}有一份{kind}合约待人来接，酬金{pay}。",
    "{town}出{pay}，招人接一份{kind}合约。"
  ],
  "event.contract_accepted": [
    "{me}接下{town}的{kind}合约。",
    "{me}应下了{town}的{kind}合约。",
    "{me}从{town}领了一份{kind}合约。"
  ],
  "event.contract_loaded": [
    "{me}在{town}装上{goods}。",
    "{me}到{town}取了{goods}。",
    "{me}在{town}点清{goods}，装好待运。"
  ],
  "event.contract_completed": [
    "{me}完成{town}的{kind}合约，得{pay}。",
    "{me}把{town}的{kind}合约办妥，领到{pay}。",
    "{me}交了{town}的{kind}合约，收下{pay}。",
    "{me}做完{town}的{kind}合约，酬金{pay}到手。"
  ],
  "event.contract_ended": [
    "{town}的一份{kind}合约结束。"
  ],
  "event.contract_ended_taker_died": [
    "{town}的一份{kind}合约作罢，接下它的人去世了。"
  ],
  "event.contract_ended_expired": [
    "{town}的一份{kind}合约无人接取而过期。",
    "{town}的{kind}合约过了期限，始终没有人接。",
    "{town}收回一份{kind}合约，没有等到接它的人。"
  ],
  "event.contract_ended_late": [
    "{town}的一份{kind}合约逾期未完成。",
    "{town}的{kind}合约过了期限，还没有办成。"
  ],
  "event.contract_ended_abandoned": [
    "{town}的一份{kind}合约被放弃。"
  ],
  "event.contract_ended_robbed": [
    "{town}的一份{kind}合约在路上被劫。"
  ],
  "event.contract_ended_beaten": [
    "{town}的一份{kind}合约因不敌对方而作罢。"
  ],
  "event.contract_ended_botched": [
    "{town}的{kind}合约办砸了，到此作罢。",
    "{kind}的事没有办成，{town}收回了合约。",
    "{town}另想办法去了，{kind}的合约不再作数。"
  ],
  "event.contract_ended_exposed": [
    "{town}的一份{kind}合约因败露而作废。"
  ],
  "event.contract_ended_target_died": [
    "{town}的一份{kind}合约因当事人去世而作罢。"
  ],
  "event.contract_ended_reunited": [
    "{town}的一份{kind}合约作罢，两人已经重逢。"
  ],
  "event.contract_ended_withdrawn": [
    "{town}的一份{kind}合约撤回了。"
  ],
  "event.contract_ended_target_held": [
    "{town}的一份{kind}合约作罢，人已被别人拿下。"
  ],
  "event.contract_ended_moved_on": [
    "{town}的一份{kind}合约作罢，当事人已经离开。"
  ],
  "event.contract_ended_settled": [
    "{town}的一份{kind}合约作罢，两人自己和好了。"
  ],
  "event.patrol_injury": [
    "{me}巡逻时伤到{area}。"
  ],
  "event.ambush_repelled": [
    "{me}护送途中遇上劫匪，将其打退。"
  ],
  "event.ambush_robbed": [
    "{me}护送途中遇上劫匪，寡不敌众，货物被抢走。"
  ],
  "event.person_found": [
    "{me}在{place}找到了{other}。"
  ],
  "event.lead_found": [
    "{me}扑了个空，听人说{other}去了{place}。"
  ],
  "event.mediated": [
    "{me}居中调解，{other}与{third}终于肯坐下来喝一杯。"
  ],
  "event.mediated_failed": [
    "{me}居中调解，{other}与{third}不欢而散，只好改日再谈。"
  ],
  "event.sentenced": [
    "{me}被{other}押到{town}受审。"
  ],
  "event.infiltrated_done": [
    "{me}潜入{town}，摸清了底细。"
  ],
  "event.infiltrated_hurt": [
    "{me}潜入{town}，行迹败露，负伤逃出。"
  ],
  "event.infiltrated_caught": [
    "{me}潜入{town}，被人识破。"
  ],
  "event.rumor": [
    "听{other}说：{news}。",
    "{other}说起，{news}。",
    "听{other}提到，{news}。",
    "据{other}说，{news}。"
  ],
  "event.ruin_explored": [
    "{me}探索{ruin}。"
  ],
  "event.ruin_explored_loot": [
    "{me}探索{ruin}，发现了文物。"
  ],
  "event.ruin_explored_open": [
    "{me}探索{ruin}，打开了封印。"
  ],
  "event.ruin_explored_recover": [
    "{me}探索{ruin}，取回了封存的文物。"
  ],
  "event.ruin_explored_lore": [
    "{me}探索{ruin}，读到一些旧日的刻文。"
  ],
  "event.ruin_explored_wound": [
    "{me}探索{ruin}，负伤而归。"
  ],
  "event.ruin_opened": [
    "{me}打开了{ruin}，通往{realm}的入口显现。"
  ],
  "event.ruin_collapsed": [
    "{ruin}坍塌了。"
  ],
  "event.creature_slain": [
    "{me}杀死了{creature}。"
  ],
  "event.creature_mauled": [
    "{me}被{creature}所伤。"
  ],
  "event.creature_repelled": [
    "{me}赶走了{creature}。"
  ],
  "event.creature_saved": [
    "{me}赶走了{creature}，护住了{other}。",
    "{me}挡在{other}前面，把{creature}赶走了。",
    "{me}从{creature}跟前救下了{other}。"
  ],
  "event.clan_leader": [
    "{me}成为{clan}之首。"
  ],
  "event.office_filled": [
    "{me}主事{town}。"
  ],
  "event.delegated": [
    "{me}委托{other}代理{town}事务。"
  ],
  "event.resigned": [
    "{me}辞去了职务。"
  ],
  "event.role_filled": [
    "{me}出任{town}{place}的{role}。"
  ],
  "event.institution_founded": [
    "{me}在{town}建起{place}。"
  ],
  "event.institution_declined": [
    "{town}的{place}日渐衰落。"
  ],
  "event.institution_recovered": [
    "{town}的{place}恢复运作。"
  ],
  "event.institution_vacant": [
    "{town}的{place}无人维持，关门了。"
  ],
  "event.institution_unpaid": [
    "{town}的{place}无力支撑，关门了。"
  ],
  "event.knowledge_taught": [
    "{me}在{town}学会了{knowledge}。"
  ],
  "event.research_started": [
    "{me}在{town}开始研究{knowledge}。"
  ],
  "event.research_cancelled": [
    "{town}对{knowledge}的研究中止。"
  ],
  "event.knowledge_invented": [
    "{me}在{town}发明了{knowledge}。"
  ],
  "event.knowledge_rediscovered": [
    "{me}在{town}重新发现了{knowledge}。"
  ],
  "event.knowledge_archived": [
    "{town}的档案馆抄录了{knowledge}。"
  ],
  "event.knowledge_lost": [
    "{knowledge}失传了。"
  ],
  "event.village_founded": [
    "{me}带人在{place}建起新村「{name}」。"
  ],
  "event.nation_formed": [
    "{town}脱离{from}，{me}建立{name}。"
  ],
  "event.nation_joined": [
    "{name}归附{to}。"
  ],
  "event.nation_dissolved": [
    "{name}不复存在。"
  ],
  "event.war_declared": [
    "{from}向{to}宣战。"
  ],
  "event.war_campaign": [
    "{winner}在{town}击败{loser}，双方伤亡{toll}。"
  ],
  "event.war_shortage": [
    "{name}军需不足。"
  ],
  "event.war_ended": [
    "{from}与{to}的战争结束，历时{span}，双方罢兵，死伤{toll}。"
  ],
  "event.war_won": [
    "{from}与{to}的战争结束，历时{span}，{winner}得胜，死伤{toll}。"
  ],
  "event.settlement_taken": [
    "{town}从{from}归入{to}。"
  ],
  "event.transfer": [
    "{me}把{goods}从{from}调往{to}。"
  ],
  "event.wish_received": [
    "{me}接下了{other}的遗愿：{wish}。",
    "{me}记下了{other}托付的事：{wish}。"
  ],
  "event.wish_fulfilled": [
    "{me}办成了{other}的遗愿：{wish}。",
    "{me}替{other}了却了心事：{wish}。"
  ],
  "event.wish_lapsed": [
    "{me}没能办成{other}的遗愿：{wish}。此事就此作罢。"
  ],
  "event.retired": [
    "{me}退隐了。"
  ],
  "event.life_lapsed": [
    "「{title}」还没有结果，{other}已经不在了。"
  ],
  "event.life_late": [
    "迟迟没有拿定主意，最后"
  ],
  "event.story_begun": [
    "{me}遇上了一段故事：「{title}」。",
    "{me}的「{title}」从这个月开始。"
  ],
  "event.story_passed": [
    "{me}接着经历先人没有走完的「{title}」。"
  ],
  "event.story_lapsed": [
    "{me}迟迟没有动作，「{title}」不了了之。",
    "{me}拖了太久，「{title}」没有了下文。"
  ],
  "event.story_lapsed_dropped": [
    "{me}放下了「{title}」，不再过问。"
  ],
  "event.story_lapsed_gone": [
    "「{title}」里的人已经不在，{me}也就无从追问了。"
  ],
  "event.story_lapsed_passed": [
    "「{title}」随着{me}的离开，没有了下文。"
  ],
  "story.age": [
    "{age}岁那年",
    "{age}岁时"
  ],
  "story.same_year": [
    "同一年",
    "也是那一年"
  ],
  "story.next_year": [
    "第二年",
    "转过年来"
  ],
  "story.later": [
    "又过了{gap}"
  ],
  "story.born_here": [
    "{me}于{when}生在{place}{clan}。"
  ],
  "story.born_before": [
    "{me}生在这部编年史动笔之前{clan}。"
  ],
  "story.parents": [
    "父母是{parents}。"
  ],
  "story.arrival": [
    "{when}，来到{town}定居。"
  ],
  "story.bloodline": [
    "身上带着{blood}的血脉。"
  ],
  "story.captor": [
    "{me}俘获了{other}。"
  ],
  "story.arrest": [
    "{me}捉住了{other}，押到{town}受审。"
  ],
  "story.learned": [
    "{me}跟随{other}学完了{skill}。"
  ],
  "story.office": [
    "{me}做了{town}的主事。"
  ],
  "story.fight_win": [
    "{me}在{place}与{other}交手，胜了"
  ],
  "story.fight_lose": [
    "{me}在{place}与{other}交手，败了"
  ],
  "story.fight_draw": [
    "{me}在{place}与{other}交手，未分胜负"
  ],
  "story.fight_escaped": [
    "{me}在{place}与{other}交手，有一方脱身而去"
  ],
  "story.best_skill": [
    "最拿手的是{skill}。",
    "论本领，{skill}最见功夫。"
  ],
  "story.contracts": [
    "前后完成过{count}合约。"
  ],
  "story.children": [
    "有{count}孩子：{names}。"
  ],
  "story.childless": [
    "没有留下子女。"
  ],
  "story.pupils": [
    "教过{count}弟子：{names}。"
  ],
  "story.nature": [
    "相熟的人说起来，都说此人{traits}。"
  ],
  "story.unfinished": [
    "{me}今年{age}岁，故事还没有讲完。"
  ],
  "story.end_age": [
    "{when}，{me}寿终，享年{age}岁。"
  ],
  "story.end_illness": [
    "{when}，{me}因病去世，享年{age}岁。"
  ],
  "story.end_combat": [
    "{when}，{me}死于战斗，享年{age}岁。"
  ],
  "story.end_infant": [
    "{when}，{me}{cause}，还不满一岁。"
  ],
  "story.remembered": [
    "那时，{fame}。"
  ],
  "story.fame_high": [
    "四方都知道这个名字"
  ],
  "story.fame_good": [
    "在乡里颇受敬重"
  ],
  "story.fame_none": [
    "没有多少人提起这个名字"
  ],
  "story.fame_bad": [
    "人们提起时多半摇头"
  ],
  "story.fame_worst": [
    "人们提起时压低了声音"
  ],
  "story.handed": [
    "往后的故事，由{other}接着讲。"
  ]
};
