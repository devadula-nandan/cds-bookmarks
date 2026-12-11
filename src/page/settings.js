// The Settings sheet. Sections fold like an accordion: opening one closes the others.

import { bobStatus } from "../bob.js";
import { NOTIFY_LABELS, connectedHosts, loadSettings, plural, saveSettings, storage, tokenUrl, uid } from "../core.js";
import { fetchViewer } from "../github.js";
import { repoHosts, repos } from "../repos.js";
import { requestSync } from "./header.js";
import { icon } from "./icons.js";
import { html, live, nothing, render, repeat } from "./lit.js";
import { renderAll } from "./main.js";
import { $, $$, armed, confirmed, state, toast, toggle } from "./ui.js";

const sheet = () => $("#settings");
let openSection = "github";

const section = (id, title, body) =>
  html`<details class="setting-section" id="set-${id}" name="settings" ?open=${openSection === id}><summary><h3>${title}</h3>${icon("chevronDown", 16)}</summary>${body}</details>`;

const select = (setting, value, options) => html`<select class="input input--select" data-setting=${setting}>${options.map(([v, text]) => html`<option value=${v} ?selected=${+value === v}>${text}</option>`)}</select>`;

/** A destructive button: the first click arms it (see confirmed() in ui.js), the second does it. */
const danger = (action, label, sm = false) => html`<button class="btn btn--danger ${sm ? "btn--sm" : ""}" type="button" data-action=${action}>${armed.get(action) || label}</button>`;

