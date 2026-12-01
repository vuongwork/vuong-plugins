"""Which files vuong-trans translates — the one place that decides it (extract.py, translate.py and the writers ask here).

  pptx                 slides: text, tables, notes, master text; pictures (OCR + overlay); fit on font metrics / render
  xlsx                 cells, shapes, comments, sheet names, formula results; pictures in xl/media (OCR + overlay)
  docx                 paragraphs of body, tables, text boxes, headers, footers, foot/endnotes, comments; pictures
  text (.txt .md .csv) one string per line (Markdown: per line without its list / heading / quote marks and per table
                       cell, code blocks kept; CSV: per cell)
  pdf                  separate track: references/pdf.md
Old binary formats (.ppt .doc .xls) are converted to the new one first (convert.py: Office, then LibreOffice).
Anything else stops with what can be done, instead of reporting "0 strings to translate".
"""
import os

KINDS = {'.pptx': 'pptx', '.xlsx': 'xlsx', '.docx': 'docx', '.txt': 'text', '.md': 'text', '.csv': 'text',
         '.pdf': 'pdf'}
LEGACY = {'.ppt': '.pptx', '.doc': '.docx', '.xls': '.xlsx'}
MEDIA = {'xlsx': 'xl/media/', 'docx': 'word/media/'}     # zip folders holding the pictures of these kinds


def ext(path):
    return os.path.splitext(path)[1].lower()


def kind(path, allow=None):
    """'pptx' | 'xlsx' | 'docx' | 'text' | 'pdf'; SystemExit with what to do for anything else (or not in `allow`)."""
    e = ext(path)
    k = KINDS.get(e)
    if e in LEGACY:
        raise SystemExit(f'{os.path.basename(path)}: old {e} format — convert it first (translate.py does it; or '
                         f'convert.py "{path}" --out DIR), then translate the {LEGACY[e]}.')
    if k is None:
        raise SystemExit(f'{os.path.basename(path)}: {e or "no extension"} is not supported. Supported: '
                         f'{" ".join(sorted(KINDS))} (+ {" ".join(sorted(LEGACY))} after conversion). '
                         'Save it as one of these (e.g. .rtf/.odt -> .docx, .key/.odp -> .pptx) and run again.')
    if allow and k not in allow:
        raise SystemExit(f'{os.path.basename(path)}: {k} is not handled here (only {", ".join(sorted(allow))})'
                         + ('; for PDF follow references/pdf.md' if k == 'pdf' else ''))
    return k
