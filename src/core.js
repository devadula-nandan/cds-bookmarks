// Small helpers, storage, settings and per-day state.
// Shared by the background worker and the new tab page, so nothing here may touch the DOM.

export const storage = chrome.storage.local;

// ---------- text and time ----------

export const esc = (value) =>
  String(value ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

export const uid = () => crypto.randomUUID();

export const plural = (n, word, many = `${word}s`) => `${n} ${n === 1 ? word : many}`;

/** The API for a GitHub host: api.github.com, or /api/v3 and /api/graphql on GitHub Enterprise Server. */
export const apiUrl = (host, path) => (host === "github.com" ? `https://api.github.com${path}` : `https://${host}/api/${path === "/graphql" ? "graphql" : `v3${path}`}`);

/** A new classic token with the scopes the dashboard needs, on that host. */
export const tokenUrl = (host = "github.com") => `https://${host}/settings/tokens/new?scopes=repo,notifications,read:org,read:project&description=Dev%20Dashboard`;

/**
 * The shape of the synced data (`cache`). Bumped when it changes: data synced by an older version is
 * dropped rather than read in the wrong shape, and the next sync, a few seconds later, fills it again.
 */
export const CACHE_VERSION = 2;
export const currentCache = (cache) => (cache?.version === CACHE_VERSION ? cache : null);

/** "github.ibm.com" for any link on that host: which account an item belongs to. */
export const hostOf = (url) => new URL(url).host;

/** "carbon" for "carbon-design-system/carbon". */
export const repoShort = (slug) => String(slug || "").split("/").pop();

/** "carbon#123" for an issue or PR. */
export const itemRef = (item) => `${repoShort(item.repo)}#${item.number}`;

/** "now", "5m", "3h", "2d", "4mo", "1y". */
export function timeAgo(at) {
  if (!at) return "";
  const minutes = Math.round((Date.now() - new Date(at)) / 60000);
  if (minutes < 1) return "now";
  if (minutes < 60) return `${minutes}m`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h`;
  const days = Math.round(hours / 24);
  if (days < 30) return `${days}d`;
  const months = Math.round(days / 30);
  return months < 12 ? `${months}mo` : `${Math.round(months / 12)}y`;
}

export const ageDays = (at) => (Date.now() - new Date(at)) / 86400000;

/** "2026-10-25" in local time. */
export const todayKey = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Midnight at the start of the previous weekday. */
export function previousWorkday(date = new Date()) {
  const d = new Date(date);
  d.setHours(0, 0, 0, 0);
  do d.setDate(d.getDate() - 1);
  while (d.getDay() === 0 || d.getDay() === 6);
  return d;
}

/** "14:30" on the day of `base`, as a Date. */
export function parseTime(hhmm, base = new Date()) {
  const [h, m] = String(hhmm || "0:0").split(":").map(Number);
  const d = new Date(base);
  d.setHours(h || 0, m || 0, 0, 0);
  return d;
}

export const fmtTime = (date) => new Date(date).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });

// ---------- settings ----------

export const NOTIFY_LABELS = {
  reviewRequested: "Review requests",
  ciFailed: "CI fails on my PR",
  ciPassed: "CI passes on my PR",
  changesRequested: "Changes requested",
  approved: "Approvals on my PRs",
  merged: "My PR is merged",
  mergeQueue: "My PR leaves the merge queue",
  conflict: "Merge conflicts",
  mentioned: "Mentions",
  assigned: "Assignments",
  mainBroken: "main breaks or recovers",
  release: "New releases",
  githubInbox: "Other GitHub inbox activity",
  meetings: "Meeting reminders",
  replies: "Replies on threads I follow",
  recheck: "New commits on PRs I reviewed",
  bugHunt: "Bug of the day",
};

const OFF_BY_DEFAULT = ["ciPassed", "release", "githubInbox"];

export function defaultSettings() {
  return {
    // One GitHub account per host: { "github.com": { token, login, scopes }, "github.ibm.com": { … } }.
    accounts: {},
    theme: "system",
    pollMinutes: 3,
    includeTeamReviews: true,
    staleReviewDays: 2,
    notifications: true,
    notifyOn: Object.fromEntries(Object.keys(NOTIFY_LABELS).map((k) => [k, !OFF_BY_DEFAULT.includes(k)])),
    // Only Carbon is on until you switch the others on in Settings → Repositories.
    disabledRepos: ["carbon-design-system-carbon-ai-chat", "carbon-design-system-carbon-labs", "carbon-design-system-carbon-charts"],
    ai: false,
    bobKey: "",
    homeDir: "",
    bugHunt: false,
    bugHuntTime: "09:00",
    meetings: [
      { id: "login", title: "Log in", time: "09:00", minutes: 5, days: [1, 2, 3, 4, 5] },
      { id: "lunch", title: "Lunch", time: "12:30", minutes: 30, days: [1, 2, 3, 4, 5] },
      { id: "standup", title: "Daily standup", time: "15:30", minutes: 30, days: [1, 2, 3, 4, 5] },
      { id: "logout", title: "Log out", time: "16:55", minutes: 5, days: [1, 2, 3, 4, 5] },
    ],
  };
}

// Repo IDs from before an ID came from the repo, as switched-off repos were saved then.
const OLD_REPO_IDS = { cds: "carbon-design-system-carbon", c4ai: "carbon-design-system-carbon-ai-chat", labs: "carbon-design-system-carbon-labs", charts: "carbon-design-system-carbon-charts" };

/** Saved settings filled in with defaults for anything missing. */
export function normalizeSettings(saved = {}) {
  const base = defaultSettings();
  // Before GitHub Enterprise support there was one github.com token.
  const { token, login, tokenScopes, ...rest } = saved;
  const accounts = saved.accounts || (token ? { "github.com": { token, login, scopes: tokenScopes } } : {});
  const disabledRepos = (rest.disabledRepos || base.disabledRepos).map((id) => OLD_REPO_IDS[id] || id);
  return { ...base, ...rest, accounts, disabledRepos, notifyOn: { ...base.notifyOn, ...saved.notifyOn } };
}

/** Hosts with a token, e.g. ["github.com", "github.ibm.com"]. */
export const connectedHosts = (settings) => Object.keys(settings.accounts).filter((h) => settings.accounts[h]?.token);

/** "nandan" or "nandan on github.com, ndevadula on github.ibm.com". */
export function logins(settings) {
  const hosts = connectedHosts(settings).filter((h) => settings.accounts[h].login);
  if (hosts.length === 1) return settings.accounts[hosts[0]].login;
  return hosts.map((h) => `${settings.accounts[h].login} on ${h}`).join(", ");
}

export async function loadSettings() {
  return normalizeSettings((await storage.get("settings")).settings);
}

/** Read-modify-write, so a patch from the page never drops a field the worker just wrote. */
export async function saveSettings(patch) {
  const next = { ...(await loadSettings()), ...patch };
  await storage.set({ settings: next });
  return next;
}

// ---------- today's to-dos and snoozes ----------
// One storage entry per day ("day:2026-10-25"). Unfinished to-dos carry over to the next day.

const DAY = "day:";
export const dayKey = (date = new Date()) => DAY + todayKey(date);

export async function loadDay() {
  const key = dayKey();
  const { [key]: today } = await storage.get(key);
  if (today) return today;
  // A new day: carry over yesterday's unfinished to-dos, and forget days older than two weeks.
  const all = await storage.get(null);
  const days = Object.keys(all).filter((k) => k.startsWith(DAY)).sort();
  const previous = days.filter((k) => k < key).pop();
  const cutoff = dayKey(new Date(Date.now() - 14 * 86400000));
  const stale = days.filter((k) => k < cutoff);
  if (stale.length) await storage.remove(stale);
  return { todos: previous ? all[previous].todos.filter((t) => !t.done) : [], snoozed: {} };
}

export async function updateDay(change) {
  const day = await loadDay();
  change(day);
  await storage.set({ [dayKey()]: day });
}
