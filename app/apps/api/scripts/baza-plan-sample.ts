/**
 * Образцы файлов «БАЗА», «Система жима» и «План РОСТ»: PDF и проверка, что всё помещается на страницы.
 *   CHROMIUM_PATH=… pnpm --filter @fit/api exec tsx scripts/baza-plan-sample.ts [папка] [начало имени]
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { buildBenchPlan, type BenchPlanInput } from '@fit/domain';
import { planHtml } from '../src/baza-plan-pdf.js';
import { bazaFreeHtml } from '../src/baza-free.js';
import { programHtml, type RostProgramInput } from '../src/baza-program-pdf.js';

const out = process.argv[2] ?? 'baza-samples';
mkdirSync(out, { recursive: true });
const cases: Array<[string, BenchPlanInput]> = [
  ['low-2-bottom', { bw: 70, weight: 60, reps: 5, days: 2, weak: 'bottom', pain: 'none', exp: 'lt1', weeks: null, tier: 'low' }],
  ['low-4-top-elbow', { bw: 90, weight: 80, reps: 6, days: 4, weak: 'top', pain: 'elbow', exp: 'y1_3', weeks: 10, tier: 'low' }],
  ['mid-3-middle', { bw: 80, weight: 100, reps: 5, days: 3, weak: 'middle', pain: 'none', exp: 'y1_3', weeks: null, tier: 'mid' }],
  ['mid-4-unknown-wrist', { bw: 85, weight: 110, reps: 3, days: 4, weak: 'unknown', pain: 'wrist', exp: 'gt3', weeks: 12, tier: 'mid' }],
  ['high-4-bottom-shoulder', { bw: 100, weight: 160, reps: 2, days: 4, weak: 'bottom', pain: 'shoulder', exp: 'gt3', weeks: 14, tier: 'high' }],
  ['high-2-top', { bw: 75, weight: 120, reps: 1, days: 2, weak: 'top', pain: 'none', exp: 'gt3', weeks: null, tier: 'high' }],
];
const programs: Array<[string, RostProgramInput]> = [
  ['mass-b1', { name: 'Константин', goal: 'mass', key: 'rost_b1', bw: 72, max: 60 }],
  ['mass-b3-fresh', { name: 'Константин', goal: 'mass', key: 'rost_b3', bw: 72, max: 60, fresh: true }],
  ['mass-b1-2d', { name: '', goal: 'mass', key: 'rost_b1_2d', bw: 58, female: true, max: null }],
  ['mass-b2', { name: 'Артём', goal: 'mass', key: 'rost_b2', bw: 80, max: 114.5 }],
  ['fat-b3', { name: 'Артём', goal: 'fat', key: 'rost_b3', bw: 95, max: 100 }],
  ['fat-min', { name: 'Алина', goal: 'fat', key: 'rost_min', bw: 64, female: true, max: 40 }],
  ['mass-ul', { name: 'Артём', goal: 'mass', key: 'rost_ul', bw: 90, max: 140 }],
  ['mass-5d', { name: 'Артём', goal: 'mass', key: 'rost_5d', bw: 85, max: 150 }],
];
const only = process.argv[3];
const docs: Array<[string, () => string]> = [
  ['baza', () => bazaFreeHtml()],
  ...cases.map(([id, inp]): [string, () => string] => [id, () => planHtml(buildBenchPlan(inp), 'Константин')]),
  ...programs.map(([id, inp]): [string, () => string] => [id, () => programHtml(inp)]),
].filter(([id]) => !only || id.startsWith(only));
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
const results = await Promise.all(docs.map(async ([id, html]) => {
  const page = await browser.newPage({ viewport: { width: 540, height: 960 } });
  await page.setContent(html(), { waitUntil: 'load' });
  await page.evaluate(() => (document as unknown as { fonts: { ready: Promise<unknown> } }).fonts.ready);
  const over = await page.evaluate(() => [...document.querySelectorAll('.pg')].map((p, i) => {
    const r = p.getBoundingClientRect();
    const inn = p.querySelector('.in, .cov')!;
    const end = inn.getBoundingClientRect().bottom - (inn.classList.contains('cov') ? 28 : 0);
    const low = Math.max(...[...inn.children].filter((e) => getComputedStyle(e).position !== 'absolute').map((e) => e.getBoundingClientRect().bottom));
    // строка дополнительных упражнений не должна сжиматься меньше своего содержимого
    const tight = [...inn.querySelectorAll('.ac, .ac>div, .xr, .xr>div, .dc')].some((e) => e.scrollHeight > e.clientHeight + 1);
    const wide = [...inn.querySelectorAll('*')].find((e) => !e.closest('svg') && e.tagName !== 'IMG' && !e.closest('.stage') && !e.closest('.top') && (e.getBoundingClientRect().right > r.right - 20 || e.scrollWidth > e.clientWidth + 2 && getComputedStyle(e).display !== 'inline') && !e.classList.contains('ph') && !e.classList.contains('stage') && !e.querySelector('.stage, .ph, .o img') && !e.closest('.ph, .o'));
    return low > end + 1 ? `стр. ${i + 1}: ниже края на ${Math.round(low - end)}` : tight ? `стр. ${i + 1}: строкам тесно` : wide ? `стр. ${i + 1}: шире блока: ${wide.className || wide.tagName} «${(wide.textContent ?? '').trim().slice(0, 30)}»` : null;
  }).filter(Boolean));
  const pdf = await page.pdf({ width: '540px', height: '960px', printBackground: true });
  writeFileSync(`${out}/${id}.pdf`, pdf);
  console.log(id, `${(await page.locator('.pg').count())} стр.`, `${Math.round(pdf.length / 1024)} КБ`, over.length ? over.join('; ') : 'всё помещается');
  await page.close();
  return over.length;
}));
await browser.close();
process.exit(results.some(Boolean) ? 1 : 0);
