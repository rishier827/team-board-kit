// The Chat app, loaded the way Apps Script runs it: both files in one global scope, Google services faked.
import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import vm from "node:vm";

const SPACES = {
  "spaces/TEAM_A": { repo: "acme/app", project: { owner: "acme", number: 7 } },
  "spaces/TEAM_B": {
    repo: "jane/side",
    project: { owner: "jane", ownerType: "user", number: 2 },
    statuses: { backlog: "Todo" },
    fields: { priority: null },
    sizes: ["1", "2", "3"],
  },
};
const TEAM = { "Ana Silva": "ana-gh", "users/22": "ben-gh" };

function load({ spaces = SPACES, issueLabels = [{ name: "from-chat" }] } = {}) {
  const calls = [];
  const props = { GITHUB_TOKEN: "t", ALLOWED_DOMAIN: "acme.io", TEAM: JSON.stringify(TEAM), SPACES: spaces && JSON.stringify(spaces) };
  const ctx = {
    console: { error() {}, warn() {}, log() {} },
    PropertiesService: { getScriptProperties: () => ({ getProperty: (k) => props[k] ?? null }) },
    UrlFetchApp: {
      fetch: (url, o) => {
        const path = url.replace("https://api.github.com", "");
        const body = o.payload ? JSON.parse(o.payload) : null;
        calls.push({ method: o.method, path, body });
        let code = 200;
        let data = {};
        if (path.match(/\/issues$/) && o.method === "post") {
          code = 201;
          data = { number: 41, html_url: `https://github.com/${path.split("/")[2]}/${path.split("/")[3]}/issues/41`, node_id: "I", assignees: body.assignees ? body.assignees.map((login) => ({ login })) : [] };
        } else if (path === "/graphql") {
          const root = body.query.includes("user(login") ? "user" : "organization";
          data = {
            data: {
              [root]: { projectV2: { id: "P", fields: { nodes: [
                { id: "ST", name: "Status", options: [{ id: "bl", name: "Backlog" }, { id: "td", name: "Todo" }] },
                { id: "SZ", name: "Size", options: ["XS", "S", "M", "1", "2"].map((n) => ({ id: n, name: n })) },
                { id: "PR", name: "Priority", options: [{ id: "p1", name: "P1" }] },
              ] } } },
              addProjectV2ItemById: { item: { id: "IT" } },
            },
          };
        } else if (path.match(/\/issues\/\d+$/)) {
          data = { number: 41, title: "T", state: "open", labels: issueLabels, html_url: "u" };
        } else if (o.method === "delete") {
          code = 404;
          data = { message: "Label does not exist" };
        }
        return { getResponseCode: () => code, getContentText: () => JSON.stringify(data) };
      },
    },
  };
  vm.createContext(ctx);
  for (const f of ["chat-app/Parse.js", "chat-app/Code.js"]) vm.runInContext(fs.readFileSync(new URL(`../${f}`, import.meta.url), "utf8"), ctx);
  const send = (space, text, { email = "ana@acme.io", name = "Ana Silva", id = "users/11", mentions = [] } = {}) =>
    ctx.onMessage({
      message: { argumentText: text, name: "spaces/x/messages/m", thread: { name: `${space}/threads/t` }, annotations: mentions.map(([mid, n]) => ({ type: "USER_MENTION", userMention: { user: { name: mid, displayName: n, type: "HUMAN" } } })) },
      user: { name: id, displayName: name, email },
      space: { name: space },
    });
  return { send, calls, ctx };
}

