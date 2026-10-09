import { Icon, type IconName } from './Icon.js';
import { haptics } from '../platform/telegram.js';

/**
 * Меню «⋯» плитками по смыслу (владелец 09.10.2026: «нажимаешь на три точки — хаотичный
 * список действий; должно быть понятно, что выйдет, и красиво разложено»). Группы с
 * подписью; в группе — плитки 2 в ряд: значок в круге цветом смысла (красный — тренировка
 * и главное, синий — отдых и лёгкость, жёлтый — заметки и записи, зелёный — завершить),
 * название и строка «что будет». Опасное (убрать, выйти) — отдельной строкой внизу.
 */
export type ActionTone = 'red' | 'blue' | 'yellow' | 'green' | 'ink';
export interface ActionItem {
  icon: IconName;
  label: string;
  /** что произойдёт — коротко */
  sub?: string;
  tone?: ActionTone;
  onClick: () => void;
  /** на всю ширину (главное в группе) */
  wide?: boolean;
  /** опасное действие — тоном «устал» */
  danger?: boolean;
  hidden?: boolean;
}
export interface ActionGroup { title?: string; items: ActionItem[] }

export function ActionGrid({ groups, onDone }: { groups: ActionGroup[]; onDone: () => void }) {
  return (
    <div className="ag">
      {groups.map((g, gi) => {
        const items = g.items.filter((i) => !i.hidden);
        if (!items.length) return null;
        return (
          <section key={gi} className="ag-group" aria-label={g.title}>
            {g.title && <h3 className="ag-title">{g.title}</h3>}
            <div className="ag-grid">
              {items.map((it) => (
                <button
                  key={it.label}
                  type="button"
                  className={`ag-tile${it.wide ? ' wide' : ''}${it.danger ? ' danger' : ''}`}
                  onClick={() => { haptics.selection(); onDone(); it.onClick(); }}
                >
                  <span className={`ag-ico ${it.danger ? 'danger' : it.tone ?? 'ink'}`} aria-hidden>
                    <Icon name={it.icon} size={19} strokeWidth={2.1} />
                  </span>
                  <span className="ag-text">
                    <b>{it.label}</b>
                    {it.sub && <small>{it.sub}</small>}
                  </span>
                </button>
              ))}
            </div>
          </section>
        );
      })}
    </div>
  );
}
