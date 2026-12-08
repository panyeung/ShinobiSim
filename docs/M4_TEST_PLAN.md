# M4 验收测试计划

项目阶段状态与集成缺口见 [STATUS.md](../STATUS.md)。本文件只定义 M4 验收标准、场景和结果记录；M3 回归证据见 `docs/M3_TEST_PLAN.md`。

## 必须保留的回归

M4 必须运行全部 M0–M3 单元、集成、持久化和应用回归。M2/M3 schema 4/5 的事件、命令、存档和验证器保持原规则；M2→M3→M4 顺序迁移保留源字节。M3 的暂停策略、办公室权限、经济守恒、合约终态幂等、M3 浏览器试玩证据与既有 8 MiB 导出拒绝保持有效。M3 格式不得接受 M4 eventFormatVersion 4 或 combat death cause。

## 验收项目

| ID | 范围与预期 | 规格来源 |
|---|---|---|
| M4-COMBAT-01 | 属性 0/10000、生命值/能量 0/1000、阈值 0/10000、伤害与命中上下限精确测试，边界各取前一值/等值/后一值；超范围输入原子拒绝。生命/能量到基点映射为 `floor(value×10)`，阈值比较严格小于。 | R2–R4 |
| M4-COMBAT-02 | 1v1、1v3、3v1、3v3合法；空队、重复/双边ID、四人单队、死者、失能者、俘虏、异省、忙碌者拒绝。restrain对合法失能敌人必定、不掷随机数地发一条捕获事件并立刻移出行动名单；捕获事件provinceId必须等于遭遇provinceId，且捕获瞬间captor与captive都在该省；异省、arena省份不一致及伪造provinceId均原子拒绝；能战斗目标、sparring或已俘目标不发事件。获释后本场曾被俘角色仍不能行动、被选择为任何动作目标、再次被restrain、被finish或被assist；默认目标选择也排除该角色。分别覆盖最多6人/6条捕获。输入排列变化不改变结果、事件序列或hash。 | R1–R2 |
| M4-COMBAT-03 | 固定版本、内容哈希、种子、档案和命令的 1000 个生成遭遇产生相同结果；非零概率样本中不同种子可产生不同轨迹；仅实际随机判定消费命名流，动作与逃脱按规格顺序消费；重用 commandId 不重复改写状态或发事件。 | R1、R4 |
| M4-CONTENT-01 | 内容绑定接受 resolver 已实现的 `hostile_living`/`hostile_incapacitated`、`blunt` 和空 `counterTechniqueIds`；对 schema 有效但尚未定义语义的 `ally_incapacitated`/`self`/`none`、`cutting`/`piercing` 和非空反制列表原子拒绝。 | R2、R4、DATA_SCHEMA M4 content boundary |
| M4-ORDER-01 | 规则按顺序选第一个满足且可用动作；不可用动作继续后续；8条合法、第9条拒绝，缺少无条件guard后备拒绝。覆盖guard减伤、feint暴露时窗、assist复起失能队友且不增加额外回合、finish必定触发hostile死亡，以及各自非法目标/能量/模式拒绝。目标暴露到本回合结束并清除；阈值换算和严格比较含等值测试。 | R2–R3、R5 |
| M4-ORDER-02 | 相同敏捷、相同目标生命值、稳定 ID 破同值；队伍/注册顺序置换不改行动与目标。初始距离取场地声明值；advance 只改变所选角色对一段。 | R2、R4 |
| M4-OUTCOME-01 | `sparring`轨迹不死亡/不俘获。逐项测四目标：defeat在敌方全员死亡、失能或被俘时成功，己方全员死亡/失能/被俘先发生时失败；capture在指定敌人被restrain时成功，目标先死亡或己方全员不能行动时失败；escape指定者从竞技场出口retreat成功时结束且地图位置仍为遭遇省份，死亡、失能或被俘先发生时失败；protect保护对象死亡/被俘立即失败，否则敌方全员死亡/失能/被俘时成功。覆盖胜负同一动作后的优先序和第8回合stalemate。started/resolved事件必须重建相同objectiveKind与目标ID；终态outcome仅接受objective_succeeded/objective_failed/stalemate，另验证四目标成功值均为objective_succeeded。captured列表含本场被俘后释放者且其不回归、不能再行动或被选择为目标；captured/dead列表互斥。 | R1–R2、R5、R7 |
| M4-HEALTH-01 | 累计伤害 249/250、499/500、749/750 的级别边界；每人每战最多一条新增伤势；按最大单次伤害定伤区且平手取先发生者。同区合并、四区唯一上限、恢复期 2/4/8、每月递减及到期清除精确验证；sparring 新增伤势最高等级1；死亡清理后无当前伤势且死者不产生 `injury_recovered`；`capturedMonthIndex` 未来值拒绝；属性映射头→专注、躯干/手臂→力量、腿→敏捷，累加后下限为 0，角色基础属性不变。 | R5 |
| M4-HEALTH-03 | 有有效看守时 `chanceBP` 为500..9000、`rollBP` 为0..9999，且仅当 `rollBP < chanceBP` 时成功；合法属性范围下实际最大概率为9000。无有效看守时chance为10000且roll为null，也不消费逃脱随机流。超出规则边界或成功/失败事件与比较结果不符时拒绝。 | R5 |
| M4-HEALTH-02 | 每月健康阶段开始时仅处理在世角色，精确恢复生命+50/能量+100、封顶1000；生命/能量恢复只改状态不发事件；每名本阶段有伤势变化者发一条合并injury_recovered事件，后来死亡不撤销该事件，死亡清理删除其当前伤势。俘虏不可旅行、开战或普通行动。逃脱率边界包含clamp下限500/上限9000；属性合法范围0..10000时最大可达9000。0看守时玩家与NPC均成功、chanceBP=10000、rollBP=null且attemptKind保留来源；有看守时公式及roll可重放。成功、失败、captor死亡与captor被俘四路径都验证；captor释放后原captive留在本场外但在省份世界状态中可活动，`capturedCharacterIds`仍记录本场捕获。玩家/NPC共用每角色每月一次尝试门闩，失败后同月captor死亡仍可产生一条释放；lastEscapeAttemptMonthIndex跨释放保留，成功逃脱/释放后同月不可再次被俘。 | R5–R6、R8 |
| M4-POL-01 | 受控角色必须列入己方。独自指挥受控角色合法；覆盖队友需 `combat.command:<provinceId>`。权限从办公室 settlementId 经版本化内容映射到省份；P1–P6 的 S1–S6 办公室映射分别有效，P7/P8 的队友覆盖拒绝。敌方名单只授权参加该遭遇，不授权下达命令或日常控制。办公室可持有三项权限，单条委托仍最多两项；v4 `delegation_granted.permissions` 可编码三种 M4 权限且维持两项上限，v3/M2/M3 验证器不变。无权、错误省份、空缺办公室、死亡/过期/撤销授权拒绝并回滚，委托必须是来源办公室权限子集。`release_captive` 单目标调用需受控俘获者或当前省 combat 权限，且调用者必须与俘虏同省；未知、异省、重复终态目标与无权调用原子拒绝；每命令最多发一条 captivity 事件。 | R1、R5–R7 |
| M4-CORE-01 | 第 8 回合未达目标为 `stalemate` 且无第 9 回合；第八回合已达目标不得改为平局；同一事件 ID 不重复结算。 | R2、R4 |
| M4-CORE-02 | 同 commandId 并发重试只有一个结果；不同 commandId 争用同月遭遇额时恰一笔成功，另一笔无部分 revision、随机流、预算或档案写入。 | R1、R8 |
| M4-CORE-03 | `important-events` 下，start_combat 完整原子提交后若本命令导致受控角色死亡，返回 M4 committed `interrupted` 结果，含新 revision、已提交 events、`pauseReason:'CONTROLLED_CHARACTER_DIED'` 和死亡 eventId；该原因优先于焦点死亡。否则焦点角色死亡返回 `FOCUSED_CHARACTER_DIED` 和对应 eventId；无关 NPC 不暂停。Worker/UI 原样透传，`none` 均继续，且重开后从当前未推进日历状态继续。 | R5–R6 |
| M4-CORE-05 | 对四种结果逐字段断言严格对象键集合：applied仅含 `status,commandId,revision,duplicate,events`；duplicate仅含 `status,commandId,revision,duplicate` 且无events；rejected仅含 `status,commandId,revision,code,message` 且无部分revision/events；interrupted仅含 `status,commandId,revision,duplicate,events,pauseReason,eventId`。`start_combat` 缺少 `interruptionPolicy` 拒绝；`none` 提交后返回applied；`important-events`按控制角色优先规则返回interrupted和对应死亡eventId；重复重试返回duplicate且不重提交。 | R1, R5, R6 |
| M4-CORE-04 | canonical UTF-8完整事件4096 bytes接受、4097拒绝且原子回滚；v4保留participants 32与causalRefs 64上限，65个causalRefs拒绝；M2/M3仍按旧版schema拒绝v4。事件月索引字段必须等于envelope monthIndex，future index、空captor或payload/participants ID不一致均拒绝。`combat_encounter_started` ally/opponent数组各为1–3个不重复ID、最多6个actions；`injury_recovered`变化为1–4个area且remainingRecoveryMonths为0–7。 | R7 |
| M4-BUDGET-01 | 验证保守类包络 `322/6/240/77/310/22/128/64 = 1169`；该算式是安全预算上界，不等于已证明可在同一合法状态达到，生成测试须报告实际最大组合。无遭遇类上限算术包络为1152。分别验证独立类上限 `322/6/240/77/315/22/128/64` 及各一超拒绝（含 economy 6/7），说明315 public 与22 combat不能同月取满。测试遭遇月 public310/311、无遭遇 public315/316、combat22/23、combat_capture_created6/7、captivity128/129、health64/65；全月1200/1201，事件窗口1200/1201，执行ID64/65，遭遇1/2。`start_combat`保守整笔包266/267；生成级联事件数不得超过266，不要求证明260可达，任何共享类或执行额度不足均原子拒绝。对月M，月结仅在进入M时提交；M内combat必须按已归档的月结类计数检查剩余额度，类满则整笔拒绝。战斗级联的7 inherited、96 contract、77 politics测试作为M内累计预算输入/输出，不模拟不存在的同月“combat→advance”顺序；推进M+1开启新月预算。归档导入还验证：world_upgraded之后每个M4月份恰有一次advance和六个不同结算事件；普通命令、combat和captivity执行组分别不超过5、266、1条，非advance执行ID不超过63（month 0不超过64），initialization事件只允许出现在month 0；migration所在月不要求M4 advance。验证每角色同月最多一条逃脱结果和一条释放事件，因此captivity上限为128/129；释放后同月不得再次被俘，lastEscapeAttemptMonthIndex跨释放保留；类计数按完整档案重建，战斗命令组识别不误归为月度来源，战斗死亡的contractId仍可重建。1200/1201作为总量守卫和计数 schema 的隔离边界测试，不要求构造有效的1200事件世界状态（类上限最大合计1174）；另验证8 MiB超限明确拒绝，不把未分配余量当作事件许可。 | R7–R8 |
| M4-PER-01 | 冻结前先在DATA_SCHEMA.md定义M4 HealthState、完整冻结M3 archive-event prefix（format-less/1/2/3）及v4严格payload、M4计数器、header/history3字段、M3→M4 identity/migration规则与`shinobi-m4@1.0.0`内容pack。验证M3 schema5→M4 schema6迁移含存活/死亡角色HealthState、M4内容哈希、header/history3及M4验证器。完整可用history恰有一个`world_upgraded`且其正整数序号等于`worldUpgradedSequence`；分别拒绝marker缺失、重复、序号不符、marker前出现v4、marker之后出现M3事件；并验证marker离开1200条滚动state.events窗口后仍可由完整耐久/便携history通过，滚动窗口不得因marker不在窗口内而拒绝。`migrationId`与`sourceHistoryDigest`必须为64位小写hex，migrated origin后缀必须等于migrationId；对header/history3逐字段构造有效基线，并分别篡改`worldId`、format/engine/schema/content版本与哈希、seed、revision、origin、sourceWorldId、source floor/unavailable count/digest、migrationId、marker ID/序号、target floor/head/unavailable count、contract-fact boundary、month/counter/ID/class fields、events、hashAlgorithm及checksum，均须拒绝。`sourceHistoryDigest`只摘要已存在`archiveFloorSequence..headSequence`的canonical事件，并同时固定floor与`legacyEventsUnavailable`；不声称完整缺失历史。保留旧事件字节/顺序与M3 causalRefs64边界，M2/M3验证器仍拒绝v4/combat cause；相同输入幂等，源摘要/内容变化冲突。fresh `createM4World`用origin=`new`，source字段来自私有M3 bootstrap，migrationId照常计算但不进入origin；已存在M3升级用migrated origin，两者ID不冲突且内容变化改变目标worldId。M2只允许M2→M3→M4；边界覆盖完整/有floor缺口历史及month-0。 | R7 |
| M4-PER-02 | 活跃伤势/俘获、M4 计数器、压缩前后 history 经保存重开和便携往返一致；v3/v4 execution ID、遭遇数、月事件总数及各类计数都由完整档案重建。损坏引用、错误版本/checksum 与超8MiB便携包明确拒绝，不静默重置。 | R5、R7–R8 |
| M4-INT-01 | 真实 `createM4World` 创建 schema6 世界，再跑权限、战斗、伤势、死亡清理、合约退款、委托撤销、办公室/受控角色转移、暂停、save/reopen 和回放；验证普通月结不自动生成敌对遭遇。另测现存 M3→M4 与 M2→M3→M4 迁移。fresh 与 migrated origin/worldId 不冲突，内容 hash 变化改变 target worldId，M3 pack hash与验证器不变。每命令验证预算、revision、拒绝原子性。 | R1、R5–R8 |
| M4-UI-01 | 键盘配置策略、查看距离/能量/伤势/胜负原因并完成 duel 与 squad；禁用动作说明原因，事件日志可访问；窄视口和无 WebGL 环境仍可完成核心流程。 | R1–R3、R5 |

