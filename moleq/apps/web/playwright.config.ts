import { defineConfig, devices } from '@playwright/test';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

// Live integration: real compute service (PySCF/RDKit) + real Vite app. No mocks.
const dataDir = process.env.MOLEQ_E2E_DATA_DIR ?? join(tmpdir(), `moleq-e2e-${Date.now()}`);
// Own ports (not 5173/8765), so the suite can run while `pnpm dev` is open.
const WEB_PORT = process.env.MOLEQ_E2E_WEB_PORT ?? '5183';
const API_PORT = process.env.MOLEQ_E2E_API_PORT ?? '8775';

export default defineConfig({
  testDir: './e2e',
  timeout: 180_000,
  expect: { timeout: 60_000 },
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  outputDir: 'test-results',
  use: {
    ...devices['Desktop Chrome'],
    baseURL: `http://127.0.0.1:${WEB_PORT}`,
    viewport: { width: 1440, height: 900 },
    acceptDownloads: true,
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'node ../../scripts/run-api.mjs',
      url: `http://127.0.0.1:${API_PORT}/api/v1/health`,
      env: { MOLEQ_DATA_DIR: dataDir, MOLEQ_API_PORT: API_PORT },
      reuseExistingServer: false,
      timeout: 120_000,
    },
    {
      // --bypass-lock: Vite refuses a second dev server per project; this one is isolated on its own port.
      command: 'pnpm exec vite --bypass-lock',
      url: `http://127.0.0.1:${WEB_PORT}`,
      env: { MOLEQ_WEB_PORT: WEB_PORT, MOLEQ_API_URL: `http://127.0.0.1:${API_PORT}` },
      reuseExistingServer: false,
      timeout: 60_000,
    },
  ],
});
