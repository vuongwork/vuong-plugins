"""Regression tests for vuong-trans scripts. Synthetic files only (no customer documents).

Run:  python3 -m unittest discover -s tests -v      (from the plugin folder; needs python-pptx, lxml, Pillow, openpyxl)
"""
import io, json, os, re, shutil, subprocess, sys, tempfile, unittest, zipfile

SK = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..', 'skills', 'vuong-trans', 'scripts')
sys.path.insert(0, SK)
sys.path.insert(0, os.path.join(SK, '_shared'))     # the shared reading code (copy of shared/docread)


def run(*args):
    r = subprocess.run([sys.executable, *args], capture_output=True, text=True, encoding='utf-8')
    return r


class Tmp(unittest.TestCase):
    def setUp(self):
        self.d = tempfile.mkdtemp(prefix='vt_test_')
        self.addCleanup(shutil.rmtree, self.d, True)
        os.environ['VTRANS_DATA'] = os.path.join(self.d, 'data')
        os.environ['DOCREAD_HOME'] = os.path.join(self.d, 'docread')      # shared venvs + OCR cache

    def p(self, *n):
        return os.path.join(self.d, *n)


class XlsxTests(Tmp):
    def test_sheet_rename_does_not_touch_longer_sheet_name(self):
        import openpyxl
        wb = openpyxl.Workbook()
        ws = wb.active; ws.title = '一覧'; ws['A1'] = '見出し'
        w2 = wb.create_sheet('機能一覧'); w2['A1'] = '項目'
        ws['B1'] = '=機能一覧!A1'; ws['C1'] = '=一覧!A1'; ws['D1'] = "='機能一覧'!A1&一覧!A1"
        wb.save(self.p('in.xlsx'))
        json.dump({'一覧': 'List', '機能一覧': 'FuncList', '見出し': 'Heading', '項目': 'Item'},
                  open(self.p('m.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        r = run(f'{SK}/apply_xlsx.py', self.p('in.xlsx'), '--maps', self.p('m.json'), '--out', self.p('out.xlsx'), '--target', 'en')
        self.assertEqual(r.returncode, 0, r.stderr)
        f = re.findall(r'<f>(.*?)</f>', zipfile.ZipFile(self.p('out.xlsx')).read('xl/worksheets/sheet1.xml').decode())
        self.assertEqual(f, ["'FuncList'!A1", "'List'!A1", "'FuncList'!A1&amp;'List'!A1"])

    def test_formula_literals_are_decoded(self):
        import openpyxl
        from extract import xlsx_formula_literals
        wb = openpyxl.Workbook(); ws = wb.active
        ws['A1'] = '【HTアプリ】'; ws['B1'] = '=IF(A1="【HTアプリ】","x","y")'
        wb.save(self.p('lit.xlsx'))
        self.assertIn('【HTアプリ】', xlsx_formula_literals(self.p('lit.xlsx')))
        self.assertFalse(any('&#' in x for x in xlsx_formula_literals(self.p('lit.xlsx'))))

    def test_loc_map(self):
        import openpyxl
        from extract import xlsx_locations
        wb = openpyxl.Workbook(); ws = wb.active; ws.title = '概要'; ws['C5'] = '入荷検品'
        wb.save(self.p('loc.xlsx'))
        loc = xlsx_locations(self.p('loc.xlsx'))
        self.assertEqual(loc['入荷検品'][0]['cell'], 'C5')
        self.assertEqual(loc['入荷検品'][0]['sheet'], '概要')
        self.assertEqual(loc['概要'][0]['kind'], 'sheetname')


class PptxTests(Tmp):
    def test_line_break_round_trip(self):
        from pptx import Presentation
        from pptx.util import Inches
        from extract import pptx_strings
        prs = Presentation(); s = prs.slides.add_slide(prs.slide_layouts[6])
        p = s.shapes.add_textbox(Inches(1), Inches(1), Inches(4), Inches(1)).text_frame.paragraphs[0]
        p.add_run().text = '入荷検品'; p.add_line_break(); p.add_run().text = '出荷検品'
        prs.save(self.p('br.pptx'))
        self.assertEqual(list(pptx_strings(self.p('br.pptx'))), ['入荷検品\n出荷検品'])
        json.dump({'入荷検品\n出荷検品': 'Receiving inspection\nShipping inspection'}, open(self.p('m.json'), 'w'))
        r = run(f'{SK}/apply_pptx.py', self.p('br.pptx'), '--maps', self.p('m.json'), '--out', self.p('o.pptx'), '--target', 'en')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(list(pptx_strings(self.p('o.pptx'))), ['Receiving inspection\nShipping inspection'])

    def test_master_text_box_is_translated(self):
        from pptx import Presentation
        from pptx.util import Inches
        from extract import pptx_strings
        prs = Presentation()
        sl = prs.slides.add_slide(prs.slide_layouts[6])
        tb = sl.shapes.add_textbox(Inches(0), Inches(0), Inches(3), Inches(1))
        tb.text_frame.text = '整理番号'
        prs.slide_master.shapes._spTree.append(tb._element)          # python-pptx cannot add to a master directly
        prs.save(self.p('m.pptx'))
        self.assertIn('整理番号', list(pptx_strings(self.p('m.pptx'))))
        json.dump({'整理番号': 'Reference No.'}, open(self.p('m.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        run(f'{SK}/apply_pptx.py', self.p('m.pptx'), '--maps', self.p('m.json'), '--out', self.p('o.pptx'), '--target', 'en')
        self.assertIn('Reference No.', list(pptx_strings(self.p('o.pptx'))))
        self.assertNotIn('整理番号', list(pptx_strings(self.p('o.pptx'))))

    def test_fit_auto_grows_into_free_space_before_shrinking(self):
        from pptx import Presentation
        from pptx.util import Inches, Pt
        prs = Presentation(); sl = prs.slides.add_slide(prs.slide_layouts[6])
        tb = sl.shapes.add_textbox(Inches(1), Inches(1), Inches(2), Inches(0.4))
        tb.text_frame.word_wrap = True
        r = tb.text_frame.paragraphs[0].add_run(); r.text = '入荷検品'; r.font.size = Pt(14)
        prs.save(self.p('f.pptx'))
        json.dump({'入荷検品': 'Kiểm tra hàng nhập kho theo từng lô và đối chiếu chứng từ giao hàng'},
                  open(self.p('m.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        r = run(f'{SK}/apply_pptx.py', self.p('f.pptx'), '--maps', self.p('m.json'), '--out', self.p('o.pptx'),
                '--target', 'vi', '--fit', 'auto')
        self.assertEqual(r.returncode, 0, r.stderr)
        s = Presentation(self.p('o.pptx')).slides[0].shapes[0]
        self.assertGreater(s.height, Inches(0.4))                                 # grew into the empty space below
        self.assertEqual(s.text_frame.paragraphs[0].runs[0].font.size, Pt(14))   # so no shrink was needed

    def test_master_text_in_other_language_is_left_alone(self):
        from pptx import Presentation
        from pptx.util import Inches
        from extract import pptx_strings
        prs = Presentation()
        sl = prs.slides.add_slide(prs.slide_layouts[6])
        sl.shapes.add_textbox(Inches(1), Inches(3), Inches(3), Inches(1)).text_frame.text = '入荷検品の流れ'
        for t in ('整理番号', 'Copyright © Example Corp. All rights reserved.'):     # deck template: one JA, one EN
            tb = sl.shapes.add_textbox(Inches(0), Inches(0), Inches(3), Inches(1))
            tb.text_frame.text = t
            prs.slide_master.shapes._spTree.append(tb._element)
        prs.save(self.p('t.pptx'))
        got = list(pptx_strings(self.p('t.pptx')))
        self.assertIn('整理番号', got)
        self.assertNotIn('Copyright © Example Corp. All rights reserved.', got)

    def test_extract_images_dedup_icons_and_meta(self):
        from pptx import Presentation
        from pptx.util import Inches
        from PIL import Image
        Image.new('RGB', (400, 300), 'white').save(self.p('big.png'))
        Image.new('RGB', (32, 32), 'red').save(self.p('icon.png'))
        prs = Presentation()
        for _ in range(2):                                   # same picture on two slides, placed small (5 % width)
            s = prs.slides.add_slide(prs.slide_layouts[6])
            s.shapes.add_picture(self.p('big.png'), Inches(1), Inches(1), width=Inches(0.5))
            s.shapes.add_picture(self.p('icon.png'), Inches(3), Inches(1))
        prs.save(self.p('img.pptx'))
        r = run(f'{SK}/extract_images.py', self.p('img.pptx'), '--out', self.p('img'))
        self.assertEqual(r.returncode, 0, r.stderr)
        meta = json.load(open(self.p('img', 'meta.json')))
        self.assertEqual([m['name'] for m in meta], ['s001_1', 's002_1'])      # small-on-slide picture kept, icons skipped
        self.assertEqual(meta[1].get('dup_of'), 's001_1')
        self.assertFalse(os.path.exists(self.p('img', 's002_1.png')))


class TmTests(Tmp):
    def test_polysemy_rules(self):
        import tm
        long_s = '入荷検品を実施する'
        tm._write('P', 'vi', {
            long_s: [{'t': 'Thực hiện receiving inspection', 'file': 'a'}],
            '対象': [{'t': 'Đối tượng', 'file': 'a'}],                                  # short -> hint only
            '表示する画面': [{'t': 'Màn hình hiển thị', 'file': 'a'}, {'t': 'Hiển thị màn hình', 'file': 'b'}],  # 2 meanings
        })
        reuse, hints, todo = tm.split([long_s, '対象', '表示する画面', '新規'], 'P', 'vi')
        self.assertEqual(reuse, {long_s: 'Thực hiện receiving inspection'})
        self.assertEqual(set(hints), {'対象', '表示する画面'})
        self.assertEqual(todo, ['対象', '表示する画面', '新規'])
        self.assertEqual(tm.split([long_s], 'OTHER', 'vi')[0], {})                     # other project: nothing

    def test_save_new_meaning_vs_correction(self):
        import tm
        json.dump({'在庫を確認する': 'Kiểm tra tồn kho'}, open(self.p('vi_chunk_1.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        tm.save('P', 'vi', self.p('vi_chunk_*.json'), 'doc1')
        json.dump({'在庫を確認する': 'Xác nhận tồn kho'}, open(self.p('vi_chunk_1.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        tm.save('P', 'vi', self.p('vi_chunk_*.json'), 'doc1')                         # same doc -> correction
        self.assertEqual([v['t'] for v in tm.load('P', 'vi')['在庫を確認する']], ['Xác nhận tồn kho'])
        json.dump({'在庫を確認する': 'Đối chiếu tồn kho'}, open(self.p('vi_chunk_1.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        tm.save('P', 'vi', self.p('vi_chunk_*.json'), 'doc2')                         # other doc -> new meaning
        self.assertEqual(len(tm.load('P', 'vi')['在庫を確認する']), 2)
        self.assertIn('在庫を確認する', tm.split(['在庫を確認する'], 'P', 'vi')[1])

    def test_extract_with_project_skips_known_strings(self):
        import openpyxl, tm
        wb = openpyxl.Workbook(); ws = wb.active; ws.title = '一覧'; ws['A1'] = '入荷検品を実施する'; ws['A2'] = '新しい要件の説明'
        wb.save(self.p('t.xlsx'))
        tm._write('P', 'vi', {'入荷検品を実施する': [{'t': 'Thực hiện receiving inspection', 'file': 'a'}]})
        r = run(f'{SK}/extract.py', self.p('t.xlsx'), '--out', self.p('w'), '--target', 'vi', '--project', 'P')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(json.load(open(self.p('w', 'chunk_1.json'), encoding='utf-8')), ['新しい要件の説明', '一覧'])
        self.assertIn('入荷検品を実施する', json.load(open(self.p('w', 'vi_chunk_0_tm.json'), encoding='utf-8')))

    def test_default_project_skips_date_and_language_folders(self):
        import tm
        self.assertEqual(tm.default_project('/x/AcmeCorp/26-10-2026/a.pptx'), 'AcmeCorp')
        self.assertEqual(tm.default_project('/x/Beta_Demo/VN/a.pptx'), 'Beta_Demo')


class EntityTests(Tmp):
    def test_generic_words_filtered_names_kept(self):
        from find_entities import candidates
        g, latin, _ = candidates(['業務グループ', '仕様は同様です', '様式A', '患者様', 'ABC金属様の倉庫', 'XYZ Co., Ltd',
                                  'contact@acme.co.jp', 'MFA必須', 'Zeta様担当'])
        self.assertEqual(set(g['STRONG']), {'ABC金属', 'Zeta'})
        self.assertIn('XYZ Co., Ltd', g['EN'])
        self.assertIn('acme', g['DOMAIN'])
        self.assertNotIn('MFA', latin)
        self.assertIn('Zeta', latin)


class FitRenderTests(Tmp):
    def test_slide_subset_keeps_only_asked_slides(self):
        from pptx import Presentation
        from slide_subset import keep_slides
        prs = Presentation()
        for i in range(3):
            prs.slides.add_slide(prs.slide_layouts[5]).shapes.title.text = f'S{i + 1}'
        prs.save(self.p('d.pptx'))
        keep_slides(self.p('d.pptx'), self.p('one.pptx'), {2})
        one = Presentation(self.p('one.pptx'))
        self.assertEqual([s.shapes.title.text for s in one.slides], ['S2'])

    def test_table_columns_rebalanced_to_unwrap_labels(self):
        from pptx import Presentation
        from pptx.util import Inches, Pt
        from fit_render import rebalance_columns, table_height, EMU
        prs = Presentation(); sl = prs.slides.add_slide(prs.slide_layouts[6])
        t = sl.shapes.add_table(4, 2, Inches(0.5), Inches(0.5), Inches(4), Inches(1.2))
        t.table.columns[0].width = Inches(0.6); t.table.columns[1].width = Inches(3.4)
        for r, (k, v) in enumerate([('Tên công ty', 'ABC'), ('Thành lập', '2012'), ('Vốn điều lệ', '600'), ('Người đại diện', 'X')]):
            for c, txt in enumerate((k, v)):
                run = t.table.cell(r, c).text_frame.paragraphs[0].add_run(); run.text = txt; run.font.size = Pt(8)
        before = table_height(t.table, [c.width / EMU for c in t.table.columns])
        self.assertTrue(rebalance_columns(t))
        cols = [c.width for c in t.table.columns]
        self.assertGreater(cols[0], Inches(0.6))                       # label column got wider
        self.assertAlmostEqual(sum(cols), Inches(4), delta=EMU * 2)    # same table width
        self.assertLess(table_height(t.table, [c.width / EMU for c in t.table.columns]), before)

    def test_broken_word_detected(self):
        from pptx import Presentation
        from pptx.util import Inches
        from fit_render import broken_words
        prs = Presentation(); sl = prs.slides.add_slide(prs.slide_layouts[6])
        sl.shapes.add_textbox(Inches(1), Inches(1), Inches(1), Inches(1)).text_frame.text = 'Berlin Munich EMEA(除く本社)'
        words = [(0, 0, 1, 1, 'Berlin', 0), (0, 0, 1, 1, 'Munic', 1), (0, 0, 1, 1, 'h', 2), (0, 0, 1, 1, 'EMEA(', 3)]
        self.assertEqual([w['text'] for w in broken_words(sl, words)], ['Munic', 'h'])

    def test_off_slide_title_wraps_centered(self):
        """A one-line title longer than the slide (word boxes left of 0 / right of the page) is found by its vertical
        band and wrapped over the text column, keeping its centre."""
        from pptx import Presentation
        from pptx.util import Inches
        from fit_render import off_owners, wrap_centered, EMU
        prs = Presentation(); sl = prs.slides.add_slide(prs.slide_layouts[6])
        title = sl.shapes.add_textbox(Inches(3), Inches(2), Inches(4), Inches(.5))
        title.text_frame.text = 'A very long translated title'; title.text_frame.word_wrap = False
        sl.shapes.add_textbox(Inches(.5), Inches(3), Inches(9), Inches(.5)).text_frame.text = 'subtitle'
        y = Inches(2.2) / EMU
        self.assertEqual([s.shape_id for s in off_owners(sl, [-10, y - 5, 20, y + 5])], [title.shape_id])
        left, width = wrap_centered(sl, title, prs.slide_width)
        self.assertEqual(left, Inches(.5))                                       # the subtitle's margin
        self.assertAlmostEqual(left + width / 2, Inches(5), delta=2)             # same centre

    def test_touching_text_of_two_frames_is_a_collision(self):
        """Same overlap (title descender on subtitle accents, ~13 % of the box): two lines of ONE frame are fine
        (tight line spacing), lines of two different frames are a collision."""
        import check_render
        title = (46.8, 59.1, 85.7, 81.6, 'Web)')
        sub = (46.8, 76.7, 78.6, 89.7, 'Sub')
        real = check_render.pages
        try:
            check_render.pages = lambda pdf: [(720, 405, [(*title, 0, 0), (*sub, 1, 0)])]
            self.assertEqual(check_render.problems('x.pdf'), [])                      # one frame
            check_render.pages = lambda pdf: [(720, 405, [(*title, 0, 0), (*sub, 1, 1)])]
            self.assertEqual([r['kind'] for r in check_render.problems('x.pdf')], ['COLLISION'])
        finally:
            check_render.pages = real

    def _cards(self, below_top):
        """Two filled cards side by side (top 1", height 1"), a text box inside each, a box below starting at below_top."""
        from pptx import Presentation
        from pptx.util import Inches
        from pptx.enum.shapes import MSO_SHAPE
        prs = Presentation(); sl = prs.slides.add_slide(prs.slide_layouts[6])
        cards = []
        for x in (1, 3):
            c = sl.shapes.add_shape(MSO_SHAPE.ROUNDED_RECTANGLE, Inches(x), Inches(1), Inches(1.8), Inches(1))
            c.fill.solid()
            cards.append(c)
            sl.shapes.add_textbox(Inches(x + .05), Inches(1.05), Inches(1.7), Inches(.9)).text_frame.text = 'card text'
        low = sl.shapes.add_textbox(Inches(1), below_top, Inches(4), Inches(.5))
        low.text_frame.text = 'below'
        return prs, sl, cards, low

    def test_spilling_card_grows_with_its_row(self):
        """Text 6 pt below a card's bottom, free space under the row: both cards of the row grow by the same amount,
        nothing moves (the text boxes inside the cards do not count as obstacles)."""
        from pptx.util import Inches
        from fit_render import grow_box, EMU
        prs, sl, cards, low = self._cards(Inches(3))
        y1 = Inches(2) / EMU + 6
        out = grow_box(sl, cards[0], y1, prs.slide_height)
        self.assertEqual({(sid, op) for sid, op, _ in out}, {(c.shape_id, 'height') for c in cards})
        self.assertEqual(len({v for _, _, v in out}), 1)

    def test_spilling_card_pushes_the_part_below_down(self):
        """The next box sits right under the row: the row grows and everything below it moves down by the same amount."""
        from pptx.util import Inches
        from fit_render import grow_box, EMU
        prs, sl, cards, low = self._cards(Inches(2.05))
        out = dict(((sid, op), v) for sid, op, v in grow_box(sl, cards[0], Inches(2) / EMU + 6, prs.slide_height))
        grow = out[(cards[0].shape_id, 'height')] - cards[0].height
        self.assertEqual(out[(low.shape_id, 'top')] - low.top, grow)
        self.assertEqual(grow_box(sl, cards[0], prs.slide_height / EMU + 50, prs.slide_height), [])   # no room at all

    def test_title_wrapping_onto_subtitle_fixes_only_the_title(self):
        """A title whose 2nd line is drawn over the subtitle under it: only the title is a target, not the subtitle."""
        from pptx import Presentation
        from pptx.util import Inches
        from fit_render import collision_owners, EMU
        prs = Presentation(); sl = prs.slides.add_slide(prs.slide_layouts[6])
        title = sl.shapes.add_textbox(Inches(.5), Inches(.5), Inches(9), Inches(.4)); title.text_frame.text = 'title'
        sub = sl.shapes.add_textbox(Inches(.5), Inches(.9), Inches(9), Inches(.3)); sub.text_frame.text = 'subtitle'
        top = Inches(.5) / EMU
        c = {'kind': 'COLLISION', 'a': [40, top + 14, 80, top + 40], 'b': [40, top + 30, 80, top + 44]}
        first, then = collision_owners(sl, c)
        self.assertEqual([s.shape_id for s in first], [title.shape_id])
        self.assertEqual([s.shape_id for s in then], [sub.shape_id])                 # only if the title cannot change


class LayoutTests(Tmp):
    """layout.py: word boxes from font metrics, no renderer."""
    def _box(self, text, anchor=None):
        from pptx import Presentation
        from pptx.util import Inches, Pt
        prs = Presentation(); sl = prs.slides.add_slide(prs.slide_layouts[6])
        tb = sl.shapes.add_textbox(Inches(1), Inches(1), Inches(2), Inches(2))
        tf = tb.text_frame; tf.word_wrap = True
        r = tf.paragraphs[0].add_run(); r.text = text; r.font.size = Pt(18)
        if anchor:
            tf._txBody.find('{http://schemas.openxmlformats.org/drawingml/2006/main}bodyPr').set('anchor', anchor)
        return prs

    def test_text_wraps_inside_its_frame(self):
        import layout
        words = layout.pages(self._box('Berlin Munich Hamburg Cologne Frankfurt Stuttgart'))[0][2]
        self.assertGreater(len({w[5] for w in words}), 1)                         # more than one line
        self.assertTrue(all(72 <= w[0] and w[2] <= 72 + 144 for w in words))      # inside the 2" frame (pt)
        self.assertEqual(len({w[6] for w in words}), 1)                           # one block = one frame

    def test_bottom_anchor_puts_text_at_the_bottom(self):
        import layout
        top = max(w[3] for w in layout.pages(self._box('Berlin'))[0][2])
        bottom = max(w[3] for w in layout.pages(self._box('Berlin', 'b'))[0][2])
        self.assertLess(top, 72 + 40)
        self.assertGreater(bottom, 72 + 144 - 15)                                 # near the frame's bottom edge

    def test_table_row_grows_and_pushes_the_next_row_down(self):
        from pptx import Presentation
        from pptx.util import Inches, Pt
        import layout
        prs = Presentation(); sl = prs.slides.add_slide(prs.slide_layouts[6])
        t = sl.shapes.add_table(2, 1, Inches(1), Inches(1), Inches(1.5), Inches(.6)).table
        t.rows[0].height = t.rows[1].height = Inches(.3)
        for r, text in enumerate(['Berlin Munich Hamburg Cologne Frankfurt', 'Bonn']):
            run = t.cell(r, 0).text_frame.paragraphs[0].add_run(); run.text = text; run.font.size = Pt(12)
        words = layout.pages(prs)[0][2]
        first = max(w[3] for w in words if w[4] != 'Bonn')
        bonn = next(w for w in words if w[4] == 'Bonn')
        self.assertGreater(first, 72 + 0.3 * 72)                                  # row 1 grew past its 0.3" height
        self.assertGreater(bonn[1], first)                                         # row 2 starts below it


class ImageStoreTests(Tmp):
    """Pictures translated before in the project (same bytes) come back without OCR or an agent."""
    def _imgdir(self, name, pics):
        from PIL import Image
        d = self.p(name); os.makedirs(d)
        meta = []
        for n, sha in pics:
            Image.new('RGB', (80, 40), 'white').save(os.path.join(d, n + '.png'))
            meta.append({'name': n, 'slide': 1, 'shape_id': 2, 'sha1': sha})
        json.dump(meta, open(os.path.join(d, 'meta.json'), 'w'))
        return d

    def test_translated_picture_is_reused_by_content(self):
        import imgstore
        old = self._imgdir('v1', [('s001_1', 'aa11'), ('s002_1', 'bb22')])
        json.dump([{'box': [0, 0, 10, 10], 'text': 'Kho'}], open(os.path.join(old, 'vi_s001_1.json'), 'w'))
        r = run(os.path.join(SK, 'tm.py'), 'save', '--project', 'P', '--target', 'vi', '--maps',
                self.p('none_*.json'), '--file', 'v1.pptx', '--images', old)
        self.assertIn('1 translated picture(s) stored', r.stdout, r.stderr)
        new = self._imgdir('v2', [('s005_3', 'aa11'), ('s006_1', 'cc33')])        # same picture, other slide
        self.assertEqual(imgstore.reuse_regions('P', 'vi', new), ['s005_3'])
        self.assertEqual(json.load(open(os.path.join(new, 'vi_s005_3.json')))[0]['text'], 'Kho')

    def test_ocr_skips_pictures_already_done_in_the_project(self):
        """Every picture translated or OCR'd before: ocr.py finishes without loading an OCR engine at all."""
        import imgstore
        d = self._imgdir('v2', [('s001_1', 'aa11'), ('s002_1', 'bb22')])
        os.makedirs(os.path.join(os.environ['VTRANS_DATA'], 'projects', 'P'), exist_ok=True)
        imgstore._write(os.path.join(imgstore._dir('P', 'aa11'), 'vi.json'), [{'box': [0, 0, 9, 9], 'text': 'Kho'}])
        imgstore.put_ocr('P', 'bb22', 'tesseract', 'ja,en', [{'box': [0, 0, 9, 9], 'text': '在庫一覧', 'conf': 0.9}])
        r = run(os.path.join(SK, 'ocr.py'), d, '--langs', 'ja,en', '--target', 'vi', '--project', 'P', '--min-src', '1')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn('1 picture(s) already translated (no OCR, no agent), 1 OCR result(s) re-used', r.stdout)
        self.assertEqual(json.load(open(os.path.join(d, 'todo.json'))), ['s002_1'])
        self.assertTrue(json.load(open(os.path.join(d, 'ocr_s002_1.json')))[0]['src'])   # flags recomputed


class OcrEngineTests(Tmp):
    def test_tesseract_words_become_lines(self):
        """Tesseract TSV (fake, no Tesseract needed): words of one line joined — no space between CJK characters —
        box = union of the words, conf = mean of 0..100 scaled to 0..1."""
        import ocr_engines
        tsv = ('level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\ttop\twidth\theight\tconf\ttext\n'
               '5\t1\t1\t1\t1\t1\t10\t20\t30\t12\t90\t在庫\n'
               '5\t1\t1\t1\t1\t2\t42\t21\t30\t12\t70\t一覧\n'
               '5\t1\t2\t1\t1\t1\t10\t60\t40\t12\t80\tAccess\n'
               '5\t1\t2\t1\t1\t2\t55\t60\t40\t12\t60\tcontrol\n'
               '5\t1\t3\t1\t1\t1\t5\t5\t5\t5\t-1\t \n')
        real_run, real_exe = ocr_engines.subprocess.run, ocr_engines.Tesseract.exe
        class R: stdout = tsv.encode('utf-8')
        try:
            ocr_engines.subprocess.run = lambda *a, **k: R()
            ocr_engines.Tesseract.exe = staticmethod(lambda: 'tesseract')
            lines = ocr_engines.Tesseract().read(['x.png'], ['ja', 'en'])['x.png']
        finally:
            ocr_engines.subprocess.run, ocr_engines.Tesseract.exe = real_run, real_exe
        self.assertEqual([l['text'] for l in lines], ['在庫一覧', 'Access control'])
        self.assertEqual(lines[0]['box'], [10, 20, 72, 33])
        self.assertEqual(lines[1]['conf'], 0.7)

    def test_engine_order_comes_from_the_environment(self):
        import ocr_engines
        self.assertIsNone(ocr_engines.find(['ja', 'en'], 'none'))
        self.assertIsNone(ocr_engines.find(['ja', 'en'], 'no-such-engine'))


class SharedReadTests(Tmp):
    """The reading code in _shared/ (copy of shared/docread): OCR cache and venvs shared across plugins."""
    def test_ocr_result_is_read_once_per_picture_content(self):
        """Same picture bytes under another name (another deck, project or plugin): the engine runs once; another
        engine version reads again."""
        from PIL import Image
        import ocr_engines
        Image.new('RGB', (80, 40), 'white').save(self.p('a.png'))
        shutil.copyfile(self.p('a.png'), self.p('b.png'))
        calls = []

        class Fake(ocr_engines.Engine):
            name = 'fake'

            def _find_version(self):
                return '1.0'

            def read(self, paths, langs):
                calls.extend(paths)
                return {p: [{'box': [0, 0, 9, 9], 'text': '在庫', 'conf': 0.9}] for p in paths}
        e = Fake()
        self.assertEqual(e.read_image(self.p('a.png'), ['ja', 'en']), e.read_image(self.p('b.png'), ['ja', 'en']))
        self.assertEqual(calls, [self.p('a.png')])
        newer = Fake()
        newer._version = '2.0'
        newer.read_image(self.p('b.png'), ['ja', 'en'])
        self.assertEqual(len(calls), 2)
        self.assertTrue(os.path.isdir(os.path.join(os.environ['DOCREAD_HOME'], 'cache', 'ocr')))

    def test_old_vuong_trans_venv_is_used_until_the_shared_one_exists(self):
        import common, docread_env
        old = docread_env.venv_python(common.vt_home('pdf'))
        os.makedirs(os.path.dirname(old)); open(old, 'w').close()
        self.assertEqual(common.env_python('pdf'), old)
        new = docread_env.venv_python(docread_env.env_dir('pdf'))
        os.makedirs(os.path.dirname(new)); open(new, 'w').close()
        self.assertEqual(common.env_python('pdf'), new)


class CheckMapTests(Tmp):
    def test_missing_and_untranslated_entries_fail(self):
        json.dump(['在庫を確認する', '出荷'], open(self.p('chunk_1.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        json.dump({'在庫を確認する': 'Đối chiếu 在庫'}, open(self.p('vi_chunk_1.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        r = run(os.path.join(SK, 'check_map.py'), self.p('chunk_1.json'), self.p('vi_chunk_1.json'), '--target', 'vi')
        self.assertEqual(r.returncode, 1)
        self.assertIn('1 missing; 1 still need translation', r.stdout)
        json.dump({'在庫を確認する': 'Đối chiếu tồn kho', '出荷': 'Xuất hàng'},
                  open(self.p('vi_chunk_1.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        r = run(os.path.join(SK, 'check_map.py'), self.p('chunk_1.json'), self.p('vi_chunk_1.json'), '--target', 'vi')
        self.assertEqual(r.returncode, 0, r.stdout)

    def test_pdf_pages_chunk_is_read_line_by_line(self):
        """pdf chunks are {"d1 page 1": [lines]}; a line repeated on the page counts once."""
        json.dump({'d1 page 1': ['出荷', '在庫', '出荷']}, open(self.p('pages_1.json'), 'w', encoding='utf-8'),
                  ensure_ascii=False)
        json.dump({'出荷': 'Xuất hàng'}, open(self.p('vi_chunk_1.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        r = run(os.path.join(SK, 'check_map.py'), self.p('pages_1.json'), self.p('vi_chunk_1.json'), '--target', 'vi')
        self.assertEqual(r.returncode, 1)
        self.assertIn('1/2 translated; 1 missing', r.stdout)


class RendererTests(Tmp):
    def test_renderer_order_comes_from_the_environment(self):
        import render
        old = os.environ.get('VTRANS_RENDERER')
        try:
            os.environ['VTRANS_RENDERER'] = 'none'
            self.assertIsNone(render.find())
            self.assertIsNone(render.find('no-such-renderer'))
        finally:
            os.environ.pop('VTRANS_RENDERER') if old is None else os.environ.__setitem__('VTRANS_RENDERER', old)

    def test_fit_runs_without_any_renderer(self):
        """No PowerPoint / LibreOffice: the layout pass still fixes the deck and says it was not confirmed."""
        from pptx import Presentation
        from pptx.util import Inches, Pt
        for name, text in (('src', 'Title'), ('out', 'A much longer translated title that wraps onto the next box')):
            prs = Presentation(); sl = prs.slides.add_slide(prs.slide_layouts[6])
            tb = sl.shapes.add_textbox(Inches(1), Inches(1), Inches(3), Inches(.4)); tb.text_frame.word_wrap = True
            r = tb.text_frame.paragraphs[0].add_run(); r.text = text; r.font.size = Pt(20)
            sub = sl.shapes.add_textbox(Inches(1), Inches(1.4), Inches(3), Inches(.4))
            r = sub.text_frame.paragraphs[0].add_run(); r.text = 'Subtitle'; r.font.size = Pt(14)
            prs.save(self.p(f'{name}.pptx'))
        env = dict(os.environ, VTRANS_RENDERER='none')
        r = subprocess.run([sys.executable, os.path.join(SK, 'fit_render.py'), self.p('out.pptx'), '--source',
                            self.p('src.pptx'), '--slides', 'auto', '--out', self.p('fixed.pptx')],
                           capture_output=True, text=True, encoding='utf-8', env=env)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn('not confirmed on a real render', r.stdout)
        self.assertIn('layout: 1 slide(s) with new issues', r.stdout)
        self.assertTrue(os.path.exists(self.p('fixed.pptx')))

    def two_decks(self):
        from pptx import Presentation
        from pptx.util import Inches, Pt
        for name, text in (('src', 'Title'), ('out', 'A much longer translated title that wraps onto the next box')):
            prs = Presentation(); sl = prs.slides.add_slide(prs.slide_layouts[6])
            tb = sl.shapes.add_textbox(Inches(1), Inches(1), Inches(3), Inches(.4)); tb.text_frame.word_wrap = True
            r = tb.text_frame.paragraphs[0].add_run(); r.text = text; r.font.size = Pt(20)
            prs.save(self.p(f'{name}.pptx'))

    @unittest.skipUnless(shutil.which('soffice') and shutil.which('pdftotext'), 'needs LibreOffice and pdftotext')
    def test_render_runs_leave_no_temp_dirs(self):
        """fit_render (renders in pool workers) and check_render leave the temp folder as they found it."""
        self.two_decks()
        tmp = self.p('tmp'); os.makedirs(tmp)
        env = dict(os.environ, VTRANS_RENDERER='libreoffice', TMPDIR=tmp, TEMP=tmp, TMP=tmp)
        r = subprocess.run([sys.executable, os.path.join(SK, 'fit_render.py'), self.p('out.pptx'), '--source',
                            self.p('src.pptx'), '--slides', 'auto', '--out', self.p('fixed.pptx'), '--jobs', '2',
                            '--keep-render', self.p('kept')],
                           capture_output=True, text=True, encoding='utf-8', env=env)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn('libreoffice:', r.stdout)                 # the render pass really ran
        self.assertIn('deck.pdf', os.listdir(self.p('kept')))   # kept for `translate.py view`
        r = subprocess.run([sys.executable, os.path.join(SK, 'check_render.py'), self.p('fixed.pptx')],
                           capture_output=True, text=True, encoding='utf-8', env=env)
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertEqual(os.listdir(tmp), [])

    def test_stale_temp_dirs_of_killed_runs_are_swept(self):
        import time, render
        tmp = self.p('tmp'); os.makedirs(tmp)
        old, new, other = (os.path.join(tmp, n) for n in ('vt_render_old', 'vt_lo_1_2', 'someone_else'))
        for d in (old, new, other):
            os.makedirs(d)
        day_ago = time.time() - 2 * 86400
        for d in (old, other):
            os.utime(d, (day_ago, day_ago))
        render.sweep_stale(tmp)
        self.assertEqual(sorted(os.listdir(tmp)), ['someone_else', 'vt_lo_1_2'])


class ImageGateTests(Tmp):
    def test_one_real_label_passes_ocr_noise_does_not(self):
        from langcheck import worth_translating
        box = lambda t, c: {'text': t, 'conf': c, 'src': True}
        self.assertTrue(worth_translating([box('倉庫', 0.9)]))                  # single real label
        self.assertFalse(worth_translating([box('鷺', 0.0)]))                   # noise seen on a sample deck
        self.assertFalse(worth_translating([box('井', 0.9)]))                   # one kanji
        self.assertFalse(worth_translating([box('く〉', 0.51)]))
        self.assertTrue(worth_translating([box('a', 0.1), box('b', 0.1)]))     # >= 2 boxes as before

    def test_sure_text_needs_one_confident_real_word(self):
        from langcheck import sure_text
        box = lambda t, c: {'text': t, 'conf': c, 'src': True}
        self.assertTrue(sure_text([box('倉庫', 0.97)]))
        self.assertTrue(sure_text([box('Access control', 0.97)]))
        self.assertFalse(sure_text([box('ーーー', 0.84), box('リア', 0.85)]))          # OCR noise seen on photos
        self.assertFalse(sure_text([box('java', 0.92), box('VectorStock.com/24 x', 0.91)]))
        self.assertFalse(sure_text([box('倉庫管理', 0.5)]))                              # not confident: maybe sheet


class AlphaTests(Tmp):
    def test_transparent_icon_is_not_a_black_square(self):
        from PIL import Image, ImageDraw
        from common import on_white
        from contact import sheets
        im = Image.new('RGBA', (100, 100), (0, 0, 0, 0))
        ImageDraw.Draw(im).rectangle([40, 40, 60, 60], fill=(0, 0, 0, 255))     # black glyph on transparent
        im.save(self.p('icon.png'))
        flat = on_white(Image.open(self.p('icon.png')))
        self.assertEqual(flat.getpixel((5, 5)), (255, 255, 255))
        self.assertEqual(flat.getpixel((50, 50)), (0, 0, 0))
        page = Image.open(sheets([('icon', self.p('icon.png'))], self.p('s'))[0])
        self.assertEqual(page.getpixel((20, 20)), (255, 255, 255))

    def test_overlay_keeps_transparency_outside_painted_boxes(self):
        from PIL import Image
        os.makedirs(self.p('img'))
        Image.new('RGBA', (200, 100), (0, 0, 0, 0)).save(self.p('img', 'a.png'))
        json.dump([{'box': [10, 10, 90, 40], 'text': 'Xin chào'}], open(self.p('img', 'vi_a.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        r = run(f'{SK}/overlay.py', self.p('img'), '--lang', 'vi', 'a')
        if 'no font found' in r.stdout + r.stderr:
            self.skipTest('no font')
        self.assertEqual(r.returncode, 0, r.stderr)
        out = Image.open(self.p('img', 'out', 'a.png'))
        self.assertEqual(out.mode, 'RGBA')
        self.assertEqual(out.getpixel((380, 180))[3], 0)        # untouched corner stays transparent
        self.assertEqual(out.getpixel((60, 40))[3], 255)        # painted region opaque


class ContactSheetTests(Tmp):
    def test_one_sheet_per_36_images(self):
        from PIL import Image
        from contact import sheets
        items = []
        for i in range(40):
            Image.new('RGB', (300 + i, 200), 'white').save(self.p(f'i{i}.png'))
            items.append((f'i{i}', self.p(f'i{i}.png')))
        pages = sheets(items, self.p('skipped'))
        self.assertEqual(len(pages), 2)
        self.assertEqual(Image.open(pages[0]).size[0], 1536)


class RunlogTests(Tmp):
    def test_report_counts_time_tokens_and_tm(self):
        os.makedirs(self.p('w'))
        json.dump(['入荷検品を実施する', '新規'], open(self.p('w', 'src.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        json.dump(['新規'], open(self.p('w', 'chunk_1.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        json.dump({'入荷検品を実施する': 'x'}, open(self.p('w', 'vi_chunk_0_tm.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        r = run(f'{SK}/runlog.py', 'agent', self.p('w'), '--name', 'chunk_1', '--tokens', '1000', '--ms', '5000')
        self.assertEqual(r.returncode, 0, r.stderr)
        out = run(f'{SK}/runlog.py', 'report', self.p('w'), '--usd-per-mtok', '10').stdout
        self.assertIn('1,000 token', out)
        self.assertIn('0.01 USD', out)
        self.assertIn('bớt 82 %', out)            # 2 of 11 chars sent

    def test_report_counts_pdf_pages_chunks(self):
        os.makedirs(self.p('w'))
        json.dump(['出荷', '在庫'], open(self.p('w', 'src.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        json.dump({'d1 page 1': ['出荷', '在庫', '出荷']}, open(self.p('w', 'pages_1.json'), 'w', encoding='utf-8'),
                  ensure_ascii=False)
        out = run(f'{SK}/runlog.py', 'report', self.p('w')).stdout
        self.assertIn('gửi model 2 chuỗi / 4 ký tự (bớt 0 %)', out)

    def test_compare_groups_only_the_same_work(self):
        """Runs with the same step + input + slides form one table; a one-off run is not compared."""
        from runlog import _append, compare
        w = self.p('w')
        for sec, inp in ((99.8, 'aaa'), (64.7, 'aaa'), (20.0, 'bbb')):
            _append(w, {'kind': 'script', 'step': 'fit_render', 'sec': sec, 'start': 1, 'exit': 0, 'code': 'x',
                        'input': inp, 'slides': '1,2', 'result': 'ok'})
        out = compare(w)
        self.assertIn('input aaa', out); self.assertIn('99.8s', out); self.assertIn('64.7s', out)
        self.assertNotIn('bbb', out)

    def test_session_usage_counts_each_main_reply_once(self):
        """A reply logged once per content block counts once; subagent (sidechain) replies and replies outside the time
        window do not count."""
        from runlog import session_usage
        u = {'input_tokens': 2, 'cache_creation_input_tokens': 100, 'cache_read_input_tokens': 1000, 'output_tokens': 50}
        rec = lambda mid, ts, side=False: json.dumps({'type': 'assistant', 'timestamp': ts, 'isSidechain': side,
                                                      'message': {'id': mid, 'usage': u}})
        p = self.p('t.jsonl')
        with open(p, 'w', encoding='utf-8') as f:
            f.write('\n'.join([rec('m1', '2026-01-01T00:00:10Z'), rec('m1', '2026-01-01T00:00:11Z'),
                               rec('m2', '2026-01-01T00:00:20Z', side=True), rec('m3', '2026-01-01T05:00:00Z')]))
        t0 = 1767225600                               # 2026-01-01T00:00:00Z
        got = session_usage(p, t0, t0 + 60)
        self.assertEqual((got['turns'], got['output'], got['cache_read']), (1, 50, 1000))


    def test_transcript_is_the_session_that_spawned_the_agents(self):
        """A subagent that drove the run is found in <session>/subagents/, not its parent (which only read its report)
        nor a translator (which only ran commands on the work dir); its own replies are all sidechain and count."""
        import runlog, time
        cfg = self.p('cfg'); w = self.p('data', 'projects', 'P', 'runs', 'r1'); os.makedirs(w)
        sess = os.path.join(cfg, 'projects', 'proj', 's1'); os.makedirs(os.path.join(sess, 'subagents'))
        u = {'input_tokens': 1, 'cache_creation_input_tokens': 10, 'cache_read_input_tokens': 100, 'output_tokens': 5}
        now = time.strftime('%Y-%m-%dT%H:%M:%SZ', time.gmtime())
        def reply(mid, block, side):
            return json.dumps({'type': 'assistant', 'timestamp': now, 'isSidechain': side,
                               'message': {'id': mid, 'usage': u, 'content': [block]}}, ensure_ascii=False)
        write = lambda path, lines: open(path, 'w', encoding='utf-8').write('\n'.join(lines))
        write(os.path.join(cfg, 'projects', 'proj', 's1.jsonl'),
              [reply('p1', {'type': 'text', 'text': f'report: output in {w}'}, False),
               reply('p2', {'type': 'tool_use', 'name': 'Agent', 'input': {'prompt': 'translate the deck'}}, False)])
        driver = os.path.join(sess, 'subagents', 'agent-d.jsonl')
        write(driver, [reply('d1', {'type': 'tool_use', 'name': 'Bash', 'input': {'command': f'ls {w}'}}, True),
                       reply('d2', {'type': 'tool_use', 'name': 'Agent',
                                    'input': {'prompt': f'Read and follow {w}/agents/text_1.md'}}, True)])
        write(os.path.join(sess, 'subagents', 'agent-t.jsonl'),
              [reply('t1', {'type': 'tool_use', 'name': 'Bash', 'input': {'command': f'cat {w}/chunk_1.json'}}, True)])
        old = os.environ.get('CLAUDE_CONFIG_DIR'); os.environ['CLAUDE_CONFIG_DIR'] = cfg
        try:
            self.assertEqual(runlog.transcript_for(w, time.time() - 60), driver)
        finally:
            os.environ.pop('CLAUDE_CONFIG_DIR') if old is None else os.environ.__setitem__('CLAUDE_CONFIG_DIR', old)
        self.assertEqual(runlog.session_usage(driver, time.time() - 60, time.time() + 60)['turns'], 2)


class OverlayTests(Tmp):
    def test_check_sheet_is_smaller_than_output(self):
        from PIL import Image
        os.makedirs(self.p('img'))
        Image.new('RGB', (800, 600), 'white').save(self.p('img', 'a.png'))
        json.dump([{'box': [10, 10, 120, 40], 'text': 'Xin chào'}], open(self.p('img', 'vi_a.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        r = run(f'{SK}/overlay.py', self.p('img'), '--lang', 'vi', 'a')
        if 'no font found' in r.stdout + r.stderr:
            self.skipTest('no Noto/DejaVu font on this machine')
        self.assertEqual(r.returncode, 0, r.stderr)
        out = Image.open(self.p('img', 'out', 'a.png')).size
        chk = Image.open(self.p('img', 'out', 'check_a.png')).size
        self.assertLess(chk[0] * chk[1], out[0] * out[1] * 0.2)


class TranslateTests(Tmp):
    def test_unwritable_work_dir_stops_with_the_sandbox_fix(self):
        import common
        self.assertEqual(common.ensure_writable(self.p('w')), self.p('w'))
        ro = self.p('ro'); os.makedirs(ro); os.chmod(ro, 0o500)
        self.addCleanup(os.chmod, ro, 0o700)
        if os.access(ro, os.W_OK):
            self.skipTest('running as a user who can write read-only folders')
        with self.assertRaises(SystemExit) as e:
            common.ensure_writable(os.path.join(ro, 'w'))
        msg = str(e.exception)
        self.assertIn('"allowWrite"', msg)
        self.assertIn('VTRANS_DATA', msg)

    def test_agent_type_exists_with_only_the_tools_agents_use(self):
        import translate
        plugin_dir = os.path.join(SK, '..', '..', '..')
        plugin = json.load(open(os.path.join(plugin_dir, '.claude-plugin', 'plugin.json')))['name']
        name = translate.AGENT.split(':', 1)[1]
        self.assertEqual(translate.AGENT, f'{plugin}:{name}')
        head = open(os.path.join(plugin_dir, 'agents', f'{name}.md'), encoding='utf-8').read().split('---')[1]
        self.assertIn(f'name: {name}\n', head)
        self.assertIn('tools: Read, Write, Bash\n', head)

    @unittest.skipIf(os.name == 'nt', 'LibreOffice on Windows does not use /tmp for its pipe')
    def test_confirm_stops_at_once_when_libreoffice_cannot_start(self):
        import render, translate, types
        from unittest import mock
        with mock.patch.object(render.os, 'access', return_value=True):
            self.assertIsNone(render.LibreOffice.blocked())
        with mock.patch.object(render.os, 'access', return_value=False):
            self.assertIn('/tmp', render.LibreOffice.blocked())
        w = self.p('w'); os.makedirs(w)
        json.dump({'out': self.p('o.pptx'), 'src': self.p('s.pptx')}, open(os.path.join(w, 'output.json'), 'w'))
        with mock.patch.object(render, 'find', return_value=render.LibreOffice()), \
                mock.patch.object(render.os, 'access', return_value=False), \
                mock.patch.object(translate, 'run') as ran, self.assertRaises(SystemExit) as e:
            translate.confirm(types.SimpleNamespace(work=w, src=self.p('s.pptx'), target='vi', project='p'))
        self.assertIn('outside the sandbox', str(e.exception))
        ran.assert_not_called()

    def test_shared_terms_are_those_of_several_chunks_not_in_the_glossary(self):
        from shared_terms import shared_terms
        w = self.p('w'); os.makedirs(w)
        chunks = [['デリバリーマネージャーが確認', 'テックリード', '品質保証の体制', 'コード生成'],
                  ['デリバリーマネージャー・テックリード', '品質保証', 'AIでコード生成する'],
                  ['品質保証を強化', 'ガイドライン'], ['ガイドライン']]
        for i, c in enumerate(chunks, 1):
            json.dump(c, open(os.path.join(w, f'chunk_{i}.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        open(os.path.join(w, 'glossary.md'), 'w', encoding='utf-8').write('| ガイドライン | Hướng dẫn |\n')
        got = dict(shared_terms(w))
        self.assertEqual(got.get('デリバリーマネージャー'), 2)       # ・ splits the two roles
        self.assertEqual(got.get('テックリード'), 2)
        self.assertEqual(got.get('品質保証'), 3)                     # kanji: 3+ chunks
        self.assertEqual(got.get('コード生成'), 2)                   # katakana + kanji: 2+ chunks
        self.assertNotIn('ガイドライン', got)                         # already in the glossary
        self.assertNotIn('デリバリーマネージャー・テックリード', got)

    def test_view_cuts_slides_from_the_kept_render(self):
        """A slide the render pass changed comes from its own last render, any other from the deck render."""
        import render, translate, types
        from PIL import Image
        if not render.poppler_tool('pdftoppm'):
            try:
                import pymupdf  # noqa: F401
            except ImportError:
                self.skipTest('needs pdftoppm or PyMuPDF')
        d = self.p('w', 'render'); os.makedirs(d)
        pages = [Image.new('RGB', (400, 300), c) for c in ('white', (0, 0, 200))]
        pages[0].save(os.path.join(d, 'deck.pdf'), save_all=True, append_images=pages[1:])
        Image.new('RGB', (400, 300), (0, 160, 0)).save(os.path.join(d, 'slide_1.pdf'))
        a = types.SimpleNamespace(work=self.p('w'), src='x.pptx', target='vi', project='p', slides='1,2')
        translate.view(a)
        sheet = Image.open(os.path.join(d, 'sheet.png')).convert('RGB')
        w, h = sheet.size
        near = lambda got, want: max(abs(x - y) for x, y in zip(got, want)) <= 8   # PDF -> PNG colour rounding
        self.assertTrue(near(sheet.getpixel((w // 4, h // 2)), (0, 160, 0)))        # slide 1: its own render
        self.assertTrue(near(sheet.getpixel((3 * w // 4, h // 2)), (0, 0, 200)))    # slide 2: page 2 of the deck render

    def _deck_with_overlay(self):
        """Work dir as the agents leave it: one translated string, one picture with its overlay rendered."""
        from pptx import Presentation
        from pptx.util import Inches
        from PIL import Image
        Image.new('RGB', (400, 300), 'white').save(self.p('pic.png'))
        prs = Presentation()
        s = prs.slides.add_slide(prs.slide_layouts[6])
        s.shapes.add_textbox(Inches(1), Inches(4), Inches(4), Inches(1)).text_frame.text = '入荷検品'
        s.shapes.add_picture(self.p('pic.png'), Inches(1), Inches(1), width=Inches(3))
        prs.save(self.p('deck.pptx'))
        w = self.p('w'); img = os.path.join(w, 'img')
        os.makedirs(w)
        json.dump(['入荷検品'], open(os.path.join(w, 'chunk_1.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        json.dump({'入荷検品': 'Kiểm hàng nhập'}, open(os.path.join(w, 'vi_chunk_1.json'), 'w', encoding='utf-8'),
                  ensure_ascii=False)
        self.assertEqual(run(f'{SK}/extract_images.py', self.p('deck.pptx'), '--out', img).returncode, 0)
        json.dump(['s001_1'], open(os.path.join(img, 'todo.json'), 'w'))
        open(os.path.join(img, 'vi_s001_1.json'), 'w').write('[]')
        os.makedirs(os.path.join(img, 'out'))
        Image.new('RGB', (400, 300), (0, 0, 200)).save(os.path.join(img, 'out', 's001_1.png'))
        old = os.path.getmtime(os.path.join(SK, 'overlay.py')) - 10      # overlay newer than regions and script
        os.utime(os.path.join(img, 'vi_s001_1.json'), (old, old))
        return w

    def _blips(self, path):
        import hashlib
        from pptx import Presentation
        sl = Presentation(path).slides[0]
        return [hashlib.sha1(sl.part.rels[b].target_part.blob).hexdigest()
                for b in sl._element.xpath('.//a:blip/@r:embed')]

    def test_text_first_then_images_gives_the_same_deck(self):
        import render, translate, types
        from unittest import mock
        w = self._deck_with_overlay()
        a = lambda **k: types.SimpleNamespace(work=w, src=self.p('deck.pptx'), target='vi', project='p',
                                              annotate_vi=False, **k)
        with mock.patch.object(render, 'find', return_value=None):
            translate.finish(a(out=self.p('A.pptx'), text_first=False))
            translate.finish(a(out=self.p('B.pptx'), text_first=True))
            self.assertEqual(translate.output_state(w)['images'], 'pending')
            self.assertNotEqual(self._blips(self.p('A.pptx')), self._blips(self.p('B.pptx')))
            translate.images(a())
        self.assertEqual(translate.output_state(w)['images'], 'in')
        self.assertEqual(self._blips(self.p('A.pptx')), self._blips(self.p('B.pptx')))

    def test_running_confirm_swaps_the_pictures_images_marked_ready(self):
        import render, translate, types
        from unittest import mock
        w = self._deck_with_overlay()
        a = types.SimpleNamespace(work=w, src=self.p('deck.pptx'), target='vi', project='p', annotate_vi=False,
                                  out=self.p('B.pptx'), text_first=True)
        with mock.patch.object(render, 'find', return_value=None):
            translate.finish(a)
        before = self._blips(self.p('B.pptx'))

        def fit_render(script, *args, **k):                  # `images` runs while the render is on
            translate.images(a)
            shutil.copy(self.p('B.pptx'), args[args.index('--out') + 1])
            return '1 slide(s) with new issues'
        with mock.patch.object(render, 'find', return_value=None), mock.patch.object(translate, 'run', fit_render):
            translate.confirm(a)
        o = translate.output_state(w)
        self.assertEqual((o['images'], o['confirming']), ('in', False))
        self.assertNotEqual(self._blips(self.p('B.pptx')), before)

    def test_text_first_refuses_vector_pictures_to_overlay(self):
        import translate, types
        w = self._deck_with_overlay()
        meta_p = os.path.join(w, 'img', 'meta.json')
        meta = json.load(open(meta_p)); meta[0]['vector'] = True; json.dump(meta, open(meta_p, 'w'))
        with self.assertRaises(SystemExit) as e:
            translate.finish(types.SimpleNamespace(work=w, src=self.p('deck.pptx'), target='vi', project='p',
                                                   annotate_vi=False, out=self.p('B.pptx'), text_first=True))
        self.assertIn('vector', str(e.exception))
        self.assertFalse(os.path.exists(self.p('B.pptx')))

    def test_groups_and_no_overwrite(self):
        import translate, types
        self.assertEqual(sorted(map(len, translate.groups(list('abcdefghi'), 4))), [3, 3, 3])
        heavy = translate.groups(list('abcd'), 2, {'a': 24, 'b': 6, 'c': 1, 'd': 1})
        self.assertIn(['a'], heavy)                                         # the 24-box picture gets an agent alone
        src = self.p('deck.pptx'); open(src, 'w').close()
        a = types.SimpleNamespace(out=None, src=src, target='vi')
        first = translate.out_path(a)
        self.assertEqual(first, self.p('VN', 'deck_VN.pptx'))
        open(first, 'w').close()
        self.assertEqual(translate.out_path(a), self.p('VN', 'deck_VN_2.pptx'))

    def test_agent_prompts(self):
        import translate
        open(self.p('chunk_1.json'), 'w').write('[]'); open(self.p('chunk_2.json'), 'w').write('[]')
        os.makedirs(self.p('img')); json.dump(['s1', 's2', 's3', 's4', 's5'], open(self.p('img', 'todo.json'), 'w'))
        files = [os.path.basename(f) for f in translate.write_agents(self.d, 'vi', 4)]
        self.assertEqual(files, ['text_1.md', 'text_2.md', 'image_1.md', 'image_2.md'])
        body = open(self.p('agents', 'image_1.md'), encoding='utf-8').read()
        self.assertIn('brief-image.md', body); self.assertIn('s1 s3 s5', body)


def png_bytes(size=(200, 120), color='white', fmt='PNG'):
    from PIL import Image
    buf = io.BytesIO()
    Image.new('RGB', size, color).save(buf, fmt)
    return buf.getvalue()


def make_docx(path, media=None):
    """A .docx with: a body paragraph in two runs, a table cell, a text box (its own paragraph), deleted text, a header."""
    W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    body = (f'<w:document {W}><w:body>'
            '<w:p><w:r><w:rPr><w:b/></w:rPr><w:t>入荷</w:t></w:r><w:r><w:t>検品</w:t></w:r>'
            '<w:del><w:r><w:delText>削除</w:delText></w:r></w:del>'
            '<w:r><w:drawing><w:txbxContent><w:p><w:r><w:t>出荷</w:t></w:r></w:p></w:txbxContent></w:drawing></w:r></w:p>'
            '<w:tbl><w:tr><w:tc><w:p><w:r><w:t>在庫</w:t></w:r><w:r><w:tab/><w:t>一覧</w:t></w:r></w:p></w:tc></w:tr></w:tbl>'
            '<w:p><w:r><w:t>API</w:t></w:r></w:p>'
            '</w:body></w:document>')
    with zipfile.ZipFile(path, 'w') as z:
        z.writestr('[Content_Types].xml', '<Types/>')
        z.writestr('word/document.xml', body)
        z.writestr('word/header1.xml', f'<w:hdr {W}><w:p><w:r><w:t>社外秘</w:t></w:r></w:p></w:hdr>')
        for name, data in (media or {}).items():
            z.writestr(name, data)


class DraftTests(Tmp):
    def test_lines_of_a_block_merge_and_colours_are_sampled(self):
        """Two lines of one red label merge; a far-away label stays apart; bg / fg come from the pixels."""
        from PIL import Image, ImageDraw
        import draft
        os.makedirs(self.p('img'))
        im = Image.new('RGB', (600, 300), (250, 250, 250))
        d = ImageDraw.Draw(im)
        d.rectangle([40, 40, 260, 120], fill=(176, 0, 0))
        d.rectangle([60, 55, 240, 75], fill=(255, 255, 255)); d.rectangle([60, 82, 200, 102], fill=(255, 255, 255))
        d.rectangle([400, 200, 520, 220], fill=(0, 112, 192))
        im.save(self.p('img', 'a.png'))
        ocr = [{'box': [60, 55, 240, 75], 'text': '売上高', 'src': True}, {'box': [60, 82, 200, 102], 'text': '急成長', 'src': True},
               {'box': [400, 200, 520, 220], 'text': '従業員数', 'src': True}, {'box': [10, 280, 50, 295], 'text': '2024', 'src': False}]
        json.dump(ocr, open(self.p('img', 'ocr_a.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        self.assertEqual(draft.draft(self.p('img'), 'a'), (3, 2))
        regions = json.load(open(self.p('img', 'draft_a.json'), encoding='utf-8'))
        self.assertEqual(regions[0]['box'], [60, 55, 240, 102])
        self.assertEqual(regions[0]['ocr'], '売上高\n急成長')
        self.assertEqual((regions[0]['bg'], regions[0]['fg']), ('#b00000', '#f8f8f8'))
        self.assertEqual(regions[1]['fg'], '#0070c0')
        self.assertTrue(all(r['text'] == '' for r in regions))


class FormatTests(Tmp):
    def test_unsupported_and_old_formats_stop_with_what_to_do(self):
        for name, says in (('a.rtf', 'not supported'), ('a.doc', 'old .doc format'), ('a.ppt', 'old .ppt format')):
            open(self.p(name), 'w').close()
            r = run(f'{SK}/extract.py', self.p(name), '--out', self.p('w'), '--target', 'vi')
            self.assertNotEqual(r.returncode, 0)
            self.assertIn(says, r.stderr)
        self.assertFalse(os.path.exists(self.p('w')))                       # nothing written before the check

    def test_docx_paragraphs_round_trip(self):
        import docx_text
        make_docx(self.p('a.docx'))
        got = [s for s in docx_text.strings(self.p('a.docx')) if s]
        self.assertEqual(sorted(got), sorted(['入荷検品', '出荷', '在庫\t一覧', 'API', '社外秘']))
        maps = {'入荷検品': 'Kiểm hàng nhập', '出荷': 'Xuất hàng', '在庫\t一覧': 'Tồn kho\tDanh sách', '社外秘': 'Mật'}
        json.dump(maps, open(self.p('vi_chunk_1.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        r = run(f'{SK}/apply_doc.py', self.p('a.docx'), '--maps', self.p('vi_chunk_*.json'), '--out', self.p('o.docx'),
                '--target', 'vi')
        self.assertEqual(r.returncode, 0, r.stderr)
        self.assertIn('leftover source-language strings: 0', r.stdout)
        out = sorted(s for s in docx_text.strings(self.p('o.docx')) if s)
        self.assertEqual(out, sorted(['Kiểm hàng nhập', 'Xuất hàng', 'Tồn kho\tDanh sách', 'API', 'Mật']))
        xml = zipfile.ZipFile(self.p('o.docx')).read('word/document.xml').decode('utf-8')
        self.assertIn('<w:b/>', xml)                                        # first run's formatting kept
        self.assertIn('削除', xml)                                          # tracked deletion untouched
        import docx                                                         # a real package still opens after writing
        d = docx.Document(); d.add_paragraph('入荷検品'); d.add_table(1, 1).cell(0, 0).text = '出荷'
        d.save(self.p('real.docx'))
        r = run(f'{SK}/apply_doc.py', self.p('real.docx'), '--maps', self.p('vi_chunk_*.json'), '--out',
                self.p('real_o.docx'), '--target', 'vi')
        self.assertEqual(r.returncode, 0, r.stderr)
        o = docx.Document(self.p('real_o.docx'))
        self.assertEqual((o.paragraphs[0].text, o.tables[0].cell(0, 0).text), ('Kiểm hàng nhập', 'Xuất hàng'))

    def test_text_md_csv_round_trip(self):
        import plain_text
        open(self.p('a.txt'), 'w', encoding='utf-8').write('  入荷予定\n\nAPI\n')
        open(self.p('a.md'), 'w', encoding='utf-8').write(
            '# 入荷\n- [x] 検品する\n\n| 項目 | 説明 |\n|---|---|\n| 在庫 | 一覧 |\n```\nコード\n```\n')
        open(self.p('a.csv'), 'wb').write('品名,数量\r\n部品A,3\r\n'.encode('cp932'))
        self.assertEqual([s for s in plain_text.strings(self.p('a.md')) if s.strip()],
                         ['入荷', '検品する', '項目', '説明', '在庫', '一覧'])
        tmap = {'入荷予定': 'Dự kiến nhập', '入荷': 'Nhập hàng', '検品する': 'Kiểm hàng', '項目': 'Mục',
                '説明': 'Mô tả', '在庫': 'Tồn kho', '一覧': 'Danh sách', '品名': 'Tên hàng', '数量': 'Số lượng',
                '部品A': 'Linh kiện A'}
        json.dump(tmap, open(self.p('vi_chunk_1.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        for n in ('a.txt', 'a.md', 'a.csv'):
            r = run(f'{SK}/apply_doc.py', self.p(n), '--maps', self.p('vi_chunk_*.json'), '--out', self.p('o_' + n),
                    '--target', 'vi')
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn('leftover source-language strings: 0', r.stdout)
        self.assertEqual(open(self.p('o_a.txt'), encoding='utf-8').read(), '  Dự kiến nhập\n\nAPI\n')
        self.assertEqual(open(self.p('o_a.md'), encoding='utf-8').read(),
                         '# Nhập hàng\n- [x] Kiểm hàng\n\n| Mục | Mô tả |\n|---|---|\n| Tồn kho | Danh sách |\n```\nコード\n```\n')
        raw = open(self.p('o_a.csv'), 'rb').read()                          # Vietnamese does not fit Shift_JIS
        self.assertTrue(raw.startswith(b'\xef\xbb\xbf'))
        self.assertEqual(raw[3:].decode('utf-8'), 'Tên hàng,Số lượng\r\nLinh kiện A,3\r\n')

    def test_xlsx_and_docx_pictures_extracted_and_swapped(self):
        """Pictures of an .xlsx / .docx go through the pptx image track and come back in the same format."""
        from PIL import Image
        from openpyxl import Workbook
        from openpyxl.drawing.image import Image as XlImage
        Image.new('RGB', (300, 200), 'white').save(self.p('pic.png'))
        wb = Workbook(); wb.active['A1'] = '入荷'; wb.active.add_image(XlImage(self.p('pic.png')), 'B2')
        wb.save(self.p('a.xlsx'))
        make_docx(self.p('a.docx'), {'word/media/image1.jpeg': png_bytes(fmt='JPEG'),
                                     'word/media/icon.png': png_bytes((20, 20))})
        for src, ext in ((self.p('a.xlsx'), 'xlsx'), (self.p('a.docx'), 'docx')):
            img = self.p('img_' + ext)
            r = run(f'{SK}/extract_images.py', src, '--out', img)
            self.assertEqual(r.returncode, 0, r.stderr)
            meta = json.load(open(os.path.join(img, 'meta.json')))
            self.assertEqual(len(meta), 1, meta)                            # the 20 px icon is skipped
            name, part = meta[0]['name'], meta[0]['part']
            os.makedirs(os.path.join(img, 'out'))
            Image.new('RGB', (600, 400), 'red').save(os.path.join(img, 'out', name + '.png'))
            json.dump({}, open(self.p('vi_chunk_1.json'), 'w'))
            tool = 'apply_xlsx.py' if ext == 'xlsx' else 'apply_doc.py'
            out = self.p('o.' + ext)
            r = run(f'{SK}/{tool}', src, '--maps', self.p('vi_chunk_*.json'), '--out', out, '--target', 'vi',
                    '--images', img)
            self.assertEqual(r.returncode, 0, r.stderr)
            self.assertIn('pictures swapped: 1', r.stdout)
            new = Image.open(io.BytesIO(zipfile.ZipFile(out).read(part)))
            self.assertEqual(new.format, Image.open(io.BytesIO(zipfile.ZipFile(src).read(part))).format)
            self.assertEqual(new.convert('RGB').getpixel((5, 5)), (255, 0, 0) if new.format == 'PNG' else new.convert('RGB').getpixel((5, 5)))

    def test_old_format_without_converter_says_what_to_do(self):
        open(self.p('a.doc'), 'wb').write(b'\xd0\xcf\x11\xe0')
        env = dict(os.environ, VTRANS_CONVERTER='none')
        r = subprocess.run([sys.executable, f'{SK}/convert.py', self.p('a.doc'), '--out', self.p('w')],
                           capture_output=True, text=True, encoding='utf-8', env=env)
        self.assertNotEqual(r.returncode, 0)
        self.assertIn('save it as .docx', r.stderr)

    @unittest.skipUnless(shutil.which('soffice'), 'needs LibreOffice')
    def test_old_doc_translated_through_conversion(self):
        """.doc -> .docx by the converter found (LibreOffice here), then the normal flow; output next to the .doc."""
        import docx
        d = docx.Document(); d.add_paragraph('入荷予定'); d.save(self.p('src.docx'))
        lo = subprocess.run(['soffice', f'-env:UserInstallation=file://{self.p("lo")}', '--headless', '--convert-to',
                             'doc', '--outdir', self.p('in'), self.p('src.docx')], capture_output=True)
        if lo.returncode or not os.path.exists(self.p('in', 'src.doc')):
            self.skipTest('LibreOffice cannot run here (sandbox)')
        env = dict(os.environ, VTRANS_CONVERTER='libreoffice', VTRANS_DATA=self.p('data'))
        go = lambda *x: subprocess.run([sys.executable, f'{SK}/translate.py', *x, self.p('in', 'src.doc'), '--target',
                                        'vi', '--work', self.p('w')], capture_output=True, text=True,
                                       encoding='utf-8', env=env)
        r = go('prepare')
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertIn('converted to src.docx by libreoffice', r.stdout)
        chunk = json.load(open(self.p('w', 'chunk_1.json'), encoding='utf-8'))
        json.dump({c: 'Dự kiến nhập' for c in chunk}, open(self.p('w', 'vi_chunk_1.json'), 'w', encoding='utf-8'),
                  ensure_ascii=False)
        r = go('finish')
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        out = docx.Document(self.p('in', 'VN', 'src_VN.docx'))
        self.assertIn('Dự kiến nhập', [p.text for p in out.paragraphs])

    def test_translate_prepare_finish_on_markdown(self):
        open(self.p('note.md'), 'w', encoding='utf-8').write('# 入荷\n本文です。\n')
        go = lambda *x: run(f'{SK}/translate.py', *x, self.p('note.md'), '--target', 'vi', '--work', self.p('w'))
        r = go('prepare')
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertTrue(os.path.exists(self.p('w', 'agents', 'text_1.md')))
        self.assertFalse(os.path.exists(self.p('w', 'img')))               # no image track for text files
        json.dump({'入荷': 'Nhập hàng', '本文です。': 'Đây là nội dung.'},
                  open(self.p('w', 'vi_chunk_1.json'), 'w', encoding='utf-8'), ensure_ascii=False)
        r = go('finish')
        self.assertEqual(r.returncode, 0, r.stdout + r.stderr)
        self.assertEqual(open(self.p('VN', 'note_VN.md'), encoding='utf-8').read(), '# Nhập hàng\nĐây là nội dung.\n')


if __name__ == '__main__':
    unittest.main()
