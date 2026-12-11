// Bug of the day. Once a day (at `settings.bugHuntTime`, or as soon as Chrome is open after it) Bob reads
// the latest main of one local clone and reports the most obvious easy-to-fix bug. Repos with a clone take
// turns. Runs in the background worker; the page's "Hunt now" asks the worker to start one.

import { askBob, gitInfo, huntCheckout, jsonBlock } from "./bob.js";
import { loadSettings, parseTime, repoShort, storage, todayKey, uid } from "./core.js";
import { enabledRepos } from "./repos.js";
import { record } from "./sync.js";


export const huntableRepos = (settings) => enabledRepos(settings).filter((r) => r.clone);

// A hunt runs unattended, so it stops at this much Bob usage. Hunts have cost 1.5–6; a runaway one cost 32.
const HUNT_MAX_COST = 10;

/** A hunt beats every 20 seconds; one marked running with no beat for 2 minutes was cut off (browser closed, worker stopped). */
export const isHunting = (huntState) => !!huntState?.running && Date.now() - Date.parse(huntState.beat || huntState.startedAt || 0) < 120000;

// How a report is written, for a hunt and for a revision of it after a follow-up.
const FORMAT = `Report in GitHub Markdown: a "## title" line, then **Where** (the file path and line in backticks, not a link), **What's wrong** (quote the lines as they are in the file, in a code fence named for its language, with enough around them to be valid code on their own — such as the opening tag of a JSX attribute), **Why it's a bug** (what a user would see, and why it's wrong), **Steps to reproduce** (only the steps, as a short numbered list: open the story or page, set the controls, do this, see that; no explanation), **Suggested fix** (a minimal \`\`\`diff), and **Confidence** (high, medium or low, with one line of reasoning).
Finish with this JSON block and nothing after it:
\`\`\`json
{"found": true, "title": "…", "file": "path/from/repo/root", "line": 123, "severity": "low|medium|high", "effort": "e.g. 15 min", "confidence": "high|medium|low", "related": [{"ref": "carbon#123", "title": "…", "url": "…", "state": "open|closed"}]}
\`\`\``;

function prompt(slug, branch, head, previous) {
  return `You're hunting for one real bug in ${slug}, checked out locally at ${branch} (${String(head).slice(0, 7)}). Read and search the code; don't change anything.

Find the single most obvious bug that's easy to fix — something a maintainer could fix in under an hour with a small diff: inverted conditions, off-by-one errors, a missing null check, the wrong variable, listeners never cleaned up, a stale React hook dependency, wrong ARIA, misspelled class names or tokens, copy-paste mistakes. Not wanted: style nits, refactors, missing features, TODOs, test-only problems.
Prefer library source (for example packages/) over docs, stories or examples. Look somewhere different from these earlier finds:
${previous || "- none yet"}

Read the surrounding code and its callers to make sure it's really a bug. If you find nothing you're confident about, say so. Then search GitHub with gh for an existing issue about it.

${FORMAT}`;
}

/** The report's fields from the JSON block that ends it, or from its absence. */
function summary(meta) {
  // No JSON summary at the end: Bob stopped early or answered in another shape. That's not "nothing found".
  const incomplete = !meta;
  const found = !!meta?.title && meta.found !== false;
  return {
    found,
    incomplete,
    title: found ? meta.title : incomplete ? "Bob's report has no summary — open it to read" : "No obvious bug found",
    file: meta?.file || null,
    line: meta?.line || null,
    severity: meta?.severity || null,
    effort: meta?.effort || null,
    confidence: meta?.confidence || null,
    related: Array.isArray(meta?.related) ? meta.related : [],
  };
}

// The line in a follow-up's reply between Bob's answer and the revised report.
const REVISED = "<!-- revised report -->";

/**
 * A follow-up on a report: the report as it stands now (with any earlier revisions), the conversation
 * about it (`thread`, without the report itself), and the question. Bob answers, and rewrites the
 * report when the answer changes what it says.
 */
export function followUpPrompt(report, thread, question) {
  const history = thread.map((t) => `${t.role === "user" ? "Me" : "You"}: ${t.text}`).join("\n\n");
  return `You found this bug earlier in a local clone of ${report.repo} at ${report.branch}. Your report as it stands now:

${report.markdown}

--- Our conversation about it so far ---
${history || "None yet."}

--- My follow-up ---
${question}

Answer my follow-up, checking the code again as you need to. If your answer changes anything the report says (whether it's a bug at all, where it is, why, the steps, the fix, the severity or your confidence), then after your answer put a line with only ${REVISED}, then the whole report again as it should now read, in the same format. Leave both out if the report still stands.
${FORMAT}`;
}

/** A follow-up's reply: Bob's answer, and the revised report's fields when it rewrote the report (else null). */
export function followUpReply(text) {
  const at = text.indexOf(REVISED);
  if (at < 0) return { answer: text.trim(), revision: null };
  const { before: markdown, json: meta } = jsonBlock(text.slice(at + REVISED.length));
  // A revision without its JSON block still has the new text; the facts stay as they were.
  return { answer: text.slice(0, at).trim(), revision: { markdown, ...(meta && summary(meta)) } };
}

