import { chakraMax } from './systems/chakra';
import { BASE } from './content';
import { hereOf, viewOf, type Content } from './registry';
import type { World } from './types';
import { MAX_LIVING } from './sim';
import { lifeDef, lifeOption, MAX_MARKS } from './life';
import { errandDef } from './errand';
import { storyDef, storyStep } from './story';
import { peopleIn } from './systems/contracts';
import { sum } from './util';

export const totalCoins = (world: World): number =>
  sum(world.settlements.map((item) => item.stock.coins)) + sum(world.contracts.map((item) => item.escrow)) + sum(world.people.map((item) => item.coins));
export const totalPopulation = (world: World): number => sum(world.settlements.map((item) => item.population)) + world.casualties;

/** 逐条检查世界不变量，返回全部问题。读档与测试都使用它。 */
export function problems(world: World, whole: Content): string[] {
  const content = viewOf(whole, hereOf(world));
  const out: string[] = [];
  const check = (ok: boolean, text: string): void => {
    if (!ok && out.length < 50) out.push(text);
  };
  const provinces = new Set(content.provinces.map((item) => item.id));
  const realms = new Set(content.realms.map((item) => item.id));
  const alive = (id: number | null): boolean => id === null || world.people[id]?.died === null;
  const settlements = new Set(world.settlements.map((item) => item.id));

  check(world.contentHash === content.hash, '内容哈希不一致');
  // 世界里有的省与家族，内容里都要有，自带的一个不少；家族的镇子、镇子当家的家族也都在，否则有人无家可归。
  check(provinces.size === world.provinces.length && content.provinces.length === world.provinces.length && BASE.provinces.every((item) => provinces.has(item.id)), '省份无效');
  const clans = new Set(world.clans.map((item) => item.id));
  check(clans.size === world.clans.length && content.clans.length === world.clans.length && BASE.clans.every((item) => clans.has(item.id)), '家族无效');
  check(content.clans.every((item) => settlements.has(item.home)) && content.settlements.every((item) => settlements.has(item.id) && clans.has(item.clan)), '家族与定居点对不上');
  check(world.settlements.every((item) => provinces.has(item.province)), '定居点不在这个世界的省里');
  check(totalCoins(world) === sum(content.settlements.map((item) => item.coins)), `货币不守恒：${totalCoins(world)}`);
  check(totalPopulation(world) === 1000 * content.settlements.length, `人口不守恒：${totalPopulation(world)}`);
  check(world.people.filter((person) => person.died === null).length <= MAX_LIVING, '在世人数超限');
  check(alive(world.player.id), '受控角色已故');
  check(new Set(world.player.former).size === world.player.former.length && world.player.former.every((id) => world.people[id] !== undefined), '退隐过的人记错了');
  const { heir, will, charge, id } = world.player;
  check(heir === null || (heir !== id && world.people[heir]?.died === null), '指定的继承人无效');
  check(id !== null || (heir === null && will === null && charge === null), '旁观时留着后事');
  for (const wish of [will, charge?.wish]) {
    if (wish === undefined || wish === null) continue;
    check(wish.kind === 'technique' ? content.techniques.some((item) => item.id === wish.technique) : wish.kind === 'ruin' ? world.ruins.some((item) => item.id === wish.ruin) : world.people[wish.person] !== undefined, '遗愿指向不存在的东西');
  }
  const things = new Set([content.techniques, content.creatures, content.ruins, content.realms, content.artifacts].flatMap((list) => list.map((item) => item.id)));
  const known = (about: string | null): boolean => about === null || things.has(about);
  world.people.forEach((person, index) => {
    const at = `角色 ${index}`;
    check(person.id === index, `${at} 编号错位`);
    check(person.parents.every((id) => id < index) || person.parents.every((id) => world.people[id] !== undefined), `${at} 双亲不存在`);
    check(person.parents.every((id) => world.people[id].born < person.born), `${at} 比双亲年长`);
    check(provinces.has(person.loc) || realms.has(person.loc), `${at} 位置无效`);
    check(person.coins >= 0, `${at} 欠款`);
    check(person.beliefs.length <= 16 && person.memories.length <= 32 && person.careers.length <= 3 && person.traits.length <= 4, `${at} 记录超限`);
    check(Math.abs(person.renown) <= 1000, `${at} 名声越界`);
    check(person.life.length <= MAX_MARKS && person.life.every((mark) => {
      const option = lifeOption(content, mark.event, mark.option);
      return option !== undefined && known(mark.about) && (mark.echo === null || (person.died === null && option.echo !== undefined)) && (mark.from === null || option.echo?.legacy !== undefined);
    }), `${at} 往事无效`);
    if (person.died !== null) {
      check(person.vitality === 0 && person.activity === null && person.captive === null && person.coins === 0, `${at} 死后仍有动态状态`);
      return;
    }
    check(person.vitality >= 1 && person.vitality <= 1000, `${at} 生命越界 ${person.vitality}`);
    check(person.energy >= 0 && person.energy <= 1000, `${at} 能量越界 ${person.energy}`);
    check(person.chakra >= 0 && person.chakra <= chakraMax(person), `${at} 查克拉越界 ${person.chakra}`);
    check([person.volume, person.control].every((value) => value >= 0 && value <= 10000), `${at} 查克拉量或控制越界`);
    check(person.stress >= 0 && person.stress <= 1000, `${at} 压力越界`);
    check(Object.values(person.temper).every((value) => value >= 0 && value <= 10000), `${at} 性格越界`);
    check(person.captive === null || (alive(person.captive.by) && person.captive.by !== index), `${at} 看守无效`);
    check(person.captive === null || person.activity === null, `${at} 被俘仍在活动`);
    const activity = person.activity;
    if (activity?.kind === 'teach') {
      const other = world.people[activity.student].activity;
      check(other?.kind === 'learn' && other.teacher === index, `${at} 学生没有在听课`);
    }
    if (activity?.kind === 'learn') {
      const other = world.people[activity.teacher].activity;
      check(other?.kind === 'teach' && other.student === index, `${at} 教师没有在授课`);
    }
    if (realms.has(person.loc)) check(world.realms.find((realm) => realm.id === person.loc)?.visitor === index, `${at} 滞留灵界`);
  });
  for (const settlement of world.settlements) check(Object.values(settlement.stock).every((value) => value >= 0 && value <= 100_000) && settlement.population > 0, `${settlement.id} 存量越界`);
  for (const office of world.offices) check(settlements.has(office.settlement) && alive(office.holder), `办公室 ${office.settlement} 无效`);
  check(new Set(world.offices.map((item) => item.holder).filter((id) => id !== null)).size === world.offices.filter((item) => item.holder !== null).length, '一人兼任多个办公室');
  for (const clan of world.clans) check(alive(clan.leader), `家族 ${clan.id} 首领已故`);
  for (const contract of world.contracts) check(alive(contract.taker) && peopleIn(contract.goal).every(alive) && !peopleIn(contract.goal).includes(contract.taker ?? -1) && settlements.has(contract.issuer) && contract.escrow >= contract.reward, `合约 ${contract.id} 无效`);
  for (const { id, goal } of world.contracts) if (goal.kind === 'errand') check(errandDef(content, goal.errand) !== undefined && content.provinces.some((item) => item.id === goal.province), `差事 ${id} 无效`);
  check(world.contracts.length <= 48, '合约超限');
  const members = world.nations.flatMap((nation) => nation.members);
  check(new Set(members).size === members.length && members.every((id) => settlements.has(id)), '国家成员重复或不存在');
  check(members.length === world.settlements.length, '有定居点不属于任何国家');
  for (const nation of world.nations) check(nation.members.includes(nation.capital) && nation.legitimacy >= 0 && nation.legitimacy <= 10000 && alive(nation.ruler), `国家 ${nation.name} 无效`);
  for (const war of world.wars) check(world.nations.some((item) => item.id === war.aggressor) && world.nations.some((item) => item.id === war.defender) && Math.abs(war.score) < 3, `战争 ${war.id} 无效`);
  for (const institution of world.institutions) check(settlements.has(institution.settlement) && institution.roles.every(alive) && world.blueprints.includes(institution.blueprint), `制度 ${institution.id} 无效`);
  const studied = new Set(world.knowledge.map((item) => item.id));
  check(new Set(world.blueprints).size === world.blueprints.length && studied.size === world.knowledge.length, '制度或学问重复');
  // 世界里有的制度与学问，内容里都要有，所需的也都在这个世界里，否则永远办不成。
  for (const id of world.blueprints) { const def = content.blueprints.find((item) => item.id === id); check(def !== undefined && (def.needs === null || studied.has(def.needs)), `制度 ${id} 不该在这个世界`); }
  for (const id of studied) { const def = content.knowledge.find((item) => item.id === id); check(def !== undefined && def.needs.every((need) => studied.has(need)), `学问 ${id} 不该在这个世界`); }
  for (const project of world.research) check(world.institutions.some((item) => item.id === project.institution), `研究 ${project.id} 没有学院`);
  for (const item of world.knowledge) check(item.carriers.every(alive) && item.carriers.length <= 8 && (item.status === 'known' || item.archive === null), `知识 ${item.id} 无效`);
  check(new Set(world.artifacts.map((item) => item.id)).size === world.artifacts.length, '文物重复');
  for (const artifact of world.artifacts) {
    const { holder } = artifact;
    check(artifact.status === 'intact' ? holder.kind !== 'none' : holder.kind === 'none', `文物 ${artifact.id} 归属矛盾`);
    if (holder.kind === 'person') {
      check(alive(holder.id), `文物 ${artifact.id} 持有人已故`);
      check(world.artifacts.filter((item) => item.holder.kind === 'person' && item.holder.id === holder.id).length <= 3, `文物持有超限`);
    }
    if (holder.kind === 'ruin') check(world.ruins.some((ruin) => ruin.id === holder.id && ruin.held === artifact.id), `文物 ${artifact.id} 不在遗迹`);
  }
  for (const ruin of world.ruins) check(content.ruins.some((item) => item.id === ruin.id && world.realms.some((realm) => realm.id === item.realm)), `遗迹 ${ruin.id} 没有定义或没有灵界`);
  for (const creature of world.creatures) check(content.creatures.some((item) => item.id === creature.id), `异兽 ${creature.id} 没有定义`);
  for (const ruin of world.ruins) check(ruin.explorations <= 6 && ruin.broken === (ruin.status !== 'sealed'), `遗迹 ${ruin.id} 状态矛盾`);
  for (const pact of world.pacts) check(alive(pact.partner) && pact.breaches < 3 && settlements.has(pact.settlement), `契约 ${pact.id} 无效`);
  check(world.pacts.length <= 8 && new Set(world.pacts.map((item) => item.partner)).size === world.pacts.length, '契约超限');
  const vows = new Set(world.vows);
  check(vows.size === world.vows.length && vows.size === content.pacts.length && new Set(world.paths).size === world.paths.length && world.paths.length === content.paths.length, '契约或觉醒之路重复，或没有定义');
  for (const pact of world.pacts) { const def = content.pacts.find((item) => item.id === pact.kind); check(def !== undefined && (def.with === undefined || def.with === pact.patron), `契约 ${pact.id} 不该在这个世界`); }
  for (const path of content.paths) check((path.asks ?? []).every((ask) => !('pact' in ask) || vows.has(ask.pact)), `觉醒之路 ${path.id} 需要的契约不在这个世界`);
  check(world.awakenings.every((item) => world.paths.includes(item.path)) && content.paths.every((path) => world.awakenings.filter((item) => item.path === path.id).length <= 2), '觉醒超限');
  for (const item of world.awakenings) check(!item.active || alive(item.person), '已故者仍在觉醒');
  check(world.realms.filter((realm) => realm.visitor !== null).length <= 1, '灵界访客超限');
  const paired = world.couples.flatMap((couple) => [couple.a, couple.b]);
  check(new Set(paired).size === paired.length, '一人有多个伴侣');
  for (const choice of world.pending) check(choice.person === world.player.id, '待决选择不属于受控角色');
  for (const road of world.crossroads) check(alive(road.person) && lifeDef(content, road.event) !== undefined && (road.other === null || world.people[road.other] !== undefined) && known(road.about), `人生选择 ${road.id} 无效`);
  const { story } = world;
  if (story !== null) {
    const def = storyDef(content, story.story);
    const step = storyStep(content, story);
    check(def !== undefined && step !== undefined && step.kind !== 'end', `故事 ${story.story} 停在不存在的一步`);
    check(story.person === world.player.id && world.told.some((item) => item.story === story.story && item.person === story.person && item.end === null), '故事不属于受控角色');
    const cast = Object.values(story.roles);
    check(def === undefined || (Object.keys(def.roles).length === cast.length && Object.keys(def.roles).every((name) => name in story.roles)), '故事人物不全');
    check(new Set([story.person, ...cast]).size === cast.length + 1 && cast.every((id) => world.people[id] !== undefined) && story.lost.every((name) => name in story.roles), '故事人物无效');
    check((story.place === null || provinces.has(story.place)) && story.since >= story.begun, '故事的地点或时间无效');
  }
  check(new Set(world.told.map((item) => `${item.story}>${item.person}`)).size === world.told.length && world.told.every((item) => {
    const def = storyDef(content, item.story);
    return def !== undefined && world.people[item.person] !== undefined && (item.end === null || def.steps[item.end]?.kind === 'end');
  }), '经历过的故事无效');
  return out;
}
