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
