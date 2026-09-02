import type React from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { useBuilder } from '../store/builder.js';
import { Header } from '../components/Header.js';
import { Card, Pill, SectionTitle, ListCard, ListRow } from '../components/ui.js';
import { Icon, type IconName } from '../components/Icon.js';
import { copyText } from '../lib/clipboard.js';
import { useQueryClient } from '@tanstack/react-query';

/** Вкладка «Я»: тариф, деньги, рост и настройки тренера в одном месте. */
export function ProfileScreen() {
  const session = useApp((s) => s.session);
  const theme = useApp((s) => s.theme);
  const toggleTheme = useApp((s) => s.toggleTheme);
  const show = useOverlay((s) => s.show);
  const { data: sub } = useQuery({ queryKey: ['subscription'], queryFn: () => api.getSubscription() });
  const { data: templates = [] } = useQuery({ queryKey: ['templates'], queryFn: () => api.getTemplates() });
  const qc = useQueryClient();
  const confirm = useApp((s) => s.confirm);
  const toast = useApp((s) => s.toast);

  const items: Array<{ icon: IconName; title: string; hint: string; onClick: () => void }> = [
    { icon: 'card', title: 'Тариф и оплата', hint: sub ? `${sub.planCode.toUpperCase()} · ${sub.currentClients}/${sub.maxClients} клиентов` : 'план и лимиты', onClick: () => show('billing') },
    { icon: 'blocks', title: 'Своя тренировка', hint: 'собрать шаблон: упражнения, подходы, вес', onClick: () => { useBuilder.getState().start(); show('builder'); } },
    { icon: 'note', title: 'Полезные материалы', hint: 'статьи для клиентов: тренировки, питание, сон', onClick: () => show('articles') },
    { icon: 'gift', title: 'Пригласить тренера', hint: 'коллега придёт — обоим месяц Pro', onClick: () => show('referral') },
    { icon: 'chart', title: 'Мой бизнес', hint: 'выручка, удержание, загрузка недели', onClick: () => show('analytics') },
    { icon: 'megaphone', title: 'Рассылка клиентам', hint: 'написать всем сразу', onClick: () => show('broadcast') },
    { icon: 'link', title: 'Пригласить клиента', hint: 'ссылка или добавить вручную', onClick: () => show('invite') },
  ];

  return (
    <>
      <Header />
      <div className="screen" style={{ paddingBottom: 96 }}>
        <h1 className="display" style={{ fontSize: 26, fontWeight: 800, margin: '4px 0 2px' }}>
          {session?.user.displayName ?? 'Тренер'}
        </h1>
        <p style={{ color: 'var(--text-mute)', fontSize: 13, margin: '0 0 14px' }}>
          {sub ? `Тариф ${sub.planCode.toUpperCase()}` : 'Личный кабинет'}
          {sub?.currentPeriodEnd ? ` · продление ${sub.currentPeriodEnd}` : ''}
        </p>

        {/* Меню было стопкой из семи отдельных карточек с семью зелёными значками —
            ёлка, на которой ничего не выделено. Это список разделов: одна
            поверхность, значки нейтральные, акцент на экране не тратится. */}
        <ListCard>
          {items.map((it, i) => (
            <ListRow key={it.title} first={i === 0} onClick={it.onClick}>
              <span
                style={{
                  width: 34, height: 34, borderRadius: 'var(--r-md)', flexShrink: 0, display: 'grid', placeItems: 'center',
                  background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text-dim)',
                }}
              >
                <Icon name={it.icon} size={17} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>{it.title}</div>
                <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>{it.hint}</div>
              </div>
              <Icon name="chevron" size={16} color="var(--text-mute)" />
            </ListRow>
          ))}
        </ListCard>

        {templates.length > 0 && (
          <>
            <SectionTitle>Мои тренировки</SectionTitle>
            <ListCard>
              {templates.map((t, ti) => (
                <ListRow key={t.id} first={ti === 0}>
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 700, fontSize: 'var(--t-md)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {t.title}
                    </div>
                    <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2 }}>
                      {t.exercises.length} упр. · {t.exercises.reduce((a, e) => a + e.sets, 0)} подходов
                    </div>
                  </div>
                  <button
                    onClick={() => { useBuilder.getState().loadTemplate(t); show('builder'); }}
                    style={iconBtn}
                    aria-label="Править"
                  >
                    <Icon name="edit" size={15} />
                  </button>
                  <button
                    onClick={async () => {
                      const ok = await confirm({ title: `Удалить «${t.title}»?`, confirmLabel: 'Удалить', cancelLabel: 'Оставить' });
                      if (!ok) return;
                      try {
                        await api.deleteTemplate(t.id);
                        await qc.invalidateQueries({ queryKey: ['templates'] });
                      } catch { toast('Не удалось удалить'); }
                    }}
                    style={{ ...iconBtn, color: 'var(--fatigued)' }}
                    aria-label="Удалить"
                  >
                    <Icon name="trash" size={15} />
                  </button>
                </ListRow>
              ))}
            </ListCard>
          </>
        )}

        <SectionTitle>Настройки</SectionTitle>
        <ListCard>
          <ListRow first onClick={toggleTheme}>
            <span
              style={{
                width: 34, height: 34, borderRadius: 'var(--r-md)', flexShrink: 0, display: 'grid', placeItems: 'center',
                background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text-dim)',
              }}
            >
              <Icon name={theme === 'dark' ? 'moon' : 'sun'} size={17} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Тема</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>
                {theme === 'dark' ? 'тёмная' : 'светлая'}
              </div>
            </div>
            <Pill>сменить</Pill>
          </ListRow>

          {/* Свой Telegram-ID. Понадобился, когда нужно было включить режим «глазами
              клиента»: он выдаётся по списку ID, а узнать свой было негде — приходилось
              искать сторонних ботов. Заодно это первое, что спрашивают при разборе
              проблемы с аккаунтом. */}
          {session?.user.telegramUserId && (
            <ListRow onClick={() => copyText(session.user.telegramUserId!, toast, 'ID')}>
              <span
                style={{
                  width: 34, height: 34, borderRadius: 'var(--r-md)', flexShrink: 0, display: 'grid', placeItems: 'center',
                  background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text-dim)',
                }}
              >
                <Icon name="copy" size={17} />
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Мой Telegram-ID</div>
                <div className="mono" style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>
                  {session.user.telegramUserId}
                </div>
              </div>
              <Pill>копировать</Pill>
            </ListRow>
          )}
        </ListCard>
      </div>
    </>
  );
}

const iconBtn: React.CSSProperties = {
  width: 34, height: 34, borderRadius: 10, flexShrink: 0,
  display: 'grid', placeItems: 'center',
  border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text-dim)',
};