## 固定场景与分布报告

固定场景包括：属性相等/极端差值、最低能量回退、攻击与撤退同时可行、三人同时失能、失能与死亡的差别、俘虏无看守、逃脱失败后同月 captor 死亡、八回合平局、四处既有伤势、同区合并、受控角色战死触发 M3 清理、一个月内先满额逃脱失败后再释放、96 合约级联和 77 政治级联。逐项记录 seed、输入、事件序列、类计数与最终哈希。

平衡运行至少 10 个固定种子，每个种子 1000 场 1v1 和 1000 场 3v3。报告胜率区间、平均回合、撤退率、伤势、俘获/逃脱/死亡率、能量消耗、上限回合率及恢复期。属性相同双方不得因输入顺序而改变胜率；低属性方须在多种子样本中出现胜利。可接受区间由独立分析和试玩后确定，不能凭单个种子宣称平衡。

## 发布门槛

冻结 M4 状态 schema、命令、事件目录、权限/委托扩展、迁移格式和预算边界，并通过独立审查后才允许依赖这些契约的实现工作合入。M4 开发已授权；当前工作树已通过全量 Vitest、类型检查、lint、build、M0 headless smoke 和 headed Edge M4 smoke。M4 smoke 完成 fresh create→travel→duel、重载恢复、五份正常旅行合约后自然形成并提交的2v2，以及导入同省布阵存档后由 UI 配置并实际启动的duel/3v3；可见 Edge 试玩完成中文 fresh-world sparring 与月度伤势、生命、能量恢复。自动化、静态审查与试玩证据见 STATUS.md。2026-12-08 总监自验收通过并按当前冻结范围标记 M4 完成；自然 fresh-world 3v3 和 1,169/1,200 包络可达性未作已证明声明。此验收不自动开始 M5。

