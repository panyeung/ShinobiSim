# 写内容

程序负责规则，内容是 `content/` 下的 JSON。写内容不用改代码，可以交给便宜的模型批量写，由检查命令把关。

## 一批内容的流程

1. 生成说明，贴给任何模型。说明里已带上格式、标准、现有标题和例子，每次都取最新的。

   ```bash
   npm run -s content:prompt -- life 10 冬天与渡口
   ```

2. 把模型的回答原样存成文件，收进来。回答前后夹着说明或代码围栏也没关系；编号已存在的会略过。

   ```bash
   npm run content:add -- life 回答.json
   ```

3. 检查并生成。每处错误都写明文件、位置和改法。有错误时什么也不生成。

   ```bash
   npm run content
   ```

   改稿也可以交给模型。下面的命令把错误和原稿合成一份说明，改好后用 `content:add` 加 `--replace` 收回来。

   ```bash
   npm run -s content:prompt -- fix
   ```

4. 试跑，看多久遇到一次、旁人怎么选、有没有白给的选项。不写编号就试跑所有还没发布的，约一分钟。

   ```bash
   npm run content:try
   ```

5. 请另一个模型挑情理上的毛病，例如正文说没有粮、选项却卖粮。写稿的模型看不出自己的错，换一个更好。

   ```bash
   npm run -s content:prompt -- review
   ```

   别的种类写在后面：`review stories`、`review errands`、`review techniques`、`review creatures`、`review sites`、`review lore`、`review talk`、`review scenes`、`review jobs`，再后面可以写编号或话题。

6. 自己读一遍。检查管得住格式，管不住好坏。下面的命令把稿子按玩家看到的样子排成一页，写到 `.tmp/content.html`。

   ```bash
   npm run content:view
   ```

7. 跑全部测试。每个新选项和回响都会真的执行一次。

   ```bash
   npm run check
   ```

8. 发布时锁定编号。此后这些编号记在玩家的存档里，不能再改名或删除；文字和数值仍可以改。

   ```bash
   npm run content:lock
   ```

## 让程序自己跑完一批

有模型的接口时，第 1 至 3 步可以自动做：出说明、写稿、收稿、检查、把错误交还给模型改，最多改三轮。改不好的移到 `.tmp/auto/`，不影响其余的。模型每次的原文也留在那里。

```bash
export LLM_URL=http://localhost:11434/v1 LLM_MODEL=模型名
```

```bash
npm run content:auto -- life 20 冬天
```

- 任何提供 `/chat/completions` 接口的服务都行，本机的也行。需要密钥时设 `LLM_KEY`，只从环境变量读，不会写进文件。
- 设了 `LLM_REVIEW_MODEL`，写完后会再请这个模型审稿。用一个更好的模型。
- 可以写 `life`、`stories`、`errands`、`techniques`、`creatures`、`sites`、`lore`、`packs`、`talk`、`scenes`、`jobs`、`phrases`。发出去的只有写作说明和稿子。
- 费用由你的服务收取，先用小的件数试。

不知道写什么时，看哪里还薄：

```bash
npm run content:status
```

## 有哪些内容

