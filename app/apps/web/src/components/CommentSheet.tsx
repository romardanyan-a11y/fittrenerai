import { useEffect, useRef, useState } from 'react';
import { useWorkout } from '../store/workout.js';
import { haptics } from '../platform/telegram.js';
import { Sheet, Segmented, Button } from './ui.js';

/**
 * Комментарий в тренировке — к подходу, к упражнению или ко всей тренировке (владелец
 * 06.10.2026: «чтобы можно было комментарии написать» — «новый зал, тут другие тренажёры»,
 * «сиденье на 4», «плечо щёлкает»). Одна шторка на все три уровня: что выбрано — то и
 * пишем; тренер видит комментарии в разборе тренировки и получает их в Telegram.
 */
export type CommentTarget = { exId: string; setId?: string | null; level?: Level } | { level: 'workout' };
type Level = 'set' | 'exercise' | 'workout';

export function CommentSheet({ target, onClose }: { target: CommentTarget | null; onClose: () => void }) {
  const workout = useWorkout((s) => s.workout);
  const setSetNote = useWorkout((s) => s.setSetNote);
  const setExerciseNote = useWorkout((s) => s.setExerciseNote);
  const setWorkoutNote = useWorkout((s) => s.setWorkoutNote);
  const last = useRef<CommentTarget | null>(target);
  if (target) last.current = target;
  const t = target ?? last.current;
  const exId = t && 'exId' in t ? t.exId : null;
  const ex = exId ? workout?.exercises.find((e) => e.id === exId) ?? null : null;
  const setId = t && 'exId' in t ? t.setId ?? null : null;
  const setIdx = ex && setId ? ex.sets.findIndex((s) => s.id === setId) : -1;
  const set = setIdx >= 0 ? ex!.sets[setIdx]! : null;

  const [level, setLevel] = useState<Level>('exercise');
  const [text, setText] = useState('');
  const area = useRef<HTMLTextAreaElement>(null);
  const current = (l: Level) => (l === 'workout' ? workout?.note : l === 'set' ? set?.note : ex?.note) ?? '';

  // открыли — уровень по месту, откуда позвали; текст — что уже написано
  useEffect(() => {
    if (!target) return;
    const l: Level = target.level ?? ('exId' in target ? 'exercise' : 'workout');
    setLevel(l);
    setText(current(l));
    window.setTimeout(() => area.current?.focus(), 250);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [target]);

  function choose(l: Level) {
    setLevel(l);
    setText(current(l));
  }

  function save(value: string) {
    if (level === 'workout') setWorkoutNote(value);
    else if (level === 'set' && ex && set?.id) setSetNote(ex.id, set.id, value);
    else if (ex) setExerciseNote(ex.id, value);
    haptics.success();
    onClose();
  }

  const options: Array<{ value: Level; label: string }> = [
    ...(set ? [{ value: 'set' as const, label: `Подход ${setIdx + 1}` }] : []),
    ...(ex ? [{ value: 'exercise' as const, label: 'Упражнение' }] : []),
    { value: 'workout', label: 'Тренировка' },
  ];
  const placeholder = level === 'workout'
    ? 'Например: «новый зал, тренажёры другие» или «болела голова, сделал полегче»'
    : level === 'set'
      ? 'Например: «последний в раскачку» или «помогал партнёр»'
      : 'Например: «сиденье на 4», «плечо щёлкает», «узкий хват»';
  const had = current(level).length > 0;

  return (
    <Sheet local open={!!target} onClose={onClose} title="Комментарий">
      {options.length > 1 && (
        <div style={{ marginBottom: 12 }}>
          <Segmented options={options} value={level} onChange={choose} />
        </div>
      )}
      {level !== 'workout' && ex && (
        <div style={{ fontSize: 13, color: 'var(--text-mute)', margin: '0 2px 8px', overflowWrap: 'anywhere' }}>
          {ex.name}{level === 'set' && set ? ` · подход ${setIdx + 1}` : ''}
        </div>
      )}
      <textarea
        ref={area}
        value={text}
        onChange={(e) => setText(e.target.value.slice(0, level === 'workout' ? 1000 : level === 'set' ? 280 : 500))}
        placeholder={placeholder}
        rows={4}
        aria-label="Комментарий"
        style={{
          width: '100%', resize: 'none', minHeight: 104, padding: '12px 14px', borderRadius: 14,
          border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)',
          font: 'inherit', fontSize: 15.5, lineHeight: 1.45,
        }}
      />
      <div style={{ fontSize: 12, color: 'var(--text-mute)', margin: '6px 2px 0', lineHeight: 1.4 }}>
        Сохранится с тренировкой. Тренер увидит его в разборе, а после тренировки — и в Telegram.
      </div>
      <div style={{ display: 'flex', gap: 8, marginTop: 14 }}>
        {had && (
          <Button variant="surface" onClick={() => save('')} style={{ flex: 1 }}>Стереть</Button>
        )}
        <Button full onClick={() => save(text)} disabled={!text.trim() && !had} style={{ flex: 2 }}>Сохранить</Button>
      </div>
    </Sheet>
  );
}
