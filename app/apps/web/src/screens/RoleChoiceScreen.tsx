import heroCoachClient from '../assets/hero/coach-client.webp';
import { track } from '../lib/analytics.js';
import { useState } from 'react';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { errorText } from '../lib/errors.js';
import { Icon } from '../components/Icon.js';
import { APP_NAME } from '@fit/shared';

/**
 * Экран выбора роли для «гостя» — того, кто зашёл в приложение вхолодную, без
 * приглашения. Вместо молчаливого создания тренерского аккаунта человек сам
 * решает: он тренер (заводит клиентов), занимается сам или ждёт приглашение от тренера.
 */
export function RoleChoiceScreen() {
  const setSession = useApp((s) => s.setSession);
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const [mode, setMode] = useState<'choice' | 'invite'>('choice');
  const [code, setCode] = useState('');
  const [busy, setBusy] = useState(false);
  const [codeError, setCodeError] = useState<string | null>(null);

  async function becomeCoach() {
    // роль тренера потом не сменить на «занимаюсь сам» — одно случайное касание первого экрана
    // не должно её выбирать (разбор Impeccable 05.10)
    const ok = await confirm({
      title: 'Вы тренер?',
      message: 'Приложение откроется для тренера: клиенты, программы, расписание, оплаты. Если тренируетесь сами — выберите «Занимаюсь сам».',
      confirmLabel: 'Да, я тренер',
      cancelLabel: 'Назад',
      // не удаление — обычная главная кнопка, а не тёмно-красная «опасная»
      danger: false,
    });
    if (!ok) return;
    setBusy(true);
    try {
      setSession(await api.becomeCoach());
    } catch (e) {
      toast(errorText(e, 'Не удалось создать аккаунт тренера'));
    } finally {
      setBusy(false);
    }
  }

  async function becomeSelf() {
    setBusy(true);
    try {
      setSession(await api.becomeSelf());
    } catch (e) {
      toast(errorText(e, 'Не удалось начать'));
    } finally {
      setBusy(false);
    }
  }

  async function redeem() {
    // ошибка — под полем и остаётся, пока не исправят: тост внизу исчезал раньше, чем его
    // успевали прочитать, и был далеко от поля (разбор 12.10.2026)
    if (!code.trim()) { setCodeError('Вставь ссылку от тренера или код из 6 символов'); return; }
    setCodeError(null);
    setBusy(true);
    try {
      setSession(await api.redeemInvite(code.trim(), { consented: true }));
      toast('Теперь ты с тренером ✓');
    } catch (e) {
      const c = e instanceof Error ? e.message : '';
      setCodeError(c === 'INVALID_INVITE' ? 'Код не подошёл — попроси тренера прислать ссылку заново' : errorText(e, 'Не удалось присоединиться — попробуй ещё раз'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="app-frame" style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', justifyContent: mode === 'choice' ? 'flex-start' : 'center', padding: mode === 'choice' ? '16px 24px 24px' : 24 }}>
      {/* первый кадр — люди в зале, а не пустой экран с логотипом: владелец 14.10.2026 —
          «больше показывал бы тело, результаты… чтобы максимально мотивировать» */}
      {mode === 'choice' && (
        <div className="first-hero" style={{ maxWidth: 360, width: '100%', margin: '0 auto 20px' }}>
          <img src={heroCoachClient} alt="Тренер страхует клиентку на жиме лёжа" />
          <span className="first-hero-badge"><img src="/icon-192.png" alt="" width={28} height={28} />{APP_NAME}</span>
        </div>
      )}
      <div style={{ textAlign: 'center', marginBottom: mode === 'choice' ? 18 : 28 }}>
        {mode !== 'choice' && (
          <>
            <img src="/icon-192.png" alt="" width={84} height={84} style={{ display: 'block', margin: '0 auto 14px', borderRadius: 22 }} />
            <div className="display" style={{ fontSize: 26, color: 'var(--volt-text)', fontWeight: 650 }}>{APP_NAME}</div>
          </>
        )}
        <div style={mode === 'choice' ? { color: 'var(--text)', fontSize: 20, fontWeight: 650, lineHeight: 1.25 } : { color: 'var(--text-mute)', fontSize: 14, marginTop: 8, lineHeight: 1.5 }}>
          {mode === 'choice' ? 'Как будете пользоваться приложением?' : 'Вставьте ссылку-приглашение от тренера'}
        </div>
      </div>

      {mode === 'choice' ? (
        <div className="stagger-in" style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 360, width: '100%', margin: '0 auto' }}>
          {/* «Занимаюсь сам» — первым: так приходит большинство (владелец 22.10.2026) */}
          <button onClick={() => { track('role_pick', { choice: 'self' }); void becomeSelf(); }} disabled={busy} style={cardBtn} {...pressCard}>
            <span style={{ color: 'var(--text)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
              <Icon name="muscle" size={28} strokeWidth={2} />
            </span>
            <div style={{ textAlign: 'left', flex: 1 }}>
              <div style={{ fontWeight: 650, fontSize: 16 }}>Занимаюсь сам</div>
              <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.4 }}>
                ИИ составит программу, приложение посчитает веса и восстановление
              </div>
            </div>
            <Icon name="chevron" size={17} color="var(--text-mute)" strokeWidth={2.2} />
          </button>

          <button onClick={() => { track('role_pick', { choice: 'coach' }); void becomeCoach(); }} disabled={busy} style={cardBtn} {...pressCard}>
            <span style={{ color: 'var(--text)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
              <Icon name="dumbbell" size={28} strokeWidth={2} />
            </span>
            <div style={{ textAlign: 'left', flex: 1 }}>
              <div style={{ fontWeight: 650, fontSize: 16 }}>Я тренер</div>
              <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.4 }}>
                Завести клиентов, программы и вести тренировки
              </div>
            </div>
            <Icon name="chevron" size={17} color="var(--text-mute)" strokeWidth={2.2} />
          </button>

          <button onClick={() => { track('role_pick', { choice: 'invite' }); setMode('invite'); }} disabled={busy} style={cardBtn} {...pressCard}>
            <span style={{ color: 'var(--text)', display: 'grid', placeItems: 'center', flexShrink: 0 }}>
              <Icon name="user" size={28} strokeWidth={2} />
            </span>
            <div style={{ textAlign: 'left', flex: 1 }}>
              <div style={{ fontWeight: 650, fontSize: 16 }}>У меня есть тренер</div>
              <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.4 }}>
                Присоединиться по ссылке-приглашению
              </div>
            </div>
            <Icon name="chevron" size={17} color="var(--text-mute)" strokeWidth={2.2} />
          </button>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12, maxWidth: 360, width: '100%', margin: '0 auto' }}>
          <input
            value={code}
            onChange={(e) => { setCode(e.target.value); if (codeError) setCodeError(null); }}
            placeholder="Ссылка от тренера или код из 6 символов"
            aria-label="Ссылка или код приглашения"
            aria-invalid={!!codeError}
            aria-describedby={codeError ? 'invite-error' : undefined}
            style={{
              width: '100%', minHeight: 48, padding: '12px 14px', borderRadius: 12, border: `1px solid ${codeError ? 'var(--fatigued)' : 'var(--line)'}`,
              background: 'var(--surface)', color: 'var(--text)', fontSize: 14, fontFamily: 'inherit',
            }}
          />
          {codeError && (
            <div id="invite-error" role="alert" style={{ display: 'flex', gap: 6, alignItems: 'flex-start', marginTop: -4, fontSize: 14, lineHeight: 1.4, color: 'var(--fatigued)', fontWeight: 600 }}>
              <Icon name="warning" size={15} strokeWidth={2.2} style={{ flexShrink: 0, marginTop: 1 }} />
              {codeError}
            </div>
          )}
          <button onClick={redeem} disabled={busy} style={{ ...primaryBtn, opacity: busy ? 0.6 : 1 }}>
            {busy ? 'Проверяю…' : 'Присоединиться'}
          </button>
          <button onClick={() => { setCodeError(null); setMode('choice'); }} disabled={busy} style={{ ...ghostBtn, display: 'inline-flex', alignItems: 'center', justifyContent: 'center', gap: 6 }}>
            <Icon name="back" size={16} strokeWidth={2.2} />
            Назад
          </button>
          <div style={{ fontSize: 13, color: 'var(--text-mute)', lineHeight: 1.5, textAlign: 'center', marginTop: 4 }}>
            Обычно достаточно просто открыть ссылку от тренера. Если что-то не сработало — вставь её сюда.
          </div>
        </div>
      )}
    </div>
  );
}

