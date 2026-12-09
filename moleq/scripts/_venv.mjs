import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
export const API_DIR = join(ROOT, 'services', 'api');
export function venvPython() {
  const win = process.platform === 'win32';
  const p = join(API_DIR, '.venv', win ? 'Scripts' : 'bin', win ? 'python.exe' : 'python');
  if (!existsSync(p)) {
    console.error('Backend virtualenv not found. Run "pnpm setup:api" first (needs Python ≥ 3.10).');
    process.exit(1);
  }
  return p;
}
