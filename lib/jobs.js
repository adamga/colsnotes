import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import * as foundry from './foundry.js';

export const POLL_MS = 15_000;
const ACTIVE = new Set(['submitted', 'in_process']);

export function noteTitle(text) {
  const m = text.match(/^##\s+(.+)$/m);
  return m ? m[1].trim() : '';
}

export class JobStore {
  constructor({ root, config, client = foundry, log = console }) {
    this.inbox = path.join(root, 'inbox');
    this.outbox = path.join(root, 'outbox');
    this.dataFile = path.join(root, 'data', 'jobs.json');
    for (const d of [this.inbox, this.outbox, path.dirname(this.dataFile)]) fs.mkdirSync(d, { recursive: true });
    this.config = config;
    this.client = client;
    this.log = log;
    this.jobs = fs.existsSync(this.dataFile) ? JSON.parse(fs.readFileSync(this.dataFile, 'utf8')) : [];
    this.polling = false;
  }

  persist() {
    const tmp = `${this.dataFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.jobs, null, 2));
    fs.renameSync(tmp, this.dataFile);
  }

  list() {
    return this.jobs.map((j) => ({ ...j, downloadable: j.state === 'completed' && !!j.outputs }));
  }

  find(id) {
    const job = this.jobs.find((j) => j.id === id);
    if (!job) throw Object.assign(new Error('Job not found'), { status: 404 });
    return job;
  }

  /** Store an uploaded note in inbox/ and queue it (re-uploading a queued note just refreshes it). */
  addUpload(fileName, buffer) {
    fs.writeFileSync(path.join(this.inbox, fileName), buffer);
    const title = noteTitle(buffer.toString('utf8'));
    let job = this.jobs.find((j) => j.noteFile === fileName && j.state === 'queued');
    if (job) {
      job.title = title;
      job.uploadedAt = new Date().toISOString();
    } else {
      job = { id: crypto.randomUUID(), noteFile: fileName, title, state: 'queued', uploadedAt: new Date().toISOString() };
      this.jobs.push(job);
    }
    this.persist();
    return job;
  }

  remove(id) {
    const job = this.find(id);
    if (ACTIVE.has(job.state)) throw Object.assign(new Error('Job is being processed'), { status: 409 });
    this.jobs = this.jobs.filter((j) => j !== job);
    this.persist();
  }

  async submit(id) {
    const job = this.find(id);
    if (ACTIVE.has(job.state)) throw Object.assign(new Error('Job already submitted'), { status: 409 });
    const missing = this.config.missing();
    if (missing.length) throw Object.assign(new Error(`Missing settings: ${missing.join(', ')}`), { status: 400 });
    const notePath = path.join(this.inbox, job.noteFile);
    if (!fs.existsSync(notePath)) throw Object.assign(new Error(`${job.noteFile} is no longer in inbox/`), { status: 410 });
    const resp = await this.client.submit(this.config.get(), job.noteFile, fs.readFileSync(notePath, 'utf8'));
    Object.assign(job, {
      responseId: resp.id,
      state: 'submitted',
      submittedAt: new Date().toISOString(),
      checkedAt: null,
      completedAt: null,
      error: null,
      outputs: null,
    });
    this.persist();
    await this.safeApply(job, resp);
    return job;
  }

  fail(job, err) {
    job.state = 'failed';
    job.error = err.message || String(err);
    this.persist();
  }

  async apply(job, resp) {
    job.checkedAt = new Date().toISOString();
    job.lastError = null;
    const state = this.client.mapStatus(resp.status);
    if (state === 'completed') {
      await this.collect(job, resp);
    } else if (state === 'failed') {
      this.fail(job, new Error(resp.error?.message || resp.incomplete_details?.reason || `Agent run ${resp.status}`));
    } else {
      job.state = state;
      this.persist();
    }
  }

  // Transient network/auth/download errors keep the job active (retried next poll); a bad result fails it.
  transient(job, e) {
    job.lastError = e.message;
    this.persist();
    this.log.warn?.(`[poll] ${job.noteFile}: ${e.message}`);
  }

  async safeApply(job, resp) {
    try {
      await this.apply(job, resp);
    } catch (e) {
      if (e.permanent) this.fail(job, e);
      else this.transient(job, e);
    }
  }

  /** Download the agent's video + subtitle into outbox/<stem>/. */
  async collect(job, resp) {
    const { video, subtitle } = this.client.pickOutputs(this.client.extractFiles(resp));
    if (!video || !subtitle) {
      throw Object.assign(new Error(`Agent completed but did not return ${!video ? 'a video (.mp4)' : 'a subtitle (.srt/.vtt)'} file`), { permanent: true });
    }
    const stem = path.parse(job.noteFile).name;
    const dir = path.join(this.outbox, stem);
    fs.mkdirSync(dir, { recursive: true });
    const subExt = (subtitle.name || '').toLowerCase().endsWith('.vtt') ? '.vtt' : '.srt';
    const outputs = { video: `${stem}/${stem}.mp4`, subtitle: `${stem}/${stem}${subExt}` };
    fs.writeFileSync(path.join(this.outbox, outputs.video), await this.client.downloadFile(this.config.get(), video));
    fs.writeFileSync(path.join(this.outbox, outputs.subtitle), await this.client.downloadFile(this.config.get(), subtitle));
    Object.assign(job, { state: 'completed', completedAt: new Date().toISOString(), outputs, error: null });
    this.persist();
  }

  /** Check every submitted / in-process job once. */
  async poll() {
    if (this.polling) return;
    this.polling = true;
    try {
      for (const job of this.jobs.filter((j) => ACTIVE.has(j.state))) {
        try {
          await this.safeApply(job, await this.client.getResponse(this.config.get(), job.responseId));
        } catch (e) {
          this.transient(job, e);
        }
      }
    } finally {
      this.polling = false;
    }
  }

  start(intervalMs = POLL_MS) {
    this.timer = setInterval(() => this.poll(), intervalMs);
    this.timer.unref?.();
    this.poll();
  }

  stop() {
    clearInterval(this.timer);
  }

  outputPath(job, kind) {
    if (job.state !== 'completed' || !job.outputs?.[kind]) throw Object.assign(new Error('No output yet'), { status: 404 });
    return path.join(this.outbox, job.outputs[kind]);
  }
}