const cardBtn: React.CSSProperties = {
  display: 'flex', alignItems: 'center', gap: 14, padding: '16px 16px', borderRadius: 16,
  border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)', cursor: 'pointer',
  boxShadow: 'var(--card-shadow)', transition: 'transform .1s ease',
};
// тактильное «вдавливание» выбора роли под палец
const pressCard = {
  onPointerDown: (e: React.PointerEvent<HTMLButtonElement>) => (e.currentTarget.style.transform = 'scale(0.98)'),
  onPointerUp: (e: React.PointerEvent<HTMLButtonElement>) => (e.currentTarget.style.transform = 'scale(1)'),
  onPointerLeave: (e: React.PointerEvent<HTMLButtonElement>) => (e.currentTarget.style.transform = 'scale(1)'),
};
const primaryBtn: React.CSSProperties = {
  minHeight: 48, padding: '13px 16px', borderRadius: 999, border: 'none', background: 'var(--volt)',
  color: 'var(--volt-ink)', fontWeight: 600, fontSize: 15, cursor: 'pointer',
};
const ghostBtn: React.CSSProperties = {
  minHeight: 44, padding: '11px 16px', borderRadius: 999, border: '1px solid var(--line)', background: 'transparent',
  color: 'var(--text-dim)', fontWeight: 600, fontSize: 14, cursor: 'pointer',
};
