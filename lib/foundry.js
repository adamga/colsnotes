// Minimal Microsoft Foundry Agent Service client (OpenAI-compatible Responses protocol).
// Auth: Entra ID client-credentials with the configured service principal.

const AUTHORITY = (process.env.AZURE_AUTHORITY_HOST || 'https://login.microsoftonline.com').replace(/\/$/, '');
const SCOPE = process.env.FOUNDRY_SCOPE || 'https://ai.azure.com/.default';
const API_VERSION = 'v1';

const tokenCache = new Map();

export async function getToken(s) {
  const key = `${s.SPTenantId}|${s.SPClientId}|${s.SPClientSecret}`;
  const cached = tokenCache.get(key);
  if (cached && cached.expires > Date.now() + 120_000) return cached.token;
  const res = await fetch(`${AUTHORITY}/${encodeURIComponent(s.SPTenantId)}/oauth2/v2.0/token`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'client_credentials',
      client_id: s.SPClientId,
      client_secret: s.SPClientSecret,
      scope: SCOPE,
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`Token request failed (${res.status}): ${body.error_description || body.error || 'unknown error'}`);
  tokenCache.set(key, { token: body.access_token, expires: Date.now() + Number(body.expires_in || 3600) * 1000 });
  return body.access_token;
}

/**
 * Resolve URLs from the configured endpoint. Accepts either:
 *  - a project endpoint: https://<res>.services.ai.azure.com/api/projects/<project> (+ AgentName), or
 *  - a full agent responses URL: .../agents/<name>/endpoint/protocols/openai/responses
 */
export function resolveEndpoints(s) {
  const raw = String(s.ModelEndpoint || '').trim();
  if (!raw) throw new Error('Foundry endpoint is not configured');
  const url = new URL(raw);
  url.search = '';
  let p = url.pathname.replace(/\/+$/, '');
  let responses;
  const proj = p.match(/^(.*\/api\/projects\/[^/]+)/);
  if (/\/responses$/.test(p)) {
    responses = `${url.origin}${p}`;
  } else if (proj) {
    if (!s.AgentName) throw new Error('Agent name is not configured');
    responses = `${url.origin}${proj[1]}/agents/${encodeURIComponent(s.AgentName)}/endpoint/protocols/openai/responses`;
  } else {
    throw new Error('Endpoint must be a Foundry project endpoint (…/api/projects/<project>) or an agent responses URL');
  }
  const project = proj ? `${url.origin}${proj[1]}` : url.origin;
  return { responses, project, origin: url.origin };
}

async function call(s, method, url, body) {
  const token = await getToken(s);
  const u = new URL(url);
  if (!u.searchParams.has('api-version')) u.searchParams.set('api-version', API_VERSION);
  const res = await fetch(u, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
  if (!res.ok) {
    const msg = json?.error?.message || json?.message || text.slice(0, 300) || res.statusText;
    throw new Error(`Foundry ${method} ${u.pathname} failed (${res.status}): ${msg}`);
  }
  return json;
}

export function buildPrompt(fileName, content) {
  return [
    `Make the Col's Notes animated video for the note "${fileName}" below.`,
    'Follow the note-video-director workflow (verbatim Scouse voiceover, storyboard, QA, 1080p render, subtitles).',
    'When finished, return the rendered MP4 video and its SRT subtitle file as output files.',
    'Finish with a JSON object: {"files":[{"name":"<stem>.mp4","url":"..."},{"name":"<stem>.srt","url":"..."}]}',
    '(use "base64" instead of "url" if no download URL is available).',
    '',
    `--- ${fileName} ---`,
    content,
  ].join('\n');
}

export async function submit(s, fileName, content) {
  const { responses } = resolveEndpoints(s);
  return call(s, 'POST', responses, {
    input: [{ role: 'user', content: buildPrompt(fileName, content) }],
    background: true,
    store: true,
    metadata: { source: 'colsnotes-studio', note: fileName.slice(0, 64) },
  });
}

export async function getResponse(s, id) {
  const { responses } = resolveEndpoints(s);
  return call(s, 'GET', `${responses}/${encodeURIComponent(id)}`);
}

// queued -> submitted, in_progress -> in_process, completed -> completed, anything else terminal -> failed
export function mapStatus(status) {
  switch (status) {
    case 'queued': return 'submitted';
    case 'in_progress': return 'in_process';
    case 'completed': return 'completed';
    case 'failed': case 'cancelled': case 'incomplete': case 'expired': return 'failed';
    default: return 'submitted';
  }
}

function findJson(text) {
  const fenced = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]);
  const candidates = [...fenced.reverse()];
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) candidates.push(text.slice(start, end + 1));
  for (const c of candidates) {
    try { return JSON.parse(c); } catch { /* try next */ }
  }
  return null;
}

