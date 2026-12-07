---
description: Set up vuong-docsync for a project, step by step (the sync operator, once per project); a team member learns there is nothing to set up
argument-hint: "(no arguments: the command asks)"
---

`$DOCS` = `python3 "${CLAUDE_PLUGIN_ROOT}/scripts/docs.py"` (Windows: `py -3` instead of `python3`, or `python`).

# How to run this setup

Talk in the user's language. This is a **wizard**, not a report:

- **One step per message.** Start each one with `Step N/8 – <name>`. Say in one or two sentences what the step is for, then give **one** action or **one** question, and stop. Never list the steps that come later. Never ask for something before its step.
- **Every question has numbered options.** The user answers with the number only, for example `1`. Put the option you recommend first and mark it *(recommended)*. When a value has to be typed (a folder, a link, a URL), ask for that one value alone.
- **After each step**, run `$DOCS init` again. It prints the steps in order: ✓ for each step done, then the single `✗ … → NEXT:` step, then `·` for the steps after it. Go on with the NEXT step only.
- **Show command output** only when it matters to the user: a key to paste, a sign-in code, an error. Otherwise give a one-line summary.
- **Errors:** explain in plain words what went wrong and how to fix it, then repeat the same step.
- If the user asks whether the client ID or tenant ID is a secret: neither is. They identify the app and the company directory. The app has no client secret (people sign in with a device code), and no one can read files without a person signing in. They still belong in the project's `docsync.json` only, not in a public place.

## Step 1/8 – Who are you
Run `$DOCS init` from the current folder.
- If it prints "you are a reader, nothing to set up", the user is in a clone of the mirror. Tell them they are done and give an example question, such as "what changed in the DD of screen X?". Stop.
- Otherwise ask:
  ```
  What will you do with the documents?
  1. Set up the sync for the project (operator: one person or one machine fetches new versions)
  2. Only read the documents (team member)
  ```
  If they answer 2: they need **read** access to the mirror repo (GitLab role *Reporter*), then `git clone <mirror url>`, then open Claude Code inside the clone. Stop.

## Step 2/8 – Where the setup lives
The operator needs a folder of their own for the project's `docsync.json` and its `mirror/` folder. It must not be inside the code repo, inside a document folder or inside this plugin. Ask:
```
Folder for this project's sync:
1. This folder: <current folder> (recommended if it is empty or made for this)
2. Another folder (you type the path)
```
If they choose 2, ask them to `cd` there and run `/vuong-docsync:init` again.

## Step 3/8 – Where the documents are
Ask:
```
Where are the Excel documents?
1. SharePoint, and IT has already given the app (client ID + tenant ID)
2. SharePoint, but there is no IT app yet: draft the request to IT
```
- **1:** ask, one at a time, for the Application (client) ID, then the Directory (tenant) ID, then the SharePoint folder link copied from the browser. Run `$DOCS init --client-id … --tenant … --folder "…"`. The first sign-in prints a Microsoft URL and a code. Show both exactly, tell the user to open the URL, type the code and sign in with the company account that can open the folder, then wait for them.
- **2:** write the request from "What to ask IT" in `${CLAUDE_PLUGIN_ROOT}/README.md`. docsync reads SharePoint only: setup goes on when IT has answered (run `/vuong-docsync:init` again then).

## Step 4/8 – First sync, on this machine only
Nothing leaves the machine in this step. Before running, say how long it may take: a few seconds per Excel file the first time (measured: 3–5 s on average, up to about 15 s for a workbook with 70 sheets; roughly 5–10 minutes per 100 files), because every file is converted and a report is built. Later runs only process the files that changed. Ask:
```
Run the first sync now?
1. Yes (recommended)
2. Later
```
Run `$DOCS sync`. With more than 20 files, run it in the background. It prints one line per file, `[k/N] pct … (~time left)`: give the user a short progress update now and then. Afterwards, report how many versions were made and the files skipped, if any (unreadable files are skipped, not fatal). Then offer `$DOCS view "<one document>"` so they can look at a report.

## Step 5/8 – The mirror repo on GitLab
Explain: the team will read a git copy, the "mirror", and it needs an empty repo. Give the clicks:
**GitLab → New project → Create blank project → name it (for example `<project>-mirror`) → untick "Initialize repository with a README" → Create project.**
Then ask for the repo's SSH URL (Code → Clone with SSH). Run `$DOCS init --remote <url>`.

## Step 6/8 – Deploy key (this machine's own key, for pushing)
Explain: the machine pushes with its own key, not the operator's personal key, so pushing keeps working when people change. Run `$DOCS init --key`. It creates the key if needed, sets the mirror to use it, and prints the **public** key. Show the public key in a code block and give the clicks:
**the mirror repo → Settings → Repository → Deploy keys → Add new key → Title `docsync <machine>` → paste the key → tick "Grant write permissions to this key" → Add key.**
Ask:
```
1. Done, I added the key
2. I don't see "Deploy keys" (you need the Maintainer role on the repo)
```
After 1, run `$DOCS init`. Step 7 checks that the key can write.

## Step 7/8 – Push, then lock the branch
Run `$DOCS sync --push`. Then give the clicks:
**Settings → Repository → Protected branches → `main`: Allowed to push and merge = the deploy key only (or "No one" plus the deploy key) → Allowed to force push = off.**
For team members: **Manage → Members → role Reporter** (read only).
Ask: `1. Done` / `2. Later`.

## Step 8/8 – Keep it up to date (optional)
Ask:
```
How should new versions be fetched?
1. By hand: run /vuong-docsync:sync --push when needed
2. Automatically on this machine every 10 minutes (cron; the machine stays on)
3. Automatically on a GitLab CI runner (a server)
```
- **2:** give the line `*/10 8-19 * * 1-5 cd <folder> && python3 <plugin>/scripts/docs.py sync --push` and explain `crontab -e`.
- **3:** the guide is `${CLAUDE_PLUGIN_ROOT}/deploy/gitlab/SETUP.md`, with the templates next to it (`gitlab-ci.yml`, `runner-setup.sh`, `docsync.json.example`). Walk the user through it one step at a time, as above. Copy `gitlab-ci.yml` into the mirror as `.docsync/ci/gitlab-ci.yml` and push it with the deploy key; the user then sets Settings → CI/CD → General pipelines → CI/CD configuration file to that path. The sign-in stays on the runner (`DOCSYNC_HOME`) and never goes into CI variables.

Finish with a short summary: where the documents are, the mirror URL, how team members join (Reporter, clone, ask Claude).
