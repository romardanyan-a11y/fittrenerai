import { useMemo, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { INGREDIENTS, recipeNutrition, ingredientLine, type IngredientId, type RecipeMeal } from '@fit/domain';
import { api } from '../api/index.js';
import type { CoachRecipe } from '../api/types.js';
import { useApp } from '../store/app.js';
import { haptics } from '../platform/telegram.js';
import { errorText } from '../lib/errors.js';
import { Panel, Button, Chip, TextField } from './ui.js';
import { Icon } from './Icon.js';

/**
 * Свой рецепт тренера (или занимающегося сам): название, приёмы пищи, время, порции, продукты
 * из справочника с граммами и шаги. КБЖУ на порцию считается на лету — так же, как у
 * встроенных рецептов, и сходится с дневником. Клиенты видят его в «Рецептах» → «От тренера».
 */
const MEALS: Array<{ v: RecipeMeal; label: string }> = [
  { v: 'breakfast', label: 'Завтрак' }, { v: 'lunch', label: 'Обед' }, { v: 'dinner', label: 'Ужин' }, { v: 'snack', label: 'Перекус' },
];
const ALL = Object.entries(INGREDIENTS).map(([id, ing]) => ({ id: id as IngredientId, name: ing.name, piece: 'piece' in ing ? ing.piece : undefined }));
const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').trim();

export function RecipeEditor({ recipe, onClose }: { recipe: CoachRecipe | null; onClose: () => void }) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const confirm = useApp((s) => s.confirm);
  const [title, setTitle] = useState(recipe?.title ?? '');
  const [meals, setMeals] = useState<RecipeMeal[]>((recipe?.meals as RecipeMeal[]) ?? ['lunch']);
  const [minutes, setMinutes] = useState(String(recipe?.minutes ?? 20));
  const [servings, setServings] = useState(recipe?.servings ?? 1);
  const [items, setItems] = useState<Array<[IngredientId, number]>>((recipe?.items as Array<[IngredientId, number]>) ?? []);
  const [steps, setSteps] = useState((recipe?.steps ?? []).join('\n'));
  const [query, setQuery] = useState('');
  const [busy, setBusy] = useState(false);

  const n = useMemo(() => recipeNutrition({ items, servings }), [items, servings]);
  const found = useMemo(() => {
    const q = norm(query);
    if (!q) return [];
    return ALL.filter((x) => norm(x.name).includes(q) && !items.some(([id]) => id === x.id)).slice(0, 8);
  }, [query, items]);

  const valid = title.trim().length >= 2 && meals.length > 0 && items.length > 0 && Number(minutes) >= 1;

  function toggleMeal(m: RecipeMeal) {
    haptics.selection();
    setMeals((cur) => (cur.includes(m) ? cur.filter((x) => x !== m) : [...cur, m]));
  }
  function add(id: IngredientId) {
    const p = ALL.find((x) => x.id === id)?.piece;
    setItems((cur) => [...cur, [id, p ? p.grams : 100]]);
    setQuery('');
    haptics.selection();
  }
  function setGrams(i: number, v: string) {
    const g = Math.round(Number(v.replace(',', '.')));
    setItems((cur) => cur.map((x, j) => (j === i ? [x[0], Number.isFinite(g) ? Math.max(0, Math.min(5000, g)) : x[1]] : x)));
  }

  async function save() {
    if (!valid || busy) return;
    setBusy(true);
    try {
      await api.saveCoachRecipe(recipe?.id ?? null, {
        title: title.trim(), meals, minutes: Math.max(1, Math.min(600, Math.round(Number(minutes)))), servings,
        items: items.filter(([, g]) => g > 0), steps: steps.split('\n').map((s) => s.trim()).filter(Boolean).slice(0, 20),
      });
      await qc.invalidateQueries({ queryKey: ['coach-recipes'] });
      haptics.success();
      toast(recipe ? 'Рецепт сохранён ✓' : 'Рецепт добавлен — клиенты увидят его в «Рецептах» ✓');
      onClose();
    } catch (e) {
      toast(errorText(e, 'Не удалось сохранить рецепт'));
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    if (!recipe) return;
    const ok = await confirm({ title: `Удалить «${recipe.title}»?`, message: 'Клиенты перестанут его видеть. Записи в дневниках останутся.', confirmLabel: 'Удалить', danger: true });
    if (!ok) return;
    try {
      await api.deleteCoachRecipe(recipe.id);
      await qc.invalidateQueries({ queryKey: ['coach-recipes'] });
      onClose();
    } catch (e) {
      toast(errorText(e, 'Не удалось удалить'));
    }
  }

  return (
    <Panel open onClose={onClose} title={recipe ? 'Рецепт' : 'Свой рецепт'} subtitle="калории и БЖУ посчитаю сам">
      <TextField value={title} onChange={(e) => setTitle(e.target.value.slice(0, 80))} placeholder="Название: «Курица с булгуром»" aria-label="Название рецепта" />

      <div className="re-label">Когда есть</div>
      <div className="recipe-chips" style={{ marginTop: 0 }}>
        {MEALS.map((m) => <Chip key={m.v} label={m.label} active={meals.includes(m.v)} onClick={() => toggleMeal(m.v)} />)}
      </div>

      <div style={{ display: 'flex', gap: 12, marginTop: 14 }}>
        <label style={{ flex: 1 }}>
          <div className="re-label" style={{ marginTop: 0 }}>Минут на всё</div>
          <TextField value={minutes} onChange={(e) => setMinutes(e.target.value.replace(/\D/g, '').slice(0, 3))} inputMode="numeric" aria-label="Минут на всё" />
        </label>
        <div style={{ flex: 1 }}>
          <div className="re-label" style={{ marginTop: 0 }}>Порций</div>
          <div className="re-stepper" data-repeat>
            <button type="button" onClick={() => setServings((v) => Math.max(1, v - 1))} aria-label="Меньше порций"><Icon name="minus" size={18} /></button>
            <b className="num">{servings}</b>
            <button type="button" onClick={() => setServings((v) => Math.min(20, v + 1))} aria-label="Больше порций"><Icon name="plus" size={18} /></button>
          </div>
        </div>
      </div>

      <div className="re-label">Продукты — граммы на {servings === 1 ? 'порцию' : `все ${servings} порции`}</div>
      {items.length > 0 && (
        <div className="re-items">
          {items.map(([id, g], i) => {
            const line = ingredientLine(id, g);
            return (
              <div key={id} className="re-item">
                <span style={{ flex: 1, minWidth: 0 }}>
                  <b>{INGREDIENTS[id]?.name ?? id}</b>
                  {line.amount !== `${g} г` && <small>{line.amount}</small>}
                </span>
                <input value={String(g)} onChange={(e) => setGrams(i, e.target.value)} inputMode="numeric" aria-label={`Граммы: ${INGREDIENTS[id]?.name ?? id}`} />
                <span className="re-unit">г</span>
                <button type="button" onClick={() => setItems((cur) => cur.filter((_, j) => j !== i))} aria-label={`Убрать: ${INGREDIENTS[id]?.name ?? id}`}><Icon name="close" size={16} /></button>
              </div>
            );
          })}
        </div>
      )}
      <TextField value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Добавить продукт: курица, рис, творог…" aria-label="Найти продукт" type="search" style={{ marginTop: 8 }} />
      {found.length > 0 && (
        <div className="re-found">
          {found.map((x) => (
            <button key={x.id} type="button" onClick={() => add(x.id)}>
              <Icon name="plus" size={15} strokeWidth={2.4} />{x.name}
            </button>
          ))}
        </div>
      )}
      {query.trim().length >= 2 && found.length === 0 && (
        <div style={{ fontSize: 14, color: 'var(--text-mute)', margin: '6px 2px 0' }}>Такого продукта в справочнике нет — возьми похожий.</div>
      )}

      <div className="re-label">Как готовить — шаг на строку</div>
      <textarea
        value={steps}
        onChange={(e) => setSteps(e.target.value.slice(0, 3000))}
        rows={4}
        placeholder={'Отвари булгур 15 минут.\nОбжарь курицу 6–7 минут.'}
        aria-label="Шаги рецепта"
        className="re-steps"
      />

      {/* итог порции — как у встроенных рецептов: калории тушью, БЖУ — цветами легенды «Питания» */}
      <div className="re-total">
        <span><b>{n.kcal}</b> ккал</span>
        <span>Б <b style={{ color: 'var(--plate-red-text)' }}>{n.protein}</b></span>
        <span>Ж <b style={{ color: 'var(--plate-blue-text)' }}>{n.fat}</b></span>
        <span>У <b style={{ color: 'var(--plate-yellow-text)' }}>{n.carbs}</b></span>
        <small>на порцию · {n.grams} г</small>
      </div>

      <Button full onClick={() => void save()} disabled={!valid || busy} style={{ marginTop: 14 }}>
        {busy ? 'Сохраняю…' : recipe ? 'Сохранить' : 'Добавить рецепт'}
      </Button>
      {recipe && (
        <Button full variant="surface" onClick={() => void remove()} style={{ marginTop: 8 }}>
          <Icon name="trash" size={16} />
          Удалить рецепт
        </Button>
      )}
    </Panel>
  );
}
