import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveConfig } from "../plugin/templates/scripts/config.mjs";
import { fieldsFromLabels, issueFromBranch, mayMove, needsTaskNudge, roleOf, run, targetForEvent } from "../plugin/templates/scripts/board-status.mjs";

const c = resolveConfig({ project: { owner: "acme", number: 7 }, statuses: { review: "Review", inProgress: "Doing" } });

test("branch names: type/number, number-only, none", () => {
  assert.equal(issueFromBranch("feat/123-oauth"), 123);
  assert.equal(issueFromBranch("fix/7"), 7);
  assert.equal(issueFromBranch("1792-low-fish"), 1792);
  assert.equal(issueFromBranch("feat/oauth"), null);
  assert.equal(issueFromBranch("feat/v2-login"), null);
});

test("events map to roles; changes requested only when the board has the column", () => {
  assert.equal(targetForEvent({ name: "create", refType: "branch" }, c), "inProgress");
  assert.equal(targetForEvent({ name: "pull_request", action: "opened", draft: false }, c), "review");
  assert.equal(targetForEvent({ name: "pull_request", action: "opened", draft: true }, c), "inProgress");
  assert.equal(targetForEvent({ name: "pull_request", action: "review_requested", draft: false }, c), "review");
  assert.equal(targetForEvent({ name: "pull_request_review", reviewState: "changes_requested" }, c), "changesRequested");
  const noCR = resolveConfig({ project: { owner: "acme", number: 7 }, statuses: { changesRequested: null } });
  assert.equal(targetForEvent({ name: "pull_request_review", reviewState: "changes_requested" }, noCR), null);
});

test("roles of the team's own column names; unknown columns are 'other'", () => {
  assert.equal(roleOf("review", c), "review");
  assert.equal(roleOf("Doing", c), "inProgress");
  assert.equal(roleOf("QA", c), "other");
  assert.equal(roleOf(null, c), null);
});

test("moves: done and unknown columns never move; re-requests answer change requests only", () => {
  assert.equal(mayMove("done", "review"), false);
  assert.equal(mayMove("other", "review"), false);
  assert.equal(mayMove("ready", "inProgress"), true);
  assert.equal(mayMove("review", "inProgress"), false);
  assert.equal(mayMove("review", "inProgress", { backToDraft: true }), true);
  assert.equal(mayMove("changesRequested", "review", { reRequested: true }), true);
  assert.equal(mayMove("inProgress", "review", { reRequested: true }), false);
});

test("labels: the team's sizes, priorities and ready label; disabled fields ignored", () => {
  assert.deepEqual(fieldsFromLabels(["s", "p1", "Ready", "bug"], c), { size: "S", priority: "P1", ready: true });
  const noFields = resolveConfig({ project: { owner: "acme", number: 7 }, fields: { size: null, priority: null } });
  assert.deepEqual(fieldsFromLabels(["S", "P1"], noFields), { size: null, priority: null, ready: false });
});

test("nudge: unlinked ready PRs only", () => {
  const pr = { closingIssues: [], body: "x", draft: false, author: "dev" };
  assert.equal(needsTaskNudge(pr), true);
  assert.equal(needsTaskNudge({ ...pr, closingIssues: [1] }), false);
  assert.equal(needsTaskNudge({ ...pr, body: "No task\n" }), false);
  assert.equal(needsTaskNudge({ ...pr, draft: true }), false);
  assert.equal(needsTaskNudge({ ...pr, author: "dependabot[bot]" }), false);
});

// A fake GitHub for run(): records field writes, answers the queries the script makes.
function fakeGitHub({ root = "organization", status = null, issueState = "OPEN" } = {}) {
  const writes = [];
  const fields = { nodes: [
    { id: "ST", name: "Status", options: ["Backlog", "Ready", "Doing", "Change requested", "Review", "Done"].map((n) => ({ id: n, name: n })) },
    { id: "SZ", name: "Size", options: [{ id: "S", name: "S" }] },
  ] };
  const github = {
    graphql: async (q, v) => {
      if (q.includes("fields(first")) return { [root]: { projectV2: { id: "P", url: "u", fields } } };
      if (q.includes("closingIssuesReferences")) return { repository: { pullRequest: { closingIssuesReferences: { nodes: [] } } } };
      if (q.includes("projectItems")) return { repository: { issue: { id: "I", state: issueState, projectItems: { nodes: status ? [{ id: "IT", project: { id: "P" }, status: { name: status } }] : [] } } } };
      if (q.includes("addProjectV2ItemById")) return { addProjectV2ItemById: { item: { id: "IT" } } };
      if (q.includes("updateProjectV2ItemFieldValue")) { writes.push(`${v.field}=${v.option}`); return {}; }
      throw new Error("unexpected query");
    },
  };
  const comments = [];
  const repoApi = { paginate: async () => [], rest: { issues: { listComments: () => {}, createComment: async (a) => comments.push(a.body), removeLabel: async () => {} } } };
  const log = [];
  const core = { info: (m) => log.push(m), warning: (m) => log.push("WARN " + m) };
  return { github, repoApi, core, writes, comments, log };
}
const ctx = (eventName, payload) => ({ eventName, payload, repo: { owner: "acme", repo: "app" } });

test("run: a pushed branch moves its card to the team's In-progress column", async () => {
  const f = fakeGitHub({ status: "Ready" });
  await run({ ...f, context: ctx("create", { ref: "feat/12-x", ref_type: "branch" }), config: c });
  assert.deepEqual(f.writes, ["ST=Doing"]);
});

test("run: a user-owned board is read through user(login:)", async () => {
  const u = resolveConfig({ project: { owner: "jane", ownerType: "user", number: 2 }, statuses: { inProgress: "Doing" } });
  const f = fakeGitHub({ root: "user", status: "Backlog" });
  await run({ ...f, context: ctx("create", { ref: "12-x", ref_type: "branch" }), config: u });
  assert.deepEqual(f.writes, ["ST=Doing"]);
});

test("run: a card in an unknown column stays put", async () => {
  const f = fakeGitHub({ status: "QA" });
  await run({ ...f, context: ctx("create", { ref: "feat/12-x", ref_type: "branch" }), config: c });
  assert.deepEqual(f.writes, []);
});

test("run: an unlinked PR from a numbered branch is nudged with that number, and the card still moves", async () => {
  const f = fakeGitHub({ status: "Doing" });
  await run({ ...f, context: ctx("pull_request", { action: "opened", pull_request: { number: 5, draft: false, body: "", head: { ref: "12-x" }, user: { login: "dev" } } }), config: c });
  assert.deepEqual(f.writes, ["ST=Review"]);
  assert.match(f.comments[0], /Closes #12/);
});

test("run: labels fill an empty Size and file a new task in Backlog", async () => {
  const f = fakeGitHub({ status: null });
  await run({ ...f, context: ctx("issues", { action: "labeled", label: { name: "S" }, issue: { number: 3, node_id: "I", state: "open", labels: [{ name: "S" }] } }), config: c });
  assert.deepEqual(f.writes, ["SZ=S", "ST=Backlog"]);
});

test("run: a label on a closed issue changes nothing", async () => {
  const f = fakeGitHub();
  await run({ ...f, context: ctx("issues", { action: "labeled", label: { name: "S" }, issue: { number: 3, node_id: "I", state: "closed", labels: [] } }), config: c });
  assert.deepEqual(f.writes, []);
});
