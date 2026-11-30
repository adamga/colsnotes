const $ = (id) => document.getElementById(id);
const STATE_LABEL = { submitted: 'Submitted', in_process: 'In process', completed: 'Completed', failed: 'Failed' };
let pollTimer;

async function api(url, opts = {}) {
  const res = await fetch(url, opts);
  if (res.status === 204) return null;
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || res.statusText);
  return body;
}

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
const when = (iso) => (iso ? new Date(iso).toLocaleString() : '');

function render(jobs) {
  const queued = jobs.filter((j) => j.state === 'queued');
  const library = jobs.filter((j) => j.state !== 'queued')
    .sort((a, b) => (b.submittedAt || '').localeCompare(a.submittedAt || ''));

  $('jobsBody').innerHTML = queued.map((j) => `
    <tr>
      <td><code>${esc(j.noteFile)}</code></td>
      <td>${esc(j.title)}</td>
      <td>${when(j.uploadedAt)}</td>
      <td class="actions">
        <button data-submit="${j.id}">Submit to agent</button>
        <button class="danger" data-remove="${j.id}" title="Remove from queue">✕</button>
      </td>
    </tr>`).join('');
  $('jobsEmpty').hidden = queued.length > 0;

  $('libraryBody').innerHTML = library.map((j) => `
    <tr>
      <td><code>${esc(j.noteFile)}</code></td>
      <td>${esc(j.title)}</td>
      <td>
        <span class="badge ${j.state}">${STATE_LABEL[j.state] || j.state}</span>
        ${j.state === 'failed' && j.error ? `<span class="err">${esc(j.error)}</span>` : ''}
        ${j.lastError && j.state !== 'failed' ? `<span class="warn" title="Will retry">⚠ ${esc(j.lastError)}</span>` : ''}
      </td>
      <td>${when(j.completedAt || j.checkedAt || j.submittedAt)}</td>
      <td class="actions">
        ${j.downloadable ? `<button data-download="${j.id}" data-name="${esc(j.noteFile)}">⬇ Download files</button>` : ''}
        ${j.state === 'failed' ? `<button data-submit="${j.id}">Retry</button><button class="danger" data-remove="${j.id}">✕</button>` : ''}
      </td>
    </tr>`).join('');
  $('libraryEmpty').hidden = library.length > 0;
}

async function refresh() {
  try {
    const { jobs, pollSeconds } = await api('/api/jobs');
    render(jobs);
    $('pollInfo').textContent = `(submitted & in-process jobs checked every ${pollSeconds}s · last refresh ${new Date().toLocaleTimeString()})`;
    clearTimeout(pollTimer);
    pollTimer = setTimeout(refresh, pollSeconds * 1000);
  } catch (e) {
    $('pollInfo').textContent = `(refresh failed: ${e.message})`;
    pollTimer = setTimeout(refresh, 15000);
  }
}

// Download the video and subtitle together: two simultaneous downloads.
function downloadBoth(id) {
  for (const kind of ['video', 'subtitle']) {
    const a = document.createElement('a');
    a.href = `/api/jobs/${encodeURIComponent(id)}/files/${kind}`;
    a.download = '';
    document.body.appendChild(a);
    a.click();
    a.remove();
  }
}

document.addEventListener('click', async (ev) => {
  const btn = ev.target.closest('button');
  if (!btn) return;
  const { submit, remove, download } = btn.dataset;
  try {
    if (submit) {
      btn.disabled = true;
      btn.textContent = 'Submitting…';
      await api(`/api/jobs/${submit}/submit`, { method: 'POST' });
      await refresh();
    } else if (remove) {
      await api(`/api/jobs/${remove}`, { method: 'DELETE' });
      await refresh();
    } else if (download) {
      downloadBoth(download);
    }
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
async function openSettings() {
  const s = await api('/api/settings');
  for (const el of form.elements) if (el.name && el.name in s) el.value = s[el.name];
  $('settingsMsg').textContent = s.persisted ? '' : 'Not saved yet (.env.local missing).';
  $('settingsMsg').className = 'msg';
  dlg.showModal();
}
$('settingsBtn').addEventListener('click', () => openSettings().catch((e) => alert(e.message)));
$('settingsCancel').addEventListener('click', () => dlg.close());
form.addEventListener('submit', async (e) => {
  e.preventDefault();
  const data = Object.fromEntries(new FormData(form));
  try {
    await api('/api/settings', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data) });
    $('settingsMsg').textContent = 'Saved to .env.local';
    setTimeout(() => dlg.close(), 600);
  } catch (err) {
    $('settingsMsg').className = 'msg error';
    $('settingsMsg').textContent = err.message;
  }
});

refresh();
