import assert from 'node:assert/strict';
import { buildBenchPlan } from '@fit/domain';
import { renderProgramPdf, renderProgramPreviews, type RostProgramInput } from '../src/baza-program-pdf.js';
import { renderBazaFree } from '../src/baza-free.js';
import { renderLevelCard, renderPlanPdf, renderPlanPreviews } from '../src/baza-plan-pdf.js';

const plan = buildBenchPlan({
  bw: 105, weight: 205, reps: 1, days: 4, exp: 'gt3', weak: 'top',
  pain: 'elbow', weeks: 12, tier: 'high',
});

const body: RostProgramInput = { name: 'Роман', goal: 'mass', key: 'rost_b3', bw: 105, max: 205 };

function assertPdf(data: Buffer) {
  assert.ok(data.length > 10_000);
  assert.equal(data.subarray(0, 5).toString(), '%PDF-');
}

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
    assert.equal(previews.length, 2 + 4); // обложка, цифры и четыре дня первой недели
    previews.forEach(assertJpeg);
  }],
  ['plan PDF', async () => {
    assertPdf(await renderPlanPdf(plan, 'Роман'));
  }],
  ['program previews', async () => {
    const previews = await renderProgramPreviews(body);
    assert.equal(previews.length, 2 + 4); // обложка, цифры и четыре дня первой недели
    previews.forEach(assertJpeg);
  }],
  ['program PDF', async () => { assertPdf(await renderProgramPdf(body)); }],
  ['БАЗА PDF', async () => { assertPdf(await renderBazaFree()); }],
] as const;

for (const [label, render] of renderers) {
  const started = performance.now();
  await render();
  console.log(`${label}: ${Math.round(performance.now() - started)} ms`);
}
