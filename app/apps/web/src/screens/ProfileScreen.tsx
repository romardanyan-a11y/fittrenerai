import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { useBuilder } from '../store/builder.js';
import { Header } from '../components/Header.js';
import { Card, Pill, SectionTitle } from '../components/ui.js';

/** Вкладка «Я»: тариф, деньги, рост и настройки тренера в одном месте. */
export function ProfileScreen() {
  const session = useApp((s) => s.session);
  const theme = useApp((s) => s.theme);
  const toggleTheme = useApp((s) => s.toggleTheme);
  const show = useOverlay((s) => s.show);
  const { data: sub } = useQuery({ queryKey: ['subscription'], queryFn: () => api.getSubscription() });

  const items: Array<{ icon: string; title: string; hint: string; onClick: () => void }> = [
    { icon: '💳', title: 'Тариф и оплата', hint: sub ? `${sub.planCode.toUpperCase()} · ${sub.currentClients}/${sub.maxClients} клиентов` : 'план и лимиты', onClick: () => show('billing') },
    { icon: '🏗', title: 'Своя тренировка', hint: 'собрать шаблон: упражнения, подходы, вес', onClick: () => { useBuilder.getState().start(); show('builder'); } },
    { icon: '🎁', title: 'Пригласить тренера', hint: 'коллега придёт — обоим месяц Pro', onClick: () => show('referral') },
    { icon: '📊', title: 'Мой бизнес', hint: 'выручка, удержание, загрузка недели', onClick: () => show('analytics') },
    { icon: '📣', title: 'Рассылка клиентам', hint: 'написать всем сразу', onClick: () => show('broadcast') },
    { icon: '🔗', title: 'Пригласить клиента', hint: 'ссылка или добавить вручную', onClick: () => show('invite') },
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

        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {items.map((it) => (
            <Card key={it.title} onClick={it.onClick} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 13 }}>
              <span style={{ fontSize: 20, width: 28, textAlign: 'center', flexShrink: 0 }}>{it.icon}</span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 14 }}>{it.title}</div>
                <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>{it.hint}</div>
              </div>
              <span style={{ color: 'var(--text-mute)', fontSize: 18 }}>›</span>
            </Card>
          ))}
        </div>

        <SectionTitle>Оформление</SectionTitle>
        <Card onClick={toggleTheme} style={{ display: 'flex', alignItems: 'center', gap: 12, padding: 13 }}>
          <span style={{ fontSize: 20, width: 28, textAlign: 'center' }}>{theme === 'dark' ? '🌙' : '☀️'}</span>
          <div style={{ flex: 1 }}>
            <div style={{ fontWeight: 700, fontSize: 14 }}>Тема</div>
            <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>{theme === 'dark' ? 'тёмная' : 'светлая'}</div>
          </div>
          <Pill>сменить</Pill>
        </Card>
      </div>
    </>
  );
}
