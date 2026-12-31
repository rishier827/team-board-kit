// team-board-kit: moves a task's card on the team's board as its branch and pull request move.
// Run by .github/workflows/board-status.yml through actions/github-script. Settings: .github/board.json.
//
//   branch <type>/<issue>-… or <issue>-… pushed, or PR opened as draft  -> inProgress (from backlog/ready)
//   PR that closes the issue opened or marked ready                       -> review
//   review requesting changes                                             -> changesRequested (if the board has it)
//   review requested again after that                                     -> review
//   label <size> / <priority> on an issue                                  -> Size / Priority (empty fields only)
//   label `ready` on a new task                                           -> ready
//   PR linked to no task                                                  -> one comment saying how to link it
// The board's own "Item closed" automation files a card as Done when its issue closes.
//
// Rules work on ROLES (backlog, ready, …); board.json maps each role to the team's column name.
// A card in a column the kit does not know is never moved.

import { ownerRoot } from "./config.mjs";

/** `feat/123-short-name`, `fix/123`, or `123-short-name` (GitHub's "Create a branch") names issue 123. */
export function issueFromBranch(branch) {
  const m = /^(?:[a-z0-9._-]+\/)?(\d+)(?:-|$)/i.exec(branch ?? "");
  return m ? Number(m[1]) : null;
}

/** Board fields a set of label names asks for. The last size or priority wins. */
export function fieldsFromLabels(names, c) {
  const out = { size: null, priority: null, ready: false };
  const sizes = c.fields.size ? c.sizes : [];
  const priorities = c.fields.priority ? c.priorities : [];
  for (const raw of names ?? []) {
    const n = String(raw).trim();
    const size = sizes.find((s) => s.toLowerCase() === n.toLowerCase());
    const priority = priorities.find((p) => p.toLowerCase() === n.toLowerCase());
    if (size) out.size = size;
    else if (priority) out.priority = priority;
    else if (n.toLowerCase() === c.labels.ready.toLowerCase()) out.ready = true;
  }
  return out;
}

/** A ready PR with no closing reference that has not said "No task" gets one nudge. Drafts and bots are skipped. */
export function needsTaskNudge({ closingIssues, body, draft, author }) {
  if (draft) return false;
  if (/\[bot\]$/.test(author ?? "")) return false;
  if ((closingIssues ?? []).length > 0) return false;
  return !/^\s*no task\b/im.test(body ?? "");
}

export const NUDGE_MARKER = "<!-- board-kit:no-task -->";

/** The role an event asks for, or null. */
export function targetForEvent(event, c) {
  switch (event.name) {
    case "create":
      return event.refType === "branch" ? "inProgress" : null;
    case "pull_request":
      if (event.action === "converted_to_draft") return "inProgress";
      if (event.action === "review_requested") return event.draft ? null : "review";
      if (["opened", "reopened", "ready_for_review"].includes(event.action)) return event.draft ? "inProgress" : "review";
      return null;
    case "pull_request_review":
      return event.reviewState === "changes_requested" && c.statuses.changesRequested ? "changesRequested" : null;
    default:
      return null;
  }
}

/** The role of a column name on this board: a role, null for no status, or "other" for a column the kit doesn't know. */
export function roleOf(name, c) {
  if (name == null) return null;
  for (const [role, col] of Object.entries(c.statuses)) if (col && col.toLowerCase() === String(name).toLowerCase()) return role;
  return "other";
}

/**
 * Whether a card whose column has role `current` may move to `target`. Done and unknown columns are never moved.
 * In progress never pulls a card back out of review, except a PR going back to draft.
 */
export function mayMove(current, target, { backToDraft = false, reRequested = false } = {}) {
  if (!target || current === target) return false;
  if (current === "done" || current === "other") return false;
  if (reRequested) return target === "review" && current === "changesRequested";
  if (target === "inProgress") return current == null || current === "backlog" || current === "ready" || backToDraft;
  if (target === "changesRequested") return current === "review" || current === "inProgress";
  return true;
}

const itemsQuery = `query($owner: String!, $repo: String!, $number: Int!, $status: String!, $size: String!, $priority: String!) {
  repository(owner: $owner, name: $repo) {
    issue(number: $number) {
      id
      state
      projectItems(first: 20) {
        nodes {
          id
          project { id }
          status: fieldValueByName(name: $status) { ... on ProjectV2ItemFieldSingleSelectValue { name } }
          size: fieldValueByName(name: $size) { ... on ProjectV2ItemFieldSingleSelectValue { name } }
          priority: fieldValueByName(name: $priority) { ... on ProjectV2ItemFieldSingleSelectValue { name } }
        }
      }
    }
  }
}`;

