# 架构

分层、依赖方向和取舍见 [重做说明](docs/REBUILD.md)。这里只说明一次操作如何流动。

## 执行一个命令

1. 界面用 `check(world, content, command)` 判断能否执行。不能时，按钮下方写明原因。
2. 点击后，命令经 `src/worker/protocol.ts` 发给 worker。
3. `GameService.command` 重新检查，在世界副本上执行，再核对不变量。
4. 一次事务内写入世界、新事件和校验和。写入失败时，内存中的世界保持不变。
5. 新世界和新事件返回界面。

## 推进时间

1. 推进前保存一个自动恢复点。
2. 逐月运行 `runMonth`。阶段顺序：恢复与疾病 → 手头的事 → 经济 → 死亡与继承 → 政治与合约 → 交锋 → 旁人的决定 → 资格与制度 → 超自然 → 家庭 → 情报 → 模组规则与剧本。
3. 每月检查是否需要停下、是否被中止。
4. 停下后一次写入。中途中止时，保留已完成的月份。

## 主要文件

| 文件 | 内容 |
|---|---|
| `src/engine/types.ts` | 世界状态的全部类型 |
| `src/engine/content.ts` | 基础内容与数值 |
| `src/engine/commands.ts` | 玩家命令的检查与执行 |
| `content/` | 人生事件与句子等内容，都是 JSON，写法见 [写内容](docs/CONTENT.md) |
| `src/content/` | 由 `npm run content` 从 `content/` 生成的模块，不要手改 |
| `tools/content.ts` | 内容的检查与生成；同目录的 `content-prompt`、`content-add`、`content-try`、`content-view` 负责写作说明、收稿、试跑、审稿 |
| `src/engine/life.ts` | 人生事件的类型与时机，规则在 `systems/life.ts`；模组添加的在 `content.life`，查找时两处都看 |
| `src/mods/life.ts`、`src/mods/condition.ts` | 人生事件与条件的格式，内置内容、模组和编辑器共用 |
| `src/ui/image-spec.ts`、`src/ui/images.ts`、`tools/images.ts` | 图像的种类与尺寸、画像分配、收图和检查 |
| `src/ui/audio-spec.ts`、`src/ui/sound.ts`、`src/ui/music.ts`、`tools/audio.ts` | 声音文件的规格与情境，提示声与音乐的播放，收稿和检查 |
| `src/ui/lore.ts` | 风物志的解锁条件与计算，只由世界推出，不存档 |
| `src/ui/lines.ts` | 按处境挑选人物的话与此地情景，当场选出，不存档 |
| `src/ui/phrases.ts` | 句子的用处与槽位登记 |
| `src/engine/story.ts`、`src/engine/systems/story.ts` | 连环故事的步骤类型与推进，检查在 `src/mods/story.ts` |
| `src/engine/errand.ts`、`src/engine/systems/errands.ts` | 差事的类型，发布、把握与判定；格式与检查在 `src/mods/errand.ts` |
| `src/engine/systems/gives.ts` | 由内容添加的制度与学问有什么作用，旁人何时用得着；自带的作用在 `civics.ts` |
| `src/engine/additions.ts` | 由内容添加的招式、异兽、秘境、制度、学问、地方、家族、契约与觉醒之路，由 `registry.ts` 并进通用的列表，再用 `viewOf` 收窄到这个世界有的；格式与检查在 `src/mods/additions.ts` |
| `src/mods/things.ts` | 风物志与短句可以指名哪些东西，模组的短编号怎样换成世界里的 |
| `src/engine/systems/jobs.ts` | 合约怎样履行 |
| `src/ui/biography.ts`、`src/ui/poster.ts` | 人物小传的文字与图片 |
| `src/ui/guide.ts` | 头几步与各页初次来到时的说明；进度存在本机偏好里 |
| `src/engine/systems/` | 各系统的每月规则 |
| `src/engine/invariants.ts` | 世界必须始终满足的条件 |
| `src/store/service.ts` | 存档、分支、模组的全部操作 |
| `src/ui/store.ts` | 界面状态与对 worker 的调用 |
