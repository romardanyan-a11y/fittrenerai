import { useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { create } from 'zustand';
import { storageGet, storageSet } from '../lib/storage.js';
import { haptics } from '../platform/telegram.js';

/**
 * Экскурсия по приложению после анкеты: по очереди подсвечиваем кнопки и говорим, зачем
 * они. Цель шага — элемент с `data-tour="…"`; не нашёлся (вкладки нет у этой роли) —
 * шаг пропускаем, а шаг без цели показываем карточкой по центру. Один раз на устройстве;
 * повторить — «Я → Как пользоваться приложением».
 */

export interface TourStep {
  /** значение data-tour у элемента; null — карточка по центру без подсветки */
  target: string | null;
  title: string;
  text: string;
}

const KEY = (kind: string) => `fit.tour.${kind}.v1`;

export const useTour = create<{ kind: string | null; start: (kind: string) => void; stop: () => void }>((set) => ({
  kind: null,
  start: (kind) => set({ kind }),
  stop: () => set({ kind: null }),
}));

export function tourSeen(kind: string): boolean {
  return storageGet(KEY(kind)) === '1';
}
export function markTourSeen(kind: string) {
  storageSet(KEY(kind), '1');
}

// без вводного шага «за полминуты покажу»: обещание не сходилось с десятью шагами (разбор
// Impeccable 05.10) — экскурсия сразу показывает главное, «N из M» и «Пропустить» на каждом шаге
export const CLIENT_TOUR = (isSelf: boolean): TourStep[] => [
  { target: 'today-hero', title: 'Тренировка дня', text: 'Здесь — что делать сегодня. Тап — и увидишь упражнения с весами, а потом начнёшь.' },
  { target: 'tab-plus', title: 'Добавить', text: 'Красная кнопка — всё, что записываешь: тренировка дня, другая тренировка, еда, вес, самочувствие, фото. Во время тренировки на ней таймер — тап вернёт в неё.' },
  { target: 'tab-/me/program', title: 'План', text: 'Вся программа по неделям. Нет тренажёра — замени упражнение, вес пересчитается сам.' },
  { target: 'tab-/me/nutrition', title: 'Питание', text: 'Сфотографируй тарелку — посчитаю калории и белок. Фото можно слать и прямо в чат бота.' },
  { target: 'tab-/me/progress', title: 'Прогресс', text: 'Рабочие веса, вес тела и рекорды — видно, что растёт и с какой скоростью.' },
  { target: 'habits', title: 'Режим дня', text: 'Сон, белок, вода, шаги — отмечай каждый день: от них зависит восстановление.' },
  ...(isSelf ? [{ target: 'coach-ask', title: 'Спросить ИИ-тренера', text: 'ИИ-тренер отвечает по твоим данным: какой вес ставить, чем заменить упражнение, что съесть.' }] : []),
  { target: 'avatar', title: 'Профиль', text: isSelf ? 'Анкета, оформление, подключение тренера — здесь. И эту экскурсию можно повторить.' : 'Анкета, твой тренер, оформление — здесь. И эту экскурсию можно повторить.' },
  { target: null, title: 'Готово!', text: 'Главное сделано: программа ждёт. Удачной первой тренировки!' },
];

export const COACH_TOUR: TourStep[] = [
  { target: 'tab-/today', title: 'Сегодня', text: 'Кто записан, у кого плохое самочувствие, кто давно не был и у кого кончается пакет — весь день одним экраном.' },
  { target: 'coach-rings', title: 'День и неделя', text: 'Зелёный день — всё проведено, красный — сегодня, число — сколько записей. Тап по дню — расписание, по плиткам — «Мой бизнес».' },
  { target: 'coach-next', title: 'Ближайшая тренировка', text: 'Кто, во сколько и подтвердил ли клиент в боте. «Начать тренировку» — и вы в зале.' },
  { target: 'tab-/clients', title: 'Клиенты', text: 'Карточки клиентов: программа, прогресс, питание, заметки. Здесь же — пригласить клиента по ссылке или короткому коду.' },
  { target: 'tab-plus', title: 'Быстрые действия', text: 'Начать тренировку, записать клиента, добавить клиента, рассылка — с любой вкладки. Во время тренировки на кнопке таймер — тап вернёт в неё.' },
  { target: 'tab-/schedule', title: 'Расписание', text: 'Неделя по дням: тап по дню — кто записан. «+» — записать клиента. Клиенты могут записываться и сами.' },
  { target: 'tab-/profile', title: 'Я', text: 'Тариф, аналитика, база упражнений и оформление. Экскурсию можно повторить здесь.' },
  { target: null, title: 'Готово!', text: 'Начните с приглашения первого клиента — вкладка «Клиенты».' },
];

const PAD = 8;

/** Подсветка и подсказка для текущего шага. */
export function Tour({ kind, steps, onDone }: { kind: string; steps: TourStep[]; onDone: () => void }) {
  // шаги, чьей цели нет на экране (другая роль, скрытая карточка), выкидываем сразу
  const [list] = useState(() => steps.filter((s) => !s.target || document.querySelector(`[data-tour="${s.target}"]`)));
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const step = list[i];

  const measure = useCallback(() => {
    if (!step?.target) { setRect(null); return; }
    const el = document.querySelector(`[data-tour="${step.target}"]`);
    setRect(el ? el.getBoundingClientRect() : null);
  }, [step]);

  useLayoutEffect(() => {
    if (!step?.target) { setRect(null); return; }
    const el = document.querySelector(`[data-tour="${step.target}"]`) as HTMLElement | null;
    if (!el) { setRect(null); return; }
    // нижние вкладки и так на экране; карточку со страницы — докручиваем в середину
    const fixed = getComputedStyle(el.closest('nav') ?? el).position === 'fixed';
    if (!fixed) el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const t = window.setTimeout(measure, fixed ? 0 : 380);
    return () => window.clearTimeout(t);
  }, [step, measure]);

  useEffect(() => {
    window.addEventListener('resize', measure);
    window.addEventListener('scroll', measure, true);
    return () => { window.removeEventListener('resize', measure); window.removeEventListener('scroll', measure, true); };
  }, [measure]);

  // «видел» — сразу, как экскурсия началась: закрыл приложение на середине — снова не начнётся
  // (раньше отметка ставилась только в конце, и экскурсия шла на каждом заходе, 19.10.2026)
  useEffect(() => { markTourSeen(kind); }, [kind]);
  const finish = useCallback(() => {
    markTourSeen(kind);
    onDone();
  }, [kind, onDone]);

  if (!step) return null;
  const last = i === list.length - 1;
  const next = () => { haptics.selection(); if (last) finish(); else setI((n) => n + 1); };

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cardW = Math.min(340, vw - 32);
  const hole = rect ? { x: rect.left - PAD, y: rect.top - PAD, w: rect.width + PAD * 2, h: rect.height + PAD * 2 } : null;
  // подсказка — под подсветкой, если снизу есть место, иначе над ней
  const below = hole ? hole.y + hole.h + 190 < vh : true;
  const cardTop = hole ? (below ? hole.y + hole.h + 12 : Math.max(12, hole.y - 12)) : vh / 2;
  const cardLeft = hole ? Math.min(Math.max(16, hole.x + hole.w / 2 - cardW / 2), vw - cardW - 16) : (vw - cardW) / 2;

  return createPortal(
    <div role="dialog" aria-label={`Экскурсия: ${step.title}`} style={{ position: 'fixed', inset: 0, zIndex: 1000 }}>
      {/* затемнение с «окном» над целью: тень на весь экран вокруг прямоугольника */}
      {hole ? (
        <div
          aria-hidden
          style={{
            position: 'fixed', left: hole.x, top: hole.y, width: hole.w, height: hole.h, borderRadius: 18,
            boxShadow: '0 0 0 9999px rgba(0,0,0,.72)', outline: '2px solid rgba(255,255,255,.85)', outlineOffset: 2,
            transition: 'all .3s var(--ease-out)', pointerEvents: 'none',
          }}
        />
      ) : (
        <div aria-hidden style={{ position: 'fixed', inset: 0, background: 'rgba(0,0,0,.72)' }} />
      )}
      <div
        key={i}
        style={{
          position: 'fixed', left: cardLeft, top: cardTop, width: cardW,
          transform: hole ? (below ? 'none' : 'translateY(-100%)') : 'translateY(-50%)',
          padding: 16, borderRadius: 20, background: 'var(--surface)', color: 'var(--text)',
          boxShadow: '0 12px 40px rgba(0,0,0,.35)', animation: 'rise-in .25s var(--ease-out)',
        }}
      >
        <div style={{ fontSize: 12, color: 'var(--text-mute)', fontWeight: 600 }}>{i + 1} из {list.length}</div>
        <div className="display" style={{ fontSize: 18, fontWeight: 700, margin: '4px 0 6px' }}>{step.title}</div>
        <div style={{ fontSize: 14, lineHeight: 1.45, color: 'var(--text-dim)' }}>{step.text}</div>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginTop: 14, gap: 10 }}>
          {!last ? (
            <button onClick={finish} style={{ minHeight: 44, padding: '0 6px', border: 0, background: 'none', color: 'var(--text-mute)', fontSize: 14, fontWeight: 600 }}>
              Пропустить
            </button>
          ) : <span />}
          <button
            onClick={next}
            // главная кнопка — красной таблеткой, как «Дальше» в анкете (была чёрной: два вида одной кнопки)
            style={{ minHeight: 44, padding: '0 20px', borderRadius: 999, border: 0, background: 'var(--volt)', color: 'var(--volt-ink)', fontSize: 15, fontWeight: 800 }}
          >
            {last ? 'Начнём' : 'Дальше'}
          </button>
        </div>
      </div>
    </div>,
    document.body,
  );
}
