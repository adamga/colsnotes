# Col's Notes video agents in Microsoft Foundry: setup guide

This guide is for anyone who wants **Col's Notes Studio** (the Node app at the root of this repo) to
turn notes into animated videos using **their own** Microsoft Foundry project.

The split of responsibilities:

| Lives in **your Foundry project** (model/agentic work only) | Lives in **Col's Notes Studio** (everything else, wherever you deploy it) |
|---|---|
| 3 **prompt agents**: director, storyteller, critic | Upload inbox, job queue, library of finished videos (trigger + librarian) |
| A chat model deployment that supports tools and images (e.g. `gpt-6.1-sol`) | Runs every agent conversation and executes every **function tool** the agents call |
| A `gpt-audio-1.5` deployment for narration | Calls `gpt-audio-1.5` for the voiceover (`pipeline/voiceover.py`) |
| | Validates storyboards, renders preview stills and the final MP4 (`pipeline/`, `video/` Remotion) |
| | Writes subtitles, stores all files, serves downloads |

Nothing is hosted in a container in Foundry: no hosted agents, ACR, Dockerfile or azd deploy. Foundry
only stores agent definitions and runs model inference. All file processing, rendering and storage
happens in the Studio.

---

## 1. How it works

```
 Col's Notes Studio  (your machine / VM / App Service / container of your choice)
   │ 1. user uploads note.113026.md → inbox/ (the queue) → "Process" (or Process automatically; one job at a time)
   │ 2. POST {project}/openai/v1/conversations                     (Entra token, audience https://ai.azure.com)
   │ 3. POST {project}/openai/v1/responses  agent=colsnotes-video-director  input=<note + options>
   │ 4. loop: response.output has function_call items?
   │        → Studio executes the tool locally (or relays to a sub-agent)
   │        → POST responses {conversation, input:[function_call_output...]}
   │      until the director returns its final message + result JSON
   │ 5. the director's start_render tool queues a LOCAL render job; Studio renders, writes
   │    outbox/<stem>/<stem>.mp4 + .srt + .vtt (+ the archived note), moves the job to the library
   ▼
 Foundry project
   ├─ colsnotes-video-director   (prompt agent; the only one the Studio starts conversations with)
   ├─ colsnotes-storyteller      (prompt agent; only invoked by the Studio when the director calls write_storyboard)
   ├─ colsnotes-video-critic     (prompt agent; only invoked when the director calls review_video)
   ├─ deployment: chat model     (all three agents)
   └─ deployment: gpt-audio-1.5  (called directly by the Studio for narration)
```

**One agent oversees the others.** The director is the only agent the Studio talks to directly. The
storyteller and critic are never triggered by a user. The Studio invokes them only to fulfil the
director's `write_storyboard` / `review_video` tool calls, and returns their answers to the director
as tool output. This mirrors the repo's Copilot setup, where `note-video-director` is user-invocable
and the other two are not.

**Important platform limit:** every function call must get its output back within **10 minutes**.
Fast tools finish in seconds to a few minutes. The final render (several minutes) is therefore
**asynchronous**: `start_render` only queues the job and returns a job id immediately.

---

## 2. Prerequisites

- An Azure subscription where you can create a Foundry resource/project and role assignments.
- **Azure CLI** (`az`) ≥ 2.80, signed in to the tenant that owns your subscription
  (`az login --tenant <tenant-id>`). Optionally use the Foundry portal at <https://ai.azure.com>.
- PowerShell 7 or bash for the REST calls below. They need only `az` and `curl`/`Invoke-RestMethod`.
- Wherever you run the Studio:
  - **Node ≥ 20**, **Python ≥ 3.12**
  - in the repo: `npm install` at the root, `cd video && npm install`, `pip install pillow`
  - Remotion downloads its headless Chromium on first render. On Linux, install Chromium's shared
    libraries (`libnss3 libatk1.0-0 libatk-bridge2.0-0 libgbm1 libasound2 libxkbcommon0
    libxrandr2 libxcomposite1 libxdamage1 libxfixes3 libpango-1.0-0 libcairo2 libcups2`) and
    `fonts-noto-color-emoji`.
  - Outbound HTTPS to `*.services.ai.azure.com`, `login.microsoftonline.com` and Google Fonts
    (`fonts.googleapis.com`, `fonts.gstatic.com`) for the renderer's fonts.
  - For **az login** sign-in (section 5A): the Azure CLI, signed in as the OS user that runs the
    Studio. Not needed for a service principal (5B).

---

## 3. Create (or pick) a Foundry project

Portal: **ai.azure.com → Create new → Foundry resource + project**. Choose a region where both
your chat model and `gpt-audio-1.5` are available (e.g. East US 2, Sweden Central).

CLI alternative:

