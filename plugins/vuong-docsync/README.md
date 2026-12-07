<p align="center"><img src=".claude-plugin/icon.png" alt="vuong-docsync logo" width="120"></p>

<p align="center">
  Made by <b>Vuong Pham</b> · <a href="https://github.com/vuongwork">@vuongwork</a><br>
</p>

# vuong-docsync

Excel design documents (REQ / BD / DD) stay **on SharePoint**, edited as before. docsync turns them into a **read-only git mirror**: one commit per SharePoint version, with its author and time; diff and `blame` cell by cell (values, colours, partly red / struck-through text, merged cells, comments, pictures, shapes, data validation); a visual report `CHANGES.html` that draws the sheet as Excel does and marks the changed cells; `view/<sheet>.md`, text for people and AI.

The plugin is generic: it holds no project, tenant or account. A project's settings (`docsync.json`) are created inside that project, by `/vuong-docsync:init`.

## How it works

```
 SharePoint / OneDrive
 (Excel REQ / BD / DD, Word, PDF, draw.io, edited as usual)
            │  Microsoft Graph, read only
            ▼
            Sync machine (operator): docs sync
              • fetch each new version
              • convert: source.xlsx → cells/, view/, assets/, _coverage.txt
              • compare with the previous version → CHANGES.md
              • source.xlsx kept without zip compression (same parts as the original)
              • one git commit per version (author and time = who saved it, when)
                           │  git push (deploy key; only this machine pushes)
                           ▼
            Mirror repo (GitLab, read only for the team)
                           │  git clone / git pull
                           ▼
            Team members + Claude: /vuong-docsync:status · changes · view · blame
            (view draws the visual report of any version on demand)
```

- Each commit holds the **whole** `source.xlsx` of that version; Excel opens it. Any version can be taken back with `git show <commit>:"<folder>/source.xlsx" > file.xlsx`, or downloaded from the `view` page.
- **The mirror grows by the change, not by a copy per version.** An Excel file is a zip, compressed anew at every save, so git would keep a whole copy each time. docsync keeps it without compression: every part inside is the original's byte for byte, only the zip packing differs, and git stores a new version as a small delta. `CHANGES.md` gives the original file's size and sha256. Measured: 6 real versions of a 170 KB DD, 317 KB in all instead of 1.3 MB; a 6 MB DD with simulated edits, ~2 KB per edit.
- Not committed, made when needed: the visual report (`view` draws it from two versions of `source.xlsx`) and SharePoint's `render.pdf` (only the chart pictures cut from it are kept, in `assets/`).
- `CHANGES.md` is made by comparing a version with the one before it; `source.xlsx` stays the authority.
- Nobody edits the mirror; changes are made in the document, and the next sync brings them in.

## Requirements

| | Team member (reads) | Sync operator (sets up, syncs) |
|---|---|---|
| Claude Code with this plugin | ✓ | ✓ |
| **Python 3.10+** | ✓ | ✓ |
| **git** | ✓ | ✓ |
| Access to pypi.org (first run only) | ✓ | ✓ |
| Mirror repo | read (GitLab *Reporter*) | write via a **deploy key**, `main` protected |
| Microsoft access | none | an **app in the company tenant** from IT (client ID + tenant ID, `Files.Read.All` + `User.Read` delegated) |
| Machine that stays on | no | only for scheduled sync |

