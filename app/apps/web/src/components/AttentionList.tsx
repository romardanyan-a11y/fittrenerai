import { useState } from 'react';
import type { AttentionAct, AttentionKind, AttentionReason, AttentionRow } from '@fit/domain';
import { Avatar, Button, ListCard, ListRow, SectionTitle } from './ui.js';
import { Icon, type IconName } from './Icon.js';

/*
 * «Нужно внимание» на «Сегодня» тренера (distill по Impeccable, выбор владельца 01.10.2026):
 * вместо четырёх разделов — один список, строка на клиента. Кто важнее и какая кнопка —
 * в domain (attentionRows). Точки поводов — смысловыми тонами «Мела и грифа» (срочно,
 * скоро, просто знать), а не красным блина: красный — только главное действие.
 *
 * Разбор экранов тренера (08.10.2026: «стена текста тушью — 3–4 повода на строку»): в строке —
 * один главный повод, срочное — тоном «устал»; что за повод — значком у аватара цветом блина
 * по смыслу (сон — синий, мышцы и тренировки — красный, энергия и праздник — жёлтый; у пакета,
 * отчёта и еды смысла блина нет — тушь на лунке); остальное — «и ещё N». Сразу — три клиента.
 */

const KIND: Record<AttentionKind, { icon: IconName; bg: string; fg: string }> = {
  sleep: { icon: 'sleep', bg: 'var(--tint-blue)', fg: 'var(--plate-blue-text)' },
  muscles: { icon: 'muscle', bg: 'var(--tint-red)', fg: 'var(--plate-red-text)' },
  energy: { icon: 'bolt', bg: 'var(--tint-yellow)', fg: 'var(--plate-yellow-text)' },
  absent: { icon: 'dumbbell', bg: 'var(--tint-red)', fg: 'var(--plate-red-text)' },
  program: { icon: 'calendar', bg: 'var(--tint-red)', fg: 'var(--plate-red-text)' },
  birthday: { icon: 'gift', bg: 'var(--tint-yellow)', fg: 'var(--plate-yellow-text)' },
  report: { icon: 'doc', bg: 'var(--surface-2)', fg: 'var(--text-dim)' },
  package: { icon: 'ticket', bg: 'var(--surface-2)', fg: 'var(--text-dim)' },
  food: { icon: 'utensils', bg: 'var(--surface-2)', fg: 'var(--text-dim)' },
};
/** жалоба на самочувствие — сразу что с ней делать (было отдельной подсказкой под списком) */
const reasonText = (x: AttentionReason) =>
  x.kind === 'sleep' || x.kind === 'muscles' || x.kind === 'energy' ? `${x.text} — сегодня легче` : x.text;
/** глагол и предмет — что сделает кнопка (разбор Impeccable: «Следующая» была без объекта) */
const ACT_LABEL: Record<AttentionAct, string> = {
  nudge: 'Напомнить', package: 'Продлить пакет', program: 'Новая программа', congratulate: 'Поздравить', report: 'Прочитать отчёт',
};
/** три клиента сразу (разбор 08.10.2026; было четыре): остальные — по «Показать все» */
const SHOWN = 3;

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
          const main = r.reasons[0] ?? null;
          const kind = main?.kind ?? null;
          // кнопка — по другому поводу (сон плохой, а кнопка «Новая программа»): он второй строкой,
          // иначе кнопка выглядела не к месту
          const forAct = next ? r.reasons.find((x) => x.act === next && x !== main) ?? null : null;
          const more = r.reasons.length - 1 - (forAct ? 1 : 0);
          return (
            <ListRow key={r.clientId} first={i === 0} onClick={() => onOpen(r.clientId)} openLabel={`Карточка: ${r.clientName}`} style={{ alignItems: 'flex-start' }}>
              {/* аватар — кто; значок в углу — что случилось, цветом блина по смыслу */}
              {/* рамка 46 px с запасом под значок: он не торчит за её край */}
              <span style={{ position: 'relative', display: 'block', flexShrink: 0, width: 46, height: 46 }}>
                <Avatar name={r.clientName} size={42} />
                {kind && (
                  <span aria-hidden style={{ position: 'absolute', right: 0, bottom: 0, width: 24, height: 24, borderRadius: 999, display: 'grid', placeItems: 'center', background: KIND[kind].bg, color: KIND[kind].fg, boxShadow: '0 0 0 2px var(--surface)' }}>
                    <Icon name={KIND[kind].icon} size={13} strokeWidth={2.3} />
                  </span>
                )}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 800, fontSize: 'var(--t-md)', overflowWrap: 'anywhere', lineHeight: 1.3 }}>{r.clientName}</div>
                {main && (
                  <div style={{ marginTop: 2, fontSize: 'var(--t-sm)', fontWeight: 600, lineHeight: 1.35, overflowWrap: 'anywhere', color: main.tone === 'red' ? 'var(--fatigued)' : 'var(--text-dim)' }}>
                    {reasonText(main)}
                  </div>
                )}
                {forAct && (
                  <div style={{ marginTop: 2, fontSize: 'var(--t-sm)', fontWeight: 600, lineHeight: 1.35, overflowWrap: 'anywhere', color: 'var(--text-dim)' }}>
                    {reasonText(forAct)}
                  </div>
                )}
                {more > 0 && (
                  <div style={{ marginTop: 2, fontSize: 'var(--t-xs)', fontWeight: 600, color: 'var(--text-mute)' }}>
                    и ещё {more} — в карточке
                  </div>
                )}
                {r.note && <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 3, lineHeight: 1.4, overflowWrap: 'anywhere' }}>«{r.note}»</div>}
                {/* кнопка — под поводом, а не справа: справа она съедала полстроки, и повод
                    рвался на три строки */}
                {(next || sent) && (
                  <Button
                    variant="surface"
                    disabled={sent}
                    onClick={(e) => { e?.stopPropagation(); if (next) onAct(r, next); }}
                    style={{ minHeight: 44, marginTop: 8, padding: '0 16px', fontSize: 13, borderRadius: 999 }}
                  >
                    {next ? ACT_LABEL[next] : 'Отправлено'}
                  </Button>
                )}
              </div>
              {!next && !sent && <Icon name="chevron" size={16} color="var(--text-mute)" style={{ flexShrink: 0 }} />}
            </ListRow>
          );
        })}
      </ListCard>
      {rows.length > SHOWN && !all && (
        <button onClick={() => setAll(true)} style={{ display: 'block', minHeight: 44, margin: '4px auto 0', padding: '0 14px', border: 0, background: 'none', color: 'var(--text-dim)', fontSize: 13, fontWeight: 700 }}>
          Показать все · {rows.length}
        </button>
      )}
    </>
  );
}
