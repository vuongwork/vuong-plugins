"""The source file is committed as a zip without compression (store.py), so a new version costs git its delta only.

Run:  .venv/bin/python -m unittest tests.test_store -v     (from the tool folder)
"""
from __future__ import annotations

import hashlib
import io
import shutil
import subprocess
import tempfile
import unittest
import zipfile
from pathlib import Path
from unittest import mock

from docsync import store
from docsync.mirror import commit_version, git, init
from docsync.overview import report_for
from tests.test_docsync import ROWS, make_xlsx
from tests.sample import mirror_folder


def pack_size(repo: Path) -> int:
    """Bytes git keeps once packed (what a clone downloads)."""
    git(repo, "gc", "-q", "--aggressive", "--prune=now")
    return sum(f.stat().st_size for f in (repo / ".git" / "objects" / "pack").glob("*.pack"))


class TestStored(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())
        self.xlsx = make_xlsx(self.t / "X.xlsx")

    def tearDown(self):
        shutil.rmtree(self.t)

    def test_same_parts_no_compression(self):
        data = self.xlsx.read_bytes()
        kept = store.for_mirror(data, ".xlsx")
        z, k = zipfile.ZipFile(io.BytesIO(data)), zipfile.ZipFile(io.BytesIO(kept))
        self.assertTrue(any(i.compress_type != zipfile.ZIP_STORED for i in z.infolist()))
        self.assertTrue(all(i.compress_type == zipfile.ZIP_STORED for i in k.infolist()))
        self.assertEqual([i.filename for i in z.infolist()], [i.filename for i in k.infolist()])
        for i in z.infolist():
            self.assertEqual(z.read(i), k.read(i.filename), i.filename)
        self.assertTrue(store.same_parts(data, kept))

    def test_same_input_same_bytes(self):
        data = self.xlsx.read_bytes()
        self.assertEqual(store.stored(data), store.stored(data))
        kept = store.stored(data)
        self.assertIs(store.stored(kept), kept)          # already uncompressed: kept as it is

    def test_not_a_zip_is_kept_as_it_is(self):
        for data, kind in ((b"%PDF-1.4 not a zip", ".pdf"), (b"\xd0\xcf\x11\xe0 encrypted", ".xlsx")):
            self.assertIs(store.for_mirror(data, kind), data)

    def test_different_parts_detected(self):
        other = make_xlsx(self.t / "Y.xlsx", extra="changed").read_bytes()
        self.assertFalse(store.same_parts(self.xlsx.read_bytes(), store.stored(other)))


class TestMirrorKeepsUncompressed(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())
        self.repo, self.src = self.t / "mirror", self.t / "src"
        init(self.repo)
        self.x = make_xlsx(self.src / "DD" / "X.xlsx")
        mirror_folder(self.repo, self.src)

    def tearDown(self):
        shutil.rmtree(self.t)

    def test_committed_source_and_original_line(self):
        data = self.x.read_bytes()
        kept = (self.repo / "DD" / "X" / "source.xlsx").read_bytes()
        self.assertEqual(kept, store.stored(data))
        self.assertTrue(store.same_parts(data, kept))
        md = (self.repo / "DD" / "X" / "CHANGES.md").read_text(encoding="utf-8")
        self.assertIn(f"- **Original file:** {len(data):,} bytes, sha256 {hashlib.sha256(data).hexdigest()}", md)

    def test_unchanged_file_is_not_a_new_version(self):
        self.assertEqual(mirror_folder(self.repo, self.src)[0], 0)

    def test_mirror_made_before_is_not_versioned_again(self):
        """A mirror whose source.xlsx is the file's own bytes (older docsync): the same file is no new version."""
        (self.repo / "DD" / "X" / "source.xlsx").write_bytes(self.x.read_bytes())
        git(self.repo, "commit", "-qam", "older docsync: the original bytes")
        self.assertEqual(mirror_folder(self.repo, self.src)[0], 0)

    def test_next_version_diff_and_report(self):
        make_xlsx(self.x, extra="changed")
        n, _ = mirror_folder(self.repo, self.src)
        self.assertEqual(n, 1)
        md = (self.repo / "DD" / "X" / "CHANGES.md").read_text(encoding="utf-8")
        self.assertIn("changed", md)
        head = git(self.repo, "rev-parse", "HEAD").strip()
        self.assertIn("changed", report_for(self.repo, head, "DD/X").decode("utf-8"))

    @mock.patch("docsync.drawing_html.chart_svg", return_value=None)     # a chart the report does not draw
    def test_render_pdf_used_not_committed(self, _):
        pdf = Path(__file__).parent / "fixtures" / "chart.pdf"
        xlsx = Path(__file__).parent / "fixtures" / "chart.xlsx"
        meta = {"author": "a", "modified": "2026-12-07T00:00:00Z", "version_id": "1.0"}
        commit_version(self.repo, "DD/Chart", xlsx, meta, render_pdf=pdf.read_bytes())
        files = git(self.repo, "ls-files", "DD/Chart").split("\n")
        self.assertNotIn("DD/Chart/render.pdf", files)
        self.assertIn("DD/Chart/assets/pdf-Data-D2-I17.png", files)
        self.assertFalse((self.repo / ".git" / "docsync_render.pdf").exists())
        head = git(self.repo, "rev-parse", "HEAD").strip()
        html = report_for(self.repo, head, "DD/Chart").decode("utf-8")
        self.assertIn('class="dpdf"', html)                 # the chart, from the picture kept at sync time


def recompress(path: Path, level: int) -> None:
    """Pack the file again at another compression level: like Excel, whose every save gives compressed bytes that
    have little in common with the last save's (openpyxl alone would give the same bytes for the unchanged parts)."""
    z = zipfile.ZipFile(io.BytesIO(path.read_bytes()))
    out = io.BytesIO()
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED, compresslevel=level) as w:
        for i in z.infolist():
            w.writestr(i, z.read(i), zipfile.ZIP_DEFLATED, level)
    path.write_bytes(out.getvalue())


class TestGrowth(unittest.TestCase):
    def test_ten_edits_cost_a_fraction_of_ten_copies(self):
        """Ten versions, one cell changed each time and the file packed anew: the mirror grows by far less than
        one copy per version (kept compressed, each version would cost about a whole copy)."""
        with tempfile.TemporaryDirectory() as t:
            t = Path(t)
            rows = [(f"ID-{i:04}", f"Item {i}", f"Description of item {i} " * 4, "TextBox") for i in range(1, 3001)]
            repo, src = t / "mirror", t / "src"
            init(repo)
            x = make_xlsx(src / "DD" / "Big.xlsx", rows=rows)
            mirror_folder(repo, src)
            first, one_copy = pack_size(repo), len(x.read_bytes())
            for i in range(10):
                make_xlsx(x, rows=rows, extra=f"edit {i}")
                recompress(x, 1 + i % 9)
                mirror_folder(repo, src)
            self.assertEqual(len(subprocess.run(["git", "-C", str(repo), "log", "--format=%h", "--",
                                                 "DD/Big/source.xlsx"], capture_output=True, text=True)
                                 .stdout.split()), 11)
            grown = pack_size(repo) - first
            self.assertLess(grown, one_copy // 2, f"10 edits grew the mirror by {grown} bytes; one file is {one_copy}")


if __name__ == "__main__":
    unittest.main()
