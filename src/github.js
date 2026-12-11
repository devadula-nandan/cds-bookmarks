// Talking to GitHub: one GraphQL query for the whole dashboard, the notifications inbox, and the few
// changes the page makes for you (labels, auto-merge, re-runs, review requests, closing a PR).
// Every call names its host: github.com or a GitHub Enterprise Server such as github.ibm.com.

import { apiUrl, previousWorkday, todayKey } from "./core.js";
import { isBot } from "./insights.js";

class GitHubError extends Error {
  constructor(message, status, sso = null) {
    super(message);
    this.status = status;
    // Set when an org's SAML SSO hasn't been authorized for the token: the page links to it.
    this.sso = sso;
  }
}

/** "2026-11-30 12:00:00 UTC" (how GitHub says when a token expires) → ISO, or null. */
function expiry(header) {
  if (!header) return null;
  const at = Date.parse(header) || Date.parse(header.replace(" ", "T").replace(" UTC", "Z"));
  return at ? new Date(at).toISOString() : null;
}

async function request(host, path, token, init = {}) {
  const url = apiUrl(host, path);
  let res;
  try {
    res = await fetch(url, {
      ...init,
      headers: { Accept: "application/vnd.github+json", Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    });
  } catch {
    throw new GitHubError(`Couldn't reach ${new URL(url).host}. Check your network, VPN or proxy.`, 0);
  }
  const header = res.headers.get("X-GitHub-SSO") || "";
  const sso = header.match(/url=(\S+)/)?.[1] || (header.includes("required") ? `https://${host}/settings/tokens` : null);
  // Some changes answer with no body (204), or an empty one (re-runs).
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {}
  if (res.status === 401) throw new GitHubError(`${host} rejected the token (401). It may be expired, revoked, or for a different GitHub host.`, 401);
  if (!res.ok) throw new GitHubError(json?.message ? `${host} said: ${json.message} (${res.status})` : `${host} request failed (${res.status})`, res.status, sso);
  return { json, sso, scopes: res.headers.get("X-OAuth-Scopes"), expires: expiry(res.headers.get("GitHub-Authentication-Token-Expiration")) };
}

/** Returns `{ data, errors, sso, scopes, expires }`; `scopes` is null for fine-grained tokens. */
async function graphql(host, token, query, variables = {}) {
  const { json, sso, scopes, expires } = await request(host, "/graphql", token, { method: "POST", body: JSON.stringify({ query, variables }) });
  const errors = [...new Set((json.errors || []).map((e) => e.message))];
  if (errors.length && !json.data) throw new GitHubError(errors[0], 200, sso);
  return { data: json.data, errors, sso, scopes, expires };
}

export async function fetchViewer(host, token) {
  const { data, scopes } = await graphql(host, token, "query { viewer { login name } }");
  return { ...data.viewer, scopes };
}

// ---------- the dashboard query ----------

const ACTOR = "author { __typename login }";

const PR_FIELDS = `
  __typename id number title url createdAt updatedAt isDraft mergedAt
  reviewDecision mergeable additions deletions changedFiles
  autoMergeRequest { enabledAt } mergeQueueEntry { state position }
  repository { nameWithOwner }
  ${ACTOR}
  labels(first: 10) { nodes { name } }
  commits(last: 1) { nodes { commit { committedDate statusCheckRollup { state } } } }
  latestReviews: latestOpinionatedReviews(first: 10) { nodes { state ${ACTOR} } }`;

/** When a PR was marked ready for review. Timelines are slow to fetch, so only the lists that need it ask. */
const READY = "readyEvents: timelineItems(itemTypes: [READY_FOR_REVIEW_EVENT], last: 1) { nodes { ... on ReadyForReviewEvent { createdAt } } }";

const ISSUE_FIELDS = `
  __typename id number title url createdAt updatedAt
  repository { nameWithOwner }
  ${ACTOR}
  labels(first: 10) { nodes { name } }`;

/** Threads the viewer follows: their 👀 reactions and the latest replies. */
const FOLLOW_FIELDS = `
  closed
  reactionGroups { content viewerHasReacted }
  recent: comments(last: 10) { nodes { ${ACTOR} createdAt url reactionGroups { content viewerHasReacted } } }`;

const MY_REVIEW = "myReviews: reviews(author: $login, last: 1) { nodes { state submittedAt } }";

/** When reviews were requested, so a review's age counts from the request rather than from the PR's creation. */
const REQUESTS = "requests: timelineItems(itemTypes: [REVIEW_REQUESTED_EVENT], last: 10) { nodes { ... on ReviewRequestedEvent { createdAt requestedReviewer { __typename ... on User { login } } } } }";

/** Who's asked for a review now: requests still open, which the events above can't tell (they may be answered, or older than the last ten). */
const OPEN_REQUESTS = "reviewRequests(first: 30) { nodes { requestedReviewer { ... on User { login } } } }";

/** The first reviews on a merged PR, for how long it waited. */
const FIRST_REVIEWS = `firstReviews: reviews(first: 10) { nodes { submittedAt ${ACTOR} } }`;

/** Every check on a commit, so CI can be judged from the newest run of each (see ciState). */
const CONTEXTS = `contexts(first: 100) { pageInfo { hasNextPage } nodes {
  __typename
  ... on CheckRun { name status conclusion startedAt detailsUrl checkSuite { createdAt app { slug } workflowRun { databaseId workflow { databaseId } } } }
  ... on StatusContext { context state targetUrl createdAt }
} }`;

const CHECKS = `checks: commits(last: 1) { nodes { commit { statusCheckRollup { state ${CONTEXTS} } } } }`;

/** Whether I may turn on auto-merge, for Ready to merge. Slow (50 PRs take over 10 seconds), so only my own PRs ask. */
const CAN_AUTO_MERGE = "viewerCanEnableAutoMerge";

/** Carbon spells it with the emoji's shortcode, other repos with the emoji itself. */
export const TRIAGE_LABELS = ["status: needs triage 🕵️‍♀️", "status: needs triage :female_detective:"];
const triageQuery = (scope) => `is:issue is:open label:${TRIAGE_LABELS.map((l) => `"${l}"`).join(",")} ${scope}`;

const search = (name, first, extra = "", prExtra = "") => `
  ${name}: search(type: ISSUE, query: $${name}, first: ${first}) {
    issueCount
    nodes { ... on PullRequest { ${PR_FIELDS} ${extra} ${prExtra} } ... on Issue { ${ISSUE_FIELDS} ${extra} } }
  }`;

/** Each search: how many results, extra fields for issues and PRs, and extra fields for PRs only. */
const SEARCHES = {
  reviews: [50, "", READY + REQUESTS + OPEN_REQUESTS],
  mine: [50, "", READY + CHECKS + CAN_AUTO_MERGE],
  assigned: [50],
  mentions: [30],
  triage: [30],
  merged: [30, "", READY + FIRST_REVIEWS],
  reviewed: [50, "", MY_REVIEW],
  commented: [30, FOLLOW_FIELDS],
  eyes: [30, FOLLOW_FIELDS],
  reviewedOpen: [30, "", MY_REVIEW],
  // The rest are only for the tabs, which follow GitHub's own views.
  teamReviews: [30, "", READY + REQUESTS + OPEN_REQUESTS],
  created: [30],
  mentioning: [30],
};

/**
 * The dashboard is fetched as five queries side by side. One query for everything took about as long as
 * GitHub allows (10 seconds) and failed with a 502 when it ran over. Parts are quicker, and if one part
 * fails the rest still show. Review requests (up to 50 PRs with team requests on), team review requests and
 * the 👀 scan are the slowest, so each gets a part of its own; each part takes about 3–6 seconds.
 */
const PARTS = [["reviews"], ["mine", "mentions"], ["eyes"], ["assigned", "triage", "merged", "reviewed", "commented", "reviewedOpen", "created", "mentioning"], ["teamReviews"]];
// The lightest part also brings the viewer, repo health and the threads remembered by id.
const EXTRAS_PART = PARTS[3];

function dashboardQuery(names, repos) {
  const health = repos
    .map((r, i) => {
      const [owner, name] = r.slug.split("/");
      return `
      repo${i}: repository(owner: "${owner}", name: "${name}") {
        viewerDefaultMergeMethod
        readyLabels: labels(first: 5, query: "ready to merge") { nodes { name } }
        releases(first: 1, orderBy: { field: CREATED_AT, direction: DESC }) { nodes { tagName publishedAt url isPrerelease } }
        defaultBranchRef { name target { ... on Commit { oid committedDate url messageHeadline statusCheckRollup { state ${CONTEXTS} } } } }
      }`;
    })
    .join("");
  const body = names.map((n) => search(n, ...SEARCHES[n])).join("");
  const extras = names === EXTRAS_PART;
  const vars = [...names.map((n) => `$${n}: String!`), ...(body.includes("$login") ? ["$login: String!"] : []), ...(extras ? ["$watched: [ID!]!"] : [])];
  return `
    query Dashboard(${vars.join(", ")}) {
      ${body}
      ${extras ? `viewer { login name }\n      rateLimit { remaining limit }\n      ${health}\n      watched: nodes(ids: $watched) { ... on PullRequest { ${PR_FIELDS} ${FOLLOW_FIELDS} } ... on Issue { ${ISSUE_FIELDS} ${FOLLOW_FIELDS} } }` : ""}
    }`;
}

const eyesOn = (groups) => (groups || []).some((g) => g.content === "EYES" && g.viewerHasReacted);

/** A login as GitHub's REST API spells it. GraphQL leaves the "[bot]" off apps, which made codecov and netlify look human. */
const who = (actor) => (!actor ? "ghost" : actor.__typename === "Bot" ? `${actor.login}[bot]` : actor.login);

const FAILED = ["FAILURE", "ERROR", "TIMED_OUT", "STARTUP_FAILURE", "ACTION_REQUIRED", "CANCELLED", "STUCK"];

// GitHub Actions stops a job after 6 hours, so a check still running after that is stuck and needs a re-run.
const STUCK_MS = 6 * 3600000;

function result(n) {
  if (n.__typename !== "CheckRun") return n.state;
  if (n.status === "COMPLETED") return n.conclusion;
  return n.startedAt && Date.now() - Date.parse(n.startedAt) > STUCK_MS ? "STUCK" : "PENDING";
}

/**
 * CI from the newest run of each workflow. GitHub's own rollup counts every run on the commit, so a run that
 * was cancelled and started again (Carbon cancels CI whenever a PR is pushed or marked ready) leaves a stale
 * failure on a green PR, sometimes under a job name the new run doesn't use, such as "avt-runner" before its
 * matrix expanded. Only GitHub Actions counts: on Carbon, the Netlify previews and the Mend scan fail often
 * without blocking a merge. A repo with no Actions checks falls back to all of them.
 * Takes a commit's statusCheckRollup. Returns `{ state, failing: [{ name, url, runId }] }`, or null when there's
 * nothing to go on.
 */
function ciState(rollup) {
  const nodes = rollup?.contexts?.nodes || [];
  const actions = nodes.filter((n) => n.checkSuite?.app?.slug === "github-actions");
  const counted = actions.length ? actions : nodes;
  // The newest check suite of each workflow (or app); older suites were superseded, whatever they reported.
  const suiteOf = (n) => n.checkSuite?.workflowRun?.workflow?.databaseId ?? n.checkSuite?.app?.slug ?? "status";
  const newestSuite = new Map();
  for (const n of counted) if ((n.checkSuite?.createdAt || "") > (newestSuite.get(suiteOf(n)) || "")) newestSuite.set(suiteOf(n), n.checkSuite.createdAt);
  // Within it, the newest run of each check: a re-run of a failed job replaces the failure.
  const newest = new Map();
  for (const n of counted) {
    if (n.checkSuite && n.checkSuite.createdAt !== newestSuite.get(suiteOf(n))) continue;
    const name = n.name || n.context;
    const key = `${suiteOf(n)}/${name}`;
    if (name && (!newest.has(key) || (n.startedAt || n.createdAt || "") > (newest.get(key).startedAt || newest.get(key).createdAt || ""))) newest.set(key, n);
  }
  if (!newest.size) return null;
  const runs = [...newest.values()].map((n) => {
    const res = result(n);
    return { name: `${n.name || n.context}${res === "STUCK" ? " (stuck)" : ""}`, url: n.detailsUrl || n.targetUrl || null, runId: n.checkSuite?.workflowRun?.databaseId || null, result: res };
  });
  // A run that's still going (or stuck) can't be re-run: GitHub refuses until it finishes, so its failures get no runId.
  const busy = new Set(runs.filter((r) => r.result === "PENDING" || r.result === "STUCK").map((r) => r.runId));
  const failing = runs.filter((r) => FAILED.includes(r.result)).map(({ name, url, runId }) => ({ name, url, runId: busy.has(runId) ? null : runId }));
  const pending = runs.some((r) => r.result === "PENDING" || r.result === "EXPECTED");
  const state = failing.length ? "FAILURE" : pending ? "PENDING" : "SUCCESS";
  // Past the first 100 checks the rest weren't read: never call green what GitHub's own rollup doesn't.
  if (state === "SUCCESS" && rollup.contexts.pageInfo?.hasNextPage && rollup.state && rollup.state !== "SUCCESS") return { state: rollup.state, failing };
  return { state, failing };
}

const askedDirectly = (node, login) => !!node.reviewRequests?.nodes?.some((r) => r.requestedReviewer?.login === login);

/** The newest review request for me, while it's still open (or, failing that, for one of my teams). */
function requestedAt(node, login) {
  const asked = node.requests?.nodes?.filter((e) => e.createdAt) || [];
  const mine = askedDirectly(node, login) && asked.filter((e) => e.requestedReviewer?.login === login).at(-1);
  return (mine || asked.filter((e) => e.requestedReviewer?.__typename === "Team").at(-1))?.createdAt || null;
}

/** A GraphQL node → the flat item the app uses. `ctx` is `{ login, approvals: { slug: count } }`. */
function toItem(node, ctx) {
  if (!node?.repository) return null;
  const { login } = ctx;
  const isPR = node.__typename === "PullRequest";
  const reviews = node.latestReviews?.nodes || [];
  const commit = node.commits?.nodes?.[0]?.commit;
  const checks = node.checks && ciState(node.checks.nodes?.[0]?.commit?.statusCheckRollup);
  const myReview = node.myReviews?.nodes?.[0];
  const author = who(node.author);
  const comments = node.recent?.nodes;
  const reply = comments?.filter((c) => c.author && c.author.login !== login && !isBot(who(c.author))).at(-1);
  const repo = node.repository.nameWithOwner;
  return {
    id: node.id,
    kind: isPR ? "pr" : "issue",
    number: node.number,
    title: node.title,
    url: node.url,
    repo,
    author,
    createdAt: node.createdAt,
    updatedAt: node.updatedAt,
    labels: (node.labels?.nodes || []).map((l) => l.name),
    ...(isPR && {
      draft: node.isDraft,
      // When it was marked ready for review (its creation, if it never was a draft): reviews wait from here.
      readyAt: node.readyEvents?.nodes?.[0]?.createdAt || node.createdAt,
      requestedAt: requestedAt(node, login),
      // Asked directly, not only through a team: "Remove me" can only take back a request like that.
      askedMe: askedDirectly(node, login),
      reviewDecision: node.reviewDecision,
      mergeable: node.mergeable,
      additions: node.additions,
      deletions: node.deletions,
      files: node.changedFiles,
      mergedAt: node.mergedAt,
      ci: checks?.state || commit?.statusCheckRollup?.state || null,
      failingChecks: checks?.failing || [],
      lastCommitAt: commit?.committedDate || null,
      myReview: myReview && { state: myReview.state, at: myReview.submittedAt },
      approvals: reviews.filter((r) => r.state === "APPROVED").map((r) => who(r.author)),
      changeRequests: reviews.filter((r) => r.state === "CHANGES_REQUESTED").map((r) => who(r.author)),
      // How many approvals the repo wants before merging (Settings → Repositories → Edit repositories).
      approvalsNeeded: ctx.approvals?.[repo.toLowerCase()] || 1,
      queue: node.mergeQueueEntry ? { state: node.mergeQueueEntry.state, position: node.mergeQueueEntry.position } : null,
      autoMerge: !!node.autoMergeRequest,
      canAutoMerge: !!node.viewerCanEnableAutoMerge,
      firstReviewAt: node.firstReviews?.nodes?.find((r) => who(r.author) !== author && !isBot(who(r.author)))?.submittedAt || null,
    }),
    // Only for threads the viewer follows.
    follow: comments && {
      eyes: eyesOn(node.reactionGroups) || comments.some((c) => eyesOn(c.reactionGroups)),
      closed: node.closed,
      myCommentAt: comments.filter((c) => c.author?.login === login).at(-1)?.createdAt || null,
      lastReply: reply ? { author: who(reply.author), at: reply.createdAt, url: reply.url } : null,
    },
  };
}

const list = (result, ctx) => ({ total: result?.issueCount || 0, items: (result?.nodes || []).map((n) => toItem(n, ctx)).filter(Boolean) });

/**
 * Threads to follow: ones with the viewer's 👀 (spotted among recently updated items, then remembered
 * by id in `watching`) and ones they commented on. A reply is new when it's after the viewer's last
 * comment, or after the thread was first watched.
 */
function following(commented, eyed, watching) {
  const out = new Map();
  const add = (item, reason) => {
    if (!item.follow || item.follow.closed) return;
    const entry = out.get(item.id) || { ...item, reasons: [] };
    if (!entry.reasons.includes(reason)) entry.reasons.push(reason);
    out.set(item.id, entry);
  };
  // Threads I commented on come with their reactions too, so a 👀 on one counts however long it's been quiet.
  [...eyed, ...commented].filter((i) => i.follow?.eyes).forEach((i) => add(i, "eyes"));
  commented.forEach((i) => add(i, "commented"));
  const now = new Date().toISOString();
  return [...out.values()].map((i) => {
    const since = i.follow.myCommentAt || watching[i.id]?.addedAt || (i.reasons.includes("eyes") ? now : null);
    const reply = i.follow.lastReply;
    return { ...i, follow: { ...i.follow, newReply: !!reply && (!since || reply.at > since) } };
  });
}

// ---------- triage on the repos' boards ----------

/** ["carbon-design-system", "39"] from a board link like github.com/orgs/carbon-design-system/projects/39/views/12. */
const boardOf = (url) => url?.match(/\/orgs\/([^/]+)\/projects\/(\d+)/)?.slice(1);

const onBoard = (i, body) => `b${i}: organization(login: $org${i}) { projectV2(number: $n${i}) { ${body} } }`;

/**
 * Open issues in these repos whose Status on the repo's board is a triage one (Carbon's is "🕵️‍♀️ Triage").
 * A board's filter needs a status's exact name, so the first query reads each board's statuses and the
 * second asks for the items. Needs the token's `read:project` scope; without it this throws.
 */
async function fetchBoardTriage(host, token, repos, ctx) {
  const boards = [...new Map(repos.map((r) => boardOf(r.board)).filter(Boolean).map(([org, n]) => [`${org}/${n}`, { org, n: Number(n) }])).values()];
  if (!boards.length) return [];
  const vars = (list) => Object.assign({}, ...list.map((b, i) => ({ [`org${i}`]: b.org, [`n${i}`]: b.n })));
  const params = (list, extra = "") => list.map((_, i) => `$org${i}: String!, $n${i}: Int!${extra && `, $${extra}${i}: String!`}`).join(", ");
  const statusField = 'field(name: "Status") { ... on ProjectV2SingleSelectField { options { name } } }';
  const { data } = await graphql(host, token, `query(${params(boards)}) { ${boards.map((_, i) => onBoard(i, statusField)).join(" ")} }`, vars(boards));
  const triage = boards
    .map((b, i) => ({ ...b, statuses: (data[`b${i}`]?.projectV2?.field?.options || []).map((o) => o.name).filter((name) => /triage/i.test(name)) }))
    .filter((b) => b.statuses.length);
  if (!triage.length) return [];
  const items = (i) => `items(first: 100, query: $q${i}) { nodes { content { ... on Issue { ${ISSUE_FIELDS} } } } }`;
  const queries = Object.fromEntries(triage.map((b, i) => [`q${i}`, `is:issue is:open status:${b.statuses.map((s) => `"${s}"`).join(",")}`]));
  const res = await graphql(host, token, `query(${params(triage, "q")}) { ${triage.map((_, i) => onBoard(i, items(i))).join(" ")} }`, { ...vars(triage), ...queries });
  const slugs = new Set(repos.map((r) => r.slug.toLowerCase()));
  return triage
    .flatMap((_, i) => res.data[`b${i}`]?.projectV2?.items?.nodes || [])
    .map((n) => toItem(n.content, ctx))
    .filter((i) => i && slugs.has(i.repo.toLowerCase()));
}

export async function fetchDashboard({ host, token, login, repos, includeTeamReviews, watching = {} }) {
  const scope = repos.map((r) => `repo:${r.slug}`).join(" ");
  const daysAgo = (n) => todayKey(new Date(Date.now() - n * 86400000));
  const queries = {
    reviews: `is:pr is:open draft:false archived:false ${includeTeamReviews ? "review-requested" : "user-review-requested"}:${login} ${scope}`,
    mine: `is:pr is:open author:${login} ${scope}`,
    assigned: `is:open assignee:${login} archived:false ${scope}`,
    mentions: `is:open mentions:${login} -author:${login} updated:>=${daysAgo(7)} ${scope}`,
    triage: triageQuery(scope),
    merged: `is:pr is:merged author:${login} merged:>=${daysAgo(7)} ${scope}`,
    // A week of reviews: the standup takes the ones since the last workday, the Pull requests tab the week.
    reviewed: `is:pr reviewed-by:${login} -author:${login} updated:>=${daysAgo(7)} ${scope}`,
    commented: `is:open commenter:${login} -author:${login} updated:>=${daysAgo(30)} ${scope} sort:updated-desc`,
    // There's no "reacted by me" search, so scan what changed lately for the viewer's 👀.
    eyes: `is:open updated:>=${daysAgo(3)} ${scope} sort:updated-desc`,
    reviewedOpen: `is:pr is:open reviewed-by:${login} -author:${login} ${scope}`,
    // GitHub's own views: the pull requests inbox's "Needs your teams' review", and the issues dashboard's
    // "Created by me" and "Mentioning me".
    teamReviews: `is:pr is:open draft:false archived:false team-review-requested-user:${login} ${scope} sort:updated-desc`,
    created: `is:issue is:open author:${login} archived:false ${scope} sort:updated-desc`,
    mentioning: `is:issue is:open mentions:${login} archived:false ${scope} sort:updated-desc`,
  };
  if (!includeTeamReviews) delete queries.teamReviews;

  // GitHub spells a repo its own way ("nameWithOwner"), which may differ in case from how it was typed.
  const ctx = { login, approvals: Object.fromEntries(repos.map((r) => [r.slug.toLowerCase(), r.approvals])) };
  // Board statuses are extra: a token without `read:project` still gets the triage label.
  const boardTriage = fetchBoardTriage(host, token, repos, ctx).catch(() => []);
  const watched = Object.keys(watching).slice(0, 60);
  const results = await Promise.allSettled(
    PARTS.filter((names) => names.every((n) => queries[n])).map((names) => {
      const vars = Object.fromEntries(names.map((n) => [n, queries[n]]));
      const query = dashboardQuery(names, repos);
      return graphql(host, token, query, { ...vars, ...(query.includes("$login") && { login }), ...(names === EXTRAS_PART && { watched }) });
    })
  );
  const ok = results.filter((r) => r.status === "fulfilled").map((r) => r.value);
  if (!ok.length) throw results[0].reason;
  const data = Object.assign({}, ...ok.map((r) => r.data));
  const errors = [...ok.flatMap((r) => r.errors), ...results.filter((r) => r.status === "rejected").map((r) => r.reason.message)];
  const { sso, scopes, expires } = ok[0];
  // "repos" (each repo's main, release and labels) comes with the viewer, in the lightest part.
  const failed = [...Object.keys(queries).filter((k) => !data[k]), ...(data.viewer ? [] : ["repos"])];
  if (failed.length === Object.keys(queries).length) throw new GitHubError(errors[0] || `${host} returned no data for your searches.`, 200, sso);

  const health = {};
  repos.forEach((r, i) => {
    const node = data[`repo${i}`];
    const head = node?.defaultBranchRef?.target;
    if (!node) return;
    const ci = ciState(head?.statusCheckRollup);
    health[r.slug] = {
      release: node.releases?.nodes?.[0] || null,
      mergeMethod: node.viewerDefaultMergeMethod || "SQUASH",
      // The label Ready to merge adds, if the repo has one (Carbon: "status: ready to merge 🎉").
      readyLabel: node.readyLabels?.nodes?.find((l) => /ready.to.merge/i.test(l.name))?.name || null,
      main: head && {
        branch: node.defaultBranchRef.name,
        state: ci?.state || head.statusCheckRollup?.state || null,
        failing: ci?.failing || [],
        url: head.url,
        sha: head.oid.slice(0, 7),
        message: head.messageHeadline,
        committedAt: head.committedDate,
      },
    };
  });

  // Needs triage: the label, or a triage status on the board. The label search's count covers the first.
  const labelled = list(data.triage, ctx);
  const triageLabel = (i) => i.labels.some((l) => TRIAGE_LABELS.includes(l));
  const fromBoard = (await boardTriage).filter((i, n, all) => !labelled.items.some((l) => l.id === i.id) && all.findIndex((o) => o.id === i.id) === n);
  const triage = { total: labelled.total + fromBoard.filter((i) => !triageLabel(i)).length, items: [...labelled.items, ...fromBoard] };

  const eyed = [...list(data.eyes, ctx).items, ...(data.watched || []).map((n) => toItem(n, ctx)).filter(Boolean)];
  const commented = list(data.commented, ctx).items;
  return {
    fetchedAt: new Date().toISOString(),
    viewer: data.viewer,
    rateLimit: data.rateLimit,
    tokenExpires: expires,
    reviews: list(data.reviews, ctx),
    mine: list(data.mine, ctx),
    assigned: list(data.assigned, ctx),
    mentions: list(data.mentions, ctx),
    triage,
    merged: list(data.merged, ctx),
    reviewed: list(data.reviewed, ctx),
    reviewedOpen: list(data.reviewedOpen, ctx),
    teamReviews: list(data.teamReviews, ctx),
    created: list(data.created, ctx),
    mentioning: list(data.mentioning, ctx),
    following: following(commented, eyed, watching),
    // Every thread seen this sync, with or without the viewer's 👀, to keep the watch list current.
    eyesSeen: [...eyed, ...commented].map((i) => ({ id: i.id, eyes: !!i.follow?.eyes && !i.follow.closed })),
    repos: health,
    warnings: errors,
    failed,
    sso,
    scopes,
  };
}

// ---------- the notifications inbox ----------

/** GitHub's own unread notifications for these repos. Needs a classic token with the `notifications` or `repo` scope. */
export async function fetchInbox(host, token, repos) {
  const slugs = new Set(repos.map((r) => r.slug.toLowerCase()));
  const { json } = await request(host, "/notifications?per_page=50", token);
  return json
    .filter((t) => slugs.has(t.repository.full_name.toLowerCase()))
    .map((t) => ({
      id: t.id,
      reason: t.reason,
      unread: t.unread,
      updatedAt: t.updated_at,
      repo: t.repository.full_name,
      title: t.subject.title,
      url: t.subject.url
        ? t.subject.type === "Release"
          ? `${t.repository.html_url}/releases`
          : t.subject.url.replace(t.repository.url, t.repository.html_url).replace(/\/pulls\/(\d+)/, "/pull/$1").replace("/commits/", "/commit/")
        : `${t.repository.html_url}/notifications`,
    }));
}

// ---------- changes made from the page ----------
// Each runs as the token's owner, only when the user clicks for it.

export const addLabels = (host, token, slug, number, labels) => request(host, `/repos/${slug}/issues/${number}/labels`, token, { method: "POST", body: JSON.stringify({ labels }) });

/** GitHub merges the PR, or adds it to the merge queue, once its checks and reviews pass. A merge queue ignores `method`. */
export async function enableAutoMerge(host, token, prId, method = "SQUASH") {
  const { errors } = await graphql(host, token, "mutation($id: ID!, $method: PullRequestMergeMethod) { enablePullRequestAutoMerge(input: { pullRequestId: $id, mergeMethod: $method }) { clientMutationId } }", { id: prId, method });
  if (errors.length) throw new GitHubError(errors[0], 200);
}

export const rerunFailedJobs = (host, token, slug, runId) => request(host, `/repos/${slug}/actions/runs/${runId}/rerun-failed-jobs`, token, { method: "POST" });

export const requestReviewers = (host, token, slug, number, reviewers) => request(host, `/repos/${slug}/pulls/${number}/requested_reviewers`, token, { method: "POST", body: JSON.stringify({ reviewers }) });

export const removeReviewer = (host, token, slug, number, login) => request(host, `/repos/${slug}/pulls/${number}/requested_reviewers`, token, { method: "DELETE", body: JSON.stringify({ reviewers: [login] }) });

/** Approves (`APPROVE`), requests changes (`REQUEST_CHANGES`) or comments (`COMMENT`) on a PR, with `body` as the review's comment. */
export const submitReview = (host, token, slug, number, event, body = "") => request(host, `/repos/${slug}/pulls/${number}/reviews`, token, { method: "POST", body: JSON.stringify({ event, body }) });

/** "closed" or "open" (to undo a close). */
export const setPrState = (host, token, slug, number, state) => request(host, `/repos/${slug}/pulls/${number}`, token, { method: "PATCH", body: JSON.stringify({ state }) });
