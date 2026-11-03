import { useCallback, useEffect, useRef, useState } from 'react';
import { APP_NAME } from '@fit/shared';
import { api } from '../api/index.js';
import { haptics } from '../platform/telegram.js';
import { Button, Card } from '../components/ui.js';
import { Icon } from '../components/Icon.js';

/**
 * Вход на сайт Setly — приложение открыто в браузере или значком на экране телефона, а не
 * внутри Telegram (владелец 05.10.2026: «PWA, но с заходом через телегу»). Паролей нет:
 * «Войти через Telegram» открывает чат бота, бот присылает три кода на кнопках; человек нажимает
 * тот, что видит здесь, а эта страница сама замечает подтверждение и входит. Аккаунт тот же, что в Telegram.
 */

type Phase =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'waiting'; id: string; secret: string; code: string; bot: string; url: string; expiresAt: number }
  | { kind: 'denied' }
  | { kind: 'expired' }
  | { kind: 'error' };

const POLL_MS = 2000;

export function WebLoginScreen() {
  const [phase, setPhase] = useState<Phase>({ kind: 'idle' });
  const busy = useRef(false);

  async function start() {
    haptics.selection();
    setPhase({ kind: 'starting' });
    try {
      const r = await api.webLoginStart();
      setPhase({ kind: 'waiting', ...r, expiresAt: Date.parse(r.expiresAt) });
      // в обработчике нажатия — иначе браузер телефона не даст открыть Telegram
      window.open(r.url, '_blank', 'noopener');
    } catch {
      setPhase({ kind: 'error' });
    }
  }

  const poll = useCallback(async () => {
    if (phase.kind !== 'waiting' || busy.current) return;
    if (Date.now() > phase.expiresAt) { setPhase({ kind: 'expired' }); return; }
    busy.current = true;
    try {
      const r = await api.webLoginPoll(phase.id, phase.secret);
      if (r.status === 'ok') {
        haptics.success();
        // токен уже сохранён — обычный запуск приложения подхватит его
        window.location.replace('/');
      } else if (r.status === 'denied') setPhase({ kind: 'denied' });
      else if (r.status === 'expired' || r.status === 'used') setPhase({ kind: 'expired' });
    } catch {
      /* сеть моргнула — спросим в следующий раз */
    } finally {
      busy.current = false;
    }
  }, [phase]);

  // ждём подтверждения: раз в 2 секунды и сразу, как человек вернулся из Telegram
  useEffect(() => {
    if (phase.kind !== 'waiting') return;
    const t = window.setInterval(() => void poll(), POLL_MS);
    const onBack = () => { if (document.visibilityState === 'visible') void poll(); };
    document.addEventListener('visibilitychange', onBack);
    window.addEventListener('focus', onBack);
    return () => { window.clearInterval(t); document.removeEventListener('visibilitychange', onBack); window.removeEventListener('focus', onBack); };
  }, [phase, poll]);

  const waiting = phase.kind === 'waiting' ? phase : null;
  return (
    <div
      className="app-frame"
      style={{
        minHeight: '100vh', display: 'flex', flexDirection: 'column', justifyContent: 'center', background: 'var(--bg)',
        padding: 'calc(24px + env(safe-area-inset-top, 0px)) 20px calc(24px + env(safe-area-inset-bottom, 0px))',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 22 }}>
        <img src="/icon-192.png" alt="" width={52} height={52} style={{ borderRadius: 14, display: 'block' }} />
        <div>
          <div style={{ fontWeight: 650, fontSize: 26, lineHeight: 1.05, letterSpacing: '-0.03em' }}>{APP_NAME}</div>
          <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: 2 }}>тренировки, программы и питание</div>
        </div>
      </div>

      {!waiting && (
        <>
          <h1 style={{ margin: 0, fontWeight: 650, fontSize: 'clamp(23px, 6.8vw, 30px)', lineHeight: 1.1, letterSpacing: '-0.03em', textWrap: 'balance' }}>
            {phase.kind === 'denied' ? 'Вход отменён' : phase.kind === 'expired' ? 'Время вышло' : 'Вход через Telegram'}
          </h1>
          <p style={{ margin: '10px 0 0', fontSize: 'var(--t-md)', color: 'var(--text-dim)', lineHeight: 1.5 }}>
            {phase.kind === 'denied'
              ? 'В Telegram выбрали другой код или нажали «Это не я»: на сайт никто не вошёл. Если это были вы, попробуйте ещё раз.'
              : phase.kind === 'expired'
                ? 'Ссылка действует 10 минут. Нажмите ещё раз — бот пришлёт новые кнопки.'
                : phase.kind === 'error'
                  ? 'Сервер не ответил — проверьте интернет и нажмите ещё раз.'
                  : 'Без паролей: бот пришлёт три кода — нажмите тот, что будет на этом экране, и вернитесь сюда. Клиенты, программы и тренировки — те же, что в Telegram.'}
          </p>
          <Button full onClick={() => void start()} disabled={phase.kind === 'starting'} style={{ marginTop: 22, minHeight: 52, fontSize: 15 }}>
            <Icon name="send" size={16} />
            {phase.kind === 'starting' ? 'Открываем Telegram…' : phase.kind === 'idle' ? 'Войти через Telegram' : 'Войти ещё раз'}
          </Button>
        </>
      )}

      {waiting && (
        <>
          <h1 style={{ margin: 0, fontWeight: 650, fontSize: 'clamp(23px, 6.8vw, 30px)', lineHeight: 1.1, letterSpacing: '-0.03em', textWrap: 'balance' }}>
            Подтвердите вход в Telegram
          </h1>
          <p style={{ margin: '10px 0 0', fontSize: 'var(--t-md)', color: 'var(--text-dim)', lineHeight: 1.5 }}>
            Бот @{waiting.bot} прислал три кода. Нажмите тот, что показан здесь, и вернитесь сюда — вход произойдёт сам.
          </p>
          <Card style={{ marginTop: 18, display: 'flex', alignItems: 'center', gap: 14 }}>
            <div style={{ flex: 1, minWidth: 0, fontSize: 'var(--t-sm)', color: 'var(--text-mute)', lineHeight: 1.45 }}>
              Выберите в сообщении бота этот код
            </div>
            <div aria-label={`Код ${waiting.code.split('').join(' ')}`} style={{ fontWeight: 650, fontSize: 34, letterSpacing: '0.08em', fontVariantNumeric: 'tabular-nums', lineHeight: 1 }}>
              {waiting.code}
            </div>
          </Card>
          <div role="status" style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 14, fontSize: 'var(--t-sm)', color: 'var(--text-mute)' }}>
            <span className="web-login-dot" aria-hidden />
            Ждём ваш выбор в Telegram…
          </div>
          <Button variant="surface" full onClick={() => window.open(waiting.url, '_blank', 'noopener')} style={{ marginTop: 18 }}>
            Открыть Telegram ещё раз
          </Button>
          <Button variant="ghost" full onClick={() => setPhase({ kind: 'idle' })} style={{ marginTop: 8 }}>
            Отмена
          </Button>
          {/* компьютер без Telegram: ту же ссылку можно открыть на телефоне */}
          <div style={{ marginTop: 16, fontSize: 'var(--t-sm)', color: 'var(--text-mute)', lineHeight: 1.5, overflowWrap: 'anywhere' }}>
            Telegram на другом устройстве? Откройте там ссылку <span style={{ color: 'var(--text-dim)', userSelect: 'all' }}>{waiting.url.replace('https://', '')}</span>
          </div>
        </>
      )}
    </div>
  );
}
