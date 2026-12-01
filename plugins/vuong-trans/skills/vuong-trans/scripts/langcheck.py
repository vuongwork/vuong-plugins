"""Language classification shared by extract.py / apply_pptx.py / apply_xlsx.py.

needs_translation(text, target, keep) -> True when `text` still contains wording that is not in the
target language and is not on the keep-list (acronyms, codes, e-mails, URLs, file names, numbers,
plus user-approved terms in keep.txt). Works for every direction among ja / vi / en.
"""
import os, re, sys
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: F401  (UTF-8 stdout on Windows)

JP = re.compile(r'[぀-ヿ㐀-鿿ｦ-ﾟ]')
VI = re.compile(r'[ăâđêôơưĂÂĐÊÔƠƯàáảãạằắẳẵặầấẩẫậèéẻẽẹềếểễệìíỉĩịòóỏõọồốổỗộờớởỡợùúủũụừứửữựỳýỷỹỵ'
                r'ÀÁẢÃẠẰẮẲẴẶẦẤẨẪẬÈÉẺẼẸỀẾỂỄỆÌÍỈĨỊÒÓỎÕỌỒỐỔỖỘỜỚỞỠỢÙÚỦŨỤỪỨỬỮỰỲÝỶỸỴ]')
# always kept as written: e-mails, URLs, file names, codes (M-01, P-0123, LINE-02, R03-L2-C15), ACRONYMS, numbers
KEEP_RE = [r'\S+@\S+', r'(?:https?://|www\.)\S+', r'\S+\.(?:pptx?|xlsx?|docx?|pdf|csv|json|md|png|jpe?g)\b',
           r'(?<![A-Za-z0-9])[A-Z0-9]+(?:[-_/][A-Z0-9]+)+(?![A-Za-z0-9])', r'(?<![A-Za-z])[A-Z][A-Z0-9]{1,}s?(?![a-z])',
           r'(?<![A-Za-z])\d[\d.,:/]*[A-Za-z]{0,3}(?![A-Za-z])']
WORD = re.compile(r"[A-Za-zÀ-ỹ][A-Za-zÀ-ỹ'’]+")
# one Vietnamese syllable written without diacritics: onset + 1-3 vowels + coda (ban, cho, trong, nguoi, duoc)
VI_SYLLABLE = re.compile(r'(?:ngh|ng|gh|gi|kh|nh|ph|qu|th|tr|ch|[bcdghklmnprstvx])?[aeiouy]{1,3}(?:ng|nh|ch|[cmnpt])?$', re.I)


def load_keep(path):
    """keep.txt: one term per line (proper nouns, product names, approved English terms). '#' = comment."""
    try:
        return [l.strip() for l in open(path, encoding='utf-8') if l.strip() and not l.startswith('#')]
    except FileNotFoundError:
        return []


def strip_kept(text, keep=()):
    for k in sorted(keep, key=len, reverse=True):
        text = text.replace(k, ' ')
    for p in KEEP_RE:
        text = re.sub(p, ' ', text)
    return text


def foreign_words(text, target, keep=()):
    """Return the pieces of `text` that are not in `target` language (after removing kept terms)."""
    t = strip_kept(text, keep)
    out = []
    if target != 'ja' and JP.search(t):
        out += re.findall(r'[぀-ヿ㐀-鿿ｦ-ﾟ]+', t)
    if target != 'vi':
        out += [w for w in WORD.findall(t) if VI.search(w) or target == 'ja']
    if target == 'vi' and not VI.search(t):
        # A string without any Vietnamese diacritic: every plain-ASCII word that cannot be a Vietnamese syllable
        # is foreign ("Proposal", "Agenda", "Thank you"). Diacritic-less Vietnamese ("ban cho tin", "trong khong")
        # is not flagged. Inside a Vietnamese sentence (has diacritics) kept English terms are fine.
        out += [w for w in WORD.findall(t) if w.isascii() and not VI_SYLLABLE.match(w)]
    return out


def verdict(text, new, target, keep=()):
    """What the write-back reports for one string: 'left' (source-language script still in the output), 'review'
    (left unchanged and still has non-target words) or None. `new` is the translation (None = not translated).
    Without a target: legacy Japanese-only mode (untranslated Japanese = left)."""
    out = text if new is None else new
    if not target:
        return 'left' if new is None and JP.search(text) else None
    fw = foreign_words(out, target, keep)
    if fw and ((JP.search(out) and target != 'ja') or (VI.search(out) and target != 'vi')):
        return 'left'
    return 'review' if fw and out == text else None


def needs_translation(text, target, keep=()):
    return bool(re.search(r'[A-Za-zÀ-ỹ぀-ヿ㐀-鿿ｦ-ﾟ]', text)) and bool(foreign_words(text, target, keep))



def lang_of(text):
    """'ja' | 'vi' | 'en' | None — the script a string is written in (Japanese wins, then Vietnamese diacritics)."""
    if JP.search(text):
        return 'ja'
    if VI.search(text):
        return 'vi'
    return 'en' if WORD.search(strip_kept(text)) else None


def main_lang(texts):
    """Most common language among `texts` (None when no text has letters)."""
    from collections import Counter
    c = Counter(l for l in map(lang_of, texts) if l)
    return c.most_common(1)[0][0] if c else None


def source_chars(text, lang):
    """Number of letters of `lang` in `text` (kana/kanji for ja, letters otherwise) — used to drop OCR noise."""
    if lang == 'ja':
        return len(JP.findall(text))
    return sum(len(w) for w in WORD.findall(text))


def worth_translating(boxes, min_src=2, lang='ja'):
    """OCR boxes of one image -> give it to an overlay agent? >= min_src boxes needing translation, or one box that is a
    real label (>= 2 source letters at conf >= 0.5). On a sample deck all 9 one-box images were OCR noise and stay out."""
    src = [b for b in boxes if b['src']]
    return len(src) >= min_src or any(b['conf'] >= 0.5 and source_chars(b['text'], lang) >= 2 for b in src)


KANJI = re.compile(r'[㐀-鿿]')
KANA = re.compile(r'[぀-・ヽ-ヿｦ-ﾟ]')                  # kana without the long-vowel mark ー (OCR noise is full of it)
DOMAIN = re.compile(r'\S+\.(?:com|net|org|jp|vn|io)\S*', re.I)


def sure_text(boxes, lang='ja', conf=0.8):
    """An image surely shows text to translate: one confident box (>= conf) with real words — 2 kanji, 3 kana or
    2 Latin/Vietnamese words (watermark domains removed). On a sample deck this split 19 images the old gate passed into
    7 sure (all with text) and 12 unsure (3 with text OCR could not read) — the unsure ones go to a contact sheet."""
    for b in boxes:
        if not b['src'] or b['conf'] < conf:
            continue
        t = DOMAIN.sub('', b['text'])
        if lang == 'ja' and (len(KANJI.findall(t)) >= 2 or len(KANA.findall(t)) >= 3):
            return True
        if len(WORD.findall(t)) >= 2:
            return True
    return False
