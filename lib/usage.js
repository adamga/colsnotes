// Token usage + cost accounting for Studio runs (agents via the Responses API, narration via gpt-audio).
import fs from 'node:fs';
import path from 'node:path';

const FIELDS = ['input', 'cachedInput', 'audioInput', 'output', 'audioOutput', 'reasoning'];

/** Normalise Responses API or Chat Completions usage to {input, cachedInput, audioInput, output, audioOutput, reasoning}. */
export function normalizeUsage(u = {}) {
  const inD = u.input_tokens_details || u.prompt_tokens_details || {};
  const outD = u.output_tokens_details || u.completion_tokens_details || {};
  return {
    input: Number(u.input_tokens ?? u.prompt_tokens ?? 0),
    cachedInput: Number(inD.cached_tokens || 0),
    audioInput: Number(inD.audio_tokens || 0),
    output: Number(u.output_tokens ?? u.completion_tokens ?? 0),
    audioOutput: Number(outD.audio_tokens || 0),
    reasoning: Number(outD.reasoning_tokens || 0),
  };
}

export function loadPricing(appDir) {
  try {
    return JSON.parse(fs.readFileSync(path.join(appDir, 'foundry', 'pricing.json'), 'utf8'));
  } catch {
    return { models: {} };
  }
}

/** Price entry for a deployment/model name: exact key, else the longest key that prefixes it. */
export function priceFor(pricing, model) {
  const models = pricing?.models || {};
  const m = String(model || '').toLowerCase();
  if (models[m]) return models[m];
  const key = Object.keys(models).filter((k) => m.startsWith(k.toLowerCase())).sort((a, b) => b.length - a.length)[0];
  return key ? models[key] : null;
}

/** USD cost of normalised usage; null when the model has no price. Cached/audio tokens are subsets of input/output. */
export function costOf(n, price) {
  if (!price) return null;
  const textIn = Math.max(0, n.input - n.cachedInput - n.audioInput);
  const textOut = Math.max(0, n.output - n.audioOutput);
  return (
    textIn * price.input +
    n.cachedInput * (price.cachedInput ?? price.input) +
    n.audioInput * (price.audioInput ?? price.input) +
    textOut * price.output +
    n.audioOutput * (price.audioOutput ?? price.output)
  ) / 1e6;
}

/** Add one call's usage to a run's usage map, keyed by item (agent or narration) + model. */
export function addUsage(map, { item, model, usage }) {
  const n = normalizeUsage(usage);
  const key = `${item}|${model || '?'}`;
  const e = map[key] || (map[key] = { item, model: model || '?', calls: 0, ...Object.fromEntries(FIELDS.map((f) => [f, 0])) });
  e.calls += 1;
  for (const f of FIELDS) e[f] += n[f];
  return n;
}

/** Rows + totals for display: tokens = input + output; cost null when unpriced. */
export function summarize(map = {}, pricing) {
  const rows = Object.values(map).map((e) => {
    const cost = costOf(e, priceFor(pricing, e.model));
    return { ...e, tokens: e.input + e.output, cost };
  }).sort((a, b) => (b.cost ?? -1) - (a.cost ?? -1));
  const total = {
    calls: rows.reduce((s, r) => s + r.calls, 0),
    tokens: rows.reduce((s, r) => s + r.tokens, 0),
    input: rows.reduce((s, r) => s + r.input, 0),
    output: rows.reduce((s, r) => s + r.output, 0),
    cost: rows.reduce((s, r) => s + (r.cost || 0), 0),
    unpriced: rows.filter((r) => r.cost === null).map((r) => r.model),
  };
  return { rows, total };
}

export const fmtInt = (n) => Number(n || 0).toLocaleString('en-US');
export const fmtCost = (c) => (c === null || c === undefined ? 'n/a (no price)' : `$${c < 0.01 && c > 0 ? c.toFixed(4) : c.toFixed(2)}`);

/** One-line description of a usage row, e.g. "in 12,000 (cached 8,000) / out 1,500 (reasoning 600)". */
export function describe(r) {
  const parts = [`in ${fmtInt(r.input)}`];
  const inX = [r.cachedInput && `cached ${fmtInt(r.cachedInput)}`, r.audioInput && `audio ${fmtInt(r.audioInput)}`].filter(Boolean);
  if (inX.length) parts[0] += ` (${inX.join(', ')})`;
  let out = `out ${fmtInt(r.output)}`;
  const outX = [r.audioOutput && `audio ${fmtInt(r.audioOutput)}`, r.reasoning && `reasoning ${fmtInt(r.reasoning)}`].filter(Boolean);
  if (outX.length) out += ` (${outX.join(', ')})`;
  return `${parts[0]} / ${out}`;
}
