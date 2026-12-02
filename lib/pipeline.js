import { spawn } from 'node:child_process';
import path from 'node:path';

export function pythonCommand() {
  return process.env.COLSNOTES_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
}

/**
 * Run `python pipeline/notevid.py <args>` from the app directory.
 * Resolves {code, stdout, stderr}; streams stdout lines to onLine (used for render progress).
 */
export function runPipeline(appDir, args, { env = process.env, timeoutMs = 9 * 60_000, onLine } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(pythonCommand(), [path.join(appDir, 'pipeline', 'notevid.py'), ...args], {
      cwd: appDir,
      env: { ...env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' },
      windowsHide: true,
    });
    let stdout = '';
    let stderr = '';
    let pending = '';
    const timer = setTimeout(() => {
      child.kill();
      stderr += `\nTimed out after ${Math.round(timeoutMs / 1000)}s`;
    }, timeoutMs);
    child.stdout.on('data', (d) => {
      const s = d.toString();
      stdout += s;
      if (!onLine) return;
      pending += s;
      const lines = pending.split(/\r?\n|\r/);
      pending = lines.pop();
      for (const l of lines) if (l.trim()) onLine(l.trim());
    });
    child.stderr.on('data', (d) => { stderr += d.toString(); });
    child.on('error', (e) => { clearTimeout(timer); reject(new Error(`Cannot start ${pythonCommand()}: ${e.message}`)); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (onLine && pending.trim()) onLine(pending.trim());
      resolve({ code: code ?? 1, stdout, stderr });
    });
  });
}

/** Tail of a failed run's output, for error messages returned to agents and shown in the UI. */
export function failure(what, r) {
  const tail = `${r.stdout}\n${r.stderr}`.trim().split(/\r?\n/).slice(-12).join('\n');
  return new Error(`${what} failed (exit ${r.code}): ${tail.slice(-1500)}`);
}

/** Serialises CPU-heavy Remotion work (preview stills) so concurrent jobs don't starve each other. */
export class Mutex {
  constructor() { this.tail = Promise.resolve(); }
  run(fn) {
    const next = this.tail.then(fn, fn);
    this.tail = next.catch(() => {});
    return next;
  }
}
