import { defineConfig } from 'vitest/config';

// GitHub Pages publica en https://oojeda918.github.io/cygnus-app/
export default defineConfig({
  base: process.env.GITHUB_ACTIONS ? '/cygnus-app/' : '/',
  build: { target: 'es2022', sourcemap: false },
  test: {
    include: ['tests/core/**/*.test.ts', 'tests/servidor/**/*.test.ts', 'tests/seguridad/**/*.test.ts', 'tests/fotos/**/*.test.ts'],
    environment: 'node',
  },
});
