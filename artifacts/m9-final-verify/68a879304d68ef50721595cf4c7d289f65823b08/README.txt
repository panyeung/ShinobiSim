M9 最终 exact-head 全量验证原始日志与报告归档
====================================================

- exact head：68a879304d68ef50721595cf4c7d289f65823b08（分支 wt/m9-integration，当时本地 == origin/wt/m9-integration）
- 被验证分支：wt/m9-integration
- 证据源卡：t_469641ff（M9-REVERIFY），评论 #816（全部数字、sha256、日志路径来源）
- 归档卡：t_ac90c97d（M9-B3-LEDGER-FINAL，2026-12-26）
- 清单口径：Manager 卡 t_7893f457 评论 #790「MANAGER DECISION 2026-12-25」= manager: delivery-equivalence-checklist-approved（scope=wt/m9-integration only；gate-change=denied；waiver=denied）
- 归档方式：从 /Users/panyeung/.hermes/profiles/orchestrator/cache/scratch/ 逐字节复制（cmp 一致，sha256 见下）；未编辑、未重跑、未改写任何内容；未补写未跑项。

环境（REVERIFY @68a8793 实测）
- macOS 27.2.1 / Apple M4 / host Mac.lan
- node v26.15.1
- npm 12.2.2
- Brave 159.1.101.67（CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser"；smoke UA HeadlessChrome/159.0.0.0）

口径声明（重要）
- 本目录记录的是「自有分支等价验证（手工清单，Manager 2026-12-25 批准，评论 #790）」，**无 PR CI / 无 m9 evidence:manifest / 不称 GATE GREEN**。
- tools/v2-gate.ts:101-106 未登记 m9；未改 gate/阈值/AC；未 merge、未 push。
- 归档目录不含 .md（Manager #790 第 8 项：日志用 .log/.txt）。

文件 ↔ 命令 ↔ exit code（全部 exit 0，无重试、无 flake；均绑定 exact head 68a879304d68ef50721595cf4c7d289f65823b08）

1. m9-reverify-check.log
   - 命令：CHROME_PATH="/Applications/Brave Browser.app/Contents/MacOS/Brave Browser" npm run check
   - exit 0；docs:check passed (54 Markdown files, 50 decisions, local links, README scripts)；typecheck clean；lint dead-code: 0 dead (1 allowlisted, 625 redundant-export warnings, 55 type-only unused info)；Test Files 295 passed (295) / Tests 3638 passed (3638) / Duration 2742.29s；build ✓ built；M0 headless smoke PASS；M4 browser smoke PASS；总时长 2811s（06:33:44Z → 07:20:35Z）
   - sha256 2b0d5e44f25a7b6f1c55812c5894051207c1286c01748741d72c8c94d5a8ca36

2. m9-reverify-smoke-m9.log
   - 命令：CHROME_PATH="…" npm run smoke:m9
   - exit 0；assertions total=348 passed=348 failed=0；steps 11；screenshots 22；pageErrors 0；externalRequests 0；stagedImportUsed=false；afterCreate stateHash sha256:8d7fafe1fc1639c0d295879101f0e8fb7addc24c8c33061620963fe59d97df78；afterAdvance (month 3, rev 3) stateHash sha256:a058fb8347fedf721be38756456c524034047d829f95e09c3d99ebca0689a0b6；totalFires 5；worldId world_9fc6bd732ba7
   - sha256 8ae868c65dd9e439e27eadbd8953478516b2a1c3884de740f49660b2a041b99a

3. m9-reverify-smoke-browser.log
   - 命令：CHROME_PATH="…" npm run smoke:browser
   - exit 0；15 PASS / 0 FAIL（含 M2 browser smoke PASS、M2-DET-02 dual-context determinism）
   - sha256 211e32a41a9c5f6c2bdda0a29ce0a25e7108ff9970d1a301e4e669037cd74a04

4. m9-reverify-smoke-m5.log
   - 命令：CHROME_PATH="…" npm run smoke:m5 → exit 0；passed 525 / failed 0；pageErrors 0；stagedImportUsed=false
   - sha256 85ec97b1cd3f7fceeaba52b3eb37aa0a36893bea8b3d044017b401b7149e5636

