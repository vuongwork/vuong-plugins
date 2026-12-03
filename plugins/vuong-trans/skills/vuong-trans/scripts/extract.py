"""Extract the unique strings still to translate from .pptx / .xlsx / .docx / .txt / .md / .csv files and split them
into translation chunks (formats.py decides what is supported; anything else stops with what to do).

pptx: one string per paragraph (runs joined) from text boxes, tables, groups and notes.
xlsx: shared strings (key includes phonetic <rPh> text, matching apply_xlsx.py), drawing paragraphs, sheet names.
docx: one string per paragraph (docx_read.py); txt / md / csv: per line / Markdown text / cell (text_read.py).
The readers are in _shared/ (pptx_read.py, xlsx_read.py, docx_read.py, text_read.py); this script decides what to
translate and cuts the chunks.

Usage: extract.py FILE [FILE ...] --out WORKDIR --target {vi,en,ja} [--keep keep.txt] [--chunk 175]
  --target  target language. Every string that still has non-target wording is extracted, whatever the
            source language (ja/vi/en, mixed decks). Without --target: legacy mode, Japanese strings only.
  --keep    terms kept as written (proper nouns, product names, approved terms); see langcheck.py.
  --project translation memory of this project (tm.py): strings translated before are written to <lang>_chunk_0_tm.json
            instead of the chunks, earlier translations of context-dependent / short strings go to tm_hints.json,
            and the project's saved glossary.md / keep.txt are copied into --out if missing. Needs --target.
  --loc     xlsx: write loc.json = where every string is (sheet + cell / shape anchor / comment / sheet name) and which
            sheet + cell each image is anchored to. Translators can use the sheet as context; other tools can cite it.
"""
import argparse, glob, json, os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), '_shared'))
from runlog import track
from langcheck import needs_translation, load_keep, lang_of, main_lang
from pptx_read import para_text, master_layout_frames, slide_paragraphs
from xlsx_read import xlsx_strings, xlsx_formula_literals, xlsx_locations, xlsx_media
import docx_read, formats, text_read

JP = re.compile(r'[぀-ヿ㐀-鿿ｦ-ﾟ]')


def pptx_strings(path):
    """Slide paragraphs (text boxes, tables, groups, notes; _shared/pptx_read.py), then master text in the deck's
    main language."""
    from pptx import Presentation
    prs = Presentation(path)
    texts = []
    for _, t in slide_paragraphs(prs):
        yield t
        texts.append(t)
    yield from master_strings(prs, texts)


def master_strings(prs, slide_texts):
    """Master / layout text in the deck's main language only. Text in another language there is the company
    template (office addresses, copyright, "Thank you!" in a Japanese deck: 28 strings / 1,420 chars on a
    sample deck) and must not be translated; the deck's own text (整理番号 on every slide) is. No slide text -> keep all."""
    main = main_lang(slide_texts)
    for tf in master_layout_frames(prs):
        for p in tf.paragraphs:
            t = para_text(p)
            if main is None or lang_of(t) == main:
                yield t


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('files', nargs='+')
    ap.add_argument('--out', required=True)
    ap.add_argument('--chunk', type=int, default=175,
                    help='strings per translator agent. One agent writes its whole chunk in one reply, so its time grows '
                         'with the chunk: 340 strings took 180-210 s (63 %% of the output was thinking)')
    ap.add_argument('--target', choices=['vi', 'en', 'ja'])
    ap.add_argument('--keep')
    ap.add_argument('--project')
    ap.add_argument('--loc', action='store_true', help='xlsx: also write loc.json (sheet / cell / shape anchor of every string, image anchors)')
    a = ap.parse_args()
    kinds = {f: formats.kind(f, allow={'pptx', 'xlsx', 'docx', 'text'}) for f in a.files}   # stops before any output
    track(a.out, 'extract')
    if a.project and not a.target:
        ap.error('--project needs --target')
    os.makedirs(a.out, exist_ok=True)
    found = []
    for f in a.files:
        gen = {'pptx': pptx_strings, 'xlsx': xlsx_strings, 'docx': docx_read.strings,
               'text': text_read.strings}[kinds[f]](f)
        n0 = len(found)
        keep = load_keep(a.keep) if a.keep else []
        if f.lower().endswith('.xlsx'):
            lits = xlsx_formula_literals(f)
            if lits:
                kp = a.keep or f'{a.out}/keep.txt'
                old = open(kp, encoding='utf-8').read().splitlines() if os.path.exists(kp) else []
                add = [x for x in lits if x not in old]
                if add:
                    open(kp, 'a', encoding='utf-8').write(('\n' if old and old[-1] else '') + '\n'.join(add) + '\n')
                keep = load_keep(kp)
                print(f'  formula/validation literals kept as written (added to {kp}): {lits}')
            media = xlsx_media(f)
            if media:
                print(f'  {len(media)} picture(s) in the workbook: image track (extract_images.py, OCR, overlay)')
        if a.target:
            found += [t for t in gen if needs_translation(t, a.target, keep)]
        else:
            found += [t for t in gen if JP.search(t)]
        print(f'{os.path.basename(f)}: {len(found) - n0} strings to translate' + (f' (target {a.target})' if a.target else ' (Japanese)'))
    uniq = list(dict.fromkeys(found))
    if a.loc:
        loc = {'__images__': []}
        for f in a.files:
            if f.lower().endswith('.xlsx'):
                for k, v in xlsx_locations(f).items():
                    loc.setdefault(k, []).extend(v)
        json.dump(loc, open(f'{a.out}/loc.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
        print(f'loc.json: {len(loc) - 1} strings with positions, {len(loc["__images__"])} anchored image(s)')
    json.dump(uniq, open(f'{a.out}/src.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    todo = uniq
    if a.project:
        import tm
        got = tm.restore_glossary(a.project, a.target, a.out)
        reuse, hints, todo = tm.split(uniq, a.project, a.target)
        tm.write_lookup(a.out, a.target, reuse, hints)
        print(f'TM [{a.project}]: {len(reuse)} re-used ({sum(map(len, reuse))} chars), {len(hints)} with earlier '
              f'translations as hints (tm_hints.json)' + (f'; restored {got}' if got else ''))
    for old in glob.glob(f'{a.out}/chunk_*.json'):
        os.remove(old)
    k = max(1, -(-len(todo) // a.chunk)) if todo else 0
    size = -(-len(todo) // k) if k else 0
    for i in range(k):
        json.dump(todo[i * size:(i + 1) * size], open(f'{a.out}/chunk_{i + 1}.json', 'w', encoding='utf-8'), ensure_ascii=False, indent=0)
    print(f'unique: {len(uniq)} strings, {sum(map(len, uniq))} chars; to translate: {len(todo)} strings, '
          f'{sum(map(len, todo))} chars -> {k} chunk(s) in {a.out}')


if __name__ == '__main__':
    main()
