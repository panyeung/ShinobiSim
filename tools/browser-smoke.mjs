// 真实浏览器冒烟：node tools/browser-smoke.mjs [截图目录]。需先 npm run build。
import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium } from 'playwright-core';

const shots = process.argv[2] ?? null;
if (shots !== null) mkdirSync(shots, { recursive: true });
const PORT = Number(process.env.SMOKE_PORT ?? 4179);
const server = spawn(process.execPath, ['node_modules/vite/bin/vite.js', 'preview', '--port', String(PORT), '--strictPort'], { stdio: 'pipe' });
await new Promise((resolve, reject) => {
  server.stdout.on('data', (data) => String(data).includes(String(PORT)) && resolve());
  server.on('exit', () => reject(new Error('预览服务没有启动')));
});

const browser = await chromium.launch(process.env.CHROMIUM_PATH ? { executablePath: process.env.CHROMIUM_PATH } : {});
const errors = [];
let step = '';
const ok = (condition, text) => {
  if (!condition) throw new Error(text);
  console.log(`  通过：${text}`);
};
const PAGES = ['近况', '地图', '人物', '修行', '合约', '交锋', '家族', '天下', '秘境', '情报', '编年史', '风物志', '存档', '设置'];

async function open(viewport, deviceScaleFactor = 2) {
  const context = await browser.newContext({ viewport, deviceScaleFactor, locale: 'zh-CN', acceptDownloads: true });
  const page = await context.newPage();
  page.on('pageerror', (error) => errors.push(`${step}：${error.message}`));
  page.on('console', (message) => message.type() === 'error' && errors.push(`${step}：${message.text()}`));
  page.setDefaultTimeout(15000);
  await page.goto(`http://localhost:${PORT}/`);
  return { context, page };
}
const shot = async (page, name) => shots !== null && page.screenshot({ path: join(shots, `${name}.png`), fullPage: true });
const overflow = (page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
const button = (page, name, exact = true) => page.getByRole('button', { name, exact });
const when = (page) => page.locator('.when strong').innerText();
const settled = async (page) => { await page.locator('.busy').waitFor({ state: 'detached' }); };

async function newWorld(page, name) {
  await button(page, '开始新的世界').click();
  await page.getByLabel('世界的名字（可不填）').fill(name);
  await page.getByRole('textbox', { name: '种子' }).fill('smoke-4');
}

try {
  step = '主菜单';
  console.log(step);
  const { page } = await open({ width: 1360, height: 900 });
  await page.getByText('还没有世界').waitFor();
  await page.waitForTimeout(1500);
  await shot(page, 'menu');

  step = '新世界';
  console.log(step);
  await newWorld(page, '冒烟世界');
  await shot(page, 'new');
  await button(page, '创建世界').click();
  await page.locator('.shell').waitFor();
  ok((await when(page)) === '1 年 1 月', '创建世界并进入游戏');
  await shot(page, 'start');
  const choose = page.getByRole('button', { name: '成为此人' });
  ok(await page.getByRole('heading', { name: '头几步' }).count() === 1 && await page.getByText('决定你是谁').count() === 1, '新玩家看到头几步');
  if (await choose.count() > 0) await choose.click();
  await page.getByText('已经会了 1 件').waitFor();
  ok(true, '做过的一步不再列出');

  step = '玩一个月';
  console.log(step);
  const go = (name) => page.locator('.rail').getByRole('button', { name, exact: true }).click();
  await go('交锋');
  ok(await page.locator('.intro').count() === 1, '初次来到一页有一句说明');
  await page.getByLabel('对手').first().check();
  await page.getByRole('button', { name: /切磋|开始/ }).last().click();
  await page.locator('details.log').first().waitFor();
  ok(true, '切磋一场并看到战报');
  await go('修行');
  await page.getByRole('button', { name: /^修习/ }).click();
  await go('交锋');
  ok(await page.locator('.intro').count() === 0, '第二次来就不再说明');
  await go('近况');
  await page.locator('.now .stitches').waitFor();
  ok(await page.locator('.now .stitches i').count() === 6, '修习进度画成六针');
  await button(page, '停下').click();
  await button(page, '确定').click();
  await go('地图');
  await page.keyboard.press('Tab');
  for (let i = 0; i < 12 && !(await page.evaluate(() => document.activeElement.matches('.map .province'))); i += 1) await page.keyboard.press('Tab');
  ok(await page.evaluate(() => document.activeElement.matches('.map .province')), '用 Tab 能走到地图上的省份');
  await page.locator('.map .province').nth(1).press('Enter');
  await page.getByRole('button', { name: /^动身前往/ }).click();
  await go('近况');
  await page.locator('.now .stitches').waitFor();
  ok(true, '用键盘选省份并动身');

  step = '推进';
  console.log(step);
  const before = await when(page);
  await button(page, '过一个月').click();
  await page.waitForFunction((text) => document.querySelector('.when strong').textContent !== text, before);
  ok((await when(page)) !== before, '推进一个月');

  step = '人生事件';
  console.log(step);
  for (let i = 0; i < 40 && await page.locator('.roads').count() === 0; i += 1) {
    const now = await when(page);
    await button(page, '过一年').click();
    await page.waitForFunction((text) => document.querySelector('.when strong').textContent !== text, now);
    await settled(page);
  }
  await page.locator('.roads').first().waitFor();
  ok(await page.locator('.roads').first().locator('li').count() >= 3, '遇到一件有取舍的事');
  await shot(page, 'life');
  const waiting = await page.locator('.roads').count();
  await page.locator('.roads').first().locator('button[aria-disabled=false]').first().click();
  await page.waitForFunction((count) => document.querySelectorAll('.roads').length < count, waiting);
  await button(page, '详细资料').click();
  await page.locator('.marks li').first().waitFor();
  await shot(page, 'life-marks');
  ok(true, '做出选择并记入「走过的岔路」');
  await button(page, '小传').click();
  await page.locator('article.story').waitFor();
  await shot(page, 'story');
  const [drawn] = await Promise.all([page.waitForEvent('download'), button(page, '保存成图片').click()]);
  const picture = readFileSync(await drawn.path());
  if (shots !== null) writeFileSync(join(shots, 'poster.png'), picture);
  ok(picture.subarray(1, 4).toString() === 'PNG' && picture.length > 20_000, '小传保存成图片');
  await page.keyboard.press('Escape');

  step = '特别的合约';
  console.log(step);
  const special = page.locator('.rows li').filter({ hasText: /护送|失去音信|调解|活捉|潜入/ });
  await page.locator('.rail').getByRole('button', { name: '情报', exact: true }).click();
  await button(page, '全知').click();
  for (let i = 0; i < 60; i += 1) {
    await page.locator('.rail').getByRole('button', { name: '合约', exact: true }).click();
    if (await special.count() > 0) break;
    const now = await when(page);
    await button(page, '过一个月').click();
    await page.waitForFunction((text) => document.querySelector('.when strong').textContent !== text, now);
    await settled(page);
  }
  ok(await special.count() > 0, '由实况引出的合约出现在合约页');
  await shot(page, 'contracts');

  step = '差事';
  console.log(step);
  const errand = page.locator('.rows li').filter({ hasText: '要忙' }).filter({ has: page.locator('button[aria-disabled=false]') });
  for (let i = 0; i < 120; i += 1) {
    await page.locator('.rail').getByRole('button', { name: '合约', exact: true }).click();
    if (await errand.count() > 0) break;
    const now = await when(page);
    await button(page, '过一个月').click();
    await page.waitForFunction((text) => document.querySelector('.when strong').textContent !== text, now);
    await settled(page);
  }
  await shot(page, 'errands');
  await errand.first().getByRole('button', { name: '接下' }).click();
  await page.locator('.banner').filter({ hasText: '你正在履行' }).waitFor();
  await page.locator('.rail').getByRole('button', { name: '近况', exact: true }).click();
  await page.locator('.now').filter({ hasText: /的.+合约/ }).getByRole('button', { name: /^(开始|动身去)/ }).waitFor();
  await shot(page, 'errand-home');
  ok(true, '接下由内容写成的差事，近况里可以动手');
  await page.locator('.rail').getByRole('button', { name: '情报', exact: true }).click();
  await button(page, '角色所知').click();

  step = '各页面';
  console.log(step);
  for (const name of PAGES) {
    step = `页面${name}`;
    await page.locator('.rail').getByRole('button', { name, exact: true }).click();
    ok(await page.getByText('这一页显示不出来').count() === 0 && await overflow(page) <= 0, `${name}能显示且不横向溢出`);
    await shot(page, `page-${PAGES.indexOf(name)}`);
  }

  step = '声音';
  console.log(step);
  await page.evaluate(() => {
    const start = AudioScheduledSourceNode.prototype.start;
    window.heard = 0;
    AudioScheduledSourceNode.prototype.start = function (...args) { window.heard += 1; return start.apply(this, args); };
  });
  await page.getByRole('button', { name: '试听「开战」' }).click();
  await page.waitForFunction(() => window.heard > 0);
  ok(await page.getByLabel('打开声音').isChecked() === false, '声音默认关闭，仍可试听');

  step = '切换视角';
  console.log(step);
  await page.locator('.rail').getByRole('button', { name: '情报', exact: true }).click();
  await button(page, '全知').click();
  for (const name of ['近况', '地图', '人物', '家族', '天下', '秘境', '情报', '编年史']) {
    step = `全知${name}`;
    await page.locator('.rail').getByRole('button', { name, exact: true }).click();
    if (await page.getByText('这一页显示不出来').count() > 0) throw new Error(`${name}在全知视角下出错`);
  }
  await page.locator('main .person').first().click();
  await page.locator('dialog[open]').waitFor();
  ok(await page.locator('dialog[open]').getByRole('img', { name: /的(木偶像|画像)/ }).count() > 0, '人物有自己的样子');
  await shot(page, 'person');
  await page.keyboard.press('Escape');
  await page.locator('dialog[open]').waitFor({ state: 'detached' });
  ok(true, '人物详情可用 Esc 关闭');

  step = '存档';
  console.log(step);
  await page.locator('.rail').getByRole('button', { name: '存档', exact: true }).click();
  await button(page, '保存快照').click();
  await page.getByText('快照已保存').waitFor();
  const [download] = await Promise.all([page.waitForEvent('download'), button(page, '导出世界文件').click()]);
  const file = join(tmpdir(), `smoke-${process.pid}.shinobi`);
  await download.saveAs(file);
  ok(readFileSync(file).length > 1000, '导出世界文件');
  await button(page, '从现在另开分支').click();
  await page.getByText('已建立并打开分支').waitFor();
  ok(true, '另开分支');
  const saved = await when(page);
  await button(page, '过一年').click();
  await page.waitForFunction((text) => document.querySelector('.when strong').textContent !== text, saved);
  await settled(page);
  await page.reload();
  await button(page, '打开').nth(1).waitFor();
  ok(await button(page, '打开').count() === 2, '刷新后两条分支都在');
  await page.locator('input[type=file]').setInputFiles(file);
  await page.getByText('世界已导入').waitFor();
  ok((await when(page)) === saved, '导入的世界停在导出那一刻');
  await page.locator('.rail').getByRole('button', { name: '存档', exact: true }).click();
  await button(page, '回到主菜单').click();

  step = '身后事';
  console.log(step);
  {
    const { context, page } = await open({ width: 1360, height: 900 });
    const rail = (name) => page.locator('.rail').getByRole('button', { name, exact: true }).click();
    const dialog = page.locator('dialog[open]');
    const close = async () => { await page.keyboard.press('Escape'); await dialog.waitFor({ state: 'detached' }); };
    const advance = async (name) => {
      const now = await when(page);
      await button(page, name).click();
      await page.waitForFunction((text) => document.querySelector('.when strong').textContent !== text, now);
      await settled(page);
    };
    await newWorld(page, '身后事');
    // 先演变十年再接手，附近才有本领够学秘传的外姓人。
    await page.getByRole('textbox', { name: '种子' }).fill('after-4');
    await page.getByLabel('从何时开始').selectOption({ index: 2 });
    await button(page, '创建世界').click();
    await page.locator('.shell').waitFor({ timeout: 120_000 });
    await page.getByRole('tab', { name: '自由自定' }).or(button(page, '自由自定')).first().click();
    await page.getByRole('textbox', { name: '姓名' }).fill('老松');
    await page.getByLabel('年龄（月）').fill('600');
    for (const skill of ['忍术', '体术', '幻术']) await page.getByLabel(`${skill}经验`).fill('900');
    await button(page, '创造此人').click();

    // 外姓人学不到风见氏的秘传，要靠师承。向一个外姓人指名传招，再收一个徒弟，继承人才有得改选。
    const lesson = async (label) => {
      await rail('近况');
      await page.locator('.now .stitches').waitFor();
      ok(await page.locator('.now .stitches i').count() === 6, label);
      for (let i = 0; i < 12 && await page.locator('.now .stitches').count() > 0; i += 1) await advance('过一个月');
    };
    // 同在一地的人下课后可能走开，每次都重新找。
    const teachOne = async (secretName, taken) => {
      await rail('人物');
      // 只收年纪轻的：后面要压短寿命，徒弟得活得过师父。
      const rows = await page.locator('main table tbody tr').evaluateAll((list) => list.map((row) => ({ name: row.querySelector('.person').innerText, age: parseInt(row.cells[1].innerText, 10) })));
      for (const { name } of rows.filter((item) => item.age <= 30 && !item.name.startsWith('风见') && !taken.includes(item.name))) {
        await page.locator('main table .person').getByText(name, { exact: true }).first().click();
        await dialog.waitFor();
        const skills = dialog.getByRole('combobox', { name: '技能' });
        if (await skills.count() === 0) { await close(); continue; }
        await skills.selectOption({ label: '体术' });
        const secret = dialog.getByRole('combobox', { name: '指名传授' });
        if (secretName !== null) {
          if (!(await secret.locator('option').allInnerTexts()).includes(secretName)) { await close(); continue; }
          await secret.selectOption({ label: secretName });
        }
        const teach = button(dialog, '教对方');
        if (await teach.getAttribute('aria-disabled') === 'true') { await close(); continue; }
        await teach.click();
        await close();
        return name;
      }
      throw new Error('附近没有可教的外姓人');
    };
    const first = await teachOne('风切', []);
    await lesson(`向外姓的${first}指名传授风切，晚年只要六个月`);
    await rail('编年史');
    ok(await page.locator('main').getByText('风切').count() > 0, `风切传给了${first}`);
    const second = await teachOne(null, [first]);
    await lesson(`再教${second}体术`);
    await rail('家族');
    const heir = page.getByRole('combobox', { name: '继承人' });
    const will = page.getByRole('combobox', { name: '遗愿' });
    // 最后指定默认顺序里排第二的那位，接手时才看得出指定起了作用。
    const order = await page.locator('.heirs li .person').allInnerTexts();
    ok(order.length === 2 && order.includes(first) && order.includes(second), '两个徒弟都在继承顺序里');
    const chosen = order[1];
    for (const name of [order[0], chosen]) {
      await heir.selectOption({ label: name });
      await button(page, '指定').click();
      await page.getByText('（已指定）').waitFor();
      await page.locator('p').filter({ hasText: '（已指定）' }).getByText(name).waitFor();
    }
    ok(true, '指定继承人并改选');
    const wishes = await will.locator('option').allInnerTexts();
    const ruins = wishes.filter((item) => item.startsWith('探一探'));
    await will.selectOption({ index: 1 });
    await button(page, '立下').click();
    await page.getByText('已立遗愿').waitFor();
    await will.selectOption({ label: ruins[0] });
    await button(page, '立下').click();
    await page.getByText(`已立遗愿：${ruins[0]}`).waitFor();
    ok(true, '立遗愿并改立');
    await shot(page, 'legacy');

    await rail('存档');
    await button(page, '保存快照').click();
    await page.getByText('快照已保存').waitFor();
    const [download] = await Promise.all([page.waitForEvent('download'), button(page, '导出世界文件').click()]);
    const file = join(tmpdir(), `smoke-legacy-${process.pid}.shinobi`);
    await download.saveAs(file);
    const kept = async (label) => {
      await rail('家族');
      await page.locator('p').filter({ hasText: '（已指定）' }).getByText(chosen).waitFor();
      await page.getByText(`已立遗愿：${ruins[0]}`).waitFor();
      ok(true, label);
    };
    await page.reload();
    await button(page, '打开').first().click();
    await page.locator('.shell').waitFor();
    await kept('刷新后读档，继承人与遗愿都在');
    await rail('存档');
    await button(page, '回到主菜单').click();
    await page.locator('input[type=file]').setInputFiles(file);
    await page.getByText('世界已导入').waitFor();
    await kept('导出再导入，继承人与遗愿都在');

    // 寿命压到一半，很快寿终。
    await rail('设置');
    await page.getByLabel('寿命（一万为常态）').fill('5000');
    await button(page, '应用').click();
    await button(page, '确定').click();
    await rail('近况');
    for (let i = 0; i < 60 && await page.getByRole('heading', { name: '老松的一生' }).count() === 0; i += 1) await advance('过一年');
    await page.getByRole('heading', { name: '老松的一生' }).waitFor();
    ok(await page.getByRole('heading', { name: chosen, exact: true }).count() === 1, '身故后由指定的继承人接手');
    ok(await page.locator('main').getByText(ruins[0]).count() > 0, '接手的人身上带着遗愿');
    await shot(page, 'legacy-heir');
    await rail('编年史');
    ok(await page.getByText(/遗愿|托付的事/).count() > 0, '编年史记下遗愿交接');
    await context.close();
  }

  step = '模组编辑器';
  console.log(step);
  await button(page, '模组').click();
  await button(page, '新建模组').click();
  await page.getByLabel('标题', { exact: true }).fill('冒烟模组');
  await button(page, '规则事件').click();
  await button(page, '添加规则').click();
  await shot(page, 'editor-rules');
  await button(page, '人生事件').click();
  await button(page, '添加人生事件').click();
  await page.getByLabel('正文').fill('河上漂来一盏灯。');
  await page.getByLabel('多年后有回响').first().check();
  await page.getByLabel('加一个后果').first().selectOption({ label: '耗费能量' });
  await page.getByText('玩家会看到：耗 200 能量').waitFor();
  await page.getByLabel('加一个后果').first().selectOption({ label: '学会一招' });
  await page.getByRole('combobox', { name: '招式', exact: true }).selectOption({ label: '流火' });
  await page.getByText('学会「流火」').first().waitFor();
  ok(await overflow(page) <= 0, '人生事件编辑页不横向溢出');
  await shot(page, 'editor-life');
  await page.getByLabel('怎样遇到').selectOption({ label: '某件事发生的当月' });
  await page.getByLabel('时机').selectOption({ label: '被异兽所伤（只关自己）' });
  await page.getByLabel('只限某一个').check();
  await page.getByRole('combobox', { name: '异兽', exact: true }).selectOption({ label: '河蛟' });
  await button(page, '添加条件').click();
  await page.getByRole('combobox', { name: '条件', exact: true }).selectOption({ label: '某处遗迹的状况' });
  await page.getByRole('combobox', { name: '遗迹', exact: true }).selectOption({ label: '观潮窟' });
  await page.locator('.rule-editor .banner', { hasText: '只限河蛟' }).filter({ hasText: '须观潮窟已经打开' }).waitFor();
  ok(await overflow(page) <= 0, '条件与时机可以指名异兽和遗迹');
  await shot(page, 'editor-named');
  await button(page, '粘贴连环故事').click();
  await page.getByLabel('故事的 JSON').fill('{"id":"x"}');
  await page.getByRole('dialog').getByRole('alert').waitFor();
  await page.getByLabel('故事的 JSON').fill(readFileSync('content/stories/late-letter.json', 'utf8'));
  await page.getByText('「迟到的信」没有发现问题').waitFor();
  await button(page, '放进模组').click();
  await page.getByText('16 步，6 个结局').waitFor();
  ok(await overflow(page) <= 0, '编辑器可以粘贴连环故事');
  await shot(page, 'editor-story');
  await button(page, '世界与剧本').click();
  await button(page, '粘贴风物志').click();
  await page.getByLabel('风物志的 JSON').fill(JSON.stringify({ id: 'smoke-song', about: null, title: '冒烟的歌', group: '风俗', parts: [{ text: '有人在雾里唱歌。' }] }));
  await button(page, '放进模组').click();
  await page.getByText('风俗，1 段').waitFor();
  ok(await overflow(page) <= 0, '编辑器可以粘贴风物志');
  await button(page, '制度与知识').click();
  await button(page, '粘贴学问').click();
  await page.getByLabel('学问的 JSON').fill(JSON.stringify({ id: 'smoke-knot', name: '试绳', desc: '绳上打几个结，算得清借出去多少粮。', needs: ['k03'], points: 40, materials: 1, helps: { at: 'council', gives: { order: 40 } } }));
  await button(page, '放进模组').click();
  await button(page, '粘贴制度').click();
  await page.getByLabel('制度的 JSON').fill(JSON.stringify({ id: 'smoke-yard', name: '试坊', desc: '晾布的竹架高过屋顶。', posts: ['染头'], career: 'artisan', food: 10, materials: 3, upkeep: 1, needs: 'k-smoke-knot', gives: { materials: 1 } }));
  await button(page, '放进模组').click();
  await page.getByText('每月多产材料 1；维护粮食 1').waitFor();
  ok(await overflow(page) <= 0, '编辑器可以粘贴学问，再粘贴要用它的制度');
  await shot(page, 'editor-civics');
  await button(page, '世界与剧本').click();
  await button(page, '粘贴地方').click();
  await page.getByLabel('地方的 JSON').fill(JSON.stringify([
    { type: 'place', id: 'smoke-isle', name: '雾洲', desc: '江心一片沙地，早晚都看不见岸。', terrain: '沙洲', roads: [{ to: 'p2', months: 1 }], town: { name: '雾洲渡', nation: 'own', clan: 'c-smoke-fog', food: 30, materials: 10, foodMade: 9, foodUsed: 7, materialsMade: 3, materialsUsed: 3 } },
    { type: 'clan', id: 'smoke-fog', name: '雾岛氏', desc: '撑船为生的一家，说话声音很轻。', home: 's-smoke-isle', bloodline: { name: '雾息', desc: '能在水下闭气半刻钟。训练幻术时经验多一成。', skill: 'genjutsu' }, art: { name: '沉篙', desc: '竹篙没进水里，再从脚边出来。', skill: 'taijutsu', minXp: 300, energy: 50, hit: 100, power: 30, distances: [1], area: 'leg' } },
  ]));
  await button(page, '放进模组').click();
  await page.getByText('雾洲渡').first().waitFor();
  ok(await overflow(page) <= 0, '编辑器可以一次粘贴彼此指名的地方与家族');
  await shot(page, 'editor-place');
  await button(page, '家族与职业').click();
  await page.locator('.override input').first().fill('试作之家');
  await page.getByText('没有发现问题').waitFor();
  ok(await overflow(page) <= 0, '编辑器不横向溢出');
  await button(page, '试运行').click();
  await page.getByText('规则触发次数').waitFor();
  await shot(page, 'editor-trial');
  const [pack] = await Promise.all([page.waitForEvent('download'), button(page, '导出模组').click()]);
  const modFile = join(tmpdir(), `smoke-${process.pid}.shinobimod.json`);
  await pack.saveAs(modFile);
  await page.getByText('已保存到本机').waitFor();
  await button(page, '返回').click();
  await page.locator('input[type=file]').setInputFiles(modFile);
  await page.getByText('已安装「冒烟模组」').waitFor();
  ok(true, '导出的模组能重新安装');
  await shot(page, 'mods');
  const bad = join(tmpdir(), `smoke-${process.pid}-bad.json`);
  writeFileSync(bad, '{"format":"shinobi-mod","script":"alert(1)"}');
  await page.locator('input[type=file]').setInputFiles(bad);
  await page.locator('.notice.bad').waitFor();
  const why = await page.locator('.notice.bad').innerText();
  ok(why.includes('没有写') && !/invalid|expected|required/iu.test(why), '坏模组被拒绝并用中文说明原因');
  await button(page, '新建模组').click();
  await page.getByRole('group', { name: '依赖' }).getByLabel(/冒烟模组/).check();
  await button(page, '规则事件').click();
  await button(page, '添加规则').click();
  await button(page, '添加条件').click();
  await page.getByRole('combobox', { name: '条件', exact: true }).selectOption({ label: '身在某省' });
  await page.getByRole('combobox', { name: '省份', exact: true }).selectOption({ label: '雾洲' });
  await page.getByText('没有发现问题').waitFor();
  ok(await overflow(page) <= 0, '依赖别的模组，就能指名它添加的地方');
  await shot(page, 'editor-lent');
  await page.getByText('已保存到本机').waitFor();
  await button(page, '返回').click();
  await button(page, '返回').click();
  await newWorld(page, '模组世界');
  await page.getByLabel(/冒烟模组/).check();
  await button(page, '创建世界').click();
  await page.locator('.shell').waitFor();
  await page.locator('.rail').getByRole('button', { name: '天下', exact: true }).click();
  await page.getByRole('row', { name: /试绳/ }).filter({ hasText: '议会：设在国都时每月合法性多 40' }).waitFor();
  ok(await overflow(page) <= 0, '模组添加的学问列在天下一页');
  await shot(page, 'nations-mod');
  await page.locator('.rail').getByRole('button', { name: '设置', exact: true }).click();
  ok((await page.locator('main').innerText()).includes('冒烟模组 1.0.0'), '用模组创建世界');

  step = '自带的剧本包';
  console.log(step);
  await page.locator('.rail').getByRole('button', { name: '存档', exact: true }).click();
  await button(page, '回到主菜单').click();
  await newWorld(page, '赤沙世界');
  await page.getByLabel(/赤沙的最后一口井/).check();
  await button(page, '创建世界').click();
  await page.locator('.shell').waitFor();
  ok(await page.locator('.goals li').count() >= 3, '用自带的剧本包创建世界并看到目标');
  await shot(page, 'pack');

  step = '手机';
  console.log(step);
  const phone = await open({ width: 390, height: 844 });
  await phone.page.waitForTimeout(1500);
  await shot(phone.page, 'phone-menu');
  await newWorld(phone.page, '手机世界');
  await button(phone.page, '创建世界').click();
  await phone.page.locator('.shell').waitFor();
  const pick = phone.page.getByRole('button', { name: '成为此人' });
  if (await pick.count() > 0) await pick.click();
  for (const name of PAGES) {
    step = `手机${name}`;
    if (!['近况', '地图', '修行', '人物'].includes(name)) await phone.page.locator('.rail .more').click();
    await phone.page.locator('.rail').getByRole('button', { name, exact: true }).last().click();
    const wide = await overflow(phone.page);
    if (wide > 0) throw new Error(`手机上${name}横向溢出 ${wide} 像素`);
    if (['近况', '地图', '修行', '秘境', '编年史', '设置'].includes(name)) await shot(phone.page, `phone-${PAGES.indexOf(name)}`);
  }
  ok(true, '390 像素宽下十四个页面都不横向溢出');

  if (errors.length > 0) throw new Error(`页面报错：\n${errors.join('\n')}`);
  console.log('浏览器冒烟全部通过');
} catch (error) {
  console.error(`「${step}」失败：${error.message}`);
  if (errors.length > 0) console.error(errors.join('\n'));
  if (shots !== null) for (const context of browser.contexts()) for (const page of context.pages()) await page.screenshot({ path: join(shots, 'failure.png') });
  process.exitCode = 1;
} finally {
  await browser.close();
  server.kill();
}