test("files in the space's own repo and board, with its backlog column", () => {
  const { send, calls } = load();
  const r = send("spaces/TEAM_A", " Fix the login timeout | S | me | P1\nOnly on Safari.");
  assert.match(r.text, /^Created #41 Fix the login timeout · S · @ana-gh · P1 · Backlog/);
  assert.equal(r.thread.name, "spaces/TEAM_A/threads/t");
  assert.equal(calls[0].path, "/repos/acme/app/issues");
  assert.deepEqual(calls[0].body.labels, ["from-chat", "needs-criteria"]);
  assert.match(calls[0].body.body, /> Only on Safari\./);
  const sets = calls.filter((c) => c.body?.query?.includes("updateProjectV2ItemFieldValue")).map((c) => c.body.variables.o);
  assert.deepEqual(sets, ["bl", "S", "p1"]);
});

test("a second team's space: user-owned board, custom column and sizes, no priority field", () => {
  const { send, calls } = load();
  const r = send("spaces/TEAM_B", " Rework the importer | 2 | -");
  assert.match(r.text, /· 2 · unassigned · Todo/);
  assert.equal(calls[0].path, "/repos/jane/side/issues");
  assert.ok(calls.some((c) => c.body?.query?.includes("user(login")));
  const sets = calls.filter((c) => c.body?.query?.includes("updateProjectV2ItemFieldValue")).map((c) => c.body.variables.o);
  assert.deepEqual(sets, ["td", "2"]);
  assert.match(send("spaces/TEAM_B", " Rework the importer | M | -").text, /Size `M` is not one of 1, 2, 3/);
});

test("refuses unknown spaces, other domains and a missing SPACES", () => {
  assert.match(load().send("spaces/OTHER", "x | S | -").text, /isn't set up for tasks/);
  assert.match(load().send("spaces/TEAM_A", "x | S | -", { email: "x@other.io" }).text, /people at acme\.io/);
  assert.match(load({ spaces: null }).send("spaces/TEAM_A", "x | S | -").text, /SPACES is missing/);
});

test("redo: only on the app's own issues, from the team; comments, then re-labels", () => {
  const { send, calls } = load();
  const r = send("spaces/TEAM_A", " redo #41 it's about the refresh token");
  assert.match(r.text, /^Redrafting #41/);
  assert.deepEqual(calls.map((c) => `${c.method} ${c.path}`), [
    "get /repos/acme/app/issues/41",
    "post /repos/acme/app/issues/41/comments",
    "delete /repos/acme/app/issues/41/labels/needs-criteria",
    "post /repos/acme/app/issues/41/labels",
  ]);
  assert.match(calls[1].body.body, /^<!-- chat-correction -->/);
  assert.match(load({ issueLabels: [] }).send("spaces/TEAM_A", " redo #41 x").text, /wasn't filed from Chat/);
  assert.match(load().send("spaces/TEAM_A", " redo #41 x", { name: "Stranger", id: "users/99" }).text, /Only people on the team list/);
});

test("ids: Chat IDs and CHAT_PEOPLE entries for team members", () => {
  const { send } = load();
  const r = send("spaces/TEAM_A", " ids @Ana Silva @Ben @New Person", { mentions: [["users/11", "Ana Silva"], ["users/22", "Ben"], ["users/33", "New Person"]] });
  assert.match(r.text, /Ana Silva: users\/11 \(GitHub @ana-gh\)/);
  assert.match(r.text, /New Person: users\/33 \(not on the team list\)/);
  assert.match(r.text, /\{"ana-gh":"users\/11","ben-gh":"users\/22"\}/);
});

test("parser: redo needs # and no pipe; ids; the space's sizes in the help", () => {
  const { ctx } = load();
  // The app lowercases TEAM's keys before parsing (readTeam); do the same here.
  const team = Object.fromEntries(Object.entries(TEAM).map(([k, v]) => [k.toLowerCase(), v]));
  assert.equal(ctx.parseRequest("Redo 3 failing tests | S | me", team, { senderName: "Ana Silva" }).kind, "task");
  assert.equal(ctx.parseRequest("ids @a", TEAM, {}).kind, "ids");
  assert.match(ctx.formatHelp({ sizes: ["1", "2"], priorities: ["High"] }), /Size is 1, 2/);
});
