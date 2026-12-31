// Reads a Google Chat message: "task name | size | assignee [| priority]" plus optional description
// lines, or "redo #N <note>".
// team-board-kit. Plain functions: global in Apps Script, exported for the kit's tests (test/chat-parse.test.mjs).
// Sizes and priorities are the space's own (SPACES setting), passed in as `opts`.

var DEFAULT_SIZES = ["XS", "S", "M", "L", "XL"];
var DEFAULT_PRIORITIES = ["P0", "P1", "P2"];

/** The format help for a space with these sizes and priorities. */
function formatHelp(opts) {
  var sizes = (opts && opts.sizes) || DEFAULT_SIZES;
  var priorities = (opts && opts.priorities) || DEFAULT_PRIORITIES;
  return "First line: `task name | size | assignee` (optionally `| " + priorities.join("`, `| ") + "`).\n" +
    "Size is " + sizes.join(", ") + ". Assignee is an @mention, a name from the team list, `me`, or `-` for nobody.\n" +
    "Next lines (optional, recommended): what you want and why. Claude drafts the criteria from them.\n" +
    "Example: `Fix the login timeout | " + sizes[Math.min(1, sizes.length - 1)] + " | me`\n" +
    "To correct a draft: `redo #123 what it should be about`\n" +
    "To list Chat IDs for the daily summary's tags: `ids @Person @Person`";
}

/**
 * A whole message: a new task (first line + optional description lines) or a redo of a draft.
 * @returns {{ ok: true, kind: "task", task, details } | { ok: true, kind: "redo", number, note } | { ok: true, kind: "ids" } | { ok: false, error }}
 */
function parseRequest(text, team, ctx, opts) {
  var lines = String(text || "").replace(/\r/g, "").split("\n");
  while (lines.length && lines[0].trim() === "") lines.shift();
  var first = (lines.shift() || "").trim();
  var rest = lines.join("\n").trim();

  // `#` required and no `|`: "Redo 3 failing alert tests | S | me" is a new task, not a redo of #3.
  var redo = first.indexOf("|") < 0 ? /^redo\s+#(\d+)\b[\s:,-]*(.*)$/i.exec(first) : null;
  if (redo) {
    var note = [redo[2].trim(), rest].filter(function (x) { return x; }).join("\n");
    if (!note) return { ok: false, error: "Say what the draft should be about: `redo #" + redo[1] + " it's about …`." };
    return { ok: true, kind: "redo", number: Number(redo[1]), note: note };
  }

  // "ids @A @B": the people come from the message's mentions, so the words after `ids` are not read.
  if (first.indexOf("|") < 0 && /^ids\b/i.test(first)) return { ok: true, kind: "ids" };

  var task = parseTaskLine(first, team, ctx, opts);
  if (!task.ok) return task;
  return { ok: true, kind: "task", task: task, details: rest };
}

/**
 * @param {string} text    the message without the app's own @mention (Chat's argumentText)
 * @param {object} team    { "chat display name or users/ID (lower case)": "github-login" }
 * @param {object} ctx     { senderName, senderId, mentions: [{ id, displayName }] } (human mentions only)
 * @param {object} opts    { sizes, priorities } of the space; defaults XS…XL and P0…P2
 * @returns {{ ok: true, title, size, assignee, priority } | { ok: false, error }}
 */
function parseTaskLine(text, team, ctx, opts) {
  var sizes = (opts && opts.sizes) || DEFAULT_SIZES;
  var priorities = (opts && opts.priorities) || DEFAULT_PRIORITIES;
  var pick = function (list, raw) {
    return list.filter(function (x) { return x.toLowerCase() === String(raw).toLowerCase(); })[0] || null;
  };
  var parts = String(text || "")
    .split("|")
    .map(function (p) { return p.trim(); });
  if (parts.length < 3 || parts.length > 4) {
    return { ok: false, error: "Expected 3 or 4 parts separated by `|`." };
  }
  var title = parts[0].replace(/\s+/g, " ");
  if (title.length < 5) return { ok: false, error: "The task name is too short." };
  if (title.length > 200) return { ok: false, error: "The task name is over 200 characters." };

  var size = pick(sizes, parts[1]);
  if (!size) return { ok: false, error: "Size `" + parts[1] + "` is not one of " + sizes.join(", ") + "." };

  var priority = null;
  if (parts.length === 4) {
    priority = pick(priorities, parts[3]);
    if (!priority) return { ok: false, error: "Priority `" + parts[3] + "` is not one of " + priorities.join(", ") + "." };
  }

  var who = resolveAssignee(parts[2], team || {}, ctx || {});
  if (!who.ok) return who;
  return { ok: true, title: title, size: size, assignee: who.login, priority: priority };
}

function resolveAssignee(raw, team, ctx) {
  var name = String(raw || "").replace(/^@/, "").trim();
  if (name === "" || name === "-") return { ok: true, login: null };
  var lower = name.toLowerCase();
  var lookup = function (key) {
    return key && Object.prototype.hasOwnProperty.call(team, key.toLowerCase()) ? team[key.toLowerCase()] : null;
  };
  if (lower === "me") {
    var self = lookup(ctx.senderId) || lookup(ctx.senderName);
    return self ? { ok: true, login: self } : { ok: false, error: "You are not on the team list yet; ask whoever runs the app to add you." };
  }
  // An @mention arrives as its display name in the text; its users/ID is the steadier key.
  var mention = (ctx.mentions || []).filter(function (m) { return String(m.displayName || "").toLowerCase() === lower; })[0];
  var login = (mention && lookup(mention.id)) || lookup(name);
  if (!login) {
    // A GitHub login typed directly, if it is one the team list knows.
    for (var k in team) if (Object.prototype.hasOwnProperty.call(team, k) && String(team[k]).toLowerCase() === lower) login = team[k];
  }
  return login ? { ok: true, login: login } : { ok: false, error: "`" + name + "` is not on the team list." };
}

if (typeof module !== "undefined") module.exports = { parseRequest: parseRequest, parseTaskLine: parseTaskLine, formatHelp: formatHelp };
