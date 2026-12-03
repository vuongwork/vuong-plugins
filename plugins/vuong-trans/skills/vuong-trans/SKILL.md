---
name: vuong-trans
description: Translate PowerPoint (.pptx), Excel (.xlsx), Word (.docx), PDF and plain text (.txt, .md, .csv) documents — old .ppt/.doc/.xls too, converted first — between Japanese, Vietnamese and English in ANY direction (JA→VI/EN, VI→JA/EN, EN→JA/VI) while keeping the original layout — slide text, table cells, shapes, comments, formula results, sheet names, Word paragraphs/headers/text boxes, AND text baked inside images (OCR + overlay). Uses deduplicated phrase-level translation by parallel subagents and deterministic scripts for extraction/write-back, so it is cheap on tokens. Use this skill whenever the user wants to translate/dịch/convert a pptx/xlsx/slide deck/RFP/要件定義書/見積書/báo giá/spec into another of these languages ("dịch file ppt sang tiếng Việt", "dịch excel sang en", "dịch file word / docx / txt / markdown / csv", "convert file này sang tiếng Nhật", "dịch báo giá sang JP", "bản tiếng Nhật/tiếng Việt/tiếng Anh của file này", "dịch file pdf", "translate this deck", "OCR ảnh rồi dịch đè lên"), even if they don't name the skill.
---

# vuong-trans — PPTX/XLSX/DOCX/PDF/TXT translation between Japanese / Vietnamese / English

```
source file
 ├─ A. text:  extract.py --project (dedupe + translation memory + chunks) → N translator subagents → apply_pptx.py / apply_xlsx.py / apply_doc.py → tm.py save
 └─ B. images (pptx, xlsx, docx): extract_images.py (dedupe) → ocr.py (→ todo.json) → overlay subagents (todo only) → overlay.py → apply_pptx.py --images
 .ppt/.doc/.xls → convert.py first (Office, else LibreOffice)     PDF → references/pdf.md     then: C. verify → report (runlog.py)
```

**Default flow — one pptx/xlsx/docx/txt/md/csv (or .ppt/.doc/.xls), few main-session turns** (each turn of the main session costs time; the sections below
are what the two commands run, read them only to fix or tune a step):
1. `python3 $SK/scripts/translate.py prepare <file> --target <lang> [--project P] [--langs ja,en]` — §0 project/work dir,
   A.1 extract, proper-noun candidates, B.1–B.2 pictures + OCR (pptx/xlsx/docx), one prompt file per agent in
   `$W/agents/`. An old .ppt/.doc/.xls is converted first into `$W/source/` (convert.py); if it says LibreOffice did
   it, tell the user the layout may differ slightly from the original. Other formats stop with what to do (formats.py).
2. In ONE turn: write `$W/context.txt` (2–3 lines, §0) and `$W/glossary.md` + `$W/keep.txt` (§0; review if restored),
   view `$W/img/maybe_*.png` (large tiles: pictures where OCR read only noise — photo labels it missed show here) and
   `$W/img/skipped_*.png` if printed; add pictures with text to `todo.json`. The glossary also fixes ONE translation
   for every term `prepare` lists as met by several text agents that could be said two ways (roles, titles, process
   names): each agent sees only its chunk, so without it one term comes back two ways. Then `translate.py agents …`
   (rewrites the prompt files, lists shared terms still missing from the glossary).
3. In ONE turn: spawn every file of `$W/agents/` (subagent_type `vuong-trans:translator` — only Read/Write/Bash, so
   it starts without the tool and skill descriptions a general-purpose agent loads; `general-purpose` only when that
   type is not listed; prompt = "Read and follow <file>"; ≈ 5 pictures per agent). Skip the image pilot (B.3); agents check their own sheets.
4. `python3 $SK/scripts/translate.py finish <file> --target <lang> --work $W` — overlay (stale pictures only), apply,
   fit_render on font metrics, report; never overwrites (new name `_2`…). pptx: when the last TEXT agent has reported
   and overlay agents still run, do not wait for them — run it at once with `--text-first` (same deck in the end,
   checked equal on a 69-slide deck; ~35 s sooner there), then step 5 at once, and when every overlay agent has
   reported, the `translate.py images …` line it prints (while confirm runs, confirm puts the pictures in as it ends).
   It refuses vector pictures to overlay: then wait for every agent and run finish without it.
