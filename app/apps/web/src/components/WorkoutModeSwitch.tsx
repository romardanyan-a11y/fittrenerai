import { Icon, type IconName } from './Icon.js';
import { haptics } from '../platform/telegram.js';

export type WorkoutView = 'focus' | 'gym' | 'list';

const OPTIONS: Array<{ value: WorkoutView; label: string; icon: IconName }> = [
  { value: 'focus', label: 'Упражнение', icon: 'dumbbell' },
  { value: 'gym', label: 'Подход', icon: 'expand' },
  { value: 'list', label: 'Список', icon: 'stack' },
];

/**
 * Вид тренировки — всегда на виду, одним касанием (владелец 09.10.2026: «переход сделать
 * проще»). Было: «⋯» → пункт меню, два касания и поиск. Упражнение — по одному упражнению
 * с таблицей подходов, Подход — режим зала (крупно под палец), Список — вся тренировка листом.
 */
export function WorkoutModeSwitch({ value, onChange }: { value: WorkoutView; onChange: (v: WorkoutView) => void }) {
  return (
    <div className="wms" role="radiogroup" aria-label="Вид тренировки">
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          className={value === o.value ? 'wms-opt on' : 'wms-opt'}
          onClick={() => { if (value !== o.value) { haptics.selection(); onChange(o.value); } }}
        >
          <Icon name={o.icon} size={15} strokeWidth={2.2} />
          {o.label}
        </button>
      ))}
    </div>
  );
}
