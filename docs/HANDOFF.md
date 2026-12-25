# 交接说明

写给接手的代理（Hermes）和人。写于 2026-12-25。规则在 [AGENTS.md](../AGENTS.md)，这里说明来龙去脉和接着做什么。

## 先处理：现在有两条线

仓库里有两个互不相容的实现，继续开发之前要先选定一条。

| | 旧实现 | 重写版 |
|---|---|---|
| 位置 | `main`，代码在 `src/simulation/` 等处 | `claude/rebuild-game` 与 `claude/charming-meitner-8ra0nb`，代码在 `src/engine/` 等处 |
| 进度 | M0 至 M8；M9 正在 `wt/m9-integration` 上开发 | M0 至 M10 都已实现，另加人生事件、合约、内容工具等 |
| 打开着的 PR | [PR 13](https://github.com/panyeung/ShinobiSim/pull/13)，M8 的性能维护 | [PR 11](https://github.com/panyeung/ShinobiSim/pull/11) 重写，[PR 12](https://github.com/panyeung/ShinobiSim/pull/12) 后续开发 |
| 存档 | 各里程碑各有格式 | 单一格式，打不开旧存档 |

**建议选重写版**，并停下旧线上的 M9 与 M8 维护卡：重写版已经包含模组、规则和编辑器，再在旧引擎上做一遍 M9 会白费；PR 13 改的文件在重写版里都不存在。这件事要由项目所有者拍板，代理不要自行关闭 PR 或删除分支。

### 选定重写版之后的步骤

1. 暂停旧线的看板卡与定时任务，不再向 `main` 合并旧代码。否则 PR 11 会产生冲突。
2. 合并 PR 11 到 `main`。
3. 把 PR 12 的基础分支改为 `main`，等 CI 通过后合并。
4. 关闭 PR 13。`wt/` 开头的分支留作参考，确认不需要后再删。
5. 从新的 `main` 开始工作。

### 旧流程里哪些不能用了

重写版删去了旧线的合并闸门。看板的技能或提示词里若还写着下面这些，要改掉：

| 旧流程 | 现在 |
|---|---|
| `npm run gate:merge`、`npm run evidence:manifest`、里程碑清单 | 没有了。以 CI 通过为准，CI 运行 `npm run check` 与 `npm run smoke:browser` |
| `nightly.yml`、`golden:run`、`mutation:report` | 没有了。平衡用 `npm run sim:report` 看 |
| `smoke:m4` 至 `smoke:m8`、`CHROME_PATH` | 只有 `smoke:browser`，变量名是 `CHROMIUM_PATH` |
| 完整检查约四十五分钟 | 约两分钟，每次提交都可以跑 |
| `main-revert.yml` | 仍在：`main` 的 CI 失败时会开回退 PR。它需要的密钥没有在重写后验证过 |

## 重写版怎样搭起来

世界是一个可以存成 JSON 的对象，每回合一个月。同一个种子加同样的操作，总得到同样的世界。

1. `src/engine/`：规则。入口是 `createWorld`、`advanceMonth`、`check`、`execute`。
2. `src/mods/`：模组的格式、检查与合并。
3. `src/store/`：浏览器里的存档、分支、导入导出、旧存档升级。
4. `src/worker/`：在后台线程运行以上三层。
5. `src/ui/`：Preact 界面，持有世界的副本。

主要文件见 [架构](../ARCHITECTURE.md)，与原设计不同之处和原因见 [重做说明](REBUILD.md)。

## 内容框架

思路是程序和内容分开：代码定下格式和检查，内容是 `content/` 下的 JSON，由便宜的模型批量写。各类用同一套命令。

| 种类 | 目录 | 说明 |
|---|---|---|
| 人生事件 | `content/life/` | [人生事件](LIFE_EVENTS.md) |
| 连环故事 | `content/stories/` | [连环故事](STORIES.md) |
| 句子 | `content/phrases/` | [写内容](CONTENT.md) |
| 人物说的话、此时此地 | `content/talk/`、`content/scenes/` | [短句](LINES.md) |
| 风物志 | `content/lore/` | [风物志](LORE.md) |
| 剧本包 | `content/packs/` | [剧本包](PACKS.md) |
| 声音 | `content/sounds/` | [声音](SOUNDS.md) |
| 图像 | `content/images/` | [图像](IMAGES.md) |
| 木偶像零件 | `content/portraits/` | [木偶像](PORTRAITS.md)，没有图时的替代 |

一批内容的做法，以人生事件为例：

1. `npm run -s content:prompt -- life 5 冬天` 输出写作说明，把它整段交给写作的子代理或任何模型。
2. 把回答存成文件，`npm run content:add -- life 回答.json` 收进来。
3. `npm run content` 检查。有错时 `npm run -s content:prompt -- fix` 给出改稿说明。
4. `npm run content:try` 试跑，`npm run -s content:prompt -- review` 请一个更好的模型审稿。
5. 人读一遍 `npm run content:view` 生成的页面，再提交。

有模型接口时，`npm run content:auto` 可以自动做完前三步，设置见 [写内容](CONTENT.md)。交给子代理时不必让它读代码，说明本身就够用：试过让小模型只凭说明写四类内容，格式几乎全对，毛病多在情理上，例如前后矛盾，所以审稿不能省。

### 增加一种新的内容

照着风物志做，它最简单：

1. 类型与计算放 `src/ui/lore.ts` 或 `src/engine/`。
2. 检查放 `tools/lore.ts`，一次列出全部问题，写明文件与位置。
3. 在 `tools/content.ts` 的 `SOURCES` 里登记一行。
4. 在 `content-prompt.ts`、`content-add.ts`、`content-status.ts`、`content-auto.ts` 里各加一支。
5. 写测试和一页说明。

## 接着做什么

按次序，前面的更要紧。

1. **请真人玩**。平衡和指引只靠模拟和自动测试看过，从来没有真人试玩。
2. **补内容**。运行 `npm run content:status`，它列出缺口和对应的命令。最缺的是风物志、招式和不足三种说法的句子。
3. **补图像**。`npm run -s content:prompt -- images` 输出给图像模型的说明，画好后 `npm run images -- add 文件夹`。
4. **找错**。人物像、图像、声音、风物志、剧本包、内容工具只由写的人自己检查过，一次独立审查开了头，没有做完。
5. **听声音**。十二种提示声没有人听过，默认关闭。
6. **在 Firefox、Safari、真手机和屏幕阅读器上走一遍**。只在 Chromium 上测过。

## 已知的问题

- 已发布的回响若删去 `alone` 文字，旧编年史里那一句会变成空白；检查没有拦住。
- 记住的选择满八十个以后，不再遇到新的人生事件。
- 护送与寻人的合约常常没有人接就过期。
- 模组不能添加连环故事、合约种类和风物志。
- 审稿说明与审稿页还不包括连环故事。
- 主程序压缩后约 180 kB，构建时会提示超过 500 kB（未压缩）。暂不影响使用。
