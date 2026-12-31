# Changelog

## 0.1.0

First version, generalised from one team's setup:

- Board moves from branches, pull requests and reviews, by column role (board.json maps roles to the team's names).
- Size, priority and ready labels filled onto the board (empty fields only); one comment on unlinked pull requests.
- Claude-drafted acceptance criteria on the `needs-criteria` label, following the team's task guide; corrections from
  Chat (`redo`) override earlier drafts; a run that wrote nothing fails.
- Daily Chat summary with Claude's note on what to chase; counted between schedule slots; tags people via
  `CHAT_PEOPLE`; long posts split; typed tag markup defused.
- Google Chat app for any number of spaces per Workspace (`SPACES`), each with its own repo, board, columns and sizes.
- `/board-setup` (install and update) and `/task` for Claude Code; a dependency-free installer.
