# Persistence and alternate timelines
Local IndexedDB is primary. Store world metadata, active state, historical archive, snapshots, command-idempotency records, content manifest and branch metadata. The current command log supports idempotency; it is not a replayable command journal. Browser storage may be evicted; request persistent storage where supported and provide portable backups. No guarantee of permanent browser storage.

## Commit protocol
Validate command and expected revision; write state/events/idempotency record/checksum in one transaction; update head only on success. Keep previous valid recovery checkpoint. On startup validate schema, checksum and references; offer recovery without overwriting damaged source. One writer per timeline. Autosave at committed boundaries; manual export available.

## Archive
M0/M1 currently use a portable JSON envelope with format/hash/engine versions,
content manifest hash, canonical state checksum and a maximum 8 MiB UTF-8
import size. State schemas and references are validated before import; an
unknown engine/schema tuple is reported as incompatible before current-state
parsing. Unsupported archives do not receive M0 migration controls.

## History and branching
Periodic snapshots (proposed every ten years) plus major generational/era checkpoints. Snapshot retention configurable. Branching and replay are future capabilities: they require compatible rules and a complete replay log, which the current idempotency record does not provide. Historical encyclopedia alone is insufficient for playable reconstruction. Store lineage and fork revision. Export full world, single branch or scenario with required dependencies.

## Staging
M0 storage uses IndexedDB version 1. M1 upgrades to version 2 by adding only
the `legacyBackups` object store. Frozen M0 archives are validated by a
separate 0.1.0/schema-1 validator, then migrated into a newly derived
0.2.0/schema-2 world. The M0 head/checkpoints remain untouched and the original
archive is retained and exportable. New M1 head, source lineage and legacy
backup are committed atomically. Unsupported/corrupt records are never
silently rewritten; corrupt data permits only explicitly unverified raw export.
M1 implementation and test evidence are recorded in `docs/M1_TEST_PLAN.md`;
director acceptance completed on 2026-11-29. M2 and its design/test contract
were approved on 2026-11-29. Its scope adds a durable objective-event archive, direct
frozen M0-to-M2 and M1-to-M2 migration paths, and raw legacy export. Portable
export refuses above 8,388,608 UTF-8 bytes without partial output or
compression. Branching and historical selection remain M8 work. Later
migrations are versioned and require their own tests.

## 当前存储与步骤（M8）

数据库 `shinobi-chronicles-m8`。每条世界记录的键是 `<worldId>#<branchId>`。每个世界最多 4 个分支，每个分支最多 4 个命名快照和 3 个自动恢复点。旧版数据库只读保留。

以上文字中「分支属于未来工作」和 8 MiB 上限描述的是 M0–M2；M8 已提供分支、快照和压缩分享。

**保存**

1. 用该世界的内容校验完整状态，核对世界 ID 与时间戳。
2. 打开一个覆盖所有相关 store 的事务。
3. 读取当前头和分支。没有主线分支时创建它；指定的父分支必须存在。
4. 当前头已损坏时拒绝写入。
5. 当前 revision 与预期不同时，拒绝并返回冲突。
6. 把旧头存为恢复点，写分支和新头，只保留最近 3 个恢复点。
7. 事务完成后才向界面报告成功。

**打开**：读记录 → 校验格式、校验和、历史连续性和状态 → 取得该分支的写锁 → 显示。损坏的数据移入隔离区，仍可导出原始内容，不自动修改。

**导出**：读取并校验 → 生成信封 → 支持时用 gzip 压缩 → 检查文件 ≤16 MiB、解压后 ≤64 MiB → 下载。

**导入**：检查文件大小 → 流式解压并限制总量 → 解析 → 核对校验和与版本 → 需要时迁移 → 确认世界不存在 → 以 `main` 分支写入。任何一步失败都不写入。

M9 增加模组包存储、缺模组状态和内嵌模组的分享，见 [M9 设计](docs/M9_DESIGN.md) §8。
