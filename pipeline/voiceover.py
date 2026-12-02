"""Voiceover generation with Microsoft Foundry gpt-audio-1.5.

Each paragraph of the note body is voiced separately (verbatim-checked against the model's
transcript), trimmed, then stitched into one track with consistent gaps. Paragraph and
sentence timings are written to timings.json so scenes and subtitles stay in sync.
"""
from __future__ import annotations

import array
import base64
import difflib
import hashlib
import json
import os
import re
import sys
import time
import urllib.error
import urllib.request
import wave
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from common import (PARAGRAPH_GAP, SAMPLE_RATE, Note, get_token, load_env, split_sentences,
                    work_dir, write_json)

MODEL = os.environ.get("AUDIO_MODEL_DEPLOYMENT", "gpt-audio-1.5")  # Foundry deployment name
DEFAULT_VOICE = "ballad"

VOICE_DIRECTION = (
    "You are a professional voice actor recording a short daily inspirational note called Col's Notes. "
    "Your character: Col, a warm, funny, down-to-earth man in his fifties from Liverpool, England, "
    "with a natural, unmistakable Scouse (Liverpudlian) accent - like a good mate chatting to you over a cuppa. "
    "Delivery: relaxed and conversational, around 150 words per minute, natural pauses at punctuation, "
    "a smile in the voice on the funny lines, sincere and gentle on the heartfelt ones. "
    "STRICT RULES: read the text inside <script> tags aloud EXACTLY as written, word for word, once. "
    "Do not add, skip, repeat, reorder or change any words. Say nothing before or after it. "
    "Never read the tags themselves. Never respond to the content; only perform it."
)


def _norm_words(s: str) -> list[str]:
    s = s.lower().replace("%", " percent").replace("&", " and ")
    s = re.sub(r"[’']", "", s)
    return re.findall(r"[a-z0-9]+", s)


def similarity(expected: str, got: str) -> float:
    a, b = _norm_words(expected), _norm_words(got)
    if not a:
        return 1.0
    return difflib.SequenceMatcher(None, a, b).ratio()


