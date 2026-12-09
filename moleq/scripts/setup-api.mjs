// Create services/api/.venv and install the pinned backend dependencies.
import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { API_DIR } from './_venv.mjs';

const py = process.env.PYTHON ?? (process.platform === 'win32' ? 'python' : 'python3');
const run = (cmd, args) => { const r = spawnSync(cmd, args, { stdio: 'inherit', cwd: API_DIR }); if (r.status !== 0) process.exit(r.status ?? 1); };
if (!existsSync(join(API_DIR, '.venv'))) run(py, ['-m', 'venv', '.venv']);
const vpy = join(API_DIR, '.venv', process.platform === 'win32' ? 'Scripts/python.exe' : 'bin/python');
run(vpy, ['-m', 'pip', 'install', '--upgrade', 'pip']);
run(vpy, ['-m', 'pip', 'install', '-r', 'requirements.txt']);
console.log('Backend ready.');
