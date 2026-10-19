import { useEffect } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { errorText } from '../lib/errors.js';
import { useApp } from '../store/app.js';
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

  // Строки логотипа на главных вкладках нет: в Telegram название и так стоит в его шапке,
  // а на утверждённом макете «Мела и грифа» экран начинается сразу с даты и приветствия
  // (разбор Impeccable, 01.10.2026: строка отнимала ~58 px, «Начать тренировку» уезжала
  // за край). Логотип остаётся на экранах с заголовком и у админа с переключателем превью.
  if (!back && !title && !canPreview) {
    return <div aria-hidden style={{ height: 'calc(4px + env(safe-area-inset-top, 0px))' }} />;
  }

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
          {/* логотип — тот же, что аватарка бота в Telegram (branding/setly-logo-1024.png) */}
          <img src="/logo-mark.png" alt="" width={26} height={26} style={{ width: 26, height: 26, borderRadius: 8, display: 'block' }} />
          <span className="display" style={{ fontWeight: 650, fontSize: 16, letterSpacing: -0.3 }}>
            {BRAND_HEAD}<span style={{ color: 'var(--volt-text)' }}>{BRAND_TAIL}</span>
          </span>
        </div>
      )}
      {title && (
        <span className="display" style={{ fontWeight: 600, fontSize: 16 }}>
          {title}
        </span>
      )}
      <div style={{ flex: 1 }} />
      {canPreview && (
        <button
          onClick={async () => {
            const next = viewRole === 'client' ? 'owner' : 'client';
            // «Глазами клиента» — на себе, а не на демо-Анне: у тренера заводится своя
            // клиентская карточка в своём же кабинете, и всё настоящее — программа,
            // тренировки, питание, сообщения бота приходят ему самому в Telegram.
            if (next === 'client') {
              try {
                const r = await api.ensureSelfClient();
                if (r.created) useApp.getState().toast('Завели вашу карточку клиента — дальше всё как у клиента');
              } catch (e) {
                useApp.getState().toast(errorText(e, 'Не удалось открыть вид клиента'));
                return;
              }
            }
            qc.clear();
            setViewRole(next);
            nav(next === 'client' ? '/me' : '/today'); // без перехода тумблер не меняет экран
          }}
          title={viewRole === 'client' ? 'Вернуться к виду тренера' : 'Побыть своим же клиентом — на настоящих данных'}
          style={{
            fontSize: 12,
            fontWeight: 600,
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
