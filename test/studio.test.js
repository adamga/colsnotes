import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import * as foundry from '../lib/foundry.js';

foundry.options.pollMs = 5;

// ---------------------------------------------------------------- mock Entra + Foundry project
const STEM = 'note.120126';
const SB = JSON.stringify({ cast: { col: {} }, scenes: [{ sentences: [0], background: { preset: 'park' } }] });
const seen = { outputs: [], conversations: [], inputs: [], tokens: [], agentWrites: [] };
const agentStore = new Map();
let directorScript;
const scripts = {
  'colsnotes-storyteller': [
    [{ name: 'load_skill', args: { name: 'note-storyboard' } }, { name: 'save_storyboard', args: { stem: STEM, storyboard_json: SB } }],
    'Logline: Dave learns kindness.',
  ],
  'colsnotes-video-critic': [[{ name: 'lint_storyboard_layout', args: { stem: STEM } }], 'VERDICT: ship\nMUST FIX:\n- none'],
};
const fullDirector = (autoRender) => [
  [{ name: 'get_note_brief', args: { stem: STEM } }, { name: 'get_note_brief', args: { stem: 'note.999999' } }],
  [{ name: 'generate_voiceover', args: { stem: STEM, voice: null, force: null } }],
  [{ name: 'write_storyboard', args: { stem: STEM, brief: 'Be kind' } }],
  [{ name: 'render_preview', args: { stem: STEM } }],
  [{ name: 'review_video', args: { stem: STEM } }],
  ...(autoRender ? [[{ name: 'start_render', args: { stem: STEM, quality: 'final' } }]] : []),
  'All done!\n```json\n{"type":"colsnotes.video.result","stem":"note.120126","status":"' + (autoRender ? 'rendering' : 'awaiting_approval') + '","logline":"Dave learns kindness."}\n```',
];

const convs = new Map(); // id -> { agent, round }
const responses = new Map();
let nextId = 1;

function step(agent, round, stem = STEM) {
  const script = agent === 'colsnotes-video-director' ? directorScript : scripts[agent];
  const raw = script[Math.min(round, script.length - 1)];
  // Scripts are written for STEM; replay them for whichever note this conversation is about.
  const s = JSON.parse(JSON.stringify(raw).replaceAll(STEM, stem));
  if (typeof s === 'string') return [{ type: 'message', role: 'assistant', content: [{ type: 'output_text', text: s }] }];
  return s.map((c) => ({ type: 'function_call', call_id: `call_${nextId++}`, name: c.name, arguments: JSON.stringify(c.args) }));
}

const mock = http.createServer((req, res) => {
  const send = (code, body) => { res.writeHead(code, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(body)); };
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.endsWith('/oauth2/v2.0/token')) {
      const scope = new URLSearchParams(body).get('scope');
      seen.tokens.push(scope);
      return send(200, { access_token: scope.includes('cognitiveservices') ? 'tok-audio' : 'tok-agents', expires_in: 3600 });
    }
    if (req.headers.authorization !== 'Bearer tok-agents') return send(401, { error: { message: 'bad token' } });
    const p = url.pathname.replace('/api/projects/p1', '');
    // Mirror the service: project APIs require api-version=v1; /openai/v1/* rejects any api-version.
    if (p.startsWith('/openai/v1/')) {
      if (url.searchParams.has('api-version')) return send(400, { error: { message: 'api-version query parameter is not allowed when using /v1 path' } });
    } else if (url.searchParams.get('api-version') !== 'v1') return send(400, { error: { message: 'api-version' } });
    const agentGet = p.match(/^\/agents\/([^/]+)$/);
    if (req.method === 'GET' && agentGet && agentStore.has(agentGet[1])) return send(200, agentStore.get(agentGet[1]));
    if (req.method === 'GET' && agentGet) {
      if (!Object.keys(scripts).concat('colsnotes-video-director').includes(agentGet[1])) return send(404, { error: { message: 'agent not found' } });
      return send(200, { name: agentGet[1], versions: { latest: { definition: { kind: 'prompt', model: 'gpt-6.1-sol', tools: [{ type: 'function', name: 'x' }] } } } });
    }
    if (req.method === 'GET' && p === '/deployments') {
      return send(200, { value: [
        { name: 'gpt-6.1-sol', modelName: 'gpt-6.1-sol', modelVersion: '2026-10-01', capabilities: { chat_completion: 'true' } },
        { name: 'gpt-audio-1.5', modelName: 'gpt-audio-1.5', capabilities: { chat_completion: 'true' } },
      ] });
    }
    const agentPost = p.match(/^\/agents(?:\/([^/]+)\/versions)?$/);
    if (req.method === 'POST' && agentPost) {
      const b = JSON.parse(body);
      const name = agentPost[1] || b.name;
      if (!agentPost[1] && agentStore.has(name)) return send(409, { error: { message: 'exists' } });
      const version = String((Number(agentStore.get(name)?.versions.latest.version) || 0) + 1);
      seen.agentWrites.push({ name, version, kind: agentPost[1] ? 'version' : 'create', body: b });
      // Echo with keys reordered, like a real service might, to exercise order-independent diffs.
      const definition = JSON.parse(JSON.stringify(b.definition, (k, v) => (v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).reverse()) : v)));
      const latest = { version, description: b.description, definition };
      agentStore.set(name, { name, versions: { latest } });
      return send(200, agentPost[1] ? latest : agentStore.get(name));
    }
    if (req.method === 'POST' && p === '/openai/v1/conversations') {
      const id = `conv_${nextId++}`;
      convs.set(id, { round: 0 });
      return send(200, { id });
    }
    if (req.method === 'POST' && p === '/openai/v1/responses') {
      const b = JSON.parse(body);
      const conv = convs.get(b.conversation);
      if (b.agent) return send(400, { error: { message: "The 'agent' property is deprecated. Use 'agent_reference' instead." } });
      if (!conv || b.agent_reference?.type !== 'agent_reference') return send(400, { error: { message: 'bad request' } });
      if (conv.round === 0) {
        conv.agent = b.agent_reference.name;
        conv.stem = (JSON.stringify(b.input).match(/note\.\d{6}/) || [STEM])[0];
        seen.conversations.push(conv.agent);
        seen.inputs.push({ agent: conv.agent, input: b.input });
      }
      for (const o of b.input.filter((i) => i.type === 'function_call_output')) seen.outputs.push({ agent: conv.agent, ...o });
      const id = `resp_${nextId++}`;
      responses.set(id, { id, status: 'completed', model: 'gpt-6.1-sol', output: step(conv.agent, conv.round++, conv.stem),
        usage: { input_tokens: 1000, input_tokens_details: { cached_tokens: 400 }, output_tokens: 200, output_tokens_details: { reasoning_tokens: 50 } } });
      return send(200, { id, status: 'queued' }); // background mode: completed on first poll
    }
    const r = p.match(/^\/openai\/v1\/responses\/(.+)$/);
    if (req.method === 'GET' && r) return send(200, responses.get(r[1]));
    send(404, { error: { message: `nope ${req.method} ${p}` } });
  });
});

