/**
 * Страница setlyfit.ru/rost против бота: одинаковые программы, веса и цены при любых ответах, ссылка в бота разбирается без потерь,
 * файлы отдаются как надо (видео частями, сжатие, чужие пути закрыты). База не нужна: `pnpm exec tsx scripts/check-rost-site.ts`.
 */
import Fastify from 'fastify';
import { buildBenchPlan } from '@fit/domain';
import { benchPercentile, benchTier, oneRepMax } from '../src/baza-level.js';
import { FOCUS, programFor, programKeyFor, programWeeks } from '../src/baza-program-pdf.js';
import { parseSiteStart } from '../src/baza-widget.js';
import { registerRostSite } from '../src/rost-site.js';
import { rewriteRequestUrl } from '../src/web-static.js';

const site = '../assets/site/rost';
const { X, makeProg, startParam } = await import(`${site}/calc.js`);
const sitePlan = await import(`${site}/bench-plan.js`);
const siteLevel = await import(`${site}/level.js`);

let fails = 0, done = 0;
const eq = (name: string, a: unknown, b: unknown) => {
  done++;
  const [x, y] = [JSON.stringify(a), JSON.stringify(b)];
  if (x === y || fails++ >= 12) return;
  let i = 0;
  while (x?.[i] === y?.[i]) i++;
  const near = (t: string | undefined) => t?.slice(Math.max(0, i - 40), i + 80);
  console.error(`✗ ${name}\n  сайт …${near(x)}\n  бот  …${near(y)}`);
};
const EXPS = ['lt1', 'y1_3', 'gt3'] as const, DAYS = [2, 3, 4] as const;

// мышцы и жир: те же упражнения и столько же подходов в каждой из 12 недель
for (const exp of EXPS) for (const days of DAYS) for (const goal of ['mass', 'fat'] as const) for (const focus of ['none', ...Object.keys(FOCUS)]) {
  const mine = makeProg({ goal, exp, days, focus, nov: exp === 'lt1' });
  const weeks = programWeeks(programFor({ key: programKeyFor(exp, days), fresh: exp === 'lt1', focus: goal === 'mass' && FOCUS[focus] ? focus : null }));
  eq(`${goal} ${exp} ${days} ${focus}: недель`, 12, weeks.length);
  weeks.forEach((w, i) => eq(`${goal} ${exp} ${days} ${focus}, неделя ${i + 1}`,
    mine.ord(i + 1).map((d: number) => mine.p.days[d].exercises.map((e: { id: string }) => [X[e.id][0], mine.sets(e, i + 1)])),
    w.days.map((d) => d.exercises.map((e) => [e.name, e.sets]))));
}

// жим: тот же план, уровень и процент
for (const female of [false, true]) for (const bw of [45, 62, 80, 110, 150]) for (const weight of [20, 47.5, 80, 122.5, 180, 250]) for (const reps of [1, 5, 10]) {
  const one = { bw, weight, reps, female };
  const tier = benchTier(one), percentile = benchPercentile(bw, oneRepMax(weight, reps), female);
  eq('уровень и процент', [siteLevel.benchTier(one), siteLevel.benchPercentile(bw, siteLevel.oneRepMax(weight, reps), female)], [tier, percentile]);
  for (const days of DAYS) for (const exp of EXPS) for (const weak of ['bottom', 'middle', 'top', 'unknown'] as const) {
    const inp = { ...one, days, exp, weak, pain: 'none' as const, weeks: null, tier, percentile };
    if ((bw + reps + days) % 3 === 0 || weak === 'unknown') eq(`жим ${JSON.stringify(inp)}`, sitePlan.buildBenchPlan(inp), buildBenchPlan(inp));
    const back = parseSiteStart(startParam({ goal: 'bench', fem: female, exp, days, weak, bw, kg: weight, reps, src: 'ig' }));
    eq('ссылка, жим', back, { goal: 'bench', weak, bw, female, exp, days, weight, reps, source: 'web_ig' });
  }
}
for (const goal of ['mass', 'fat'] as const) for (const exp of EXPS) for (const days of DAYS) for (const focus of ['none', ...Object.keys(FOCUS)]) {
  const kg = goal === 'mass' ? 82.5 : 0;
  eq('ссылка, мышцы и жир', parseSiteStart(startParam({ goal, fem: false, exp, days, focus, bw: 97, kg, reps: 7, src: '' })),
    { goal, weak: goal === 'mass' && FOCUS[focus] ? focus : null, bw: 97, female: false, exp, days, weight: kg || null, reps: kg ? 7 : null, source: 'web' });
}
eq('ссылка: ещё не жал', parseSiteStart(startParam({ goal: 'bench', nov: true, fem: true, exp: 'gt3', days: 2, weak: 'top', bw: 55, kg: 0, reps: 5, src: 'threads' })),
  { goal: 'mass', weak: null, bw: 55, female: true, exp: 'lt1', days: 2, weight: null, reps: null, source: 'web_threads' });
for (const bad of ['web-', 'web-bmb3u-80-0-0', 'web-xmb3u-80-1000-5', 'web-bmb3u-20-1000-5', 'src_ig']) eq(`чужая ссылка ${bad}`, parseSiteStart(bad), null);

// раздача
const app = Fastify({ rewriteUrl: (r) => rewriteRequestUrl(r.url ?? '/', r.method, String(r.headers.accept ?? '')) });
registerRostSite(app);
const get = (url: string, headers: Record<string, string> = {}) => app.inject({ method: 'GET', url, headers });
const page = { accept: 'text/html,application/xhtml+xml' };
eq('/rost с меткой', [(await get('/rost?s=ig', page)).statusCode, (await get('/rost?s=ig', page)).headers.location], [302, '/rost/?s=ig']);
const html = await get('/rost/?s=ig', page);
eq('страница', [html.statusCode, html.headers['content-type'], html.body.includes('</html>')], [200, 'text/html; charset=utf-8', true]);
const js = await get('/rost/app.js', { 'accept-encoding': 'gzip, br' });
eq('скрипт сжат', [js.statusCode, js.headers['content-encoding'], js.rawPayload.length < 30_000], [200, 'gzip', true]);
const part = await get('/rost/hero.mp4', { range: 'bytes=0-1' });
eq('видео частями', [part.statusCode, part.headers['content-length'], part.rawPayload.length, /^bytes 0-1\/\d+$/.test(String(part.headers['content-range']))], [206, '2', 2, true]);
eq('видео за концом', (await get('/rost/hero.mp4', { range: 'bytes=99999999-' })).statusCode, 416);
for (const url of ['/rost/../../package.json', '/rost/%2e%2e/%2e%2e/%2e%2e/package.json', '/rost/..%2f..%2f..%2fsrc%2fserver.ts', '/rost/none.js', '/rost/ph', '/rost/%']) {
  const r = await get(url);
  eq(`закрыто ${url}`, r.statusCode >= 400 && r.statusCode < 500, true);
}
// всё, на что ссылается страница, лежит в папке
const refs = [...html.body.matchAll(/(?:src|href|poster)="([^":#]+)"|url\(([^)"':]+)\)/g)].map((m) => (m[1] ?? m[2])!).filter((x) => !x.startsWith('/'));
for (const ref of new Set(refs)) eq(`файл ${ref}`, (await get(`/rost/${ref}`)).statusCode, 200);

console.log(fails ? `не сошлось: ${fails} из ${done}` : `всё сошлось: ${done} сверок`);
process.exit(fails ? 1 : 0);
