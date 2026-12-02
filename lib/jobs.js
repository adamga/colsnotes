import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';
import * as foundry from './foundry.js';
import { Mutex, failure, runPipeline } from './pipeline.js';
import { createTools } from './tools.js';
import { addUsage, describe, fmtCost, fmtInt, loadPricing, summarize } from './usage.js';
import { inventory, runMarkdown, logText } from './runlog.js';

export const APP_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const REFRESH_MS = 5_000;
// queued → submitted → in_process (director conversation) → awaiting_approval | rendering → completed | failed
const DIRECTING = new Set(['submitted', 'in_process']);
const BUSY = new Set(['submitted', 'in_process', 'rendering']);
// A run (make video / revise / render) ends when the job reaches one of these states.
const RUN_END = new Set(['completed', 'failed', 'awaiting_approval']);
const RENDER_TIMEOUT_MS = 2 * 60 * 60_000;
const MAX_LOG = 3000;
const NARRATION = 'Narration (gpt-audio)';
const NOTE_FILE = /\.(md|markdown|txt)$/i;
const DEFAULT_OPTIONS = { autoProcess: false, autoRender: true, quality: 'final' };

/** Move a file or folder (rename, falling back to copy + delete across volumes). */
function movePath(from, to) {
  fs.mkdirSync(path.dirname(to), { recursive: true });
  try {
    fs.renameSync(from, to);
  } catch {
    fs.cpSync(from, to, { recursive: true });
    fs.rmSync(from, { recursive: true, force: true });
  }
}

/** Compact tool-argument summary for the log (long strings show their length only). */
function argSummary(args = {}) {
  return Object.entries(args).map(([k, v]) => {
    if (typeof v === 'string') return `${k}=${v.length > 60 ? `"${v.slice(0, 40).replace(/\s+/g, ' ')}…" (${v.length} chars)` : JSON.stringify(v)}`;
    const s = JSON.stringify(v);
    return `${k}=${s && s.length > 60 ? `${s.slice(0, 40)}…` : s}`;
  }).join(', ');
}

const secs = (ms) => `${(ms / 1000).toFixed(1)}s`;
const size = (b) => (b < 1024 ? `${b} B` : `${(b / 1024).toFixed(1)} KB`);

