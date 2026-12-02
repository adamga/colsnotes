import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import { Config, serverSettings } from './lib/config.js';
import * as foundry from './lib/foundry.js';
import * as provision from './lib/provision.js';
import { JobStore, REFRESH_MS } from './lib/jobs.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ALLOWED = /\.(md|markdown|txt)$/i;
const FILE_KINDS = ['video', 'subtitle', 'vtt', 'preview'];

export function safeName(name) {
  const base = path.basename(String(name || '')).replace(/[^\w.\-]+/g, '_').replace(/^\.+/, '');
  return ALLOWED.test(base) ? base : null;
}

/** Connection test for the settings widget: tokens for both scopes and the three agents. */
export async function testConnection(config, client = foundry) {
  const s = config.get();
  const checks = [];
  const check = async (name, fn) => {
    try {
      checks.push({ name, ok: true, detail: (await fn()) || 'OK' });
    } catch (e) {
      checks.push({ name, ok: false, detail: e.message });
    }
  };
  const auth = config.authMode() === 'serviceprincipal' ? 'service principal' : 'az login';
  await check(`Token for agents (${auth})`, async () => { await client.getToken(s, client.SCOPES.agents); });
  await check(`Token for gpt-audio (${auth})`, async () => { await client.getToken(s, client.SCOPES.audio); });
  for (const key of ['DirectorAgent', 'StorytellerAgent', 'CriticAgent']) {
    await check(`Agent ${s[key] || `(${key} not set)`}`, async () => {
      if (!s[key]) throw new Error(`${key} is not set`);
      const a = await client.getAgent(s, s[key]);
      const def = a.versions?.latest?.definition || a.definition || {};
      const tools = (def.tools || []).filter((t) => t.type === 'function').length;
      return `found${def.model ? ` · model ${def.model}` : ''} · ${tools} function tool(s)`;
    });
  }
  return { ok: checks.every((c) => c.ok), checks, audioEndpoint: s.AudioEndpoint };
}

export function createApp({ root = ROOT, storageRoot, appDir, client, runner, log = console } = {}) {
  const config = new Config(root);
  const store = new JobStore({ root: storageRoot || root, appDir, config, client, runner, log });
  const app = express();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024, files: 50 } });

  app.use(express.json({ limit: '64kb' }));
  app.use(express.static(path.join(ROOT, 'public')));

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

  app.get('/api/settings', (req, res) => res.json(config.publicView()));
  app.put('/api/settings', (req, res) => res.json(config.save(req.body || {})));
  app.post('/api/settings/test', wrap(async (req, res) => res.json(await testConnection(config, client || foundry))));

  // Agents setup: compare/create the three prompt agents from foundry/agents/ (no Azure CLI needed).
  const needConnection = () => {
    const miss = config.missing().filter((k) => !['DirectorAgent', 'StorytellerAgent', 'CriticAgent', 'AudioDeployment'].includes(k));
    if (miss.length) throw Object.assign(new Error(`Save the connection settings first (missing: ${miss.join(', ')})`), { status: 400 });
  };
  app.get('/api/agents-setup', wrap(async (req, res) => {
    needConnection();
    const model = typeof req.query.model === 'string' && req.query.model ? req.query.model : undefined;
    res.json(await provision.plan(config.get(), { appDir: store.appDir, model, client: client || foundry }));
  }));
  app.post('/api/agents-setup', wrap(async (req, res) => {
    needConnection();
    const { model, roles, force } = req.body || {};
    res.json(await provision.apply(config.get(), {
      appDir: store.appDir, model, force: !!force, client: client || foundry,
      roles: Array.isArray(roles) ? roles.map(String) : undefined,
    }));
  }));

  app.get('/api/jobs', (req, res) => res.json({ jobs: store.list(), options: store.getOptions(), storageRoot: store.root, refreshSeconds: REFRESH_MS / 1000 }));

  // Queue options: process automatically (one at a time), render automatically, quality.
  app.get('/api/queue-options', (req, res) => res.json(store.getOptions()));
  app.put('/api/queue-options', (req, res) => res.json(store.setOptions(req.body || {})));

  app.post('/api/upload', upload.array('notes'), (req, res) => {
    const added = [];
    const rejected = [];
    for (const f of req.files || []) {
      const name = safeName(f.originalname);
      if (!name) { rejected.push(f.originalname); continue; }
      try {
        added.push(store.addUpload(name, f.buffer));
      } catch (e) {
        rejected.push(`${f.originalname} (${e.message})`);
      }
    }
    res.status(added.length ? 201 : 400).json({ added, rejected });
  });

  const processOpts = (b = {}) => ({ autoRender: b.autoRender, quality: b.quality, voice: b.voice });
  // Process one queued note, or several selected ones (they run one at a time, in this order).
  app.post('/api/jobs/:id/process', (req, res) => res.json(store.process(req.params.id, processOpts(req.body))));
  app.post('/api/jobs/:id/submit', (req, res) => res.json(store.process(req.params.id, processOpts(req.body))));
  app.post('/api/process', (req, res) => {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids.map(String) : [];
    if (!ids.length) return res.status(400).json({ error: 'Select at least one note' });
    const results = ids.map((id) => {
      try {
        return { id, ok: true, job: store.process(id, processOpts(req.body)) };
      } catch (e) {
        return { id, ok: false, error: e.message };
      }
    });
    res.json({ results });
  });
  // Revise: the job goes back into the queue with the comment (empty comment = retry a failed job).
  app.post('/api/jobs/:id/revise', (req, res) => res.json(store.revise(req.params.id, req.body?.feedback)));
  // Approve an awaiting storyboard: render it locally (no model calls) when its turn comes.
  app.post('/api/jobs/:id/render', (req, res) => res.json(store.approveRender(req.params.id, req.body?.quality)));
  app.delete('/api/jobs/:id', (req, res) => res.json(store.remove(req.params.id)));

  // Debug log (current/last run; ?all=1 for the whole job) and AI usage/cost report.
  app.get('/api/jobs/:id/log', (req, res) => res.json(store.logFor(req.params.id, req.query.all === '1')));
  app.get('/api/jobs/:id/usage', (req, res) => res.json(store.usageFor(req.params.id)));

  app.get('/api/jobs/:id/files/:kind', (req, res) => {
    if (!FILE_KINDS.includes(req.params.kind)) return res.status(404).json({ error: 'Unknown file' });
    const file = store.outputPath(store.find(req.params.id), req.params.kind);
    if (req.params.kind === 'preview') return res.sendFile(file);
    res.download(file, path.basename(file));
  });

  app.use((err, req, res, _next) => {
    res.status(err.status || 500).json({ error: err.message || 'Server error' });
  });

  return { app, store, config, start: () => store.start() };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  // Port, host and storage root come from .env (Port=3105, StorageRoot=...); local-only by default since settings hold a secret.
  const { port, host, storageRoot } = serverSettings(ROOT);
  let studio;
  try {
    studio = createApp({ storageRoot });
  } catch (e) {
    console.error(`Col's Notes Studio could not start: ${e.message}\nCheck StorageRoot in .env (currently ${storageRoot}).`);
    process.exit(1);
  }
  const { app, start } = studio;
  app.listen(port, host, () => {
    start();
    console.log(`Col's Notes Studio running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
    console.log(`Storage root: ${storageRoot}`);
  });
}
