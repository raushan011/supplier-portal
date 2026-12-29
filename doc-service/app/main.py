import json
from typing import Annotated

from fastapi import FastAPI, File, Form, HTTPException, UploadFile

from .extract import UnreadableWorkbook, extract
from .models import Extraction

app = FastAPI(title="Document service")


@app.get("/health")
def health() -> dict[str, bool]:
    return {"ok": True}


# A plain `def`, so FastAPI runs the CPU-bound parsing in a thread and /health stays responsive.
@app.post("/extract")
def extract_workbook(
    file: Annotated[UploadFile, File()], currency: Annotated[str, Form()], part_numbers: Annotated[str, Form()],
) -> Extraction:
    try:
        return extract(file.file.read(), currency, json.loads(part_numbers))
    except UnreadableWorkbook as error:
        raise HTTPException(status_code=422, detail=str(error)) from error
