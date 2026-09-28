import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useApp, useIsSelf } from '../store/app.js';
import { useOverlay, type Overlay } from '../store/ui.js';
import { useTransitionNav } from '../lib/transitions.js';
import { useMyClient } from '../lib/me.js';
import { photoUrl } from '../lib/media.js';
import { errorText } from '../lib/errors.js';
import { Header } from '../components/Header.js';
import { Avatar, ListCard, ListRow, Pill, SectionTitle, Switch } from '../components/ui.js';
import { Icon, type IconName } from '../components/Icon.js';
import { AnketaEditPanel } from './AnketaEditPanel.js';

const GOAL_HINT: Record<string, string> = { home: 'дома', studio: 'в студии', gym: 'в зале' };
const LEVEL_RU: Record<string, string> = { beginner: 'новичок', intermediate: 'средний уровень', advanced: 'опытный' };

/**
 * Вкладка «Я» у клиента. Раньше «мои данные», заметки и питание лежали в самом
 * низу главной, а анкету после первого входа поменять было негде.
 */
const THEME_RU = { dark: 'тёмная', light: 'светлая', auto: 'как в Telegram' } as const;
const ACCENT_RU = { volt: 'вольт', sky: 'небо', iris: 'ирис', graphite: 'графит' } as const;

export function MyProfileScreen() {
  const isSelf = useIsSelf();
  const session = useApp((s) => s.session);
  const theme = useApp((s) => s.theme);
  const themePref = useApp((s) => s.themePref);
  const accent = useApp((s) => s.accent);
  const toast = useApp((s) => s.toast);
  const prompt = useApp((s) => s.prompt);
  const setSession = useApp((s) => s.setSession);
  const show = useOverlay((s) => s.show);
  const go = useTransitionNav();
  const qc = useQueryClient();
  const { me, clientId } = useMyClient();
  const [editing, setEditing] = useState(false);

  const { data: coach } = useQuery({ queryKey: ['me-coach'], queryFn: () => api.getMyCoach(), enabled: !isSelf });
  const { data: game } = useQuery({ queryKey: ['gamification', clientId], queryFn: () => api.getGamification(clientId) });
  // итоги недели шлёт тот же механизм, что тренерам — у занимающегося сам он и «тренер»
  const { data: settings } = useQuery({ queryKey: ['coach-settings'], queryFn: () => api.getCoachSettings(), enabled: isSelf });

  const name = me?.fullName ?? session?.user.displayName ?? 'Я';
  const avatar = me?.avatarFileId ? photoUrl(me.avatarFileId) : session?.user.telegramPhotoUrl ?? null;

  const data: Array<{ panel: Overlay; icon: IconName; title: string; hint: string }> = [
    { panel: 'progress', icon: 'chart', title: 'Динамика', hint: 'рабочие веса, объём, силовые' },
    { panel: 'measure', icon: 'scale', title: 'Замеры', hint: 'вес и обхваты' },
    { panel: 'photos', icon: 'camera', title: 'Фото', hint: 'как меняется тело' },
    { panel: 'nutrition', icon: 'apple', title: 'Питание', hint: 'калории и БЖУ за день' },
    // клиенту с тренером журнал тренера не показываем — его сообщения лежат в «Мой тренер»
    ...(isSelf ? [{ panel: 'notes' as Overlay, icon: 'book' as IconName, title: 'Мои заметки', hint: 'самочувствие, травмы, мысли' }] : []),
  ];

  async function joinCoach() {
    const code = await prompt({
      title: 'Ссылка от тренера',
      message: 'Вставь ссылку-приглашение или код. Твои тренировки и замеры останутся в самостоятельном режиме.',
      placeholder: 'https://t.me/…?startapp=inv_…',
      confirmLabel: 'Подключиться',
    });
    if (!code?.trim()) return;
    try {
      const s = await api.redeemInvite(code.trim());
      qc.clear();
      setSession(s);
      go('/me', 'tab');
      toast('Готово! Ты у тренера ✓');
    } catch (e) {
      toast(e instanceof Error && e.message === 'INVALID_INVITE' ? 'Код не подошёл — попроси тренера прислать ссылку заново' : errorText(e, 'Не удалось подключиться'));
    }
  }

  async function setComeback(on: boolean) {
    const prev = settings;
    if (prev) qc.setQueryData(['coach-settings'], { ...prev, comebackNudges: on });
    try {
      qc.setQueryData(['coach-settings'], await api.updateCoachSettings({ comebackNudges: on }));
      toast(on ? 'Напомним, если пропадёшь на несколько дней' : 'Напоминания выключены');
    } catch (e) {
      qc.setQueryData(['coach-settings'], prev);
      toast(errorText(e, 'Не удалось сохранить'));
    }
  }

  async function setRecaps(on: boolean) {
    const prev = settings;
    if (prev) qc.setQueryData(['coach-settings'], { ...prev, weeklyRecaps: on });
    try {
      qc.setQueryData(['coach-settings'], await api.updateCoachSettings({ weeklyRecaps: on }));
      toast(on ? 'В воскресенье вечером пришлём итог недели' : 'Итоги недели выключены');
    } catch (e) {
      qc.setQueryData(['coach-settings'], prev);
      toast(errorText(e, 'Не удалось сохранить'));
    }
  }

  return (
    <>
      <Header />
      {/* анкета — одной страницей поверх «Я», а не мастер первого входа заново */}
      {editing && me && <AnketaEditPanel client={me} onClose={() => setEditing(false)} />}
      <div className="screen stagger-in" style={{ paddingBottom: 96 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, margin: '4px 0 16px' }}>
          <Avatar name={name} size={60} src={avatar} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 className="display" style={{ fontSize: 22, fontWeight: 800, margin: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{name}</h1>
            <div style={{ fontSize: 12.5, color: 'var(--text-mute)', marginTop: 3 }}>
              {/* уровень — когда есть опыт, как и на главной: «Уровень 1» с нулём XP ни о чём */}
              {game && game.xp > 0 ? `Уровень ${game.level} · ${game.title}` : isSelf ? 'Занимаюсь сам' : coach?.name ? `Тренер: ${coach.name}` : ''}
            </div>
          </div>
        </div>

        {/* анкета — от неё зависят программы и рабочие веса, поэтому первой */}
        <ListCard>
          <ListRow first onClick={me ? () => setEditing(true) : undefined}>
            <RowIcon name="target" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Моя анкета</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1, lineHeight: 1.4 }}>
                {me?.primaryGoal
                  ? [me.primaryGoal, me.experienceLevel ? LEVEL_RU[me.experienceLevel] : null, me.environment ? GOAL_HINT[me.environment] : null].filter(Boolean).join(' · ')
                  : 'цель, опыт, где тренируешься, травмы'}
              </div>
            </div>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </ListRow>
        </ListCard>

        <SectionTitle>Мои данные</SectionTitle>
        <ListCard>
          {data.map((it, i) => (
            <ListRow key={it.panel} first={i === 0} onClick={() => show(it.panel, { clientId })}>
              <RowIcon name={it.icon} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>{it.title}</div>
                <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>{it.hint}</div>
              </div>
              <Icon name="chevron" size={16} color="var(--text-mute)" />
            </ListRow>
          ))}
        </ListCard>

        {/* статьи — чтение, а не настройка: раньше строка пряталась в «Настройках»
            между темой и версией, а на главной занимала целый блок */}
        <ListCard style={{ marginTop: 10 }}>
          <ListRow first onClick={() => show('articles')}>
            {/* не «book»: книжка уже у «Заметок» строкой выше */}
            <RowIcon name="news" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Полезное</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>короткие статьи: тренировки, питание, сон</div>
            </div>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </ListRow>
        </ListCard>

        <SectionTitle>{isSelf ? 'Тренер' : 'Мой тренер'}</SectionTitle>
        <ListCard>
          {isSelf ? (
            <ListRow first onClick={() => void joinCoach()}>
              <RowIcon name="link" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Появился тренер?</div>
                <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>подключиться по его ссылке-приглашению</div>
              </div>
              <Icon name="chevron" size={16} color="var(--text-mute)" />
            </ListRow>
          ) : (
            <>
              <ListRow first>
                <Avatar name={coach?.name ?? 'Тренер'} size={34} src={coach?.avatarFileId ? photoUrl(coach.avatarFileId) : coach?.telegramPhotoUrl ?? null} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>{coach?.name ?? 'Тренер'}</div>
                  <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>видит твои тренировки и самочувствие</div>
                </div>
              </ListRow>
              <ListRow onClick={() => show('notes', { clientId })}>
                <RowIcon name="note" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Сообщения тренера</div>
                  <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>советы и комментарии к тренировкам</div>
                </div>
                <Icon name="chevron" size={16} color="var(--text-mute)" />
              </ListRow>
            </>
          )}
        </ListCard>

        <SectionTitle>Настройки</SectionTitle>
        <ListCard>
          <ListRow first onClick={() => show('appearance')}>
            <RowIcon name={theme === 'dark' ? 'moon' : 'sun'} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Оформление</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>{THEME_RU[themePref]} · {ACCENT_RU[accent]}</div>
            </div>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </ListRow>
          {isSelf && (
            <ListRow>
              <RowIcon name="chart" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Итоги недели в Telegram</div>
                <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>в воскресенье: тренировки, рекорды, серия</div>
              </div>
              <Switch label="Итоги недели в Telegram" on={settings?.weeklyRecaps ?? true} onChange={(on) => void setRecaps(on)} />
            </ListRow>
          )}
          {isSelf && (
            <ListRow>
              <RowIcon name="bolt" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Напомнить вернуться</div>
                <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>если 4 дня без тренировки — одно сообщение в Telegram</div>
              </div>
              <Switch label="Напомнить вернуться" on={settings?.comebackNudges ?? true} onChange={(on) => void setComeback(on)} />
            </ListRow>
          )}
        </ListCard>

        {/* версия нужна только поддержке («какая у тебя сборка?») — не отдельной строкой настроек */}
        <div className="mono" style={{ textAlign: 'center', fontSize: 11, color: 'var(--text-mute)', marginTop: 24 }}>
          версия {__BUILD__}
        </div>
      </div>
    </>
  );
}

function RowIcon({ name }: { name: IconName }) {
  return (
    <span
      style={{
        width: 34, height: 34, borderRadius: 'var(--r-md)', flexShrink: 0, display: 'grid', placeItems: 'center',
        background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text-dim)',
      }}
    >
      <Icon name={name} size={17} />
    </span>
  );
}
