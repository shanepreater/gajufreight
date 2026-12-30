import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// Practice mode swaps one module, so its code is never in a normal build.
export default defineConfig(({ mode }) => {
  const practice = mode === 'practice' || mode === 'test';
  const file = practice ? './src/practice/practice-mode.tsx' : './src/live-mode.ts';
  return {
    plugins: [react(), tailwindcss()],
    resolve: { alias: { '#mode': new URL(file, import.meta.url).pathname } },
    build: { assetsInlineLimit: 0, outDir: practice ? 'dist/practice' : 'dist/app' },
    server: {
      port: practice ? 3001 : 3000,
      strictPort: true,
      // As Caddy does it (Caddyfile): one address for the app and the API.
      proxy: { '/api': { target: 'http://127.0.0.1:8000', rewrite: (path) => path.slice(4) } },
    },
    test: { environment: 'jsdom', setupFiles: './tests/setup.ts', include: ['tests/**/*.test.ts?(x)'] },
  };
});
