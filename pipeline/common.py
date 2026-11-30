"""Shared helpers for the Col's Notes video pipeline."""
from __future__ import annotations

import json
import re
import time
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
NOTES_DIR = ROOT / "notes"
STORYBOARD_DIR = ROOT / "storyboards"
WORK_DIR = ROOT / "work"
OUT_DIR = ROOT / "notesvids"
VIDEO_DIR = ROOT / "video"

FPS = 30
INTRO_SECONDS = 6.0
OUTRO_SECONDS = 5.0
TAIL_SECONDS = 0.8  # breathing room after the last spoken word before the outro
PARAGRAPH_GAP = 0.45  # silence inserted between paragraphs
SAMPLE_RATE = 24000


def load_env() -> dict[str, str]:
    env: dict[str, str] = {}
    path = ROOT / ".env"
    if not path.exists():
        raise SystemExit(f"Missing {path}")
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if line and not line.startswith("#") and "=" in line:
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    return env


_token_cache: dict[str, tuple[str, float]] = {}


def get_token(env: dict[str, str]) -> str:
    """Entra ID client-credentials token for Azure AI (Foundry) using the SP in .env."""
    cached = _token_cache.get("t")
    if cached and cached[1] > time.time() + 120:
        return cached[0]
    data = urllib.parse.urlencode({
        "grant_type": "client_credentials",
        "client_id": env["SPClientId"],
        "client_secret": env["SPClientSecret"],
        "scope": "https://cognitiveservices.azure.com/.default",
    }).encode()
    url = f"https://login.microsoftonline.com/{env['SPTenantId']}/oauth2/v2.0/token"
    resp = json.load(urllib.request.urlopen(url, data, timeout=60))
    _token_cache["t"] = (resp["access_token"], time.time() + int(resp.get("expires_in", 3600)))
    return resp["access_token"]


@dataclass
class Note:
    path: Path
    stem: str  # e.g. note.113026
    note_id: str  # e.g. 113026
    title: str
    date: str
    paragraphs: list[str]


def resolve_note(arg: str) -> Path:
    p = Path(arg)
    candidates = [p, ROOT / p, NOTES_DIR / p, NOTES_DIR / f"{arg}.md", NOTES_DIR / f"note.{arg}.md"]
    for c in candidates:
        if c.is_file():
            return c.resolve()
    raise SystemExit(f"Note not found: {arg}")


def parse_note(path: Path) -> Note:
    text = path.read_text(encoding="utf-8")
    title = date = ""
    paragraphs: list[str] = []
    for block in re.split(r"\n\s*\n", text):
        block = block.strip()
        if not block:
            continue
        if block.startswith("### ") and not date:
            date = block[4:].strip()
        elif block.startswith("## ") and not title:
            title = block[3:].strip()
        else:
            paragraphs.append(" ".join(l.strip() for l in block.splitlines()))
    stem = path.stem
    return Note(path, stem, stem.split(".", 1)[-1], title, date, paragraphs)


_TITLE_ABBREV = re.compile(r"\b(?:Mr|Mrs|Ms|Dr|St|P\.S|No)\.$")


def split_sentences(paragraph: str) -> list[str]:
    """Split on sentence-ending punctuation, never before a lowercase word (handles a.m., e.g. ...)."""
    out: list[str] = []
    start = 0
    for m in re.finditer(r"[.!?…]+[\"”’')\]]*(?=\s+|$)", paragraph):
        rest = paragraph[m.end():].lstrip()
        if rest and (rest[0].islower() or _TITLE_ABBREV.search(paragraph[start:m.end()])):
            continue
        out.append(paragraph[start:m.end()].strip())
        start = m.end()
    if paragraph[start:].strip():
        out.append(paragraph[start:].strip())
    return [s for s in out if s]


def work_dir(note: Note) -> Path:
    d = WORK_DIR / note.stem
    d.mkdir(parents=True, exist_ok=True)
    return d


def write_json(path: Path, data) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")


def read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))
