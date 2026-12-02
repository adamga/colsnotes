const $ = (id) => document.getElementById(id);
const STATE_LABEL = {
  pending: 'Waiting',
  submitted: 'Starting',
  in_process: 'Agents working',
  awaiting_approval: 'Awaiting approval',
  rendering: 'Rendering',
  completed: 'Completed',
  failed: 'Error',
};
const ACTIVE = ['submitted', 'in_process', 'rendering'];
let pollTimer;
let queueOptions = { autoProcess: false, autoRender: true, quality: 'final' };
const selected = new Set();

async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  if (res.status === 204) return null;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body;
}
const post = (url, body) => api(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body || {}) });

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const when = (iso) => (iso ? new Date(iso).toLocaleString() : '');
const day = (iso) => (iso ? new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' }) : '');
const fileUrl = (id, kind) => `/api/jobs/${encodeURIComponent(id)}/files/${kind}`;
const usageBtn = (j) => (j.run ? `<button class="ghost usage-btn" data-usage="${j.id}" title="AI usage &amp; cost${j.usage ? ` (last run: ${fmtCost(j.usage.cost)})` : ''}">$</button>` : '');

function status(j, position) {
  const parts = [`<span class="badge ${j.state}">${STATE_LABEL[j.state] || j.state}</span>`];
  if (j.state === 'pending' && position) parts.push(`<span class="activity">#${position} in line · ${esc(j.next?.type?.replace('_', ' ') || '')}</span>`);
  if (j.state === 'rendering' && j.render) {
    parts.push(`<span class="bar"><i style="width:${Number(j.render.progress) || 0}%"></i></span><span class="pct">${j.render.status === 'queued' ? 'queued' : `${j.render.progress || 0}%`}</span>`);
  }
  if (ACTIVE.includes(j.state) && j.log?.length) parts.push(`<span class="activity">${esc(j.log[j.log.length - 1].text)}</span>`);
  if (j.state === 'awaiting_approval') parts.push('<span class="activity">Storyboard ready: check the preview, then render or revise</span>');
  if (j.review?.verdict) parts.push(`<span class="activity">Critic: ${esc(j.review.verdict)}</span>`);
  if (j.state === 'failed' && j.error) parts.push(`<span class="err">${esc(j.error)}</span>`);
  if (j.voiceSeconds) parts.push(`<span class="activity">Voice ${esc(j.voice)} · ${Math.round(j.voiceSeconds)}s</span>`);
  if (j.run) {
    const open = debugOpen.has(j.id);
    const cached = debugCache.get(j.id);
    parts.push(`<details class="debug" data-debug="${j.id}" ${open ? 'open' : ''}>
      <summary>Debug log${cached ? ` · ${cached.count} steps` : ''} · ${esc(j.run.kind)} run</summary>
      <div class="debug-bar"><span class="hint">Run ${esc(j.run.id)} · started ${when(j.run.startedAt)}${j.run.endedAt ? ` · ended ${when(j.run.endedAt)}` : ' · live'}</span>
        <button type="button" class="ghost small" data-copy="${j.id}">📋 Copy</button></div>
      <pre class="debug-log" data-log="${j.id}">${esc(cached ? cached.text : 'Loading…')}</pre>
    </details>`);
  }
  return parts.join('');
}

function jobActions(j) {
  const a = [];
  if (j.hasPreview) a.push(`<a class="btn ghost" href="${fileUrl(j.id, 'preview')}" target="_blank" rel="noopener">Preview</a>`);
  if (j.state === 'awaiting_approval') a.push(`<button data-render="${j.id}">Render video</button>`);
  if (['failed', 'awaiting_approval'].includes(j.state)) a.push(`<button class="ghost" data-revise="${j.id}" data-state="${j.state}">Revise…</button>`);
  if (j.state === 'pending') a.push(`<button class="danger" data-remove="${j.id}" title="Cancel and delete">✕</button>`);
  if (['failed', 'awaiting_approval'].includes(j.state)) a.push(`<button class="danger" data-remove="${j.id}" title="Delete">Delete</button>`);
  a.push(usageBtn(j));
  return a.join('');
}

function render(jobs) {
  const byTime = (k, desc) => (x, y) => (desc ? -1 : 1) * String(x[k] || '').localeCompare(String(y[k] || ''));
  const queue = jobs.filter((j) => j.state === 'queued').sort(byTime('uploadedAt'));
  const pending = jobs.filter((j) => j.state === 'pending').sort(byTime('pendingAt'));
  const inJobs = [...jobs.filter((j) => ACTIVE.includes(j.state)), ...pending,
    ...jobs.filter((j) => ['awaiting_approval', 'failed'].includes(j.state)).sort(byTime('updatedAt', true))];
  const library = jobs.filter((j) => j.state === 'completed').sort(byTime('completedAt', true));

  // 2 · Queue
  for (const id of [...selected]) if (!queue.some((j) => j.id === id)) selected.delete(id);
  $('queueBody').innerHTML = queue.map((j) => `
    <tr>
      <td class="sel"><input type="checkbox" data-select="${j.id}" ${selected.has(j.id) ? 'checked' : ''} /></td>
      <td><code>${esc(j.noteFile)}</code></td>
      <td>${esc(j.title)}${j.revision ? `<span class="badge revision" title="${esc(j.revision.feedback)}">↻ Revision</span><span class="activity">${esc(j.revision.feedback.slice(0, 140))}</span>` : ''}</td>
      <td>${when(j.uploadedAt)}</td>
      <td class="actions">
        <button data-process="${j.id}">Process</button>
        <button class="danger" data-remove="${j.id}" title="Delete from the inbox (moved to trash/)">✕</button>
      </td>
    </tr>`).join('');
  $('queueEmpty').hidden = queue.length > 0;
  $('selectAll').checked = queue.length > 0 && queue.every((j) => selected.has(j.id));
  $('processSelected').disabled = !selected.size;
  $('processSelected').textContent = selected.size ? `Process selected (${selected.size})` : 'Process selected';

  // 3 · Jobs (keep open debug panes scrolled where the user left them, or pinned to the bottom while live)
  const scroll = new Map([...document.querySelectorAll('pre[data-log]')].map((p) => [p.dataset.log, { top: p.scrollTop, bottom: p.scrollHeight - p.scrollTop - p.clientHeight < 8 }]));
  $('jobsBody').innerHTML = inJobs.map((j) => `
    <tr>
      <td><code>${esc(j.noteFile)}</code></td>
      <td>${esc(j.title)}${j.result?.logline ? `<span class="activity">${esc(j.result.logline)}</span>` : ''}</td>
      <td class="state">${status(j, j.state === 'pending' ? pending.indexOf(j) + 1 : 0)}</td>
      <td>${when(j.updatedAt || j.submittedAt)}</td>
      <td class="actions">${jobActions(j)}</td>
    </tr>`).join('');
  $('jobsEmpty').hidden = inJobs.length > 0;
  for (const p of document.querySelectorAll('pre[data-log]')) restoreScroll(p, scroll.get(p.dataset.log));

  // 4 · Library
  $('libraryBody').innerHTML = library.map((j) => `
    <tr>
      <td><b>${esc(j.title || j.stem)}</b><span class="activity">${esc(j.noteFile)}${j.result?.logline ? ` · ${esc(j.result.logline)}` : ''}</span></td>
      <td>${day(j.completedAt)}</td>
      <td class="actions">
        <button data-download="${j.id}">⬇ Download</button>
        <button class="ghost" data-revise="${j.id}" data-state="completed">Revise…</button>
        <button class="danger" data-remove="${j.id}" data-library="1">Delete</button>
        ${usageBtn(j)}
      </td>
    </tr>`).join('');
  $('libraryEmpty').hidden = library.length > 0;
}

function applyOptions(o) {
  queueOptions = o;
  $('optAutoProcess').checked = !!o.autoProcess;
  $('optAutoRender').checked = o.autoRender !== false;
  $('optQuality').value = o.quality === 'draft' ? 'draft' : 'final';
}
async function saveOptions() {
  applyOptions(await api('/api/queue-options', { method: 'PUT', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ autoProcess: $('optAutoProcess').checked, autoRender: $('optAutoRender').checked, quality: $('optQuality').value }) }));
  await refresh();
}
for (const id of ['optAutoProcess', 'optAutoRender', 'optQuality']) $(id).addEventListener('change', () => saveOptions().catch((e) => alert(e.message)));