function normalizeEntry(entry, fallbackName) {
  if (!entry) return null;
  if (typeof entry === 'string') {
    return /^https?:\/\//.test(entry) ? { name: fallbackName || entry.split('?')[0].split('/').pop(), url: entry } : null;
  }
  const name = entry.name || entry.filename || entry.file_name || fallbackName ||
    (entry.url ? entry.url.split('?')[0].split('/').pop() : undefined);
  return { name, url: entry.url || entry.download_url, base64: entry.base64 || entry.data, content: entry.content };
}

/** Collect candidate output files from a completed response (container citations + JSON in output text). */
export function extractFiles(response) {
  const files = [];
  const texts = [];
  for (const item of response.output || []) {
    for (const part of item.content || []) {
      if (typeof part.text === 'string') texts.push(part.text);
      for (const a of part.annotations || []) {
        if (a.type === 'container_file_citation' && a.file_id) {
          files.push({ name: a.filename, containerId: a.container_id, fileId: a.file_id });
        } else if (a.type === 'file_path' && a.file_id) {
          files.push({ name: a.filename || a.text?.split('/').pop(), fileId: a.file_id });
        }
      }
    }
  }
  if (typeof response.output_text === 'string') texts.push(response.output_text);
  const json = findJson(texts.join('\n'));
  if (json) {
    for (const f of json.files || []) {
      const n = normalizeEntry(f);
      if (n) files.push(n);
    }
    const video = normalizeEntry(json.video || json.videoUrl || json.mp4, json.videoName);
    const subs = normalizeEntry(json.subtitles || json.subtitle || json.subtitleUrl || json.srt, json.subtitleName);
    if (video) files.push({ ...video, kind: 'video' });
    if (subs) files.push({ ...subs, kind: 'subtitle' });
  }
  return files.filter((f) => f.url || f.base64 || f.content || f.fileId);
}

export function pickOutputs(files) {
  const ext = (f) => (f.name || '').toLowerCase().split('.').pop();
  const video = files.find((f) => f.kind === 'video' || ext(f) === 'mp4');
  const subtitle = files.find((f) => f.kind === 'subtitle' || ext(f) === 'srt') ||
    files.find((f) => ext(f) === 'vtt');
  return { video, subtitle };
}

export async function downloadFile(s, file) {
  if (file.base64) return Buffer.from(file.base64, 'base64');
  if (typeof file.content === 'string') return Buffer.from(file.content, 'utf8');
  const { project, origin } = resolveEndpoints(s);
  let url;
  let auth = true;
  if (file.containerId) url = `${project}/openai/v1/containers/${encodeURIComponent(file.containerId)}/files/${encodeURIComponent(file.fileId)}/content`;
  else if (file.fileId) url = `${project}/openai/v1/files/${encodeURIComponent(file.fileId)}/content`;
  else {
    url = file.url;
    auth = new URL(url).origin === origin; // never send our token to third-party hosts (e.g. SAS URLs)
  }
  const headers = auth ? { Authorization: `Bearer ${await getToken(s)}` } : {};
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`Download of ${file.name || url} failed (${res.status})`);
  return Buffer.from(await res.arrayBuffer());
}
