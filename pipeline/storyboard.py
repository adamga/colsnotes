"""Storyboard brief generation and validation."""
from __future__ import annotations

from pathlib import Path

from common import STORYBOARD_DIR, VIDEO_DIR, Note, read_json, split_sentences

VOCAB = read_json(VIDEO_DIR / "src" / "vocab.json")


def sentence_index(note: Note) -> list[dict]:
    out = []
    for p, text in enumerate(note.paragraphs):
        for s in split_sentences(text):
            out.append({"index": len(out), "paragraph": p, "text": s})
    return out


def storyboard_path(note: Note) -> Path:
    return STORYBOARD_DIR / f"{note.stem}.storyboard.json"


def brief(note: Note) -> dict:
    sents = sentence_index(note)
    words = sum(len(p.split()) for p in note.paragraphs)
    return {
        "noteId": note.note_id,
        "stem": note.stem,
        "title": note.title,
        "date": note.date,
        "wordCount": words,
        "estimatedVoiceSeconds": round(words / 150 * 60, 1),
        "storyboardPath": str(storyboard_path(note).relative_to(STORYBOARD_DIR.parent)).replace("\\", "/"),
        "paragraphs": [
            {"index": i, "sentences": [s["index"] for s in sents if s["paragraph"] == i], "text": t}
            for i, t in enumerate(note.paragraphs)
        ],
        "sentences": sents,
    }


def scene_sentences(scene: dict, sents: list[dict]) -> list[int]:
    if "sentences" in scene:
        return list(scene["sentences"])
    return [s["index"] for s in sents if s["paragraph"] in scene.get("paragraphs", [])]