export function noteTitle(text) {
  const m = text.match(/^##\s+(.+)$/m);
  return m ? m[1].trim() : '';
}

const httpError = (status, message) => Object.assign(new Error(message), { status });

export class JobStore {
  constructor({ root, appDir = APP_DIR, config, client = foundry, runner, log = console }) {
    this.root = root;
    this.appDir = appDir;
    this.inbox = path.join(root, 'inbox');
    this.outbox = path.join(root, 'outbox');
    this.dataDir = path.join(root, 'data', 'pipeline');
    this.dataFile = path.join(root, 'data', 'jobs.json');
    this.optionsFile = path.join(root, 'data', 'studio.json');
    this.trash = path.join(root, 'trash');
    const created = this.ensureFolders();
    if (created.length) log.info?.(`Created storage folders: ${created.map((d) => path.relative(root, d) || d).join(', ')}`);
    this.config = config;
    this.client = client;
    this.run = runner || ((args, opts) => runPipeline(appDir, args, opts));
    this.log = log;
    this.pricing = loadPricing(appDir);
    this.logsFile = path.join(root, 'logs.md');
    this.stillsLock = new Mutex();
    this.renderQueue = [];
    this.rendering = null;
    this.running = new Map(); // job id -> director promise
    this.options = this.loadOptions();
    this.jobs = fs.existsSync(this.dataFile) ? JSON.parse(fs.readFileSync(this.dataFile, 'utf8')) : [];
    this.recover();
    this.syncInbox();
    this.ready = true;
    this.kick();
  }

  /** After a restart: director conversations can't be resumed (fail them); unfinished renders are re-queued. */
  recover() {
    for (const job of this.jobs) {
      // Library items from before notes were archived: move their unchanged note out of the inbox (queue).
      const inboxNote = path.join(this.inbox, job.noteFile || '');
      if (job.state === 'completed' && job.completedAt && fs.existsSync(inboxNote)
        && fs.statSync(inboxNote).mtimeMs <= new Date(job.completedAt).getTime()
        && !this.jobs.some((j) => j !== job && j.noteFile === job.noteFile && j.state !== 'completed')) {
        try { movePath(inboxNote, path.join(this.outbox, this.stemOf(job), job.noteFile)); } catch { /* leave it */ }
      }
      if (job.render && ['queued', 'rendering'].includes(job.render.status)) {
        job.render.status = 'queued';
        job.render.progress = 0;
        job.state = 'rendering';
        this.renderQueue.push(job.id);
      } else if (DIRECTING.has(job.state)) {
        job.state = 'failed';
        job.error = 'Interrupted by a Studio restart - press Retry';
        job.log = [...(job.log || []), { at: new Date().toISOString(), text: `Failed: ${job.error}` }].slice(-MAX_LOG);
        this.maybeEndRun(job);
      }
    }
    this.persist();
  }

  /** Every folder the Studio and pipeline use under the storage root; missing ones are (re)created. Returns those created. */
  ensureFolders() {
    const dirs = [
      this.root, this.inbox, this.outbox, this.trash, path.dirname(this.dataFile), this.dataDir,
      ...['work', 'storyboards', 'notesvids'].map((d) => path.join(this.dataDir, d)),
    ];
    const created = [];
    for (const d of dirs) {
      if (fs.existsSync(d)) continue;
      try {
        fs.mkdirSync(d, { recursive: true });
        created.push(d);
      } catch (e) {
        throw new Error(`Cannot create storage folder ${d}: ${e.message}`);
      }
    }
    return created;
  }

  persist() {
    this.ensureFolders();
    const tmp = `${this.dataFile}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.jobs, null, 2));
    fs.renameSync(tmp, this.dataFile);
    this.kick();
  }

  stemOf(job) {
    return path.parse(job.noteFile).name;
  }

  view(job) {
    const { log, runs, run, ...rest } = job;
    return {
      ...rest,
      stem: this.stemOf(job),
      log: (log || []).slice(-15),
      run: run ? { id: run.id, kind: run.kind, startedAt: run.startedAt, endedAt: run.endedAt || null } : null,
      usage: run ? summarize(run.usage, this.pricing).total : null,
      downloadable: job.state === 'completed' && !!job.outputs?.video,
      hasPreview: !!job.preview && fs.existsSync(path.join(this.dataDir, job.preview)),
      hasStoryboard: fs.existsSync(path.join(this.dataDir, 'storyboards', `${this.stemOf(job)}.storyboard.json`)),
    };
  }

  list() {
    this.syncInbox();
    return this.jobs.map((j) => this.view(j));
  }

  find(id) {
    const job = this.jobs.find((j) => j.id === id);
    if (!job) throw httpError(404, 'Job not found');
    return job;
  }

  note(job, text) {
    job.log = [...(job.log || []), { at: new Date().toISOString(), text }].slice(-MAX_LOG);
    job.updatedAt = new Date().toISOString();
    this.persist();
    this.maybeEndRun(job);
  }

  update(job, patch) {
    Object.assign(job, patch, { updatedAt: new Date().toISOString() });
    if (patch.activity) this.note(job, patch.activity);
    else {
      this.persist();
      this.maybeEndRun(job);
    }
  }

  // ------------------------------------------------------------------ runs, usage and logs.md

  /** Start a run: its log entries, model usage and produced files are reported together when it ends. */
  beginRun(job, kind) {
    job.run = { id: crypto.randomBytes(4).toString('hex'), kind, startedAt: new Date().toISOString(), usage: {} };
  }

  maybeEndRun(job) {
    if (job.run && !job.run.endedAt && RUN_END.has(job.state)) this.endRun(job);
  }

  endRun(job) {
    const run = job.run;
    run.endedAt = new Date().toISOString();
    run.state = job.state;
    if (job.state === 'completed') this.archive(job);
    const summary = summarize(run.usage, this.pricing);
    run.totals = summary.total;
    job.runs = [...(job.runs || []).filter((r) => r.id !== run.id), { ...run }].slice(-20);
    this.note(job, `AI usage this run: ${fmtInt(summary.total.tokens)} tokens in ${summary.total.calls} model call(s) · est. ${fmtCost(summary.total.cost)}${summary.total.unpriced.length ? ` (no price for ${summary.total.unpriced.join(', ')})` : ''}`);
    try {
      const stem = this.stemOf(job);
      const inv = inventory({ root: this.root, dataDir: this.dataDir, outbox: this.outbox, stem, sinceIso: run.startedAt });
      fs.appendFileSync(this.logsFile, runMarkdown({ job, run, entries: this.runEntries(job), summary, inv, stem }));
    } catch (e) {
      this.log.warn?.(`Could not append to ${this.logsFile}: ${e.message}`);
    }
  }

  /** Completed: archive the note next to its outputs (it leaves the queue) and replace older library entries for it. */
  archive(job) {
    const from = path.join(this.inbox, job.noteFile);
    try {
      if (fs.existsSync(from)) movePath(from, path.join(this.outbox, this.stemOf(job), job.noteFile));
    } catch (e) {
      this.log.warn?.(`Could not archive ${job.noteFile}: ${e.message}`);
    }
    const older = this.jobs.filter((j) => j !== job && j.state === 'completed' && j.noteFile === job.noteFile);
    if (older.length) {
      job.runs = [...older.flatMap((j) => j.runs || []), ...(job.runs || [])].slice(-20);
      this.jobs = this.jobs.filter((j) => !older.includes(j));
    }
  }

  runEntries(job, all = false) {
    const since = !all && job.run?.startedAt;
    return (job.log || []).filter((e) => !since || e.at >= since);
  }

  /** Full debug log for the current (or last) run, or the whole job with all=true. */
  logFor(id, all = false) {
    const job = this.find(id);
    const entries = this.runEntries(job, all);
    return { run: job.run ? { id: job.run.id, kind: job.run.kind, startedAt: job.run.startedAt, endedAt: job.run.endedAt || null } : null, entries, text: logText(entries) };
  }

  /** Agent/model usage and estimated cost for the current run, plus earlier runs of this job. */
  usageFor(id) {
    const job = this.find(id);
    const current = job.run ? { id: job.run.id, kind: job.run.kind, startedAt: job.run.startedAt, endedAt: job.run.endedAt || null, ...summarize(job.run.usage, this.pricing) } : null;
    const runs = (job.runs || []).filter((r) => r.id !== job.run?.id).map((r) => ({ id: r.id, kind: r.kind, startedAt: r.startedAt, endedAt: r.endedAt, state: r.state, total: summarize(r.usage, this.pricing).total })).reverse();
    const jobTotal = [current?.total, ...runs.map((r) => r.total)].filter(Boolean)
      .reduce((a, t) => ({ tokens: a.tokens + t.tokens, cost: a.cost + t.cost, calls: a.calls + t.calls }), { tokens: 0, cost: 0, calls: 0 });
    return { noteFile: job.noteFile, current, runs, jobTotal, pricingNote: this.pricing._note || '', currency: this.pricing.currency || 'USD' };
  }

  recordUsage(job, item, model, usage) {
    if (!job.run) this.beginRun(job, 'unknown');
    return addUsage(job.run.usage, { item, model, usage });
  }

  // ------------------------------------------------------------------ queue (= inbox), options, scheduling

  loadOptions() {
    try {
      return { ...DEFAULT_OPTIONS, ...JSON.parse(fs.readFileSync(this.optionsFile, 'utf8')) };
    } catch {
      return { ...DEFAULT_OPTIONS };
    }
  }

  getOptions() {
    return { ...this.options };
  }

  /** Queue options shared by manual and automatic processing (persisted so auto-processing survives restarts). */
  setOptions(patch = {}) {
    if ('autoProcess' in patch) this.options.autoProcess = !!patch.autoProcess;
    if ('autoRender' in patch) this.options.autoRender = !!patch.autoRender;
    if ('quality' in patch) this.options.quality = patch.quality === 'draft' ? 'draft' : 'final';
    fs.writeFileSync(this.optionsFile, JSON.stringify(this.options, null, 2));
    this.kick();
    return this.getOptions();
  }

  /**
   * The queue is the inbox: note files dropped into inbox/ appear as queued jobs; queued jobs whose
   * file was removed from inbox/ disappear. Completed notes are archived next to their outputs.
   */
  syncInbox() {
    this.ensureFolders();
    let files;
    try {
      files = fs.readdirSync(this.inbox).filter((f) => NOTE_FILE.test(f) && fs.statSync(path.join(this.inbox, f)).isFile());
    } catch {
      return;
    }
    let changed = false;
    for (const f of files) {
      if (this.jobs.some((j) => j.noteFile === f && j.state !== 'completed')) continue;
      const p = path.join(this.inbox, f);
      this.jobs.push({ id: crypto.randomUUID(), noteFile: f, title: noteTitle(fs.readFileSync(p, 'utf8')), state: 'queued', uploadedAt: fs.statSync(p).mtime.toISOString() });
      changed = true;
    }
    const n = this.jobs.length;
    this.jobs = this.jobs.filter((j) => j.state !== 'queued' || files.includes(j.noteFile));
    if (changed || n !== this.jobs.length) this.persist();
  }

  /** Store an uploaded note in inbox/ and queue it. */
  addUpload(fileName, buffer) {
    const existing = this.jobs.find((j) => j.noteFile === fileName && j.state !== 'completed');
    if (existing && (existing.state === 'pending' || BUSY.has(existing.state))) {
      throw httpError(409, `${fileName} is being processed`);
    }
    fs.writeFileSync(path.join(this.inbox, fileName), buffer);
    const title = noteTitle(buffer.toString('utf8'));
    let job = existing;
    if (job) {
      // Re-uploading a queued, failed or awaiting note puts the new text back in the queue.
      Object.assign(job, { title, state: 'queued', uploadedAt: new Date().toISOString(), error: null, revision: null, next: null, render: null });
    } else {
      job = { id: crypto.randomUUID(), noteFile: fileName, title, state: 'queued', uploadedAt: new Date().toISOString() };
      this.jobs.push(job);
    }
    this.persist();
    return job;
  }

  /** Delete a job; its note (and, for library items, its outputs) move to trash/ rather than being erased. */
  remove(id) {
    const job = this.find(id);
    if (BUSY.has(job.state)) throw httpError(409, 'Job is being processed');
    const stem = this.stemOf(job);
    const bin = path.join(this.trash, `${stem}-${new Date().toISOString().replace(/[:.]/g, '-')}`);
    const moves = [];
    const inboxNote = path.join(this.inbox, job.noteFile);
    if (fs.existsSync(inboxNote) && !this.jobs.some((j) => j !== job && j.noteFile === job.noteFile && j.state !== 'completed')) moves.push([inboxNote, job.noteFile]);
    const out = path.join(this.outbox, stem);
    if (job.state === 'completed' && fs.existsSync(out) && !this.jobs.some((j) => j !== job && this.stemOf(j) === stem && j.state === 'completed')) moves.push([out, 'outbox']);
    for (const [from, name] of moves) {
      fs.mkdirSync(bin, { recursive: true });
      movePath(from, path.join(bin, name));
    }
    this.jobs = this.jobs.filter((j) => j !== job);
    this.persist();
    return { trashed: moves.length ? bin : null };
  }

  /** The note file: in inbox/ while queued or processing, archived in outbox/<stem>/ once completed. */
  notePath(job) {
    for (const p of [path.join(this.inbox, job.noteFile), path.join(this.outbox, this.stemOf(job), job.noteFile)]) {
      if (fs.existsSync(p)) return p;
    }
    throw httpError(410, `${job.noteFile} is no longer in inbox/`);
  }

  hasStoryboard(job) {
    return fs.existsSync(path.join(this.dataDir, 'storyboards', `${this.stemOf(job)}.storyboard.json`));
  }

  checkSettings() {
    const missing = this.config.missing();
    if (missing.length) throw httpError(400, `Missing settings: ${missing.join(', ')}`);
  }

  /** What processing a queued note means: a revision when it carries feedback and has a storyboard, else a fresh video. */
  actionFor(job, opts = {}) {
    const o = { ...this.options, ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)) };
    const options = {
      voice: opts.voice || this.config.get().Voice || 'ballad',
      autoRender: o.autoRender !== false,
      quality: o.quality === 'draft' ? 'draft' : 'final',
    };
    const feedback = job.revision?.feedback || null;
    if (feedback && this.hasStoryboard(job)) return { type: 'revise', feedback, options };
    return { type: 'create_video', feedback, options };
  }

  /** Process: move a queued note to the jobs list; jobs run one at a time in the order they were requested. */
  process(id, opts = {}) {
    const job = this.find(id);
    if (job.state !== 'queued') {
      throw httpError(409, job.state === 'pending' || BUSY.has(job.state) ? 'Job already in progress' : `Only queued notes can be processed (this one is ${job.state})`);
    }
    this.checkSettings();
    this.notePath(job);
    job.next = this.actionFor(job, opts);
    Object.assign(job, { state: 'pending', pendingAt: new Date().toISOString(), error: null });
    this.note(job, `Queued for processing (${job.next.type}); waiting for its turn`);
    return this.view(job);
  }

  /** Revise (library, failed or awaiting jobs): back into the queue with the comment, then processed again. */
  revise(id, feedback) {
    const job = this.find(id);
    if (!['completed', 'failed', 'awaiting_approval'].includes(job.state)) throw httpError(409, 'Only finished, failed or awaiting jobs can be revised');
    const text = String(feedback || '').trim().slice(0, 4000);
    if (!text && job.state !== 'failed') throw httpError(400, 'Feedback is required');
    const inboxNote = path.join(this.inbox, job.noteFile);
    if (!fs.existsSync(inboxNote)) {
      if (this.jobs.some((j) => j !== job && j.noteFile === job.noteFile && j.state !== 'completed')) throw httpError(409, `Another ${job.noteFile} is already in the queue`);
      movePath(this.notePath(job), inboxNote);
    }
    Object.assign(job, { state: 'queued', uploadedAt: new Date().toISOString(), revision: text ? { feedback: text, at: new Date().toISOString() } : null, error: null, next: null });
    this.note(job, text ? `Revision requested: ${text.slice(0, 200)} - back in the queue` : 'Retry requested - back in the queue');
    return this.view(job);
  }

  /** Approve an awaiting storyboard: the render waits for its turn like any other job. */
  approveRender(id, quality) {
    const job = this.find(id);
    if (job.state !== 'awaiting_approval') throw httpError(409, 'Only jobs awaiting approval can be rendered');
    job.next = { type: 'render', quality: quality === 'draft' ? 'draft' : (job.options?.quality || 'final') };
    Object.assign(job, { state: 'pending', pendingAt: new Date().toISOString(), error: null });
    this.note(job, 'Render approved; waiting for its turn');
    return this.view(job);
  }

  // Coalesce scheduling requests: every state change asks once whether the next job can start.
  kick() {
    if (this.kickPending || !this.ready) return;
    this.kickPending = true;
    setImmediate(() => {
      this.kickPending = false;
      this.schedule();
    });
  }

  /** Start the next job when nothing is running: explicitly requested jobs first, then (auto) the oldest queued note. */
  schedule() {
    if (this.jobs.some((j) => BUSY.has(j.state)) || this.running.size || this.rendering) return;
    const byTime = (k) => (a, b) => String(a[k] || '').localeCompare(String(b[k] || ''));
    let next = this.jobs.filter((j) => j.state === 'pending').sort(byTime('pendingAt'))[0];
    if (!next && this.options.autoProcess && !this.config.missing().length) {
      this.syncInbox();
      next = this.jobs.filter((j) => j.state === 'queued').sort(byTime('uploadedAt'))[0];
      if (next) {
        next.next = this.actionFor(next);
        this.note(next, `Picked up automatically (${next.next.type})`);
      }
    }
    if (next) this.startJob(next);
  }

  startJob(job) {
    this.ensureFolders();
    const a = job.next || this.actionFor(job);
    job.next = null;
    this.beginRun(job, a.type);
    if (a.type === 'render') {
      job.state = 'rendering';
      this.startRender(job, a.quality).catch((e) => this.fail(job, e));
      return;
    }
    try {
      this.checkSettings();
      const notePath = this.notePath(job);
      const options = a.options;
      Object.assign(job, {
        state: 'submitted', options, submittedAt: new Date().toISOString(), completedAt: null,
        error: null, result: null, review: null, outputs: null, render: null, activity: null, revision: null,
      });
      if (a.type === 'revise') {
        this.note(job, `Revision sent to the director: ${a.feedback.slice(0, 200)}`);
        this.startDirector(job, { action: 'revise', stem: this.stemOf(job), feedback: a.feedback });
      } else {
        this.note(job, `Submitted to the director: create_video (voice ${options.voice}, autoRender ${options.autoRender ? 'on' : 'off'}, ${options.quality})${a.feedback ? ` with feedback: ${a.feedback.slice(0, 200)}` : ''}`);
        this.startDirector(job, {
          action: 'create_video',
          stem: this.stemOf(job),
          note_markdown: fs.readFileSync(notePath, 'utf8'),
          options,
          ...(a.feedback ? { feedback: a.feedback } : {}),
        });
      }
    } catch (e) {
      this.fail(job, e);
    }
  }

  // ------------------------------------------------------------------ director conversations
  startDirector(job, payload) {
    const p = this.runDirector(job, payload).finally(() => this.running.delete(job.id));
    this.running.set(job.id, p);
    p.catch(() => {});
  }

  tools(job) {
    return createTools({
      appDir: this.appDir,
      dataDir: this.dataDir,
      settings: this.config.get(),
      stem: this.stemOf(job),
      notePath: path.join(this.inbox, job.noteFile),
      run: this.run,
      foundry: this.client,
      stillsLock: this.stillsLock,
      onEvent: (ev) => this.onAgentEvent(job, ev),
      update: (patch) => this.update(job, patch),
      queueRender: (quality) => this.queueRender(job, quality),
      renderStatus: (rid) => (job.render && job.render.id === rid ? job.render : { jobId: rid, status: 'not_found' }),
    });
  }

  onAgentEvent(job, ev) {
    if (ev.type === 'conversation') {
      job.conversations = [...(job.conversations || []), { agent: ev.agent, id: ev.conversationId, at: new Date().toISOString() }].slice(-20);
      this.note(job, `${ev.agent}: conversation started (${ev.conversationId})`);
    } else if (ev.type === 'response') {
      const model = ev.model || 'unknown-model';
      const n = ev.usage ? this.recordUsage(job, ev.agent, model, ev.usage) : null;
      this.note(job, `${ev.agent} · ${model}: response in ${secs(ev.ms || 0)}${n ? ` · ${describe(n)} tokens` : ' · no usage reported'}${ev.toolCalls ? ` → ${ev.toolCalls} tool call(s)` : ' → final answer'}`);
    } else if (ev.type === 'tool') {
      this.note(job, `${ev.agent} → ${ev.name}(${argSummary(ev.args)})`);
    } else if (ev.type === 'tool_done') {
      this.note(job, `${ev.agent} ← ${ev.name} ${ev.ok ? 'ok' : 'failed'} in ${secs(ev.ms)} (${size(ev.bytes)} result)${ev.error ? `: ${ev.error}` : ''}`);
    } else if (ev.type === 'done') {
      this.note(job, `${ev.agent} final message: ${String(ev.text || '').replace(/```[\s\S]*?```/g, '[json]').replace(/\s+/g, ' ').trim().slice(0, 400)}`);
    } else if (ev.type === 'pipeline') {
      const line = String(ev.line || '').trim();
      if (line.startsWith('USAGE ')) {
        try {
          const u = JSON.parse(line.slice(6));
          const n = this.recordUsage(job, NARRATION, u.model || this.config.get().AudioDeployment, u.usage || {});
          this.note(job, `${ev.step} · ${u.model || 'gpt-audio'}: gpt-audio call · ${describe(n)} tokens`);
        } catch { /* ignore malformed usage lines */ }
      } else if (line && !/^still\s/.test(line)) {
        this.note(job, `${ev.step}: ${line.slice(0, 300)}`);
      }
    }
  }

  async runDirector(job, payload) {
    const s = this.config.get();
    try {
      this.update(job, { state: 'in_process', activity: 'Director is planning the video…' });
      const tools = this.tools(job);
      const out = await this.client.runAgent(s, {
        agent: s.DirectorAgent,
        message: JSON.stringify(payload),
        tools: tools.director,
        onEvent: (ev) => this.onAgentEvent(job, ev),
      });
      const result = this.client.extractResult(out.text);
      job.result = result;
      job.message = out.text.replace(/```[\s\S]*?```/g, '').trim().slice(0, 2000);
      this.finishDirector(job, result, await tools.validate().catch(() => null));
    } catch (e) {
      if (job.render && ['queued', 'rendering'].includes(job.render.status)) {
        this.note(job, `Director stopped (${e.message}); the queued render continues`);
        this.update(job, { state: 'rendering' });
      } else {
        this.fail(job, e);
      }
    }
  }

  finishDirector(job, result, validation) {
    if (job.state === 'completed') return;
    if (job.render?.status === 'succeeded' && job.outputs?.video) {
      this.update(job, { state: 'completed', activity: 'Director finished; video ready' });
    } else if (job.render && ['queued', 'rendering'].includes(job.render.status)) {
      this.update(job, { state: 'rendering', activity: 'Director finished; rendering the final video…' });
    } else if (result?.status === 'failed') {
      this.fail(job, new Error(result.message || 'The director reported a failure'));
    } else if (validation?.valid && job.run?.kind === 'revise' && job.options?.autoRender) {
      // The director stops after a revision's review; with auto-render on, the revised storyboard goes straight to render.
      this.queueRender(job, job.options.quality || 'final');
      this.update(job, { state: 'rendering', activity: 'Revision reviewed; rendering the final video…' });
    } else if (validation?.valid) {
      this.update(job, { state: 'awaiting_approval', activity: 'Storyboard ready - review the preview, then render or revise' });
    } else {
      this.fail(job, new Error(result?.message || 'The director finished without a valid storyboard'));
    }
  }

  fail(job, err) {
    job.state = 'failed';
    job.error = err.message || String(err);
    this.note(job, `Failed: ${job.error}`);
  }

  // ------------------------------------------------------------------ local renders

  /** Render an approved storyboard locally without involving the agents (runs as its own scheduled job). */
  async startRender(job, quality) {
    this.notePath(job);
    const v = await this.tools(job).validate();
    if (!v.valid) throw new Error(`Storyboard is not valid: ${v.errors.slice(0, 3).join('; ')}`);
    if (!fs.existsSync(path.join(this.dataDir, 'work', this.stemOf(job), 'timings.json'))) throw new Error('No voiceover yet');
    job.render = null;
    this.queueRender(job, quality);
    this.update(job, { state: 'rendering', error: null });
  }

  queueRender(job, quality) {
    if (job.render && ['queued', 'rendering'].includes(job.render.status)) return job.render;
    job.render = { id: `${this.stemOf(job)}-${crypto.randomBytes(4).toString('hex')}`, status: 'queued', progress: 0, quality, queuedAt: new Date().toISOString() };
    if (!DIRECTING.has(job.state)) job.state = 'rendering';
    this.note(job, `Final render queued (${quality})`);
    this.renderQueue.push(job.id);
    setImmediate(() => this.processRenders());
    return job.render;
  }

  async processRenders() {
    if (this.rendering) return;
    while (this.renderQueue.length) {
      const id = this.renderQueue.shift();
      const job = this.jobs.find((j) => j.id === id);
      if (!job?.render || job.render.status !== 'queued') continue;
      this.rendering = job.id;
      try {
        await this.renderJob(job);
      } catch (e) {
        job.render.status = 'failed';
        job.render.error = e.message;
        if (!DIRECTING.has(job.state)) this.fail(job, e);
        else this.note(job, `Render failed: ${e.message}`);
      } finally {
        this.rendering = null;
      }
    }
  }

  async renderJob(job) {
    const stem = this.stemOf(job);
    const r0 = job.render;
    Object.assign(r0, { status: 'rendering', startedAt: new Date().toISOString(), progress: 0 });
    this.update(job, { activity: `Rendering ${r0.quality} video…` });
    let milestone = 25;
    const r = await this.run(['render', this.notePath(job), ...(r0.quality === 'draft' ? ['--draft'] : [])], {
      env: { ...process.env, COLSNOTES_DATA_DIR: this.dataDir },
      timeoutMs: RENDER_TIMEOUT_MS,
      onLine: (line) => {
        const m = line.match(/^render (\d+)%$/);
        if (m && Number(m[1]) !== r0.progress) {
          r0.progress = Number(m[1]);
          if (r0.progress >= milestone) {
            this.note(job, `render: ${r0.progress}%`);
            while (milestone <= r0.progress) milestone += 25;
          } else this.persist();
        } else if (!m && line.trim()) {
          this.note(job, `render: ${line.trim().slice(0, 300)}`);
        }
      },
    });
    if (r.code) throw failure('Render', r);
    const src = path.join(this.dataDir, 'notesvids');
    const dir = path.join(this.outbox, stem);
    fs.mkdirSync(dir, { recursive: true });
    const outputs = {};
    for (const [kind, ext] of [['video', 'mp4'], ['subtitle', 'srt'], ['vtt', 'vtt']]) {
      const from = path.join(src, `${stem}.${ext}`);
      if (!fs.existsSync(from)) throw new Error(`Render finished but ${stem}.${ext} is missing`);
      fs.copyFileSync(from, path.join(dir, `${stem}.${ext}`));
      outputs[kind] = `${stem}/${stem}.${ext}`;
    }
    Object.assign(r0, { status: 'succeeded', progress: 100, finishedAt: new Date().toISOString() });
    Object.assign(job, { outputs, completedAt: new Date().toISOString(), error: null });
    if (!DIRECTING.has(job.state)) job.state = 'completed';
    this.note(job, 'Video ready'); // if the director is still talking, finishDirector marks the job completed
  }

  start() {
    this.processRenders();
    this.kick();
  }

  stop() {
    this.ready = false;
  }

  /** Wait until nothing is running or waiting to run (tests / graceful shutdown). */
  async idle(maxMs = 60_000) {
    const until = Date.now() + maxMs;
    const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
    for (;;) {
      await Promise.allSettled([...this.running.values()]);
      while (this.rendering || this.renderQueue.length) await sleep(20);
      await sleep(10); // let scheduled kicks start the next job
      const autoWork = this.options.autoProcess && !this.config.missing().length && this.jobs.some((j) => j.state === 'queued');
      const busy = this.running.size || this.rendering || this.renderQueue.length || this.kickPending
        || this.jobs.some((j) => j.state === 'pending' || BUSY.has(j.state)) || autoWork;
      if (!busy) return;
      if (Date.now() > until) throw new Error('JobStore.idle timed out');
    }
  }

  outputPath(job, kind) {
    if (kind === 'preview') {
      if (!job.preview) throw httpError(404, 'No preview yet');
      return path.join(this.dataDir, job.preview);
    }
    if (job.state !== 'completed' || !job.outputs?.[kind]) throw httpError(404, 'No output yet');
    return path.join(this.outbox, job.outputs[kind]);
  }
}
