"""Demo documents of every kind docsync follows, in two rounds, for the A-Z demo (DEMO-A-Z.md).

    .venv/bin/python tools/make_demo_data.py [out folder]      (default: demo-data/, not committed)

Writes out/v1/DD/... and out/v2/DD/...: upload v1 into the OneDrive / SharePoint folder, run `docs up`, then
upload v2 over it (same names: SharePoint keeps each upload as a new version) and run `docs up` again.
Excel files come from openpyxl; Word and PDF from LibreOffice (soffice), from the same HTML; draw.io is XML.
Made-up content only (an order system): no project data.
"""
from __future__ import annotations

import shutil
import subprocess
import sys
import tempfile
from pathlib import Path

from openpyxl import Workbook
from openpyxl.chart import BarChart, Reference
from openpyxl.cell.rich_text import CellRichText, TextBlock
from openpyxl.cell.text import InlineFont
from openpyxl.comments import Comment
from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
from openpyxl.worksheet.datavalidation import DataValidation

HEAD = PatternFill("solid", fgColor="CCCCFF")
YELLOW = PatternFill("solid", fgColor="FFFF00")
THIN = Side(style="thin")
BOX = Border(left=THIN, right=THIN, top=THIN, bottom=THIN)

ITEMS = [  # No., ID, item, type, required, max length, remarks
    ("ORD-001", "Order No.", "Label", "-", 10, "Numbered by the system"),
    ("ORD-002", "Order date", "Date", "Yes", 10, "Today by default"),
    ("ORD-003", "Customer code", "TextBox", "Yes", 8, "Search button next to it"),
    ("ORD-004", "Customer name", "Label", "-", 60, "Filled from the customer code"),
    ("ORD-005", "Delivery date", "Date", "Yes", 10, "Not before the order date"),
    ("ORD-006", "Warehouse", "ComboBox", "Yes", 4, "Main / North / South"),
    ("ORD-007", "Product code", "TextBox", "Yes", 12, "One line per product"),
    ("ORD-008", "Quantity", "Number", "Yes", 6, "1 to 99999"),
    ("ORD-009", "Unit price", "Number", "-", 12, "From the price list"),
    ("ORD-010", "Amount", "Number", "-", 14, "Quantity x unit price"),
    ("ORD-011", "Note", "TextArea", "-", 200, ""),
    ("ORD-012", "Save", "Button", "-", None, "Checks every field, then saves"),
]


def header(ws, title: str, doc_id: str) -> None:
    ws.merge_cells("A1:F2")
    ws["A1"] = title
    ws["A1"].font = Font(bold=True, size=16)
    ws["A1"].alignment = Alignment(horizontal="center", vertical="center")
    ws["A1"].fill = HEAD
    ws["G1"], ws["H1"] = "Doc ID", doc_id
    ws["G2"], ws["H2"] = "Updated by", "Order team"
    for c in ("G1", "G2"):
        ws[c].fill = HEAD


