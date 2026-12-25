# 招式、异兽与秘境

三类由内容写成的东西，进到世界里就和引擎自带的一样：招式练到门槛自然领会，旁人也用；异兽游荡、守着遗迹、寻人立约，也会袭击人；秘境可以探索，打开封印后能进入灵界。

全部是数据，一个一个文件，写的时候不用改代码。流程与 [写内容](CONTENT.md) 相同，三类各用自己的目录名：

```bash
npm run -s content:prompt -- techniques 6 烟与火    # 或 creatures 4、sites 2
npm run content:add -- techniques 回答.json
npm run content                                     # 检查并生成，错误一次列全
npm run -s content:prompt -- fix                    # 把错误和原稿交还给模型
npm run content:try -- techniques                   # 试跑，后面可以写编号
npm run content:lock                                # 发布，锁定编号
```

审稿用 `content:prompt -- review techniques`。锁定的编号在 `content/additions.lock.json`，三类共用一份。

## 招式

`content/techniques/编号.json`：

```json
{
  "id": "wet-straw", "name": "湿草烟", "desc": "点着一把湿草，白烟贴着地面漫过去。",
  "skill": "ninjutsu", "minXp": 260, "energy": 42, "hit": 350, "power": 5,
  "distances": [1, 2], "area": "torso", "clan": null
}
```

| 字段 | 意思 |
|---|---|
| `skill`、`minXp` | 哪门本领，练到多少经验自然领会，也可以由师父传授 |
| `power`、`hit` | 威力与命中的加减，命中的 100 是 1% |
| `energy` | 用一次耗的能量 |
| `distances` | 能用的距离：0 贴身，1 中距离，2 远处 |
| `area` | 伤在 `head`、`torso`、`arm` 或 `leg` |
| `clan` | 家族秘传写 `c1` 至 `c4`，否则 `null` |

检查里有一条分寸，免得后写的总比先写的厉害：

- 厉害等于威力加命中的十分之一，不超过 30 加门槛的二十分之一，最高 95。家族秘传可以再多 15。
- 能量至少是 20 加厉害的一半。

自带的十六招都守这条分寸，有测试看着。

试跑会报告多少成年人学会，以及在哪个熟练程度上它是同门最好的选择。旁人只挑划算的用，一招要是从来排不到最好，就只有玩家点名时才会出现。

## 异兽

`content/creatures/编号.json`：`id`、`name`、`desc`、`provinces`（会出没的省，一到四个）、`might`（威势，3000 到 9000）。5000 是一个好手有望赶走的，8000 以上几乎没人惹得起。

## 秘境

`content/sites/编号.json`，一份写齐一座遗迹、它通往的灵界和藏着的文物：

| 字段 | 意思 |
|---|---|
| `name`、`desc`、`provinces` | 遗迹，可能在哪些省，开局时挑一处 |
| `ward` | 守护，2000 到 8000，越高越难 |
| `held` | 封存的文物，打开封印后才取得到，加成 3% |
| `relic` | 头一次得手就能带走的，加成 6%；没有写 `null` |
| `realm` | 灵界的 `name`、`desc`，和三次试炼后的馈赠 `relic`，没有写 `null` |

文物写 `name`、`desc`、`capability`。能力是 `sealing` 封印、`warding` 守护、`insight` 洞见、`binding` 缚灵、`sustaining` 滋养之一。

## 什么时候出现在世界里

- 招式全部都有，旧存档打开后也能领会。
- 每个新世界从内置的异兽里抽两只，从秘境里抽两处，由种子决定。写得再多世界也不会挤，每一局却不一样。
- 模组和剧本包添加的总会出现。
- 异兽与秘境只在建立世界时放进去，旧存档不会多出来。
- 总转换的世界里没有内置的这三类，免得混进原来的名字。

## 让别的内容提到它们

[风物志](LORE.md) 可以专写一只新异兽，也可以把「学会这一招」「进过这个灵界」作为解锁的条件；[此时此地](LINES.md) 的句子可以用 `creature` 与 `ruin` 限定。编号是种类的首字母加文件里的 `id`：招式 `t-`、异兽 `x-`、遗迹 `u-`、灵界 `e-`，文物是 `a-编号-held`、`a-编号-relic` 和灵界馈赠的 `a-编号-gift`。写作说明会列出全部可用的编号。

[人生事件](LIFE_EVENTS.md)、[连环故事](STORIES.md) 和模组规则的 `when` 也能指名：

| 条件 | 什么时候成立 |
|---|---|
| `{ "knows_technique": { "technique": "t-wet-straw" } }` | 会这一招 |
| `{ "near_creature": { "creature": "x-lantern-ox" } }` | 它活着，此刻就在同一省 |
| `{ "pact_with": { "creature": "x-lantern-ox" } }` | 与它有约在身 |
| `{ "near_ruin": { "ruin": "u-eaves-shrine" } }` | 遗迹就在同一省，坍塌了也算 |
| `{ "owns_artifact": { "artifact": "a-eaves-shrine-held" } }` | 持有这件文物 |
| `{ "in_realm": { "realm": "e-eaves-shrine" } }` | 正在灵界里。人在灵界时不会遇到人生事件，这一条给规则和剧本目标用 |
| `{ "creature_alive": { "creature": "x-lantern-ox" } }` | 它还活着，在哪里都算 |
| `{ "ruin_status": { "ruin": "u-eaves-shrine", "status": "open" } }` | 遗迹的状况：`sealed` 还封着、`open` 已经打开、`depleted` 已经搜空、`collapsed` 已经坍塌 |

世界里没有的异兽与秘境，这些条件一律不成立。[差事](ERRANDS.md) 用 `"when": { "creature": "x-lantern-ox" }`，只在它所在的省有事可办时才发布。

人生事件还可以由它们当场引出，写 `"kind": "moment"` 和 `on`，再用 `of` 指名是哪一个；不写 `of` 就是哪一个都行：

| `on` | 时机 | `of` 写 |
|---|---|---|
| `technique_learned` | 学会一招 | 招式 |
| `creature_driven`、`creature_slain` | 赶走、杀死一只异兽，只有玩家会遇到 | 异兽 |
| `creature_mauled`、`creature_pact` | 被异兽所伤、与异兽立约 | 异兽 |
| `ruin_explored`、`ruin_opened` | 探过一处遗迹、打开它的封印 | 遗迹 |
| `realm_left` | 从灵界出来 | 灵界 |
| `artifact_found` | 从遗迹或灵界得到一件文物 | 文物 |

指名写的事件先于泛泛写的。探遗迹时若打开了封印或得到文物，先引出后两种，没有合适的才轮到 `ruin_explored`。

## 图

异兽、遗迹、灵界与文物都可以有图。`npm run -s content:prompt -- images creatures` 的清单会把新写的也列进去。文件名是种类的首字母加编号，例如 `x-lantern-ox.webp`；清单里已经写好，照用就行。

## 为什么这样做

- **内容指纹不变。** 旧存档记着自带内容的指纹，指纹变了就打不开。新添的另外合并，不计入指纹，所以随时可以加写。已发布的编号不能删，存档里记着谁学会了哪一招。
- **每个世界只抽几样。** 全部放进去，八个省很快就挤满怪物，自带的几处也没有人去。
- **秘境写成一份。** 遗迹、灵界和文物互相引用，分成五个文件很容易写错编号，也写不出同一个地方的味道。
- **放置用自己的随机流。** 加写内容不会挪动自带遗迹与异兽的位置。
- **学问、机构、契约没有开放。** 它们的效果写死在引擎里，只写名字和说明不会有任何作用。
