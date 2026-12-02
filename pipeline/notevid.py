"""Col's Notes video pipeline CLI.

    python pipeline/notevid.py brief    <note>   # story brief: paragraphs + sentence indices
    python pipeline/notevid.py voice    <note>   # gpt-audio-1.5 voiceover + timings (cached)
    python pipeline/notevid.py validate <note>   # check storyboards/<note>.storyboard.json
    python pipeline/notevid.py stills   <note>   # QA PNG frames for every scene -> work/<note>/stills
    python pipeline/notevid.py render   <note>   # final MP4 + SRT + VTT -> notesvids/
    python pipeline/notevid.py all      <note>   # voice + validate + render

<note> can be a path (notes/note.113026.md), a stem (note.113026) or an id (113026).
"""
from __future__ import annotations

import argparse
import json
import shutil
import subprocess
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).parent))

from common import (FPS, INTRO_SECONDS, OUT_DIR, OUTRO_SECONDS, ROOT, TAIL_SECONDS, VIDEO_DIR,  # noqa: E402
                    parse_note, read_json, resolve_note, work_dir, write_json)
import storyboard as sbmod  # noqa: E402
import voiceover  # noqa: E402
from music import build_music  # noqa: E402


def _ts(t: float, sep: str) -> str:
    ms = int(round(t * 1000))
    h, ms = divmod(ms, 3600000)
    m, ms = divmod(ms, 60000)
    s, ms = divmod(ms, 1000)
    return f"{h:02d}:{m:02d}:{s:02d}{sep}{ms:03d}"


def write_subtitles(stem: str, timings: dict, offset: float) -> list[Path]:
    srt, vtt = [], ["WEBVTT", ""]
    for i, c in enumerate(timings["cues"], 1):
        a, b = c["start"] + offset, c["end"] + offset
        srt += [str(i), f"{_ts(a, ',')} --> {_ts(b, ',')}", c["text"], ""]
        vtt += [f"{_ts(a, '.')} --> {_ts(b, '.')}", c["text"], ""]
    OUT_DIR.mkdir(exist_ok=True)
    p1, p2 = OUT_DIR / f"{stem}.srt", OUT_DIR / f"{stem}.vtt"
    p1.write_text("\n".join(srt), encoding="utf-8")
    p2.write_text("\n".join(vtt), encoding="utf-8")
    return [p1, p2]


def ensure_voice(note, args) -> dict:
    tpath = work_dir(note) / "timings.json"
    if tpath.exists() and not getattr(args, "force_voice", False):
        t = read_json(tpath)
        if [p["text"] for p in t["paragraphs"]] == note.paragraphs and t["voice"] == args.voice:
            return t
    return voiceover.generate(note, voice=args.voice, force=getattr(args, "force_voice", False))


def load_storyboard(note, strict=True) -> dict:
    path = sbmod.storyboard_path(note)
    if not path.exists():
        raise SystemExit(f"No storyboard at {path}. Run `brief` and author it first (see note-storyboard skill).")
    sb = read_json(path)
    errors, warnings = sbmod.validate(note, sb)
    for w in warnings:
        print("  warn:", w)
    if errors:
        print(f"Storyboard {path.name} has {len(errors)} error(s):")
        for e in errors:
            print("  ERROR:", e)
        if strict:
            raise SystemExit(1)
    return sb


def build_props(note, sb, timings, music: bool) -> tuple[Path, Path]:
    wd = work_dir(note)
    public = wd / "public"
    public.mkdir(exist_ok=True)
    shutil.copyfile(wd / "voiceover.wav", public / "voiceover.wav")
    voice_end = INTRO_SECONDS + timings["duration"]
    total = voice_end + TAIL_SECONDS + OUTRO_SECONDS
    if music:
        mpath = public / "music.wav"
        stamp = wd / "music.stamp"
        key = f"{total:.3f}|{INTRO_SECONDS}|{voice_end:.3f}"
        if not mpath.exists() or not stamp.exists() or stamp.read_text() != key:
            print("Composing music bed...", flush=True)
            build_music(mpath, total, INTRO_SECONDS, INTRO_SECONDS, voice_end)
            stamp.write_text(key)
    sents = sbmod.sentence_index(note)
    scenes = []
    for sc in sb["scenes"]:
        sc = dict(sc)
        sc["sentenceIndices"] = sbmod.scene_sentences(sc, sents)
        scenes.append(sc)
    props = {
        "fps": FPS,
        "introSeconds": INTRO_SECONDS,
        "outroSeconds": OUTRO_SECONDS,
        "tailSeconds": TAIL_SECONDS,
        "voiceFile": "voiceover.wav",
        "musicFile": "music.wav" if music else None,
        "storyboard": {**sb, "scenes": scenes, "title": note.title, "date": note.date},
        "timings": {k: timings[k] for k in ("duration", "paragraphs", "sentences", "cues")},
    }
    ppath = wd / "props.json"
    write_json(ppath, props)
    return ppath, public


