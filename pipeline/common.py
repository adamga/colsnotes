"""Shared helpers for the Col's Notes video pipeline."""
from __future__ import annotations

import json
import os
import re
import time
import urllib.parse
import urllib.request
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
# COLSNOTES_DATA_DIR relocates all writable pipeline data (Col's Notes Studio uses its own data folder);
# by default everything stays in the repo as before.
DATA_ROOT = Path(os.environ["COLSNOTES_DATA_DIR"]) if os.environ.get("COLSNOTES_DATA_DIR") else ROOT
NOTES_DIR = DATA_ROOT / "notes"
STORYBOARD_DIR = DATA_ROOT / "storyboards"
WORK_DIR = DATA_ROOT / "work"
OUT_DIR = DATA_ROOT / "notesvids"
VIDEO_DIR = ROOT / "video"

FPS = 30
INTRO_SECONDS = 6.0
OUTRO_SECONDS = 5.0
TAIL_SECONDS = 0.8  # breathing room after the last spoken word before the outro
PARAGRAPH_GAP = 0.45  # silence inserted between paragraphs
SAMPLE_RATE = 24000


def load_env() -> dict[str, str]:
    """Settings from the repo-root .env, overridden by process environment variables
    (Col's Notes Studio passes ModelEndpoint / AUDIO_ACCESS_TOKEN this way)."""
    env: dict[str, str] = {}
    path = ROOT / ".env"
    if path.exists():
        for line in path.read_text(encoding="utf-8").splitlines():
            line = line.strip()
            if line and not line.startswith("#") and "=" in line:
                k, v = line.split("=", 1)
                env[k.strip()] = v.strip().strip('"').strip("'")
    for k in ("ModelEndpoint", "AuthMode", "SPTenantId", "SPClientId", "SPClientSecret", "AUDIO_ACCESS_TOKEN"):
        if os.environ.get(k):
            env[k] = os.environ[k]
    if not env.get("ModelEndpoint"):
        raise SystemExit(f"Missing ModelEndpoint: set it in {path} or the environment")
    return env


_token_cache: dict[str, tuple[str, float]] = {}


def _az_cli_token(env: dict[str, str]) -> tuple[str, float]:
    """Token for the user signed in with `az login` (AuthMode=azcli)."""
    import shutil
    import subprocess
    az = shutil.which("az") or shutil.which("az.cmd")
    if not az:
        raise SystemExit("AuthMode is azcli but the Azure CLI (az) is not installed")
    cmd = [az, "account", "get-access-token", "--resource", "https://cognitiveservices.azure.com", "-o", "json"]
    if env.get("SPTenantId"):
        cmd += ["--tenant", env["SPTenantId"]]
    proc = subprocess.run(cmd, capture_output=True, text=True, timeout=120)
    if proc.returncode != 0:
        raise SystemExit(f"az login token failed (run `az login`): {proc.stderr.strip().splitlines()[-1:]}")
    resp = json.loads(proc.stdout)
    return resp["accessToken"], float(resp.get("expires_on") or time.time() + 3000)


def get_token(env: dict[str, str]) -> str:
    """Entra ID token for the gpt-audio endpoint: a caller-supplied AUDIO_ACCESS_TOKEN, else
    per AuthMode - service principal client credentials (default when SP keys are set) or `az login`."""
    if env.get("AUDIO_ACCESS_TOKEN"):
        return env["AUDIO_ACCESS_TOKEN"]
    cached = _token_cache.get("t")
    if cached and cached[1] > time.time() + 120:
        return cached[0]
    has_sp = all(env.get(k) for k in ("SPTenantId", "SPClientId", "SPClientSecret"))
    mode = env.get("AuthMode") or ("serviceprincipal" if has_sp else "azcli")
    if mode == "azcli":
        _token_cache["t"] = _az_cli_token(env)
        return _token_cache["t"][0]
    if not has_sp:
        raise SystemExit("AuthMode is serviceprincipal but SPTenantId / SPClientId / SPClientSecret are not all set")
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
