import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { api } from '../../api/index.js';
import { PROGRAM_TEMPLATES } from '@fit/shared/data';
import type { ClientProgram, ProgramDay } from '@fit/shared';
import { errorText } from '../../lib/errors.js';
import { useApp } from '../../store/app.js';
import { useOverlay } from '../../store/ui.js';
import { Panel, Card, Button, Pill, SectionTitle } from '../../components/ui.js';
import { TechniqueThumb } from '../../components/TechniqueThumb.js';

/**
 * Месячная программа: тренер выбирает шаблон → движок подстраивает под клиента
 * (уровень/пол/веса) → план на 4 недели с прогрессией. Любой день запускается
 * как тренировка (там тренер свободно правит).
 */
export function ProgramPanel() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const nav = useNavigate();
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const qc = useQueryClient();
  const [generating, setGenerating] = useState<string | null>(null);
  const [openWeek, setOpenWeek] = useState(1);
  const [sending, setSending] = useState(false);
  const [picking, setPicking] = useState(false); // принудительно показать выбор шаблона

  async function sendToClient() {
    setSending(true);
    try {
      const r = await api.sendProgram(clientId);
      toast(r.sent ? 'Программа отправлена клиенту ✓' : 'Клиент не подключил Telegram');
    } catch (e) {
      toast(e instanceof Error && e.message === 'NO_TELEGRAM' ? 'Клиент не подключил Telegram' : 'Не удалось отправить');
    } finally {
      setSending(false);
    }
  }

  const { data: client } = useQuery({ queryKey: ['client', clientId], queryFn: () => api.getClient(clientId) });
  const { data: program, isLoading, isError } = useQuery({
    queryKey: ['program', clientId],
    queryFn: () => api.getProgram(clientId),
  });

  async function generate(templateKey: string) {
    setGenerating(templateKey);
    try {
      await api.createProgram(clientId, templateKey);
      await qc.invalidateQueries({ queryKey: ['program', clientId] });
      setOpenWeek(1);
      setPicking(false);
      toast('Программа на месяц готова ✓');
    } catch {
      toast('Не удалось создать программу');
    } finally {
      setGenerating(null);
    }
  }

  async function remove() {
    const ok = await confirm({ title: 'Удалить текущую программу?', message: 'Прогресс по дням программы не сохранится.' });
    if (!ok) return;
    try {
      await api.deleteProgram(clientId);
      await qc.invalidateQueries({ queryKey: ['program', clientId] });
    } catch (e) {
      toast(errorText(e, 'Не удалось удалить программу'));
    }
  }

  function startDay(week: number, day: number) {
    close();
    nav(`/clients/${clientId}/workout?pw=${week}&pd=${day}`);
  }

  /* ---------- ошибка загрузки: не путаем с «программы ещё нет» ---------- */
  if (isError && !picking) {
    return (
      <Panel open onClose={close} title="Программа" subtitle="4 недели · прогрессия по неделям">
        <Card style={{ textAlign: 'center', padding: 24, color: 'var(--text-mute)' }}>
          <div style={{ fontSize: 30, marginBottom: 8 }}>⚠️</div>
          <div style={{ fontSize: 13, lineHeight: 1.5 }}>Не удалось загрузить программу. Проверьте соединение и откройте панель ещё раз.</div>
        </Card>
      </Panel>
    );
  }

  /* ---------- выбор шаблона ---------- */
  if (picking || (!isLoading && !isError && !program)) {
    const env = client?.environment ?? 'gym';
    const fits = (t: (typeof PROGRAM_TEMPLATES)[number]) => t.environment === 'any' || t.environment === env;
    const sorted = [...PROGRAM_TEMPLATES].sort((a, b) => Number(fits(b)) - Number(fits(a)));
    return (
      <Panel open onClose={close} title="Программа на месяц" subtitle="выбери шаблон — движок подстроит под клиента">
        {program && (
          <Button variant="surface" full onClick={() => setPicking(false)} style={{ marginBottom: 12 }}>
            ← Вернуться к текущей программе
          </Button>
        )}
        <Card style={{ background: 'var(--volt-soft)', border: '1px solid var(--volt)', padding: 12, marginBottom: 12 }}>
          <div style={{ fontSize: 12, lineHeight: 1.5 }}>
            Подстройка из карточки клиента: <b>{levelRu(client?.experienceLevel ?? null)}</b>
            {client?.sex ? ` · ${client.sex === 'female' ? 'жен' : 'муж'}` : ''} · {envRu(env)}.
            Веса и повторы растут 3 недели, 4-я — разгрузка. Всё можно править.
          </div>
        </Card>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {sorted.map((t) => (
            <Card key={t.key} style={{ padding: 14, opacity: fits(t) ? 1 : 0.55 }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 10 }}>
                <span style={{ fontSize: 26 }}>{t.emoji}</span>
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 800, fontSize: 15 }}>{t.title}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-dim)', marginTop: 3, lineHeight: 1.45 }}>{t.description}</div>
                  <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                    <Pill bg="var(--surface-2)">{t.daysPerWeek}×/нед</Pill>
                    <Pill bg="var(--surface-2)">{t.goal}</Pill>
                    <Pill bg="var(--surface-2)">{envRu(t.environment)}</Pill>
                  </div>
                </div>
              </div>
              <Button
                full
                variant={fits(t) ? undefined : 'surface'}
                disabled={generating != null}
                onClick={() => generate(t.key)}
                style={{ marginTop: 12, minHeight: 42 }}
              >
                {generating === t.key ? 'Генерирую…' : 'Выбрать'}
              </Button>
            </Card>
          ))}
        </div>
      </Panel>
    );
  }

  /* ---------- просмотр плана ---------- */
  return (
    <Panel open onClose={close} title={program ? `📅 ${program.title}` : 'Программа'} subtitle="4 недели · прогрессия по неделям">
      {isLoading && <div style={{ fontSize: 13, color: 'var(--text-mute)', padding: 8 }}>Загрузка…</div>}
      {program && (
        <>
          {/* недели */}
          <div style={{ display: 'flex', gap: 6, marginBottom: 12 }}>
            {program.weeks.map((w) => (
              <button
                key={w.week}
                onClick={() => setOpenWeek(w.week)}
                style={{
                  flex: 1, minHeight: 40, borderRadius: 11, fontWeight: 800, fontSize: 14,
                  border: openWeek === w.week ? '1.5px solid var(--volt)' : '1px solid var(--line)',
                  background: openWeek === w.week ? 'var(--volt-soft)' : 'var(--surface)',
                  color: 'var(--text)',
                }}
              >
                {w.week}
              </button>
            ))}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-mute)', margin: '0 2px 10px' }}>
            {program.weeks.find((w) => w.week === openWeek)?.label}
          </div>

          {/* дни выбранной недели */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            {program.weeks.find((w) => w.week === openWeek)?.days.map((d, di) => (
              <DayCard key={di} day={d} onStart={() => startDay(openWeek, di + 1)} />
            ))}
          </div>

          <SectionTitle>Управление</SectionTitle>
          <Button full onClick={sendToClient} disabled={sending} style={{ marginBottom: 8 }}>
            {sending ? '…' : '✈ Отправить клиенту в Telegram'}
          </Button>
          <Button variant="surface" full onClick={() => setPicking(true)} style={{ marginBottom: 8 }}>
            🔄 Выбрать другую программу
          </Button>
          <Button variant="surface" full onClick={remove} style={{ color: 'var(--fatigued)' }}>
            🗑 Удалить программу
          </Button>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8, lineHeight: 1.5 }}>
            Чтобы поменять упражнения конкретного дня — запусти его и отредактируй в тренировке:
            добавь из базы (1300+ упражнений), убери лишнее, поменяй веса. Или удали программу и выбери другой шаблон.
          </div>
        </>
      )}
    </Panel>
  );
}

