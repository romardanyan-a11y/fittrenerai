import type { WorkoutReport } from '@fit/shared';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Pill } from '../../components/ui.js';

/** Итог тренировки: что уходит клиенту в Telegram (тоннаж, PR, стрик, остаток пакета). */
export function ReportSheet() {
  const { ctx, close } = useOverlay();
  const report = ctx.report as WorkoutReport | undefined;
  if (!report) return null;

  return (
    <Panel open onClose={close} title="Тренировка завершена 💪" subtitle="отчёт клиенту">
      {/* KPI row */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
        <Kpi value={`${report.doneSets}/${report.totalSets}`} label="подходы" />
        <Kpi value={`${report.tonnageKg}`} label="кг тоннаж" />
        {report.durationMinutes != null && <Kpi value={`${report.durationMinutes}`} label="минут" />}
        {report.calories != null && <Kpi value={`~${report.calories}`} label="ккал" />}
      </div>

      {/* PRs */}
      {report.prs.length > 0 && (
        <Card style={{ border: '1px solid var(--volt)', background: 'var(--volt-soft)', marginBottom: 12 }}>
          <div style={{ fontWeight: 800, fontSize: 13, marginBottom: 8 }}>🏆 Личные рекорды</div>
          {report.prs.map((p, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
              <span style={{ flex: 1, fontSize: 13, fontWeight: 600 }}>{p.exercise}</span>
              <span className="mono" style={{ fontWeight: 800, fontSize: 14 }}>e1RM {p.e1rm} кг</span>
              {p.prevE1rm != null && (
                <Pill color="var(--ready)" bg="var(--surface-2)">+{p.e1rm - p.prevE1rm}</Pill>
              )}
            </div>
          ))}
        </Card>
      )}

      {/* streak */}
      {report.streakWeeks > 1 && (
        <Card style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12, padding: 12 }}>
          <span style={{ fontSize: 26 }}>🔥</span>
          <div>
            <div style={{ fontWeight: 800, fontSize: 15 }}>{report.streakWeeks} нед. подряд</div>
            <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>серия не прерывается — так держать</div>
          </div>
        </Card>
      )}

      {/* telegram status */}
      <Card style={{ padding: 12 }}>
        <div style={{ fontSize: 12, color: 'var(--text-dim)', whiteSpace: 'pre-line', lineHeight: 1.5 }}>{report.text}</div>
        <div style={{ marginTop: 10, fontSize: 12, fontWeight: 700, color: report.sentToTelegram ? 'var(--ready)' : 'var(--text-mute)' }}>
          {report.sentToTelegram
            ? '✓ Отчёт отправлен клиенту в Telegram'
            : 'ℹ Клиент получит отчёт, когда подключит Telegram'}
        </div>
      </Card>
    </Panel>
  );
}

function Kpi({ value, label }: { value: string; label: string }) {
  return (
    <Card style={{ flex: 1, padding: 10, textAlign: 'center' }}>
      <div className="display mono" style={{ fontSize: 18, fontWeight: 800, lineHeight: 1.1 }}>{value}</div>
      <div style={{ fontSize: 10, color: 'var(--text-mute)', marginTop: 3 }}>{label}</div>
    </Card>
  );
}
