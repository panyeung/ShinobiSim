# M9 设计：玩家循环恢复、声明式规则与模组

状态：设计已定，实现未开始（2026-12-25）。

- 授权：用户于 2026-12-25 要求检查并扩展全部设计，允许重新设计和优化，并把取舍交给设计者决定，条件是写明理由。本文每个决定都附理由和落选方案。
- 验收计划：[M9_TEST_PLAN.md](M9_TEST_PLAN.md)。审计来源：[DESIGN_AUDIT.md](DESIGN_AUDIT.md)。
- 本文中的「探针」指 2026-12-25 在基线 `f254e5b` 上做的一次性实测（方法与结果见附录 A），不是测试套件的一部分。

## 0. 决议一览

| # | 决议 | 理由 | 落选方案 |
|---|---|---|---|
| 1 | M9 分两部分：**A 玩家循环恢复与缺陷修复**，**B 声明式规则与模组**。只升级一次版本。 | ROADMAP 的 M9 门要求「自定义剧本可玩」。M8 里玩家不能训练、旅行、签约、教学、战斗，剧本无从玩起。 | 单独做一个 M8.5：要多写一套存档库、迁移、金丝雀和 golden，代价接近一个完整里程碑。直接改 M8：同一引擎版本会重放出不同哈希，违反 D42。 |
| 2 | 恢复 M5/M6 的 21 条公共命令，规则、拒绝码和事件不变。 | 规则早已实现并验收，只是被 D40 关在门外。 | 重新设计新命令：要重新验收，且与旧档案事件不一致。 |
| 3 | 探索结果新增 `recover`：遗迹原持有的文物可以取出。 | 目前 4 件初始文物只能随坍塌销毁，`depleted` 不可达，灵性觉醒路径对所有角色都不可达（审计 F-02）。 | 把文物改放到角色手里：破坏「遗迹是文物来源」的设定。 |
| 4 | 觉醒记录仍为每世界终身 6 条，新增**每条路径最多 2 条**。 | NPC 在第 80 个月前占满 6 条，全部来自另两条路径。按路径分额后机会仍对所有角色平等。 | 给受控角色保留名额：违反 D25 平等规则。提高总数：削弱 D38 的力量上限。 |
| 5 | 选择起点角色只允许在 `main` 分支。由服务层强制。 | 界面已这样限制，引擎没有（审计 F-03）。引擎状态不含 `branchId`，只有服务层知道当前分支。 | 把 `branchId` 写进世界状态：分支之间状态哈希不再可比。 |
| 6 | 模组采用**固定槽位覆盖**：可以改值、改文字、加规则、加剧本，不能增删基础内容的 ID 和数量。 | 探针证明现有引擎接受这种改法。开放 ID 和数量要重写 M3–M8 的验证器与预算。 | 任意新增内容：没有可信的事件与存档上界。只允许换文字：达不到「总转换」。 |
| 7 | 不执行任何脚本。规则是封闭的 JSON，只有列出的触发、条件和效果。 | MODDING 与 D28 的既定方向；可静态求出上界。 | 沙箱化 JavaScript 或 WASM：无法保证确定性与耗时。 |
| 8 | 世界永久绑定创建时的模组集合（按哈希）。已有世界不能加、删、换模组。 | 重放必须得到相同哈希。 | 存档内升级模组：需要每个模组自带迁移。 |
| 9 | 两个模组改同一字段时，必须声明先后，否则拒绝加载。 | 结果不依赖安装顺序，冲突可见。 | 后加载者静默覆盖：玩家看不出哪个生效。 |
| 10 | 模组包是单个 UTF-8 JSON 文件，≤1 MiB，不含图片、音频和压缩。 | 没有解压炸弹、路径穿越和图片解码风险。 | zip 包：安全面大，而当前界面不需要素材。 |

## 1. 范围

### 1.1 包含

1. 21 条旧命令的执行、查询和界面。
2. 遗迹 `recover`、按路径的觉醒名额、分支选择窗口强制、快照时间修正、M8 的 5 项 LOW 界面缺陷。
3. 模组包格式、校验、依赖排序、冲突检测、按哈希绑定。
4. 声明式规则引擎、特征、计数器、玩家与 NPC 的规则选择。
5. 剧本：起点、目标、完成事件。
6. 模组管理器、六个编辑器、隔离试运行、导出。
7. 总转换：替换全部展示文字和可覆盖数值。

### 1.2 不包含

- 模组新增省份、定居点、家族、制度、技法、文物、生物等基础实体。
- 模组改写月度阶段、战斗公式、继承顺序、货币总量或存档格式。
- 网络下载、模组市场、自动更新、签名体系。
- NPC 主动探索遗迹。遗迹探索仍只由命令触发。
- 心理、信念、职业、疾病等系统，见 [M10_DESIGN.md](M10_DESIGN.md)。

### 1.3 门与证据

ROADMAP 原文：「Validated package loading; compatibility and security tests; custom scenario playable」。

| 门 | 通过条件 |
|---|---|
| Validated package loading | 合法包加载后哈希稳定；测试计划列出的每种非法包都以指定拒绝码拒绝，且不写任何存储 |
| Compatibility and security tests | M0–M8 链迁移通过；缺模组、哈希不符、恶意输入和超限用例全部通过 |
| Custom scenario playable | 用编辑器从空白做出一个剧本，导出、在新分区导入、创建世界，只用公开界面完成至少一个目标 |

## 2. 冻结版本与迁移

| 项 | 值 |
|---|---|
| Engine | `0.11.0` |
| World schema | `11` |
| Event format | `9` |
| Content pack | `shinobi-m9@1.0.0` |
| Durable / portable history | `8` |
| Portable outer envelope | `3` |
| IndexedDB | `shinobi-chronicles-m9`，version `1` |
| Object stores | `m9Worlds`、`m9Checkpoints`、`m9Quarantine`、`m9Snapshots`、`m9Branches`、`m9ModPackages`、`m9ModSets`、`m9ModDrafts` |
| Mod package format | `1` |

迁移步骤，全部在内存完成，最后一次事务写入：

1. 读入来源，按来源版本选择冻结读取器。M0–M7 先走既有链到 M8。
2. 用冻结的 M8 验证器校验来源。失败则返回 `corrupt`，不写入。
3. 派生新 `worldId` 与 `controllerId`，公式同 M8，只换版本与内容哈希。
4. 追加一条 v9 `world_upgraded`，预算类 `migration`。
5. 加入空的 `mods` 切片（§6.1）。其余切片逐字节保留。
6. 觉醒记录不删改。若某路径已有超过 2 条，保留现状，只是该路径不再新增。
7. 用 M9 验证器校验，写入 `main` 分支。来源记录保留不动。

迁移事件上限 57（M8 的 56 加 1）。迁移后的世界内容清单只含基础包，永远没有模组。

M8 便携文件仍由冻结 M8 读取器读取后迁移。M0–M8 读取器必须拒绝 M9 文件。

