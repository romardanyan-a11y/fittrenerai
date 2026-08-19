import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@fit/domain': r('../../packages/domain/src/index.ts'),
      '@fit/shared/data': r('../../packages/shared/src/data/index.ts'),
      '@fit/shared': r('../../packages/shared/src/index.ts'),
      '@': r('./src'),
    },
  },
  server: {
    port: 5173,
    host: true,
    // В проде /exmedia/* и /api/* отдаёт Cloudflare-воркер. Локально их некому отдать,
    // из-за чего в дев-режиме не грузились гифки техники — проксируем как в проде.
    proxy: {
      '/exmedia': { target: 'https://fittrenerai1.romardanyan.workers.dev', changeOrigin: true },
      '/api': { target: process.env.VITE_DEV_API ?? 'http://localhost:8787', changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, '') },
    },
  },
});
