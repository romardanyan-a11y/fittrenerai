import assert from 'node:assert/strict';
import { buildBenchPlan } from '@fit/domain';
import { renderLevelCard, renderPlanPdf, renderPlanPreviews } from '../src/baza-plan-pdf.js';

const plan = buildBenchPlan({
  bw: 105, weight: 205, reps: 1, days: 4, exp: 'gt3', weak: 'top',
  pain: 'elbow', weeks: 12, tier: 'high',
});

function assertJpeg(data: Buffer) {
  assert.ok(data.length > 1_000);
  assert.equal(data.subarray(0, 3).toString('hex'), 'ffd8ff');
}

const renderers = [
  ['level card', async () => {
    assertJpeg(await renderLevelCard({
      bw: 105, weight: 205, reps: 1, max: 205, pct: 95,
      reaction: 'сильнее 95% зала', level: 'элита',
    }));
  }],
  ['plan previews', async () => {
    const previews = await renderPlanPreviews(plan, 'Роман');
    assert.equal(previews.length, 3);
    previews.forEach(assertJpeg);
  }],
  ['plan PDF', async () => {
    const pdf = await renderPlanPdf(plan, 'Роман');
    assert.ok(pdf.length > 10_000);
    assert.equal(pdf.subarray(0, 5).toString(), '%PDF-');
  }],
] as const;

for (const [label, render] of renderers) {
  const started = performance.now();
  await render();
  console.log(`${label}: ${Math.round(performance.now() - started)} ms`);
}
