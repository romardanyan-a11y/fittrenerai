import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { errorText } from '../../lib/errors.js';
import { videoUrl } from '../../lib/media.js';
import { useWorkout } from '../../store/workout.js';
import { Sheet, Card, Button, Skeleton } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

/** Видео к подходу — форма/техника выполнения. Хранится в Telegram (как видео техники). */
export function AttachVideoSheet() {
  const { ctx, close } = useOverlay();
  const setId = typeof ctx.setId === 'string' ? ctx.setId : null;
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const qc = useQueryClient();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const { data: videos = [], isLoading } = useQuery({
    queryKey: ['setVideos', setId],
    queryFn: () => api.getSetVideos(setId!),
    enabled: setId != null,
  });

  async function onPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !setId) return;
    if (file.size > 20 * 1024 * 1024) { toast('Видео больше 20 МБ — снимите короче'); return; }
    setBusy(true);
    try {
      await api.uploadSetVideo(setId, file);
      await qc.invalidateQueries({ queryKey: ['setVideos', setId] });
      useWorkout.getState().attachMedia(setId);
      toast('Видео прикреплено ✓');
    } catch (err) {
      toast(errorText(err, 'Не удалось загрузить видео'));
    } finally {
      setBusy(false);
    }
  }

  async function remove(mediaId: string) {
    const ok = await confirm({ title: 'Удалить видео?', message: 'Запись будет удалена без возможности восстановить.' });
    if (!ok || !setId) return;
    setBusy(true);
    try {
      await api.deleteSetVideo(mediaId);
      await qc.invalidateQueries({ queryKey: ['setVideos', setId] });
    } catch {
      toast('Не удалось удалить');
    } finally {
      setBusy(false);
    }
  }

  if (!setId) {
    return (
      <Sheet open onClose={close} title="⏺ Видео к подходу">
        <div style={{ fontSize: 14, color: 'var(--text-mute)' }}>Подход не выбран.</div>
      </Sheet>
    );
  }

  return (
    <Sheet open onClose={close} title="⏺ Видео к подходу">
      <div style={{ fontSize: 13, color: 'var(--text-mute)', marginBottom: 12, lineHeight: 1.5 }}>
        Снимите форму выполнения (до 20 сек) — видео сохранится в карточке подхода.
      </div>

      {isLoading && (
        <div style={{ display: 'grid', gap: 8, padding: '8px 0' }} aria-busy="true"><Skeleton height={48} radius={14} /><Skeleton height={48} radius={14} /></div>
      )}

      <div style={{ display: 'flex', flexDirection: 'column', gap: 10, marginBottom: 12 }}>
        {videos.map((v) => (
          <Card key={v.id} style={{ padding: 10 }}>
            <video
              key={v.fileId}
              src={videoUrl(v.fileId)}
              controls
              playsInline
              style={{ width: '100%', borderRadius: 10, background: '#000', maxHeight: 280, display: 'block' }}
            />
            <Button
              variant="surface"
              full
              disabled={busy}
              onClick={() => remove(v.id)}
              style={{ marginTop: 8, color: 'var(--fatigued)' }}
            >
              <Icon name="trash" size={15} />
              Удалить
            </Button>
          </Card>
        ))}
      </div>

      <Button full disabled={busy} onClick={() => inputRef.current?.click()}>
        {busy ? 'Загружаю…' : (
            <>
              <Icon name="video" size={16} />
              Записать / загрузить видео
            </>
          )}
      </Button>
      <input ref={inputRef} type="file" accept="video/*" capture="environment" onChange={onPick} style={{ display: 'none' }} />
    </Sheet>
  );
}
