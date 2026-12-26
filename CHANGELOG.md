# Changelog

## 晚年交代后事，引擎 1.15.0

- 年满四十岁或重病时，可以指定继承人、立一条遗愿。见 [交代后事](docs/LEGACY.md)。
- 晚年授课只要一半时间，授课时可以指名传一招。
- 旧存档照常打开。

## 招式分级，引擎 1.14.0

- 招式分 D、C、B、A、S 五级。忍术和幻术控制不到级别要求时更费查克拉，也更难打中。见 [查克拉](docs/CHAKRA.md#招式分级)。

## 查克拉量与查克拉控制，引擎 1.13.0

- 每个人多了两项数值，能遗传，靠修习和实战长到天生的上限。见 [查克拉](docs/CHAKRA.md)。
- 忍术和幻术改耗查克拉，体术等仍耗能量。
- 旧存档打开时自动补上。

## 契约与觉醒之路，引擎 1.12.0（2026-12-25）

- 契约与觉醒之路可以由内容和模组写成。新契约让供奉之地每月得一点好处，也给立约的人异力；新的路写明要凑齐什么、给什么、鼎盛多久。先有守夜约、不化雪两份样例。
- 每个新世界多一种契约、一条路，只抽在那里立得成、走得通的。各地主事用得着时会去立约，旁人凑齐了也会觉醒。
- 秘境一页写明每条路要什么、自己还差什么、觉醒后得什么，立约之前写明守约时的回报。
- 人生事件多了「立下契约」的时机，觉醒与立约都能说出是哪一种；条件与风物志能指名契约与觉醒之路。
- 旧存档照常打开，仍是自带的四种契约与三条路。
- 模组可以指名它依赖的模组里的东西，例如给别人的异兽写契约、差事和风物志。编辑器的下拉里也选得到。
- 装不上的模组用中文说明是第几项、哪个字段、错在哪里；不是 JSON 的说出第几行。
- 修正：模组新添的镇子，风物志里「去地图看」会定位到那里；依赖的模组自己还有依赖时，编辑器不再误报缺少依赖；同一个依赖装了几版的，挑合用的那版。

## 地方与家族，引擎 1.11.0（2026-12-25）

- 地方与家族可以由内容和模组写成。地方是地图上新的省，可以有镇子，归入旧国或自成一国；家族带着自己的血脉与秘传。先有苇洲、秃岭、苇原氏三份样例。
- 每个新世界多一两处地方，至多一个家族，彼此所需的一起来。界面只列这个世界有的，地图自动替新省找位置。
- 风物志、短句、差事、剧本、异兽与秘境，以及人生事件、故事和规则的条件，都能指名新添的省与家族。
- 模组编辑器能放进地方与家族，一次粘贴可以混着写几种。
- 手机上地图的国名不再压住省名。
- 旧存档照常打开，仍是自带的八省与四族。

## 主事能发布更多合约（2026-12-25）

- 主事和受托代理可以发布护送、寻人、调解、追捕与潜入。当地此刻有实情的才列出来，能挑是哪一桩、哪个人。
- 酬金不低于市价，期限够来回；同一个人、同一处地方，同时只有一份。

## 制度与学问，引擎 1.10.0（2026-12-25）

- 制度与学问可以由内容和模组写成。制度每月给当地粮食、材料、兵力、合法性，或让人恢复、安心、长本事；学问让某种机构多给一份，或开出新的制度。先有更楼、汤屋、引汤、焙土四份样例。
- 每个新世界抽几样，连同所需的一起，界面只列这个世界有的。各地主事用得着时会办，每个地方至多一种。
- 条件多了「同一省里有某种机构」，风物志、人生事件、故事、规则与剧本目标都能指名新添的制度与学问。
- 模组编辑器能放进制度与学问，一次粘贴的一组可以彼此指名。
- 办机构时说明里写出要先懂得哪项学问。
- 旧存档照常打开，仍是自带的六种制度与十二项学问。

## 旁人也会对付异兽（2026-12-25）

- 异兽追人时，同省有本领的人可能出面把它赶走，被它伤过的人会去寻仇。被救下的人记得这份情，也可能就是你。
- 你赶走正在追人的异兽，同样得名声，被追的人同样感激。传说生物一栏会提示何时能护住人。
- 赶走异兽的把握算上了最好的一门武艺。从前练多久都一样。
- 没能赶走异兽时，它下个月才追来。

## 说得出是哪一样，也给得出实在的东西，引擎 1.9.0（2026-12-25）

- 由招式、异兽与秘境引出的人生事件，文字里可以用 `{thing}` 说出当时是哪一样。一件事配得上全部招式，多年后的回响与后续也记得。
- 人生事件和连环故事的选项可以教会一招、给一件文物、说起一处遗迹的状况。给不出的时候不会遇到，中途被别人先得了会说明。
- 模组编辑器能选这三种后果，试一试里用真名字演示。
- 旧存档照常打开；以往的旧事没有记下是哪一样，读起来与从前相同。

## 由招式、异兽与秘境引出的事，引擎 1.8.0（2026-12-25）

- 人生事件、连环故事、规则和剧本目标的条件可以指名某一招、某只异兽、某处遗迹、灵界或文物；差事可以写成只在某只异兽出没的省发布。
- 人生事件多了九种时机：学会一招，赶走、杀死异兽，被异兽所伤，与异兽立约，探过遗迹，打开封印，从灵界出来，得到文物。可以指名是哪一个。
- 模组编辑器能选这些条件和时机，也列出模组自己添加的。
- 世界的格式没有变，旧存档照常打开。

## 指名新添的东西，主事发布差事（2026-12-25）

- 风物志与此时此地的短句可以指名由内容或模组新添的招式、异兽与秘境。这个世界里没有的，不会列出来让人白等。
- 主事可以发布此刻合适的差事，酬金不低于市价。
- `npm run content` 先查招式、异兽与秘境，再查提到它们的内容，可以同一批收进来。

## 招式、异兽与秘境，引擎 1.7.0（2026-12-25）

- 新的招式、传说生物和秘境可以用内容写成，在 `content/techniques/`、`content/creatures/`、`content/sites/`。
- 每个新世界抽两只异兽、两处秘境，各局不同。旧存档照常打开，能领会新招式。
- 模组和剧本包可以添加这三类，新权限是 `add-things`。编辑器里可以粘贴。
- 进入灵界的按钮写明由公中出材料还是自己出钱，以前一律写材料。
- 地图上一省有几处遗迹或几只异兽时，全部列出，以前只列第一处。

## 差事，引擎 1.6.0（2026-12-25）

- 新的合约可以用内容写成：修桥、采药、守仓，一件一个文件，在 `content/errands/`。旁人也会接，办成或办砸都写进编年史。
- 模组和剧本包可以添加自己的差事。旧存档照常打开。
- `npm run -s content:prompt -- errands 6` 取得写作说明，`npm run content:try -- errands` 看多久发布一次、办成几成。

## 委托缘由（2026-12-25）

- 每份合约下面有一两句话说明为什么要托人去办，写在 `content/jobs/`，用 `npm run -s content:prompt -- jobs 10` 取得写作说明。
- 模组和剧本包也可以写自己的委托缘由。
- 收图时，坏文件只略过那一张，太花的图会继续压缩，系统文件不再报错；图像服务只给出路径也能下载；两张图占同一个位置会指出来。
- 编辑器里修改故事、风物志或短句时换了编号，不再留下旧的那一个。
- 剧本包里同一处境的短句超过十六句时自动另起一组。
- 没有下载完整的 MP3 会提醒。

## 引擎 1.5.0（2026-12-25）

- 退隐的主角后来去世，生前结识的人仍算在风物志的见闻里。旧存档照常打开；升级之前已经退隐的人不补记。

## 素材的位置与工具（2026-12-25）

- 新的配图位置：封面、十二种时节与大事、职业、机构、剧本包，以及剧本包里的事件、故事和风物志。
- `npm run images -- list` 输出待画清单，`auto` 请图像模型画，`view` 写出验收页。
- 画风移到 `content/images/look.txt`，改它不用改代码。
- 模组和剧本包可以带自己的短句：人物说的话，和此时此地的情景。

## 声音文件与背景音乐（2026-12-25）

- `content/audio/` 可以放进外面做好的提示声和背景音乐，没有文件时与原来一样。用 `npm run audio -- add 文件夹` 收进来，见 `docs/SOUNDS.md`。
- 音乐随季节与处境更换，默认关闭；有音乐文件时，设置页才出现音乐的开关和音量。
- `npm run -s content:prompt -- audio` 输出给声音模型的说明。

## 模组里的连环故事（2026-12-25）

- 模组和剧本包可以带自己的连环故事，编辑器可以粘贴、检查和修改。见 `MODDING.md`。
- 模组和剧本包可以写自己的风物志，也可以换掉内置的条目。
- 故事、事件和风物志可以用 `content:add` 直接收进指定的剧本包。
- 连环故事有配图位置 `content/images/stories/`。
- 审稿说明与审稿页包括连环故事和短句；检查会提醒给配角起名、替玩家编过去的写法。
- 一个人记满 80 次选择后，用不着的旧事让出位置，不再从此遇不到人生事件。
- 当地没有人能接的合约，附近缺钱又够本领的人会赶来。护送不再大半白白过期。
- 修正：有人记着四十次以上的选择时，导出的存档无法再导入。
- 满 12 岁才能领职业资格。
- 换代之后，上一代结识的人仍算在风物志的见闻里。
- 修正五处界面差错：小传里后一句的主语、已消亡国家的消息、风物志跳回旧条目、粘贴事件时文字里带括号、手机菜单被提示盖住。
- 三百年的世界，每年推进约快两成。逝者不再参与每月的整理，结果不变。
- 已发布回响的 `alone` 文字记进锁文件，删去会被检查拦住。
- 编辑器打开时才载入，进入游戏少下载约三分之一。

## 连环故事（2026-12-25）

- 新增分好几步、有分支的故事，在「近况」页一步一步经历。先有三个，见 `docs/STORIES.md`。
- 故事全部写在 `content/stories/`，有检查、写作说明、收稿和试跑命令。
- 引擎版本升为 1.4.0。1.0.0 至 1.3.0 的世界可以继续使用。

## 短句（2026-12-25）

- 与人同在一处时，会听到对方说一句话；「近况」有一两句此时此地的情景。都随处境而变，写法见 `docs/LINES.md`。

## 风物志（2026-12-25）

- 新增「风物志」一页：条目分段，去过、做过、见过才读得到；先人知道的不会忘。写法见 `docs/LORE.md`。

## 旁人的选择、新手指引、生计与模组人生事件（2026-12-25；分支 `claude/charming-meitner-8ra0nb`）

- 旁人会主动找上你：求亲、结义、致谢、求助、问罪等十二件，见 `docs/LIFE_EVENTS.md`。
- 「近况」新增「头几步」，每页初次打开有一句说明；导航分组。可在设置里关闭。
- 定居点每季度从富余中发工钱，积蓄越多开销越大；压力停在与处境相称的高低，见 `docs/LIVELIHOOD.md`。D53 记录这项决定。
- 模组可以添加人生事件，编辑器新增一页，见 `MODDING.md`。
- 人生事件与反复出现的句子移到 `content/` 下的 JSON，配有检查、写作说明和试跑命令，见 `docs/CONTENT.md`。D54 记录这项决定。
- 模组编辑器可以写由时机引出的事件与后续事件，设条件和概率，试看、复制，以及粘贴整批 JSON。
- 修正：往事记满时存档可能再也推进不了；留给后人的往事，对方去世后仍会「找上门」；模组调高酬金后推进会出错；二百岁以上的年纪写错；已发布的「留给后人」文字可以被删掉而检查不报。
- 修正：由丧亲引出的后续事件会立刻作废；后续事件的概率不起作用；人生事件的条件引用没有定义的特征时仍能载入。
- 可以放进画好的图：人物画像、风景、事件插图、家族纹章、遗迹、生物、灵界、文物。命令给出每张图的提示词，并把画稿裁好压好。没有图时照旧。见 `docs/IMAGES.md`。
- 每个人都有自己的木偶像，由 `content/portraits/` 里的零件拼成：子女像父母，同族穿同一种衣纹，会长大、变老，受伤和觉醒看得出来。见 `docs/PORTRAITS.md`。
- 增加十二种提示声，全部当场合成，默认关闭，在设置里打开和试听。声音写在 `content/sounds/`，见 `docs/SOUNDS.md`。
- 游戏自带剧本包，新建世界时可以直接选，写在 `content/packs/`，见 `docs/PACKS.md`。先有两个：《赤沙的最后一口井》与《四方岁时》。
- 人生事件可以由更多时机引出（孩子出生、学成、得胜、脱险等），也可以附加条件与概率；没遇过的事优先。
- 引擎版本升为 1.3.0。1.0.0 至 1.2.0 的世界可以继续使用。

## 更多合约（2026-12-25；分支 `claude/charming-meitner-8ra0nb`）

- 新增护送、寻人、调解、追捕、潜入五种合约，见 `docs/CONTRACTS.md`。D52 记录这项决定。
- 接合约要看本领与名声，合约页写明门槛与把握。
- 引擎版本升为 1.2.0。1.0.0 与 1.1.0 的世界可以继续使用。

## 人物小传（2026-12-25；分支 `claude/charming-meitner-8ra0nb`）

- 人物资料新增「小传」，可以复制文字或保存成图片。主角去世后，「近况」页提示去读。
- 扮演过的先人，去世后仍能查看完整资料。

## 人生事件（2026-12-25；分支 `claude/charming-meitner-8ra0nb`）

- 新增十六件人生事件、回响、名声与「走过的岔路」，见 `docs/LIFE_EVENTS.md`。D51 记录这项决定。
- 名声影响授课、助战与主事人选。
- 引擎版本升为 1.1.0。1.0.0 的世界和导出文件可以继续使用。
- 修正：一国之主死去时王位立即空出。此前玩家在战斗中杀死国主，整场战斗会被判为无效。

## 重写整个游戏（2026-12-25；分支 `claude/rebuild-game`）

- 从零重写引擎、存档、模组和界面，覆盖 M0–M10 的设计。旧实现留在 `main`。
- 新增 `docs/REBUILD.md`，记录结构、与设计不同之处和原因。D50 记录这项决定。
- 不再包含旧版存档的迁移。
- CI 改为运行 `npm run check` 和浏览器冒烟；原先引用的证据清单脚本已随旧代码移除。

## 设计审计与 M9、M10 设计（2026-12-25；仅设计，未实现）

- 新增 `docs/DESIGN_AUDIT.md`、`docs/M9_DESIGN.md`、`docs/M9_TEST_PLAN.md`、`docs/M10_DESIGN.md`。
- `DECISIONS.md` 新增 D46–D49：D46 修订 D40，D47 修订 D37 与 D38，D48 落实 D28，D49 落实 D12、D14、D15、D16、D20、D21。`tools/check-docs.ts` 与 `tests/tools/docsInventory.test.ts` 的行数同步为 49。
- 顶层设计文档补充现状的逐步流程和阶段对照。
- 更正 M7、M8 设计中与代码不一致的条目，以及 README、ROADMAP、OPEN_QUESTIONS、DATA_SCHEMA、WORLD_GENERATION 的过时状态。

## M8 模块启动与设计记录（2026-12-22 HST；实现未开始，非验收）

- architect 设计卡 `t_c7372780`（基线 main `1ab1563`，M7 已合并 PR #8）新增 `docs/M8_DESIGN.md` 与 `docs/M8_TEST_PLAN.md`：M8 在未改动的 M0–M7 世界上增加历史起点（真实引擎前史封闭菜单 0/60/120/180/240 月，确定性派生前史命令 id，`origin` `historical:<N>`）、唯一新命令 `select_start_character`（起始月一次、1 条 `historical_start_selected`；`HISTORICAL_SELECTION_CLOSED`/`CHARACTER_UNAVAILABLE`）、同 `worldId` 新 `branchId` 的时间线分支与命名快照（分支 ≤4/世界、快照 ≤4/分支、每分支 3 份自动恢复 checkpoint、无 merge、恢复=新分支）、只读按需 Legends Mode 查询（6 类 200/50/200，不持久化，`historyGap` 披露）、本地分享（outer envelope v2，gzip 或明文 JSON，无网络/云/账号/同步）、导出压缩修复 M7 R3。明确不做：云端/远程归档、分支合并/rebase、多人、AI 散文与信仰/神话模拟、永生/高级灵界、可玩生物、M4 战斗解析器改动。冻结版本 engine `0.10.0` / schema `10`（状态形状与 schema 9 键集合相同，无新切片） / event format `8` / content pack `shinobi-m8@1.0.0` / durable+portable history `7` / outer envelope `2` / IndexedDB `shinobi-chronicles-m8` v1（`m8Worlds`、`m8Checkpoints`、`m8Quarantine`、`m8Snapshots`、`m8Branches`，`worldKey` = `<worldId>#<branchId>`）；D32 容量 512/128 不变；预算/月度阶段零变化（仅月 0 = 531/851、迁移 = 56 事件），无新 RNG 流；D33 性能沿用，M8 门 = 同机同日对照 M7 基线月 tick p50 ≤ 1.5×，> 2.0× 失败。
- docs-sync 卡 `t_c51bf854`：`DECISIONS.md` 表末逐字追加 D41（M8 版本/分支/快照上限）、D42（历史起点/历史选择/回放兼容）、D43（快照/分支/隔离边界）、D44（Legends Mode 只读查询边界）与 D45（本地分享/压缩归档/导出恢复），决定行计数 40→45；表行校验句更新为 45 行；`tools/check-docs.ts`（两处 `!== 45`、错误消息与通过输出）与 `tests/tools/docsInventory.test.ts`（fixture 长度与断言）同步改为 45；`OPEN_QUESTIONS.md` Historical fast mode 与 Archives 行按设计关闭并链接 `docs/M8_DESIGN.md`，Archives 后新增 Awakening access backlog 行；`DATA_SCHEMA.md` 追加简短「M8 schema 10」段并链接 `docs/M8_DESIGN.md`/`docs/M8_TEST_PLAN.md`；`ROADMAP.md` M7 行标注已合并 2026-12-22 (PR #8) 并链接 M7 design/test plan/QA report、M8 行标注进行中并链接 `docs/M8_DESIGN.md`；`STATUS.md` 追加同日条目。
- 本条目只记录 M8 启动与设计冻结；design frozen, implementation not started（M8 实现与验收证据尚不存在，不表示 M8 验收通过）。

## M7 模块启动与设计记录（2026-12-18 HST；实现未开始，非验收）

- architect 设计卡 `t_9adaa072` @ `9f83320`（基线 main `ca1fcc8`，M6 已合并 PR #7）新增 `docs/M7_DESIGN.md` 与 `docs/M7_TEST_PLAN.md`：M7 在未改动的 M0–M6 世界上新增严格状态切片 `supernatural`（4 处遗迹、≤8 个唯一文物实例带 provenance 追加链、4 只 AI-only 自主生物、≤8 份活跃超自然契约 `pact`、4 个灵界、3 条稀有突破路径与有界 awakened 层）；明确不做：永生/无限超越、高级灵界、可玩生物、生物繁衍、锻造/复制、M4 战斗解析器改动、超自然医术。R1：不重写冻结 `m5Engine.ts`/`m6Engine.ts`，M6 装配层提升进 `src/simulation/core/monthCore.ts` 并以前缀对照 ≥4 月守住等价。冻结版本 engine `0.9.0` / schema `9` / event format `7` / content pack `shinobi-m7@1.0.0` / durable+portable history `6` / outer envelope `1` / IndexedDB `shinobi-chronicles-m7`；D32 容量 512/128 不变；D33 性能沿用，M7 门 = 同机同日对照 M6 基线月 tick p50 ≤ 1.5×，> 2.0× 失败。
- docs-sync 卡 `t_37e92360`（本 worktree 合并 `wt/t_9adaa072`）：`DECISIONS.md` 表末逐字追加 D36（M7 版本/容量/切片上限 + pact 命名）、D37（超自然范围/provenance/守恒/延期边界）与 D38（有界力量升级与稀有突破），决定行计数 35→38；`DECISIONS.md:45` 校验句更新为 38 行；`tools/check-docs.ts`（两处 `!== 35`、错误消息与通过输出）与 `tests/tools/docsInventory.test.ts`（fixture 长度与断言）同步改为 38；`OPEN_QUESTIONS.md` Supernatural 行按设计 §8 关闭并链接 `docs/M7_DESIGN.md`；`DATA_SCHEMA.md` 追加简短「M7 schema 9」段并链接 `docs/M7_DESIGN.md`/`docs/M7_TEST_PLAN.md`；`ROADMAP.md` M7 行标注进行中；`STATUS.md` 追加同日条目。
- 本条目只记录 M7 启动与设计冻结；M7 实现与验收证据尚不存在，不表示 M7 验收通过。

## M6 模块启动与设计记录（2026-12-17 HST；实现未开始，非验收）

- architect 设计卡 `t_435ec611` @ `521f64a`（基线 main `303db85`）新增 `docs/M6_DESIGN.md` 与 `docs/M6_TEST_PLAN.md`：M6 在 M5 世界上增加确定性文明层 `civics`（6 个制度蓝图、建村 ≤4 且总定居点 ≤10/每省 ≤2、初始 2 国、抽象月度战争且不调用 M4 战斗解析器、12 项知识及发明/失传/再发明）；明确不做：战术战斗、占领状态、外交/联盟、新资源/制造，并披露全历史导出 >8 MiB 缺口不在 M6 修复。冻结版本 engine `0.8.0` / schema `8` / event format `6` / content pack `shinobi-m6@1.0.0` / durable+portable history `5` / outer envelope `1` / IndexedDB `shinobi-chronicles-m6`；D32 容量 512/128 不变；D33 性能沿用，M6 门 = 同机同日 civics 活跃月 tick p50 ≤ 1.5 × M5 基线，> 2.0 × 失败。
- docs-sync 卡 `t_02a83e03`（本 worktree 合并 `wt/t_435ec611`）：`DECISIONS.md` 表末追加 D34（M6 版本/容量/定居点上限）与 D35（M6 战争范围与守恒），决定行计数 33→35；`DECISIONS.md:43` 校验句更新为 35 行；`tools/check-docs.ts` 与 `tests/tools/docsInventory.test.ts` 的 33 硬编码同步改为 35（TDD 先红后绿）；`DATA_SCHEMA.md` 追加简短「M6 schema 8」段并链接 `docs/M6_DESIGN.md`；`ROADMAP.md` M6 行标注进行中；`OPEN_QUESTIONS.md` Performance 行更新为 M6 性能门槛；`STATUS.md` 追加同日条目。
- 本条目只记录 M6 启动与设计冻结；M6 实现与验收证据尚不存在，不表示 M6 验收通过。

## M5-91R Claude PR #5 审查处置与证据（2026-12-16 HST；自动化/脚本证据，人工/总监验收待定）

- 总监指令（PR #5 comment `issuecomment-7794473608`）：D33 已确认（`DECISIONS.md` 未改，33 条决定）；F7 收紧（`tools/m4-browser-smoke.mts` `chooseByKeyboard` `selectOption` 回退仅限 `darwin`，非 macOS 保留严格键盘断言）；F2/F3 不记为总监接受的缺口（① headed `smoke:m5`、② reviewer 真实浏览器 UI QA（含经 UI 到达弟子继承第 1→2 代与 390×844 移动截图）、③ 新 SHA 上重跑 Claude 计划试玩审查；合并前 ①②③ PASS，PR #5 保持 OPEN/未合并；当前均待定）；完整历史导出约第 70–100 月后 >8 MiB 仍为已披露缺口等待总监决定。
- F1 `6b43a8a`（`wt/t_66d1f5d3`，设计 `ad95db2`）：全新 M5 世界创建时由非受控官职 NPC 发行 1 份 `reach_province` 创世合约；`smoke:m5` 步骤 8–9 正常 UI 无导入/无 staging/无发行方改写接受（`contract_f733e09f90f1`，月 0 rev 1；19/19 步、524/524 断言、0 pageErrors）；属性测试 `tests/integration/m5GenesisOffer.test.ts`（seed 20261216，25 runs；基线 RED `["!", null]`）；定向 Vitest 9 文件/162 测试；`npm run check` 102 文件 / 1183 测试通过。
- F4 `54a31d9`（`wt/t_c1dd7c72`）：390×844 截图取景修复（仅步骤 6/7/8/9/10/11/16；50 张 PNG 刷新），历史结果表/人物传记/战斗面板/合约选择器实际可见；`smoke:m5` 19/19 步、523/523 断言、0 pageErrors；headed `playtest.mts` 与 `campaign-browser-shots.mts` 通过；`docs/M5_PLAYTEST.md` §6 引用更新。
- F5 `2514f60`（`wt/t_571f19cf`）：重名角色表现层消歧（`凌风（30f576）`/`凌风（ca7c47）`，唯一名不变）；属性测试 `tests/app/m5CharacterNames.test.ts`（seed 20261216，200 runs）；UI 回归 `tests/app/m5HistoryUi.test.ts`；`npm test` 102 文件 / 1180 测试；`smoke:m5` 观察到 `凌风（70c345）`。
- F7 `6d3bb4a`（`wt/t_7d15a56c`）：`chooseByKeyboard` `selectOption` 回退仅限 `darwin`，直接键盘路径断言不变；`smoke:m4`（darwin）exit 0（六条 PASS 行）；`npm test` 101 文件 / 1176 测试；属性测试不适用（OS/原生 `<select>` 自动化工具怪癖）；PR 正文披露由 Manager 负责。
- F8 `0369a48`（`wt/t_19c07ec0`）：列表序号 gutter `padding-left` 2.25rem；原始标识符本地化（`lifespanScaleBp`→寿命倍率、`set_sandbox_settings`→沙盒设置命令、contract/cmd/world 原始 id 移除并保留 `data-*`、返回主菜单）；新世界迁移行渲染 世界创建（真实迁移保留 世界升级 + 来源世界已迁移）；`ageMonths < 12` 六动作禁用 + `m5.reason.infant`（Orchestrator 决定；属性测试 `tests/unit/m5InfantAvailability.property.test.ts`，seed 20261216，300 runs；引擎层无拒绝为有意）；重复下带判定为无头 Chromium 采集伪影（非 CSS 重叠）；评审者 `npm test` 102 文件 / 1182 测试、`smoke:m5` 523/523。
- 文档：`docs/M5_PLAYTEST.md` §6/§9/§12、`docs/M5_TEST_PLAN.md` 受影响结果行 + 新增 M5-91R 处置记录、`STATUS.md`、`CHANGELOG.md`；未改 `DECISIONS.md`/`DATA_SCHEMA.md`/`OPEN_QUESTIONS.md`/`ROADMAP.md`/`TESTING.md`；`docs:check` 37 Markdown / 33 decisions。**M5-T-18 人工/总监试玩验收仍为未验证，M5 尚未被接受。**

## M5-91F1-C 受控角色继承修复（2026-12-16 HST）

- 修复 `327b2dc` 上手动试玩 F1：纯 UI 自然世界受控角色死亡后无继承人进入观察者模式。根因经真实复现为 (b) 原默认弟子苏晴在缩寿下先死亡 + 引擎缺陷（战斗 `applyDeath` 静默清空 focus/controlled；月度 focus 事件先于控制事件；focus 未镜像同一继承人）+ 检查器/UI 仅显示子女。
- `src/simulation/politics/succession.ts` 新增 `rankPoliticsSuccessionHeirs` 有序候选导出（同一冻结比较器，`selectPoliticsSuccessionHeir` 取首位）；`src/simulation/core/m5Engine.ts` 月度/战斗死亡路径统一复用，同月写入 `politics.controlledCharacterId` 与 focus，`controlled_character_changed` 在 `character_died` 后、`legacy_focus_changed` 前恰好一次（`politics_monthly`，无新 schema/事件类型），无继承人时观察者模式 + `no_eligible_heir`；`src/simulation/characters/monthly.ts` 增加可选默认关闭的 focus 覆盖，M2/M3/M4 流不变。
- `character_inspector.succession.successors`（worker/protocol）与「继承与控制」面板 `m5-successor-ranking` 显示有序候选、层级 后代/血亲/社会子女/弟子、首选继承人与明确无继承人原因；新增 zh-CN 键；保留既有子女行/`noChildren`；未新增出生控件、未改寿命/死亡/教学/内容规则。
- 测试：新增 `tests/unit/m5Succession.test.ts`（fast-check 月度 32 runs seed 20261217 独立 oracle 覆盖 disciples-only/descendants/blood/social/mixed/no-heir/同月/已故排除计数均 >0；战斗 focus 24 runs seed 20261218；确定性；F1/无继承人聚焦回归，均 30 s 超时）；`politicsMonthly.test.ts` 有序候选；worker inspector/roster 切换；`m5Ui.test.ts` 标签/首选/无继承人渲染。先红后绿：基线 stash `src` 后 4 文件 7 failed/1 passed（仅既有确定性测试基线通过）；修复后精确合并 Vitest 12 文件 / 115 通过（202.44 s）；`npm run check` exit 0（docs:check 37 md/33 decisions、typecheck、lint、Vitest 101 文件 / 1176 测试 470.91 s、build 146 模块已知 chunk 警告、smoke:headless、smoke:m4 全部通过）。
- 证据：`npm run smoke:m5` exit 0（19/19 步、523/523 断言、0 失败、0 pageErrors、36 截图；步骤 18–19 纯 UI 选择马遥教学 → 死亡后弟子马遥继承、面板/事件/顺位刷新、继承人训练，无 staged import/`create_birth`；既有 staged 合约/子女继承人步骤保留）；`artifacts/m5-manual-playtest-2026-12-16/` headed 复测（第 5 月教马遥完成并显示 `继承顺位：1. 马遥（弟子，首选继承人）`，第 6 月受控死亡 → 马遥继承（rev 12，事件 #1070 → #1071），继承人训练成功，保存 rev 13，历史 1,078 条，20 张桌面/390×844 截图，`errors=[]`）；详见 `docs/M5_PLAYTEST.md` 第 11 节。
- 未修复缺口（out of scope）：F2 界面逐月推进成本（本次 1.6/2.9/4.3/5.9/7.5/9.1 s）；F3 纯 UI 契约不可创建/接受；缩寿 UI 复测仅第 2 代（1 次继承）；标准寿命三代 harness 引用既有 `campaign-m5-campaign-{1,2,3}.json` 证据（未在修复后重跑）；战斗路径受控死亡在冻结 M4 命令面不可触发；人工/总监验收仍待定。更新 `docs/M5_PLAYTEST.md`、`docs/M5_TEST_PLAN.md`（M5-AC-01/M5-AC-19 与补充记录）、`STATUS.md`、`CHANGELOG.md`、`tools/m5-browser-smoke.mts` 与 artifacts；未改 `DECISIONS.md`/`DATA_SCHEMA.md`/`ROADMAP.md`/`TESTING.md`。

## M5 验收证据更新（2026-12-16 HST，自动化；总监验收待定）

- 在整合基线 `e548068`（`wt/t_c7eecd41`：M5-22 `1a78696`、F1 `c36aa10`、F2 `f9e322e`、F3 `ad31473`、F4 `cd7cfd7`、D33 `4d67b71`、F5 `e548068` docsInventory 32→33 修复）上完整重跑并更新 `docs/M5_PLAYTEST.md` 与 `artifacts/m5-playtest-2026-12-16/`（新日期目录；既有 `artifacts/m5-playtest-2026-12-15/` 保留不改）。
- `npm run check` 通过（exit 0，7:02.3）：`docs:check`（37 Markdown / 33 决定）、typecheck、lint、Vitest 99 文件 / 1153 测试、build（146 模块；已知 `index-C_bLx5T4.js` 957.25 kB >500 kB 警告已记录）、`smoke:headless`、F1 修复后的 `smoke:m4` 全部通过。
- `npm run smoke:m5` 通过（17/17 步、506/506 断言、0 pageErrors；`world_be595bbdd948` 月 16 / revision 25；起始职业 学者 选择并持久化；步骤 17 同世界第二标签页只读锁 25→25、第一标签页推进 25→26；32 张桌面/390×844 截图）；`smoke:browser` M0–M3 回归通过。
- `npm run baseline:m5` exit 0（70.4 s）：72 在世 36 样本 tick p50 1026.74 ms / p95 1723.91 ms / p99 1726.76 ms；128 在世高负载 p50 1225.52 ms；生成 p50 56.27 ms；内存/存储/设备记录；`invariantFailures=0`。**D33** 以实测基线取代 200 ms 暂定月 tick 目标（记录值 p50 1007.22 / p95 1697.71 / p99 1700.27 ms；128 高负载 p50 1279.39 ms；生成 p50 58.27 ms），tick 优化推迟到下一里程碑并作为残留风险记录。
- `npm run report:m5:longrun` 全量 150 年 3 种子通过（exit 0，墙钟 10605.9 s / 2h 56m 46s；3 种子各 1800/1800 月；invariant/command 错误 0；completed 3/3；出生/死亡/寿命/家族/首领变更/tick/完整历史分布写入 `m5-longrun-150y.json` 与日志）。
- 三个固定种子 `m5-campaign-1/2/3` 三代标准寿命战役（起始职业 忍者/教师/匠人；`lifespanScaleBp=10000`）各完成 3 代与 3 次继承至第 4 位不同受控角色（第1席位持有者 → 凌风 → 何夕 → 严霜；月份/ revision 分别为 1388/1418、1622/1653、1656/1686），含训练/教学/导师/关系/避免/战斗伤势/合约完成+死亡失败结算/旅行/家族领导权（34/26/22 次）/保存重开导出导入往返/完整历史校验；`m5-short-1` 缩短场景（沙盒 `lifespanScaleBp=2500`，起始职业 学者）完成 455 月、3 次继承、16 次家族领导权变更，默认规则回归 19/19 通过；`campaign-browser-shots` 38 张额外截图 0 错误；逐代 JSON/Markdown、比较汇总与 70 张截图均已提交。
- `docs/M5_TEST_PLAN.md` 记录 2026-12-16 最终结果（`M5-AC-01..27`、`M5-T-01..23`、`M5-P-01..10` 逐行）并更新测试矩阵“记录状态”列（M5-T-01/15/16 通过；M5-T-17 按 D33 以实测基线记录）；`STATUS.md` 新增同日条目。本轮同时记录第二轮阻塞处置：F5 `e548068` 更新 `tests/tools/docsInventory.test.ts` fixture/断言 32→33；F1–F4 与 D33 修复路径记录于报告 §7.1。
- 范围：本卡仅新增证据目录与更新 `docs/M5_PLAYTEST.md`、`STATUS.md`、`CHANGELOG.md`、`docs/M5_TEST_PLAN.md`（记录结果）；未改动 `src/**`、`tests/**`、`tools/**`、`package.json`、`DECISIONS.md`、`ROADMAP.md`、`TESTING.md`、`docs/M4_TEST_PLAN.md` 或既有 artifacts。未验证项与 D33 性能债务见 `docs/M5_PLAYTEST.md` §7.2；人工/总监试玩验收尚未发生，本记录不声称总监接受 M5。

## M5 实现与验收证据（2026-12-15，自动化；总监验收待定）

- M5 里程碑实现已位于证据基线提交 `1a78696`：冻结 M5 共享契约（schema 7 / engine 0.7.0 / event format 5 / durable format 4 / 18 类命令 / 13 预算类 / 512 记录、128 在世）、生产内容包 `shinobi-m5@1.0.0`（72 名在世具名角色、4 家族、4 血脉、15 技术、4 初始职业，保留 6 定居点/8 省）、沙盒寿命缩放与审计设置（`lifespanScaleBp` 1000–10000）、家族领导权继任/空缺与受控继承、M5 行动（训练/旅行/避免冲突/教学）、M5 engine + 归档/迁移/存储 + worker + 正常入口 UI（玩家循环、家族领导权、沙盒设置、历史视图/传记、响应式布局）、性能基线/150 年长跑工具与 `smoke:m5` 浏览器 smoke。
- M5-90 验收证据新增 `docs/M5_PLAYTEST.md` 与 `artifacts/m5-playtest-2026-12-15/`：真实引擎三代战役 harness（`campaign-m5-campaign-1/2/3.json/.md`、`campaign-m5-short-1.json/.md`、`campaign-comparison-summary.json`）、真实 Chromium 浏览器 smoke 与额外跨种子截图（70 张桌面/390×844 PNG）、`smoke:m5`/`smoke:browser`/`baseline:m5`/`report:m5:longrun`/默认寿命回归日志与 JSON；`docs/M5_TEST_PLAN.md` 填入 23 条测试矩阵记录状态并追加 2026-12-15 验收执行记录（验收标准/测试/持久化逐行结果）；`STATUS.md` 追加同日证据条目。
- 自动化结果：`npm run smoke:m5` 通过（16/16 步、466/466 断言、0 页面错误，`world_be595bbdd948` 月 16 revision 25）；`smoke:browser` M0–M3 回归通过；`baseline:m5` exit 0（月 tick p50 ≈1.0 s、p95 ≈1.7 s）；标准寿命三个种子各完成 3 代（1388/1622/1656 月，各 3 次继承至第 4 位受控角色，契约完成+死亡失败结算、教学/关系/战斗/避免/旅行记录齐全，最终不变量与完整历史校验通过）；`m5-short-1` 以沙盒 `lifespanScaleBp=2500` 完成 3 代（455 月，3 次继承）并附默认规则回归 19/19。**未通过/缺口**：完整 `npm run check` 在本机失败于冻结的 `smoke:m4` macOS Chromium 键盘选择（其余 docs:check/typecheck/lint/Vitest 95 文件 1130 测试/build/chunk 警告记录/smoke:headless 均通过）；`npm run report:m5:longrun` 三个种子均完成 1800 月且 `commandErrors=0`，但最终完整历史校验抛出 `Maximum call stack size exceeded`（3/3 种子 `status=error`、exit 1），不计为通过；M5-AC-10 职业选择/获得未实现、M5-P-07 M5 多标签单写锁未接入、第 2/3 代战役状态未在浏览器重放。以上作为阻塞项记录在 `docs/M5_PLAYTEST.md` §§7–8 与验收交接，未声称 M5 通过或总监接受。
- 范围：本卡仅新增证据目录与 `docs/M5_PLAYTEST.md`，并修改 `STATUS.md`、`CHANGELOG.md`、`docs/M5_TEST_PLAN.md`；未改动 `src/**`、`tests/**`、`tools/**`、`package.json`、`DECISIONS.md`、`ROADMAP.md`、`TESTING.md`、`docs/M4_TEST_PLAN.md` 或既有工件（`smoke:m5` 重跑覆盖的既有截图已恢复提交版本）。

## M4 开发授权与集成试玩更新（2026-12-05–07）

- 新增有界单挑/小队战斗、条件命令、伤势、恢复、俘获和死亡的设计与验收提案。
- 冻结共享状态/事件字段、v3/v4 历史门控、省级委托权限、死亡级联、月度预算类与验收边界；M2/M3 schema 和内容包保持冻结，M4 使用独立扩展。
- 总监已授权 M4 开发；OpenCode2 于 2026-12-05 独立复核并通过共享契约。事件、schema-6 状态、预算、健康、战斗、engine、durable/portable persistence、worker 和应用 UI 已集成；全量自动检查及 headed Edge 新建 duel、自然2v2、导入3v3 smoke 通过。实际最大 producer 组合、自然新建3v3形成、平衡阈值和总监接受仍待完成；8 MiB 拒绝边界已测试，但最坏合法归档组合尚未测量。
- Documentation audit added `docs:check` for local links, unique Markdown content, the 31 decision rows, and README script names; CI runs it. Agent guidance and current status now have single concise entry points.
- M4 archive import now verifies one monthly advance and six distinct settlement events for each post-migration month, along with per-execution event and execution-ID limits. Full Vitest passed 72 files / 852 tests; production build, full lint, M0 headless smoke, and headed Edge plus headless M4 browser smoke passed. A 50-seed staged 3v3 producer sample measured 33 combat-month events and 23 following-month events at its maxima; this does not prove the 1,169 budget envelope or natural 3v3 formation.
- Provisional M4 combat damage base changed from 75 to 200 after paired 40,000-match comparisons. At 200, sampled 1v1 defeat stalemates fell to 1.1% and 3v3 defeat stalemates to 33.0%; base 250 added little and more often hit the 250 damage cap. The 72-file/854-test suite and headed Edge M4 smoke passed; human balance acceptance remains open. Raw comparisons are under `artifacts/m4-playtest-2026-12-07/matched-roster-damage-base-*.json`.
- A disjoint 10-seed holdout compared bases 75/175/190/195/200/210/250 at 40,000 matches each. Base 200 remained decisively better than 75, while 3v3 stalemates were materially higher than in the tuning sample; 210/250 improved those rates but saturated more attacks. The paired sampler now accepts `--seed-offset` for repeatable holdout runs. Full table and raw files are in `artifacts/m4-playtest-2026-12-07/matched-roster-damage-holdout-analysis.md` and its JSON inputs.

## M0 foundation (accepted 2026-11-28; unreleased)

- Added strict TypeScript/Vite project, Vitest suite and ESLint gate.
- Added seeded RNG streams, integer clock, stable IDs, canonical state hashing,
  typed commands/queries and atomic ticks.
- Added Web Worker service/client with progress and safe cancellation.
- Added IndexedDB saves with checkpoints, quarantine recovery and portable
  checksum-bound export/import.
- Added diagnostic browser UI, headless smoke, browser smoke and CI.
- Added `docs/M0.md` task ledger and `docs/DEPENDENCIES.md` baseline.

### M0 correction pass

- UI command IDs are deterministic per world, revision, requested months and
  month index, so the same seed and actions produce the same state hash in a
  fresh session with a different wall clock.
- Recovery reinstalls a validated checkpoint as the head in the same transaction
  as quarantine, so the recovered world stays listed and loadable.
- Saves accept an expected previous revision and reject a stale write with
  `SAVE_CONFLICT`, preventing silent cross-tab overwrites.
- Each committed month is autosaved before its progress is published; the
  diagnostic page requests `navigator.storage.persist()` and logs the outcome.
- The command log is bounded at 1000 entries while recent IDs remain idempotent.
- Imports also verify that `worldId` and `controllerId` derive from the engine
  version, content hash and seed.
- Browser smoke now serves the production `dist/` bundle through `vite preview`.
- A second same-origin tab opens a timeline read-only using exclusive Web Locks
  ownership; ownership is released on world switch and app disposal. The
  persistent-storage grant notice now says eviction remains possible.
- Documented deferred PERSISTENCE.md items (replayable command journal) and the
  keyboard/offline coverage gap.
- Director accepted M0 on 2026-11-28. The accepted foundation was merged into
  `main` at `cb68838`.

## v1.0 — design baseline

Consolidated 31 approved interview decisions, proposed technical contracts, M0–M9 roadmap, QA gates and agent prompts. No code implementation or measured test results.

## M1 character simulation — accepted 2026-11-29

- Added deterministic M1 roster/content, versioned character/goal/activity
  schemas, named RNG streams, goal/action evidence, aging, training and travel.
- Added saved-world roster/inspector UI and event-level M1 month history.
- Added frozen M0 validation, IndexedDB v1→v2 backup store, atomic M0→M1
  migration, source export, target-collision handling and compatibility UI.
- Added M1 simulation, migration, browser, performance and multi-seed QA
  harnesses. Codex and OpenCode2 QA passed; the director completed observer-mode
  play review and accepted M1 on 2026-11-29. The director accepted the documented
  mobile, non-Chromium, offline-after-caching and screen-reader gaps.

## M2 delivery and acceptance (2026-11-29 onward)

- Director authorized M2 with subsystem-first work and integration at the end.
- Director selected explicit deterministic birth commands, deferred
  fertility/pregnancy to M5, observer focus of any living NPC with succession
  and observer-mode fallback, and export refusal above 8 MiB without compression.
- Director approved the numeric rules/caps baseline and the fast-check 4.11.0
  MIT dev dependency. Installed fast-check for property tests.
- OpenCode2 read-only design reviews passed. Codex authors tests before each
  OpenCode2 production slice; M2 remains unaccepted.
- Orders 0–3 now include versioned rules content, M0/M1 migration and durable
  objective archive, parentage/genetics, relationship/memory state, and teaching.
- Teaching applies the approved XP and goal-cycle rules, relationship effects,
  mentor-link cap behavior and event-linked memory retention. Progress events
  retain a causal reference to the teaching start event after rolling-window
  eviction. The monthly reducer stages progress for all active characters
  before it emits completion and relationship effects.
- Codex reran `npm run check` (27 files / 218 tests, production build and
  headless smoke) and production Chromium `npm run smoke:browser`; all passed.
  At that checkpoint, the independent review and full M2 acceptance remained
  pending; later evidence is recorded below.
- Added full portable objective history, atomic import, UTF-8 size-boundary
  checks and conflict-safe idempotent restore. Import reconstructs a local
  bootstrap batch; later month commits append normally.
- Added reproducible 1,800-month save/resume determinism and 10-seed reports,
  plus production Chromium dual-context clock-independence coverage.
- Added an M2 1,800-month performance harness with monthly p50/p95, generation
  time, heap/RSS, event-stream size and exact portable-export size; linked
  objective projections are now checked against durable history on import/load.
- Persistence failures now publish a typed `PERSISTENCE_FAILED` result with the
  last durable revision, while `SaveStore.save` validates state projections
  against the complete durable event history before any write or identical-save
  return. Fast-check properties cover monthly and non-month failures plus
  dangling references on new and idempotent saves.
- A failure to refresh the saved-world list after a successful save is a
  warning; it no longer hides already committed progress or reports a false
  persistence failure. Its fast-check property caught the mismatch before the
  fix.
- Only a rejected `SaveStore.save` transaction now reports `PERSISTENCE_FAILED`.
- Portable imports acquire the target world's writer lock before installing the
  head and objective archive. A locked target is refused without writing, and
  the previously active world lock is restored when possible; a fast-check
  property covers generated import archives.
- Import refusal status now distinguishes the imported timeline from the
  restored active world, so it does not claim the current tab is read-only when
  its prior writer lock was reacquired. Fast-check properties cover both
  previous-world branches and both restore-failure states.
- Snapshot-query errors remain operation errors, and manual-save failures
  publish the structured result with a null command ID. Fast-check properties
  cover both paths.
- Failed durable-head verification now blocks the active world and reports
  `RECOVERY_FAILED`; it never replaces an unreadable, corrupt or incompatible
  save with a fresh in-memory world. A fast-check property covers all three
  load-failure outcomes.
- Checkpoint recovery now refuses a current M2 head when its required archive
  header is missing. A generated property covers missing-header, missing-batch
  and fully missing archive shapes and verifies the damaged head/checkpoints
  remain untouched with no quarantine record.
- Current full regression passes 33 test files / 274 tests. Production
  Chromium and headless smoke pass; the keyboard-focus smoke uses real Tab
  navigation with a seeded property check instead of programmatic focus. The
  independent source re-review passed. The production-browser Playtest is
  recorded in `docs/M2_PLAYTEST.md`, including final same-world and
  cross-world import-lock checks with direct screenshots. `npm run check`
  passed on the tested source, and `npm run smoke:browser` passed including
  dual-context determinism. The director accepted M2 on 2026-12-01; PR #1 was
  merged to `main` as `4641804`. The
  1,800-month performance report
  records a 13,173,755-byte portable envelope, refused under the approved
  8 MiB limit.

## M3 design decisions and integration history (updated 2026-12-04)

- Added shared pure rules for deterministic birth-affiliation selection and month-aligned ledger compaction, with generated parent selection/balance reconciliation properties and exact suffix-boundary regressions. Cross-slice birth rollback and persistence round trips remain integration work; this does not freeze the M3 contract.
- Schema 5 now checks parentage references, goal/activity cross-references and activity ownership, unique child records, biological acyclicity, history month bounds and the per-character memory cap, as well as cross-slice office holders and active memberships, settlement-office mappings, unique directed relationships and mentor links, unique membership and delegation keys, one active clan per character, living delegation parties, and settlement-scoped permissions. M3 portable validation also checks memory references against typed character participants while schema-4 M2 keeps string participants. Generated regressions cover parentage and history bounds, duplicate relation records, contract facts created after a month marker, invalid memory ownership, politics inconsistencies, birth-affiliation selection and ledger checkpoint compaction; five focused M3 shared-layer suites cover the schema, archive, map, rules and budget seams. Engine/store/app integration remains unverified.
- The schema-5 draft now checks stable account identity and uniqueness, active-contract escrow correspondence and funding amount, and settlement-account resource references for issuer, reward and delivery destination. Fast-check coverage includes missing and underfunded escrow, orphan escrow, forged account IDs and duplicate accounts. A pure participant resolver now indexes M3 state, pinned province IDs and validated historical contract/delegation creation events, including deleted escrow accounts by derived ID.
- The shared registry now includes the approved M3 P1-P8/S1-S6 map pack without changing the M1 pack. Unit coverage checks exact route IDs and durations, all-pairs connectivity, the seven-month shortest-path diameter and unchanged legacy shortest routes.
- The M3 versioned content pack now carries the approved map, settlement economy, population 1,000 at each settlement, two three-holder clans, six settlement-scoped offices and six complete holder templates. Profiles reuse M1 age/attribute/aptitude ranges, use train-only goals and localization keys, and start without family links. `createM3World` reads the approved versioned aggregate population of 1,000 at each settlement and builds holders, offices, clans, starting accounts and six month-0 initialization events; population is separate from named characters and does not drive production or consumption. The normal worker/app creation path remains M2-only.
- The shared command module now exports strict schema-5 payloads for M3 travel, contracts, resource transfers and delegation as a separate union; existing schema-4 dispatch remains unchanged. Tests cover all seven command kinds, transfer ID pairing, quantity bounds, duplicate delegation permissions, unknown fields, revision-independent fingerprints and the unchanged M2 fingerprint shape.
- Added M3 portable archive create, serialize and parse functions. They use outer format 1 and nested history format 2, validate the fact boundary, contiguous monthly history and budget, resolve typed participants against the supplied pinned registry, reconcile current-month counters, and keep the 8 MiB refusal. `SaveStore`, worker and app entry points remain M2-only.

- Director approved the abstract P1–P8/S1–S6 map baseline: preserve all six M2 edges, place S1–S6 at P1–P6, and add the six bidirectional links listed in `OPEN_QUESTIONS.md`; its shortest-path diameter is seven months and legacy shortest routes remain unchanged. The six initial office holders are assigned to two content-defined clans of three (S1–S3 and S4–S6). M2 imports remain clanless.
- Later births select the lowest-stable-ID living biological/social parent and copy that parent's active settlement-office memberships and active clan, if any. Membership alone grants no office permission; an appointed heir receives office membership atomically. M2 imports leave every character clanless because M2 has no clan relation; preserve source parentage. The selected ledger policy folds whole months into balance checkpoints, retains the current and preceding month, up to 936 entries at 468 per month, makes compacted transaction rows unavailable, and keeps the 8 MiB export refusal.
- M3 work is authorized; shared contracts freeze before parallel subsystem implementation and integration.
- Selected 256 total records/64 living, content-designated control for new worlds, observer-mode M2 imports, no controlled-character autonomy, contract-only travel, eight mutually reachable provinces and six initial settlements, deterministic NPC travel/delivery acceptance with goal-slot feasibility, no diplomacy, same-province co-location, partial shortages, immediate office/delegation cleanup before vacancy, origin-separated full-history migration identity, and Three.js rendering (Blender assets only if needed).
- Selected initial settlement production/consumption rates and stocks, settlement-owned accounts with permission-gated spending, issuer-named delivery destination accounts, public settlement-to-settlement transfers, state-only ledger entries with one aggregate monthly settlement event, M2 succession ranking for office vacancies with ascending office-ID sequential resolution, settlement-scoped `account.spend` and `contract.issue` permissions on designated authority offices, NPC no-account skipping and atomic public rejection, atomic single terminal settlement, and a `CONTROLLED_CHARACTER_DIED` pause under `important-events` while preserving M2's focused-character pause; `none` continues without either pause; if focus and control both die, the controlled-death reason and event ID take precedence. Recurring currency production and consumption are zero by selection and resource losses are deferred, so treasury plus escrow remains 144. NPC rewards go to the recipient's lowest-ID currently authorized settlement account. On 2026-12-02, the director selected a 1,000-event ordinary-month cap for the pinned six-settlement scenario, 64 event-producing command-month executions, 48 simultaneous active contracts, five events per non-advance command, five monthly events per active contract and at most 64 active delegations for the politics budget. Exact event bundles and exclusive budget classes are specified in docs/M3_DESIGN.md. The pure budget guard passes 54 generated/boundary tests; M3-CORE-17 derives at most 3,072 NPC candidate checks and 111 ordinary-month delivery receipts from the approved limits. Producer-to-archive integration remains pending, so 960 and these receipt bounds are not runtime claims. The six distinct living office holders, one per settlement, with the S1 holder controlled, one initialization event per starting character and state-only bootstrap are selected. M2 imports create six settlements with the standard economy. In the migration transaction, sort living imported characters by stable character ID and assign the first min(6, livingCount) one-to-one to authority offices sorted by office ID, set each assigned office's holderId to that character, and create active membership in the office's settlement authority in the same transaction. Unassigned offices retain holderId:null and no permissions. Death-created vacancies use M2 succession ranking; unmatched offices remain permissionless. The floor-aware migration marker/init rule is selected. On 2026-12-02 the director selected engine 0.5.0/schema 5, exactly six initial settlements per new world, approved outer portable format 1 with separate durable-header and nested portable-history format 2, and approved the M2 progress/arrival → settlement economy → contract expiry/response/objectives → mortality/failure → office/delegation cleanup/vacancy → M2 decision phase order; the universal settlement-count cap and exact versioned content records remain open; the M2-import six-settlement/economy bootstrap is selected; imported M2 characters remain clanless and retain their parentage because M2 has no clan relation. The initial roster is explicit versioned content with six required distinct living office holders and any additional characters individually defined. Remaining entity-schema decisions and counter integration/assertions remain pending; the pure generated catalog/schema and budget proofs passed the scoped regression, while producer-to-archive proof is post-freeze work. Delegation expiry is inclusive through its named month; balances/stocks/monthly rates cap at 1,000,000,000, contract quantities are 1..1,000,000,000, zero is valid and overflow rejects atomically. `WorldState` stores active contracts only; terminal settlement/delivery idempotency reads the complete validated archive from its pinned M3 fact-start sequence, with the durable head rechecked in the commit transaction. M3 behavior is not implemented by this decision record.
- Pre-freeze M3 contract corrections (2026-12-03 checkpoint): generated counterexamples protected the resource enum at command boundaries, living recipients in active contracts, exact M2 source versions in v3 migration facts, and pinned office/clan IDs during portable import. At that checkpoint, M3 runtime emitters and the normal app path were not yet wired.
- Shared M3 contract frozen for implementation on 2026-12-03 after the recorded director-approved decisions, independent static review and 129/129 scoped regression. Producer/archive/store/migration wiring and browser evidence were still pending at this checkpoint; later integration and acceptance evidence is recorded in docs/M3_TEST_PLAN.md.
- Started isolated economy (`task_bb119a42fdd9`), politics (`task_6c6045da3537`) and persistence (`task_650940c989ad`) implementation worktrees. Added a stable immutable M3 map projection and pinned Three.js 0.187.0 with matching TypeScript declarations for the upcoming renderer task.
- M3 contract travel goals are one-shot. At-target acceptance and route arrival complete the bound goal without `goal_cycle_completed` or a successor goal; `contract_completed` records terminal completion. Ordinary M2 goal cycles remain unchanged.

## M3 integrated implementation checkpoint (2026-12-04)

- Integrated the approved M3 engine phases, worker service, normal application entry, persistence, economy, politics, contract/UI and map paths. Full automation passed 56 files / 626 tests, including the durable-content-manifest property. `npm run lint`, build, headless smoke and the M2 normal-entry browser smoke passed.
- Automated Google Chrome 158.0.8127.107 Playwright run exercised a normal-entry M3 world, issuer self-acceptance denial, NPC delivery, contract travel and settlement, resource changes, currency conservation and save/reopen. Screenshots and exact replay steps are in `manual test/`; this is not director/human acceptance.
- At this checkpoint, before later director acceptance, the remaining gates were a ten-seed 1,800-month run, performance measurements, browser verification of unauthorized office debit, keyboard-only/mobile/other-browser coverage, and hardware WebGL2 testing. Vite reported the main JS chunk above its 500 kB advisory threshold.
