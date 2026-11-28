# Persistence and alternate timelines
Local IndexedDB primary. Store world metadata, active state, historical archive, snapshots, command journal, content manifest and branch metadata. Browser storage may be evicted; request persistent storage where supported and provide portable backups. No guarantee of permanent browser storage.

## Commit protocol
Validate command and expected revision; write state/events/journal/checksum in one transaction; update head only on success. Keep previous valid recovery checkpoint. On startup validate schema, checksum and references; offer recovery without overwriting damaged source. One writer per timeline. Autosave at committed boundaries; manual export available.

## Archive
Proposed compressed archive with manifest, versioned records, checksums, seed, RNG state, content hashes and timeline graph. Validate size, paths, decompression limits, schemas and references before import. Import into isolated temporary world, then commit. Missing mods produce explicit compatibility error; no silent deletion. Migration is versioned, tested and preserves original backup.

## History and branching
Periodic snapshots (proposed every ten years) plus major generational/era checkpoints. Snapshot retention configurable. Branch from recoverable revision, share immutable ancestor records and copy-on-write subsequent state. Original branch never changes. Replay between snapshots only with compatible rules and complete command journal. Historical encyclopedia alone is insufficient for playable reconstruction. Store lineage and fork revision. Export full world, single branch or scenario with required dependencies.

## Staging
M0 saves/export/import; M2 history; M5 migration/recovery validation; M8 checkpoints/branches and historical selection. Optional cloud later with explicit conflict resolution, not silent last-writer wins. Tests include interrupted transaction, corrupted archive, duplicate import, missing mod, old schema, branch isolation and replay hashes.
