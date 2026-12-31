// team-board-kit: a Google Chat app that files tasks on a team's GitHub board.
//
//   @App Fix the login timeout | S | @Ana | P1
//   The session drops after 5 minutes on Safari only.              <- optional description lines
//
//   @App redo #123 it's about the token refresh, not the cookie    <- correct a draft
//   @App ids @Ana @Ben                                             <- Chat IDs for the daily summary's tags
//
// One deployment per Google Workspace. Each Chat space is mapped to its own repo and board in SPACES, so several
// teams can share it. The issue is filed in the space's repo, put on its board in the backlog column with size and
// priority, and labelled for Claude to draft its criteria (the repo's task-criteria workflow). Setup: docs/SETUP.md.
//
// Script properties (Project Settings › Script properties):
//   GITHUB_TOKEN    fine-grained token: Issues read/write on every repo in SPACES, Projects read/write on their boards
//   ALLOWED_DOMAIN  e.g. example.com — senders from any other Workspace domain are refused
//   TEAM            JSON { "Chat display name or users/ID": "github-login", … } — everyone who can be assigned
//   SPACES          JSON { "spaces/AAAA…": { "repo": "owner/name", "project": { "owner": "…", "number": 7 } }, … }
//                   optional per space: project.ownerType ("organization" | "user"), statuses.backlog,
//                   fields { status, size, priority }, sizes, priorities, labels { fromChat, needsCriteria }

var SPACE_DEFAULTS = {
  project: { ownerType: "organization" },
  statuses: { backlog: "Backlog" },
  fields: { status: "Status", size: "Size", priority: "Priority" },
  sizes: ["XS", "S", "M", "L", "XL"],
  priorities: ["P0", "P1", "P2"],
  labels: { fromChat: "from-chat", needsCriteria: "needs-criteria" },
};

// ---- Chat events: the classic shape (event.message) and the add-on shape (event.chat.*) ----

function onMessage(event) {
  var e = normalize(event);
  return reply(event, handle(e), e.threadName);
}

function onAddedToSpace(event) {
  var e = normalize(event);
  var cfg = spaceConfig(e.spaceName);
  var help = formatHelp(cfg.ok ? cfg.space : null);
  var note = cfg.ok ? "" : "\n\nThis space isn't set up yet: add it to SPACES in the app's script properties (" + e.spaceName + ").";
  return reply(event, "I file tasks on this team's GitHub board. Mention me with:\n" + help + note);
}

function onRemovedFromSpace() {}

function normalize(event) {
  var chat = event.chat || {};
  var message = event.message || (chat.messagePayload && chat.messagePayload.message) || {};
  var user = event.user || chat.user || message.sender || {};
  var space = event.space || (chat.messagePayload && chat.messagePayload.space) || message.space || (chat.addedToSpacePayload && chat.addedToSpacePayload.space) || {};
  var mentions = (message.annotations || [])
    .filter(function (a) { return a.type === "USER_MENTION" && a.userMention && a.userMention.user.type === "HUMAN"; })
    .map(function (a) { return { id: a.userMention.user.name, displayName: a.userMention.user.displayName }; });
  return {
    text: message.argumentText != null ? message.argumentText : message.text || "",
    messageName: message.name || "",
    threadName: (message.thread && message.thread.name) || "",
    spaceName: space.name || "",
    sender: { id: user.name || "", name: user.displayName || "", email: user.email || "" },
    mentions: mentions,
    attachments: (message.attachment || []).length,
  };
}

// In the request's own thread, so the reply and the later "criteria drafted" message sit together.
function reply(event, text, threadName) {
  var message = threadName ? { text: text, thread: { name: threadName } } : { text: text };
  if (event.chat) return { hostAppDataAction: { chatDataAction: { createMessageAction: { message: message } } } };
  return message;
}

// ---- Settings ----

function merge(base, over) {
  var out = {};
  var k;
  for (k in base) if (Object.prototype.hasOwnProperty.call(base, k)) out[k] = base[k];
  for (k in over || {}) {
    if (!Object.prototype.hasOwnProperty.call(over, k)) continue;
    var b = base[k], o = over[k];
    out[k] = b && typeof b === "object" && !Array.isArray(b) && o && typeof o === "object" && !Array.isArray(o) ? merge(b, o) : o;
  }
  return out;
}

/** The settings of a Chat space: { ok: true, space } or { ok: false, error }. */
function spaceConfig(spaceName) {
  var raw = PropertiesService.getScriptProperties().getProperty("SPACES");
  if (!raw) return { ok: false, error: "The app is not set up: SPACES is missing." };
  var all;
  try {
    all = JSON.parse(raw);
  } catch (err) {
    console.error("SPACES is not valid JSON", err);
    return { ok: false, error: "The app is not set up: SPACES is not valid JSON." };
  }
  var mine = all[spaceName];
  if (!mine) return { ok: false, error: "This space isn't set up for tasks. Ask whoever runs the app to add " + spaceName + " to SPACES." };
  var s = merge(SPACE_DEFAULTS, mine);
  if (!/^[\w.-]+\/[\w.-]+$/.test(s.repo || "")) return { ok: false, error: "SPACES: this space's repo must look like \"owner/name\"." };
  if (!s.project || !s.project.owner || !(s.project.number > 0)) return { ok: false, error: "SPACES: this space needs project.owner and project.number." };
  return { ok: true, space: s };
}

