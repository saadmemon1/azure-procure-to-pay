"""Scenario generator: data/*.json -> PDFs, XLSX invoices and seed SQL. Run: python generate.py"""
import json
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

import openpyxl
from reportlab.lib.colors import Color, black, white
from reportlab.lib.utils import simpleSplit
from reportlab.pdfgen.canvas import Canvas

ROOT = Path(__file__).parent
DB = ROOT.parent / "db"
FOOTER = "SPECIMEN / TEST DATA - NOT A REAL TRANSACTION"
REF = json.loads((ROOT / "data/00_reference.json").read_text())
BUYER, VENDORS = REF["buyer"], REF["vendors"]
ITEMS = {i[0]: i for i in REF["items"]}
PFX = {"pr": "01", "rfq": "02", "po": "04", "dc": "05", "grn": "06", "inv": "07"}  # reference file prefixes (scenario 01)
W, H, M = 595, 842, 40


def load():
    return {s["id"]: s for s in (json.loads(p.read_text()) for p in sorted((ROOT / "data").glob("0[1-9]_*.json")))}


def totals(lines):
    sub = sum(Decimal(str(l["qty"])) * Decimal(str(l["price"])) for l in lines)
    tax = (sub * Decimal("0.18")).quantize(Decimal("0.01"), ROUND_HALF_UP)
    return float(sub), float(tax), float(sub + tax)


f2 = lambda x: f"{x:,.2f}"
qf = lambda x: f"{x:g}"
iban4 = lambda s: " ".join(s[i:i + 4] for i in range(0, len(s), 4))
desc = lambda code: ITEMS[code][1]

# ---------- document content (one dict per document; the three layouts only differ in how they draw it) ----------


def party(v):
    if v is None:
        return BUYER["name"], BUYER["addr"], BUYER["contact"], BUYER["tax"]
    x = VENDORS[v]
    return x["name"], x["addr"], f"T {x['phone']} | {x['email']}", f"NTN {x['ntn']}" + (f" | STRN {x['strn']}" if x["strn"] else "")


def doc(v, title, number, date, grid, cols, rows, totals_=(), notes=(), sigs=()):
    return dict(who=party(v), title=title, number=number, date=date, grid=grid, cols=cols, rows=rows,
                totals=list(totals_), notes=list(notes), sigs=list(sigs))


PRICED = [("#", 3, "l"), ("Item Code", 11, "l"), ("Item Description", 26, "l"), ("Qty", 4, "r"), ("UoM", 6, "l"),
          ("Unit Price (PKR)", 9, "r"), ("Amount (PKR)", 9, "r")]


def priced(lines):
    return [[n, l["item"], desc(l["item"]), qf(l["qty"]), ITEMS[l["item"]][3], f2(l["price"]), f2(l["qty"] * l["price"])]
            for n, l in enumerate(lines, 1)]


def pr(s):
    p = s["pr"]
    cols = [("#", 3, "l"), ("Item Code", 11, "l"), ("Item Description", 20, "l"), ("Specification", 30, "l"), ("Qty", 4, "r"), ("UoM", 6, "l")]
    rows = [[n, l["item"], desc(l["item"]), ITEMS[l["item"]][2], qf(l["qty"]), ITEMS[l["item"]][3]] for n, l in enumerate(p["lines"], 1)]
    g = [("PR NUMBER", p["number"]), ("DATE RAISED", p["date"]), ("REQUESTING DEPARTMENT", p["dept"]), ("COST CENTRE", p["cost_centre"]),
         ("REQUESTED BY", p["by"]), ("REQUIRED BY", p["required_by"]), ("BUDGET LINE", p["budget"]), ("PRIORITY", p["priority"])]
    sg = [("Requested By", "Sara Ahmed", "HR Operations Manager"), ("Department Head", "Nauman Sheikh", "Head of Human Resources"),
          ("Procurement Received", "Bilal Yousuf", "Procurement Officer")]
    return doc(None, "PURCHASE REQUISITION", p["number"], f"Date raised: {p['date']}", g, cols, rows,
               notes=[("JUSTIFICATION", p["justification"]), ("PROCUREMENT INSTRUCTION", p["instruction"])], sigs=sg)


