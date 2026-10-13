import type React from 'react';
import { useEffect, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { planByCode } from '@fit/shared/data';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { useBuilder } from '../store/builder.js';
import { useTour } from '../components/Tour.js';
import { useTransitionNav } from '../lib/transitions.js';
import { Header } from '../components/Header.js';
import { WhatsNewCard } from '../components/WhatsNew.js';
import { Pill, SectionTitle, ListCard, ListRow, Avatar, Button, Switch } from '../components/ui.js';
import { CoachMeA, CoachMeB } from '../components/ProfileVariants.js';
import { Icon, type IconName } from '../components/Icon.js';
import { errorText } from '../lib/errors.js';
import { photoUrl } from '../lib/media.js';
import { askPaymentDetails } from '../lib/coachSettings.js';
import { rubShort } from '../lib/money.js';
import { pluralRu } from '@fit/domain';

/** слово без числа: «тренировка / тренировки / тренировок» */
const word = (n: number, one: string, few: string, many: string) => pluralRu(n, one, few, many).replace(/^\S+ /, '');
/** «из 1 клиента», «из 5 клиентов» — после «из» число и родительный падеж */
const ofClients = (n: number) => (n % 10 === 1 && n % 100 !== 11 ? 'клиента' : 'клиентов');
import { useQueryClient } from '@tanstack/react-query';
import { HomeScreenRow, WebAppRows, LogoutRow } from '../components/HomeScreenRow.js';
import { DeleteAccountRow } from '../components/DeleteAccount.js';

/** Вкладка «Я»: тариф, деньги, рост и настройки тренера в одном месте. */
const THEME_RU = { dark: 'Тёмная тема', light: 'Светлая тема', auto: 'Тема как в Telegram' } as const;

export function ProfileScreen() {
  const go = useTransitionNav();
  const session = useApp((s) => s.session);
  const theme = useApp((s) => s.theme);
  const themePref = useApp((s) => s.themePref);
  const show = useOverlay((s) => s.show);
  // «Тарифы» по ссылке (кнопка бота «Тарифы», возврат с сайта оплаты): ?billing=1 — сразу шторка
  useEffect(() => {
    if (new URLSearchParams(window.location.search).has('billing')) show('billing');
  }, [show]);
  const { data: sub } = useQuery({ queryKey: ['subscription'], queryFn: () => api.getSubscription() });
  const { data: templates = [] } = useQuery({ queryKey: ['templates'], queryFn: () => api.getTemplates() });
  const qc = useQueryClient();
  const confirm = useApp((s) => s.confirm);
  const toast = useApp((s) => s.toast);
  const setSession = useApp((s) => s.setSession);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const { data: coachSettings } = useQuery({ queryKey: ['coach-settings'], queryFn: () => api.getCoachSettings() });
  // тот же запрос, что в «Мой бизнес» и на «Сегодня» — для плиток под именем
  const { data: analytics } = useQuery({ queryKey: ['coach-analytics'], queryFn: () => api.getCoachAnalytics() });

  type Toggle = 'morningPlan' | 'renewalOffers' | 'weeklyRecaps';
  const TOGGLE_TOAST: Record<Toggle, [string, string]> = {
    morningPlan: ['Утренняя сводка включена — пришлём в 7–12 утра, если есть что сказать', 'Утренняя сводка выключена'],
    renewalOffers: ['Бот сам предложит клиенту продление, когда останется 1–2 занятия', 'Предложения продления выключены'],
    weeklyRecaps: ['Клиенты получат итог недели в воскресенье вечером', 'Итоги недели клиентам выключены'],
  };
  async function setToggle(key: Toggle, on: boolean) {
    // переключатель откликается сразу; при ошибке откатываем
    const prev = coachSettings;
    qc.setQueryData(['coach-settings'], {
      ...(prev ?? { paymentDetails: null, morningPlan: true, renewalOffers: true, weeklyRecaps: true }),
      [key]: on,
    });
    try {
      qc.setQueryData(['coach-settings'], await api.updateCoachSettings({ [key]: on }));
      toast(TOGGLE_TOAST[key][on ? 0 : 1]);
    } catch (err) {
      qc.setQueryData(['coach-settings'], prev);
      toast(errorText(err, 'Не удалось сохранить'));
    }
  }
  const avatarInputRef = useRef<HTMLInputElement>(null);

  async function onPickAvatar(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !session) return;
    if (file.size > 20 * 1024 * 1024) { toast('Фото больше 20 МБ'); return; }
    setAvatarBusy(true);
    try {
      const { fileId } = await api.uploadMyAvatar(file);
      setSession({ ...session, user: { ...session.user, avatarFileId: fileId } });
      toast('Фото обновлено ✓');
    } catch (err) {
      toast(errorText(err, 'Не удалось загрузить фото'));
    } finally {
      setAvatarBusy(false);
    }
  }

  async function removeAvatar() {
    if (!session) return;
    setAvatarBusy(true);
    try {
      await api.deleteMyAvatar();
      setSession({ ...session, user: { ...session.user, avatarFileId: null } });
    } finally {
      setAvatarBusy(false);
    }
  }

  // «Рассылка клиентам» и «Пригласить клиента» жили и здесь, и на вкладке
  // «Клиенты». Две двери в одну комнату путают: какая из них «правильная»?
  // Остались там, где под рукой сами клиенты.
  type Item = { icon: IconName; title: string; hint: string; onClick: () => void };
  // Семь пунктов одним списком читались как свалка. Две группы: чем работаю с
  // клиентами каждый день — и деньги/тариф, куда заходят раз в месяц.
  const work: Item[] = [
    { icon: 'calendar', title: 'Самозапись клиентов', hint: 'рабочие часы — клиенты сами выбирают время', onClick: () => show('availability') },
    // база упражнений — больше не нижняя вкладка: справочник, а не ежедневный экран
    { icon: 'dumbbell', title: 'База упражнений', hint: 'техника, видео, свои упражнения', onClick: () => show('db') },
    { icon: 'blocks', title: 'Своя тренировка', hint: 'собрать шаблон: упражнения, подходы, вес', onClick: () => { useBuilder.getState().start(); show('builder'); } },
    { icon: 'note', title: 'Полезные материалы', hint: 'статьи для клиентов: тренировки, питание, сон', onClick: () => show('articles') },
    // свои рецепты — клиенты видят их в «Питании → Рецепты → От тренера»
    { icon: 'utensils', title: 'Мои рецепты', hint: 'клиенты увидят их в «Питании», КБЖУ посчитаю сам', onClick: () => show('recipes') },
  ];
  const business: Item[] = [
    { icon: 'chart', title: 'Мой бизнес', hint: 'выручка, удержание, загрузка недели', onClick: () => show('analytics') },
    { icon: 'card', title: 'Тариф и оплата', hint: sub ? `${sub.status === 'grace' ? 'всё открыто' : sub.status === 'trialing' ? 'пробный Pro' : planByCode(sub.planCode)?.name ?? 'Бесплатный'} · ${sub.currentClients}/${sub.maxClients} ${ofClients(sub.maxClients)}` : 'план и лимиты', onClick: () => show('billing') },
    { icon: 'gift', title: 'Пригласить тренера', hint: 'коллега придёт — обоим месяц Pro', onClick: () => show('referral') },
  ];
  const menu = (list: Item[]) => (
    <ListCard>
      {list.map((it, i) => (
        <ListRow key={it.title} first={i === 0} onClick={it.onClick}>
          <SettingIcon name={it.icon} />
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>{it.title}</div>
            <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>{it.hint}</div>
          </div>
          <Icon name="chevron" size={16} color="var(--text-mute)" />
        </ListRow>
      ))}
    </ListCard>
  );
  const periodEnd = sub?.currentPeriodEnd
    ? new Date(`${sub.currentPeriodEnd.slice(0, 10)}T12:00:00`).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' })
    : null;

  // варианты оформления (13.10.2026): ?me=a — «железная карточка» и плитки, ?me=b — фото-плитки
  const variant = new URLSearchParams(window.location.search).get('me');
  const planLine = sub ? `${sub.status === 'grace' ? 'Тренер · всё открыто' : `Тариф ${sub.status === 'trialing' ? 'пробный ' : ''}${planByCode(sub.planCode)?.name ?? 'Бесплатный'}`}${periodEnd ? ` · до ${periodEnd}` : ''}` : 'Тренер';
  const meStats = [
    { value: sub ? String(sub.currentClients) : '—', label: sub ? `из ${sub.maxClients} ${ofClients(sub.maxClients)}` : 'клиентов', onClick: () => go('/clients', 'tab') },
    { value: analytics ? String(analytics.sessionsThisMonth) : '—', label: 'тренировок в месяце', onClick: () => show('analytics') },
    { value: analytics ? rubShort(analytics.revenueRub) : '—', label: 'выручка, ₽', onClick: () => show('analytics') },
  ];
  const avatarBtn = (size: number, ring?: boolean) => (
    <button
      onClick={() => avatarInputRef.current?.click()}
      disabled={avatarBusy}
      aria-label={session?.user.avatarFileId ? 'Сменить фото' : 'Добавить фото'}
      style={{ position: 'relative', padding: 0, border: 0, background: 'none', flexShrink: 0, opacity: avatarBusy ? 0.5 : 1, borderRadius: 999, boxShadow: ring ? '0 0 0 3px rgba(255,255,255,.16)' : undefined }}
    >
      <Avatar name={session?.user.displayName ?? 'Тренер'} size={size} src={session?.user.avatarFileId ? photoUrl(session.user.avatarFileId) : session?.user.telegramPhotoUrl ?? null} />
      <span aria-hidden style={{ position: 'absolute', right: -2, bottom: -2, width: 24, height: 24, borderRadius: 999, display: 'grid', placeItems: 'center', background: ring ? '#fff' : 'var(--text)', color: ring ? '#171819' : 'var(--bg)', border: `2px solid ${ring ? '#171819' : 'var(--bg)'}` }}>
        <Icon name="camera" size={12} strokeWidth={2.2} />
      </span>
    </button>
  );

  return (
    <>
      <Header />
      <div className="screen">
        {variant === 'a' && <CoachMeA name={session?.user.displayName ?? 'Тренер'} planLine={planLine} avatar={avatarBtn(60, true)} stats={meStats} work={work} business={business} />}
        {variant === 'b' && <CoachMeB name={session?.user.displayName ?? 'Тренер'} planLine={planLine} avatar={avatarBtn(72)} stats={meStats} work={work} business={business} />}
        {variant && <input ref={avatarInputRef} type="file" accept="image/*" onChange={onPickAvatar} style={{ display: 'none' }} />}
        {!variant && (<>
        {/* шапка как у клиента в «Я» («Рома»): подпись сверху, крупное имя, аватар справа.
            Тап по аватару — сменить фото */}
        <div style={{ display: 'flex', alignItems: 'flex-end', justifyContent: 'space-between', gap: 12, margin: '10px 0 14px' }}>
          <div style={{ minWidth: 0 }}>
            <p style={{ margin: '0 0 4px', fontSize: 13, color: 'var(--text-mute)', fontWeight: 500 }}>
              {/* название тарифа словами («Pro 25»), а не код «PRO25»; пока оплата не подключена — «всё открыто» */}
              {sub ? `${sub.status === 'grace' ? 'Тренер · всё открыто' : `Тариф ${sub.status === 'trialing' ? 'пробный ' : ''}${planByCode(sub.planCode)?.name ?? 'Бесплатный'}`}${periodEnd ? ` · до ${periodEnd}` : ''}` : 'Тренер'}
            </p>
            <h1 className="display" style={{ fontSize: 28, fontWeight: 700, lineHeight: 1.1, margin: 0, overflowWrap: 'anywhere' }}>
              {session?.user.displayName ?? 'Тренер'}
            </h1>
          </div>
          <button
            onClick={() => avatarInputRef.current?.click()}
            disabled={avatarBusy}
            aria-label={session?.user.avatarFileId ? 'Сменить фото' : 'Добавить фото'}
            style={{ position: 'relative', padding: 0, border: 0, background: 'none', flexShrink: 0, opacity: avatarBusy ? 0.5 : 1 }}
          >
            <Avatar
              name={session?.user.displayName ?? 'Тренер'}
              size={56}
              src={session?.user.avatarFileId ? photoUrl(session.user.avatarFileId) : session?.user.telegramPhotoUrl ?? null}
            />
            <span
              aria-hidden
              style={{
                position: 'absolute', right: 0, bottom: 0, width: 22, height: 22, borderRadius: 999, display: 'grid', placeItems: 'center',
                background: 'var(--text)', color: 'var(--bg)', border: '2px solid var(--bg)',
              }}
            >
              <Icon name="camera" size={12} strokeWidth={2.2} />
            </span>
          </button>
          <input ref={avatarInputRef} type="file" accept="image/*" onChange={onPickAvatar} style={{ display: 'none' }} />
        </div>

        {/* три цифры — как у клиента в «Я»: клиенты, тренировки за месяц, выручка */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, minmax(0, 1fr))', gap: 8, marginBottom: 16 }}>
          <StatTile icon="users" tone="green" value={sub ? String(sub.currentClients) : '—'} label={sub ? `из ${sub.maxClients} ${ofClients(sub.maxClients)}` : 'клиентов'} onClick={() => go('/clients', 'tab')} />
          <StatTile icon="dumbbell" tone="red" value={analytics ? String(analytics.sessionsThisMonth) : '—'} label={`${analytics ? word(analytics.sessionsThisMonth, 'тренировка', 'тренировки', 'тренировок') : 'тренировок'} в месяце`} onClick={() => show('analytics')} />
          <StatTile icon="chart" value={analytics ? rubShort(analytics.revenueRub) : '—'} label="выручка, ₽" onClick={() => show('analytics')} />
        </div>

        {/* Меню было стопкой из семи отдельных карточек с семью зелёными значками —
            ёлка, на которой ничего не выделено. Это список разделов: одна
            поверхность, значки нейтральные, акцент на экране не тратится. */}
        <SectionTitle>Работа с клиентами</SectionTitle>
        {menu(work)}
        <SectionTitle>Бизнес</SectionTitle>
        {menu(business)}
        </>)}

        {/* что нового после обновления — под меню: экран «Я» начинался с неё (разбор 08.10.2026);
            о новом и так говорит точка на аватарке на «Сегодня» */}
        {sub && <div style={{ marginTop: 14 }}><WhatsNewCard role="coach" eligible={sub.currentClients > 0} /></div>}

        {templates.length > 0 && (
          <>
            <SectionTitle>Мои тренировки</SectionTitle>
            <ListCard>
              {templates.map((t, ti) => (
                // тап по строке — открыть тренировку и править (раньше — отдельный карандаш 34 px
                // рядом с корзиной); «удалить» остаётся рядом, цель 44 px
                <ListRow
                  key={t.id}
                  first={ti === 0}
                  onClick={() => { useBuilder.getState().loadTemplate(t); show('builder'); }}
                  openLabel={`Править «${t.title}»`}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ overflowWrap: 'break-word', fontWeight: 700, fontSize: 'var(--t-md)' }}>
                      {t.title}
                    </div>
                    <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 2 }}>
                      {t.exercises.length} упр. · {t.exercises.reduce((a, e) => a + e.sets, 0)} подходов
                    </div>
                  </div>
                  <button
                    onClick={async (e) => {
                      e.stopPropagation();
                      const ok = await confirm({ title: `Удалить «${t.title}»?`, confirmLabel: 'Удалить', cancelLabel: 'Оставить' });
                      if (!ok) return;
                      try {
                        await api.deleteTemplate(t.id);
                        await qc.invalidateQueries({ queryKey: ['templates'] });
                      } catch { toast('Не удалось удалить'); }
                    }}
                    style={{ width: 44, height: 44, margin: '-5px -8px -5px 0', borderRadius: 12, flexShrink: 0, display: 'grid', placeItems: 'center', border: 0, background: 'none', color: 'var(--text-mute)' }}
                    aria-label={`Удалить «${t.title}»`}
                  >
                    <Icon name="trash" size={16} />
                  </button>
                  <Icon name="chevron" size={16} color="var(--text-mute)" style={{ flexShrink: 0 }} />
                </ListRow>
              ))}
            </ListCard>
          </>
        )}

        <SectionTitle>Настройки</SectionTitle>
        <ListCard>
          <ListRow first onClick={() => show('appearance')}>
            <span
              style={{
                width: 34, height: 34, borderRadius: 'var(--r-md)', flexShrink: 0, display: 'grid', placeItems: 'center',
                background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text-dim)',
              }}
            >
              <Icon name={theme === 'dark' ? 'moon' : 'sun'} size={17} />
            </span>
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Оформление</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>
                {THEME_RU[themePref]}
              </div>
            </div>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </ListRow>
          {session?.user.avatarFileId && (
            <ListRow onClick={() => void removeAvatar()}>
              <SettingIcon name="trash" />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Убрать фото</div>
                <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>вернуть фото из Telegram или инициалы</div>
              </div>
            </ListRow>
          )}
          <HomeScreenRow icon={<SettingIcon name="home" />} />
          {/* сайт: в Telegram — «в браузере», на сайте — «на экран телефона» */}
          <WebAppRows icon={(n) => <SettingIcon name={n} />} />
          {/* экскурсия по приложению — повторить, если что-то забылось */}
          <ListRow onClick={() => { go('/today', 'tab'); window.setTimeout(() => useTour.getState().start('coach'), 600); }}>
            <SettingIcon name="sparkles" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Как пользоваться приложением</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>короткая экскурсия по кнопкам</div>
            </div>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </ListRow>

          {/* Утренняя сводка приходит в бота — вкладка «Сегодня» коротко: тренировки дня,
              дни рождения, пакеты на исходе, кто пропал. Кому не нужно — выключает здесь,
              не отписываясь от бота целиком. */}
          <ListRow>
            <SettingIcon name="sun" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Утренняя сводка в Telegram</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>
                тренировки дня, дни рождения, пакеты, кто пропал
              </div>
            </div>
            <Switch stretch label="Утренняя сводка в Telegram" on={coachSettings?.morningPlan ?? true} onChange={(on) => void setToggle('morningPlan', on)} />
          </ListRow>

          {/* Продление, о котором не вспомнили вовремя, — пропущенная неделя, а то и
              ушедший клиент. Бот предлагает сам, со счётом по реквизитам ниже. */}
          <ListRow>
            <SettingIcon name="ticket" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Продление пакета</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>
                бот предложит клиенту, когда останется 1–2 занятия
              </div>
            </div>
            <Switch stretch label="Продление пакета" on={coachSettings?.renewalOffers ?? true} onChange={(on) => void setToggle('renewalOffers', on)} />
          </ListRow>

          <ListRow>
            <SettingIcon name="chart" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Итоги недели клиентам</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>
                в воскресенье: тренировки, рекорды, цель
              </div>
            </div>
            <Switch stretch label="Итоги недели клиентам" on={coachSettings?.weeklyRecaps ?? true} onChange={(on) => void setToggle('weeklyRecaps', on)} />
          </ListRow>

          <ListRow onClick={() => void askPaymentDetails(qc, coachSettings?.paymentDetails ?? null)}>
            <SettingIcon name="money" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Реквизиты для счетов</div>
              {/* две строки максимум: реквизиты бывают длинными, а обрезать их
                  посреди номера карты хуже, чем перенести */}
              <div
                style={{
                  fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1, overflowWrap: 'anywhere',
                }}
              >
                {coachSettings?.paymentDetails ?? 'клиент увидит их в счёте за пакет'}
              </div>
            </div>
            <Pill>{coachSettings?.paymentDetails ? 'изменить' : 'указать'}</Pill>
          </ListRow>

          {/* «Календарь телефона» переехал в «Расписание» (он был в обоих местах):
              выгружают расписание — там его и ищут. «Мой Telegram-ID» убран: это
              техническая строка, тренеру в работе она не нужна. */}
          {/* на сайте — «Выйти», последней строкой */}
          <LogoutRow icon={<SettingIcon name="back" />} />
        </ListCard>
        {/* удалить аккаунт тренера — запросом владельцу, отдельной карточкой в самом низу */}
        <div style={{ marginTop: 12 }}><DeleteAccountRow coach /></div>
        {/* подпись к картинкам упражнений — в базе упражнений, версия сборки — в «Оформлении»:
            внизу «Я» они только мешали (просьба владельца) */}
      </div>
    </>
  );
}