document.addEventListener('change', (ev) => {
  const t = ev.target;
  if (t.dataset?.select) {
    if (t.checked) selected.add(t.dataset.select); else selected.delete(t.dataset.select);
  } else if (t.id === 'selectAll') {
    for (const c of document.querySelectorAll('input[data-select]')) {
      c.checked = t.checked;
      if (t.checked) selected.add(c.dataset.select); else selected.delete(c.dataset.select);
    }
  } else return;
  $('selectAll').checked = [...document.querySelectorAll('input[data-select]')].every((c) => c.checked) && selected.size > 0;
  $('processSelected').disabled = !selected.size;
  $('processSelected').textContent = selected.size ? `Process selected (${selected.size})` : 'Process selected';
});

$('processSelected').addEventListener('click', async () => {
  // Keep the on-screen (oldest first) order; the server runs them one at a time in this order.
  const ids = [...document.querySelectorAll('input[data-select]')].filter((c) => c.checked).map((c) => c.dataset.select);
  try {
    const r = await post('/api/process', { ids });
    const bad = r.results.filter((x) => !x.ok);
    if (bad.length) alert(bad.map((x) => x.error).join('\n'));
    selected.clear();
  } catch (e) {
    alert(e.message);
  }
  await refresh();
});

function restoreScroll(pre, s) {
  if (!s || s.bottom) pre.scrollTop = pre.scrollHeight;
  else pre.scrollTop = s.top;
}