/** Whether a hunt can start now, and why not. Quick, so the page gets an answer right away. */
export async function canHunt() {
  const settings = await loadSettings();
  if (!settings.ai || !settings.bobKey) return { ok: false, error: "Turn on Bob and add your API key first." };
  if (!huntableRepos(settings).length) return { ok: false, error: "Add a local clone to at least one repo in Settings → Repositories → Edit repositories." };
  const { huntState } = await storage.get("huntState");
  if (isHunting(huntState)) return { ok: false, skipped: true, error: "A bug hunt is already running." };
  return { ok: true };
}

/** Called every minute by the background worker: hunts once a day, after the chosen time. */
export async function maybeHunt(now = new Date()) {
  const settings = await loadSettings();
  if (!settings.ai || !settings.bugHunt || !settings.bobKey || !huntableRepos(settings).length) return;
  const { huntState = {} } = await storage.get("huntState");
  if (isHunting(huntState) || huntState.lastDay === todayKey(now) || now < parseTime(settings.bugHuntTime, now)) return;
  await hunt();
}

export async function hunt() {
  const ready = await canHunt();
  if (!ready.ok) return ready;
  const settings = await loadSettings();
  const { bugHunts = [] } = await storage.get("bugHunts");

  // Today's repo (they take turns), or the next one whose clone is still on disk.
  const list = huntableRepos(settings);
  const start = Math.floor(Date.now() / 86400000) % list.length;
  let repo = null;
  for (let i = 0; i < list.length && !repo; i++) {
    const next = list[(start + i) % list.length];
    if (await gitInfo(next.clone).then(() => true, () => false)) repo = next;
  }
  if (!repo) return { ok: false, error: "None of the local clones were found. Check the paths in Settings → Repositories → Edit repositories." };

  const day = todayKey();
  // lastDay is set up front, so a failed hunt isn't retried every minute; "Hunt again" retries by hand.
  const running = { running: true, startedAt: new Date().toISOString(), repo: repo.slug, lastDay: day };
  await storage.set({ huntState: running });
  // A heartbeat every 20 seconds: it keeps the worker from being stopped as idle mid-hunt, and tells the page the hunt is alive.
  const heartbeat = setInterval(() => storage.set({ huntState: { ...running, beat: new Date().toISOString() } }), 20000);
  // Stops the heartbeat before the result is written, so a late beat can't mark a finished hunt as running again.
  const finish = (huntState, extra = {}) => {
    clearInterval(heartbeat);
    return storage.set({ huntState, ...extra });
  };
  try {
    // Hunt the latest main in a worktree of its own; if that fails (offline, say), hunt the clone as it is.
    const git = await huntCheckout(repo.clone, repo.slug, repo.host)
      .then((info) => ({ ...info, worktree: true }))
      .catch(() => gitInfo(repo.clone).then((info) => ({ ...info, path: repo.clone, worktree: false })));
    // Earlier finds, with what the user made of them, so Bob looks elsewhere and learns what isn't a bug.
    const verdicts = { real: " (confirmed a real bug)", not: " (not a bug)" };
    const previous = bugHunts
      .filter((h) => h.repo === repo.slug && h.found)
      .slice(0, 15)
      .map((h) => `- ${h.file}${h.line ? `:${h.line}` : ""} — ${h.title}${verdicts[h.verdict] || ""}`)
      .join("\n");
    const { text, log } = await askBob(prompt(repo.slug, git.branch, git.head, previous), settings, { workspace: git.path, maxCost: HUNT_MAX_COST });
    // The report, then a ```json summary block at its end.
    const { before: markdown, json: meta } = jsonBlock(text);
    const report = {
      id: uid(),
      at: new Date().toISOString(),
      day,
      repo: repo.slug,
      path: git.path,
      // Whether `path` is the hunt's own worktree. If not, it's the user's clone, which follow-ups mustn't edit.
      worktree: git.worktree,
      branch: git.branch,
      head: git.head,
      ...summary(meta),
      markdown,
      log,
    };
    const { found, incomplete } = report;
    // Read again: follow-ups and verdicts may have been saved on earlier reports while Bob hunted.
    const { bugHunts: latest = [] } = await storage.get("bugHunts");
    await finish({ running: false, lastDay: day, at: report.at, repo: repo.slug }, { bugHunts: [report, ...latest].slice(0, 30) });
    await record(
      [
        {
          type: "bugHunt",
          key: `hunt:${report.id}`,
          title: found ? `Bug of the day: ${report.title}` : incomplete ? `Today's bug hunt in ${repoShort(repo.slug)} needs a look` : `No obvious bug found in ${repoShort(repo.slug)} today`,
          body: found ? `${repoShort(repo.slug)} · ${report.file}${report.line ? `:${report.line}` : ""}` : incomplete ? "Bob's report ended without its summary. Open Bug of the day to read it." : "Bob will look somewhere else tomorrow.",
          url: "",
          repo: repo.slug,
        },
      ],
      settings
    );
    return { ok: true };
  } catch (err) {
    console.error("Bug hunt failed", err);
    await finish({ running: false, lastDay: day, at: new Date().toISOString(), repo: repo.slug, error: err.message || String(err) });
    return { ok: false, error: err.message };
  }
}
