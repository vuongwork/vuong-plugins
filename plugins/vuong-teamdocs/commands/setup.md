---
description: Set up the team's documents on this computer, step by step, for people who do not use git (once per computer)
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
Suggest one folder: `D:\<short name>` or `C:\<short name>` on Windows, `~/<short name>` elsewhere. If the user already has a folder that holds the team's code repos, use that one. Run `$S clone "<link>" "<folder>"`.

## 4. Name on changes
If `check` printed `CHƯA CÓ` for the name or the email, ask for both once and set them with `git config --global user.name` and `user.email`. Do not change values that exist.

## 5. What this project adds
Read `<folder>/<repo>/workspace/README.md` if it exists, and follow its part for Claude after the download. Without such a file, skip this step.

## 6. Finish
Tell the user, in at most five lines:
- from now on open **this folder** in Claude (in the Desktop app: the *Code* tab, then choose the folder);
- documents update by themselves, and Claude says what changed;
- just ask, with one example question that fits the documents;
- found a new file from the customer: `/vuong-teamdocs:bao-file-moi`.
