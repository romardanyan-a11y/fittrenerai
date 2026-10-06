import { describe, it, expect } from 'vitest';
import { RECIPES, INGREDIENTS } from './recipe-data.js';
import { allRecipes, recipeNutrition, filterRecipes, suggestRecipes, ingredientLine, isHighProtein } from './recipes.js';

describe('рецепты', () => {
  it('у каждого рецепта продукты из таблицы, шаги и разумная порция', () => {
    expect(RECIPES.length).toBeGreaterThanOrEqual(50);
    const ids = new Set<string>();
    for (const r of RECIPES) {
      expect(ids.has(r.id)).toBe(false);
      ids.add(r.id);
      for (const [id] of r.items) expect(INGREDIENTS).toHaveProperty(id);
      expect(r.steps.length).toBeGreaterThan(0);
      const n = recipeNutrition(r);
      expect(n.kcal).toBeGreaterThan(60);
      expect(n.kcal).toBeLessThan(950);
    }
  });
  it('калории — из граммов продуктов на порцию', () => {
    // 200 г творога 5 % + 100 г ягод + 10 г мёда = 242 + 45 + 33 ≈ 320 ккал
    expect(recipeNutrition({ items: [['cottage5', 200], ['berries', 100], ['honey', 10]], servings: 1 }).kcal).toBe(320);
    expect(recipeNutrition({ items: [['cottage5', 400]], servings: 2 }).protein).toBe(34);
  });
  it('много белка — по доле белка в калориях', () => {
    expect(isHighProtein({ kcal: 300, protein: 30, fat: 5, carbs: 20, grams: 300 })).toBe(true);
    expect(isHighProtein({ kcal: 500, protein: 15, fat: 15, carbs: 70, grams: 300 })).toBe(false);
  });
  it('поиск по названию и продуктам, фильтры', () => {
    expect(filterRecipes({ query: 'сырники' }).map((r) => r.id)).toContain('syrniki-oven');
    expect(filterRecipes({ query: 'курица' }).length).toBeGreaterThan(5);
    expect(filterRecipes({ meal: 'snack', quick: true }).every((r) => r.meals.includes('snack') && r.minutes <= 15)).toBe(true);
    expect(filterRecipes({ highProtein: true }).every((r) => r.highProtein)).toBe(true);
  });
  it('что съесть: влезает в остаток калорий', () => {
    const s = suggestRecipes({ meal: 'dinner', kcalLeft: 450, proteinLeft: 40 });
    expect(s.length).toBe(3);
    expect(s.every((r) => r.n.kcal <= 495)).toBe(true);
  });
  it('что съесть: калорий почти не осталось — самое лёгкое', () => {
    const s = suggestRecipes({ meal: 'lunch', kcalLeft: 120, proteinLeft: 14 });
    expect(s.every((r) => r.n.kcal <= 220)).toBe(true);
  });
  it('штучные продукты — штуками', () => {
    expect(ingredientLine('egg', 110).amount).toBe('2 яйца · 110 г');
    expect(ingredientLine('egg', 165).amount).toBe('3 яйца · 165 г');
    expect(ingredientLine('oats', 60).amount).toBe('60 г');
  });
  it('таблица порций для глаза', () => {
    expect(allRecipes().length).toBe(RECIPES.length);
  });
});
