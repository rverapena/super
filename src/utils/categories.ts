import { PRODUCT_CATEGORIES } from '../types';
import type { ProductCategory } from '../types';

export function normalizeSearchText(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const FIAMBRERIA_KEYWORDS =
  /\b(jamon|jamón|salame|salami|mortadela|cecina|cecinas|vienesa|vienesas|salchicha|salchichas|chorizo|longaniza|pate|paté|fiambre|tocino|bacon|pastrami|peperoni|pepperoni|salchichon|salchichón|arrollado|lomo kassler|lomo ahumado|queso laminado|queso gauda laminado|queso mantecoso laminado)\b/i;

const CANONICAL_BY_NORMALIZED = new Map<string, ProductCategory>(
  PRODUCT_CATEGORIES.map((category) => [normalizeSearchText(category), category])
);

/**
 * Resolves any stored or AI-returned category (including legacy categories
 * like "Despensa", "Carnes y Proteínas", "Limpieza y Hogar", "Frutas y Verduras",
 * "Congelados") into one of the 8 canonical product families.
 */
export function resolveProductCategory(
  rawCategory?: string | null,
  itemName?: string
): ProductCategory {
  const normalized = rawCategory ? normalizeSearchText(rawCategory) : '';
  const direct = CANONICAL_BY_NORMALIZED.get(normalized);
  if (direct) {
    // Allow deli/fiambrería items stored previously as generic "Carnes" if needed?
    // Keep explicit canonical values intact.
    return direct;
  }

  if (normalized === 'despensa' || normalized.includes('abarrote')) {
    return 'Abarrotes';
  }
  if (
    normalized === 'limpieza y hogar' ||
    normalized.includes('aseo') ||
    normalized.includes('limpieza')
  ) {
    return 'Aseo del hogar';
  }
  if (normalized === 'carnes y proteinas' || normalized.includes('carne')) {
    if (itemName && FIAMBRERIA_KEYWORDS.test(normalizeSearchText(itemName))) {
      return 'Fiambrería';
    }
    return 'Carnes';
  }
  if (normalized.includes('fiambre') || normalized.includes('cecina') || normalized.includes('embutido')) {
    return 'Fiambrería';
  }
  if (normalized.includes('lacteo')) {
    return 'Lácteos';
  }
  if (normalized.includes('bebida')) {
    return 'Bebidas';
  }
  if (normalized.includes('panaderia') || normalized.includes('pan')) {
    return 'Panadería';
  }
  if (
    normalized === 'frutas y verduras' ||
    normalized.includes('fruta') ||
    normalized.includes('verdura') ||
    normalized.includes('vegetal')
  ) {
    return 'Frutas y verduras';
  }
  if (normalized === 'congelados' || normalized === 'otros') {
    return 'Otros';
  }

  return 'Otros';
}

export const CATEGORY_ACCENT: Record<
  ProductCategory,
  { dot: string; badge: string }
> = {
  'Frutas y verduras': {
    dot: 'bg-lime-500 dark:bg-lime-400',
    badge: 'bg-lime-50 text-lime-800 dark:bg-lime-950/40 dark:text-lime-300',
  },
  Carnes: {
    dot: 'bg-rose-500 dark:bg-rose-400',
    badge: 'bg-rose-50 text-rose-800 dark:bg-rose-950/40 dark:text-rose-300',
  },
  Lácteos: {
    dot: 'bg-sky-500 dark:bg-sky-400',
    badge: 'bg-sky-50 text-sky-800 dark:bg-sky-950/40 dark:text-sky-300',
  },
  'Aseo del hogar': {
    dot: 'bg-teal-500 dark:bg-teal-400',
    badge: 'bg-teal-50 text-teal-800 dark:bg-teal-950/40 dark:text-teal-300',
  },
  Bebidas: {
    dot: 'bg-indigo-500 dark:bg-indigo-400',
    badge: 'bg-indigo-50 text-indigo-800 dark:bg-indigo-950/40 dark:text-indigo-300',
  },
  Panadería: {
    dot: 'bg-amber-500 dark:bg-amber-400',
    badge: 'bg-amber-50 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300',
  },
  Fiambrería: {
    dot: 'bg-orange-500 dark:bg-orange-400',
    badge: 'bg-orange-50 text-orange-800 dark:bg-orange-950/40 dark:text-orange-300',
  },
  Abarrotes: {
    dot: 'bg-emerald-600 dark:bg-emerald-400',
    badge: 'bg-emerald-50 text-emerald-800 dark:bg-emerald-950/40 dark:text-emerald-300',
  },
  Otros: {
    dot: 'bg-stone-400 dark:bg-zinc-400',
    badge: 'bg-stone-100 text-stone-700 dark:bg-zinc-800 dark:text-zinc-300',
  },
};