5. It prints `translate.py confirm …` when this machine has a renderer: run it with run_in_background (real render,
   fixes what font metrics missed, in place, ~1–2 min; keeps its render in `$W/render/`). When it is done, view slides
   with the `translate.py view … --slides` line it prints (no new render), then report (C). When the line says
   `OUTSIDE the sandbox`, run it with the sandbox off from the start (the permission prompt asks the user); inside it
   stops at once. `tm.py save` after the user accepts.

Scripts do everything mechanical at no token cost; the model only translates and places overlay regions, split across
subagents so the main session never holds slide contents or full images (only one thumbnail sheet of the images OCR left out). Strings are deduplicated (100 slides ≈ 1,400 unique
strings) and strings translated before in the same project come from the translation memory (next version of a deck:
84–89 % of characters re-used on a sample deck).

`$SK` = this skill's folder. Work files in `$W=$VTRANS_DATA/projects/<P>/runs/<date>_<docname>` (default `~/.vuong-trans/`),
not the scratchpad or temp folder: a restart once cleared a whole run's translations there. Never in the user's folder. Outputs go next
to the source in `VN/`, `EN/` or `JP/` with that suffix (`<name>_VN.pptx`); `<SUF>` below = `VN|EN|JP`.
`python3` = system Python 3 (Windows: `python` / `py -3`). Fonts come from the OS font folders (Noto Sans / DejaVu / Noto Sans
CJK JP, fallbacks Segoe UI / Arial / Yu Gothic / Meiryo / Hiragino); on "no font found" tell the user which font to install
or to set `VTRANS_FONT_DIR`.

## 0. Decide
- **Project**: `python3 $SK/scripts/tm.py project <file>` prints the default name (nearest parent folder that is not a date /
  VN / EN / input… folder); same name for every file of one customer; tell the user. Data: `$VTRANS_DATA` (default
  `~/.vuong-trans/projects/<project>/`: `tm/<target>.json`, `glossary_<target>.md`, `keep.txt`, `runs/`). In a Claude Code
  sandbox Bash (yours and every subagent's) cannot write there: `prepare` prints the fix first (folder created once
  + `"sandbox": { "filesystem": { "allowWrite": ["~/.vuong-trans", "~/.vuong-docread"] } }` in
  `~/.claude/settings.json`, which `/sandbox` cannot add) — show it to the user; it stops when the work dir cannot be
  written.
  The same applies to `~/.vuong-docread` (`$DOCREAD_HOME`: shared venvs and OCR cache): without it OCR results are not
  cached (ocr.py says so) and `setup_env.py` cannot make a venv.
- **Target** `vi` | `en` | `ja`; the source may be any of them or mixed. Always pass `--target` (without it the scripts fall back
  to Japanese-only mode and silently skip vi/en source text). pptx / xlsx / docx → A+B; txt / md / csv → A;
  .ppt / .doc / .xls → converted, then as their new format; pdf → `references/pdf.md` (ask first whether the original
  pptx/xlsx/docx exists — it keeps the layout editable).
- Several files → one pass: extract all, translate all unique strings together (one map keeps terminology consistent).
- **Glossary** before spawning translators: copy `references/glossary-logistics.md` for warehouse/HT/estimation, else write
  20–40 key terms after skimming the strings. Consistent terms across agents are the main quality lever.
