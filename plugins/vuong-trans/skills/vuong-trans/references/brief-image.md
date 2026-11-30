# Brief for an image-overlay subagent (copy, fill the <…>, send as the Agent prompt)

Translate the <Japanese | Vietnamese | English> text inside images into <Vietnamese | English | Japanese> and paint it over the original.
Below, "source text" = any wording not yet in the target language (keep acronyms, codes, numbers and the terms in <WORKDIR>/keep.txt).
Context: <one line about the document>. Glossary (mandatory terms + style): <WORKDIR>/glossary.md
Your images: <s008_1 s009_1 …>        Scripts: <SKILL_DIR>/scripts/

For each image NAME:
- Source: <IMGDIR>/NAME.png. Draft: <IMGDIR>/draft_NAME.json — one region per line, made by draft.py from the OCR:
  `{"box":[x1,y1,x2,y2], "ocr":"…", "text":"", "bg":"#rrggbb", "fg":"#rrggbb"}`. Boxes and colours are usually right;
  the OCR text is often wrong (small / vertical / stylised text) — read the image. (No draft: run
  `python3 <SKILL_DIR>/scripts/draft.py <IMGDIR> NAME`.)

1. View NAME.png once and read the draft (one Read each; no other image views until step 4).
2. Write <IMGDIR>/<lang>_NAME.json in ONE Write — the draft's regions with "text" filled and "ocr" dropped:
   `{"box":[x1,y1,x2,y2], "text":"…", "bg":"#rrggbb"?, "fg":"#rrggbb"?, "align":"center"?, "bold":true?}` (pixels)
   - Fix the draft where the image disagrees: merge regions of one sentence / cell, split two cells merged by mistake,
     add source text the OCR missed, drop regions with nothing to translate, correct a wrong bg / fg.
   - Cover EVERY piece of source text (the draft's regions plus anything OCR missed); leave numbers, codes, acronyms and
     keep.txt terms alone — and, unless the target is ja, English that is already the target or a kept term.
   - (ja target) Business Japanese as in brief-text.md; the renderer switches to a Japanese font by itself.
   - (vi) Katakana loanwords of English industry/IT terms and warehouse PROCESS names (receiving inspection, putaway, replenishment, staging, loading, stocktaking…) stay in English — see the glossary; other kanji terms are translated.
   - (vi) English WMS process terms get the Vietnamese meaning in brackets at their first occurrence in the string/slide: "Putaway (cất hàng)", "Staging (tập kết hàng)", "Receiving inspection (kiểm hàng nhập)". If a bracket already follows, merge: "(出荷検品 – kiểm hàng tập kết)"; no nested brackets.
   - One region per sentence / cell / label, translated as a whole phrase (not word by word).
   - Keep the box to the area the Japanese occupies; you may extend it inside the same cell/shape to give the translation room. Never cover lines, arrows, borders, icons or other text. Vertical Japanese in a narrow shape → use the shape's inner area (inset 2–3 px).
   - The renderer picks the largest font that fits the box, so a short label in a tall box gets huge: size boxes to the text, or add a blank cover region (`"text": " "`) over the Japanese plus a smaller text box on top.
   - Set "bg" to the real background of that cell/shape and "fg" when text isn't plain black/white (e.g. white on a dark header). Table header cells: "align":"center","bold":true. Tables: one region per cell.
   - Status words in tables: 要/不要/採用/対象外/保留 → (vi) Cần / Không cần / Áp dụng / Ngoài phạm vi / Tạm hoãn; (en) Required / Not required / Adopted / Out of scope / On hold.
   - Glyphs: use "•" not 「・」; → ① ▲ ○ are fine (fallback font).
3. Render: `python3 <SKILL_DIR>/scripts/overlay.py <IMGDIR> --lang <lang> NAME [NAME …]` → <IMGDIR>/out/NAME.png (2× scale)
   and <IMGDIR>/out/check_NAME.png (only the painted areas: source left | output right).
4. View check_NAME.png (a fraction of the image tokens): no source text left in a painted area, readable, nothing
   important covered, no overflow. Fix and re-render only what is wrong (≤ 2 rounds). Then view the full out/NAME.png
   ONCE to catch source text you never covered.
Several images: do step 1–3 for all of them first (render them in one overlay.py call), then step 4.

Don't modify the scripts or other agents' files; keep scratch files in your own sub-folder.
Final report (short): per image — number of regions and any spot you couldn't handle well; uncertain terms.
- Proper nouns: use the `## Proper nouns` table in <WORKDIR>/glossary.md verbatim; never translate a company/site name by meaning.