// ---------------------------------------------------------------- stub pipeline runner
const runs = [];
async function runner(args, { env, onLine }) {
  runs.push({ args, env });
  const data = env.COLSNOTES_DATA_DIR;
  const stem = path.parse(args[1]).name;
  const work = path.join(data, 'work', stem);
  const ok = (stdout = '') => ({ code: 0, stdout, stderr: '' });
  fs.mkdirSync(work, { recursive: true });
  switch (args[0]) {
    case 'brief': return ok(JSON.stringify({ stem, sentences: [{ index: 0, text: 'Hello there.' }] }));
    case 'voice':
      onLine?.('Voicing 1 paragraphs with gpt-audio-1.5 (voice=ballad)...');
      onLine?.('USAGE {"model":"gpt-audio-1.5","usage":{"prompt_tokens":300,"completion_tokens":1000,"completion_tokens_details":{"audio_tokens":900,"text_tokens":100}}}');
      fs.writeFileSync(path.join(work, 'timings.json'), JSON.stringify({ voice: 'ballad', duration: 3.2, warnings: [], sentences: [{ start: 0, end: 3.2, text: 'Hello there.' }] }));
      fs.writeFileSync(path.join(work, 'voiceover.wav'), Buffer.alloc(2048));
      return ok('Voiceover: 3.2s');
    case 'validate': {
      const exists = fs.existsSync(path.join(data, 'storyboards', `${stem}.storyboard.json`));
      return ok(JSON.stringify({ valid: exists, errors: exists ? [] : ['No storyboard'], warnings: [] }));
    }
    case 'stills':
      fs.mkdirSync(path.join(work, 'stills'), { recursive: true });
      fs.writeFileSync(path.join(work, 'stills', 'frame-00010.png'), 'png');
      fs.writeFileSync(path.join(work, 'stills', 'contact.png'), 'PNGDATA');
      return ok('warn: something small\nContact sheet -> x');
    case 'render': {
      onLine('render 50%');
      const out = path.join(data, 'notesvids');
      fs.mkdirSync(out, { recursive: true });
      fs.writeFileSync(path.join(out, `${stem}.mp4`), 'MP4DATA');
      fs.writeFileSync(path.join(out, `${stem}.srt`), '1\n00:00:06,000 --> 00:00:09,200\nHello there.\n');
      fs.writeFileSync(path.join(out, `${stem}.vtt`), 'WEBVTT\n');
      onLine('render 100%');
      return ok('Done');
    }
    default: return { code: 2, stdout: '', stderr: 'unknown' };
  }
}

let origin, root, studio, server, base;
const NOTE = '## Be Kind\n\n### Tuesday, December 1, 2026\n\nHello there.\n';