```powershell
$RG="rg-colsnotes"; $LOC="eastus2"; $ACCOUNT="colsnotes-ai-<unique>"; $PROJECT="colsnotes"
az group create -n $RG -l $LOC
az cognitiveservices account create -n $ACCOUNT -g $RG -l $LOC --kind AIServices --sku S0 `
  --custom-domain $ACCOUNT --allow-project-management --assign-identity
az cognitiveservices account project create -n $ACCOUNT -g $RG --project-name $PROJECT -l $LOC
```

Write down:

| Value | Example |
|---|---|
| **Project endpoint** | `https://<account>.services.ai.azure.com/api/projects/<project>` (portal: project **Overview**) |
| Foundry account name / resource group | used for role assignments |
| Tenant ID | `az account show --query tenantId -o tsv` |

---

## 4. Deploy the two models

| Purpose | Model | Requirements | Suggested deployment name |
|---|---|---|---|
| Agent reasoning, story writing, critique | a GPT chat model with **function calling + image input** (e.g. `gpt-6.1-sol`, or another current GPT model) | Good at long, valid JSON | `gpt-6.1-sol` |
| Narration | `gpt-audio-1.5` | Chat Completions with `modalities: ["text","audio"]` | `gpt-audio-1.5` |

Portal: **Models + endpoints → Deploy model**. Or with the CLI (look up the current version first):

```powershell
az cognitiveservices model list -l $LOC --query "[?model.name=='gpt-audio-1.5' || model.name=='gpt-6.1-sol'].model.{name:name,version:version,format:format}" -o table
az cognitiveservices account deployment create -g $RG -n $ACCOUNT --deployment-name gpt-6.1-sol `
  --model-name gpt-6.1-sol --model-version <version> --model-format OpenAI --sku-name GlobalStandard --sku-capacity 50
az cognitiveservices account deployment create -g $RG -n $ACCOUNT --deployment-name gpt-audio-1.5 `
  --model-name gpt-audio-1.5 --model-version <version> --model-format OpenAI --sku-name GlobalStandard --sku-capacity 20
```

Capacity guidance per note:
- ~15 gpt-audio calls, more if a paragraph is retried for verbatim accuracy (the Studio voices up to 4 paragraphs in parallel)
- ~15-40 chat calls across the three agents

---

## 5. Give the Studio an identity

The Studio authenticates to Foundry with **Microsoft Entra ID**, in one of two modes. Choose it in
**Settings → Authentication → Sign-in mode** (saved as `AuthMode` in `.env.local`).

| | **A. Signed-in user (`az login`, OIDC)** | **B. Service principal** |
|---|---|---|
| `AuthMode` | `azcli` | `serviceprincipal` |
| Who calls Foundry | Your own Entra user account | An app registration (non-interactive) |
| Stored in `.env.local` | Optional tenant ID only, no secret | Tenant ID, client ID, client secret |
| Needs on the Studio machine | Azure CLI, signed in as the OS user that runs `npm start` | Nothing extra |
| Best for | Running the Studio on your own workstation | Shared machines, VMs, servers, unattended runs |
| Token lifetime | Refreshed silently by the CLI; sign in again when the session expires (roughly every 90 days, or sooner under Conditional Access) | Until the secret expires (rotate it) |

Both modes request the same two token audiences (see 9.1) and need the same two roles:

| Role | Scope | Why |
|---|---|---|
| **Azure AI User** | Foundry **project** | Create conversations/responses with the agents |
| **Cognitive Services User** | Foundry **account** | Call the `gpt-audio-1.5` deployment (Chat Completions) |

Common variables for the commands below:

```powershell
$ACCOUNT_ID = az cognitiveservices account show -g $RG -n $ACCOUNT --query id -o tsv
$PROJECT_SCOPE = "$ACCOUNT_ID/projects/$PROJECT"
```

Role assignments can take ~5 minutes to apply. Whoever runs these commands needs **Owner**, **User
Access Administrator** or **Role Based Access Control Administrator** on the scope.

### 5A. Signed-in user (`az login`)

The Studio uses `AzureCliCredential` from `@azure/identity`. That runs
`az account get-access-token` for the user signed in to the Azure CLI, so it uses your normal
interactive OIDC sign-in: browser, device code, MFA and Conditional Access. No secret is stored.

