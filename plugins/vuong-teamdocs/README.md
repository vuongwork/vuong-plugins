# vuong-teamdocs

Keeps a team's documents repo on every member's computer, set up and current, including members who never use git.

```
/plugin install vuong-teamdocs --marketplace vuongwork/vuong-plugins
/vuong-teamdocs:setup <link of the documents repo>
```

| | |
|---|---|
| `/vuong-teamdocs:setup <link>` | Once per computer: Git, a key for the git server, the download, plugin auto-update. The user signs in on the git server and pastes the key; Claude does the rest |
| Session start, and every 2 hours of work | Pulls the documents and says what changed, in any folder under the one chosen at setup |
| `/vuong-teamdocs:bao-file-moi` | Drafts the message that tells the keeper about a new file. Sends nothing |

- Works in Claude Code: terminal, VS Code, and the *Code* tab of the Desktop app. Not in the *Chat* tab or on claude.ai.
- Never pulls over work in progress or on another branch; it only says that there is something new.
- Offline: says so, with the date of the copy in use, and work goes on.
- What it reports are the commit subjects, so write them for the readers.
- Setup writes `.teamdocs` and, if there is none, `.claude/settings.json` (plugin auto-update) in the chosen folder. The key is `~/.ssh/teamdocs_<host>`, without a passphrase so that updates can run unattended, with its own entry in `~/.ssh/config`. Existing keys and entries stay as they are.
- Members need an account on the git server with access to the repo. To propose changes: *Developer* on GitLab, *Write* on GitHub, with the default branch protected.

Tests: `python3 -m unittest discover -s tests`
