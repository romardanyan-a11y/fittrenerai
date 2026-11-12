/**
 * Образцы персональной «Системы жима»: PDF и проверка, что всё помещается на страницы.
 *   CHROMIUM_PATH=… pnpm --filter @fit/api exec tsx scripts/baza-plan-sample.ts [папка]
 */
import { writeFileSync, mkdirSync } from 'node:fs';
import { chromium } from 'playwright-core';
import { buildBenchPlan, type BenchPlanInput } from '@fit/domain';
import { planHtml } from '../src/baza-plan-pdf.js';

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
const browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH, args: ['--no-sandbox'] });
let bad = 0;
for (const [id, inp] of cases) {
  const plan = buildBenchPlan(inp);
  const page = await browser.newPage({ viewport: { width: 540, height: 960 } });
  await page.setContent(planHtml(plan, 'Константин'), { waitUntil: 'load' });
  await page.evaluate(() => (document as unknown as { fonts: { ready: Promise<unknown> } }).fonts.ready);
  const over = await page.evaluate(() => [...document.querySelectorAll('.pg')].map((p, i) => {
    const inn = p.querySelector('.in'); if (!inn) return null;
    const t0 = p.getBoundingClientRect().top; let lim = inn.getBoundingClientRect().bottom - t0; let max = 0;
    for (const e of [...inn.children] as HTMLElement[]) { const b = e.getBoundingClientRect(); if (getComputedStyle(e).position === 'absolute') { if (!e.classList.contains('wn')) lim = Math.min(lim, b.top - t0); } else max = Math.max(max, b.bottom - t0); }
    const wide = [...inn.querySelectorAll('*')].some((e) => (e as HTMLElement).scrollWidth > (e as HTMLElement).clientWidth + 2 && !e.closest('svg') && e.tagName !== 'svg');
    return max > lim - 4 ? `стр. ${i + 1}: низ ${Math.round(max)}, предел ${Math.round(lim)}` : wide ? `стр. ${i + 1}: текст шире блока` : null;
  }).filter(Boolean));
  if (over.length) bad++;
  const pdf = await page.pdf({ width: '540px', height: '960px', printBackground: true });
  writeFileSync(`${out}/${id}.pdf`, pdf);
  console.log(id, `${plan.weeks.length} нед.`, `${Math.round(pdf.length / 1024)} КБ`, over.length ? over.join('; ') : 'всё помещается');
  await page.close();
}
await browser.close();
process.exit(bad ? 1 : 0);
