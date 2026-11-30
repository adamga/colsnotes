---
name: note-storyboard
description: Schema, vocabulary, layout grid and creative motif for writing storyboards/note.<mmddyy>.storyboard.json - the animated story (characters, backgrounds, props, graphics, kinetic text, transitions) synced to a Col's Notes note's sentences. Use when creating, editing or reviewing a note video storyboard.
user-invocable: false
---

# Note storyboard

The storyboard is JSON the Remotion renderer animates. It decides **what we see**; the narration is
always the note body verbatim (see `note-voiceover`). Reference example:
`storyboards/note.113026.storyboard.json` (Cyber Monday / "decide by midnight").

## The motif - what great looks like

Think *Pixar short meets a top-tier YouTube explainer*, in Col's Notes colours.

1. **Literal + funny.** Show exactly what's being said at that second, using the note's own nouns,
   numbers and jokes. "Rowing machine that becomes a coat rack" -> 🚣 morphs into 🧥 while the
   protagonist shrugs, bubble "Coat rack by February".
2. **A tiny hero's journey.** Relatable protagonist (the note's "you"/"we") + Col as the warm,
   cheeky mentor. Set-up -> comic escalation -> the turn (the insight) -> lifted payoff -> sign-off
   -> P.S. Real people named in the note (family in a P.S.) appear as characters.
3. **Constant motion.** Something new every ~3-5 s: an expression change, a prop popping, a graphic
   swapping (`until` + next `at`), a camera push, a bubble. Characters are never just `idle/happy`.
4. **Big moments get big treatments.** The key line of the note becomes kinetic type (quote it,
   <= 46 chars) on a `brand` or `sunrise` background, with confetti/sparkles/stamp.
5. **Variety with rhythm.** >= 4 backgrounds, never the same one twice in a row, rotate transitions,
   contrast moods (cosy -> chaotic -> rainy gloom -> sunrise hope).
6. **Kind humour.** Laugh *with* people. Never preach beyond the note, never contradict it.
7. **Readable.** Bubbles <= ~25 chars ideal (48 max), kinetic text short, nothing in the caption band.

## Top-level shape

```json
{
  "noteId": "113026",                       // must equal the note id
  "logline": "One sentence story pitch",
  "captions": true,                          // burned-in karaoke captions (default true)
  "cast": { "<id>": CastMember, ... },
  "scenes": [ Scene, ... ]                   // in order; cover every sentence exactly once
}
```

Run `python pipeline/notevid.py brief <note>` for the sentence index. A scene uses **either**
`"sentences": [i, j]` (global sentence indices, contiguous) **or** `"paragraphs": [p]`.
Scene timing comes from the narration: a scene starts when its first sentence is spoken and lasts
until the next scene starts. All `at`/`until` values are **fractions of the scene (0..1)**.

### CastMember

`{name, skin, hair, hairStyle, shirt, pants, accessory, build}` (all optional, hex colours)

- hairStyle: `short` `long` `curly` `bald` `bun` `spiky` `cap` `beanie` `ponytail` `grey-short`
- accessory: `none` `glasses` `scarf` `headphones` `tie` `apron` `moustache` `beard`
- build: `regular` `tall` `short` `round` `kid`

Always include the canonical `col` from the `colsnotes-brand` skill.

### Scene

```json
{
  "beat": "what this scene shows (for humans)",
  "sentences": [3, 4],
  "background": {"preset": "kitchen", "time": "night"},   // time: night for kitchen/living-room/dining/bedroom windows
  "transition": "wipe",                                       // entry transition (ignored for scene 0)
  "camera": {"zoom": [1.0, 1.12], "panX": [40, -40]},        // optional; default slow push-in [1, 1.07]
  "actors": [Actor], "props": [Prop], "graphics": [Graphic], // limits: 4 actors, 8 props, 4 graphics
  "kinetic": {"text": "...", "style": "pop", "position": "top", "at": 0.5, "color": "#f4f1e8"}
}
```