/** One host's token: github.com, or a GitHub Enterprise host such as github.ibm.com. */
function accountRow(host, s) {
  const a = s.accounts[host];
  const on = !!a?.token;
  const rate = state.cache?.byHost?.[host]?.rateLimit;
  const count = repos.filter((r) => r.host === host && !s.disabledRepos.includes(r.id)).length;
  const tokenInfo =
    a?.scopes === null
      ? "Fine-grained token — the GitHub inbox won't work and org policy may block it. A classic token is recommended."
      : on && a.scopes !== undefined
        ? html`Classic token · scopes: <code>${a.scopes || "none"}</code>`
        : html`Use a <a href=${tokenUrl(host)}>classic token</a> with <code>repo</code>, <code>notifications</code>, <code>read:org</code> and <code>read:project</code>. Without <code>read:project</code>, Needs triage only goes by the label.`;
  const expires = on && a.expires;
  const disconnect = `disconnect:${host}`;
  return html`<p class="status-line"><span class="dot dot--${on ? "success" : "neutral"}"></span><span><b>${host}</b> · ${on ? html`Connected${a.login ? html` as <b>${a.login}</b>` : nothing}` : "Not connected"} · ${plural(count, "repo")}</span></p>
    <form class="field-row" data-form="connect" data-host=${host}>
      <input class="input" type="password" name="token" placeholder=${on ? "Paste a new token to replace it" : "ghp_…"} autocomplete="off" aria-label="${host} token">
      <button class="btn btn--primary" type="submit">${on ? "Replace" : "Connect"}</button>
      ${on ? html`<button class="btn btn--danger" type="button" data-action="disconnect" data-host=${host}>${armed.get(disconnect) || "Disconnect"}</button>` : nothing}
    </form>
    <p class="hint">${tokenInfo}${expires ? ` · Expires ${new Date(expires).toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" })}.` : ""}${rate ? ` · API budget: ${rate.remaining}/${rate.limit} this hour.` : ""}</p>`;
}

function githubSection(s) {
  const hosts = [...new Set([...repoHosts(s), ...connectedHosts(s)])];
  return section(
    "github",
    "GitHub",
    html`${(hosts.length ? hosts : ["github.com"]).map((h) => accountRow(h, s))}
      <p class="hint">Each repo's host comes from its link. For GitHub Enterprise, add a repo on your host (like <code>github.ibm.com/org/repo</code>) under Repositories, then connect a token for that host here.</p>
      <div class="fields">
        <label class="field"><span>Check GitHub every</span>${select("pollMinutes", s.pollMinutes, [1, 2, 3, 5, 10, 15].map((m) => [m, `${m} min`]))}</label>
        <label class="field"><span>Reviews are overdue after</span>${select("staleReviewDays", s.staleReviewDays, [1, 2, 3, 5].map((d) => [d, plural(d, "day")]))}</label>
      </div>
      ${toggle({ data: ["setting", "includeTeamReviews"], checked: s.includeTeamReviews, label: "Include team review requests", hint: "Shows “Needs your teams' review” under Pull requests. Otherwise only reviews requested from you directly" })}`
  );
}

function bobSection(s) {
  const st = state.bobStatus || {};
  const helper = st.checking
    ? html`<span class="dot dot--neutral"></span>Looking for the Bob helper…`
    : st.ok
      ? html`<span class="dot dot--success"></span><span>Helper ready · <b>Bob Shell ${st.version}</b></span>`
      : html`<span class="dot dot--${st.code === "missing" ? "warning" : "error"}"></span><span>${st.error || "Not checked yet"}</span>`;
  const setup =
    st.code === "missing"
      ? html`<ol class="steps"><li>Install <a href="https://bob.ibm.com/docs/shell">Bob Shell</a> (it needs Node.js).</li><li>In Terminal, from the extension folder, run <code>sh ai-helper/install.sh</code></li><li>Click <b>Check again</b>.</li></ol>`
      : nothing;
  return section(
    "bob",
    "Bob",
    html`${toggle({ data: ["setting", "ai"], checked: s.ai, label: "Bob actions", hint: "Review briefs, CI explanations, day plans, standups and answers from IBM Bob, when you ask. Only when you click a Bob action, your question and the item's link are sent to IBM through Bob Shell on this computer" })}
      ${s.ai
        ? html`<p class="status-line">${helper}<button class="btn btn--ghost btn--sm" data-action="bob-check">Check again</button><button class="btn btn--ghost btn--sm" data-action="bob-test" ?disabled=${!(s.bobKey && st.ok)}>Send a test prompt</button></p>
            ${setup}
            <form class="field-row" data-form="bob-key">
              <input class="input" type="password" name="key" placeholder=${s.bobKey ? "Paste a new key to replace it" : "Bob API key"} autocomplete="off" aria-label="Bob API key">
              <button class="btn btn--primary" type="submit">${s.bobKey ? "Replace" : "Save"}</button>
              ${s.bobKey ? danger("bob-key-remove", "Remove") : nothing}
            </form>
            <p class="hint">${s.bobKey ? "Key saved. " : ""}Create an <b>Inference</b> key at <a href="https://bob.ibm.com">bob.ibm.com</a> under Settings → API keys. It stays in this browser and is only handed to Bob Shell on this computer.</p>
            <p class="hint">Nothing goes to Bob until you click a Bob action. Bob then works in agent mode, using gh, the web and your local clones, and counts toward your Bob usage.</p>
            ${toggle({ data: ["setting", "bugHunt"], checked: s.bugHunt, label: "Daily bug hunt", hint: "Bob reads one clone a day, taking turns, and reports the most obvious easy-to-fix bug it can find" })}
            <div class="fields"><label class="field"><span>Hunt at</span><input class="input" type="time" data-setting="bugHuntTime" .value=${live(s.bugHuntTime)} ?disabled=${!s.bugHunt}></label></div>
            <p class="hint">If the computer is asleep then, it runs when Chrome is next open. A hunt can take several minutes and uses your Bob quota.</p>`
        : nothing}`
  );
}

function reposSection(s) {
  return section(
    "repos",
    "Repositories",
    html`<p class="hint">Turned-off repos are hidden from the bar, search and your work list.</p>
      ${repos.map((r) => toggle({ data: ["repo", r.id], checked: !s.disabledRepos.includes(r.id), disabled: !r.slug, label: r.name, hint: html`<span class="mono">${r.slug || "no GitHub repo found"}</span>` }))}
      <p class="field-row editor-actions">
        <button class="btn btn--sm" data-action="repo-editor">${icon("edit", 14)}Edit repositories</button>
        <button class="btn btn--ghost btn--sm" data-action="repo-export">Export JSON</button>
      </p>`
  );
}

function notificationsSection(s) {
  return section(
    "notifications",
    "Notifications",
    html`${toggle({ data: ["setting", "notifications"], checked: s.notifications, label: "Desktop notifications", hint: "Shown by Chrome, even when no new tab is open" })}
      <fieldset class="checks" ?disabled=${!s.notifications}>
        <legend>Notify me about</legend>
        ${Object.entries(NOTIFY_LABELS).map(([k, text]) => html`<label class="check"><input type="checkbox" data-notify=${k} .checked=${live(!!s.notifyOn[k])}><span>${text}</span></label>`)}
      </fieldset>
      <button class="btn btn--sm" data-action="test-notification" ?disabled=${!s.notifications}>Send a test notification</button>`
  );
}

function meetingsSection(s) {
  return section(
    "meetings",
    "Meetings",
    html`<p class="hint">Recurring weekday meetings appear under Today and are reminded 5 minutes before.</p>
      <ul class="meetings">
        ${repeat(
          s.meetings,
          (m) => m.id,
          (m) => html`<li data-id=${m.id}>
            <input class="input input--sm" type="time" .value=${live(m.time)} data-meeting="time" aria-label="Start time">
            <input class="input input--sm" .value=${live(m.title)} data-meeting="title" aria-label="Title">
            <label class="minutes"><input class="input input--sm" type="number" min="5" step="5" .value=${live(String(m.minutes))} data-meeting="minutes" aria-label="Length in minutes"><span>min</span></label>
            <button class="icon-btn icon-btn--sm" data-action="meeting-remove" aria-label="Remove ${m.title}">${icon("trash", 16)}</button>
          </li>`
        )}
      </ul>
      <button class="btn btn--sm" data-action="meeting-add">${icon("plus", 14)}Add meeting</button>`
  );
}

const kbd = (...keys) => keys.map((k) => html`<kbd>${k}</kbd>`);
const KEYS = [
  [html`${kbd("/")} or ${kbd("⌘", "K")}`, "Search"],
  [html`${kbd("1")}–${kbd("3")}`, "Switch work tabs"],
  [html`${kbd("J", "K")} or ${kbd("↓", "↑")}`, "Move through your work"],
  [kbd("S"), "Snooze the selected item"],
  [kbd("B"), "Ask Bob about the selected item"],
  [kbd("E"), "Run the selected item's button, such as Ready to merge or Re-run"],
  [kbd("R"), "Sync now"],
  [kbd("A"), "Activity"],
  [kbd("?"), "This list"],
];

const THEMES = [
  ["system", "System"],
  ["light", "Light"],
  ["dark", "Dark"],
];

export function renderSettings() {
  const s = state.settings;
  render(
    html`
      <header class="sheet__head">
        <h2>Settings</h2>
        <button class="icon-btn" data-action="close-settings" aria-label="Close settings">${icon("x", 18)}</button>
      </header>
      <div class="sheet__body">
        ${githubSection(s)}
        ${bobSection(s)}
        ${reposSection(s)}
        ${notificationsSection(s)}
        ${meetingsSection(s)}
        ${section("appearance", "Appearance", html`<div class="segmented" role="radiogroup" aria-label="Theme">${THEMES.map(([v, t]) => html`<button class="segmented__opt" role="radio" aria-checked=${s.theme === v} data-action="theme" data-theme=${v}>${t}</button>`)}</div>`)}
        ${section("keys", "Keyboard", html`<dl class="keys">${KEYS.map(([k, what]) => html`<div><dt>${k}</dt><dd>${what}</dd></div>`)}</dl>`)}
        ${section("reset", "Reset", html`<p class="hint">Removes the token, settings, to-dos and activity from this browser.</p>${danger("reset", "Reset everything", true)}`)}
      </div>`,
    sheet()
  );
}

export function openSettings(id) {
  if (id) openSection = id;
  if (!state.bobStatus?.ok) checkBob();
  renderSettings();
  if (!sheet().open) sheet().showModal();
  if (id) $(`#set-${id}`)?.scrollIntoView({ block: "start" });
}

/** Remembers which section is open across re-renders. */
export function bindSettings() {
  sheet().addEventListener("toggle", (e) => e.target.matches(".setting-section") && e.target.open && (openSection = e.target.id.slice(4)), true);
  sheet().addEventListener("click", (e) => e.target === sheet() && sheet().close());
}

/** Asks the Bob helper whether it's installed; also learns the home folder for VS Code links. */
export async function checkBob() {
  if (!state.settings.ai) return;
  state.bobStatus = { checking: true };
  if (sheet().open) renderSettings();
  state.bobStatus = await bobStatus();
  if (state.bobStatus.home && state.bobStatus.home !== state.settings.homeDir) state.settings = await saveSettings({ homeDir: state.bobStatus.home });
  if (sheet().open) renderSettings();
}

export async function connect(token, form) {
  const host = form.dataset.host || "github.com";
  if (!token) return;
  // api.github.com is in the manifest; an Enterprise host is asked for now, while the click still counts.
  const allowed = host === "github.com" ? true : chrome.permissions.request({ origins: [`https://${host}/*`] });
  const submit = form.querySelector("[type=submit]");
  submit.disabled = true;
  try {
    if (!(await allowed)) throw new Error(`Chrome needs your permission to reach ${host}.`);
    const viewer = await fetchViewer(host, token);
    const { accounts } = await loadSettings();
    // A different account on this host starts fresh.
    if (accounts[host]?.login && accounts[host].login !== viewer.login) {
      await storage.remove(["cache", "snapshot", "status", "activity", "activitySeenAt", "activityClearedAt"]);
      Object.assign(state, { cache: null, status: {}, activity: [], seenAt: null, clearedAt: null });
    }
    state.settings = await saveSettings({ accounts: { ...accounts, [host]: { token, login: viewer.login, scopes: viewer.scopes } } });
    toast(`Connected to ${host} as ${viewer.login}`, "success");
    sheet().close();
    renderAll();
    requestSync();
  } catch (err) {
    toast(`Couldn't connect: ${err.message}`, "error");
  } finally {
    // lit keeps the same button, so it stays disabled unless re-enabled here.
    submit.disabled = false;
  }
}

export function applyTheme() {
  const t = state.settings.theme;
  if (t === "system") delete document.documentElement.dataset.theme;
  else document.documentElement.dataset.theme = t;
  // theme.js reads this before the stylesheet loads, so a forced theme never flashes the other one.
  localStorage.setItem("devdash-theme", t);
}

async function setTheme(theme) {
  state.settings = await saveSettings({ theme });
  applyTheme();
  if (sheet().open) renderSettings();
}

export function toggleTheme() {
  const dark = document.documentElement.dataset.theme === "dark" || (!document.documentElement.dataset.theme && matchMedia("(prefers-color-scheme: dark)").matches);
  setTheme(dark ? "light" : "dark");
}

/** Changing what's tracked resets the comparison baseline, so the next sync doesn't announce everything as new. */
async function resetBaseline() {
  await storage.remove("snapshot");
  requestSync();
}

async function saveMeetings(meetings) {
  state.settings = await saveSettings({ meetings });
  renderSettings();
  renderAll();
}

export const settingsActions = {
  settings: (el) => {
    $("#activity").hidePopover();
    $("#sync-error").hidePopover();
    openSettings(el.dataset.section);
  },
  "close-settings": () => sheet().close(),
  theme: (el) => setTheme(el.dataset.theme),
  "bob-check": checkBob,
  "test-notification": async () => {
    const res = await chrome.runtime.sendMessage({ type: "test-notification" }).catch((err) => ({ ok: false, error: err.message }));
    toast(res?.ok ? "Test notification sent" : "Chrome blocked the notification — check your OS notification settings for Chrome", res?.ok ? "success" : "error");
  },
  "bob-key-remove": async (el) => {
    if (!confirmed(el.dataset.action, "Click again to remove", renderSettings)) return;
    state.settings = await saveSettings({ bobKey: "" });
    renderSettings();
  },
  disconnect: async (el) => {
    const host = el.dataset.host;
    if (!confirmed(`disconnect:${host}`, "Click again to disconnect", renderSettings)) return;
    const { [host]: _, ...accounts } = (await loadSettings()).accounts;
    state.settings = await saveSettings({ accounts });
    if (host !== "github.com") chrome.permissions.remove({ origins: [`https://${host}/*`] }).catch(() => {});
    if (connectedHosts(state.settings).length) requestSync();
    else {
      await storage.remove(["cache", "snapshot", "status", "activity"]);
      Object.assign(state, { cache: null, status: {}, activity: [] });
    }
    renderAll();
    renderSettings();
  },
  reset: async (el) => {
    if (!confirmed(el.dataset.action, "Click again to erase everything", renderSettings)) return;
    await storage.clear();
    localStorage.clear();
    location.reload();
  },
  "meeting-add": async () => {
    await saveMeetings([...state.settings.meetings, { id: uid(), title: "New meeting", time: "15:00", minutes: 30, days: [1, 2, 3, 4, 5] }]);
    $$('[data-meeting="title"]', sheet()).at(-1)?.select();
  },
  "meeting-remove": (el) => saveMeetings(state.settings.meetings.filter((m) => m.id !== el.closest("[data-id]").dataset.id)),
};

/** A field in Settings changed (main.js routes `change` events here). */
export async function onSettingsChange(el) {
  const s = state.settings;
  if (el.dataset.repoToggle) {
    const off = new Set(s.disabledRepos);
    el.checked ? off.delete(el.dataset.repoToggle) : off.add(el.dataset.repoToggle);
    state.settings = await saveSettings({ disabledRepos: [...off] });
    renderAll();
    return resetBaseline();
  }
  if (el.dataset.notify) {
    state.settings = await saveSettings({ notifyOn: { ...s.notifyOn, [el.dataset.notify]: el.checked } });
    return;
  }
  if (el.dataset.meeting) {
    const id = el.closest("[data-id]").dataset.id;
    const value = el.dataset.meeting === "minutes" ? Math.max(5, Number(el.value) || 15) : el.value;
    state.settings = await saveSettings({ meetings: s.meetings.map((m) => (m.id === id ? { ...m, [el.dataset.meeting]: value } : m)) });
    return renderAll();
  }
  const key = el.dataset.setting;
  if (!key) return;
  state.settings = await saveSettings({ [key]: el.type === "checkbox" ? el.checked : el.tagName === "SELECT" ? Number(el.value) : el.value });
  if (key === "includeTeamReviews") resetBaseline();
  if (key === "ai") checkBob();
  if (["notifications", "ai", "bugHunt"].includes(key)) renderSettings();
  renderAll();
}
