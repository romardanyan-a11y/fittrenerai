import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { setDemoPreview } from '../api/index.js';
import { useApp } from '../store/app.js';
import { useWorkout } from '../store/workout.js';
import { useNavigate } from 'react-router-dom';
import { backButton } from '../platform/telegram.js';
import { useTransitionNav } from '../lib/transitions.js';
import { Icon } from './Icon.js';
import { APP_NAME } from '@fit/shared';

// «…AI» в конце названия подсвечиваем акцентом; другое название — целиком обычным цветом
const BRAND_TAIL = APP_NAME.endsWith('AI') ? 'AI' : '';
const BRAND_HEAD = APP_NAME.slice(0, APP_NAME.length - BRAND_TAIL.length);

/**
 * Шапка: логотип, при необходимости «назад» и переключатель превью для админа.
 *
 * Кнопки темы здесь больше нет. Она висела на каждом экране, включая тренировку,
 * хотя тему меняют раз в жизни, — и отнимала у шапки место под то, что нужно
 * сейчас. Тема живёт во вкладке «Я» (строка «Тема») у всех ролей.
 */
export function Header({ back, title }: { back?: boolean; title?: string }) {
  const nav = useNavigate();
  const go = useTransitionNav();
  const session = useApp((s) => s.session);
  const viewRole = useApp((s) => s.viewRole);
  const setViewRole = useApp((s) => s.setViewRole);
  const qc = useQueryClient();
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
        // высота прежняя, как с кнопкой темы: иначе контент под шапкой подпрыгнул бы
        minHeight: 'calc(58px + env(safe-area-inset-top, 0px))',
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
            {APP_NAME[0]}
          </span>
          <span className="display" style={{ fontWeight: 800, fontSize: 16, letterSpacing: -0.3 }}>
            {BRAND_HEAD}<span style={{ color: 'var(--volt-text)' }}>{BRAND_TAIL}</span>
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
          onClick={async () => {
            // Тренировка, начатая в одном режиме, не сохраняется в другом: в превью — демо-
            // данные в памяти, в рабочем — база. Так тренировку однажды не удалось завершить.
            if (useWorkout.getState().workout) {
              useApp.getState().toast('Сначала завершите или отмените идущую тренировку');
              return;
            }
            const next = viewRole === 'client' ? 'owner' : 'client';
            // превью — на демо-клиентке: у тренера нет своей клиентской карточки, и экраны
            // были бы пустыми. Сначала дожидаемся демо-кода (грузится отдельно), потом
            // чистим кэш — чтобы демо и настоящие данные не смешались.
            await setDemoPreview(next === 'client');
            qc.clear();
            setViewRole(next);
            nav(next === 'client' ? '/me' : '/today'); // без перехода тумблер не меняет экран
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
    </header>
  );
}
