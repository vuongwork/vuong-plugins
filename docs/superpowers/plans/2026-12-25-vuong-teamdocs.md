# vuong-teamdocs Implementation Plan

**Goal:** a plugin that sets up and keeps current a team's documents repo.
**Spec:** `docs/superpowers/specs/2026-12-25-vuong-teamdocs-design.md`
**Constraints:** POSIX sh, no Python at run time; no project names or hosts; fetch gives up after about 5 s; throttle 7200 s.

- [x] **Task 1: `scripts/sync.sh start|prompt`**, `hooks/hooks.json`. Tests in `tests/test_teamdocs.py`: silent without marker; pulls and lists commit subjects; no output when nothing is new; dirty tree and other branch are reported, not pulled; offline reports the date of the copy; `prompt` is throttled; output is valid JSON with quotes, backslashes and non-ASCII in a subject.
- [x] **Task 2: `scripts/setup.sh check|key|clone`**. Tests: web link → SSH URL; hostile URL refused; existing key and config entry kept; clone writes marker and settings, a second run changes nothing; a folder with another repo is refused.
- [x] **Task 3: commands `setup`, `bao-file-moi`, README, PRIVACY, marketplace entry, CI on Ubuntu and Windows.** Check: `claude plugin validate --strict`.

**Review focus:** untracked file in the way of a pull; two sessions starting together; folder names with spaces; hook running in a sub-repo; host down.
