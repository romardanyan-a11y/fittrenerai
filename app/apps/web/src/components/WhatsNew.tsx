import { useEffect, useState } from 'react';
import { storageGet, storageSet } from '../lib/storage.js';
import { haptics } from '../platform/telegram.js';
import { Card } from './ui.js';
import { Icon, type IconName } from './Icon.js';

/**
 * «Новое в Setly» — короткая карточка после большого обновления: без неё новое находят
 * случайно или никогда («−/+» у подхода, пауза, «💬» клиенту).
 * Спокойная карточка, а не экскурсия поверх экрана: человек уже пользуется приложением.
 * Не для новичков — у них своя экскурсия и «Первые шаги». «Скрыть» — навсегда;
 * через три недели карточка пропадает сама, чтобы не висела устаревшей новостью.
 *
 * Живёт в профиле, а не на главной: главная — про сегодняшнюю тренировку (разбор
 * Impeccable, 01.10.2026). О том, что новое есть, говорит точка на аватарке главной —
 * до первого открытия профиля.
 */
const RELEASE = '2026-10-02';
const UNTIL = '2026-10-23';
const KEY = `fit.whatsNew.${RELEASE}`;
const SEEN = `${KEY}.seen`;

type Item = { icon: IconName; text: string };

const CLIENT: Item[] = [
  { icon: 'trophy', text: 'Уровень, лига и достижения — в «Прогрессе», вкладка «Награды»' },
  { icon: 'plus', text: '«−» и «+» под текущим подходом — вес и повторы без клавиатуры' },
  { icon: 'sleep', text: '«Как ты сегодня?» перед стартом — веса подстроятся под самочувствие' },
  { icon: 'sun', text: 'Пауза «болею» или «отпуск» здесь, в профиле, — серия недель не сгорит' },
];

const COACH: Item[] = [
  { icon: 'dumbbell', text: 'Тренировка открывается в режиме зала: крупные цифры, отдых и «Отметить подход» — внизу, под пальцем' },
  { icon: 'plus', text: 'В готовую программу можно добавить упражнение — сразу во все недели' },
  { icon: 'bell', text: '«Нужно внимание» на «Сегодня»: самочувствие, пропуски, пакеты, программы и дни рождения — одним списком' },
  { icon: 'check', text: 'Случайное «Завершить» без подходов больше не списывает занятие из пакета' },
  { icon: 'sun', text: 'Пауза клиента: отпуск или болезнь вместо тревоги «пропал»' },
];

function today(): string {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

function pending(eligible: boolean): boolean {
  return eligible && today() <= UNTIL && storageGet(KEY) !== '1';
}

/** Точка на аватарке главной: новое есть, а профиль после обновления ещё не открывали. */
export function whatsNewDot(eligible: boolean): boolean {
  return pending(eligible) && storageGet(SEEN) !== '1';
}

/** Точка поверх аватарки (кнопка вокруг — position: relative). */
export function WhatsNewDot() {
  return (
    <span
      aria-hidden
      style={{
        position: 'absolute', top: 0, right: 0, width: 12, height: 12, borderRadius: 999,
        // повод заглянуть — тоном «устал», красным блина статус не бывает (Quiet Status)
        background: 'var(--fatigued)', border: '2px solid var(--bg)',
      }}
    />
  );
}

export function WhatsNewCard({ role, eligible }: {
  role: 'coach' | 'client';
  /** уже пользуется приложением: у клиента есть тренировки, у тренера — клиенты */
  eligible: boolean;
}) {
  const [hidden, setHidden] = useState(() => storageGet(KEY) === '1');
  const [open, setOpen] = useState(false);
  const shown = !hidden && pending(eligible);
  // карточку увидели — точка на главной гаснет; сама карточка остаётся до «Скрыть»
  useEffect(() => { if (shown) storageSet(SEEN, '1'); }, [shown]);
  if (!shown) return null;
  const items = role === 'coach' ? COACH : CLIENT;
  // Одной строкой, список — по касанию (брендбук 14.10.2026, «меньше на экране»): пять
  // абзацев новостей стояли посреди «Я» выше настроек и оттесняли их вниз.
  return (
    <Card style={{ marginBottom: 14, padding: 0 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '4px 4px 4px 14px' }}>
        <button
          onClick={() => { haptics.selection(); setOpen((v) => !v); }}
          aria-expanded={open}
          style={{ flex: 1, minWidth: 0, minHeight: 48, display: 'flex', alignItems: 'center', gap: 10, border: 0, background: 'none', padding: 0, color: 'var(--text)', textAlign: 'left' }}
        >
          <span aria-hidden style={{ position: 'relative', display: 'grid', placeItems: 'center', width: 32, height: 32, borderRadius: 11, background: 'var(--surface-2)', color: 'var(--text-dim)', flexShrink: 0 }}>
            <Icon name="sparkles" size={16} />
            {!open && <span style={{ position: 'absolute', top: -2, right: -2, width: 10, height: 10, borderRadius: 999, background: 'var(--fatigued)', border: '2px solid var(--surface)' }} />}
          </span>
          <span style={{ flex: 1, minWidth: 0 }}>
            <span style={{ display: 'block', fontWeight: 650, fontSize: 'var(--t-md)' }}>Новое в Setly</span>
            <span style={{ display: 'block', fontSize: 13.5, color: 'var(--text-mute)' }}>{items.length} {items.length === 1 ? 'изменение' : items.length < 5 ? 'изменения' : 'изменений'} · {open ? 'свернуть' : 'посмотреть'}</span>
          </span>
          <span aria-hidden style={{ color: 'var(--text-mute)', display: 'grid', transform: open ? 'rotate(-90deg)' : 'rotate(90deg)', transition: 'transform .2s' }}><Icon name="chevron" size={16} /></span>
        </button>
        <button
          onClick={() => { haptics.selection(); storageSet(KEY, '1'); setHidden(true); }}
          style={{ minHeight: 44, border: 0, background: 'none', padding: '0 10px', color: 'var(--text-mute)', fontSize: 13.5, fontWeight: 600 }}
        >
          Скрыть
        </button>
      </div>
      {open && (
        <ul style={{ listStyle: 'none', margin: 0, padding: '2px 16px 14px', display: 'flex', flexDirection: 'column', gap: 8 }}>
          {items.map((it) => (
            <li key={it.text} style={{ display: 'flex', alignItems: 'flex-start', gap: 10, fontSize: 14, lineHeight: 1.4 }}>
              <span aria-hidden style={{ width: 22, flexShrink: 0, display: 'grid', placeItems: 'center', color: 'var(--text-dim)' }}><Icon name={it.icon} size={16} /></span>
              <span style={{ flex: 1, minWidth: 0, color: 'var(--text-dim)' }}>{it.text}</span>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