before(async () => {
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${mock.address().port}`;
  process.env.AZURE_AUTHORITY_HOST = origin;
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'colsnotes-'));
  // Legacy pipeline .env: SP credentials + gpt-audio URL carry over on first run.
  fs.writeFileSync(path.join(root, '.env'), `SPClientId=cid\nSPTenantId=tid\nSPClientSecret=sec\nModelEndpoint=https://audio.example/openai/v1/chat/completions\n`);
  const { createApp } = await import('../server.js');
  studio = createApp({ root, runner, log: { warn() {} } });
  server = studio.app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => { server?.close(); mock.close(); fs.rmSync(root, { recursive: true, force: true }); });

const json = (url, method = 'GET', body) => fetch(`${base}${url}`, {
  method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined,
}).then(async (r) => ({ status: r.status, body: await r.json().catch(() => null) }));

async function upload() {
  const fd = new FormData();
  fd.append('notes', new Blob([NOTE]), `${STEM}.md`);
  fd.append('notes', new Blob(['x']), 'evil.exe');
  return (await fetch(`${base}/api/upload`, { method: 'POST', body: fd })).json();
}

test('settings migrate the legacy .env, require the Foundry fields, mask the secret and persist', async () => {
  let s = (await json('/api/settings')).body;
  assert.equal(s.SPClientId, 'cid');
  assert.equal(s.SPClientSecret, '********');
  assert.equal(s.AudioEndpoint, 'https://audio.example/openai/v1/chat/completions'); // legacy ModelEndpoint
  assert.equal(s.DirectorAgent, 'colsnotes-video-director'); // defaults
  assert.equal(s.persisted, false);
  assert.deepEqual(studio.config.missing(), ['ProjectEndpoint']);

  const up = await upload();
  const early = await json(`/api/jobs/${up.added[0].id}/submit`, 'POST', {});
  assert.equal(early.status, 400);
  assert.match(early.body.error, /ProjectEndpoint/);

  assert.equal((await json('/api/settings', 'PUT', { ...s, ProjectEndpoint: 'http://not-https' })).status, 400);
  s = (await json('/api/settings', 'PUT', { ...s, ProjectEndpoint: `${origin.replace('http', 'https')}/api/projects/p1/`, AudioEndpoint: '' })).body;
  assert.equal(s.persisted, true);
  assert.equal(s.derivedAudioEndpoint, `${origin.replace('http', 'https')}/openai/v1/chat/completions`);
  const file = fs.readFileSync(path.join(root, '.env.local'), 'utf8');
  assert.match(file, /SPClientSecret=sec/); // masked value kept the existing secret
  assert.match(file, /ProjectEndpoint=https:\/\/127\.0\.0\.1:\d+\/api\/projects\/p1\n/); // trailing slash trimmed
  // The mock is plain http: point the saved endpoint at it for the remaining tests.
  studio.config.values.ProjectEndpoint = `${origin}/api/projects/p1`;
  assert.deepEqual(studio.config.missing(), []);
  studio.store.remove(up.added[0].id);
});

test('connection test checks both token scopes and the three agents', async () => {
  const r = (await json('/api/settings/test', 'POST')).body;
  assert.equal(r.ok, true, JSON.stringify(r.checks));
  assert.equal(r.checks.length, 5);
  assert.match(r.checks[2].detail, /gpt-6\.1-sol · 1 function tool/);
  studio.config.values.CriticAgent = 'missing-agent';
  const bad = (await json('/api/settings/test', 'POST')).body;
  assert.equal(bad.ok, false);
  assert.match(bad.checks[4].detail, /404/);
  studio.config.values.CriticAgent = 'colsnotes-video-critic';
});

test('agents setup: plans against the project, creates missing agents, versions changed ones, then is idempotent', async () => {
  const saved = { ...studio.config.values };
  try {
    studio.config.values.StorytellerAgent = 'new-storyteller'; // not in the project yet
    let plan = (await json('/api/agents-setup')).body;
    assert.equal(plan.defaultModel, 'gpt-6.1-sol');
    assert.deepEqual(plan.deployments.filter((d) => d.chat).map((d) => d.name), ['gpt-6.1-sol']); // audio filtered out
    assert.equal(plan.audio.found, true);
    assert.deepEqual(plan.agents.map((a) => a.status), ['outdated', 'missing', 'outdated']);
    assert.match(plan.agents[0].differences.join(), /instructions.*missing tools: get_note_brief/);

    assert.equal((await json('/api/agents-setup', 'POST', { model: 'bad model!' })).status, 400);
    const r = (await json('/api/agents-setup', 'POST', { model: 'gpt-6.1-sol', roles: ['director', 'storyteller', 'critic'] })).body;
    assert.equal(r.ok, true, JSON.stringify(r));
    assert.deepEqual(r.results.map((x) => x.action), ['updated', 'created', 'updated']);
    const create = seen.agentWrites.find((w) => w.kind === 'create');
    assert.equal(create.name, 'new-storyteller');
    assert.equal(create.body.definition.kind, 'prompt');
    assert.match(create.body.definition.instructions, /head writer/);
    assert.deepEqual(create.body.definition.tools.map((t) => t.name),
      ['get_note_brief', 'load_skill', 'get_sentence_timings', 'get_example_storyboard', 'get_storyboard', 'save_storyboard']);
    assert.ok(create.body.definition.tools.every((t) => t.type === 'function' && t.strict && t.parameters.additionalProperties === false));
    // Every tool an agent declares is implemented by the Studio for that agent.
    const { createTools } = await import('../lib/tools.js');
    const impl = createTools({ settings: {}, appDir: process.cwd(), dataDir: root, stem: 'note.1', notePath: 'x', update() {} });
    for (const w of seen.agentWrites) {
      const role = w.body.definition.instructions.match(/head writer/) ? 'storyteller' : /reviewer/.test(w.body.definition.instructions) ? 'critic' : 'director';
      for (const t of w.body.definition.tools) assert.ok(impl[role]?.[t.name], `${role} lacks ${t.name}`);
    }

    plan = (await json('/api/agents-setup?model=gpt-6.1-sol')).body;
    assert.deepEqual(plan.agents.map((a) => a.status), ['up_to_date', 'up_to_date', 'up_to_date']);
    const writes = seen.agentWrites.length;
    const again = (await json('/api/agents-setup', 'POST', { model: 'gpt-6.1-sol' })).body;
    assert.deepEqual(again.results.map((x) => x.action), ['unchanged', 'unchanged', 'unchanged']);
    assert.equal(seen.agentWrites.length, writes);
    const forced = (await json('/api/agents-setup', 'POST', { model: 'gpt-6.1-sol', roles: ['critic'], force: true })).body;
    assert.deepEqual(forced.results.map((x) => [x.role, x.action, x.version]), [['critic', 'updated', '2']]);

    studio.config.values.ProjectEndpoint = '';
    assert.equal((await json('/api/agents-setup')).status, 400);
  } finally {
    studio.config.values = saved;
    agentStore.clear();
  }
});

test('auth modes: az login uses the Azure CLI credential; service principal needs all three fields', async () => {
  assert.equal(studio.config.authMode(), 'serviceprincipal'); // legacy .env with a full SP
  const cliCalls = [];
  const orig = foundry.credentials.azureCli;
  foundry.credentials.azureCli = async (tenantId) => ({
    getToken: async (scope) => {
      cliCalls.push({ tenantId, scope });
      return { token: scope.includes('cognitiveservices') ? 'tok-audio' : 'tok-agents', expiresOnTimestamp: Date.now() + 3600_000 };
    },
  });
  const saved = { ...studio.config.values };
  try {
    const spTokens = seen.tokens.length;
    Object.assign(studio.config.values, { AuthMode: 'azcli', SPClientId: '', SPClientSecret: '', SPTenantId: 'tid-cli' });
    assert.deepEqual(studio.config.missing(), []);
    assert.equal((await json('/api/settings')).body.auth, 'azcli');
    const r = (await json('/api/settings/test', 'POST')).body;
    assert.equal(r.ok, true, JSON.stringify(r.checks));
    assert.match(r.checks[0].name, /az login/);
    assert.deepEqual(cliCalls.map((c) => c.tenantId), ['tid-cli', 'tid-cli']);
    assert.equal(seen.tokens.length, spTokens); // no client-credentials request

    studio.config.values.AuthMode = 'serviceprincipal';
    assert.deepEqual(studio.config.missing(), ['SPClientId', 'SPClientSecret']);
    assert.equal((await json('/api/settings', 'PUT', { AuthMode: 'oidc' })).status, 400);
  } finally {
    foundry.credentials.azureCli = orig;
    studio.config.values = saved;
  }
});

test('make video: director drives tools in the Studio, relays sub-agents, renders locally, downloads', async () => {
  directorScript = fullDirector(true);
  const up = await upload();
  assert.deepEqual(up.rejected, ['evil.exe']);
  const job = up.added[0];
  assert.equal(job.title, 'Be Kind');

  const sub = await json(`/api/jobs/${job.id}/submit`, 'POST', { autoRender: true });
  assert.equal(sub.body.state, 'pending'); // waits for its turn; jobs run one at a time
  assert.equal((await json(`/api/jobs/${job.id}/submit`, 'POST')).status, 409);
  await studio.store.idle();

  const done = (await json('/api/jobs')).body.jobs.find((j) => j.id === job.id);
  assert.equal(done.state, 'completed', done.error);
  // Completed: the note leaves the inbox (queue) and is archived next to its outputs.
  assert.equal(fs.existsSync(path.join(root, 'inbox', `${STEM}.md`)), false);
  assert.match(fs.readFileSync(path.join(root, 'outbox', STEM, `${STEM}.md`), 'utf8'), /Hello there\./);
  assert.equal(done.downloadable, true);
  assert.equal(done.result.logline, 'Dave learns kindness.');
  assert.equal(done.review.verdict, 'ship');
  assert.equal(done.voiceSeconds, 3.2);
  assert.equal(done.render.status, 'succeeded');

  // Only the director is started by the Studio; sub-agents only via its tool calls.
  assert.deepEqual(seen.conversations.slice(-3), ['colsnotes-video-director', 'colsnotes-storyteller', 'colsnotes-video-critic']);
  const directorInput = JSON.parse(seen.inputs.find((i) => i.agent === 'colsnotes-video-director').input[0].content[0].text);
  assert.equal(directorInput.action, 'create_video');
  assert.match(directorInput.note_markdown, /Hello there\./);
  const criticMsg = seen.inputs.find((i) => i.agent === 'colsnotes-video-critic').input[0].content;
  assert.equal(criticMsg[1].type, 'input_image');
  assert.equal(criticMsg[1].image_url, `data:image/png;base64,${Buffer.from('PNGDATA').toString('base64')}`);

  // Tool outputs went back to the agents; wrong stem is rejected but doesn't stop the run.
  const tryParse = (s) => { try { return JSON.parse(s); } catch { return { text: s }; } };
  const out = (agent, pred) => seen.outputs.filter((o) => o.agent === agent).map((o) => tryParse(o.output)).find(pred);
  assert.match(out('colsnotes-video-director', (o) => o.error).error, /This job is for stem "note\.120126"/);
  assert.equal(out('colsnotes-video-director', (o) => o.durationSeconds).durationSeconds, 3.2);
  assert.equal(out('colsnotes-video-director', (o) => o.summary).validation.valid, true);
  assert.equal(out('colsnotes-video-director', (o) => o.status === 'queued').quality, 'final');
  assert.equal(out('colsnotes-storyteller', (o) => 'valid' in o).valid, true);
  assert.match(seen.outputs.find((o) => o.agent === 'colsnotes-storyteller').output, /note-storyboard|Schema/i); // load_skill served SKILL.md

  // Voiceover got the gpt-audio settings and an audio-scoped token; the pipeline got its data dir.
  const voice = runs.find((r) => r.args[0] === 'voice');
  assert.equal(voice.env.AUDIO_ACCESS_TOKEN, 'tok-audio');
  assert.equal(voice.env.AUDIO_MODEL_DEPLOYMENT, 'gpt-audio-1.5');
  assert.equal(voice.env.ModelEndpoint, `${origin}/openai/v1/chat/completions`);
  assert.equal(voice.env.COLSNOTES_DATA_DIR, path.join(root, 'data', 'pipeline'));
  assert.deepEqual(voice.args.slice(2), ['--voice', 'ballad']);

  assert.equal(fs.readFileSync(path.join(root, 'outbox', STEM, `${STEM}.mp4`), 'utf8'), 'MP4DATA');
  const v = await fetch(`${base}/api/jobs/${job.id}/files/video`);
  assert.match(v.headers.get('content-disposition'), /note\.120126\.mp4/);
  assert.equal(await v.text(), 'MP4DATA');
  assert.match(await (await fetch(`${base}/api/jobs/${job.id}/files/subtitle`)).text(), /Hello there/);
  assert.equal(await (await fetch(`${base}/api/jobs/${job.id}/files/vtt`)).text(), 'WEBVTT\n');
  assert.equal(await (await fetch(`${base}/api/jobs/${job.id}/files/preview`)).text(), 'PNGDATA');
  assert.equal((await fetch(`${base}/api/jobs/${job.id}/files/../../.env.local`)).status, 404);

  // Debug log covers the whole run step by step (responses with tokens, tool calls with timing, narration).
  const log = (await json(`/api/jobs/${job.id}/log`)).body;
  assert.equal(log.run.kind, 'create_video');
  assert.ok(log.run.endedAt);
  for (const re of [/^Submitted to the director: create_video/, /colsnotes-video-director: conversation started/,
    /colsnotes-video-director · gpt-6\.1-sol: response in .* in 1,000 \(cached 400\) \/ out 200 \(reasoning 50\) tokens → \d+ tool call/,
    /colsnotes-video-director → write_storyboard\(stem="note\.120126"/, /colsnotes-storyteller ← save_storyboard ok in/,
    /voiceover: Voicing 1 paragraphs/, /voiceover · gpt-audio-1\.5: gpt-audio call · in 300 \/ out 1,000 \(audio 900\)/,
    /render: 50%/, /AI usage this run: [\d,]+ tokens in \d+ model call\(s\) · est\. \$/]) {
    assert.ok(log.entries.some((e) => re.test(e.text)), `log lacks ${re}\n${log.text}`);
  }
  assert.match(log.text, /^\d\d:\d\d:\d\d {2}Submitted/m);

  // Usage report: one row per agent + model and one for narration; cost from foundry/pricing.json.
  const u = (await json(`/api/jobs/${job.id}/usage`)).body;
  const byItem = Object.fromEntries(u.current.rows.map((r) => [r.item, r]));
  assert.deepEqual(Object.keys(byItem).sort(), ['Narration (gpt-audio)', 'colsnotes-storyteller', 'colsnotes-video-critic', 'colsnotes-video-director']);
  const dir = byItem['colsnotes-video-director'];
  assert.equal(dir.model, 'gpt-6.1-sol');
  assert.ok(Math.abs(dir.cost - dir.calls * 0.00324) < 1e-9, `director cost ${dir.cost}`); // 600×$2 + 400×$0.10 + 200×$10 per 1M
  assert.ok(Math.abs(byItem['Narration (gpt-audio)'].cost - 0.05935) < 1e-9); // 300×$2.50 + 100×$10 + 900×$64 per 1M
  assert.equal(u.current.total.tokens, u.current.rows.reduce((s, r) => s + r.tokens, 0));
  assert.deepEqual(u.current.total.unpriced, []);

  // logs.md: appended once per run with the cost table, every step and the produced files.
  const md = fs.readFileSync(path.join(root, 'logs.md'), 'utf8');
  const section = md.slice(md.lastIndexOf(`## ${STEM} · create_video`));
  assert.match(section, /### AI usage and cost\n\n\| Item \| Tokens \| Cost \|\n\|---\|---:\|---:\|\n/);
  assert.match(section, /\| colsnotes-video-director · gpt-6\.1-sol · \d+ calls · in [\d,]+ \(cached [\d,]+\) \/ out [\d,]+ \(reasoning [\d,]+\) \| [\d,]+ \| \$[\d.]+ \|/);
  assert.match(section, /\| \*\*Total\*\* \| \*\*[\d,]+\*\* \| \*\*\$[\d.]+\*\* \|/);
  assert.equal((section.match(/^- `\d\d:\d\d:\d\d` /gm) || []).length, log.entries.length);
  assert.match(section, /\| `outbox\/note\.120126\/note\.120126\.mp4` \| 1 \| 7 B \|/);
  assert.match(section, /\| `data\/pipeline\/work\/note\.120126\/voiceover\.wav` \| 1 \| 2\.0 KB \|/);
  assert.match(section, /\| `data\/pipeline\/work\/note\.120126\/stills\/frame-\*\.png \(QA stills\)` \| 1 \|/);
  assert.match(section, /\| \*\*Total new\*\* \|/);
});

test('autoRender off: awaiting approval, then a local render without any model calls', async () => {
  directorScript = fullDirector(false);
  const job = (await upload()).added[0];
  await json(`/api/jobs/${job.id}/submit`, 'POST', { autoRender: false, quality: 'draft' });
  await studio.store.idle();
  let j = studio.store.find(job.id);
  assert.equal(j.state, 'awaiting_approval', j.error);
  assert.equal(j.render, null);

  const before = seen.conversations.length;
  const r = await json(`/api/jobs/${job.id}/render`, 'POST', { quality: 'draft' });
  assert.equal(r.body.state, 'pending');
  await studio.store.idle();
  j = studio.store.find(job.id);
  assert.equal(j.state, 'completed', JSON.stringify({ render: j.render, log: j.log.slice(-4), q: studio.store.renderQueue, r: studio.store.rendering }));
  assert.equal(seen.conversations.length, before);
  assert.deepEqual(runs.at(-1).args.slice(-1), ['--draft']);
  // Same note completed again: the older library entry is replaced, its cost history kept.
  assert.equal(studio.store.jobs.filter((x) => x.noteFile === `${STEM}.md`).length, 1);
  // The approval render is its own run: no model usage, logged separately in logs.md; the $ report keeps the earlier run.
  const u = (await json(`/api/jobs/${job.id}/usage`)).body;
  assert.equal(u.current.kind, 'render');
  assert.equal(u.current.total.tokens, 0);
  assert.equal(u.runs[0].kind, 'create_video');
  assert.ok(u.runs[0].total.cost > 0);
  assert.ok(Math.abs(u.jobTotal.cost - u.runs.reduce((s, x) => s + x.total.cost, 0)) < 1e-9);
  const md = fs.readFileSync(path.join(root, 'logs.md'), 'utf8');
  const last = md.slice(md.lastIndexOf(`## ${STEM} · `));
  assert.match(last, new RegExp(`^## ${STEM} · render · .* · completed\\n[\\s\\S]*\\| No model calls in this run \\| 0 \\| \\$0\\.00 \\|`));
  assert.match(last, /\| `outbox\/note\.120126\/note\.120126\.mp4` \| 1 \|/);
  assert.doesNotMatch(last, /storyboard\.json/); // unchanged since the earlier run → counted as reused
  assert.match(last, /Reused unchanged from earlier runs: \d+ file\(s\)/);
});

test('revise: back into the queue with the comment, processed again; failures stay in jobs; delete moves files to trash', async () => {
  const job = studio.store.jobs.find((j) => j.state === 'completed');
  directorScript = ['```json\n{"type":"colsnotes.video.result","status":"failed","message":"Could not apply the fixes"}\n```'];
  assert.equal((await json(`/api/jobs/${job.id}/revise`, 'POST', { feedback: '' })).status, 400);
  const rq = await json(`/api/jobs/${job.id}/revise`, 'POST', { feedback: 'Make scene 1 funnier' });
  assert.equal(rq.body.state, 'queued');
  assert.equal(rq.body.revision.feedback, 'Make scene 1 funnier');
  assert.ok(fs.existsSync(path.join(root, 'inbox', `${STEM}.md`))); // back in the inbox = queue
  await studio.store.idle();
  assert.equal(job.state, 'queued'); // process automatically is off: waits for Process

  await json(`/api/jobs/${job.id}/process`, 'POST', {});
  await studio.store.idle();
  assert.equal(job.state, 'failed');
  assert.equal(job.error, 'Could not apply the fixes');
  const payload = JSON.parse(seen.inputs.at(-1).input[0].content[0].text);
  assert.deepEqual(payload, { action: 'revise', stem: STEM, feedback: 'Make scene 1 funnier' });

  // A failed job can be revised with an empty comment (plain retry) or deleted.
  assert.equal((await json(`/api/jobs/${job.id}/revise`, 'POST', { feedback: '' })).body.state, 'queued');
  assert.equal(job.revision, null);
  const del = (await json(`/api/jobs/${job.id}`, 'DELETE')).body;
  assert.ok(fs.existsSync(path.join(del.trashed, `${STEM}.md`)));
  assert.equal(fs.existsSync(path.join(root, 'inbox', `${STEM}.md`)), false);
  assert.throws(() => studio.store.find(job.id), /not found/);
});

test('queue = inbox; process automatically runs queued notes one at a time into the library', async () => {
  directorScript = fullDirector(true);
  // A file dropped straight into inbox/ shows up in the queue; removing it drops it again.
  fs.writeFileSync(path.join(root, 'inbox', 'note.120326.md'), NOTE.replace('Be Kind', 'Dropped In'));
  let jobs = (await json('/api/jobs')).body.jobs;
  assert.equal(jobs.find((j) => j.noteFile === 'note.120326.md')?.state, 'queued');
  fs.unlinkSync(path.join(root, 'inbox', 'note.120326.md'));
  jobs = (await json('/api/jobs')).body.jobs;
  assert.equal(jobs.some((j) => j.noteFile === 'note.120326.md'), false);

  const fd = new FormData();
  for (const n of ['note.120426', 'note.120526', 'note.120626']) fd.append('notes', new Blob([NOTE]), `${n}.md`);
  assert.equal((await (await fetch(`${base}/api/upload`, { method: 'POST', body: fd })).json()).added.length, 3);

  // Track concurrency: at most one job may be underway whenever a new one starts.
  const store = studio.store;
  const orig = store.startJob.bind(store);
  const starts = [];
  store.startJob = (job) => {
    starts.push({ note: job.noteFile, othersBusy: store.jobs.filter((j) => j !== job && ['submitted', 'in_process', 'rendering'].includes(j.state)).length });
    return orig(job);
  };
  try {
    assert.equal((await json('/api/queue-options', 'PUT', { autoProcess: true })).body.autoProcess, true);
    await store.idle();
  } finally {
    store.startJob = orig;
    await json('/api/queue-options', 'PUT', { autoProcess: false });
  }
  assert.deepEqual(starts.map((s) => s.note), ['note.120426.md', 'note.120526.md', 'note.120626.md']); // oldest first
  assert.ok(starts.every((s) => s.othersBusy === 0), JSON.stringify(starts));
  jobs = (await json('/api/jobs')).body.jobs;
  for (const n of ['note.120426', 'note.120526', 'note.120626']) {
    assert.equal(jobs.find((j) => j.noteFile === `${n}.md`).state, 'completed');
    assert.ok(fs.existsSync(path.join(root, 'outbox', n, `${n}.mp4`)));
  }
  assert.equal(fs.readdirSync(path.join(root, 'inbox')).length, 0);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, 'data', 'studio.json'), 'utf8')).autoProcess, false);

  // Revise from the library with auto-render on: director revises → the Studio renders → back in the library.
  const first = jobs.find((j) => j.noteFile === 'note.120426.md');
  directorScript = [
    [{ name: 'write_storyboard', args: { stem: 'note.120426', brief: 'Make Dave sillier' } }],
    [{ name: 'render_preview', args: { stem: 'note.120426' } }],
    [{ name: 'review_video', args: { stem: 'note.120426' } }],
    '```json\n{"type":"colsnotes.video.result","stem":"note.120426","status":"awaiting_approval"}\n```',
  ];
  await json(`/api/jobs/${first.id}/revise`, 'POST', { feedback: 'Make Dave sillier' });
  const rendersBefore = runs.filter((x) => x.args[0] === 'render').length;
  await json(`/api/jobs/${first.id}/process`, 'POST', {});
  await store.idle();
  const revised = store.find(first.id);
  assert.equal(revised.state, 'completed', revised.error);
  assert.equal(revised.run.kind, 'revise');
  assert.equal(runs.filter((x) => x.args[0] === 'render').length, rendersBefore + 1);
  assert.ok(fs.existsSync(path.join(root, 'outbox', 'note.120426', 'note.120426.md')));

  // Library delete: the outputs and archived note move to trash/.
  const lib = jobs.find((j) => j.noteFile === 'note.120626.md');
  const del = (await json(`/api/jobs/${lib.id}`, 'DELETE')).body;
  assert.ok(fs.existsSync(path.join(del.trashed, 'outbox', 'note.120626.mp4')));
  assert.equal(fs.existsSync(path.join(root, 'outbox', 'note.120626')), false);

  // Uploading a note that is being processed is refused.
  const busy = studio.store.addUpload('note.120726.md', Buffer.from(NOTE));
  busy.state = 'in_process';
  const fd2 = new FormData();
  fd2.append('notes', new Blob([NOTE]), 'note.120726.md');
  assert.match((await (await fetch(`${base}/api/upload`, { method: 'POST', body: fd2 })).json()).rejected[0], /being processed/);
  busy.state = 'failed';
});

