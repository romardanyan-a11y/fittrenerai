/**
 * Рецепты: калории и БЖУ порции из граммов продуктов, метки и подбор «что съесть сейчас».
 * Данные — domain/recipe-data.ts; здесь только расчёт, его проверяют тесты.
 */
import { INGREDIENTS, RECIPES, type Recipe, type RecipeMeal, type IngredientId } from './recipe-data.js';
import type { NutritionGoal } from './nutrition.js';

export interface RecipeNutrition {
  /** на одну порцию */
  kcal: number;
  protein: number;
  fat: number;
  carbs: number;
  /** вес порции, г */
  grams: number;
}

export function recipeNutrition(r: Pick<Recipe, 'items' | 'servings'>): RecipeNutrition {
  let kcal = 0, protein = 0, fat = 0, carbs = 0, grams = 0;
  for (const [id, g] of r.items) {
    const ing = INGREDIENTS[id as IngredientId];
    if (!ing) continue;
    kcal += (ing.kcal * g) / 100;
    protein += (ing.protein * g) / 100;
    fat += (ing.fat * g) / 100;
    carbs += (ing.carbs * g) / 100;
    grams += g;
  }
  const s = Math.max(1, r.servings);
  return {
    kcal: Math.round(kcal / s),
    protein: Math.round(protein / s),
    fat: Math.round(fat / s),
    carbs: Math.round(carbs / s),
    // крупы и макароны в граммах сухие, а порция — готовая: вес порции — по продуктам, без воды
    grams: Math.round(grams / s),
  };
}

/** Много белка: белок даёт не меньше 30 % калорий порции и сам по себе ощутим. */
export function isHighProtein(n: RecipeNutrition, meal?: RecipeMeal): boolean {
  if (n.kcal <= 0) return false;
  return (n.protein * 4) / n.kcal >= 0.3 && n.protein >= (meal === 'snack' ? 15 : 20);
}

export const isQuick = (r: Pick<Recipe, 'minutes'>) => r.minutes <= 15;

/**
 * Под цель: похудение — порция до 500 ккал и белок не меньше четверти калорий; набор —
 * калорийнее 450 и белка от 25 г (перекусы — от 300 и 15 г); поддержание — белок от 20 %.
 */
export function fitsGoal(n: RecipeNutrition, goal: NutritionGoal, meal?: RecipeMeal): boolean {
  const share = n.kcal > 0 ? (n.protein * 4) / n.kcal : 0;
  const snack = meal === 'snack';
  if (goal === 'loss') return n.kcal <= (snack ? 300 : 500) && share >= 0.25;
  if (goal === 'gain') return n.kcal >= (snack ? 300 : 450) && n.protein >= (snack ? 15 : 25);
  return share >= 0.2;
}

export interface RecipeView extends Recipe {
  n: RecipeNutrition;
  highProtein: boolean;
  quick: boolean;
}

/** Рецепт → вид с КБЖУ порции и метками (и встроенный, и рецепт тренера). */
export function toRecipeView(r: Recipe): RecipeView {
  const n = recipeNutrition(r);
  return { ...r, n, highProtein: isHighProtein(n, r.meals[0]), quick: isQuick(r) };
}

let cache: RecipeView[] | null = null;
export function allRecipes(): RecipeView[] {
  cache ??= RECIPES.map(toRecipeView);
  return cache;
}

const norm = (s: string) => s.toLowerCase().replace(/ё/g, 'е').trim();

export interface RecipeFilter {
  query?: string;
  meal?: RecipeMeal | null;
  highProtein?: boolean;
  quick?: boolean;
  goal?: NutritionGoal | null;
}

/** Поиск по названию и продуктам («курица», «творог», «без духовки» не ищем — только слова). */
export function filterRecipes(f: RecipeFilter, list: RecipeView[] = allRecipes()): RecipeView[] {
  const words = norm(f.query ?? '').split(/\s+/).filter(Boolean);
  return list.filter((r) => {
    if (f.meal && !r.meals.includes(f.meal)) return false;
    if (f.highProtein && !r.highProtein) return false;
    if (f.quick && !r.quick) return false;
    if (f.goal && !fitsGoal(r.n, f.goal, f.meal ?? r.meals[0])) return false;
    if (!words.length) return true;
    const hay = norm(`${r.title} ${r.items.map(([id]) => INGREDIENTS[id as IngredientId]?.name ?? '').join(' ')}`);
    // «курица» находит «куриная грудка»: сравниваем по началу слова без окончания
    return words.every((w) => hay.includes(w.length > 4 ? w.slice(0, -1) : w));
  });
}

/**
 * Что съесть сейчас: рецепты текущего приёма, которые влезают в остаток калорий, — сначала
 * те, что лучше закрывают остаток белка. Остатка нет — лёгкие и белковые перекусы.
 */
export function suggestRecipes(opts: { meal: RecipeMeal; kcalLeft: number; proteinLeft: number; goal?: NutritionGoal | null; count?: number; list?: RecipeView[] }): RecipeView[] {
  const count = opts.count ?? 3;
  const room = Math.max(0, opts.kcalLeft);
  // list — свой набор (встроенные + рецепты тренера)
  const everything = opts.list ?? allRecipes();
  const pool = everything.filter((r) => r.meals.includes(opts.meal));
  const fitting = pool.filter((r) => r.n.kcal <= Math.max(room, 150) * 1.1);
  // своего приёма в остаток не влезает — самое лёгкое из любых (кефир, яйца, творог)
  const light = [...everything].sort((a, b) => a.n.kcal - b.n.kcal);
  const base = fitting.length >= count ? fitting : light.filter((r) => r.n.kcal <= Math.max(room, 180) * 1.2).concat(light).slice(0, Math.max(count, 6));
  const want = Math.max(0, opts.proteinLeft);
  return [...base]
    .map((r) => {
      // белок к месту: закрыть остаток, но не перебрать; калории — ближе к трети остатка
      const proteinFit = want > 0 ? Math.min(r.n.protein, want) / Math.max(want, 1) : r.highProtein ? 0.5 : 0;
      const kcalFit = room > 0 ? 1 - Math.min(1, Math.abs(r.n.kcal - room * 0.5) / Math.max(room, 1)) : 0;
      const goalBonus = opts.goal && fitsGoal(r.n, opts.goal, opts.meal) ? 0.3 : 0;
      return { r, score: proteinFit * 1.2 + kcalFit + goalBonus };
    })
    .sort((a, b) => b.score - a.score)
    .slice(0, count)
    .map((x) => x.r);
}

/** «2 яйца (110 г)», «Овсяные хлопья — 60 г» — продукт для списка ингредиентов. */
export function ingredientLine(id: string, grams: number): { name: string; amount: string } {
  const ing = INGREDIENTS[id as IngredientId];
  if (!ing) return { name: id, amount: `${grams} г` };
  const p = 'piece' in ing ? ing.piece : undefined;
  if (p) {
    const n = Math.round((grams / p.grams) * 2) / 2;
    if (n >= 0.5 && Math.abs(n * p.grams - grams) <= p.grams * 0.25) {
      const whole = Number.isInteger(n) ? n : null;
      const word = whole == null ? p.few : whole % 10 === 1 && whole % 100 !== 11 ? p.one : [2, 3, 4].includes(whole % 10) && ![12, 13, 14].includes(whole % 100) ? p.few : p.many;
      return { name: ing.name, amount: `${String(n).replace('.', ',')} ${word} · ${grams} г` };
    }
  }
  return { name: ing.name, amount: `${grams} г` };
}
