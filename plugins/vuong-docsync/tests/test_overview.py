"""The overview of a sync run: many documents in many folders, grouped by run, counted per sheet."""
from __future__ import annotations

import json
import shutil
import tempfile
import threading
import time
import unittest
import urllib.request
from contextlib import redirect_stdout
from io import StringIO
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import quote

from docsync.mirror import init
from docsync.overview import (build, collect, group, history, make_server, panel_history, panel_tree,
                               report_for, sheet_stats)
from tests.scenarios import base, renumber
from tests.sample import mirror_folder, save

DOCS = ["BD/Screens/(SCR001) Login", "DD/Invoice/(PAB001) Approval", "DD/Invoice/(PAB002) List",
        "DD/Payment/Batch/(PAD010) Batch"]


class TestSheetStats(unittest.TestCase):
    def test_counts_rows_and_flags(self):
        diff = "\n".join([
            "@@ Screen · rows 2–19 (reordered) @@", "! table sorted by C (14 rows moved)",
            "@@ Screen · row 4 (content removed) @@", "- A: 3",
            "@@ Screen · rows 10–12 (new content) @@", "+ A: 9",
            "@@ Screen · row 7 @@", "- D: a", "+ D: b",
            "@@ Screen · renumbered @@", "! A renumbered on A4:A9",
            "@@ Message @@", "+ sheet added (5 rows)",
            "@@ Old @@", "- sheet removed (3 rows)"])
        self.assertEqual(sheet_stats(diff), {
            "Screen": {"sorted": 1, "removed": 1, "added": 3, "edited": 1, "renumbered": 1},
            "Message": {"sheet_added": 1}, "Old": {"sheet_removed": 1}})


class TestPanelCss(unittest.TestCase):
    def test_panel_and_report_css_do_not_restyle_each_other(self):
        """The panel is injected into report pages, so the two style sheets share one page: a top-level class
        rule of one must not hit a class of the other (a bare `.sh` once stripped the padding off the sheet
        tabs; the Word report's `.chg` stretched the panel's 'Đổi' badge). `.layout` is shared on purpose."""
        import re
        from docsync import overview, report, textreport

        def classes(css):
            return set(re.findall(r"\.([a-zA-Z][\w-]*)", css))

        def bare(css):
            return {m.group(1) for rule in re.findall(r"([^{}]+)\{", css)
                    for sel in rule.split(",") if (m := re.match(r"\s*\.([a-zA-Z][\w-]*)", sel))}

        panel, rep = overview.TREE_CSS + overview.PANEL_CSS, report.CSS + textreport.TEXT_CSS
        self.assertEqual(bare(panel) & classes(rep), {"layout"})
        self.assertEqual(bare(textreport.TEXT_CSS) & classes(panel), set())
        # the panel hosts the report's list; the version picker is the report's version badge, made a button
        self.assertEqual(bare(report.CSS) & classes(panel), {"layout", "list", "ver"})

    def test_version_popover_list_scrolls(self):
        """Many versions: the popover keeps its height and only the list scrolls (it was cut off at 560px: a flex
        child without min-height:0 does not shrink)."""
        from docsync import overview
        css = overview.TREE_CSS + overview.PANEL_CSS
        self.assertIn("max-height:min(70vh,560px)", css)
        self.assertIn(".hspop .hsp{display:flex;flex-direction:column;min-height:0;flex:1}", css)
        self.assertIn(".hslist{overflow:auto;min-height:0;flex:1", css)


