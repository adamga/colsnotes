// Function tools declared on the Foundry prompt agents and executed by the Studio
// (foundry/foundrycreate.md §6 declares them, §9.3 describes these implementations).
import fs from 'node:fs';
import path from 'node:path';
import { failure } from './pipeline.js';
import { SCOPES } from './foundry.js';

export const SKILLS = ['colsnotes-brand', 'note-storyboard', 'note-voiceover', 'colsnotes-video'];
const VOICES = /^[a-z][a-z0-9_-]{1,30}$/;
const TOOL_TIMEOUT_MS = 9 * 60_000; // Foundry expires a pending function call after 10 minutes

export const noteId = (stem) => (stem.includes('.') ? stem.slice(stem.indexOf('.') + 1) : stem);

/** Heuristic layout review of a storyboard (mirrors the critic checklist). */
export function lintStoryboard(sb) {
  const issues = [];
  (sb.scenes || []).forEach((sc, si) => {
    const w = `scenes[${si}]`;
    const graphics = sc.graphics || [];
    const props = sc.props || [];
    const actors = sc.actors || [];
    graphics.forEach((g, gi) => {
      if (g.type === 'confetti') return;
      if ((g.y ?? 0.35) > 0.78) issues.push(`${w}.graphics[${gi}] y=${g.y} sits in/near the caption band (keep y<=0.75)`);
      const x = g.x ?? 0.5;
      if (x < 0.12 || x > 0.88) issues.push(`${w}.graphics[${gi}] x=${g.x} may be cut off at the frame edge`);
    });
    props.forEach((p, pi) => {
      if (p.anim !== 'rain' && (p.y ?? 0) > 0.84) issues.push(`${w}.props[${pi}] y=${p.y} is in the caption band`);
      const x = p.x ?? 0.5;
      if (!['drive', 'rain'].includes(p.anim) && (x < 0.05 || x > 0.95)) issues.push(`${w}.props[${pi}] x=${p.x} is off-frame`);
    });
    actors.forEach((a, ai) => {
      for (const st of [a, ...(a.changes || [])]) {
        for (const k of ['speech', 'thought']) {
          if (st[k] && st[k].length > 28) issues.push(`${w}.actors[${ai}] ${k} "${st[k]}" is long (${st[k].length} chars) - aim for <=25`);
        }
      }
      const poses = new Set([a.pose || 'idle', ...(a.changes || []).map((c) => c.pose).filter(Boolean)]);
      const exprs = new Set([a.expression || 'happy', ...(a.changes || []).map((c) => c.expression).filter(Boolean)]);
      if (poses.size === 1 && poses.has('idle') && [...exprs].every((e) => ['happy', 'neutral'].includes(e))) {
        issues.push(`${w}.actors[${ai}] (${a.id}) never moves or emotes - give it a pose/expression`);
      }
      if (a.speech || a.thought) {
        graphics.forEach((g, gi) => {
          if (g.type === 'confetti') return;
          if ((g.until ?? 1) <= (a.at ?? 0)) return; // graphic is gone before the actor appears
          if (Math.abs((g.x ?? 0.5) - (a.x ?? 0.5)) < 0.15 && (g.y ?? 0.35) < 0.5 && (g.at ?? 0) < 0.3) {
            issues.push(`${w}.graphics[${gi}] overlaps ${a.id}'s speech bubble zone (x≈${a.x}) - move it to the other side`);
          }
        });
      }
    });
    const xs = actors.map((a) => a.x ?? 0.5).sort((a, b) => a - b);
    for (let i = 1; i < xs.length; i++) {
      if (xs[i] - xs[i - 1] < 0.14) issues.push(`${w} actors at x=${xs[i - 1]} and x=${xs[i]} overlap - spread them >=0.2 apart`);
    }
    if (graphics.length + props.length > 9) issues.push(`${w} is crowded - use 'until'/'at' so items take turns`);
  });
  return issues.length ? issues : ['No layout issues found.'];
}

/**
 * Build the tool maps for one job.
 * ctx: { appDir, dataDir, settings, stem, notePath, run, foundry, signal, onEvent,
 *        update(patch), stillsLock, queueRender(quality), renderStatus(id) }
 */