1. Install the [Azure CLI](https://aka.ms/azure-cli) on the machine that runs the Studio.
2. Sign in **as the same OS user that runs `npm start`**:
   ```powershell
   az login --tenant <tenant-id>          # add --use-device-code on a machine without a browser
   az account show --query "{user:user.name, tenant:tenantId}" -o table
   ```
3. Grant **your** user the two roles (skip any you already have; Owner on the project does **not**
   include the data-plane permissions for gpt-audio, so add Cognitive Services User regardless):
   ```powershell
   $ME = az ad signed-in-user show --query id -o tsv
   az role assignment create --assignee-object-id $ME --assignee-principal-type User `
     --role "Azure AI User" --scope $PROJECT_SCOPE
   az role assignment create --assignee-object-id $ME --assignee-principal-type User `
     --role "Cognitive Services User" --scope $ACCOUNT_ID
   ```
   To let other people use the Studio in this mode, repeat for each user (or assign the roles to an
   Entra group they belong to, with `--assignee-principal-type Group`).
4. In Studio Settings choose **Signed-in user (az login / OIDC)**. **Tenant ID** is optional. Set
   it if your account belongs to more than one tenant; the Studio then asks the CLI for a token from
   that tenant (`--tenant`). Leave client ID and secret empty.

Notes:
- If the CLI session expires or you sign out, jobs fail with `az login token failed (run az login …)`.
  Sign in again; no Studio restart is needed.
- The manual Python pipeline (`python pipeline/notevid.py voice …`) uses the same mode: with
  `AuthMode=azcli` (or no service principal in `.env`) it calls `az account get-access-token`.

### 5B. Service principal

Use an app registration with a client secret. Create it, or reuse one that an administrator has
already created and granted the roles.

1. Create the service principal (skip this if you were given one). Note `appId`, `password` and `tenant`:
   ```powershell
   az ad sp create-for-rbac --name colsnotes-studio --years 1
   $SP_OBJECT_ID = az ad sp show --id <appId> --query id -o tsv
   ```
2. Grant the two roles to the service principal's **object ID**:
   ```powershell
   az role assignment create --assignee-object-id $SP_OBJECT_ID --assignee-principal-type ServicePrincipal `
     --role "Azure AI User" --scope $PROJECT_SCOPE
   az role assignment create --assignee-object-id $SP_OBJECT_ID --assignee-principal-type ServicePrincipal `
     --role "Cognitive Services User" --scope $ACCOUNT_ID
   ```
   Portal alternative: Foundry resource / project → **Access control (IAM) → Add role assignment →
   User, group or service principal → select `colsnotes-studio`**.
3. In Studio Settings choose **Service principal** and enter the tenant ID, client ID (`appId`) and
   client secret (`password`). The Studio uses the OAuth 2.0 client-credentials grant against
   `https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token`.

Notes:
- If the account has public network access disabled, both modes also need network access to the
  Foundry endpoint (private endpoint / VNet). Authentication alone isn't enough.
- Never commit secrets. The Studio stores settings in `.env.local` (git-ignored, mode 600) and never
  sends the secret back to the browser. Rotate the secret yearly, or whenever it has been
  displayed or shared (`az ad sp credential reset --id <appId> --years 1`).

### Who creates the agents

With **Agents setup** (6.1), the Studio creates them with the identity above, 5A or 5B. Its
**Azure AI User** role on the project is enough. Only the manual REST route (6.4) uses your own
`az login` token, which then needs the same role (or Owner) on the project.

---

## 6. Create the three prompt agents

The Foundry portal can create prompt agents and edit their instructions, but it **cannot add
function tools**. The Studio can create them for you (6.1, recommended), or you can POST the same
definitions with the REST API yourself (6.4). Either way the definitions come from
[`foundry/agents/`](agents/), which is the single source of truth.

### 6.1 Automatic: Studio → **🤖 Agents setup** (recommended)

The Studio creates the agents with its own connection: the service principal (5B) or your
`az login` user (5A). It calls the Foundry project REST API directly. No Azure CLI commands,
scripts or portal steps are needed.

1. Open **⚙ Settings**. Enter the project endpoint and the sign-in details (5A or 5B), then **Save**.
   The three agent-name fields default to `colsnotes-video-director`, `colsnotes-storyteller` and
   `colsnotes-video-critic`. Change them first if you want other names.
2. Click **Set up agents →** in Settings, or **🤖 Agents setup** in the header. The dialog:
   - lists the project's **chat model deployments**
     (`GET {P}/deployments?api-version=v1`; audio, image and embedding models are filtered out). Pick
     the one the agents should use, or choose *Other…* and type a deployment name. It also warns
     if the **audio deployment** from Settings isn't in the project.
   - shows each agent's status (`GET {P}/agents/<name>?api-version=v1`):
     - **Missing**: will be created.
     - **Differs**: the live model, instructions or tools differ from `foundry/agents/`. The
       details column says what differs (e.g. `instructions · missing tools: load_skill`).
     - **Up to date**: nothing to do.
3. Tick the agents to apply (missing and differing ones are pre-ticked). Click **Create / update agents**:
   - missing agents: `POST {P}/agents?api-version=v1` with `{name, description, definition}`
   - differing agents: `POST {P}/agents/<name>/versions?api-version=v1` with `{description, definition}`,
     which publishes a new version. The old versions are kept.
   - up-to-date agents are left alone unless **Publish a new version even if up to date** is ticked.
4. Click **Test connection** in Settings to confirm that all three agents are found with their tools.

Running setup again is safe: it changes nothing when the project already matches. After you edit
anything in `foundry/agents/`, the dialog shows the affected agents as **Differs**, and one click
publishes the new versions.

**Permissions:** creating agents needs the same **Azure AI User** role on the project as running
them (section 5), so the Studio identity can do it. If the dialog reports 403 on `POST /agents`,
that identity lacks the role, or it hasn't applied yet (wait ~5 minutes).

The same flow is available to scripts through the Studio's API:
`GET /api/agents-setup[?model=<deployment>]` (plan) and
`POST /api/agents-setup {"model": "...", "roles": ["director","storyteller","critic"], "force": false}`.

### 6.2 What gets created

| Foundry agent (default name) | Instructions | Function tools (`foundry/agents/tools.json`) | Based on |
|---|---|---|---|
| `colsnotes-video-director` | `director.instructions.md` | `get_note_brief`, `load_skill`, `generate_voiceover`, `write_storyboard`, `render_preview`, `review_video`, `start_render`, `get_render_status` | `.github/agents/note-video-director.agent.md` |
| `colsnotes-storyteller` | `storyteller.instructions.md` | `get_note_brief`, `load_skill`, `get_sentence_timings`, `get_example_storyboard`, `get_storyboard`, `save_storyboard` | `.github/agents/note-storyteller.agent.md` |
| `colsnotes-video-critic` | `critic.instructions.md` | `get_note_brief`, `load_skill`, `get_sentence_timings`, `get_storyboard`, `lint_storyboard_layout` | `.github/agents/note-video-critic.agent.md` |

Each agent is `{"kind":"prompt","model":<chosen deployment>,"instructions":…,"tools":[…]}`.
`foundry/agents/agents.json` maps each role to its Studio setting (`DirectorAgent`, …), description,
instructions file and tool list. All agents share the tool schemas in `tools.json`, so a tool
is defined once.

The repo's skills stay the single source of truth for brand, storyboard and voice rules. Agents fetch
them at runtime through the `load_skill` tool, which the Studio serves from `.github/skills/<name>/SKILL.md`:
the director loads `colsnotes-brand` and `note-voiceover`; the storyteller and critic load
`note-storyboard` and `colsnotes-brand`.

Tool parameters use `strict: true`. With strict schemas every property must be listed in
`required`, so optional values are expressed as nullable types (e.g. `"type": ["string","null"]`).

### 6.3 Changing the definitions

- Edit `foundry/agents/<role>.instructions.md`, `tools.json` or `agents.json`, then use **Agents setup**
  to publish new versions.
- A new tool must also be implemented in the Studio (`lib/tools.js`, under the same role) or the
  agent's call returns `Unknown tool`. `npm test` checks that every declared tool is implemented.
- You can still edit instructions in the Foundry portal. That creates a new version, and Agents
  setup then shows the agent as **Differs** until the repo files match.

### 6.4 Manual alternative (REST with the Azure CLI)

Use this to create the agents without the Studio. It posts the same files:

```powershell
$P = "https://<account>.services.ai.azure.com/api/projects/<project>"   # project endpoint
$MODEL = "gpt-6.1-sol"                                                   # chat deployment name
$H = @{ Authorization = "Bearer $(az account get-access-token --resource https://ai.azure.com --query accessToken -o tsv)";
        "Content-Type" = "application/json; charset=utf-8" }
$dir = "foundry/agents"
$tools = Get-Content "$dir/tools.json" -Raw -Encoding UTF8 | ConvertFrom-Json
foreach ($a in (Get-Content "$dir/agents.json" -Raw -Encoding UTF8 | ConvertFrom-Json)) {
  $definition = @{ kind = "prompt"; model = $MODEL
                   instructions = (Get-Content "$dir/$($a.instructions)" -Raw -Encoding UTF8).Trim()
                   tools = @($a.tools | % { $tools.$_ }) }
  $exists = try { Invoke-RestMethod "$P/agents/$($a.defaultName)?api-version=v1" -Headers $H; $true } catch { $false }
  $uri  = if ($exists) { "$P/agents/$($a.defaultName)/versions?api-version=v1" } else { "$P/agents?api-version=v1" }
  $body = @{ description = $a.description; definition = $definition }
  if (-not $exists) { $body.name = $a.defaultName }
  Invoke-RestMethod -Method Post -Uri $uri -Headers $H `
    -Body ([Text.Encoding]::UTF8.GetBytes(($body | ConvertTo-Json -Depth 30))) | Select-Object name, version
}
Invoke-RestMethod "$P/agents?api-version=v1" -Headers $H | % data | select name   # verify
```
### 6.5 Optional: content safety

Attach the default content filter (or a custom guardrail) to the chat deployment. The notes are
benign, but the Studio accepts uploaded text.

---

## 7. Connect the Studio

Start the Studio with `npm start`. It opens on <http://127.0.0.1:3105> by default; set `Port`,
`StorageRoot` (where inbox, outputs, working files and logs live) and optionally `Host` in `.env`.
Then open **Settings**. Enter:

| Setting | Value | Notes |
|---|---|---|
| **Project endpoint** | `https://<account>.services.ai.azure.com/api/projects/<project>` | Both agents and gpt-audio are reached through this resource |
| **Director agent** | `colsnotes-video-director` | The only agent the Studio starts conversations with |
| **Storyteller agent** | `colsnotes-storyteller` | Invoked only for `write_storyboard` |
| **Critic agent** | `colsnotes-video-critic` | Invoked only for `review_video` |
| **Audio deployment** | `gpt-audio-1.5` | Your deployment name |
| **Audio endpoint** *(optional)* | `https://<account>.services.ai.azure.com/openai/v1/chat/completions` | Defaults to one derived from the project endpoint |
| **Voice** *(optional)* | `ballad` | Male alternatives: `ash`, `echo`, `verse`, `cedar` |
| **Sign-in mode** | *Signed-in user (az login / OIDC)* or *Service principal* | Section 5A / 5B |
| **Tenant ID** | your tenant | Required for a service principal; optional for az login (picks the tenant) |
| **Client ID / Client secret** | from section 5B | Service principal mode only (hidden in az login mode) |

