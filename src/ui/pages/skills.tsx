import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { CAREERS, SKILLS, type Skill } from '../../engine/types';
import { masteryBP, present, rankOf } from '../../engine/sim';
import { INTENSE_ENERGY, monthlyXp, TRAIN_ENERGY } from '../../engine/systems/activity';
import { controlShort, shortHit, techniqueCost, usesChakra } from '../../engine/systems/chakra';
import { CONTROL_NEED, gradeOf } from '../../engine/systems/grade';
import { careerXp, RANK_MONTHS, RANK_TAUGHT, RANK_XP } from '../../engine/systems/careers';
import { AREA, percent, RANK, SKILL } from '../text';
import { Do, NumberField, Observer, PersonLink, Section, Select, useWorld } from '../parts';
import { Picture } from '../picture';

const DISTANCE = ['贴身', '近处', '远处'];

export function SkillsPage(): JSX.Element {
  const { world, content, sim, me, names } = useWorld();
  const [skill, setSkill] = useState<Skill>('taijutsu');
  const [months, setMonths] = useState(6);
  if (me === null) return <Section title="修行"><Observer /></Section>;
  const teachers = sim.living.filter((person) => person.id !== me.id && person.loc === me.loc && present(person) && person.skills[skill] >= content.rules.teacherMinXp && person.skills[skill] > me.skills[skill]).sort((a, b) => b.skills[skill] - a.skills[skill]).slice(0, 8);
  const known = content.techniques.filter((item) => me.techniques.includes(item.id));
  const ahead = content.techniques.filter((item) => !me.techniques.includes(item.id) && (item.clan === null || item.clan === me.clan)).sort((a, b) => a.minXp - b.minXp);
  return (
    <>
      <Section title="修行">
        <div class="row">
          <Select label="技能" value={skill} options={SKILLS.map((item) => [item, `${SKILL[item]}，经验 ${me.skills[item]}`] as const)} onChange={setSkill} />
          <NumberField label="月数" value={months} min={1} max={24} onChange={setMonths} />
        </div>
        <div class="actions">
          <Do command={{ type: 'train', skill, months, intense: false }} tone="main">修习，每月经验 +{monthlyXp(sim, me, skill)}，能量 −{TRAIN_ENERGY}</Do>
          <Do command={{ type: 'train', skill, months, intense: true }}>苦修，每月经验 +{monthlyXp(sim, me, skill, true)}，能量 −{INTENSE_ENERGY}，钱币 −1</Do>
        </div>
        <h3>此地能教你{SKILL[skill]}的人</h3>
        {teachers.length === 0 ? <p class="muted">没有人比你更精通。去别处看看，或者自己琢磨。</p> : (
          <ul class="rows">{teachers.map((teacher) => <li key={teacher.id}><span><PersonLink id={teacher.id} /> 经验 {teacher.skills[skill]}{rankOf(teacher, 'teacher') > 0 && `，${RANK[rankOf(teacher, 'teacher')]}教师`}</span><Do command={{ type: 'requestLesson', teacher: teacher.id, skill }}>请求授课</Do></li>)}</ul>
        )}
      </Section>
      <Section title="技能">
        <table class="table"><thead><tr><th>技能</th><th>经验</th><th>掌握</th></tr></thead>
          <tbody>{SKILLS.map((item) => <tr key={item}><td>{SKILL[item]}</td><td>{me.skills[item]}</td><td>{percent(masteryBP(me.skills[item]))}</td></tr>)}</tbody></table>
      </Section>
      <Section title="技法">
        <div class="scroll"><table class="table wide"><thead><tr><th>已领会</th><th>级别</th><th>技能</th><th>控制要求</th><th>耗费</th><th>命中</th><th>威力</th><th>距离</th><th>部位</th></tr></thead>
          <tbody>{known.map((item) => <tr key={item.id}><td title={item.desc}>{item.name}</td><td>{gradeOf(item)}</td><td>{SKILL[item.skill]}</td><td>{usesChakra(item) ? CONTROL_NEED[gradeOf(item)] : '不限'}{controlShort(me, item) > 0 && <small>还差 {controlShort(me, item)}</small>}</td><td>{usesChakra(item) ? '查克拉' : '能量'} {techniqueCost(me, item)}</td><td>{item.hit >= 0 ? '+' : '−'}{percent(Math.abs(item.hit))}{shortHit(me, item) > 0 && <small>控制不足再减 {percent(shortHit(me, item))}</small>}</td><td>{item.power >= 0 ? '+' : '−'}{Math.abs(item.power)}</td><td>{item.distances.map((value) => DISTANCE[value]).join('、')}</td><td>{AREA[item.area]}</td></tr>)}</tbody></table></div>
        <p class="muted">忍术与幻术的控制不到这一级要求时照样能用，只是更费查克拉，也更难打中。</p>
        {ahead.length > 0 && <><h3>尚未领会</h3><ul class="plain">{ahead.map((item) => <li key={item.id}>{item.name}（{gradeOf(item)} 级）：{SKILL[item.skill]}经验达到 {item.minXp}{item.clan !== null && `，${names.clan(item.clan)}秘传`}</li>)}</ul></>}
      </Section>
      <Section title="职业资格">
        <p class="muted">最多三种。需要在颁发机构所在的省份申请。</p>
        <ul class="rows">{CAREERS.map((id) => {
          const def = content.get('careers', id);
          const held = me.careers.find((item) => item.career === id);
          const rank = held?.rank ?? 0;
          const next = rank + 1;
          const issuers = world.institutions.filter((item) => item.blueprint === def.blueprint && item.status === 'active');
          return (
            <li key={id}><Picture kind="careers" id={id} />
              <span><strong>{def.name}</strong>{rank > 0 && `，${RANK[rank]}`}<small>{def.desc}</small>
                {next <= 3 && <small>升{RANK[next]}：经验 {careerXp(sim, me, id)}/{RANK_XP[next]}{RANK_MONTHS[next] > 0 && `，任满 ${world.month - held!.since}/${RANK_MONTHS[next]} 个月`}{id === 'teacher' && RANK_TAUGHT[next] > 0 && `，教过 ${me.taught}/${RANK_TAUGHT[next]} 次`}。
                  {issuers.length === 0 ? `现在没有运作中的${names.blueprint(def.blueprint)}` : `可在${[...new Set(issuers.map((item) => names.settlement(item.settlement)))].join('、')}申请`}</small>}</span>
              <Do command={{ type: 'qualify', career: id }}>申请</Do>
            </li>
          );
        })}</ul>
      </Section>
    </>
  );
}
