import { spawnSync } from 'node:child_process';
import { ROOT, venvPython } from './_venv.mjs';
const r = spawnSync(venvPython(), ['-m', 'pytest', 'services/api/tests', ...process.argv.slice(2)], { cwd: ROOT, stdio: 'inherit' });
process.exit(r.status ?? 1);
