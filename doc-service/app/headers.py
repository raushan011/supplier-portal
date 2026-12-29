"""Maps whatever a supplier called a column to one of our template fields."""
import re
from dataclasses import dataclass

from rapidfuzz import fuzz

COMPONENTS = ("material", "process", "overhead", "tooling", "logistics", "margin")
COST_FIELDS = (*COMPONENTS, "total")

# Names seen in practice. Anything else is compared with these by similarity.
ALIASES: dict[str, tuple[str, ...]] = {
    "part_number": ("part number", "part no", "part", "part ref", "ref no", "item number", "drawing number"),
    "material": ("material", "raw material", "material cost", "raw material cost"),
    "process": ("process", "process cost", "manufacturing process", "manufacturing cost", "processing", "conversion cost"),
    "overhead": ("overhead", "overheads", "sga", "sga overheads", "general overhead"),
    "tooling": ("tooling", "tool amortisation", "tool amortization", "tooling cost", "die cost"),
    "logistics": ("logistics", "freight", "freight packaging", "transport", "shipping", "logistics packaging"),
    "margin": ("margin", "profit", "profit margin", "markup"),
    "total": ("total unit price", "total", "unit price", "unit price total", "total price", "price per piece"),
}
SURE = 0.92  # below this the mapping is used but flagged
FLOOR = 0.74  # below this it is not a match at all


@dataclass(frozen=True)
class Match:
    column: int
    header: str
    confidence: float


def normalise(text: object) -> str:
    """'Raw Material Cost (EUR)' becomes 'raw material cost'."""
    lowered = re.sub(r"\([^)]*\b[a-z]{3}\b[^)]*\)$", "", str(text).lower().replace("&", ""))
    return " ".join(re.sub(r"[^a-z0-9 ]", " ", lowered).split())


def score(header: str, field: str) -> float:
    name = normalise(header)
    if not name or "%" in header:  # 'Margin %' is a rate, not an amount
        return 0.0
    return max(fuzz.token_sort_ratio(name, alias) for alias in ALIASES[field]) / 100


def map_headers(cells: list[object]) -> dict[str, Match]:
    """Best pairs first. Each column and each field is used at most once."""
    pairs = sorted(
        ((score(str(cell), field), field, column) for column, cell in enumerate(cells)
         if isinstance(cell, str) for field in ALIASES),
        key=lambda p: (-p[0], p[2]),
    )
    found: dict[str, Match] = {}
    used: set[int] = set()
    for value, field, column in pairs:
        if value < FLOOR:
            break
        if field not in found and column not in used:
            found[field] = Match(column, str(cells[column]).strip(), round(value, 2))
            used.add(column)
    return found
