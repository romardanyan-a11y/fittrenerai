import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import type { ChatMessage } from '../api/types.js';
import { useApp } from '../store/app.js';
import { haptics } from '../platform/telegram.js';
import { errorText } from '../lib/errors.js';
import { fmtTime } from '../lib/dates.js';
import { Icon } from './Icon.js';

/**
 * Переписка клиента с тренером — по «Роме» владельца (06.10.2026: «отдельный чат с
 * тренером»). Свои сообщения справа тушью, сообщения другой стороны слева белой карточкой,
 * между днями — «Сегодня / Вчера / 4 октября». Новое подтягивается раз в 15 секунд, пока
 * переписка открыта; каждое сообщение бот ещё и присылает другой стороне в Telegram.
 */

type Viewer = 'coach' | 'client';
type Shown = ChatMessage & { pending?: boolean };

const QUICK: Record<Viewer, string[]> = {
  client: ['Можно перенести тренировку?', 'Что-то болит после тренировки', 'Какой вес взять сегодня?'],
  coach: ['Как самочувствие после тренировки?', 'Отличная работа на этой неделе!', 'Не забудь про сон и воду'],
};

function dayLabel(iso: string): string {
  const d = new Date(iso);
  const day = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const diff = Math.round((day(new Date()) - day(d)) / 86_400_000);
  if (diff === 0) return 'Сегодня';
  if (diff === 1) return 'Вчера';
  return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
}

/** Подряд от одного автора в пределах 5 минут — одна «пачка»: хвостик только у последнего. */
const sameRun = (a: Shown | undefined, b: Shown | undefined) =>
  !!a && !!b && a.author === b.author && Math.abs(new Date(b.at).getTime() - new Date(a.at).getTime()) < 5 * 60_000 && dayLabel(a.at) === dayLabel(b.at);

