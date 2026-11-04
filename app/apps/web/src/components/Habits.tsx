import type React from 'react';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { HABITS, HABIT_TEMPLATES, SUPPLEMENT_INFO, activeHabits, habitTitle, type HabitDef, type HabitsConfig } from '@fit/shared/data';
import { toInformal } from '@fit/domain';
import { api } from '../api/index.js';
import type { HabitsState } from '../api/types.js';
import { useApp } from '../store/app.js';
import { haptics } from '../platform/telegram.js';
import { errorText } from '../lib/errors.js';
import { Card, Sheet, ListCard, ListRow, Switch, textFieldStyle, Button } from './ui.js';
import { Icon } from './Icon.js';
import { habitIcon } from '../lib/habitIcons.js';
import { burstAtPointer } from '../lib/fx.js';

/**
 * «Режим дня» — привычки пузырьками, как в «Роме»: тап — отметить за сегодня,
 * долгое нажатие — «почему это важно» с исследованиями. Возвращаться в приложение
 * каждый день хочется, когда есть что отметить каждый день, а не только в дни
 * тренировок.
 */

type Item = { id: string; title: string; short: string; emoji: string; color: string; def?: HabitDef };

/** Знак привычки: у стандартных и готовых — значок набора (lib/habitIcons.ts), эмодзи — только выбранный человеком. */
function HabitMark({ id, emoji, size }: { id: string; emoji: string; size: number }) {
  const icon = habitIcon(id, emoji);
  return icon
    ? <Icon name={icon} size={size} strokeWidth={1.9} />
    : <span aria-hidden style={{ fontSize: size * 0.85, lineHeight: 1 }}>{emoji}</span>;
}

export function habitItems(state: HabitsState | undefined, weightKg: number | null | undefined, heightCm?: number | null): Item[] {
  return activeHabits(state?.config).map((a) => (a.def
    ? { id: a.id, title: habitTitle(a.def, weightKg, heightCm), short: a.def.short, emoji: a.def.emoji, color: a.def.color, def: a.def }
    : { id: a.id, title: a.custom!.title, short: a.custom!.title, emoji: a.custom!.emoji, color: '#7E878F' }));
}

/** Доля отмеченных сегодня, 0–100 (для кольца «Режим дня» на главной). */
/** Сколько привычек отмечено сегодня из скольких — как «Режим дня 3/5»; null — привычек нет. */
export function habitsCount(state: HabitsState | undefined): { done: number; total: number } | null {
  if (!state) return null;
  const items = activeHabits(state.config);
  if (!items.length) return null;
  const done = new Set(state.days[state.today] ?? []);
  return { done: items.filter((i) => done.has(i.id)).length, total: items.length };
}

