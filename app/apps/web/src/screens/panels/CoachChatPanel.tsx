import type React from 'react';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { pluralRu } from '@fit/domain';
import { api } from '../../api/index.js';
import type { CoachChatMessage, CoachChatState } from '../../api/types.js';
import { useOverlay } from '../../store/ui.js';
import { useApp } from '../../store/app.js';
import { haptics } from '../../platform/telegram.js';
import { errorText } from '../../lib/errors.js';
import { Panel } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';
import { COACH_QUESTIONS } from '../../components/CoachAskCard.js';
import { UpgradeNudge } from '../../components/UpgradeNudge.js';

/**
 * ИИ-тренер в чате — вкладка «Тренер» из «Ромы». Только у занимающихся сами:
 * у клиента тренера есть живой тренер. Модель на сервере видит анкету, программу,
 * последние тренировки, силовые и режим дня (coach-chat.ts в API).
 */

/** Ошибки чата своими словами: общий текст про «оформите Pro» здесь не к месту. */
function chatError(e: unknown, limit: number): string {
  const code = e instanceof Error ? e.message : '';
  if (code === 'LIMIT_REACHED') return `В этом месяце вопросы закончились (${limit}). Новые — с 1-го числа.`;
  if (code === 'AI_UNAVAILABLE') return 'Тренер сейчас недоступен. Попробуй позже.';
  if (code === 'AI_FAILED') return 'Не получилось получить ответ. Попробуй ещё раз.';
  return errorText(e);
}

/** Модели иногда пишут markdown вопреки просьбе — убираем звёздочки и решётки, дефисы делаем точками. */
function plain(text: string): string {
  return text
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/^#{1,4}\s*/gm, '')
    .replace(/^\s*[-*]\s+/gm, '• ');
}