- **Proper nouns (mandatory)**: translators see strings without slide context, so `ABC金属` becomes "ABC Kim loại". Run
  `python3 $SK/scripts/_shared/find_entities.py $W/src.json > $W/entities.txt` and resolve every candidate into a `## Proper nouns`
  table in `$W/glossary.md`: `| 原文 | Dùng trong VI/EN | Loại | Nguồn |` — company → official romanized name, people →
  romanized, site → "Nhà máy <địa danh>" / "<Place> Plant", product/model → as is. Unsure → original + romanization +
  `[chưa xác minh]` (never translate a name's meaning); show those rows to the user. A candidate can be a cut piece
  of a longer name (a Latin word glued to 病院 may be the last word of a romanized name): grep `$W/src.json` for the
  whole string and copy the name as the document writes it — never guess it. Put them in `$W/keep.txt` (one per line).
- **Document context (2–3 lines)** for every brief: what the document is, who sends it to whom, the end-user (from the
  title/cover). It fixes `Aへのご提案` → "Đề xuất … cho A", not "Đề xuất … A".

## A. Text track
1. Extract:
   ```bash
   python3 $SK/scripts/extract.py <file1> [file2 ...] --out $W --target <lang> --keep $W/keep.txt --chunk 175 --project <P> [--loc]
   ```
   - Writes `$W/src.json` (all unique strings) and `$W/chunk_k.json` (only what the model must translate). Keys are exact
     paragraph / shared-string texts — don't edit them.
   - Extracts every string not yet in the target language (incl. English headings in a JA deck); acronyms, codes, e-mails,
     URLs, file names, numbers and keep.txt terms are kept. Master/layout text only in the deck's main language (the
     company template — addresses, copyright — stays as is).
   - `--project`: TM hits → `$W/<lang>_chunk_0_tm.json` (applied with the other maps). Short (≤ 4 chars) or context-dependent
     strings (> 1 meaning stored) still go to translators with earlier translations in `$W/tm_hints.json` — name it in the
     brief. The project's saved glossary/keep.txt are copied into `$W` if missing: review instead of rebuilding. 0 chunks →
     skip step 2.
   - `--loc` (xlsx): `$W/loc.json` = sheet + cell / shape anchor of every string and image.
2. Spawn one subagent (type `vuong-trans:translator`) per chunk **in the same turn**, brief = `references/brief-text.md` with paths filled in. `effort: "lower"`
   only for EN (word-by-word is the classic JA→VI failure). Each writes `$W/<lang>_chunk_k.json` = `{source: translation}`.
   After each one returns, record its usage line: `python3 $SK/scripts/runlog.py agent $W --step text --name chunk_k --tokens <total_tokens> --ms <duration_ms>`.
3. Write back:
   ```bash
   python3 $SK/scripts/apply_pptx.py <src.pptx> --maps "$W/<lang>_chunk_*.json" --out <dir>/<SUF>/<name>_<SUF>.pptx \
       --target <lang> --keep $W/keep.txt --report $W/check.json [--images $W/img] [--annotate-vi]
   python3 $SK/scripts/apply_xlsx.py <src.xlsx> --maps "$W/<lang>_chunk_*.json" --out <dir>/<SUF>/<name>_<SUF>.xlsx --target <lang> --keep $W/keep.txt --report $W/check_xlsx.json
   ```
   - pptx overflow — goal: readable text that never runs into other content (the overflow estimate of apply_pptx is
     pessimistic: sample deck 210 frames estimated, 17 slides really collided). Write back with the default
     `--fit report`, then:
     `python3 $SK/scripts/fit_render.py <out.pptx> --source <src.pptx> --slides auto --out <out_fixed.pptx> --work $W`
     Pass 1 lays every slide out from font metrics (layout.py, no program needed, ~0.1 s a slide); pass 2 confirms the
     deck once on a real render — PowerPoint or LibreOffice, whichever this machine has (_shared/render.py, found at run time,
     order `$VTRANS_RENDERER`) — and fixes what pass 1 missed. No renderer → the deck is still fixed; tell the user it
     was not confirmed on a render. It prints the fonts the deck asks for that this machine lacks (measured with a
     substitute) — say so: the customer's PowerPoint may wrap slightly differently. Issues the SOURCE slide already has
     are ignored; found: text on text (incl. a 2-line title on its subtitle), words off the slide, text crossing the edge
     of its coloured box, a word cut in two. Fixes, in order: a card grows with its row (into free space, else the part
     of the slide below moves down), a title running onto the shape below is fixed alone, table columns rebalanced,
     widen into free space, no-wrap for a cut word, and only then shrink 7 % per step, never under `--min-pt 8`. Text
     inside charts is not fixed. What is left is printed per slide → give it to the user as manual fixes. While FIXING
     a script, test on one slide only: `slide_subset.py <deck> one.pptx --slides 5`, then
     `fit_render.py one.pptx --source src_one.pptx --slides 1` (`--engine layout` needs no renderer).
     Never shorten the translation to fit.
   - xlsx: zip XML is edited in place (sharedStrings, drawings, comments, cached formula results, sheet names); renamed sheets
     are fixed in formulas / defined names / charts / validations; names cut to 31 chars; `fullCalcOnLoad` set. Tell the user:
     formula/validation literals auto-kept (extract.py prints them), rich-text cells merged to the first run's format (list
     them for manual re-bold). Defined names, `externalLinks` caches and the text of native charts (`xl/charts`) are left
     as is — list charts for the user. Pictures (`xl/media`) go through track B like slides (`--images $W/img`). Never
     re-pack an xlsx with `zip -r` (Excel Online refuses directory entries) — use Python zipfile in the source order.
   - docx / txt / md / csv: `python3 $SK/scripts/apply_doc.py <src> --maps "$W/<lang>_chunk_*.json" --out <dir>/<SUF>/<name>_<SUF>.<ext> --target <lang> --keep $W/keep.txt --report $W/check_doc.json [--images $W/img]`.
     docx: one string per paragraph (body, tables, text boxes, headers/footers, foot/endnotes, comments), first run's
     format kept; Word re-flows the text, nothing is fitted; charts / SmartArt are listed, not translated. md: headings,
     list items and table cells are strings, code blocks are kept. csv: per cell; a Shift_JIS file that cannot hold the
     translation is written as UTF-8 with BOM (apply_doc.py prints the encoding — tell the user).
   - `LEFT` (source-language script still in the output) must be 0 or approved; `REVIEW` (unchanged paragraphs with non-target
     words) → translate, or add to keep.txt only if the user approves. Not "done" while either is open.
