import { useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { WorkoutExercise, WorkoutSet } from '@fit/shared';
import { api } from '../api/index.js';
import { rpeColor } from '@fit/domain';
import { Icon } from './Icon.js';
import { SwipeToDelete } from './SwipeToDelete.js';
import { useLongPress } from '../lib/longPress.js';
import { useRisingEdge } from '../lib/motion.js';
import { haptics } from '../platform/telegram.js';

/**
 * «Лист» — вся тренировка одной таблицей.
 *
 * Зачем: самый удобный трекер, которым пользуются тренеры, — это гугл-таблица.
 * Не потому что она умная, а потому что плоская: прошлые числа и сегодняшние
 * видно одновременно, и чтобы что-то посмотреть, никуда не надо переходить.
 * Карточки упражнений это ломали — на экран влезало два упражнения, а история
 * жила в отдельном листе техники.
 *
 * Здесь на упражнение уходит одна строка заголовка плюс строка на подход, и
 * рядом с названием стоит полоска прошлых тренировок. Кнопок в строке нет
 * совсем: тап по числу правит его, тап по «✓» принимает подход как есть.
 * В таблице ты печатаешь всё, здесь — только отличия от плана.
 */

/** Ширины колонок: одинаковые у всех строк, иначе числа не читаются столбиком. */
const W_INDEX = 16;
const W_RPE = 30;
const W_DONE = 32;

export function WorkoutSheet({
  exercises,
  clientId,
  onEditWeight,
  onEditReps,
  onCycleRpe,
  onToggleDone,
  onAddSet,
  onRemoveSet,
  onRemoveExercise,
  onOpenExercise,
  onPlates,
  onEditNote,
}: {
  exercises: WorkoutExercise[];
  clientId: string;
  onEditWeight: (exId: string, setId: string, current: number) => void;
  onEditReps: (exId: string, setId: string, current: number) => void;
  onCycleRpe: (exId: string, setId: string) => void;
  onToggleDone: (exId: string, setId: string) => void;
  onAddSet: (exId: string) => void;
  onRemoveSet: (exId: string, setId: string) => void;
  onRemoveExercise: (exId: string) => void;
  onOpenExercise: (ex: WorkoutExercise) => void;
  onPlates: (exId: string, setId: string, current: number) => void;
  onEditNote: (exId: string, setId: string, current: string) => void;
}) {
  return (
    <div
      style={{
        background: 'var(--surface)',
        border: '1px solid var(--line)',
        borderRadius: 'var(--r-lg)',
        overflow: 'hidden',
      }}
    >
      {/* Шапка колонок один раз на весь лист, а не над каждым упражнением:
          иначе половина экрана — это подписи, а не числа. */}
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: '8px var(--s-3)',
          fontSize: 'var(--t-xs)',
          fontWeight: 700,
          letterSpacing: '0.06em',
          textTransform: 'uppercase',
          color: 'var(--text-mute)',
          background: 'var(--surface-2)',
          borderBottom: '1px solid var(--line)',
        }}
      >
        <span style={{ width: W_INDEX, flexShrink: 0 }}>№</span>
        <span style={{ flex: 1, textAlign: 'right' }}>вес</span>
        <span style={{ width: 14, textAlign: 'center' }} />
        <span style={{ width: 42, textAlign: 'left' }}>повт</span>
        <span style={{ width: W_RPE, textAlign: 'center' }}>rpe</span>
        <span style={{ width: W_DONE, flexShrink: 0 }} />
      </div>

      {exercises.map((ex, i) => (
        <SheetExercise
          key={ex.id}
          ex={ex}
          clientId={clientId}
          first={i === 0}
          onEditWeight={onEditWeight}
          onEditReps={onEditReps}
          onCycleRpe={onCycleRpe}
          onToggleDone={onToggleDone}
          onAddSet={onAddSet}
          onRemoveSet={onRemoveSet}
          onRemoveExercise={onRemoveExercise}
          onOpenExercise={onOpenExercise}
          onPlates={onPlates}
          onEditNote={onEditNote}
        />
      ))}
      {/* Подсказка про долгий тап: жест невидим, а заметка на строке — половина
          того, зачем тренеры сидят в таблице. Одна строка внизу дешевле, чем
          функция, о которой никто не узнает. */}
      <div
        style={{
          padding: '7px var(--s-3) 9px',
          borderTop: '1px solid var(--line)',
          background: 'var(--surface-2)',
          color: 'var(--text-mute)',
          fontSize: 'var(--t-xs)',
        }}
      >
        долгий тап по подходу — заметка · свайп влево — удалить
      </div>
    </div>
  );
}