Settings are written to `.env.local` (git-ignored, file mode 600). The secret is never sent back to
the browser. Older settings files without a sign-in mode keep working: a complete service principal
selects *Service principal*, otherwise *az login*.

Then press **Test connection** in Settings. It saves the settings, then checks:
1. A token is issued, using the selected mode, for **both** scopes: `https://ai.azure.com/.default`
   (agents) and `https://cognitiveservices.azure.com/.default` (gpt-audio).
2. `GET {project}/agents/<name>?api-version=v1` returns each of the three agents (with model and
   function-tool count).

---

## 8. Run a note end to end

1. Upload one or more `note.<mmddyy>.md` files, or copy them into `<StorageRoot>/inbox/`. They appear
   in the **Queue**.
2. Press **Process** on a note, tick several and press **Process selected**, or switch on **Process
   automatically**. Jobs run one at a time and appear under **Jobs**: **Waiting** → **Agents working**
   (the director conversation) → **Rendering** (local Remotion job).
3. When a job completes it moves to the **Library**. **⬇ Download** gets the MP4 and SRT/VTT from
   `outbox/<stem>/`. **Revise…** sends the note back to the queue with your comment. Failed jobs stay
   under Jobs with an **Error** badge until you revise or delete them.

Expected timings for a ~2.5-minute note:
- voiceover ~1 min
- storyboard 1-4 min
- preview stills ~1 min
- review under 1 min
- final render ~3-6 min on an 8-core machine

