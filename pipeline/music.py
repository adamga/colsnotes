"""Procedural, royalty-free music bed: bright sunrise chime, warm pad + gentle plucks, outro chime.

Pure Python (no numpy). A seamless 10-second loop is synthesised once and tiled under the voice.
"""
from __future__ import annotations

import array
import math
import random
import wave
from pathlib import Path

SR = 24000
BEAT = 0.625  # 96 BPM
CHORD_LEN = 4 * BEAT
# Cmaj9 -> Am7 -> Fmaj7 -> G6 (feel-good, morning)
CHORDS = [[48, 55, 64, 71, 74], [45, 52, 60, 67, 71], [41, 48, 57, 64, 67], [43, 50, 59, 64, 69]]
ARP = [0, 2, 3, 2, 4, 3, 2, 3]  # indices into chord tones for 8th-note plucks


def hz(m: int) -> float:
    return 440.0 * 2 ** ((m - 69) / 12)


def _add_tone(buf, start, dur, freq, amp, attack, release, harmonics=((1, 1.0),), detune=0.0, wrap=False):
    n = len(buf)
    s0 = int(start * SR)
    total = int((dur + release) * SR)
    a = max(1, int(attack * SR))
    rel_start = int(dur * SR)
    two_pi = 2 * math.pi
    for i in range(total):
        idx = s0 + i
        if idx >= n:
            if not wrap:
                break
            idx %= n
        if i < a:
            env = i / a
        elif i < rel_start:
            env = 1.0
        else:
            env = max(0.0, 1 - (i - rel_start) / (release * SR))
        t = i / SR
        v = 0.0
        for h, ha in harmonics:
            v += ha * math.sin(two_pi * freq * h * (1 + detune) * t)
        buf[idx] += amp * env * v


def _bell(buf, start, freq, amp, decay=1.6):
    s0 = int(start * SR)
    for i in range(int(decay * 3 * SR)):
        idx = s0 + i
        if idx >= len(buf):
            break
        t = i / SR
        env = math.exp(-t / decay) * min(1.0, i / 120)
        buf[idx] += amp * env * (math.sin(2 * math.pi * freq * t) + 0.35 * math.sin(2 * math.pi * freq * 2.76 * t) * math.exp(-t * 3))


def _whoosh(buf, start, dur, amp):
    rnd = random.Random(7)
    s0, n = int(start * SR), int(dur * SR)
    y = 0.0
    for i in range(n):
        idx = s0 + i
        if idx >= len(buf):
            break
        p = i / n
        alpha = 0.02 + 0.25 * p  # opening low-pass = rising whoosh
        y += alpha * (rnd.uniform(-1, 1) - y)
        buf[idx] += amp * math.sin(math.pi * p) ** 2 * y


def _loop() -> list[float]:
    buf = [0.0] * int(CHORD_LEN * len(CHORDS) * SR)
    pad_h = ((1, 1.0), (2, 0.18), (3, 0.08))
    for ci, chord in enumerate(CHORDS):
        t0 = ci * CHORD_LEN
        for m in chord[:4]:
            for det in (-0.003, 0.003):
                _add_tone(buf, t0, CHORD_LEN, hz(m), 0.035, 0.5, 0.9, pad_h, det, wrap=True)
        _add_tone(buf, t0, CHORD_LEN * 0.9, hz(chord[0] - 12), 0.07, 0.05, 0.4, ((1, 1.0), (2, 0.3)), wrap=True)
        for k, ai in enumerate(ARP):
            _add_tone(buf, t0 + k * BEAT / 2, 0.05, hz(chord[ai] + 12), 0.03, 0.004, 0.35,
                      ((1, 1.0), (2, 0.25)), wrap=True)
    return buf


def build_music(path: Path, total: float, intro: float, voice_start: float, voice_end: float) -> None:
    n = int(total * SR)
    out = [0.0] * n
    loop = _loop()
    L = len(loop)
    fade_out = 1.8
    for i in range(n):
        t = i / SR
        if t < intro - 1.0:
            g = 0.55 * min(1.0, t / 1.5)
        elif t < voice_start + 0.5:
            g = 0.55 + (0.28 - 0.55) * (t - (intro - 1.0)) / (voice_start + 1.5 - intro)
        elif t < voice_end:
            g = 0.28  # quiet bed under the voice
        elif t < total - fade_out:
            g = min(0.6, 0.28 + (t - voice_end) * 0.4)
        else:
            g = 0.6 * max(0.0, (total - t) / fade_out)
        out[i] = loop[i % L] * g
    # sunrise chime (C major arpeggio) as the sun rises, whoosh into the story
    for k, m in enumerate([72, 76, 79, 84]):
        _bell(out, 0.9 + k * 0.28, hz(m), 0.11)
    _whoosh(out, max(0.0, intro - 1.3), 1.4, 0.35)
    _bell(out, intro - 0.05, hz(84), 0.06, 1.2)
    # outro sparkle
    for k, m in enumerate([79, 84, 88, 91]):
        _bell(out, voice_end + 0.9 + k * 0.22, hz(m), 0.07)

    peak = max(1e-6, max(abs(v) for v in out))
    scale = min(1.0, 0.85 / peak) * 32767
    pcm = array.array("h", (int(max(-1.0, min(1.0, v * scale / 32767)) * 32767) for v in out))
    path.parent.mkdir(parents=True, exist_ok=True)
    with wave.open(str(path), "wb") as w:
        w.setnchannels(1)
        w.setsampwidth(2)
        w.setframerate(SR)
        w.writeframes(pcm.tobytes())