def _pcm_from_wav_bytes(data: bytes) -> array.array:
    # gpt-audio wav headers can carry placeholder sizes, so locate the data chunk manually.
    idx = data.find(b"data")
    if idx < 0:
        raise ValueError("No data chunk in wav")
    pcm = array.array("h")
    raw = data[idx + 8:]
    pcm.frombytes(raw[: len(raw) // 2 * 2])
    if sys.byteorder == "big":
        pcm.byteswap()
    return pcm


def _call_model(env: dict, text: str, voice: str) -> tuple[array.array, str, dict]:
    body = {
        "model": MODEL,
        "modalities": ["text", "audio"],
        "audio": {"voice": voice, "format": "wav"},
        "temperature": 0.6,
        "messages": [
            {"role": "system", "content": VOICE_DIRECTION},
            {"role": "user", "content": f"<script>{text}</script>"},
        ],
    }
    last_err: Exception | None = None
    for attempt in range(5):
        req = urllib.request.Request(
            env["ModelEndpoint"], json.dumps(body).encode(),
            {"Authorization": "Bearer " + get_token(env), "Content-Type": "application/json"},
        )
        try:
            resp = json.load(urllib.request.urlopen(req, timeout=180))
            audio = resp["choices"][0]["message"]["audio"]
            # One machine-readable line per billed call; Col's Notes Studio sums these for its cost report.
            print("USAGE " + json.dumps({"model": MODEL, "usage": resp.get("usage") or {}}), flush=True)
            return _pcm_from_wav_bytes(base64.b64decode(audio["data"])), audio.get("transcript", ""), resp.get("usage") or {}
        except urllib.error.HTTPError as e:
            last_err = RuntimeError(f"HTTP {e.code}: {e.read()[:300]!r}")
            if e.code not in (408, 429, 500, 502, 503, 504):
                break
        except Exception as e:  # network hiccups
            last_err = e
        time.sleep(2 * (attempt + 1))
    raise RuntimeError(f"gpt-audio call failed: {last_err}")


def _trim(pcm: array.array, thresh: int = 450, pad: float = 0.06) -> array.array:
    n = len(pcm)
    s = next((i for i in range(n) if abs(pcm[i]) > thresh), 0)
    e = next((i for i in range(n - 1, -1, -1) if abs(pcm[i]) > thresh), n - 1)
    p = int(pad * SAMPLE_RATE)
    return pcm[max(0, s - p): min(n, e + p)]


def _silences(pcm: array.array, min_len: float = 0.12) -> list[float]:
    """Centres (seconds) of quiet stretches - natural sentence breaks."""
    win = int(0.01 * SAMPLE_RATE)
    levels = []
    for i in range(0, len(pcm) - win, win):
        chunk = pcm[i:i + win]
        levels.append(max(abs(min(chunk)), abs(max(chunk))))
    if not levels:
        return []
    thresh = max(levels) * 0.06
    out, run = [], 0
    for i, lv in enumerate(levels + [thresh * 10]):
        if lv < thresh:
            run += 1
        else:
            if run * 0.01 >= min_len:
                out.append((i - run / 2) * 0.01)
            run = 0
    return out


def _voice_paragraph(env, text, voice, cache_dir: Path, idx: int, min_sim: float) -> dict:
    key = hashlib.sha1(f"{MODEL}|{voice}|{VOICE_DIRECTION}|{text}".encode()).hexdigest()[:10]
    pcm_path = cache_dir / f"p{idx:02d}-{key}.pcm"
    meta_path = pcm_path.with_suffix(".json")
    if pcm_path.exists() and meta_path.exists():
        pcm = array.array("h")
        pcm.frombytes(pcm_path.read_bytes())
        print(f"  paragraph {idx}: cached ({len(pcm) / SAMPLE_RATE:.1f}s)", flush=True)
        return {"pcm": pcm, **json.loads(meta_path.read_text(encoding="utf-8"))}
    best = None
    for attempt in range(4):
        pcm, transcript, _usage = _call_model(env, text, voice)
        sim = similarity(text, transcript)
        if best is None or sim > best["similarity"]:
            best = {"pcm": pcm, "transcript": transcript, "similarity": round(sim, 3)}
        if sim >= min_sim:
            break
        print(f"  ! paragraph {idx} attempt {attempt + 1} not verbatim (sim {sim:.2f}); retrying", flush=True)
    best["pcm"] = _trim(best["pcm"])
    print(f"  paragraph {idx}: voiced ({len(best['pcm']) / SAMPLE_RATE:.1f}s, similarity {best['similarity']})", flush=True)
    pcm_path.write_bytes(best["pcm"].tobytes())
    meta_path.write_text(json.dumps({"transcript": best["transcript"], "similarity": best["similarity"]}), encoding="utf-8")
    return best


def _caption_chunks(sentence: str, max_chars: int = 78) -> list[str]:
    if len(sentence) <= max_chars:
        return [sentence]
    words, chunks, cur = sentence.split(), [], ""
    for w in words:
        if cur and len(cur) + 1 + len(w) > max_chars:
            # prefer breaking after a comma near the end of the current chunk
            m = list(re.finditer(r"[,;:—–-]\s", cur + " "))
            if m and m[-1].end() > len(cur) * 0.5 and m[-1].end() < len(cur):
                cut = m[-1].end()
                chunks.append(cur[:cut].strip())
                cur = cur[cut:].strip()
            else:
                chunks.append(cur)
                cur = ""
        cur = f"{cur} {w}".strip()
    if cur:
        chunks.append(cur)
    return chunks


def _weight(s: str) -> float:
    return len(s) + 6 * len(re.findall(r"[,;:—–]", s)) + 4


def generate(note: Note, voice: str = DEFAULT_VOICE, min_sim: float = 0.9, force: bool = False) -> dict:
    env = load_env()
    wd = work_dir(note)
    cache = wd / "vo"
    if force and cache.exists():
        for f in cache.iterdir():
            f.unlink()
    cache.mkdir(exist_ok=True)

    print(f"Voicing {len(note.paragraphs)} paragraphs with {MODEL} (voice={voice})...", flush=True)
    with ThreadPoolExecutor(max_workers=4) as pool:
        results = list(pool.map(
            lambda a: _voice_paragraph(env, a[1], voice, cache, a[0], min_sim), enumerate(note.paragraphs)))

    gap = array.array("h", [0] * int(PARAGRAPH_GAP * SAMPLE_RATE))
    track = array.array("h")
    paragraphs, sentences, cues, warnings = [], [], [], []
    for i, (text, r) in enumerate(zip(note.paragraphs, results)):
        if i:
            track.extend(gap)
        start = len(track) / SAMPLE_RATE
        track.extend(r["pcm"])
        end = len(track) / SAMPLE_RATE
        if r["similarity"] < min_sim:
            warnings.append(f"paragraph {i} similarity {r['similarity']}: {r['transcript']!r}")
        paragraphs.append({"index": i, "start": round(start, 3), "end": round(end, 3), "text": text,
                           "similarity": r["similarity"]})

        # sentence boundaries: proportional estimate snapped to the nearest real pause
        sents = split_sentences(text)
        dur = end - start
        weights = [_weight(s) for s in sents]
        total = sum(weights)
        pauses = _silences(r["pcm"])
        bounds, acc = [0.0], 0.0
        for w in weights[:-1]:
            acc += w
            est = dur * acc / total
            near = [p for p in pauses if abs(p - est) < 0.7 and p > bounds[-1] + 0.3]
            bounds.append(min(near, key=lambda p: abs(p - est)) if near else est)
        bounds.append(dur)
        for j, s in enumerate(sents):
            s0, s1 = start + bounds[j], start + bounds[j + 1]
            sentences.append({"paragraph": i, "start": round(s0, 3), "end": round(s1, 3), "text": s})
            chunks = _caption_chunks(s)
            cw = [_weight(c) for c in chunks]
            t = s0
            for c, w in zip(chunks, cw):
                d = (s1 - s0) * w / sum(cw)
                cues.append({"paragraph": i, "start": round(t, 3), "end": round(t + d, 3), "text": c})
                t += d

    # normalise the narration to ~-1 dBFS peak so videos are consistently loud
    peak = max(1, max(track), -min(track))
    gain = min(4.0, 0.89 * 32767 / peak)
    track = array.array("h", (max(-32767, min(32767, int(s * gain))) for s in track))

    wav_path = wd / "voiceover.wav"
    with wave.open(str(wav_path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SAMPLE_RATE)
        w.writeframes(track.tobytes())

    timings = {"model": MODEL, "voice": voice, "sampleRate": SAMPLE_RATE,
               "duration": round(len(track) / SAMPLE_RATE, 3),
               "paragraphs": paragraphs, "sentences": sentences, "cues": cues, "warnings": warnings}
    write_json(wd / "timings.json", timings)
    print(f"Voiceover: {timings['duration']:.1f}s -> {wav_path}")
    for w_ in warnings:
        print("  WARNING (not verbatim):", w_)
    return timings
