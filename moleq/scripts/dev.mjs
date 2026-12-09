// One-command local launch: compute service (127.0.0.1:8765) + Vite dev server (127.0.0.1:5173).
import { spawn } from 'node:child_process';
import { ROOT } from './_venv.mjs';

const procs = [
  spawn(process.execPath, ['scripts/run-api.mjs'], { cwd: ROOT, stdio: 'inherit' }),
  spawn('pnpm', ['--filter', '@moleq/web', 'dev'], { cwd: ROOT, stdio: 'inherit', shell: process.platform === 'win32' }),
];
console.log('\n  MoleQ → http://127.0.0.1:5173  (API on 127.0.0.1:8765, local only)\n');
const stop = () => { for (const p of procs) p.kill('SIGTERM'); };
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
for (const p of procs) p.on('exit', (code) => { stop(); process.exit(code ?? 0); });
