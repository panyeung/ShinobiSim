// 由 npm run content 从 content/ 生成，不要手改。
import type { PhraseKey } from '../ui/phrases';

export const PHRASE_DATA: Record<PhraseKey, readonly string[]> = {
  "event.death_age": [
    "{me}去世，享年 {age}。"
  ],
  "event.death_illness": [
    "{me}去世，享年 {age}，因病。"
  ],
  "event.death_combat": [
    "{me}去世，享年 {age}，死于战斗。"
  ],
  "event.awakening": [
    "{me}经历了{path}。"
  ],
  "event.captured": [
    "{me}被{other}俘获。"
  ],
  "event.escape_succeeded": [
    "{me}从{other}手中逃脱。"
  ],
  "event.artifact_found": [
    "{me}在{where}中得到{artifact}。"
  ],
  "event.realm_entered": [
    "{me}踏入{realm}。"
  ],
  "event.pact_made": [
    "{me}与{patron}立下{pact}。"
  ],
  "event.technique_learned": [
    "{me}领会了「{technique}」。"
  ],
  "event.technique_taught": [
    "{me}从{other}处学到秘传「{technique}」。"
  ],
  "event.couple_formed": [
    "{me}与{other}结为伴侣。"
  ],
  "event.couple_ended": [
    "{me}与{other}分开了。"
  ],
  "event.birth": [
    "{me}与{other}迎来了孩子{child}。"
  ],
  "event.newcomer": [
    "{me}来到{town}定居，擅长{skill}。"
  ],
  "event.good_time": [
    "{me}和{other}相处得很愉快。",
    "{me}和{other}聊到很晚才散。"
  ],
  "event.bad_time": [
    "{me}和{other}话不投机。",
    "{me}和{other}没说几句就各自走开了。"
  ],
  "event.contract_completed": [
    "{me}完成{town}的{kind}合约，得钱 {pay}。"
  ],
  "event.creature_slain": [
    "{me}杀死了{creature}。"
  ],
  "event.ruin_opened": [
    "{me}打开了{ruin}，通往{realm}的入口显现。"
  ],
  "event.clan_leader": [
    "{me}成为{clan}之首。"
  ],
  "event.office_filled": [
    "{me}主事{town}。"
  ],
  "event.institution_founded": [
    "{me}在{town}建起{place}。"
  ],
  "event.knowledge_invented": [
    "{me}在{town}发明了{knowledge}。"
  ],
  "event.village_founded": [
    "{me}带人在{place}建起新村「{name}」。"
  ],
  "event.nation_formed": [
    "{town}脱离{from}，{me}建立{name}。"
  ],
  "event.war_declared": [
    "{from}向{to}宣战。"
  ],
  "story.age": [
    "{age}岁那年"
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
    "{me}于 {when}生在{place}{clan}。"
  ],
  "story.born_before": [
    "{me}生在这部编年史动笔之前{clan}。"
  ],
  "story.bloodline": [
    "身上带着{blood}的血脉。"
  ],
  "story.best_skill": [
    "最拿手的是{skill}。",
    "论本领，{skill}最见功夫。"
  ],
  "story.contracts": [
    "前后完成过{count}合约。"
  ],
  "story.childless": [
    "没有留下子女。"
  ],
  "story.nature": [
    "相熟的人说起来，都说此人{traits}。"
  ],
  "story.unfinished": [
    "{me}今年{age}岁，故事还没有讲完。"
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
