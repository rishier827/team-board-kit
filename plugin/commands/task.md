---
description: Create a task on this team's board — acceptance criteria, test plan, deploy impact — and the branch that links it
argument-hint: "<what needs doing> [size] [priority] [@assignee] [parent #N]"
---

Turn a request into an issue on the team's board, written by the team's own rules. Typing `/task` is the request to
draft it; nothing is created before the author confirms. Ask in plain text, not AskUserQuestion.

**Request**: $ARGUMENTS — empty means ask what needs doing.

Settings: `.github/board.json` (board, columns, sizes, priorities, labels). Rules: `.github/board-kit/task-guide.md`
and the repo's `CLAUDE.md`. If `.github/board.json` is missing, say the kit isn't installed and suggest `/board-setup`.

1. **Understand** and **Draft** exactly as `task-guide.md` says (its "Understand", "Draft" and "Kinds of work"
   sections). Sizes and priorities are the ones in `board.json` (`sizes`, `priorities`; skip a field that is `null`).
2. **Confirm.** Show the title, body and fields, and ask whether to create it or what to change, and whether to start
   work now (create and push the branch). Wait for the answer.
3. **Create.** Repo: `board.json` `repo`, else this checkout's. Write the body to a temp file outside the repo, then:
   `gh issue create --repo <repo> --title "<title>" --body-file <file> [--label <size>] [--label <priority>] [--label <ready label>] [--assignee <login>]`
   - The ready label (`labels.ready`, default `ready`) when the criteria are settled; none for backlog. The board job
     copies these labels onto the board and removes the ready label. Plain repo access is enough.
   - If gh says a label is not found, create it once (`gh label create <name> --repo <repo> --color ededed`) and retry.
   - Parent: `gh api repos/<repo>/issues/<parent>/sub_issues -F sub_issue_id=<id>`, with
     `<id>` from `gh api repos/<repo>/issues/<number> --jq .id`.
4. **Branch.** `<type>/<number>-<short-slug>` (`feat/123-login-timeout`). If the author said start now and nothing
   uncommitted is in the way: `git switch -c <branch> origin/<default branch>` and `git push -u origin <branch>`; the
   push moves the card to the in-progress column. Otherwise print the two commands.
5. **Report.** The issue link, the labels set, and the branch.
