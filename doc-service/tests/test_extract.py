import io
from pathlib import Path

import pytest
from fastapi.testclient import TestClient
from openpyxl import Workbook

from app.extract import UnreadableWorkbook, extract
from app.headers import COST_FIELDS, map_headers
from app.main import app
from app.numbers import parse_amount

SAMPLES = Path(__file__).parent.parent / "samples"
FIGURES = {"material": 412.5, "process": 138.2, "overhead": 61.3, "tooling": 44, "logistics": 28.5, "margin": 55.5, "total": 740}


def run(data: bytes, currency="EUR", parts=("BDY-1001",)):
    result = extract(data, currency, list(parts))
    line = result.lines[0].fields
    flags = {name: [f.code for f in line[name].flags] for name in COST_FIELDS if line[name].flags}
    if result.currency.flags:
        flags["currency"] = [f.code for f in result.currency.flags]
    return result, line, flags


def sample(name: str) -> bytes:
    return (SAMPLES / name).read_bytes()


def workbook(rows: list[list[object]]) -> bytes:
    book = Workbook()
    for row in rows:
        book.active.append(row)
    out = io.BytesIO()
    book.save(out)
    return out.getvalue()


HEADER = ["Part number", "Material", "Process", "Overhead", "Tooling", "Logistics", "Margin", "Total"]


def test_clean_sample_has_no_flags():
    result, line, flags = run(sample("1-clean.xlsx"))
    assert flags == {}
    assert {n: line[n].value for n in COST_FIELDS} == FIGURES
    assert all(line[n].confidence == 1 for n in COST_FIELDS)
    assert line["material"].cell == "B5"


def test_reordered_sample_gives_the_same_figures_and_flags_only_the_unsure_column():
    result, line, flags = run(sample("2-reordered.xlsx"))
    assert {n: line[n].value for n in COST_FIELDS} == FIGURES
    assert result.currency.value == "EUR"
    assert flags == {"process": ["UNSURE_COLUMN"]}
    assert line["process"].header == "Manufacturing process price" and 0.7 < line["process"].confidence < 0.92


def test_problem_sample_flags_exactly_what_is_wrong():
    result, line, flags = run(sample("3-problems.xlsx"))
    assert flags == {"logistics": ["MISSING"], "total": ["TOTAL_MISMATCH"], "currency": ["CURRENCY_MISMATCH"]}
    assert line["logistics"].value is None
    assert line["total"].value == 760  # doubted, never changed


def test_template_is_all_missing():
    _, _, flags = run(sample("template.xlsx"))
    assert set(flags) == {*COST_FIELDS, "currency"}


def test_one_gap_gets_a_suggestion_but_not_a_value():
    _, line, flags = run(workbook([["Currency", "EUR"], HEADER, ["BDY-1001", 50, 20, 10, "TBD", 5, 10, 100]]))
    assert flags == {"tooling": ["MISSING"]}
    assert line["tooling"].value is None
    assert line["tooling"].flags[0].suggestion == 5
    assert "TBD" in line["tooling"].flags[0].message


def test_other_doubts_are_flagged():
    _, _, flags = run(workbook([["Currency", "EUR"], HEADER, ["BDY-1001", "1,234", 20, 10, 5, 5, -10, 1264]]))
    assert flags == {"material": ["AMBIGUOUS_NUMBER"], "margin": ["NEGATIVE"]}
    _, _, flags = run(workbook([["Currency", "EUR"], HEADER, ["OTHER", 1, 1, 1, 1, 1, 1, 6]]))
    assert flags == {n: ["MISSING"] for n in COST_FIELDS}
    _, _, flags = run(workbook([["Currency", "EUR"], HEADER, ["BDY-1001", 1, 1, 1, 1, 1, 1, "=SUM(B3:G3)"]]))
    assert flags == {"total": ["MISSING"]}
    row = ["BDY-1001", 1, 1, 1, 1, 1, 1, 6]
    assert set(run(workbook([["Currency", "EUR"], HEADER, row, row]))[2]) == set(COST_FIELDS)
    usd_headers = [HEADER[0], *[f"{h} (USD)" for h in HEADER[1:]]]
    assert run(workbook([["Currency", "EUR"], usd_headers, row]))[2] == {"currency": ["CURRENCY_CONFLICT"]}


@pytest.mark.parametrize("raw,value,doubt", [
    (12, 12, False), ("1.234,56", 1234.56, False), ("1,234.56", 1234.56, False), ("€ 12.50", 12.5, False),
    ("12,5", 12.5, False), ("1,234", 1234, True), ("1,234,567", 1234567, False), ("N/A", None, True),
    ("10-12", None, True), ("#REF!", None, True), (True, None, False), ("  ", None, False),
])
def test_amounts(raw, value, doubt):
    got, reason = parse_amount(raw)
    assert got == value and bool(reason) == doubt


def test_unrelated_headers_are_not_forced_into_fields():
    assert map_headers(["Remarks", "Weight kg", "Lead time", "Country of origin", "Margin %"]) == {}


@pytest.mark.parametrize("data", [b"PK not really a zip", workbook([["hello"], ["world"]])])
def test_broken_workbooks_are_refused_with_a_reason(data):
    with pytest.raises(UnreadableWorkbook):
        extract(data, "EUR", ["BDY-1001"])


def test_http_contract():
    client = TestClient(app)
    form = {"currency": "EUR", "part_numbers": '["BDY-1001"]'}
    ok = client.post("/extract", files={"file": sample("1-clean.xlsx")}, data=form)
    assert ok.status_code == 200 and ok.json()["lines"][0]["fields"]["total"]["value"] == 740
    bad = client.post("/extract", files={"file": b"PK"}, data=form)
    assert bad.status_code == 422 and "could not be opened" in bad.json()["detail"]
