// team-board-kit: daily summary of the team's board, posted to Google Chat.
// Run by .github/workflows/board-summary.yml through actions/github-script. Settings: .github/board.json.
//
//   Done between the last two slots · In review (and changes requested) with days waiting ·
//   In progress with days · Ready but not picked up, assigned, with days · unassigned Ready count.
//
// "Days" count from when the card entered its column (the status field's updatedAt). The workflow adds Claude's
// "what to chase" note (withChase), defuses typed tags, tags people (CHAT_PEOPLE), and posts in parts if long.

import { ownerRoot, slotOf } from "./config.mjs";

const DAY = 86_400_000;

export function daysBetween(from, to) {
  return Math.max(0, Math.floor((to - from) / DAY));
}

const isWeekend = (d) => d.getUTCDay() === 0 || d.getUTCDay() === 6;

/**
 * The window "Done" covers: from the previous run's slot up to (not including) the latest slot at or before now.
 * Measured between slots, not back from when the run started, because GitHub starts scheduled runs late.
 * With weekdaysOnly, Monday covers Friday and the weekend.
 */
export function doneWindow(now, c) {
  const { hour, minute } = slotOf(c);
  const weekdaysOnly = c.summary.weekdaysOnly;
  let until = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), hour, minute));
  if (until > now) until = new Date(until.getTime() - DAY);
  while (weekdaysOnly && isWeekend(until)) until = new Date(until.getTime() - DAY);
  let since = new Date(until.getTime() - DAY);
  while (weekdaysOnly && isWeekend(since)) since = new Date(since.getTime() - DAY);
  return { since, until };
}

/** Board items → task rows. Items whose content the token cannot read are counted as hidden. */
export function normalizeItems(nodes) {
  const tasks = [];
  let hidden = 0;
  for (const n of nodes ?? []) {
    const x = n.content;
    if (!x || !x.number) {
      if (x?.__typename !== "DraftIssue") hidden += 1;
      continue;
    }
    tasks.push({
      number: x.number,
      title: x.title,
      url: x.url,
      repo: x.repository?.name ?? "",
      owner: x.repository?.owner?.login ?? "",
      state: x.state,
      closedAt: x.closedAt ? new Date(x.closedAt) : null,
      status: n.status?.name ?? null,
      statusSince: n.status?.updatedAt ? new Date(n.status.updatedAt) : null,
      assignees: (x.assignees?.nodes ?? []).map((a) => a.login),
    });
  }
  return { tasks, hidden };
}

const is = (t, name) => name && t.status && t.status.toLowerCase() === name.toLowerCase();

export function buildSummary(tasks, now, c) {
  const { since, until } = doneWindow(now, c);
  const S = c.statuses;
  const age = (t) => (t.statusSince ? daysBetween(t.statusSince, now) : null);
  const withAge = (list) => list.map((t) => ({ ...t, days: age(t) })).sort((a, b) => (b.days ?? -1) - (a.days ?? -1));
  const done = tasks.filter((t) => {
    if (!is(t, S.done)) return false;
    const when = t.statusSince ?? t.closedAt;
    return when != null && when >= since && when < until;
  });
  const review = withAge(tasks.filter((t) => is(t, S.review) || is(t, S.changesRequested)));
  const progress = withAge(tasks.filter((t) => is(t, S.inProgress)));
  const ready = tasks.filter((t) => is(t, S.ready));
  const readyAssigned = withAge(ready.filter((t) => t.assignees.length > 0));
  return { since, until, done, review, progress, readyAssigned, readyUnassigned: ready.length - readyAssigned.length };
}

/** `#12 Title (repo) · @a, @b · 3 days`. The repo is named when it is not the team's main repo. */
export function taskLine(t, { days = true, mainRepo = "" } = {}) {
  const repo = t.repo && t.repo !== mainRepo ? ` (${t.repo})` : "";
  const who = t.assignees.length ? ` · ${t.assignees.map((a) => "@" + a).join(", ")}` : " · unassigned";
  const age = days && t.days != null ? ` · ${t.days === 0 ? "today" : t.days === 1 ? "1 day" : `${t.days} days`}` : "";
  return `#${t.number} ${t.title}${repo}${who}${age}`;
}

function section(title, list, line, maxLines) {
  if (list.length === 0) return [`*${title}:* none`];
  const shown = list.slice(0, maxLines).map((t) => `• ${line(t)}`);
  if (list.length > maxLines) shown.push(`• … and ${list.length - maxLines} more`);
  return [`*${title} (${list.length})*`, ...shown];
}

/** The Chat message: plain text with Chat's *bold*, bare URLs. */
export function formatSummary(s, c, { boardUrl, boardTitle = "Board", hidden = 0, dateLabel, mainRepo = "" }) {
  const S = c.statuses;
  const max = c.summary.maxLines;
  const opts = { mainRepo };
  const lines = [`*${boardTitle} · ${dateLabel}*`, ""];
  lines.push(...section(S.done, s.done, (t) => taskLine(t, { ...opts, days: false }), max), "");
  lines.push(
    ...section(S.review, s.review, (t) => {
      const flag = t.days != null && t.days >= c.summary.staleReviewDays ? " ⚠" : "";
      const changes = is(t, S.changesRequested) ? ` · ${S.changesRequested.toLowerCase()}` : "";
      return taskLine(t, opts) + changes + flag;
    }, max),
    "",
  );
  lines.push(...section(S.inProgress, s.progress, (t) => taskLine(t, opts), max), "");
  lines.push(...section(`${S.ready}, not picked up`, s.readyAssigned, (t) => taskLine(t, opts), max));
  if (s.readyUnassigned > 0) lines.push(`Plus ${s.readyUnassigned} unassigned in ${S.ready}.`);
  if (hidden > 0) lines.push("", `${hidden} card(s) from repositories the board token can't read are left out.`);
  lines.push("", boardUrl);
  return lines.join("\n");
}