- First run creates a private venv `~/.vuong-docsync/venv` with `msal`, `requests`, `openpyxl`, `lxml`, `pypdfium2` from pypi.org (an older venv gets `pypdfium2` added on its next run); nothing goes into your own Python.
- Tested for real on Linux. Windows and macOS not tested yet; please report problems in [Issues](https://github.com/vuongwork/vuong-plugins/issues).

## Install
```
/plugin marketplace add vuongwork/vuong-plugins
/plugin install vuong-docsync@vuong-plugins
```
Or from a shell: `claude plugin install vuong-docsync --marketplace vuongwork/vuong-plugins`.
Update: `/plugin marketplace update vuong-plugins`.

## Use

Two roles. Most people are **team members**.

### Team member (reads the documents): nothing to set up
1. Get **read** access to the project's mirror repo. On GitLab: role **Reporter** (clone and pull only; *Developer* could push branches into the mirror).
2. `git clone <mirror url>` anywhere convenient, e.g. next to the code repo (not inside it), then `cd` into it and run `claude`.
3. Ask: "what changed in the DD of the Login screen?", "who changed cell AF12 of sheet Screen?", "what does the Login spec say about the Search button?". Claude first checks the copy is up to date and reminds you to `git pull`.

No Microsoft account, no settings file.

| Command | What |
|---|---|
| `/vuong-docsync:status` | Is my copy behind, who changed what last |
| `/vuong-docsync:changes [-n N] [--since <mark>]` | Changes cell by cell |
| `/vuong-docsync:view` | Overview of the latest sync run: every changed document by folder, who, how much per sheet |
| `/vuong-docsync:view "<document>" [version]` | Visual change report; the version badge in the header lists every version of the document: pick **Từ / Đến** to compare any two, ⤓ to download a version's file, keys `[` `]` for the version before / after |
| `/vuong-docsync:blame "<document>" "<sheet>" [text]` | Who changed each cell |
| `/vuong-docsync:init` | (Operator, once per project) set up and check the setup |
| `/vuong-docsync:sync [--open] [--push]` | (Operator) fetch new versions |

### Sync operator (sets up the project, once)
Run **`/vuong-docsync:init`** in the folder where the project's sync should live (your own folder, outside the code repo). It is a step-by-step wizard (8 steps): one step at a time, questions with numbered choices (answer `1`, `2`…), and it tells you exactly where to click on GitLab. In order: who you are → where the documents are (SharePoint, with the IT app) → first sync on this machine → the mirror repo → a deploy key made for you (`docs init --key`) → push and lock `main` → optional automatic sync. Run it again any time: it shows ✓ for what is done and the single next step.

| # | Step | Who |
|---|---|---|
| 1 | An app for docsync in the company tenant: **client ID** and **tenant ID** (see *What to ask IT*) | IT |
| 2 | An empty repo for the mirror; a **deploy key with write access** for the sync machine; protect `main` (only the deploy key pushes, no force push); team members: read only | Repo owner |
| 3 | `/vuong-docsync:init`: settings, sign-in, folder check, mirror and its remote | Operator |
| 4 | `/vuong-docsync:sync --open`, check the report, then `--push` | Operator |
| 5 | Optional: *Scheduled sync* | Operator |

Without Claude Code: `python3 <plugin>/scripts/docs.py init --client-id <ID> --tenant <tenant ID> --folder "<SharePoint folder link>" [--remote <git url>]`.

#### What to ask IT
An **app registration in the company tenant** (owned by the company; no outside app or account):
- *Accounts in this organizational directory only*; platform *Mobile and desktop applications*, **Allow public client flows = Yes** (device-code sign-in: the user types a code in a browser);
- Microsoft Graph **delegated** permissions `Files.Read.All` (files the signed-in user can already open, read only) and `User.Read`; admin consent if the company requires it;
- IT sends back the **Application (client) ID** and the **Directory (tenant) ID**.

docsync only reads. Data goes to two places: the sync machine and the mirror repo.

#### Scheduled sync
Any machine that stays on, with the deploy key, runs `docs.py sync --push` every few minutes from the operator's folder:
- cron: `*/10 * * * * cd <folder> && python3 <plugin>/scripts/docs.py sync --push`;
- or a **GitLab CI runner** (a server, shell executor): step-by-step guide in [`deploy/gitlab/SETUP.md`](deploy/gitlab/SETUP.md) (Vietnamese), with the templates next to it: `gitlab-ci.yml` (copied into the mirror as `.docsync/ci/gitlab-ci.yml`), `runner-setup.sh`, `docsync.json.example`. The server has no Claude Code: it installs the same code straight from this repo (`pip install "git+https://github.com/vuongwork/vuong-plugins.git@main#subdirectory=plugins/vuong-docsync"`). The sign-in stays on the server (`DOCSYNC_HOME`), never in CI variables.

Once it runs on a schedule, only that machine pushes the mirror.

#### `docs` in a terminal (optional)
The plugin is all you install. To type `docs …` in a terminal too, add a small launcher that runs the installed plugin (it follows plugin updates):
```sh
mkdir -p ~/.local/bin && cat > ~/.local/bin/docs <<'EOF'
#!/bin/sh
d=$(ls -d "$HOME"/.claude/plugins/cache/*/vuong-docsync/*/ | sort -V | tail -n 1)
exec python3 "${d}scripts/docs.py" "$@"
EOF
chmod +x ~/.local/bin/docs
```
**Short commands** (like `scripts` in `package.json`): add `"scripts": { "up": "sync --open --push" }` to `docsync.json`, then `docs up`.

**One machine pushes the mirror.** When the GitLab runner syncs on a schedule (`deploy/gitlab/SETUP.md`), add `"push": "ci"` to the `docsync.json` of every other machine: there `docs sync` / `docs push` are refused, `docs pull` brings the runner's versions, and the **Sync** button of `docs view` becomes **Lấy bản mới** (no Push button). A team member (no `client_id`) gets the same button. Short command then: `"up": "pull --open"`.

## Tests
`unittest` tests in `tests/`, run one module at a time from this folder (`python -m unittest tests.test_store`; dependencies: `requirements.txt`). They cover SharePoint versions (new, already mirrored by number or by content, older than the mirror), row matching (19 scenarios with known answers: inserted / deleted / moved / shuffled rows, tables sorted with and without an ID column, renumbered `No.` column; all pass at 100%), the converter, charts drawn from their data, Word / PDF / draw.io content, and the HTML report. `tools/make_demo_data.py` writes demo documents of every followed kind, in two rounds. How it is built: `DESIGN.md`.

## Limits
- The change report is in Vietnamese for now.
- Charts: column / bar / line / area / pie / doughnut charts are drawn again from the data in the file, at every version, close to Excel but not identical. Other charts, SmartArt and OLE objects are shown as a picture cut from `render.pdf` (the version as SharePoint renders it, so the latest one only); the part outside the print area is hatched. Without a picture a box says "open the original". The chart's settings are not compared, its data is (it lives in cells).
- Rows are paired by an ID column when the table has one, else by likeness. A pair made on likeness alone and below 70% is flagged "check" in the report.
- SharePoint: tested for real with a personal OneDrive; with a company SharePoint, only the folder-link reading was tested (offline).

`scripts/docsync/` is the source of the tool (no other copy). `scripts/docsync/docread/_shared/` is generated from `shared/docread/` by `tools/sync-shared.py` at the repo root: edit the source there.
