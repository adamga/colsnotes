// Microsoft Foundry client for Col's Notes Studio.
// Prompt agents are invoked through the project's OpenAI-compatible Responses API
// ({project}/openai/v1/responses with an agent_reference). Every function tool the agents call is
// executed here, in the Studio, and returned as function_call_output (see foundry/foundrycreate.md §9).

const AUTHORITY = () => (process.env.AZURE_AUTHORITY_HOST || 'https://login.microsoftonline.com').replace(/\/$/, '');
export const SCOPES = {
  agents: 'https://ai.azure.com/.default',
  audio: 'https://cognitiveservices.azure.com/.default',
};
const API_VERSION = 'v1';
const ACTIVE = new Set(['queued', 'in_progress']);

export const options = {
  pollMs: Number(process.env.FOUNDRY_POLL_MS || 1500),
  maxRounds: 60,
  responseTimeoutMs: 9 * 60_000,
};

const tokenCache = new Map();
const cliCredentials = new Map();

// Credential factory for az login mode (overridable in tests).
export const credentials = {
  async azureCli(tenantId) {
    const { AzureCliCredential } = await import('@azure/identity');
    return new AzureCliCredential(tenantId ? { tenantId } : {});
  },
};

export const authMode = (s) => (s.AuthMode === 'serviceprincipal' ? 'serviceprincipal' : 'azcli');

/**
 * Entra token for `scope`, per the configured AuthMode:
 *  - azcli: the user signed in with `az login` (OIDC), via AzureCliCredential (optional tenant).
 *  - serviceprincipal: client-credentials grant for the configured app registration.
 */
export async function getToken(s, scope = SCOPES.agents) {
  const mode = authMode(s);
  const key = `${scope}|${mode}|${s.SPTenantId || ''}|${mode === 'serviceprincipal' ? `${s.SPClientId}|${s.SPClientSecret}` : ''}`;
  const cached = tokenCache.get(key);
  if (cached && cached.expires > Date.now() + 120_000) return cached.token;
  let token;
  let expires;
  if (mode === 'serviceprincipal') {
    const missing = ['SPTenantId', 'SPClientId', 'SPClientSecret'].filter((k) => !s[k]);
    if (missing.length) throw new Error(`Service principal mode needs ${missing.join(', ')}`);
    const res = await fetch(`${AUTHORITY()}/${encodeURIComponent(s.SPTenantId)}/oauth2/v2.0/token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'client_credentials', client_id: s.SPClientId, client_secret: s.SPClientSecret, scope }),
    });
    const body = await res.json().catch(() => ({}));
    if (!res.ok) throw new Error(`Token request failed (${res.status}): ${body.error_description || body.error || 'unknown error'}`);
    token = body.access_token;
    expires = Date.now() + Number(body.expires_in || 3600) * 1000;
  } else {
    const tenant = s.SPTenantId || '';
    if (!cliCredentials.has(tenant)) cliCredentials.set(tenant, await credentials.azureCli(tenant || undefined));
    let t;
    try {
      t = await cliCredentials.get(tenant).getToken(scope);
    } catch (e) {
      const msg = String(e.message || e).split('\n')[0];
      const hint = /could not be found|not installed/i.test(msg)
        ? 'install the Azure CLI, then `az login`'
        : `run \`az login${tenant ? ` --tenant ${tenant}` : ''}\` as the user running the Studio`;
      throw new Error(`az login token failed (${hint}): ${msg}`);
    }
    if (!t) throw new Error('Azure CLI returned no token');
    token = t.token;
    expires = t.expiresOnTimestamp;
  }
  tokenCache.set(key, { token, expires });
  return token;
}

