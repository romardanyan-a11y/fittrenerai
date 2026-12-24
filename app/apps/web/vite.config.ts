import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import { fileURLToPath } from 'node:url';
import { APP_NAME } from '../../packages/shared/src/brand.js';
/** Локальный аналог маршрута /exmedia/* из воркера — чтобы дев-сборка вела себя как прод. */
function exmediaTarget(path: string): string | null {
  const p = path.split('/').filter(Boolean); // ['exmedia', 'frame', id, n]
  if (p[1] === 'frame' && p[2] && p[3] != null) return `/gh/yuhonas/free-exercise-db@main/exercises/${p[2]}/${p[3]}.jpg`;
  if (p[1] === 'xdb' && /^[A-Za-z0-9]{4,16}\.gif$/.test(p[2] ?? '')) return `/gh/bootstrapping-lab/exercisedb-api@main/media/${p[2]}`;
  if (p[1] === 'ek' && /^\d{4}$/.test(p[2] ?? '') && (p[3] === 'relaxation' || p[3] === 'tension')) {
    return `/gh/everkinetic/data@446bb9a3d0c3beb6b84f7c9d77dfc8af707a2ab6/src/exercises/${p[2]}/${p[2]}-${p[3]}.svg`;
  }
  return null;
}

const r = (p: string) => fileURLToPath(new URL(p, import.meta.url));

/**
 * Метка сборки, видимая в приложении. Раньше здесь была захардкоженная строка
 * «build 08-20» — она врала (сборка новая, надпись старая) и потому была хуже,
 * чем ничего: по ней нельзя было понять, доехала ли новая версия. Теперь дата
 * подставляется в момент сборки.
 */
const BUILD = new Date().toISOString().slice(0, 16).replace('T', ' ');

export default defineConfig(({ mode }) => {
  // живой API или демо — решаем при сборке, чтобы демо-код не попадал в рабочий бандл
  const apiMode = process.env.VITE_API_MODE ?? loadEnv(mode, r('.'), 'VITE_').VITE_API_MODE;
  return {
  plugins: [
    react(),
    // название приложения в <title> и на заставке — из одного места (packages/shared/src/brand.ts)
    { name: 'app-name', transformIndexHtml: (html: string) => html.replaceAll('%APP_NAME%', APP_NAME) },
  ],
  define: {
    __BUILD__: JSON.stringify(BUILD),
    // адрес анимаций ExerciseDB (разрешение правообладателя — 29.09.2026): по умолчанию свой
    // /exmedia/xdb через воркер; VITE_XDB_MEDIA_BASE=off — выключить (см. src/lib/exerciseArt.ts)
    __XDB_BASE__: JSON.stringify((() => {
      const v = (process.env.VITE_XDB_MEDIA_BASE ?? loadEnv(mode, r('.'), 'VITE_').VITE_XDB_MEDIA_BASE ?? '/exmedia/xdb').replace(/\/$/, '');
      return v === 'off' ? '' : v;
    })()),
  },
  build: {
    // Не «assets»: на рабочем сервере прокси отдаёт /assets/* сам из старой папки, и новая
    // сборка оттуда приходила с 404 — приложение не открывалось (24.12.2026). Путь /build/*
    // доходит до сервера Setly, он и раздаёт файлы (apps/api/src/web-static.ts).
    assetsDir: 'build',
    // По умолчанию Vite целится в es2020/safari14. Мини-апп открывают и со старых
    // телефонов, а webview там намертво привязан к версии системы. Синтаксис, который
    // движок не понимает, роняет ВЕСЬ модуль на разборе — не «часть не работает»,
    // а приложение не стартует вовсе, молча. Опускаем планку: пара килобайт лишнего
    // кода дешевле, чем неоткрывающееся приложение у части клиентов.
    target: ['es2019', 'safari13', 'chrome80', 'firefox78'],
    // Весь код лежал в ОДНОМ файле на 632 КБ, и запуск приложения целиком зависел
    // от того, дойдёт ли этот единственный запрос. По мобильной сети (тем более
    // когда трафик фильтруется) большая непрерывная закачка обрывается заметно
    // чаще мелкой — а обрыв здесь означает не «часть не работает», а «не открылось».
    // Режем на куски: каждый запрос мельче, любой из них можно повторить отдельно,
    // и браузер тянет их параллельно.
    rollupOptions: {
      output: {
        // ОДИН кусок на все библиотеки, без дробления внутри.
        //
        // Дробить их по отдельности (react / router / query / …) я пробовал —
        // приложение упало с «Cannot read properties of undefined (reading
        // createContext)»: между кусками возникают перекрёстные зависимости, и
        // порядок выполнения перестаёт быть верным. Ошибка вылезает только в
        // собранной версии, в dev-режиме её не видно. Не трогайте это без проверки
        // на настоящей сборке.
        manualChunks: (id) => (id.includes('node_modules') ? 'vendor' : undefined),
      },
    },
  },
  resolve: {
    alias: {
      '@fit/domain': r('../../packages/domain/src/index.ts'),
      '@fit/shared/data': r('../../packages/shared/src/data/index.ts'),
      '@fit/shared': r('../../packages/shared/src/index.ts'),
      '@': r('./src'),
      '@api-base': r(apiMode === 'live' ? './src/api/base-live.ts' : './src/api/base-mock.ts'),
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
};
});
