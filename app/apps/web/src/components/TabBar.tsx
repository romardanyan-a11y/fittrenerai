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
  { path: '/me', icon: 'home', label: 'Сегодня' },
  { path: '/me/program', icon: 'calendar', label: 'План' },
  { path: '/me/nutrition', icon: 'apple', label: 'Питание' },
  { path: '/me/progress', icon: 'chart', label: 'Прогресс' },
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
 * Нижняя навигация. В центре — тренировка: пока она идёт, тренер может уйти в
 * расписание или каталог и вернуться одним тапом, не вспоминая, у какого клиента
 * она была. Кнопка показывает бегущее время, значит видно, что сессия жива.
 */
export function TabBar({ forClient = false }: { forClient?: boolean } = {}) {
  const go = useTransitionNav();
  const show = useOverlay((s) => s.show);
  const { pathname } = useLocation();
  const workout = useWorkout((s) => s.workout);
  const elapsed = useWorkout((s) => s.elapsedSec);
  // Перезапускает CSS-анимацию нажатия через key: без активной тренировки тап по
  // «+» раньше сразу перекидывал на «Клиенты» без всякой обратной связи.
  const [pressBump, setPressBump] = useState(0);
  const { data: me } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient(), enabled: forClient });
  if (!isTabRoute(pathname)) return null;

  const active = !!workout;
  // плавающая «таблетка», как в «Роме»: активная вкладка залита цветом текста, панель
  // парит над контентом. Сперва была только у клиента — теперь и у тренера: одно
  // приложение должно выглядеть одним (просьба владельца, сентябрь 2026)
  const pill = true;
  const tabs = forClient ? CLIENT_TABS : TABS;
  const left = tabs.slice(0, 2);
  const right = tabs.slice(2);

  // прогресс идущей тренировки — кольцом вокруг центральной кнопки: видно,
  // сколько подходов осталось, не заходя в тренировку
  const sets = workout ? workout.exercises.flatMap((e) => e.sets) : [];
  const progress = sets.length ? sets.filter((st) => st.done).length / sets.length : 0;

  const tab = (t: typeof TABS[number]) => {
    const on = pathname === t.path;
    return (
      <button
        key={t.path}
        data-tour={`tab-${t.path}`}
        onClick={() => { if (!on) { haptics.selection(); go(t.path, 'tab'); } }}
        style={{
          position: 'relative',
          // в «таблетке» вкладка шириной по подписи (но не уже 44px под палец): поровну
          // на 320px «Расписание» тренера не влезало и панель вылезала за край
          flex: pill ? '1 1 auto' : 1,
          minWidth: pill ? 44 : undefined,
          padding: pill ? '0 3px' : undefined,
          minHeight: 52,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 4,
          borderRadius: pill ? 20 : 14,
          color: on ? (pill ? 'var(--bg)' : 'var(--volt-text)') : 'var(--text-mute)',
          transition: 'color .2s ease',
        }}
      >
        {/* подложка активной вкладки «надувается» из центра, иконка подпрыгивает */}
        {on && (
          <span
            aria-hidden
            style={{ position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, borderRadius: pill ? 20 : 14, background: pill ? 'var(--text)' : 'var(--volt-soft)', animation: 'tab-pill-in .42s var(--ease-spring)' }}
          />
        )}
        <span key={on ? 'on' : 'off'} style={{ position: 'relative', display: 'grid', animation: on ? 'icon-bounce .5s var(--ease-out)' : undefined }}>
          <Icon name={t.icon} size={21} strokeWidth={on ? 2.1 : 1.75} />
        </span>
        <span style={{ position: 'relative', fontSize: 10, fontWeight: on ? 800 : 600, letterSpacing: 0.2 }}>{t.label}</span>
      </button>
    );
  };

  // центральная кнопка тренировки
  const center = (
      <button
        data-tour="tab-plus"
        onClick={() => {
          haptics.impact('medium');
          if (workout) go(`/clients/${workout.clientId}/workout`);
          else {
            setPressBump((b) => b + 1);
            // Без идущей тренировки тренеру — шторка «Кого тренируем?» (записанные
            // на сегодня сверху, тап сразу открывает тренировку). Клиенту — «Новая
            // тренировка»: собрать самому, ИИ, повторить прошлую или начать пустую.
            if (forClient) show('newWorkout', { clientId: me?.id ?? PREVIEW_CLIENT_ID });
            else show('quickStart');
          }
        }}
        style={{
          // 62px не хватало подписи «Тренировка» — обрезало на 3px
          width: pill ? 62 : 68,
          flexShrink: 0,
          display: 'flex',
          flexDirection: 'column',
          alignItems: 'center',
          gap: 4,
          background: 'none',
          // в «таблетке» кнопка не торчит над панелью — она внутри, как остальные
          marginTop: pill ? 0 : -18,
          ...(pill ? { minHeight: 52, justifyContent: 'center' } : {}),
        }}
      >
        {/* 64px с отрицательными полями: в раскладке это те же 54px кнопки, но
            кольцу прогресса есть место — не вылезает за свой блок */}
        <span style={{ position: 'relative', width: pill ? 26 : 64, height: pill ? 26 : 64, margin: pill ? 0 : -5, display: 'grid', placeItems: 'center' }}>
          {active && !pill && <ProgressHalo value={progress} />}
          <span
            key={active ? 'active' : pressBump}
            style={{
              width: pill ? 26 : 54,
              height: pill ? 26 : 54,
              borderRadius: 999,
              display: 'grid',
              placeItems: 'center',
              background: active ? 'var(--volt-grad)' : 'var(--surface-2)',
              color: active ? 'var(--volt-ink)' : 'var(--text-dim)',
              border: active ? 'none' : '1px solid var(--line)',
              boxShadow: active ? 'var(--volt-glow)' : 'var(--card-shadow)',
              animation: active ? 'pulse-volt 2.4s ease-in-out infinite' : 'plus-press .32s ease',
            }}
          >
            <Icon name={active ? 'play' : 'plus'} size={pill ? 15 : active ? 22 : 24} strokeWidth={2.2} />
          </span>
        </span>
        <span
          className={active ? 'num' : undefined}
          style={{ fontSize: active ? 11 : 10, fontWeight: 800, whiteSpace: 'nowrap', color: active ? 'var(--volt-text)' : 'var(--text-mute)' }}
        >
          {active ? clock(elapsed) : 'Тренировка'}
        </span>
      </button>
  );

  if (pill) {
    return (
      <nav
        className="tab-bar tab-pill"
        style={{
          position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 0, width: '100%', maxWidth: 420,
          padding: '0 12px calc(10px + env(safe-area-inset-bottom, 0px))', zIndex: 700,
        }}
      >
        <div className="tab-pill-in">
          {left.map(tab)}
          {center}
          {right.map(tab)}
        </div>
      </nav>
    );
  }

  return (
    <nav
      className="tab-bar"
      style={{
        position: 'fixed',
        left: '50%',
        transform: 'translateX(-50%)',
        bottom: 0,
        width: '100%',
        maxWidth: 420,
        display: 'flex',
        alignItems: 'flex-end',
        gap: 2,
        padding: '8px 10px calc(8px + env(safe-area-inset-bottom, 0px))',
        borderTop: '1px solid var(--line)',
        zIndex: 700,
      }}
    >
      {left.map(tab)}
      {center}
      {right.map(tab)}
    </nav>
  );
}

/** Тонкое кольцо вокруг центральной кнопки: доля отмеченных подходов. */
function ProgressHalo({ value }: { value: number }) {
  const size = 64;
  const stroke = 3;
  const r = (size - stroke) / 2;
  const c = 2 * Math.PI * r;
  return (
    <svg
      aria-hidden
      width={size}
      height={size}
      style={{ position: 'absolute', left: 0, top: 0, transform: 'rotate(-90deg)', pointerEvents: 'none' }}
    >
      <circle cx={size / 2} cy={size / 2} r={r} fill="none" stroke="var(--line)" strokeWidth={stroke} />
      <circle
        cx={size / 2}
        cy={size / 2}
        r={r}
        fill="none"
        stroke="var(--volt-text)"
        strokeWidth={stroke}
        strokeLinecap="round"
        strokeDasharray={c}
        strokeDashoffset={c * (1 - Math.max(0, Math.min(1, value)))}
        style={{ transition: 'stroke-dashoffset .6s var(--ease-out)' }}
      />
    </svg>
  );
}