class TestOverview(unittest.TestCase):
    def setUp(self):
        self.t = Path(tempfile.mkdtemp())
        self.repo, self.src = self.t / "mirror", self.t / "src"
        init(self.repo)
        self.rows = {d: base(20, seed=k + 1) for k, d in enumerate(DOCS)}
        for d in DOCS:
            save(self.src, d, self.rows[d], "author0")
        self.sync()                                         # run 1: four new documents
        approval, lst, batch = DOCS[1], DOCS[2], DOCS[3]
        self.rows[approval][3][3] = "changed in run 2"
        save(self.src, approval, self.rows[approval], "alice")
        save(self.src, lst, renumber(sorted([list(r) for r in self.rows[lst]], key=lambda r: r[2])), "bob")
        r = [list(x) for x in self.rows[batch]]
        del r[2]
        save(self.src, batch, renumber(r), "carol")
        self.sync()                                         # run 2: three documents in two folders
        self.rows[approval][5][3] = "changed in run 3"
        save(self.src, approval, self.rows[approval], "dave")
        self.sync()                                         # run 3: one document

    def tearDown(self):
        shutil.rmtree(self.t)

    def sync(self):
        with redirect_stdout(StringIO()):
            mirror_folder(self.repo, self.src)
        time.sleep(1.1)                                     # run stamps have a one-second grain

    def test_latest_run_only(self):
        versions, runs = collect(self.repo)
        self.assertEqual(len(runs), 3)
        self.assertEqual([(v.doc, v.author) for v in versions], [(DOCS[1], "dave")])

    def test_one_run_many_folders(self):
        _, runs = collect(self.repo)
        versions, _ = collect(self.repo, runs=10)
        run2 = [v for v in versions if v.run == runs[1]]
        docs = {d.name: d for d in group(run2)}
        self.assertEqual(sorted(docs), sorted(DOCS[1:]))
        self.assertEqual(docs[DOCS[1]].latest.sheets, {"Screen": {"edited": 1}})
        self.assertEqual(docs[DOCS[2]].latest.sheets["Screen"].get("sorted"), 1)
        self.assertEqual(docs[DOCS[3]].latest.sheets["Screen"].get("removed"), 1)

    def test_range_merges_versions_of_one_document(self):
        versions, _ = collect(self.repo, runs=2)
        docs = {d.name: d for d in group(versions)}
        self.assertEqual([v.author for v in docs[DOCS[1]].versions], ["alice", "dave"])   # oldest first
        self.assertEqual(docs[DOCS[1]].state, "changed")
        versions, _ = collect(self.repo, runs=3)
        self.assertEqual({d.state for d in group(versions)}, {"new"})                  # new in that range

    def test_root_opens_a_document_of_the_range(self):
        kind, url = build(self.repo, {"runs": "2"})
        self.assertEqual(kind, "redirect")
        self.assertIn(quote(DOCS[1]), url)                               # first in the tree: DD/Invoice/(PAB001)
        self.assertTrue(url.endswith("/CHANGES.html?runs=2"))
        kind, url = build(self.repo, {"runs": "2", "doc": DOCS[3]})      # a new range keeps the open document
        self.assertIn(quote(DOCS[3]), url)
        kind, page = build(self.repo, {"since": "2999-01-01"})
        self.assertEqual(kind, "page")
        self.assertIn("Không có tài liệu nào", page)
        self.assertIn('id="dsrange"', page)

    def test_tree_lists_every_folder(self):
        versions, _ = collect(self.repo, runs=2)
        tree = panel_tree(group(versions), "", {"runs": "2"}, {"Thư mục gốc": "/src"})
        for part in (">Invoice<", "Payment / Batch", "(PAB002) List", "sắp xếp lại", "1 dòng xóa", "alice", "carol", "/src"):
            self.assertIn(part, tree)

    def test_server_serves_page_report_and_original(self):
        srv = make_server(self.repo)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        base_url = f"http://127.0.0.1:{srv.server_address[1]}"
        try:
            first = urllib.request.urlopen(base_url + "/")                  # no summary page: "/" opens a document
            self.assertIn("/v/", first.geturl())
            page = first.read().decode()
            link = first.geturl().split("/v/", 1)[1].split("?", 1)[0]
            report = urllib.request.urlopen(f"{base_url}/v/{link}").read()
            self.assertIn(b"<html", report[:200].lower())
            self.assertNotIn("Tổng hợp</a>".encode(), report)             # one screen: no page to go back to
            # one screen: the documents of the range ride along for the panel, ‹ › and Ctrl+K
            report = urllib.request.urlopen(f"{base_url}/v/{link}?runs=3").read().decode()
            data = json.loads(report.split('id="dsdocs">', 1)[1].split("</script>", 1)[0])
            self.assertEqual(sorted(d["n"] for d in data["docs"]), sorted(DOCS))
            self.assertGreaterEqual(data["cur"], 0)
            self.assertTrue(all(d["u"].endswith("?runs=3") for d in data["docs"]))
            self.assertIn('id="dsrange"', report)                           # the range picker rides along too
            self.assertIn("ptabs", report)
            self.assertIn('id="dsdocs"', page)
            xlsx = urllib.request.urlopen(f"{base_url}/v/{link[:-len('CHANGES.html')]}source.xlsx").read()
            self.assertEqual(xlsx[:2], b"PK")
            with self.assertRaises(HTTPError):
                urllib.request.urlopen(base_url + "/v/abcdef1/../../etc/passwd")
        finally:
            srv.shutdown()
            srv.server_close()

    def test_sync_and_push_buttons_run_docs_with_the_page_token(self):
        """The Sync / Push buttons: POST /api/<sync|push> runs `docs` from the folder of docsync.json, only with the
        token of a page this server sent; GET /api/job gives its output. Here: push of a mirror without remote."""
        cfg = Path(tempfile.mkdtemp())
        (cfg / "docsync.json").write_text(json.dumps({"mirror": str(self.repo), "folder": "DD", "client_id": "x"}))
        srv = make_server(self.repo, actions=cfg)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        base_url = f"http://127.0.0.1:{srv.server_address[1]}"
        post = lambda kind, token=None: urllib.request.urlopen(urllib.request.Request(
            f"{base_url}/api/{kind}", data=b"", method="POST", headers={"X-Docsync": token} if token else {}))
        try:
            page = urllib.request.urlopen(base_url + "/").read().decode()
            self.assertIn("dsy-btn", page)                                  # the button rides along every page
            token = json.loads(page.split("const DSY_TOKEN=", 1)[1].split(";", 1)[0])
            with self.assertRaises(HTTPError) as e:
                post("push")                                                # no token: another site's page
            self.assertEqual(e.exception.code, 403)
            with self.assertRaises(HTTPError) as e:
                post("status", token)                                       # only sync / push
            self.assertEqual(e.exception.code, 404)
            self.assertEqual(post("push", token).status, 200)
            for _ in range(100):
                st = json.loads(urllib.request.urlopen(base_url + "/api/job").read())
                if not st["running"]:
                    break
                time.sleep(0.1)
            self.assertEqual(st["kind"], "push")
            self.assertNotEqual(st["code"], 0)
            self.assertIn("has no git remote", "\n".join(st["lines"]))
        finally:
            srv.shutdown()
            srv.server_close()
            shutil.rmtree(cfg)

    def test_job_lists_what_a_push_would_send(self):
        """After a reload the page still offers Push: GET /api/job says how many commits are not pushed, and which."""
        from docsync.mirror import git
        from docsync.overview import Job
        t = Path(tempfile.mkdtemp())
        try:
            clone = t / "clone"
            git(t, "clone", "--quiet", str(self.repo), str(clone))         # its origin: an upstream branch
            git(clone, "-c", "user.name=t", "-c", "user.email=t@x", "commit", "--quiet", "--allow-empty",
                "-m", "DD/X v2.0 by t: 1 sheet(s) changed")
            st = Job(t, clone, read_only=False).state()                # the sync machine
            self.assertEqual((st["ahead"], st["pending"]), (1, ["DD/X v2.0 by t: 1 sheet(s) changed"]))
            self.assertEqual(Job(t, self.repo, read_only=False).state()["pending"], [])     # no remote: nothing to push
        finally:
            shutil.rmtree(t)

    def test_saves_sharing_a_number_show_their_time(self):
        """SharePoint keeps 3.0 while the file is edited: each save with new content is a commit, shown with its time."""
        from datetime import datetime, timezone
        from docsync.overview import Version, _local, mark_saves
        at = lambda h, m, d=7: datetime(2026, 12, d, h, m, tzinfo=timezone.utc)          # noqa: E731
        vs = mark_saves([Version("c3", "D", "3.0", "a", at(5, 40), "", ""), Version("c2", "D", "3.0", "a", at(5, 32), "", ""),
                         Version("c1", "D", "2.0", "a", at(4, 23), "", "")])
        self.assertEqual([v.shown for v in vs], [f"3.0 · {_local(at(5, 40))[11:]}", f"3.0 · {_local(at(5, 32))[11:]}", "2.0"])
        other_day = mark_saves([Version("c5", "D", "4.0", "a", at(9, 0, 8), "", ""), Version("c4", "D", "4.0", "a", at(9, 0), "", "")])
        self.assertEqual(other_day[0].shown, f"4.0 · {_local(at(9, 0, 8))[:5]} {_local(at(9, 0, 8))[11:]}")

    def test_no_buttons_without_actions(self):
        srv = make_server(self.repo)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        try:
            page = urllib.request.urlopen(f"http://127.0.0.1:{srv.server_address[1]}/").read().decode()
            self.assertNotIn("dsy-btn", page)
        finally:
            srv.shutdown()
            srv.server_close()

    def test_history_lists_every_version(self):
        """The version picker: every version of the document, newest first, not only the range's."""
        hist = history(self.repo, DOCS[1])
        self.assertEqual([v.author for v in hist], ["dave", "alice", "author0"])
        page = panel_history(hist, hist[1].commit[:7], "", {"runs": "3"})
        self.assertEqual(page.count('class="hsv'), 3)
        self.assertEqual(page.count('class="hsv to"'), 1)                    # Đến: the version on screen
        self.assertEqual(page.count('class="hsv fr"'), 1)                    # Từ: the one before it
        self.assertIn(f'data-c="{hist[2].commit}"', page.split('class="hsv fr"', 1)[1][:60])
        self.assertIn(f"/v/{hist[0].commit}/", page)
        self.assertIn('data-q="runs=3"', page)
        self.assertEqual(page.count(" download "), 3)
        page = panel_history(hist, hist[0].commit, hist[2].commit, {})       # compared with an older one
        self.assertIn(f'data-c="{hist[2].commit}"', page.split('class="hsv fr"', 1)[1][:60])
        self.assertIn(f"<b>v{hist[2].vid}</b><span>→</span><b>v{hist[0].vid}</b>", page)

    def test_report_between_two_versions(self):
        hist = history(self.repo, DOCS[1])
        new, old = hist[0], hist[2]
        def items(page: str) -> list:
            return [x for sheet in json.loads(page.split('id="items">', 1)[1].split("</script>", 1)[0]) for x in sheet]
        both = report_for(self.repo, new.commit, DOCS[1], old.commit).decode("utf-8")
        self.assertIn(f"v{old.vid} → v{new.vid}", both)
        swapped = report_for(self.repo, old.commit, DOCS[1], new.commit).decode("utf-8")
        self.assertIn(f"v{old.vid} → v{new.vid}", swapped)                  # the older one always on the left
        self.assertEqual(items(both), items(swapped))
        one = report_for(self.repo, new.commit, DOCS[1]).decode("utf-8")
        self.assertEqual(len(items(one)), 1)                                # alone: only against the one before
        self.assertEqual(len(items(both)), 2)                               # both edits, run 2 and run 3

    def test_server_page_has_history_tab(self):
        srv = make_server(self.repo)
        threading.Thread(target=srv.serve_forever, daemon=True).start()
        url = f"http://127.0.0.1:{srv.server_address[1]}"
        hist = history(self.repo, DOCS[1])
        doc = quote(DOCS[1])
        try:
            page = urllib.request.urlopen(f"{url}/v/{hist[0].commit}/{doc}/CHANGES.html?runs=3").read().decode()
            self.assertIn('id="dshist"', page)
            page = urllib.request.urlopen(f"{url}/v/{hist[0].commit}/{doc}/CHANGES.html"
                                          f"?base={hist[2].commit}&runs=3").read().decode()
            self.assertIn('class="hsv fr"', page)
            self.assertIn("changed in run 2", page)
            page = urllib.request.urlopen(f"{url}/v/{hist[0].commit}/{doc}/CHANGES.html?base=zzz").read().decode()
            self.assertIn(f'data-c="{hist[1].commit}"',                     # a bad base is ignored: Từ is
                          page.split('class="hsv fr"', 1)[1][:60])         # the version just before
        finally:
            srv.shutdown()
            srv.server_close()


if __name__ == "__main__":
    unittest.main()
