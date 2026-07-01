import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useOverlay } from '../../store/ui.js';
import { useApp } from '../../store/app.js';
import { api } from '../../api/index.js';
import type { Exercise } from '@fit/shared';
import { gifUrl } from '../../lib/media.js';
import { Sheet, Card, Button, Pill } from '../../components/ui.js';

/** A6 — Техника. Эталонный GIF + история клиента по упражнению. */
export function TechniqueSheet() {
  const { ctx, close } = useOverlay();
  const toast = useApp((s) => s.toast);
  const exercise = (ctx.exercise ?? null) as Exercise | null;
  const clientId = typeof ctx.clientId === 'string' ? ctx.clientId : null;
  const [imgFailed, setImgFailed] = useState(false);

  const { data: history } = useQuery({
    queryKey: ['exHistory', exercise?.id, clientId],
    queryFn: () => api.getExerciseHistory(exercise!.id, clientId!),
    enabled: exercise != null && clientId != null,
  });

  if (!exercise) {
    return (
      <Sheet open onClose={close} title="Техника">
        <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Упражнение не выбрано.</div>
      </Sheet>
    );
  }

  const url = gifUrl(exercise.mediaId);
  const showGif = url != null && !imgFailed;

  return (
    <Sheet open onClose={close} title={`▶ ${exercise.nameRu}`}>
      {/* media */}
      {showGif ? (
        <img
          src={url}
          alt={exercise.nameRu}
          onError={() => setImgFailed(true)}
          style={{
            width: '100%',
            borderRadius: 16,
            border: '1px solid var(--line)',
            background: 'var(--surface-2)',
            display: 'block',
            objectFit: 'cover',
            maxHeight: 280,
          }}
        />
      ) : (
        <Card style={{ textAlign: 'center', padding: 24 }}>
          <div style={{ fontSize: 36, opacity: 0.5 }}>🎬</div>
          <div style={{ fontWeight: 700, fontSize: 14, marginTop: 8 }}>Эталон не привязан</div>
          <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 4, marginBottom: 14 }}>
            Добавьте видео идеальной техники из Telegram.
          </div>
          <Button full onClick={() => toast('Откройте Telegram, чтобы привязать видео')}>
            Привязать видео из Telegram
          </Button>
        </Card>
      )}

      <Button
        variant="surface"
        full
        onClick={() => toast('Открываю Telegram-канал…')}
        style={{ marginTop: 10 }}
      >
        Открыть в Telegram-канале ↗
      </Button>

      {/* client history */}
      {clientId && (
        <>
          <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text-dim)', textTransform: 'uppercase', letterSpacing: 0.5, margin: '18px 2px 8px' }}>
            История клиента
          </div>
          {history == null ? (
            <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Загрузка…</div>
          ) : history.lastPerformances.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--text-mute)' }}>Пока нет записей по этому упражнению.</div>
          ) : (
            <Card>
              <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', marginBottom: 10 }}>
                <span style={{ fontSize: 12, color: 'var(--text-mute)' }}>Лучший подход (e1RM)</span>
                <span className="mono display" style={{ fontSize: 22, fontWeight: 800, color: 'var(--volt)' }}>
                  {history.bestE1rm != null ? `${history.bestE1rm} кг` : '—'}
                </span>
              </div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {history.lastPerformances.map((p, i) => (
                  <div
                    key={`${p.date}_${i}`}
                    style={{
                      display: 'flex',
                      alignItems: 'center',
                      gap: 8,
                      padding: '8px 10px',
                      borderRadius: 10,
                      background: 'var(--surface-2)',
                      border: '1px solid var(--line)',
                    }}
                  >
                    <span style={{ fontSize: 11, color: 'var(--text-mute)', minWidth: 78 }}>{p.date}</span>
                    <span className="mono" style={{ flex: 1, fontWeight: 700, fontSize: 14 }}>
                      {p.weight} × {p.reps}
                    </span>
                    <Pill bg="var(--surface)" color="var(--text-dim)">e1RM {p.e1rm}</Pill>
                  </div>
                ))}
              </div>
            </Card>
          )}
        </>
      )}
    </Sheet>
  );
}