4. After the user accepts: `python3 $SK/scripts/tm.py save --project <P> --target <lang> --maps "$W/<lang>_chunk_*.json" --file <name> --ctx "<document context>" --work $W`
   (also saves glossary/keep.txt, and the translated pictures of `$W/img` for re-use by `ocr.py --project`). Same `--file` again = correction; another file with a different translation = new meaning
   (never auto-re-used). Term changed in the glossary → `tm.py forget --project <P> --target <lang> --match '<term>'` first.

## B. Image track (pptx, xlsx, docx)
1. `python3 $SK/scripts/extract_images.py <src> --out $W/img` — every picture whatever its size on the slide, icons
   < 64 px skipped, identical pictures once (`dup_of` re-uses the overlay). xlsx / docx: the pictures of `xl/media` /
   `word/media` (media.py); the overlay goes back under the same part name and format; EMF/WMF there are listed for the
   user (no raster to paint on). WMF/EMF are cropped from a high-DPI LibreOffice
   render; if soffice fails (sandbox: "no valid pipe path") `meta.json` is still written with those marked `missing` — ask the
   user to approve running that one conversion outside the sandbox; never bypass silently.
2. OCR, in the background right away — the engine is found on the machine (all local, none downloads while running):
   Windows OCR, macOS Vision, Tesseract (jpn/vie/eng data), else EasyOCR (sample deck, 40 pictures: Tesseract 23 s and
   all 12 pictures with text found; EasyOCR 113 s, 11 found). Force one with `--engine` / `$VTRANS_OCR_ENGINE`.
   ```bash
   python3 $SK/scripts/_shared/ocr_engines.py ja,en   # which engine this machine has; "none" -> install Tesseract with
                                              # jpn/vie/eng, or once: python3 $SK/scripts/setup_env.py ocr (EasyOCR, ~1 GB;
                                              # hosts pypi.org, files.pythonhosted.org, download.pytorch.org, github.com)
   python3 $SK/scripts/ocr.py $W/img --langs <ja,en | vi,en | en> --target <lang> --keep $W/keep.txt --project <P>   # run_in_background
   ```
   `--project`: a picture translated before in this project (same bytes — deck versions usually repeat all of them) gets
   its overlay back as `$W/img/<lang>_<name>.json`: no OCR, no agent; overlay.py re-draws it in step 5. It prints how many.
   OCR results are cached by picture content + engine + version in `~/.vuong-docread/cache/ocr` (shared with other
   plugins, any project; `DOCREAD_CACHE=off` turns it off): a picture read before is not read again.
   `--langs` = language of the SOURCE images. `$W/img/todo.json` = images with ≥ 2 boxes to translate or one real label —
   ONLY these go to overlay agents (sample deck: 12 real + a few noise pictures of 40 — the gate errs on extra, a missed
   picture would stay untranslated). Boxes are reliable, recognized text is not (agents read the image).
   Check progress by counting `ocr_*.json` (`pgrep -f ocr.py` matches itself).
