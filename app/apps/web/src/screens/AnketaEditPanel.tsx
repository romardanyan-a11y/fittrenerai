import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../api/index.js';
import type { Anketa, Client } from '@fit/shared';
import { useApp, useIsSelf } from '../store/app.js';
import { errorText } from '../lib/errors.js';
import { Panel, Card, Button, Chip, Segmented, Stepper, TextField, Skeleton } from '../components/ui.js';
import { Icon } from '../components/Icon.js';
import {
  ageFromBirthDate, birthDateFromAge, goalOptions,
  ANKETA_CONSTRAINT_TYPE, isAnketaConstraint, INJURY_PLACEHOLDER, INJURY_MAX,
  FOCUS, AVOID, TIMES, FOOD_MODES, DIETS, type TrainTime, type FoodMode,
} from './ClientOnboardingScreen.js';
import { goalFromText } from '@fit/domain';

type Activity = 'sedentary' | 'light' | 'active' | 'heavy';
type Level = 'beginner' | 'intermediate' | 'advanced';
type Env = 'home' | 'studio' | 'gym';
type Sex = 'male' | 'female';

/**
 * «Я → Моя анкета»: все ответы на одной странице и одна кнопка «Сохранить».
 *
 * Раньше правка анкеты заново запускала мастер первого входа — четыре экрана
 * «Дальше», чтобы поменять одно поле. Мастер остался только для первого входа:
 * там шаги ведут за руку, а здесь человек знает, что хочет поменять.
 */