## 3. A 部分：命令面

### 3.1 完整命令表

M9 共 32 条公共命令：M8 的 10 条、恢复的 21 条、新增的 1 条。

| 组 | 命令 | 规则来源 | 每条最多事件 | 预算来源 |
|---|---|---|---:|---|
| 时间 | `advance` | M8 | 按月上限 | `advance` |
| 起点 | `select_start_character` | M8 §5.2，加 §3.4 | 1 | `ordinary_command` |
| 个人 | `start_training`、`start_free_travel`、`avoid_conflict` | M5 `m5Actions.ts` | 1 | `player_action_command` |
| 个人 | `start_teaching`、`set_focus`、`create_birth` | M2/M5 | 5 | `ordinary_command` |
| 合约 | `create_contract`、`accept_contract`、`cancel_contract`、`start_travel` | M3/M5 | 5 | `ordinary_command` |
| 权限 | `set_delegation`、`revoke_delegation`、`transfer_resources` | M3/M5 | 5 | `ordinary_command` |
| 战斗 | `start_combat` | [COMBAT_DESIGN.md](../COMBAT_DESIGN.md)，加 §3.3 | M8 上限 + 20 | `combat_command` |
| 俘获 | `attempt_escape`、`release_captive` | M4 | 1 | `captivity_command` |
| 沙盒 | `set_sandbox_settings` | M5 | 1 | `sandbox_command` |
| 文明 | `found_village`、`start_research`、`declare_war`、`propose_peace` | [M6_DESIGN.md](M6_DESIGN.md) | 1 | `ordinary_command` |
| 文明 | `found_institution` | M6 | 3 | `ordinary_command` |
| 超自然 | `explore_ruin`、`confront_creature`、`offer_pact`、`break_pact`、`transfer_artifact`、`enter_realm`、`leave_realm` | [M7_DESIGN.md](M7_DESIGN.md) §3，加 §4 | 3/1/1/2/1/1/1 | `ordinary_command` |
| 规则 | `resolve_rule_choice` | §7.6 | 1 | `ordinary_command` |

`start_travel` 只用于履行已接受的运送合约；`start_free_travel` 用于自由旅行。界面分别叫「出发履约」和「前往」。

### 3.2 执行步骤

每条非 `advance` 命令严格按此顺序执行。任何一步失败都返回拒绝，不改状态、随机流、档案、revision 和预算。

1. 用严格 schema 解析。失败：`INVALID_COMMAND`。
2. 查 `commandLog`。同 ID 同指纹返回 `duplicate`；同 ID 不同指纹返回 `COMMAND_ID_REUSED`。
3. `expectedRevision` 不等于当前值：`STALE_REVISION`。`select_start_character` 沿用 M8，不带此字段。
4. `actorId` 不是当前在世受控角色，或 payload 的 `actingCharacterId` 与它不同：`UNAUTHORIZED_ACTOR`。`select_start_character` 除外。
5. 按 `state.content.hash` 取得注册表。取不到：`INVARIANT_VIOLATION`。打开世界时服务层已保证它存在（§8.4）。
6. 检查档案预算上下文。过期或不完整：`BUDGET_HISTORY_INCOMPLETE`。
7. 灵界检查：受控角色在灵界时，只允许 `leave_realm`、`set_focus`、`set_sandbox_settings`、`resolve_rule_choice`。其他参与者在灵界时一律不可被指名。违反：`CHARACTER_UNAVAILABLE`。
8. 调用该命令的纯规则函数，得到状态补丁和事件草稿。规则拒绝则原样返回其拒绝码。
9. `start_combat` 再执行 §3.3 的清理。
10. 检查命令事件上限和当月预算。超限：`MONTH_EVENT_BUDGET_EXCEEDED` 或 `PUBLIC_COMMAND_BUDGET_EXCEEDED`。
11. 分配事件序号，应用补丁，`revision + 1`，写入 `commandLog`。
12. 用完整 M9 验证器校验新状态。失败：`INVARIANT_VIOLATION`，丢弃草稿。
13. 服务层单事务保存成功后才替换内存状态并返回 `applied`。

实现方式：把 `m6Engine.ts` 中 21 条命令的规则体**复制提升**到新文件 `src/simulation/core/commandCore.ts`，做成对各代状态通用的 `plan*` 纯函数。`m6Engine.ts` 不改，用对照测试证明两者结果相同。

- 理由：M7 对 `monthCore.ts` 用过同样做法并已验收。直接调用 `executeM6Command` 不可行，它会用 M6 验证器拒绝高版本状态。
- 落选：改 `m6Engine.ts` 让它调用新文件。会触碰冻结代码和 M6 golden。

### 3.3 战斗死亡的超自然清理

M7 验证器要求文物持有人、契约人、活跃觉醒者和狩猎目标在每次提交时都在世（`m7State.ts` 的 I-06、I-08、I-09、I-16）。月度清理来不及处理命令内的死亡，因此 `start_combat` 在 M4 死亡级联之后、提交之前，对本场死者按角色 ID 升序执行：

1. 清除以该死者为 `hunt` 目标的生物目标。生物当月不重选，下个 M7-2 重选。无事件。
2. 结束该死者的活跃契约，发 `pact_ended`，理由 `partner_died`。
3. 把该死者的活跃觉醒记录置为已结束，发 `breakthrough_ended`，理由 `deceased`。
4. 对该死者持有的文物调用现有 `resolveArtifactDeathCleanup`：继承人在世、不在灵界且未满 3 件时转给继承人（`inherited`），否则文物永久遗失（`lost`）。每件发一条 `artifact_moved`。

第 2–4 步的事件在 M7 schema 中只允许月度预算类，因此 v9 变体把 `combat_aftermath` 加入它们的合法预算类，payload 不变。

上界：文物 ≤8、契约 ≤6、觉醒 ≤6，合计 20。使用新预算类 `combat_aftermath`，仅 `combat_command` 来源可用。每月最多一场遭遇，因此每月上限也是 20。

### 3.4 起点角色选择的唯一规则

同时满足以下条件才允许：

1. 当前分支是 `main`；
2. `origin` 是 `new` 或 `historical:<N>`；
3. `monthIndex` 等于起始月；
4. 状态与档案中没有 `historical_start_selected`；
5. 目标角色在世。

前四条不满足返回 `HISTORICAL_SELECTION_CLOSED`，第五条返回 `CHARACTER_UNAVAILABLE`。第 1 条由 `m9EngineService` 在调用引擎前检查，其余由引擎检查。

导入文件会归一为 `main`。因此从分支导出、尚在起始月且未选择过的世界，导入后可以选择一次。这是允许的：导入产生的是独立的新主线。

`previousCharacterId` 必须等于命令执行前的 `politics.controlledCharacterId`，由引擎填写。这取代 M8 I-19 中「等于内容绑定的初始角色」的写法。

### 3.5 界面补齐

