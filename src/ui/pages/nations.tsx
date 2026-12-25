import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { governorEligible, institutionAt, materialCost, neighbours, researchPoints, strength, truceOf, warOf } from '../../engine/systems/civics';
import { careerXp } from '../../engine/systems/careers';
import { ruledNation } from '../../engine/commands';
import { beliefOf } from '../../engine/systems/beliefs';
import { confidenceText, givesText, monthText } from '../text';
import { Do, Facts, PersonLink, Section, Select, useWorld } from '../parts';
import { Picture } from '../picture';

export function NationsPage(): JSX.Element {
  const { world, content, sim, me, names, all } = useWorld();
  const mine = me === null ? undefined : ruledNation(sim, me);
  const home = me === null ? undefined : sim.local(me.loc).map((item) => sim.nationOf(item.id)).find((item) => item !== undefined);
  const spend = me === null ? [] : world.settlements.filter((item) => sim.can(me, 'spend', item.id));
  const [site, setSite] = useState('');
  const [blueprint, setBlueprint] = useState(content.blueprints[0].id);
  const plan = content.get('blueprints', blueprint);
  const studies = content.knowledge.filter((item) => world.knowledge.some((entry) => entry.id === item.id));
  const [parent, setParent] = useState('');
  const [province, setProvince] = useState('');
  const [governor, setGovernor] = useState(-1);
  const at = spend.some((item) => item.id === site) ? site : spend[0]?.id ?? '';
  const from = spend.some((item) => item.id === parent) ? parent : spend[0]?.id ?? '';
  const near = from === '' ? [] : [sim.settlement(from).province, ...neighbours(sim, sim.settlement(from).province)];
  const goal = near.includes(province) ? province : near[0] ?? '';
  const governors = from === '' ? [] : sim.living.filter((person) => governorEligible(sim, person, [sim.settlement(from).province, goal]));
  const governorId = governors.some((item) => item.id === governor) ? governor : governors[0]?.id ?? -1;
  const visible = (settlement: string): boolean => all || me === null || sim.settlement(settlement).province === me.loc || sim.can(me, 'spend', settlement);
  const institutions = world.institutions.filter((item) => visible(item.settlement));
  const seat = me === null ? undefined : world.institutions.find((item) => item.roles.includes(me.id));
  return (
    <>
      <Section title="诸国">
        {world.nations.map((nation) => {
          const war = warOf(sim, nation.id);
          const inside = all || nation === home || nation === mine;
          const belief = me === null ? undefined : beliefOf(me, 'war', nation.id);
          const foe = war === undefined ? null : world.nations.find((item) => item.id === (war.aggressor === nation.id ? war.defender : war.aggressor))!;
          return (
            <div key={nation.id} class="block">
              <h3>{nation.name}<small>{names.clan(nation.clan)}治下</small></h3>
              <Facts items={[
                ['国都', names.settlement(nation.capital)], ['疆域', nation.members.map(names.settlement).join('、')],
                ...(inside ? [['君主', nation.ruler === null ? '空位' : <PersonLink id={nation.ruler} />] as const, ['合法性', `${nation.legitimacy} / 10000`] as const, ['兵力', String(strength(sim, nation, false, false))] as const] : []),
                ['战事', inside ? (foe === null ? '太平' : `与${foe.name}交战，自${monthText(war!.declared)}起，${war!.score === 0 ? '僵持' : (war!.score > 0) === (war!.aggressor === nation.id) ? '占优' : '处于下风'}`) : belief === undefined ? '不清楚' : `据说${belief.value === 'yes' ? '正在打仗' : '太平'}（${confidenceText(belief)}）`],
              ]} />
              {mine !== undefined && mine.id !== nation.id && (() => {
                const truce = truceOf(sim, mine.id, nation.id);
                return <div class="actions"><Do command={{ type: 'declareWar', target: nation.id }} tone="bad" confirm={`向${nation.name}宣战？每月都要消耗国都的粮食与材料。`}>宣战</Do>{truce !== undefined && <span class="muted">休战至{monthText(truce.until)}</span>}</div>;
              })()}
              {mine?.id === nation.id && war !== undefined && <div class="actions"><Do command={{ type: 'proposePeace' }}>提议罢兵</Do></div>}
            </div>
          );
        })}
      </Section>
      <Section title="机构">
        {!all && <p class="muted">这里只列出你眼前或管辖的机构。</p>}
        {institutions.length === 0 ? <p class="muted">没有机构。</p> : (
          <ul class="rows">{institutions.map((item) => {
            const def = content.get('blueprints', item.blueprint);
            const project = world.research.find((entry) => entry.institution === item.id);
            return (
              <li key={item.id}><Picture kind="blueprints" id={item.blueprint} /><span><strong>{names.settlement(item.settlement)}的{def.name}</strong><small>{def.desc}{def.gives !== undefined && `${givesText(def.gives)}。`}每月维护粮食 {def.upkeep}{item.status === 'declining' && '。正在衰落'}</small>
                {project !== undefined && <small>正在研究{names.knowledge(project.knowledge)}，{project.points} / {content.get('knowledge', project.knowledge).points} 点，每月约 {researchPoints(sim, item)} 点</small>}
                <span class="people">{item.roles.map((holder, slot) => <span key={slot}>{def.slots[slot]}：{holder === null ? '空缺' : <PersonLink id={holder} />}</span>)}</span></span>
                {me !== null && <span class="actions">{item.roles.map((holder, slot) => holder !== me.id && <Do key={slot} command={{ type: 'takeRole', institution: item.id, slot }}>{holder === null ? '出任' : '竞任'}{def.slots[slot]}</Do>)}</span>}
              </li>
            );
          })}</ul>
        )}
        {me !== null && (seat !== undefined || world.offices.some((item) => item.holder === me.id)) && <Do command={{ type: 'resign' }} confirm="辞去所有职务？">辞去职务</Do>}
        {seat?.blueprint === 'academy' && <><h3>开始研究</h3><div class="actions">{studies.filter((item) => world.knowledge.find((entry) => entry.id === item.id)!.status !== 'known').map((item) => <Do key={item.id} command={{ type: 'research', institution: seat.id, knowledge: item.id }}>{item.name}，{item.points} 点</Do>)}</div></>}
        {me !== null && spend.length > 0 && (
          <>
            <h3>建立机构</h3>
            <div class="row">
              <Select label="地点" value={at} options={spend.map((item) => [item.id, item.name] as const)} onChange={setSite} />
              <Select label="种类" value={blueprint} options={content.blueprints.filter((item) => world.blueprints.includes(item.id)).map((item) => [item.id, `${item.name}${institutionAt(sim, at, item.id) === undefined ? '' : '（已有）'}`] as const)} onChange={setBlueprint} hint={`${plan.desc}${plan.gives === undefined ? '' : `${givesText(plan.gives)}。`}需要粮食 ${plan.food}、材料 ${materialCost(sim, blueprint, me)}${plan.needs === null ? '' : `，要有人懂得${names.knowledge(plan.needs)}`}`} />
              <Do command={{ type: 'foundInstitution', settlement: at, blueprint }}>建立</Do>
            </div>
            <h3>开辟新村</h3>
            <p class="muted">花费粮食 {content.rules.villageCostFood}、钱币 {content.rules.villageCostCoins}，迁出 {content.rules.villageMigrants} 人。</p>
            <div class="row">
              <Select label="由谁出资" value={from} options={spend.map((item) => [item.id, item.name] as const)} onChange={setParent} />
              <Select label="建在" value={goal} options={near.map((id) => [id, names.place(id)] as const)} onChange={setProvince} />
              <Select label="村长" value={governorId} options={governors.map((item) => [item.id, `${item.name}，行政 ${careerXp(sim, item, 'administrator')}`] as const)} onChange={setGovernor} hint={governors.length === 0 ? '需要一名在两地之一的空闲成年人' : undefined} />
              <Do command={{ type: 'foundVillage', parent: from, province: goal, governor: governorId }} confirm="开辟新村？">开辟</Do>
            </div>
          </>
        )}
      </Section>
      <Section title="知识">
        <div class="scroll"><table class="table wide"><thead><tr><th>知识</th><th>现状</th><th>作用</th><th>掌握者</th><th>档案</th></tr></thead>
          <tbody>{studies.map((def) => {
            const item = world.knowledge.find((entry) => entry.id === def.id)!;
            const knows = all || (me !== null && (item.carriers.includes(me.id) || def.initial || item.status !== 'unknown'));
            return <tr key={def.id}><td>{def.name}</td><td>{knows ? { known: '流传', unknown: '无人知晓', lost: '失传' }[item.status] : '没有听说过'}</td><td>{def.desc}{def.helps !== undefined && `${names.blueprint(def.helps.at)}：${givesText(def.helps.gives)}。`}{def.needs.length > 0 && `需先有${def.needs.map(names.knowledge).join('、')}。`}</td>
              <td>{all ? <span class="people">{item.carriers.map((id) => <PersonLink key={id} id={id} />)}</span> : me !== null && item.carriers.includes(me.id) ? '包括你' : `${item.carriers.length} 人`}</td><td>{item.archive === null ? '无' : names.settlement(world.institutions.find((entry) => entry.id === item.archive)?.settlement)}</td></tr>;
          })}</tbody></table></div>
      </Section>
    </>
  );
}
