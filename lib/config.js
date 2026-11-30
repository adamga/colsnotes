import fs from 'node:fs';
import path from 'node:path';

// Settings editable from the UI, persisted to .env.local in the repo root.
export const SETTING_KEYS = ['ModelEndpoint', 'AgentName', 'SPClientId', 'SPTenantId', 'SPClientSecret'];
const SECRET_KEYS = new Set(['SPClientSecret']);
const MASK = '********';

export function parseEnv(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#') || !line.includes('=')) continue;
    const i = line.indexOf('=');
    let value = line.slice(i + 1).trim();
    if (/^".*"$/.test(value)) value = value.slice(1, -1).replace(/\\"/g, '"');
    else if (/^'.*'$/.test(value)) value = value.slice(1, -1);
    out[line.slice(0, i).trim()] = value;
  }
  return out;
}

function quote(value) {
  return /[\s#"'=]/.test(value) ? `"${value.replace(/"/g, '\\"')}"` : value;
}

export class Config {
  constructor(root) {
    this.root = root;
    this.file = path.join(root, '.env.local');
    this.values = this.load();
  }

  load() {
    if (fs.existsSync(this.file)) return parseEnv(fs.readFileSync(this.file, 'utf8'));
    // First run: seed from the pipeline's existing .env so shared credentials carry over.
    const legacy = path.join(this.root, '.env');
    if (!fs.existsSync(legacy)) return {};
    const env = parseEnv(fs.readFileSync(legacy, 'utf8'));
    return Object.fromEntries(SETTING_KEYS.filter((k) => env[k]).map((k) => [k, env[k]]));
  }

  get() {
    return { ...this.values };
  }

  // Safe view for the browser: secrets are never sent back, only whether they are set.
  publicView() {
    const view = {};
    for (const k of SETTING_KEYS) {
      const v = this.values[k] || '';
      view[k] = SECRET_KEYS.has(k) ? (v ? MASK : '') : v;
    }
    view.persisted = fs.existsSync(this.file);
    return view;
  }

  save(input) {
    const next = { ...this.values };
    for (const k of SETTING_KEYS) {
      if (!(k in input)) continue;
      const v = String(input[k] ?? '').trim();
      if (SECRET_KEYS.has(k) && v === MASK) continue; // unchanged secret
      next[k] = v;
    }
    const lines = [
      "# Col's Notes studio settings (written by the settings widget - do not commit)",
      ...SETTING_KEYS.map((k) => `${k}=${quote(next[k] || '')}`),
      '',
    ];
    fs.writeFileSync(this.file, lines.join('\n'), { encoding: 'utf8', mode: 0o600 });
    this.values = next;
    return this.publicView();
  }

  missing() {
    const fullAgentUrl = /\/responses\/?$/.test(this.values.ModelEndpoint || '');
    return SETTING_KEYS.filter((k) => !this.values[k] && !(k === 'AgentName' && fullAgentUrl));
  }
}
