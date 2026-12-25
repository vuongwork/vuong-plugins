# vuong-teamdocs: design (approved 2026-12-25)

**Why.** A team keeps its documents for AI in a git repo. Many members are not developers; they must not have to know git, SSH or "pull first". Success: a non-developer installs once and always gets answers from the current documents, and is told when they changed.

**Goals.** Works in Claude Code in the Desktop app (Code tab) and VS Code, on Windows and Ubuntu. One wizard sets up Git, an SSH key, the clone. Every session start and every 2 hours of work pulls and reports. A command drafts the "new file on SharePoint" message for the keeper.
**Non-goals.** claude.ai web, sending messages, importing documents, anything about one project (no names, no hosts in the plugin).
**Must never.** Touch a repo with changes in progress or on another branch, block a prompt, overwrite an SSH key or a config entry.

**Approaches.** A: plugin with hooks (picked: updates itself, works from any repo under the folder). B: an install script sent around (goes stale). C: a prompt to paste (every machine ends up different, no updates).

**How.** The parent folder holds a marker `.teamdocs` (`docs=<folder of the clone>`). Hooks look for it from the session folder upwards; no marker, no output. `sync.sh` fetches, fast-forwards only a clean default branch, and prints `systemMessage` plus `additionalContext`, because some clients do not show `systemMessage`. POSIX sh only: Git for Windows brings sh, while Python may be missing.