const addDays = (d: string, n: number) => new Date(Date.parse(`${d}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

function streakOf(state: HabitsState, id: string): number {
  let d = state.today;
  if (!(state.days[d] ?? []).includes(id)) d = addDays(d, -1);
  let n = 0;
  while ((state.days[d] ?? []).includes(id) && n < 60) { n += 1; d = addDays(d, -1); }
  return n;
}

export function HabitsCard({ clientId, weightKg, heightCm }: { clientId: string; weightKg: number | null | undefined; heightCm?: number | null }) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const { data: state } = useQuery({ queryKey: ['habits', clientId], queryFn: () => api.getHabits(clientId) });
  const [guide, setGuide] = useState<Item | null>(null);
  const [config, setConfig] = useState(false);
  const [popped, setPopped] = useState<string | null>(null);
  const press = useRef<{ t: ReturnType<typeof setTimeout> | null; fired: boolean }>({ t: null, fired: false });

  if (!state) return null;
  const items = habitItems(state, weightKg, heightCm);
  const done = new Set(state.days[state.today] ?? []);
  const n = items.filter((i) => done.has(i.id)).length;

  // привычки не выбраны (при первом входе взял «пока без») — приглашение выбрать
  if (!items.length) {
    return (
      <>
        <Card style={{ marginTop: 12, display: 'flex', alignItems: 'center', gap: 12 }}>
          <span aria-hidden style={{ width: 44, height: 44, borderRadius: 14, flexShrink: 0, display: 'grid', placeItems: 'center', background: 'var(--surface-2)', color: 'var(--text-dim)' }}><Icon name="target" size={20} /></span>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 650, fontSize: 15 }}>Режим дня</div>
            <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.4 }}>Выбери привычки, которые берёшь в работу: сон, белок, вода или свои</div>
          </div>
          <Button variant="surface" onClick={() => setConfig(true)} style={{ minHeight: 40, padding: '0 12px', flexShrink: 0, fontSize: 14 }}>Выбрать</Button>
        </Card>
        {createPortal(
          <Sheet local open={config} onClose={() => setConfig(false)} title="Что отмечать каждый день">
            <HabitsConfigEditor clientId={clientId} state={state} weightKg={weightKg} heightCm={heightCm} />
          </Sheet>,
          document.body,
        )}
      </>
    );
  }

  async function toggle(it: Item) {
    const on = !done.has(it.id);
    haptics.impact(on ? 'light' : 'soft');
    // сразу на экране, запрос — следом: отметка не должна «думать»
    const next = new Set(done);
    if (on) next.add(it.id); else next.delete(it.id);
    qc.setQueryData<HabitsState>(['habits', clientId], (prev) => (prev ? { ...prev, days: { ...prev.days, [prev.today]: [...next] } } : prev));
    if (on) { setPopped(it.id); setTimeout(() => setPopped(null), 600); burstAtPointer({ colors: ['#2e9e5b', '#f0b429', '#ffffff', '#3d7bef'], count: 14, spread: 56 }); }
    if (on && items.every((i) => next.has(i.id))) { haptics.success(); toast('Все привычки на сегодня выполнены'); }
    try {
      await api.toggleHabit(clientId, it.id, on);
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    }
    void qc.invalidateQueries({ queryKey: ['habits', clientId] });
    // сон, белок, вода ускоряют восстановление — карта тела пересчитывается
    void qc.invalidateQueries({ queryKey: ['readiness', clientId] });
    // отмеченная привычка держит серию активных дней
    void qc.invalidateQueries({ queryKey: ['gamification', clientId] });
  }

  const startPress = (it: Item) => {
    press.current.fired = false;
    press.current.t = setTimeout(() => { press.current.fired = true; haptics.impact('medium'); setGuide(it); }, 480);
  };
  const endPress = () => { if (press.current.t) clearTimeout(press.current.t); };

  return (
    <>
      <Card style={{ marginTop: 12 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10, marginBottom: 12 }}>
          <div style={{ minWidth: 0 }}>
            <h3 style={{ margin: '0 0 2px', fontSize: 17 }}>Добавки и режим</h3>
            <p style={{ margin: 0, fontSize: 14, color: 'var(--text-mute)' }}>Сон, белок и вода ускоряют восстановление</p>
          </div>
          {/* «3/5» — уже в плитке «Привычки» в «Неделе»; здесь — полоса ниже (разбор 08.10.2026) */}
        </div>
        {/* полоса «сколько из скольки» — зелёным, как отмеченные привычки (цвет — 06.10.2026) */}
        <div role="img" aria-label={`Отмечено ${n} из ${items.length}`} style={{ height: 6, borderRadius: 3, background: 'var(--surface-2)', overflow: 'hidden', margin: '-2px 0 12px' }}>
          <i style={{ display: 'block', height: '100%', borderRadius: 3, width: '100%', background: 'var(--plate-green)', transform: `scaleX(${items.length ? n / items.length : 0})`, transformOrigin: '0 50%', transition: 'transform .6s var(--ease-out)' }} />
        </div>
        {/* пять пузырьков помещаются в строку на обычном телефоне; больше — ряд листается */}
        {/* пять пузырьков помещаются и на 320 px: пузырёк сжимается до 48 px (было — 58 px, и
            «Без алкоголя» уезжало за край); шестой и дальше — ряд листается */}
        <div style={{ display: 'flex', gap: 4, overflowX: 'auto', scrollbarWidth: 'none', margin: '0 -16px', padding: '6px 16px 4px' }}>
          {items.map((it) => {
            const on = done.has(it.id);
            return (
              <button
                key={it.id}
                aria-pressed={on}
                aria-label={`${it.title}${on ? ' — отмечено' : ''}. Долгое нажатие — почему это важно`}
                onPointerDown={() => startPress(it)}
                onPointerUp={endPress}
                onPointerLeave={endPress}
                onContextMenu={(e) => e.preventDefault()}
                onClick={() => { if (!press.current.fired) void toggle(it); }}
                style={{ flex: '1 0 48px', maxWidth: 76, border: 0, background: 'transparent', display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 7, padding: 0, userSelect: 'none', WebkitUserSelect: 'none' }}
              >
                {/* не отмечено — светлый круг, отмечено — зелёный круг с белым знаком и галочкой
                    (макет главной из ChatGPT владельца, 06.10.2026); без градиентов и ореола */}
                <span
                  style={{
                    position: 'relative', width: '100%', maxWidth: 56, aspectRatio: '1', borderRadius: 999, display: 'grid', placeItems: 'center', fontSize: 24,
                    // отмеченная — объёмный зелёный шар с кольцом и мягким свечением (как в «Роме»)
                    background: on ? 'radial-gradient(circle at 32% 26%, color-mix(in srgb, var(--plate-green) 55%, #fff), var(--plate-green) 70%)' : 'var(--surface-2)',
                    boxShadow: on ? '0 0 0 3px var(--surface), 0 0 0 5px var(--plate-green), 0 8px 18px color-mix(in srgb, var(--plate-green) 38%, transparent)' : undefined,
                    color: on ? '#fff' : 'var(--text-dim)',
                    transition: 'transform .35s var(--ease-quick), background .25s, color .25s, box-shadow .3s',
                    animation: popped === it.id ? 'badge-pop .6s var(--ease-quick)' : undefined,
                  }}
                >
                  <HabitMark id={it.id} emoji={it.emoji} size={24} />
                  <span
                    aria-hidden
                    style={{
                      position: 'absolute', right: -2, bottom: -2, width: 22, height: 22, borderRadius: 999, background: 'var(--hero-green)', color: '#fff',
                      display: 'grid', placeItems: 'center', boxShadow: '0 0 0 2.5px var(--surface)',
                      transform: on ? 'scale(1)' : 'scale(0)', transition: 'transform .35s var(--ease-quick)',
                    }}
                  >
                    <Icon name="check" size={12} strokeWidth={3} />
                  </span>
                </span>
                <span style={{ fontSize: 13, fontWeight: 600, color: on ? 'var(--text)' : 'var(--text-mute)', textAlign: 'center', lineHeight: 1.2 }}>{it.short}</span>
              </button>
            );
          })}
        </div>
        <div style={{ display: 'flex', gap: 16, marginTop: 8 }}>
          <button onClick={() => setGuide(items.find((i) => i.def) ?? null)} style={linkBtn}>
            Почему это важно <Icon name="chevron" size={14} strokeWidth={2.4} />
          </button>
          {/* серой тушью, а не бледной: бледная подчёркнутая ссылка читалась выключенной */}
          <button onClick={() => setConfig(true)} style={{ ...linkBtn, color: 'var(--text-dim)' }}>Добавить или убрать</button>
        </div>
      </Card>

      {createPortal(
        <Sheet local open={guide != null} onClose={() => setGuide(null)} title={guide?.title}>
          {guide && <HabitGuide item={guide} state={state} all={items} onPick={setGuide} />}
        </Sheet>,
        document.body,
      )}
      {createPortal(
        <Sheet local open={config} onClose={() => setConfig(false)} title="Что отмечать каждый день">
          <HabitsConfigEditor clientId={clientId} state={state} weightKg={weightKg} heightCm={heightCm} />
        </Sheet>,
        document.body,
      )}
    </>
  );
}

/** «Почему это важно»: зачем, что показывают исследования, как делать, и неделя отметок. */
function HabitGuide({ item, state, all, onPick }: { item: Item; state: HabitsState; all: Item[]; onPick: (it: Item) => void }) {
  const streak = streakOf(state, item.id);
  const week = Array.from({ length: 7 }, (_, i) => addDays(state.today, i - 6));
  return (
    <div>
      {/* переключатель между привычками — чтобы прочитать про все подряд */}
      <div style={{ display: 'flex', gap: 6, overflowX: 'auto', scrollbarWidth: 'none', margin: '0 0 12px' }}>
        {all.filter((i) => i.def).map((i) => (
          <button
            key={i.id}
            onClick={() => onPick(i)}
            aria-pressed={i.id === item.id}
            style={{ flex: '0 0 auto', display: 'inline-flex', alignItems: 'center', gap: 6, height: 44, padding: '0 14px', borderRadius: 999, border: 0, fontSize: 14, fontWeight: i.id === item.id ? 700 : 600, background: i.id === item.id ? 'var(--surface)' : 'var(--surface-2)', color: i.id === item.id ? 'var(--text)' : 'var(--text-dim)', boxShadow: i.id === item.id ? 'inset 0 0 0 1.5px var(--text)' : undefined }}
          >
            <HabitMark id={i.id} emoji={i.emoji} size={15} /> {i.short}
          </button>
        ))}
      </div>
      <div style={{ background: 'var(--surface)', borderRadius: 20, padding: '14px 16px' }}>
        <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
          <span style={{ width: 46, height: 46, borderRadius: 14, background: 'var(--surface-2)', color: 'var(--text)', display: 'grid', placeItems: 'center', flexShrink: 0 }}><HabitMark id={item.id} emoji={item.emoji} size={24} /></span>
          <div>
            <b style={{ display: 'block', fontSize: 16, marginBottom: 3 }}>{item.title}</b>
            <span style={{ fontSize: 14, color: streak > 0 ? 'var(--ready)' : 'var(--text-mute)', fontWeight: 600 }}>
              {streak > 0 ? `${streak} ${streak === 1 ? 'день' : streak < 5 ? 'дня' : 'дней'} подряд` : 'сегодня ещё не отмечено'}
            </span>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 4, marginTop: 12 }} aria-label="Последние 7 дней">
          {/* отмеченный день — зелёным, как отмеченная привычка на главной; сегодня — кольцом, как в «Неделе»:
              не отмечено — красным, отмечено — зелёным */}
          {week.map((d) => {
            const done = (state.days[d] ?? []).includes(item.id);
            return <i key={d} style={{ flex: 1, height: 9, borderRadius: 3, background: done ? 'var(--plate-green)' : 'var(--surface-2)', boxShadow: d === state.today ? `0 0 0 1.5px ${done ? 'var(--plate-green)' : 'var(--plate-red)'}` : undefined }} />;
          })}
        </div>
        {item.def ? (
          <>
            <p style={para}>{item.def.why}</p>
            <p style={{ ...para, color: 'var(--text-dim)' }}><b style={{ color: 'var(--text)' }}>Исследования.</b> {item.def.evidence}</p>
            <p style={para}><b>Как.</b> {item.def.how}</p>
          </>
        ) : SUPPLEMENT_INFO[item.id] ? (
          // справка о добавке (таск 08): зачем, что известно честно и как принимать — без обещаний лечения
          <>
            <p style={para}>{toInformal(SUPPLEMENT_INFO[item.id]!.why)}</p>
            <p style={{ ...para, color: 'var(--text-dim)' }}><b style={{ color: 'var(--text)' }}>Что известно.</b> {toInformal(SUPPLEMENT_INFO[item.id]!.known)}</p>
            <p style={para}><b>Как.</b> {toInformal(SUPPLEMENT_INFO[item.id]!.how)}</p>
            <p style={{ ...para, color: 'var(--text-mute)' }}>Это общая справка, не рекомендация врача. При болезнях и приёме лекарств сначала спроси врача.</p>
          </>
        ) : (
          <p style={{ ...para, color: 'var(--text-mute)' }}>Своя привычка — отмечай её каждый день, чтобы держать серию.</p>
        )}
      </div>
    </div>
  );
}

/** Какие привычки включены + своя привычка. */
function HabitsConfigEditor({ clientId, state, weightKg, heightCm }: { clientId: string; state: HabitsState; weightKg: number | null | undefined; heightCm?: number | null }) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const [title, setTitle] = useState('');
  const cfg = state.config;
  const isOn = (h: HabitDef) => (h.defaultOn ? !cfg.off.includes(h.id) : cfg.on.includes(h.id));

  async function save(next: HabitsConfig) {
    qc.setQueryData<HabitsState>(['habits', clientId], (prev) => (prev ? { ...prev, config: next } : prev));
    try {
      await api.setHabitsConfig(clientId, next);
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    }
    void qc.invalidateQueries({ queryKey: ['habits', clientId] });
  }

  function setStd(h: HabitDef, on: boolean) {
    const off = new Set(cfg.off); const onSet = new Set(cfg.on);
    if (h.defaultOn) { if (on) off.delete(h.id); else off.add(h.id); } else { if (on) onSet.add(h.id); else onSet.delete(h.id); }
    void save({ ...cfg, off: [...off], on: [...onSet] });
  }

  function addCustom() {
    const t = title.trim().slice(0, 40);
    if (!t) return;
    if (cfg.custom.length >= 8) { toast('Своих привычек — до восьми'); return; }
    const id = `custom_${Math.random().toString(36).slice(2, 10)}`;
    void save({ ...cfg, custom: [...cfg.custom, { id, title: t, emoji: '✅' }] });
    setTitle('');
  }

  return (
    <div>
      <p style={{ margin: '-4px 0 10px', fontSize: 14, color: 'var(--text-mute)' }}>Включи нужные или добавь свою.</p>
      <ListCard style={{ background: 'var(--surface-2)' }}>
        {HABITS.map((h, i) => (
          <ListRow key={h.id} first={i === 0}>
            <span style={{ width: 28, display: 'grid', placeItems: 'center', flexShrink: 0, color: 'var(--text)' }}><HabitMark id={h.id} emoji={h.emoji} size={20} /></span>
            <span style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: 14 }}>{habitTitle(h, weightKg, heightCm)}</span>
            <Switch stretch label={habitTitle(h, weightKg, heightCm)} on={isOn(h)} onChange={(v) => setStd(h, v)} />
          </ListRow>
        ))}
        {cfg.custom.map((c) => (
          <ListRow key={c.id}>
            <span style={{ width: 28, display: 'grid', placeItems: 'center', flexShrink: 0, color: 'var(--text)' }}><HabitMark id={c.id} emoji={c.emoji} size={20} /></span>
            <span style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: 14 }}>{c.title}</span>
            <button onClick={() => void save({ ...cfg, custom: cfg.custom.filter((x) => x.id !== c.id) })} style={{ ...linkBtn, color: 'var(--fatigued)' }}>Удалить</button>
          </ListRow>
        ))}
      </ListCard>
      {/* готовые шаблоны — добавить одним касанием */}
      {HABIT_TEMPLATES.some((t) => !cfg.custom.some((c) => c.id === t.id)) && (
        <>
          <div style={{ fontSize: 14, color: 'var(--text-mute)', margin: '16px 0 8px 2px' }}>Добавки и привычки: добавить</div>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {HABIT_TEMPLATES.filter((t) => !cfg.custom.some((c) => c.id === t.id)).map((t) => (
              <button
                key={t.id}
                onClick={() => {
                  if (cfg.custom.length >= 8) { toast('Своих привычек — до восьми'); return; }
                  haptics.selection();
                  void save({ ...cfg, custom: [...cfg.custom, t] });
                }}
                aria-label={`Добавить привычку «${t.title}»`}
                style={{ display: 'inline-flex', alignItems: 'center', gap: 6, minHeight: 38, padding: '0 12px', borderRadius: 999, border: '1px dashed var(--line)', background: 'transparent', color: 'var(--text)', fontSize: 14, fontWeight: 600 }}
              >
                {/* «+» и название: значок привычки появится, когда её добавят — два значка подряд рябили */}
                <Icon name="plus" size={13} strokeWidth={2.4} />
                {t.title}
              </button>
            ))}
          </div>
        </>
      )}
      <label htmlFor="habit-new" style={{ display: 'block', fontSize: 14, color: 'var(--text-mute)', margin: '16px 0 6px 2px' }}>Своя привычка</label>
      <div style={{ display: 'flex', gap: 8 }}>
        <input
          id="habit-new"
          value={title}
          maxLength={40}
          onChange={(e) => setTitle(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') addCustom(); }}
          placeholder="Например: без сладкого"
          style={{ ...textFieldStyle, flex: 1, minWidth: 0 }}
        />
        <Button onClick={addCustom} disabled={!title.trim()}>Добавить</Button>
      </div>
    </div>
  );
}

// цель 44 px (было 30): ссылки под привычками и «Удалить» у своей привычки нажимают на ходу
const linkBtn: React.CSSProperties = { display: 'inline-flex', alignItems: 'center', gap: 2, border: 0, background: 'transparent', color: 'var(--text)', fontWeight: 600, fontSize: 14, minHeight: 44, padding: '0', margin: '-7px 0', textDecoration: 'underline', textUnderlineOffset: 3 };
const para: React.CSSProperties = { fontSize: 14, margin: '10px 0 0', lineHeight: 1.5 };
