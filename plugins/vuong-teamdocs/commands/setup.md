---
description: Set up the team's documents on this computer, once per computer. Claude does the git steps, no git knowledge needed
argument-hint: "<link of the documents repo>"
---

Link of the documents repo: `$ARGUMENTS`. If it is empty, ask for it; the person who keeps the documents sends it.

`$S` = `sh "${CLAUDE_PLUGIN_ROOT}/scripts/setup.sh"`. On Windows run it with the Bash tool (Git Bash), not PowerShell.

# How to run this setup

Talk in the user's language. Assume they have never used git: no git words, no command output, except the key they must paste.

- **One step per message**, one action or one question, then stop. Skip every step that is already done, and do not mention it.
- Do everything yourself; ask the user only for what needs their hands: a password, a sign-in, a click.
- On an error, say in plain words what is wrong and what to do, then try the same step again. Never delete or overwrite a file, key or folder to get past an error.

## 1. Git
Run `git --version`. If Git is missing:
- Windows: `winget install --id Git.Git -e --source winget`. If winget is missing, send them to https://git-scm.com/downloads/win and tell them to keep every default. Afterwards they must quit Claude completely (on Windows also from the icon near the clock), open it again and run this command again.
- Ubuntu: `pkexec apt-get install -y git`, which opens a password window.
- macOS: `xcode-select --install`.

## 2. Access
Run `$S check "<link>"`. Access is there: go to step 3. Otherwise read the server's answer:
- Host not found, or timed out: network or company VPN.
- Permission denied (publickey): run `$S key "<link>"`. It creates a key, copies it and opens the page where it goes. Show the key in a code block and tell the user: sign in on that page, choose *Add new key*, paste, save, come back and say "xong". If the page has an expiry date, they can clear it; otherwise access stops on that day. Then check again.
- Repository not found, after the key was added: their account has no right to the repo yet. Ask them to write to the keeper with their account name. Stop here.

## 3. Folder and download
The documents go **next to the user's repos**, in the folder that holds them: only repos under that folder see the documents.
- Repos already named in this conversation, or else the repo open now: take the closest folder that holds them all, for example `D:\work` for `D:\work\be` and `D:\work\app\fe`. Do not ask, only say where.
- That folder is a drive root, the home folder, or inside another git repo, or the repos are too far apart: run the clone once per group of repos, each in its own parent folder. If a single parent is still a drive root or the home folder, ask before using it.
- No repo at all: the folder where the plugin was installed for them. None yet: suggest a new one, `D:\<short name>` or `C:\<short name>` on Windows, `~/<short name>` elsewhere, and run `claude plugin install vuong-teamdocs@vuong-plugins --scope local` in it, unless the plugin is installed for the whole computer.

Run `$S clone "<link>" "<folder>"`.

Then let the plugin update itself: in the user's `~/.claude/settings.json`, add `"autoUpdate": true` to the entry `extraKnownMarketplaces` → `vuong-plugins`, next to `source`. Change nothing else in that file. No such entry: skip this.

## 4. Name on changes
If `check` printed `CHƯA CÓ` for the name or the email, ask for both once and set them with `git config --global user.name` and `user.email`. Do not change values that exist.

## 5. What this project adds
Read `<folder>/<repo>/workspace/README.md` if it exists, and follow its part for Claude after the download. Without such a file, skip this step.

## 6. Finish
Tell the user, in at most five lines:
- open Claude again in the repo they work in (in the Desktop app: the *Code* tab, then choose the folder); without a repo, in the folder just made;
- documents update by themselves, and Claude says what changed;
- just ask, with one example question that fits the documents;
- found a new file from the customer: `/vuong-teamdocs:bao-file-moi`.