export const MAX_CHASE_CHARS = 1200;

/** The summary with Claude's note before the board link; no note, the summary alone. */
export function withChase(summary, chase) {
  const note = String(chase ?? "").trim().slice(0, MAX_CHASE_CHARS);
  if (!note) return summary;
  const lines = summary.split("\n");
  const link = lines.pop();
  return [...lines, "*What to chase*", note, "", link].join("\n");
}

/** CHAT_PEOPLE: { "github-login": "users/<id>" } → map keyed without case; anything else → {}. */
export function parsePeople(raw) {
  if (!raw) return {};
  let obj;
  try {
    obj = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!obj || typeof obj !== "object" || Array.isArray(obj)) return {};
  const out = {};
  for (const [login, id] of Object.entries(obj)) {
    if (typeof id === "string" && /^users\/\d+$/.test(id.trim())) out[login.toLowerCase()] = id.trim();
  }
  return out;
}

/** Defuse `<users/…>` typed in titles or the note: Chat would read it as a real tag (`<users/all>` pings everyone). */
export function neutralizeMentions(text) {
  return String(text).replace(/<(\s*users\/)/gi, "‹$1");
}

/** Every mapped `@login` becomes a Chat tag. Chat notifies each person once per message. */
export function tagPeople(text, people) {
  return String(text).replace(/(^|[\s(,])@([A-Za-z0-9](?:[A-Za-z0-9-]{0,38}))(?![A-Za-z0-9-])/g, (whole, pre, login) => {
    const id = people[login.toLowerCase()];
    return id ? `${pre}<${id}>` : whole;
  });
}

/** Parts of at most `max` characters, split between sections, else between lines. */
export function chunkMessage(text, max) {
  const parts = [];
  let current = "";
  const push = (piece, sep) => {
    if (!current) current = piece;
    else if (current.length + sep.length + piece.length <= max) current += sep + piece;
    else {
      parts.push(current);
      current = piece;
    }
  };
  for (const sec of String(text).split("\n\n")) {
    if (sec.length <= max) push(sec, "\n\n");
    else for (const line of sec.split("\n")) push(line.slice(0, max), "\n");
  }
  if (current) parts.push(current);
  return parts;
}

const itemsQuery = (c) => `query($owner: String!, $number: Int!, $after: String, $status: String!) {
  ${ownerRoot(c)}(login: $owner) {
    projectV2(number: $number) {
      title
      url
      items(first: 100, after: $after) {
        pageInfo { hasNextPage endCursor }
        nodes {
          status: fieldValueByName(name: $status) { ... on ProjectV2ItemFieldSingleSelectValue { name updatedAt } }
          content {
            __typename
            ... on Issue { number title url state closedAt repository { name owner { login } } assignees(first: 5) { nodes { login } } }
            ... on PullRequest { number title url state closedAt repository { name owner { login } } assignees(first: 5) { nodes { login } } }
          }
        }
      }
    }
  }
}`;

/** Every item on the board, paged. Cards the token cannot read come back as errors beside the data: keep the data. */
export async function fetchItems(github, c, core) {
  const nodes = [];
  let after = null;
  let url = null;
  let title = null;
  for (let page = 0; page < 50; page += 1) {
    let res;
    try {
      res = await github.graphql(itemsQuery(c), { owner: c.project.owner, number: c.project.number, after, status: c.fields.status });
    } catch (err) {
      if (!err.data?.[ownerRoot(c)]?.projectV2) throw err;
      core?.warning(`${err.errors?.length ?? "Some"} board card(s) not readable with this token; counted as left out.`);
      res = err.data;
    }
    const proj = res[ownerRoot(c)]?.projectV2;
    if (!proj) throw new Error(`Board ${c.project.owner}/${c.project.number} not found or not readable with BOARD_TOKEN.`);
    url = proj.url;
    title = proj.title;
    nodes.push(...proj.items.nodes);
    if (!proj.items.pageInfo.hasNextPage) break;
    after = proj.items.pageInfo.endCursor;
  }
  return { nodes, url, title };
}

/** Step 1: the summary text. */
export async function summarize({ github, core, config: c, mainRepo = "", now = new Date() }) {
  const { nodes, url, title } = await fetchItems(github, c, core);
  const { tasks, hidden } = normalizeItems(nodes);
  const s = buildSummary(tasks, now, c);
  const dateLabel = now.toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" });
  return formatSummary(s, c, { boardUrl: url, boardTitle: title ?? "Board", hidden, dateLabel, mainRepo });
}

/** Step 3: post, in parts when long. dryRun prints instead. */
export async function postToChat({ text, webhook, dryRun, core, config: c }) {
  const parts = chunkMessage(text, c.summary.maxPostChars);
  parts.forEach((p, i) => core.info(parts.length > 1 ? `--- part ${i + 1} of ${parts.length} ---\n${p}` : p));
  if (dryRun) return core.info("DRY_RUN: not posted.");
  if (!webhook) return core.warning("GOOGLE_CHAT_WEBHOOK is not set; the summary was not posted.");
  for (const part of parts) {
    const res = await fetch(webhook, {
      method: "POST",
      headers: { "Content-Type": "application/json; charset=UTF-8" },
      body: JSON.stringify({ text: part }),
    });
    if (!res.ok) throw new Error(`Google Chat answered ${res.status}: ${(await res.text()).slice(0, 300)}`);
  }
  core.info(`Posted to Google Chat (${parts.length} message${parts.length > 1 ? "s" : ""}).`);
}