恢复的命令放进现有时间线页面，新增以下区块。每个按钮在不可用时显示第一条未满足的原因。

| 区块 | 内容与操作顺序 |
|---|---|
| 个人 | 生命、能量、伤势、位置、当前活动；选技能 → 开始训练；选目的省 → 预览路线和月数 → 前往 |
| 人际 | 同省角色列表；选学生与技能 → 预览 12 个月与 XP 条件 → 开始教学 |
| 合约 | 可接、进行中、已结束三组；接受 → 出发履约 → 查看交付；有权限时可创建和取消 |
| 战斗 | 选模式 → 目标 → 己方 ≤3 人 → 对方 ≤3 人 → 有序命令 ≤8 条 → 预览参与资格 → 确认；结果按回合展示 |
| 俘获 | 被俘时显示逃脱成功率和本月是否已尝试；看守时显示释放 |
| 权限 | 只在持有办公室或委托时出现：转移资源、委托、撤销 |
| 文明 | 只列出当前角色有资格的建村、建制度、研究、宣战、议和；其余折叠并说明缺什么 |
| 规则选择 | 有待决选择时置顶显示（§7.6） |

战斗提交前必须二次确认，文案写明「本场可能造成伤势、被俘或死亡」。`sparring` 除外。

## 4. A 部分：遗迹、觉醒与其他修复

### 4.1 探索结算

抽取和阈值沿用 M7 §3.2：先抽一次 `rollBP`，再求 `L` 和 `O`。只改 `rollBP < L` 的结果，按下表自上而下取第一个符合的行：

| 封印 | 待掉落遗物可生成 | 遗迹持有文物 | 结果 |
|---|---|---|---|
| 任意 | 是 | 任意 | `loot`，同 M7 |
| 未破 | 否 | 任意 | `open`，同 M7 的破封结算 |
| 已破 | 否 | 是 | `recover`（新增） |
| 已破 | 否 | 否 | `lore`，同 M7 |

「可生成」指 `remainingRelicBlueprintId` 非空，且该蓝图还没有实例。

`recover` 的结算：

1. 若探索者已持有 3 件完好文物，拒绝 `ARTIFACT_HOLDER_CAP`。草稿整体丢弃，不计探索次数，随机流不推进。
2. 发 `ruin_explored`，`outcome: 'recover'`。
3. 发 `artifact_moved`，`fromRef = {kind:'ruin', id}`，`toRef = {kind:'character', id}`，`reason: 'recovered'`，预算类 `public_command`。
4. 文物 provenance 追加一条 `recovered`；遗迹 `heldArtifactId = null`。
5. `explorationCount + 1`，然后判断 `depleted`。

理由：

- 先破封再取物，符合「守护」的含义，玩家也不会一次拿光。
- M7 的破封带 `[L, O)` 固定宽 1,000 BP，6 次探索至少破封一次的概率只有约 47%（`1 − 0.9^6`）。所以没有可掉落遗物时，大成功也用来破封。
- 每处遗迹最多探索 6 次。前两处取尽需要三次有效结果，后两处需要两次。6 次内不成功是合法结果，不补偿。

`L ≤ rollBP < O` 与 `rollBP ≥ O` 不变。单次探索仍最多 3 条事件。`depleted` 条件不变，现在可达。

`ruin_collapsed.destroyedArtifactIds` 固定为空数组，被毁文物由 `artifact_destroyed` 单独记录。这是现有代码行为，取代 M7 设计中未定的「二选一」。

### 4.2 觉醒名额

M7-5 对每个候选角色和路径，在原有检查之外增加：该 `pathId` 的终身记录数（含已结束）小于 2。世界总数 ≤6、每月 ≤1、每人 ≤1、不遗传，全部不变。

检查放在抽取随机数**之前**。已满的路径不消耗随机数。

### 4.3 其他修复

| 项 | 规则 |
|---|---|
| 快照与存档时间 | 主线程在每个会写存储的请求中附 `nowMs`。必须是 1..8,640,000,000,000,000 的整数，否则拒绝 `INVALID_REQUEST`。worker 不读时钟。时间不进入世界状态和哈希 |
| 未知时间 | 来源记录时间为 0 时显示「时间未知」，不显示 1969 或 1970 |
| 主线分支行 | 没有分叉月时整段省略「分叉于第 … 月」 |
| Legends 用语 | 「完整目标归档」改为「完整历史档案」；「头序列」改为「最新事件编号」 |
| 分支名错误提示 | 分支输入使用分支文案，不再复用快照文案 |
| 起始月为负 | 显示「开局前 N 个月」；事件数旁注明「只统计可用档案」 |
| 重复事件行 | 按事件序号去重；序号不同而文字相同的事件保留，并补上参与者姓名 |

## 5. B 部分：模组包

### 5.1 文件

扩展名 `.shinobimod.json`。顶层严格对象：

```json
{
  "format": "shinobi-mod",
  "formatVersion": 1,
  "manifest": {
    "id": "mod-quiet-valley",
    "version": "1.0.0",
    "title": "静谷",
    "summary": "食物更少的开局",
    "author": "示例作者",
    "license": "CC-BY-4.0",
    "kind": "addon",
    "engineRange": { "min": "0.11.0", "maxExclusive": "0.12.0" },
    "dependencies": [],
    "conflicts": [],
    "loadAfter": [],
    "permissions": []
  },
  "definitions": [],
  "contentHash": "sha256:<64 位小写十六进制>"
}
```

| 字段 | 规则 |
|---|---|
| `id` | `^mod-[a-z0-9]+(-[a-z0-9]+)*$`，5..48 字符。符合注册表现有包 ID 规则 |
| `version` | `x.y.z`，每段 0..999，无前导零和后缀 |
| `title` / `author` | 1..80 字符 |
| `summary` | 0..500 字符 |
| `license` | 1..40 字符，只展示，不解释 |
| `kind` | `addon`、`scenario`、`total_conversion` |
| `dependencies` | ≤8 项 `{id, min, maxExclusive}`，版本区间非空 |
| `conflicts` / `loadAfter` | 各 ≤16 个模组 ID，不得含自己 |
| `permissions` | §7.7 列表的子集，有序且不重复 |
| `definitions` | 1..512 条 `{id, kind, version, data}`，按 `id` 升序；`id` 为 `<模组 id>:<名>`，名符合 `[a-z0-9-]{1,48}` |
| `contentHash` | 对去掉 `contentHash` 后的整个文档做规范 JSON 再 SHA-256 |

定义类型只有五种：`m9_override`、`m9_text`、`m9_trait`、`m9_rule`、`m9_scenario`。

### 5.2 上限

| 项 | 上限 |
|---|---:|
| 单个文件 | 1,048,576 字节 |
| JSON 嵌套深度 | 16 |
| 单个字符串 | 2,000 字符 |
| 同时启用的模组 | 16 |
| 启用集合的定义总数 | 2,048 |
| 启用集合的规则 / 特征 / 计数器 | 32 / 32 / 32 |
| 每个模组的剧本 | 4 |
| 本地安装的包 | 64 |
| 已保存的模组组合 | 8 |
| 编辑草稿 | 16 |

