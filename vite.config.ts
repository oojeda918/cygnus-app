import { defineConfig } from 'vitest/config';

// GitHub Pages publica en https://oojeda918.github.io/cygnus-app/
export default defineConfig({
  base: process.env.GITHUB_ACTIONS ? '/cygnus-app/' : '/',
  build: {
    target: 'es2022',
    sourcemap: false,
    rollupOptions: { input: { main: 'index.html', muestrario: 'muestrario.html' } },
  },
  test: {
    include: ['tests/core/**/*.test.ts', 'tests/servidor/**/*.test.ts', 'tests/seguridad/**/*.test.ts', 'tests/fotos/**/*.test.ts', 'tests/ui/**/*.test.ts', 'tests/datos/**/*.test.ts'],
    environment: 'node',
  },
});