export function AnketaEditPanel({ client, onClose }: { client: Client; onClose: () => void }) {
  const toast = useApp((s) => s.toast);
  const isSelf = useIsSelf();
  const qc = useQueryClient();

  const [goal, setGoal] = useState<string>(client.primaryGoal ?? 'Форма и тонус');
  const [level, setLevel] = useState<Level>(client.experienceLevel ?? 'beginner');
  const [environment, setEnvironment] = useState<Env>(client.environment ?? 'gym');
  const [sex, setSex] = useState<Sex>(client.sex ?? 'male');
  const [age, setAge] = useState<number>(ageFromBirthDate(client.birthDate) ?? 30);
  const [weight, setWeight] = useState<number>(client.currentWeightKg ?? 70);
  const [height, setHeight] = useState<number>(client.heightCm ?? 170);
  const [activity, setActivity] = useState<Activity>(client.activityLevel ?? 'light');
  const [saving, setSaving] = useState(false);
  // подстройка: что подтянуть, чего не делать, время, питание — то же, что в анкете первого входа
  const a = client.anketa ?? {};
  const [focus, setFocus] = useState<string[]>(a.focus ?? []);
  const [avoid, setAvoid] = useState<string[]>(a.avoidExerciseIds ?? []);
  const [trainTime, setTrainTime] = useState<TrainTime>(a.trainTime ?? 'any');
  const [foodMode, setFoodMode] = useState<FoodMode>(a.nutritionMode ?? 'basic');
  const [pace, setPace] = useState<'calm' | 'moderate' | 'fast'>(a.pace ?? 'moderate');
  const [diet, setDiet] = useState<string[]>(a.diet ?? []);

  // Травмы правим черновиком и пишем только по «Сохранить» — как и остальные поля:
  // иначе «Назад» без сохранения всё равно менял бы половину анкеты.
  const { data: constraints, isLoading: constraintsLoading } = useQuery({
    queryKey: ['constraints', client.id],
    queryFn: () => api.getConstraints(client.id),
  });
  const existing = (constraints ?? []).filter(isAnketaConstraint);
  const [removed, setRemoved] = useState<string[]>([]);
  const [added, setAdded] = useState<string[]>([]);
  const [draft, setDraft] = useState('');

  function addInjury() {
    const text = draft.trim().slice(0, INJURY_MAX);
    if (!text) return;
    setAdded((a) => [...a, text]);
    setDraft('');
  }

  async function save() {
    if (saving) return;
    setSaving(true);
    // вписанное, но не добавленное «+» — тоже в анкету: человек нажал «Сохранить»,
    // а не «забыть, что я написал»
    const pending = draft.trim().slice(0, INJURY_MAX);
    const toCreate = pending ? [...added, pending] : added;
    const deleted: string[] = [];
    let created = 0;
    try {
      await api.updateMyClient({
        primaryGoal: goal, experienceLevel: level, environment, sex, currentWeightKg: weight,
        heightCm: height, activityLevel: activity, birthDate: birthDateFromAge(age),
        anketa: { focus: focus as NonNullable<Anketa['focus']>, avoidExerciseIds: avoid, trainTime, nutritionMode: foodMode, pace, diet },
      });
      for (const id of removed) { await api.deleteConstraint(id); deleted.push(id); }
      for (const description of toCreate) { await api.createConstraint(client.id, { type: ANKETA_CONSTRAINT_TYPE, description }); created += 1; }
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['me-client'] }),
        qc.invalidateQueries({ queryKey: ['constraints', client.id] }),
        // генератор берёт силовые от веса тела и уровня — их оценки пересчитаются
        qc.invalidateQueries({ queryKey: ['strength', client.id] }),
        // темп меняет норму калорий
        qc.invalidateQueries({ queryKey: ['nutrition', client.id] }),
      ]);
      toast('Анкета обновлена ✓');
      onClose();
    } catch (e) {
      // Часть травм могла уже записаться. Её убираем из черновика, остальное
      // оставляем как было: повторное «Сохранить» не задвоит записанное и не
      // потеряет то, что не успело уйти.
      if (deleted.length || created) {
        setRemoved((r) => r.filter((id) => !deleted.includes(id)));
        setAdded(toCreate.slice(created));
        setDraft('');
        void qc.invalidateQueries({ queryKey: ['constraints', client.id] });
      }
      toast(errorText(e, 'Не удалось сохранить — попробуй ещё раз'));
    } finally {
      setSaving(false);
    }
  }

  const shown = existing.filter((c) => !removed.includes(c.id));

  return (
    <Panel open onClose={onClose} title="Моя анкета" subtitle="от неё зависят программы и рабочие веса">
      <div className="stagger-in" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <Field label="Цель">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {goalOptions(client.primaryGoal).map((g) => (
              <Chip key={g} label={g} active={goal === g} onClick={() => setGoal(g)} />
            ))}
          </div>
        </Field>

        <Field label="Опыт тренировок">
          <Segmented<Level>
            value={level}
            onChange={setLevel}
            options={[
              { value: 'beginner', label: 'Новичок' },
              { value: 'intermediate', label: 'Средний' },
              { value: 'advanced', label: 'Опытный' },
            ]}
          />
        </Field>

        <Field label="Где тренируешься">
          <Segmented<Env>
            value={environment}
            onChange={setEnvironment}
            options={[
              { value: 'gym', label: 'Зал' },
              { value: 'studio', label: 'Студия' },
              { value: 'home', label: 'Дом' },
            ]}
          />
        </Field>

        <Field label="Пол">
          <Segmented<Sex>
            value={sex}
            onChange={setSex}
            options={[
              { value: 'male', label: 'Мужчина' },
              { value: 'female', label: 'Женщина' },
            ]}
          />
        </Field>

        <Card style={{ padding: '6px 14px' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 0' }}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>Возраст</span>
            <Stepper value={age} onStep={(d) => setAge((a) => Math.min(90, Math.max(14, a + d)))} format={(v) => `${v} лет`} width={74} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 0', borderTop: '1px solid var(--line-2)' }}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>Вес тела</span>
            <Stepper value={weight} onStep={(d) => setWeight((w) => Math.max(30, w + d))} format={(v) => `${v} кг`} width={74} />
          </div>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '6px 0', borderTop: '1px solid var(--line-2)' }}>
            <span style={{ fontSize: 14, fontWeight: 600 }}>Рост</span>
            <Stepper value={height} onStep={(d) => setHeight((h) => Math.min(215, Math.max(130, h + d)))} format={(v) => `${v} см`} width={74} />
          </div>
        </Card>
        <div style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--text-mute)', marginTop: -10 }}>
          Возраст влияет на то, сколько мышцам нужно на восстановление, вес тела — на рабочие веса, белок и воду, рост — на калории.
        </div>

        <Field label="Активность вне зала">
          <Segmented<Activity>
            value={activity}
            onChange={setActivity}
            options={[
              { value: 'sedentary', label: 'Сидячая' },
              { value: 'light', label: 'Немного' },
              { value: 'active', label: 'На ногах' },
              { value: 'heavy', label: 'Тяжёлый труд' },
            ]}
          />
        </Field>

        <Field label="Подтянуть в первую очередь">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {FOCUS.map((f) => (
              <Chip key={f.value} label={f.label} active={focus.includes(f.value)}
                onClick={() => setFocus((xs) => (xs.includes(f.value) ? xs.filter((x) => x !== f.value) : xs.length >= 3 ? xs : [...xs, f.value]))} />
            ))}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 6 }}>До трёх зон — им больше подходов в новой программе.</div>
        </Field>

        <Field label="Не хочу делать">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {AVOID.map((x) => {
              const on = x.ids.every((id) => avoid.includes(id));
              return <Chip key={x.label} label={x.label} active={on} onClick={() => setAvoid((xs) => (on ? xs.filter((id) => !x.ids.includes(id)) : [...new Set([...xs, ...x.ids])]))} />;
            })}
          </div>
        </Field>

        <Field label="Когда удобнее тренироваться">
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
            {TIMES.map((t) => <Chip key={t.value} label={t.label} active={trainTime === t.value} onClick={() => setTrainTime(t.value)} />)}
          </div>
        </Field>

        <Field label="Питание">
          <Segmented<FoodMode> value={foodMode} onChange={setFoodMode} options={FOOD_MODES.map((f) => ({ value: f.value, label: f.value === 'photo' ? 'Калории' : f.value === 'basic' ? 'Белок и вода' : 'Не считаю' }))} />
        </Field>

        {goalFromText(goal) !== 'maintain' && foodMode !== 'off' && (
          <Field label={goalFromText(goal) === 'loss' ? 'Темп похудения' : 'Темп набора'}>
            <Segmented value={pace} onChange={setPace} options={[{ value: 'calm', label: 'Спокойно' }, { value: 'moderate', label: 'Умеренно' }, { value: 'fast', label: 'Быстрее' }]} />
          </Field>
        )}

        {foodMode !== 'off' && (
          <Field label="Особенности питания">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
              {DIETS.map((d) => {
                const on = diet.includes(d);
                const plain = d === 'Обычное';
                return <Chip key={d} label={d} active={on} onClick={() => setDiet((xs) => (plain ? ['Обычное'] : on ? xs.filter((x) => x !== d) : [...xs.filter((x) => x !== 'Обычное'), d]))} />;
              })}
            </div>
          </Field>
        )}

        <Field label="Травмы и ограничения">
          {constraintsLoading ? (
            <Skeleton height={44} radius={12} />
          ) : (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {shown.map((c) => (
                <InjuryRow key={c.id} text={c.description} onRemove={() => setRemoved((r) => [...r, c.id])} />
              ))}
              {added.map((text, i) => (
                <InjuryRow key={`new-${i}`} text={text} onRemove={() => setAdded((a) => a.filter((_, j) => j !== i))} />
              ))}
              <div style={{ display: 'flex', gap: 8 }}>
                <TextField
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addInjury(); } }}
                  placeholder={shown.length + added.length ? 'Ещё одно' : INJURY_PLACEHOLDER}
                  maxLength={INJURY_MAX}
                  aria-label="Травма или ограничение"
                  // 16px — иначе iOS увеличивает страницу при фокусе
                  style={{ flex: 1, minWidth: 0, fontSize: 16 }}
                />
                <button
                  onClick={addInjury}
                  disabled={!draft.trim()}
                  aria-label="Добавить"
                  style={{
                    width: 48, flexShrink: 0, borderRadius: 12, display: 'grid', placeItems: 'center',
                    background: 'var(--surface-2)', border: '1px solid var(--line)',
                    color: draft.trim() ? 'var(--text)' : 'var(--text-mute)',
                  }}
                >
                  <Icon name="plus" size={17} strokeWidth={2.2} />
                </button>
              </div>
            </div>
          )}
          <div style={{ fontSize: 12, lineHeight: 1.5, color: 'var(--text-mute)', marginTop: 8 }}>
            {isSelf
              ? 'Необязательно. Программа обойдёт упражнения, которые могут навредить.'
              : 'Необязательно. Тренер увидит, а программа обойдёт то, что может навредить.'}
          </div>
        </Field>

        <Button full disabled={saving} onClick={() => void save()} style={{ minHeight: 52 }}>
          {saving ? 'Сохраняю…' : 'Сохранить'}
        </Button>
      </div>
    </Panel>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-dim)', marginBottom: 8 }}>{label}</div>
      {children}
    </div>
  );
}

function InjuryRow({ text, onRemove }: { text: string; onRemove: () => void }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '6px 6px 6px 12px', borderRadius: 12, background: 'var(--surface)', border: '1px solid var(--line)' }}>
      <Icon name="warning" size={15} style={{ color: 'var(--partial)', flexShrink: 0 }} />
      <span style={{ flex: 1, minWidth: 0, fontSize: 14, lineHeight: 1.4, overflowWrap: 'anywhere' }}>{text}</span>
      <button
        onClick={onRemove}
        aria-label={`Убрать «${text}»`}
        style={{ width: 36, height: 36, flexShrink: 0, borderRadius: 10, display: 'grid', placeItems: 'center', background: 'transparent', border: 0, color: 'var(--text-mute)' }}
      >
        <Icon name="close" size={16} strokeWidth={2.2} />
      </button>
    </div>
  );
}
