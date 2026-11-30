---
name: colsnotes-brand
description: Col's Notes visual identity for videos - palette, typefaces, the sunrise logo, the branded intro/outro, the canonical Col character and the overall tone. Use when designing storyboards, reviewing videos or changing the renderer's look.
user-invocable: false
---

# Col's Notes brand

Source: the site header - dark teal panel, orange "Daily inspiration" pill, huge cream
"Col's Notes" wordmark, orange tagline "A little inspiration to start your day", italic serif
"Short and practical, in less than 3 minutes.", grey "A free note, every weekday morning." and an
orange half-sun with five rays sitting on a grey horizon line with orange end-dashes.

## Palette (`video/src/brand.ts`)

| Token | Hex | Use |
|---|---|---|
| teal | `#1f3b3d` | brand background, trousers, panels |
| tealDeep | `#152a2c` | vignettes, caption pill |
| tealLight | `#2d5154` | gradients, highlights |
| orange | `#e9a23b` | sun, accents, Col's shirt, progress bar, highlights |
| cream | `#f4f1e8` | wordmark, light text |
| sage | `#a9bcb8` | secondary text, horizon line |
| ink | `#1b2a2b` | outlines, dark text |
| red | `#d9534f` | urgency, stamps, Col's Liverpool-red scarf |

Prefer these in storyboard `color` fields and cast outfits so every scene feels on-brand.

## Type

- Headlines/wordmark/UI: **Schibsted Grotesk** 800-900 (closest Google font to the site's heavy grotesque).
- Tagline flourish: **Instrument Serif** italic.
- Emoji: Noto Color Emoji.

## Logo motion

`SunLogo` (`video/src/components/SunLogo.tsx`): horizon draws outward, sun springs up from behind
the horizon, rays pop in one by one, gentle glow pulse and sway. Reused small in the watermark.

## Intro / outro (fixed - do not re-invent per note)

- Intro 6 s: fade up from black with drifting orange particles -> horizon + rising sun -> letters of
  "Col's Notes" rise with blur-to-sharp -> pill, tagline wipe, serif line -> header tucks to the
  top-left -> date pill + note title words pop in -> sun bursts to fill the screen in orange ->
  cream ring iris opens onto the first scene as the voice begins.
- Outro 5 s: teal sunrise reveal from the bottom, logo + wordmark + tagline + "A free note, every
  weekday morning." pill, fade to black.

## The canonical Col (use this exact cast entry in every storyboard)

```json
"col": {"name": "Col", "skin": "#f1c9a5", "hair": "#b9bec4", "hairStyle": "grey-short",
        "shirt": "#e9a23b", "pants": "#1f3b3d", "accessory": "scarf", "build": "regular"}
```

Warm, cheeky, kind mentor. He's in on the joke, often the one who winks, sips the "normal mug" or
points at the insight. Not every scene needs him - the protagonist carries the story.

## Tone

Short and practical, warm and funny. Gentle British/Scouse humour, never sarcastic or preachy.
Optimistic sunrise energy: every video ends lifted.
