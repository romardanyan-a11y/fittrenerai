import { useOverlay } from '../../store/ui.js';
import { useApp } from '../../store/app.js';
import { useWorkout } from '../../store/workout.js';
import { Sheet, Button } from '../../components/ui.js';

const OPTIONS: { icon: string; label: string }[] = [
  { icon: '⏺', label: 'Записать видео' },
  { icon: '🟣', label: 'Кружок Telegram' },
  { icon: '🖼', label: 'Загрузить из галереи' },
  { icon: '🎯', label: 'Привязать эталон' },
];

/** A6 — Видео к подходу. Any choice attaches media to the set and confirms. */
export function AttachVideoSheet() {
  const { ctx, close } = useOverlay();
  const toast = useApp((s) => s.toast);
  const setId = typeof ctx.setId === 'string' ? ctx.setId : null;

  const pick = () => {
    if (setId) useWorkout.getState().attachMedia(setId);
    toast('Видео прикреплено ✓');
    close();
  };

  return (
    <Sheet open onClose={close} title="⏺ Видео к подходу">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {OPTIONS.map((o) => (
          <Button key={o.label} variant="surface" full onClick={pick} style={{ justifyContent: 'flex-start', minHeight: 52, fontSize: 15 }}>
            <span style={{ fontSize: 20, marginRight: 4 }}>{o.icon}</span>
            {o.label}
          </Button>
        ))}
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 12, textAlign: 'center' }}>
        После прикрепления упражнение помечается чипом «✓ видео».
      </div>
    </Sheet>
  );
}