### 5.3 导入一个包

任何一步失败都停止，不写存储，并显示拒绝码、定义 ID 和字段路径。

1. 读取前检查文件大小。超限：`MOD_TOO_LARGE`。
2. 严格 UTF-8 解码。失败：`MOD_INVALID_ENCODING`。
3. 扫描嵌套深度，再解析 JSON。失败：`MOD_INVALID_JSON`。
4. 拒绝重复键，以及 `__proto__`、`constructor`、`prototype` 键：`MOD_FORBIDDEN_KEY`。
5. 严格 schema 解析，未知字段一律拒绝：`MOD_INVALID_SCHEMA`。
6. 所有文字必须已是 NFC；不自动改写，因为改写会使哈希不符。编辑器导出时负责规范化。不是 NFC，或含 U+0000–U+001F（换行除外）、U+007F–U+009F 或双向控制符 U+202A–U+202E、U+2066–U+2069：`MOD_INVALID_TEXT`。
7. 重算 `contentHash`。不符：`MOD_HASH_MISMATCH`。
8. 检查引擎范围。不含当前版本：`MOD_ENGINE_INCOMPATIBLE`。
9. 检查定义 ID、类型、数量和包内引用：`MOD_INVALID_REFERENCE`。
10. 逐条检查覆盖目标和范围（§6.2）：`MOD_OVERRIDE_FORBIDDEN` 或 `MOD_VALUE_OUT_OF_RANGE`。
11. 逐条检查规则和权限（§7）：`MOD_RULE_INVALID` 或 `MOD_PERMISSION_MISSING`。
12. 用键 `<id>@<version>#<contentHash>` 写入 `m9ModPackages`。键已存在：返回「已安装」，不重写。

同 `id` 同版本但哈希不同的包可以并存，界面用哈希前 8 位区分并警告「作者用同一版本号发布了不同内容」。

### 5.4 组成并校验模组集合

1. 每个 `id` 只能选一个包：否则 `MOD_DUPLICATE_ID`。
2. 数量不超限：否则 `MOD_SET_LIMIT`。
3. 依赖都在集合内且版本符合：否则 `MOD_DEPENDENCY_MISSING`。不自动安装或启用。
4. 没有互斥：否则 `MOD_CONFLICT`。单方声明即生效。
5. `total_conversion` 最多一个：否则 `MOD_CONFLICT`。
6. 建图：依赖指向被依赖者；`loadAfter` 只在目标也启用时加边；总转换排在所有非其依赖的模组之前。
7. 拓扑排序。同时可选时取 ID 码元序最小者。有环：`MOD_DEPENDENCY_CYCLE`，并列出环。
8. 按顺序收集覆盖。两个模组改同一 `(targetId, path)` 时，只有图中存在从后者到前者的路径，后者才生效；否则 `MOD_OVERRIDE_CONFLICT`，列出双方。
9. 用覆盖后的值重建内容，跑全部既有内容校验。失败：`MOD_CONTENT_INVALID`，附引擎原文。
10. **试建**：在内存用固定种子 `m9-mod-check` 创建世界并推进 1 个月，跑完整验证器。失败：`MOD_SET_UNPLAYABLE`，附阶段和原文。

第 10 步必须做，因为逐字段合法不等于能玩：探针把所有路线设为 24 个月，每个值都合法，但创世合约找不到接收者，世界无法创建。

模组集合的身份是排序后的包清单加哈希，经 `ContentRegistry` 产生内容哈希。勾选顺序不影响结果。

### 5.5 覆盖层如何进入注册表

`createM9ContentRegistry(packages)` 的步骤：

1. 取 M8 基础包，加 `shinobi-m9@1.0.0`。
2. 清单（manifest）记录未改动的基础包哈希，加每个模组包的哈希。
3. 对外的 `definitions()` 返回**生效定义**：基础定义按加载顺序应用覆盖后的深冻结副本，ID、类型和版本不变。
4. 模组自己的定义以原 ID 追加。
5. 内容哈希由完整清单得出，因此同样的基础内容加不同模组会得到不同世界 ID。

不修改基础包本身的理由：`shinobi-m6@1.0.0` 永远对应同一哈希，缺模组时能准确指出是哪个包。

存储、迁移和 worker 服务目前默认用基础注册表。M9 服务必须显式传入该世界的注册表，禁止使用默认参数；由 lint 规则保证。

## 6. 状态与可覆盖内容

### 6.1 `mods` 切片

schema 11 在 schema 10 上新增一个必有的严格字段：

| 字段 | 形状 | 上限 |
|---|---|---:|
| `traits[]` | `{characterId, traitId, sinceMonthIndex}`，按 `(characterId, traitId)` 排序 | 每人 4，总计 512 |
| `counters[]` | `{counterId, value}`，值 −1,000,000..1,000,000，按 ID 排序，含集合中所有计数器 | 32 |
| `ruleStates[]` | `{ruleId, subjectKey, lastFiredMonthIndex, firedCount}`；`subjectKey` 是角色 ID 或 `world` | 4,096 |
| `pendingChoices[]` | `{choiceId, ruleId, characterId, offeredMonthIndex, expiresMonthIndex}` | 4 |
| `scenario` | `null` 或 `{scenarioId, objectives[{objectiveId, completedMonthIndex \| null}]}` | 1 / 8 |

`ruleStates` 的 4,096 = 32 条规则 × 128 名在世角色。角色死亡时，在同一次提交内删除其 `ruleStates`、特征和待决选择。

没有模组的世界，数组全为空、`scenario` 为 `null`，月度规则阶段直接返回，不抽随机数，不发事件。

### 6.2 可覆盖字段

不在表中的字段一律拒绝。「实测」列：✓ 表示探针对该字段或同组字段改值后，能创建世界并推进 2 个月。它只证明引擎接受该值，不证明数值已影响结算；测试计划要求每个字段另有一条效果测试。没有通过效果测试的字段，发布前从本表删除。