test('server settings: port 3105 by default, Port / StorageRoot from .env, env vars override', async () => {
  const { serverSettings } = await import('../lib/config.js');
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'colsnotes-env-'));
  try {
    assert.deepEqual(serverSettings(d, {}), { port: 3105, host: '127.0.0.1', storageRoot: path.resolve(d) });
    fs.writeFileSync(path.join(d, '.env'), 'SPClientId=x\nPort=4200\nStorageRoot=store\n');
    assert.deepEqual(serverSettings(d, {}), { port: 4200, host: '127.0.0.1', storageRoot: path.join(d, 'store') });
    const abs = path.join(os.tmpdir(), 'elsewhere');
    assert.deepEqual(serverSettings(d, { PORT: '5000', STORAGE_ROOT: abs }), { port: 5000, host: '127.0.0.1', storageRoot: abs });
    fs.writeFileSync(path.join(d, '.env'), 'Port=notaport\n');
    assert.throws(() => serverSettings(d, {}), /Invalid Port/);

    // createApp keeps settings in the app folder but every asset under the storage root; all folders are created.
    const { createApp } = await import('../server.js');
    const storage = path.join(d, 'not', 'there', 'yet');
    const a = createApp({ root: d, storageRoot: storage, runner, log: { warn() {} } });
    const folders = ['inbox', 'outbox', 'trash', 'data', 'data/pipeline', 'data/pipeline/work', 'data/pipeline/storyboards', 'data/pipeline/notesvids'];
    for (const sub of folders) assert.ok(fs.existsSync(path.join(storage, sub)), sub);
    // Folders removed while the Studio runs are recreated on the next check (every refresh / save / job start).
    fs.rmSync(path.join(storage, 'inbox'), { recursive: true });
    fs.rmSync(path.join(storage, 'data', 'pipeline'), { recursive: true });
    a.store.list();
    for (const sub of folders) assert.ok(fs.existsSync(path.join(storage, sub)), `recreated ${sub}`);
    a.store.addUpload('note.1.md', Buffer.from(NOTE));
    for (const sub of ['inbox/note.1.md', 'data/jobs.json']) assert.ok(fs.existsSync(path.join(storage, sub)), sub);
    assert.equal(a.store.dataDir, path.join(storage, 'data', 'pipeline'));
    assert.equal(a.store.logsFile, path.join(storage, 'logs.md'));
    a.store.stop();
  } finally {
    fs.rmSync(d, { recursive: true, force: true });
  }
});

