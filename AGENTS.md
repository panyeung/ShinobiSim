# Agent guidance

- Work only in this repository and the assigned paths.
- Preserve user changes and unrelated files.
- Run the scoped checks named in the task and report what remains unverified.

## 先读

1. [交接说明](docs/HANDOFF.md)：现在的状态、旧实现与重写版的关系、接着做什么。
2. [重做说明](docs/REBUILD.md) 与 [架构](ARCHITECTURE.md)：分层和主要文件。
3. 写内容时读 [写内容](docs/CONTENT.md)，不必读代码。

旧的里程碑文档（`docs/M0` 至 `docs/M10`、`TESTING.md` 后半、`STATUS.md` 后半、`DATA_SCHEMA.md`）描述的是旧实现，只作设计参考。与代码冲突时以代码和 `docs/REBUILD.md` 为准。

## 命令

| 命令 | 何时用 |
|---|---|
| `npm ci` | 第一次，需要 Node 22.12 以上 |
| `npm run dev` | 本地运行 |
| `npm run check` | 每次提交前：文档、内容、图像、类型、lint、测试、构建 |
| `npm run smoke:browser` | 改了界面、存档或 worker 之后。用 `CHROMIUM_PATH` 指定浏览器，`SMOKE_PORT` 换端口 |
| `npm run content` | 改了 `content/` 之后，检查并重新生成 `src/content/` |
| `npm run content:status` | 看哪里还缺内容 |
| `npm run sim:report -- 3 1200` | 改了规则或数值之后，看长期平衡 |

## 不能破坏的规则

- 依赖方向只能是 `engine`、`mods`、`store`、`worker`、`ui` 依次向后依赖。界面不直接改世界，只发命令。
- `src/engine/` 与 `src/mods/` 不用时钟、`Math.random`、DOM、网络。随机只用 `sim.chance`、`sim.int`、`sim.pick`，新系统用自己的流名，不借用别的流。
- 世界的钱币总数不变，只能转移。改状态的新规则要在 `src/engine/invariants.ts` 写下不变量。
- 给世界加字段时，同时改 `types.ts`、`worldgen.ts`、`store/schema.ts`、`store/upgrade.ts`，并升 `ENGINE_VERSION`。旧存档必须能打开。
- `src/content/*.ts` 是生成的，不要手改。
- `content/*.lock.json` 里的编号已写进玩家的存档，不能改名或删除。文字和数值可以改。
- 新的事件类型和拒绝原因都要有中文说明，测试会检查。
- 新的决定写进 `DECISIONS.md` 的表里，并把 `tools/check-docs.ts` 里的条数加一。

## 文字与界面

- 简体中文，全角标点。不写「他」「她」，用名字或「对方」。不夹英文，不用箭头、圆点、破折号。
- 正文是具体的事和物，不说教，不用现成作品里的名字。
- 外观沿用 `src/ui/style.css` 的蓝染与刺子绣。山吹色只标出玩家自己。390 像素宽不能横向溢出，所有操作都能用键盘完成。
- 图像由项目所有者用别的模型提供。代理只做接口、提示词和收图，不画图。

## 提交

- 一件事一个提交。推送和开 PR 之前先跑 `npm run check`。
- 合并 PR、发布内容（`npm run content:lock`）由项目所有者决定。
