# colsnotes

Col's Notes - a little inspiration to start your day. Each note lives in `notes/note.<mmddyy>.md`.

## Animated note videos

Each note can become a fun 1-2 minute animated video narrated by a Scouse voice (Microsoft Foundry
`gpt-audio-1.5`). The narration is the note body word for word. The video opens and closes with the
Col's Notes branding. The MP4 and its `.srt`/`.vtt` subtitles go in `notesvids/`.

**Make a video:** in Copilot, pick the **note-video-director** agent and give it one note, e.g.
`notes/note.112726.md`. It's the only agent you call directly. It uses two hidden helper agents
(`note-storyteller` writes the story, `note-video-critic` reviews the stills) and these skills:
`colsnotes-video`, `note-storyboard`, `note-voiceover` and `colsnotes-brand` (in `.github/`).

**Manual pipeline:**

```
pip install pillow                      # optional, for QA contact sheets
cd video && npm install && cd ..
python pipeline/notevid.py brief  113026   # sentence index used by the storyboard
python pipeline/notevid.py voice  113026   # narration + timings (cached)
# write storyboards/note.113026.storyboard.json (see the note-storyboard skill)
python pipeline/notevid.py stills 113026   # QA frames + work/note.113026/stills/contact.png
python pipeline/notevid.py render 113026   # notesvids/note.113026.mp4 + .srt + .vtt
```

`.env` (not committed) needs `ModelEndpoint`, plus either `SPTenantId`, `SPClientId` and `SPClientSecret`
(service principal) or nothing else if you're signed in with `az login` (set `AuthMode=azcli` to force it).

## Studio web app (upload → Foundry agents → local render → library)

A Node.js app in the repo root. **Model work** happens in your Microsoft Foundry project: three prompt
agents plus `gpt-audio-1.5`. **Everything else** happens in the Studio, wherever you run it: the job
queue, every agent tool call, narration requests, storyboard validation, Remotion rendering and the
video library. Set up Foundry with [`foundry/foundrycreate.md`](foundry/foundrycreate.md).

```
npm install && (cd video && npm install) && pip install pillow
npm start            # http://127.0.0.1:3105
npm test
```

**`.env` settings for the Studio** (repo root; environment variables `PORT`, `STORAGE_ROOT`, `HOST` override them):

| Setting | Default | Meaning |
|---|---|---|
| `Port` | `3105` | HTTP port |
| `StorageRoot` | the app folder | Where every asset lives: `inbox/` (the queue), `outbox/<stem>/` (finished video, subtitles and the archived note), `data/` (job list, queue options and the pipeline's working files in `data/pipeline/`), `trash/` (deleted items) and `logs.md`. Relative paths are resolved from the app folder. Missing folders (including the storage root itself) are created at startup and recreated if they disappear while the Studio runs. If the storage root can't be created (e.g. a missing drive), the Studio stops with a clear message. |

The page has four steps:

1. **Upload** `.md` notes. They're saved to `inbox/`. Files you drop straight into `inbox/` show up too.
2. **Queue**: every note in the inbox, each with a checkbox and a **Process** button.
   - **Process selected** sends the ticked notes.
   - **Process automatically** picks up every note that arrives, oldest first.
   - Notes are processed **one at a time**: a note you process while another is running waits its
     turn in Jobs.
   - *Render automatically when the critic is happy* and *Quality* apply to both.
   - The switches are saved on the server, so automatic processing keeps going with the page closed.
3. **Jobs**: notes underway (Waiting → Agents working → Rendering, with progress), notes awaiting
   approval (**Preview**, **Render video**, **Revise…**) and failures (**Error** badge with the message,
   **Revise…** or **Delete**). Each has the expandable **Debug log** of its run (with **📋 Copy**) and the
   **$** cost button. When a job completes it leaves this list.
4. **Library**: finished videos with title and date.
   - **⬇ Download** gets the MP4, `.srt` and `.vtt`.
   - **Revise…** asks for a comment and puts the note back in the **queue** with it. When processed,
     the director revises the storyboard and the video is rendered again.
   - **Delete** moves the files to `trash/`.
   - **$** shows the AI usage and cost.

**⚙ Settings**:
- Project endpoint; director, storyteller and critic agent names; audio deployment, optional audio
  endpoint and voice.
- The **sign-in mode**: *signed-in user* (`az login` / OIDC, no secret stored) or *service principal*
  (tenant, client ID and secret). See [`foundrycreate.md` §5](foundry/foundrycreate.md).
- **🤖 Agents setup** (or *Set up agents →* in Settings) creates or updates the three prompt agents in
  your project from `foundry/agents/`, over the Foundry REST API. No Azure CLI is needed.
- **Test connection** checks tokens for both scopes and that the agents exist.
- Saved to `.env.local` (git-ignored), seeded from `.env` on first run.

**$ usage report**: one row per agent/model plus narration (gpt-audio), with calls, input/output tokens
(cached, audio, reasoning), estimated cost and a total, plus earlier runs of the same note. Prices come
from `foundry/pricing.json` (USD per 1M tokens). Edit it to match your agreement, or add any model that
shows "n/a".

**`logs.md`** (in the storage root): every run (process, revision or approved render) appends a section
when it ends. It contains the AI cost table (Item | Tokens | Cost, with a total row), every step reported
during the run, and the items it produced with their sizes (unchanged cached files are counted separately).

Set `COLSNOTES_PYTHON` if Python isn't on `PATH` as `python` (Windows) or `python3`.