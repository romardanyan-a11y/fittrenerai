import { useEffect, useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../api/index.js';
import type { Exercise, ProgramQuestionnaire } from '@fit/shared';
import { useOverlay } from '../../store/ui.js';
import { useApp } from '../../store/app.js';
import { errorText } from '../../lib/errors.js';
import { Sheet, Button, Stepper } from '../../components/ui.js';
import { Icon } from '../../components/Icon.js';

const EQUIPMENT_OPTIONS = ['Штанга', 'Гантели', 'Тренажёры', 'Турник', 'Эспандер', 'Гиря', 'Своё тело'];

/** Кнопка-чип в стиле ClientOnboardingScreen — тот же визуальный язык выбора. */
function Chip({ label, selected, onClick }: { label: string; selected: boolean; onClick: () => void }) {
  return (
    <button
      onClick={onClick}
      style={{
        padding: '10px 14px', borderRadius: 12, fontSize: 13, fontWeight: 700,
        border: selected ? '1.5px solid var(--volt)' : '1px solid var(--line)',
        background: selected ? 'var(--volt-soft)' : 'var(--surface)',
        color: selected ? 'var(--volt-text)' : 'var(--text)',
      }}
    >
      {label}
    </button>
  );
}

/** Поиск + выбор до 5 упражнений — для «любимых» и «не хочу делать» шагов. */
function ExercisePicker({ selected, onToggle, max = 5 }: { selected: string[]; onToggle: (id: string) => void; max?: number }) {
  const [q, setQ] = useState('');
  const [debouncedQ, setDebouncedQ] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setDebouncedQ(q.trim()), 300);
    return () => clearTimeout(t);
  }, [q]);
  const { data: results = [] } = useQuery({
    queryKey: ['exercises-wizard', debouncedQ],
    queryFn: () => api.searchExercises(debouncedQ || undefined),
    enabled: debouncedQ.length > 0,
  });
  // имена для выбранных чипов переживают очистку поиска — сам results эфемерный
  const namesRef = useRef<Map<string, string>>(new Map());
  for (const ex of results) namesRef.current.set(ex.id, ex.nameRu);

  return (
    <div>
      <input
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Поиск по базе упражнений…"
        style={{
          width: '100%', padding: '11px 14px', borderRadius: 12, border: '1px solid var(--line)',
          background: 'var(--surface)', color: 'var(--text)', fontSize: 14, marginBottom: 10,
        }}
      />
      {selected.length > 0 && (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
          {selected.map((id) => (
            <span
              key={id}
              onClick={() => onToggle(id)}
              style={{
                display: 'inline-flex', alignItems: 'center', gap: 4, padding: '5px 10px', borderRadius: 8,
                fontSize: 12, fontWeight: 700, background: 'var(--volt-soft)', color: 'var(--volt-text)', cursor: 'pointer',
              }}
            >
              {namesRef.current.get(id) ?? id} <Icon name="close" size={11} />
            </span>
          ))}
        </div>
      )}
      <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 220, overflowY: 'auto' }}>
        {results.map((ex: Exercise) => {
          const isSelected = selected.includes(ex.id);
          const disabled = !isSelected && selected.length >= max;
          return (
            <button
              key={ex.id}
              disabled={disabled}
              onClick={() => onToggle(ex.id)}
              style={{
                display: 'flex', alignItems: 'center', gap: 8, padding: '10px 12px', borderRadius: 10, textAlign: 'left',
                border: isSelected ? '1.5px solid var(--volt)' : '1px solid var(--line)',
                background: isSelected ? 'var(--volt-soft)' : 'var(--surface)',
                opacity: disabled ? 0.45 : 1,
              }}
            >
              <span style={{ flex: 1, minWidth: 0, fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ex.nameRu}</span>
              {isSelected && <Icon name="check" size={15} style={{ color: 'var(--volt-text)', flexShrink: 0 }} />}
            </button>
          );
        })}
        {debouncedQ && results.length === 0 && (
          <div style={{ fontSize: 12, color: 'var(--text-mute)', padding: '4px 2px' }}>Ничего не нашлось.</div>
        )}
      </div>
      <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8 }}>Выбрано {selected.length} из {max}</div>
    </div>
  );
}

/**
 * Мастер месячной программы с ИИ (Ф2.2): анкета → POST /clients/:id/program/generate.
 * Цель/опыт/место тренировок НЕ переспрашиваются — они уже есть в карточке клиента
 * (ClientOnboardingScreen) и уходят на сервер отдельно как часть контекста генерации;
 * здесь только то, чего в карточке ещё нет.
 */