const fieldsQuery = (c) => `query($owner: String!, $number: Int!) {
  ${ownerRoot(c)}(login: $owner) {
    projectV2(number: $number) {
      id
      url
      fields(first: 50) { nodes { ... on ProjectV2SingleSelectField { id name options { id name } } } }
    }
  }
}`;

const ADD_ITEM = `mutation($project: ID!, $content: ID!) {
  addProjectV2ItemById(input: { projectId: $project, contentId: $content }) { item { id } }
}`;

const SET_FIELD = `mutation($project: ID!, $item: ID!, $field: ID!, $option: String!) {
  updateProjectV2ItemFieldValue(input: {
    projectId: $project, itemId: $item, fieldId: $field, value: { singleSelectOptionId: $option }
  }) { projectV2Item { id } }
}`;

/** The board, its single-select fields, and a setter. */
async function loadBoard(github, c, core) {
  const res = await github.graphql(fieldsQuery(c), { owner: c.project.owner, number: c.project.number });
  const proj = res[ownerRoot(c)]?.projectV2;
  if (!proj) throw new Error(`Board ${c.project.owner}/${c.project.number} not found or not readable with BOARD_TOKEN.`);
  const field = (name) => (name ? proj.fields.nodes.find((f) => f && f.name.toLowerCase() === name.toLowerCase()) : null);
  const set = async (itemId, fieldName, value, number) => {
    const f = field(fieldName);
    const option = f?.options.find((o) => o.name.toLowerCase() === String(value).toLowerCase());
    if (!option) return core.warning(`The board has no ${fieldName} "${value}".`);
    await github.graphql(SET_FIELD, { project: proj.id, item: itemId, field: f.id, option: option.id });
    core.info(`#${number}: ${fieldName} → ${option.name}.`);
  };
  return { proj, set };
}

async function itemOf(github, c, owner, repo, number, projectId) {
  const res = await github.graphql(itemsQuery, {
    owner,
    repo,
    number,
    status: c.fields.status,
    size: c.fields.size || c.fields.status,
    priority: c.fields.priority || c.fields.status,
  });
  const issue = res.repository?.issue;
  if (!issue) return null;
  const item = issue.projectItems.nodes.find((i) => i.project.id === projectId) ?? null;
  return { issue, item };
}

/** Entry point. `github` uses BOARD_TOKEN; `repoApi` uses GITHUB_TOKEN (comments, labels, as github-actions[bot]). */
export async function run({ github, repoApi, context, core, config: c }) {
  const p = context.payload;
  if (context.eventName === "issues") return syncLabels({ github, repoApi, context, core, c });

  const event = { name: context.eventName, action: p.action, draft: p.pull_request?.draft, reviewState: p.review?.state, refType: p.ref_type };
  const target = targetForEvent(event, c);
  if (!target) return core.info(`No board move for ${event.name}/${event.action ?? ""}.`);

  let closingIssues = null;
  try {
    await moveCards();
  } finally {
    if (closingIssues && ["opened", "ready_for_review"].includes(p.action)) {
      await nudgeIfUnlinked({ repoApi, context, core, closingIssues }).catch((err) =>
        core.warning(`Commenting on the unlinked pull request failed: ${err.message}`),
      );
    }
  }

  async function moveCards() {
    const { owner, repo } = context.repo;
    let numbers = [];
    if (event.name === "create") {
      const n = issueFromBranch(p.ref);
      if (n) numbers = [n];
    } else {
      const pr = await github.graphql(
        `query($owner: String!, $repo: String!, $number: Int!) {
          repository(owner: $owner, name: $repo) {
            pullRequest(number: $number) { closingIssuesReferences(first: 10) { nodes { number repository { nameWithOwner } } } }
          }
        }`,
        { owner, repo, number: p.pull_request.number },
      );
      numbers = pr.repository.pullRequest.closingIssuesReferences.nodes
        .filter((i) => i.repository.nameWithOwner.toLowerCase() === `${owner}/${repo}`.toLowerCase())
        .map((i) => i.number);
      closingIssues = numbers.slice();
      const fromBranch = issueFromBranch(p.pull_request.head.ref);
      if (numbers.length === 0 && fromBranch) numbers = [fromBranch];
    }
    if (numbers.length === 0) return core.info("No task linked: no closing reference and no issue number in the branch name.");

    const { proj, set } = await loadBoard(github, c, core);
    for (const number of numbers) {
      const found = await itemOf(github, c, owner, repo, number, proj.id).catch((err) => {
        core.warning(`Issue #${number}: ${err.message}`);
        return null;
      });
      if (!found) {
        core.info(`#${number} is not an issue in ${owner}/${repo}; skipped.`);
        continue;
      }
      if (found.issue.state !== "OPEN") {
        core.info(`#${number} is closed; skipped.`);
        continue;
      }
      const currentName = found.item?.status?.name ?? null;
      const current = roleOf(currentName, c);
      const how = { backToDraft: p.action === "converted_to_draft", reRequested: p.action === "review_requested" };
      if (!mayMove(current, target, how)) {
        core.info(`#${number}: stays ${currentName ?? "(no status)"} (asked: ${c.statuses[target]}).`);
        continue;
      }
      let itemId = found.item?.id;
      if (!itemId) {
        itemId = (await github.graphql(ADD_ITEM, { project: proj.id, content: found.issue.id })).addProjectV2ItemById.item.id;
        core.info(`#${number}: added to the board.`);
      }
      await set(itemId, c.fields.status, c.statuses[target], number);
    }
  }
}

