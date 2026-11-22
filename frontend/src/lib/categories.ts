import { Category, CategoryType } from './types';

export interface CategoryTypeConfig {
  type: CategoryType;
  label: string;
  hint: string;
}

export const CATEGORY_TYPES: readonly CategoryTypeConfig[] = [
  { type: 'focus', label: 'Focus', hint: 'deep work, counts toward focus hours' },
  { type: 'essential', label: 'Essential', hint: 'health, meals, chores, travel' },
  { type: 'leisure', label: 'Leisure', hint: 'chosen downtime: games, shows' },
  { type: 'waste', label: 'Waste', hint: "time you'd rather have back" },
  { type: 'social', label: 'Social', hint: 'friends, family, partner' },
  { type: 'rest', label: 'Rest', hint: 'naps and real rest' },
] as const;

export function activeCategories(cats: Category[]): Category[] {
  return cats.filter((c) => !c.archived);
}

export interface CategoryGroup {
  type: CategoryType;
  label: string;
  categories: Category[];
}

export function groupByType(cats: Category[]): CategoryGroup[] {
  return CATEGORY_TYPES.map((t) => ({
    type: t.type,
    label: t.label,
    categories: cats.filter((c) => c.type === t.type),
  }));
}