def rfq(s):
    r, p = s["rfq"], s["pr"]
    cols = [("#", 3, "l"), ("Item Code", 11, "l"), ("Item Description", 20, "l"), ("Specification", 30, "l"), ("Qty", 4, "r"), ("UoM", 6, "l")]
    rows = [[n, l["item"], desc(l["item"]), ITEMS[l["item"]][2], qf(l["qty"]), ITEMS[l["item"]][3]] for n, l in enumerate(p["lines"], 1)]
    g = [("RFQ NUMBER", r["number"]), ("ISSUE DATE", r["date"]), ("PR REFERENCE", p["number"]), ("RESPONSE DEADLINE", r["deadline"]),
         ("ISSUED BY", "Bilal Yousuf — Procurement Officer"), ("QUOTATION VALIDITY REQUIRED", r["validity"]),
         ("DELIVERY LOCATION", "Northbridge Systems, DHA Phase VI, Karachi"), ("CURRENCY", "PKR")]
    inv = "\n".join(f"{n}. {VENDORS[k]['name']} — {VENDORS[k]['email']} — Email" for n, k in enumerate(r["invited"], 1))
    ins = ("1. Quotations must reference this RFQ number and quote in PKR.\n2. State unit price and any separately chargeable delivery, packing or handling fee. "
           "Bids will be evaluated on total landed cost, not unit price alone.\n3. State lead time and fulfilment time separately.\n"
           "4. Quote prices exclusive of sales tax.\n5. Ties on total landed cost go to the shorter lead time, then secondary commercial perks.\n6. Late submissions will not be evaluated.")
    return doc(None, "REQUEST FOR QUOTATION", r["number"], f"Issued: {r['date']}", g, cols, rows,
               notes=[("VENDORS INVITED", inv), ("INSTRUCTIONS TO BIDDERS", ins)],
               sigs=[("Issued By", "Bilal Yousuf", "Procurement Officer"), ("Approved By", "Farhan Siddiqui", "Manager, Procurement")])


def quote(s, q):
    lines = [{"item": l["item"], "qty": l["qty"], "price": q["price"]} for l in s["pr"]["lines"]]
    goods = sum(l["qty"] * l["price"] for l in lines)
    fr = f"PKR {f2(q['freight'])}" + ("" if q["freight"] else " (included)")
    g = [("QUOTATION NUMBER", q["number"]), ("QUOTATION DATE", q["date"]), ("RFQ REFERENCE", s["rfq"]["number"]), ("VALID UNTIL", q["valid"]),
         ("BUYER", BUYER["name"]), ("ATTENTION", "Bilal Yousuf, Procurement Officer"),
         ("LEAD TIME", f"{q['lead']} days from PO issue"), ("FULFILMENT TIME", f"{q['fulfil']} days to complete delivery")]
    t = [("Sub-total (goods)", f"PKR {f2(goods)}"), ("Delivery / freight charge", fr), ("Total landed cost (excl. sales tax)", f"PKR {f2(goods + q['freight'])}")]
    v = VENDORS[q["vendor"]]
    return doc(q["vendor"], "QUOTATION", q["number"], f"Date: {q['date']}", g, PRICED, priced(lines), t,
               [("VENDOR NOTES", q["note"]), ("COMMERCIAL TERMS", "All prices quoted are exclusive of applicable sales tax (18%). Payment terms: 30 days from invoice date. "
                "Artwork approval required before production run. Prices firm for the validity period stated above.")],
               [("For and on behalf of", v["name"], f"{v['rep']}, {v['rep_title']}")])


