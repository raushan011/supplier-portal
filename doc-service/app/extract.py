"""Workbook in, fields with confidence and flags out. No network, no database, no model."""
import io
import re
import zipfile
from dataclasses import dataclass

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter

from .headers import COMPONENTS, COST_FIELDS, SURE, Match, map_headers, normalise
from .models import Extracted, Extraction, Line
from .numbers import parse_amount, parse_currency

MAX_UNPACKED = 200 * 1024 * 1024
HEADER_SEARCH_ROWS = 60
MAX_ROWS, MAX_COLUMNS = 5000, 100
TOLERANCE = 0.011


class UnreadableWorkbook(Exception):
    """The message is shown to the supplier."""


Grid = list[list[object]]


@dataclass
class Table:
    grid: Grid
    header_row: int
    columns: dict[str, Match]


def extract(data: bytes, currency: str, part_numbers: list[str]) -> Extraction:
    values, formulas = _open(data)
    table_index, table = _find_table(values)
    result = Extraction(
        currency=_read_currency(table, currency),
        lines=[_read_line(table, formulas[table_index], part) for part in part_numbers],
    )
    for line in result.lines:
        _check_total(line)
    return result


def _open(data: bytes) -> tuple[list[Grid], list[Grid]]:
    """Reads every sheet twice: the values Excel last calculated, and the formulas behind them."""
    try:
        with zipfile.ZipFile(io.BytesIO(data)) as archive:
            if sum(info.file_size for info in archive.infolist()) > MAX_UNPACKED:
                raise UnreadableWorkbook("The workbook is too large when unpacked")
        grids = []
        for data_only in (True, False):
            book = load_workbook(io.BytesIO(data), read_only=True, data_only=data_only)
            grids.append([[list(row) for row in sheet.iter_rows(max_row=MAX_ROWS, max_col=MAX_COLUMNS, values_only=True)]
                          for sheet in book.worksheets])
            book.close()
        return grids[0], grids[1]
    except UnreadableWorkbook:
        raise
    except Exception as error:  # openpyxl raises many kinds of error on damaged files
        raise UnreadableWorkbook("The file could not be opened as an Excel workbook") from error


def _find_table(sheets: list[Grid]) -> tuple[int, Table]:
    """The header is the row, on any sheet, where the most template fields are recognised."""
    best: tuple[float, int, Table] | None = None
    for index, grid in enumerate(sheets):
        for row_number, row in enumerate(grid[:HEADER_SEARCH_ROWS]):
            columns = map_headers(row)
            quality = sum(m.confidence for m in columns.values())
            if "part_number" in columns and len(columns) >= 4 and (best is None or quality > best[0]):
                best = (quality, index, Table(grid, row_number, columns))
    if best is None:
        raise UnreadableWorkbook("No cost table found. Use the template and keep its header row.")
    return best[1], best[2]


def _read_currency(table: Table, expected: str) -> Extracted[str]:
    """Looks beside a 'Currency' label first, then in the column headers, such as 'Material (USD)'."""
    field: Extracted[str] = Extracted()
    for r, row in enumerate(table.grid[: table.header_row]):
        for c, cell in enumerate(row):
            if isinstance(cell, str) and normalise(cell).startswith("currency"):
                beside = next((x for x in row[c + 1:] if x is not None), cell)
                if code := parse_currency(beside):
                    field = Extracted(value=code, confidence=1, header=cell.strip(), cell=f"{get_column_letter(c + 1)}{r + 1}")
    in_headers = {code for m in table.columns.values() if (code := parse_currency(m.header))}
    if field.value is None and len(in_headers) == 1:
        field = Extracted(value=in_headers.pop(), confidence=0.9, header="column headers")
    elif field.value and in_headers - {field.value}:
        field.confidence = 0.5
        field.flag("CURRENCY_CONFLICT", f"The currency cell says {field.value} but the column headers say {', '.join(sorted(in_headers))}")
    if field.value is None:
        field.flag("MISSING", "No currency found in the workbook")
    elif field.value != expected:
        field.flag("CURRENCY_MISMATCH", f"The workbook is in {field.value} but the RFQ asks for {expected}")
    return field


def _part_key(value: object) -> str:
    return re.sub(r"[^A-Z0-9]", "", str(value or "").upper())


def _read_line(table: Table, formulas: Grid, part_number: str) -> Line:
    part_column = table.columns["part_number"].column
    body = range(table.header_row + 1, len(table.grid))
    rows = [r for r in body if _part_key(table.grid[r][part_column]) == _part_key(part_number)]
    line = Line(partNumber=part_number, fields={})
    for name in COST_FIELDS:
        match = table.columns.get(name)
        field: Extracted[float] = Extracted()
        line.fields[name] = field
        if not rows:
            field.flag("MISSING", f"No row for part {part_number}")
            continue
        if match is None:
            field.flag("MISSING", f"No column recognised as {name}")
            continue
        r, c = rows[0], match.column
        raw, formula = table.grid[r][c], formulas[r][c]
        field.header, field.cell = match.header, f"{get_column_letter(c + 1)}{r + 1}"
        field.value, doubt = parse_amount(raw)
        if field.value is None:
            if raw is None and isinstance(formula, str) and formula.startswith("="):
                doubt = "The formula was never calculated. Open and save the file in Excel."
            field.flag("MISSING", doubt or "The cell is empty")
            continue
        field.confidence = match.confidence
        if doubt:
            field.confidence = min(field.confidence, 0.5)
            field.flag("AMBIGUOUS_NUMBER", doubt)
        if match.confidence < SURE:
            field.flag("UNSURE_COLUMN", f"Column '{match.header}' was taken to mean {name}")
        if field.value < 0:
            field.flag("NEGATIVE", "The amount is negative")
        if len(rows) > 1:
            field.flag("DUPLICATE_ROW", f"{part_number} appears on {len(rows)} rows. The first one was read.")
    return line


def _check_total(line: Line) -> None:
    total = line.fields["total"]
    parts = {name: line.fields[name].value for name in COMPONENTS}
    missing = [name for name, value in parts.items() if value is None]
    known = round(sum(v for v in parts.values() if v is not None), 4)

    if total.value is None:
        if not missing:
            total.flags[0].suggestion = known
        return
    # With gaps the sum cannot be checked in full, but known costs above the total are already wrong.
    difference = round(total.value - known, 4)
    if (not missing and abs(difference) > TOLERANCE) or (missing and difference < -TOLERANCE):
        total.confidence = min(total.confidence, 0.5)
        total.flag("TOTAL_MISMATCH", f"The costs add up to {known:.2f} but the total says {total.value:.2f}",
                   None if missing else known)
    elif len(missing) == 1:
        line.fields[missing[0]].flags[0].suggestion = max(difference, 0.0)