/** `labeled` on an open issue: copy its size, priority and ready labels onto the board. Reads every label on the
 * issue, because concurrent label runs cancel each other and the surviving run must set everything. */
async function syncLabels({ github, repoApi, context, core, c }) {
  const p = context.payload;
  if (p.action !== "labeled" || p.issue.pull_request) return core.info("Not a label added to an issue.");
  if (p.issue.state !== "open") return core.info(`#${p.issue.number} is closed; labels change nothing on the board.`);
  const names = [...new Set([...(p.issue.labels ?? []).map((l) => l.name), p.label.name])];
  const want = fieldsFromLabels(names, c);
  if (!want.size && !want.priority && !want.ready) return core.info("No size, priority or ready label on the issue.");

  const { owner, repo } = context.repo;
  const { proj, set } = await loadBoard(github, c, core);
  const itemId = (await github.graphql(ADD_ITEM, { project: proj.id, content: p.issue.node_id })).addProjectV2ItemById.item.id;
  const found = await itemOf(github, c, owner, repo, p.issue.number, proj.id);
  const item = found?.item;
  // Labels fill EMPTY fields only: once set, the board wins.
  if (want.size && !item?.size?.name) await set(itemId, c.fields.size, want.size, p.issue.number);
  if (want.priority && !item?.priority?.name) await set(itemId, c.fields.priority, want.priority, p.issue.number);
  const current = roleOf(item?.status?.name ?? null, c);
  if (want.ready) {
    if (current == null || current === "backlog") await set(itemId, c.fields.status, c.statuses.ready, p.issue.number);
    else core.info(`#${p.issue.number}: stays ${item.status.name} (asked: ${c.statuses.ready}).`);
    const label = names.find((n) => n.toLowerCase() === c.labels.ready.toLowerCase());
    await repoApi.rest.issues
      .removeLabel({ owner, repo, issue_number: p.issue.number, name: label })
      .catch((err) => core.warning(`Removing the "${label}" label: ${err.message}`));
  } else if (current == null) {
    await set(itemId, c.fields.status, c.statuses.backlog, p.issue.number);
  }
}

/** One comment on a PR that links no task. Never repeated. */
async function nudgeIfUnlinked({ repoApi, context, core, closingIssues }) {
  const pr = context.payload.pull_request;
  if (!needsTaskNudge({ closingIssues, body: pr.body, draft: pr.draft, author: pr.user?.login })) return;
  const { owner, repo } = context.repo;
  const comments = await repoApi.paginate(repoApi.rest.issues.listComments, { owner, repo, issue_number: pr.number });
  if (comments.some((x) => (x.body ?? "").includes(NUDGE_MARKER))) return core.info("Already nudged.");
  const n = issueFromBranch(pr.head.ref);
  const body = n
    ? `${NUDGE_MARKER}\nThe branch names #${n}, but the description has no \`Closes #${n}\`, so the issue won't close and its card won't reach Done on merge. Add \`Closes #${n}\` to the description.`
    : `${NUDGE_MARKER}\nThis pull request isn't linked to a task, so its card on the board won't move. Add \`Closes #<issue number>\` to the description, or write \`No task\` there if it has none.`;
  await repoApi.rest.issues.createComment({ owner, repo, issue_number: pr.number, body });
  core.info("Nudged: no linked task.");
}
