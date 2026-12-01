#!/usr/bin/env python3
"""Terms that more than one text agent will meet: give each ONE translation in the glossary before spawning.

Every agent translates its own chunk; a term seen by two agents can come back two ways (one deck: デリバリーマネージャー
-> "Quản lý triển khai" in one chunk, "Quản lý bàn giao" in another). Candidates: katakana words of 3+ characters in
2+ chunks, katakana + kanji compounds (コード生成, 結合テスト) in 2+ chunks, kanji compounds of 3+ characters in 3+ chunks
(shorter kanji words are everyday vocabulary). Terms already written in glossary.md / keep.txt are left out.
No ranking finds the terms that can be said two ways: on a 70-slide deck the two that were (#89, #138 of 180, all
1,600 characters) fell behind everyday words under a cap of 60, so the cap only guards huge documents.

Usage: shared_terms.py WORKDIR [--max 250]      prints "term (chunks)" on one line, most widely shared first
"""
import argparse, json, os, re, sys
from collections import defaultdict
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from common import chunk_files, chunk_strings

KATA, KANJI = 'ァ-ヺー', '一-鿿々'
# (pattern, min chunks, must contain both scripts)
RULES = ((re.compile(f'[{KATA}]{{3,}}'), 2, False), (re.compile(f'[{KANJI}]{{3,}}'), 3, False),
         (re.compile(f'[{KATA}{KANJI}]{{3,}}'), 2, True))


def shared_terms(w, limit=250):
    """[(term, number of chunks)] of the chunks of work dir `w`, minus terms the glossary / keep.txt already have."""
    known = ''.join(open(os.path.join(w, f), encoding='utf-8').read() for f in ('glossary.md', 'keep.txt')
                    if os.path.exists(os.path.join(w, f)))
    out = []
    for rx, min_chunks, mixed in RULES:
        where = defaultdict(set)
        for i, f in enumerate(chunk_files(w)):
            for s in chunk_strings(json.load(open(f, encoding='utf-8'))):
                for m in rx.findall(s):           # ・ splits two terms (システム・セキュリティ)
                    if m not in known and (not mixed or (re.search(f'[{KATA}]', m) and re.search(f'[{KANJI}]', m))):
                        where[m].add(i)
        out += [(t, len(c)) for t, c in where.items() if len(c) >= min_chunks]
    return sorted(out, key=lambda x: (-x[1], -len(x[0]), x[0]))[:limit]


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('work'); ap.add_argument('--max', type=int, default=250)
    a = ap.parse_args()
    print(' '.join(f'{t}({n})' for t, n in shared_terms(a.work, a.max)))


if __name__ == '__main__':
    main()
