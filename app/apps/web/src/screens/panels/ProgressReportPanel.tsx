import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import type { BodyMeasurement } from '@fit/shared';
import { photoUrl } from '../../lib/media.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { shareToTelegram } from '../../platform/telegram.js';
import { Panel, Card, Button, Pill } from '../../components/ui.js';
import { Icon, ACHIEVEMENT_ICON } from '../../components/Icon.js';

/** Отчёт-картинка о прогрессе клиента: сводка для отправки/скриншота. */
export function ProgressReportPanel() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const toast = useApp((s) => s.toast);

  const { data: client } = useQuery({ queryKey: ['client', clientId], queryFn: () => api.getClient(clientId) });
  const { data: measurements = [] } = useQuery({ queryKey: ['measure', clientId], queryFn: () => api.getMeasurements(clientId) });
  const { data: photos = [] } = useQuery({ queryKey: ['photos', clientId], queryFn: () => api.getProgressPhotos(clientId) });
  const { data: progress = [] } = useQuery({ queryKey: ['progress', clientId], queryFn: () => api.getProgress(clientId) });
  const { data: achievements = [] } = useQuery({ queryKey: ['achievements', clientId], queryFn: () => api.getAchievements(clientId) });

  const sorted = [...measurements].sort((a, b) => a.measuredAt.localeCompare(b.measuredAt));
  const firstW = sorted.find((m) => m.weightKg != null)?.weightKg ?? null;
  const lastW = [...sorted].reverse().find((m) => m.weightKg != null)?.weightKg ?? client?.currentWeightKg ?? null;
  const wDelta = firstW != null && lastW != null ? Math.round((lastW - firstW) * 10) / 10 : null;

  const circ = circumferenceDeltas(sorted);
  const beforePhoto = photos[0] ?? null;
  const afterPhoto = photos.length > 1 ? photos[photos.length - 1] : null;
  const records = progress.flatMap((s) => s.records).slice(0, 5);
  const unlocked = achievements.filter((a) => a.unlocked);
  const periodLabel = sorted.length >= 2 ? periodBetween(sorted[0]!.measuredAt, sorted[sorted.length - 1]!.measuredAt) : null;

  function share() {
    const parts = [`📊 Прогресс — ${client?.fullName ?? 'клиент'}`];
    if (wDelta != null) parts.push(`Вес: ${firstW} → ${lastW} кг (${signed(wDelta)} кг)`);
    for (const c of circ) parts.push(`${c.label}: ${signed(c.delta)} см`);
    if (records.length) parts.push(`Рекорды: ${records.map((r) => `${r.label} ${r.value}`).join(', ')}`);
    parts.push('— веду в FitTrenerAI');
    shareToTelegram('https://t.me/FitTrenerAI_Bot', parts.join('\n'));
  }

  return (
    <Panel open onClose={close} title="Отчёт о прогрессе" subtitle="карточка для клиента">
      {/* ── карточка отчёта (её и скриншотят) ── */}
      <Card style={{ padding: 16, background: 'var(--surface)', border: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <div>
            <div className="display" style={{ fontSize: 18, fontWeight: 800 }}>{client?.fullName ?? '—'}</div>
            <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>
              {client?.primaryGoal ?? 'Прогресс'}{periodLabel ? ` · ${periodLabel}` : ''}
            </div>
          </div>
          <span className="display" style={{ background: 'var(--volt)', color: 'var(--volt-ink)', fontWeight: 800, fontSize: 11, padding: '4px 8px', borderRadius: 7 }}>
            FitTrenerAI
          </span>
        </div>

        {/* вес */}
        {wDelta != null ? (
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 10, marginBottom: 12 }}>
            <span style={{ fontSize: 13, color: 'var(--text-mute)' }}>Вес</span>
            <span className="mono" style={{ fontSize: 15 }}>{firstW} → {lastW} кг</span>
            <span className="display" style={{ fontSize: 18, fontWeight: 800, color: wDelta <= 0 ? 'var(--ready)' : 'var(--fatigued)' }}>
              {signed(wDelta)} кг
            </span>
          </div>
        ) : lastW != null ? (
          <div style={{ fontSize: 13, marginBottom: 12 }}>Текущий вес: <b>{lastW} кг</b></div>
        ) : null}

        {/* обхваты */}
        {circ.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 12 }}>
            {circ.map((c) => (
              <Pill key={c.label} bg="var(--surface-2)" color={c.delta <= 0 ? 'var(--ready)' : 'var(--text-dim)'}>
                {c.label} {signed(c.delta)} см
              </Pill>
            ))}
          </div>
        )}

        {/* фото до/после */}
        {beforePhoto && (
          <div style={{ display: 'grid', gridTemplateColumns: afterPhoto ? '1fr 1fr' : '1fr', gap: 8, marginBottom: 12 }}>
            <PhotoTile fileId={beforePhoto.fileId} label="До" />
            {afterPhoto && <PhotoTile fileId={afterPhoto.fileId} label="После" />}
          </div>
        )}

        {/* рекорды */}
        {records.length > 0 && (
          <div style={{ marginBottom: unlocked.length ? 12 : 0 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12, fontWeight: 700, color: 'var(--text-dim)', marginBottom: 6 }}>
                <Icon name="trophy" size={14} strokeWidth={2} />
                Личные рекорды
              </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {records.map((r, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', fontSize: 13 }}>
                  <span style={{ color: 'var(--text-dim)' }}>{r.label}</span>
                  <span className="mono" style={{ fontWeight: 700 }}>{r.value}</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Достижения. Были эмодзи-бейджи: на карточке, которую тренер отправляет
            клиенту, они выглядели заглушками и рисовались по-разному на разных
            телефонах. Тот же набор иконок, что и на домашнем экране клиента. */}
        {unlocked.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {unlocked.slice(0, 6).map((a) => (
              <span
                key={a.key}
                title={a.title}
                style={{
                  width: 30, height: 30, borderRadius: 9, display: 'grid', placeItems: 'center',
                  background: 'var(--surface-2)', border: '1px solid var(--line)', color: 'var(--text-dim)',
                }}
              >
                <Icon name={ACHIEVEMENT_ICON[a.key] ?? 'trophy'} size={16} />
              </span>
            ))}
          </div>
        )}

        {wDelta == null && circ.length === 0 && !beforePhoto && records.length === 0 && (
          <div style={{ fontSize: 13, color: 'var(--text-mute)', lineHeight: 1.5 }}>
            Пока мало данных для отчёта. Добавьте замеры, фото-прогресс и проведите пару тренировок — карточка соберётся сама.
          </div>
        )}
      </Card>

      <div style={{ fontSize: 11, color: 'var(--text-mute)', textAlign: 'center', margin: '10px 0' }}>
        Сделайте скриншот карточки, чтобы отправить как изображение
      </div>
      <Button full onClick={share}>
        <Icon name="send" size={16} />
        Поделиться сводкой
      </Button>
    </Panel>
  );
}

function PhotoTile({ fileId, label }: { fileId: string; label: string }) {
  return (
    <div style={{ position: 'relative', borderRadius: 10, overflow: 'hidden', aspectRatio: '3/4' }}>
      <img src={photoUrl(fileId)} alt={label} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
      <span style={{ position: 'absolute', top: 6, left: 6, padding: '2px 8px', borderRadius: 6, background: 'rgba(0,0,0,.6)', color: '#fff', fontSize: 11, fontWeight: 700 }}>{label}</span>
    </div>
  );
}

function circumferenceDeltas(sorted: BodyMeasurement[]): { label: string; delta: number }[] {
  const fields: { key: keyof BodyMeasurement; label: string }[] = [
    { key: 'waistCm', label: 'Талия' },
    { key: 'chestCm', label: 'Грудь' },
    { key: 'armCm', label: 'Рука' },
    { key: 'thighCm', label: 'Бедро' },
  ];
  const out: { label: string; delta: number }[] = [];
  for (const f of fields) {
    const first = sorted.find((m) => m[f.key] != null)?.[f.key] as number | null | undefined;
    const last = [...sorted].reverse().find((m) => m[f.key] != null)?.[f.key] as number | null | undefined;
    if (first != null && last != null && first !== last) out.push({ label: f.label, delta: Math.round((last - first) * 10) / 10 });
  }
  return out;
}
function signed(n: number): string {
  return n > 0 ? `+${n}` : `${n}`;
}
function periodBetween(a: string, b: string): string {
  const weeks = Math.max(1, Math.round((new Date(b).getTime() - new Date(a).getTime()) / (7 * 86400000)));
  const mod10 = weeks % 10, mod100 = weeks % 100;
  const w = (mod10 === 1 && mod100 !== 11) ? 'неделя' : (mod10 >= 2 && mod10 <= 4 && (mod100 < 10 || mod100 >= 20)) ? 'недели' : 'недель';
  return `${weeks} ${w}`;
}