function DayCard({ day, onStart }: { day: ProgramDay; onStart: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <Card style={{ padding: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 10 }} onClick={() => setOpen(!open)}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontWeight: 700, fontSize: 14 }}>{day.title}</div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 2 }}>
            {day.focus.join(' · ')} · {day.exercises.length} упражнений
          </div>
        </div>
        <span style={{ color: 'var(--text-mute)', fontSize: 12 }}>{open ? '▲' : '▼'}</span>
        <Button onClick={(e?: unknown) => { (e as React.MouseEvent)?.stopPropagation?.(); onStart(); }} style={{ minHeight: 36, padding: '0 14px', fontSize: 13 }}>
          ▶
        </Button>
      </div>
      {open && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 10 }}>
          {day.exercises.map((ex, i) => (
            <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '6px 8px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--line)' }}>
              <TechniqueThumb mediaId={ex.mediaId} size={36} radius={9} animate={false} />
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ex.name}</div>
              </div>
              <span className="mono" style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-dim)' }}>
                {ex.sets}×{ex.reps}{ex.weightKg ? ` · ${ex.weightKg} кг` : ''}
              </span>
            </div>
          ))}
        </div>
      )}
    </Card>
  );
}

function levelRu(l: string | null): string {
  return l === 'beginner' ? 'новичок' : l === 'advanced' ? 'продвинутый' : l === 'intermediate' ? 'средний уровень' : 'уровень не задан';
}
function envRu(e: string): string {
  return e === 'home' ? 'дом' : e === 'studio' ? 'студия' : e === 'any' ? 'зал/дом' : 'зал';
}
