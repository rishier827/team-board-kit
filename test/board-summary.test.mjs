import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveConfig } from "../plugin/templates/scripts/config.mjs";
import {
  buildSummary, chunkMessage, doneWindow, fetchItems, formatSummary, neutralizeMentions, normalizeItems, parsePeople, tagPeople, withChase,
} from "../plugin/templates/scripts/board-summary.mjs";

const c = resolveConfig({ project: { owner: "acme", number: 7 }, statuses: { review: "Review", inProgress: "Doing" } });
const now = new Date("2026-12-31T14:30:00Z"); // Thursday
const iso = (w) => [w.since.toISOString(), w.until.toISOString()];
const node = (number, status, since, extra = {}) => ({
  status: status ? { name: status, updatedAt: since } : null,
  content: { __typename: "Issue", number, title: `Task ${number}`, url: `u/${number}`, state: "OPEN", closedAt: null, repository: { name: "app" }, assignees: { nodes: [{ login: "dev" }] }, ...extra },
});

test("window between slots; Monday covers the weekend; a daily board does not skip weekends", () => {
  assert.deepEqual(iso(doneWindow(new Date("2026-12-31T15:20:00Z"), c)), ["2026-12-30T14:30:00.000Z", "2026-12-31T14:30:00.000Z"]);
  assert.deepEqual(iso(doneWindow(new Date("2027-01-04T14:40:00Z"), c)), ["2027-01-01T14:30:00.000Z", "2027-01-04T14:30:00.000Z"]);
  const daily = resolveConfig({ project: { owner: "a", number: 1 }, summary: { weekdaysOnly: false, slotUtc: "08:00" } });
  assert.deepEqual(iso(doneWindow(new Date("2027-01-03T09:00:00Z"), daily)), ["2027-01-02T08:00:00.000Z", "2027-01-03T08:00:00.000Z"]);
});

test("sections use the team's column names", () => {
  const { tasks } = normalizeItems([
    node(1, "Done", "2026-12-31T09:00:00Z"),
    node(3, "Review", "2026-12-26T10:00:00Z"),
    node(5, "Doing", "2026-12-29T10:00:00Z"),
    node(6, "Ready", "2026-12-22T10:00:00Z"),
    node(7, "Ready", "2026-12-30T10:00:00Z", { assignees: { nodes: [] } }),
  ]);
  const s = buildSummary(tasks, now, c);
  const text = formatSummary(s, c, { boardUrl: "https://board", boardTitle: "Acme", dateLabel: "Thu 31 Dec", mainRepo: "app" });
  assert.match(text, /^\*Acme · Thu 31 Dec\*/);
  assert.match(text, /\*Done \(1\)\*/);
  assert.match(text, /\*Review \(1\)\*\n• #3 Task 3 · @dev · 5 days ⚠/);
  assert.match(text, /\*Doing \(1\)\*/);
  assert.match(text, /\*Ready, not picked up \(1\)\*/);
  assert.match(text, /Plus 1 unassigned in Ready\./);
});

test("tags, defusing and splitting", () => {
  const people = parsePeople(JSON.stringify({ dev: "users/1", x: "bad" }));
  assert.deepEqual(people, { dev: "users/1" });
  assert.equal(tagPeople(neutralizeMentions("• <users/all> · @dev · @other"), people), "• ‹users/all> · <users/1> · @other");
  const parts = chunkMessage(["a".repeat(60), "b".repeat(60), "c".repeat(60)].join("\n\n"), 130);
  assert.equal(parts.length, 2);
  assert.ok(parts.every((p) => p.length <= 130));
  assert.equal(withChase("x\n\nhttps://b", "• chase"), "x\n\n*What to chase*\n• chase\n\nhttps://b");
});

test("fetchItems keeps partial data from a user-owned board", async () => {
  const u = resolveConfig({ project: { owner: "jane", ownerType: "user", number: 2 } });
  const data = { user: { projectV2: { title: "T", url: "u", items: { pageInfo: { hasNextPage: false }, nodes: [{ content: null }, { content: { number: 1 } }] } } } };
  const github = { graphql: async () => { throw Object.assign(new Error("FORBIDDEN"), { data, errors: [{}] }); } };
  const { nodes, title } = await fetchItems(github, u, { warning: () => {} });
  assert.equal(nodes.length, 2);
  assert.equal(title, "T");
});
