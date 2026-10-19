import { PHOTOS, dayPhoto } from './AirHome.js';
import { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ProgramDay } from '@fit/shared';
import { MUSCLE_GROUPS } from '@fit/shared/data';
import { useOverlay } from '../store/ui.js';
import { backButton, haptics } from '../platform/telegram.js';
import { repsLabel } from '../lib/program.js';
import { Icon } from './Icon.js';
import { TechniqueThumb } from './TechniqueThumb.js';
import { PHASE_RU } from './Momentum.js';
import { SwapExerciseSheet, type SwapTarget } from './SwapExerciseSheet.js';

const fmt = (n: number) => String(n).replace('.', ',');

/**
 * «Тренировка дня» — по мотивам Symmetry (выбор владельца, сентябрь 2026): перед стартом
 * человек видит весь день — сколько минут, какие мышцы, упражнения с картинками и
 * схемой, — меняет упражнение, если нет тренажёра или болит, и жмёт «Начать».
 * Раньше тап по карточке дня уводил во вкладку «План», а там — вся программа сразу.
 */
export function DayPreview({ day, week, dayNumber, phase, minutes, clientId, canSwap, onStart, onClose }: {
  day: ProgramDay;
  week: number;
  dayNumber: number;
  phase?: string | null;
  minutes?: number | null;
  clientId: string;
  /** менять упражнения в программе может только тот, кто занимается сам */
  canSwap: boolean;
  onStart: () => void;
  onClose: () => void;
}) {
  const show = useOverlay((s) => s.show);
  const [swap, setSwap] = useState<SwapTarget | null>(null);

  useEffect(() => {
    backButton.show(onClose);
    return () => backButton.hide();
  }, [onClose]);

  const title = day.title.split(':')[0]!.trim();
  const sets = day.exercises.reduce((a, e) => a + e.sets, 0);
  // без длительности из анкеты — по подходам: ~2,5 минуты на подход с отдыхом
  const mins = minutes ?? Math.max(20, Math.round((sets * 2.5) / 5) * 5);
  const groups = day.focus;
  const shownGroups = groups.slice(0, 2).map((g) => MUSCLE_GROUPS.find((m) => m.slug === g)?.nameRu ?? g);
  const moreGroups = groups.length - shownGroups.length;

  return createPortal(
    <div
      role="dialog"
      aria-label={`Тренировка дня: ${title}`}
      style={{ position: 'fixed', inset: 0, zIndex: 860, maxWidth: 'var(--frame-w)', margin: '0 auto', overflowY: 'auto', background: 'var(--bg)', paddingBottom: 'calc(110px + env(safe-area-inset-bottom, 0px))', animation: 'panel-in .3s var(--ease-out)' }}
    >
      {/* шапка — тот же гриф, что у тренировки дня на главной (Bar Band): тренировка дня
          выбита на грифе, а не на цветной заливке фазы; фаза — словом в строке над названием */}
      {/* облик «Воздух» (19.10.2026): шапка — фото «Живого зала» под тренировку, текст снизу на затемнении */}
      <div style={{ position: 'relative', padding: 'calc(12px + env(safe-area-inset-top, 0px)) 20px 22px', color: '#fff', overflow: 'hidden', minHeight: 260, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', background: `linear-gradient(180deg, rgba(0,0,0,.25) 0%, rgba(0,0,0,0) 30%, rgba(0,0,0,.55) 65%, rgba(0,0,0,.82) 100%), url(${PHOTOS[dayPhoto(day)].src}) ${PHOTOS[dayPhoto(day)].pos} / cover no-repeat, #2a2c30` }}>
        <button onClick={onClose} aria-label="Закрыть" style={{ position: 'relative', width: 40, height: 40, marginLeft: -8, border: 0, borderRadius: 12, background: 'rgba(255,255,255,.9)', color: '#121417', display: 'grid', placeItems: 'center' }}>
          <Icon name="back" size={20} strokeWidth={2.2} />
        </button>
        <div style={{ position: 'relative', marginTop: 26, textShadow: '0 1px 12px rgba(0,0,0,.35)' }}>
          <div style={{ fontSize: 14, fontWeight: 600, opacity: 0.85 }}>
            Неделя {week} · день {dayNumber}{phase && PHASE_RU[phase] ? ` · ${PHASE_RU[phase]}` : ''}
          </div>
          <h1 className="display" style={{ margin: '8px 0 0', fontSize: 30, fontWeight: 600, lineHeight: 1.08, overflowWrap: 'anywhere' }}>{title}</h1>
        </div>
      </div>

      <div style={{ padding: '16px 16px 0' }}>
        {/* минуты и мышцы — как строка «60 min | Arms, Chest +1» */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 14, fontSize: 15, color: 'var(--text-dim)' }}>
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, flexShrink: 0 }}>
            <Icon name="timer" size={18} /> {mins} мин
          </span>
          <span aria-hidden style={{ width: 1, height: 22, background: 'var(--line)' }} />
          <span style={{ display: 'inline-flex', alignItems: 'center', gap: 7, minWidth: 0 }}>
            <Icon name="target" size={18} />
            <span style={{ overflowWrap: 'break-word' }}>
              {shownGroups.join(', ') || 'всё тело'}{moreGroups > 0 ? ` +${moreGroups}` : ''}
            </span>
          </span>
        </div>

        <h2 style={{ margin: '22px 0 10px', fontSize: 17, fontWeight: 600 }}>
          Упражнения <span style={{ color: 'var(--text-mute)', fontWeight: 600 }}>({day.exercises.length})</span>
        </h2>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {day.exercises.map((ex, i) => (
            <div key={`${ex.exerciseId}-${i}`} style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '8px 0' }}>
              <button
                onClick={() => show('tech', {
                  exercise: {
                    id: ex.exerciseId, slug: ex.exerciseId, nameRu: ex.name, nameEn: ex.name, movementType: null,
                    equipment: [], primaryMuscles: [], secondaryMuscles: [], category: '', mediaId: ex.mediaId ?? null,
                  },
                })}
                aria-label={`Техника: ${ex.name}`}
                style={{ flexShrink: 0, width: 60, height: 60, padding: 0, border: 0, borderRadius: 999, overflow: 'hidden', background: 'var(--surface)', boxShadow: 'inset 0 0 0 1px var(--line-2)' }}
              >
                <TechniqueThumb mediaId={ex.mediaId ?? null} exerciseId={ex.exerciseId} size={60} radius={999} bordered={false} icon="dumbbell" />
              </button>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 14, color: 'var(--text-mute)', fontVariantNumeric: 'tabular-nums' }}>
                  {ex.sets} × {repsLabel(ex)}{ex.weightKg ? ` · ${fmt(ex.weightKg)} кг` : ''}
                </div>
                <div style={{ fontSize: 16, fontWeight: 600, lineHeight: 1.25, marginTop: 2, overflowWrap: 'anywhere' }}>{ex.name}</div>
              </div>
              {canSwap && (
                <button
                  onClick={() => { haptics.selection(); setSwap({ exerciseId: ex.exerciseId, name: ex.name, week, day: dayNumber }); }}
                  aria-label={`Заменить: ${ex.name}`}
                  style={{ flexShrink: 0, width: 42, height: 42, border: 0, borderRadius: 12, background: 'transparent', color: 'var(--text-dim)', display: 'grid', placeItems: 'center' }}
                >
                  <Icon name="refresh" size={19} />
                </button>
              )}
            </div>
          ))}
        </div>
      </div>

      <div style={{ position: 'fixed', left: '50%', transform: 'translateX(-50%)', bottom: 0, width: '100%', maxWidth: 'var(--frame-w)', padding: '14px 16px calc(12px + env(safe-area-inset-bottom, 0px))', background: 'linear-gradient(to top, var(--bg) 72%, transparent)', zIndex: 2 }}>
        <button
          onClick={() => { haptics.impact('medium'); onStart(); }}
          // главное действие экрана — красной таблеткой, как кнопка тренировки в доке (One Plate)
          style={{ width: '100%', height: 58, borderRadius: 999, border: 0, background: 'var(--volt)', color: 'var(--volt-ink)', fontSize: 17, fontWeight: 600, display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 9 }}
        >
          <Icon name="play" size={17} strokeWidth={2.4} />
          Начать тренировку
        </button>
      </div>

      {canSwap && <SwapExerciseSheet clientId={clientId} target={swap} onClose={() => setSwap(null)} />}
    </div>,
    document.body,
  );
}
