# Using the board

Every piece of work is an issue on the team's board, written with acceptance criteria. Cards move by themselves as
branches and pull requests move. The only step a person takes on the board is moving a checked task to Ready.

Column names below are the defaults; your team's may differ.

## Create a task

| Way | How | Acceptance criteria |
|---|---|---|
| Google Chat | In the team's space: `@App task name \| size \| assignee`, a description on the lines below | Claude drafts them on GitHub a few minutes later |
| Claude Code | `/task`, then describe the work | Claude drafts them; you confirm before anything is created |
| GitHub | Issues → New issue → **Task** | You write them in the form |

### Google Chat

```
@App Fix the login timeout | S | @Ana Silva | P1
The session drops after 5 minutes, only on Safari.
Find the cause and fix it; leave the remember-me option as it is.
```

- **First line:** task name (becomes the title) `|` size `|` assignee (an @mention, a name on the team list, `me`,
  or `-` for nobody), optionally `|` priority.
- **Lines below:** what you want and why. Claude drafts the criteria from them; a sentence or two keeps the draft
  on target. Shift+Enter starts a new line.
- The mention must be the app picked from the `@` list (a chip), or the app never sees the message.

The app replies in the thread with the issue link. A few minutes later "Criteria drafted for #N" arrives in the same
thread. Check the criteria on the issue, then move the card to **Ready**.

**Correct a draft:** `@App redo #N <what you meant>` in the thread. Claude drafts again from your note. It works on
tasks filed from Chat, for people on the team list.

**What Claude keeps:** your title, the kind of work (an investigation stays an investigation; fixes become their own
tasks) and the scope.

**Screenshots** don't reach GitHub: drag them onto the issue. Claude drafts from the words.

## How a card moves

| You do | Card moves to |
|---|---|
| Check the criteria and move the card | Ready (by hand) |
| Push a branch named after the issue | In progress |
| Open the pull request, or mark a draft ready | In review |
| A reviewer requests changes | Change requested |
| Push fixes and re-request review | In review |
| Merge the pull request | Done; the issue closes |

Two things link work to its card:

1. **The branch name**: `<type>/<issue>-<short-name>`, e.g. `feat/123-login-timeout` or `fix/7`. GitHub's own
   *Create a branch* button on an issue (`123-login-timeout`) works too.
2. **`Closes #<issue>` in the pull request description**: this carries the card to Done on merge. A pull request
   without it gets one comment saying so; write `No task` in the description for work without an issue.

Types: `feat`, `fix`, `perf`, `refactor`, `docs`, `test`, `chore`.

## Acceptance criteria

Each criterion is a result someone can observe, plus how it is checked (a test, a command, a screen). "Works
correctly" is not a criterion. The team's own rules are in `.github/board-kit/task-guide.md`.

## The daily summary

Each working day the Chat space gets: what was done since the last summary, what is in review (⚠ after a few days),
what is in progress, and assigned tasks not picked up yet, with Claude's few lines on what to chase. People are
tagged by their Chat accounts.

## Troubleshooting

| You see | Do |
|---|---|
| No reply from the app | Pick the app from the `@` list so it becomes a chip |
| "Expected 3 or 4 parts separated by \|" | First line: `name \| size \| assignee` |
| "… is not on the team list" | Use `-`, or ask whoever runs the app to add them |
| "This space isn't set up for tasks" | Ask whoever runs the app to add the space |
| "Couldn't draft criteria" | Write them on the issue, or send the redo again |
| A card doesn't move | Name the branch after the issue, or add `Closes #N` to the pull request |
