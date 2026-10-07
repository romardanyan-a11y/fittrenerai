import type React from 'react';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../api/index.js';
import { useOverlay } from '../store/ui.js';
import { storageGet, storageSet } from '../lib/storage.js';
import { haptics } from '../platform/telegram.js';
import { Card } from './ui.js';
import { Icon } from './Icon.js';
import { useTransitionNav } from '../lib/transitions.js';

type Step = { key: string; done: boolean; title: string; hint: string; action?: () => void };

/**
 * «Первые шаги» новичка — чек-лист на главной (как у Caliber): что сделать в первые дни,
 * чтобы приложение заработало на полную — программа, первая тренировка, фото «до», замеры.
 * Видна, пока тренировок меньше трёх и что-то не сделано; «Скрыть» — навсегда.
 * Фото и замеры запрашиваем, только пока карточка на экране.
 */
export function FirstStepsCard({ clientId, isSelf, hasProgram, workouts, anketaShort = false }: {
  clientId: string;
  isSelf: boolean;
  hasProgram: boolean;
  workouts: number;
  /** прошёл короткую анкету (без «Рассказать подробнее») — пункт «рассказать о себе подробнее» */
  anketaShort?: boolean;
}) {
  const go = useTransitionNav();
  const key = `fit.firstSteps.${clientId}`;
  const [hidden, setHidden] = useState(() => storageGet(key) === '1');
  const show = useOverlay((s) => s.show);
  const enabled = !hidden && workouts < 3;
  const { data: photos } = useQuery({ queryKey: ['photos', clientId], queryFn: () => api.getProgressPhotos(clientId), enabled });
  const { data: measures } = useQuery({ queryKey: ['measurements', clientId], queryFn: () => api.getMeasurements(clientId), enabled });
  if (!enabled || photos === undefined || measures === undefined) return null;

  const steps: Step[] = [
    // короткая анкета — основное есть; акцент, питание и привычки — когда будет минута
    anketaShort
      ? { key: 'anketa', done: false, title: 'Рассказать о себе подробнее', hint: 'акцент, питание, время тренировок — минута', action: () => go('/me/profile?anketa=1') }
      : { key: 'anketa', done: true, title: 'Анкета', hint: 'нормы и стартовые веса — под тебя' },
    {
      key: 'program', done: hasProgram,
      title: isSelf ? 'Своя программа' : 'Программа от тренера',
      hint: hasProgram ? 'готова — веса растут от тренировки к тренировке' : isSelf ? 'составим за минуту' : 'тренер составит — появится на главной',
      action: isSelf && !hasProgram ? () => show('newProgram') : undefined,
    },
    { key: 'first', done: workouts > 0, title: 'Первая тренировка', hint: 'после неё веса начнут подстраиваться под тебя' },
    { key: 'photo', done: photos.length > 0, title: 'Фото «до»', hint: 'через месяц будет с чем сравнить', action: () => show('photos', { clientId }) },
    { key: 'measure', done: measures.length > 0, title: 'Вес и замеры', hint: 'прогресс, которого не видно в зеркале', action: () => show('measure', { clientId }) },
  ];
  return <StepsCard storageKey={key} steps={steps} onHide={() => setHidden(true)} />;
}

/**
 * Карточка чек-листа «Первые шаги»: полоса «N из M», шаги строками — сделанные зелёным кругом
 * с галочкой («сделано», Plate Meaning), несделанные с действием — кнопкой. «Скрыть» — навсегда.
 */
