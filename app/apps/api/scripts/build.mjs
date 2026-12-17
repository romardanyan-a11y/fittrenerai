import { createRequire } from 'node:module';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

// Берём esbuild из зависимостей tsx, чтобы не дублировать пакет в lockfile
const req = createRequire(import.meta.url);
const esbuild = createRequire(req.resolve('tsx'))('esbuild');

const apiDir = resolve(dirname(fileURLToPath(import.meta.url)), '..');

/** Внешними оставляем все npm-пакеты; локальные файлы и workspace-пакеты @fit/* бандлим в dist/server.js */
const externalNodeModules = {
  name: 'external-node-modules',
  setup(build) {
    build.onResolve({ filter: /^[^./]/ }, (args) => {
      if (args.path.startsWith('@fit/')) return null;
      // В pnpm @prisma/client установлен в packages/db, а не в apps/api
      if (args.path === '@prisma/client') {
        return { path: '../../../packages/db/node_modules/@prisma/client/index.js', external: true };
      }
      return { path: args.path, external: true };
    });
  },
};

await esbuild.build({
  entryPoints: [resolve(apiDir, 'src/server.ts')],
  outfile: resolve(apiDir, 'dist/server.js'),
  bundle: true,
  platform: 'node',
  format: 'esm',
  target: 'node22',
  sourcemap: true,
  logLevel: 'info',
  plugins: [externalNodeModules],
  banner: {
    js: "import { createRequire as __createRequire } from 'node:module'; const require = __createRequire(import.meta.url);",
  },
});