**Backgrounds** (all animated): `sunrise` (hope, brand dawn) · `park` (outdoors, walks) ·
`night-city` (late night, deadlines) · `kitchen` · `living-room` · `office` (work, clock) ·
`road` (speed, journeys - scrolling) · `space` (big dreams) · `beach` · `stage` (big reveal,
spotlights) · `brand` (Col's Notes teal - key message) · `abstract` (emotions, brain, energy) ·
`rain` (gloom, procrastination) · `shop` (buying, deals) · `dining` (family, gatherings, bunting) ·
`bedroom` (mornings, sleep) · `gym` (exercise, effort) · `cafe` (coffee, slowing down).

**Transitions**: `fade` `wipe` (orange edge) `iris` `slide` `zoom` `push-up` `spin` `sunburst` (brand).

### Actor

```json
{"id": "dave", "x": 0.3, "y": 0.86, "scale": 1, "facing": "left",
 "pose": "type", "expression": "grin", "speech": "My cart!", "thought": null, "holding": "📱",
 "enter": "left", "at": 0.1, "until": 0.9,
 "moveTo": {"x": 0.6, "at": 0.3, "dur": 0.4},
 "changes": [{"at": 0.5, "pose": "facepalm", "expression": "worried", "speech": "Oh no"},
             {"at": 0.8, "speech": null}]}
```

- poses: `idle` `wave` `walk` `run` `jump` `cheer` `celebrate` `think` `shrug` `point` `type`
  `sit` (adds a chair) `sleep` (seated, eyes closed) `dance` `facepalm` `hold-up` (holding item
  overhead) `sip` (pair with `holding: "☕"`) `sad`
- expressions: `happy` `grin` `laugh` `shocked` `sad` `worried` `sleepy` `thinking` `determined`
  `love` (heart eyes) `wink` `neutral` `grumpy` `starry` (star eyes)
- enter: `pop` (default) `left` `right` (walk in) `drop` `fade` `none`
- `speech` = white bubble with typewriter + mouth flap; `thought` = cloud bubble. Bubbles flip
  automatically on the right third. A `changes` entry that sets speech/thought replaces the bubble;
  set `null` to clear it.
- `holding` = emoji in the right hand. `moveTo` walks the actor (auto walk pose).
- `y` is the **feet** line: 0.84-0.88 standing on the floor. Height at scale 1 is ~0.45 of frame.

### Prop (emoji with motion)

`{"emoji": "🛒", "x": 0.85, "y": 0.78, "size": 140, "anim": "bounce", "at": 0.2, "until": 0.6}`

anims: `none` `bounce` `float` `spin` `pulse` `shake` `wobble` `fall` (drops in) `zoom` (springy
pop) `drive` (crosses the screen; `direction: "left"|"right"`) `rain` (`count` copies fall across
the whole frame - money, hearts, snow). x/y are the emoji centre.

### Graphic

All take `x`, `y` (centre, 0..1), `at`, `until`, optional `size` (scale, 1 = default) and `color`.

| type | required | notes |
|---|---|---|
| `burst` | text | comic starburst, spins - "SALE!", "FREE!" |
| `stamp` | text | rubber stamp slams in (red by default) |
| `priceTag` | text | swinging tag |
| `countdown` | from | LED clock "11:58"; `to` flips at 55% of the scene; `tick: true` counts down mm:ss |
| `sign` | text | signboard on a post |
| `checklist` | items | ticks appear one by one |
| `phone` | notifications | phone with notifications sliding in |
| `calendar` | label | pages flip then land on label ("2019", "MON") |
| `meter` | label | progress bar fills to `value` (default 100) |
| `chart` | label | bars grow (`values` 0-100) |
| `clock` | - | analog clock, hands spinning (time passing) |
| `lightbulb` | - | idea bulb lights up |
| `confetti` | - | full-screen confetti |
| `sparkles` / `hearts` / `zzz` | - | around x,y |

### Kinetic text

`{"text": "Decide by midnight", "style": "stamp", "position": "top", "at": 0.55}` - styles: `pop`
(word by word) `stamp` `typewriter` `slide` `wave` `highlight` (orange marker sweep). Positions:
`top` (y≈0.14-0.25) `center` `bottom` (just above captions). <= 46 chars. Use 3-6 per video.

## Layout grid (1920x1080, fractions)

```
y 0.00 ┌───────────────────────────────────────────────┐
       │ [watermark x<0.2,y<0.1]   kinetic top band     │ 0.10-0.25
       │   graphics live here: y 0.25-0.55              │
       │   bubbles appear above heads (~y 0.35-0.45)    │
       │   actors' bodies: y 0.40-0.87                  │
y 0.86 │   feet line                                    │
       │ ███████ caption band - keep clear ███████████  │ 0.86-1.00
y 1.00 └───────────────────────────────────────────────┘
```

- Two actors: x≈0.25-0.35 and 0.65-0.75. Three: 0.2 / 0.5 / 0.8. Keep x within 0.1-0.9.
- Put graphics on the opposite side to the speaking actor's bubble.
- Reuse the same x/y for a sequence of swapping graphics/props (`until` then next `at`).
- Graphics sit behind actors; bubbles and kinetic text are always on top.

## Pacing

Scenes ~4-12 s. For longer sentences add beats with `changes`, `at`, `until`.
`validate` warns about long scenes with too few beats and very short scenes (< 2 s - merge them).
The sign-off ("See you tomorrow", "Col", the quoted tagline) is usually one short scene: Col waving
and the tagline as a `stamp` kinetic. A P.S. gets its own warm scene.

## Workflow

1. `python pipeline/notevid.py brief <note>` (+ `voice` for real timings)
2. Write `storyboards/<stem>.storyboard.json`
3. `python pipeline/notevid.py validate <note>` -> fix all errors
4. `python pipeline/notevid.py stills <note>` -> view `work/<stem>/stills/contact.png` -> iterate