def po(s):
    p, v = s["po"], VENDORS[s["vendor"]]
    win = next(q for q in s["quotes"] if q["number"] == s["live_quote"])
    sub = sum(l["qty"] * l["price"] for l in p["lines"])
    g = [("PO NUMBER", p["number"]), ("PO DATE", p["date"]), ("VENDOR", v["name"]), ("VENDOR CONTACT", v["email"]),
         ("RFQ REFERENCE", s["rfq"]["number"]), ("QUOTATION REFERENCE", win["number"]), ("PR REFERENCE", s["pr"]["number"]), ("DELIVERY DEADLINE", p["deadline"]),
         ("DELIVER TO", "Northbridge Systems, Plot 27-C, DHA Phase VI, Karachi"), ("PAYMENT TERMS", p["terms"])]
    terms = (f"1. The unit price of PKR {f2(p['lines'][0]['price'])} is firm and binding for the full order quantity. No price revision will be accepted at invoicing.\n"
             "2. Invoices must quote this PO number and must be raised only against quantities actually delivered and accepted by our Receiving department.\n"
             "3. Partial deliveries require prior written approval. Goods received short will be recorded as such on the Goods Receipt Note.\n"
             "4. Sales tax at the applicable statutory rate to be shown separately on the invoice.\n5. Payment released against a matched set of PO, Goods Receipt Note and invoice.")
    return doc(None, "PURCHASE ORDER", p["number"], f"Date: {p['date']}", g, PRICED, priced(p["lines"]),
               [("Sub-total", f"PKR {f2(sub)}"), ("Delivery charge", f"PKR {f2(win['freight'])}"), ("PO Total (exclusive of sales tax)", f"PKR {f2(sub + win['freight'])}")],
               [("AWARD RATIONALE", p["rationale"]), ("TERMS AND CONDITIONS", terms)],
               [("Prepared By", "Bilal Yousuf", "Procurement Officer"), ("Approved By", "Farhan Siddiqui", "Manager, Procurement"),
                ("Authorised By", "Ayesha Kamal", "Finance Controller")])


def dc(s):
    d, v = s["dc"], VENDORS[s["vendor"]]
    cols = [("#", 3, "l"), ("Item Code", 11, "l"), ("Item Description", 28, "l"), ("Qty Ordered", 8, "r"), ("Qty Delivered", 8, "r"), ("Balance", 6, "r"), ("UoM", 6, "l")]
    rows = [[n, l["item"], desc(l["item"]), qf(l["ordered"]), qf(l["qty"]), qf(l["ordered"] - l["qty"]), ITEMS[l["item"]][3]] for n, l in enumerate(d["lines"], 1)]
    g = [("CHALLAN NUMBER", d["number"]), ("DELIVERY DATE", d["date"]), ("PO REFERENCE", s["po"]["number"]), ("VEHICLE / RIDER", d["vehicle"]),
         ("CONSIGNEE", BUYER["name"]), ("DELIVERY ADDRESS", "Plot 27-C, DHA Phase VI, Karachi"), ("DELIVERED BY", d["by"]), ("PACKAGES", d["packages"])]
    return doc(s["vendor"], "DELIVERY CHALLAN", d["number"], f"Date: {d['date']}", g, cols, rows,
               notes=[("DISPATCH REMARKS", d["remarks"]), ("DECLARATION", "This challan is issued for the movement of goods only and is not a demand for payment. "
                "Goods remain subject to inspection and acceptance by the consignee. Any damage or shortage must be reported within 48 hours of receipt.")],
               sigs=[("Dispatched By", d["by"].split(" — ")[0], v["name"]), ("Received By (Consignee)", "Name / Signature / Date", "")])


