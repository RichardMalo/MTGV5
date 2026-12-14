import { fileURLToPath } from 'node:url';
import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: '/',
  publicDir: 'public',
  server: {
    port: 5173
  },
  build: {
    outDir: 'dist',
    target: ['es2020', 'safari14'],
    rollupOptions: {
      input: {
        main: fileURLToPath(new URL('./index.html', import.meta.url)),
        wealth: fileURLToPath(new URL('./wealth/index.html', import.meta.url))
      }
    }
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.spec.ts']
  }
});
