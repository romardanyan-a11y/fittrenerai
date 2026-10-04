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
const ACT_LABEL: Record<AttentionAct, string> = { nudge: 'Напомнить', package: 'Продлить пакет', program: 'Новая программа', congratulate: 'Поздравить' };
const SHOWN = 5;

export function AttentionList({ rows, nudged, onOpen, onAct }: {
  rows: AttentionRow[];
  /** кому напоминание уже ушло — кнопка гаснет */
  nudged: Set<string>;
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
          const sent = r.act === 'nudge' && nudged.has(r.clientId);
          return (
            <ListRow key={r.clientId} first={i === 0} onClick={() => onOpen(r.clientId)} openLabel={`Карточка: ${r.clientName}`} style={{ alignItems: 'flex-start' }}>
              {/* на 320px аватар уступает место имени и кнопке */}
              <div className="hide-narrow" style={{ flexShrink: 0 }}>
                <Avatar name={r.clientName} size={38} />
              </div>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', overflowWrap: 'anywhere', lineHeight: 1.3 }}>{r.clientName}</div>
                {/* поводы — строками с цветной точкой, а не «таблетками»: длинный повод
                    переносится ровно, а не раздувает таблетку в бесформенный блок */}
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3, marginTop: 4 }}>
                  {r.reasons.map((x, j) => (
                    <span key={`${x.text}-${j}`} style={{ display: 'flex', alignItems: 'baseline', gap: 6, fontSize: 'var(--t-sm)', fontWeight: 600, color: 'var(--text-dim)', lineHeight: 1.35 }}>
                      <span aria-hidden style={{ width: 6, height: 6, borderRadius: 999, background: TONE[x.tone], flexShrink: 0, transform: 'translateY(-1px)' }} />
                      <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{x.text}</span>
                    </span>
                  ))}
                </div>
                {r.note && <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 5, lineHeight: 1.4, overflowWrap: 'anywhere' }}>«{r.note}»</div>}
              </div>
              {r.act ? (
                <Button
                  variant="surface"
                  disabled={sent}
                  onClick={(e) => { e?.stopPropagation(); onAct(r, r.act!); }}
                  // на уровне имени и повода, а не посередине строки — видно, к чему кнопка
                  style={{ minHeight: 44, padding: '0 14px', fontSize: 13, flexShrink: 0, alignSelf: 'flex-start' }}
                >
                  {sent ? 'Отправлено' : ACT_LABEL[r.act]}
                </Button>
              ) : (
                <Icon name="chevron" size={16} color="var(--text-mute)" style={{ flexShrink: 0, alignSelf: 'center' }} />
              )}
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