def grn(s):
    r, v = s["grn"], VENDORS[s["vendor"]]
    cols = [("#", 3, "l"), ("Item Code", 11, "l"), ("Item Description", 26, "l"), ("Ordered", 6, "r"), ("Received", 7, "r"), ("Accepted", 7, "r"), ("Rejected", 7, "r"), ("Short", 5, "r")]
    for l in r["lines"]:
        l["ordered"] = l.get("ordered", next(x["qty"] for x in s["po"]["lines"] if x["item"] == l["item"]))
    rows = [[n, l["item"], desc(l["item"]), qf(l["ordered"]), qf(l["received"]), qf(l["accepted"]), qf(l["received"] - l["accepted"]), qf(l["ordered"] - l["received"])]
            for n, l in enumerate(r["lines"], 1)]
    poq = sum(x["qty"] for x in s["po"]["lines"])
    cum = poq - sum(l["ordered"] for l in r["lines"]) + sum(l["received"] for l in r["lines"])
    status = "Received - CLOSED" if cum >= poq else "Partially Received - OPEN"
    g = [("GRN NUMBER", r["number"]), ("RECEIVED DATE", r["date"]), ("PO REFERENCE", s["po"]["number"]), ("DC REFERENCE", r["dc"]), ("VENDOR", v["name"]),
         ("RECEIVING LOCATION", "Main Store, DHA Phase VI, Karachi"), ("RECEIVED BY", "Tariq Mahmood — Warehouse / Receiving"), ("INSPECTION STATUS", "Completed")]
    return doc(None, "GOODS RECEIPT NOTE", r["number"], f"Date: {r['date']}", g, cols, rows,
               notes=[("RECEIVING REMARKS", r["remarks"]),
                      ("PO STATUS AFTER THIS RECEIPT", f"PO Quantity: {qf(poq)} Units | Cumulative Received: {qf(cum)} Units | Open Balance: {qf(poq - cum)} Units | PO Status: {status}")],
               sigs=[("Received & Inspected By", "Tariq Mahmood", "Warehouse / Receiving"), ("Verified By", "Bilal Yousuf", "Procurement Officer"),
                     ("Store Records Updated", "Kashif Anwar", "Inventory Clerk")])


def inv(s):
    i, v = s["inv"], VENDORS[s["vendor"]]
    sub, tax, tot = totals(i["lines"])
    g = [("INVOICE NUMBER", i["number"]), ("INVOICE DATE", i["date"])]
    if i["po"]:  # scenario 05 deliberately has no PO reference
        g.append(("PO REFERENCE", i["po"]))
    g += [("PAYMENT DUE DATE", i["due"]), ("BILL TO", BUYER["name"]), ("BUYER NTN", "4210987-6"), ("PAYMENT TERMS", "Net 30 days"),
          ("BANK", v["bank"]), ("ACCOUNT TITLE", v["name"]), ("IBAN", iban4(i.get("iban") or v["iban"])), ("VENDOR NTN", v["ntn"])]
    if v["strn"]:
        g.append(("VENDOR STRN", v["strn"]))
    return doc(s["vendor"], "COMMERCIAL INVOICE", i["number"], f"Date: {i['date']}", g, PRICED, priced(i["lines"]),
               # ponytail: DI scored "Grand Total Payable" 0.46-0.59 but "Invoice Total" 0.93+, so use the common label
               [("Sub-total", f"PKR {f2(sub)}"), ("Sales tax @ 18%", f"PKR {f2(tax)}"), ("Invoice Total", f"PKR {f2(tot)}")],
               [("NOTES", i["notes"])] if i.get("notes") else [], [("Prepared By", v["rep"], v["rep_title"]), ("For", v["name"], "")])
    # ponytail: no "amount in words" line (the reference has one); add if a demo needs it


BUILD = dict(pr=pr, rfq=rfq, po=po, dc=dc, grn=grn, inv=inv)

# ---------- drawing: three layouts, shared helpers ----------


def wrap(text, w, font="Helvetica", size=8):
    return [ln for part in str(text).split("\n") for ln in (simpleSplit(part, font, size, w) or [""])]


def para(c, text, x, y, w, font="Helvetica", size=8, lead=10):
    c.setFont(font, size)
    for ln in wrap(text, w, font, size):
        c.drawString(x, y, ln)
        y -= lead
    return y


