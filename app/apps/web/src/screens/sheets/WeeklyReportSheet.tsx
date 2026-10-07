import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { REPORT_SCALES, type ReportScaleKey } from '@fit/domain';
import type { WeeklyReportAnswersDto } from '@fit/shared';
import { api } from '../../api/index.js';
import { useOverlay } from '../../store/ui.js';
import { useApp } from '../../store/app.js';
import { haptics } from '../../platform/telegram.js';
import { errorText } from '../../lib/errors.js';
import { Sheet, Button, TextArea, TextField } from '../../components/ui.js';
import { fmtReportWeek } from '../../components/WeeklyReport.js';

/**
 * Отчёт за неделю — клиенту: четыре шкалы (1…5), вес и три коротких поля по желанию.
 * Повторно за ту же неделю — правка уже отправленного.
 */
const ENDS: Record<ReportScaleKey, [string, string]> = {
  energy: ['без сил', 'полно сил'],
  sleep: ['плохо', 'отлично'],
  mood: ['тяжело', 'отлично'],
  nutrition: ['мимо плана', 'по плану'],
};

export function WeeklyReportSheet() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const weekStart = ctx.weekStart as string;
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const { data: reports = [] } = useQuery({ queryKey: ['weekly-reports', clientId], queryFn: () => api.getWeeklyReports(clientId) });
  const { data: me } = useQuery({ queryKey: ['me-client'], queryFn: () => api.getMyClient() });
  const existing = reports.find((r) => r.weekStart === weekStart);
  const lastWeight = existing?.answers.weightKg ?? reports.find((r) => r.answers.weightKg != null)?.answers.weightKg ?? (me?.currentWeightKg ? Number(me.currentWeightKg) : null);

  const [scales, setScales] = useState<Partial<Record<ReportScaleKey, number>>>(() => (existing ? { ...existing.answers } : {}));
  const [weight, setWeight] = useState(() => (lastWeight != null ? String(lastWeight).replace('.', ',') : ''));
  const [wins, setWins] = useState(existing?.answers.wins ?? '');
  const [struggles, setStruggles] = useState(existing?.answers.struggles ?? '');
  const [question, setQuestion] = useState(existing?.answers.question ?? '');
  const [busy, setBusy] = useState(false);
  const missing = REPORT_SCALES.filter((s) => scales[s.key] == null).length;

  async function send() {
    if (missing || busy) return;
    const w = Number(weight.replace(',', '.'));
    const answers: WeeklyReportAnswersDto = {
      energy: scales.energy!, sleep: scales.sleep!, mood: scales.mood!, nutrition: scales.nutrition!,
      weightKg: weight.trim() && Number.isFinite(w) && w >= 25 && w <= 350 ? Math.round(w * 10) / 10 : null,
      wins: wins.trim() || null, struggles: struggles.trim() || null, question: question.trim() || null,
    };
    setBusy(true);
    try {
      await api.submitWeeklyReport(clientId, { weekStart, answers });
      await qc.invalidateQueries({ queryKey: ['weekly-reports', clientId] });
      haptics.success();
      toast(existing ? 'Отчёт обновлён ✓' : 'Отчёт отправлен — тренер ответит ✓');
      close();
    } catch (e) {
      toast(errorText(e, 'Не удалось отправить — попробуйте ещё раз'));
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet open onClose={close} title="Отчёт за неделю">
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: -8 }}>
          {fmtReportWeek(weekStart)} · тренер увидит и ответит
        </div>
        {REPORT_SCALES.map((s) => (
          <div key={s.key}>
            <div style={{ fontWeight: 800, fontSize: 'var(--t-sm)', marginBottom: 6 }}>{s.label}</div>
            <div role="radiogroup" aria-label={s.label} style={{ display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', gap: 6 }}>
              {[1, 2, 3, 4, 5].map((n) => {
                const on = scales[s.key] === n;
                return (
                  <button
                    key={n}
                    role="radio"
                    aria-checked={on}
                    aria-label={`${s.label}: ${n} из 5`}
                    onClick={() => { haptics.selection(); setScales((v) => ({ ...v, [s.key]: n })); }}
                    style={{
                      minHeight: 44, borderRadius: 999, fontWeight: 800, fontSize: 15,
                      border: `1px solid ${on ? 'var(--volt)' : 'var(--line)'}`,
                      background: on ? 'var(--volt)' : 'var(--surface-2)', color: on ? 'var(--volt-ink)' : 'var(--text)',
                    }}
                  >
                    {n}
                  </button>
                );
              })}
            </div>
            <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11, color: 'var(--text-mute)', marginTop: 4 }}>
              <span>{ENDS[s.key][0]}</span>
              <span>{ENDS[s.key][1]}</span>
            </div>
          </div>
        ))}
        <label style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <span style={{ fontWeight: 800, fontSize: 'var(--t-sm)', flex: 1 }}>Вес, кг <span style={{ fontWeight: 500, color: 'var(--text-mute)' }}>— если взвешивались</span></span>
          <TextField inputMode="decimal" value={weight} onChange={(e) => setWeight(e.target.value)} placeholder="—" aria-label="Вес, кг" style={{ width: 96, textAlign: 'center' }} />
        </label>
        <TextArea value={wins} onChange={(e) => setWins(e.target.value)} maxLength={500} rows={2} placeholder="Что получилось на этой неделе" aria-label="Что получилось" />
        <TextArea value={struggles} onChange={(e) => setStruggles(e.target.value)} maxLength={500} rows={2} placeholder="Что было трудно" aria-label="Что было трудно" />
        <TextArea value={question} onChange={(e) => setQuestion(e.target.value)} maxLength={500} rows={2} placeholder="Вопрос тренеру" aria-label="Вопрос тренеру" />
        <Button full onClick={send} disabled={busy || missing > 0}>
          {busy ? 'Отправляю…' : missing ? `Отметьте ещё ${missing === 1 ? 'одну шкалу' : `${missing} шкалы`}` : existing ? 'Обновить отчёт' : 'Отправить тренеру'}
        </Button>
      </div>
    </Sheet>
  );
}
