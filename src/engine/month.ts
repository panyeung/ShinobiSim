import type { DeathCause, Person } from './types';
import type { Sim } from './sim';
import { diseaseMonth, escapeMonth, healersMonth, mortalityRisk, recoverMonth } from './systems/health';
import { resolveDeaths } from './systems/death';
import { economyMonth } from './systems/economy';
import { activitiesMonth } from './systems/activity';
import { contractsMonth, pursuitMonth } from './systems/jobs';
import { politicsMonth } from './systems/politics';
import { careersMonth } from './systems/careers';
import { civicsMonth } from './systems/civics';
import { npcConfront, npcExplore, power, supernaturalMonth } from './systems/supernatural';
import { duelsMonth } from './systems/combat';
import { decisionsMonth } from './systems/decide';
import { familyMonth } from './systems/family';
import { lifeMonth } from './systems/life';
import { storyMonth } from './systems/story';
import { settleCharge } from './systems/legacy';
import { beliefsMonth } from './systems/beliefs';
import { rulesMonth, scenarioMonth } from './systems/rules';

export interface MonthOutcome { rulePause: boolean; scenarioDone: boolean }

/** 推进一个月。阶段顺序是规则的一部分，改动会改变所有结果。 */
export function runMonth(sim: Sim, prehistory = false): MonthOutcome {
  sim.w.month += 1;
  sim.w.acted = {};
  recoverMonth(sim);
  diseaseMonth(sim);
  activitiesMonth(sim);
  escapeMonth(sim);
  economyMonth(sim);
  const dying: { person: Person; cause: DeathCause }[] = [];
  for (const person of sim.living) {
    const risk = mortalityRisk(sim, person);
    if (sim.chance('mortality', risk.age)) dying.push({ person, cause: 'age' });
    else if (sim.chance('mortality', risk.illness)) dying.push({ person, cause: 'illness' });
  }
  resolveDeaths(sim, dying);
  politicsMonth(sim);
  healersMonth(sim);
  contractsMonth(sim);
  pursuitMonth(sim, (person) => power(sim, person));
  duelsMonth(sim, (person) => power(sim, person));
  npcExplore(sim);
  npcConfront(sim, prehistory);
  decisionsMonth(sim);
  careersMonth(sim);
  civicsMonth(sim);
  supernaturalMonth(sim);
  familyMonth(sim);
  lifeMonth(sim, prehistory);
  if (!prehistory) storyMonth(sim);
  beliefsMonth(sim);
  const rulePause = rulesMonth(sim, prehistory);
  const scenarioDone = prehistory ? false : scenarioMonth(sim);
  settleCharge(sim);
  return { rulePause, scenarioDone };
}
