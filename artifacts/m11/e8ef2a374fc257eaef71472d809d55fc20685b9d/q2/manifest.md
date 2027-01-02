# M11 smoke report

- generatedAt: 2026-12-31T04:56:07.965Z
- browserPath: /Applications/Brave Browser.app/Contents/MacOS/Brave Browser
- outDir: /Users/panyeung/Projects/ShinobiSim/.worktrees/m11-int/artifacts/m11/e8ef2a374fc257eaef71472d809d55fc20685b9d/q2
- selected: B01, B02, B03, B04, B05, B06, B07, B08, B09, B10, B11, B12, B13, B14, B15, B16, B17, B18, B19, B20, B21, B22, B23, B24, B25, B26
- ledger: 30 intents (27 ordinary + 3 developer), 12 manage ops, 9 session behaviours

| ID | 标题 | 来源 | viewports | driver | result | 断言 |
|---|---|---|---|---|---|---|
| B01 | 新建生涯与天下，选职业 | natural | 1280x900, 390x844, 768x1024 | implemented | PASS | 8/8 |
| B02 | 修行一次并推进到完成 | natural | 1280x900, 390x844 | implemented | PASS | 9/9 |
| B03 | 地图选目的地并旅行到达 | natural | 1280x900, 390x844, 768x1024 | implemented | PASS | 12/12 |
| B04 | 接受合约并到终态 | natural | 1280x900, 390x844 | implemented | PASS | 10/10 |
| B05 | 发合约再撤销；转移资源 | natural | 1280x900, 390x844 | implemented | PASS | 16/16 |
| B06 | 第 0 月看交锋；之后切磋一次 | natural | 1280x900, 390x844 | implemented | PASS | 11/11 |
| B07 | 小队交锋 | natural, staged | 1280x900, 390x844 | implemented | PASS | 8/8 |
| B08 | 保存 → 刷新 → 继续 → 导出 → 新 profile 导入 | natural | 1280x900, 390x844, 768x1024 | implemented | PASS | 14/14 |
| B09 | 主角死亡 | sandbox, staged | 1280x900, 390x844 | implemented | PASS | 12/12 |
| B10 | 传授；俘虏的逃脱与释放 | natural, staged | 1280x900, 390x844 | implemented | PASS | 21/21 |
| B11 | 授权与撤销 | natural | 1280x900, 390x844 | implemented | PASS | 11/11 |
| B12 | 建机构、研究、建村 | natural | 1280x900, 390x844, 768x1024 | implemented | PASS | 10/10 |
| B13 | 宣战到议和 | natural, staged | 1280x900, 390x844 | implemented | PASS | 10/10 |
| B14 | 标准世界起点月选人并探索遗迹 | natural | 1280x900, 390x844 | implemented | PASS | 12/12 |
| B15 | 其余六种秘境操作 | natural, staged | 1280x900, 390x844 | implemented | PASS | 12/12 |
| B16 | 历史起点新建，中途取消，再完成一次 | natural | 1280x900, 390x844 | implemented | PASS | 21/21 |
| B17 | 快照与分支全流程 | natural | 1280x900, 390x844 | implemented | PASS | 7/7 |
| B18 | Legends 六类 | natural | 1280x900, 390x844 | implemented | PASS | 7/7 |
| B19 | 模组：坏包拒绝、安装、场景新建、推进、存读 | staged | 1280x900, 390x844 | implemented | PASS | 4/4 |
| B20 | 缺模组的新 profile 导入，再装包重试 | staged | 1280x900, 390x844 | implemented | PASS | 8/8 |
| B21 | 在每种玩法打开对方专属页 | natural | 1280x900, 390x844 | implemented | PASS | 17/17 |
| B22 | 传记、编年史筛选翻页、情报、风物志 | natural | 1280x900, 390x844 | implemented | PASS | 19/19 |
| B23 | 开发者页：出生、焦点、寿命 | natural | 1280x900, 390x844 | implemented | PASS | 22/22 |
| B24 | 长推进 | natural | 1280x900, 390x844 | implemented | PASS | 6/6 |
| B25 | 两标签页锁；换引擎；worker 崩溃；块加载失败 | fault-injection | 1280x900, 390x844 | implemented | PASS | 22/22 |
| B26 | M6 导出超限 | staged | 1280x900, 390x844 | implemented | PASS | 9/9 |


smoke:m11 PASS 26 FAIL 0
