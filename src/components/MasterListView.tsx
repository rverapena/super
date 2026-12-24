import { useMemo, useState } from 'react';
import {
  Camera,
  ChevronDown,
  ChevronUp,
  Pencil,
  Plus,
  Search,
  ShoppingCart,
  Store,
  Trash2,
} from 'lucide-react';
import { PRODUCT_CATEGORIES } from '../types';
import type { MasterProduct, ProductCategory, ShoppingListItem } from '../types';
import { formatCurrency, formatSaleUnit } from '../utils/formatters';
import { normalizeSearchText, resolveProductCategory } from '../utils/categories';
import { NutritionPanel } from './NutritionPanel';

interface MasterListViewProps {
  masterProducts: MasterProduct[];
  shoppingList: ShoppingListItem[];
  currency: string;
  onAddNewManual: () => void;
  onEditProduct: (product: MasterProduct) => void;
  onDeleteProduct: (id: string) => void;
  onAddToShoppingList: (product: MasterProduct) => void;
  onGoToDiscover: (initialTab: 'search' | 'scan') => void;
}

export function MasterListView({
  masterProducts,
  shoppingList,
  currency,
  onAddNewManual,
  onEditProduct,
  onDeleteProduct,
  onAddToShoppingList,
  onGoToDiscover,
}: MasterListViewProps) {
  const [search, setSearch] = useState('');
  const [selectedCategory, setSelectedCategory] = useState<'Todas' | ProductCategory>('Todas');
  const [expandedId, setExpandedId] = useState<string | null>(null);

  const shoppingQtyByMaster = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of shoppingList) {
      if (item.masterProductId && item.status !== 'replaced') {
        map.set(item.masterProductId, (map.get(item.masterProductId) ?? 0) + item.quantityToBuy);
      }
    }
    return map;
  }, [shoppingList]);

  const categoryCounts = useMemo(() => {
    const counts = new Map<ProductCategory, number>();
    for (const p of masterProducts) {
      const family = resolveProductCategory(p.category, p.name);
      counts.set(family, (counts.get(family) ?? 0) + 1);
    }
    return counts;
  }, [masterProducts]);

  const categoriesPresent = useMemo(() => {
    return PRODUCT_CATEGORIES.filter((c) => (categoryCounts.get(c) ?? 0) > 0);
  }, [categoryCounts]);

  const filteredProducts = useMemo(() => {
    const q = normalizeSearchText(search);
    return masterProducts
      .filter((p) => {
        const family = resolveProductCategory(p.category, p.name);
        const matchesCat = selectedCategory === 'Todas' || family === selectedCategory;
        const matchesQuery =
          !q ||
          normalizeSearchText(`${p.name} ${p.supermarket} ${family} ${p.category}`).includes(q);
        return matchesCat && matchesQuery;
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
  }, [masterProducts, selectedCategory, search]);

  return (
    <div className="space-y-5">
      {/* Header card */}
      <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-stone-900 dark:text-zinc-100">
              Lista de productos
            </h1>
            <p className="text-xs text-stone-500 dark:text-zinc-400 mt-0.5 tabular-nums">
              {masterProducts.length} artículos base con formato, precio estimado y lectura nutricional
            </p>
          </div>

          <button
            type="button"
            onClick={onAddNewManual}
            className="min-h-[44px] px-4 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] text-white text-sm font-semibold flex items-center gap-2 whitespace-nowrap transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Nuevo manual</span>
          </button>
        </div>

        {/* Fast entry triggers for local search & camera scan */}
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => onGoToDiscover('search')}
            className="min-h-[52px] px-4 py-3 rounded-xl border border-stone-200 dark:border-[#32363E] bg-stone-50/70 dark:bg-[#272A30] hover:bg-[#EBF5F0] dark:hover:bg-[#1B6B4A]/20 hover:border-[#1B6B4A]/40 dark:hover:border-[#4CD49A]/45 text-left flex items-center gap-3 transition-colors"
          >
            <Store className="w-5 h-5 text-[#1B6B4A] dark:text-[#4CD49A] shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-stone-900 dark:text-zinc-100">Buscar nuevos productos</div>
              <div className="text-xs text-stone-500 dark:text-zinc-400 truncate">Precios, fotos y formatos en línea</div>
            </div>
          </button>

          <button
            type="button"
            onClick={() => onGoToDiscover('scan')}
            className="min-h-[52px] px-4 py-3 rounded-xl border border-stone-200 dark:border-[#32363E] bg-stone-50/70 dark:bg-[#272A30] hover:bg-[#EBF5F0] dark:hover:bg-[#1B6B4A]/20 hover:border-[#1B6B4A]/40 dark:hover:border-[#4CD49A]/45 text-left flex items-center gap-3 transition-colors"
          >
            <Camera className="w-5 h-5 text-[#1B6B4A] dark:text-[#4CD49A] shrink-0" />
            <div className="min-w-0">
              <div className="text-sm font-semibold text-stone-900 dark:text-zinc-100">Escanear con cámara o foto</div>
              <div className="text-xs text-stone-500 dark:text-zinc-400 truncate">Lee empaques, precios y tabla nutricional</div>
            </div>
          </button>
        </div>

        {/* Search & Wrapping Category Capsules (no scroll) */}
        <div className="space-y-3 pt-1">
          <div className="relative">
            <Search className="w-4 h-4 text-stone-400 dark:text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar tu lista de productos..."
              className="w-full h-11 pl-10 pr-4 rounded-full border border-stone-200 dark:border-[#3A3F49] bg-stone-50/60 dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 focus:bg-white dark:focus:bg-[#272A30] focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A] focus:ring-2 focus:ring-[#1B6B4A]/15 dark:focus:ring-[#4CD49A]/20"
            />
          </div>

          <div
            role="group"
            aria-label="Filtrar por categoría"
            className="flex flex-wrap items-center gap-2"
          >
            {(['Todas', ...categoriesPresent] as const).map((cat) => {
              const isActive = selectedCategory === cat;
              const count = cat === 'Todas' ? masterProducts.length : (categoryCounts.get(cat) ?? 0);
              return (
                <button
                  key={cat}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setSelectedCategory(cat)}
                  className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap transition-all duration-150 active:scale-[0.97] ${
                    isActive
                      ? 'bg-[#1B6B4A] dark:bg-[#22855C] text-white border border-[#1B6B4A] dark:border-[#22855C] shadow-sm shadow-[#1B6B4A]/20 dark:shadow-none'
                      : 'bg-white dark:bg-[#1F2125] text-stone-700 dark:text-zinc-300 border border-stone-200 dark:border-[#32363E] hover:border-[#1B6B4A]/45 dark:hover:border-[#4CD49A]/50 hover:bg-[#EBF5F0]/60 dark:hover:bg-[#272A30] hover:text-stone-900 dark:hover:text-zinc-100'
                  }`}
                >
                  <span>{cat}</span>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      isActive ? 'text-white/80' : 'text-stone-400 dark:text-zinc-500'
                    }`}
                  >
                    {count}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {/* Product catalog grid */}
      {filteredProducts.length === 0 ? (
        <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-8 text-center space-y-2">
          <p className="text-sm font-medium text-stone-800 dark:text-zinc-200">No se encontraron productos.</p>
          <p className="text-xs text-stone-500 dark:text-zinc-400">
            Prueba buscando en supermercados locales o escaneando un empaque con la cámara.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {filteredProducts.map((product) => {
            const inCartQty = shoppingQtyByMaster.get(product.id) ?? 0;
            const isExpanded = expandedId === product.id;

            return (
              <article
                key={product.id}
                className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-4 flex flex-col justify-between gap-3"
              >
                <div className="space-y-2.5">
                  <div className="flex items-start gap-3">
                    {product.imagePreview && (
                      <img
                        src={product.imagePreview}
                        alt={product.name}
                        referrerPolicy="no-referrer"
                        className="w-14 h-14 rounded-xl object-cover border border-stone-200 dark:border-[#32363E] shrink-0"
                      />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-start justify-between gap-2">
                        <h3 className="text-[15px] font-semibold text-stone-900 dark:text-zinc-100 leading-snug">
                          {product.name}
                        </h3>
                        <span className="font-mono text-[15px] font-bold text-stone-900 dark:text-zinc-100 tabular-nums shrink-0">
                          {formatCurrency(product.estimatedPrice, currency)}
                        </span>
                      </div>

                      <div className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs text-stone-500 dark:text-zinc-400">
                        <span className="font-medium text-stone-700 dark:text-zinc-300">
                          {formatSaleUnit(product.formatQuantity, product.unit)}
                        </span>
                        <span aria-hidden="true">·</span>
                        <span>{product.category}</span>
                        <span aria-hidden="true">·</span>
                        <span>{product.supermarket}</span>
                      </div>
                    </div>
                  </div>

                  {/* Compact nutritional strip */}
                  <div className="pt-2 border-t border-stone-100 dark:border-[#292C33]">
                    {isExpanded ? (
                      <NutritionPanel nutrition={product.nutrition} />
                    ) : (
                      <NutritionPanel nutrition={product.nutrition} compact />
                    )}
                  </div>
                </div>

                {/* Card actions */}
                <div className="pt-2 border-t border-stone-100 dark:border-[#292C33] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onAddToShoppingList(product)}
                    className={`min-h-[42px] px-3.5 rounded-xl text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                      inCartQty > 0
                        ? 'bg-[#EBF5F0] dark:bg-[#1B6B4A]/25 text-[#1B6B4A] dark:text-[#6EE7B7] hover:bg-[#1B6B4A] dark:hover:bg-[#22855C] hover:text-white dark:hover:text-white'
                        : 'bg-stone-900 dark:bg-[#2E3239] text-white hover:bg-[#1B6B4A] dark:hover:bg-[#22855C]'
                    }`}
                  >
                    <ShoppingCart className="w-3.5 h-3.5" />
                    <span>{inCartQty > 0 ? `En lista (${inCartQty}) +1` : 'Agregar a compras'}</span>
                  </button>

                  <div className="flex items-center gap-1">
                    {product.nutrition && (
                      <button
                        type="button"
                        onClick={() => setExpandedId(isExpanded ? null : product.id)}
                        className="min-h-[42px] px-2.5 rounded-xl text-xs font-medium text-stone-600 dark:text-zinc-400 hover:bg-stone-100 dark:hover:bg-[#272A30] flex items-center gap-1 whitespace-nowrap"
                      >
                        <span>{isExpanded ? 'Ocultar' : 'Detalle'}</span>
                        {isExpanded ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    )}

                    <button
                      type="button"
                      onClick={() => onEditProduct(product)}
                      aria-label={`Editar ${product.name}`}
                      className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-stone-500 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-zinc-100 hover:bg-stone-100 dark:hover:bg-[#272A30] transition-colors"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>

                    <button
                      type="button"
                      onClick={() => onDeleteProduct(product.id)}
                      aria-label={`Eliminar ${product.name}`}
                      className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl text-stone-400 dark:text-zinc-500 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      )}
    </div>
  );
}
