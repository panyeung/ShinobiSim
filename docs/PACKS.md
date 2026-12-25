# 剧本包

剧本包是随游戏一起发布的模组。玩家在「模组」页安装，或在新建世界时直接勾选。它与别人做的模组走同一条路，所以存档、导出和组合都照常工作。能用的定义见 [模组](../MODDING.md)。

## 做一个新包

1. 在 `content/packs/` 新建一个文件，文件名就是编号，例如 `mod-last-well.json`。编号以 `mod-` 开头，只用小写字母、数字和短横线。
2. 写好内容，运行 `npm run content`。有错会逐条列出文件和位置；没有错就生成 `src/content/packs.ts`。
3. 运行 `npm run content -- --deep`，看每个目标难不难、每条规则发生了几次。
4. 自己开一局，读一遍文字。工具看不出故事是否好看。

不要手改 `src/content/packs.ts`。

## 格式

```json
{
  "manifest": {
    "id": "mod-last-well",
    "version": "1.0.0",
    "title": "赤沙的最后一口井",
    "summary": "一两句话，写明玩家会遇到什么。",
    "kind": "scenario"
  },
  "definitions": []
}
```

- `kind`：有剧本写 `scenario`，只添加内容写 `addon`。
- 不要写 `format`、`formatVersion`、`contentHash`、`permissions`，由工具填好。
- `author`、`license`、`engine`、`dependencies`、`conflicts`、`loadAfter` 可以省略。
- 改动已经发布的包时，把 `version` 加一。装过旧版的玩家会同时看到两个版本，旧世界继续用旧版。

### 剧本

| 字段 | 含义 |
|---|---|
| `id`、`title`、`intro` | 编号、标题、开场文字。开场分两三段，段间用 `\n\n` |
| `seed` | 固定的种子；`null` 表示每局不同，推荐 |
| `start` | 开局前世界先自行演变多少个月，只能是 0、60、120、180、240 |
| `clan` | 主角出身的家族，`c1` 至 `c4`；`null` 为不限。主角取最接近十八岁的人 |
| `objectives` | 一至八个目标，建议三四个。`when` 是条件，达成一次就算完成 |

### 规则

| 字段 | 含义 |
|---|---|
| `trigger` | `{"kind": "monthly", "every": 4, "offset": 1}`，`offset` 要小于 `every`；或 `{"kind": "event", "event": "birth"}` |
| `subject` | `controlled` 主角，`world` 世界，`each_living` 每个在世的人，`event_character` 事件里的人 |
| `chanceBP` | 概率，10000 为必定 |
| `cooldown`、`maxFirings` | 至少相隔几个月、一共最多几次 |
| `effects`、`choices` | 只写一个，另一个写 `null`。有选项时至少一个选项的 `effects` 是空的 |

计数器不用事先定义，写成 `mod-编号:名字` 就能用。它最适合记「做了几回」。

### 人生事件

