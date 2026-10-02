import { useState } from 'react';
import { useLocation } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { haptics } from '../platform/telegram.js';
import { useWorkout } from '../store/workout.js';
import { useOverlay } from '../store/ui.js';
import { useTransitionNav } from '../lib/transitions.js';
import { Icon, type IconName } from './Icon.js';

type Tab = { path: string; icon: IconName; label: string };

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
 * Нижняя навигация — док, как в приложении владельца «Молитва» (октябрь 2026): слева
 * плавающая «таблетка» с вкладками, справа отдельная круглая кнопка тренировки. Цвета —
 * облика «Мел и гриф»: таблетка чёрного железа, активная вкладка на белой подложке с
 * красной иконкой, кнопка — красный блина.
 *
 * Кнопка тренировки: пока тренировка идёт, тренер может уйти в расписание или каталог и
 * вернуться одним тапом, не вспоминая, у какого клиента она была. В кнопке бегущее время
 * и кольцо прогресса подходов — видно, что сессия жива и сколько осталось.
 */
export function TabBar({ forClient = false }: { forClient?: boolean } = {}) {
  const go = useTransitionNav();
  const show = useOverlay((s) => s.show);
  const { pathname } = useLocation();
  const workout = useWorkout((s) => s.workout);
  const elapsed = useWorkout((s) => s.elapsedSec);
  // перезапускает анимацию нажатия через key: без идущей тренировки тап должен ощущаться
  const [pressBump, setPressBump] = useState(0);
  const { data: me } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient(), enabled: forClient });
  if (!isTabRoute(pathname)) return null;

  const active = !!workout;
  const tabs = forClient ? CLIENT_TABS : TABS;
  const sets = workout ? workout.exercises.flatMap((e) => e.sets) : [];
  const progress = sets.length ? sets.filter((st) => st.done).length / sets.length : 0;

  return (
    <nav className="dock" aria-label="Разделы">
      <div className="dock-in">
        <div className="dock-tabs">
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
          className={active ? 'dock-action live' : 'dock-action'}
          aria-label={active ? `Вернуться к тренировке, идёт ${clock(elapsed)}` : 'Тренировка'}
          onClick={() => {
            haptics.impact('medium');
            if (workout) go(`/clients/${workout.clientId}/workout`);
            else {
              setPressBump((b) => b + 1);
              // тренеру — «Кого тренируем?» (записанные на сегодня сверху); клиенту —
              // «Новая тренировка»: собрать самому, ИИ, повторить прошлую или пустую
              if (forClient) show('newWorkout', { clientId: me?.id ?? PREVIEW_CLIENT_ID });
              else show('quickStart');
            }
          }}
        >
          {active && <ProgressHalo value={progress} />}
          {active ? (
            <span className="dock-action-clock num">{clock(elapsed)}</span>
          ) : (
            // залитый треугольник, как на утверждённом макете: кнопка — «пуск», а не контур
            <svg width="26" height="26" viewBox="0 0 24 24" aria-hidden><path d="M8 5.2v13.6c0 .8.9 1.3 1.6.8l10.1-6.8a1 1 0 0 0 0-1.6L9.6 4.4C8.9 3.9 8 4.4 8 5.2Z" fill="currentColor" /></svg>
          )}
        </button>
      </div>
    </nav>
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
