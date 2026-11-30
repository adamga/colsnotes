---
name: note-voiceover
description: Rules and commands for narrating a Col's Notes note with Microsoft Foundry gpt-audio-1.5 - a warm male Liverpool (Scouse) voice reading the note body verbatim (never the title or date). Use when generating, checking or changing narration.
user-invocable: false
---

# Note voiceover (gpt-audio-1.5)

## The rule

The narration **is** the note. It is the body text read word for word, as if the video were the
original source:

- Read: every body paragraph in order, including the sign-off ("See you tomorrow", "Col"), the
  quoted tagline and any P.S.
- Never read: the `##` title, the `###` date, scene descriptions, intros like "Today's note...",
  or anything not in the body.

`pipeline/common.py::parse_note` already strips the title/date; do not add text to the narration.

## How it works (`pipeline/voiceover.py`)

- Auth: Entra ID client-credentials token (scope `https://cognitiveservices.azure.com/.default`)
  from the service principal in `.env`; endpoint = `ModelEndpoint` (Foundry `/openai/v1/chat/completions`).
- Request: `model: gpt-audio-1.5`, `modalities: ["text","audio"]`, `audio: {voice, format: "wav"}`,
  a system "voice direction" plus the paragraph wrapped in `<script>` tags.
- Voice direction: Col, a warm, funny man in his fifties from Liverpool with a natural Scouse
  accent, ~150 wpm, smile on the funny lines, sincere on the heartfelt ones, strict verbatim rules.
- Each paragraph is voiced separately (parallel, cached in `work/<stem>/vo/`), checked against the
  model's own transcript (word-level similarity >= 0.9, up to 4 attempts, best kept), trimmed and
  joined with a 0.45 s gap.
- Sentence times are estimated by length and snapped to real pauses in the audio; captions are
  split into <= ~78-char cues. Everything lands in `work/<stem>/timings.json`.

## Voices

Default `ballad` (male, British-leaning, takes the Scouse direction well). Other male options:
`ash`, `echo`, `verse`, `cedar`. Switch with `--voice <name>`; the cache key includes the voice.
If changing the accent/character, edit `VOICE_DIRECTION` in `voiceover.py` (cache invalidates
automatically) and keep the strict verbatim clauses.

## Commands

```
python pipeline/notevid.py voice <note>                 # generate / reuse cache
python pipeline/notevid.py voice <note> --force-voice   # regenerate every paragraph
```

Check the output for `WARNING (not verbatim)`. `timings.json` also lists per-paragraph
`similarity`; all should be >= 0.9 (1.0 is typical).
