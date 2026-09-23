import { useEffect, useState } from 'react';
import { useApp } from '../store/app.js';
import { useNavigate } from 'react-router-dom';
import { backButton, haptics } from '../platform/telegram.js';
import { revealTheme, useTransitionNav } from '../lib/transitions.js';
import { Icon } from './Icon.js';

/** App header: brand logo (volt), optional back, theme toggle, owner→client preview toggle. */
export function Header({ back, title }: { back?: boolean; title?: string }) {
  const nav = useNavigate();
  const go = useTransitionNav();
  // иконка темы докручивается только после нажатия, а не при каждом входе на экран
  const [spins, setSpins] = useState(0);
  const theme = useApp((s) => s.theme);
  const toggleTheme = useApp((s) => s.toggleTheme);
  const session = useApp((s) => s.session);
  const viewRole = useApp((s) => s.viewRole);
  const setViewRole = useApp((s) => s.setViewRole);
  // Превью «глазами клиента» — инструмент админа/тестировщика, а не фича для всех тренеров.
  // Показываем только тем, чей Telegram-ID в allowlist VITE_PREVIEW_TG_IDS (через запятую).
  // Пусто → не видит никто (прод-режим). Свой ID туда — увидишь только ты.
  const previewAllow = (import.meta.env.VITE_PREVIEW_TG_IDS ?? '').split(',').map((s: string) => s.trim()).filter(Boolean);
  const isPreviewer = !!session?.user.telegramUserId && previewAllow.includes(session.user.telegramUserId);
  const canPreview = (session?.role === 'owner' || session?.role === 'coach') && isPreviewer;

  // Нативная кнопка «назад» Telegram — регистрируем как доп. способ, не скрывая свою
  // стрелку: если поверх открыта панель, она перехватит нативную кнопку под себя, а
  // своя стрелка экрана остаётся рабочей без гонки состояний между Header и Panel.
  useEffect(() => {
    if (!back) return;
    backButton.show(() => go(-1));
    return () => backButton.hide();
  }, [back, go]);
  const showOwnBack = back;

  return (
    <header
      className="app-header"
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 10,
        padding: 'calc(12px + env(safe-area-inset-top, 0px)) 14px 8px',
        position: 'sticky',
        top: 0,
        zIndex: 50,
      }}
    >
      {showOwnBack && (
        <button onClick={() => go(-1)} aria-label="Назад" style={{ width: 44, height: 44, display: 'grid', placeItems: 'center', color: 'var(--text)' }}>
          <Icon name="back" size={22} strokeWidth={2} />
        </button>
      )}
      {!back && (
        <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
          <span
            style={{
              width: 26,
              height: 26,
              borderRadius: 8,
              background: 'var(--volt)',
              color: 'var(--volt-ink)',
              display: 'grid',
              placeItems: 'center',
              fontWeight: 900,
              fontSize: 15,
            }}
            className="display"
          >
            F
          </span>
          <span className="display" style={{ fontWeight: 800, fontSize: 16, letterSpacing: -0.3 }}>
            FitTrener<span style={{ color: 'var(--volt-text)' }}>AI</span>
          </span>
        </div>
      )}
      {title && (
        <span className="display" style={{ fontWeight: 700, fontSize: 16 }}>
          {title}
        </span>
      )}
      <div style={{ flex: 1 }} />
      {canPreview && (
        <button
          onClick={() => {
            const next = viewRole === 'client' ? 'owner' : 'client';
            setViewRole(next);
            nav(next === 'client' ? '/me' : '/clients'); // без перехода тумблер не меняет экран
          }}
          title={viewRole === 'client' ? 'Вернуться к виду тренера' : 'Посмотреть, как приложение видит клиент'}
          style={{
            fontSize: 11,
            fontWeight: 700,
            padding: '6px 10px',
            borderRadius: 8,
            border: '1px solid var(--line)',
            color: viewRole === 'client' ? 'var(--volt-ink)' : 'var(--text-dim)',
            background: viewRole === 'client' ? 'var(--volt)' : 'var(--surface)',
          }}
        >
          {viewRole === 'client' ? '← Выйти из превью' : 'Глазами клиента'}
        </button>
      )}
      <button
        onClick={(e) => {
          haptics.selection();
          setSpins((n) => n + 1);
          // новая тема растекается кругом от самой кнопки
          const r = e.currentTarget.getBoundingClientRect();
          revealTheme(toggleTheme, { x: r.left + r.width / 2, y: r.top + r.height / 2 });
        }}
        aria-label="Сменить тему"
        style={{
          width: 38,
          height: 38,
          borderRadius: 'var(--r-md)',
          border: '1px solid var(--line)',
          background: 'var(--surface)',
          color: 'var(--text-dim)',
          display: 'grid',
          placeItems: 'center',
        }}
      >
        <span key={spins} style={{ display: 'grid', placeItems: 'center', animation: spins ? 'theme-icon-in .5s var(--ease-spring)' : undefined }}>
          <Icon name={theme === 'dark' ? 'sun' : 'moon'} size={18} />
        </span>
      </button>
    </header>
  );
}
