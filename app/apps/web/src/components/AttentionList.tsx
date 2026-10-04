import { useState } from 'react';
import type { AttentionAct, AttentionRow } from '@fit/domain';
import { Avatar, Button, ListCard, ListRow, SectionTitle } from './ui.js';
import { Icon } from './Icon.js';

/*
 * «Нужно внимание» на «Сегодня» тренера (distill по Impeccable, выбор владельца 01.10.2026):
 * вместо четырёх разделов — один список, строка на клиента. Кто важнее и какая кнопка —
 * в domain (attentionRows). Точки поводов — смысловыми тонами «Мела и грифа» (срочно,
 * скоро, просто знать), а не красным блина: красный — только главное действие.
 */

const TONE = { red: 'var(--fatigued)', yellow: 'var(--partial)', blue: 'var(--text-mute)' } as const;
/** глагол и предмет — что сделает кнопка (разбор Impeccable: «Следующая» была без объекта) */
const ACT_LABEL: Record<AttentionAct, string> = {
  nudge: 'Напомнить', package: 'Продлить пакет', program: 'Новая программа', congratulate: 'Поздравить', report: 'Прочитать отчёт',
};
/** не больше четырёх строк сразу («меньше кнопок», 04.10.2026): остальные — по «Показать все» */
const SHOWN = 4;
/** поводов в строке — самые срочные; кнопка всегда среди них (у поводов выше неё кнопки нет только у жалобы) */
const REASONS = 3;

export function AttentionList({ rows, done, onOpen, onAct }: {
  rows: AttentionRow[];
  /**
   * сделанное в строке — ключи `${clientId}:${act}`: на месте кнопки встаёт следующее дело
   * клиента («Поздравить» → «Прочитать отчёт»); напомнили и дел больше нет — «Отправлено»
   */
  done: Set<string>;
  onOpen: (clientId: string) => void;
  onAct: (row: AttentionRow, act: AttentionAct) => void;
}) {
  const [all, setAll] = useState(false);
  if (!rows.length) return null;
  const shown = all ? rows : rows.slice(0, SHOWN);
  return (
    <>
      <SectionTitle icon="bell">Нужно внимание</SectionTitle>
      <ListCard>
        {shown.map((r, i) => {
          const next = r.acts.find((a) => !done.has(`${r.clientId}:${a}`)) ?? null;
          const sent = !next && done.has(`${r.clientId}:nudge`);
          return (
            <ListRow key={r.clientId} first={i === 0} onClick={() => onOpen(r.clientId)} openLabel={`Карточка: ${r.clientName}`} style={{ alignItems: 'flex-start' }}>
              {/* на 320px аватар уступает место имени и кнопке */}
              <div className="hide-narrow" style={{ flexShrink: 0 }}>
                <Avatar name={r.clientName} size={38} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                {/* кнопка — справа на уровне имени и обтекается текстом: поводы под ней идут
                    во всю ширину строки, а не узкой колонкой рядом (на 390px повод рвался на три строки) */}
                {(next || sent) && (
                  <Button
                    variant="surface"
                    disabled={sent}
                    onClick={(e) => { e?.stopPropagation(); if (next) onAct(r, next); }}
                    style={{ float: 'right', minHeight: 44, padding: '0 14px', marginLeft: 10, marginBottom: 2, fontSize: 13 }}
                  >
                    {next ? ACT_LABEL[next] : 'Отправлено'}
                  </Button>
                )}
                <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', overflowWrap: 'anywhere', lineHeight: 1.3, paddingTop: next || sent ? 2 : 0 }}>{r.clientName}</div>
                {/* поводы — строками с цветной точкой, а не «таблетками»; не больше трёх самых
                    срочных — остальное в карточке клиента */}
                <div style={{ marginTop: 4 }}>
                  {r.reasons.slice(0, REASONS).map((x, j) => (
                    <div
                      key={`${x.text}-${j}`}
                      style={{ position: 'relative', paddingLeft: 12, marginTop: j ? 3 : 0, fontSize: 'var(--t-sm)', fontWeight: 600, color: 'var(--text-dim)', lineHeight: 1.35, overflowWrap: 'anywhere' }}
                    >
                      <span aria-hidden style={{ position: 'absolute', left: 0, top: '0.5em', width: 6, height: 6, borderRadius: 999, background: TONE[x.tone] }} />
                      {x.text}
                    </div>
                  ))}
                  {r.reasons.length > REASONS && (
                    <div style={{ paddingLeft: 12, marginTop: 3, fontSize: 'var(--t-xs)', fontWeight: 600, color: 'var(--text-mute)' }}>
                      и ещё {r.reasons.length - REASONS} — в карточке
                    </div>
                  )}
                </div>
                {r.note && <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 5, lineHeight: 1.4, overflowWrap: 'anywhere' }}>«{r.note}»</div>}
              </div>
              {!next && !sent && <Icon name="chevron" size={16} color="var(--text-mute)" style={{ flexShrink: 0, alignSelf: 'center' }} />}
            </ListRow>
          );
        })}
      </ListCard>
      {rows.length > SHOWN && !all && (
        <button onClick={() => setAll(true)} style={{ display: 'block', minHeight: 44, margin: '4px auto 0', padding: '0 14px', border: 0, background: 'none', color: 'var(--text-dim)', fontSize: 13, fontWeight: 700 }}>
          Показать все · {rows.length}
        </button>
      )}
      {rows.some((r) => r.badFeel) && (
        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', margin: '6px 2px 0', lineHeight: 1.45 }}>
          Сон, мышцы или энергия на 1–2 из 5 — такому клиенту сегодня легче вес или меньше подходов.
        </div>
      )}
    </>
  );
}