写法见 [模组里的人生事件](../MODDING.md#人生事件)。要让一件事只在某地某季发生，用 `when`：

```json
"when": { "all": [{ "in_province": { "province": "p4" } }, { "season": { "from": 11, "to": 2 } }] }
```

季节给五六个月。人在那里时，每个月只有 8% 的机会遇到一件事，还要和别的事争，窗口太窄就等于没有。

### 连环故事

剧本包可以带自己的主线：在 `definitions` 里放 `{"type": "story", …}`，其余写法与 [连环故事](STORIES.md) 相同。`opening.chance` 写 10000，条件合适的第一个月就会开始。`--deep` 会把每个故事从头玩许多遍，报告各个结局多久走到一次。

### 差事

当地特有的活计写成 `{"type": "errand", …}`，写法见 [差事](ERRANDS.md)。用 `"when": {"province": "p7"}` 限定只有那里发布。模型写好的一批用 `npm run content:add -- errands 回答.json mod-last-well` 收进来。

### 招式、异兽与秘境

当地独有的写成 `technique`、`creature` 或 `site`，写法见 [招式、异兽与秘境](WONDERS.md)。`provinces` 只写故事发生的省，就一定在那里。收稿用 `npm run content:add -- sites 回答.json mod-last-well`。

当地独有的机构与学问写成 `institution`、`knowledge`，写法见 [制度与学问](CIVICS.md)。包里的可以彼此指名，也可以指名自带的，不能指名内置新添的。

故事要有自己的地方或家族时，写成 `place`、`clan`，写法见 [地方与家族](PLACES.md)；要有自己的契约与觉醒之路时，写成 `pact`、`path`，写法见 [契约与觉醒之路](PACTS.md)。剧本的 `clan` 可以写 `c-编号`，玩家就生在那一族。

### 风物志

改了地名或家族的剧本包，最好附上对应的风物志：`{"type": "lore", …}`，其余写法见 [风物志](LORE.md)。`about` 与内置相同的，在这个世界里会换掉内置的那篇。

要让当地人说当地的话，就带一组短句：`{"type": "lines", "id": "talk", "for": "talk", "entries": [{"when": {…}, "lines": ["…"]}]}`，写法见 [短句](LINES.md)。模型写好的一批可以用 `npm run content:add -- talk 回答.json mod-last-well` 收进来，`scenes` 与 `jobs` 也一样。

### 地点与家族

| 省份 | 名称 | 定居点 | 家族 |
|---|---|---|---|
| `p1` | 风见原 | `s1` 风见城 | `c1` 风见氏 |
| `p2` | 渡津 | `s2` 渡津町 | `c2` 川濑氏 |
| `p3` | 砺石谷 | `s3` 砺石寨 | |
| `p4` | 霜岭 | `s4` 霜岭堡 | `c3` 霜月氏 |
| `p5` | 云麓 | `s5` 云麓里 | |
| `p6` | 赤沙 | `s6` 赤沙镇 | `c4` 赤穗氏 |
| `p7` | 钟泽 | 无 | |
| `p8` | 断崖 | 无 | |

`p7` 和 `p8` 很少有人去。写在那里的事是留给肯远行的玩家的，旁人几乎不会遇到。

## 目标的难度

一个剧本最好有一个容易、两个中等、一个难的目标。下面的月数除注明外是经验判断，写完要用 `--deep` 核对。

| 难度 | 例子 | 条件 |
|---|---|---|
| 容易，一年上下 | 攒下六枚钱（实测多在一两年内） | `{"coins": {"op": "gte", "value": 6}}` |
| 容易，两三年 | 用规则的选项做满几回 | `{"counter": {"counter": "mod-编号:名字", "op": "gte", "value": 6}}` |
| 中等，三五年 | 某地存粮满六十 | `{"province_stock": {"province": "p6", "resource": "food", "op": "gte", "value": 60}}` |
| 中等，五到十年 | 名声满八十 | `{"renown": {"op": "gte", "value": 80}}` |
| 难，五到十五年 | 成家并住在某地 | `{"all": [{"has_partner": {}}, {"in_province": {"province": "p6"}}]}` |
| 难，五到十五年 | 一门本领满五百 | `{"skill_xp": {"skill": "administration", "op": "gte", "value": 500}}` |
| 很难，可能要几代人 | 有自己的孩子、做主事、觉醒 | `{"has_child": {}}`、`{"holds_office": {}}`、`{"is_awakened": {}}` |

很难的目标在二十年的模拟里常常一局也没有达成，每个剧本最多放一个，并在文字里提示要靠后人。

## 怎样检查

`npm run content` 会检查：

- 每个字段的格式，以及引用的省份、家族、特征是否存在。
- 文风：不用性别代词、英文、箭头和半角标点；正文以句号结尾，标题和按钮不加句号。
- 真的建一个世界推进一年，看会不会出错。
- 什么都不做，第一个月就达成的目标算错误。

`npm run content -- --deep` 另外推演十年。目标由两种玩家各玩八局：「放手不管」只让角色自己过日子；「肯做事」会接合约、选有后果的选项、与人来往，但不会专门去追目标。读法：

| 结果 | 说明 |
|---|---|
| 放手不管也有一半以上达成 | 太容易，等着就行 |
| 肯做事三四局达成 | 难度合适，用心玩的人能做到 |
| 肯做事也是 0 局 | 可能做不到。自己试一局，或把数字调低 |
| 规则发生 0 次 | 条件太严，或要等玩家先做到某事 |

自带的《赤沙的最后一口井》测得的结果（十年，八局）：

| 目标 | 放手不管 | 肯做事 |
|---|---|---|
| 把老井往下挖六回 | 0 局 | 8 局，中位第 34 月 |
| 存粮满六十 | 0 局 | 8 局，中位第 42 月 |
| 名声满八十 | 1 局 | 4 局，中位第 84 月 |
| 成家并住在赤沙 | 0 局 | 4 局，中位第 64 月 |

## 常见错误

- 条件写成 `"op": ">="`。只能用 `lt`、`lte`、`eq`、`gte`、`gt`。
- 一个对象里写两个条件。要用 `{"all": [ … ]}` 包起来。
- 年龄用年。`age_months`、`from`、`to` 都以月计，十八岁是 216。
- 引用自己的计数器或特征时漏了 `mod-编号:` 前缀；定义特征时反而写了前缀。
- 对象是 `world` 的规则用了只有人才有的条件，例如 `in_province`。
- 选项里扣粮食，存粮却不够。这样的选项不能选，所以总要留一个没有后果的选项。
- 人生事件的 `cast` 是 `null`，文字里却写了 `{other}`。
- 每个选项都要能量或钱。至少一个选项两样都不要。
- `past` 没有写 `{me}`。它会写进编年史，要用第三人称。

## 给便宜模型的提示词

一次只要一个包。下面的命令输出整段提示词，末尾接上你的点子和已有的包。

```bash
npm run -s content:prompt -- packs 霜岭矿难之后，留下来的人
```

回答存成文件后收进来，再检查。有错时用 `content:prompt -- fix` 取得改稿说明。

```bash
npm run content:add -- packs 回答.json
```

包收好以后，再分头给它添内容。故事、人生事件和风物志各有完整的写作说明，比一次写完整个包稳妥。最后写上包的编号，就会收进那个包，而不是放进内置内容：

```bash
npm run -s content:prompt -- stories 1 矿洞里留下来的人
```

```bash
npm run content:add -- stories 回答.json mod-last-well
```

`life` 与 `lore` 同样可用。收好后运行 `npm run content -- --deep`，看每个结局走得到几次。

提示词的正文就是下面这段，要改就改这里。

```text
你要为一个中文忍者人生模拟游戏写一个剧本包。只输出一个 JSON 对象，不要解释，不要用代码块包起来。

世界：八个省份 p1 风见原（草原）、p2 渡津（河岸）、p3 砺石谷（山谷）、p4 霜岭（雪山）、p5 云麓（梯田）、p6 赤沙（荒漠）、p7 钟泽（沼泽，无人居住）、p8 断崖（海崖，无人居住）。定居点 s1 至 s6 依次在 p1 至 p6。家族 c1 风见氏（p1）、c2 川濑氏（p2）、c3 霜月氏（p4）、c4 赤穗氏（p6）。

结构：
{"manifest":{"id":"mod-英文短名","version":"1.0.0","title":"标题","summary":"一两句话。","kind":"scenario"},
 "definitions":[
  {"type":"scenario","id":"story","title":"标题","intro":"开场，两三段，用\n\n分段。","seed":null,"start":60,"clan":"c4",
   "objectives":[{"id":"goal-1","label":"目标","when":条件}]},
  {"type":"rule","id":"rule-1","title":"标题","body":"发生了什么。","trigger":{"kind":"monthly","every":4,"offset":1},"subject":"controlled","when":条件或null,
   "chanceBP":10000,"cooldown":4,"maxFirings":60,"effects":null,
   "choices":[{"id":"do","label":"做","weight":60,"effects":[效果]},{"id":"leave","label":"不做","weight":10,"effects":[]}]}
 ]}
start 只能是 0、60、120、180、240。

条件只能用这些，每个对象只有一个键：
{"all":[条件]} {"any":[条件]} {"not":条件}
{"counter":{"counter":"mod-英文短名:名字","op":"gte","value":6}}
{"renown":{"op":"gte","value":80}} {"coins":{"op":"gte","value":6}} {"energy":{"op":"gte","value":300}} {"age_months":{"op":"gte","value":216}}
{"skill_xp":{"skill":"craft","op":"gte","value":400}}
{"in_province":{"province":"p6"}} {"in_clan":{"clan":"c4"}} {"season":{"from":11,"to":2}}
{"has_partner":{}} {"has_child":{}} {"holds_office":{}} {"at_war":{}}
{"province_stock":{"province":"p6","resource":"food","op":"gte","value":60}}
op 只能是 lt、lte、eq、gte、gt。skill 只能是 ninjutsu、taijutsu、genjutsu、medicine、craft、administration、scholarship。resource 只能是 food、materials。

效果只能用这些，每个对象只有一个键：
{"add_counter":{"counter":"mod-英文短名:名字","amount":1}}
{"adjust_energy":{"amount":-250}} {"adjust_vitality":{"amount":-60}}
{"grant_skill_xp":{"skill":"craft","amount":20}}
{"adjust_stock":{"resource":"food","amount":10,"settlement":"s6"}}

要求：
1. 三四个目标：一个容易，两个中等，一个难。不能一开局就满足。
2. 一两条规则。选项之间要有取舍：有收获就要付出能量或生命。至少一个选项的 effects 是空的。
3. 至少一个目标用计数器，由规则的选项累加。
4. 文字用简体中文和全角标点。不写「他」「她」，不夹英文，不用破折号、箭头和圆点。正文以句号结尾，标题、目标和选项不加句号。
5. 句子短而具体，写看得见的东西，不写空泛的感慨，不用现成动漫里的人名和地名。

我的点子：
```
