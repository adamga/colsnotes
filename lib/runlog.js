// Run reports: produced-file inventory, plain-text debug log and the markdown appended to logs.md.
import fs from 'node:fs';
import path from 'node:path';
import { describe, fmtCost, fmtInt } from './usage.js';

const pad = (n) => String(n).padStart(2, '0');
export const localTime = (iso) => { const d = new Date(iso); return `${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`; };
export const localDateTime = (iso) => { const d = new Date(iso); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${localTime(iso)}`; };

export function fmtBytes(n) {
  if (n < 1024) return `${n} B`;
  if (n < 1024 ** 2) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 ** 3) return `${(n / 1024 ** 2).toFixed(1)} MB`;
  return `${(n / 1024 ** 3).toFixed(2)} GB`;
}

export function fmtDuration(ms) {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s < 60) return `${s}s`;
  const m = Math.floor(s / 60);
  return m < 60 ? `${m}m ${pad(s % 60)}s` : `${Math.floor(m / 60)}h ${pad(m % 60)}m`;
}

function walk(dir, out = []) {
  if (!fs.existsSync(dir)) return out;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, out);
    else if (e.isFile()) out.push(p);
  }
  return out;
}

// Many small intermediates are reported as one group line.
function groupOf(rel) {
  if (/\/vo\/[^/]+$/.test(rel)) return rel.replace(/\/vo\/[^/]+$/, '/vo/* (narration cache)');
  if (/\/stills\/frame-\d+\.png$/.test(rel)) return rel.replace(/frame-\d+\.png$/, 'frame-*.png (QA stills)');
  return null;
}

/**
 * Files for `stem` in the pipeline data folders and outbox: items written since `sinceIso`
 * (grouped where noisy) plus a total of files reused unchanged from earlier runs.
 */
export function inventory({ root, dataDir, outbox, stem, sinceIso }) {
  const since = new Date(sinceIso).getTime();
  const files = [
    ...walk(path.join(dataDir, 'work', stem)),
    ...walk(path.join(dataDir, 'storyboards')).filter((f) => path.basename(f).startsWith(`${stem}.`)),
    ...walk(path.join(dataDir, 'notesvids')).filter((f) => path.basename(f).startsWith(`${stem}.`)),
    ...walk(path.join(outbox, stem)),
  ];
  const produced = new Map();
  const reused = { files: 0, bytes: 0 };
  for (const f of files) {
    const st = fs.statSync(f);
    const rel = path.relative(root, f).split(path.sep).join('/');
    if (st.mtimeMs < since) {
      reused.files += 1;
      reused.bytes += st.size;
      continue;
    }
    const key = groupOf(`/${rel}`)?.slice(1) || rel;
    const e = produced.get(key) || { path: key, files: 0, bytes: 0 };
    e.files += 1;
    e.bytes += st.size;
    produced.set(key, e);
  }
  return { produced: [...produced.values()].sort((a, b) => a.path.localeCompare(b.path)), reused };
}

export const logText = (entries) => entries.map((e) => `${localTime(e.at)}  ${e.text}`).join('\n');

const cell = (s) => String(s ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');

/** Usage table rows: Item | Tokens | Cost, with a bold total row. */
export function usageTable(summary) {
  const lines = ['| Item | Tokens | Cost |', '|---|---:|---:|'];
  for (const r of summary.rows) {
    lines.push(`| ${cell(`${r.item} · ${r.model} · ${r.calls} call${r.calls === 1 ? '' : 's'} · ${describe(r)}`)} | ${fmtInt(r.tokens)} | ${fmtCost(r.cost)} |`);
  }
  if (!summary.rows.length) lines.push('| No model calls in this run | 0 | $0.00 |');
  lines.push(`| **Total** | **${fmtInt(summary.total.tokens)}** | **${fmtCost(summary.total.cost)}${summary.total.unpriced.length ? '*' : ''}** |`);
  if (summary.total.unpriced.length) lines.push('', `\\* excludes models without a price in \`foundry/pricing.json\`: ${summary.total.unpriced.join(', ')}`);
  return lines.join('\n');
}

export function runMarkdown({ job, run, entries, summary, inv, stem }) {
  const r = job.result || {};
  const out = [
    `## ${stem} · ${run.kind} · ${localDateTime(run.startedAt)} → ${localTime(run.endedAt)} (${fmtDuration(new Date(run.endedAt) - new Date(run.startedAt))}) · ${run.state}`,
    '',
    `- **Note:** \`${job.noteFile}\`${job.title ? ` - ${cell(job.title)}` : ''}`,
    `- **Job / run:** \`${job.id}\` / \`${run.id}\``,
  ];
  if (job.options) out.push(`- **Options:** voice ${job.options.voice}, autoRender ${job.options.autoRender ? 'on' : 'off'}, quality ${job.options.quality}`);
  if (run.kind !== 'render' && (r.status || r.logline)) out.push(`- **Director result:** ${cell(r.status || '?')}${r.logline ? ` - ${cell(r.logline)}` : ''}`);
  if (job.review?.verdict) out.push(`- **Critic verdict:** ${job.review.verdict}`);
  if (job.voiceSeconds) out.push(`- **Narration:** ${job.voice || ''} · ${Number(job.voiceSeconds).toFixed(1)}s`);
  if (run.state === 'failed' && job.error) out.push(`- **Error:** ${cell(job.error)}`);
  out.push('', '### AI usage and cost', '', usageTable(summary), '', `### Steps (${entries.length})`, '');
  for (const e of entries) out.push(`- \`${localTime(e.at)}\` ${String(e.text).replace(/\r?\n/g, ' ')}`);
  out.push('', '### Items produced', '', '| Item | Files | Size |', '|---|---:|---:|');
  for (const p of inv.produced) out.push(`| \`${cell(p.path)}\` | ${p.files} | ${fmtBytes(p.bytes)} |`);
  if (!inv.produced.length) out.push('| (nothing new) | 0 | 0 B |');
  const total = inv.produced.reduce((s, p) => s + p.bytes, 0);
  out.push(`| **Total new** | **${inv.produced.reduce((s, p) => s + p.files, 0)}** | **${fmtBytes(total)}** |`);
  if (inv.reused.files) out.push('', `Reused unchanged from earlier runs: ${inv.reused.files} file(s), ${fmtBytes(inv.reused.bytes)}.`);
  out.push('', '---', '', '');
  return out.join('\n');
}
