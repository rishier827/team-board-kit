# Task guide

How this team writes a task. `/task` in Claude Code and the task-criteria workflow both follow it. Edit it freely:
`/board-setup update` never overwrites this file. Rules specific to the codebase (security, data, deploys) belong in
the repo's `CLAUDE.md`, which both also read.

## Understand

Read the code the request touches before writing a word: the files, modules, services, schemas and configuration it
involves. Search for what else uses what will change. Check for a duplicate:
`gh issue list --state open --search "<key words>"`. If one exists, say so and stop. If the request is too vague
to write criteria for, ask the one question that unblocks it (in `/task`), or write it as an open question (in the
criteria workflow).

## Draft

Title: a short statement of the change, under 70 characters. Body, in this order:

- `### Context`: why, and what happens today. Name files as `path:line`.
- `### Acceptance criteria`: 2–6 checkboxes. Each is a result someone can observe AND the way it is checked: a named
  test, a command or query, or a screen and what it shows. Never "works correctly", "handles errors", "is fast".
- `### Out of scope`: what this deliberately does not do.
- `### Test plan`: tests to add or change, and any manual check.
- `### Deploy impact`: what must be migrated, deployed or configured after merge, in order, or `none`.
- `### Pipeline`: these checkboxes, none ticked: `- [ ] CI checks pass`, `- [ ] Code review`, and
  `- [ ] Deployed after merge` when Deploy impact is not `none`.

Board fields: **Size** (XS < 1 h, S ≤ ½ day, M ≤ 2 days, L ≤ 1 week, XL = split it into sub-issues), **Priority**
(P0 = production broken, P1 = this week, P2 = later), **Status** (Ready when the criteria are settled, else Backlog).

## Kinds of work

- An **investigation** ("investigate", "find out", "why", "research", "check") answers questions. Its criteria are
  each question answered with evidence and a written conclusion on the issue. Fixing what it finds is Out of scope
  and becomes its own task.
- A **change** has criteria someone can verify after merge.

## Team rules

<!-- Add this team's own rules here: areas that always need their own criterion, naming, review habits. -->
