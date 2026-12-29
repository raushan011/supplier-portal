"""Writes the template and the filled samples. Run from doc-service: python samples/make_samples.py"""
from pathlib import Path

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill

HERE = Path(__file__).parent
TEMPLATE = ["Part number", "Material", "Process", "Overhead", "Tooling", "Logistics", "Margin", "Total unit price"]


def save(name: str, currency: str | None, headers: list[str], rows: list[list[object]], top: int = 4) -> None:
    book = Workbook()
    sheet = book.active
    sheet.title = "Cost breakdown"
    sheet["A1"] = "Cost breakdown per unit"
    sheet["A1"].font = Font(bold=True, size=14)
    sheet["A2"], sheet["B2"] = "Currency", currency
    for c, header in enumerate(headers, 1):
        cell = sheet.cell(top, c, header)
        cell.font = Font(bold=True)
        cell.fill = PatternFill("solid", fgColor="DDE6F0")
        sheet.column_dimensions[cell.column_letter].width = max(14, len(header) + 2)
    for r, row in enumerate(rows, top + 1):
        for c, value in enumerate(row, 1):
            sheet.cell(r, c, value)
    book.save(HERE / name)


save("template.xlsx", None, TEMPLATE, [["BDY-1001"]])
save("1-clean.xlsx", "EUR", TEMPLATE, [["BDY-1001", 412.50, 138.20, 61.30, 44.00, 28.50, 55.50, 740.00]])
# Same figures. Columns moved and renamed, one to a name we do not know exactly, amounts typed as European text, table lower down.
save("2-reordered.xlsx", "Euro",
     ["Ref. No.", "Unit price (total)", "Profit", "Raw material cost", "Remarks", "Freight & packaging",
      "Tool amortisation", "Manufacturing process price", "SG&A overheads"],
     [["BDY 1001", "740,00 €", "55,50", "412,50", "Valid 90 days", "28,50", "44,00", "138,20", "61,30"]], top=9)
# Logistics is empty, the known costs already exceed the total, and the currency is not the one in the RFQ.
save("3-problems.xlsx", "USD", TEMPLATE, [["BDY-1001", 455.00, 151.00, 66.00, 48.00, None, 61.00, 760.00]])
# For a second supplier, so there is something to compare.
save("4-second-supplier.xlsx", "EUR", TEMPLATE, [["BDY-1001", 398.00, 149.00, 58.00, 52.00, 36.00, 49.00, 742.00]])
