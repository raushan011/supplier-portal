"""The reply sent to the Express API, which checks it again on arrival."""
from typing import Generic, TypeVar

from pydantic import BaseModel, Field

T = TypeVar("T")


class Flag(BaseModel):
    code: str
    message: str
    suggestion: float | None = None


class Extracted(BaseModel, Generic[T]):
    value: T | None = None
    confidence: float = 0
    header: str | None = None
    cell: str | None = None
    flags: list[Flag] = Field(default_factory=list)

    def flag(self, code: str, message: str, suggestion: float | None = None) -> None:
        self.flags.append(Flag(code=code, message=message, suggestion=suggestion))


class Line(BaseModel):
    partNumber: str
    fields: dict[str, Extracted[float]]


class Extraction(BaseModel):
    currency: Extracted[str]
    lines: list[Line]
