// The repositories the dashboard covers, from bookmarks.json — or from the copy edited in
// Settings → Repositories, which is saved in this browser as `repoData` and wins over the file.
// An entry holds only what can't be worked out: the GitHub repo (on github.com or a GitHub Enterprise
// host), and optionally a name, a local clone, the approvals a PR needs, a logo and extra links. The rest
// (the usual GitHub links, the sprint board) is inferred here, and the ready-to-merge label is read from
// the repo's labels on each sync.

import { repoShort, storage } from "./core.js";

/** Every repo, filled in place by loadRepos(). */
export const repos = [];
let raw = [];

/**
 * `{ host, slug }` from "owner/name" (on github.com) or from any link into the repo, on github.com or a
 * GitHub Enterprise host: "github.ibm.com/org/repo" and "https://github.ibm.com/org/repo/issues" both work.
 * A first part with a dot is a host, since GitHub owners can't have one.
 */
export function parseRepo(value) {
  const m = String(value || "")
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?/i, "")
    .match(/^(?:([\w-]+(?:\.[\w-]+)+)\/)?([\w-]+\/[\w.-]+?)(?:\.git)?(?:[/?#]|$)/);
  return m ? { host: (m[1] || "github.com").toLowerCase(), slug: m[2] } : null;
}

/** "owner/name" on github.com, "github.ibm.com/owner/name" elsewhere: how an entry's repo is saved and named in prompts. */
export const repoName = (r) => (r.host === "github.com" ? r.slug : `${r.host}/${r.slug}`);

/** An entry's `repo` as it's saved, or null when it names no repo. */
export const repoField = (value) => {
  const r = parseRepo(value);
  return r && repoName(r);
};

/** "Carbon AI chat" for "carbon-design-system/carbon-ai-chat": the name when the entry doesn't give one. */
export const nameOf = (slug) => {
  const text = repoShort(slug).replace(/[-_.]+/g, " ");
  return text && text[0].toUpperCase() + text.slice(1);
};

/** The GitHub links every repo gets, from its URL. */
const githubLinks = (url) => ({
  Issues: `${url}/issues`,
  "Issues - commented": `${url}/issues?q=is%3Aissue%20state%3Aopen%20commenter%3A%40me`,
  "Pull Requests - assigned to me": `${url}/pulls?q=is%3Apr+is%3Aopen+user-review-requested%3A%40me`,
  "Pull Requests - opened by me": `${url}/pulls/@me`,
});

/** A repo's issues or pulls link → its repo as saved, else null. */
const issuesRepo = (href) => (/^https:\/\/[^/]+\/[^/]+\/[^/?#]+\/(issues|pulls)/.test(href || "") ? repoField(href) : null);

/**
 * An entry in the old shape ({ id, name, short, github: { buttons }, website, … }) → today's. What the old
 * shape didn't have (the approvals rule) comes from the same repo in `defaults`, the bookmarks.json entries.
 */
export function upgradeRepo(entry, defaults = []) {
  const old = ["github", "website", "storybooks", "others"].filter((key) => entry?.[key]);
  if (!old.length) return entry;
  const repo = old.flatMap((key) => entry[key].buttons || []).map((b) => issuesRepo(b.href)).find(Boolean) || "";
  const links = {};
  for (const key of old) {
    // The repo's own issues and pulls links are the ones every repo gets now.
    const kept = (entry[key].buttons || []).filter((b) => b.href && issuesRepo(b.href) !== repo);
    if (kept.length) links[entry[key].title] = Object.fromEntries(kept.map((b) => [b.label, b.href]));
  }
  const { clone, icon } = entry;
  const approvals = entry.approvals ?? defaults.find((d) => repoField(d.repo)?.toLowerCase() === repo.toLowerCase())?.approvals;
  return JSON.parse(JSON.stringify({ repo, name: entry.short || entry.name, clone, approvals, icon, links: Object.keys(links).length ? links : undefined }));
}

/** One bookmarks.json entry → what the rest of the app uses. */
function build(entry, i) {
  const { host = null, slug = null } = parseRepo(entry.repo) || {};
  const url = slug && `https://${host}/${slug}`;
  const name = entry.name || nameOf(slug) || "Untitled repo";
  const { GitHub, ...rest } = entry.links || {};
  const groups = Object.entries({ GitHub: { ...GitHub, ...(url && githubLinks(url)) }, ...rest })
    .map(([title, links]) => ({ title, links: Object.entries(links || {}).map(([label, href]) => ({ label, href })) }))
    .filter((g) => g.links.length);
  return {
    id: slug ? repoName({ host, slug }).toLowerCase().replace(/[^a-z0-9-]/g, "-") : `repo-${i}`,
    name,
    short: name,
    logo: entry.icon,
    clone: entry.clone || null,
    host,
    slug,
    url,
    // The sprint board is whichever link points at a GitHub project on the repo's host.
    board: groups.flatMap((g) => g.links).find((l) => l.href?.startsWith(`https://${host}/orgs/`) && /\/orgs\/[^/]+\/projects\/\d+/.test(l.href))?.href || null,
    // The repo's merge rule: approvals a PR needs (Carbon: 2).
    approvals: Number(entry.approvals) || 1,
    groups,
  };
}

export async function fileRepos() {
  try {
    return (await (await fetch(chrome.runtime.getURL("bookmarks.json"))).json()).map((e) => upgradeRepo(e));
  } catch (err) {
    console.error("Couldn't load bookmarks.json", err);
    return [];
  }
}

async function loadRepos() {
  const { repoData } = await storage.get("repoData");
  const file = await fileRepos();
  raw = Array.isArray(repoData) ? repoData.map((e) => upgradeRepo(e, file)) : file;
  const built = raw.map(build);
  // IDs that come out the same ("org/foo.bar" and "org/foo-bar") are told apart by the repos' full names.
  const seen = built.map((r) => r.id);
  for (const r of built) if (r.slug && seen.indexOf(r.id) !== seen.lastIndexOf(r.id)) r.id = repoName(r).toLowerCase();
  repos.splice(0, repos.length, ...built);
  return repos;
}

/** Resolves once the list has loaded. Reassigned when the background worker reloads it. */
export let reposReady = loadRepos();
export const reloadRepos = () => (reposReady = loadRepos());

/** The entries as stored, for the editor and Export JSON. */
export const rawRepos = () => structuredClone(raw);

/** Repos with a GitHub repo that the user hasn't switched off. */
export const enabledRepos = (settings) => repos.filter((r) => r.slug && !settings.disabledRepos.includes(r.id));

export const repoBySlug = (slug) => repos.find((r) => r.slug?.toLowerCase() === String(slug).toLowerCase());

/** The GitHub hosts the enabled repos are on, github.com first. */
export const repoHosts = (settings) => [...new Set(enabledRepos(settings).map((r) => r.host))].sort((a, b) => (b === "github.com") - (a === "github.com"));

/** "Carbon" for "carbon-design-system/carbon". */
export const repoLabel = (slug) => repoBySlug(slug)?.short || repoShort(slug);
