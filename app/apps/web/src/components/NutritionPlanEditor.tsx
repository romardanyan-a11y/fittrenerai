import type React from 'react';
import { useState } from 'react';
import type { NutritionPlan } from '@fit/shared';
import { Button, Switch, TextField, textFieldStyle } from './ui.js';
import { Icon } from './Icon.js';
import { haptics } from '../platform/telegram.js';

/**
 * План питания руками (просьба владельца: «тренер должен иметь возможность составить
 * план питания под клиента… поработать с ним»). Нормы на день, приёмы пищи — время,
 * что съесть (по строке), калории и БЖУ, — комментарий клиенту. Сумма по приёмам
 * сверяется с нормой, чтобы план не расходился сам с собой.
 */

type Targets = { kcal: number; protein: number; fat: number; carbs: number };
interface MealDraft { name: string; time: string; kcal: string; protein: string; fat: string; carbs: string; items: string }

const num = (s: string) => {
  const n = Math.round(Number(s.replace(',', '.')));
  return Number.isFinite(n) && n >= 0 ? n : 0;
};

/** Скелет дня: 4 приёма, калории и БЖУ — долями нормы (как в ИИ-плане). */
export function planTemplate(t: Targets, goal = 'maintain'): NutritionPlan {
  const split: Array<[string, string, number]> = [['Завтрак', '08:00', 0.25], ['Обед', '13:00', 0.35], ['Перекус', '16:30', 0.15], ['Ужин', '19:30', 0.25]];
  return {
    targetKcal: t.kcal, protein: t.protein, fat: t.fat, carbs: t.carbs, goal, notes: null,
    meals: split.map(([name, time, k]) => ({
      name, time, kcal: Math.round(t.kcal * k), protein: Math.round(t.protein * k), fat: Math.round(t.fat * k), carbs: Math.round(t.carbs * k), items: [],
    })),
  };
}

function toDraft(p: NutritionPlan): MealDraft[] {
  return p.meals.map((m) => ({
    name: m.name, time: m.time, kcal: String(m.kcal), protein: String(m.protein), fat: String(m.fat), carbs: String(m.carbs), items: m.items.join('\n'),
  }));
}

