import { MyClientGate } from '../components/MyClientGate.js';
import { useBotUsername } from '../components/BotMoveCard.js';
import { shareToTelegram, haptics } from '../platform/telegram.js';
import { useEffect, useState } from 'react';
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
import { useTour } from '../components/Tour.js';
import { HomeScreenRow, WebAppRows, LogoutRow } from '../components/HomeScreenRow.js';
import { DeleteAccountRow } from '../components/DeleteAccount.js';
import { PauseSheet, PAUSE_INFO, pauseUntil } from '../components/Pause.js';
import { WhatsNewCard } from '../components/WhatsNew.js';

const GOAL_HINT: Record<string, string> = { home: 'дома', studio: 'в студии', gym: 'в зале' };
const LEVEL_RU: Record<string, string> = { beginner: 'новичок', intermediate: 'средний уровень', advanced: 'опытный' };

/**
 * Вкладка «Я» у клиента. Раньше «мои данные», заметки и питание лежали в самом
 * низу главной, а анкету после первого входа поменять было негде.
 */
const THEME_RU = { dark: 'Тёмная тема', light: 'Светлая тема', auto: 'Тема как в Telegram' } as const;

/** «3 недели», «5 недель» — только слово, без числа (число — крупно в плитке). */
const word = (n: number, one: string, few: string, many: string) =>
  n % 10 === 1 && n % 100 !== 11 ? one : [2, 3, 4].includes(n % 10) && ![12, 13, 14].includes(n % 100) ? few : many;

export function MyProfileScreen() {
  return <MyClientGate what="профиль">{() => <MyProfileScreenInner />}</MyClientGate>;
}

