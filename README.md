# Doc Memory: Local Context Management for AI Coding Agents

A zero-dependency, single-project document memory for AI coding agents (Codex, Claude Code, Gemini CLI, Antigravity, and others). It keeps project knowledge in plain Markdown, indexes it in a local SQLite database, and lets agents resume work by reading a small, layered set of files instead of the whole repository.

## Features

- **Layered reading**: `AGENTS.md` -> `docs/INDEX.md` -> `docs/state/current.json` -> targeted originals.
- **Search and section reads** with `rg` plus a derived SQLite index, with size caps.
- **Metadata contract**: a head `<!-- knowledge: {...} -->` comment (status, checked date, sources, aliases).
- **Stable IDs and typed relations** (`doc_<uuid>`, `based_on`, `supersedes`, `links_to`).
- **Staleness detection** with SHA-256 hashes and context byte budgets.
- **Localizable**: English and Korean presets; custom statuses and date labels for any language.
- **No npm dependencies, no external APIs, no background servers.**

## Prerequisites

- Node.js >= 22.5 (uses built-in `node:sqlite`)
- [ripgrep](https://github.com/BurntSushi/ripgrep) (`rg`) on `PATH`
- Git (recommended)

## Quick start

Open your project in your AI coding agent and paste:

```
Install the doc memory system into this repository. Read and follow
<path-or-URL-to-this-repo>/INSTALL_FOR_AGENT.md step by step.
Ask me for my preferred document language first. Do not overwrite existing docs and do not push.
```

The agent vendors the five scripts into your project's `scripts/`, writes `doc-memory.config.json`, scaffolds or merges the docs, installs a shared skill, and verifies the result.

## Commands

```
node scripts/knowledge.cjs doctor | search | read | audit
node scripts/documents.cjs register | rebuild | check | show | relations | query
node scripts/document-sync.cjs sync | check
node scripts/memory.cjs check | sync
```

See [skills/doc-memory-cli/SKILL.md](skills/doc-memory-cli/SKILL.md) for usage and exit codes.

## Configuration

Optional `doc-memory.config.json` at the repository root (see [templates/doc-memory.config.json](templates/doc-memory.config.json)):

```json
{ "version": 1, "language": "en", "timezone": "UTC" }
```

Built-in `language` presets: `en`, `ko`. Override `statuses`, `date_labels`, `history`, `paths`, `audit`, and `budgets` as needed. `DOC_MEMORY_DB` overrides the database path (default `.cache/documents.sqlite`).

## Documentation

- [ARCHITECTURE.md](ARCHITECTURE.md): memory model and design principles
- [INSTALL_FOR_AGENT.md](INSTALL_FOR_AGENT.md): agent installation spec
- [templates/](templates/): starter files copied into target projects

## License

MIT. See [LICENSE](LICENSE).