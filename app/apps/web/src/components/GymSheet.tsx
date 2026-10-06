import { useQuery, useQueryClient } from '@tanstack/react-query';
import { pluralRu } from '@fit/domain';
import { api } from '../api/index.js';
import type { GymsState } from '../api/types.js';
import { useApp } from '../store/app.js';
import { useWorkout } from '../store/workout.js';
import { haptics } from '../platform/telegram.js';
import { errorText } from '../lib/errors.js';
import { Sheet, Button } from './ui.js';
import { Icon } from './Icon.js';

/**
 * Залы — владелец 06.10.2026: «пришёл в новый зал, тут совсем другие веса, хоть упражнение
 * одинаковое; пришлось писать веса, что на тренажёрах, и это искажает статистику».
 *
 * Строка зала — выбрать, где тренируешься сейчас (и где идёт эта тренировка). Тренажёры и
 * блоки у каждого зала свои: «в прошлый раз» и вес на старт — из этого зала, прогресс —
 * по основному. Штанга и гантели — общие. «Сделать основным» — переехал насовсем.
 */
export function GymSheet({ clientId, workoutId, open, onClose }: {
  clientId: string;
  /** идущая или прошлая тренировка: выбор зала меняет и её */
  workoutId?: string | null;
  open: boolean;
  onClose: () => void;
}) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const prompt = useApp((s) => s.prompt);
  const confirm = useApp((s) => s.confirm);
  const key = ['gyms', clientId];
  const { data } = useQuery({ queryKey: key, queryFn: () => api.getGyms(clientId), enabled: open && !!clientId });
  const gyms = data?.gyms ?? [];
  const live = useWorkout((s) => s.workout);
  const inWorkout = !!workoutId && live?.id === workoutId;
  const selectedId = inWorkout ? live?.gymId ?? data?.currentGymId : data?.currentGymId;

  const put = (st: GymsState) => qc.setQueryData(key, st);

  async function choose(gymId: string) {
    haptics.selection();
    try {
      if (workoutId) {
        const r = await api.setWorkoutGym(workoutId, gymId);
        // идущая тренировка: тренажёрам — веса и «в прошлый раз» этого зала
        if (inWorkout) useWorkout.getState().applyGym(r.gymId, r.exercises);
        void qc.invalidateQueries({ queryKey: ['workout', workoutId] });
        const fresh = r.exercises.filter((e) => e.gym?.newHere).length;
        toast(r.home ? `Зал: ${r.gymName}` : fresh ? `Зал: ${r.gymName}. Новых тренажёров: ${fresh} — вес подбери сам` : `Зал: ${r.gymName} ✓`);
      } else {
        await api.setCurrentGym(clientId, gymId);
      }
      await qc.invalidateQueries({ queryKey: key });
      onClose();
    } catch (e) {
      toast(errorText(e, 'Не удалось сменить зал'));
    }
  }

  async function add() {
    const name = await prompt({ title: 'Новый зал', message: 'Как назвать? Например: «Зал у работы», «Отель».', placeholder: 'Название зала', confirmLabel: 'Добавить', maxLength: 40 });
    if (!name?.trim()) return;
    try {
      const st = await api.addGym(clientId, name.trim());
      put(st);
      const created = st.gyms.find((g) => g.current);
      if (created) await choose(created.id);
    } catch (e) {
      toast(errorText(e, 'Не удалось добавить зал'));
    }
  }

  async function rename(id: string, current: string) {
    const name = await prompt({ title: 'Название зала', defaultValue: current, confirmLabel: 'Сохранить', maxLength: 40 });
    if (!name?.trim() || name.trim() === current) return;
    try { put(await api.updateGym(clientId, id, { name: name.trim() })); } catch (e) { toast(errorText(e)); }
  }

  async function makeHome(id: string, name: string) {
    const ok = await confirm({ title: `Сделать основным «${name}»?`, message: 'Прогресс и рекорды на тренажёрах будут считаться по этому залу. Штанга и гантели — как и раньше, по всем залам.', confirmLabel: 'Сделать основным' });
    if (!ok) return;
    try { put(await api.updateGym(clientId, id, { home: true })); toast(`Основной зал — «${name}»`); } catch (e) { toast(errorText(e)); }
  }

  async function remove(id: string, name: string) {
    const ok = await confirm({ title: `Удалить «${name}»?`, message: 'Тренировки из него перейдут в основной зал.', confirmLabel: 'Удалить', danger: true });
    if (!ok) return;
    try { put(await api.deleteGym(clientId, id)); } catch (e) { toast(errorText(e)); }
  }

  return (
    <Sheet local open={open} onClose={onClose} title="Залы">
      <div style={{ fontSize: 13.5, color: 'var(--text-dim)', lineHeight: 1.45, margin: '-2px 2px 12px' }}>
        На тренажёрах и блоках в каждом зале свои веса — их статистика не смешивается. Штанга, гантели и гири — общие.
      </div>
      {gyms.length > 0 && (
        <div className="gym-list">
          {gyms.map((g) => {
            const on = g.id === selectedId;
            return (
              <div key={g.id} className={on ? 'gym-row on' : 'gym-row'}>
                <button type="button" className="gym-pick" onClick={() => void choose(g.id)} aria-pressed={on}>
                  <span className="gym-dot" aria-hidden>{on && <Icon name="check" size={14} strokeWidth={2.8} />}</span>
                  <span style={{ flex: 1, minWidth: 0 }}>
                    <b>{g.name}</b>
                    <small>{[g.home ? 'основной — по нему прогресс' : null, pluralRu(g.workouts, 'тренировка', 'тренировки', 'тренировок')].filter(Boolean).join(' · ')}</small>
                  </span>
                </button>
                <span className="gym-actions">
                  <button type="button" onClick={() => void rename(g.id, g.name)} aria-label={`Переименовать «${g.name}»`}><Icon name="edit" size={16} /></button>
                  {!g.home && <button type="button" onClick={() => void makeHome(g.id, g.name)} aria-label={`Сделать основным «${g.name}»`}><Icon name="home" size={16} /></button>}
                  {!g.home && <button type="button" onClick={() => void remove(g.id, g.name)} aria-label={`Удалить «${g.name}»`}><Icon name="trash" size={16} /></button>}
                </span>
              </div>
            );
          })}
        </div>
      )}
      <Button full variant={gyms.length ? 'surface' : 'volt'} onClick={() => void add()} style={{ marginTop: 12 }}>
        <Icon name="plus" size={16} />
        {gyms.length ? 'Ещё зал' : 'Я в другом зале'}
      </Button>
      {!gyms.length && (
        <div style={{ fontSize: 12.5, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.4, textAlign: 'center' }}>
          Прежние тренировки станут «Основным залом», а эта и следующие — в новом.
        </div>
      )}
    </Sheet>
  );
}
