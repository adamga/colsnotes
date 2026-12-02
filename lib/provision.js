// Automatic setup of the three Col's Notes prompt agents in the configured Foundry project.
// Definitions live in foundry/agents/ (agents.json + <role>.instructions.md + tools.json) and are
// created/updated over the project REST API with the Studio's own token (no Azure CLI needed).
import fs from 'node:fs';
import path from 'node:path';
import * as foundry from './foundry.js';

const NON_CHAT = /audio|realtime|embed|tts|whisper|transcribe|dall-?e|image|sora|speech|flux|diffusion|imagen|rerank/i;

export function loadSpecs(appDir) {
  const dir = path.join(appDir, 'foundry', 'agents');
  const tools = JSON.parse(fs.readFileSync(path.join(dir, 'tools.json'), 'utf8'));
  return JSON.parse(fs.readFileSync(path.join(dir, 'agents.json'), 'utf8')).map((a) => ({
    ...a,
    instructions: fs.readFileSync(path.join(dir, a.instructions), 'utf8').trim(),
    tools: a.tools.map((n) => {
      if (!tools[n]) throw new Error(`foundry/agents/agents.json: unknown tool "${n}" for ${a.role}`);
      return tools[n];
    }),
  }));
}

export function desiredAgent(spec, name, model) {
  return {
    name,
    description: spec.description,
    definition: { kind: 'prompt', model, instructions: spec.instructions, tools: spec.tools },
  };
}

// Key-order independent JSON for comparisons (the service may return keys in another order).
function canon(v) {
  if (Array.isArray(v)) return `[${v.map(canon).join(',')}]`;
  if (v && typeof v === 'object') return `{${Object.keys(v).sort().map((k) => `${JSON.stringify(k)}:${canon(v[k])}`).join(',')}}`;
  return JSON.stringify(v ?? null);
}

const toolKey = (t) => canon({ name: t.name, description: t.description || '', parameters: t.parameters || {} });

/** What differs between the live definition and the desired one (empty = up to date). */
export function diffDefinition(current = {}, desired) {
  const out = [];
  if (current.kind && current.kind !== 'prompt') out.push(`kind is ${current.kind}`);
  if (current.model !== desired.model) out.push(`model ${current.model || '(none)'} → ${desired.model}`);
  if ((current.instructions || '').trim() !== desired.instructions.trim()) out.push('instructions');
  const have = new Map((current.tools || []).filter((t) => t.type === 'function').map((t) => [t.name, toolKey(t)]));
  const want = new Map(desired.tools.map((t) => [t.name, toolKey(t)]));
  const missing = [...want.keys()].filter((n) => !have.has(n));
  const extra = [...have.keys()].filter((n) => !want.has(n));
  const changed = [...want.keys()].filter((n) => have.has(n) && have.get(n) !== want.get(n));
  if (missing.length) out.push(`missing tools: ${missing.join(', ')}`);
  if (extra.length) out.push(`extra tools: ${extra.join(', ')}`);
  if (changed.length) out.push(`changed tools: ${changed.join(', ')}`);
  return out;
}

const latest = (agent) => agent?.versions?.latest || agent || {};

async function getAgentOrNull(s, name, client) {
  try {
    return await client.getAgent(s, name);
  } catch (e) {
    if (e.status === 404) return null;
    throw e;
  }
}

export async function listModelDeployments(s, client = foundry) {
  const r = await client.listDeployments(s);
  return (r.value || r.data || []).map((d) => ({
    name: d.name,
    model: d.modelName || d.model?.name || '',
    version: d.modelVersion || d.model?.version || '',
    chat: !NON_CHAT.test(`${d.name} ${d.modelName || ''}`) &&
      (!d.capabilities || d.capabilities.chat_completion === undefined || String(d.capabilities.chat_completion) === 'true'),
  }));
}

/** Current state of each agent vs. the repo definitions, plus the deployments to pick a model from. */
export async function plan(s, { appDir, model, client = foundry } = {}) {
  const specs = loadSpecs(appDir);
  let deployments = [];
  let deploymentsError = null;
  try {
    deployments = await listModelDeployments(s, client);
  } catch (e) {
    deploymentsError = e.message;
  }
  const agents = [];
  for (const spec of specs) {
    const name = s[spec.setting] || spec.defaultName;
    const entry = { role: spec.role, setting: spec.setting, name, tools: spec.tools.map((t) => t.name) };
    try {
      const live = await getAgentOrNull(s, name, client);
      const def = latest(live).definition || {};
      entry.currentModel = def.model || null;
      entry.currentVersion = latest(live).version || null;
      const target = model || def.model;
      if (!live) entry.status = 'missing';
      else {
        entry.differences = target ? diffDefinition(def, desiredAgent(spec, name, target).definition) : ['model not chosen'];
        entry.status = entry.differences.length ? 'outdated' : 'up_to_date';
      }
    } catch (e) {
      entry.status = 'error';
      entry.error = e.message;
    }
    agents.push(entry);
  }
  const used = agents.map((a) => a.currentModel).find(Boolean);
  const chat = deployments.filter((d) => d.chat).sort((a, b) => Number(!/^gpt-/i.test(a.model || a.name)) - Number(!/^gpt-/i.test(b.model || b.name)));
  const defaultModel = model || (used && deployments.some((d) => d.name === used) ? used : null) || chat[0]?.name || used || '';
  const audio = { name: s.AudioDeployment, found: deploymentsError ? null : deployments.some((d) => d.name === s.AudioDeployment) };
  return { agents, deployments, deploymentsError, defaultModel, audio };
}

/**
 * Create missing agents and publish a new version of agents whose definition differs.
 * `roles` limits which agents are touched; `force` publishes a new version even when up to date.
 */
export async function apply(s, { appDir, model, roles, force = false, client = foundry } = {}) {
  if (!model || !/^[\w.\-]{1,64}$/.test(model)) throw Object.assign(new Error('Choose a chat model deployment name'), { status: 400 });
  const results = [];
  for (const spec of loadSpecs(appDir)) {
    if (roles && !roles.includes(spec.role)) continue;
    const name = s[spec.setting] || spec.defaultName;
    const want = desiredAgent(spec, name, model);
    const r = { role: spec.role, name };
    try {
      const live = await getAgentOrNull(s, name, client);
      if (!live) {
        try {
          r.version = latest(await client.createAgent(s, want)).version || null;
          r.action = 'created';
        } catch (e) {
          if (e.status !== 409) throw e; // created concurrently: fall through to a new version
          r.version = latest(await client.createAgentVersion(s, name, { description: want.description, definition: want.definition })).version || null;
          r.action = 'updated';
        }
      } else if (force || diffDefinition(latest(live).definition, want.definition).length) {
        r.version = latest(await client.createAgentVersion(s, name, { description: want.description, definition: want.definition })).version || null;
        r.action = 'updated';
      } else {
        r.version = latest(live).version || null;
        r.action = 'unchanged';
      }
    } catch (e) {
      r.action = 'failed';
      r.error = e.message;
    }
    results.push(r);
  }
  return { ok: results.every((r) => r.action !== 'failed'), results };
}