3. **Pilot one diagram yourself**: write `$W/img/<lang>_<name>.json` (format in `references/brief-image.md`), run
   `python3 $SK/scripts/overlay.py $W/img --lang <lang> <name>`, view `$W/img/out/check_<name>.png`. Catches box/colour/font
   issues before fanning out.
4. Overlay subagents (type `vuong-trans:translator`) for `todo.json` (≈ 5 images each — 10 pictures: 46 % cheaper than
   2 each, slowest agent 151 s vs 81 s; OCR order, all in the same turn) with `references/brief-image.md`; give each its own
   scratch sub-folder. **Always view `$W/img/skipped_k.png` once** (thumbnails of every image OCR left out, ≈ 1,600 tokens
   per 36 images): catches clearly visible text OCR did not recognise (vertical, stylised) — add every image showing text to
   `todo.json`; `maybe_k.png` (512 px tiles) holds the pictures where OCR read only noise (sample deck: 12, of which 3
   office photos with English labels OCR could not read) — `todo.json` gets only pictures with a confident real word. Tiny text is not the sheet's job: ocr.py already re-reads at full detail every left-out image > 1600 px.
   Record each agent: `runlog.py agent $W --step image --name <group> --tokens … --ms …`.
5. Re-render all once with the final script, then apply_pptx.py / apply_xlsx.py / apply_doc.py `--images $W/img`: `python3 $SK/scripts/overlay.py $W/img --lang <lang>`.

## Content rules (all directions)
- Never change, shorten or drop source meaning — not even to fit a box.
- A reference document in the target language (e.g. an earlier proposal) → use its wording for recurring items and add them
  to the glossary before spawning translators.
- English headings/labels are NOT exempt: in a ja/vi target every phrase is translated unless it is on the keep-list.
- (vi) Katakana loanwords of English industry/IT terms stay English; English WMS terms carry the Vietnamese meaning in brackets
  (`Putaway (cất hàng)`), never nested — rules and lists are in the briefs/glossary. Slides: translators write the terms
  without brackets and `apply_pptx.py --annotate-vi` adds them at the first occurrence per slide; md/xlsx reading docs:
  `scripts/annotate_vi.py`, then re-read every changed line.
- Terminology change on an existing translation: give agents the `{source: old_translation}` map and change only the terms
  (much cheaper than re-translating); for images edit `<lang>_<name>.json` and re-render.

## C. Verify (do not skip)
- After `confirm`: `translate.py view <file> --target <lang> --work $W --slides a,b,c` cuts a sheet from the render
  confirm kept (seconds, no sandbox issue; a re-render costs ~40 s+). Without confirm: render to PDF
  (`python3 $SK/scripts/check_render.py <out.pptx>`; or open the deck in PowerPoint). View 4–6 slides: text-heavy, a table, a flow diagram, a long title,
  and one showing master text. Look for overflow, overlaps, leftover source language. Images: overlay agents viewed every
  check sheet; text inside images is no longer editable — say so.
- xlsx: spot-check a few sheets with `pdftotext` or openpyxl; formulas still compute; no sheet name > 31 chars.
- Record the main session's own tokens (read from the Claude Code transcript): `python3 $SK/scripts/runlog.py session $W`.
- Report to the user — paste `python3 $SK/scripts/runlog.py report $W` (time per step and end to end, subagent and main-session tokens,
  strings/characters sent vs re-used from TM, images total / duplicate / given to agents, LEFT / REVIEW / OVER counts;
  add `--usd-per-mtok <price>` only when the user gives a price), plus output paths, project name, what could not be done
  well, and terms the agents flagged as uncertain. Comparing runs: only the SAME work counts (same input files, same
  slides) — `runlog.py compare $W` groups those. After changing a fit/check script, re-run the fixed sample
  (`$W/bench`: a few hard slides + their source, `fit_render.py … --slides 1,2,… --work $W/bench`) and paste its table.

## Pitfalls learned
- Large output: overlays are saved at 2×; a 100-slide deck can reach ~50 MB.
- Japanese file names inside text (「RFP.pdf 6ページ」より抜粋) get translated; if real names matter, put them in keep.txt.
- Agents running in parallel overwrote each other's helper scripts in a shared folder: one scratch sub-folder per agent.
