# World generation

> 分支 `claude/rebuild-game` 重写了实现。这份文档描述的是设计或旧实现，与新代码不同之处见 [重做说明](docs/REBUILD.md)。

Fixed original geography and supernatural laws; procedural founding families, clans, resources, relationships and knowledge. Seed and settings determine initial state within a compatible engine version. Proposed full scale: 5 regions, 40–60 provinces, 12–16 founding clans plus minor clans, 300–500 active NPCs initially. The shipped baseline since M5 is 1 region, 8 provinces, 4 clans, 6 settlements and 72 named characters. The full-scale numbers are test targets, not shipped capacity.

## Pipeline
Validate map adjacency and terrain → seed population and families → allocate resources and institutions → initialize knowledge and beliefs → simulate configurable prehistory using shared rules → validate invariants and viable starting opportunities → save checkpoint → choose protagonist. Proposed default 100 years prehistory after MVP; begin with shorter histories. Generation can be cancelled without corrupting existing saves.

## Scenarios
Warring Clans default; Founding, Golden Age and Collapse as alternative initial conditions or recoverable historical snapshots. Era transitions are emergent. Configurable seed, prehistory, hostility, knowledge and supernatural prevalence. No requirement that all factions be equally powerful. Reject invalid maps or impossible initialization, not legitimate asymmetric hardship.

## Tests
Same seed/settings/version yields same canonical hash; different seeds yield diversity; no dangling references, isolated mandatory travel routes or impossible starting resources. Record generator version and settings. Historical fast mode must disclose approximations and preserve core inheritance, ownership and causal rules.

## 当前生成步骤（M8）

任何一步失败或取消，都不写入存储。

1. 去掉种子两端空白，长度须为 1 至 128。
2. 起点年代只能是 0、60、120、180、240 个月，否则 `INVALID_HISTORICAL_START`。
3. 加载并校验内容包：8 省、6 定居点、18 条路线、72 个角色模板、4 家族、4 血脉、4 职业、16 技法。
4. 由种子、版本、起点和内容哈希派生世界 ID。
5. 模板按稳定 ID 排序，用随机流 `character.roster` 依次抽地点、资质、属性、目标。
6. 建立 4 个家族各 18 人、6 个办公室、6 个定居点各 1,000 人口、18 个资源账户，货币总量 144。
7. 关系、亲属和师徒初始为空，由之后的模拟形成。写 72 条初始化事件和一份创世合约。
8. 加入 2 个初始国家和 12 项知识（其中 4 项已知）；机构初始为空。再加入 4 处遗迹、4 件初始文物、4 只生物和 4 个灵界。
9. 前史不为 0 时，用真实引擎逐月推进，不做近似，也不因死亡暂停。
10. 完整校验，再一次性保存世界、档案和 `main` 分支。
11. 玩家可在起始月更换一次受控角色。

相同的种子、起点、内容和引擎版本必须得到相同哈希。

M9 在第 3 步之后应用模组集合，并要求集合先通过试建。M10 在第 7 步加入性格与初始资格，在第 11 步加入其余创建方式。

更大地图（40 至 60 省、300 至 500 人）和 100 年前史未排期。前提是先有新的性能依据：现有月推进中位数约 1 秒。
