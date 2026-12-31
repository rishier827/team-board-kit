# Setup

`/board-setup` does all of this with you. This page is the same steps by hand, and the reference for the pieces
`/board-setup` cannot do for you (tokens, secrets, Google Chat).

## 1. Settings

Write `.github/board.json`. Only `project` is required; everything else has a default:

```json
{
  "project": { "owner": "acme", "ownerType": "organization", "number": 7 },
  "statuses": { "review": "Review", "changesRequested": null },
  "fields": { "priority": null },
  "summary": { "slotUtc": "07:30", "weekdaysOnly": true }
}
```

| Key | Default | Meaning |
|---|---|---|
| `project.owner` / `ownerType` / `number` | — / `organization` / — | The board: `github.com/orgs/<owner>/projects/<number>` or `github.com/users/<owner>/projects/<number>` (`"user"`) |
| `repo` | the repo the workflow runs in | Where tasks are filed |
| `statuses.backlog` … `done` | Backlog, Ready, In progress, Change requested, In review, Done | The board's column names. `changesRequested: null` if the board has no such column |
| `fields.status` / `size` / `priority` | Status / Size / Priority | Single-select fields; `size` / `priority` `null` if absent |
| `sizes`, `priorities` | XS…XL, P0…P2 | The options of those fields |
| `labels.ready` / `needsCriteria` / `fromChat` | ready / needs-criteria / from-chat | Labels the kit uses |
| `summary.slotUtc`, `weekdaysOnly` | 14:30, true | When the summary posts (UTC: the local time shifts by an hour when the clocks change) |
| `summary.staleReviewDays`, `maxLines`, `maxPostChars` | 3, 12, 3500 | ⚠ from this many days in review; lines per section; characters per Chat message |
| `claude.model` | claude-sonnet-5-5 | Model for the criteria and the summary's note |

## 2. Install the files

```
node plugin/scripts/install.mjs --target <repo> --config <settings.json> [--hook] [--dry-run]
node plugin/scripts/install.mjs --target <repo> --update                    # later, for a newer kit
```

Commit, open a PR, merge. The workflows run from the default branch.

## 3. GitHub

### `BOARD_TOKEN` (repository secret)

A fine-grained personal access token (Settings → Developer settings → Fine-grained tokens):

- **Resource owner:** the board's owner (the org, or the user for a personal board).
- **Repository access:** the repos whose issues are on the board.
- **Repository permissions:** Issues and Pull requests: Read-only.
- **Organization permissions** (org board) or **Account permissions** (user board): Projects: Read and write.

An org may require an owner to approve it (org Settings → Personal access tokens → Pending requests). Changing its
permissions later sends it back for approval; its value stays the same. Board changes are made under the token
owner's name, so a machine account keeps them apart from a person's.

### Claude

`CLAUDE_CODE_OAUTH_TOKEN` (run `claude setup-token`) **or** `ANTHROPIC_API_KEY`, as a repository secret. Used by
the criteria workflow and the summary's note. The workflows use the built-in `GITHUB_TOKEN`, so the Claude GitHub
App is not required.

### The board's own workflows

Board → ⋯ → Workflows: turn on **Item closed** (sets Done) and **Pull request merged**; **Auto-add to project** for
the repo is recommended. The kit adds what those can't see (branches, review states, labels).

### Branch protection

The kit's checks never block merges. If your plan has branch protection, nothing changes.

## 4. Google Chat (optional)

### The app (once per Google Workspace)

A Workspace can only use a Chat app registered inside it, so each company deploys its own copy. Several teams in
one Workspace share it: each Chat space is mapped to its own repo and board.

1. **GitHub token for the app.** Like `BOARD_TOKEN`, but **Issues: Read and write** (it creates issues) on every repo
   it files into. It can be the same token as `BOARD_TOKEN` if you widen that one; then renew both copies together.
2. **Apps Script.** script.google.com → New project. Project Settings → tick *Show appsscript.json*. Paste
   `chat-app/appsscript.json`, `chat-app/Code.js` (into `Code.gs`) and `chat-app/Parse.js` (into a new script
   `Parse`). Save.
3. **Script properties** (Project Settings):
   - `GITHUB_TOKEN`: the token from step 1.
   - `ALLOWED_DOMAIN`: your Workspace email domain, e.g. `example.com`.
   - `TEAM`: `{"Ana Silva": "ana-gh", "users/1084…": "ben-gh"}`: Chat display name (or Chat user ID) → GitHub login,
     for everyone who can be assigned.
   - `SPACES`: one entry per team space (add the space ID in step 6):
     ```json
     {"spaces/AAAA…": {"repo": "acme/app", "project": {"owner": "acme", "number": 7},
                       "statuses": {"backlog": "Todo"}, "fields": {"priority": null}}}
     ```
4. **Google Cloud.** console.cloud.google.com → new project → Google Auth Platform → app name, support email,
   Audience **Internal**. Back in Apps Script: Project Settings → Change project → the Cloud project **number**.
   Deploy → Test deployments → copy the **Head deployment ID**. Run `onRemovedFromSpace` once from the editor and
   allow "Connect to an external service".
5. **Register.** Cloud console → enable **Google Chat API** → Manage → Configuration: name, avatar URL,
   description; Interactive features on; *Join spaces and group conversations*; Connection: **Apps Script**, the
   deployment ID; Visibility: the people or groups who use it. If it says apps aren't allowed, a Workspace admin
   allows internal Chat apps (Admin console → Apps → Google Workspace → Google Chat → Chat apps).
6. **The team's space.** Create it, add people and the app. Its URL ends in `/room/<ID>` or `/space/<ID>`: add
   `spaces/<ID>` to `SPACES`. Mention the app with `hello`: it should answer with the format.

The head deployment runs the latest saved code: to update, paste the new `Code.js` and `Parse.js` (both together).

### Per team (each space)

- **Webhook** for the summary and "criteria drafted" messages: space → Apps & integrations → Webhooks → add →
  copy the link → repository secret `GOOGLE_CHAT_WEBHOOK`. Treat it like a password.
- **Tags** in the summary: in the space, `@App ids @Person @Person …` lists Chat IDs and prints entries for
  everyone on `TEAM`. Merge them into the repository **variable** `CHAT_PEOPLE` (`{"ana-gh": "users/1084…"}`).

## 5. Try it

1. Actions → **Board summary** → Run workflow with *dry run*: the message appears in the log.
2. Push a branch named after a Ready issue (`feat/12-try`): its card moves to In progress.
3. Add the `needs-criteria` label to an issue: Claude drafts its sections within a few minutes.
4. In Chat: `@App Try the kit | XS | me` and a line of description.

## Troubleshooting

| Symptom | Cause |
|---|---|
| Board job: "Resource not accessible by personal access token" | `BOARD_TOKEN` lacks Projects read/write, has the wrong resource owner, or awaits approval |
| Board job: "Board … not found" | `project.owner` / `ownerType` / `number` don't match the board |
| A card never moves | The branch names no issue and the PR has no `Closes #N`; or the card is in a column `board.json` doesn't map |
| Summary leaves cards out | Cards from repos `BOARD_TOKEN` can't read; widen its repository access |
| Chat: no reply in the space | The mention was plain text: pick the app from the `@` list |
| Chat: "This space isn't set up for tasks" | Add the space to `SPACES` |
