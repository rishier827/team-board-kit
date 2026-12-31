#!/usr/bin/env node
// team-board-kit installer: copies the kit into a team's repo, filled in from its settings.
//
//   node install.mjs --target <repo> --config <settings.json>   first install: writes .github/board.json from <settings>
//   node install.mjs --target <repo> --update                    newer kit: replaces the kit's own files only
//   options: --hook (add .githooks/board-branch-check)  --force (also replace the issue form)  --dry-run
//
// Kit-owned (replaced on update): .github/board-kit/*.mjs, VERSION, the three workflows.
// Team-owned (written once, never replaced): .github/board.json, .github/board-kit/task-guide.md,
// .github/ISSUE_TEMPLATE/task.yml (unless --force), .githooks/board-branch-check.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const templates = path.resolve(here, "../templates");
const { resolveConfig, KIT_VERSION } = await import(path.join(templates, "scripts/config.mjs"));

/** The schedule for the summary, from the settings: "MM HH * * 1-5" (weekdays) or "MM HH * * *". */
export function cronFor(c) {
  const [hour, minute] = c.summary.slotUtc.split(":").map(Number);
  return `${minute} ${hour} * * ${c.summary.weekdaysOnly ? "1-5" : "*"}`;
}

function parseArgs(argv) {
  const a = { target: null, config: null, update: false, hook: false, force: false, dryRun: false };
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    if (k === "--target") a.target = argv[++i];
    else if (k === "--config") a.config = argv[++i];
    else if (k === "--update") a.update = true;
    else if (k === "--hook") a.hook = true;
    else if (k === "--force") a.force = true;
    else if (k === "--dry-run") a.dryRun = true;
    else throw new Error(`Unknown option ${k}`);
  }
  if (!a.target) throw new Error("--target <repo directory> is required");
  return a;
}

/** Plan and (unless dryRun) write. Returns [{ path, action }] with action written | replaced | kept. */
export function install({ target, config, update = false, hook = false, force = false, dryRun = false }) {
  const root = path.resolve(target);
  if (!fs.existsSync(path.join(root, ".git"))) throw new Error(`${root} is not a git repository`);
  const out = [];
  const write = (rel, content, { owned }) => {
    const abs = path.join(root, rel);
    const exists = fs.existsSync(abs);
    if (exists && !owned) return out.push({ path: rel, action: "kept" });
    if (!dryRun) {
      fs.mkdirSync(path.dirname(abs), { recursive: true });
      fs.writeFileSync(abs, content);
      if (rel.startsWith(".githooks/")) fs.chmodSync(abs, 0o755);
    }
    out.push({ path: rel, action: exists ? "replaced" : "written" });
  };

  // Settings: written once from --config; on update read from the repo.
  const boardPath = path.join(root, ".github/board.json");
  let raw;
  if (fs.existsSync(boardPath)) {
    raw = JSON.parse(fs.readFileSync(boardPath, "utf8"));
    if (config && !update) throw new Error(".github/board.json already exists: run with --update, or edit it by hand");
  } else {
    if (update) throw new Error("No .github/board.json yet: run the first install with --config");
    if (!config) throw new Error("--config <settings.json> is required for the first install");
    raw = JSON.parse(fs.readFileSync(path.resolve(config), "utf8"));
  }
  const c = resolveConfig(raw); // throws, naming every problem, before anything is written
  write(".github/board.json", JSON.stringify(raw, null, 2) + "\n", { owned: false });

  const fill = (text) =>
    text
      .replaceAll("{{KIT_VERSION}}", KIT_VERSION)
      .replaceAll("{{CRON}}", cronFor(c))
      .replaceAll("{{PROJECT_REF}}", `${c.project.owner}/${c.project.number}`);

  for (const f of fs.readdirSync(path.join(templates, "scripts")).filter((x) => x.endsWith(".mjs")).sort()) {
    write(`.github/board-kit/${f}`, fs.readFileSync(path.join(templates, "scripts", f), "utf8"), { owned: true });
  }
  write(".github/board-kit/VERSION", KIT_VERSION + "\n", { owned: true });
  write(".github/board-kit/task-guide.md", fs.readFileSync(path.join(templates, "task-guide.md"), "utf8"), { owned: false });
  for (const f of fs.readdirSync(path.join(templates, "workflows")).sort()) {
    write(`.github/workflows/${f}`, fill(fs.readFileSync(path.join(templates, "workflows", f), "utf8")), { owned: true });
  }
  write(".github/ISSUE_TEMPLATE/task.yml", fill(fs.readFileSync(path.join(templates, "ISSUE_TEMPLATE/task.yml"), "utf8")), { owned: force });
  if (hook) write(".githooks/board-branch-check", fill(fs.readFileSync(path.join(templates, "hooks/branch-check"), "utf8")), { owned: false });
  return out;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    const args = parseArgs(process.argv.slice(2));
    const result = install(args);
    console.log(`team-board-kit ${KIT_VERSION}${args.dryRun ? " (dry run, nothing written)" : ""}`);
    for (const r of result) console.log(`  ${r.action.padEnd(8)} ${r.path}`);
  } catch (err) {
    console.error(`install: ${err.message}`);
    process.exit(1);
  }
}
