import { defineConfig } from 'vitest/config';

export default defineConfig({
  base: './',
  publicDir: 'public',
  server: {
    port: 5173
  },
  build: {
    outDir: 'dist',
    target: ['es2020', 'safari14']
  },
  test: {
    environment: 'node',
    include: ['tests/**/*.spec.ts']
  }
});
