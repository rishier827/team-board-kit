import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { cronFor, install } from "../plugin/scripts/install.mjs";
import { resolveConfig } from "../plugin/templates/scripts/config.mjs";

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "board-kit-"));
  execFileSync("git", ["init", "-q"], { cwd: dir });
  return dir;
}
function settings(dir, obj) {
  const f = path.join(dir, "..", `${path.basename(dir)}-settings.json`);
  fs.writeFileSync(f, JSON.stringify(obj));
  return f;
}
const read = (dir, rel) => fs.readFileSync(path.join(dir, rel), "utf8");

test("cron from the settings", () => {
  assert.equal(cronFor(resolveConfig({ project: { owner: "a", number: 1 } })), "30 14 * * 1-5");
  assert.equal(cronFor(resolveConfig({ project: { owner: "a", number: 1 }, summary: { slotUtc: "07:05", weekdaysOnly: false } })), "5 7 * * *");
});

test("first install writes settings, scripts, workflows filled in, guide, form", () => {
  const dir = repo();
  const result = install({ target: dir, config: settings(dir, { project: { owner: "acme", number: 7 }, summary: { slotUtc: "06:15" } }), hook: true });
  assert.ok(result.every((r) => r.action === "written"));
  assert.match(read(dir, ".github/workflows/board-summary.yml"), /cron: "15 6 \* \* 1-5"/);
  for (const f of ["board-status.yml", "board-summary.yml", "task-criteria.yml"]) {
    assert.doesNotMatch(read(dir, `.github/workflows/${f}`), /\{\{[A-Z_]+\}\}/, `${f} has an unfilled kit placeholder`);
  }
  assert.match(read(dir, ".github/ISSUE_TEMPLATE/task.yml"), /projects: \["acme\/7"\]/);
  assert.ok(fs.existsSync(path.join(dir, ".github/board-kit/board-status.mjs")));
  assert.ok(fs.statSync(path.join(dir, ".githooks/board-branch-check")).mode & 0o100);
});

test("update replaces the kit's files and keeps the team's", () => {
  const dir = repo();
  install({ target: dir, config: settings(dir, { project: { owner: "acme", number: 7 } }) });
  fs.writeFileSync(path.join(dir, ".github/board-kit/task-guide.md"), "OUR RULES");
  fs.writeFileSync(path.join(dir, ".github/board-kit/board-status.mjs"), "stale");
  const result = install({ target: dir, update: true });
  assert.equal(read(dir, ".github/board-kit/task-guide.md"), "OUR RULES");
  assert.notEqual(read(dir, ".github/board-kit/board-status.mjs"), "stale");
  assert.equal(result.find((r) => r.path === ".github/board.json").action, "kept");
  assert.equal(result.find((r) => r.path === ".github/ISSUE_TEMPLATE/task.yml").action, "kept");
});

test("refuses bad settings before writing anything, and a second first-install", () => {
  const dir = repo();
  assert.throws(() => install({ target: dir, config: settings(dir, { project: { owner: "", number: 0 } }) }), /project\.owner/);
  assert.equal(fs.existsSync(path.join(dir, ".github")), false);
  install({ target: dir, config: settings(dir, { project: { owner: "acme", number: 7 } }) });
  assert.throws(() => install({ target: dir, config: settings(dir, { project: { owner: "acme", number: 7 } }) }), /already exists/);
});

test("dry run writes nothing", () => {
  const dir = repo();
  const result = install({ target: dir, config: settings(dir, { project: { owner: "acme", number: 7 } }), dryRun: true });
  assert.ok(result.length > 5);
  assert.equal(fs.existsSync(path.join(dir, ".github")), false);
});
