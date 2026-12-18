import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { haptics } from '../platform/telegram.js';
import { useWorkout } from '../store/workout.js';
import { useOverlay } from '../store/ui.js';
import { useTransitionNav } from '../lib/transitions.js';
import { Icon, type IconName } from './Icon.js';
import { useEscLayer } from './ui.js';
import { useApp, useIsSelf } from '../store/app.js';
import { useDesktop } from '../lib/desktop.js';

type Tab = { path: string; icon: IconName; label: string };
/** Пункт меню красной кнопки: что добавить / начать. */
type AddItem = { key: string; icon: IconName; label: string; hint: string; run: () => void; main?: boolean };

/**
 * Корневые вкладки тренера (выбор владельца, сентябрь 2026): первым — «Сегодня», день
 * тренера одним экраном. «База» упражнений ушла в «Я» и в сборку тренировки: ради
 * справочника отдельная вкладка не нужна.
 */
export const TABS: Tab[] = [
  { path: '/today', icon: 'sun', label: 'Сегодня' },
  { path: '/clients', icon: 'users', label: 'Клиенты' },
  { path: '/schedule', icon: 'calendar', label: 'Расписание' },
  { path: '/profile', icon: 'user', label: 'Я' },
];

/**
 * Вкладки клиента — столько же, сколько у тренера, чтобы панель не была
 * кривой (при двух вкладках активная растягивалась на пол-экрана). Программа
 * и «Я» вынесены с главной: там был один бесконечный список всего подряд.
 */
export const CLIENT_TABS: Tab[] = [
  // как в «Роме» (выбор владельца): «Прогресс» — вкладкой, а не строкой в «Я»;
  // база упражнений — внутри «Плана». «Питание» — вкладкой (сентябрь 2026), а «Я»
  // переехал в аватарку на «Сегодня»: шестая вкладка на узком телефоне не влезает
  { path: '/me', icon: 'stack', label: 'Сегодня' },
  { path: '/me/program', icon: 'calendar', label: 'План' },
  { path: '/me/nutrition', icon: 'utensils', label: 'Питание' },
  { path: '/me/progress', icon: 'bars', label: 'Прогресс' },
];

/** Демо-карточка для превью тренера «глазами клиента» — та же, что на главной клиента. */
export const PREVIEW_CLIENT_ID = 'cl_anna';

export function isTabRoute(pathname: string): boolean {
  return TABS.some((t) => t.path === pathname) || CLIENT_TABS.some((t) => t.path === pathname);
}

/** 12:05, а после часа — 1:12:05: «617:29» минутами читалось как поломка. */
function clock(sec: number): string {
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  const ss = String(s).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

/**
 * Что можно «добавить» одним касанием — меню красной кнопки дока и кнопки «Добавить»
 * в боковом меню на компьютере (SideNav): один список на оба места.
 */
export function useAddItems(forClient: boolean, clientId: string): AddItem[] {
  const isSelf = useIsSelf();
  const go = useTransitionNav();
  const show = useOverlay((s) => s.show);
  // подписи — что человек сделает, а не названия разделов; главное — первым и красным.
  // У клиента «Тренировки дня» здесь нет: она повторяла карточку дня на главной, а меню было
  // на шесть пунктов (разбор глазами клиента 08.10.2026) — тренировка начинается с карточки
  return forClient
    ? [
        { key: 'other', icon: 'dumbbell', label: 'Другая тренировка', hint: 'собрать, с ИИ или повторить', run: () => show('newWorkout', { clientId }) },
        { key: 'food', icon: 'utensils', label: 'Записать еду', hint: 'фото, словами или с этикетки', run: () => go('/me/nutrition?log=1', 'tab') },
        { key: 'weight', icon: 'scale', label: 'Вес и замеры', hint: 'взвешивание, талия, грудь', run: () => show('measure', { clientId }) },
        { key: 'checkin', icon: 'bolt', label: 'Самочувствие', hint: 'сон, мышцы, энергия', run: () => go('/me?checkin=1', 'tab') },
        { key: 'photo', icon: 'camera', label: 'Фото прогресса', hint: 'спереди, сбоку, сзади', run: () => show('photos', { clientId }) },
        // ИИ-тренер переехал сюда с главной (облик «Воздух», 19.10.2026): у клиента тренера — живой тренер
        ...(isSelf ? [{ key: 'ask', icon: 'sparkles' as IconName, label: 'Спросить ИИ-тренера', hint: 'вес, замена, питание', run: () => show('coach', { clientId }) }] : []),
      ]
    : [
        { key: 'start', icon: 'play', label: 'Начать тренировку', hint: 'выбрать клиента', main: true, run: () => show('quickStart') },
        { key: 'book', icon: 'calendar', label: 'Записать клиента', hint: 'на день и время', run: () => go('/schedule?book=1', 'tab') },
        { key: 'invite', icon: 'users', label: 'Добавить клиента', hint: 'ссылка-приглашение', run: () => show('invite') },
        { key: 'broadcast', icon: 'megaphone', label: 'Рассылка', hint: 'сообщение всем клиентам', run: () => show('broadcast') },
      ];
}

/** Своя карточка клиента для меню «добавить»: пока не пришла (нет связи) — пусто. */
export function useAddClientId(forClient: boolean): string {
  // тот же запрос, что useMyClient; в превью «глазами клиента» — демо-карточка
  const { data: me } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient(), enabled: forClient });
  return me?.id ?? (me === null ? PREVIEW_CLIENT_ID : '');
}

