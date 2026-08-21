import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import type { Client } from '@fit/shared';
import { useApp } from '../store/app.js';
import { errorText } from '../lib/errors.js';
import { Button, Segmented, Stepper } from '../components/ui.js';

/**
 * Опеннинг клиента: короткий опросник при первом входе. Ответы пишутся в карточку
 * клиента (её потом можно отредактировать — у тренера или сам клиент). Пока не
 * заполнено ключевое (цель/уровень/место) — показываем это вместо домашнего экрана.
 */
export function ClientOnboardingScreen({ client, onDone }: { client: Client; onDone: () => void }) {
  const toast = useApp((s) => s.toast);
  const qc = useQueryClient();
  const firstName = client.fullName.split(' ')[0] ?? client.fullName;

  const [step, setStep] = useState(0);
  const [sex, setSex] = useState<'male' | 'female'>(client.sex ?? 'male');
  const [goal, setGoal] = useState<string>(client.primaryGoal ?? 'Форма и тонус');
  const [level, setLevel] = useState<'beginner' | 'intermediate' | 'advanced'>(client.experienceLevel ?? 'beginner');
  const [environment, setEnvironment] = useState<'home' | 'studio' | 'gym'>(client.environment ?? 'gym');
  const [weight, setWeight] = useState<number>(client.currentWeightKg ?? 70);
  const [saving, setSaving] = useState(false);

  const GOALS = ['Похудение', 'Набор массы', 'Форма и тонус', 'Сила', 'Здоровье'];

  async function finish() {
    setSaving(true);
    try {
      await api.updateMyClient({
        sex, primaryGoal: goal, experienceLevel: level, environment, currentWeightKg: weight,
      });
      await qc.invalidateQueries({ queryKey: ['me-client'] });
      toast('Спасибо! Профиль заполнен ✓');
      onDone();
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить — попробуйте ещё раз'));
    } finally {
      setSaving(false);
    }
  }

  const steps = [
    {
      title: 'Какая у тебя цель?',
      body: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
          {GOALS.map((g) => (
            <button
              key={g}
              onClick={() => setGoal(g)}
              style={{
                padding: '14px 16px', borderRadius: 14, fontSize: 15, fontWeight: 700, textAlign: 'left',
                border: goal === g ? '1.5px solid var(--volt)' : '1px solid var(--line)',
                background: goal === g ? 'var(--volt-soft)' : 'var(--surface)',
                color: goal === g ? 'var(--volt-text)' : 'var(--text)',
              }}
            >
              {g}
            </button>
          ))}
        </div>
      ),
    },
    {
      title: 'Какой у тебя опыт тренировок?',
      body: (
        <Segmented<'beginner' | 'intermediate' | 'advanced'>
          value={level}
          onChange={setLevel}
          options={[
            { value: 'beginner', label: 'Новичок' },
            { value: 'intermediate', label: 'Средний' },
            { value: 'advanced', label: 'Опытный' },
          ]}
        />
      ),
    },
    {
      title: 'Где ты тренируешься?',
      body: (
        <Segmented<'home' | 'studio' | 'gym'>
          value={environment}
          onChange={setEnvironment}
          options={[
            { value: 'gym', label: 'Зал' },
            { value: 'studio', label: 'Студия' },
            { value: 'home', label: 'Дом' },
          ]}
        />
      ),
    },
    {
      title: 'Пол и вес — для точных расчётов',
      body: (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <Segmented<'male' | 'female'>
            value={sex}
            onChange={setSex}
            options={[
              { value: 'male', label: 'Мужчина' },
              { value: 'female', label: 'Женщина' },
            ]}
          />
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 2px' }}>
            <span style={{ fontSize: 14, color: 'var(--text-dim)' }}>Вес тела</span>
            <Stepper value={weight} onStep={(d) => setWeight((w) => Math.max(30, w + d))} format={(v) => `${v} кг`} width={70} />
          </div>
        </div>
      ),
    },
  ];

  const cur = steps[step]!;
  const isLast = step === steps.length - 1;

  return (
    <div className="app-frame" style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', padding: 24 }}>
      {/* прогресс */}
      <div style={{ display: 'flex', gap: 6, marginBottom: 24 }}>
        {steps.map((_, i) => (
          <div key={i} style={{ flex: 1, height: 4, borderRadius: 2, background: i <= step ? 'var(--volt)' : 'var(--line)', transition: 'background .2s' }} />
        ))}
      </div>

      {step === 0 && (
        <div style={{ marginBottom: 18 }}>
          <div className="display" style={{ fontSize: 24, fontWeight: 800 }}>Привет, {firstName}! 👋</div>
          <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.5 }}>
            Пара вопросов — и тренер подберёт всё точнее под тебя.
          </div>
        </div>
      )}

      <div className="stagger-in" style={{ flex: 1 }}>
        <div className="display" style={{ fontSize: 19, fontWeight: 800, marginBottom: 16 }}>{cur.title}</div>
        {cur.body}
      </div>

      <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
        {step > 0 && (
          <Button variant="surface" disabled={saving} onClick={() => setStep((s) => s - 1)} style={{ minWidth: 100 }}>← Назад</Button>
        )}
        <Button full disabled={saving} onClick={() => (isLast ? finish() : setStep((s) => s + 1))}>
          {saving ? 'Сохраняю…' : isLast ? 'Готово' : 'Дальше'}
        </Button>
      </div>
    </div>
  );
}
