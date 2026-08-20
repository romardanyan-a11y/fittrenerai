import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
/** Локальный аналог маршрута /exmedia/* из воркера — чтобы дев-сборка вела себя как прод. */
function exmediaTarget(path: string): string | null {
  const p = path.split('/').filter(Boolean); // ['exmedia', 'frame', id, n]
  if (p[1] === 'frame' && p[2] && p[3] != null) return `/gh/yuhonas/free-exercise-db@main/exercises/${p[2]}/${p[3]}.jpg`;
  return null;
}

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
      '/exmedia': {
        target: 'https://cdn.jsdelivr.net',
        changeOrigin: true,
        rewrite: (path) => exmediaTarget(path) ?? path,
      },
      '/api': { target: process.env.VITE_DEV_API ?? 'http://localhost:8787', changeOrigin: true, rewrite: (p) => p.replace(/^\/api/, '') },
    },
  },
});