export function projectUrl(s, suffix) {
  const p = String(s.ProjectEndpoint || '').replace(/\/+$/, '');
  if (!p) throw new Error('Project endpoint is not configured');
  const u = new URL(`${p}${suffix}`);
  // Project APIs (/agents, /deployments) need api-version; the OpenAI-compatible /openai/v1/* routes reject it.
  if (!/^\/openai\/v1\//.test(suffix) && !u.searchParams.has('api-version')) u.searchParams.set('api-version', API_VERSION);
  return u;
}

async function call(s, method, url, body) {
  const token = await getToken(s, SCOPES.agents);
  const res = await fetch(url, {
    method,
    headers: { Authorization: `Bearer ${token}`, ...(body ? { 'Content-Type': 'application/json' } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const text = await res.text();
  let json;
  try { json = text ? JSON.parse(text) : {}; } catch { json = { raw: text }; }
  if (!res.ok) {
    const msg = json?.error?.message || json?.message || text.slice(0, 300) || res.statusText;
    throw Object.assign(new Error(`Foundry ${method} ${url.pathname} failed (${res.status}): ${msg}`), { status: res.status });
  }
  return json;
}

export const request = call;
export const getAgent = (s, name) => call(s, 'GET', projectUrl(s, `/agents/${encodeURIComponent(name)}`));
export const createAgent = (s, body) => call(s, 'POST', projectUrl(s, '/agents'), body);
export const createAgentVersion = (s, name, body) => call(s, 'POST', projectUrl(s, `/agents/${encodeURIComponent(name)}/versions`), body);
export const listDeployments = (s) => call(s, 'GET', projectUrl(s, '/deployments'));
export const createConversation = (s) => call(s, 'POST', projectUrl(s, '/openai/v1/conversations'), {});
export const deleteConversation = (s, id) => call(s, 'DELETE', projectUrl(s, `/openai/v1/conversations/${encodeURIComponent(id)}`));
export const getResponse = (s, id) => call(s, 'GET', projectUrl(s, `/openai/v1/responses/${encodeURIComponent(id)}`));

const sleep = (ms, signal) => new Promise((resolve, reject) => {
  const t = setTimeout(resolve, ms);
  signal?.addEventListener('abort', () => { clearTimeout(t); reject(signal.reason || new Error('Aborted')); }, { once: true });
});

let backgroundSupported = true;

/** Create a response for `agent` in `conversation`; background mode + polling so long model turns never hit HTTP timeouts. */
export async function respond(s, { agent, conversation, input, signal }) {
  const body = { agent_reference: { type: 'agent_reference', name: agent }, conversation, input };
  let resp;
  if (backgroundSupported) {
    try {
      resp = await call(s, 'POST', projectUrl(s, '/openai/v1/responses'), { ...body, background: true });
    } catch (e) {
      if (e.status !== 400 || !/background/i.test(e.message)) throw e;
      backgroundSupported = false; // service rejected background mode: fall back to synchronous calls
    }
  }
  if (!resp) resp = await call(s, 'POST', projectUrl(s, '/openai/v1/responses'), body);
  const deadline = Date.now() + options.responseTimeoutMs;
  while (ACTIVE.has(resp.status)) {
    if (Date.now() > deadline) throw new Error(`Agent ${agent} did not finish within ${options.responseTimeoutMs / 60000} minutes`);
    await sleep(options.pollMs, signal);
    resp = await getResponse(s, resp.id);
  }
  if (resp.status && resp.status !== 'completed') {
    throw new Error(`Agent ${agent} run ${resp.status}: ${resp.error?.message || resp.incomplete_details?.reason || 'no details'}`);
  }
  return resp;
}

export function outputText(resp) {
  if (typeof resp.output_text === 'string' && resp.output_text) return resp.output_text;
  const parts = [];
  for (const item of resp.output || []) {
    if (item.type !== 'message') continue;
    for (const c of item.content || []) if (typeof c.text === 'string') parts.push(c.text);
  }
  return parts.join('\n');
}

export const functionCalls = (resp) => (resp.output || []).filter((o) => o.type === 'function_call');

/**
 * Run one agent conversation to completion, executing its function calls with `tools[name](args)`.
 * Tool results (or errors) are returned to the agent as JSON strings so it can recover.
 */
export async function runAgent(s, { agent, message, tools, onEvent = () => {}, signal, maxRounds = options.maxRounds }) {
  const conv = await createConversation(s);
  onEvent({ type: 'conversation', agent, conversationId: conv.id });
  const content = typeof message === 'string' ? [{ type: 'input_text', text: message }] : message;
  const turn = async (input) => {
    const t0 = Date.now();
    const r = await respond(s, { agent, conversation: conv.id, input, signal });
    onEvent({ type: 'response', agent, model: r.model || null, usage: r.usage || null, responseId: r.id, ms: Date.now() - t0, toolCalls: functionCalls(r).length });
    return r;
  };
  let resp = await turn([{ type: 'message', role: 'user', content }]);
  for (let round = 0; ; round++) {
    const calls = functionCalls(resp);
    if (!calls.length) break;
    if (round >= maxRounds) throw new Error(`Agent ${agent} exceeded ${maxRounds} tool rounds`);
    const outputs = await Promise.all(calls.map(async (c) => {
      let args = {};
      try { args = c.arguments ? JSON.parse(c.arguments) : {}; } catch { /* fall through with empty args */ }
      onEvent({ type: 'tool', agent, name: c.name, args });
      const t0 = Date.now();
      let output;
      let ok = true;
      try {
        const fn = tools[c.name];
        if (!fn) throw new Error(`Unknown tool ${c.name}`);
        output = await fn(args);
        if (output && typeof output === 'object' && output.error) ok = false;
      } catch (e) {
        ok = false;
        output = { error: e.message || String(e) };
        onEvent({ type: 'tool_error', agent, name: c.name, error: output.error });
      }
      const str = typeof output === 'string' ? output : JSON.stringify(output);
      onEvent({ type: 'tool_done', agent, name: c.name, ok, ms: Date.now() - t0, bytes: Buffer.byteLength(str || ''), error: ok ? null : (output?.error || null) });
      return { type: 'function_call_output', call_id: c.call_id, output: str };
    }));
    resp = await turn(outputs);
  }
  const text = outputText(resp);
  onEvent({ type: 'done', agent, text });
  return { text, conversationId: conv.id, responseId: resp.id };
}

/** Parse the last ```json block (or trailing {...}) from an agent's final message. */
export function extractResult(raw) {
  const text = String(raw || '');
  const fenced = [...text.matchAll(/```(?:json)?\s*([\s\S]*?)```/g)].map((m) => m[1]).reverse();
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start >= 0 && end > start) fenced.push(text.slice(start, end + 1));
  for (const c of fenced) {
    try { return JSON.parse(c); } catch { /* try next */ }
  }
  return null;
}
