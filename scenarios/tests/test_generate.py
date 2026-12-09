import sys
from pathlib import Path

import openpyxl
import pypdf

sys.path.insert(0, str(Path(__file__).parent.parent))
import generate as g

S = g.load()


def test_invoice_01_values():
    inv = S["01"]["inv"]
    assert g.totals(inv["lines"]) == (7520.00, 1353.60, 8873.60)
    assert inv["po"] == "PO-2026-0155" == S["01"]["po"]["number"]


def test_every_line_has_item_code():
    for s in S.values():
        for k in ("pr", "po", "dc", "grn", "inv"):
            for ln in s.get(k, {}).get("lines", []):
                assert ln["item"].startswith("NB-")


def test_pdfs_have_specimen_footer(tmp_path):
    g.write_pdfs(tmp_path)
    pdfs = list(tmp_path.glob("*.pdf"))
    assert len(pdfs) >= 10
    for f in pdfs:
        for page in pypdf.PdfReader(f).pages:
            assert g.FOOTER in page.extract_text()
        assert "NB-" in pypdf.PdfReader(f).pages[0].extract_text()
    assert (tmp_path / "07_INV-KPP-8831.pdf").exists()


def test_xlsx_template_cells(tmp_path):
    g.write_xlsx(tmp_path)
    ws = openpyxl.load_workbook(tmp_path / "s02_INV-ZG-2207.xlsx")["Invoice"]
    assert ws["B3"].value == S["02"]["po"]["number"]
    assert ws["A10"].value == "Item Code" and ws["A11"].value == "NB-NBK-A5"


def test_seed_sql_parses():
    for name, sql in g.seed_files().items():
        assert "None" not in sql and sql.count("'") % 2 == 0, name
        assert "NEXT VALUE FOR" not in sql


def test_three_invoice_layouts():
    assert len({S[i]["inv"]["layout"] for i in ("01", "03", "05")}) == 3