| 目标类型 | 字段 | 允许值 | 实测 |
|---|---|---|---|
| `core:m2-rules` | `teachingDurationMonths` | 1..60 | ✓ |
| | `teacherMinXp` | 0..10,000 | — |
| | `teachingXpMultiplierBP` | 1,000..30,000 | — |
| | 4 个关系变化值 | −1,000..1,000 | ✓（信任） |
| | `mortalityBands[i].hazardBP` | 0..2,000；年龄分界不可改 | ✓ |
| 训练目标 | `targetXP` | 10..10,000 | ✓ |
| 路线 | `durationMonths` | 1..12 | ✓（1、2）；24 被试建拒绝 |
| 角色模板（72 个） | `aptitudeRangeBP` | 5,000..15,000，下限 ≤ 上限 | ✓ |
| | `attributeRanges.*` | 0..10,000，下限 ≤ 上限 | ✓ |
| | `birthMonthOffset` | −1,199..0；6 名办公室持有者和 2 名新家族首领须 ≤ −216 | ✓ |
| | `initialSkillXP.*` | 0..10,000，只能改已有键 | ✓ |
| | `initialLocationIds` | 8 省中 1..8 个；6 名办公室持有者不可改 | ✓ |
| 定居点 | 食物、材料的月产量和消耗 | 0..100 | ✓ |
| | 食物、材料的初始存量 | 0..500 | ✓ |
| 技法（16 个） | `energyCost` | 0..200 | ✓ |
| | `hitModifierBP` | −1,000..1,000 | ✓ |
| | `allowedDistances`、`injuryArea`、`skillId` | 现有枚举；技能限已注册的 3 种 | ✓ |
| 制度 | `buildCost`、`upkeep` | 0..50、0..20 | ✓ |
| 知识 | `researchPoints`、`materialsPerMonth` | 1..1,000、1..50；初始已知项保持 `null` | ✓ |
| | `effect.amount` | 1..20 | ✓ |
| `shinobi-m6:rules` | `emergenceBP`、`founding.npcFoundingBP`、`secession.probabilityBP`、`war.declaration.npcBP` | 0..5,000 | ✓（前三项） |
| | `founding.costFood`、`migrants` | 0..100、50..200 | ✓ |
| | `villageRates` 食物、材料 | 0..100 | ✓ |
| | `blueprintLifecycle.*` | 1..60 | ✓ |
| | `legitimacy` 各月变化 | −1,000..1,000 | ✓ |
| 遗迹 | `wardBP` | 500..9,000 | ✓ |
| 文物 | `capability`、`bandBP` | 现有枚举；300 或 600 | ✓ |
| 生物 | `mightBP` | 0..10,000 | ✓ |
| 契约规则 | `titheAmount`、`termMonths` | 1..4、1..现有上限 | ✓ |
| 觉醒路径 | `prerequisite` 的参数 | 同一 `kind` 内现有枚举 | ✓ |

明确不可覆盖：

| 字段 | 原因 |
|---|---|
| 初始货币 | 探针被拒：创世合约托管失败。货币总量恒为 144 |
| 初始人口 | 探针被拒：引擎要求 1,000。人口守恒依赖 6,000 |
| 竞技场命中修正 | 探针被拒：引擎要求 0 |
| 生育年龄下限 | 不向模组开放 |
| M7 引擎常量（觉醒、灵界、侵蚀、力量上限等） | 不在内容中，且受 D38 约束 |
| 任何 ID、数量、归属、前置图、角色槽 | 决议 6 |

`m9_override` 的数据：`{targetId, path, value}`。`path` 是字符串数组，数组下标写十进制字符串。只替换叶值；`initialLocationIds` 与 `allowedDistances` 整体替换。

### 6.3 文字

`m9_text` 的数据：`{key, zh, en}`。`zh` 必填，`en` 可为 `null`。`key` 是基础文字键，或 `<模组 id>:text-*`。

- 基础文字键的允许集合由 `M9_TEXT_KEYS` 导出：省份 8、定居点 6、家族 4、血脉 4、职业 4、技法 16、角色 72、制度 6、知识 12、遗迹 4、文物 8、生物 4、契约 4、灵界 4、觉醒路径 3、国家 2，共 161 个名称键。描述键可选。
- 界面操作、错误和拒绝文案不可替换，防止模组伪装系统提示。
- 渲染只用 `textContent`。不解析 HTML、Markdown 或链接。
- 模组文字旁不加来源标记，但模组管理器列出全部被替换的键。

### 6.4 总转换

`kind: 'total_conversion'` 必须为全部 161 个名称键提供文字，否则 `MOD_CONVERSION_INCOMPLETE`，并列出缺项。它可以使用全部五种定义。

总转换的边界：换掉世界的名字、数值、规则事件和剧本；不换系统类型、实体数量和引擎规则。

## 7. 规则语言

### 7.1 规则定义

```json
{
  "trigger": { "kind": "event", "eventType": "breakthrough_achieved" },
  "subject": "event_character",
  "when": { "all": [
    { "has_bloodline": { "bloodlineId": "shinobi-m5:bloodline-1" } },
    { "not": { "has_trait": { "traitId": "mod-example:trait-awake" } } }
  ] },
  "chanceBP": 10000,
  "cooldownMonths": 12,
  "maxFirings": 1,
  "titleKey": "mod-example:text-title",
  "bodyKey": "mod-example:text-body",
  "effects": null,
  "choices": [
    { "optionId": "awaken", "labelKey": "mod-example:text-awaken", "aiWeight": 100,
      "effects": [
        { "adjust_energy": { "amount": -300 } },
        { "add_trait": { "traitId": "mod-example:trait-awake" } }
      ] },
    { "optionId": "defer", "labelKey": "mod-example:text-defer", "aiWeight": 10, "effects": [] }
  ]
}
```

`effects` 与 `choices` 恰有一个非 `null`。`choices` 为 2..4 项，至少一项 `effects` 为空，它是默认项；有多个空项时取第一个。

| 字段 | 范围 |
|---|---|
| `chanceBP` | 1..10,000 |
| `cooldownMonths` | 0..1,200 |
| `maxFirings` | 1..1,000（每个对象分别计） |
| 效果数 | 每组 ≤6 |
| 条件 | 深度 ≤4，节点 ≤32 |

### 7.2 触发与对象

| 触发 | 含义 |
|---|---|
| `{kind:'monthly', every:1..120, offset:0..every-1}` | `monthIndex % every === offset` |
| `{kind:'event', eventType}` | 本月事件中出现该类型 |

允许监听的事件：`character_born`、`character_died`、`education_completed`、`contract_completed`、`breakthrough_achieved`、`knowledge_invented`、`knowledge_lost`、`nation_formed`、`nation_dissolved`、`war_declared`、`war_ended`、`ruin_opened`、`ruin_collapsed`。名称已与现有事件 schema 核对。

| 对象 | 含义 |
|---|---|
| `controlled` | 当前在世受控角色；没有则不触发 |
| `each_living` | 每名在世角色，只能配 `monthly` |
| `event_character` | 事件 `participants` 中第一个仍在世的角色，只能配 `event` |
| `world` | 没有角色；只能用世界条件与世界效果 |

同一规则、同一对象每月最多触发一次。

### 7.3 条件

组合：`all`、`any`（各 1..8 项）、`not`。所有比较只用整数和 `op`：`lt`、`lte`、`eq`、`gte`、`gt`。

