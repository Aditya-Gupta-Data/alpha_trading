import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  plugins: [react()],
  build: { outDir: 'dist/client', target: ['es2020', 'safari15', 'chrome90', 'firefox90'] },
  server: { proxy: { '/socket.io': { target: 'http://127.0.0.1:8787', ws: true } } },
  test: { include: ['tests/**/*.test.ts'], testTimeout: 20_000 },
});