/**
 * Нижняя навигация — док, как в приложении владельца «Молитва» (октябрь 2026): слева
 * плавающая «таблетка» с вкладками, справа отдельная круглая красная кнопка. Цвета —
 * облика «Мел и гриф»: таблетка чёрного железа, активная вкладка на белой подложке с
 * красной иконкой, кнопка — красный блина.
 *
 * Красная кнопка — «добавить», как в ONLYFITS (просьба владельца 05.10.2026): тап раскрывает
 * над ней список — тренировка дня, другая тренировка, еда, вес, самочувствие, фото (у тренера —
 * начать тренировку, записать клиента, добавить клиента, рассылка). Всё «записать» — в одном
 * месте под большим пальцем, а не по разным вкладкам.
 *
 * Пока тренировка идёт, кнопка — не меню, а возврат в неё: в ней бегущее время и кольцо
 * прогресса подходов (тренер может уйти в расписание и вернуться одним тапом).
 */
export function TabBar({ forClient = false }: { forClient?: boolean } = {}) {
  // до раннего выхода ниже: хуки — в одном порядке на каждом рендере
  const go = useTransitionNav();
  const desk = useDesktop();
  const { pathname } = useLocation();
  const workout = useWorkout((s) => s.workout);
  const elapsed = useWorkout((s) => s.elapsedSec);
  // перезапускает анимацию нажатия через key: без идущей тренировки тап должен ощущаться
  const [pressBump, setPressBump] = useState(0);
  const [menu, setMenu] = useState(false);
  // пока карточка не пришла (нет связи) — пусто, меню «+» в это время не открываем
  const clientId = useAddClientId(forClient);
  const items = useAddItems(forClient, clientId);
  const firstItemRef = useRef<HTMLButtonElement | null>(null);
  // открыли с клавиатуры (у нажатия Enter/пробелом detail = 0) — фокус на первый пункт;
  // пальцем — без фокуса, иначе на пункте висела бы красная рамка
  const byKeyboard = useRef(false);
  useEscLayer(menu, () => setMenu(false));
  // сменили вкладку или началась тренировка — меню закрывается само
  useEffect(() => { setMenu(false); }, [pathname, workout?.id]);
  useEffect(() => { if (menu && byKeyboard.current) firstItemRef.current?.focus({ preventScroll: true }); }, [menu]);
  // на компьютере вместо дока — боковое меню (SideNav)
  if (desk || !isTabRoute(pathname)) return null;

  const active = !!workout;
  const tabs = forClient ? CLIENT_TABS : TABS;
  const sets = workout ? workout.exercises.flatMap((e) => e.sets) : [];
  const progress = sets.length ? sets.filter((st) => st.done).length / sets.length : 0;

  const pick = (fn: () => void) => () => { haptics.selection(); setMenu(false); fn(); };

  return (
    <>
      {/* затемнение под меню: тап мимо — закрыть */}
      {menu && <div className="add-scrim" onClick={() => setMenu(false)} aria-hidden />}
      <nav className="dock" aria-label="Разделы">
        {menu && (
          <div className="add-menu" role="menu" aria-label={forClient ? 'Что добавить' : 'Быстрые действия'}>
            {items.map((it, i) => (
              <button
                key={it.key}
                ref={i === 0 ? firstItemRef : undefined}
                role="menuitem"
                className={it.main ? 'add-item main' : 'add-item'}
                // главное — ближе всех к пальцу (столбик снизу вверх), и появляется первым
                style={{ animationDelay: `${i * 28}ms` }}
                onClick={pick(it.run)}
              >
                <span className="add-item-text">
                  <span className="add-item-label">{it.label}</span>
                  <span className="add-item-hint">{it.hint}</span>
                </span>
                <span className="add-item-icon" aria-hidden><Icon name={it.icon} size={20} strokeWidth={2.2} /></span>
              </button>
            ))}
          </div>
        )}
        <div className="dock-in">
          <div className="dock-tabs">
            {(() => {
              const activeIdx = tabs.findIndex((t) => pathname === t.path);
              return activeIdx >= 0 ? (
                <span
                  aria-hidden
                  className="dock-pill"
                  style={{
                    width: `calc((100% - 10px) / ${tabs.length})`,
                    transform: `translateX(${activeIdx * 100}%)`,
                  }}
                />
              ) : null;
            })()}
            {tabs.map((t) => {
              const on = pathname === t.path;
              return (
                <button
                  key={t.path}
                  data-tour={`tab-${t.path}`}
                  aria-current={on ? 'page' : undefined}
                  className={on ? 'dock-tab on' : 'dock-tab'}
                  onClick={() => { if (!on) { haptics.selection(); go(t.path, 'tab'); } }}
                >
                  <span key={on ? 'on' : 'off'} className="dock-tab-icon">
                    <Icon name={t.icon} size={22} strokeWidth={2.3} />
                  </span>
                  <span className="dock-tab-label">{t.label}</span>
                </button>
              );
            })}
          </div>
          <button
            key={active ? 'active' : pressBump}
            data-tour="tab-plus"
            className={active ? 'dock-action live' : menu ? 'dock-action open' : 'dock-action'}
            aria-label={active ? `Вернуться к тренировке, идёт ${clock(elapsed)}` : menu ? 'Закрыть меню' : forClient ? 'Добавить: тренировка, еда, вес' : 'Быстрые действия'}
            aria-haspopup={active ? undefined : 'menu'}
            aria-expanded={active ? undefined : menu}
            onClick={(e) => {
              haptics.impact('medium');
              if (workout) { go(`/clients/${workout.clientId}/workout`); return; }
              if (forClient && !clientId) { useApp.getState().toast('Нет связи — попробуй ещё раз через несколько секунд'); return; }
              byKeyboard.current = e.detail === 0;
              if (!menu) setPressBump((b) => b + 1);
              setMenu((m) => !m);
            }}
          >
            {active && <ProgressHalo value={progress} />}
            {active ? (
              <span className="dock-action-clock num">{clock(elapsed)}</span>
            ) : (
              // «+», который при открытии поворачивается в «×»
              <span className="dock-action-plus" aria-hidden><Icon name="plus" size={28} strokeWidth={2.6} /></span>
            )}
          </button>
        </div>
      </nav>
    </>
  );
}

/** Кольцо по краю кнопки тренировки: доля отмеченных подходов. */
function ProgressHalo({ value }: { value: number }) {
  const size = 64;
  const stroke = 3;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg aria-hidden width={size} height={size} className="dock-action-halo">
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="rgba(255,255,255,.28)" strokeWidth={stroke} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="#fff"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.max(0, Math.min(1, value)))}
        style={{ transition: 'stroke-dashoffset .6s var(--ease-out)' }}
      />
    </svg>
  );
}
