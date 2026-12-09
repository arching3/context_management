## Document Memory

This repository uses a local, zero-dependency document memory (Node.js 22.5+ and `rg`). Read in layers and stop as soon as you have enough context.

1. Resume: [docs/INDEX.md](docs/INDEX.md) -> [docs/state/current.json](docs/state/current.json) -> only the originals the task needs. Read logs and archives only when past evidence is required.
2. Search before opening files: `node scripts/knowledge.cjs search <keywords>`, then `node scripts/knowledge.cjs read <doc_ID|path.md> --section "<heading>"`.
3. Facts vs. assumptions: mark each document `confirmed`, `assumption`, `unverified`, or `deprecated` in its head `<!-- knowledge: {...} -->` comment, with sources and a checked date. Unmeasured is not zero and not success.
4. After creating or editing docs: `node scripts/document-sync.cjs sync`, then `node scripts/memory.cjs check`.
5. Keep entry files small: `AGENTS.md` <= 6 KiB, `docs/INDEX.md` <= 5 KiB, `docs/state/current.md` <= 6 KiB, `docs/state/current.json` <= 4 KiB.
6. Never edit `.cache/` by hand; the SQLite index is regenerable per worktree and is rebuilt after a Git merge.
7. Never commit secrets, credentials, or personal data. Do not push without explicit user approval.

Details: [memory maintenance](docs/workflows/memory-maintenance.md), [knowledge search](docs/workflows/knowledge-search.md), open questions in [open items](docs/state/open-items.md).