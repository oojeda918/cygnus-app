import { defineConfig, devices } from '@playwright/test';

// Recorridos en tamaño celular (constitución II; T059: 360×780)
export default defineConfig({
  testDir: 'tests',
  testMatch: ['recorridos/**/*.spec.ts', 'fotos/**/*.spec.ts'],
  use: { baseURL: 'http://localhost:4173', ...devices['Pixel 5'], viewport: { width: 360, height: 780 } },
  webServer: { command: 'npm run build && npm run preview -- --port 4173', port: 4173, reuseExistingServer: true },
});
