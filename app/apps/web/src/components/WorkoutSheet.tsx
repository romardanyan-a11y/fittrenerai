import { useEffect, useRef, useState } from 'react';
import { perHandLabel, perHandWeight } from '../lib/perHand.js';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import type { WorkoutExercise, WorkoutSet } from '@fit/shared';
import { isTimedExercise, fmtSeconds } from '@fit/shared';
import { api } from '../api/index.js';
import { rpeColor, rpeWord } from '@fit/domain';
import { Icon, type IconName } from './Icon.js';
import { Sheet, ListCard, ListRow } from './ui.js';
import { SwipeToDelete } from './SwipeToDelete.js';
import { useLongPress } from '../lib/longPress.js';
import { useRisingEdge } from '../lib/motion.js';
import { haptics } from '../platform/telegram.js';
import { ActionGrid } from './ActionGrid.js';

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
// 40, а не 30: цель касания была уже пальца (свежий разбор 08.10.2026)
const W_RPE = 52;
/** галочка — главный жест тренировки (20–30 раз): 44 px по ширине, как требуют нормы касания */
const W_DONE = 44;

/** Метка суперсета упражнения (A1, A2…) — считает экран тренировки, общая с карточками. */
export interface SupersetMark { tag: string | null; groupedWithPrev: boolean }

