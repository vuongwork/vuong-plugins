"""Check a translator's output map against its chunk in one call (the subagent runs it right after writing the map).

  python3 check_map.py CHUNK.json OUT.json --target vi|en|ja [--keep keep.txt] [--sample 30]
CHUNK = chunk_k.json (list of strings) or, for pdf, pages_k.json ({"d1 page 3": [lines]}).
Prints: source strings missing from OUT, values that still need translation (langcheck.foreign_words), and a random
sample of pairs to re-read. Exit code 1 while anything is missing or untranslated.
"""
import argparse, json, os, random, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: F401  (UTF-8 stdout on Windows)
from langcheck import foreign_words, load_keep


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('chunk'); ap.add_argument('out'); ap.add_argument('--target', required=True, choices=['vi', 'en', 'ja'])
    ap.add_argument('--keep'); ap.add_argument('--sample', type=int, default=30)
    a = ap.parse_args()
    with open(a.chunk, encoding='utf-8') as f:
        src = common.chunk_strings(json.load(f))           # chunk_k.json list, or pdf pages_k.json {page: [lines]}
    with open(a.out, encoding='utf-8') as f:
        out = json.load(f)
    keep = load_keep(a.keep) if a.keep and os.path.exists(a.keep) else []
    missing = [s for s in src if s not in out]
    left = [(s, out[s], w) for s in src if s in out for w in [foreign_words(out[s], a.target, keep)] if w]
    print(f'{len(src) - len(missing)}/{len(src)} translated; {len(missing)} missing; {len(left)} still need translation')
    for s in missing[:40]:
        print('  MISSING', json.dumps(s, ensure_ascii=False))
    for s, t, w in left[:40]:
        print('  LEFT   ', json.dumps(s, ensure_ascii=False), '->', json.dumps(t, ensure_ascii=False), w)
    print('re-read these (rewrite any that read word by word):')
    for s in random.sample([s for s in src if s in out], min(a.sample, len(src) - len(missing))):
        print('  ', json.dumps(s, ensure_ascii=False), '->', json.dumps(out[s], ensure_ascii=False))
    sys.exit(1 if missing or left else 0)


if __name__ == '__main__':
    main()
