# vuong-plugins

Claude Code plugin marketplace by vuongwork.

```
/plugin marketplace add vuongwork/vuong-plugins
/plugin install <plugin>@vuong-plugins
```

| | Plugin | What it does |
|:-:|---|---|
| <img src="plugins/vuong-test/.claude-plugin/icon.png" alt="vuong-test" width="96"> | [vuong-test](plugins/vuong-test) | One test process for every layer (UT, component, integration, API, E2E) and stack: spec → flows → cases → approval → tests → HTML report |
| <img src="plugins/vuong-trans/.claude-plugin/icon.png" alt="vuong-trans" width="96"> | [vuong-trans](plugins/vuong-trans) | Translate pptx, xlsx, docx, pdf and txt/md/csv between Japanese, Vietnamese and English, keeping the layout and the text inside images (tested on Windows only so far) |
| <img src="plugins/vuong-design/.claude-plugin/icon.png" alt="vuong-design" width="96"> | [vuong-design](plugins/vuong-design) | Static HTML → design system → Figma with variables, components and IDs, verified node by node |
| <img src="plugins/vuong-docsync/.claude-plugin/icon.png" alt="vuong-docsync" width="96"> | [vuong-docsync](plugins/vuong-docsync) | Excel design documents (REQ/BD/DD) on SharePoint → read-only git mirror: one commit per version, cell-level diff and blame, Excel-like visual report, text for AI. Setup per project: `/vuong-docsync:init` |
| | [vuong-teamdocs](plugins/vuong-teamdocs) | Keeps the whole team, and their Claude, on the same up-to-date documents: downloads the team's documents repo next to your code, updates it automatically and tells you what changed. No git knowledge needed. `/vuong-teamdocs:setup <link>` |
| | [vuong-db](plugins/vuong-db) | Database design method for any project: requirements → convention → model → tables → rules and concurrency → indexes → trial run and mapping against mockups, SRS and forms → sign-off (in Vietnamese) |

Update with `/plugin marketplace update vuong-plugins`.

Development: code shared by several plugins lives in `shared/` and is copied into each plugin by `python3 tools/sync-shared.py`; enable the check before each commit once per clone with `git config core.hooksPath .githooks`.

---

<p align="center">
  <img src="assets/vuong-logo.svg" alt="Vuong Pham logo" width="200">
</p>

<p align="center">
  Made by <b>Vuong Pham</b> · <a href="https://github.com/vuongwork">@vuongwork</a><br>
  Licensed under <a href="LICENSE">PolyForm Internal Use 1.0.0</a>
</p>