export function WorkoutSheet({
  exercises,
  clientId,
  supersets,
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
  onReplace,
  onAttach,
  onToggleSuperset,
}: {
  exercises: WorkoutExercise[];
  clientId: string;
  /** по индексу упражнения, в том же порядке, что и exercises */
  supersets: SupersetMark[];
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
  onReplace: (ex: WorkoutExercise) => void;
  onAttach: (ex: WorkoutExercise) => void;
  onToggleSuperset: (ex: WorkoutExercise) => void;
}) {
  // Меню «⋯» у упражнения. Замена, видео к подходу и суперсет раньше были
  // только в карточках, а по умолчанию открыт лист — и о них просто не знали.
  const [menuFor, setMenuFor] = useState<string | null>(null);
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
          fontWeight: 600,
          color: 'var(--text-mute)',
          background: 'var(--surface-2)',
          borderBottom: '1px solid var(--line)',
        }}
      >
        <span style={{ width: W_INDEX, flexShrink: 0 }}>№</span>
        <span style={{ flex: 1, textAlign: 'right' }}>Вес</span>
        <span style={{ width: 14, textAlign: 'center' }} />
        <span style={{ width: 42, textAlign: 'left' }}>Повт.</span>
        {/* «Тяж.» вместо RPE — слово человека, а не термин */}
        <span style={{ width: W_RPE, textAlign: 'center' }}>Тяжесть</span>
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
          supersetTag={supersets[i]?.tag ?? null}
          onMenu={() => setMenuFor(ex.id)}
        />
      ))}
      <ExerciseMenu
        exercises={exercises}
        supersets={supersets}
        exId={menuFor}
        onClose={() => setMenuFor(null)}
        onReplace={onReplace}
        onAttach={onAttach}
        onToggleSuperset={onToggleSuperset}
        onTech={onOpenExercise}
        onRemove={onRemoveExercise}
      />
      {/* Подсказка про долгий тап: жест невидим, а заметка на строке — половина
          того, зачем тренеры сидят в таблице. Одна строка внизу дешевле, чем
          функция, о которой никто не узнает. */}
      <div
        style={{
          padding: '7px var(--s-3) 9px',
          borderTop: '1px solid var(--line)',
          background: 'var(--surface-2)',
          color: 'var(--text-mute)',
          // целое предложение-инструкция, а не метка: 12,5 px, а не 11 (разбор Impeccable 05.10)
          fontSize: 'var(--t-sm)',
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
  supersetTag,
  onMenu,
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
  supersetTag: string | null;
  onMenu: () => void;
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
  // сделанное упражнение сворачивается в строку (как в Boostcamp): список короче, видно,
  // что осталось. Закрыли только что — сворачиваем через секунду, чтобы галочку заметили
  const [open, setOpen] = useState(!allDone);
  useEffect(() => {
    if (!finished) return;
    const t = window.setTimeout(() => setOpen(false), 1100);
    return () => window.clearTimeout(t);
  }, [finished]);
  const collapsed = allDone && !open;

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
          style={{ flex: 1, minWidth: 0, minHeight: 44, textAlign: 'left', background: 'none', border: 'none', padding: 0 }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 'var(--t-md)', fontWeight: 600, letterSpacing: 'var(--tr-snug)' }}>
            {/* метка суперсета, как в карточках: без неё связку, собранную
                через «⋯», в листе было бы не видно */}
            {supersetTag && (
              <span
                aria-label={`Суперсет ${supersetTag}`}
                style={{
                  flexShrink: 0, minWidth: 22, height: 18, padding: '0 4px', borderRadius: 6, display: 'grid', placeItems: 'center',
                  background: 'var(--text)', color: 'var(--bg)', fontSize: 12, fontWeight: 650,
                }}
              >
                {supersetTag}
              </span>
            )}
            <span style={{ minWidth: 0, overflowWrap: 'anywhere' }}>{ex.name}</span>
            {allDone && (
              <span
                key={finished}
                aria-label="Упражнение выполнено"
                style={{
                  width: 18, height: 18, borderRadius: 999, flexShrink: 0, display: 'grid', placeItems: 'center',
                  background: 'var(--plate-green)', color: '#fff',
                  animation: finished ? 'badge-pop .5s var(--ease-quick)' : undefined,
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
              style={{ overflowWrap: 'break-word', fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 3 }}
            >
              {/* гантели — вес одной: так считает генератор и так пишем подходы */}
              {perHandWeight(ex.name) && !isTimedExercise(ex.name) && past.some((p) => p.weight > 0) ? 'на одну гантель: ' : ''}
              {/* без веса (подтягивания, отжимания) — повторы, а не «0×12»; планка — секунды */}
              {past.map((p) => { const kg = String(p.weight).replace('.', ','); return isTimedExercise(ex.name) ? (p.weight > 0 ? `${kg} кг · ${fmtSeconds(p.reps)}` : fmtSeconds(p.reps)) : p.weight > 0 ? `${kg}×${p.reps}` : `${p.reps} повт.`; }).join('  ·  ')}
            </div>
          ) : (
            <div style={{ fontSize: 'var(--t-xs)', color: 'var(--text-mute)', marginTop: 3 }}>
              {/* «первый раз» — только когда история пришла и пуста: пока грузится, это неправда */}
              {[history ? 'первый раз' : '', perHandLabel(ex.name) && !isTimedExercise(ex.name) ? perHandLabel(ex.name) : ''].filter(Boolean).join(' · ')}
            </div>
          )}
        </button>
        {/* Значки шапки упражнения — цель 44 px на том же месте (поля −4): было 36 px.
            Калькулятор блинов переехал сюда из строки подхода: гриф запоминается
            на упражнение, а не на подход, и в строке эта кнопка съедала ширину,
            из-за которой ряд переносился на вторую строку на 375px. */}
        {active && !isTimedExercise(ex.name) && (
          <button
            onClick={() => onPlates(ex.id, active.id ?? '', active.weight)}
            aria-label="Калькулятор блинов"
            style={{ width: 44, height: 44, margin: -4, borderRadius: 12, color: 'var(--text-mute)', display: 'grid', placeItems: 'center', flexShrink: 0, background: 'none', border: 'none' }}
          >
            <Icon name="dumbbell" size={15} />
          </button>
        )}
        {allDone && (
          <button
            onClick={() => setOpen((v) => !v)}
            aria-label={collapsed ? `Показать подходы: ${ex.name}` : `Свернуть: ${ex.name}`}
            aria-expanded={!collapsed}
            style={{ width: 44, height: 44, margin: -4, borderRadius: 12, color: 'var(--text-mute)', display: 'grid', placeItems: 'center', flexShrink: 0, background: 'none', border: 'none' }}
          >
            <Icon name={collapsed ? 'down' : 'up'} size={15} />
          </button>
        )}
        <button
          onClick={onMenu}
          aria-label={`Действия с упражнением «${ex.name}»`}
          style={{ width: 44, height: 44, margin: -4, borderRadius: 12, color: 'var(--text-mute)', display: 'grid', placeItems: 'center', flexShrink: 0, background: 'none', border: 'none' }}
        >
          <Icon name="more" size={16} />
        </button>
        {/* «×» удаления жил здесь, вплотную к «⋯» — промах удалял упражнение (разбор
            Impeccable): теперь «Убрать упражнение» — последним пунктом в «⋯» */}
      </div>

      {collapsed && (
        <div className="mono" style={{ padding: '0 var(--s-3) var(--s-3)', fontSize: 'var(--t-xs)', color: 'var(--text-dim)', overflowWrap: 'anywhere' }}>
          {ex.sets.length}/{ex.sets.length} · {ex.sets.map((st) => (isTimedExercise(ex.name) ? fmtSeconds(st.reps) : `${String(st.weight).replace('.', ',')}×${st.reps}`)).join('  ·  ')}
        </div>
      )}
      {!collapsed && ex.sets.map((s, i) => (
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

      {!collapsed && <div style={{ display: 'flex', alignItems: 'center', gap: 2, padding: '4px var(--s-3) var(--s-2)' }}>
        <button
          onClick={() => onAddSet(ex.id)}
          style={{
            display: 'flex', alignItems: 'center', gap: 6, minHeight: 44, padding: '0 10px 0 2px',
            background: 'none', border: 'none',
            color: 'var(--text-mute)', fontSize: 'var(--t-sm)', fontWeight: 600,
          }}
        >
          <Icon name="plus" size={14} strokeWidth={2.4} />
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
              display: 'flex', alignItems: 'center', gap: 6, marginLeft: 4, minHeight: 44, padding: '0 10px',
              background: 'none', border: 'none',
              color: 'var(--text-mute)', fontSize: 'var(--t-sm)', fontWeight: 600,
            }}
          >
            <Icon name="minus" size={14} strokeWidth={2.4} />
            убрать
          </button>
        )}
      </div>}
    </div>
  );
}

