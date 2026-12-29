"""Reads money amounts typed by people in different countries."""
import re

SYMBOLS = {"€": "EUR", "$": "USD", "¥": "JPY", "₹": "INR"}
CODES = {"EUR", "USD", "JPY", "INR", "CNY", "GBP", "PLN", "MXN"}
WORDS = {"EURO": "EUR", "EUROS": "EUR", "DOLLAR": "USD", "DOLLARS": "USD", "YEN": "JPY", "RUPEES": "INR", "RMB": "CNY"}


def parse_amount(raw: object) -> tuple[float | None, str | None]:
    """Returns (value, doubt). A value of None means there is no usable number."""
    if raw is None or isinstance(raw, bool) or (isinstance(raw, str) and not raw.strip()):
        return None, None
    if isinstance(raw, (int, float)):
        return float(raw), None
    text = re.sub(r"[^\d.,\-]", "", str(raw))
    if not re.search(r"\d", text) or re.search(r"\d\s*[-/]\s*\d", str(raw)):
        return None, f"The cell says '{raw}', which is not a number"
    doubt = None
    comma, dot = text.rfind(","), text.rfind(".")
    if comma >= 0 and dot >= 0:  # the last separator is the decimal one
        text = text.replace(".", "").replace(",", ".") if comma > dot else text.replace(",", "")
    elif comma >= 0 or dot >= 0:
        mark = "," if comma >= 0 else "."
        head, _, tail = text.rpartition(mark)
        if mark in head:  # 1,234,567
            text = text.replace(mark, "")
        elif mark == "," and len(tail) == 3:
            text = text.replace(",", "")
            doubt = f"'{raw}' could mean {text} or {head}.{tail}"
        else:
            text = text.replace(",", ".")
    try:
        return float(text), doubt or None
    except ValueError:
        return None, f"The cell says '{raw}', which is not a number"


def parse_currency(raw: object) -> str | None:
    text = str(raw or "").upper()
    for symbol, code in SYMBOLS.items():
        if symbol in text:
            return code
    for word in re.findall(r"[A-Z]+", text):
        if word in CODES or word in WORDS:
            return WORDS.get(word, word)
    return None