| 条件 | 参数 | 需要角色 |
|---|---|---|
| `age_months` | `op, value` | 是 |
| `attribute` | `attribute, op, value`，用含伤势的有效值 | 是 |
| `skill_xp` | `skillId, op, value` | 是 |
| `vitality` / `energy` | `op, value` | 是 |
| `in_province` | `provinceId` | 是 |
| `in_clan` | `clanId` | 是 |
| `holds_office` | 无 | 是 |
| `has_bloodline` | `bloodlineId` | 是 |
| `has_trait` | `traitId` | 是 |
| `holds_artifact` | `capability` | 是 |
| `is_awakened` | 无 | 是 |
| `is_controlled` | 无 | 是 |
| `counter` | `counterId, op, value` | 否 |
| `month_index` | `op, value` | 否 |
| `knowledge_known` | `knowledgeId` | 否 |
| `province_stock` | `provinceId, resource, op, value`；该省所有定居点合计 | 否 |

`world` 对象使用需要角色的条件，加载时拒绝 `MOD_RULE_INVALID`。

### 7.4 效果

| 效果 | 参数 | 结算 |
|---|---|---|
| `adjust_vitality` | −200..200 | 结果限制在 1..1,000。不能致死或致失能 |
| `adjust_energy` | −1,000..1,000 | 负值需余额足够，否则该组效果不可执行；正值封顶 1,000 |
| `grant_skill_xp` | `skillId`，1..100 | 直接增加；不触发教学或训练事件 |
| `adjust_stock` | `resource` 为食物或材料，−20..20；每组最多一个 | 目标是对象所在省 ID 最小的定居点；`world` 须写 `settlementId`。负值需余额足够。记账理由为 `production` 或 `consumption` |
| `add_trait` / `remove_trait` | `traitId` | 已有或没有时视为无操作。每人已满 4 个时该组不可执行 |
| `add_counter` | `counterId`，−1,000..1,000 | 结果限制在字段范围内 |
| `request_pause` | 无 | 仅对象是受控角色时有效；当月提交后暂停，原因 `MOD_RULE_PAUSE` |

一组效果先在草稿上全部试算，全部可执行才应用；否则整组不执行。

不提供的效果：致死、复活、改年龄、改亲属、改受控角色、造货币、改事件历史、生成文物、指挥他人。理由：这些会绕过现有守恒、继承或平等规则。

特征只是标记，没有隐含数值。`m9_trait` 的数据为 `{nameKey, descriptionKey}`。需要数值影响时，由规则写明。

### 7.5 月度阶段

在 M7-5 之后、收尾之前增加两个阶段。

**M9-1 规则**

「前史」指 `monthIndex` 不大于 `origin` 给出的起始月。前史中规则照常运行，但受控角色按 NPC 方式选择，且不推进剧本目标。

1. 清理：删除已故角色的规则状态、特征和待决选择。
2. 过期：`expiresMonthIndex` 等于本月的待决选择，执行默认项（无效果），发 `rule_choice_expired`。
3. 固定本月事件快照。M9-1 自己产生的事件不能触发规则，因此没有连锁。
4. 按模组加载顺序，再按规则 ID 升序遍历规则。
5. 确定对象，角色按 ID 升序。
6. 依次检查：冷却、触发次数、条件。
7. 通过后，若 `chanceBP < 10000`，从流 `m9_rule` 抽一次 `nextInt(10000)`；小于 `chanceBP` 才触发。条件未过不抽取。
8. 已触发 64 次则停止，本月余下规则跳过，并在月度诊断记 `RULE_FIRING_CAP`。不影响提交。
9. 直接效果：试算、应用、发一条 `rule_fired`，payload 含规则、对象、选项和每个效果的前后值。整组不可执行时不发事件，也不计冷却。
10. 有选项、对象是受控角色且本月不属于前史：若待决选择少于 4 个，新增一个，3 个月后过期，发 `rule_choice_offered`；已有 4 个则跳过。
11. 有选项且对象是 NPC，或本月属于前史：在可执行的选项中取 `aiWeight` 最大者，相同取靠前者，立即执行，发 `rule_fired`。
12. 更新规则状态。

单月最多 32 × 128 × 32 = 131,072 次条件求值，因此不需要运行时计时或中断。

**M9-2 剧本**

前史中跳过。之后，对未完成的目标按定义顺序求值。满足则记录月份并发 `scenario_objective_completed`。完成后不可撤销。全部完成时，若本月不是死亡暂停，则暂停，原因 `SCENARIO_COMPLETED`；世界可继续推进。

暂停优先级：受控角色死亡 > 焦点角色死亡 > 剧本完成 > 规则暂停。`interruptionPolicy: 'none'` 时都不暂停。

### 7.6 玩家选择

`resolve_rule_choice` 的 payload：`{choiceId, optionId}`。

1. 选择不存在或不属于当前受控角色：`RULE_CHOICE_NOT_FOUND`。
2. 选项不存在：`RULE_OPTION_NOT_FOUND`。
3. 效果组不可执行：`RULE_OPTION_UNAVAILABLE`。
4. 应用效果，发一条 `rule_fired`（预算来源 `ordinary_command`），删除待决选择，更新冷却和次数。

`choiceId = deriveStableId('choice', '<ruleId>|<characterId>|<monthIndex>')`。受控角色死亡或更换时，旧角色的待决选择直接删除，不执行效果，也不发事件；`character_died` 或 `historical_start_selected` 已足以解释。

界面只显示效果的真实数值和不可选原因，不显示 `aiWeight`。

### 7.7 权限

包必须声明所用的每一项，管理器在启用前用中文列出：

| 权限 | 对应 |
|---|---|
| `change-health` | 生命、能量 |
| `change-skill` | 技能经验 |
| `change-stock` | 食物、材料 |
| `change-trait` | 特征 |
| `change-counter` | 计数器 |
| `request-pause` | 暂停推进 |

声明多余权限不拒绝，显示「声明但未使用」。用到却没声明：`MOD_PERMISSION_MISSING`。

计数器不单独定义；集合中规则引用到的 `<模组 id>:counter-*` 即自动存在，初值 0。模组只能写自己命名空间的计数器和特征，可以读依赖模组的。

## 8. 剧本与模组管理

### 8.1 剧本定义

`m9_scenario` 的数据：

| 字段 | 规则 |
|---|---|
| `titleKey`、`introKey` | 模组文字键 |
| `seed` | 1..128 字符；`null` 表示由玩家输入 |
| `historicalStartMonths` | 0、60、120、180、240 |
| `startTemplateId` | 72 个模板之一，或 `null` 表示默认受控角色 |
| `objectives` | 1..8 个 `{objectiveId, labelKey, when}`；条件语言同 §7.3，对象是当前受控角色 |

目标对象随继承转移：由新受控角色继续完成。观察模式下，需要角色的条件为假。

### 8.2 从剧本创建世界

1. 选剧本，界面显示介绍、所需模组、权限、起点和目标。
2. 需要时输入种子。
3. 按 §5.4 校验集合。同一集合在本次打开页面期间已通过则使用缓存结果。
4. 创建世界，写入剧本状态（目标全部未完成），运行前史，写进度；可取消，取消不写存储。
   新建世界（`new` 与 `historical:<N>`）的 ID 派生输入在 M8 公式后追加剧本 ID，无剧本时追加 `none`。这样同一种子的两个剧本不会得到同一世界 ID。
