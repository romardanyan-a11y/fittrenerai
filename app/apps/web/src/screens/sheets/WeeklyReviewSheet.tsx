import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { REPORT_SCALES, reportChanges, pluralRu, type WeeklyReportAnswers } from '@fit/domain';
import { api } from '../../api/index.js';
import { useOverlay } from '../../store/ui.js';
import { useApp } from '../../store/app.js';
import { haptics } from '../../platform/telegram.js';
import { errorText } from '../../lib/errors.js';
import { Sheet, Button, Card, TextArea } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';
import { fmtReportWeek } from '../../components/WeeklyReport.js';

/**
 * Отчёт клиента за неделю — тренеру: шкалы с тем, что изменилось с прошлой недели,
 * вес, слова клиента, неделя в делах и ответ. «Черновик» пишет ИИ по этим данным (без
 * него — по правилам); тренер правит и отправляет — клиенту в «От тренера» и в Telegram.
 */
const kg = (n: number) => String(Math.round(n * 10) / 10).replace('.', ',');

export function WeeklyReviewSheet() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const reportId = ctx.reportId as string;
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const { data: reports = [], isLoading } = useQuery({ queryKey: ['weekly-reports', clientId], queryFn: () => api.getWeeklyReports(clientId) });
  const { data: client } = useQuery({ queryKey: ['client', clientId], queryFn: () => api.getClient(clientId) });
  const { data: stats } = useQuery({ queryKey: ['weekly-report-stats', reportId], queryFn: () => api.getWeeklyReportStats(clientId, reportId), enabled: Boolean(reportId) });
  const i = reports.findIndex((r) => r.id === reportId);
  const report = i >= 0 ? reports[i] : undefined;
  const prev = i >= 0 ? reports[i + 1] : undefined;
  const [text, setText] = useState('');
  const [via, setVia] = useState<'ai' | 'rules' | null>(null);
  const [busy, setBusy] = useState<'draft' | 'send' | null>(null);

  async function draft() {
    if (busy) return;
    setBusy('draft');
    try {
      const d = await api.draftWeeklyReply(clientId, reportId);
      setText(d.draft);
      setVia(d.via);
      haptics.success();
    } catch (e) {
      toast(errorText(e, 'Черновик не получился — напишите сами'));
    } finally {
      setBusy(null);
    }
  }

  async function send() {
    if (busy || !text.trim()) return;
    setBusy('send');
    try {
      const r = await api.replyWeeklyReport(clientId, reportId, text.trim());
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['weekly-reports', clientId] }),
        qc.invalidateQueries({ queryKey: ['coach-weekly-reports'] }),
        qc.invalidateQueries({ queryKey: ['notes', clientId] }),
      ]);
      haptics.success();
      toast(r.delivered ? 'Ответ отправлен — и в Telegram ✓' : 'Ответ сохранён — клиент увидит его в приложении ✓');
      close();
    } catch (e) {
      toast(errorText(e, 'Не удалось отправить'));
    } finally {
      setBusy(null);
    }
  }

  const name = client?.fullName ?? report?.clientName ?? 'Клиент';
  if (!report) {
    return (
      <Sheet open onClose={close} title="Отчёт за неделю">
        <div style={{ color: 'var(--text-mute)', fontSize: 'var(--t-sm)', padding: '8px 0 16px' }}>{isLoading ? 'Загружаю…' : 'Отчёт не найден'}</div>
      </Sheet>
    );
  }
  const a = report.answers as WeeklyReportAnswers;
  const changes = new Map(reportChanges(a, (prev?.answers as WeeklyReportAnswers | undefined) ?? null).map((c) => [c.key, c]));
  const weightChange = changes.get('weight');
  const words: Array<[string, string | null]> = [['Что получилось', a.wins], ['Что было трудно', a.struggles], ['Вопрос тренеру', a.question]];

  return (
    <Sheet open onClose={close} title={name}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
        <div style={{ fontSize: 'var(--t-sm)', color: 'var(--text-mute)', marginTop: -8 }}>Отчёт за неделю · {fmtReportWeek(report.weekStart)}</div>

        <Card style={{ padding: 12 }}>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, minmax(0, 1fr))', gap: 10 }}>
            {REPORT_SCALES.map((s) => {
              const v = a[s.key];
              const ch = changes.get(s.key);
              const low = v <= 2;
              return (
                <div key={s.key} style={{ minWidth: 0 }}>
                  <div style={{ fontSize: 12, color: 'var(--text-mute)' }}>{s.label}</div>
                  <div style={{ display: 'flex', alignItems: 'baseline', gap: 6, flexWrap: 'wrap' }}>
                    <span className="mono" style={{ fontSize: 20, fontWeight: 800, color: low ? 'var(--fatigued)' : 'var(--text)' }}>{v}</span>
                    <span style={{ fontSize: 12, color: 'var(--text-mute)' }}>из 5</span>
                    {ch && (
                      <span style={{ fontSize: 12, fontWeight: 700, color: ch.tone === 'up' ? 'var(--c-green)' : 'var(--fatigued)' }}>
                        {ch.tone === 'up' ? '↑' : '↓'} было {ch.from}
                      </span>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
          {a.weightKg != null && (
            <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--line)', fontSize: 'var(--t-sm)' }}>
              Вес <b className="mono">{kg(a.weightKg)} кг</b>
              {weightChange && <span style={{ color: 'var(--text-mute)' }}> · {weightChange.to < weightChange.from ? '−' : '+'}{kg(Math.abs(weightChange.to - weightChange.from))} кг за неделю</span>}
            </div>
          )}
          {stats && (
            <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--line)', fontSize: 'var(--t-sm)', color: 'var(--text-dim)' }}>
              Тренировки: <b>{stats.workoutsPlanned != null ? `${stats.workoutsDone} из ${stats.workoutsPlanned}` : stats.workoutsDone}</b>
              {stats.records > 0 && <> · {pluralRu(stats.records, 'рекорд', 'рекорда', 'рекордов')}</>}
            </div>
          )}
        </Card>

        {words.filter(([, t]) => t).map(([label, t]) => (
          <div key={label}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-mute)', marginBottom: 3 }}>{label}</div>
            <div style={{ fontSize: 'var(--t-sm)', lineHeight: 1.45, padding: '8px 10px', borderRadius: 12, background: 'var(--surface-2)', overflowWrap: 'anywhere' }}>{t}</div>
          </div>
        ))}

        {report.coachReply ? (
          <div>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-mute)', marginBottom: 3 }}>Ваш ответ</div>
            <div style={{ fontSize: 'var(--t-sm)', lineHeight: 1.45, overflowWrap: 'anywhere' }}>{report.coachReply}</div>
          </div>
        ) : (
          <>
            <TextArea
              value={text}
              onChange={(e) => setText(e.target.value)}
              rows={5}
              maxLength={2000}
              placeholder={`Ответ ${name.split(' ')[0] ?? ''} — или нажмите «Черновик»`}
              aria-label="Ответ клиенту"
              style={{ fontSize: 14, lineHeight: 1.45 }}
            />
            {via && (
              <div style={{ fontSize: 11.5, color: 'var(--text-mute)', marginTop: -6 }}>
                {via === 'ai' ? 'Черновик от ИИ по данным недели — поправьте под себя.' : 'Черновик по данным недели — допишите своими словами.'}
              </div>
            )}
            <div style={{ display: 'flex', gap: 8 }}>
              <Button variant="surface" onClick={draft} disabled={busy != null} style={{ flexShrink: 0 }}>
                <Icon name="sparkles" size={15} />
                {busy === 'draft' ? 'Пишу…' : 'Черновик'}
              </Button>
              <Button full onClick={send} disabled={busy != null || !text.trim()}>
                {busy === 'send' ? 'Отправляю…' : 'Отправить клиенту'}
              </Button>
            </div>
          </>
        )}
      </div>
    </Sheet>
  );
}