def validate(note: Note, sb: dict) -> tuple[list[str], list[str]]:
    errors: list[str] = []
    warnings: list[str] = []
    sents = sentence_index(note)
    lim = VOCAB["limits"]

    def chk01(v, where):
        if not isinstance(v, (int, float)) or not 0 <= v <= 1:
            errors.append(f"{where}: must be a number 0..1 (got {v!r})")

    if str(sb.get("noteId")) != note.note_id:
        errors.append(f"noteId must be '{note.note_id}'")
    cast = sb.get("cast") or {}
    if not cast:
        errors.append("cast is empty - define at least one character")
    for cid, c in cast.items():
        for key, allowed in (("hairStyle", "hairStyles"), ("accessory", "accessories"), ("build", "builds")):
            if key in c and c[key] not in VOCAB[allowed]:
                errors.append(f"cast.{cid}.{key} '{c[key]}' not in {VOCAB[allowed]}")
    scenes = sb.get("scenes") or []
    if not scenes:
        errors.append("no scenes")

    covered: list[int] = []
    for si, sc in enumerate(scenes):
        w = f"scenes[{si}]"
        if ("sentences" in sc) == ("paragraphs" in sc):
            errors.append(f"{w}: use exactly one of 'paragraphs' or 'sentences'")
        idx = scene_sentences(sc, sents)
        if not idx:
            errors.append(f"{w}: covers no sentences")
        covered.extend(idx)
        bg = (sc.get("background") or {}).get("preset")
        if bg not in VOCAB["backgrounds"]:
            errors.append(f"{w}.background.preset '{bg}' not in {list(VOCAB['backgrounds'])}")
        if sc.get("transition", "fade") not in VOCAB["transitions"]:
            errors.append(f"{w}.transition '{sc.get('transition')}' not in {VOCAB['transitions']}")
        actors = sc.get("actors") or []
        props = sc.get("props") or []
        graphics = sc.get("graphics") or []
        if len(actors) > lim["maxActors"]:
            errors.append(f"{w}: too many actors ({len(actors)} > {lim['maxActors']})")
        if len(props) > lim["maxProps"]:
            errors.append(f"{w}: too many props ({len(props)} > {lim['maxProps']})")
        if len(graphics) > lim["maxGraphics"]:
            errors.append(f"{w}: too many graphics ({len(graphics)} > {lim['maxGraphics']})")
        if not actors and not props and not graphics and not sc.get("kinetic"):
            warnings.append(f"{w}: empty scene - add characters, props or graphics")
        for ai, a in enumerate(actors):
            aw = f"{w}.actors[{ai}]"
            if a.get("id") not in cast:
                errors.append(f"{aw}.id '{a.get('id')}' not in cast")
            chk01(a.get("x"), f"{aw}.x")
            if "y" in a:
                chk01(a["y"], f"{aw}.y")
            for st in [a] + list(a.get("changes") or []):
                if "pose" in st and st["pose"] not in VOCAB["poses"]:
                    errors.append(f"{aw}: pose '{st['pose']}' not in {VOCAB['poses']}")
                if "expression" in st and st["expression"] not in VOCAB["expressions"]:
                    errors.append(f"{aw}: expression '{st['expression']}' not in {VOCAB['expressions']}")
                for k in ("speech", "thought"):
                    if st.get(k) and len(st[k]) > lim["maxSpeechChars"]:
                        errors.append(f"{aw}: {k} too long (> {lim['maxSpeechChars']} chars): {st[k]!r}")
                if "at" in st:
                    chk01(st["at"], f"{aw}.at")
            if a.get("enter", "pop") not in VOCAB["enters"]:
                errors.append(f"{aw}.enter '{a.get('enter')}' not in {VOCAB['enters']}")
            if "moveTo" in a:
                chk01(a["moveTo"].get("x"), f"{aw}.moveTo.x")
            if "until" in a:
                chk01(a["until"], f"{aw}.until")
        for pi, p in enumerate(props):
            pw = f"{w}.props[{pi}]"
            if not p.get("emoji"):
                errors.append(f"{pw}: missing emoji")
            chk01(p.get("x"), f"{pw}.x")
            chk01(p.get("y"), f"{pw}.y")
            if p.get("anim", "none") not in VOCAB["propAnims"]:
                errors.append(f"{pw}.anim '{p.get('anim')}' not in {VOCAB['propAnims']}")
            for key in ("at", "until"):
                if key in p:
                    chk01(p[key], f"{pw}.{key}")
        for gi, g in enumerate(graphics):
            gw = f"{w}.graphics[{gi}]"
            t = g.get("type")
            if t not in VOCAB["graphics"]:
                errors.append(f"{gw}.type '{t}' not in {list(VOCAB['graphics'])}")
                continue
            for req in VOCAB["graphics"][t]:
                if not g.get(req):
                    errors.append(f"{gw}: '{t}' requires '{req}'")
            for key in ("x", "y", "at", "until"):
                if key in g:
                    chk01(g[key], f"{gw}.{key}")
        k = sc.get("kinetic")
        if k:
            if not k.get("text"):
                errors.append(f"{w}.kinetic.text missing")
            elif len(k["text"]) > lim["maxKineticChars"]:
                errors.append(f"{w}.kinetic.text too long (> {lim['maxKineticChars']}): {k['text']!r}")
            if k.get("style", "pop") not in VOCAB["kineticStyles"]:
                errors.append(f"{w}.kinetic.style '{k.get('style')}' not in {VOCAB['kineticStyles']}")

    expected = list(range(len(sents)))
    if covered != expected:
        missing = sorted(set(expected) - set(covered))
        dup = sorted({i for i in covered if covered.count(i) > 1})
        errors.append(
            "scenes must cover every sentence exactly once, in order "
            f"(missing={missing}, duplicated={dup}, order={covered})")

    bgs = [(s.get("background") or {}).get("preset") for s in scenes]
    if len(scenes) >= 6 and len(set(bgs)) < 4:
        warnings.append("low visual variety: use at least 4 different backgrounds")
    for i in range(1, len(bgs)):
        if bgs[i] == bgs[i - 1] and scenes[i].get("transition") in (None, "fade"):
            warnings.append(f"scenes[{i}] repeats the previous background with a plain fade - vary it")
    return errors, warnings


def check_durations(sb: dict, note: Note, timings: dict) -> list[str]:
    sents = timings["sentences"]
    warns = []
    for si, sc in enumerate(sb["scenes"]):
        idx = scene_sentences(sc, sentence_index(note))
        if not idx:
            continue
        d = sents[idx[-1]]["end"] - sents[idx[0]]["start"]
        beats = {0.0}
        for coll in ("actors", "props", "graphics"):
            for el in sc.get(coll) or []:
                beats.update(float(el[k]) for k in ("at", "until") if k in el)
                beats.update(float(ch.get("at", 0)) for ch in el.get("changes") or [])
        if sc.get("kinetic"):
            beats.add(float(sc["kinetic"].get("at", 0.08)))
        if d > 12 and len(beats) < d / 5:
            warns.append(f"scenes[{si}] lasts {d:.1f}s with only {len(beats)} beat(s) - split it (use 'sentences') "
                         "or add timed 'changes'/'at'/'until' beats (aim for something new every ~4s)")
        if d < 2.0:
            warns.append(f"scenes[{si}] lasts only {d:.1f}s - merge with a neighbour")
    return warns
