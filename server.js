import path from 'node:path';
import { fileURLToPath } from 'node:url';
import express from 'express';
import multer from 'multer';
import { Config } from './lib/config.js';
import { JobStore, POLL_MS } from './lib/jobs.js';

const ROOT = path.dirname(fileURLToPath(import.meta.url));
const ALLOWED = /\.(md|markdown|txt)$/i;

export function safeName(name) {
  const base = path.basename(String(name || '')).replace(/[^\w.\-]+/g, '_').replace(/^\.+/, '');
  return ALLOWED.test(base) ? base : null;
}

export function createApp({ root = ROOT, client, pollMs = POLL_MS, log = console } = {}) {
  const config = new Config(root);
  const store = new JobStore({ root, config, client, log });
  const app = express();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 1024 * 1024, files: 50 } });

  app.use(express.json());
  app.use(express.static(path.join(root, 'public')));

  const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res)).catch(next);

  app.get('/api/settings', (req, res) => res.json(config.publicView()));
  app.put('/api/settings', (req, res) => res.json(config.save(req.body || {})));

  app.get('/api/jobs', (req, res) => res.json({ jobs: store.list(), pollSeconds: pollMs / 1000 }));

  app.post('/api/upload', upload.array('notes'), (req, res) => {
    const added = [];
    const rejected = [];
    for (const f of req.files || []) {
      const name = safeName(f.originalname);
      if (name) added.push(store.addUpload(name, f.buffer));
      else rejected.push(f.originalname);
    }
    res.status(added.length ? 201 : 400).json({ added, rejected });
  });

  app.post('/api/jobs/:id/submit', wrap(async (req, res) => res.json(await store.submit(req.params.id))));
  app.post('/api/jobs/poll', wrap(async (req, res) => { await store.poll(); res.json({ jobs: store.list() }); }));
  app.delete('/api/jobs/:id', (req, res) => { store.remove(req.params.id); res.status(204).end(); });

  app.get('/api/jobs/:id/files/:kind', (req, res) => {
    if (!['video', 'subtitle'].includes(req.params.kind)) return res.status(404).json({ error: 'Unknown file' });
    const file = store.outputPath(store.find(req.params.id), req.params.kind);
    res.download(file, path.basename(file));
  });

  app.use((err, req, res, _next) => {
    res.status(err.status || 500).json({ error: err.message || 'Server error' });
  });

  return { app, store, config, start: () => store.start(pollMs) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const port = Number(process.env.PORT || 3000);
  const host = process.env.HOST || '127.0.0.1'; // local-only by default: settings include a client secret
  const { app, start } = createApp();
  app.listen(port, host, () => {
    start();
    console.log(`Col's Notes studio running at http://${host === '0.0.0.0' ? 'localhost' : host}:${port}`);
  });
}
