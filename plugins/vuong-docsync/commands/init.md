---
description: Set up vuong-docsync for a project, A to Z (the sync operator, once per project); for a team member, checks there is nothing to do
argument-hint: "[--client-id ID --tenant TENANT --folder LINK | --local <folder>] [--remote <git url of the mirror>]"
---

`$DOCS` = `python3 "${CLAUDE_PLUGIN_ROOT}/scripts/docs.py"` (Windows: `py -3` instead of `python3`, or `python`).
Talk to the user in their language. Guide them step by step; never skip a ✗ line silently.

1. **Who is this?** Run `$DOCS init` with no options from the current folder.
   - It says "you are a reader, nothing to set up" (we are inside a mirror clone): tell the user they are done, and
     how to ask (e.g. "what changed in the DD of screen X?"). Stop.
   - Otherwise ask whether they are the **sync operator** of the project (the one person / server that fetches new
     versions), or a **team member** who only reads. A team member: they only need read access to the mirror repo
     (GitLab role *Reporter*; *Developer* could push branches), `git clone <mirror url>`, then open Claude Code inside
     the clone. Stop.
2. **Operator: where.** The folder where the project's `docsync.json` and the `mirror/` folder will live: a folder
   of the operator's own, outside the code repo and outside this plugin. Ask if the current folder is not it.
3. **Operator: the values.** Ask in one message for what is missing from $ARGUMENTS:
   - **Application (client) ID** and **Directory (tenant) ID** of the app that the company's IT registered for
     docsync in the company tenant. Never suggest an app or account outside the company. No app yet: offer to draft
     the request to IT from "What to ask IT" in `${CLAUDE_PLUGIN_ROOT}/README.md`, and meanwhile the local mode:
   - the **SharePoint folder link** (copied from the browser), or, without an app, a **local folder** with the Excel
     files downloaded (from the file list: select → Download; "Download a copy" in Excel web loses the author);
   - the **git URL of the mirror repo** (an empty repo; may come later).
4. Run `$DOCS init <options>` (`--client-id … --tenant … --folder "…"` or `--local "…"`, plus `--remote …`). It never
   overwrites an existing `docsync.json`. The first sign-in prints a Microsoft device-login message (a URL and a
   code): show it exactly, and wait for the user.
5. Read the checklist it prints. For each ✗ line, explain the fix in plain words, help do it, then run `$DOCS init`
   again. Things only the user can do (IT, creating the repo, adding the deploy key with **write** access, protecting
   `main` so only the deploy key pushes): say exactly where to click, then wait.
6. When it says "All set": suggest `/vuong-docsync:sync --open`, then `--push`, and the scheduled sync
   ("Scheduled sync" in the README) if they want it.
