# GENERATED from shared/docread/pdf_read.py by tools/sync-shared.py. Do not edit this copy: edit shared/docread/pdf_read.py, then run that script.
"""Read the text LINES (not blocks) of a PDF with their position and style (PyMuPDF).

  page_lines(path)  (page_index, lines) per page; lines = [{page, bbox, text, size, color, bold, dir}] in PyMuPDF's
                    order, or None for a page without any text layer (a scan, a drawing with outlined text: read it
                    as an image instead). size / color / bold are those of the line's longest span.
Why lines: a PowerPoint/CAD table is often ONE text block spanning many cells; lines keep exact positions.
Needs PyMuPDF (docread_env.py pdf).
"""
import pymupdf


def page_lines(path):
    for pi, p in enumerate(pymupdf.open(path)):
        if not p.get_text().strip():
            yield pi, None
            continue
        out = []
        for b in p.get_text('dict')['blocks']:
            if b['type']:
                continue
            for l in b['lines']:
                sp = [s for s in l['spans'] if s['text'].strip()]
                if not sp:
                    continue
                t = ''.join(s['text'] for s in l['spans']).strip()
                s0 = max(sp, key=lambda s: len(s['text']))
                out.append(dict(page=pi, bbox=l['bbox'], text=t, size=s0['size'], color=s0['color'],
                                bold=bool(s0['flags'] & 16) or 'Bold' in s0['font'], dir=l['dir']))
        yield pi, out
