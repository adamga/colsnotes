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

`.env` (not committed) needs `SPTenantId`, `SPClientId`, `SPClientSecret` and `ModelEndpoint`.

## Studio web app (upload → Foundry agent → library)

A small Node.js app in the repo root that queues notes and has a Microsoft Foundry agent make the videos.

```
npm install
npm start            # http://127.0.0.1:3000 (PORT / HOST env vars override)
npm test
```

1. **Upload** `.md` notes - they're saved to `inbox/` and queued.
2. **Jobs** - click **Submit to agent** per note. The note is sent to the Foundry agent
   (`…/agents/<AgentName>/endpoint/protocols/openai/responses`, `background: true`).
3. **Library** - the server checks *submitted* / *in process* jobs every 15 s. When the agent run
   completes, its `.mp4` and `.srt` (or `.vtt`) are saved to `outbox/<stem>/` and **Download files**
   downloads both at once (allow multiple downloads in the browser if prompted).

The agent must return the two files, either as container-file citations or as JSON in its final
message: `{"files":[{"name":"x.mp4","url":"…"},{"name":"x.srt","base64":"…"}]}`.

**⚙ Settings** edits the Foundry endpoint (project endpoint `https://<res>.services.ai.azure.com/api/projects/<project>`
or a full agent responses URL), agent name, tenant, client ID and client secret, saved to `.env.local`
(git-ignored) and reloaded on restart. On first run it is pre-filled from `.env`. The service principal
needs the *Azure AI User* role on the Foundry project. Job state lives in `data/jobs.json`.
