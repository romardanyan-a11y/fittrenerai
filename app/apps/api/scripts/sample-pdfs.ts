/** Образцы PDF материалов — посмотреть вёрстку: pnpm --filter @fit/api exec tsx scripts/sample-pdfs.ts <папка> */
import { writeFileSync } from 'node:fs';
import { MATERIALS } from '@fit/shared/data';
import { articlePdf } from '../src/pdf.js';

const out = process.argv[2] ?? '.';
for (const a of MATERIALS) {
  writeFileSync(`${out}/${a.id}.pdf`, await articlePdf(a, { coachName: 'Илья', clientName: 'Анна' }));
}
console.log(`ok: ${MATERIALS.length}`);
