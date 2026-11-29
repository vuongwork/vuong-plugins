#!/usr/bin/env python3
"""Copy of a deck with only some slides — to render / check one slide while fixing it instead of the whole deck
(LibreOffice: ~25 s for 69 slides, ~3 s for one).

Usage: slide_subset.py IN.pptx OUT.pptx --slides 5[,18,...]
"""
import argparse, os, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: F401
from pptx import Presentation

R = '{http://schemas.openxmlformats.org/officeDocument/2006/relationships}id'


def keep_slides(src, out, keep):
    prs = Presentation(src)
    lst = prs.slides._sldIdLst
    for no, sid in reversed(list(enumerate(list(lst), 1))):
        if no not in keep:
            prs.part.drop_rel(sid.get(R))
            lst.remove(sid)
    prs.save(out)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('src'); ap.add_argument('out'); ap.add_argument('--slides', required=True)
    a = ap.parse_args()
    keep_slides(a.src, a.out, {int(x) for x in a.slides.split(',')})
    print(a.out)


if __name__ == '__main__':
    main()
