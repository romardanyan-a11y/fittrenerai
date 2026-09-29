import type React from 'react';
import { useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { useBuilder } from '../store/builder.js';
import { useTour } from '../components/Tour.js';
import { useTransitionNav } from '../lib/transitions.js';
import { Header } from '../components/Header.js';
import { Pill, SectionTitle, ListCard, ListRow, Avatar, Button, Switch } from '../components/ui.js';
import { Icon, type IconName } from '../components/Icon.js';
import { errorText } from '../lib/errors.js';
import { photoUrl } from '../lib/media.js';
import { askPaymentDetails } from '../lib/coachSettings.js';
import { useQueryClient } from '@tanstack/react-query';

/** Вкладка «Я»: тариф, деньги, рост и настройки тренера в одном месте. */
const THEME_RU = { dark: 'тёмная', light: 'светлая', auto: 'как в Telegram' } as const;
const ACCENT_RU = { volt: 'вольт', sky: 'небо', iris: 'ирис', graphite: 'графит' } as const;

export function ProfileScreen() {
  const go = useTransitionNav();
  const session = useApp((s) => s.session);
  const theme = useApp((s) => s.theme);
  const themePref = useApp((s) => s.themePref);
  const accent = useApp((s) => s.accent);
  const show = useOverlay((s) => s.show);
  const { data: sub } = useQuery({ queryKey: ['subscription'], queryFn: () => api.getSubscription() });
  const { data: templates = [] } = useQuery({ queryKey: ['templates'], queryFn: () => api.getTemplates() });
  const qc = useQueryClient();
  const confirm = useApp((s) => s.confirm);
  const toast = useApp((s) => s.toast);
  const setSession = useApp((s) => s.setSession);
  const [avatarBusy, setAvatarBusy] = useState(false);
  const { data: coachSettings } = useQuery({ queryKey: ['coach-settings'], queryFn: () => api.getCoachSettings() });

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
  const items: Array<{ icon: IconName; title: string; hint: string; onClick: () => void }> = [
    { icon: 'card', title: 'Тариф и оплата', hint: sub ? `${sub.planCode.toUpperCase()} · ${sub.currentClients}/${sub.maxClients} клиентов` : 'план и лимиты', onClick: () => show('billing') },
    // база упражнений — больше не нижняя вкладка: справочник, а не ежедневный экран
    { icon: 'dumbbell', title: 'База упражнений', hint: 'техника, видео, свои упражнения', onClick: () => show('db') },
    { icon: 'blocks', title: 'Своя тренировка', hint: 'собрать шаблон: упражнения, подходы, вес', onClick: () => { useBuilder.getState().start(); show('builder'); } },
    { icon: 'note', title: 'Полезные материалы', hint: 'статьи для клиентов: тренировки, питание, сон', onClick: () => show('articles') },
    { icon: 'gift', title: 'Пригласить тренера', hint: 'коллега придёт — обоим месяц Pro', onClick: () => show('referral') },
    { icon: 'chart', title: 'Мой бизнес', hint: 'выручка, удержание, загрузка недели', onClick: () => show('analytics') },
    { icon: 'calendar', title: 'Самозапись клиентов', hint: 'рабочие часы — клиенты сами выбирают время', onClick: () => show('availability') },
  ];

  return (
    <>
      <Header />
      <div className="screen" style={{ paddingBottom: 96 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, margin: '4px 0 14px' }}>
          <Avatar
            name={session?.user.displayName ?? 'Тренер'}
            size={56}
            src={session?.user.avatarFileId ? photoUrl(session.user.avatarFileId) : session?.user.telegramPhotoUrl ?? null}
          />
          <div style={{ flex: 1, minWidth: 0 }}>
            <h1 className="display" style={{ fontSize: 22, fontWeight: 800, margin: 0 }}>
              {session?.user.displayName ?? 'Тренер'}
            </h1>
            <p style={{ color: 'var(--text-mute)', fontSize: 12.5, margin: '2px 0 0' }}>
              {sub ? `Тариф ${sub.planCode.toUpperCase()}` : 'Личный кабинет'}
              {sub?.currentPeriodEnd ? ` · продление ${sub.currentPeriodEnd}` : ''}
            </p>
          </div>
          <Button variant="surface" disabled={avatarBusy} onClick={() => avatarInputRef.current?.click()} style={{ minHeight: 32, padding: '0 10px', fontSize: 11.5, flexShrink: 0 }}>
            {avatarBusy ? '…' : session?.user.avatarFileId ? 'Сменить' : 'Фото'}
          </Button>
          {session?.user.avatarFileId && (
            <button
              onClick={removeAvatar}
              disabled={avatarBusy}
              title="Убрать фото"
              style={{ width: 32, height: 32, borderRadius: 9, color: 'var(--fatigued)', display: 'grid', placeItems: 'center', flexShrink: 0, background: 'none', border: 'none' }}
            >
              <Icon name="trash" size={15} />
            </button>
          )}
          <input ref={avatarInputRef} type="file" accept="image/*" onChange={onPickAvatar} style={{ display: 'none' }} />
        </div>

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
                {THEME_RU[themePref]} · {ACCENT_RU[accent]}
              </div>
            </div>
            <Icon name="chevron" size={16} color="var(--text-mute)" />
          </ListRow>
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
            <Switch label="Утренняя сводка в Telegram" on={coachSettings?.morningPlan ?? true} onChange={(on) => void setToggle('morningPlan', on)} />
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
            <Switch label="Продление пакета" on={coachSettings?.renewalOffers ?? true} onChange={(on) => void setToggle('renewalOffers', on)} />
          </ListRow>

          <ListRow>
            <SettingIcon name="chart" />
            <div style={{ flex: 1, minWidth: 0 }}>
              <div style={{ fontWeight: 700, fontSize: 'var(--t-md)' }}>Итоги недели клиентам</div>
              <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 1 }}>
                в воскресенье: тренировки, рекорды, цель
              </div>
            </div>
            <Switch label="Итоги недели клиентам" on={coachSettings?.weeklyRecaps ?? true} onChange={(on) => void setToggle('weeklyRecaps', on)} />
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
                  display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden',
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
        </ListCard>
        {/* Лицензия рисунков (CC BY-SA 4.0) требует указать авторов — и это честно */}
        <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', lineHeight: 1.5, margin: '12px 4px 0' }}>
          Рисунки упражнений — <a href="https://github.com/everkinetic/data" target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>Everkinetic</a>,
          {' '}CC BY-SA 4.0 (фон убран под тему). Остальные рисунки сделаны по фото{' '}
          <a href="https://github.com/yuhonas/free-exercise-db" target="_blank" rel="noreferrer" style={{ color: 'inherit' }}>free-exercise-db</a>, общественное достояние.
        </div>
        {/* Метка сборки — первое, что проверяют после выкладки: доехала ли новая
            версия. Настройкой она не была, а в списке настроек выглядела как ещё
            один пункт, который зачем-то надо понять. Внизу мелко — найдёт тот,
            кто ищет, и не мешает остальным. */}
        <div className="mono" style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', margin: '8px 4px 0' }}>
          версия {__BUILD__}
        </div>
      </div>
    </>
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

const iconBtn: React.CSSProperties = {
  width: 34, height: 34, borderRadius: 10, flexShrink: 0,
  display: 'grid', placeItems: 'center',
  border: '1px solid var(--line)', background: 'var(--surface-2)', color: 'var(--text-dim)',
};