export function MonthWizardSheet() {
  const { ctx, close } = useOverlay();
  const clientId = ctx.clientId as string;
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();

  const { data: client } = useQuery({ queryKey: ['client', clientId], queryFn: () => api.getClient(clientId) });
  const { data: constraints = [] } = useQuery({ queryKey: ['constraints', clientId], queryFn: () => api.getConstraints(clientId) });

  const [step, setStep] = useState(0);
  const [daysPerWeek, setDaysPerWeek] = useState(3);
  const [minutesPerSession, setMinutesPerSession] = useState(60);
  const [equipment, setEquipment] = useState<string[]>([]);
  const [injuryText, setInjuryText] = useState('');
  const [favoriteIds, setFavoriteIds] = useState<string[]>([]);
  const [avoidIds, setAvoidIds] = useState<string[]>([]);
  const [note, setNote] = useState('');
  const [generating, setGenerating] = useState(false);

  const existingInjuries = constraints.filter((c) => c.type === 'injury');

  function toggleEquipment(v: string) {
    setEquipment((s) => (s.includes(v) ? s.filter((x) => x !== v) : [...s, v]));
  }
  function toggleFavorite(id: string) {
    setFavoriteIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length < 5 ? [...s, id] : s));
  }
  function toggleAvoid(id: string) {
    setAvoidIds((s) => (s.includes(id) ? s.filter((x) => x !== id) : s.length < 5 ? [...s, id] : s));
  }

  async function addInjury() {
    const text = injuryText.trim();
    if (!text) return;
    try {
      await api.createConstraint(clientId, { type: 'injury', description: text });
      await qc.invalidateQueries({ queryKey: ['constraints', clientId] });
      setInjuryText('');
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить'));
    }
  }

  async function generate() {
    setGenerating(true);
    try {
      // нежеланные упражнения — не только в анкете, но и строками ClientConstraint,
      // чтобы тренер тоже видел их в «Ограничения» (WORKPLAN Ф2.2 п.2)
      for (const id of avoidIds) {
        await api.createConstraint(clientId, { type: 'avoid_exercise', description: id });
      }
      const questionnaire: ProgramQuestionnaire = {
        daysPerWeek, minutesPerSession, equipment,
        favoriteExerciseIds: favoriteIds, avoidExerciseIds: avoidIds,
        note: note.trim() || undefined,
      };
      await api.generateProgram(clientId, questionnaire);
      await qc.invalidateQueries({ queryKey: ['program', clientId] });
      await qc.invalidateQueries({ queryKey: ['constraints', clientId] });
      toast('Программа на месяц готова ✓');
      close();
    } catch (e) {
      toast(errorText(e, 'Не удалось составить программу'));
    } finally {
      setGenerating(false);
    }
  }

  const steps = [
    {
      title: 'Сколько тренировок в неделю?',
      body: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20, alignItems: 'center', padding: '12px 0' }}>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
            <div style={{ fontSize: 12, color: 'var(--text-mute)', fontWeight: 700 }}>дней в неделю</div>
            <Stepper value={daysPerWeek} onStep={(d) => setDaysPerWeek((v) => Math.min(7, Math.max(1, v + d)))} width={40} />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 6 }}>
            <div style={{ fontSize: 12, color: 'var(--text-mute)', fontWeight: 700 }}>минут на тренировку</div>
            <Stepper value={minutesPerSession} onStep={(d) => setMinutesPerSession((v) => Math.min(150, Math.max(20, v + d * 10)))} width={56} />
          </div>
        </div>
      ),
    },
    {
      title: 'Какое оборудование доступно?',
      body: (
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
          {EQUIPMENT_OPTIONS.map((o) => (
            <Chip key={o} label={o} selected={equipment.includes(o)} onClick={() => toggleEquipment(o)} />
          ))}
        </div>
      ),
    },
    {
      title: 'Травмы и ограничения',
      body: (
        <div>
          {existingInjuries.length > 0 && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginBottom: 12 }}>
              {existingInjuries.map((c) => (
                <div key={c.id} style={{ padding: '8px 10px', borderRadius: 10, background: 'var(--surface-2)', border: '1px solid var(--line)', fontSize: 12.5 }}>
                  {c.description}
                </div>
              ))}
            </div>
          )}
          <div style={{ display: 'flex', gap: 8 }}>
            <input
              value={injuryText}
              onChange={(e) => setInjuryText(e.target.value)}
              placeholder="Например: травма колена — избегать приседаний"
              style={{ flex: 1, padding: '11px 14px', borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text)', fontSize: 13 }}
            />
            <Button variant="surface" onClick={addInjury} style={{ minHeight: 44, padding: '0 14px' }}>Добавить</Button>
          </div>
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 8 }}>
            Если ограничений нет — просто нажми «Дальше».
          </div>
        </div>
      ),
    },
    {
      title: 'Любимые упражнения',
      subtitle: 'до 5 — модель отдаст им приоритет',
      body: <ExercisePicker selected={favoriteIds} onToggle={toggleFavorite} />,
    },
    {
      title: 'Что делать не хочешь',
      subtitle: 'до 5 — не попадут в план',
      body: <ExercisePicker selected={avoidIds} onToggle={toggleAvoid} />,
    },
    {
      title: 'Что ещё важно?',
      body: (
        <textarea
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Свободный текст — что учесть при составлении (необязательно)"
          rows={5}
          style={{
            width: '100%', padding: '12px 14px', borderRadius: 12, border: '1px solid var(--line)',
            background: 'var(--surface)', color: 'var(--text)', fontSize: 14, fontFamily: 'inherit', resize: 'vertical',
          }}
        />
      ),
    },
    {
      title: 'Всё верно?',
      body: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8, fontSize: 13, lineHeight: 1.6 }}>
          <SummaryRow label="Цель" value={client?.primaryGoal ?? '—'} />
          <SummaryRow label="Опыт" value={levelRu(client?.experienceLevel ?? null)} />
          <SummaryRow label="Место" value={envRu(client?.environment ?? null)} />
          <SummaryRow label="Дней/минут" value={`${daysPerWeek}×/нед · ${minutesPerSession} мин`} />
          <SummaryRow label="Оборудование" value={equipment.length ? equipment.join(', ') : 'не указано'} />
          <SummaryRow label="Любимые" value={favoriteIds.length ? `${favoriteIds.length} упр.` : 'не выбраны'} />
          <SummaryRow label="Не хочу" value={avoidIds.length ? `${avoidIds.length} упр.` : 'не выбраны'} />
          <div style={{ fontSize: 11, color: 'var(--text-mute)', marginTop: 4 }}>
            Модель составит 4 недели с прогрессией и разгрузкой на последней — можно будет поправить любой день вручную.
          </div>
        </div>
      ),
    },
  ];

  const isLast = step === steps.length - 1;
  const current = steps[step]!;

  return (
    <Sheet open onClose={close} title="Программа с ИИ">
      <div style={{ display: 'flex', gap: 3, marginBottom: 16 }}>
        {steps.map((_, i) => (
          <div key={i} style={{ flex: 1, height: 3, borderRadius: 2, background: i <= step ? 'var(--volt)' : 'var(--line)' }} />
        ))}
      </div>
      <div style={{ fontWeight: 800, fontSize: 17, marginBottom: current.subtitle ? 2 : 14 }}>{current.title}</div>
      {current.subtitle && <div style={{ fontSize: 12, color: 'var(--text-mute)', marginBottom: 14 }}>{current.subtitle}</div>}
      <div className="stagger-in" key={step}>{current.body}</div>
      <div style={{ display: 'flex', gap: 8, marginTop: 18 }}>
        {step > 0 && (
          <Button variant="surface" onClick={() => setStep((s) => s - 1)} disabled={generating} style={{ flex: 1 }}>
            ← Назад
          </Button>
        )}
        <Button
          full={step === 0}
          disabled={generating}
          onClick={() => (isLast ? void generate() : setStep((s) => s + 1))}
          style={{ flex: step > 0 ? 2 : undefined }}
        >
          {generating ? 'Составляю…' : isLast ? 'Сгенерировать' : 'Дальше'}
        </Button>
      </div>
    </Sheet>
  );
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10 }}>
      <span style={{ color: 'var(--text-mute)' }}>{label}</span>
      <span style={{ fontWeight: 700, textAlign: 'right' }}>{value}</span>
    </div>
  );
}

function levelRu(l: string | null): string {
  return l === 'beginner' ? 'новичок' : l === 'advanced' ? 'продвинутый' : l === 'intermediate' ? 'средний' : '—';
}
function envRu(e: string | null): string {
  return e === 'home' ? 'дом' : e === 'studio' ? 'студия' : e === 'gym' ? 'зал' : '—';
}
