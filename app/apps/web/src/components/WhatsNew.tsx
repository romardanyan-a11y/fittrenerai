import { useState } from 'react';
import { storageGet, storageSet } from '../lib/storage.js';
import { haptics } from '../platform/telegram.js';
import { Card } from './ui.js';
import { Icon } from './Icon.js';

/**
 * «Новое в Setly» — короткая карточка на главной после большого обновления: без неё
 * новое находят случайно или никогда («−/+» у подхода, пауза, «💬» клиенту).
 * Спокойная карточка, а не экскурсия поверх экрана: человек уже пользуется приложением.
 * Не для новичков — у них своя экскурсия и «Первые шаги». «Скрыть» — навсегда;
 * через три недели карточка пропадает сама, чтобы не висела устаревшей новостью.
 */
const RELEASE = '2026-10-01';
const UNTIL = '2026-10-22';
const KEY = `fit.whatsNew.${RELEASE}`;

type Item = { emoji: string; text: string };

const CLIENT: Item[] = [
  { emoji: '➕', text: '«−» и «+» под текущим подходом — вес и повторы без клавиатуры' },
  { emoji: '🙂', text: '«Как ты сегодня?» перед стартом — веса подстроятся под самочувствие' },
  { emoji: '🪶', text: '«Лёгкий день» в меню ⋯ на тренировке, если сегодня тяжело' },
  { emoji: '🏖', text: 'Пауза «болею» или «отпуск» в «Я» — серия недель не сгорит' },
];

const COACH: Item[] = [
  { emoji: '➕', text: 'В готовую программу можно добавить упражнение — сразу во все недели' },
  { emoji: '👏', text: '«Сделали тренировку» на «Сегодня»: «👏» и «💬 Написать» клиенту' },
  { emoji: '📅', text: 'В «Клиентах» — кому нужно внимание и неделя каждого точками' },
  { emoji: '🔔', text: '«Нужно внимание» на «Сегодня»: самочувствие, пропуски, пакеты и программы — одним списком' },
  { emoji: '🏖', text: 'Пауза клиента: отпуск или болезнь вместо тревоги «пропал»' },
];

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

export function WhatsNewCard({ role, eligible }: {
  role: 'coach' | 'client';
  /** уже пользуется приложением: у клиента есть тренировки, у тренера — клиенты */
  eligible: boolean;
}) {
  const [hidden, setHidden] = useState(() => storageGet(KEY) === '1');
  if (hidden || !eligible || today() > UNTIL) return null;
  const items = role === 'coach' ? COACH : CLIENT;
  return (
    <Card style={{ marginBottom: 14 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        <Icon name="sparkles" size={17} style={{ color: 'var(--c-yellow)', flexShrink: 0 }} />
        <span style={{ flex: 1, fontWeight: 800, fontSize: 'var(--t-md)' }}>Новое в Setly</span>
        <button
          onClick={() => { haptics.selection(); storageSet(KEY, '1'); setHidden(true); }}
          style={{ border: 0, background: 'none', padding: '4px 0 4px 8px', color: 'var(--text-mute)', fontSize: 12.5, fontWeight: 700 }}
        >
          Скрыть
        </button>
      </div>
      <ul style={{ listStyle: 'none', margin: '10px 0 0', padding: 0, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {items.map((it) => (
          <li key={it.text} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 13.5, lineHeight: 1.4 }}>
            <span aria-hidden style={{ width: 22, flexShrink: 0, textAlign: 'center', fontSize: 16, lineHeight: 1.25 }}>{it.emoji}</span>
            <span style={{ flex: 1, minWidth: 0, color: 'var(--text-dim)' }}>{it.text}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}