| 目录 | 内容 | 说明 |
|---|---|---|
| `content/life/` | 人生事件，一件一个文件 | 本页 |
| `content/phrases/` | 编年史与小传里反复出现的句子 | 本页 |
| `content/stories/` | 连环故事，一个故事一个文件 | [连环故事](STORIES.md) |
| `content/errands/` | 差事，由内容写成的合约，一件一个文件 | [差事](ERRANDS.md) |
| `content/techniques/`、`content/creatures/`、`content/sites/` | 招式、异兽与秘境，一个一个文件 | [招式、异兽与秘境](WONDERS.md) |
| `content/institutions/`、`content/knowledge/` | 各地能办的机构，和学院里研究的学问，一个一个文件 | [制度与学问](CIVICS.md) |
| `content/places/`、`content/clans/` | 新的省与镇子，和带着血脉、秘传的家族，一个一个文件 | [地方与家族](PLACES.md) |
| `content/pacts/`、`content/paths/` | 能与异兽、遗迹之灵和灵界立的约，和一个人怎样才会觉醒，一个一个文件 | [契约与觉醒之路](PACTS.md) |
| `content/sounds/` | 提示声，一种用处一个文件 | [声音](SOUNDS.md) |
| `content/audio/` | 提示声与背景音乐的 MP3，由声音模型提供 | [声音](SOUNDS.md#放进声音文件) |
| `content/images/` | 人物画像、风景、插图，由图像模型提供 | [图像](IMAGES.md) |
| `content/portraits/` | 没有画像时用的木偶像的零件，一件一个文件 | [木偶像](PORTRAITS.md) |
| `content/lore/` | 风物志的条目，一篇一个文件 | [风物志](LORE.md) |
| `content/talk/`、`content/scenes/`、`content/jobs/` | 人物说的话、此时此地的情景、合约的缘由，一个话题一个文件 | [短句](LINES.md) |
| `content/packs/` | 随游戏附带的剧本包，一个包一个文件 | [剧本包](PACKS.md) |

`src/content/` 由命令生成，不要手改。

## 人生事件

规则和原因见 [人生事件](LIFE_EVENTS.md)，字段说明见 [模组](../MODDING.md#人生事件)。内置的比模组多几样：

| 字段 | 用处 |
|---|---|
| `kind: "visit"` | 旁人带给玩家的事，由另一件事的选项用 `reply` 引出 |
| `known` | 名声的绝对值至少有这么多才会遇到 |
| `effects` 里的 `heal`、`wed`、`mourn`、`reconcile`、`bond`、`otherTemper` | 痊愈、结为伴侣、守丧、化解怨怼、结为师徒、改变对方性情 |

`登门求亲` 与 `一碗酒` 由程序按两人的情分引出，其余都由数据决定。

时机（`moment`）的一览在 `src/engine/life.ts` 的 `OCCASIONS`。其中学会一招、遇上异兽、探遗迹这几种可以用 `of` 指名是哪一个，也可以用 `{thing}` 说出当时是哪一个，见 [招式、异兽与秘境](WONDERS.md#让别的内容提到它们)。选项还能 [给招式、文物与消息](WONDERS.md#在一件事里给出去)。大部分时机还没有事件，从这里写起最见效：孩子出生、学成、得胜、落败、脱险、病愈、做主事、觉醒。

写给同一个时机的事件，每次从合适的里面挑一件；不想每次都发生，就写 `chance`。

## 句子

编年史每条记录按编号固定选一句，小传按人固定选一句，重看时文字不变。加进新句子后，旧记录可能换一种说法，不影响存档。

1. 生成说明。用处有两百来个，一次写不完，分份贴给模型。

   ```bash
   npm run -s content:prompt -- phrases --thin          # 只列少于三句的，从这里写起最见效
   npm run -s content:prompt -- phrases event 2/8       # event 开头的分成八份，取第二份
   npm run -s content:prompt -- phrases story --thin 1/2
   ```

   一份二十五个左右为宜。`--thin` 的份数按当时的缺口计算，所以先把各份都生成好，再收回答。

2. 收进来。重复的略过；不合格的也略过，并逐句写明原因，可以贴回给模型重写。

   ```bash
   npm run content:add -- phrases 回答.json
   ```

3. `npm run content` 生成，自己读一遍。多写了季节、天气、地点、伤处、旁人的句子要删，它们会和记录矛盾，检查管不住。

| 文件 | 用处的开头 | 用在哪里 |
|---|---|---|
| `events.json` | `event.` | 编年史 |
| `combat.json` | `combat.` | 战报。攻击按门类（体术、忍术、幻术、其他）和轻重分开，同一场里轮流用 |
| `story.json` | `story.` | 小传 |

用处登记在 `src/ui/phrases.ts`，每项有说明 `note`、槽位 `slots`、句式 `form`，以及可不写的 `sample`。示例值用在说明里，也用来检查每句填好后读得通；通用的示例值在 `SAMPLES`，与它不同时才写 `sample`。

要让新的一类句子有多种说法：在那里加一行，在 `content/phrases/` 写至少一句，再在界面里用 `say()` 取。带数字的槽位连单位一起给，如 `3 枚钱币`；数字与汉字之间的空格由 `say()` 补。同一件事按缘由分写时，用 `variant()`：有 `用处_缘由` 就用它，没有就用原来的用处。

## 用便宜模型试写的结果

用一个小模型照说明写了六件人生事件和 135 句话，没有给它看代码：

- 六件事的格式全部合格，135 句里有 2 句被检查拦下。
- 有一件写到「脱离囚禁」，正文却还在牢里。说明里已写明时机都在事情发生之后。
- 有两件每隔两年就会遇到，一辈子要遇到很多次。现在检查会提醒，没遇过的事也会优先出现。
- 又写了六篇风物志，格式只错一处；但有一篇前面说采石声从早响到晚，后面说白天从不下镐。审稿的说明里已加上这一条。
- 有些句子添了原事没有的季节和地点，会与编年史的日期矛盾。这类问题只能靠说明和人来把关。

所以最值得花时间的是第 5、6 步：读一遍，看正文、选项和回响是否说得通。

## 为什么这样分

| 决定 | 原因 |
|---|---|
| 一件事一个文件 | 模型一次只碰一件，写坏了也只坏一件；合并时不冲突 |
| 说明由命令生成 | 手写的说明会过时，模型会照着过时的格式写 |
| 所有错误一次列全 | 便宜的模型一轮能改完，不必来回很多次 |
| 编号锁定 | 存档里记着编号，改名会让旧世界打不开 |
| 内容变多不改内容哈希 | 旧世界可以直接遇到新的事 |