function SheetExercise({
  ex,
  clientId,
  first,
  onEditWeight,
  onEditReps,
  onCycleRpe,
  onToggleDone,
  onAddSet,
  onRemoveSet,
  onRemoveExercise,
  onOpenExercise,
  onPlates,
  onEditNote,
}: {
  ex: WorkoutExercise;
  clientId: string;
  first: boolean;
  onEditWeight: (exId: string, setId: string, current: number) => void;
  onEditReps: (exId: string, setId: string, current: number) => void;
  onCycleRpe: (exId: string, setId: string) => void;
  onToggleDone: (exId: string, setId: string) => void;
  onAddSet: (exId: string) => void;
  onRemoveSet: (exId: string, setId: string) => void;
  onRemoveExercise: (exId: string) => void;
  onOpenExercise: (ex: WorkoutExercise) => void;
  onPlates: (exId: string, setId: string, current: number) => void;
  onEditNote: (exId: string, setId: string, current: string) => void;
}) {
  // История по упражнению — то, ради чего лист и затевался: решение о весе
  // принимается по прошлым тренировкам, и они должны быть на том же экране.
  const { data: history } = useQuery({
    queryKey: ['exercise-history', ex.exerciseId, clientId],
    queryFn: () => api.getExerciseHistory(ex.exerciseId, clientId),
    enabled: !!ex.exerciseId && !!clientId,
    staleTime: 5 * 60_000,
  });
  const past = (history?.lastPerformances ?? []).slice(0, 3);
  const activeIndex = (() => {
    const idx = ex.sets.findIndex((s) => !s.done);
    return idx < 0 ? -1 : idx;
  })();
  const active = activeIndex >= 0 ? ex.sets[activeIndex] : undefined;
  // Упражнение закрыто целиком — маленький праздник: значок у названия и
  // «успешный» хаптик. Только в момент закрытия, не при каждом открытии листа.
  const allDone = ex.sets.length > 0 && ex.sets.every((st) => st.done);
  const finished = useRisingEdge(allDone);
  useEffect(() => { if (finished) haptics.success(); }, [finished]);

  return (
    <div style={{ borderTop: first ? 'none' : '1px solid var(--line)' }}>
      {/* заголовок упражнения */}
      <div
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 8,
          padding: 'var(--s-3) var(--s-3) 6px',
        }}
      >
        <button
          onClick={() => onOpenExercise(ex)}
          style={{ flex: 1, minWidth: 0, textAlign: 'left', background: 'none', border: 'none', padding: 0 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--t-md)', fontWeight: 700, letterSpacing: 'var(--tr-snug)' }}>
            <span style={{ minWidth: 0 }}>{ex.name}</span>
            {allDone && (
              <span
                key={finished}
                aria-label="Упражнение выполнено"
                style={{
                  width: 18, height: 18, borderRadius: 999, flexShrink: 0, display: 'grid', placeItems: 'center',
                  background: 'var(--volt)', color: 'var(--volt-ink)',
                  animation: finished ? 'badge-pop .5s var(--ease-spring)' : undefined,
                }}
              >
                <Icon name="check" size={12} strokeWidth={3} />
              </span>
            )}
          </div>
          {past.length > 0 ? (
            // Полоска прошлых тренировок: свежая слева. Это замена походу в лист
            // техники — раньше, чтобы вспомнить прошлый вес, надо было уйти с экрана.
            <div
              className="mono"
              style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 3, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}
            >
              {past.map((p) => `${p.weight}×${p.reps}`).join('  ·  ')}
            </div>
          ) : (
            <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 3 }}>первый раз</div>
          )}
        </button>
        {/* Калькулятор блинов переехал сюда из строки подхода: гриф запоминается
            на упражнение, а не на подход, и в строке эта кнопка съедала ширину,
            из-за которой ряд переносился на вторую строку на 375px. */}
        {active && (
          <button
            onClick={() => onPlates(ex.id, active.id ?? '', active.weight)}
            aria-label="Калькулятор блинов"
            style={{ width: 28, height: 28, borderRadius: 8, color: 'var(--text-mute)', display: 'grid', placeItems: 'center', flexShrink: 0, background: 'none', border: 'none' }}
          >
            <Icon name="dumbbell" size={15} />
          </button>
        )}
        <button
          onClick={() => onRemoveExercise(ex.id)}
          aria-label={`Убрать ${ex.name}`}
          style={{ width: 28, height: 28, borderRadius: 8, color: 'var(--text-mute)', display: 'grid', placeItems: 'center', flexShrink: 0, background: 'none', border: 'none' }}
        >
          <Icon name="close" size={14} strokeWidth={2.2} />
        </button>
      </div>

      {ex.sets.map((s, i) => (
        <SheetSetRow
          key={s.id || i}
          ex={ex}
          s={s}
          i={i}
          active={i === activeIndex}
          onEditWeight={onEditWeight}
          onEditReps={onEditReps}
          onCycleRpe={onCycleRpe}
          onToggleDone={onToggleDone}
          onRemoveSet={onRemoveSet}
          onEditNote={onEditNote}
        />
      ))}

      <div style={{ display: 'flex', alignItems: 'center', gap: 2, padding: '7px var(--s-3) var(--s-3)' }}>
        <button
          onClick={() => onAddSet(ex.id)}
          style={{
            display: 'flex', alignItems: 'center', gap: 6,
            background: 'none', border: 'none',
            color: 'var(--text-mute)', fontSize: 'var(--t-xs)', fontWeight: 700,
          }}
        >
          <Icon name="plus" size={13} strokeWidth={2.4} />
          подход
        </button>
        {/* видимая убавка — раньше единственный способ был свайп влево, который
            никто не находил (см. HANDOFF, «нельзя уменьшить количество») */}
        {ex.sets.length > 1 && (
          <button
            onClick={() => {
              const last = ex.sets[ex.sets.length - 1];
              if (last) onRemoveSet(ex.id, last.id ?? '');
            }}
            style={{
              display: 'flex', alignItems: 'center', gap: 6, marginLeft: 4,
              background: 'none', border: 'none',
              color: 'var(--text-mute)', fontSize: 'var(--t-xs)', fontWeight: 700,
            }}
          >
            <Icon name="minus" size={13} strokeWidth={2.4} />
            убрать
          </button>
        )}
      </div>
    </div>
  );
}


