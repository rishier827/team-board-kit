// team-board-kit: the team's settings (.github/board.json), with defaults filled in and checked.
// Every other script reads its board, columns, fields and labels from here, never from constants.

import fs from "node:fs";

export const KIT_VERSION = "0.1.0";

/** The roles the kit moves cards between. Each maps to the name of a column on the team's board. */
export const STATUS_ROLES = ["backlog", "ready", "inProgress", "changesRequested", "review", "done"];

export const DEFAULTS = {
  version: 1,
  // project.owner: the org or user that owns the board; ownerType: "organization" or "user".
  project: { owner: "", ownerType: "organization", number: 0 },
  // The repo tasks are filed in. Empty: the repo the workflow runs in.
  repo: "",
  statuses: {
    backlog: "Backlog",
    ready: "Ready",
    inProgress: "In progress",
    // null when the board has no such column: a review asking for changes then leaves the card in review.
    changesRequested: "Change requested",
    review: "In review",
    done: "Done",
  },
  // Single-select fields on the board. status is required; size and priority are null when the board has none.
  fields: { status: "Status", size: "Size", priority: "Priority" },
  sizes: ["XS", "S", "M", "L", "XL"],
  priorities: ["P0", "P1", "P2"],
  labels: { ready: "ready", needsCriteria: "needs-criteria", fromChat: "from-chat" },
  summary: { slotUtc: "14:30", weekdaysOnly: true, staleReviewDays: 3, maxLines: 12, maxPostChars: 3500 },
  claude: { model: "claude-sonnet-5-5" },
};

const isObj = (v) => v != null && typeof v === "object" && !Array.isArray(v);

function merge(base, over) {
  if (!isObj(over)) return over === undefined ? base : over;
  const out = { ...base };
  for (const [k, v] of Object.entries(over)) out[k] = isObj(base?.[k]) && isObj(v) ? merge(base[k], v) : v;
  return out;
}

/** Settings with defaults filled in, or an Error naming every problem. Pure: tested without files. */
export function resolveConfig(raw) {
  const c = merge(DEFAULTS, raw ?? {});
  const problems = [];
  if (!c.project?.owner) problems.push("project.owner is empty (the org or user that owns the board)");
  if (!["organization", "user"].includes(c.project?.ownerType)) problems.push('project.ownerType must be "organization" or "user"');
  if (!Number.isInteger(c.project?.number) || c.project.number <= 0) problems.push("project.number must be the board's number (a whole number)");
  if (c.repo && !/^[\w.-]+\/[\w.-]+$/.test(c.repo)) problems.push('repo must look like "owner/name"');
  for (const role of STATUS_ROLES) {
    const name = c.statuses?.[role];
    if (role === "changesRequested" && name === null) continue;
    if (typeof name !== "string" || !name.trim()) problems.push(`statuses.${role} must name a column on the board`);
  }
  if (typeof c.fields?.status !== "string" || !c.fields.status.trim()) problems.push("fields.status must name the board's status field");
  if (!/^\d{1,2}:\d{2}$/.test(c.summary?.slotUtc ?? "")) problems.push('summary.slotUtc must be "HH:MM" (UTC)');
  if (problems.length) throw new Error(`.github/board.json: ${problems.join("; ")}`);
  return c;
}

/** Settings from a file (default .github/board.json in the checkout). */
export function loadConfig(path = `${process.env.GITHUB_WORKSPACE ?? "."}/.github/board.json`) {
  return resolveConfig(JSON.parse(fs.readFileSync(path, "utf8")));
}

/** The slot as {hour, minute}. */
export function slotOf(c) {
  const [hour, minute] = c.summary.slotUtc.split(":").map(Number);
  return { hour, minute };
}

/** The GraphQL root for the board's owner: `organization(login:)` or `user(login:)`. */
export function ownerRoot(c) {
  return c.project.ownerType === "user" ? "user" : "organization";
}
