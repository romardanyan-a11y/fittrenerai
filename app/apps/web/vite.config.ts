import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';

// Тот же справочник, что и в воркере: media_id → номер файла в датасете
// (имена превью там «<номер>-<media_id>.jpg»).
const MEDIA_NUM: Record<string, string> = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../packages/shared/src/data/exercise-media-map.json', import.meta.url)), 'utf8'),
);

/** Локальный аналог маршрутов /exmedia/* из воркера — чтобы дев-сборка вела себя как прод. */
function exmediaTarget(path: string): string | null {
  const p = path.split('/').filter(Boolean); // ['exmedia', kind, id, (n)]
  if (p[1] === 'gif' && p[2]) return `/gh/bootstrapping-lab/exercisedb-api@main/media/${p[2]}.gif`;
  if (p[1] === 'thumb' && p[2]) {
    const num = MEDIA_NUM[p[2]];
    return num
      ? `/gh/hasaneyldrm/exercises-dataset@main/images/${num}-${p[2]}.jpg`
      : `/gh/bootstrapping-lab/exercisedb-api@main/media/${p[2]}.gif`;
  }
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