function SheetSetRow({
  ex,
  s,
  i,
  active,
  onEditWeight,
  onEditReps,
  onCycleRpe,
  onToggleDone,
  onRemoveSet,
  onEditNote,
}: {
  ex: WorkoutExercise;
  s: WorkoutSet;
  i: number;
  active: boolean;
  onEditWeight: (exId: string, setId: string, current: number) => void;
  onEditReps: (exId: string, setId: string, current: number) => void;
  onCycleRpe: (exId: string, setId: string) => void;
  onToggleDone: (exId: string, setId: string) => void;
  onRemoveSet: (exId: string, setId: string) => void;
  onEditNote: (exId: string, setId: string, current: string) => void;
}) {
  const setId = s.id ?? '';
  // Долгий тап по строке — заметка. Свободный комментарий на любой строке —
  // ровно то, чем гугл-таблица берёт: «левое плечо щёлкает», «последний в раскачку».
  const lp = useLongPress(() => onEditNote(ex.id, setId, s.note ?? ''));
  // счётчик «только что отметили» — ключ для анимаций отметки
  const celebrate = useRisingEdge(s.done);

  return (
    <SwipeToDelete onDelete={() => onRemoveSet(ex.id, setId)}>
      <div
        {...lp.handlers}
        // после долгого тапа палец отпускается на кнопке под ним — клик надо
        // проглотить, иначе заметка открывалась бы вместе с правкой веса
        onClickCapture={(e) => { if (lp.consumeFired()) { e.preventDefault(); e.stopPropagation(); } }}
        className="sheet-row"
        style={{
          display: 'flex',
          alignItems: 'center',
          gap: 6,
          padding: '0 var(--s-3)',
          minHeight: 38,
          background: s.done ? 'var(--volt-soft)' : 'transparent',
          // текущий подход подсвечен слева — глазу есть за что зацепиться
          // в столбце одинаковых строк, но он не кричит цветом на всю строку
          boxShadow: active && !s.done ? 'inset 3px 0 0 var(--volt)' : undefined,
          transition: 'background .25s ease, box-shadow .25s ease',
          position: 'relative',
          isolation: 'isolate',
        }}
      >
        {/* световая волна от галочки к началу строки — глаз сам уходит к следующему подходу */}
        {s.done && celebrate > 0 && <span key={celebrate} aria-hidden className="done-sweep" />}
        <span className="mono" style={{ width: W_INDEX, flexShrink: 0, fontSize: 'var(--t-xs)', color: 'var(--text-mute)' }}>
          {s.setIndex || i + 1}
        </span>
        <button
          onClick={() => onEditWeight(ex.id, setId, s.weight)}
          className="mono"
          style={{
            flex: 1, textAlign: 'right', minHeight: 38, padding: '0 2px', background: 'none', border: 'none',
            fontSize: 15, fontWeight: 700, color: s.done ? 'var(--text)' : 'var(--text-dim)', transition: 'color .25s ease',
          }}
        >
          {s.weight}
        </button>
        <span style={{ width: 14, textAlign: 'center', color: 'var(--text-mute)', fontSize: 12 }}>×</span>
        <button
          onClick={() => onEditReps(ex.id, setId, s.reps)}
          className="mono"
          style={{
            width: 42, textAlign: 'left', minHeight: 38, padding: '0 2px', background: 'none', border: 'none',
            fontSize: 15, fontWeight: 700, color: s.done ? 'var(--text)' : 'var(--text-dim)', transition: 'color .25s ease',
          }}
        >
          {s.reps}
        </button>
        <button
          onClick={() => onCycleRpe(ex.id, setId)}
          aria-label="Тяжесть подхода (RPE)"
          className="mono"
          style={{
            width: W_RPE, minHeight: 38, background: 'none', border: 'none',
            fontSize: 13, fontWeight: 700, color: rpeColor(s.rpe),
          }}
        >
          {s.rpe ?? '—'}
        </button>
        <button
          key={`done-${celebrate}`}
          onClick={() => onToggleDone(ex.id, setId)}
          aria-label={s.done ? 'Отменить подход' : 'Отметить подход'}
          style={{
            position: 'relative',
            width: W_DONE, height: 30, flexShrink: 0, borderRadius: 9,
            display: 'grid', placeItems: 'center',
            border: `1px solid ${s.done ? 'var(--volt)' : 'var(--line-2)'}`,
            background: s.done ? 'var(--volt)' : 'var(--surface-2)',
            color: s.done ? 'var(--volt-ink)' : 'var(--text-mute)',
            transition: 'background .2s ease, border-color .2s ease, color .2s ease',
            animation: s.done && celebrate > 0 ? 'check-pop .4s var(--ease-spring), done-ring .6s ease-out' : undefined,
          }}
        >
          <Icon name="check" size={15} strokeWidth={2.6} />
        </button>
      </div>
      {s.note && (
        // Заметка живёт отдельной строкой под подходом: втискивать её в ряд
        // значило бы обрезать до пары слов, а смысл заметки как раз в словах.
        <button
          onClick={() => onEditNote(ex.id, setId, s.note ?? '')}
          style={{
            display: 'flex', alignItems: 'flex-start', gap: 6, width: '100%', textAlign: 'left',
            padding: `2px var(--s-3) 6px ${W_INDEX + 6}px`,
            background: 'none', border: 'none', color: 'var(--text-mute)',
            fontSize: 'var(--t-xs)', lineHeight: 1.35,
          }}
        >
          <Icon name="note" size={12} strokeWidth={1.8} />
          <span style={{ flex: 1, minWidth: 0 }}>{s.note}</span>
        </button>
      )}
    </SwipeToDelete>
  );
}