5. `startTemplateId` 非空时，在内存中自动执行一次 `select_start_character`。该角色在起始月已死亡：`SCENARIO_CHARACTER_UNAVAILABLE`，不写存储，并提示换种子或缩短前史。
6. 完整校验，一次事务保存世界、分支和模组引用。
7. 打开世界，显示介绍与目标。

### 8.3 模组管理器

入口在时间线页面，叫「模组」。

| 操作 | 步骤 |
|---|---|
| 导入 | 选文件 → 显示校验进度 → 成功后显示标题、作者、许可、权限和内容数量；失败显示拒绝码、位置和改法 |
| 启用 | 勾选 → 显示缺依赖与冲突 → 点「检查组合」→ 显示最终加载顺序和全部数值改动（原值、新值、来源模组）→ 命名保存 |
| 创建世界 | 选「无模组」或一个组合 → 继续普通创建或剧本创建 |
| 停用 | 从组合移除；被依赖时说明是谁依赖它 |
| 删除 | 列出使用它的世界和分支。有任何使用者则拒绝 `MOD_IN_USE`；没有则二次确认后删除 |

默认永远是「无模组」。导入不等于启用。

### 8.4 打开带模组的世界

1. 读取世界头中的清单。
2. 对每个模组按完整键查 `m9ModPackages`。
3. 缺少任何一个：状态 `missing_mods`。列出 ID、版本、哈希；提供「导入缺少的模组」和「导出原始存档」；不能查看或推进。
4. 都在：重算每个包的哈希。不符：移入隔离，状态 `corrupt`。
5. 重建注册表，内容哈希必须等于世界记录的哈希，否则 `corrupt`。
6. 用该注册表校验状态与历史，然后打开。

不提供「忽略并打开」。理由：缺少内容时状态中的特征、规则和数值无法解释，推进会产生不可重放的历史。

### 8.5 分享

外层信封 3 在 2 的基础上增加必填字段 `mods[]`：`{id, version, hash, package}`。`package` 是完整包或 `null`。

- 默认内嵌全部包。用户可取消内嵌，文件会显示「接收者需自行安装」。
- 信封大小上限沿用 M8：文件 16 MiB，解压后 64 MiB。
- 导入时，内嵌包逐个走 §5.3 的完整校验，再校验世界。包、世界和分支在同一事务写入。
- 不内嵌且本地没有：`IMPORT_MISSING_MODS`，不写入。
- 导出前提示：分享文件包含所用模组的完整内容，请确认许可允许再分发。

## 9. 编辑器

六个编辑器共用一个三栏布局：左为条目列表，中为表单，右为校验结果。手机上改为三个页签。

| 编辑器 | 编辑内容 |
|---|---|
| 角色 | 72 个模板的姓名、年龄、资质、属性范围、初始经验、地点 |
| 血脉与特征 | 血脉名称与描述；自建特征 |
| 技法 | 16 个技法的名称和可覆盖字段 |
| 规则事件 | 触发、对象、条件树、效果或选项 |
| 制度与知识 | 成本、维护、研究点、效果值、名称 |
| 世界与剧本 | 省份和定居点名称、经济、路线、M6 规则值、剧本与目标 |

使用步骤：

1. 新建草稿：填 ID、标题、作者、许可、类型。或从已安装的包复制；复制时必须换新 ID。
2. 编辑。每个字段显示基础值、当前值、允许范围和「恢复基础值」。
3. 停止输入 500 毫秒后自动存草稿，并显示「已保存到本机」或失败原因。
4. 校验栏实时跑 §5.3 第 5–11 步。点错误跳到对应字段。
5. 条件与规则用下拉和数字框搭建，不提供自由文本表达式。旁边用中文句子复述整条规则。
6. 点「试运行」：在独立 worker 的内存中，用草稿加其依赖创建世界，推进 12、60 或 120 个月，显示规则触发次数、目标完成月、死亡数、国家数和资源曲线。
7. 试运行不写任何世界存储；关闭页面或点取消即丢弃。
8. 点「导出」：排序定义、自动填写权限、计算哈希、跑完整校验和试建，成功后下载。有错误时不能导出。
9. 撤销与重做各保留 50 步，只在当前页面有效。

草稿不能直接用于正式世界，必须先导出再导入。理由：正式世界只引用带哈希的不可变包。

全部控件可用键盘操作；条件树用嵌套列表，每个节点有上移、下移和删除按钮，不依赖拖拽。

## 10. 事件与预算

新增事件类型 4 个：`rule_fired`、`rule_choice_offered`、`rule_choice_expired`、`scenario_objective_completed`。另有 `world_upgraded` 的 v9 变体。`artifact_moved.reason` 和 provenance 的 `kind` 增加 `recovered`；`ruin_explored.outcome` 增加 `recover`。

新增预算类 2 个：

| 类 | 月上限 | 组成 |
|---|---:|---|
| `rule_monthly` | 80 | 触发 64 + 提供选择 4 + 过期 4 + 目标 8 |
| `combat_aftermath` | 20 | §3.3 |

| 预算 | M8 | M9 | 算式 |
|---|---:|---:|---|
| 类数 | 24 | 26 | +2 |
| 类上限之和 | 2,087 | 2,187 | +100 |
| 月硬上限 | 2,119 | 2,219 | +100，保留 32 余量 |
| 有遭遇月 | 2,082 | 2,182 | +100 |
| 无遭遇月 | 2,065 | 2,145 | +80 |
| 初始化事件 | 531 | 532 | +1 标记 |
| 月 0 包络 | 851 | 852 | 532 + 320 |
| 迁移事件 | 56 | 57 | +1 |
| 单月账本 | 548 | 612 | 规则改存量最多 64 条 |
| 月 0 账本 | 256 | 256 | 月 0 不跑规则 |
| 保留账本尾部 | 1,096 | 1,224 | 612 × 2 |

每组效果最多一个 `adjust_stock`，因此月度触发最多 64 条账本。玩家用 `resolve_rule_choice` 触发的账本计入现有命令账本额度。

单条事件仍 ≤4,096 字节。规则与文字只存 ID，不把正文写入事件。

## 11. 不变量

验证器逐条检查，每条都要有反例测试。

