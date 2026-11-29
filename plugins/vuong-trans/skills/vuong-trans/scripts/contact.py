"""Contact sheets: many images as labelled thumbnails on one page, so the main session can look at all of them in one
image view (~1,600 tokens per sheet, estimate) instead of one view per image.

Used by ocr.py for the images OCR left out (IMGDIR/skipped_k.png): OCR misses vertical and tiny text, a look at the
thumbnails does not. Pillow only (works in the OCR venv and the system Python).
"""
import math, os
from PIL import Image, ImageDraw, ImageFont
from common import on_white

CELL, COLS, ROWS, LABEL = 256, 6, 6, 18          # 6×6 cells of 256 px -> 1536 px wide: one view at full detail


def sheets(items, out_prefix, cell=CELL, cols=COLS, rows=ROWS):
    """items = [(name, path)]. Writes out_prefix_1.png, _2.png … (cols×rows images each); returns the written paths."""
    font = ImageFont.load_default()
    written = []
    per = cols * rows
    for k in range(math.ceil(len(items) / per)):
        chunk = items[k * per:(k + 1) * per]
        nr = math.ceil(len(chunk) / cols)
        page = Image.new('RGB', (cols * cell, nr * (cell + LABEL)), 'white')
        d = ImageDraw.Draw(page)
        for i, (name, path) in enumerate(chunk):
            x, y = (i % cols) * cell, (i // cols) * (cell + LABEL)
            try:
                im = on_white(Image.open(path))
            except OSError:
                d.text((x + 4, y + 4), 'unreadable', fill='red', font=font)
                continue
            im.thumbnail((cell - 8, cell - 8))
            page.paste(im, (x + (cell - im.width) // 2, y + (cell - im.height) // 2))
            d.rectangle([x, y, x + cell - 1, y + cell - 1], outline=(200, 0, 200))
            d.text((x + 4, y + cell + 2), name, fill='black', font=font)
        p = f'{out_prefix}_{k + 1}.png'
        page.save(p)
        written.append(p)
    return written