def grid(c, d, y, ncol, box):
    colw, lw = (W - 2 * M) / ncol, 95
    g = d["grid"]
    for r in range(0, len(g), ncol):
        cells = g[r:r + ncol]
        h = max(max(len(wrap(l, lw - 6, "Helvetica-Bold", 7)), len(wrap(v, colw - lw - 8))) for l, v in cells) * 10 + 6
        for k, (l, v) in enumerate(cells):
            x = M + k * colw
            c.setFillColor(Color(.35, .35, .35))
            para(c, l, x + 3, y - 9, lw - 6, "Helvetica-Bold", 7)
            c.setFillColor(black)
            para(c, v, x + lw, y - 9, colw - lw - 8)
            if box:
                c.rect(x, y - h, colw, h)
        y -= h
    return y - 8


def table(c, d, y, head, head_text, zebra):
    tw = sum(w for _, w, _ in d["cols"])
    ws = [w * (W - 2 * M) / tw for _, w, _ in d["cols"]]
    xs = [M + sum(ws[:k]) for k in range(len(ws))]
    c.setFillColor(head)
    c.rect(M, y - 15, W - 2 * M, 15, fill=1, stroke=0)
    c.setFillColor(head_text)
    c.setFont("Helvetica-Bold", 7.5)
    for (h, _, a), x, w in zip(d["cols"], xs, ws):
        c.drawRightString(x + w - 3, y - 10, h) if a == "r" else c.drawString(x + 3, y - 10, h)
    y -= 15
    c.setFillColor(black)
    for n, row in enumerate(d["rows"]):
        cells = [wrap(v, w - 6) for v, w in zip(row, ws)]
        h = max(len(x) for x in cells) * 10 + 6
        if zebra and n % 2:
            c.setFillColor(Color(.94, .94, .94))
            c.rect(M, y - h, W - 2 * M, h, fill=1, stroke=0)
            c.setFillColor(black)
        c.setFont("Helvetica", 8)
        for lines_, (_, _, a), x, w in zip(cells, d["cols"], xs, ws):
            for k, ln in enumerate(lines_):
                c.drawRightString(x + w - 3, y - 10 - 10 * k, ln) if a == "r" else c.drawString(x + 3, y - 10 - 10 * k, ln)
        c.setStrokeColor(Color(.7, .7, .7))
        c.line(M, y - h, W - M, y - h)
        c.setStrokeColor(black)
        y -= h
    return y - 8


def tail(c, d, y, sigs=True):
    for n, (l, v) in enumerate(d["totals"]):
        c.setFont("Helvetica-Bold" if n == len(d["totals"]) - 1 else "Helvetica", 8.5)
        for k, ln in enumerate(wrap(l, 150, c._fontname, 8.5)):
            c.drawString(300, y - 10 * k, ln)
        c.drawRightString(W - M, y, v)
        y -= 14 + 10 * (len(wrap(l, 150)) - 1)
    for h, t in d["notes"]:
        y -= 6
        c.setFont("Helvetica-Bold", 8)
        c.drawString(M, y - 8, h)
        y = para(c, t, M, y - 20, W - 2 * M) 
    if sigs and d["sigs"]:
        ys, slot = min(y - 50, 150), (W - 2 * M) / len(d["sigs"])
        for k, (a, b, r) in enumerate(d["sigs"]):
            cx = M + slot * (k + .5)
            c.line(cx - 65, ys, cx + 65, ys)
            c.setFont("Helvetica", 7.5)
            for n, t in enumerate((a, b, r)):
                c.drawCentredString(cx, ys - 10 * (n + 1), t)


def footer(c, d):
    c.setStrokeColor(Color(.6, .6, .6))
    c.line(M, 48, W - M, 48)
    c.setStrokeColor(black)
    c.setFont("Helvetica", 7)
    c.drawString(M, 36, d["who"][0])
    c.drawCentredString(W / 2, 36, FOOTER)
    c.drawRightString(W - M, 36, f"{d['number']}  |  Page 1")


