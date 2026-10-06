import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { allRecipes, filterRecipes, suggestRecipes, ingredientLine, mealSlotAt, pluralRu, toRecipeView, type Recipe, type RecipeView, type RecipeMeal, type NutritionGoal } from '@fit/domain';
import type { MealSlot } from '@fit/shared';
import { api } from '../api/index.js';
import { useApp } from '../store/app.js';
import { useOverlay } from '../store/ui.js';
import { haptics } from '../platform/telegram.js';
import { errorText } from '../lib/errors.js';
import { Button, Chip, Panel, Sheet, Segmented, TextField } from './ui.js';
import { Icon, type IconName } from './Icon.js';
import { MEAL_RU, MEAL_ORDER } from './FoodCapture.js';
import { RecipeEditor } from './RecipeEditor.js';
import type { CoachRecipe } from '../api/types.js';

/**
 * Рецепты тренера рядом со встроенными: у клиента — «От тренера», у тренера и занимающегося
 * сам — «Мои рецепты» с «Свой рецепт». Встроенные не меняются; КБЖУ считается так же.
 */
function useRecipePool() {
  const { data } = useQuery({ queryKey: ['coach-recipes'], queryFn: () => api.getCoachRecipes(), staleTime: 5 * 60_000 });
  return useMemo(() => {
    const raw = data?.recipes ?? [];
    const coach = raw.map((r) => toRecipeView({ ...r, meals: r.meals as RecipeMeal[] } as unknown as Recipe));
    const ids = new Set(coach.map((r) => r.id));
    return {
      coach, ids, canEdit: data?.canEdit ?? false,
      raw: new Map(raw.map((r) => [r.id, r])),
      all: [...coach, ...allRecipes()],
      label: data?.canEdit ? 'Мои рецепты' : 'От тренера',
    };
  }, [data]);
}

/**
 * Рецепты во вкладке «Питание» (владелец 06.10.2026: «рецепты классные удобные, разбить по
 * категориям, поиск по названию»). Разбор лучших приложений: каталог тысяч рецептов людям не
 * нужен — нужны быстрые, белковые и под остаток дня, и чтобы записать в дневник одним тапом.
 * Калории считаются кодом из граммов продуктов (domain/recipes.ts).
 */

const MEAL_LOOK: Record<RecipeMeal, { icon: IconName; bg: string; ink: string; plural: string }> = {
  breakfast: { icon: 'sun', bg: 'var(--tint-yellow)', ink: 'var(--plate-yellow-text)', plural: 'Завтраки' },
  lunch: { icon: 'utensils', bg: 'var(--tint-red)', ink: 'var(--plate-red-text)', plural: 'Обеды' },
  dinner: { icon: 'moon', bg: 'var(--tint-blue)', ink: 'var(--plate-blue-text)', plural: 'Ужины' },
  snack: { icon: 'apple', bg: 'var(--tint-green)', ink: 'var(--plate-green-text)', plural: 'Перекусы' },
};
const MEALS: RecipeMeal[] = ['breakfast', 'lunch', 'dinner', 'snack'];

function MealTile({ meal, size = 44 }: { meal: RecipeMeal; size?: number }) {
  const l = MEAL_LOOK[meal];
  return (
    <span aria-hidden style={{ width: size, height: size, borderRadius: Math.round(size / 3.2), flexShrink: 0, display: 'grid', placeItems: 'center', background: l.bg, color: l.ink }}>
      <Icon name={l.icon} size={Math.round(size * 0.45)} strokeWidth={2.1} />
    </span>
  );
}

/** Строка рецепта: значок приёма, название, «420 ккал · Б 32 г · 15 мин», метки. */
function RecipeRow({ r, onOpen, first, meal, mine }: { r: RecipeView; onOpen: () => void; first?: boolean; meal?: RecipeMeal | null; mine?: string | null }) {
  // значок — выбранного приёма, если рецепт к нему подходит (омлет в «Ужинах» — луной, а не солнцем)
  const shown = meal && r.meals.includes(meal) ? meal : r.meals[0]!;
  return (
    <button className="recipe-row" onClick={onOpen} style={{ borderTop: first ? undefined : '1px solid var(--line)' }}>
      <MealTile meal={shown} />
      <span style={{ flex: 1, minWidth: 0 }}>
        <span className="recipe-row-title">{r.title}</span>
        <span className="recipe-row-meta">
          {r.n.kcal} ккал · Б {r.n.protein} г · {r.minutes} мин
          {r.highProtein && <span className="recipe-tag">много белка</span>}
          {mine && <span className="recipe-tag coach">{mine}</span>}
        </span>
      </span>
      <Icon name="chevron" size={16} color="var(--text-mute)" />
    </button>
  );
}

