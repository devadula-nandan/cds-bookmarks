# Dev Dashboard

A Chrome new tab page for Carbon developers: what needs you on GitHub, ranked, plus every repo's links one click away. Optional [IBM Bob](https://bob.ibm.com) actions brief you on PRs, plan your day and hunt for bugs.

## What's on the page

- **For you**: one ranked list of broken `main`, failing CI, merge conflicts, change requests, PRs ready to merge, overdue reviews, mentions and new replies, grouped into Now, Next and Later. Dependency bumps wait in their own folded group, and anything quiet for 30 days moves to **Stale**. Snooze an item until tomorrow or until it has new activity.
- **One-click fixes** on rows: **Ready to merge** (adds the repo's ready label and turns on auto-merge), **Re-run** failed or stuck CI jobs, **Remove me** from a stale review request, and **Close** a stale PR. Remove me and Close can be undone from the toast.
- **Issues, Pull requests**: GitHub's own views of them, for your repos. Issues: assigned to you, mentioning you and created by you, as on [github.com/issues](https://github.com/issues/assigned). Pull requests: the sections of GitHub's [pull requests inbox](https://github.com/pulls/inbox) (needs your review, needs your teams' review, your drafts, waiting for review or checks, needs action, ready to merge), with review sizes (Quick, Standard or Deep), PRs you've reviewed (new commits flagged) and your week in numbers. Your PRs are placed by the dashboard's own reading of CI and approvals, so one with only a Netlify or Mend failure isn't under Needs action. At the bottom of each tab, folded: **Following**, every issue or PR you reacted to with 👀 or commented on, new replies first; and on Issues, **Needs triage**.
- **Repo bar**: each repo's GitHub, website and Storybook links, `main` status, latest release and **Open in VS Code** for your local clone.
- **Search** (`/` or `⌘K`): your PRs, issues, links and actions. `carbon 23717` jumps to an issue or PR.
- **Today**: recurring meetings, the bug of the day, and to-dos that carry over to the next day.
- **Activity** (bell): everything that changed since you last looked, including your unread [GitHub notifications](https://github.com/notifications).
- **In the background**: syncs every few minutes, sends desktop notifications, and shows the count of urgent items on the toolbar icon.

Shortcuts: `J`/`K` move through your work, `S` snoozes, `B` asks Bob, `E` runs the row's button, `R` syncs, `A` opens Activity, `1`–`3` switch tabs, `?` lists them all.

### How it reads GitHub

- **CI** is judged from the newest run of each GitHub Actions workflow. A run that was cancelled and started again leaves a stale failure in GitHub's own status, so that's ignored, and so are other apps' checks (on Carbon, the Netlify previews and the Mend scan fail often without blocking a merge). A job still running after 6 hours is shown as stuck. A row names the failing checks and links to their logs.
- **Ready to merge** follows the repo's rule, set per repo in `bookmarks.json` or the repo editor (Carbon needs 2 approvals), adds the repo's own "ready to merge" label if it has one, and a PR with `status: visual review 🔍` waits for design review. PRs in the merge queue or with auto-merge on need nothing from you; one that leaves the queue notifies you.
- **Review age** counts from when you were asked (or when the PR was marked ready), not from when the PR was opened.
- **Bots** are apps and machine users named like one (`*-bot`, `*-agent`, `svc-*`), so their comments don't count as replies.
- A warning shows a week before your GitHub token expires.

## Install

Install [Dev Dashboard from the Chrome Web Store](https://chromewebstore.google.com/detail/kkfeeieiijlklgllbahnppmefcfcahkm). It updates itself. Then open a new tab and do steps 3 and 4 below.

Or load it unpacked:

1. Download `dev-dashboard.zip` from the [latest release](https://github.com/devadula-nandan/cds-bookmarks/releases/latest), unzip it and keep the `dev-dashboard` folder somewhere permanent.
2. Open `chrome://extensions`, turn on **Developer mode**, click **Load unpacked** and choose that folder.
3. Open a new tab and choose **Keep it** if Chrome asks.
4. Create a [classic GitHub token](https://github.com/settings/tokens/new?scopes=repo,notifications,read:org,read:project&description=Dev%20Dashboard) with `repo`, `notifications`, `read:org` and `read:project` (for triage statuses on the repo's board), authorize it for the `carbon-design-system` org's SSO, and paste it into the new tab.

The token stays in the extension's storage and is only sent to `api.github.com`. See the [privacy policy](PRIVACY.md).

GitHub Enterprise works too, alongside github.com. Add a repo on your host in **Settings → Repositories → Edit repositories** (say `github.ibm.com/org/repo`, or paste any link into it), then connect a token for that host in **Settings → GitHub**. Chrome asks once for permission to reach the host.

To update an unpacked install, replace the folder's files with a newer release and click the reload icon on the extension's card. Don't remove the extension: that erases your token, settings and to-dos. To track `main` instead, load a clone of this repo and `git pull` to update. Changes land on the `carbon-dev` branch before `main`; check it out to try them first.

## Bob

Bob actions run [Bob Shell](https://bob.ibm.com/docs/shell) 2.0+ on your computer through a small helper.

1. Install Bob Shell, then from the extension folder run `sh ai-helper/install.sh` (`--uninstall` removes it). If you installed from the Chrome Web Store, run it from a clone of this repo or an unzipped release.
2. In **Settings → Bob**, turn on **Bob actions** and paste an **Inference** API key from [bob.ibm.com](https://bob.ibm.com).

| Where | What Bob does |
| --- | --- |
| ✦ on a work row | The right help for that row: review brief, why CI or `main` is failing, a checklist of requested changes, conflict help, merge message, reviewer nudge, what a mention needs, or a plan for an issue |
| Search | **Ask Bob** a question, or **Find with Bob** to turn plain English into a GitHub search |
| Header | **Plan my day**: your 9–5 working day (the next weekday after 5 PM), meetings kept free, assigned issues first |
| Today | **Write standup with Bob**, an editable draft for Slack |
| Activity | **Catch me up** on what changed |
| Issues tab | **Triage with Bob**: type, package, severity and duplicates for issues needing triage |
| Slack icon | Paste a support thread and get a reply draft with sources |
| Today | **Bug of the day**, below |

How it works:

- Each action sends Bob a plain question with the item's link. Bob looks things up itself with `gh` (your own login), the web and your local clones.
- Bob runs in agent mode, with MCP servers and subagents, in an empty folder, or in a clone for triage and bug hunts. It can read, search and run commands such as `gh`, but its file-editing tools are switched off, since most answers are briefs and drafts about text other people wrote. Follow-ups on a bug report are the exception: they can edit files in the hunt's own worktree.
- Tasks run minimised and several can run at once. The button that started one shows its progress, and a toast says when it's ready.
- Answers for work rows, plans, standups and triage are saved, so asking again opens instantly (a row's ✦ turns blue). Follow-ups continue the thread; on drafts they revise the draft, with Undo.
- Every answer has a **Bob Shell log** with Bob's full transcript. Set `SHOW_LOGS` in `src/page/bob.js` to hide it.
- Answers about code (review briefs, CI, conflicts) are kept until the next commit, not the next comment. An answer from before the latest changes still opens, marked as out of date.
- Requests count toward your Bob usage. Nothing is sent until you click a Bob action.

**Bug of the day**: turn on **Daily bug hunt** in Settings → Bob. At the chosen time (9:00 by default) Bob checks out the latest `main` of one clone into its own worktree under `~/.dev-dashboard/hunts/` (your clone isn't touched), finds the most obvious easy-to-fix bug, and reports it with a fix, its confidence and any matching GitHub issue. Repos take turns; a missing clone is skipped. Mark a report **Real bug** or **Not a bug** and Bob sees that on the next hunt in that repo. A hunt stops at 10 units of Bob usage, and a report that ends without its summary says so instead of "No obvious bug found". Follow-ups on a report are saved with it, so closing the sheet keeps the conversation. When an answer changes what the report says, Bob rewrites the report (title, file, confidence and all) as a new version, which the next follow-up and the GitHub issue start from; **Undo** goes back to the version before.

## Repos and links

The repos come from [`bookmarks.json`](bookmarks.json). An entry holds only what can't be worked out:

```json
{
  "repo": "carbon-design-system/carbon",
  "name": "Carbon",
  "clone": "~/Source/carbon",
  "approvals": 2,
  "icon": "<svg …>",
  "links": {
    "GitHub": { "Board": "https://github.com/orgs/carbon-design-system/projects/39/views/12" },
    "Storybooks": { "React": "https://react.carbondesignsystem.com/" }
  }
}
```

- Only `repo` is required: `owner/name` for github.com, or `host/owner/name` (or any link into the repo) for GitHub Enterprise, like `github.ibm.com/org/repo`. `name` defaults to the repo's name, and `approvals` (how many a PR needs before it's ready to merge) to 1.
- Every repo gets its Issues and Pull Requests links. A link to a GitHub project is the sprint board.
- **Ready to merge** adds the repo's own "ready to merge" label, if it has one (Carbon's is `status: ready to merge 🎉`).
- `clone` is optional; without it, the repo gets no VS Code link or bug hunts.

You can also edit the list in **Settings → Repositories → Edit repositories**: the GitHub repo, a name, the local clone, the approvals and any extra links, one per line as `Label https://…` (a line without a link starts a group). That saves your list in the browser, ahead of the file. **Export JSON** downloads it, and **Reset to bookmarks.json** goes back to the file. Lists in the older format are converted when loaded or imported.

## Notifications

Choose which events notify you in **Settings → Notifications**; everything is still listed under the bell. A GitHub token that expires within a week always notifies, once a day. If **Send a test notification** shows nothing, check that the OS allows Chrome's notifications (macOS: **System Settings → Notifications → Google Chrome**) and that Focus or Do Not Disturb is off.

## Code

Plain ES modules with no build step and no dependencies. Edit a file, then reload the extension.

```
manifest.json     the extension: new tab page, background worker, permissions
background.js     background worker: sync timer, notifications, toolbar badge, bug hunts
index.html        the new tab page
style.css         its styles, light and dark
bookmarks.json    the repos and their links
src/              shared by the worker and the page
  core.js         helpers, storage, settings, per-day to-dos and snoozes
  repos.js        the repo list
  github.js       GitHub API: the dashboard (five queries side by side), the notifications inbox, and the row fixes
  insights.js     PR states, priorities, review size, the week in numbers, the header summary, the plain standup
  sync.js         fetch, compare with the last sync, record activity, notify; meeting reminders
  bob.js          talking to Bob Shell, prompts, saved answers
  hunt.js         the daily bug hunt
src/page/         the new tab page only
  main.js         entry point: loads state, wires events and shortcuts, re-renders on storage changes
  ui.js           page state and shared view helpers (rows, lists, switches)
  lit.js          the lit-html pieces the views use
  header.js       greeting, tool buttons, repo bar, Activity drawer
  work.js         the work tabs, row fixes (ready to merge, re-run, remove me, close), snoozing
  today.js        meetings, bug of the day (and its verdicts), to-dos
  bob.js          the Bob sheet and every Bob button
  review.js       the review brief's PR facts, links into the diff, and submitting a review
  search.js       the search box
  settings.js     the Settings sheet
  repo-editor.js  the repo editor
  markdown.js     renders Bob's answers (marked, DOMPurify and Prism, with the dashboard's code blocks and diffs)
  icons.js        line icons
  tooltip.js      the page's one tooltip, for every [data-tooltip]
  theme.js        applies a forced light or dark theme before the page paints
src/vendor/       third-party code, copied as published: lit-html 3.3.3, marked 18.1.1, DOMPurify 3.4.17,
                  Prism 1.30.0 (with the languages Bob uses), uFuzzy 1.0.19 (search), jsonrepair 3.15.0
ai-helper/        the native messaging host that runs Bob Shell, and its installer
scripts/package.sh  builds dist/dev-dashboard.zip
scripts/setup-publishing.sh  one-time Google Cloud setup for the publish workflow
```

Data flows one way: the background worker syncs GitHub into `chrome.storage.local`; the page loads storage into `state` and re-renders whenever it changes. Views are lit-html templates, so a re-render only touches what changed (focus, typed text, scroll and open sections stay put) and every value is escaped. Anything a view shows lives in `state` or its module, never in the DOM alone: change the state, then render. Clicks are routed by `data-action` attributes to the `…Actions` object of the part that owns them.

## Releasing

In GitHub, open **Actions → chrome-web-store-publish → Run workflow** on `main`,
pick `patch`, `minor` or `major`, and run it. The workflow takes the next
version after the newest `v*` tag, uploads the zip to the Chrome Web Store and
submits it for review. Once the store takes it, it tags a `Release x.y.z`
commit `vx.y.z` and makes a GitHub release with `dev-dashboard.zip` attached.
`main` only takes pull requests, so that commit stays off `main` and `version`
in `manifest.json` keeps its value. If the upload fails (for example while the
last version is still in review), nothing is tagged.

From the terminal: `gh workflow run chrome-web-store-publish --ref main -f bump=patch`.

Pushing a `v*` tag yourself also publishes, without bumping, so set `version`
to match the tag first.

The workflow signs in to Google with no stored secret, so there's nothing to
renew. Workload Identity Federation lets it act as a service account, and only
from this repository's `main` and `v*` tags. `scripts/setup-publishing.sh` sets
that up in Google Cloud. The service account is listed in the Chrome Web Store
Developer Dashboard under **Account**.

Don't change `key` in `manifest.json`: it pins the extension ID, which keeps everyone's settings across updates and lets the Bob helper recognize the extension.