export function StepsCard({ storageKey, steps, title = 'Первые шаги', onHide }: { storageKey: string; steps: Step[]; title?: string; onHide?: () => void }) {
  const doneCount = steps.filter((s) => s.done).length;
  if (doneCount === steps.length) return null;

  return (
    <Card style={{ marginTop: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginTop: -10, marginBottom: -6 }}>
        <span style={{ fontWeight: 800, fontSize: 'var(--t-md)' }}>{title}</span>
        {/* цель 44 px (было ~17) */}
        <button
          onClick={() => { storageSet(storageKey, '1'); onHide?.(); }}
          style={{ minHeight: 44, border: 0, background: 'none', padding: '0 0 0 12px', color: 'var(--text-mute)', fontSize: 12.5, fontWeight: 700 }}
        >
          Скрыть
        </button>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10, margin: '8px 0 10px' }}>
        <div style={{ flex: 1, height: 6, borderRadius: 3, background: 'var(--surface-2)', overflow: 'hidden' }}>
          <i style={{ display: 'block', height: '100%', background: 'var(--plate-green)', transformOrigin: 'left', transform: `scaleX(${doneCount / steps.length})`, transition: 'transform .6s var(--ease-out)' }} />
        </div>
        <span className="num" style={{ fontSize: 12.5, fontWeight: 800, color: 'var(--text-dim)' }}>{doneCount} из {steps.length}</span>
      </div>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
        {steps.map((s) => {
          const body = (
            <>
              <span
                aria-hidden
                style={{
                  width: 24, height: 24, borderRadius: 999, flexShrink: 0, display: 'grid', placeItems: 'center',
                  background: s.done ? 'var(--plate-green)' : 'transparent', color: '#fff',
                  boxShadow: s.done ? 'none' : 'inset 0 0 0 1.5px var(--line)',
                }}
              >
                {s.done && <Icon name="check" size={13} strokeWidth={3} />}
              </span>
              <span style={{ flex: 1, minWidth: 0, textAlign: 'left' }}>
                <span style={{ display: 'block', fontWeight: 700, fontSize: 14, color: s.done ? 'var(--text-mute)' : 'var(--text)', textDecoration: s.done ? 'line-through' : 'none' }}>{s.title}</span>
                {!s.done && <span style={{ display: 'block', fontSize: 12, color: 'var(--text-mute)', marginTop: 1, lineHeight: 1.35 }}>{s.hint}</span>}
              </span>
              {!s.done && s.action && <Icon name="chevron" size={15} color="var(--text-mute)" />}
            </>
          );
          const row: React.CSSProperties = { display: 'flex', alignItems: 'center', gap: 10, padding: '8px 2px', width: '100%', border: 0, background: 'none', color: 'inherit', borderRadius: 10 };
          return !s.done && s.action ? (
            <button key={s.key} onClick={() => { haptics.selection(); s.action!(); }} style={row}>{body}</button>
          ) : (
            <div key={s.key} style={row}>{body}</div>
          );
        })}
      </div>
    </Card>
  );
}

/**
 * «Первые шаги» тренера на «Сегодня» — после первого клиента и до первой проведённой тренировки
 * (разбор пути нового тренера 07.10.2026: дальше первого клиента подсказки не было).
 */
export function CoachFirstSteps() {
  const go = useTransitionNav();
  const show = useOverlay((s) => s.show);
  const key = 'fit.firstSteps.coach';
  const [hidden, setHidden] = useState(() => storageGet(key) === '1');
  const { data: f } = useQuery({ queryKey: ['coach-first-steps'], queryFn: () => api.getCoachFirstSteps(), enabled: !hidden, staleTime: 30_000 });
  if (hidden || !f || f.clients === 0) return null;
  const card = (id: string | null) => (id ? () => go(`/clients/${id}`) : () => show('invite'));
  const steps: Step[] = [
    { key: 'client', done: f.clients > 0, title: 'Первый клиент', hint: 'по ссылке или вручную', action: () => show('invite') },
    { key: 'connect', done: f.connected > 0, title: 'Клиент в Setly', hint: 'пришлите ссылку из карточки — программа и напоминания будут у него в Telegram', action: card(f.firstUnconnectedId) },
    { key: 'program', done: f.programs > 0, title: 'Программа клиенту', hint: 'с ИИ или своя — в карточке клиента', action: card(f.firstClientId) },
    { key: 'schedule', done: f.scheduled > 0, title: 'Запись на тренировку', hint: 'бот напомнит клиенту и спросит, придёт ли', action: () => go('/schedule') },
    { key: 'first', done: f.workouts > 0, title: 'Первая тренировка в приложении', hint: 'веса запомнятся — в следующий раз подскажем, сколько ставить', action: card(f.firstClientId) },
  ];
  return <StepsCard storageKey={key} steps={steps} onHide={() => setHidden(true)} />;
}