def layout1(c, d):  # reference style: header block left, title right, 2-column field grid, grey table header, signature lines
    n, a, ct, tax = d["who"]
    c.setFont("Helvetica-Bold", 13); c.drawString(M, 800, n)
    c.setFont("Helvetica-Bold", 12); c.drawRightString(W - M, 800, d["title"])
    c.setFont("Helvetica", 8); c.drawString(M, 786, a); c.drawString(M, 774, ct); c.drawString(M, 762, tax)
    c.setFont("Helvetica-Bold", 9); c.drawRightString(W - M, 786, d["number"])
    c.setFont("Helvetica", 8); c.drawRightString(W - M, 774, d["date"])
    c.line(M, 754, W - M, 754)
    y = grid(c, d, 744, 2, False)
    tail(c, d, table(c, d, y - 4, Color(.85, .85, .85), black, False))


def layout2(c, d):  # vendor name big top-left, coloured title box top-right, one-column field list, ruled dark table, no signatures
    n, a, ct, tax = d["who"]
    blue = Color(.1, .2, .45)
    c.setFillColor(blue); c.setFont("Helvetica-Bold", 20); c.drawString(M, 795, n)
    c.setFillColor(Color(.4, .4, .4)); c.setFont("Helvetica", 8)
    c.drawString(M, 780, a); c.drawString(M, 769, ct); c.drawString(M, 758, tax)
    c.setFillColor(blue); c.rect(W - M - 150, 730, 150, 36, fill=1, stroke=0)
    c.setFillColor(white); c.setFont("Helvetica-Bold", 12); c.drawCentredString(W - M - 75, 752, d["title"])
    c.setFont("Helvetica", 9); c.drawCentredString(W - M - 75, 738, d["number"])
    c.setFillColor(black)
    y = grid(c, d, 715, 1, False)
    tail(c, d, table(c, d, y - 4, blue, white, False), sigs=False)


def layout3(c, d):  # full-width teal band with centred title, centred vendor block, boxed grid, zebra table, no signatures
    n, a, ct, tax = d["who"]
    c.setFillColor(Color(0, .4, .4)); c.rect(0, 780, W, 62, fill=1, stroke=0)
    c.setFillColor(white); c.setFont("Helvetica-Bold", 20); c.drawCentredString(W / 2, 805, d["title"])
    c.setFillColor(black); c.setFont("Helvetica-Bold", 12); c.drawCentredString(W / 2, 762, n)
    c.setFont("Helvetica", 8)
    for k, t in enumerate((a, ct, tax)):
        c.drawCentredString(W / 2, 750 - 10 * k, t)
    y = grid(c, d, 710, 2, True)
    tail(c, d, table(c, d, y - 4, Color(.25, .25, .25), white, True), sigs=False)


LAYOUTS = {1: layout1, 2: layout2, 3: layout3}


def docs(s):
    out = []
    for k in s["pdf"]:
        if k == "quote":
            out += [(f"03{'abcd'[n]}_{q['number']}", quote(s, q), 1) for n, q in enumerate(s["quotes"])]
        else:
            d = BUILD[k](s)
            out.append((f"{PFX[k] if s['id'] == '01' else 's' + s['id']}_{d['number']}", d, s["inv"]["layout"] if k == "inv" else 1))
    return out


def write_pdfs(out):
    out = Path(out); out.mkdir(parents=True, exist_ok=True)
    for s in load().values():
        for name, d, lay in docs(s):
            c = Canvas(str(out / f"{name}.pdf"), pagesize=(W, H))
            LAYOUTS[lay](c, d)
            footer(c, d)
            c.showPage(); c.save()  # ponytail: one page per document; add paging if a document ever outgrows a page


