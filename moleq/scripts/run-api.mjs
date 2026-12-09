// Start the compute service on loopback only.
import { spawn } from 'node:child_process';
import { API_DIR, venvPython } from './_venv.mjs';

const port = process.env.MOLEQ_API_PORT ?? '8765';
const child = spawn(venvPython(), ['-m', 'uvicorn', 'app.main:app', '--host', '127.0.0.1', '--port', port, '--log-level', 'warning'], { cwd: API_DIR, stdio: 'inherit' });
const stop = () => child.kill('SIGTERM');
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
child.on('exit', (code) => process.exit(code ?? 0));