export function ChatThread({ clientId, viewer, otherName, embedded = false }: {
  clientId: string;
  viewer: Viewer;
  /** «Тренер Иван» / «Анна» — в пустой переписке и в подписи поля */
  otherName: string;
  /** во вкладке карточки клиента: без липкого поля и прокрутки панели, последние 30 */
  embedded?: boolean;
}) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const key = ['chat', clientId];
  const { data, isLoading, dataUpdatedAt } = useQuery({
    queryKey: key,
    queryFn: () => api.getChat(clientId),
    enabled: !!clientId,
    refetchInterval: 15_000,
  });
  const [text, setText] = useState('');
  const [pending, setPending] = useState<Shown[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [all, setAll] = useState(!embedded);
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);

  // сервер отметил прочитанным — точка непрочитанного на главной и в списке гаснет
  useEffect(() => {
    if (dataUpdatedAt) void qc.invalidateQueries({ queryKey: ['chat-unread'] });
  }, [dataUpdatedAt, qc]);

  const loaded = data?.messages ?? [];
  const messages: Shown[] = [...loaded, ...pending];
  const hidden = all ? 0 : Math.max(0, messages.length - 30);
  const shown = messages.slice(hidden);
  const lastMine = [...messages].reverse().find((m) => m.mine && !m.pending);

  // к последнему сообщению: в панели крутим только её ленту, во вкладке — не трогаем страницу
  useLayoutEffect(() => {
    if (embedded) return;
    const box = endRef.current?.closest('.screen');
    if (box) box.scrollTop = box.scrollHeight;
  }, [embedded, messages.length]);

  // поле растёт вместе с текстом, до пяти строк
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 128)}px`;
  }, [text]);

  async function send(raw: string) {
    const body = raw.trim();
    if (!body) return;
    haptics.impact('light');
    setError(null);
    setText('');
    const temp: Shown = { id: `tmp_${Date.now()}`, author: viewer, text: body, at: new Date().toISOString(), mine: true, read: false, pending: true };
    setPending((p) => [...p, temp]);
    try {
      const res = await api.sendChat(clientId, body);
      qc.setQueryData<{ messages: ChatMessage[] }>(key, (old) => ({ messages: [...(old?.messages ?? []), res.message] }));
      if (!res.delivered && viewer === 'coach') toast('Отправлено. В Telegram не дошло — клиент увидит в приложении');
    } catch (e) {
      // текст — обратно в поле: повторить одним нажатием
      setText(body);
      setError(errorText(e, 'Не отправилось. Попробуй ещё раз'));
      haptics.impact('medium');
    } finally {
      setPending((p) => p.filter((m) => m.id !== temp.id));
    }
  }

  const composer = (
    <div className={embedded ? 'chat-compose embedded' : 'chat-compose'}>
      {messages.length === 0 && !isLoading && (
        <div className="chat-quick">
          {QUICK[viewer].map((q) => (
            <button key={q} type="button" onClick={() => void send(q)}>{q}</button>
          ))}
        </div>
      )}
      <form onSubmit={(e) => { e.preventDefault(); void send(text); }}>
        <textarea
          ref={inputRef}
          value={text}
          onChange={(e) => setText(e.target.value.slice(0, 2000))}
          onKeyDown={(e) => {
            // Enter — отправить, Shift+Enter — новая строка (на телефоне Enter и так перенос)
            if (e.key === 'Enter' && !e.shiftKey && window.matchMedia('(pointer: fine)').matches) { e.preventDefault(); void send(text); }
          }}
          rows={1}
          placeholder={viewer === 'client' ? 'Сообщение тренеру' : `Сообщение: ${otherName}`}
          aria-label={viewer === 'client' ? 'Сообщение тренеру' : 'Сообщение клиенту'}
        />
        <button type="submit" disabled={!text.trim()} aria-label="Отправить" data-ripple>
          <Icon name="send" size={20} />
        </button>
      </form>
    </div>
  );

  return (
    <div className={embedded ? 'chat embedded' : 'chat'}>
      {!isLoading && messages.length === 0 && (
        <div className="chat-empty">
          <span className="chat-empty-icon"><Icon name="chat" size={22} /></span>
          <b>{viewer === 'client' ? `Напиши тренеру` : `Напишите: ${otherName}`}</b>
          <span>
            {viewer === 'client'
              ? 'Спроси про тренировку, вес или самочувствие. Тренеру придёт уведомление в Telegram, ответ появится здесь.'
              : 'Сообщение придёт клиенту в Telegram, ответ появится здесь. Личные заметки о клиенте — ниже, их он не видит.'}
          </span>
        </div>
      )}

      {hidden > 0 && (
        <button type="button" className="chat-more" onClick={() => setAll(true)}>Показать раньше · ещё {hidden}</button>
      )}

      <div className="chat-feed" role="log" aria-live="polite" aria-label="Переписка">
        {shown.map((m, i) => {
          const prev = shown[i - 1];
          const next = shown[i + 1];
          const newDay = !prev || dayLabel(prev.at) !== dayLabel(m.at);
          const tail = !sameRun(m, next);
          const status = m.pending ? 'отправляется' : m.id === lastMine?.id ? (m.read ? 'прочитано' : 'доставлено') : null;
          return (
            <div key={m.id} style={{ display: 'contents' }}>
              {newDay && <div className="chat-day"><span>{dayLabel(m.at)}</span></div>}
              <div
                className={['chat-msg', m.mine ? 'mine' : 'theirs', tail ? 'tail' : '', sameRun(prev, m) ? 'run' : '', m.pending ? 'pending' : ''].filter(Boolean).join(' ')}
              >
                <span className="chat-text">{m.text}</span>
                <span className="chat-meta">
                  {fmtTime(m.at)}
                  {m.mine && status && (
                    <span className={status === 'прочитано' ? 'chat-status read' : 'chat-status'}>
                      {status === 'прочитано' && <Icon name="check" size={12} strokeWidth={2.6} />}
                      {status}
                    </span>
                  )}
                </span>
              </div>
            </div>
          );
        })}
        {error && <div role="alert" className="chat-error">{error}</div>}
        <div ref={endRef} />
      </div>

      {composer}
    </div>
  );
}
