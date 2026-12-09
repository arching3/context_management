<!-- knowledge: {"status":"confirmed","checked":"{{TODAY}}","sources":["../../AGENTS.md","../../scripts/document-sync.cjs","../../scripts/memory.cjs"],"aliases":["memory maintenance"],"supersedes":[]} -->
# Memory Maintenance

## Read

1. [AGENTS.md](../../AGENTS.md) -> [INDEX](../INDEX.md) -> [current.json](../state/current.json) -> targeted originals.
2. Use [search and read](knowledge-search.md) instead of opening whole files. Logs and archives are read only for past evidence.
3. If a summary and an original disagree, the original and the latest user decision win.

## Write

- Put each fact in one original document and link to it elsewhere.
- Every document starts with a `<!-- knowledge: {...} -->` head comment: `status`, `checked`, `sources`, optional `aliases`, `supersedes`.
- Record fact vs. observation vs. assumption vs. unverified, with source and date.
- Update [current.md](../state/current.md) and [open-items.md](../state/open-items.md) when state changes; keep `current.json` consistent with them.

## Sync

```
node scripts/document-sync.cjs sync     # IDs, relations, index, hashes
node scripts/memory.cjs check           # budgets, staleness, state consistency
```

`sync` refreshes SHA-256 hashes only; it does not review meaning. When a source changes, re-read the dependent summary and update it by hand. Use `--refresh-all-hashes` only after you reviewed every change. Rerun `sync` if it exits with 3.

## Budgets

Defaults (UTF-8 bytes): `AGENTS.md` 6144, `docs/INDEX.md` 5120, `docs/state/current.md` 6144, `docs/state/current.json` 4096. Valid `id` and `references` are excluded, up to 64 KiB overhead. Move detail to linked documents rather than raising budgets.

## Git

The SQLite index in `.cache/` is per worktree and never merged. After a merge or branch switch, run `node scripts/documents.cjs rebuild`. Do not push without user approval.