## 规格边界检查

| 规格探针类别 | 状态 | 处理与验收来源 |
|---|---|---|
| 边界值 | resolved | 属性、生命/能量、基点阈值、伤势阈值、类预算和1200总上限由 M4-COMBAT-01、M4-HEALTH-01、M4-BUDGET-01 覆盖。 |
| 相邻集合 | resolved | 同值排序、重复参与者、互斥队伍、同伤区合并及共享类先后占用由 M4-COMBAT-02、M4-ORDER-02、M4-HEALTH-01、M4-BUDGET-01 覆盖。 |
| 空/退化输入 | resolved | 空队拒绝、单人队合法、无看守自动逃脱、无出口 escape 拒绝、俘虏不可行动由 M4-COMBAT-02、M4-OUTCOME-01、M4-HEALTH-02 覆盖。 |
| 编码 | dismissed | 命令只接受 ID、数值和封闭枚举，不接收玩家自由文本；显示名用本地化键并沿用既有本地化验证。 |
| 顺序/稳定性 | resolved | 行动、目标、失败逃脱后释放、迁移与事件顺序由 M4-ORDER-02、M4-HEALTH-02、M4-PER-01 验收。 |
| 精度/溢出 | resolved | 公式使用整数 `floor`/`clamp`；边界与原子拒绝由 M4-COMBAT-01、M4-HEALTH-01、M4-BUDGET-01 验收。 |
| 幂等性 | resolved | 命令重试和重复迁移不重复写状态/事件，由 M4-COMBAT-03、M4-PER-01 验收。 |
| 并发/副作用顺序 | resolved | 遭遇门闩、月结后公开命令的共享类累计、原子提交及月结恢复/逃脱顺序由 M4-CORE-02、M4-BUDGET-01、M4-HEALTH-02 验收。 |
| 仅有示例的性质 | dismissed | 示例轨迹不作为规范；按明文公式和四类目标验收，不复制单一路径。 |
| 变体覆盖 | resolved | sparring/hostile、duel/squad、四目标、M2/M3 来源档案和 v3/v4 事件分别由 M4-OUTCOME-01、M4-INT-01、M4-PER-01 覆盖。 |
| 相似术语 | resolved | living、失能、captured、dead 区分由 M4-OUTCOME-01、M4-HEALTH-02 覆盖；0生命不致死，俘虏仍在世。 |