def write_xlsx(out):
    out = Path(out); out.mkdir(parents=True, exist_ok=True)
    for s in load().values():
        i, v = s["inv"], VENDORS[s["vendor"]]
        sub, tax, tot = totals(i["lines"])
        wb = openpyxl.Workbook(); ws = wb.active; ws.title = "Invoice"
        for r, kv in enumerate([("Invoice Number", i["number"]), ("Invoice Date", i["iso"]), ("PO Number", i["po"]), ("Vendor NTN", v["ntn"]),
                                ("IBAN", i.get("iban") or v["iban"]), ("Subtotal", sub), ("Sales Tax", tax), ("Total", tot)], 1):
            ws.append(kv)
        ws.append([])
        ws.append(["Item Code", "Description", "Quantity", "Unit Price", "Amount"])
        for l in i["lines"]:
            ws.append([l["item"], desc(l["item"]), l["qty"], l["price"], l["qty"] * l["price"]])
        wb.save(out / f"s{s['id']}_{i['number']}.xlsx")


# ---------- seed SQL ----------


def q(x):
    return "NULL" if x is None else "N'" + str(x).replace("'", "''") + "'"


vid = lambda k: f"(SELECT vendor_id FROM app.vendors WHERE name = {q(VENDORS[k]['name'])})"
uid = lambda n: f"(SELECT user_id FROM app.app_users WHERE display_name = {q(n)})"
poid = lambda n: f"(SELECT po_id FROM app.purchase_orders WHERE po_number = {q(n)})"
plid = lambda n, item: f"(SELECT po_line_id FROM app.po_lines WHERE po_id = {poid(n)} AND item_code = {q(item)})"
HEAD = "-- Generated by scenarios/generate.py from scenarios/data/*.json. Do not edit by hand.\n"


def reference_sql():
    o = [HEAD]
    o += [f"INSERT app.departments (code, name) VALUES ({q(c)}, {q(n)});" for c, n in REF["departments"]]
    for v in VENDORS.values():
        o.append(f"INSERT app.vendors (name, ntn, strn, email) VALUES ({q(v['name'])}, {q(v['ntn'])}, {q(v['strn'])}, {q(v['email'])});")
    o += [f"INSERT app.items (item_code, description, specification, uom) VALUES ({q(a)}, {q(b)}, {q(c)}, {q(u)});" for a, b, c, u in REF["items"]]
    for k, v in VENDORS.items():
        o.append(f"INSERT app.vendor_bank_accounts (vendor_id, bank_name, account_title, iban, valid_from) "
                 f"VALUES ({vid(k)}, {q(v['bank'])}, {q(v['name'])}, {q(v['iban'])}, '2026-01-15');")
    users = [(n, r, f"(SELECT department_id FROM app.departments WHERE code = {q(d)})", "NULL") for n, r, d in REF["staff"]]
    users += [(v["rep"], "vendor", "NULL", vid(k)) for k, v in VENDORS.items()]
    for n, (name, role, dept, vendor) in enumerate(users, 1):  # placeholder OIDs; real ones are filled in Task 13
        o.append(f"INSERT app.app_users (entra_oid, display_name, role, department_id, vendor_id) "
                 f"VALUES ('00000000-0000-0000-0000-{n:012d}', {q(name)}, {q(role)}, {dept}, {vendor});")
    return "\n".join(o) + "\n"