test('restart: interrupted conversations fail, unfinished renders are re-queued', async () => {
  const { JobStore } = await import('../lib/jobs.js');
  const r2 = fs.mkdtempSync(path.join(os.tmpdir(), 'colsnotes-'));
  fs.mkdirSync(path.join(r2, 'data'), { recursive: true });
  fs.writeFileSync(path.join(r2, 'data', 'jobs.json'), JSON.stringify([
    { id: 'a', noteFile: 'a.md', state: 'in_process' },
    { id: 'b', noteFile: 'b.md', state: 'rendering', render: { id: 'b-1', status: 'rendering', progress: 40, quality: 'final' } },
    { id: 'c', noteFile: 'c.md', state: 'completed', completedAt: new Date(Date.now() + 60_000).toISOString() },
  ]));
  fs.mkdirSync(path.join(r2, 'inbox'), { recursive: true });
  fs.writeFileSync(path.join(r2, 'inbox', 'c.md'), NOTE); // left in the inbox by an older Studio version
  const store = new JobStore({ root: r2, config: { get: () => ({}), missing: () => [] }, runner, log: { warn() {} } });
  assert.ok(fs.existsSync(path.join(r2, 'outbox', 'c', 'c.md')));
  assert.equal(store.jobs.filter((j) => j.noteFile === 'c.md').length, 1); // not re-queued
  assert.equal(store.find('a').state, 'failed');
  assert.match(store.find('a').error, /restart/);
  assert.equal(store.find('b').render.status, 'queued');
  assert.deepEqual(store.renderQueue, ['b']);
  fs.rmSync(r2, { recursive: true, force: true });
});

test('layout lint and result parsing', async () => {
  const { lintStoryboard } = await import('../lib/tools.js');
  const issues = lintStoryboard({ scenes: [{
    actors: [{ id: 'col', x: 0.3, pose: 'idle', speech: 'This is a very long speech bubble indeed!' }, { id: 'dave', x: 0.35, pose: 'wave' }],
    graphics: [{ type: 'burst', x: 0.32, y: 0.3 }, { type: 'sign', x: 0.95, y: 0.9 }],
  }] });
  assert.ok(issues.some((i) => /caption band/.test(i)));
  assert.ok(issues.some((i) => /cut off/.test(i)));
  assert.ok(issues.some((i) => /long/.test(i)));
  assert.ok(issues.some((i) => /overlap/.test(i)));
  assert.ok(issues.some((i) => /never moves/.test(i)));
  assert.deepEqual(lintStoryboard({ scenes: [{ actors: [{ id: 'a', x: 0.3, pose: 'wave' }] }] }), ['No layout issues found.']);
  assert.deepEqual(foundry.extractResult('hi\n```json\n{"a":1}\n```\nbye ```json\n{"b":2}\n```'), { b: 2 });
  assert.equal(foundry.extractResult(null), null);
});