/**
 * Блок на вкладке: поиск, четыре категории плитками и «Что съесть сейчас» — три рецепта
 * текущего приёма, которые влезают в остаток калорий и закрывают белок.
 */
export function RecipesSection({ clientId, kcalLeft, proteinLeft, goal, canLog, isToday }: {
  clientId: string;
  kcalLeft: number;
  proteinLeft: number;
  goal: NutritionGoal | null;
  /** записывать в дневник — клиенту и тренеру за клиента */
  canLog: boolean;
  isToday: boolean;
}) {
  const [browse, setBrowse] = useState<{ meal: RecipeMeal | null; focus: boolean; coachOnly?: boolean } | null>(null);
  const [open, setOpen] = useState<RecipeView | null>(null);
  const [editing, setEditing] = useState<CoachRecipe | 'new' | null>(null);
  const pool = useRecipePool();
  const meal = mealSlotAt(new Date().getHours()) as RecipeMeal;
  const counts = useMemo(() => Object.fromEntries(MEALS.map((m) => [m, pool.all.filter((r) => r.meals.includes(m)).length])) as Record<RecipeMeal, number>, [pool]);
  const suggest = useMemo(() => suggestRecipes({ meal, kcalLeft, proteinLeft, goal, list: pool.all }), [meal, kcalLeft, proteinLeft, goal, pool]);
  return (
    <section className="recipes" aria-label="Рецепты">
      <div style={{ display: 'flex', alignItems: 'baseline', justifyContent: 'space-between', gap: 8 }}>
        <h2 style={{ margin: 0, fontSize: 18, fontWeight: 800 }}>Рецепты</h2>
        <span style={{ fontSize: 12.5, fontWeight: 600, color: 'var(--text-mute)' }}>{pluralRu(pool.all.length, 'рецепт', 'рецепта', 'рецептов')}</span>
      </div>
      {/* рецепты тренера — первыми: их советует свой человек, а не каталог */}
      {(pool.coach.length > 0 || pool.canEdit) && (
        <div className="recipe-coach">
          <div className="recipe-suggest-head" style={{ marginTop: 0 }}>
            <b>{pool.label}</b>
            <span>{pool.coach.length ? pluralRu(pool.coach.length, 'рецепт', 'рецепта', 'рецептов') : 'пока нет — добавь свой, клиенты увидят его здесь'}</span>
          </div>
          {pool.coach.length > 0 && (
            <div className="recipe-list">
              {pool.coach.slice(0, 3).map((r, i) => <RecipeRow key={r.id} r={r} first={i === 0} onOpen={() => setOpen(r)} />)}
              {pool.coach.length > 3 && (
                <button className="recipe-more" onClick={() => setBrowse({ meal: null, focus: false, coachOnly: true })}>Все {pool.coach.length}</button>
              )}
            </div>
          )}
          {pool.canEdit && (
            <Button full variant="surface" onClick={() => setEditing('new')} style={{ marginTop: 8 }}>
              <Icon name="plus" size={16} />
              Свой рецепт
            </Button>
          )}
        </div>
      )}
      <button className="recipe-search" onClick={() => setBrowse({ meal: null, focus: true })}>
        <Icon name="search" size={18} />
        Найти: курица, творог, сырники…
      </button>
      <div className="recipe-cats">
        {MEALS.map((m) => (
          <button key={m} className="recipe-cat" onClick={() => setBrowse({ meal: m, focus: false })}>
            <MealTile meal={m} size={34} />
            <span style={{ minWidth: 0 }}>
              <span className="recipe-cat-title">{MEAL_LOOK[m].plural}</span>
              <span className="recipe-cat-count">{counts[m]}</span>
            </span>
          </button>
        ))}
      </div>
      {isToday && suggest.length > 0 && (
        <>
          <div className="recipe-suggest-head">
            <b>Что съесть сейчас</b>
            <span>
              {kcalLeft <= 0
                ? 'норма на сегодня набрана — если голоден, вот самое лёгкое'
                : `${MEAL_RU[meal as MealSlot].toLowerCase()} · осталось ${kcalLeft} ккал${proteinLeft > 0 ? `, белка ${proteinLeft} г` : ''}`}
            </span>
          </div>
          <div className="recipe-list">
            {suggest.map((r, i) => <RecipeRow key={r.id} r={r} meal={meal} first={i === 0} mine={pool.ids.has(r.id) ? pool.label.toLowerCase() : null} onOpen={() => setOpen(r)} />)}
          </div>
        </>
      )}
      {browse && createPortal(
        <RecipesBrowser initialMeal={browse.meal} autoFocus={browse.focus} goal={goal} coachOnly={browse.coachOnly} onClose={() => setBrowse(null)} onOpen={setOpen} />,
        document.body,
      )}
      {createPortal(
        <RecipeSheet
          recipe={open} clientId={clientId} canLog={canLog} onClose={() => setOpen(null)}
          coachLabel={open && pool.ids.has(open.id) ? pool.label : null}
          onEdit={open && pool.canEdit && pool.raw.has(open.id) ? () => { const r = pool.raw.get(open.id)!; setOpen(null); setEditing(r); } : undefined}
        />,
        document.body,
      )}
      {editing && createPortal(<RecipeEditor recipe={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />, document.body)}
    </section>
  );
}

/** Каталог: поиск, приём пищи, «много белка», «до 15 минут», «под мою цель». */
function RecipesBrowser({ initialMeal, autoFocus, goal, coachOnly = false, onClose, onOpen }: {
  initialMeal: RecipeMeal | null;
  autoFocus: boolean;
  goal: NutritionGoal | null;
  /** открыт из «Мои рецепты / От тренера → Все» */
  coachOnly?: boolean;
  onClose: () => void;
  onOpen: (r: RecipeView) => void;
}) {
  const pool = useRecipePool();
  const [onlyCoach, setOnlyCoach] = useState(coachOnly);
  const [query, setQuery] = useState('');
  const [meal, setMeal] = useState<RecipeMeal | null>(initialMeal);
  const [highProtein, setHighProtein] = useState(false);
  const [quick, setQuick] = useState(false);
  const [mine, setMine] = useState(false);
  const list = useMemo(
    () => filterRecipes({ query, meal, highProtein, quick, goal: mine ? goal : null }, onlyCoach ? pool.coach : pool.all),
    [query, meal, highProtein, quick, mine, goal, onlyCoach, pool],
  );
  const goalLabel = goal === 'loss' ? 'Для похудения' : goal === 'gain' ? 'Для набора' : 'Под мою цель';
  return (
    <Panel open onClose={onClose} title="Рецепты" subtitle={meal ? MEAL_LOOK[meal].plural.toLowerCase() : 'все приёмы пищи'}>
      <TextField
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        placeholder="Курица, творог, сырники…"
        aria-label="Поиск рецепта"
        type="search"
        autoFocus={autoFocus}
      />
      <div className="recipe-chips">
        <Chip label="Все" active={meal == null} onClick={() => setMeal(null)} />
        {MEALS.map((m) => <Chip key={m} label={MEAL_LOOK[m].plural} active={meal === m} onClick={() => setMeal(meal === m ? null : m)} />)}
      </div>
      <div className="recipe-chips">
        {pool.coach.length > 0 && <Chip label={pool.label} active={onlyCoach} onClick={() => setOnlyCoach((v) => !v)} />}
        <Chip label="Много белка" active={highProtein} onClick={() => setHighProtein((v) => !v)} />
        <Chip label="До 15 минут" active={quick} onClick={() => setQuick((v) => !v)} />
        {goal && <Chip label={goalLabel} active={mine} onClick={() => setMine((v) => !v)} />}
      </div>
      {list.length ? (
        <div className="recipe-list" style={{ marginTop: 12 }}>
          {list.map((r, i) => <RecipeRow key={r.id} r={r} meal={meal} first={i === 0} mine={!onlyCoach && pool.ids.has(r.id) ? pool.label.toLowerCase() : null} onOpen={() => onOpen(r)} />)}
        </div>
      ) : (
        <div style={{ marginTop: 24, textAlign: 'center', fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.5 }}>
          Ничего не нашлось. Попробуй другое слово или сними фильтры.
        </div>
      )}
    </Panel>
  );
}

/** Рецепт целиком: КБЖУ порции, продукты, шаги и «Записать в дневник» одним тапом. */
function RecipeSheet({ recipe, clientId, canLog, onClose, coachLabel, onEdit }: {
  recipe: RecipeView | null; clientId: string; canLog: boolean; onClose: () => void;
  /** рецепт тренера: «От тренера» / «Мои рецепты» */
  coachLabel?: string | null;
  onEdit?: () => void;
}) {
  const qc = useQueryClient();
  const toast = useApp((s) => s.toast);
  const [meal, setMeal] = useState<MealSlot>(() => mealSlotAt(new Date().getHours()));
  const [saving, setSaving] = useState(false);
  const r = recipe;
  async function log() {
    if (!r) return;
    setSaving(true);
    try {
      await api.addNutritionItems(clientId, {
        items: [{ name: r.title.slice(0, 80), grams: 0, kcal: r.n.kcal, protein: r.n.protein, fat: r.n.fat, carbs: r.n.carbs }],
        meal,
        source: 'recipe',
      });
      await qc.invalidateQueries({ queryKey: ['nutrition', clientId] });
      haptics.success();
      toast(`${MEAL_RU[meal]}: ${r.title}, +${r.n.kcal} ккал ✓`);
      onClose();
    } catch (e) {
      toast(errorText(e, 'Не удалось записать'));
    } finally {
      setSaving(false);
    }
  }
  return (
    <Sheet local open={!!r} onClose={onClose} title={r?.title}>
      {r && (
        <>
          <div style={{ fontSize: 13, color: 'var(--text-mute)', marginTop: -6 }}>
            {coachLabel ? `${coachLabel.toLowerCase()} · ` : ''}{r.minutes} мин · {r.servings > 1 ? `на ${pluralRu(r.servings, 'порцию', 'порции', 'порций')}, цифры — на одну` : 'одна порция'}
          </div>
          <div className="recipe-macros">
            <div><b>{r.n.kcal}</b><span>ккал</span></div>
            <div><b>{r.n.protein}</b><span>белки, г</span></div>
            <div><b>{r.n.fat}</b><span>жиры, г</span></div>
            <div><b>{r.n.carbs}</b><span>углеводы, г</span></div>
          </div>
          <h3 className="recipe-h">Продукты</h3>
          <div className="recipe-ingredients">
            {r.items.map(([id, g]) => {
              const line = ingredientLine(id, g);
              return (
                <div key={id}>
                  <span>{line.name}</span>
                  <b>{line.amount}</b>
                </div>
              );
            })}
          </div>
          {r.steps.length > 0 && (
            <>
              <h3 className="recipe-h">Как готовить</h3>
              <ol className="recipe-steps">
                {r.steps.map((s, i) => <li key={i}>{s}</li>)}
              </ol>
            </>
          )}
          {onEdit && (
            <Button full variant="surface" onClick={onEdit} style={{ marginTop: 12 }}>
              <Icon name="edit" size={16} />
              Изменить рецепт
            </Button>
          )}
          {canLog && (
            <div style={{ marginTop: 16 }}>
              <Segmented options={MEAL_ORDER.map((m) => ({ value: m, label: MEAL_RU[m] }))} value={meal} onChange={setMeal} />
              <Button full disabled={saving} onClick={() => void log()} style={{ marginTop: 10, minHeight: 52 }}>
                <Icon name="plus" size={16} strokeWidth={2.4} />
                {saving ? 'Записываю…' : `Записать в дневник · ${r.n.kcal} ккал`}
              </Button>
            </div>
          )}
        </>
      )}
    </Sheet>
  );
}

/**
 * «Мои рецепты» у тренера (из «Я»): свои рецепты списком и «Свой рецепт». Клиенты видят
 * их во вкладке «Питание» → «Рецепты» → «От тренера».
 */
export function CoachRecipesPanel() {
  const close = useOverlay((s) => s.close);
  const pool = useRecipePool();
  const [open, setOpen] = useState<RecipeView | null>(null);
  const [editing, setEditing] = useState<CoachRecipe | 'new' | null>(null);
  return (
    <Panel open onClose={close} title="Мои рецепты" subtitle="клиенты видят их в «Питании»">
      <Button full onClick={() => setEditing('new')}>
        <Icon name="plus" size={16} strokeWidth={2.4} />
        Свой рецепт
      </Button>
      {pool.coach.length ? (
        <div className="recipe-list" style={{ marginTop: 12 }}>
          {pool.coach.map((r, i) => <RecipeRow key={r.id} r={r} first={i === 0} onOpen={() => setOpen(r)} />)}
        </div>
      ) : (
        <div style={{ marginTop: 18, fontSize: 14, color: 'var(--text-mute)', lineHeight: 1.5, textAlign: 'center' }}>
          Добавь рецепт, который советуешь клиентам: продукты с граммами и шаги. Калории и БЖУ посчитаю сам — они сойдутся с дневником.
        </div>
      )}
      {createPortal(
        <RecipeSheet
          recipe={open} clientId="" canLog={false} onClose={() => setOpen(null)} coachLabel="Мои рецепты"
          onEdit={open && pool.raw.has(open.id) ? () => { const r = pool.raw.get(open.id)!; setOpen(null); setEditing(r); } : undefined}
        />,
        document.body,
      )}
      {editing && createPortal(<RecipeEditor recipe={editing === 'new' ? null : editing} onClose={() => setEditing(null)} />, document.body)}
    </Panel>
  );
}