export function NutritionPlanEditor({ initial, auto, coachTargets, saving, onCancel, onSave }: {
  initial: NutritionPlan;
  /** нормы по анкете — «как по анкете» */
  auto: Targets | null;
  /** сейчас в дневнике клиента нормы тренера */
  coachTargets: boolean;
  saving: boolean;
  onCancel: () => void;
  onSave: (plan: NutritionPlan, applyTargets: boolean) => void;
}) {
  const [kcal, setKcal] = useState(String(initial.targetKcal));
  const [protein, setProtein] = useState(String(initial.protein));
  const [fat, setFat] = useState(String(initial.fat));
  const [carbs, setCarbs] = useState(String(initial.carbs));
  const [meals, setMeals] = useState<MealDraft[]>(() => toDraft(initial));
  const [notes, setNotes] = useState(initial.notes ?? '');
  // нормы плана — в дневник клиента: если тренер их уже задавал или меняет сейчас
  const [apply, setApply] = useState(coachTargets);
  const [error, setError] = useState<string | null>(null);

  const t: Targets = { kcal: num(kcal), protein: num(protein), fat: num(fat), carbs: num(carbs) };
  const sum = meals.reduce((a, m) => ({ kcal: a.kcal + num(m.kcal), protein: a.protein + num(m.protein), fat: a.fat + num(m.fat), carbs: a.carbs + num(m.carbs) }), { kcal: 0, protein: 0, fat: 0, carbs: 0 });
  const diff = sum.kcal - t.kcal;
  const off = t.kcal > 0 && Math.abs(diff) > t.kcal * 0.1;

  const setTarget = (set: (v: string) => void) => (v: string) => { set(v.replace(/[^\d]/g, '').slice(0, 4)); setApply(true); };
  const setMeal = (i: number, patch: Partial<MealDraft>) => setMeals((xs) => xs.map((m, j) => (j === i ? { ...m, ...patch } : m)));

  /** углеводы — остатком калорий после белка и жиров */
  function carbsRest() {
    haptics.selection();
    setCarbs(String(Math.max(0, Math.round((t.kcal - t.protein * 4 - t.fat * 9) / 4))));
    setApply(true);
  }
  function useAuto() {
    if (!auto) return;
    haptics.selection();
    setKcal(String(auto.kcal)); setProtein(String(auto.protein)); setFat(String(auto.fat)); setCarbs(String(auto.carbs));
    setApply(false);
  }
  /** нормы дня — по приёмам, в тех же долях, что сейчас (или поровну) */
  function spread() {
    haptics.selection();
    const base = sum.kcal > 0 ? meals.map((m) => num(m.kcal) / sum.kcal) : meals.map(() => 1 / meals.length);
    setMeals((xs) => xs.map((m, i) => ({
      ...m,
      kcal: String(Math.round(t.kcal * base[i]!)), protein: String(Math.round(t.protein * base[i]!)),
      fat: String(Math.round(t.fat * base[i]!)), carbs: String(Math.round(t.carbs * base[i]!)),
    })));
  }

  function save() {
    setError(null);
    if (t.kcal < 800 || t.kcal > 6000) { setError('Калорий в день — от 800 до 6000'); return; }
    if (t.protein < 20 || t.fat < 10) { setError('Белка — от 20 г, жиров — от 10 г в день'); return; }
    const clean = meals.filter((m) => m.name.trim());
    if (!clean.length) { setError('Нужен хотя бы один приём пищи с названием'); return; }
    onSave({
      targetKcal: t.kcal, protein: t.protein, fat: t.fat, carbs: t.carbs, goal: initial.goal,
      notes: notes.trim() ? notes.trim().slice(0, 600) : null,
      meals: clean.map((m) => ({
        name: m.name.trim().slice(0, 40), time: m.time.slice(0, 10),
        kcal: Math.min(3000, num(m.kcal)), protein: Math.min(300, num(m.protein)), fat: Math.min(300, num(m.fat)), carbs: Math.min(500, num(m.carbs)),
        items: m.items.split('\n').map((x) => x.trim()).filter(Boolean).slice(0, 12).map((x) => x.slice(0, 120)),
      })),
    }, apply);
  }

  const label = (text: string) => <div style={{ fontSize: 12, fontWeight: 800, color: 'var(--text-dim)', margin: '0 2px 6px' }}>{text}</div>;
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <div>
        {label('Нормы на день')}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6 }}>
          <NumBox label="ккал" value={kcal} onChange={setTarget(setKcal)} />
          <NumBox label="белки, г" value={protein} onChange={setTarget(setProtein)} />
          <NumBox label="жиры, г" value={fat} onChange={setTarget(setFat)} />
          <NumBox label="углев., г" value={carbs} onChange={setTarget(setCarbs)} />
        </div>
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '4px 14px', marginTop: 8 }}>
          <button onClick={carbsRest} style={link}>Углеводы — остатком</button>
          {auto && <button onClick={useAuto} style={link}>Как по анкете: {auto.kcal} ккал</button>}
        </div>
        <div style={{ position: 'relative', display: 'flex', alignItems: 'center', gap: 12, marginTop: 10, padding: '10px 12px', borderRadius: 14, background: 'var(--surface-2)' }}>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontWeight: 700, fontSize: 13.5 }}>Эти нормы — в дневник клиента</div>
            <div style={{ fontSize: 12, color: 'var(--text-mute)', marginTop: 2, lineHeight: 1.35 }}>
              {apply ? 'клиент будет считать калории от них' : 'в дневнике — расчёт по анкете (вес, цель, активность)'}
            </div>
          </div>
          <Switch stretch on={apply} onChange={setApply} label="Нормы плана — в дневник клиента" />
        </div>
      </div>

      <div>
        {label('Приёмы пищи')}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {meals.map((m, i) => (
            <div key={i} style={{ padding: 10, borderRadius: 16, background: 'var(--surface-2)', display: 'flex', flexDirection: 'column', gap: 8 }}>
              <div style={{ display: 'flex', gap: 6 }}>
                <input value={m.name} maxLength={40} onChange={(e) => setMeal(i, { name: e.target.value })} placeholder="Название" aria-label={`Приём ${i + 1}: название`} style={{ ...textFieldStyle, flex: 1, minWidth: 0 }} />
                {/* текстом, а не type="time": тот рисует время по языку телефона («01:00 PM») и не влезал */}
                <input
                  value={m.time}
                  maxLength={5}
                  placeholder="08:00"
                  onChange={(e) => setMeal(i, { time: e.target.value.replace(/[^\d:.]/g, '').replace('.', ':').slice(0, 5) })}
                  aria-label={`Приём ${i + 1}: время`}
                  style={{ ...textFieldStyle, width: 72, flexShrink: 0, textAlign: 'center', padding: '10px 4px' }}
                />
                <button
                  onClick={() => { haptics.selection(); setMeals((xs) => xs.filter((_, j) => j !== i)); }}
                  disabled={meals.length <= 1}
                  aria-label={`Убрать приём «${m.name || i + 1}»`}
                  style={{ width: 40, flexShrink: 0, borderRadius: 12, border: '1px solid var(--line)', background: 'var(--surface)', color: 'var(--text-mute)', display: 'grid', placeItems: 'center', opacity: meals.length <= 1 ? 0.4 : 1 }}
                >
                  <Icon name="close" size={14} strokeWidth={2.2} />
                </button>
              </div>
              <textarea
                value={m.items}
                onChange={(e) => setMeal(i, { items: e.target.value })}
                rows={3}
                placeholder={'Что съесть — по строке:\nОвсянка 60 г\n2 яйца'}
                aria-label={`Приём ${i + 1}: что съесть`}
                style={{ ...textFieldStyle, resize: 'vertical', lineHeight: 1.4, fontFamily: 'inherit' }}
              />
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(0, 1fr))', gap: 6 }}>
                <NumBox small label="ккал" value={m.kcal} onChange={(v) => setMeal(i, { kcal: v.replace(/[^\d]/g, '').slice(0, 4) })} />
                <NumBox small label="Б" value={m.protein} onChange={(v) => setMeal(i, { protein: v.replace(/[^\d]/g, '').slice(0, 3) })} />
                <NumBox small label="Ж" value={m.fat} onChange={(v) => setMeal(i, { fat: v.replace(/[^\d]/g, '').slice(0, 3) })} />
                <NumBox small label="У" value={m.carbs} onChange={(v) => setMeal(i, { carbs: v.replace(/[^\d]/g, '').slice(0, 3) })} />
              </div>
            </div>
          ))}
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
          <Button
            variant="surface"
            full
            disabled={meals.length >= 8}
            onClick={() => { haptics.selection(); setMeals((xs) => [...xs, { name: 'Перекус', time: '', kcal: '0', protein: '0', fat: '0', carbs: '0', items: '' }]); }}
            style={{ fontSize: 13.5 }}
          >
            <Icon name="plus" size={15} strokeWidth={2.2} />
            Приём пищи
          </Button>
          <Button variant="surface" full onClick={spread} style={{ fontSize: 13.5 }}>
            <Icon name="blocks" size={15} />
            Разложить нормы
          </Button>
        </div>
        {/* сумма по приёмам — сходится ли с нормой */}
        <div style={{ marginTop: 10, fontSize: 12.5, lineHeight: 1.45, color: off ? 'var(--partial)' : 'var(--text-mute)' }}>
          По приёмам: {sum.kcal} ккал · Б {sum.protein} · Ж {sum.fat} · У {sum.carbs}
          {t.kcal > 0 && (Math.abs(diff) < 1 ? ' — ровно по норме' : ` — ${diff > 0 ? 'больше' : 'меньше'} нормы на ${Math.abs(diff)} ккал`)}
        </div>
      </div>

      <div>
        {label('Комментарий клиенту')}
        <textarea
          value={notes}
          maxLength={600}
          onChange={(e) => setNotes(e.target.value)}
          rows={3}
          placeholder="Например: вода — 2 л, соль не ограничиваем, в дни тренировок больше углеводов"
          aria-label="Комментарий клиенту"
          style={{ ...textFieldStyle, resize: 'vertical', lineHeight: 1.4, fontFamily: 'inherit' }}
        />
      </div>

      {error && <div style={{ fontSize: 13, color: 'var(--fatigued)', lineHeight: 1.4 }}>{error}</div>}
      <div style={{ display: 'flex', gap: 8 }}>
        <Button variant="surface" onClick={onCancel} disabled={saving} style={{ flexShrink: 0 }}>Отмена</Button>
        <Button full onClick={save} disabled={saving}>
          {saving ? 'Сохраняю…' : (<><Icon name="check" size={16} strokeWidth={2.4} />Сохранить план</>)}
        </Button>
      </div>
    </div>
  );
}

function NumBox({ label, value, onChange, small }: { label: string; value: string; onChange: (v: string) => void; small?: boolean }) {
  return (
    <label style={{ display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 }}>
      <TextField
        value={value}
        onChange={(e) => onChange(e.target.value)}
        inputMode="numeric"
        aria-label={label}
        style={{ textAlign: 'center', padding: small ? '8px 4px' : '10px 4px', fontWeight: 700 }}
      />
      <span style={{ fontSize: 11, color: 'var(--text-mute)', textAlign: 'center', overflowWrap: 'anywhere' }}>{label}</span>
    </label>
  );
}

const link: React.CSSProperties = { border: 0, background: 'transparent', padding: '4px 0', color: 'var(--c-blue)', fontSize: 12.5, fontWeight: 700, minHeight: 32 };