export function CoachChatPanel() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const qc = useQueryClient();
  const confirm = useApp((s) => s.confirm);
  const key = ['coachChat', clientId];
  const { data, isLoading } = useQuery({ queryKey: key, queryFn: () => api.getCoachChat(clientId) });

  const [text, setText] = useState((ctx.question as string | undefined) ?? '');
  const [pending, setPending] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const autoSent = useRef(false);
  const justAnswered = useRef(false);

  const messages = data?.messages ?? [];
  const limit = data?.limit ?? 100;
  const left = limit >= 0 && data ? Math.max(0, limit - data.used) : null;
  const busy = pending != null;

  // к последней реплике — и при открытии, и после ответа. Крутим только ленту панели:
  // scrollIntoView прокрутил бы и главную под панелью, и спрятал бы реплику под полем ввода
  // Пришёл ответ — показываем вопрос и начало ответа: длинный ответ иначе читался бы с конца.
  useLayoutEffect(() => {
    const box = endRef.current?.closest('.screen');
    if (!box) return;
    const q = justAnswered.current ? box.querySelector<HTMLElement>('[data-last-question]') : null;
    justAnswered.current = false;
    box.scrollTop = q ? box.scrollTop + q.getBoundingClientRect().top - box.getBoundingClientRect().top - 12 : box.scrollHeight;
  }, [messages.length, pending, error]);

  // поле растёт вместе с текстом, до пяти строк
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [text]);

  async function send(raw: string) {
    const q = raw.trim();
    if (!q || busy) return;
    haptics.impact('light');
    setError(null);
    setPending(q);
    setText('');
    try {
      const res = await api.askCoach(clientId, q);
      qc.setQueryData<CoachChatState>(key, (old) => ({
        available: old?.available ?? true,
        used: res.used,
        limit: res.limit,
        messages: [...(old?.messages ?? []), ...res.messages],
      }));
      justAnswered.current = true;
      haptics.success();
    } catch (e) {
      // вопрос возвращаем в поле — можно повторить одним нажатием
      setText(q);
      setError(chatError(e, limit));
      haptics.impact('medium');
    } finally {
      setPending(null);
    }
  }

  // вопрос с главной («Спросить тренера» по чипу) — отправляем сразу
  useEffect(() => {
    if (autoSent.current || !data || !ctx.question) return;
    autoSent.current = true;
    void send(ctx.question as string);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [data]);

  async function clear() {
    const okk = await confirm({ title: 'Начать новый разговор?', message: 'Переписка удалится, тренер забудет прошлые вопросы. Данные тренировок останутся.', confirmLabel: 'Начать заново' });
    if (!okk) return;
    try {
      await api.clearCoachChat(clientId);
      qc.setQueryData<CoachChatState>(key, (old) => (old ? { ...old, messages: [] } : old));
    } catch (e) {
      setError(errorText(e));
    }
  }

  return (
    <Panel
      open
      onClose={close}
      title="ИИ-тренер"
      // коротко: длинная подпись на узком экране переносилась рядом с кнопкой «новый разговор»
      subtitle={left != null ? `осталось ${pluralRu(left, 'вопрос', 'вопроса', 'вопросов')}` : 'видит программу и журнал'}
      right={messages.length > 0 && !busy ? (
        <button onClick={() => void clear()} aria-label="Новый разговор" style={{ width: 36, height: 36, display: 'grid', placeItems: 'center', color: 'var(--text-mute)' }}>
          <Icon name="refresh" size={20} />
        </button>
      ) : undefined}
    >
      {/* лента во всю ширину экрана (поля — у содержимого): отрицательные отступы у поля
          ввода и ряда вопросов вылезали за край блока — проверка вёрстки ловит это на 320px */}
      <div style={{ display: 'flex', flexDirection: 'column', minHeight: '100%', margin: '0 -14px' }}>
        {!isLoading && messages.length === 0 && !busy && (
          <div style={{ background: 'var(--surface)', borderRadius: 20, padding: 16, margin: '0 14px', boxShadow: 'var(--card-shadow)', color: 'var(--text-dim)', fontSize: 14.5, lineHeight: 1.5 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 8, color: 'var(--text)' }}>
              <span style={{ width: 36, height: 36, borderRadius: 12, background: 'var(--surface-2)', display: 'grid', placeItems: 'center' }}>
                <Icon name="sparkles" size={19} />
              </span>
              <b style={{ fontSize: 16 }}>Спроси ИИ-тренера</b>
            </div>
            Про программу, веса, технику, замены, восстановление или питание. ИИ-тренер видит твою анкету, программу,
            последние тренировки и режим дня. Диагнозов не ставит — с болью и травмами к врачу.
          </div>
        )}

        <div style={{ display: 'flex', flexDirection: 'column', gap: 10, padding: '0 14px', marginTop: messages.length ? 0 : 14 }}>
          {messages.map((m, i) => <Bubble key={m.id} m={m} lastQuestion={m.role === 'user' && i === messages.length - 2} />)}
          {pending && (
            <>
              <Bubble m={{ id: 'pending-q', role: 'user', text: pending, at: '' }} />
              <div role="status" aria-label="Тренер думает" style={{ ...bubbleBase, ...assistantBubble, display: 'flex', alignItems: 'center', gap: 5, padding: '14px 16px' }}>
                {[0, 1, 2].map((i) => (
                  <i key={i} aria-hidden style={{ width: 7, height: 7, borderRadius: 999, background: 'var(--text-mute)', animation: `typing-dot 1.1s ${i * 0.16}s infinite ease-in-out` }} />
                ))}
              </div>
            </>
          )}
          {error && (
            <div role="alert" style={{ alignSelf: 'flex-end', maxWidth: '88%', fontSize: 13, color: 'var(--c-red)', textAlign: 'right' }}>{error}</div>
          )}
          <div ref={endRef} />
        </div>

        <div style={{ flex: 1 }} />

        {/* поле ввода прилипает к низу панели; над ним — готовые вопросы. bottom −40 —
            нижний отступ ленты: липкий блок считается от него, и под полем торчал текст */}
        <div style={{ position: 'sticky', bottom: -40, margin: '12px 0 -40px', padding: '10px 0 calc(12px + env(safe-area-inset-bottom, 0px))', background: 'linear-gradient(to top, var(--bg) 78%, transparent)' }}>
          {!busy && left !== 0 && (
            <div style={{ display: 'flex', gap: 6, overflowX: 'auto', scrollbarWidth: 'none', margin: '0 0 8px', padding: '0 14px' }}>
              {COACH_QUESTIONS.map((q) => (
                <button key={q} onClick={() => void send(q)} disabled={left === 0}
                  style={{ flex: '0 0 auto', border: 0, borderRadius: 999, padding: '8px 13px', fontSize: 13.5, fontWeight: 500, background: 'var(--surface)', color: 'var(--text)', boxShadow: 'var(--card-shadow)' }}>
                  {q}
                </button>
              ))}
            </div>
          )}
          {left === 0 && <div style={{ margin: "0 14px 10px" }}><UpgradeNudge kind="chat" /></div>}
          <form
            onSubmit={(e) => { e.preventDefault(); void send(text); }}
            style={{ display: 'flex', gap: 8, alignItems: 'flex-end', padding: '0 14px' }}
          >
            <textarea
              ref={inputRef}
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, 1000))}
              onKeyDown={(e) => {
                // Enter — отправить, Shift+Enter — новая строка (на телефоне Enter и так перенос)
                if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(pointer: fine)').matches) { e.preventDefault(); void send(text); }
              }}
              rows={1}
              placeholder={left === 0 ? 'Новые вопросы — с 1-го числа' : 'Вопрос ИИ-тренеру'}
              aria-label="Вопрос ИИ-тренеру"
              disabled={left === 0}
              style={{
                flex: 1, minWidth: 0, resize: 'none', border: 0, borderRadius: 24, padding: '13px 16px', minHeight: 48,
                background: 'var(--surface)', color: 'var(--text)', font: 'inherit', fontSize: 15.5, lineHeight: 1.4,
                boxShadow: 'inset 0 0 0 1px var(--line-2)',
              }}
            />
            <button
              type="submit"
              disabled={busy || !text.trim()}
              aria-label="Отправить"
              style={{ width: 48, height: 48, flex: '0 0 auto', borderRadius: 999, border: 0, display: 'grid', placeItems: 'center', background: busy || !text.trim() ? 'var(--surface-2)' : 'var(--volt)', color: busy || !text.trim() ? 'var(--text-mute)' : '#fff', transition: 'background .2s, color .2s' }}
            >
              <Icon name="send" size={20} />
            </button>
          </form>
        </div>
      </div>
    </Panel>
  );
}

const bubbleBase: React.CSSProperties = { maxWidth: '88%', padding: '10px 14px', borderRadius: 20, fontSize: 15, lineHeight: 1.45, whiteSpace: 'pre-wrap', overflowWrap: 'anywhere' };
const assistantBubble: React.CSSProperties = { alignSelf: 'flex-start', background: 'var(--surface)', color: 'var(--text)', borderBottomLeftRadius: 6, boxShadow: 'var(--card-shadow)' };
const userBubble: React.CSSProperties = { alignSelf: 'flex-end', background: 'var(--text)', color: 'var(--bg)', borderBottomRightRadius: 6 };

function Bubble({ m, lastQuestion }: { m: CoachChatMessage; lastQuestion?: boolean }) {
  return (
    <div data-last-question={lastQuestion || undefined} style={{ ...bubbleBase, ...(m.role === 'user' ? userBubble : assistantBubble), animation: 'rise-in .28s var(--ease-out)' }}>
      {m.role === 'assistant' ? plain(m.text) : m.text}
    </div>
  );
}