export function createTools(ctx) {
  const { appDir, dataDir, stem, notePath, run, foundry, settings } = ctx;
  const work = path.join(dataDir, 'work', stem);
  const sbPath = path.join(dataDir, 'storyboards', `${stem}.storyboard.json`);
  const timingsPath = path.join(work, 'timings.json');
  const contactPath = path.join(work, 'stills', 'contact.png');
  const baseEnv = { ...process.env, COLSNOTES_DATA_DIR: dataDir, AUDIO_MODEL_DEPLOYMENT: settings.AudioDeployment, ModelEndpoint: settings.AudioEndpoint };

  const checkStem = (args) => {
    if (args.stem !== stem) throw new Error(`This job is for stem "${stem}" (got "${args.stem}")`);
  };

  const validate = async () => {
    if (!fs.existsSync(sbPath)) return { valid: false, errors: ['No storyboard yet'], warnings: [] };
    const r = await run(['validate', notePath, '--json'], { env: baseEnv, timeoutMs: 120_000 });
    if (r.code) throw failure('Storyboard validation', r);
    return JSON.parse(r.stdout.trim().split(/\r?\n/).pop());
  };

  const readTimings = () => {
    if (!fs.existsSync(timingsPath)) throw new Error('No voiceover yet - call generate_voiceover first');
    return JSON.parse(fs.readFileSync(timingsPath, 'utf8'));
  };

  const withTimeout = (ms) => {
    const ac = new AbortController();
    const t = setTimeout(() => ac.abort(new Error(`Timed out after ${Math.round(ms / 60000)} minutes`)), ms);
    ctx.signal?.addEventListener('abort', () => ac.abort(ctx.signal.reason), { once: true });
    return { signal: ac.signal, done: () => clearTimeout(t) };
  };

  const common = {
    async get_note_brief(args) {
      checkStem(args);
      const r = await run(['brief', notePath], { env: baseEnv, timeoutMs: 120_000 });
      if (r.code) throw failure('brief', r);
      return r.stdout;
    },
    async load_skill({ name }) {
      if (!SKILLS.includes(name)) throw new Error(`Unknown skill "${name}". Available: ${SKILLS.join(', ')}`);
      return fs.readFileSync(path.join(appDir, '.github', 'skills', name, 'SKILL.md'), 'utf8');
    },
    async get_sentence_timings(args) {
      checkStem(args);
      const t = readTimings();
      return {
        durationSeconds: t.duration,
        sentences: t.sentences.map((s, i) => ({ index: i, start: s.start, end: s.end, seconds: Math.round((s.end - s.start) * 10) / 10 })),
      };
    },
    async get_storyboard(args) {
      checkStem(args);
      if (!fs.existsSync(sbPath)) return { error: 'No storyboard yet' };
      return { storyboard: JSON.parse(fs.readFileSync(sbPath, 'utf8')), validation: await validate() };
    },
  };

  const storyteller = {
    get_note_brief: common.get_note_brief,
    load_skill: common.load_skill,
    get_sentence_timings: common.get_sentence_timings,
    get_storyboard: common.get_storyboard,
    async get_example_storyboard() {
      return fs.readFileSync(path.join(appDir, 'storyboards', 'note.113026.storyboard.json'), 'utf8');
    },
    async save_storyboard(args) {
      checkStem(args);
      let sb;
      try {
        sb = typeof args.storyboard_json === 'string' ? JSON.parse(args.storyboard_json) : args.storyboard_json;
      } catch (e) {
        return { valid: false, errors: [`Invalid JSON: ${e.message}`], warnings: [] };
      }
      if (!sb || typeof sb !== 'object' || Array.isArray(sb)) return { valid: false, errors: ['Storyboard must be a JSON object'], warnings: [] };
      sb.noteId = noteId(stem);
      fs.mkdirSync(path.dirname(sbPath), { recursive: true });
      fs.writeFileSync(sbPath, JSON.stringify(sb, null, 2));
      return validate();
    },
  };

  const critic = {
    get_note_brief: common.get_note_brief,
    load_skill: common.load_skill,
    get_sentence_timings: common.get_sentence_timings,
    get_storyboard: common.get_storyboard,
    async lint_storyboard_layout(args) {
      checkStem(args);
      if (!fs.existsSync(sbPath)) return { error: 'No storyboard yet' };
      return { issues: lintStoryboard(JSON.parse(fs.readFileSync(sbPath, 'utf8'))) };
    },
  };

  const director = {
    get_note_brief: common.get_note_brief,
    load_skill: common.load_skill,
    get_storyboard: common.get_storyboard,

    async generate_voiceover(args) {
      checkStem(args);
      const voice = args.voice || settings.Voice || 'ballad';
      if (!VOICES.test(voice)) throw new Error(`Invalid voice "${voice}"`);
      ctx.update({ activity: 'Recording the Scouse voiceover (gpt-audio)…' });
      const env = { ...baseEnv, AUDIO_ACCESS_TOKEN: await foundry.getToken(settings, SCOPES.audio) };
      const r = await run(['voice', notePath, '--voice', voice, ...(args.force ? ['--force-voice'] : [])], {
        env, timeoutMs: TOOL_TIMEOUT_MS, onLine: (line) => ctx.onEvent?.({ type: 'pipeline', step: 'voiceover', line }),
      });
      if (r.code) throw failure('Voiceover', r);
      const t = readTimings();
      ctx.update({ voice: t.voice, voiceSeconds: t.duration });
      return {
        stem,
        voice: t.voice,
        durationSeconds: t.duration,
        verbatimWarnings: t.warnings,
        sentences: t.sentences.map((s, i) => ({ index: i, start: s.start, end: s.end, text: s.text })),
      };
    },

    async write_storyboard(args) {
      checkStem(args);
      ctx.update({ activity: 'Storyteller is writing the storyboard…' });
      const lim = withTimeout(TOOL_TIMEOUT_MS - 30_000);
      try {
        const out = await foundry.runAgent(settings, {
          agent: settings.StorytellerAgent,
          message: JSON.stringify({ stem, brief: args.brief || '' }),
          tools: storyteller,
          onEvent: ctx.onEvent,
          signal: lim.signal,
        });
        return { summary: out.text, validation: await validate() };
      } catch (e) {
        return { error: `Storyteller did not finish: ${e.message}`, validation: await validate().catch(() => null) };
      } finally {
        lim.done();
      }
    },

    async render_preview(args) {
      checkStem(args);
      const v = await validate();
      if (!v.valid) return { error: 'Storyboard is not valid yet', validation: v };
      ctx.update({ activity: 'Rendering preview stills…' });
      const r = await ctx.stillsLock.run(() => run(['stills', notePath], {
        env: baseEnv, timeoutMs: TOOL_TIMEOUT_MS, onLine: (line) => ctx.onEvent?.({ type: 'pipeline', step: 'preview', line }),
      }));
      if (r.code) throw failure('Preview render', r);
      const stills = fs.readdirSync(path.dirname(contactPath)).filter((f) => /^frame-\d+\.png$/.test(f)).sort();
      ctx.update({ preview: path.relative(dataDir, contactPath) });
      return {
        contactSheet: 'available to review_video',
        stills: stills.length,
        order: '3 intro frames, then one per scene in order, then the outro',
        warnings: r.stdout.split(/\r?\n/).filter((l) => l.trim().startsWith('warn:')).map((l) => l.trim()),
      };
    },

    async review_video(args) {
      checkStem(args);
      if (!fs.existsSync(contactPath)) return { error: 'No preview yet - call render_preview first' };
      ctx.update({ activity: 'Critic is reviewing the preview…' });
      const image = `data:image/png;base64,${fs.readFileSync(contactPath).toString('base64')}`;
      const lim = withTimeout(TOOL_TIMEOUT_MS - 30_000);
      try {
        const out = await foundry.runAgent(settings, {
          agent: settings.CriticAgent,
          message: [
            { type: 'input_text', text: `Review stem ${stem}. The attached image is its QA contact sheet (3 tiles per row: 3 intro frames, one per scene in order, then the outro).` },
            { type: 'input_image', image_url: image },
          ],
          tools: critic,
          onEvent: ctx.onEvent,
          signal: lim.signal,
        });
        const verdict = (out.text.match(/VERDICT:\s*(ship|fix)/i) || [])[1]?.toLowerCase() || null;
        ctx.update({ review: { verdict, text: out.text } });
        return out.text;
      } finally {
        lim.done();
      }
    },

    async start_render(args) {
      checkStem(args);
      const v = await validate();
      if (!v.valid) return { error: 'Storyboard is not valid yet', validation: v };
      if (!fs.existsSync(timingsPath)) return { error: 'No voiceover yet - call generate_voiceover first' };
      return ctx.queueRender(args.quality === 'draft' ? 'draft' : 'final');
    },

    async get_render_status({ jobId }) {
      return ctx.renderStatus(jobId);
    },
  };

  return { director, storyteller, critic, validate };
}
