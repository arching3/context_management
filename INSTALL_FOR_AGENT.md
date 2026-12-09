# Install Doc Memory (Instructions for AI Coding Agents)

You are an AI coding agent (Codex, Claude Code, Gemini CLI, Antigravity, ...). Follow these steps in order to install the doc memory system into a **target project**. `<source>` is this repository; `<target>` is the user's project root (the current working directory unless told otherwise).

## Rules

- Never overwrite existing project docs, `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, or `.gitignore`; merge non-destructively.
- Do not `git push`, commit, or modify files outside `<target>` unless the user asks. Do not install npm packages.
- Do not claim a check passed unless you ran it and saw the result. Report skipped checks.
- Single-project core only: do not create registries or per-product folders.

## Step 1: Preflight and environment check

Run in `<target>`:

```
node -v          # must be >= 22.5
rg --version     # ripgrep must be present
git status       # note uncommitted changes; do not discard them
```

Inspect (read only): `AGENTS.md`, `CLAUDE.md`, `GEMINI.md`, `README.md`, `docs/`, `scripts/`, `.gitignore`, `doc-memory.config.json`. Record what exists. If Node < 22.5 or `rg` is missing, stop and tell the user how to fix it.

## Step 2: Ask the user

Ask the user, in one message:

1. **Target language** for the generated docs and metadata (e.g. English, Korean, Japanese, Spanish). **Required** unless the user already stated it in their prompt. Do not guess.
2. Confirm how to integrate existing docs (link them from `docs/INDEX.md`; leave their content untouched). Skip the question if `docs/` does not exist.
3. Whether to install tool-specific skill entrypoints: `.claude/skills`, `.agents/skills`, `.agent/skills` (default: none; only the shared skill).
4. Optional: the project name (default: the folder name) and timezone (default: `UTC`, or the preset timezone).

Wait for the answers.

## Step 3: Vendor the core scripts

Create `<target>/scripts/` if needed. Copy these five files from `<source>/scripts/`:

`config.cjs`, `documents.cjs`, `knowledge.cjs`, `document-sync.cjs`, `memory.cjs`

If a same-named file already exists with different content, stop and ask the user. Ensure `.cache/` is listed in `<target>/.gitignore` (append the line if missing; create the file if absent).

## Step 4: Create `doc-memory.config.json`

Skip if one exists (offer to review it instead). Otherwise start from `<source>/templates/doc-memory.config.json`:

```json
{ "version": 1, "language": "en", "timezone": "UTC" }
```

- **English**: use the default above.
- **Korean**: `{ "version": 1, "language": "ko" }` (the preset sets timezone, statuses, date labels, and redirect headings; see `LANGUAGE_PRESETS` in `scripts/config.cjs`).
- **Any other language**: keep `"language"` as the ISO code and define the vocabulary explicitly. Example (Spanish):

```json
{
  "version": 1,
  "language": "es",
  "timezone": "Europe/Madrid",
  "statuses": {
    "valid": ["confirmado", "supuesto", "sin verificar", "obsoleto"],
    "deprecated": ["obsoleto"],
    "unmarked_label": "sin marcar"
  },
  "date_labels": ["Verificado", "Actualizado", "Fecha", "Checked", "Updated"],
  "history": {
    "redirect_heading_patterns": ["^# Redirigido\\s", "^# Redirect\\s"]
  }
}
```

`statuses.valid` are the values allowed in the `status` metadata field; `statuses.deprecated` is the subset treated as retired. `date_labels` are the words recognized before `YYYY-MM-DD` in prose. Use the same words in the docs you generate in Step 5. Validate with `node -e "JSON.parse(require('fs').readFileSync('doc-memory.config.json','utf8'))"`.

## Step 5: Scaffold or merge core docs

Templates are in `<source>/templates/`. Placeholders: replace `{{TODAY}}` with today's date (`YYYY-MM-DD`, in the configured timezone) and `{{PROJECT_NAME}}` with the project name. Templates intentionally contain no `id` or `references`; `sync` generates them.

**Localize**: translate all prose in the generated docs into the user's target language. Keep file names, commands, JSON keys, and the `<!-- knowledge: {...} -->` structure unchanged. In metadata, set `"status"` to a value from `statuses.valid` of the chosen language (translate `confirmed`), and use the localized date label in prose (e.g. `Updated:`).

For each item, create only if missing; if it exists, merge or skip:

| Template | Target | If target exists |
| --- | --- | --- |
| `AGENTS.section.md` | `AGENTS.md` | Append as a new section (skip if a "Document Memory" section already exists); never rewrite other content |
| `CLAUDE.md` | `CLAUDE.md` | Skip; optionally add the line `@./AGENTS.md` |
| `GEMINI.md` | `GEMINI.md` | Skip; optionally add the line `@./AGENTS.md` |
| `docs/INDEX.md` | `docs/INDEX.md` | Keep existing; add missing links to the memory docs |
| `docs/state/current.md` | `docs/state/current.md` | Skip |
| `docs/state/current.json` | `docs/state/current.json` | Skip |
| `docs/state/open-items.md` | `docs/state/open-items.md` | Skip |
| `docs/workflows/memory-maintenance.md` | same | Skip |
| `docs/workflows/knowledge-search.md` | same | Skip |

Then:

- Create `CLAUDE.md` / `GEMINI.md` wrappers only if missing and the user's tools need them.
- In `docs/INDEX.md`, list existing project docs (README, design docs, ADRs) under "Project documents" with one-line purposes. Do not edit those docs.
- Fill `current.md` and `current.json` (`summary`, `next`, `unknowns`) with real facts from the repository; mark anything unverified in `open-items.md`. Leave `source_sha256` values empty; sync fills them.
- Check budgets: `AGENTS.md` <= 6 KiB, `docs/INDEX.md` <= 5 KiB, `current.md` <= 6 KiB, `current.json` <= 4 KiB. If an existing `AGENTS.md` is already large, link to the section file rather than inlining more.

## Step 6: Install the shared skill

Copy `<source>/skills/doc-memory-cli/SKILL.md` to `<target>/skills/doc-memory-cli/SKILL.md` (skip if present). Only if the user requested entrypoints in Step 2, add a thin entrypoint in each chosen directory (`.claude/skills/doc-memory-cli/SKILL.md`, `.agents/skills/doc-memory-cli/SKILL.md`, `.agent/skills/doc-memory-cli/SKILL.md`): keep the same YAML frontmatter and a single line pointing to `skills/doc-memory-cli/SKILL.md` as the source of truth. Do not duplicate the body.

## Step 7: Dry run and initial sync

In `<target>`:

```
node scripts/knowledge.cjs doctor
node scripts/documents.cjs register --dry-run
```

Inspect the output: it must only touch Markdown docs you expect (no secrets, vendored, or generated directories). Fix problems first. Then:

```
node scripts/document-sync.cjs sync --refresh-all-hashes
```

Exit codes: 0 ok, 1 refused (read the message, fix, retry), 2 usage/lock/runtime error, 3 partial (rerun `sync`). `--refresh-all-hashes` is acceptable here only because you just wrote `current.*` yourself.

## Step 8: Verification gate and report

```
node scripts/document-sync.cjs check
node scripts/memory.cjs check
node scripts/knowledge.cjs search <a word from INDEX.md>
git diff --check
```

All must succeed (search must return a hit). Fix and rerun on failure; do not hide failures. Legacy documents lacking metadata may produce warnings: list them, do not mass-edit them.

Final report to the user:

- Files created, updated (with how they were merged), and skipped.
- Chosen language and config.
- Result of each verification command (or "not run" with reason).
- Remaining legacy warnings and open items.
- Reminder that nothing was committed or pushed; leave that to the user.