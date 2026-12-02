import fs from 'node:fs';
import path from 'node:path';

// Settings editable from the UI, persisted to .env.local in the data root (see foundry/foundrycreate.md §7).
export const SETTING_KEYS = [
  'ProjectEndpoint',
  'DirectorAgent',
  'StorytellerAgent',
  'CriticAgent',
  'AudioDeployment',
  'AudioEndpoint',
  'Voice',
  'AuthMode',
  'SPTenantId',
  'SPClientId',
  'SPClientSecret',
];
const REQUIRED = ['ProjectEndpoint', 'DirectorAgent', 'StorytellerAgent', 'CriticAgent', 'AudioDeployment'];
const SP_KEYS = ['SPTenantId', 'SPClientId', 'SPClientSecret'];
// azcli: the signed-in user from `az login` (OIDC). serviceprincipal: client credentials for an app registration.
export const AUTH_MODES = ['azcli', 'serviceprincipal'];
const SECRET_KEYS = new Set(['SPClientSecret']);
const DEFAULTS = {
  DirectorAgent: 'colsnotes-video-director',
  StorytellerAgent: 'colsnotes-storyteller',
  CriticAgent: 'colsnotes-video-critic',
  AudioDeployment: 'gpt-audio-1.5',
  Voice: 'ballad',
};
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

/** Map settings written by older Studio versions / the pipeline's .env onto the current keys. */
export function migrate(env) {
  const out = {};
  for (const k of SETTING_KEYS) if (env[k]) out[k] = env[k];
  const legacy = String(env.ModelEndpoint || '').trim();
  if (legacy && !out.ProjectEndpoint) {
    const proj = legacy.match(/^(https?:\/\/[^/]+\/api\/projects\/[^/?#]+)/);
    if (proj) out.ProjectEndpoint = proj[1];
    const agent = legacy.match(/\/agents\/([^/]+)\//);
    if (agent && !out.DirectorAgent) out.DirectorAgent = decodeURIComponent(agent[1]);
  }
  if (legacy && !out.AudioEndpoint && /\/chat\/completions\/?$/.test(legacy)) out.AudioEndpoint = legacy;
  if (env.AgentName && !out.DirectorAgent) out.DirectorAgent = env.AgentName;
  // Settings without an explicit mode: a complete service principal keeps working, anything else uses az login.
  if (!AUTH_MODES.includes(out.AuthMode)) out.AuthMode = SP_KEYS.every((k) => out[k]) ? 'serviceprincipal' : 'azcli';
  return out;
}

/** gpt-audio Chat Completions URL: the explicit setting, else derived from the project endpoint. */
export function audioEndpoint(s) {
  if (s.AudioEndpoint) return s.AudioEndpoint;
  if (!s.ProjectEndpoint) return '';
  return `${new URL(s.ProjectEndpoint).origin}/openai/v1/chat/completions`;
}

/**
 * Server settings from the repo-root .env (overridable by environment variables):
 *   Port=3105            HTTP port (PORT)
 *   StorageRoot=<path>   folder holding inbox/, outbox/, data/ (jobs + pipeline work files), trash/ and logs.md
 *                        (STORAGE_ROOT; relative paths are resolved from the app folder; default: the app folder)
 */
export function serverSettings(root, env = process.env) {
  const file = path.join(root, '.env');
  const dotenv = fs.existsSync(file) ? parseEnv(fs.readFileSync(file, 'utf8')) : {};
  const port = Number(env.PORT || dotenv.Port || dotenv.PORT || 3105);
  if (!Number.isInteger(port) || port < 1 || port > 65535) throw new Error(`Invalid Port "${env.PORT || dotenv.Port}" in .env`);
  const storage = String(env.STORAGE_ROOT || dotenv.StorageRoot || dotenv.STORAGE_ROOT || '').trim();
  return { port, host: env.HOST || dotenv.Host || '127.0.0.1', storageRoot: path.resolve(root, storage || '.') };
}

export class Config {
  constructor(root) {
    this.root = root;
    this.file = path.join(root, '.env.local');
    this.values = this.load();
  }

  load() {
    let env = {};
    if (fs.existsSync(this.file)) {
      env = parseEnv(fs.readFileSync(this.file, 'utf8'));
    } else {
      // First run: seed from the pipeline's existing .env so shared credentials carry over.
      const legacy = path.join(this.root, '.env');
      if (fs.existsSync(legacy)) env = parseEnv(fs.readFileSync(legacy, 'utf8'));
    }
    return { ...DEFAULTS, ...migrate(env) };
  }

  /** Effective settings (with defaults) for server-side use. */
  get() {
    return { ...this.values, AudioEndpoint: audioEndpoint(this.values) };
  }

  authMode() {
    return this.values.AuthMode === 'serviceprincipal' ? 'serviceprincipal' : 'azcli';
  }

  // Safe view for the browser: secrets are never sent back, only whether they are set.
  publicView() {
    const view = {};
    for (const k of SETTING_KEYS) {
      const v = this.values[k] || '';
      view[k] = SECRET_KEYS.has(k) ? (v ? MASK : '') : v;
    }
    view.persisted = fs.existsSync(this.file);
    view.derivedAudioEndpoint = audioEndpoint({ ...this.values, AudioEndpoint: '' });
    view.auth = this.authMode();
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
    if (!AUTH_MODES.includes(next.AuthMode)) {
      throw Object.assign(new Error(`AuthMode must be one of: ${AUTH_MODES.join(', ')}`), { status: 400 });
    }
    for (const k of ['ProjectEndpoint', 'AudioEndpoint']) {
      if (next[k] && !/^https:\/\//i.test(next[k])) {
        throw Object.assign(new Error(`${k} must be an https:// URL`), { status: 400 });
      }
    }
    if (next.ProjectEndpoint) {
      const m = next.ProjectEndpoint.match(/^(https:\/\/[^/]+\/api\/projects\/[^/?#]+)/i);
      if (!m) throw Object.assign(new Error('ProjectEndpoint must look like https://<account>.services.ai.azure.com/api/projects/<project>'), { status: 400 });
      next.ProjectEndpoint = m[1];
    }
    const lines = [
      "# Col's Notes Studio settings (written by the settings widget - do not commit)",
      ...SETTING_KEYS.map((k) => `${k}=${quote(next[k] || '')}`),
      '',
    ];
    fs.writeFileSync(this.file, lines.join('\n'), { encoding: 'utf8', mode: 0o600 });
    this.values = next;
    return this.publicView();
  }

  missing() {
    const miss = REQUIRED.filter((k) => !this.values[k]);
    // az login mode needs no stored credentials (tenant is optional); service principal mode needs all three.
    if (this.authMode() === 'serviceprincipal') miss.push(...SP_KEYS.filter((k) => !this.values[k]));
    return miss;
  }
}