function readTeam(props) {
  var team = {};
  var raw = JSON.parse(props.getProperty("TEAM") || "{}");
  for (var k in raw) if (Object.prototype.hasOwnProperty.call(raw, k)) team[k.toLowerCase()] = raw[k];
  return team;
}

// ---- The work ----

function handle(e) {
  var props = PropertiesService.getScriptProperties();
  var domain = (props.getProperty("ALLOWED_DOMAIN") || "").toLowerCase();
  if (!domain) return "The app is not set up: ALLOWED_DOMAIN is missing.";
  if (!e.sender.email || e.sender.email.toLowerCase().split("@")[1] !== domain) {
    return "Tasks can only be filed by people at " + domain + ".";
  }
  var cfg = spaceConfig(e.spaceName);
  if (!cfg.ok) return cfg.error;
  var space = cfg.space;

  var team;
  try {
    team = readTeam(props);
  } catch (err) {
    console.error("TEAM is not valid JSON", err);
    return "The app is not set up: the TEAM list is not valid JSON.";
  }

  var req = parseRequest(e.text, team, { senderName: e.sender.name, senderId: e.sender.id, mentions: e.mentions }, space);
  if (!req.ok) return req.error + "\n" + formatHelp(space);
  if (req.kind === "redo") return redraft(e, req, team, space);
  if (req.kind === "ids") return listIds(e, team);
  var task = req.task;

  var issue;
  try {
    issue = createIssue(task, e, space);
  } catch (err) {
    console.error("creating the issue failed", err);
    return "I couldn't file it: " + String(err.message || err).slice(0, 300);
  }
  // From here the issue exists: report a board failure, never "couldn't file it", or a retry duplicates the task.
  var warnings = [];
  try {
    warnings = fileOnBoard(issue.node_id, task, space);
  } catch (err) {
    console.error("filing on the board failed", err);
    warnings.push("The issue is created but not on the board: " + String(err.message || err).slice(0, 200) + " Add it by hand; don't send the task again.");
  }
  if (task.assignee && !(issue.assignees || []).some(function (u) { return u.login.toLowerCase() === task.assignee.toLowerCase(); })) {
    warnings.push("GitHub didn't assign @" + task.assignee + " (not a collaborator on " + space.repo + "?).");
  }
  if (e.attachments) warnings.push("Chat images don't reach GitHub: drag the screenshot onto the issue so reviewers see it.");
  if (!req.details) warnings.push("One line gives Claude little to go on. If the draft misses, correct it with `redo #" + issue.number + " <what you meant>`.");
  var who = task.assignee ? "@" + task.assignee : "unassigned";
  var notes = warnings.length ? "\n⚠ " + warnings.join("\n⚠ ") : "";
  // A bare URL on the last line: Chat shows `<url|text>` markup literally.
  return "Created #" + issue.number + " " + task.title + " · " + task.size + " · " + who +
    (task.priority ? " · " + task.priority : "") + " · " + space.statuses.backlog + "\n" +
    "Claude is drafting the acceptance criteria; I'll post in this thread when they're ready to check." + notes + "\n" + issue.html_url;
}

// "ids @A @B": each mentioned person's Chat ID, and CHAT_PEOPLE entries for those on the team list.
function listIds(e, team) {
  if (!e.mentions.length) return "Mention the people: `ids @Person @Person`. Pick each name from the list so it becomes a chip.";
  var map = {};
  var lines = e.mentions.map(function (m) {
    var login = team[String(m.id).toLowerCase()] || team[String(m.displayName || "").toLowerCase()];
    if (login) map[login] = m.id;
    return "• " + m.displayName + ": " + m.id + (login ? " (GitHub @" + login + ")" : " (not on the team list)");
  });
  var known = Object.keys(map).length;
  return lines.join("\n") +
    (known ? "\n\nCHAT_PEOPLE entries for these " + known + " (merge them into the repo's variable; it is not the whole list):\n" + JSON.stringify(map) : "") +
    "\n\nTip: TEAM entries keyed by these IDs (\"users/…\": \"login\") keep working when someone changes their Chat name.";
}