// ------------------------------------------------------------------ debug log panes
const debugOpen = new Set();
const debugCache = new Map();

async function loadDebug(id) {
  const r = await api(`/api/jobs/${encodeURIComponent(id)}/log`);
  const header = r.run ? `# ${r.run.kind} run ${r.run.id} · started ${when(r.run.startedAt)}${r.run.endedAt ? ` · ended ${when(r.run.endedAt)}` : ''}\n` : '';
  const text = header + (r.text || '(no entries yet)');
  debugCache.set(id, { text, count: r.entries.length });
  const pre = document.querySelector(`pre[data-log="${CSS.escape(id)}"]`);
  if (pre && pre.textContent !== text) {
    const s = { top: pre.scrollTop, bottom: pre.scrollHeight - pre.scrollTop - pre.clientHeight < 8 };
    pre.textContent = text;
    restoreScroll(pre, s);
    const sum = pre.closest('details')?.querySelector('summary');
    if (sum) sum.textContent = sum.textContent.replace(/^Debug log( · \d+ steps)?/, `Debug log · ${r.entries.length} steps`);
  }
  return text;
}

document.addEventListener('toggle', (ev) => {
  const d = ev.target;
  if (!(d instanceof HTMLDetailsElement) || !d.dataset.debug) return;
  if (d.open) {
    debugOpen.add(d.dataset.debug);
    loadDebug(d.dataset.debug).catch(() => {});
  } else debugOpen.delete(d.dataset.debug);
}, true);

async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
  }
}

async function flash(btn, label) {
  const old = btn.textContent;
  btn.textContent = label;
  setTimeout(() => { btn.textContent = old; }, 1200);
}