5. m9-reverify-smoke-m6.log
   - 命令：CHROME_PATH="…" npm run smoke:m6 → exit 0；passed 478 / failed 0；steps 11；screenshots 22；pageErrors 0
   - sha256 79d6e21d3d7956248175c5e613cdf64d31c0e330323e0d041d42682547934c13

6. m9-reverify-smoke-m7.log
   - 命令：CHROME_PATH="…" npm run smoke:m7 → exit 0；passed 566 / failed 0；steps 13；screenshots 26；pageErrors 0
   - sha256 839bc81f5a06d562fde6d178e27af8e49d8ae3a27a45455253a3c8dfa026ea74

7. m9-reverify-smoke-m8.log
   - 命令：CHROME_PATH="…" npm run smoke:m8 → exit 0；passed 764 / failed 0；steps 14；screenshots 28；pageErrors 0；stateHash sha256:5775f70d4307610f79d01a97c4cdac82e3d31bf0170fc45b7c8317d8e723fe78
   - sha256 e683e7c462c9e600067a78122e9a73552a87359b7f9faa54de6b7b0c71e1602d

8. m9-reverify-report-m9-scenarios.log
   - 命令：npm run report:m9:scenarios
   - exit 0；5 场景全 passed、invariantFailures=0：standard-24m 7/7；custom-scenario-24m 12/12；rules-stress 7/7；migrate-m8 11/11；package-rejections 4/4。报告文件由工具重生成于 .worktrees/m9-int/artifacts/m9-scenarios/<scenario>/；REVERIFY 收尾时已按先例 git checkout -- 还原已跟踪报告，仓库内报告为已入库版本（见 docs/M9_TEST_PLAN.md 最终 head 小节）
   - sha256 c16a40560dfa6dcf56ef65b3d5137833c278ceb514d2ee8651625f3d1c5ac6e4

9. m9-reverify-golden-run.log
   - 命令：npm run golden:run
   - exit 0；11/11 场景 PASS（11 个 final hash 逐条见日志与 docs/M9_TEST_PLAN.md 最终 head 小节）
   - sha256 d14796136b9abe1752f7ae9ee4cbd9e1d286872bdc778b0c17d4219e4aaced60

10. m9-reverify-baseline-m8.log
    - 命令：npm run baseline:m8 -- --seeds m8-baseline-1 --months 12 --warmup-months 0 --m7-baseline none --output artifacts/m9-scenarios/baseline/m8-performance-baseline-b1-final.json
    - exit 0；comparison none；invariantFailures=0；measuredHead 68a879304d68ef50721595cf4c7d289f65823b08；p50 299.91495800000007ms；12/12 月；archiveValidated true；rejection null
    - sha256 d87f0842b1c03580650cec8c5436f7647d09987871c6d4f6ccdfe87f42a75491

11. m9-reverify-baseline-m9.log
    - 命令：npm run baseline:m9 -- --seeds m9-baseline-1 --months 12 --warmup-months 0 --m8-baseline artifacts/m9-scenarios/baseline/m8-performance-baseline-b1-final.json --output artifacts/m9-scenarios/baseline/m9-performance-baseline-b1-final.json
    - exit 0；m8P50Ms 299.91495800000007 / m9P50Ms 305.00033399999984 / ratio 1.0169560599241594 / verdict passed（thresholdPass 1.5 / thresholdFail 2）；comparisonProvisional=false；archiveValidated=true；invariantFailures=[]；rejection=null；12/12 月；measuredHead 68a879304d68ef50721595cf4c7d289f65823b08；finalStateHash sha256:65b8c920e84f1d04bbd3c797d201169eb835721f1be76e27ea65c9a123a7aa1a；archiveEventCount 2104；ledgerEntryCount 73
    - sha256 dff8b40f55a79258af90118090ff12e89fb3c01bccb974855363837e314db421