function MyProfileScreenInner() {
  const bot = useBotUsername();
  const { data: friends } = useQuery({ queryKey: ['friend-link'], queryFn: () => api.getFriendLink(), staleTime: 10 * 60_000 });
  async function inviteFriend() {
    haptics.selection();
    // ссылка с кодом — если сервер не ответил, всё равно зовём, просто без отметки «от друга»
    const url = friends?.url ?? (await api.getFriendLink().then((r) => r.url).catch(() => `https://t.me/${bot}`));
    shareToTelegram(url, isSelf
      ? 'Давай тренироваться вместе! Я занимаюсь в Setly: программа под тебя, веса и прогресс считаются сами. Проведёшь первую тренировку — нам обоим месяц Setly Pro 💪'
      : 'Давай тренироваться вместе! Я занимаюсь в Setly: программа под тебя, веса и прогресс считаются сами. Присоединяйся 💪');
  }
  const isSelf = useIsSelf();
  const session = useApp((s) => s.session);
  const theme = useApp((s) => s.theme);
  const themePref = useApp((s) => s.themePref);
  const toast = useApp((s) => s.toast);
  const prompt = useApp((s) => s.prompt);
  const confirm = useApp((s) => s.confirm);
  const setSession = useApp((s) => s.setSession);
  const show = useOverlay((s) => s.show);
  const go = useTransitionNav();
  const qc = useQueryClient();
  const { me, clientId } = useMyClient();
  const [pauseOpen, setPauseOpen] = useState(false);
  // настройки свёрнуты (облик «Воздух», правило «один экран — одна задача»): «Я» — про тебя
  const [settingsOpen, setSettingsOpen] = useState(false);
  // «Рассказать о себе подробнее» из «Первых шагов» ведёт сюда с ?anketa=1 — сразу анкета
  const [editing, setEditing] = useState(() => new URLSearchParams(window.location.search).has('anketa'));

  const { data: coach } = useQuery({ queryKey: ['me-coach'], queryFn: () => api.getMyCoach(), enabled: !isSelf });
  const { data: aiCoach } = useQuery({ queryKey: ['coach-chat-access', clientId], queryFn: () => api.getCoachChatAccess(clientId!), enabled: !isSelf && !!clientId, staleTime: 5 * 60_000 });
  // возврат с сайта оплаты (?billing=1) — сразу «Setly Pro»
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('billing')) show('billing');
  }, [show]);
  const { data: game } = useQuery({ queryKey: ['gamification', clientId], queryFn: () => api.getGamification(clientId) });
  // итоги недели шлёт тот же механизм, что тренерам — у занимающегося сам он и «тренер»
  const { data: settings } = useQuery({ queryKey: ['coach-settings'], queryFn: () => api.getCoachSettings(), enabled: isSelf });

  const name = me?.fullName ?? session?.user.displayName ?? 'Я';
  const avatar = me?.avatarFileId ? photoUrl(me.avatarFileId) : session?.user.telegramPhotoUrl ?? null;

  const data: Array<{ panel: Overlay; icon: IconName; title: string; hint: string }> = [
    // ИИ-тренер — только занимающимся сами (решение владельца: у клиента есть живой тренер)
    // «ИИ-тренер», как в чате и на главной: просто «Тренер» путался с живым тренером ниже
    // ИИ-тренер: у занимающегося сам — всегда, у клиента тренера — если тариф тренера платный
    ...(isSelf || aiCoach?.available ? [{ panel: 'coach' as Overlay, icon: 'sparkles' as IconName, title: 'ИИ-тренер', hint: isSelf ? 'знает твои тренировки' : 'видит программу тренера' }] : []),
    // Setly Pro — у занимающегося сам (решение владельца 07.10.2026: 299 ₽/мес или 1 990 ₽/год)
    // итоги недели — в любой день (на главной карточка только с вс по ср)
    ...(isSelf ? [{ panel: 'week-recap' as Overlay, icon: 'chart' as IconName, title: 'Итоги недели', hint: 'что выросло, что встало, что менять' }] : []),
    ...(isSelf ? [{ panel: 'billing' as Overlay, icon: 'trophy' as IconName, title: 'Setly Pro', hint: 'разбор недели, больше ИИ, еда по фото' }] : []),
    // «Динамика», «Замеры» и «Фото» переехали во вкладку «Прогресс», «Питание» — своей вкладкой
    // клиенту с тренером журнал тренера не показываем — его сообщения лежат в «Мой тренер»
    ...(isSelf ? [{ panel: 'notes' as Overlay, icon: 'book' as IconName, title: 'Мои заметки', hint: 'самочувствие, травмы, мысли' }] : []),
  ];

  async function joinCoach(switching = false) {
    const code = await prompt({
      title: switching ? 'Новый тренер' : 'Ссылка от тренера',
      message: switching
        ? 'Вставь ссылку-приглашение нового тренера или его код. Анкета переедет к нему, история тренировок останется у прежнего.'
        : 'Вставь ссылку-приглашение или код. Твои тренировки и замеры останутся в самостоятельном режиме.',
      placeholder: 'Ссылка или код тренера',
      confirmLabel: 'Подключиться',
    });
    if (!code?.trim()) return;
    try {
      const s = await api.redeemInvite(code.trim(), { consented: true });
      qc.clear();
      setSession(s);
      go('/me', 'tab');
      toast('Ты у тренера ✓');
    } catch (e) {
      toast(e instanceof Error && e.message === 'INVALID_INVITE' ? 'Код не подошёл — попроси тренера прислать ссылку заново' : errorText(e, 'Не удалось подключиться'));
    }
  }

  async function leaveCoach() {
    const ok = await confirm({
      title: 'Открепиться от тренера?',
      message: `${coach?.name ?? 'Тренер'} больше не будет видеть твои тренировки. История останется у него, а ты продолжишь сам — анкета переедет с тобой.`,
      confirmLabel: 'Открепиться',
    });
    if (!ok) return;
    try {
      const s = await api.leaveCoach();
      qc.clear();
      setSession(s);
      go('/me', 'tab');
      toast('Готово — теперь занимаешься сам. Нового тренера можно подключить здесь же, во «Я»');
    } catch (e) {
      toast(errorText(e, 'Не удалось открепиться'));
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
      {/* «Я» больше не вкладка — сюда приходят с аватарки на «Сегодня», значит нужен путь назад */}
      <Header back />
      {/* анкета — одной страницей поверх «Я», а не мастер первого входа заново */}
      {editing && me && <AnketaEditPanel client={me} onClose={() => setEditing(false)} />}
      <div className="screen stagger-in">
        {/* шапка как в «Роме»: подпись сверху, крупное имя, аватар справа */}
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, margin: '10px 0 14px' }}>
          <div style={{ minWidth: 0 }}>
            <p style={{ margin: '0 0 4px', fontSize: 14, color: 'var(--text-mute)', fontWeight: 500 }}>
              {/* уровень — когда есть опыт, как и на главной: «Уровень 1» с нулём XP ни о чём */}
              {game && game.xp > 0 ? `Уровень ${game.level} · ${game.title}` : isSelf ? 'Занимаюсь сам' : coach?.name ? `Тренер: ${coach.name}` : 'Профиль'}
            </p>
            <h1 className="display" style={{ fontSize: 'var(--t-display)', fontWeight: 'var(--w-black)' as unknown as number, letterSpacing: 'var(--tr-tight)', lineHeight: 1.05, margin: 0, overflowWrap: 'anywhere' }}>{name}</h1>
          </div>
          {/* тап по аватару — анкета: там фото, имя и дата рождения */}
          <button
            onClick={me ? () => setEditing(true) : undefined}
            aria-label="Изменить фото, имя и анкету"
            style={{ position: 'relative', padding: 0, border: 0, background: 'none', flexShrink: 0 }}
          >
            <Avatar name={name} size={56} src={avatar} />
            <span
              aria-hidden
              style={{
                position: 'absolute', right: 0, bottom: 0, width: 22, height: 22, borderRadius: 999, display: 'grid', placeItems: 'center',
                background: 'var(--text)', color: 'var(--bg)', border: '2px solid var(--bg)',
              }}
            >
              <Icon name="edit" size={11} strokeWidth={2.2} />
            </span>
          </button>
        </div>

        {/* три цифры за всё время — то, что накоплено и жалко бросать */}
        {game && game.workouts > 0 && (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, marginBottom: 16 }}>
            <StatTile value={String(game.workouts)} label={word(game.workouts, 'тренировка', 'тренировки', 'тренировок')} />
            <StatTile value={String(game.streakWeeks)} label={`${word(game.streakWeeks, 'неделя', 'недели', 'недель')} подряд`} />
            <StatTile value={String(Math.round(game.tonnage / 100) / 10).replace('.', ',')} label="тонн поднято" />
          </div>
        )}

        {/* что нового после обновления — переехало сюда с главной (там — точка на аватарке) */}
        <WhatsNewCard role="client" eligible={(game?.workouts ?? 0) >= 3} />

        {/* анкета — от неё зависят программы и рабочие веса, поэтому первой */}
        <ListCard>
          <ListRow first onClick={me ? () => setEditing(true) : undefined}>
            <RowIcon name="target" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Моя анкета</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1, lineHeight: 1.4 }}>
                {me?.primaryGoal
                  ? [me.primaryGoal, me.experienceLevel ? LEVEL_RU[me.experienceLevel] : null, me.environment ? GOAL_HINT[me.environment] : null].filter(Boolean).join(' · ')
                  : 'имя, фото, цель, опыт, травмы'}
              </div>
            </div>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </ListRow>
        </ListCard>

        <SectionTitle>Мои данные</SectionTitle>
        {/* у клиента тренера список пуст (питание — вкладкой, ИИ-тренер и заметки — только
            у занимающихся сами): пустая карточка рисовалась полоской */}
        {data.length > 0 && <ListCard style={{ marginBottom: 10 }}>
          {data.map((it, i) => (
            <ListRow key={it.panel} first={i === 0} onClick={() => show(it.panel, { clientId })}>
              <RowIcon name={it.icon} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>{it.title}</div>
                <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>{it.hint}</div>
              </div>
              <Icon name="chevron" size={16} color="var(--text-mute)" />
            </ListRow>
          ))}
        </ListCard>}

        {/* статьи — чтение, а не настройка: раньше строка пряталась в «Настройках»
            между темой и версией, а на главной занимала целый блок */}
        <ListCard>
          <ListRow first onClick={() => show('articles')}>
            {/* не «book»: книжка уже у «Заметок» строкой выше */}
            <RowIcon name="news" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Полезное</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>статьи о тренировках и еде</div>
            </div>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </ListRow>
          <ListRow onClick={() => show('glossary')}>
            <RowIcon name="search" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Словарик</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>запас, суперсет, разгрузка простыми словами</div>
            </div>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </ListRow>
          {/* вдвоём бросают реже (15.10.2026): с партнёром тренируются дольше и чаще —
              эффект Кёлера (Feltz 2011) и групповая сплочённость (Carron 1996) */}
          {/* ссылка с кодом fr_ (23.10.2026): видно, кто кого позвал, и у занимающегося сам — месяц
              Setly Pro обоим, когда друг проведёт первую тренировку (referral.ts) */}
          <ListRow onClick={() => void inviteFriend()}>
            <RowIcon name="users" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Позвать друга</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>
                {isSelf ? (friends?.rewarded ? `месяцев Setly Pro за друзей: ${friends.rewarded}` : 'первая тренировка друга — месяц Setly Pro обоим') : 'вдвоём бросают реже'}
              </div>
            </div>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </ListRow>
        </ListCard>

        <SectionTitle>{isSelf ? 'Живой тренер' : 'Мой тренер'}</SectionTitle>
        <ListCard>
          {isSelf ? (
            <ListRow first onClick={() => void joinCoach()}>
              <RowIcon name="link" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Появился тренер?</div>
                <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>подключиться по его ссылке-приглашению</div>
              </div>
              <Icon name="chevron" size={16} color="var(--text-mute)" />
            </ListRow>
          ) : (
            <>
              <ListRow first>
                <Avatar name={coach?.name ?? 'Тренер'} size={34} src={coach?.avatarFileId ? photoUrl(coach.avatarFileId) : coach?.telegramPhotoUrl ?? null} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>{coach?.name ?? 'Тренер'}</div>
                  <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>видит твои тренировки и самочувствие</div>
                </div>
              </ListRow>
              <ListRow onClick={() => show('chat', { clientId })}>
                <RowIcon name="chat" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Переписка с тренером</div>
                  <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>вопросы, советы, перенос тренировки</div>
                </div>
                <Icon name="chevron" size={16} color="var(--text-mute)" />
              </ListRow>
              {/* сменить тренера или уйти заниматься самому — раньше уйти было нельзя вовсе */}
              <ListRow onClick={() => void joinCoach(true)}>
                <RowIcon name="link" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Сменить тренера</div>
                  <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>по ссылке или коду нового тренера</div>
                </div>
                <Icon name="chevron" size={16} color="var(--text-mute)" />
              </ListRow>
              <ListRow onClick={() => void leaveCoach()}>
                <RowIcon name="close" />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Открепиться от тренера</div>
                  <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>заниматься самому, анкета сохранится</div>
                </div>
                <Icon name="chevron" size={16} color="var(--text-mute)" />
              </ListRow>
            </>
          )}
        </ListCard>

        <ListCard style={{ marginTop: 14 }}>
          <ListRow first onClick={() => setSettingsOpen(!settingsOpen)}>
            <RowIcon name="settings" />
            <div style={{ flex: 1, minWidth: 0, fontWeight: 600, fontSize: 'var(--t-md)' }}>Настройки</div>
            <Icon name="chevron" size={16} color="var(--text-mute)" style={{ transform: settingsOpen ? 'rotate(-90deg)' : 'rotate(90deg)', transition: 'transform .2s' }} />
          </ListRow>
          {settingsOpen && <>
          <ListRow onClick={() => show('appearance')}>
            <RowIcon name={theme === 'dark' ? 'moon' : 'sun'} />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Оформление</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>{THEME_RU[themePref]}</div>
            </div>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </ListRow>
          {/* пауза: болею / травма / отпуск — серия не сгорает (как «перерыв» в Gentler Streak) */}
          {me && (
            <ListRow onClick={() => setPauseOpen(true)}>
              <RowIcon name="sleep" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Пауза в тренировках</div>
                <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>
                  {me.pause ? `${PAUSE_INFO[me.pause.reason].label} ${pauseUntil(me.pause.until)}` : 'болею, травма или отпуск — серия не сгорит'}
                </div>
              </div>
              <Icon name="chevron" size={16} color="var(--text-mute)" />
            </ListRow>
          )}
          <HomeScreenRow icon={<RowIcon name="home" />} />
          {/* сайт: в Telegram — «в браузере», на сайте — «на экран телефона» */}
          <WebAppRows icon={(n) => <RowIcon name={n} />} />
          {/* экскурсия по приложению — повторить, если что-то забылось */}
          <ListRow onClick={() => { go('/me', 'tab'); window.setTimeout(() => useTour.getState().start('client'), 600); }}>
            <RowIcon name="sparkles" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Как пользоваться приложением</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>короткая экскурсия по кнопкам</div>
            </div>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </ListRow>
          {isSelf && (
            <ListRow>
              <RowIcon name="chart" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Итоги недели в Telegram</div>
                <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>в воскресенье: тренировки, рекорды, серия</div>
              </div>
              <Switch stretch label="Итоги недели в Telegram" on={settings?.weeklyRecaps ?? true} onChange={(on) => void setRecaps(on)} />
            </ListRow>
          )}
          {isSelf && (
            <ListRow>
              <RowIcon name="bolt" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 'var(--t-md)' }}>Напомнить вернуться</div>
                <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>если 4 дня без тренировки — одно сообщение в Telegram</div>
              </div>
              <Switch stretch label="Напомнить вернуться" on={settings?.comebackNudges ?? true} onChange={(on) => void setComeback(on)} />
            </ListRow>
          )}
          {/* на сайте — «Выйти», последней строкой */}
          <LogoutRow icon={<RowIcon name="back" />} />
          </>}
        </ListCard>

        {/* удалить аккаунт и данные — внутри настроек, отдельной карточкой в самом низу */}
        {settingsOpen && <div style={{ marginTop: 12 }}><DeleteAccountRow /></div>}

      </div>
      <PauseSheet open={pauseOpen} onClose={() => setPauseOpen(false)} clientId={clientId} pause={me?.pause} forClient />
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

function StatTile({ value, label }: { value: string; label: string }) {
  return (
    // поля поуже: на 320px «тренировок» не влезало в плитку
    <div style={{ background: 'var(--surface)', borderRadius: 18, padding: '13px 9px 12px 11px', boxShadow: 'var(--card-shadow)', minWidth: 0 }}>
      <b className="display" style={{ display: 'block', fontSize: 20, fontWeight: 600, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>{value}</b>
      <span style={{ display: 'block', fontSize: 13, color: 'var(--text-mute)', lineHeight: 1.25, marginTop: 4 }}>{label}</span>
    </div>
  );
}