// ------------------------------------------------------------------ AI usage popup
const fmtInt = (n) => Number(n || 0).toLocaleString('en-US');
const fmtCost = (c) => (c === null || c === undefined ? 'n/a' : `$${c > 0 && c < 0.01 ? c.toFixed(4) : c.toFixed(2)}`);
function tokenDetail(r) {
  const inX = [r.cachedInput && `cached ${fmtInt(r.cachedInput)}`, r.audioInput && `audio ${fmtInt(r.audioInput)}`].filter(Boolean);
  const outX = [r.audioOutput && `audio ${fmtInt(r.audioOutput)}`, r.reasoning && `reasoning ${fmtInt(r.reasoning)}`].filter(Boolean);
  return { input: `${fmtInt(r.input)}${inX.length ? ` <span class="hint">(${inX.join(', ')})</span>` : ''}`, output: `${fmtInt(r.output)}${outX.length ? ` <span class="hint">(${outX.join(', ')})</span>` : ''}` };
}
let usageMarkdown = '';

async function openUsage(id) {
  const u = await api(`/api/jobs/${encodeURIComponent(id)}/usage`);
  const c = u.current;
  $('usageSub').textContent = c
    ? `${u.noteFile} · ${c.kind} run ${c.id} · started ${when(c.startedAt)}${c.endedAt ? ` · ended ${when(c.endedAt)}` : ' · still running'}`
    : u.noteFile;
  const rows = c?.rows || [];
  $('usageBody').innerHTML = rows.map((r) => {
    const t = tokenDetail(r);
    return `<tr><td>${esc(r.item)}</td><td><code>${esc(r.model)}</code></td><td class="num">${r.calls}</td><td class="num">${t.input}</td><td class="num">${t.output}</td><td class="num">${fmtInt(r.tokens)}</td><td class="num">${fmtCost(r.cost)}</td></tr>`;
  }).join('') || '<tr><td colspan="7" class="hint">No model calls in this run yet.</td></tr>';
  const tot = c?.total || { calls: 0, input: 0, output: 0, tokens: 0, cost: 0, unpriced: [] };
  $('usageFoot').innerHTML = `<tr><th>Total</th><th></th><th class="num">${tot.calls}</th><th class="num">${fmtInt(tot.input)}</th><th class="num">${fmtInt(tot.output)}</th><th class="num">${fmtInt(tot.tokens)}</th><th class="num">${fmtCost(tot.cost)}${tot.unpriced.length ? '*' : ''}</th></tr>`;
  $('usageRuns').innerHTML = u.runs.map((r) => `<tr><td>${esc(r.kind)} <span class="hint">${esc(r.id)}</span></td><td>${when(r.startedAt)}</td><td>${esc(r.state || '')}</td><td class="num">${r.total.calls}</td><td class="num">${fmtInt(r.total.tokens)}</td><td class="num">${fmtCost(r.total.cost)}</td></tr>`).join('');
  $('usageRunsWrap').hidden = !u.runs.length;
  $('usageJobTotal').textContent = `All runs of this note: ${fmtInt(u.jobTotal.tokens)} tokens in ${u.jobTotal.calls} call(s) · est. ${fmtCost(u.jobTotal.cost)}`;
  $('usageNote').textContent = `${tot.unpriced.length ? `* No price for ${tot.unpriced.join(', ')} - add it to foundry/pricing.json. ` : ''}Estimates in ${u.currency}. ${u.pricingNote}`;
  usageMarkdown = [
    `AI usage · ${$('usageSub').textContent}`, '',
    '| Item | Tokens | Cost |', '|---|---:|---:|',
    ...rows.map((r) => `| ${r.item} · ${r.model} · ${r.calls} calls | ${fmtInt(r.tokens)} | ${fmtCost(r.cost)} |`),
    `| **Total** | **${fmtInt(tot.tokens)}** | **${fmtCost(tot.cost)}** |`,
  ].join('\n');
  $('usageDlg').showModal();
}
$('usageClose').addEventListener('click', () => $('usageDlg').close());
$('usageCopy').addEventListener('click', async (e) => { await copyText(usageMarkdown); flash(e.target, '✓ Copied'); });

