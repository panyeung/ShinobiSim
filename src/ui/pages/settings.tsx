import type { JSX } from 'preact';
import { useState } from 'preact/hooks';
import { INTERRUPTS } from '../../engine/advance';
import { SKILLS } from '../../engine/types';
import { ageOf, present } from '../../engine/sim';
import { HAS_MUSIC } from '../audio';
import { CUE_IDS, CUES } from '../cues';
import { preview } from '../sound';
import { savePrefs, useStore } from '../store';
import { PAUSE, SKILL } from '../text';
import { Button, Check, Do, Facts, NumberField, Section, Select, useWorld } from '../parts';

export function SettingsPage(): JSX.Element {
  const { world, content, sim, me, game } = useWorld();
  const { prefs } = useStore();
  const [policy, setPolicy] = useState(world.player.assist);
  const [lifespan, setLifespan] = useState(world.settings.lifespanBP);
  const [manual, setManual] = useState(world.settings.manualBirth);
  const adults = sim.living.filter((person) => present(person) && ageOf(world, person) >= 216);
  const [parents, setParents] = useState<[number, number]>([-1, -1]);
  return (
    <>
      <Section title="何时停下">
        <p class="muted">推进多个月时，遇到勾选的事就停下来。受控角色去世、剧本完成和模组要求暂停时总会停下。</p>
        <div class="checks">{INTERRUPTS.map((item) => <Check key={item} label={PAUSE[item]} value={prefs.interrupts.includes(item)} onChange={(on) => savePrefs({ interrupts: on ? INTERRUPTS.filter((entry) => entry === item || prefs.interrupts.includes(entry)) : prefs.interrupts.filter((entry) => entry !== item) })} />)}</div>
      </Section>
      {me !== null && (
        <Section title="代为打理">
          <p class="muted">开启后，你空闲的月份会按下面的方针行动。它不会替你结伴、生育、交战、宣战、立约、进入灵界、赠送文物或退隐。</p>
          <Check label="开启" value={policy.enabled} onChange={(enabled) => setPolicy({ ...policy, enabled })} />
          <div class="row">
            <Select label="着重修习" value={policy.focus ?? ''} options={[['', '依性情而定'] as const, ...SKILLS.map((item) => [item, SKILL[item]] as const)]} onChange={(value) => setPolicy({ ...policy, focus: value === '' ? null : value })} />
            <NumberField label="能量低于此数就休养" value={policy.restBelow} min={0} max={1000} onChange={(restBelow) => setPolicy({ ...policy, restBelow })} />
          </div>
          <Check label="可以离开所在省份" value={policy.allowTravel} onChange={(allowTravel) => setPolicy({ ...policy, allowTravel })} />
          <Check label="生病受伤时求医" value={policy.seekTreatment} onChange={(seekTreatment) => setPolicy({ ...policy, seekTreatment })} />
          <Check label="达到条件就申请资格" value={policy.requestQualifications} onChange={(requestQualifications) => setPolicy({ ...policy, requestQualifications })} />
          <Do command={{ type: 'assist', policy }} tone="main" done={policy.enabled ? '方针已生效。' : '已关闭代为打理。'}>存下方针</Do>
        </Section>
      )}
      <Section title="声音">
        <Check label="打开声音" value={prefs.sound} onChange={(sound) => savePrefs({ sound })} hint="过月、遇事、交手时会有轻轻的提示声。" />
        <NumberField label="音量" value={prefs.volume} min={0} max={100} step={10} onChange={(volume) => savePrefs({ volume })} />
        {HAS_MUSIC && (
          <>
            <Check label="打开音乐" value={prefs.music} onChange={(music) => savePrefs({ music })} hint="随季节与处境更换，离开这个页面时暂停。" />
            <NumberField label="音乐音量" value={prefs.musicVolume} min={0} max={100} step={10} onChange={(musicVolume) => savePrefs({ musicVolume })} />
          </>
        )}
        <p class="muted">声音关着也可以试听。音量为零时听不到。</p>
        <ul class="sounds">{CUE_IDS.map((cue) => <li key={cue}><span>{CUES[cue].label}</span><Button tone="plain" label={`试听「${CUES[cue].label}」`} onClick={() => preview(cue)}>试听</Button></li>)}</ul>
      </Section>
      <Section title="沙盒">
        <p class="muted">改动这里会让此存档永久标记为「沙盒」，不影响游玩。</p>
        <NumberField label="寿命（一万为常态）" value={lifespan} min={5000} max={20000} step={500} onChange={setLifespan} />
        <Check label="允许手动添加新生儿" value={manual} onChange={setManual} />
        <Do command={{ type: 'sandbox', lifespanBP: lifespan, manualBirth: manual }} confirm="存档会永久标记为沙盒。">应用</Do>
        {world.settings.manualBirth && (
          <div class="row">
            {([0, 1] as const).map((index) => <Select key={index} label={index === 0 ? '父母之一' : '另一位（可无）'} value={parents[index]} options={[[-1, '无'] as const, ...adults.map((item) => [item.id, item.name] as const)]} onChange={(value) => setParents(index === 0 ? [value, parents[1]] : [parents[0], value])} />)}
            <Do command={{ type: 'sandboxBirth', parents: parents.filter((id) => id >= 0) }}>添加新生儿</Do>
          </div>
        )}
      </Section>
      <Section title="关于这个世界">
        <Facts items={[
          ['种子', world.seed], ['引擎版本', world.engine], ['内容指纹', content.hash.slice(0, 16)], ['模组', game.mods.length === 0 ? '无' : game.mods.map((mod) => `${mod.manifest.title} ${mod.manifest.version}`).join('、')],
          ['标记', [world.player.sandboxed && '沙盒', world.player.unrestricted && '自由自定'].filter(Boolean).join('、') || '无'],
        ]} />
        <Check label="显示新手指引" value={prefs.guide} onChange={(guide) => savePrefs(guide ? { guide, learned: [], seen: [] } : { guide })} hint="重新打开会从头开始。" />
        <Check label="显示动画" value={prefs.motion} onChange={(motion) => savePrefs({ motion })} />
      </Section>
    </>
  );
}