def run_node(args: list[str]) -> None:
    cmd = ["node", str(VIDEO_DIR / "scripts" / "render.mjs"), *args]
    r = subprocess.run(cmd, cwd=VIDEO_DIR)
    if r.returncode:
        raise SystemExit(r.returncode)


def scene_mid_frames(note, sb, timings) -> list[int]:
    sents = sbmod.sentence_index(note)
    frames = [int(FPS * 1.6), int(FPS * 4.7), int(FPS * (INTRO_SECONDS - 0.25))]
    for sc in sb["scenes"]:
        idx = sbmod.scene_sentences(sc, sents)
        a = timings["sentences"][idx[0]]["start"]
        b = timings["sentences"][idx[-1]]["end"]
        frames.append(int(FPS * (INTRO_SECONDS + a + (b - a) * 0.6)))
    total = INTRO_SECONDS + timings["duration"] + TAIL_SECONDS + OUTRO_SECONDS
    frames.append(int(FPS * (total - 2.0)))
    return frames


def contact_sheet(folder: Path) -> Path | None:
    """Tile every still into one image so a reviewer can check the whole video at a glance."""
    try:
        from PIL import Image
    except ImportError:
        print("  (pip install pillow to also get a contact sheet)")
        return None
    files = sorted(folder.glob("frame-*.png"))
    if not files:
        return None
    w, h, cols = 640, 360, 3
    rows = (len(files) + cols - 1) // cols
    sheet = Image.new("RGB", (w * cols, h * rows), "black")
    for i, f in enumerate(files):
        sheet.paste(Image.open(f).convert("RGB").resize((w, h)), ((i % cols) * w, (i // cols) * h))
    path = folder / "contact.png"
    sheet.save(path)
    return path


def main() -> None:
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["brief", "voice", "validate", "stills", "render", "all"])
    ap.add_argument("note")
    ap.add_argument("--voice", default=voiceover.DEFAULT_VOICE, help="gpt-audio voice (default: ballad)")
    ap.add_argument("--force-voice", action="store_true", help="regenerate voiceover even if cached")
    ap.add_argument("--no-music", action="store_true", help="omit the procedural music bed")
    ap.add_argument("--frames", help="comma-separated frame numbers for `stills`")
    ap.add_argument("--draft", action="store_true", help="fast half-resolution render")
    ap.add_argument("--json", action="store_true", help="`validate`: print {valid, errors, warnings} as JSON")
    args = ap.parse_args()

    note = parse_note(resolve_note(args.note))

    if args.command == "brief":
        b = sbmod.brief(note)
        write_json(work_dir(note) / "brief.json", b)
        print(json.dumps(b, indent=2, ensure_ascii=False))
        return

    if args.command == "voice":
        ensure_voice(note, args)
        return

    if args.command == "validate":
        if args.json:
            # Machine-readable result for Col's Notes Studio: always exit 0 with {valid, errors, warnings}.
            path = sbmod.storyboard_path(note)
            if not path.exists():
                print(json.dumps({"valid": False, "errors": [f"No storyboard at {path.name}"], "warnings": []}))
                return
            try:
                sb = read_json(path)
            except ValueError as e:
                print(json.dumps({"valid": False, "errors": [f"Invalid JSON: {e}"], "warnings": []}))
                return
            errors, warnings = sbmod.validate(note, sb)
            tpath = work_dir(note) / "timings.json"
            if not errors and tpath.exists():
                warnings += sbmod.check_durations(sb, note, read_json(tpath))
            print(json.dumps({"valid": not errors, "errors": errors, "warnings": warnings}, ensure_ascii=False))
            return
        sb = load_storyboard(note)
        tpath = work_dir(note) / "timings.json"
        if tpath.exists():
            for w in sbmod.check_durations(sb, note, read_json(tpath)):
                print("  warn:", w)
        print("Storyboard OK")
        return

    sb = load_storyboard(note)
    timings = ensure_voice(note, args)
    for w in sbmod.check_durations(sb, note, timings):
        print("  warn:", w)
    props, public = build_props(note, sb, timings, music=not args.no_music)

    if args.command == "stills":
        frames = args.frames or ",".join(map(str, scene_mid_frames(note, sb, timings)))
        out = work_dir(note) / "stills"
        if out.exists():
            shutil.rmtree(out)
        run_node(["--props", str(props), "--public", str(public), "--stills", str(out), "--frames", frames])
        sheet = contact_sheet(out)
        print(f"Stills -> {out}" + (f"\nContact sheet -> {sheet}" if sheet else ""))
        return

    OUT_DIR.mkdir(exist_ok=True)
    mp4 = OUT_DIR / f"{note.stem}.mp4"
    node_args = ["--props", str(props), "--public", str(public), "--out", str(mp4)]
    if args.draft:
        node_args.append("--draft")
    run_node(node_args)
    subs = write_subtitles(note.stem, timings, INTRO_SECONDS)
    print("Done:")
    for p in [mp4, *subs]:
        print("  ", p)


if __name__ == "__main__":
    main()