| # | 不变量 | 反例 |
|---|---|---|
| I-23 | `schemaVersion=11`、`engineVersion='0.11.0'`、世界与控制者 ID 按 §2 派生 | 改任一版本串 |
| I-24 | v9 标记恰好一条；其后的事件都是格式 9 | 两条标记 |
| I-25 | 清单中每个 `mod-*` 包都在注册表中且哈希一致；加载顺序可由包内容重算 | 换一个同版本不同哈希的包 |
| I-26 | 特征引用在世角色和已定义特征；每人 ≤4 | 已故角色仍有特征（提交时） |
| I-27 | 计数器集合恰为规则引用到的集合，值在范围内 | 多出未引用计数器 |
| I-28 | 规则状态引用已定义规则；次数 ≤ `maxFirings` | 次数超限 |
| I-29 | 待决选择属于当前受控角色，未过期，ID 可重算 | 过期月早于当前月 |
| I-30 | 剧本目标集合与定义一致；完成月不晚于当前月 | 未来完成月 |
| I-31 | 每路径新增觉醒 ≤2；迁移带来的超额只允许早于 v9 标记 | 标记后第三条 |
| I-32 | 遗迹文物被取出后，`heldArtifactId` 为空且 provenance 含 `recovered` 对应转移 | 遗迹和角色同时持有 |
| I-33 | 货币总量恒为 144；规则账本不含货币 | 规则增加货币 |
| I-34 | 无模组且无剧本时，`mods` 为空切片 | 无模组却有计数器 |

死亡清理：战斗命令内的死亡在 §3.3 之后立即删除死者的特征、规则状态和待决选择；年龄死亡在同月 M9-1 第 1 步删除。因此任何提交点都没有已故角色的规则数据。

## 12. 安全

| 威胁 | 防线 |
|---|---|
| 执行代码 | 没有求值入口；lint 禁止在模组目录使用 `eval`、`Function`、动态 `import` |
| 注入 HTML | 只用 `textContent`；测试用 `<img onerror>` 等样例 |
| 原型污染 | §5.3 第 4 步；解析后只经严格 schema 使用 |
| 资源耗尽 | 文件、深度、数量、求值次数、事件数均有上限；校验在 worker 中跑 |
| 伪造包 | 世界记录哈希；打开时重算 |
| 伪装系统提示 | 系统文案键不可覆盖；模组弹窗标题固定带「模组事件」 |
| 隐私外泄 | 模组无网络、无文件、无剪贴板接口 |
| 恶意数值 | 白名单字段与范围；试建 |

哈希只证明内容没变，不证明作者身份。界面文案不得写「已验证安全」，只写「格式与限制检查通过」。

## 13. 性能与机械层

- 同机同日对照 M8：无模组世界的月推进 p50 ≤1.1×；满载 32 条规则、128 名在世角色时 ≤1.5×，超过 2.0× 判失败。
- 集合校验含试建，目标 ≤15 秒，在 worker 中跑并可取消。
- 新增 lint：`src/simulation/mods/**` 不得导入引擎、存储、worker、界面；规则只经注入的只读投影取数。
- 时钟白名单只加主线程调用处；`m9Store.ts` 不读时钟。
- 变异目录新增 12 个（MUT-46..57），门 0.8：漏查依赖环、覆盖冲突静默通过、哈希不重算、条件取反、冷却失效、触发上限失效、负存量、选项过期不清理、每路径名额失效、封印未破也能取物、非主线可选起点、战死不清理文物。
- golden 新增 `m9-player-loop-36m`（公开命令）与 `m9-mod-rules-24m`（固定样例模组）。M8 及更早 golden 不改。

## 14. 决定行

写入 [DECISIONS.md](../DECISIONS.md) 的 D46–D49：D46 版本与玩家命令面（修订 D40）；D47 遗迹取物与路径名额（修订 D37、D38）；D48 固定槽位模组、声明式规则、绑定与总转换边界。D49 属于 M10。

## 15. 实现顺序

每张卡先写失败测试，再实现，再跑所列检查。前一行完成后才开始后一行，标「可并行」的除外。

| 卡 | 内容 | 主要文件 | 检查 |
|---|---|---|---|
| C1 | 版本、schema、`mods` 切片、预算、事件、命令类型 | `core/m9Types.ts`、`m9Budget.ts`、`m9Commands.ts`、`m9State.ts` | 不变量反例、typecheck |
| C2 | 提升 21 条命令并逐条对照 | `core/commandCore.ts` | 21 组对照测试 |
| C3 | 战死清理、遗迹、觉醒名额（可与 C2 并行） | `supernatural/*` 新版本函数 | 单元与属性测试 |
| C4 | 引擎、世界创建、月度装配 | `core/m9Engine.ts`、`m9WorldCreation.ts` | 无模组前缀对照 ≥4 月 |
| C5 | 存档、迁移、信封 3 | `persistence/m9*.ts` | 中断写、损坏、迁移链 |
| C6 | 包解析、排序、覆盖、注册表 | `simulation/mods/*` | 恶意包矩阵 |
| C7 | 规则引擎与剧本 | `simulation/mods/rules.ts`、`scenario.ts` | 属性测试、上限测试 |
| C8 | worker 协议与服务 | `workers/m9*.ts` | 串行化、取消、缺模组 |
| C9 | 玩家循环界面 | `app/m9*.ts` | 视图测试、浏览器冒烟 |
| C10 | 模组管理器与编辑器 | `app/mods/*` | 键盘、手机、导出再导入 |
| C11 | 机械层、golden、性能 | `tools/*` | 变异与基线 |
| C12 | 真浏览器验收 | `docs/M9_PLAYTEST.md`、`docs/M9_QA_REPORT.md` | 测试计划全表 |

## 16. 风险

| 风险 | 应对 |
|---|---|
| 提升命令时漏掉 M6 引擎的提交后处理 | 对照测试比较整份状态和事件，不只比较补丁 |
| 恢复命令后平衡明显变化 | 只报告分布，不自动调参；数值修改走后续决定 |
| 覆盖组合通过 1 个月试建，长期仍失败 | 整月拒绝会保留上一个有效月；界面显示失败码和涉及模组；建议先跑 120 个月试运行 |
| 编辑器工作量大 | C10 可在 C9 验收后单独交付；没有编辑器则「自定义剧本可玩」门不通过 |
| 单月耗时已约 1 秒 | 规则阶段有固定求值上界；超门先剖析，不削减验证 |

## 附录 A：内容覆盖探针

方法：复制基础定义，每次改一处或一组，用新注册表创建种子 `probe` 的世界并推进 2 个月。不经过存储、worker 和界面。

- 第一批 28 例（含基线）：25 例通过，3 例在创建时被拒。
- 第二批 22 例（不含基线）：21 例通过；1 例被拒。

| 被拒改动 | 引擎原文 |
|---|---|
| S1 初始货币 24→30 | `M5 genesis contract escrow rejected: INVALID_STATE` |
| S1 初始人口 1,000→1,200 | `M5 content requires six frozen settlements with initialPopulation 1,000` |
| 竞技场命中修正 0→100 | `M4 arena shinobi-m4:arena-p1 must start with a zero hit modifier` |
| 所有路线改为 24 个月 | `M5 fresh world has no eligible NPC office holder for the genesis contract offer` |

探针不证明数值影响结算、长期稳定、存档往返或字段组合可行；这些由测试计划覆盖。不同改动的状态哈希都不同，但世界 ID 由内容哈希派生，所以这不能当作生效证据。
