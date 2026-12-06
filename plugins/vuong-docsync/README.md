<p align="center"><img src=".claude-plugin/icon.png" alt="vuong-docsync logo" width="120"></p>

<p align="center">
  Made by <b>Vuong Pham</b> · <a href="https://github.com/vuongwork">@vuongwork</a><br>
</p>

# vuong-docsync

Excel design documents (REQ / BD / DD) stay **on SharePoint**, edited as before. docsync turns them into a **read-only git mirror**: one commit per SharePoint version, with its author and time; diff and `blame` cell by cell (values, colours, partly red / struck-through text, merged cells, comments, pictures, shapes, data validation); a visual report `CHANGES.html` that draws the sheet as Excel does and marks the changed cells; `view/<sheet>.md`, text for people and AI.

The plugin is generic: it holds no project, tenant or account. A project's settings (`docsync.json`) are created inside that project, by `/vuong-docsync:init`.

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
| `/vuong-docsync:view "<document>" [version]` | Visual change report |
| `/vuong-docsync:blame "<document>" "<sheet>" [text]` | Who changed each cell |
| `/vuong-docsync:init` | (Operator, once per project) set up and check the setup |
| `/vuong-docsync:sync [--open] [--push]` | (Operator) fetch new versions |

### Sync operator (sets up the project, once)
Run **`/vuong-docsync:init`** in the folder where the project's sync should live (your own folder, outside the code repo). Claude guides you from A to Z: asks for the values below, writes `docsync.json` (never overwrites one), signs in to Microsoft (open a link, type a code), then prints a checklist (✓ / ✗) and helps with each ✗ until "All set". Run it again any time to check.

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

#### Before IT answers: local folder mode
Download the Excel files into a folder, same sub-folders as on SharePoint, and run `/vuong-docsync:init` with that folder (`--local`). Each `sync` makes one version (`L1, L2…`) per file that differs from the mirror. The author is the file's "last saved by" property; saves between two runs merge into one version. Download from the file list (select the file → Download): "Download a copy" in Excel web drops the author. `X (1).xlsx` / `Copy of X.xlsx` count as X; a renamed file whose content is ≥ 80% the same keeps its history; a really new name is added only with `--new`.

#### Scheduled sync
Any machine that stays on, with the deploy key, runs `docs.py sync --push` every few minutes from the operator's folder:
- cron: `*/10 * * * * cd <folder> && python3 <plugin>/scripts/docs.py sync --push`;
- or a CI job on a self-hosted runner (shell executor) with the same command, the sign-in kept on that machine (`DOCSYNC_HOME`), never in CI variables.

Once it runs on a schedule, only that machine pushes the mirror.

**Short commands** (like `scripts` in `package.json`): add `"scripts": { "up": "sync --open --push" }` to `docsync.json`, then `docs up`.

## Requirements
- **Python 3.10+** and **git**. The first run creates a private venv `~/.vuong-docsync/venv` with `msal`, `requests`, `openpyxl`, `lxml`, `pypdfium2` from pypi.org (an older venv gets `pypdfium2` added on its next run).
- Team members: read access to the mirror repo. Operator: the IT app, or the local folder mode.
- Run for real on Linux. Windows and macOS not tested yet; please report problems in [Issues](https://github.com/vuongwork/vuong-plugins/issues).

## Tests
26 automated tests (`unittest`) in the tool's repo: a whole folder synced round after round (sub-folders, edits, a sort, inserts, a re-download, a rename, a new file; known answers per document), local folder mode, row matching (19 scenarios with known answers: inserted / deleted / moved / shuffled rows, tables sorted with and without an ID column, renumbered `No.` column; all pass at 100%), converter, HTML report. On real data, the local folder mode gives the same result as fetching through Microsoft Graph.

## Limits
- The change report is in Vietnamese for now.
- Charts and SmartArt: shown as a picture cut from `render.pdf` (the version as SharePoint renders it), in the report and in `view/` for the AI; the chart's settings are not compared, its data is (it lives in cells). Without a PDF (local folder mode) a box says "open the original". A chart split over two printed pages shows the larger part.
- Rows are paired by an ID column when the table has one, else by likeness. A pair made on likeness alone and below 70% is flagged "check" in the report.
- SharePoint: tested for real with a personal OneDrive; with a company SharePoint, only the folder-link reading was tested (offline).

`scripts/docsync/` is a copy of the tool's `docsync` package, made by `tools/build_plugin.py`. Do not edit by hand.