def scenarios_sql():
    o = [HEAD + "-- Explicit document numbers only; the demo sequences (seq_po etc.) stay unused.\n"]
    for s in load().values():
        if not s["seed"]:
            continue
        p, k = s["po"], s["vendor"]
        o.append(f"-- scenario {s['id']}")
        o.append(f"INSERT app.purchase_orders (po_number, award_id, vendor_id, delivery_deadline, payment_terms, status) "
                 f"VALUES ({q(p['number'])}, NULL, {vid(k)}, {q(p['deadline_iso'])}, {q(p['terms'])}, {q('received' if 'grn' in s['seed'] else 'open')});")
        for l in p["lines"]:
            o.append(f"INSERT app.po_lines (po_id, item_code, quantity, unit_price) VALUES ({poid(p['number'])}, {q(l['item'])}, {l['qty']}, {l['price']});")
        if "grn" in s["seed"]:
            g = s["grn"]
            o.append(f"INSERT app.grns (grn_number, po_id, dc_id, received_by, received_on) VALUES ({q(g['number'])}, {poid(p['number'])}, NULL, {uid('Tariq Mahmood')}, {q(g['iso'])});")
            for l in g["lines"]:
                o.append(f"INSERT app.grn_lines (grn_id, po_line_id, qty_received, qty_accepted, qty_rejected) VALUES "
                         f"((SELECT grn_id FROM app.grns WHERE grn_number = {q(g['number'])}), {plid(p['number'], l['item'])}, "
                         f"{l['received']}, {l['accepted']}, {l['received'] - l['accepted']});")
        if "inv" in s["seed"]:
            i = s["inv"]
            sub, tax, tot = totals(i["lines"])
            o.append(f"INSERT app.invoices (invoice_number, vendor_id, po_id, source, invoice_date, subtotal, tax_amount, total, iban, status, uploaded_by, uploaded_at) "
                     f"VALUES ({q(i['number'])}, {vid(k)}, {poid(p['number'])}, {q(i['fmt'])}, {q(i['iso'])}, {sub}, {tax}, {tot}, {q(VENDORS[k]['iban'])}, 'approved', "
                     f"{uid('Ayesha Kamal')}, {q(i['iso'] + ' 10:00:00')});")
            for l in i["lines"]:
                o.append(f"INSERT app.invoice_lines (invoice_id, item_code, description, quantity, unit_price) VALUES "
                         f"((SELECT invoice_id FROM app.invoices WHERE invoice_number = {q(i['number'])} AND vendor_id = {vid(k)}), "
                         f"{q(l['item'])}, {q(desc(l['item']))}, {l['qty']}, {l['price']});")
        if "bankreq" in s["seed"]:
            b = s["bank_request"]
            o.append(f"INSERT app.vendor_bank_change_requests (vendor_id, new_iban, new_bank_name, requested_at, status) "
                     f"VALUES ({vid(k)}, {q(b['iban'])}, {q(b['bank'])}, {q(b['requested_at'])}, 'pending');")
    return "\n".join(o) + "\n"


def prequotes_sql():
    s = load()["01"]
    o = [HEAD + "-- NOT a seed: run after the live RFQ exists (the run-sheet applies it). Submits every quote except the one the presenter submits live.\n"]
    for qt in s["quotes"]:
        if qt["number"] == s["live_quote"]:
            continue
        lines = json.dumps([{"item_code": l["item"], "quantity": l["qty"], "unit_price": qt["price"]} for l in s["pr"]["lines"]])
        o.append(f"-- {qt['number']} ({VENDORS[qt['vendor']]['name']})\n"
                 f"DECLARE @vid INT = {vid(qt['vendor'])};\n"
                 f"DECLARE @inv INT = (SELECT i.invite_id FROM app.rfq_invites i JOIN app.rfqs r ON r.rfq_id = i.rfq_id "
                 f"WHERE r.rfq_number = {q(s['rfq']['number'])} AND i.vendor_id = @vid);\n"
                 f"EXECUTE AS USER = 'vendor_role';\nEXEC sp_set_session_context 'vendor_id', @vid;\n"
                 f"EXEC app.usp_submit_quotation @invite_id = @inv, @quotation_ref = {q(qt['number'])}, @freight = {qt['freight']}, @lead = {qt['lead']}, "
                 f"@fulfil = {qt['fulfil']}, @valid_until = {q(qt['valid_iso'])}, @terms = N'30 days from invoice date', @perks = {q(qt['perks'])}, @lines_json = {q(lines)};\n"
                 f"REVERT;\nGO\n")
    return "\n".join(o)


def seed_files():
    return {DB / "seed/100_reference.sql": reference_sql(), DB / "seed/110_scenarios.sql": scenarios_sql(), DB / "demo/120_demo_prequotes.sql": prequotes_sql()}


if __name__ == "__main__":
    write_pdfs(ROOT / "out/pdf")
    write_xlsx(ROOT / "out/xlsx")
    for path, sql in seed_files().items():
        path.parent.mkdir(exist_ok=True)
        path.write_text(sql)