## 提案假设（需人工判断）

- `[assumption][judgment]` 普通月结不自动开始 NPC 敌对遭遇；M4-INT-01 验证普通推进无战斗事件。
- `[assumption][judgment]` 玩家与 NPC 使用相同战斗数值且无隐藏优势；多种子报告给总监判断。
- `[assumption][judgment]` 技术与策略只使用受校验数据，不支持自由脚本；M4-ORDER-01 验证闭合 schema。

平衡比较采用以下暂定自动门：固定 damage base 200、strike-first 基础策略、镜像队伍侧、10个固定world seeds、每个seed/目标/队伍规模1,000场（共80,000场）；1v1各目标平局率≤55%，3v3≤75%；capture目标在非平局场次的成功率≥40%；protect失败率≤2%；伤势事件均值≤2.25/场（1v1）、≤5.25/场（3v3）；非finish策略的死亡率≤1%；在空出口、有效撤退的逃脱基线中成功率≥99%。`tools/m4-paired-balance-sample.mts` 对默认 strike-first 且不启用 finish-first 的完整样本执行这些断言，任一不通过时以非零状态退出；其他策略探索样本不套用这些门。这些门只评估固定回归策略，不代表任意玩家策略或整体游戏平衡；低属性对高属性的极端样本仅描述、不设胜负门。2026-12-08 总监自验收与可见 Edge 试玩通过，决策及证据边界见 STATUS.md；接受固定策略回归门，不声称普遍平衡、自然 fresh-world 3v3 或 1,169/1,200 包络可达。边界检查计数：9类适用且resolved，2类dismissed，原平衡阈值项现由本段定义；`judgment` 3项、`backstop` 0项。事件、schema-6 状态、预算、健康、战斗、engine、持久化、worker、应用 UI、迁移、保存重开、便携往返及8 MiB拒绝均有实现和自动化验证；headed Edge smoke 覆盖新建duel、自然形成的2v2及导入3v3。另有50种子真实 `M4EngineService`/IndexedDB staged 3v3样本通过，覆盖战斗俘获、伤势、重载、恢复与逃脱；样本最高为33条战斗月事件和23条次月事件（详见 `STATUS.md` 与 `artifacts/m4-playtest-2026-12-07/real-producer-budget-50-3v3.json`）。200种子重跑通过同一producer流程，获得284次combat capture、944条伤势恢复和284条逃脱结果；观测到的战斗月最高35事件、次月最高25事件，分类别最高为combat 18、inherited 11、economy 6、captivity 2、health 6（不同类峰值可能来自不同seed/month）。复现命令为 PowerShell `$env:M4_PRODUCER_BUDGET_RUNS='200'; npx vitest run tests/integration/m4ProducerBudget.test.ts --maxWorkers=1 --silent=false`；汇总见 `STATUS.md` 和 `artifacts/m4-playtest-2026-12-08/real-producer-budget-200-3v3.json`。此扩样使用fixture共置3v3并仅覆盖该producer组合，不证明最大合法组合或1169/1200包络。自然3v3探测另运行100个fresh seeds、每个12个常规旅行合约及30次真实月结：未观察到自然3v3窗口，最多4名可参战且空闲的同省角色；3,100个不同seed-month预算快照均通过，最大33事件/12次执行。该样本只描述该路线，不证明自然3v3不可能或1169包络可达（重现及原始结果见 `STATUS.md` 和 `artifacts/m4-playtest-2026-12-07/natural-squad-100seeds-12contracts-30months.json`）。portable history保留archive floor至head的完整事件流，archive floor不随state的1,200条滚动窗口推进，因此没有有限的lifetime最大历史体积。便携导入和导出按序列化后的UTF-8字节数执行8 MiB硬上限，超限明确拒绝；现有1,471,982字节合成样本不是最大值。阈值首个独立样本见 `artifacts/m4-playtest-2026-12-08/damage-200-holdout-seeds-30-39-1000-per-seed-metrics.json`；由脚本自动判定的第二组独立样本见 `artifacts/m4-playtest-2026-12-08/damage-200-holdout-seeds-40-49-gated.json`。

