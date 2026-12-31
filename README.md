# team-board-kit

Board automation for any team on GitHub Projects, in any language or stack:

- **Cards move by themselves.** A branch named after an issue moves its card to In progress; the pull request
  moves it to In review (and Changes requested and back); merging files it as Done.
- **Tasks have acceptance criteria.** `/task` in Claude Code drafts one with the team's rules. Tasks filed from
  Google Chat get theirs drafted by Claude on GitHub, and `redo #N <note>` corrects a draft.
- **Tasks from Google Chat.** `@App Fix the login timeout | S | @Ana` files the issue on the board, with the lines
  under it as the description.
- **A daily summary in Chat.** Done, in review (with days waiting), in progress, and assigned tasks not picked up,
  with Claude's few lines on what to chase, tagging people by their Chat accounts.

Each team keeps its own board, column names, sizes, schedule and rules, all in one settings file
(`.github/board.json`). Nothing here is tied to one org: every org runs its own token and, for Chat, its own Apps
Script deployment.

## Install

In Claude Code, in the team's repo:

```
/plugin marketplace add <path or URL of this repo>
/plugin install team-board-kit@team-board-kit
/board-setup
```

`/board-setup` asks for the board, maps its columns, writes `.github/board.json`, copies the workflows and scripts in,
opens a PR, and walks the team through the token, secrets and Chat. Later, `/board-setup update` brings a newer kit
into the repo without touching the team's settings or rules.

Without Claude Code: `node plugin/scripts/install.mjs --target <repo> --config <settings.json>` (see
[docs/SETUP.md](docs/SETUP.md)).

## What lands in a team's repo

| Path | Owner | What |
|---|---|---|
| `.github/board.json` | team | Board, columns, fields, sizes, labels, summary time |
| `.github/board-kit/task-guide.md` | team | How this team writes a task; read by `/task` and the criteria workflow |
| `.github/board-kit/*.mjs`, `VERSION` | kit | The logic, replaced on update |
| `.github/workflows/board-status.yml`, `task-criteria.yml`, `board-summary.yml` | kit | Replaced on update |
| `.github/ISSUE_TEMPLATE/task.yml` | team | The Task issue form (written once) |
| `.githooks/board-branch-check` | team | Optional: warns when a pushed branch names no issue |

## Repo layout

```
plugin/                 the Claude Code plugin: commands, installer, templates copied into a team's repo
chat-app/               the Google Chat app (Apps Script): one deployment per Google Workspace
docs/                   SETUP.md (install by hand, tokens, Chat), USER-GUIDE.md (for the people on a team)
test/                   node --test, no dependencies
```

`npm test` runs the tests (Node 20+).

## License

[MIT](LICENSE)