def screen(path: Path, v2: bool) -> None:
    """A screen design: header block, items table (dropdown, comment, link, colours), a second sheet."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Items"
    header(ws, "Order Entry - Screen Items", "SCR010")
    cols = ("No.", "ID", "Item", "Type", "Required", "Max length", "Remarks")
    for c, h in enumerate(cols, 1):
        cell = ws.cell(4, c, h)
        cell.fill, cell.font, cell.border = HEAD, Font(bold=True), BOX
    items = [list(r) for r in ITEMS]
    if v2:
        items[4][5] = "Not before the order date; at most 90 days later"        # an edited cell
        items[7][4] = 7                                                      # quantity: 6 -> 7 digits
        items[10][4], items[10][5] = 500, "Shown on the delivery slip"
        items[9][5] = "Quantity x price list price - discount"
        del items[8]                                                         # 'Unit price' row deleted
        items.insert(9, ["ORD-013", "Discount", "Number", "-", 5, "Percent, 0 to 50"])  # a row inserted
    for r, row in enumerate(items, 5):
        ws.cell(r, 1, r - 4)
        for c, v in enumerate(row, 2):
            ws.cell(r, c, v)
        for c in range(1, 8):
            ws.cell(r, c).border = BOX
    dv = DataValidation(type="list", formula1='"Label,TextBox,TextArea,Date,Number,ComboBox,Button"')
    ws.add_data_validation(dv)
    dv.add(f"D5:D{4 + len(items)}")
    ws["C7"].comment = Comment("Customer master: see DB Design, table M_CUSTOMER", "Order team")
    ws["C16"].hyperlink = "https://example.com/order-entry"
    if v2:   # part of a cell in red, a cell highlighted
        ws["G6"] = CellRichText("Today by default; ", TextBlock(InlineFont(color="FF0000"), "can not be changed after saving"))
        ws["E12"].fill = YELLOW
    for col, w in zip("ABCDEFG", (5, 10, 18, 12, 10, 11, 48)):
        ws.column_dimensions[col].width = w
    msgs = wb.create_sheet("Messages")
    msgs.append(("Code", "Message", "When"))
    rows = [("E001", "Customer code is required.", "Save, customer code empty"),
            ("E002", "Delivery date is before the order date.", "Save"),
            ("I001", "The order was saved.", "After saving")]
    if v2:
        rows.append(("E003", "Delivery date is more than 90 days later.", "Save"))
    for r in rows:
        msgs.append(r)
    wb.save(path)


def batch(path: Path, v2: bool) -> None:
    """A batch design with a table to sort and a chart over it."""
    wb = Workbook()
    ws = wb.active
    ws.title = "Volume"
    header(ws, "Daily Order Import - Volume", "PGM020")
    ws.append([])
    ws.append(("Warehouse", "Mon", "Tue", "Wed", "Thu", "Fri"))
    data = [("Main", 120, 135, 128, 140, 150), ("North", 80, 76, 90, 85, 95), ("South", 60, 64, 58, 70, 72),
            ("East", 40, 45, 42, 50, 48)]
    if v2:
        data[1] = ("North", 80, 76, 90, 85, 110)                                 # one value changed
        data.sort(key=lambda r: r[0])                                            # the table sorted by name
    for r in data:
        ws.append(r)
    for c in range(1, 7):
        ws.cell(4, c).fill = HEAD
    chart = BarChart()
    chart.title = "Orders per day"
    chart.add_data(Reference(ws, min_col=2, max_col=6, min_row=4, max_row=4 + len(data)), titles_from_data=True,
                   from_rows=False)
    chart.set_categories(Reference(ws, min_col=1, min_row=5, max_row=4 + len(data)))
    ws.add_chart(chart, "H4")
    steps = wb.create_sheet("Steps")
    steps.append(("Step", "What", "On error"))
    rows = [(1, "Read the order files of the day (CSV)", "Stop, mail the operator"),
            (2, "Check each line against the product master", "Write the line to the error file"),
            (3, "Insert the orders", "Roll back the file")]
    if v2:
        rows.insert(2, (2.5, "Skip lines already imported (same order No.)", "Log a warning"))
    for r in rows:
        steps.append(r)
    wb.save(path)


def spec_html(v2: bool) -> str:
    rows = [("POST /orders", "Create an order", "201, order No."), ("GET /orders/{no}", "Read an order", "200")]
    if v2:
        rows.append(("DELETE /orders/{no}", "Cancel an order not yet shipped", "204"))
    limit = "Up to 100 lines per order." if not v2 else "Up to 300 lines per order."
    return ("<html><body><h1>Order API Specification</h1>"
            "<h2>1. Purpose</h2><p>The order screen and the import batch use this API to save orders.</p>"
            f"<h2>2. Rules</h2><p>{limit}</p><p>A delivery date before the order date is refused.</p>"
            + ("<p>Cancelling is allowed until the order is shipped.</p>" if v2 else "")
            + "<h2>3. Endpoints</h2><table border='1'><tr><th>Endpoint</th><th>Use</th><th>Answer</th></tr>"
            + "".join(f"<tr><td>{a}</td><td>{b}</td><td>{c}</td></tr>" for a, b, c in rows)
            + "</table></body></html>")


def office(html: str, out: Path, fmt: str) -> None:
    """HTML -> .docx / .pdf with LibreOffice."""
    with tempfile.TemporaryDirectory() as t:
        src = Path(t) / f"{out.stem}.html"
        src.write_text(html, encoding="utf-8")
        filt = {"docx": "docx:MS Word 2007 XML", "pdf": "pdf:writer_pdf_Export"}[fmt]
        subprocess.run(["soffice", f"-env:UserInstallation=file://{t}/lo", "--headless", "--convert-to", filt,
                        "--outdir", t, str(src)], check=True, capture_output=True)
        shutil.move(str(Path(t) / f"{out.stem}.{fmt}"), out)


def flow(path: Path, v2: bool) -> None:
    """A draw.io flow: boxes and arrows with labels."""
    boxes = [("a", "Order entered"), ("b", "Checked"), ("c", "Saved"), ("d", "Shipped")]
    edges = [("a", "b", "Save"), ("b", "c", "OK"), ("c", "d", "Daily batch")]
    if v2:
        boxes[1] = ("b", "Checked (stock too)")
        boxes.append(("e", "Cancelled"))
        edges.append(("c", "e", "Cancel"))
    cells = '<mxCell id="0"/><mxCell id="1" parent="0"/>'
    for i, (cid, label) in enumerate(boxes):
        x, y = (40 + 200 * i, 60) if cid != "e" else (440, 200)
        cells += (f'<mxCell id="{cid}" value="{label}" style="rounded=1;whiteSpace=wrap;html=1;" vertex="1" '
                  f'parent="1"><mxGeometry x="{x}" y="{y}" width="140" height="60" as="geometry"/></mxCell>')
    for k, (s, t, label) in enumerate(edges):
        cells += (f'<mxCell id="e{k}" value="{label}" style="endArrow=classic;html=1;" edge="1" parent="1" '
                  f'source="{s}" target="{t}"><mxGeometry relative="1" as="geometry"/></mxCell>')
    path.write_text(f'<mxfile host="docsync-demo"><diagram id="flow" name="Order flow"><mxGraphModel><root>'
                    f'{cells}</root></mxGraphModel></diagram></mxfile>\n', encoding="utf-8")


def main() -> None:
    out = Path(sys.argv[1] if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent / "demo-data")
    for rnd in ("v1", "v2"):
        v2 = rnd == "v2"
        d = out / rnd / "DD"
        for sub in ("Screens", "Batch", "Spec", "Flow"):
            (d / sub).mkdir(parents=True, exist_ok=True)
        screen(d / "Screens" / "(SCR010) Order Entry.xlsx", v2)
        batch(d / "Batch" / "(PGM020) Daily Order Import.xlsx", v2)
        html = spec_html(v2)
        office(html, d / "Spec" / "Order API Spec.docx", "docx")
        office(html, d / "Spec" / "Order API Spec.pdf", "pdf")
        flow(d / "Flow" / "Order Flow.drawio", v2)
    for p in sorted(out.rglob("*.*")):
        print(p.relative_to(out), p.stat().st_size)


if __name__ == "__main__":
    main()
