import { test } from "node:test";
import assert from "node:assert/strict";
import { resolveConfig, ownerRoot, slotOf } from "../plugin/templates/scripts/config.mjs";

const minimal = { project: { owner: "acme", number: 7 } };

test("fills defaults around the minimum a team must give", () => {
  const c = resolveConfig(minimal);
  assert.equal(c.statuses.review, "In review");
  assert.equal(c.fields.status, "Status");
  assert.deepEqual(slotOf(c), { hour: 14, minute: 30 });
  assert.equal(ownerRoot(c), "organization");
});

test("keeps the team's own column names and a user-owned board", () => {
  const c = resolveConfig({ project: { owner: "jane", ownerType: "user", number: 2 }, statuses: { review: "Review", changesRequested: null } });
  assert.equal(c.statuses.review, "Review");
  assert.equal(c.statuses.changesRequested, null);
  assert.equal(c.statuses.done, "Done");
  assert.equal(ownerRoot(c), "user");
});

test("names every problem at once", () => {
  assert.throws(
    () => resolveConfig({ project: { owner: "", number: 0, ownerType: "team" }, repo: "nope", statuses: { ready: "" }, summary: { slotUtc: "3pm" } }),
    (err) =>
      /project\.owner/.test(err.message) &&
      /ownerType/.test(err.message) &&
      /project\.number/.test(err.message) &&
      /repo must/.test(err.message) &&
      /statuses\.ready/.test(err.message) &&
      /slotUtc/.test(err.message),
  );
});