12. m9-reverify-mutation-m9.log（+ m9-reverify-mutation-m9-report.json）
    - 命令：npm run mutation:report:m9
    - exit 0；total=12 killed=12 survived=0 error=0 killedRate=1.000 (12/12) gate=PASS duration=7.7s
    - log sha256 31e09ad87154f5004f69858977be78db3819a914a808896e6355c153f518ab31
    - report sha256 8698e634a823d53c252969a22f815d00a8a85e6f536f1842a9ade04243aac908
    - 披露：report.json 中 dirty=true（tools/mutation-run.mts:165-167 用含 untracked 的 git status --porcelain）；tracked tree 全程干净、被跑代码 == head 字节

13. m9-reverify-mutation-m6.log（+ m9-reverify-mutation-m6-report.json）
    - 命令：npm run mutation:report:m6 → exit 0；total=8 killed=8 survived=0 killedRate=1.000 (8/8) gate=PASS duration=4.9s
    - log sha256 a3da0b2b0784e077b9404f5d7f00c93181665c159d4844076e663f92ba81f809
    - report sha256 04d4d71ea2f5da7d5486539a9345379ec9b829bf32795083b9cd50fc331561b1
    - 披露：dirty=true（同上）

14. m9-reverify-mutation-m7.log（+ m9-reverify-mutation-m7-report.json）
    - 命令：npm run mutation:report:m7 → exit 0；total=8 killed=8 survived=0 killedRate=1.000 (8/8) gate=PASS duration=6.7s
    - log sha256 c136ea9d956542e40a272d7e2c1fe21880a6eed242ee10571e8514dd41eeaf86
    - report sha256 2bc9b1e059bf47cf82af365bc2b2addf77cc02906a11ee1226780335b83cf2cf
    - 披露：dirty=true（同上）

15. m9-reverify-mutation-m8.log（+ m9-reverify-mutation-m8-report.json）
    - 命令：npm run mutation:report:m8 → exit 0；total=10 killed=10 survived=0 killedRate=1.000 (10/10) gate=PASS duration=132.6s
    - log sha256 1cf0a94a815c4ffd38775fb2e7da33c858407d6385964d1d04af498424f5a281
    - report sha256 acac5d47168439e1fd3d08dfed83e43dc21e453afe9963f515af903a073cd99b
    - 披露：dirty=true（同上）

16. m9-reverify-mutation-base.log（+ m9-reverify-mutation-base-report.json）
    - 命令：npm run mutation:report（base/m5.5 catalog）
    - exit 0；total=19 killed=18 survived=1 error=0 killedRate=0.9473684210526315 (18/19) gate=PASS duration=59.0s；唯一 survivor MUT-08 src/simulation/core/m5Engine.ts:963，与已入库基线 artifacts/m5.5-mutation/report.json 一致、非本轮回归
    - log sha256 2cb395c3ecd7c8b219de835796dbda7adce265ed66d08fa2007083a4c61f4058
    - report sha256 ecbdca415e6985f7d66d7915b99d82d7dbb4efb40de7c21a67ece3d90aff4469
    - 披露：dirty=true（同上）

17. m9-reverify-docs-check.log
    - 命令：npm run docs:check → exit 0；docs:check passed (54 Markdown files, 50 decisions, local links, README scripts)
    - sha256 fce6c5af27b17dd6b46e5e43c6927150244e0ffa26c9ff2e2a27e973644143fd

清单说明
- #816 表格列 17 个 .log + 5 个 mutation report.json；本卡 body 写「16 .log」为计数笔误，按 #816 与全部真实文件归档 17 个 .log。全部 22 个文件 sha256 与 #816 一致（5 个 report.json 的完整 sha256 见上，与 #816 前 8 位一致）。
- 本目录另有本 README.txt（非 .md）；归档目录 git 跟踪数 = 17 .log + 5 report.json + 1 README.txt = 23（其中 *.log 需 git add -f，.gitignore 第 9 行 *.log）。
- 未入库：mutation 目录的 report.md（report:m9:scenarios 生成的 report.md 已在仓库，m7/m8/m9-mutation 的 report.md 未入库，按卡要求）；未归档 scratch 中与本清单无关的临时文件（m9-reverify-delete-list.txt、m9-reverify-pre-status.txt、m9-reverify-untracked-*.txt、m9-reverify-run-smoke-shots/）。