伤害基值200通过固定样本的暂定自动门。seeds 10–19对75/175/190/195/200/210/250各运行40,000场配对模拟；base200的3v3 defeat/capture/protect平局率为47.76%/51.52%/72.96%。独立seeds 20–29只复测base200，完成40,000场配对模拟，3v3平局率为40.92%/46.58%/70.60%。第三组不重叠的seeds 30–39按上述完整规模运行80,000场：1v1 defeat/capture/protect平局率为1.64%/3.47%/50.82%，3v3为36.02%/39.95%/67.99%；capture在非平局场次成功率为49.08%/46.63%；protect失败0/10,000；伤势均值为1.861–1.866（1v1）和4.692–4.696（3v3）；非finish策略死亡0；有效逃脱基线成功10,000/10,000。该组所有暂定门通过。脚本实现自动断言后，第四组独立seeds 40–49再运行80,000场并通过全部17个门：1v1各目标平局率1.86%/3.64%/0%/50.94%，3v3为26.92%/32.23%/0%/63.80%；capture决定场胜率49.00%/47.34%；protect失败0/10,000；伤势均值范围1.860–1.874（1v1）、4.708–4.727（3v3）；死亡0、有效逃脱10,000/10,000。相邻holdout的3v3平局波动说明阈值是该协议的回归门，不是普遍平衡结论。完整输出见 `artifacts/m4-playtest-2026-12-08/damage-200-holdout-seeds-40-49-gated.json`；seeds 30–39与20–29样本分别见各自的artifact文件。base200的50种子producer重跑通过，观察最大35条战斗月事件、25条次月事件；这仍不是最坏合法组合证明，见 `STATUS.md`。


### 便携归档体积压力样本

已成功导出并重导入一个 schema-valid 合成归档：滚动窗口保留1,200条事件、完整历史1,340条事件、ledger 936条，UTF-8体积为1,471,982字节。ledger 是边界夹具，不代表真实 producer 可达；事件 payload 也未取最大值。完整历史没有 lifetime 事件数上限，所以不存在有限的“最大合法归档”；测试验证导出和导入在8 MiB边界拒绝超限输入。此样本只用于测量该事件/ledger组合，不声称接近字节上限。