const TILE_TONE = {
  red: { bg: 'var(--tint-red)', fg: 'var(--plate-red)' },
  green: { bg: 'var(--tint-green)', fg: 'var(--plate-green-text)' },
} as const;

/**
 * Плитка-цифра — та же, что у клиента в «Я», со значком в круге подложки, как плитки
 * «Недели» (08.10.2026: «Я» тренера был серым целиком): клиенты — зелёным, как «Клиенты»
 * на «Сегодня», тренировки — красным; у выручки смысла блина нет — значок тушью на лунке.
 */
function StatTile({ value, label, onClick, icon, tone }: { value: string; label: string; onClick?: () => void; icon: IconName; tone?: keyof typeof TILE_TONE }) {
  return (
    <button
      onClick={onClick}
      style={{
        textAlign: 'left', border: 0, color: 'var(--text)', background: 'var(--surface)', borderRadius: 18,
        padding: '13px 9px 12px 11px', boxShadow: 'var(--card-shadow)', minWidth: 0,
      }}
    >
      <span aria-hidden style={{ display: 'grid', placeItems: 'center', width: 30, height: 30, borderRadius: 999, marginBottom: 8, background: tone ? TILE_TONE[tone].bg : 'var(--surface-2)', color: tone ? TILE_TONE[tone].fg : 'var(--text-dim)' }}>
        <Icon name={icon} size={16} strokeWidth={2.3} />
      </span>
      <b className="display" style={{ display: 'block', fontSize: 20, fontWeight: 800, lineHeight: 1.1, fontVariantNumeric: 'tabular-nums' }}>{value}</b>
      <span style={{ display: 'block', fontSize: 12, color: 'var(--text-mute)', lineHeight: 1.25, marginTop: 4 }}>{label}</span>
    </button>
  );
}

/** Нейтральный значок строки настроек. */
function SettingIcon({ name }: { name: IconName }) {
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

