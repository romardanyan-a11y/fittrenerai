import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import type { Client } from '@fit/shared';
import { useApp, useIsSelf } from '../store/app.js';
import { errorText } from '../lib/errors.js';
import { Button, Segmented, Stepper } from '../components/ui.js';

/**
 * Опеннинг клиента: короткий опросник при первом входе. Ответы пишутся в карточку
 * клиента (её потом можно отредактировать — у тренера или сам клиент). Пока не
 * заполнено ключевое (цель/уровень/место) — показываем это вместо домашнего экрана.
 */
/**
 * Анкета ещё не заполнена?
 *
 * Признак нужен в двух местах: экран клиента решает, показывать ли анкету, а App —
 * прятать ли вкладки. Пока условие было записано в одном месте, вкладки рисовались
 * поверх анкеты, и её можно было просто пропустить тапом по «Базе».
 */
export function needsOnboarding(client: { primaryGoal?: string | null; experienceLevel?: string | null; environment?: string | null } | null | undefined): boolean {
  return client != null && (!client.primaryGoal || !client.experienceLevel || !client.environment);
}

/** Возраст из хранимой даты рождения. null — если её ещё не заполняли. */
function ageFromBirthDate(birthDate: string | null | undefined): number | null {
  if (!birthDate) return null;
  const d = new Date(birthDate);
  if (Number.isNaN(d.getTime())) return null;
  const years = Math.floor((Date.now() - d.getTime()) / (365.25 * 86_400_000));
  return years >= 10 && years <= 100 ? years : null;
}

export function ClientOnboardingScreen({ client, onDone, editing = false }: { client: Client; onDone: () => void; editing?: boolean }) {
  const toast = useApp((s) => s.toast);
  const isSelf = useIsSelf();
  const qc = useQueryClient();
  const firstName = client.fullName.split(' ')[0] ?? client.fullName;

  const [step, setStep] = useState(0);
  const [sex, setSex] = useState<'male' | 'female'>(client.sex ?? 'male');
  const [goal, setGoal] = useState<string>(client.primaryGoal ?? 'Форма и тонус');
  const [level, setLevel] = useState<'beginner' | 'intermediate' | 'advanced'>(client.experienceLevel ?? 'beginner');
  const [environment, setEnvironment] = useState<'home' | 'studio' | 'gym'>(client.environment ?? 'gym');
  const [weight, setWeight] = useState<number>(client.currentWeightKg ?? 70);
  // Возраст спрашиваем годами, а не датой: на телефоне выбирать дату рождения
  // из-за одного числа — лишняя морока. День рождения приложению и не нужен.
  const [age, setAge] = useState<number>(ageFromBirthDate(client.birthDate) ?? 30);
  const [saving, setSaving] = useState(false);

  // цель, которую когда-то вписал тренер своими словами, тоже показываем — иначе
  // при правке анкеты не подсвечено ничего и кажется, что цель потерялась
  const BASE_GOALS = ['Похудение', 'Набор массы', 'Форма и тонус', 'Сила', 'Здоровье'];
  const GOALS = client.primaryGoal && !BASE_GOALS.includes(client.primaryGoal) ? [client.primaryGoal, ...BASE_GOALS] : BASE_GOALS;

  async function finish() {
    setSaving(true);
    try {
      await api.updateMyClient({
        sex, primaryGoal: goal, experienceLevel: level, environment, currentWeightKg: weight,
        // храним приблизительную дату: точность до года для расчёта восстановления
        // избыточна (замедление ~6% за десятилетие), а спрашивать точную дату — нет
        birthDate: `${new Date().getFullYear() - age}-01-01`,
      });
      await qc.invalidateQueries({ queryKey: ['me-client'] });
      // занимающемуся сам дальше сразу составление программы — тост только перекрыл бы кнопку
      if (editing || !isSelf) toast(editing ? 'Анкета обновлена ✓' : 'Спасибо! Профиль заполнен ✓');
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
      title: 'Пол, возраст и вес',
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
            <span style={{ fontSize: 14, color: 'var(--text-dim)' }}>Возраст</span>
            <Stepper value={age} onStep={(d) => setAge((a) => Math.min(90, Math.max(14, a + d)))} format={(v) => `${v} лет`} width={74} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '4px 2px' }}>
            <span style={{ fontSize: 14, color: 'var(--text-dim)' }}>Вес тела</span>
            <Stepper value={weight} onStep={(d) => setWeight((w) => Math.max(30, w + d))} format={(v) => `${v} кг`} width={74} />
          </div>
          {/* Обещание, которое приложение обязано выполнить. Раньше анкету
              заполняли «в никуда»: возраст не спрашивали вовсе, а вес никуда
              не шёл. Теперь оба поля реально меняют цифры. */}
          <div style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--text-mute)' }}>
            Возраст влияет на то, сколько мышцам нужно на восстановление,
            вес тела — на предлагаемые рабочие веса.
          </div>
        </div>
      ),
    },
  ];

  const cur = steps[step]!;
  const isLast = step === steps.length - 1;

  return (
    // при правке из «Я» внизу остаётся панель вкладок — кнопки не должны уходить под неё
    <div className="app-frame" style={{ minHeight: '100vh', display: 'flex', flexDirection: 'column', padding: 24, paddingBottom: editing ? 112 : 24 }}>
      {/* прогресс */}
      <div style={{ display: 'flex', gap: 6, marginBottom: 24 }}>
        {steps.map((_, i) => (
          <div key={i} style={{ flex: 1, height: 4, borderRadius: 2, background: i <= step ? 'var(--volt)' : 'var(--line)', transition: 'background .2s' }} />
        ))}
      </div>

      {step === 0 && (
        <div style={{ marginBottom: 18 }}>
          <div className="display" style={{ fontSize: 24, fontWeight: 800 }}>{editing ? 'Моя анкета' : `Привет, ${firstName}! 👋`}</div>
          <div style={{ fontSize: 14, color: 'var(--text-mute)', marginTop: 6, lineHeight: 1.5 }}>
            {editing
              ? 'Поменялась цель или место занятий — обнови, и новые программы учтут это.'
              : isSelf
                ? 'Пара вопросов — и приложение подберёт программу и рабочие веса под тебя.'
                : 'Пара вопросов — и тренер подберёт всё точнее под тебя.'}
          </div>
        </div>
      )}

      <div className="stagger-in" style={{ flex: 1 }}>
        <div className="display" style={{ fontSize: 19, fontWeight: 800, marginBottom: 16 }}>{cur.title}</div>
        {cur.body}
      </div>

      <div style={{ display: 'flex', gap: 10, marginTop: 20 }}>
        {step > 0 ? (
          <Button variant="surface" disabled={saving} onClick={() => setStep((s) => s - 1)} style={{ minWidth: 100 }}>← Назад</Button>
        ) : editing ? (
          <Button variant="surface" disabled={saving} onClick={onDone} style={{ minWidth: 100 }}>Отмена</Button>
        ) : null}
        <Button full disabled={saving} onClick={() => (isLast ? finish() : setStep((s) => s + 1))}>
          {saving ? 'Сохраняю…' : isLast ? 'Готово' : 'Дальше'}
        </Button>
      </div>
    </div>
  );
}
