import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import type { BodyMeasurement } from '@fit/shared';
import { photoUrl } from '../../lib/media.js';
import { errorText } from '../../lib/errors.js';
import { renderProgressCard } from '../../lib/progressCard.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { shareToTelegram } from '../../platform/telegram.js';
import { useBotUsername } from '../../components/BotMoveCard.js';
import { Panel, Card, Button, Pill } from '../../components/ui.js';
import { Icon, ACHIEVEMENT_ICON } from '../../components/Icon.js';
import { APP_NAME } from '@fit/shared';

/**
 * Отчёт о прогрессе: карточка на экране и она же картинкой в Telegram (канвас,
 * lib/progressCard.ts). Тренер отправляет её клиенту, клиент и тот, кто
 * занимается сам, — себе в чат с ботом.
 */
export function ProgressReportPanel() {
  // «поделиться» ведёт к боту приложения — при переезде к новому адресу
  const bot = useBotUsername();
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const toast = useApp((s) => s.toast);
  // клиент и «сам себе» смотрят на свой прогресс: пишем им на «ты» и шлём картинку себе
  const forClient = useApp((s) => s.viewRole === 'client');
  const coachName = useApp((s) => s.session?.user.displayName ?? null);
  const [sending, setSending] = useState(false);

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

  const empty = wDelta == null && circ.length === 0 && !beforePhoto && records.length === 0;

  /** Та же карточка картинкой: тренер — клиенту, клиент — себе в Telegram. */
  async function sendImage() {
    if (!client) return;
    setSending(true);
    try {
      const blob = await renderProgressCard({
        name: client.fullName,
        subtitle: [client.primaryGoal, periodLabel].filter(Boolean).join(' · ') || null,
        weight: wDelta != null && firstW != null && lastW != null
          ? { from: firstW, to: lastW, delta: wDelta }
          : lastW != null ? { current: lastW } : null,
        circumferences: circ,
        photos: beforePhoto ? { before: photoUrl(beforePhoto.fileId), after: afterPhoto ? photoUrl(afterPhoto.fileId) : null } : null,
        records: records.map((r) => ({ label: r.label, value: r.value })),
        achievements: unlocked.length,
      });
      if (forClient) {
        await api.shareReportCard(blob, `Мой прогресс · ${APP_NAME}`);
        toast('Картинка отправлена тебе в Telegram ✓');
      } else {
        const period = periodLabel ? ` · ${periodLabel}` : '';
        await api.sendProgressCard(clientId, blob, `📊 Твой прогресс${period}${coachName ? ` — от тренера ${coachName}` : ''}`);
        toast('Отчёт отправлен клиенту в Telegram ✓');
      }
    } catch (e) {
      toast(forClient && e instanceof Error && e.message === 'NO_TELEGRAM'
        ? 'Войди через Telegram, чтобы получить картинку'
        : errorText(e, 'Не удалось отправить картинку'));
    } finally {
      setSending(false);
    }
  }

  function share() {
    const parts = [`📊 Прогресс — ${client?.fullName ?? 'клиент'}`];
    if (wDelta != null) parts.push(`Вес: ${firstW} → ${lastW} кг (${signed(wDelta)} кг)`);
    for (const c of circ) parts.push(`${c.label}: ${signed(c.delta)} см`);
    if (records.length) parts.push(`Рекорды: ${records.map((r) => `${r.label} ${r.value}`).join(', ')}`);
    parts.push(`— веду в ${APP_NAME}`);
    shareToTelegram(`https://t.me/${bot}`, parts.join('\n'));
  }

  return (
    <Panel open onClose={close} title="Отчёт о прогрессе" subtitle={forClient ? 'твоя карточка прогресса' : 'карточка для клиента'}>
      {/* ── карточка отчёта: на экране для просмотра, в Telegram уходит её канвас-копия ── */}
      <Card style={{ padding: 16, background: 'var(--surface)', border: '1px solid var(--line)' }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 12 }}>
          <div>
            <div className="display" style={{ fontSize: 18, fontWeight: 800 }}>{client?.fullName ?? '—'}</div>
            <div style={{ fontSize: 11, color: 'var(--text-mute)' }}>
              {client?.primaryGoal ?? 'Прогресс'}{periodLabel ? ` · ${periodLabel}` : ''}
            </div>
          </div>
          <span className="display" style={{ background: 'var(--volt)', color: 'var(--volt-ink)', fontWeight: 800, fontSize: 11, padding: '4px 8px', borderRadius: 7 }}>
            {APP_NAME}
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

        {empty && (
          <div style={{ fontSize: 13, color: 'var(--text-mute)', lineHeight: 1.5 }}>
            {forClient
              ? 'Пока мало данных для отчёта. Добавь замеры, фото прогресса и проведи пару тренировок — карточка соберётся сама.'
              : 'Пока мало данных для отчёта. Добавьте замеры, фото-прогресс и проведите пару тренировок — карточка соберётся сама.'}
          </div>
        )}
      </Card>

      {/* Картинка вместо «сделайте скриншот»: рисуется сама и уходит в Telegram от бота */}
      <Button full style={{ marginTop: 12 }} disabled={sending || empty || !client} onClick={() => void sendImage()}>
        <Icon name="send" size={16} />
        {sending ? 'Отправляю…' : forClient ? 'Отправить себе в Telegram' : 'Отправить клиенту'}
      </Button>
      {/* текстовая сводка — чтобы переслать в любой чат (друзьям, в группу зала) */}
      <Button full variant="surface" style={{ marginTop: 8 }} disabled={empty} onClick={share}>
        <Icon name="link" size={16} />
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
