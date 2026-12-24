import { useId, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowLeftRight,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ChevronsDownUp,
  ChevronsUpDown,
  Eye,
  ListPlus,
  Loader2,
  Minus,
  Pencil,
  Plus,
  Receipt,
  RotateCcw,
  Save,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { PRODUCT_CATEGORIES } from '../types';
import type {
  MasterProduct,
  NutritionInfo,
  ProductCategory,
  ReplacementDetails,
  ShoppingItemStatus,
  ShoppingListItem,
  ShoppingTrip,
  StorePreferences,
  UnitOfMeasure,
} from '../types';
import {
  CATEGORY_ACCENT,
  normalizeSearchText,
  resolveProductCategory,
} from '../utils/categories';
import {
  computeTripTotals,
  formatCurrency,
  formatPlannedDate,
  formatSaleUnit,
  getTripStatus,
} from '../utils/formatters';
import { NutritionPanel } from './NutritionPanel';
import {
  AddFromMasterSheet,
  EditPriceSheet,
  QuickAddShoppingItemSheet,
  ReplaceItemSheet,
} from './ShoppingItemSheets';
import { ScanProductToTripSheet } from './ScanProductToTripSheet';
import type { ScannedItemToTripPayload } from './ScanProductToTripSheet';
import { ReceiptSheet } from './ReceiptSheet';
import { TripFormSheet } from './ShoppingTripsOverview';

interface ShoppingListViewProps {
  trip: ShoppingTrip;
  masterProducts: MasterProduct[];
  preferences: StorePreferences;
  onBackToOverview: () => void;
  onUpdateTripMeta: (data: { title: string; plannedDate: string; supermarket: string }) => void;
  onToggleTripCompleted: () => void;
  onTogglePurchased: (id: string) => void;
  onReplaceItem: (
    id: string,
    replacement: ReplacementDetails,
    newUnitPrice: number,
    replacementNutrition?: NutritionInfo | null,
    replacementCategory?: ProductCategory
  ) => void;
  onClearReplacement: (id: string) => void;
  onUpdatePrice: (id: string, newUnitPrice: number, syncMaster: boolean) => void;
  onUpdateQuantity: (id: string, delta: number) => void;
  onRemoveItem: (id: string) => void;
  onAddFromMaster: (product: MasterProduct) => void;
  onAddCustomItem: (data: {
    name: string;
    category: ProductCategory;
    formatQuantity: number;
    unit: UnitOfMeasure;
    quantityToBuy: number;
    estimatedPrice: number;
    supermarket: string;
  }) => void;
  onAddScannedItem: (data: ScannedItemToTripPayload) => Promise<boolean>;
  onDecrementMasterInList: (masterId: string) => void;
  onResetCompleted: () => void;
  onClearCompleted: () => void;
  onLoadAllMaster: () => void;
  hasUnsavedChanges: boolean;
  isSavingChanges: boolean;
  onSaveChanges: () => void;
  onSaveReceiptImage: (tripId: string, receiptImage: string | null) => Promise<boolean>;
  onApplyReceiptCorrections: (
    tripId: string,
    updatedItems: ShoppingListItem[],
    newReceiptImage?: string | null
  ) => Promise<boolean>;
}

type FilterTab = 'all' | ShoppingItemStatus;

export function ShoppingListView({
  trip,
  masterProducts,
  preferences,
  onBackToOverview,
  onUpdateTripMeta,
  onToggleTripCompleted,
  onTogglePurchased,
  onReplaceItem,
  onClearReplacement,
  onUpdatePrice,
  onUpdateQuantity,
  onRemoveItem,
  onAddFromMaster,
  onAddCustomItem,
  onAddScannedItem,
  onDecrementMasterInList,
  onResetCompleted,
  onClearCompleted,
  onLoadAllMaster,
  hasUnsavedChanges,
  isSavingChanges,
  onSaveChanges,
  onSaveReceiptImage,
  onApplyReceiptCorrections,
}: ShoppingListViewProps) {
  const shoppingList = trip.items;
  const currency = preferences.currency;
  const tripStatus = getTripStatus(trip);
  const isTripCompleted = tripStatus === 'completed';

  const [filter, setFilter] = useState<FilterTab>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedFamily, setSelectedFamily] = useState<'Todas' | ProductCategory>('Todas');
  const [collapsedFamilies, setCollapsedFamilies] = useState<Set<ProductCategory>>(() => new Set());
  const [expandedNutritionId, setExpandedNutritionId] = useState<string | null>(null);
  const [replacingItem, setReplacingItem] = useState<ShoppingListItem | null>(null);
  const [editingPriceItem, setEditingPriceItem] = useState<ShoppingListItem | null>(null);
  const [showAddFromMaster, setShowAddFromMaster] = useState(false);
  const [showQuickAddCustom, setShowQuickAddCustom] = useState(false);
  const [showCameraScan, setShowCameraScan] = useState(false);
  const [showReceiptSheet, setShowReceiptSheet] = useState(false);
  const [editingTripMeta, setEditingTripMeta] = useState(false);

  const searchInputId = useId();
  const searchInputRef = useRef<HTMLInputElement>(null);

  const stats = useMemo(() => {
    const totals = computeTripTotals(trip);
    let adjustedPriceCount = 0;
    let addedExtraCount = 0;
    let priceDiffTotal = 0;
    for (const item of trip.items) {
      if (item.unitPrice !== item.estimatedPrice) {
        adjustedPriceCount += 1;
        priceDiffTotal += (item.unitPrice - item.estimatedPrice) * item.quantityToBuy;
      }
      if (item.masterProductId === null) {
        addedExtraCount += 1;
      }
    }
    return {
      totalEstimated: totals.totalPlanned,
      totalInCart: totals.totalSpent,
      pendingCount: totals.pendingCount,
      purchasedCount: totals.purchasedCount,
      replacedCount: totals.replacedCount,
      doneCount: totals.doneCount,
      progressPct: totals.progressPct,
      adjustedPriceCount,
      addedExtraCount,
      priceDiffTotal,
    };
  }, [trip]);

  const normalizedQuery = useMemo(() => normalizeSearchText(searchQuery), [searchQuery]);

  const statusAndSearchItems = useMemo(() => {
    const getActiveTitle = (item: ShoppingListItem) =>
      item.status === 'replaced' && item.replacement ? item.replacement.name : item.name;
    const base =
      filter === 'all' ? [...shoppingList] : shoppingList.filter((item) => item.status === filter);

    const matched = normalizedQuery
      ? base.filter((item) => {
          const activeTitle = getActiveTitle(item);
          const family = resolveProductCategory(item.category, activeTitle);
          const haystack = normalizeSearchText(
            `${activeTitle} ${item.name} ${item.supermarket} ${family} ${item.category}`
          );
          return haystack.includes(normalizedQuery);
        })
      : base;

    const order = { pending: 0, replaced: 1, purchased: 2 };
    return matched.sort((a, b) => {
      if (filter === 'all' && order[a.status] !== order[b.status]) {
        return order[a.status] - order[b.status];
      }
      return getActiveTitle(a).localeCompare(getActiveTitle(b), 'es', { sensitivity: 'base' });
    });
  }, [shoppingList, filter, normalizedQuery]);

  const familyCounts = useMemo(() => {
    const counts = new Map<ProductCategory, number>();
    for (const item of statusAndSearchItems) {
      const activeTitle =
        item.status === 'replaced' && item.replacement ? item.replacement.name : item.name;
      const family = resolveProductCategory(item.category, activeTitle);
      counts.set(family, (counts.get(family) ?? 0) + 1);
    }
    return counts;
  }, [statusAndSearchItems]);

  const visibleFamilyChips = useMemo(
    () =>
      PRODUCT_CATEGORIES.filter(
        (family) => (familyCounts.get(family) ?? 0) > 0 || selectedFamily === family
      ),
    [familyCounts, selectedFamily]
  );

  const groupedItems = useMemo(() => {
    const buckets = new Map<ProductCategory, ShoppingListItem[]>();
    for (const item of statusAndSearchItems) {
      const activeTitle =
        item.status === 'replaced' && item.replacement ? item.replacement.name : item.name;
      const family = resolveProductCategory(item.category, activeTitle);
      if (selectedFamily !== 'Todas' && family !== selectedFamily) continue;
      const list = buckets.get(family);
      if (list) {
        list.push(item);
      } else {
        buckets.set(family, [item]);
      }
    }

    return PRODUCT_CATEGORIES.filter((family) => buckets.has(family)).map((family) => {
      const items = buckets.get(family)!;
      let doneCount = 0;
      let totalAmount = 0;
      for (const item of items) {
        if (item.status === 'purchased' || item.status === 'replaced') {
          doneCount += 1;
        }
        totalAmount += item.unitPrice * item.quantityToBuy;
      }
      return {
        family,
        items,
        doneCount,
        totalAmount,
      };
    });
  }, [statusAndSearchItems, selectedFamily]);

  const filteredItemsCount = useMemo(
    () => groupedItems.reduce((sum, group) => sum + group.items.length, 0),
    [groupedItems]
  );

  const forceExpandGroups = normalizedQuery.length > 0 || selectedFamily !== 'Todas';

  const allVisibleExpanded = useMemo(() => {
    if (forceExpandGroups) return true;
    return groupedItems.every((group) => !collapsedFamilies.has(group.family));
  }, [forceExpandGroups, groupedItems, collapsedFamilies]);

  const handleToggleAllGroups = () => {
    if (allVisibleExpanded) {
      setCollapsedFamilies(new Set(groupedItems.map((group) => group.family)));
    } else {
      setCollapsedFamilies(new Set());
    }
  };

  const handleToggleFamilyGroup = (family: ProductCategory, isOpen: boolean) => {
    if (forceExpandGroups) return;
    setCollapsedFamilies((prev) => {
      const next = new Set(prev);
      if (isOpen) {
        next.delete(family);
      } else {
        next.add(family);
      }
      return next;
    });
  };

  const hasActiveFilters =
    normalizedQuery.length > 0 || selectedFamily !== 'Todas' || filter !== 'all';

  const clearAllFilters = () => {
    setSearchQuery('');
    setSelectedFamily('Todas');
    setFilter('all');
  };

  const sortedMasterProducts = useMemo(
    () =>
      [...masterProducts].sort((a, b) =>
        a.name.localeCompare(b.name, 'es', { sensitivity: 'base' })
      ),
    [masterProducts]
  );

  const masterQtyMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of shoppingList) {
      if (item.masterProductId && item.status !== 'replaced') {
        map.set(item.masterProductId, (map.get(item.masterProductId) ?? 0) + item.quantityToBuy);
      }
    }
    return map;
  }, [shoppingList]);

  return (
    <div className="space-y-5">
      {/* Top back bar to Trips Overview */}
      <div className="flex items-center justify-between gap-3">
        <button
          type="button"
          onClick={onBackToOverview}
          className="min-h-[44px] -ml-2 px-2.5 rounded-xl text-sm font-semibold text-stone-700 dark:text-zinc-300 hover:text-stone-900 dark:hover:text-zinc-100 hover:bg-stone-200/60 dark:hover:bg-[#272A30] inline-flex items-center gap-1.5 transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>Todas las compras</span>
        </button>

        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onSaveChanges}
            disabled={!hasUnsavedChanges || isSavingChanges}
            aria-busy={isSavingChanges}
            title={
              isSavingChanges
                ? 'Grabando cambios en BigQuery...'
                : hasUnsavedChanges
                  ? 'Grabar cambios pendientes en BigQuery'
                  : 'Sin cambios pendientes por grabar'
            }
            className={`min-h-[40px] px-3.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors whitespace-nowrap ${
              hasUnsavedChanges || isSavingChanges
                ? 'bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] text-white border-transparent shadow-sm active:scale-[0.98] disabled:opacity-60 disabled:cursor-not-allowed'
                : 'bg-white dark:bg-[#1F2125] text-stone-400 dark:text-zinc-500 border-stone-200 dark:border-[#32363E] cursor-not-allowed'
            }`}
          >
            {isSavingChanges ? (
              <Loader2 className="w-3.5 h-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="w-3.5 h-3.5" aria-hidden="true" />
            )}
            <span>{isSavingChanges ? 'Grabando...' : 'Grabar cambios'}</span>
            {hasUnsavedChanges && !isSavingChanges && (
              <span aria-hidden="true" className="h-2 w-2 rounded-full bg-amber-400 animate-pulse" />
            )}
          </button>

          <button
            type="button"
            onClick={() => setShowReceiptSheet(true)}
            className={`min-h-[40px] px-3.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors whitespace-nowrap ${
              trip.receiptImage
                ? 'bg-[#EBF5F0] dark:bg-[#1B6B4A]/25 text-[#1B6B4A] dark:text-[#6EE7B7] border-[#1B6B4A]/30 dark:border-[#4CD49A]/35 hover:bg-white dark:hover:bg-[#272A30]'
                : 'bg-white dark:bg-[#1F2125] text-stone-700 dark:text-zinc-300 border-stone-200 dark:border-[#32363E] hover:border-[#1B6B4A] dark:hover:border-[#4CD49A] hover:text-[#1B6B4A] dark:hover:text-[#4CD49A]'
            }`}
          >
            {trip.receiptImage ? (
              <>
                <Eye className="w-3.5 h-3.5" />
                <span>Ver boleta</span>
              </>
            ) : (
              <>
                <Receipt className="w-3.5 h-3.5" />
                <span>Subir boleta</span>
              </>
            )}
          </button>

          <button
            type="button"
            onClick={onToggleTripCompleted}
            className={`min-h-[40px] px-3.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border transition-colors whitespace-nowrap ${
              isTripCompleted
                ? 'bg-[#EBF5F0] dark:bg-[#1B6B4A]/25 text-[#1B6B4A] dark:text-[#6EE7B7] border-[#1B6B4A]/30 dark:border-[#4CD49A]/35 hover:bg-white dark:hover:bg-[#272A30]'
                : 'bg-white dark:bg-[#1F2125] text-stone-700 dark:text-zinc-300 border-stone-200 dark:border-[#32363E] hover:border-[#1B6B4A] dark:hover:border-[#4CD49A] hover:text-[#1B6B4A] dark:hover:text-[#4CD49A]'
            }`}
          >
            <CheckCircle2 className="w-3.5 h-3.5" />
            <span>{isTripCompleted ? 'Realizada · Reabrir' : 'Finalizar compra'}</span>
          </button>
        </div>
      </div>

      {/* Header & Summary Strip */}
      <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-4 sm:p-5">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="space-y-1 min-w-0">
            <button
              type="button"
              onClick={() => setEditingTripMeta(true)}
              className="inline-flex items-center gap-1.5 text-xs font-semibold text-[#1B6B4A] dark:text-[#4CD49A] hover:underline"
            >
              <Calendar className="w-3.5 h-3.5" />
              <span>{formatPlannedDate(trip.plannedDate)}</span>
              <span aria-hidden="true" className="text-stone-300 dark:text-zinc-600">·</span>
              <span className="text-stone-600 dark:text-zinc-400 font-normal">{trip.supermarket}</span>
              <Pencil className="w-3 h-3 text-stone-400 dark:text-zinc-500" />
            </button>

            <h1 className="font-display text-2xl font-bold tracking-tight text-stone-900 dark:text-zinc-100">
              {trip.title}
            </h1>
            <p className="text-xs text-stone-500 dark:text-zinc-400 tabular-nums">
              {stats.doneCount} de {shoppingList.length} resueltos · {stats.purchasedCount} comprados ·{' '}
              {stats.replacedCount} reemplazados
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowCameraScan(true)}
              className="min-h-[44px] px-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] hover:bg-stone-50 dark:hover:bg-[#32363E] text-stone-800 dark:text-zinc-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Camera className="w-4 h-4 text-[#1B6B4A] dark:text-[#4CD49A]" />
              <span>Leer con cámara</span>
            </button>
            <button
              type="button"
              onClick={() => setShowQuickAddCustom(true)}
              className="min-h-[44px] px-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] hover:bg-stone-50 dark:hover:bg-[#32363E] text-stone-800 dark:text-zinc-200 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
            >
              <Plus className="w-4 h-4 text-[#1B6B4A] dark:text-[#4CD49A]" />
              <span>Artículo rápido</span>
            </button>
            <button
              type="button"
              onClick={() => setShowAddFromMaster(true)}
              className="min-h-[44px] px-4 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] text-white text-sm font-semibold flex items-center gap-2 whitespace-nowrap transition-colors active:scale-[0.98]"
            >
              <ListPlus className="w-4 h-4" />
              <span>Agregar productos</span>
            </button>
          </div>
        </div>

        {/* Budget totals + progress bar */}
        <div className="mt-4 pt-4 border-t border-stone-100 dark:border-[#292C33] grid grid-cols-2 sm:grid-cols-3 gap-4 items-end">
          <div>
            <div className="text-xs text-stone-500 dark:text-zinc-400">En carrito</div>
            <div className="font-mono text-xl sm:text-2xl font-bold text-[#1B6B4A] dark:text-[#4CD49A] tabular-nums">
              {formatCurrency(stats.totalInCart, currency)}
            </div>
          </div>
          <div>
            <div className="text-xs text-stone-500 dark:text-zinc-400">Total lista</div>
            <div className="font-mono text-xl sm:text-2xl font-semibold text-stone-900 dark:text-zinc-100 tabular-nums">
              {formatCurrency(stats.totalEstimated, currency)}
            </div>
          </div>
          <div className="col-span-2 sm:col-span-1">
            <div className="flex items-center justify-between text-xs text-stone-500 dark:text-zinc-400 mb-1.5 tabular-nums">
              <span>Avance</span>
              <span className="font-mono font-medium text-stone-800 dark:text-zinc-200">{stats.progressPct}%</span>
            </div>
            <div className="h-2 w-full rounded-full bg-stone-100 dark:bg-[#2C3038] overflow-hidden">
              <div
                className="h-full bg-[#1B6B4A] dark:bg-[#2EA372] rounded-full transition-all duration-200"
                style={{ width: `${stats.progressPct}%` }}
              />
            </div>
          </div>
        </div>

        {(trip.receiptImage || stats.adjustedPriceCount > 0 || stats.addedExtraCount > 0) && (
          <div className="mt-3 pt-3 border-t border-stone-100 dark:border-[#292C33] flex flex-wrap items-center gap-2 text-xs">
            {trip.receiptImage && (
              <button
                type="button"
                onClick={() => setShowReceiptSheet(true)}
                className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#EBF5F0] dark:bg-[#1B6B4A]/25 text-[#1B6B4A] dark:text-[#6EE7B7] font-semibold hover:bg-[#d8ede2] dark:hover:bg-[#1B6B4A]/40 transition-colors"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Boleta guardada · Ver imagen</span>
              </button>
            )}
            {stats.adjustedPriceCount > 0 && (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg font-semibold font-mono tabular-nums ${
                  stats.priceDiffTotal <= 0
                    ? 'bg-[#EBF5F0] dark:bg-[#1B6B4A]/25 text-[#1B6B4A] dark:text-[#6EE7B7]'
                    : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                }`}
              >
                {stats.adjustedPriceCount} {stats.adjustedPriceCount === 1 ? 'precio ajustado' : 'precios ajustados'} (
                {stats.priceDiffTotal <= 0 ? '-' : '+'}
                {formatCurrency(Math.abs(stats.priceDiffTotal), currency)})
              </span>
            )}
            {stats.addedExtraCount > 0 && (
              <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 font-semibold">
                {stats.addedExtraCount} {stats.addedExtraCount === 1 ? 'agregado en compra' : 'agregados en compra'}
              </span>
            )}
          </div>
        )}
      </div>

      {/* Main 2-column responsive layout (1-col mobile, 12-col desktop) */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        <div className="lg:col-span-8 space-y-3">
          {/* Mobile-optimized sticky search + status & family filter panel */}
          <div className="sticky top-2 z-10 bg-stone-50/95 dark:bg-[#16171A]/95 backdrop-blur-md -mx-2 px-2 py-2 sm:static sm:mx-0 sm:px-0 sm:py-0 sm:bg-transparent sm:dark:bg-transparent sm:backdrop-blur-none space-y-2.5 rounded-2xl">
            {/* Fast search bar */}
            <search aria-label="Buscar artículos en la lista de compras">
              <div className="relative flex items-center">
                <label htmlFor={searchInputId} className="sr-only">
                  Buscar producto en la lista de compras
                </label>
                <Search
                  className="w-4 h-4 text-stone-400 dark:text-zinc-500 absolute left-3.5 pointer-events-none"
                  aria-hidden="true"
                />
                <input
                  id={searchInputId}
                  ref={searchInputRef}
                  type="search"
                  inputMode="search"
                  enterKeyHint="search"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar producto, familia o tienda..."
                  className="w-full min-h-[48px] pl-10 pr-12 rounded-xl border border-stone-200 dark:border-[#32363E] bg-white dark:bg-[#1F2125] text-base sm:text-sm text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 shadow-xs focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A] focus:ring-2 focus:ring-[#1B6B4A]/20 dark:focus:ring-[#4CD49A]/20 transition-colors"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      searchInputRef.current?.focus();
                    }}
                    aria-label="Limpiar búsqueda"
                    className="absolute right-1 min-h-[44px] min-w-[44px] rounded-lg flex items-center justify-center text-stone-400 dark:text-zinc-400 hover:text-stone-700 dark:hover:text-zinc-100 hover:bg-stone-100 dark:hover:bg-[#272A30] transition-colors"
                  >
                    <X className="w-4 h-4" />
                  </button>
                )}
              </div>
              {normalizedQuery && (
                <div
                  role="status"
                  aria-live="polite"
                  className="mt-1.5 flex items-center justify-between px-1 text-xs text-stone-500 dark:text-zinc-400 tabular-nums"
                >
                  <span>
                    {filteredItemsCount}{' '}
                    {filteredItemsCount === 1 ? 'coincidencia' : 'coincidencias'} para “
                    {searchQuery.trim()}”
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setSearchQuery('');
                      searchInputRef.current?.focus();
                    }}
                    className="font-semibold text-[#1B6B4A] dark:text-[#4CD49A] hover:underline"
                  >
                    Borrar
                  </button>
                </div>
              )}
            </search>

            {/* Status filter strip (horizontal swipe on mobile) + quick list utilities */}
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
              <div
                role="group"
                aria-label="Filtrar artículos por estado"
                className="flex items-center gap-2 overflow-x-auto no-scrollbar pb-0.5 -mx-1 px-1"
              >
                {(
                  [
                    { id: 'all', label: 'Todos', count: shoppingList.length },
                    { id: 'pending', label: 'Pendientes', count: stats.pendingCount },
                    { id: 'purchased', label: 'Comprados', count: stats.purchasedCount },
                    { id: 'replaced', label: 'Reemplazados', count: stats.replacedCount },
                  ] as const
                ).map((tab) => {
                  const isActive = filter === tab.id;
                  const activeClasses =
                    tab.id === 'replaced'
                      ? 'bg-amber-700 dark:bg-amber-600 text-white border-amber-700 dark:border-amber-600 shadow-sm shadow-amber-700/20 dark:shadow-none'
                      : 'bg-[#1B6B4A] dark:bg-[#22855C] text-white border-[#1B6B4A] dark:border-[#22855C] shadow-sm shadow-[#1B6B4A]/20 dark:shadow-none';
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setFilter(tab.id)}
                      className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-2 border whitespace-nowrap shrink-0 transition-all duration-150 active:scale-[0.97] ${
                        isActive
                          ? activeClasses
                          : 'bg-white dark:bg-[#1F2125] text-stone-700 dark:text-zinc-300 border-stone-200 dark:border-[#32363E] hover:border-[#1B6B4A]/45 dark:hover:border-[#4CD49A]/50 hover:bg-[#EBF5F0]/60 dark:hover:bg-[#272A30] hover:text-stone-900 dark:hover:text-zinc-100'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          isActive ? 'text-white/80' : 'text-stone-400 dark:text-zinc-500'
                        }`}
                      >
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center justify-between sm:justify-end gap-2 text-xs">
                {groupedItems.length > 1 && !forceExpandGroups && (
                  <button
                    type="button"
                    aria-expanded={allVisibleExpanded}
                    onClick={handleToggleAllGroups}
                    className="min-h-[38px] px-2.5 rounded-lg text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-zinc-100 hover:bg-stone-200/50 dark:hover:bg-[#272A30] inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
                  >
                    {allVisibleExpanded ? (
                      <>
                        <ChevronsDownUp className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Contraer</span>
                      </>
                    ) : (
                      <>
                        <ChevronsUpDown className="w-3.5 h-3.5" aria-hidden="true" />
                        <span>Expandir</span>
                      </>
                    )}
                  </button>
                )}

                {stats.doneCount > 0 && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={onResetCompleted}
                      className="min-h-[38px] px-2 text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-zinc-100 flex items-center gap-1 whitespace-nowrap"
                    >
                      <RotateCcw className="w-3.5 h-3.5" />
                      <span>Desmarcar</span>
                    </button>
                    <button
                      type="button"
                      onClick={onClearCompleted}
                      className="min-h-[38px] px-2 text-stone-600 dark:text-zinc-400 hover:text-red-700 dark:hover:text-red-400 whitespace-nowrap"
                    >
                      Limpiar listos
                    </button>
                  </div>
                )}
              </div>
            </div>

            {/* Family quick-filter pills (horizontal swipe on mobile) */}
            {visibleFamilyChips.length > 0 && (
              <div
                role="group"
                aria-label="Filtrar por familia de mercadería"
                className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5 -mx-1 px-1"
              >
                <button
                  type="button"
                  aria-pressed={selectedFamily === 'Todas'}
                  onClick={() => setSelectedFamily('Todas')}
                  className={`min-h-[36px] px-3 py-1 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border whitespace-nowrap shrink-0 transition-colors active:scale-[0.97] ${
                    selectedFamily === 'Todas'
                      ? 'bg-stone-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-stone-900 dark:border-zinc-100'
                      : 'bg-white dark:bg-[#1F2125] text-stone-700 dark:text-zinc-300 border-stone-200 dark:border-[#32363E] hover:border-stone-400 dark:hover:border-zinc-500'
                  }`}
                >
                  <span>Todas las familias</span>
                  <span
                    className={`font-mono text-[11px] tabular-nums ${
                      selectedFamily === 'Todas'
                        ? 'text-white/75 dark:text-zinc-600'
                        : 'text-stone-400 dark:text-zinc-500'
                    }`}
                  >
                    {statusAndSearchItems.length}
                  </span>
                </button>

                {visibleFamilyChips.map((family) => {
                  const isActive = selectedFamily === family;
                  const count = familyCounts.get(family) ?? 0;
                  const accent = CATEGORY_ACCENT[family];
                  return (
                    <button
                      key={family}
                      type="button"
                      aria-pressed={isActive}
                      onClick={() => setSelectedFamily(isActive ? 'Todas' : family)}
                      className={`min-h-[36px] px-3 py-1 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 border whitespace-nowrap shrink-0 transition-colors active:scale-[0.97] ${
                        isActive
                          ? 'bg-stone-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-stone-900 dark:border-zinc-100'
                          : 'bg-white dark:bg-[#1F2125] text-stone-700 dark:text-zinc-300 border-stone-200 dark:border-[#32363E] hover:border-stone-400 dark:hover:border-zinc-500'
                      }`}
                    >
                      <span
                        aria-hidden="true"
                        className={`w-2 h-2 rounded-full shrink-0 ${accent.dot}`}
                      />
                      <span>{family}</span>
                      <span
                        className={`font-mono text-[11px] tabular-nums ${
                          isActive
                            ? 'text-white/75 dark:text-zinc-600'
                            : 'text-stone-400 dark:text-zinc-500'
                        }`}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Shopping Items Grouped by Product Family */}
          {groupedItems.length === 0 ? (
            <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-8 text-center space-y-3">
              <p className="text-sm font-medium text-stone-800 dark:text-zinc-200">
                {shoppingList.length === 0
                  ? 'Tu lista de compras está vacía.'
                  : normalizedQuery
                    ? `No encontramos “${searchQuery.trim()}” en esta lista.`
                    : 'No hay productos en este filtro.'}
              </p>
              <p className="text-xs text-stone-500 dark:text-zinc-400 max-w-sm mx-auto">
                {shoppingList.length === 0
                  ? 'Confecciona tu compra tomando artículos base desde tu lista de productos.'
                  : 'Prueba con otro término o limpia los filtros activos.'}
              </p>
              {shoppingList.length === 0 ? (
                <div className="pt-2 flex flex-wrap justify-center gap-2.5">
                  <button
                    type="button"
                    onClick={() => setShowAddFromMaster(true)}
                    className="min-h-[44px] px-4 rounded-xl bg-[#1B6B4A] dark:bg-[#22855C] text-white text-xs font-semibold"
                  >
                    Elegir de lista de productos
                  </button>
                  {masterProducts.length > 0 && (
                    <button
                      type="button"
                      onClick={onLoadAllMaster}
                      className="min-h-[44px] px-4 rounded-xl border border-stone-300 dark:border-[#3A3F49] text-stone-700 dark:text-zinc-300 text-xs font-semibold hover:bg-stone-50 dark:hover:bg-[#272A30]"
                    >
                      Cargar lista de productos ({masterProducts.length})
                    </button>
                  )}
                </div>
              ) : (
                hasActiveFilters && (
                  <div className="pt-2">
                    <button
                      type="button"
                      onClick={clearAllFilters}
                      className="min-h-[44px] px-4 rounded-xl bg-[#1B6B4A] dark:bg-[#22855C] text-white text-xs font-semibold"
                    >
                      Limpiar búsqueda y filtros
                    </button>
                  </div>
                )
              )}
            </div>
          ) : (
            <div className="space-y-3">
              {groupedItems.map(({ family, items, doneCount, totalAmount }) => {
                const isGroupOpen = forceExpandGroups || !collapsedFamilies.has(family);
                const accent = CATEGORY_ACCENT[family];
                const allGroupDone = doneCount === items.length;

                return (
                  <details
                    key={family}
                    open={isGroupOpen}
                    onToggle={(e) => {
                      handleToggleFamilyGroup(family, e.currentTarget.open);
                    }}
                    className="family-group bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] overflow-hidden"
                  >
                    <summary className="min-h-[50px] px-3.5 sm:px-4 py-2.5 flex items-center justify-between gap-3 cursor-pointer select-none bg-stone-50/80 dark:bg-[#23262C] hover:bg-stone-100/80 dark:hover:bg-[#2A2D35] transition-colors border-b border-transparent group-open:border-stone-100">
                      <div className="flex items-center gap-2 min-w-0">
                        <ChevronDown
                          className="family-chevron w-4 h-4 text-stone-500 dark:text-zinc-400 shrink-0"
                          aria-hidden="true"
                        />
                        <span
                          aria-hidden="true"
                          className={`w-2.5 h-2.5 rounded-full shrink-0 ${accent.dot}`}
                        />
                        <span className="font-display text-sm sm:text-[15px] font-bold text-stone-900 dark:text-zinc-100 truncate">
                          {family}
                        </span>
                        <span
                          className={`px-2 py-0.5 rounded-full text-[11px] font-mono font-semibold tabular-nums shrink-0 ${
                            allGroupDone
                              ? 'bg-[#EBF5F0] dark:bg-[#1B6B4A]/30 text-[#1B6B4A] dark:text-[#6EE7B7]'
                              : 'bg-stone-200/75 dark:bg-[#32363E] text-stone-700 dark:text-zinc-300'
                          }`}
                        >
                          {doneCount}/{items.length}
                        </span>
                      </div>

                      <span className="font-mono text-xs sm:text-sm font-semibold text-stone-700 dark:text-zinc-300 tabular-nums shrink-0">
                        {formatCurrency(totalAmount, currency)}
                      </span>
                    </summary>

                    <div className="divide-y divide-stone-100 dark:divide-[#292C33] border-t border-stone-100 dark:border-[#292C33]">
                      {items.map((item) => {
                        const isPurchased = item.status === 'purchased';
                        const isReplaced = item.status === 'replaced';
                        const isDone = isPurchased || isReplaced;
                        const lineTotal = item.unitPrice * item.quantityToBuy;
                        const priceChanged = item.unitPrice !== item.estimatedPrice;
                        const isNutOpen = expandedNutritionId === item.id;

                        const activeTitle =
                          isReplaced && item.replacement ? item.replacement.name : item.name;
                        const activeFormat =
                          isReplaced && item.replacement
                            ? formatSaleUnit(item.replacement.formatQuantity, item.replacement.unit)
                            : formatSaleUnit(item.formatQuantity, item.unit);

                        return (
                          <article
                            key={item.id}
                            className={`p-3.5 sm:p-4 border-l-[3px] transition-colors ${
                              isPurchased
                                ? 'bg-[#EBF5F0]/55 dark:bg-[#14261E]/75 border-l-[#1B6B4A] dark:border-l-[#34D399]'
                                : isReplaced
                                  ? 'bg-amber-50/40 dark:bg-amber-950/20 border-l-amber-600 dark:border-l-amber-400'
                                  : 'bg-white dark:bg-[#1F2125] border-l-transparent'
                            }`}
                          >
                            <div className="flex items-start gap-2.5 sm:gap-3">
                              {/* Large >=44px Purchased Check Button */}
                              <button
                                type="button"
                                onClick={() => {
                                  if (!isReplaced) onTogglePurchased(item.id);
                                }}
                                disabled={isReplaced}
                                title={
                                  isReplaced
                                    ? 'Usa Restaurar para revertir el reemplazo'
                                    : undefined
                                }
                                aria-label={
                                  isReplaced
                                    ? `${activeTitle} fue reemplazado; usa Restaurar para revertir`
                                    : isPurchased
                                      ? `Desmarcar ${activeTitle} como comprado`
                                      : `Marcar ${activeTitle} como comprado`
                                }
                                aria-pressed={isPurchased}
                                className={`min-h-[44px] min-w-[44px] -mt-1 -ml-1 rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                                  isPurchased
                                    ? 'text-[#1B6B4A] dark:text-[#4CD49A]'
                                    : isReplaced
                                      ? 'text-amber-700 dark:text-amber-400 cursor-default'
                                      : 'text-stone-400 dark:text-zinc-500 hover:text-[#1B6B4A] dark:hover:text-[#4CD49A]'
                                }`}
                              >
                                <span
                                  className={`w-6 h-6 rounded-lg border-2 flex items-center justify-center transition-colors ${
                                    isPurchased
                                      ? 'bg-[#1B6B4A] dark:bg-[#22855C] border-[#1B6B4A] dark:border-[#22855C] text-white'
                                      : isReplaced
                                        ? 'bg-amber-700 dark:bg-amber-600 border-amber-700 dark:border-amber-600 text-white'
                                        : 'border-stone-300 dark:border-[#4B515E] bg-white dark:bg-[#272A30]'
                                  }`}
                                >
                                  {isPurchased ? (
                                    <Check className="w-4 h-4 stroke-[2.75]" />
                                  ) : isReplaced ? (
                                    <ArrowLeftRight className="w-3.5 h-3.5 stroke-[2.5]" />
                                  ) : null}
                                </span>
                              </button>

                              {/* Middle content */}
                              <div className="flex-1 min-w-0">
                                <div className="flex items-start justify-between gap-2">
                                  <div className="min-w-0">
                                    <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                      <h3
                                        className={`text-[15px] font-semibold leading-snug ${
                                          isPurchased
                                            ? 'text-stone-900 dark:text-zinc-50'
                                            : 'text-stone-900 dark:text-zinc-100'
                                        }`}
                                      >
                                        {activeTitle}
                                      </h3>
                                      {isPurchased && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-[#1B6B4A]/12 dark:bg-[#10B981]/20 text-[#145338] dark:text-[#6EE7B7] border border-[#1B6B4A]/25 dark:border-[#34D399]/35">
                                          <Check className="w-3 h-3 stroke-[2.75]" />
                                          Comprado
                                        </span>
                                      )}
                                      {isReplaced && (
                                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100/80 dark:bg-amber-900/40 text-amber-900 dark:text-amber-300 border border-amber-300/70 dark:border-amber-700/60">
                                          Reemplazado
                                        </span>
                                      )}
                                    </div>

                                    {/* Replacement provenance */}
                                    {isReplaced && item.replacement && (
                                      <p className="text-xs text-amber-800 dark:text-amber-400 mt-0.5">
                                        Reemplaza a:{' '}
                                        <span className="line-through">{item.name}</span>
                                        {item.replacement.reason
                                          ? ` · ${item.replacement.reason}`
                                          : ''}
                                      </p>
                                    )}

                                    {/* Clean unboxed metadata */}
                                    <div
                                      className={`mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-xs ${
                                        isPurchased
                                          ? 'text-stone-600 dark:text-zinc-300'
                                          : 'text-stone-500 dark:text-zinc-400'
                                      }`}
                                    >
                                      <span
                                        className={`font-medium ${
                                          isPurchased
                                            ? 'text-stone-800 dark:text-zinc-100'
                                            : 'text-stone-700 dark:text-zinc-300'
                                        }`}
                                      >
                                        {activeFormat}
                                      </span>
                                      <span aria-hidden="true">·</span>
                                      <span>{item.supermarket}</span>
                                    </div>

                                    {/* Visual evidence of price / item adjustments */}
                                    {(priceChanged || item.masterProductId === null) && (
                                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                                        {priceChanged &&
                                          (() => {
                                            const delta = item.unitPrice - item.estimatedPrice;
                                            const isSaving = delta < 0;
                                            return (
                                              <span
                                                className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold font-mono tabular-nums border ${
                                                  isSaving
                                                    ? 'bg-[#EBF5F0] dark:bg-[#1B6B4A]/25 text-[#1B6B4A] dark:text-[#6EE7B7] border-[#1B6B4A]/25 dark:border-[#4CD49A]/35'
                                                    : 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300 border-amber-200 dark:border-amber-800/60'
                                                }`}
                                              >
                                                <span>
                                                  Precio ajustado ({isSaving ? '-' : '+'}
                                                  {formatCurrency(Math.abs(delta), currency)})
                                                </span>
                                              </span>
                                            );
                                          })()}
                                        {item.masterProductId === null && (
                                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md text-[11px] font-semibold bg-sky-50 dark:bg-sky-950/40 text-sky-800 dark:text-sky-300 border border-sky-200 dark:border-sky-800/60">
                                            Agregado en compra
                                          </span>
                                        )}
                                      </div>
                                    )}
                                  </div>

                                  {/* Right editable price trigger */}
                                  <button
                                    type="button"
                                    onClick={() => setEditingPriceItem(item)}
                                    aria-label={`Editar precio de ${activeTitle}`}
                                    className="min-h-[44px] -mt-1 -mr-1 px-2.5 py-1 rounded-xl text-right hover:bg-stone-100 dark:hover:bg-[#272A30] transition-colors shrink-0 group"
                                  >
                                    <div className="flex items-center justify-end gap-1">
                                      <span
                                        className={`font-mono text-[15px] font-bold tabular-nums ${
                                          isPurchased
                                            ? 'text-[#145338] dark:text-[#6EE7B7]'
                                            : isReplaced
                                              ? 'text-amber-800 dark:text-amber-300'
                                              : 'text-stone-900 dark:text-zinc-100'
                                        }`}
                                      >
                                        {formatCurrency(lineTotal, currency)}
                                      </span>
                                      <Pencil className="w-3 h-3 text-stone-400 dark:text-zinc-500 group-hover:text-[#1B6B4A] dark:group-hover:text-[#4CD49A]" />
                                    </div>
                                    <div className="text-[11px] font-mono text-stone-500 dark:text-zinc-400 tabular-nums">
                                      {item.quantityToBuy > 1
                                        ? `${item.quantityToBuy} × ${formatCurrency(item.unitPrice, currency)}`
                                        : priceChanged
                                          ? `Est. ${formatCurrency(item.estimatedPrice, currency)}`
                                          : 'Editar precio'}
                                    </div>
                                  </button>
                                </div>

                                {/* Secondary action row: quantity stepper + Replace + Nutrition + Remove */}
                                <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                                  <div className="flex items-center gap-1">
                                    <button
                                      type="button"
                                      onClick={() => onUpdateQuantity(item.id, -1)}
                                      aria-label={`Reducir cantidad de ${activeTitle}`}
                                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-stone-200 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-stone-700 dark:text-zinc-200 hover:bg-stone-50 dark:hover:bg-[#32363E]"
                                    >
                                      <Minus className="w-3.5 h-3.5" />
                                    </button>
                                    <span className="w-8 text-center font-mono text-xs font-semibold tabular-nums text-stone-800 dark:text-zinc-200">
                                      {item.quantityToBuy}
                                    </span>
                                    <button
                                      type="button"
                                      onClick={() => onUpdateQuantity(item.id, 1)}
                                      aria-label={`Aumentar cantidad de ${activeTitle}`}
                                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg border border-stone-200 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-stone-700 dark:text-zinc-200 hover:bg-stone-50 dark:hover:bg-[#32363E]"
                                    >
                                      <Plus className="w-3.5 h-3.5" />
                                    </button>
                                  </div>

                                  <div className="flex items-center gap-1 sm:gap-2">
                                    {isReplaced ? (
                                      <button
                                        type="button"
                                        onClick={() => onClearReplacement(item.id)}
                                        className="min-h-[40px] px-2.5 rounded-lg text-xs font-medium text-amber-800 dark:text-amber-400 hover:bg-amber-100/70 dark:hover:bg-amber-950/50 flex items-center gap-1 whitespace-nowrap"
                                      >
                                        <RotateCcw className="w-3.5 h-3.5" />
                                        <span>Restaurar</span>
                                      </button>
                                    ) : (
                                      <button
                                        type="button"
                                        onClick={() => setReplacingItem(item)}
                                        className="min-h-[40px] px-2.5 rounded-lg text-xs font-medium text-stone-600 dark:text-zinc-400 hover:text-amber-800 dark:hover:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 flex items-center gap-1 whitespace-nowrap transition-colors"
                                      >
                                        <ArrowLeftRight className="w-3.5 h-3.5" />
                                        <span>Reemplazar</span>
                                      </button>
                                    )}

                                    {item.nutrition && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          setExpandedNutritionId(isNutOpen ? null : item.id)
                                        }
                                        className="min-h-[40px] px-2.5 rounded-lg text-xs font-medium text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-zinc-100 hover:bg-stone-100 dark:hover:bg-[#272A30] flex items-center gap-1 whitespace-nowrap transition-colors"
                                      >
                                        <span>Nutrición</span>
                                        {isNutOpen ? (
                                          <ChevronUp className="w-3.5 h-3.5" />
                                        ) : (
                                          <ChevronDown className="w-3.5 h-3.5" />
                                        )}
                                      </button>
                                    )}

                                    <button
                                      type="button"
                                      onClick={() => onRemoveItem(item.id)}
                                      aria-label={`Quitar ${activeTitle} de la lista`}
                                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-stone-400 dark:text-zinc-500 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
                                    >
                                      <Trash2 className="w-4 h-4" />
                                    </button>
                                  </div>
                                </div>

                                {/* Expanded simple nutrition panel */}
                                {isNutOpen && item.nutrition && (
                                  <div className="mt-3 pt-3 border-t border-stone-200/80 dark:border-[#292C33]">
                                    <NutritionPanel nutrition={item.nutrition} />
                                  </div>
                                )}
                              </div>
                            </div>
                          </article>
                        );
                      })}
                    </div>
                  </details>
                );
              })}
            </div>
          )}
        </div>

        {/* Desktop quick-add sidebar from Master List */}
        <aside className="hidden lg:block lg:col-span-4 bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-5 sticky top-20">
          <div className="flex items-center justify-between pb-3 border-b border-stone-100 dark:border-[#292C33]">
            <div>
              <h2 className="font-display text-base font-bold text-stone-900 dark:text-zinc-100">Lista de productos</h2>
              <p className="text-xs text-stone-500 dark:text-zinc-400">Agrega habituales con un clic</p>
            </div>
            <span className="text-xs font-mono text-stone-500 dark:text-zinc-400 tabular-nums">
              {masterProducts.length} ítems
            </span>
          </div>

          <div className="mt-2 divide-y divide-stone-100 dark:divide-[#292C33] max-h-[58vh] overflow-y-auto pr-1">
            {sortedMasterProducts.map((product) => {
              const qty = masterQtyMap.get(product.id) ?? 0;
              return (
                <div key={product.id} className="py-3 flex items-center justify-between gap-2.5">
                  <div className="min-w-0">
                    <div className="text-sm font-medium text-stone-900 dark:text-zinc-100 truncate">{product.name}</div>
                    <div className="text-xs text-stone-500 dark:text-zinc-400 tabular-nums">
                      {formatSaleUnit(product.formatQuantity, product.unit)} ·{' '}
                      <span className="font-mono">{formatCurrency(product.estimatedPrice, currency)}</span>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => onAddFromMaster(product)}
                    className={`min-h-[38px] px-3 rounded-lg text-xs font-semibold whitespace-nowrap shrink-0 transition-colors ${
                      qty > 0
                        ? 'bg-[#EBF5F0] dark:bg-[#1B6B4A]/25 text-[#1B6B4A] dark:text-[#6EE7B7] hover:bg-[#1B6B4A] dark:hover:bg-[#22855C] hover:text-white dark:hover:text-white'
                        : 'border border-stone-200 dark:border-[#3A3F49] text-stone-700 dark:text-zinc-300 hover:border-[#1B6B4A] dark:hover:border-[#4CD49A] hover:text-[#1B6B4A] dark:hover:text-[#4CD49A]'
                    }`}
                  >
                    {qty > 0 ? `+1 (${qty})` : '+ Agregar'}
                  </button>
                </div>
              );
            })}
          </div>
        </aside>
      </div>

      {/* Sticky action bar when there are unsaved quantity changes */}
      {(hasUnsavedChanges || isSavingChanges) && (
        <div
          role="region"
          aria-label="Cambios pendientes en la lista"
          className="sticky bottom-4 z-20 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-amber-300/80 dark:border-amber-500/40 bg-white/95 dark:bg-[#1F2125]/95 backdrop-blur-md px-4 py-3 shadow-lg shadow-stone-900/10 dark:shadow-black/40"
        >
          <div className="flex items-center gap-2.5 min-w-0">
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 rounded-full bg-amber-500 shrink-0 animate-pulse"
            />
            <span className="text-xs sm:text-sm font-medium text-stone-800 dark:text-zinc-100">
              {isSavingChanges
                ? 'Grabando cambios en BigQuery...'
                : 'Tienes cambios sin grabar en la lista'}
            </span>
          </div>

          <button
            type="button"
            onClick={onSaveChanges}
            disabled={isSavingChanges}
            aria-busy={isSavingChanges}
            className="min-h-[44px] px-4 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] text-white text-sm font-semibold inline-flex items-center gap-2 whitespace-nowrap transition-colors disabled:opacity-60 disabled:cursor-not-allowed active:scale-[0.98]"
          >
            {isSavingChanges ? (
              <Loader2 className="w-4 h-4 animate-spin" aria-hidden="true" />
            ) : (
              <Save className="w-4 h-4" aria-hidden="true" />
            )}
            <span>{isSavingChanges ? 'Grabando...' : 'Grabar cambios'}</span>
          </button>
        </div>
      )}

      {/* Bottom Sheets / Dialogs */}
      {replacingItem && (
        <ReplaceItemSheet
          item={replacingItem}
          masterProducts={masterProducts}
          currency={currency}
          onConfirm={(replacement, newUnitPrice, replacementNutrition, replacementCategory) => {
            onReplaceItem(
              replacingItem.id,
              replacement,
              newUnitPrice,
              replacementNutrition,
              replacementCategory
            );
            setReplacingItem(null);
          }}
          onClose={() => setReplacingItem(null)}
        />
      )}

      {editingPriceItem && (
        <EditPriceSheet
          item={editingPriceItem}
          currency={currency}
          onConfirm={(newPrice, syncMaster) => {
            onUpdatePrice(editingPriceItem.id, newPrice, syncMaster);
            setEditingPriceItem(null);
          }}
          onClose={() => setEditingPriceItem(null)}
        />
      )}

      {showAddFromMaster && (
        <AddFromMasterSheet
          masterProducts={masterProducts}
          shoppingList={shoppingList}
          currency={currency}
          onAddProduct={onAddFromMaster}
          onDecrementMaster={onDecrementMasterInList}
          onClose={() => setShowAddFromMaster(false)}
        />
      )}

      {showQuickAddCustom && (
        <QuickAddShoppingItemSheet
          defaultSupermarket={trip.supermarket}
          currency={currency}
          onConfirm={(data) => {
            onAddCustomItem(data);
            setShowQuickAddCustom(false);
          }}
          onClose={() => setShowQuickAddCustom(false)}
        />
      )}

      {showCameraScan && (
        <ScanProductToTripSheet
          tripTitle={trip.title}
          defaultSupermarket={trip.supermarket}
          preferences={preferences}
          onAddItem={onAddScannedItem}
          onClose={() => setShowCameraScan(false)}
        />
      )}

      {showReceiptSheet && (
        <ReceiptSheet
          trip={trip}
          preferences={preferences}
          onSaveReceiptImage={onSaveReceiptImage}
          onApplyReceiptCorrections={onApplyReceiptCorrections}
          onClose={() => setShowReceiptSheet(false)}
        />
      )}

      {editingTripMeta && (
        <TripFormSheet
          initialTrip={trip}
          preferences={preferences}
          masterCount={masterProducts.length}
          onSave={(data) => {
            onUpdateTripMeta({
              title: data.title,
              plannedDate: data.plannedDate,
              supermarket: data.supermarket,
            });
            setEditingTripMeta(false);
          }}
          onClose={() => setEditingTripMeta(false)}
        />
      )}
    </div>
  );
}