async function refresh() {
  try {
    const { jobs, options, storageRoot, refreshSeconds } = await api('/api/jobs');
    if (options && document.activeElement?.closest?.('.opts') == null) applyOptions(options);
    if (storageRoot) $('inboxPath').textContent = `${storageRoot.replace(/[\\/]+$/, '')}${storageRoot.includes('\\') ? '\\' : '/'}inbox`;
    render(jobs);
    for (const id of debugOpen) loadDebug(id).catch(() => {});
    const busy = jobs.some((j) => [...ACTIVE, 'pending'].includes(j.state)) || (queueOptions.autoProcess && jobs.some((j) => j.state === 'queued'));
    const every = busy ? refreshSeconds : refreshSeconds * 3;
    $('pollInfo').textContent = `(one at a time · refreshing every ${every}s · last ${new Date().toLocaleTimeString()})`;
    clearTimeout(pollTimer);
    pollTimer = setTimeout(refresh, every * 1000);
  } catch (e) {
    $('pollInfo').textContent = `(refresh failed: ${e.message})`;
    clearTimeout(pollTimer);
    pollTimer = setTimeout(refresh, 15000);
  }
}

// Download the video and both subtitle files together.
function downloadAll(id) {
  for (const kind of ['video', 'subtitle', 'vtt']) {
    const a = document.createElement('a');
    a.href = fileUrl(id, kind);
    a.download = '';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
}

document.addEventListener('click', async (ev) => {
  const btn = ev.target.closest('button');
  if (!btn || btn.closest('dialog')) return;
  const { process: processId, remove, download, render: renderId, revise, copy, usage } = btn.dataset;
  try {
    if (copy) {
      await copyText(await loadDebug(copy));
      flash(btn, '✓ Copied');
      return;
    } else if (usage) {
      await openUsage(usage);
      return;
    } else if (processId) {
      btn.disabled = true;
      btn.textContent = 'Queued…';
      await post(`/api/jobs/${processId}/process`, {});
    } else if (renderId) {
      btn.disabled = true;
      await post(`/api/jobs/${renderId}/render`, { quality: $('optQuality').value });
    } else if (revise) {
      const failed = btn.dataset.state === 'failed';
      const feedback = prompt(failed
        ? 'What should change? This goes back to the queue and is processed again.\n(Leave empty to just retry.)'
        : 'What should change? (e.g. "Make scene 3 funnier, move the price tag left")\nThe note goes back to the queue and is processed again.');
      if (feedback === null || (!failed && !feedback.trim())) return;
      await post(`/api/jobs/${revise}/revise`, { feedback });
    } else if (remove) {
      const msg = btn.dataset.library
        ? 'Delete this video from the library? Its files (video, subtitles, note) move to the trash folder.'
        : 'Delete this note? It moves from the inbox to the trash folder.';
      if (!confirm(msg)) return;
      await api(`/api/jobs/${remove}`, { method: 'DELETE' });
    } else if (download) {
      downloadAll(download);
      return;
    } else {
      return;
    }
    await refresh();
  } catch (e) {
    alert(e.message);
    await refresh();
  }
});

// Upload
const drop = $('drop');
['dragenter', 'dragover'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((t) => drop.addEventListener(t, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (e) => { $('fileInput').files = e.dataTransfer.files; });

$('uploadForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const files = $('fileInput').files;
  const msg = $('uploadMsg');
  msg.className = 'msg';
  if (!files.length) { msg.textContent = 'Choose at least one note.'; return; }
  const fd = new FormData();
  for (const f of files) fd.append('notes', f);
  try {
    const { added, rejected } = await api('/api/upload', { method: 'POST', body: fd });
    msg.textContent = `Queued ${added.length} note(s).${rejected.length ? ` Skipped: ${rejected.join(', ')}` : ''}`;
    $('fileInput').value = '';
    await refresh();
  } catch (err) {
    msg.className = 'msg error';
    msg.textContent = err.message;
  }
});

// Settings widget
const dlg = $('settingsDlg');
const form = $('settingsForm');
const setMsg = (text, error) => { $('settingsMsg').textContent = text; $('settingsMsg').className = error ? 'msg error' : 'msg'; };
const AUTH_LABEL = { azcli: 'signed-in user (az login)', serviceprincipal: 'service principal' };
function showAuthFields() {
  const mode = $('authMode').value;
  for (const el of form.querySelectorAll('[data-auth]')) el.hidden = el.dataset.auth !== mode;
}
$('authMode').addEventListener('change', showAuthFields);
async function openSettings() {
  const s = await api('/api/settings');
  for (const el of form.elements) if (el.name && el.name in s) el.value = s[el.name];
  showAuthFields();
  $('audioEndpoint').placeholder = s.derivedAudioEndpoint || 'derived from the project endpoint';
  $('testResults').innerHTML = '';
  setMsg(s.persisted ? `Auth: ${AUTH_LABEL[s.auth] || s.auth}` : 'Not saved yet (.env.local missing).');
  dlg.showModal();
}
async function saveSettings() {
  await api('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(Object.fromEntries(new FormData(form))) });
}
$('settingsBtn').addEventListener('click', () => openSettings().catch((e) => alert(e.message)));
$('settingsCancel').addEventListener('click', () => dlg.close());
$('settingsTest').addEventListener('click', async () => {
  const btn = $('settingsTest');
  btn.disabled = true;
  setMsg('Saving and testing…');
  try {
    await saveSettings();
    const r = await post('/api/settings/test');
    $('testResults').innerHTML = r.checks.map((c) => `<li class="${c.ok ? 'ok' : 'bad'}">${c.ok ? '✓' : '✕'} ${esc(c.name)} <span class="hint">${esc(c.detail)}</span></li>`).join('');
    setMsg(r.ok ? 'All checks passed' : 'Some checks failed', !r.ok);
  } catch (err) {
    setMsg(err.message, true);
  } finally {
    btn.disabled = false;
  }
});
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  try {
    await saveSettings();
    setMsg('Saved to .env.local');
    setTimeout(() => dlg.close(), 600);
  } catch (err) {
    setMsg(err.message, true);
  }
});
$('settingsAgents').addEventListener('click', async () => {
  try {
    await saveSettings();
    dlg.close();
    await openAgents();
  } catch (err) {
    setMsg(err.message, true);
  }
});

// Agents setup widget: create/update the three prompt agents from foundry/agents/.
const agentsDlg = $('agentsDlg');
const AGENT_STATUS = { missing: 'Missing', outdated: 'Differs', up_to_date: 'Up to date', error: 'Error' };
const OTHER = '__other__';
const agentsMsg = (text, error) => { $('agentsMsg').textContent = text; $('agentsMsg').className = error ? 'msg error' : 'msg'; };
const chosenModel = () => ($('agentsModel').hidden || $('agentsModel').value === OTHER ? $('agentsModelText').value.trim() : $('agentsModel').value);

function renderModels(plan) {
  const sel = $('agentsModel');
  const chat = plan.deployments.filter((d) => d.chat);
  const current = chosenModel() || plan.defaultModel;
  if (plan.deploymentsError || !chat.length) {
    sel.hidden = true;
    $('agentsModelText').hidden = false;
    if (!$('agentsModelText').value) $('agentsModelText').value = current || '';
  } else {
    sel.hidden = false;
    sel.innerHTML = chat.map((d) => `<option value="${esc(d.name)}">${esc(d.name)}${d.model && d.model !== d.name ? ` (${esc(d.model)}${d.version ? ` ${esc(d.version)}` : ''})` : ''}</option>`).join('') +
      `<option value="${OTHER}">Other…</option>`;
    const known = chat.some((d) => d.name === current);
    sel.value = known ? current : (current ? OTHER : chat[0].name);
    $('agentsModelText').hidden = sel.value !== OTHER;
    if (!known && current) $('agentsModelText').value = current;
  }
  const notes = [];
  if (plan.deploymentsError) notes.push(`Couldn't list deployments (${plan.deploymentsError}); type the deployment name.`);
  else if (!chat.length) notes.push('No chat model deployments found in this project. Deploy one first (foundrycreate.md §4).');
  if (plan.audio.found === false) notes.push(`⚠ Audio deployment "${plan.audio.name}" was not found in this project (needed for narration).`);
  $('agentsDeployMsg').textContent = notes.join(' ');
}

function renderAgents(plan) {
  $('agentsBody').innerHTML = plan.agents.map((a) => `
    <tr>
      <td><input type="checkbox" data-role="${esc(a.role)}" ${a.status === 'up_to_date' ? '' : 'checked'} /></td>
      <td><code>${esc(a.name)}</code><br><span class="hint">${esc(a.role)} · ${a.tools.length} tools</span></td>
      <td><span class="badge ${a.status}">${AGENT_STATUS[a.status] || a.status}</span></td>
      <td class="hint">${esc(a.error || (a.status === 'missing' ? 'will be created' : [
        a.currentVersion ? `v${a.currentVersion}` : '', a.currentModel ? `model ${a.currentModel}` : '', ...(a.differences || []),
      ].filter(Boolean).join(' · ')))}</td>
    </tr>`).join('');
}

async function loadAgentsPlan(model) {
  agentsMsg('Checking the Foundry project…');
  const plan = await api(`/api/agents-setup${model ? `?model=${encodeURIComponent(model)}` : ''}`);
  renderModels(plan);
  renderAgents(plan);
  const todo = plan.agents.filter((a) => a.status !== 'up_to_date').length;
  agentsMsg(todo ? `${todo} agent(s) to create or update` : 'All agents are up to date');
  return plan;
}

async function openAgents() {
  const s = await api('/api/settings');
  $('agentsAuth').textContent = AUTH_LABEL[s.auth] || s.auth;
  $('agentsResults').innerHTML = '';
  $('agentsBody').innerHTML = '';
  $('agentsModelText').value = '';
  agentsDlg.showModal();
  try {
    await loadAgentsPlan();
  } catch (err) {
    agentsMsg(err.message, true);
  }
}

$('agentsBtn').addEventListener('click', () => openAgents().catch((e) => alert(e.message)));
$('agentsClose').addEventListener('click', () => agentsDlg.close());
$('agentsRefresh').addEventListener('click', () => loadAgentsPlan(chosenModel()).catch((e) => agentsMsg(e.message, true)));
$('agentsModel').addEventListener('change', () => {
  $('agentsModelText').hidden = $('agentsModel').value !== OTHER;
  if ($('agentsModel').value !== OTHER) loadAgentsPlan(chosenModel()).catch((e) => agentsMsg(e.message, true));
});
$('agentsModelText').addEventListener('change', () => loadAgentsPlan(chosenModel()).catch((e) => agentsMsg(e.message, true)));
$('agentsForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const model = chosenModel();
  const roles = [...$('agentsBody').querySelectorAll('input[data-role]:checked')].map((c) => c.dataset.role);
  if (!model) return agentsMsg('Choose a chat model deployment', true);
  if (!roles.length) return agentsMsg('Tick at least one agent', true);
  const btn = $('agentsApply');
  btn.disabled = true;
  agentsMsg('Creating / updating agents…');
  try {
    const r = await post('/api/agents-setup', { model, roles, force: $('agentsForce').checked });
    $('agentsResults').innerHTML = r.results.map((x) => `<li class="${x.action === 'failed' ? 'bad' : 'ok'}">${x.action === 'failed' ? '✕' : '✓'} <code>${esc(x.name)}</code> ${esc(x.action)}${x.version ? ` (v${esc(x.version)})` : ''} <span class="hint">${esc(x.error || '')}</span></li>`).join('');
    await loadAgentsPlan(model);
    agentsMsg(r.ok ? 'Done. Use Settings → Test connection to verify.' : 'Some agents failed (see above)', !r.ok);
  } catch (err) {
    agentsMsg(err.message, true);
  } finally {
    btn.disabled = false;
  }
});

refresh();
