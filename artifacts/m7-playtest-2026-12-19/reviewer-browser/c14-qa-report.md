# M7-C14 真浏览器 QA 报告（reviewer 独立，2026-12-19）

- 分支：`wt/t_918321ce` @ `aa58067`（开工与收尾 `git status --porcelain` 均为空；本次仅写本目录 `c14-*.png|md`）。
- 引擎/UA：`Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) HeadlessChrome/158.0.0.0 Safari/537.36`（CDP daemon；非 Firefox/Safari）。
- 服务：`vite preview --port 45991 --strictPort`，`curl` HTTP 200，服务端 bundle `index-DAA8QhT_.js`（含 `m7-create`，与 HEAD 构建一致）。端口 4187 被旧 worktree 的过期 preview 占用，故改用 45991。

## 桌面 1280×900
- 6 分区 + 世界/推进 + 存档 + 角色检查器 + 历史全部渲染，标题/副标题/状态为中文：`世界与推进 / 遗迹 / 文物 / 生物 / 契约（Pacts） / 灵界 / 突破 / 角色检查器 / 历史记录`。
- 20 个禁用动作全部带 `aria-describedby` 指向 zh-CN 原因（如「受控角色不在遗迹所在省份」「当前没有正在进行的推进。」）。
- 控件计数：遗迹探索 4、文物赠送 4、生物 confront 4、缔结契约 1、毁约 0（月 0 无活跃契约，符合预期）、进入领域 4、退出领域 4。
- escalation 构成行：「总升级值 0 BP / 上限 2200 BP（awakened 加成 0 + 持有文物 0 + 有效契约授予 0）」；上限提示「觉醒者 ≤2800 BP；其他角色 ≤2200 BP」。
- 无原始 ID 泄漏（未出现 `shinobi-m7:`/`pact_`/`breakthrough_`/`ruin_`/`artifact_`/`creature_`/`realm_`）；无 `undefined`/`null`；`document.scrollWidth=1265 <= innerWidth=1280`，无水平溢出。
- 截图：`c14-desktop-1280x900.png`（vision 确认真实应用内容）。

## 移动 390×844
- `scrollWidth=390`，`bodyScrollW=390`，`clientWidth=390`，`innerWidth=390` —— 零水平溢出。
- 9 个 h2 分区标题齐全，文字在视口内无横向裁切。
- 截图：`c14-mobile-390x844.png`（vision 确认真实应用内容）。

## 键盘
- Tab 顺序：`m7-back → m7-advance-months → m7-advance → m7-save → m7-export → m7-import → m7-import-file → m7-ruin-approach …`，全部为原生 tab stop。
- 每个焦点均有 `focus-visible` 描边：`solid 3px rgb(123, 216, 143)`。
- 截图：`c14-keyboard-focus.png`。

## 交互闭环
- 用种子 `m7-campaign-1` 创建世界 → 打开超自然页 → 点击启用的遗迹「初刃石冢」探索 → 状态「操作已提交。」、探索次数 0→1/6、历史新增本地化事件「探索遗迹：第1席位持有者 以谨慎方式探索 初刃石冢：护盾反噬（掷点 9653，生命 750）」，无原始 ID、无 pageerror。

## 未覆盖
- 其余 6 条命令（赠送/confront/契约/领域）在真浏览器未逐条点击（月 0 无契约、actor 不在多数遗迹省份导致禁用；其正确性由 FakeDOM + builder/worker 协议测试覆盖）。
- Firefox/Safari、物理触屏、屏幕阅读器、真实桌面窗口均未覆盖（本机仅 CDP HeadlessChrome）。
