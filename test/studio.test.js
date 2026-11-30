import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';

// Mock Entra token endpoint + Foundry agent responses endpoint.
const calls = { token: 0, create: [], get: 0 };
let status = 'queued';
const mock = http.createServer((req, res) => {
  const send = (code, body, type = 'application/json') => { res.writeHead(code, { 'Content-Type': type }); res.end(typeof body === 'string' ? body : JSON.stringify(body)); };
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    const url = new URL(req.url, 'http://x');
    if (url.pathname.endsWith('/oauth2/v2.0/token')) { calls.token++; return send(200, { access_token: 'tok', expires_in: 3600 }); }
    if (req.headers.authorization !== 'Bearer tok') return send(401, { error: { message: 'no auth' } });
    const base = '/api/projects/p1/agents/director/endpoint/protocols/openai/responses';
    if (req.method === 'POST' && url.pathname === base) { calls.create.push(JSON.parse(body)); return send(200, { id: 'resp_1', status: 'queued' }); }
    if (req.method === 'GET' && url.pathname === `${base}/resp_1`) {
      calls.get++;
      if (status !== 'completed') return send(200, { id: 'resp_1', status });
      return send(200, {
        id: 'resp_1', status: 'completed',
        output: [{ type: 'message', content: [{ type: 'output_text', text: 'Done!\n```json\n{"files":[{"name":"note.1.mp4","url":"' + origin + '/blob/v.mp4"},{"name":"note.1.srt","base64":"' + Buffer.from('1\n00:00:00,000 --> 00:00:01,000\nHi\n').toString('base64') + '"}]}\n```', annotations: [] }] }],
      });
    }
    if (url.pathname === '/blob/v.mp4') return send(200, 'MP4DATA', 'video/mp4');
    send(404, { error: { message: 'nope' } });
  });
});

let origin, root, studio, server, base;

before(async () => {
  await new Promise((r) => mock.listen(0, '127.0.0.1', r));
  origin = `http://127.0.0.1:${mock.address().port}`;
  process.env.AZURE_AUTHORITY_HOST = origin;
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'colsnotes-'));
  fs.cpSync(path.resolve('public'), path.join(root, 'public'), { recursive: true });
  fs.writeFileSync(path.join(root, '.env'), `SPClientId=cid\nSPTenantId=tid\nSPClientSecret=sec\nModelEndpoint=${origin}/openai/v1/chat/completions\nOther=x\n`);
  const { createApp } = await import('../server.js');
  studio = createApp({ root, pollMs: 60_000, log: { warn() {} } });
  server = studio.app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  base = `http://127.0.0.1:${server.address().port}`;
});

after(() => { server?.close(); mock.close(); fs.rmSync(root, { recursive: true, force: true }); });

test('settings seed from .env, mask the secret and persist to .env.local', async () => {
  const s = await (await fetch(`${base}/api/settings`)).json();
  assert.equal(s.SPClientId, 'cid');
  assert.equal(s.SPClientSecret, '********');
  assert.equal(s.persisted, false);
  const saved = await (await fetch(`${base}/api/settings`, {
    method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ ...s, ModelEndpoint: `${origin}/api/projects/p1`, AgentName: 'director' }),
  })).json();
  assert.equal(saved.persisted, true);
  const file = fs.readFileSync(path.join(root, '.env.local'), 'utf8');
  assert.match(file, /SPClientSecret=sec/); // masked value kept the existing secret
  assert.match(file, /AgentName=director/);
  const { Config } = await import('../lib/config.js');
  assert.equal(new Config(root).get().ModelEndpoint, `${origin}/api/projects/p1`); // reloads on restart
});

test('upload -> queue -> submit -> poll states -> outbox -> download both files', async () => {
  const fd = new FormData();
  fd.append('notes', new Blob(['## Be Kind\n\n### Nov 1\n\nHello there.']), 'note.1.md');
  fd.append('notes', new Blob(['x']), 'evil.exe');
  const up = await (await fetch(`${base}/api/upload`, { method: 'POST', body: fd })).json();
  assert.equal(up.added.length, 1);
  assert.deepEqual(up.rejected, ['evil.exe']);
  assert.ok(fs.existsSync(path.join(root, 'inbox', 'note.1.md')));
  const job = up.added[0];
  assert.equal(job.state, 'queued');
  assert.equal(job.title, 'Be Kind');

  const sub = await (await fetch(`${base}/api/jobs/${job.id}/submit`, { method: 'POST' })).json();
  assert.equal(sub.state, 'submitted');
  assert.match(calls.create[0].input[0].content, /Hello there\./);
  assert.equal(calls.create[0].background, true);

  const again = await fetch(`${base}/api/jobs/${job.id}/submit`, { method: 'POST' });
  assert.equal(again.status, 409);

  status = 'in_progress';
  await studio.store.poll();
  assert.equal(studio.store.find(job.id).state, 'in_process');
  assert.equal((await fetch(`${base}/api/jobs/${job.id}/files/video`)).status, 404);

  status = 'completed';
  await studio.store.poll();
  const done = (await (await fetch(`${base}/api/jobs`)).json()).jobs.find((j) => j.id === job.id);
  assert.equal(done.state, 'completed');
  assert.equal(done.downloadable, true);
  assert.equal(fs.readFileSync(path.join(root, 'outbox', 'note.1', 'note.1.mp4'), 'utf8'), 'MP4DATA');

  const v = await fetch(`${base}/api/jobs/${job.id}/files/video`);
  assert.match(v.headers.get('content-disposition'), /note\.1\.mp4/);
  assert.equal(await v.text(), 'MP4DATA');
  const srt = await fetch(`${base}/api/jobs/${job.id}/files/subtitle`);
  assert.match(srt.headers.get('content-disposition'), /note\.1\.srt/);
  assert.match(await srt.text(), /Hi/);
});

test('completed run without outputs fails the job; transient errors keep it active', async () => {
  const { JobStore } = await import('../lib/jobs.js');
  const foundry = await import('../lib/foundry.js');
  let next;
  const client = { ...foundry, submit: async () => ({ id: 'r', status: 'queued' }), getResponse: async () => next() };
  const r2 = fs.mkdtempSync(path.join(os.tmpdir(), 'colsnotes-'));
  const cfg = { get: () => ({}), missing: () => [] };
  const store = new JobStore({ root: r2, config: cfg, client, log: { warn() {} } });
  const j = store.addUpload('n.md', Buffer.from('hi'));
  await store.submit(j.id);
  next = async () => { throw new Error('ECONNRESET'); };
  await store.poll();
  assert.equal(j.state, 'submitted');
  assert.equal(j.lastError, 'ECONNRESET');
  next = async () => ({ status: 'completed', output: [{ content: [{ text: 'all done' }] }] });
  await store.poll();
  assert.equal(j.state, 'failed');
  assert.match(j.error, /did not return a video/);
  fs.rmSync(r2, { recursive: true, force: true });
});
