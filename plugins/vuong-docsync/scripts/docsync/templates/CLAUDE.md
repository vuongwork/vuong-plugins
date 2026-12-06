# Instructions for AI agents working with these documents

This is a read-only, generated mirror of the project's design documents
(REQ / BD / DD). The originals live on SharePoint.

1. **Read `view/<sheet>.md`** of a document to understand the spec. Each line is one
   Excel row (`r14:`), cells are `COLUMNS: text`. Merged cells show their range.
   Inside a table, `E-L (Item): x` adds the column title taken from the header row above;
   it is a reading aid, the cell itself only contains `x`.
2. **Check `_coverage.txt` first.** If it says `see warnings` or lists ⚠ items
   (charts, embedded objects, unconverted formats, unattached arrows), the text is
   incomplete there: look at `render.pdf` and the images in `assets/`.
3. **The original wins.** `view/` and `cells/` are derived from `source.xlsx`. If anything
   looks inconsistent, say so and point to `source.xlsx` / `render.pdf`; never fill gaps by guessing.
4. Formatting carries meaning: `[color:#FF0000]…[/]` is usually a revision,
   `strike` is usually deleted text, a fill colour may mark status. Do not drop them.
5. **What changed recently:** `CHANGELOG.md` (newest first), or `CHANGES.md` inside a
   document folder for its latest version.
6. Before relying on these files, run `docs status`; if the mirror is behind, tell the
   user to `git pull` (or run `docs sync` if they operate the sync).
7. Never edit files in this repository.
