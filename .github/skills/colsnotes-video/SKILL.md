---
name: colsnotes-video
description: How to run the Col's Notes note-to-video pipeline (voiceover, storyboard validation, QA stills, 1080p render, subtitles). Use whenever making, re-rendering or debugging a video for a note in notes/.
user-invocable: false
---

# Col's Notes video pipeline

One note in -> `notesvids/<stem>.mp4` + `<stem>.srt` + `<stem>.vtt` out.

```
notes/note.113026.md ──brief──► sentence index
        │
        ├─voice──► work/<stem>/voiceover.wav + timings.json   (gpt-audio-1.5, cached per paragraph)
        │
storyboards/<stem>.storyboard.json  (authored by note-storyteller; committed)
        │
        ├─validate / stills ──► work/<stem>/stills/*.png + contact.png
        └─render ──► notesvids/<stem>.mp4 (+ .srt/.vtt, offset by the intro)
```

## Commands (run from the repo root)

`<note>` may be `notes/note.113026.md`, `note.113026` or `113026`.

| Command | What it does |
|---|---|
| `python pipeline/notevid.py brief <note>` | Prints title, date, paragraphs and the **global sentence indices** used as scene keys; writes `work/<stem>/brief.json`. |
| `python pipeline/notevid.py voice <note> [--voice ballad] [--force-voice]` | Narrates each body paragraph with gpt-audio-1.5 (verbatim-checked), stitches it and writes timings. Cached by text+voice. |
| `python pipeline/notevid.py validate <note>` | Schema + coverage + vocabulary checks for the storyboard, plus pacing warnings once timings exist. |
| `python pipeline/notevid.py stills <note> [--frames 10,200]` | Renders QA PNGs (intro x3, one per scene, outro) and `contact.png`. |
| `python pipeline/notevid.py render <note> [--draft] [--no-music]` | Final 1920x1080 30fps H.264/AAC MP4 + subtitles into `notesvids/`. |
| `python pipeline/notevid.py all <note>` | voice + validate + render. |

A full render of a ~2.5 min note takes several minutes; use a long wait / async shell. `--draft`
renders half-resolution for quick previews only.

## Video structure

1. **Intro (6 s)** - Col's Notes brand header animates in (sunrise logo, wordmark, taglines), then
   tucks away for the note's title + date card, then the sun bursts and irises open into scene 1.
   Silent except the music chime. The title/date are **shown, never spoken**.
2. **Story** - scenes keyed to sentences; narration starts exactly when the iris opens. Burned-in
   karaoke captions, progress bar, Col's Notes watermark.
3. **Outro (5 s)** - sunrise logo, wordmark, "A free note, every weekday morning.", fade to black.

Music: a procedural royalty-free bed (`pipeline/music.py`) - sunrise chime, soft pad under the
voice, sparkle at the end. Disable with `--no-music`.

## Files

| Path | Purpose |
|---|---|
| `pipeline/` | Python CLI: `notevid.py`, `voiceover.py`, `storyboard.py`, `music.py`, `common.py` |
| `video/` | Remotion (React) renderer. `src/vocab.json` is the single source of truth for allowed backgrounds/poses/etc. |
| `video/src/components/` | `Intro.tsx` (brand intro/outro), `Character.tsx` (rig), `Backgrounds.tsx`, `Elements.tsx` (props, graphics, kinetic text) |
| `storyboards/` | One committed storyboard per note |
| `work/` | Cache/intermediates (gitignored) |
| `notesvids/` | Deliverables |

Timing constants (intro/outro length, paragraph gap) live in `pipeline/common.py` and are passed to
the renderer and subtitle writer, so they always agree.

## Setup (first time on a machine)

```
pip install pillow            # optional: contact sheets
cd video && npm install       # Remotion + headless Chrome are fetched on first render
```

`.env` (gitignored, repo root) must contain `SPTenantId`, `SPClientId`, `SPClientSecret` (service
principal with access to the Foundry resource) and `ModelEndpoint` (the `.../openai/v1/chat/completions` URL).

## Troubleshooting

| Symptom | Fix |
|---|---|
| `paragraph N similarity 0.x` / "not verbatim" | `voice <note> --force-voice`; if a paragraph keeps failing, try another `--voice`. Never hand-edit audio. |
| HTTP 401/403 from the model | Service principal lacks *Cognitive Services User* (or token scope); check `.env` values without printing the secret. |
| HTTP 429 | Retries are automatic; rerun - finished paragraphs are cached. |
| `TypeError ... typescript.sys` in bundler | TypeScript 7 got installed; keep `typescript@5` in `video/package.json`. |
| Scenes show placeholder content | `calculateMetadata` in `video/src/Root.tsx` must return `props`. |
| Storyboard errors | Read the message - it names the scene/field and the allowed values from `vocab.json`. |
| Emoji missing/boxes | Emoji use Noto Color Emoji via `@remotion/google-fonts`; needs network on first render. |
| Adding a new background/pose/graphic | Implement it in `video/src/components/*`, add it to `video/src/vocab.json`, document it in the `note-storyboard` skill. |
