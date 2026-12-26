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
    "{me}把倒地的{other}拉了起来。",
    "{me}伸手把{other}拽起身来。"
  ],
  "combat.restrain": [
    "{me}制服了{other}。",
    "{me}按住了倒地的{other}。",
    "{me}将倒下的{other}牢牢压住。"
  ],
  "combat.finish": [
    "{me}了结了{other}。",
    "{me}没有给倒地的{other}留活路。",
    "{me}对倒地的{other}下了杀手。"
  ],
  "combat.retreat": [
    "{me}抽身离去。",
    "{me}寻到空隙，退出了战斗。",
    "{me}脱出了战团。"
  ],
  "combat.retreat_failed": [
    "{me}想要抽身，被拦下。",
    "{me}往后退去，又被截住。",
    "{me}没能脱身，又陷进战团。"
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
    "{me}的「{technique}」偏了几分，{other}受了{damage}。",
    "{me}使出「{technique}」，{other}略受{damage}。"
  ],
  "combat.other_medium": [
    "{me}以「{technique}」击中{other}，造成{damage}。",
    "{other}着了{me}的「{technique}」，受了{damage}。",
    "{me}看准时机使出「{technique}」，{other}受了{damage}。"
  ],
  "combat.other_heavy": [
    "{me}以「{technique}」重重击中{other}，造成{damage}。",
    "{me}的「{technique}」正中要害，{other}受了{damage}。",
    "{me}一记「{technique}」打实，{other}吃了{damage}。"
  ],
  "combat.other_miss": [
    "{me}以「{technique}」攻向{other}，落空。",
    "{other}识破了{me}的「{technique}」，避了过去。",
    "{me}使出「{technique}」，差了一点，{other}没有受伤。"
  ],
  "event.protagonist": [
    "故事从{me}开始讲起。",
    "这部编年史记的是{me}。",
    "先从{me}这个人记起。"
  ],
  "event.control_inherited": [
    "{other}接过了{me}的人生。",
    "{me}的故事停下了，往下记{other}。",
    "这支笔从{me}身上移到了{other}身上。"
  ],
  "event.control_retired": [
    "{me}退隐，再无人继承这个故事。",
    "{me}退了下来，这个故事没有人接着走。",
    "{me}就此归隐，编年史停在这里。"
  ],
  "event.control_ended": [
    "{me}去世，再无人继承这个故事。",
    "{me}走了，这个故事没有人接着走。",
    "{me}离世，编年史停在这里。"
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
    "{me}经历了{path}。",
    "{me}身上显出了{path}。",
    "{me}迎来了{path}。"
  ],
  "event.awakening_weakened": [
    "{me}的{path}开始衰退。",
    "{me}察觉{path}的力量不如从前。",
    "{me}身上的{path}一天天淡下去。"
  ],
  "event.awakening_ended": [
    "{me}失去了{path}的力量。",
    "{me}身上的{path}散尽了。",
    "{me}再也使不出{path}的力量。"
  ],
  "event.awakening_buried": [
    "{me}带走了{path}的力量。",
    "{me}身上的{path}随人一起去了。",
    "{me}一死，{path}的力量也跟着没了。"
  ],
  "event.artifact_inherited": [
    "{other}继承了{me}的{artifact}。",
    "{me}留下的{artifact}，到了{other}手里。",
    "{other}收起了{me}留下的{artifact}。"
  ],
  "event.artifact_gifted": [
    "{me}把{artifact}赠给{other}。",
    "{me}将{artifact}交到{other}手中。",
    "{me}解下{artifact}，送给了{other}。"
  ],
  "event.artifact_recovered": [
    "{me}从遗迹深处取回了{artifact}。",
    "{me}把{artifact}带出了遗迹。",
    "{me}在遗迹里重新找回了{artifact}。"
  ],
  "event.artifact_lost": [
    "{artifact}随{me}的死下落不明。",
    "{me}一死，{artifact}不知去向。",
    "{me}死后，再没有人见到{artifact}。"
  ],
  "event.artifact_given": [
    "{me}得到了{artifact}。",
    "{me}从此有了{artifact}。",
    "{me}收下了{artifact}。"
  ],
  "event.artifact_found": [
    "{me}在{where}中得到{artifact}。",
    "{me}从{where}里带出了{artifact}。",
    "{me}在{where}里寻到了{artifact}。"
  ],
  "event.artifact_destroyed": [
    "{artifact}毁于遗迹坍塌。",
    "遗迹坍下来，{artifact}也毁了。",
    "{artifact}碎在坍塌的遗迹里。"
  ],
  "event.captured": [
    "{me}被{other}俘获。",
    "{me}落在了{other}手里。",
    "{me}不敌{other}，被拿住了。"
  ],
  "event.captive_released": [
    "{me}获释。",
    "{me}被放走了。",
    "{me}重新得了自由。"
  ],
  "event.captive_released_captor_died": [
    "{me}在看守者死去后得以脱身。",
    "{me}脱了身，看守的人已经死去。",
    "{me}等来看守者的死讯，得了自由。"
  ],
  "event.captive_released_captor_captured": [
    "{me}在看守者自己被俘后得以脱身。",
    "{me}脱了身，看守的人反被拿住。",
    "{me}因看守者落网而重得自由。"
  ],
  "event.captive_released_sentenced": [
    "{me}服过劳役，获释。",
    "{me}的劳役期满，放了出来。",
    "{me}做完了罚的活，重得自由。"
  ],
  "event.escape_succeeded": [
    "{me}从{other}手中逃脱。",
    "{me}从{other}的看守下脱了身。",
    "{me}寻到空子，甩开了{other}。"
  ],
  "event.escape_failed": [
    "{me}试图逃脱，没有成功（成算{chance}）。",
    "{me}想脱身，没能走成（成算{chance}）。",
    "{me}那一回没逃掉，成算本是{chance}。"
  ],
  "event.injury_healed": [
    "{me}的{areas}伤势痊愈。",
    "{me}的{areas}养好了。",
    "{me}伤过的{areas}，如今已经无碍。"
  ],
  "event.illness": [
    "{me}患上{illness}。",
    "{me}染上了{illness}。",
    "{me}得了{illness}。"
  ],
  "event.illness_bad": [
    "{me}患上{illness}，病情不轻。",
    "{me}得了{illness}，来势不轻。",
    "{me}染上{illness}，病得不轻。"
  ],
  "event.illness_grave": [
    "{me}患上{illness}，病情危重。",
    "{me}得了{illness}，已到危急的地步。",
    "{me}染上{illness}，性命难保。"
  ],
  "event.illness_ended": [
    "{me}的{illness}好了。",
    "{me}的{illness}退了。",
    "{me}熬过了{illness}。"
  ],
  "event.outbreak": [
    "{place}出现热病，最早病倒的是{me}。",
    "{me}在{place}最先染上热病，病气传开了。",
    "热病在{place}起头，头一个倒下的是{me}。"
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
    "{me}给自己治{ailment}，见了效。",
    "{me}动手医自己的{ailment}，好了一些。"
  ],
  "event.treatment_self_same": [
    "{me}为自己医治{ailment}，未见起色。",
    "{me}给自己治{ailment}，没有见效。",
    "{me}医了自己的{ailment}，还是老样子。"
  ],
  "event.food_shortage": [
    "{town}粮食不够吃了。",
    "{town}的存粮见了底。",
    "{town}的米缸空了大半。"
  ],
  "event.realm_entered": [
    "{me}踏入{realm}。",
    "{me}走进了{realm}。",
    "{me}跨进了{realm}的入口。"
  ],
  "event.realm_left": [
    "{me}离开了{realm}。",
    "{me}从{realm}里走了出来。",
    "{me}寻着来路，回出了{realm}。"
  ],
  "event.realm_left_ejected": [
    "{me}离开了{realm}，是被驱逐出来的。",
    "{me}被{realm}赶了出来。",
    "{me}在{realm}待不住，被逐了出来。"
  ],
  "event.realm_left_timeout": [
    "{me}离开了{realm}，入口不再容人停留。",
    "{me}见{realm}的入口将闭，只得退出。",
    "{me}没能在{realm}久留，入口容不下了。"
  ],
  "event.realm_left_visitor_died": [
    "{me}离开了{realm}，以死亡的方式。",
    "{me}死在{realm}，没有走着出来。",
    "{me}进了{realm}，再没能活着回来。"
  ],
  "event.realm_trapped": [
    "{me}被困在{realm}，至少{span}。",
    "{me}陷在{realm}里，少说要{span}。",
    "{me}出不了{realm}，至少得熬{span}。"
  ],
  "event.realm_trial_passed": [
    "{me}通过了{realm}的试炼。",
    "{me}过了{realm}的试炼。",
    "{me}经住了{realm}的考验。"
  ],
  "event.realm_trial_failed": [
    "{me}没能通过{realm}的试炼。",
    "{me}在{realm}的试炼里败下阵来。",
    "{me}没经住{realm}的考验。"
  ],
  "event.qualified": [
    "{me}获得{rank}{career}资格。",
    "{me}通过考核，成了{rank}{career}。",
    "{me}拿到了{rank}{career}的资格。"
  ],
  "event.pact_made": [
    "{me}与{patron}立下{pact}。",
    "{me}同{patron}结下了{pact}。",
    "{me}应了{patron}的条件，订下{pact}。"
  ],
  "event.pact_breached": [
    "{me}没能按时供奉{patron}（{times}）。",
    "{me}误了给{patron}的供奉（{times}）。",
    "{me}失了{patron}的约（{times}）。"
  ],
  "event.pact_ended": [
    "{me}与{patron}的{pact}终止。",
    "{me}和{patron}之间的{pact}就此作罢。",
    "{me}与{patron}的{pact}不再作数。"
  ],
  "event.pact_ended_fulfilled": [
    "{me}与{patron}的{pact}期满。",
    "{me}守满了同{patron}的{pact}。",
    "{me}和{patron}的{pact}到了期。"
  ],
  "event.pact_ended_broken": [
    "{me}与{patron}的{pact}破裂。",
    "{me}一再失约，同{patron}的{pact}断了。",
    "{me}与{patron}的{pact}因失约作废。"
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
    "{me}得{other}传授秘传「{technique}」。",
    "{me}承{other}亲授，学得秘传「{technique}」。"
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
    "{me}歇够了。",
    "{me}养足了精神。"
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
    "{me}出生。",
    "{me}来到了世上。",
    "{me}降生了。"
  ],
  "event.expecting": [
    "{me}与{other}即将迎来孩子。",
    "{me}和{other}要有孩子了。",
    "{me}与{other}就要添一个孩子。"
  ],
  "event.newcomer": [
    "{me}来到{town}定居，擅长{skill}。",
    "{me}搬到{town}落脚，长于{skill}。",
    "{me}在{town}安了家，看家本领是{skill}。"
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
    "{dead}死于此战",
    "{dead}没能活着离开",
    "{dead}当场丧命"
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
    "{town}的一份{kind}合约结束。",
    "{town}那份{kind}的活计了结了。",
    "{town}的{kind}合约到此为止。"
  ],
  "event.contract_ended_taker_died": [
    "{town}的一份{kind}合约作罢，接下它的人去世了。",
    "{town}那份{kind}合约没了下文，接手的人已死。",
    "{town}的{kind}合约落空，接下的人不在了。"
  ],
  "event.contract_ended_expired": [
    "{town}的一份{kind}合约无人接取而过期。",
    "{town}的{kind}合约过了期限，始终没有人接。",
    "{town}收回一份{kind}合约，没有等到接它的人。"
  ],
  "event.contract_ended_late": [
    "{town}的一份{kind}合约逾期未完成。",
    "{town}的{kind}合约过了期限，还没有办成。",
    "{town}的{kind}合约误了期。"
  ],
  "event.contract_ended_abandoned": [
    "{town}的一份{kind}合约被放弃。",
    "{town}那份{kind}合约，接手的人不做了。",
    "{town}的{kind}合约半途丢下了。"
  ],
  "event.contract_ended_robbed": [
    "{town}的一份{kind}合约在路上被劫。",
    "{town}的{kind}合约落空，货在路上被抢。",
    "{town}那份{kind}的货半道遭劫，合约作罢。"
  ],
  "event.contract_ended_beaten": [
    "{town}的一份{kind}合约因不敌对方而作罢。",
    "{town}的{kind}合约没办成，接手的人打不过。",
    "{town}那份{kind}合约，败给对手后作罢。"
  ],
  "event.contract_ended_botched": [
    "{town}的{kind}合约办砸了，到此作罢。",
    "{kind}的事没有办成，{town}收回了合约。",
    "{town}另想办法去了，{kind}的合约不再作数。"
  ],
  "event.contract_ended_exposed": [
    "{town}的一份{kind}合约因败露而作废。",
    "{town}的{kind}合约露了底，只能作废。",
    "{town}那份{kind}合约因行迹败露而告吹。"
  ],
  "event.contract_ended_target_died": [
    "{town}的一份{kind}合约因当事人去世而作罢。",
    "{town}的{kind}合约落空，要办的人已死。",
    "{town}那份{kind}合约不必办了，当事人故去了。"
  ],
  "event.contract_ended_reunited": [
    "{town}的一份{kind}合约作罢，两人已经重逢。",
    "{town}的{kind}合约不必办了，两人已见了面。",
    "{town}那份{kind}合约作废，人已自行团聚。"
  ],
  "event.contract_ended_withdrawn": [
    "{town}的一份{kind}合约撤回了。",
    "{town}收回了那份{kind}合约。",
    "{town}的{kind}合约被发布的人撤下了。"
  ],
  "event.contract_ended_target_held": [
    "{town}的一份{kind}合约作罢，人已被别人拿下。",
    "{town}的{kind}合约作废，目标已落在别人手里。",
    "{town}那份{kind}合约晚了一步，人已被拿住。"
  ],
  "event.contract_ended_moved_on": [
    "{town}的一份{kind}合约作罢，当事人已经离开。",
    "{town}的{kind}合约落空，当事人走了。",
    "{town}那份{kind}合约办不成了，人已不在原处。"
  ],
  "event.contract_ended_settled": [
    "{town}的一份{kind}合约作罢，两人自己和好了。",
    "{town}的{kind}合约不必办了，两人已经和好。",
    "{town}那份{kind}合约作废，两家自己讲和了。"
  ],
  "event.patrol_injury": [
    "{me}巡逻时伤到{area}。",
    "{me}在巡逻时负了伤，伤在{area}。",
    "{me}巡了一趟，{area}带着伤回来。"
  ],
  "event.ambush_repelled": [
    "{me}护送途中遇上劫匪，将其打退。",
    "{me}护着货打退了拦路的劫匪。",
    "{me}在护送途中击退劫匪，货物无失。"
  ],
  "event.ambush_robbed": [
    "{me}护送途中遇上劫匪，寡不敌众，货物被抢走。",
    "{me}护送时遭劫，没能保住货物。",
    "{me}敌不过劫匪，眼看货物被抬走。"
  ],
  "event.person_found": [
    "{me}在{place}找到了{other}。",
    "{me}在{place}寻着了{other}。",
    "{me}一路打听，终于在{place}见到{other}。"
  ],
  "event.lead_found": [
    "{me}扑了个空，听人说{other}去了{place}。",
    "{me}没寻着人，只问到{other}往{place}去了。",
    "{me}打听到{other}去了{place}，人还没寻着。"
  ],
  "event.mediated": [
    "{me}居中调解，{other}与{third}终于肯坐下来喝一杯。",
    "{me}从中说和，{other}与{third}总算解开了结。",
    "{me}两头劝解，{other}和{third}肯讲和了。"
  ],
  "event.mediated_failed": [
    "{me}居中调解，{other}与{third}不欢而散，只好改日再谈。",
    "{me}从中说和，{other}与{third}谁也不肯让。",
    "{me}劝了一场，{other}和{third}仍旧僵着。"
  ],
  "event.sentenced": [
    "{me}被{other}押到{town}受审。",
    "{me}被{other}捉住，送到{town}听审。",
    "{me}由{other}押着进了{town}受审。"
  ],
  "event.infiltrated_done": [
    "{me}潜入{town}，摸清了底细。",
    "{me}混进{town}，把内情查清了。",
    "{me}在{town}暗中走了一遭，带回了实情。"
  ],
  "event.infiltrated_hurt": [
    "{me}潜入{town}，行迹败露，负伤逃出。",
    "{me}在{town}露了行迹，带着伤脱身。",
    "{me}潜进{town}被发觉，拼着受伤逃了出来。"
  ],
  "event.infiltrated_caught": [
    "{me}潜入{town}，被人识破。",
    "{me}潜进{town}，叫人认了出来。",
    "{me}在{town}的伪装被当面揭穿。"
  ],
  "event.rumor": [
    "听{other}说：{news}。",
    "{other}说起，{news}。",
    "听{other}提到，{news}。",
    "据{other}说，{news}。"
  ],
  "event.ruin_explored": [
    "{me}探索{ruin}。",
    "{me}在{ruin}里走了一遭。",
    "{me}进{ruin}探看了一番。"
  ],
  "event.ruin_explored_loot": [
    "{me}探索{ruin}，发现了文物。",
    "{me}在{ruin}里找到了一件文物。",
    "{me}从{ruin}带回一件古物。"
  ],
  "event.ruin_explored_open": [
    "{me}探索{ruin}，打开了封印。",
    "{me}解开了{ruin}的封印。",
    "{me}在{ruin}深处破开了封印。"
  ],
  "event.ruin_explored_recover": [
    "{me}探索{ruin}，取回了封存的文物。",
    "{me}从{ruin}取回了早先封存的文物。",
    "{me}进{ruin}，把封着的旧物带了出来。"
  ],
  "event.ruin_explored_lore": [
    "{me}探索{ruin}，读到一些旧日的刻文。",
    "{me}在{ruin}里辨认出几段旧刻文。",
    "{me}在{ruin}的石刻前读了许久。"
  ],
  "event.ruin_explored_wound": [
    "{me}探索{ruin}，负伤而归。",
    "{me}在{ruin}里受了伤。",
    "{me}带着伤从{ruin}退了出来。"
  ],
  "event.ruin_opened": [
    "{me}打开了{ruin}，通往{realm}的入口显现。",
    "{me}开启{ruin}，通向{realm}的门户现了出来。",
    "{me}打开{ruin}，眼前是通往{realm}的路。"
  ],
  "event.ruin_collapsed": [
    "{ruin}坍塌了。",
    "{ruin}塌成了一堆乱石。",
    "{ruin}轰然倒塌。"
  ],
  "event.creature_slain": [
    "{me}杀死了{creature}。",
    "{me}除掉了{creature}。",
    "{me}亲手了结了{creature}。"
  ],
  "event.creature_mauled": [
    "{me}被{creature}所伤。",
    "{me}遇上{creature}，负了伤。",
    "{me}没能躲开{creature}，带伤脱身。"
  ],
  "event.creature_repelled": [
    "{me}赶走了{creature}。",
    "{me}把{creature}逼退了。",
    "{me}同{creature}周旋一场，将其赶跑。"
  ],
  "event.creature_saved": [
    "{me}赶走了{creature}，护住了{other}。",
    "{me}挡在{other}前面，把{creature}赶走了。",
    "{me}从{creature}跟前救下了{other}。"
  ],
  "event.clan_leader": [
    "{me}成为{clan}之首。",
    "{me}接掌了{clan}。",
    "{me}做了{clan}的家主。"
  ],
  "event.office_filled": [
    "{me}主事{town}。",
    "{me}做了{town}的主事。",
    "{me}接过了{town}的事务。"
  ],
  "event.delegated": [
    "{me}委托{other}代理{town}事务。",
    "{me}将{town}的事务托给{other}。",
    "{me}请{other}代为照管{town}。"
  ],
  "event.resigned": [
    "{me}辞去了职务。",
    "{me}卸下了职务。",
    "{me}辞了任上的差使。"
  ],
  "event.role_filled": [
    "{me}出任{town}{place}的{role}。",
    "{me}到{town}的{place}当了{role}。",
    "{me}做了{town}{place}的{role}。"
  ],
  "event.institution_founded": [
    "{me}在{town}建起{place}。",
    "{me}在{town}立起了一座{place}。",
    "{me}让{town}有了{place}。"
  ],
  "event.institution_declined": [
    "{town}的{place}日渐衰落。",
    "{town}的{place}一天不如一天。",
    "{town}的{place}显出了败落的样子。"
  ],
  "event.institution_recovered": [
    "{town}的{place}恢复运作。",
    "{town}的{place}重新有了生气。",
    "{town}的{place}又照常开门了。"
  ],
  "event.institution_vacant": [
    "{town}的{place}无人维持，关门了。",
    "{town}的{place}久无人任事，关了门。",
    "{town}的{place}空了太久，只得停办。"
  ],
  "event.institution_unpaid": [
    "{town}的{place}无力支撑，关门了。",
    "{town}的{place}付不起开销，停办了。",
    "{town}的{place}账上空空，关了门。"
  ],
  "event.knowledge_taught": [
    "{me}在{town}学会了{knowledge}。",
    "{me}在{town}学到了{knowledge}。",
    "{me}在{town}把{knowledge}学到了手。"
  ],
  "event.research_started": [
    "{me}在{town}开始研究{knowledge}。",
    "{me}在{town}着手钻研{knowledge}。",
    "{me}在{town}开了头，要弄通{knowledge}。"
  ],
  "event.research_cancelled": [
    "{town}对{knowledge}的研究中止。",
    "{town}停下了对{knowledge}的钻研。",
    "{town}的{knowledge}研究半途搁下了。"
  ],
  "event.knowledge_invented": [
    "{me}在{town}发明了{knowledge}。",
    "{me}在{town}琢磨出了{knowledge}。",
    "{me}在{town}头一个弄成了{knowledge}。"
  ],
  "event.knowledge_rediscovered": [
    "{me}在{town}重新发现了{knowledge}。",
    "{me}在{town}把失传的{knowledge}找了回来。",
    "{me}在{town}让{knowledge}重见天日。"
  ],
  "event.knowledge_archived": [
    "{town}的档案馆抄录了{knowledge}。",
    "{town}的档案馆把{knowledge}录成了册。",
    "{town}将{knowledge}抄进档案馆存着。"
  ],
  "event.knowledge_lost": [
    "{knowledge}失传了。",
    "世上再没有人懂得{knowledge}。",
    "{knowledge}的做法从此无人知晓。"
  ],
  "event.village_founded": [
    "{me}带人在{place}建起新村「{name}」。",
    "{me}领着人在{place}立村，取名「{name}」。",
    "{me}在{place}开出新村「{name}」。"
  ],
  "event.nation_formed": [
    "{town}脱离{from}，{me}建立{name}。",
    "{me}带{town}脱离{from}，另立{name}。",
    "{town}不再属{from}，{me}立国号为{name}。"
  ],
  "event.nation_joined": [
    "{name}归附{to}。",
    "{name}并入{to}麾下。",
    "{name}自此归{to}管辖。"
  ],
  "event.nation_dissolved": [
    "{name}不复存在。",
    "{name}亡了国。",
    "{name}的国号再无人用。"
  ],
  "event.war_declared": [
    "{from}向{to}宣战。",
    "{from}对{to}开了战。",
    "{from}与{to}兵戎相见，先动手的是{from}。"
  ],
  "event.war_campaign": [
    "{winner}在{town}击败{loser}，双方伤亡{toll}。",
    "{town}一战，{winner}胜了{loser}，死伤{toll}。",
    "{winner}与{loser}战于{town}，{winner}胜，折损{toll}。"
  ],
  "event.war_shortage": [
    "{name}军需不足。",
    "{name}的军粮器械接济不上。",
    "{name}的军中缺了给养。"
  ],
  "event.war_ended": [
    "{from}与{to}的战争结束，历时{span}，双方罢兵，死伤{toll}。",
    "{from}与{to}打了{span}后收兵，死伤{toll}。",
    "{from}和{to}停了战，历时{span}，折损{toll}。"
  ],
  "event.war_won": [
    "{from}与{to}的战争结束，历时{span}，{winner}得胜，死伤{toll}。",
    "{from}与{to}战了{span}，胜者{winner}，死伤{toll}。",
    "{from}对{to}一战历时{span}，{winner}胜，折损{toll}。"
  ],
  "event.settlement_taken": [
    "{town}从{from}归入{to}。",
    "{from}丢了{town}，从此归{to}。",
    "{town}易了主，由{from}转归{to}。"
  ],
  "event.transfer": [
    "{me}把{goods}从{from}调往{to}。",
    "{me}从{from}运了{goods}到{to}。",
    "{me}让人把{from}的{goods}送往{to}。"
  ],
  "event.retired": [
    "{me}退隐了。",
    "{me}收手归隐。",
    "{me}放下了手里的事，退了下来。"
  ],
  "event.life_lapsed": [
    "「{title}」还没有结果，{other}已经不在了。",
    "{other}已故，「{title}」这件事没了下文。",
    "没等到「{title}」有个结果，{other}便去世了。"
  ],
  "event.life_late": [
    "迟迟没有拿定主意，最后",
    "犹豫了许久，终于",
    "拖到后来，还是"
  ],
  "event.story_begun": [
    "{me}遇上了一段故事：「{title}」。",
    "{me}的「{title}」从这个月开始。",
    "{me}卷进了一桩事：「{title}」。"
  ],
  "event.story_passed": [
    "{me}接着经历先人没有走完的「{title}」。",
    "{me}接过了前人没走完的「{title}」。",
    "{me}从前人手里续上了「{title}」。"
  ],
  "event.story_lapsed": [
    "{me}迟迟没有动作，「{title}」不了了之。",
    "{me}拖了太久，「{title}」没有了下文。"
  ],
  "event.story_lapsed_dropped": [
    "{me}放下了「{title}」，不再过问。",
    "{me}决定不再理会「{title}」。",
    "{me}把「{title}」搁下了。"
  ],
  "event.story_lapsed_gone": [
    "「{title}」里的人已经不在，{me}也就无从追问了。",
    "{me}再也问不着了，「{title}」里的人已故。",
    "「{title}」中的人去世，{me}只能作罢。"
  ],
  "event.story_lapsed_passed": [
    "「{title}」随着{me}的离开，没有了下文。",
    "「{title}」到{me}这里便断了。",
    "{me}一走，「{title}」无人接续。"
  ],
  "story.age": [
    "{age}岁那年",
    "{age}岁时",
    "到了{age}岁",
    "年纪到了{age}岁"
  ],
  "story.same_year": [
    "同一年",
    "也是那一年",
    "就在这一年"
  ],
  "story.next_year": [
    "第二年",
    "转过年来",
    "隔了一年"
  ],
  "story.later": [
    "又过了{gap}",
    "过了{gap}",
    "一晃{gap}过去"
  ],
  "story.born_here": [
    "{me}于{when}生在{place}{clan}。",
    "{me}在{when}降生于{place}{clan}。",
    "{me}是{when}在{place}出生的{clan}。"
  ],
  "story.born_before": [
    "{me}生在这部编年史动笔之前{clan}。",
    "{me}出生时，这部编年史还没有开笔{clan}。",
    "{me}的出生早过编年史的头一页{clan}。"
  ],
  "story.parents": [
    "父母是{parents}。",
    "生身父母是{parents}。",
    "是{parents}的孩子。"
  ],
  "story.arrival": [
    "{when}，来到{town}定居。",
    "{when}，搬到{town}落脚。",
    "{when}起，在{town}安了家。"
  ],
  "story.bloodline": [
    "身上带着{blood}的血脉。",
    "血里带着{blood}的传承。",
    "承了{blood}一脉。"
  ],
  "story.captor": [
    "{me}俘获了{other}。",
    "{me}把{other}拿了下来。",
    "{me}生擒了{other}。"
  ],
  "story.arrest": [
    "{me}捉住了{other}，押到{town}受审。",
    "{me}拿住{other}，送往{town}听审。",
    "{me}将{other}押进{town}交付审问。"
  ],
  "story.learned": [
    "{me}跟随{other}学完了{skill}。",
    "{me}从{other}那里学成了{skill}。",
    "{me}在{other}门下修完了{skill}。"
  ],
  "story.office": [
    "{me}做了{town}的主事。",
    "{me}当上了{town}的主事。",
    "{me}接掌了{town}的事务。"
  ],
  "story.fight_win": [
    "{me}在{place}与{other}交手，胜了",
    "{me}在{place}对上{other}，占了上风",
    "{me}在{place}击败了{other}"
  ],
  "story.fight_lose": [
    "{me}在{place}与{other}交手，败了",
    "{me}在{place}对上{other}，落了下风",
    "{me}在{place}不敌{other}"
  ],
  "story.fight_draw": [
    "{me}在{place}与{other}交手，未分胜负",
    "{me}在{place}对上{other}，打了个平手",
    "{me}在{place}同{other}相持不下"
  ],
  "story.fight_escaped": [
    "{me}在{place}与{other}交手，有一方脱身而去",
    "{me}在{place}同{other}动手，一方抽身走了",
    "{me}在{place}对上{other}，有一方退走"
  ],
  "story.best_skill": [
    "最拿手的是{skill}。",
    "论本领，{skill}最见功夫。",
    "看家的本事是{skill}。"
  ],
  "story.contracts": [
    "前后完成过{count}合约。",
    "经手办成的合约有{count}。",
    "接下并办完了{count}合约。"
  ],
  "story.children": [
    "有{count}孩子：{names}。",
    "膝下有{count}孩子：{names}。",
    "养了{count}孩子，名叫{names}。"
  ],
  "story.childless": [
    "没有留下子女。",
    "身后没有儿女。",
    "一生无儿无女。"
  ],
  "story.pupils": [
    "教过{count}弟子：{names}。",
    "收过{count}徒弟：{names}。",
    "门下出过{count}弟子：{names}。"
  ],
  "story.nature": [
    "相熟的人说起来，都说此人{traits}。",
    "认识的人都道此人{traits}。",
    "熟人提起，说的是{traits}。"
  ],
  "story.unfinished": [
    "{me}今年{age}岁，故事还没有讲完。",
    "{me}如今{age}岁，往后的事还长。",
    "{me}活到{age}岁，这一页还空着下文。"
  ],
  "story.end_age": [
    "{when}，{me}寿终，享年{age}岁。",
    "{when}，{me}以{age}岁高龄安然离世。",
    "{me}活到{age}岁，于{when}寿终。"
  ],
  "story.end_illness": [
    "{when}，{me}因病去世，享年{age}岁。",
    "{when}，{me}病重不治，享年{age}岁。",
    "{me}没能熬过病，{when}去世，时年{age}岁。"
  ],
  "story.end_combat": [
    "{when}，{me}死于战斗，享年{age}岁。",
    "{when}，{me}战死，时年{age}岁。",
    "{me}于{when}在搏杀中丧命，享年{age}岁。"
  ],
  "story.end_infant": [
    "{when}，{me}{cause}，还不满一岁。",
    "{me}未及周岁，{when}{cause}。",
    "{when}，{me}{cause}，来到世上不足一年。"
  ],
  "story.remembered": [
    "那时，{fame}。",
    "临终之际，{fame}。",
    "身故之时，{fame}。"
  ],
  "story.fame_high": [
    "四方都知道这个名字",
    "名声传遍了四方",
    "远方的人也说得出这个名字"
  ],
  "story.fame_good": [
    "在乡里颇受敬重",
    "邻里提起来都点头",
    "附近的人很是敬重"
  ],
  "story.fame_none": [
    "没有多少人提起这个名字",
    "知道这个名字的人不多",
    "名字只在身边几人口中"
  ],
  "story.fame_bad": [
    "人们提起时多半摇头",
    "乡邻说起来没有好话",
    "人们不大愿意提起"
  ],
  "story.fame_worst": [
    "人们提起时压低了声音",
    "人们连名字也不敢高声说",
    "四下里说起都心有余悸"
  ],
  "story.handed": [
    "往后的故事，由{other}接着讲。",
    "下面该记{other}的事了。",
    "这支笔交给了{other}。"
  ]
};