---

## 9. What the Studio implements (contract for the app)

This is the part of the work that happens outside Foundry, implemented in `lib/` (`foundry.js` for the
conversation loop, `tools.js` for the tools, `jobs.js` for jobs and the render queue, `config.js` for
settings). It drives the repo's `pipeline/` and `video/` code through
`python pipeline/notevid.py …`. Python is `python` on Windows and `python3` elsewhere; override it
with the `COLSNOTES_PYTHON` env var. All Studio files live under the storage root (`StorageRoot` in
`.env`): `inbox/`, `outbox/`, `trash/`, `logs.md` and `data/` (`jobs.json`, `studio.json` queue options,
and the pipeline's working files in `data/pipeline/`, passed as `COLSNOTES_DATA_DIR`). They are kept
separate from the repo's own `storyboards/`, `work/` and `notesvids/`.

### 9.1 Auth

`lib/foundry.js#getToken(settings, scope)` picks the credential from `AuthMode`. Tokens are cached
per scope, mode and tenant until 2 minutes before expiry:

| `AuthMode` | Credential |
|---|---|
| `azcli` | `AzureCliCredential({ tenantId? })`, which shells out to `az account get-access-token` for the signed-in user |
| `serviceprincipal` | `POST https://login.microsoftonline.com/<tenant>/oauth2/v2.0/token` with `grant_type=client_credentials` |

Scopes:

- `https://ai.azure.com/.default`: conversations, responses and agent reads
- `https://cognitiveservices.azure.com/.default`: gpt-audio Chat Completions. The Studio fetches
  this token and passes it to the Python pipeline as `AUDIO_ACCESS_TOKEN`, so the pipeline never sees
  the client secret.

### 9.2 Conversation loop (one conversation per agent invocation)

```
conv = POST {P}/openai/v1/conversations            {}      # no api-version on /openai/v1/* (400 if present)
resp = POST {P}/openai/v1/responses
       {"agent_reference":{"type":"agent_reference","name":<agent>},"conversation":conv.id,
        "input":[{"type":"message","role":"user","content":[...]}]}
while resp.output contains items with type == "function_call":
    outputs = [{"type":"function_call_output","call_id":c.call_id,"output":run_tool(c.name, json(c.arguments))}
               for c in function calls]                     # run in parallel where safe
    resp = POST responses {"agent_reference":..., "conversation":conv.id, "input":outputs}
final text = resp.output_text  → parse the last ```json block (type colsnotes.video.result)
```

- Return every tool output within **10 minutes** of the call.
- Tool errors go back to the agent as JSON (`{"error": "..."}`) rather than failing the loop, so the
  agent can recover.
- Cap the loop (e.g. 60 tool rounds per conversation) and persist `conversation id`, the last
  `response id` and the tool log on the job, so the library shows progress and survives restarts.
- The director message is the JSON `{"action":"create_video","stem":"note.113026","note_markdown":"...","options":{"voice":"ballad","autoRender":true,"quality":"final"}}`.

### 9.3 Tool implementations

All file paths are under the Studio's data folders. Stem = `note.<mmddyy>` from the file name.

| Tool | Studio implementation |
|---|---|
| `get_note_brief(stem)` | `python pipeline/notevid.py brief <stem>` (JSON on stdout) |
| `load_skill(name)` | Return `.github/skills/<name>/SKILL.md` |
| `generate_voiceover(stem, voice, force)` | `python pipeline/notevid.py voice <stem> [--voice v] [--force-voice]`, then return `work/<stem>/timings.json` trimmed to `{duration, sentences[{index,start,end,text}], warnings}`. Pass `ModelEndpoint` = audio endpoint and `AUDIO_ACCESS_TOKEN` (from 9.1, either mode) to the pipeline through its environment. |
| `get_sentence_timings(stem)` | From `work/<stem>/timings.json` |
| `get_example_storyboard()` | `storyboards/note.113026.storyboard.json` |
| `get_storyboard(stem)` | The storyboard file + `python pipeline/notevid.py validate <stem>` output |
| `save_storyboard(stem, storyboard_json)` | Parse the JSON (on failure return `{valid:false, errors:["Invalid JSON: …"]}`), force `noteId`, write `storyboards/<stem>.storyboard.json`, run `validate`, return `{valid, errors, warnings}` |
| `write_storyboard(stem, brief)` | **Relay**: run the conversation loop with `colsnotes-storyteller` (user message: `{"stem":..., "brief":...}`), executing its tools. Return `{summary: <its final text>, validation: <latest validate result>}` |
| `render_preview(stem)` | `python pipeline/notevid.py stills <stem>`, then return the still list and `work/<stem>/stills/contact.png` path |
| `review_video(stem)` | **Relay**: run the loop with `colsnotes-video-critic`. The user message content is `[{"type":"input_text","text":"Review stem <stem>"}, {"type":"input_image","image_url":"data:image/png;base64,<contact.png>"}]`. Return the critic's text |
| `lint_storyboard_layout(stem)` | Heuristics over the storyboard: graphics with y > 0.78 or x outside 0.12-0.88; props in the caption band or off-frame; speech/thought > 28 chars; actors < 0.14 apart; actors whose pose/expression never change; > 9 props+graphics in a scene |
| `start_render(stem, quality)` | Refuse if the storyboard is invalid or there's no voiceover. Otherwise queue a **local background job** `python pipeline/notevid.py render <stem> [--draft]`, parse `render NN%` for progress, and copy `notesvids/<stem>.mp4/.srt/.vtt` into `outbox/<stem>/` when done. Return `{jobId, status:"queued"}` immediately |
| `get_render_status(jobId)` | The job record |

Run only one render at a time per machine (Remotion uses all cores). Queue the rest.

### 9.4 Job states, queue and runs

`queued` (note in `inbox/`, shown in the **Queue**) → `pending` (**Waiting**: processing requested;
jobs run one at a time) → `submitted` / `in_process` (director conversation) → `awaiting_approval` (if
auto-render is off) → `rendering` (local job, with %) → `completed` (moves to the **Library**; the note
is archived to `outbox/<stem>/`) or `failed` (stays under **Jobs** with an **Error** badge).

- **Scheduler:** whenever nothing is underway, the Studio starts the oldest `pending` job. With
  **Process automatically** on (saved in `data/studio.json`) it then takes the oldest `queued` note.
- **Revise** (library, failed or awaiting jobs) moves the note back to `inbox/` as `queued` with the
  comment. When processed, it is sent to the director as `{"action":"revise","feedback":…}` if a
  storyboard exists, otherwise as a fresh `create_video` with the feedback. A revised storyboard is
  rendered automatically when auto-render is on. An empty comment on a failed job is a plain retry.
- **Delete** moves the note, and for library items the `outbox/<stem>/` folder, into `trash/`.

Each processing, revision or approved render starts a *run*. A run ends when the job reaches
`completed`, `failed` or `awaiting_approval`. During a run the Studio records:

- **Steps**: every conversation, every agent response (model, duration, tokens), every tool call
  (arguments, duration, result size, errors), narration and preview output, and render milestones.
  Shown in the job's collapsible **Debug log** (`GET /api/jobs/<id>/log`).
- **Usage**: `usage` from every Responses API turn (per agent + model), plus one `USAGE {json}` line
  that `pipeline/voiceover.py` prints per billed gpt-audio call (Chat Completions usage, with
  audio-token details). Priced with `foundry/pricing.json` and shown by the **$** button
  (`GET /api/jobs/<id>/usage`).
- **`logs.md`**: on run end, a section is appended with the cost table (Item | Tokens | Cost + total),
  all steps, and the files produced (path, count, size).

### 9.5 Result block returned by the director

```json
{"type": "colsnotes.video.result", "stem": "note.113026",
 "status": "rendering | awaiting_approval | succeeded | failed | needs_input",
 "logline": "Deal-hunter Dave goes full Cyber Monday until Col shows him the best deal of all: a decision.",
 "voice": "ballad", "voiceSeconds": 143.7,
 "review": {"verdict": "ship", "mustFix": []},
 "job": {"jobId": "113026-1a2b3c4d"},
 "message": "Storyboard approved by the critic; final render queued."}
```

The Studio should trust its own job records for file locations, not paths written by the model.

---

## 10. Smoke-test the agents without the Studio

Check the director's first tool call. This proves the agent, model and RBAC are all in place:

```powershell
$conv = Invoke-RestMethod -Method Post -Uri "$P/openai/v1/conversations" -Headers $H -Body '{}'
$body = @{ agent_reference=@{type="agent_reference"; name="colsnotes-video-director"}; conversation=$conv.id
           input=@(@{type="message"; role="user"; content='{"action":"create_video","stem":"note.113026","options":{"autoRender":false}}'}) } | ConvertTo-Json -Depth 10
(Invoke-RestMethod -Method Post -Uri "$P/openai/v1/responses" -Headers $H -Body $body).output |
  ? type -eq function_call | select name, arguments
```

Expect `get_note_brief` (or `load_skill`) with `{"stem":"note.113026"}`. Repeat for the storyteller
and critic with a short message to confirm they answer and request their tools.

Check gpt-audio with the Studio's identity. In az login mode this is just your CLI token. In
service principal mode, sign the CLI in as the SP first
(`az login --service-principal -u <appId> -p <secret> --tenant <tenant-id>`, then `az logout` and
sign back in as yourself afterwards):

```powershell
$AH = @{ Authorization = "Bearer $(az account get-access-token --resource https://cognitiveservices.azure.com --query accessToken -o tsv)"; "Content-Type"="application/json" }
$req = @{ model="gpt-audio-1.5"; modalities=@("text","audio"); audio=@{voice="ballad"; format="wav"}
          messages=@(@{role="user"; content="Read exactly: See you tomorrow."}) } | ConvertTo-Json -Depth 5
(Invoke-RestMethod -Method Post -Uri "https://<account>.services.ai.azure.com/openai/v1/chat/completions" -Headers $AH -Body $req).choices[0].message.audio.transcript
```

---

## 11. Updating behaviour later

| Change | Where |
|---|---|
| Brand, storyboard vocabulary, voice rules, pipeline docs | Edit `.github/skills/*/SKILL.md`. Agents pick it up on the next `load_skill`; no Foundry change needed |
| Agent personality, workflow or rules | Edit `foundry/agents/<role>.instructions.md`, then Studio **Agents setup** (6.1) publishes a new version |
| New tools | Add to `foundry/agents/tools.json` + the role's list in `agents.json` **and** implement them in `lib/tools.js`, then **Agents setup** |
| New background/pose/graphic | `video/src/components/*` + `video/src/vocab.json` + `note-storyboard` skill |
| Different chat model | **Agents setup**: pick the new deployment and apply (all three agents show **Differs**) |
| Narration model or voice | Studio settings (audio deployment, voice) |

---

## 12. Costs and limits

- Foundry bills only for model tokens: chat tokens for the three agents (the storyboard JSON is the
  largest output; the critic gets one image per review) and gpt-audio audio tokens (~2-3 minutes of
  speech per note, plus retries).
- The Studio estimates each run's cost (**$** button, `logs.md`) from `foundry/pricing.json`.
  Narration audio output ($64 per 1M tokens at list price) is usually the largest item; cached
  voiceover paragraphs cost nothing on later runs. These are estimates; your Azure invoice is the
  source of truth.
- No Foundry compute is billed, because nothing is hosted there. Rendering uses the Studio
  machine's CPU (Remotion/Chromium; plan ≥ 4 cores and 8 GB RAM).
- Each function call must return within 10 minutes. Keep the storyteller relay under that: it
  usually needs 1-4 minutes. If it gets close, stop the storyteller loop and return the latest
  validation so the director can decide.
- Conversations are retained by Foundry. The Studio may delete them after a job completes:
  `DELETE {P}/openai/v1/conversations/{id}`.

---

## 13. Troubleshooting

| Symptom | Fix |
|---|---|
| `InvalidAuthenticationTokenTenant` | The token is from the wrong tenant. Set **Tenant ID** in Settings to the tenant that owns the subscription (and, in az login mode, `az login --tenant <id>`). |
| `az login token failed (install the Azure CLI …)` | Mode A only: the Azure CLI isn't on the `PATH` of the process running the Studio. Install it and restart the terminal/service. |
| `az login token failed (run az login …)` | Mode A only: no CLI session for the OS user running the Studio, or it expired (`AADSTS700082`/`AADSTS50173`). Run `az login --tenant <id>` as that user. If the Studio runs as a service account, use mode B instead. |
| `Token request failed (401): AADSTS7000215` | Mode B: wrong or expired client secret. Reset it (`az ad sp credential reset`) and update Settings. |
| `Token request failed (400): AADSTS700016` | Mode B: the client ID doesn't exist in that tenant. Check client ID and tenant ID. |
| Mode B errors with `Missing settings: SPClientId…` | Service principal mode needs all three of tenant ID, client ID and secret. |
| 401/403 on `/openai/v1/responses` | The identity in use (your user in mode A, the SP in mode B) lacks **Azure AI User** on the project, or the token audience isn't `https://ai.azure.com`. |
| 401/403 on gpt-audio | The identity in use is missing **Cognitive Services User** on the account, or the audience isn't `https://cognitiveservices.azure.com`. |
| 404 agent not found | Agent name in Settings ≠ Foundry agent name (names are case-sensitive). |
| 404 on gpt-audio `model` | The audio deployment name in Settings doesn't match your deployment. |
| Agent replies but never calls tools | The agent was created in the portal without tools. Run **Agents setup** (6.1): it shows the agent as **Differs** (missing tools) and publishes a version with them. |
| Agents setup: 403 on `POST /agents` | The Studio identity lacks **Azure AI User** on the project (5A/5B), or the assignment hasn't applied yet. |
| Agents setup: "Couldn't list deployments" | Listing needs the same role. Type the deployment name under *Other…*; creating agents still works. |
| Agents setup: 400 mentioning `model` | The chosen deployment name doesn't exist in this project, or it doesn't support tools. |
| `api-version query parameter is not allowed when using /v1 path` | Requests to `{P}/openai/v1/*` (conversations, responses) must not carry `?api-version`; the project APIs (`{P}/agents`, `{P}/deployments`) require `?api-version=v1`. |
| `strict` schema errors on agent create | With `strict: true` every property must be in `required` and `additionalProperties:false`. |
| Tool output rejected / run expired | A tool took > 10 min. Make it async like `start_render`. |
| Voiceover "not verbatim" warnings | The director retries with `force`. If it persists, try another voice in Settings. |
| Storyboard never validates | Read the `errors` (they name scene, field and allowed values from `video/src/vocab.json`). Check the storyteller loaded `note-storyboard`. |
| Render fails: Chromium libraries / fonts | Install the Linux packages from section 2, and allow Google Fonts egress (or vendor the fonts into `video/public`). |
| TypeScript error in the Remotion bundler | Keep `typescript@5` in `video/package.json`. |

---

## 14. Checklist

- [ ] Foundry project created; chat model (tools + vision) and `gpt-audio-1.5` deployed.
- [ ] Sign-in mode chosen. **A:** Azure CLI installed and `az login` done as the Studio's OS user, or **B:** service principal available. The identity has **Azure AI User** (project) and **Cognitive Services User** (account).
- [ ] Studio settings saved (section 7: endpoint + sign-in).
- [ ] **Agents setup** run: `colsnotes-video-director`, `colsnotes-storyteller` and `colsnotes-video-critic` show **Up to date**.
- [ ] Smoke tests in section 10 pass (director requests a tool; gpt-audio returns a transcript).
- [ ] Studio prerequisites installed (Node, Python, `video` npm packages, Chromium libraries on Linux).
- [ ] The connection test in Settings passes.
- [ ] One note processed end to end; the MP4 + SRT/VTT downloaded from the library.
- [ ] Secrets only in `.env.local`; no `.env*` files committed.