/**
 * Шторка «⋯» одного упражнения. Сами действия — те же функции экрана
 * тренировки, что и у кнопок в карточках: поведение двух видов не должно
 * разъезжаться (см. комментарий у действий в WorkoutScreen).
 */
function ExerciseMenu({
  exercises,
  supersets,
  exId,
  onClose,
  onReplace,
  onAttach,
  onToggleSuperset,
  onTech,
  onRemove,
}: {
  exercises: WorkoutExercise[];
  supersets: SupersetMark[];
  exId: string | null;
  onClose: () => void;
  onReplace: (ex: WorkoutExercise) => void;
  onAttach: (ex: WorkoutExercise) => void;
  onToggleSuperset: (ex: WorkoutExercise) => void;
  onTech: (ex: WorkoutExercise) => void;
  onRemove: (exId: string) => void;
}) {
  // пока шторка уезжает, её содержимое не должно пропасть раньше неё
  const last = useRef<string | null>(exId);
  if (exId) last.current = exId;
  const index = exercises.findIndex((e) => e.id === (exId ?? last.current));
  const ex = index >= 0 ? exercises[index] : undefined;
  const prev = index > 0 ? exercises[index - 1] : undefined;
  const linked = supersets[index]?.groupedWithPrev ?? false;

  /** Сначала шторка уезжает, потом открывается следующая — не поверх неё. */
  function run(action: (ex: WorkoutExercise) => void) {
    if (!ex) return;
    onClose();
    setTimeout(() => action(ex), 180);
  }

  return createPortal(
    <Sheet local open={exId != null && ex != null} onClose={onClose} title={ex?.name}>
      {ex && (
        // плитками по смыслу, опасное — отдельной строкой внизу (владелец 09.10.2026)
        <ActionGrid
          onDone={() => undefined}
          groups={[
            { items: [
              { icon: 'book', label: 'Техника', sub: 'как выполнять и прошлые подходы', tone: 'red', onClick: () => run(onTech) },
              { icon: 'refresh', label: 'Заменить', sub: 'другое упражнение, подходы сохранятся', tone: 'ink', onClick: () => run(onReplace) },
              { icon: 'video', label: 'Видео к подходу', sub: 'снять технику — к последнему подходу', tone: 'blue', onClick: () => run(onAttach) },
              {
                icon: 'chain',
                label: linked ? 'Разорвать суперсет' : 'Суперсет',
                sub: prev ? (linked ? `снова отдельно от «${prev.name}»` : `подряд с «${prev.name}», без отдыха`) : '',
                tone: 'yellow',
                // связка меняется прямо в листе — показывать нечего, шторку просто закрываем
                onClick: () => { onToggleSuperset(ex); onClose(); },
                hidden: !prev,
              },
            ] },
            { items: [
              { icon: 'trash', label: 'Убрать упражнение', sub: 'вместе с подходами — спросим ещё раз', onClick: () => run((e) => onRemove(e.id)), wide: true, danger: true },
            ] },
          ]}
        />
      )}
    </Sheet>,
    document.body,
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
  // планка и прочее «на время»: в reps секунды
  const timed = isTimedExercise(ex.name);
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
          minHeight: 46,
          // текущий подход — мягкой подложкой тушью: глазу есть за что зацепиться
          // в столбце одинаковых строк, без цветной полосы сбоку. Сделанный видно
          // по галочке тушью справа.
          background: active && !s.done ? 'var(--volt-soft)' : 'transparent',
          transition: 'background .25s ease',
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
            flex: 1, textAlign: 'right', minHeight: 44, padding: '0 2px', background: 'none', border: 'none',
            fontSize: 15, fontWeight: 600, color: s.done ? 'var(--text)' : 'var(--text-dim)', transition: 'color .25s ease',
          }}
        >
          {/* планка без веса — прочерк вместо «0»: вес ей не нужен */}
          {/* «42,5», а не «42.5» (The Comma Rule) */}
          {timed && !s.weight ? '—' : String(s.weight).replace('.', ',')}
        </button>
        <span style={{ width: 14, textAlign: 'center', color: 'var(--text-mute)', fontSize: 13 }}>{timed && !s.weight ? '' : '×'}</span>
        <button
          onClick={() => onEditReps(ex.id, setId, s.reps)}
          className="mono"
          aria-label={timed ? 'Время подхода, секунды' : 'Повторы'}
          style={{
            width: 44, textAlign: 'left', minHeight: 44, padding: '0 2px', background: 'none', border: 'none', whiteSpace: 'nowrap',
            fontSize: timed ? 13.5 : 15, fontWeight: 600, color: s.done ? 'var(--text)' : 'var(--text-dim)', transition: 'color .25s ease',
          }}
        >
          {timed ? fmtSeconds(s.reps) : s.reps}
        </button>
        <button
          onClick={() => onCycleRpe(ex.id, setId)}
          aria-label={`Тяжесть подхода: ${s.rpe == null ? 'не отмечена' : rpeWord(s.rpe)}. Нажмите, чтобы изменить`}
          style={{
            // словом, а не цифрой RPE (владелец 09.10.2026): легко → норм → тяжело → отказ
            width: W_RPE, minHeight: 44, background: 'none', border: 'none', padding: 0,
            fontSize: 13, fontWeight: 600, color: rpeColor(s.rpe), whiteSpace: 'nowrap',
          }}
        >
          {rpeWord(s.rpe)}
        </button>
        <button
          key={`done-${celebrate}`}
          onClick={() => onToggleDone(ex.id, setId)}
          aria-label={s.done ? 'Отменить подход' : 'Отметить подход'}
          style={{
            position: 'relative',
            width: W_DONE, height: 44, flexShrink: 0, borderRadius: 12, marginLeft: 2,
            display: 'grid', placeItems: 'center',
            // сделано — зелёным с белой галочкой, как в «Упражнении» и «Подходе» (было тушью:
            // три вида тренировки отмечали подход тремя способами — разбор 12.10.2026)
            border: `1px solid ${s.done ? 'transparent' : 'var(--line-2)'}`,
            background: s.done ? 'var(--plate-green)' : 'var(--surface-2)',
            color: s.done ? '#fff' : 'var(--text-mute)',
            transition: 'background .2s ease, border-color .2s ease, color .2s ease',
            animation: s.done && celebrate > 0 ? 'check-pop .4s var(--ease-quick), done-ring .6s ease-out' : undefined,
          }}
        >
          <Icon name="check" size={18} strokeWidth={2.6} />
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