// "redo #N <note>": the note goes on the issue as a comment and Claude drafts again from the request plus it.
function redraft(e, req, team, space) {
  var onTeam = [e.sender.id, e.sender.name].some(function (k) { return k && Object.prototype.hasOwnProperty.call(team, k.toLowerCase()); });
  if (!onTeam) return "Only people on the team list can redo a draft; ask whoever runs the app to add you.";
  var path = "/repos/" + space.repo + "/issues/" + req.number;
  var issue;
  try {
    issue = github("get", path);
  } catch (err) {
    console.error("redo: reading the issue failed", err);
    return "I can't find #" + req.number + " in " + space.repo + ".";
  }
  if (issue.pull_request) return "#" + req.number + " is a pull request, not a task.";
  if (issue.state !== "open") return "#" + req.number + " is closed. Reopen it on GitHub first.";
  var fromChat = (issue.labels || []).some(function (l) { return (l.name || l) === space.labels.fromChat; });
  if (!fromChat) return "#" + req.number + " wasn't filed from Chat, so I won't redraft it. Edit it on GitHub instead.";
  var label = space.labels.needsCriteria;
  try {
    github("post", path + "/comments", {
      body: "<!-- chat-correction -->\nCorrection from Google Chat by " + e.sender.name + ":\n\n> " + req.note.replace(/\n/g, "\n> "),
    });
    // Adding a label the issue already has sends no `labeled` event, so take it off first.
    try { github("delete", path + "/labels/" + encodeURIComponent(label)); } catch (err) { console.warn("redo: label not on the issue", err); }
    github("post", path + "/labels", { labels: [label] });
  } catch (err) {
    console.error("redo failed", err);
    return "I couldn't start the redraft: " + String(err.message || err).slice(0, 300);
  }
  return "Redrafting #" + issue.number + " " + issue.title + " with your note. I'll post in its thread when it's done.\n" + issue.html_url;
}

function createIssue(task, e, space) {
  var body = [
    "<!-- chat-thread: " + e.threadName + " -->",
    "<!-- chat-message: " + e.messageName + " -->",
    "Requested in Google Chat by " + e.sender.name + ":",
    "",
    // The message as Chat delivered it, so Claude drafts from the requester's own words.
    "> " + String(e.text || "").trim().replace(/\n/g, "\n> "),
    "",
  ].concat(e.attachments ? ["_The Chat message had " + e.attachments + " attachment(s). Add them to this issue._", ""] : []).concat([
    "### Context",
    "_Claude is drafting this section and the ones below from the request. Check them, then move the card to Ready._",
    "",
    "### Acceptance criteria",
    "",
    "### Out of scope",
    "",
    "### Test plan",
    "",
    "### Deploy impact",
    "",
    "### Pipeline",
  ]).join("\n");
  var payload = { title: task.title, body: body, labels: [space.labels.fromChat, space.labels.needsCriteria] };
  if (task.assignee) payload.assignees = [task.assignee];
  return github("post", "/repos/" + space.repo + "/issues", payload);
}

/** Puts the issue on the space's board with backlog status, size and priority. Returns warnings. */
function fileOnBoard(issueNodeId, task, space) {
  var warnings = [];
  var root = space.project.ownerType === "user" ? "user" : "organization";
  var p = graphql(
    "query($owner:String!,$n:Int!){" + root + "(login:$owner){projectV2(number:$n){id fields(first:50){nodes{" +
      "... on ProjectV2SingleSelectField{id name options{id name}}}}}}}",
    { owner: space.project.owner, n: space.project.number }
  )[root].projectV2;
  // Idempotent: returns the existing item if the board's auto-add got there first.
  var itemId = graphql("mutation($p:ID!,$c:ID!){addProjectV2ItemById(input:{projectId:$p,contentId:$c}){item{id}}}", { p: p.id, c: issueNodeId })
    .addProjectV2ItemById.item.id;

  var want = [[space.fields.status, space.statuses.backlog]];
  if (space.fields.size) want.push([space.fields.size, task.size]);
  if (space.fields.priority && task.priority) want.push([space.fields.priority, task.priority]);
  want.forEach(function (pair) {
    var field = p.fields.nodes.filter(function (f) { return f && f.name && f.name.toLowerCase() === pair[0].toLowerCase(); })[0];
    var option = field && field.options.filter(function (o) { return o.name.toLowerCase() === String(pair[1]).toLowerCase(); })[0];
    if (!option) return warnings.push("The board has no " + pair[0] + " `" + pair[1] + "`.");
    graphql(
      "mutation($p:ID!,$i:ID!,$f:ID!,$o:String!){updateProjectV2ItemFieldValue(input:{projectId:$p,itemId:$i,fieldId:$f,value:{singleSelectOptionId:$o}}){projectV2Item{id}}}",
      { p: p.id, i: itemId, f: field.id, o: option.id }
    );
  });
  return warnings;
}

// ---- GitHub ----

function github(method, path, payload) {
  var res = UrlFetchApp.fetch("https://api.github.com" + path, {
    method: method,
    contentType: "application/json",
    payload: payload ? JSON.stringify(payload) : undefined,
    headers: { Authorization: "Bearer " + token(), Accept: "application/vnd.github+json", "X-GitHub-Api-Version": "2022-11-28" },
    muteHttpExceptions: true,
  });
  var code = res.getResponseCode();
  var json = JSON.parse(res.getContentText() || "{}");
  if (code >= 300) throw new Error("GitHub " + code + ": " + (json.message || res.getContentText()));
  return json;
}

function graphql(query, variables) {
  var out = github("post", "/graphql", { query: query, variables: variables });
  if (out.errors && out.errors.length) throw new Error("GitHub: " + out.errors[0].message);
  return out.data;
}

function token() {
  var t = PropertiesService.getScriptProperties().getProperty("GITHUB_TOKEN");
  if (!t) throw new Error("GITHUB_TOKEN is not set in the script properties.");
  return t;
}
