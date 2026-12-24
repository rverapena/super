import { useMemo, useState } from 'react';
import {
  ArrowLeftRight,
  Calendar,
  ChevronDown,
  ChevronUp,
  Download,
  Store,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import type { ProductCategory, ShoppingTrip } from '../types';
import { findSupermarketInfo } from '../data/supermarkets';
import { resolveProductCategory } from '../utils/categories';
import {
  computeTripTotals,
  formatCurrency,
  formatPlannedDate,
  formatSaleUnit,
  getTripStatus,
} from '../utils/formatters';

interface ReportsViewProps {
  trips: ShoppingTrip[];
  currency: string;
  onOpenTrip: (tripId: string) => void;
}

type PeriodFilter = 'all' | '30d' | '90d' | 'year';

function parseIsoToTimestamp(iso: string): number {
  const parts = iso.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return 0;
  return new Date(parts[0], parts[1] - 1, parts[2]).getTime();
}

export function ReportsView({ trips, currency, onOpenTrip }: ReportsViewProps) {
  const [period, setPeriod] = useState<PeriodFilter>('all');
  const [includeInProgressPurchased, setIncludeInProgressPurchased] = useState(false);
  const [expandedTripId, setExpandedTripId] = useState<string | null>(null);

  const currentYear = new Date().getFullYear();

  const matchingTrips = useMemo(() => {
    const nowTs = Date.now();
    return trips
      .filter((trip) => {
        const status = getTripStatus(trip);
        if (status === 'completed') return true;
        if (includeInProgressPurchased && status === 'in_progress') return true;
        return false;
      })
      .filter((trip) => {
        if (period === 'all') return true;
        const ts = parseIsoToTimestamp(trip.plannedDate);
        if (!ts) return false;
        if (period === 'year') {
          return Number(trip.plannedDate.slice(0, 4)) === currentYear;
        }
        const days = period === '30d' ? 30 : 90;
        const diffDays = (nowTs - ts) / (1000 * 60 * 60 * 24);
        return diffDays >= 0 && diffDays <= days;
      })
      .sort((a, b) => b.plannedDate.localeCompare(a.plannedDate));
  }, [trips, period, includeInProgressPurchased, currentYear]);

  const analytics = useMemo(() => {
    let totalSpent = 0;
    let totalEstimated = 0;
    let totalUnits = 0;
    let totalLines = 0;
    let replacedCount = 0;

    const byCategory = new Map<
      ProductCategory,
      { spent: number; units: number; lines: number }
    >();
    const bySupermarket = new Map<
      string,
      { spent: number; trips: Set<string>; lines: number }
    >();

    // Nutritional snapshot of purchased items
    let foodItemsWithNut = 0;
    let zeroAddedSugarCount = 0;
    let totalCaloriesSum = 0;
    let totalAddedSugarSum = 0;
    let totalFatSum = 0;

    const tripRows = matchingTrips.map((trip) => {
      const status = getTripStatus(trip);
      const relevantItems = trip.items.filter(
        (i) => i.status === 'purchased' || i.status === 'replaced'
      );

      let tripSpent = 0;
      let tripEst = 0;
      let tripReplaced = 0;

      for (const item of relevantItems) {
        const lineSpent = item.unitPrice * item.quantityToBuy;
        const lineEst = item.estimatedPrice * item.quantityToBuy;
        tripSpent += lineSpent;
        tripEst += lineEst;
        totalSpent += lineSpent;
        totalEstimated += lineEst;
        totalUnits += item.quantityToBuy;
        totalLines += 1;

        if (item.status === 'replaced') {
          replacedCount += 1;
          tripReplaced += 1;
        }

        const resolvedFamily = resolveProductCategory(item.category, item.name);
        const catEntry = byCategory.get(resolvedFamily) ?? { spent: 0, units: 0, lines: 0 };
        catEntry.spent += lineSpent;
        catEntry.units += item.quantityToBuy;
        catEntry.lines += 1;
        byCategory.set(resolvedFamily, catEntry);

        const storeName = trip.supermarket?.trim() || item.supermarket?.trim() || 'Supermercado local';
        const matchedStore = findSupermarketInfo(storeName);
        const displayStoreName = matchedStore ? matchedStore.name : storeName;
        const storeEntry = bySupermarket.get(displayStoreName) ?? {
          spent: 0,
          trips: new Set<string>(),
          lines: 0,
        };
        storeEntry.spent += lineSpent;
        storeEntry.trips.add(trip.id);
        storeEntry.lines += 1;
        bySupermarket.set(displayStoreName, storeEntry);

        if (item.nutrition) {
          foodItemsWithNut += 1;
          totalCaloriesSum += item.nutrition.calories;
          totalAddedSugarSum += item.nutrition.addedSugarsG;
          totalFatSum += item.nutrition.totalFatG;
          if (item.nutrition.addedSugarsG === 0) {
            zeroAddedSugarCount += 1;
          }
        }
      }

      return {
        trip,
        status,
        items: relevantItems,
        spent: tripSpent,
        estimated: tripEst,
        diff: tripSpent - tripEst,
        replacedCount: tripReplaced,
        totals: computeTripTotals(trip),
      };
    });

    const categories = Array.from(byCategory.entries())
      .map(([category, data]) => ({
        category,
        spent: data.spent,
        units: data.units,
        lines: data.lines,
        sharePct: totalSpent > 0 ? Math.round((data.spent / totalSpent) * 100) : 0,
      }))
      .sort((a, b) => b.spent - a.spent);

    const supermarkets = Array.from(bySupermarket.entries())
      .map(([name, data]) => {
        const info = findSupermarketInfo(name);
        return {
          name,
          group: info?.group,
          format: info?.format,
          spent: data.spent,
          tripCount: data.trips.size,
          lines: data.lines,
          sharePct: totalSpent > 0 ? Math.round((data.spent / totalSpent) * 100) : 0,
        };
      })
      .sort((a, b) => b.spent - a.spent);

    const tripCount = tripRows.length;
    const avgTicket = tripCount > 0 ? totalSpent / tripCount : 0;
    const variance = totalSpent - totalEstimated;

    const nutritionSummary =
      foodItemsWithNut > 0
        ? {
            count: foodItemsWithNut,
            zeroAddedSugarPct: Math.round((zeroAddedSugarCount / foodItemsWithNut) * 100),
            avgCalories: Math.round(totalCaloriesSum / foodItemsWithNut),
            avgAddedSugarG: Math.round((totalAddedSugarSum / foodItemsWithNut) * 10) / 10,
            avgFatG: Math.round((totalFatSum / foodItemsWithNut) * 10) / 10,
          }
        : null;

    return {
      totalSpent,
      totalEstimated,
      variance,
      tripCount,
      avgTicket,
      totalUnits,
      totalLines,
      replacedCount,
      categories,
      supermarkets,
      tripRows,
      nutritionSummary,
    };
  }, [matchingTrips]);

  const handleExportCsv = () => {
    const header = [
      'Fecha planificada',
      'Compra',
      'Supermercado',
      'Producto original',
      'Producto comprado',
      'Estado',
      'Formato',
      'Cantidad',
      'Precio estimado',
      'Precio real',
      'Subtotal',
      'Categoría',
    ];

    const rows: string[][] = [];
    for (const row of analytics.tripRows) {
      for (const item of row.items) {
        const boughtName =
          item.status === 'replaced' && item.replacement ? item.replacement.name : item.name;
        const fmt =
          item.status === 'replaced' && item.replacement
            ? formatSaleUnit(item.replacement.formatQuantity, item.replacement.unit)
            : formatSaleUnit(item.formatQuantity, item.unit);
        const statusLabel =
          item.status === 'replaced'
            ? 'Reemplazado'
            : item.status === 'purchased'
              ? 'Comprado'
              : 'Pendiente';

        rows.push([
          row.trip.plannedDate,
          row.trip.title,
          item.supermarket || row.trip.supermarket,
          item.name,
          boughtName,
          statusLabel,
          fmt,
          String(item.quantityToBuy),
          String(item.estimatedPrice),
          String(item.unitPrice),
          String(item.unitPrice * item.quantityToBuy),
          item.category,
        ]);
      }
    }

    const escapeCell = (val: string) => {
      const safe = /^[=+\-@\t\r]/.test(val) ? `'${val}` : val;
      return `"${safe.replace(/"/g, '""')}"`;
    };
    const csvContent =
      '\uFEFF' + [header, ...rows].map((r) => r.map(escapeCell).join(',')).join('\n');

    const blob = new Blob([csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `reporte-compras-${new Date().toISOString().slice(0, 10)}.csv`;
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="space-y-5">
      {/* Header & Period Controls */}
      <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-stone-900 dark:text-zinc-100">
              Reporte de compras realizadas
            </h1>
            <p className="text-xs text-stone-500 dark:text-zinc-400 mt-0.5">
              Gasto real vs. estimado, desglose por categoría, supermercado y perfil nutricional
            </p>
          </div>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={analytics.totalLines === 0}
            className="min-h-[44px] px-4 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] hover:bg-stone-50 dark:hover:bg-[#32363E] disabled:opacity-50 text-stone-800 dark:text-zinc-200 text-xs font-semibold inline-flex items-center gap-2 whitespace-nowrap transition-colors"
          >
            <Download className="w-4 h-4 text-[#1B6B4A] dark:text-[#4CD49A]" />
            <span>Exportar CSV</span>
          </button>
        </div>

        {/* Wrapping Period Filter Capsules (no scroll) */}
        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <div
            role="group"
            aria-label="Periodo del reporte"
            className="flex flex-wrap items-center gap-2"
          >
            {(
              [
                { id: 'all', label: 'Todo el historial' },
                { id: '30d', label: 'Últimos 30 días' },
                { id: '90d', label: 'Últimos 90 días' },
                { id: 'year', label: `Año ${currentYear}` },
              ] as const
            ).map((opt) => {
              const isActive = period === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={isActive}
                  onClick={() => setPeriod(opt.id)}
                  className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-semibold border whitespace-nowrap transition-all duration-150 active:scale-[0.97] ${
                    isActive
                      ? 'bg-[#1B6B4A] dark:bg-[#22855C] text-white border-[#1B6B4A] dark:border-[#22855C] shadow-sm shadow-[#1B6B4A]/20 dark:shadow-none'
                      : 'bg-white dark:bg-[#1F2125] text-stone-700 dark:text-zinc-300 border-stone-200 dark:border-[#32363E] hover:border-[#1B6B4A]/45 dark:hover:border-[#4CD49A]/50 hover:bg-[#EBF5F0]/60 dark:hover:bg-[#272A30]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          <label className="inline-flex items-center gap-2 min-h-[40px] cursor-pointer text-xs text-stone-600 dark:text-zinc-400">
            <input
              type="checkbox"
              checked={includeInProgressPurchased}
              onChange={(e) => setIncludeInProgressPurchased(e.target.checked)}
              className="w-4 h-4 rounded accent-[#1B6B4A] dark:accent-[#22855C]"
            />
            <span>Incluir comprados en curso</span>
          </label>
        </div>
      </div>

      {analytics.tripCount === 0 ? (
        <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-8 text-center space-y-2">
          <p className="text-sm font-semibold text-stone-800 dark:text-zinc-200">
            Aún no hay compras realizadas en este periodo.
          </p>
          <p className="text-xs text-stone-500 dark:text-zinc-400 max-w-md mx-auto">
            Cuando finalices una compra planificada o marques todos sus artículos como comprados,
            aparecerá automáticamente en este reporte.
          </p>
        </div>
      ) : (
        <>
          {/* KPI Summary Grid */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5">
            <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-4 space-y-1">
              <div className="text-xs text-stone-500 dark:text-zinc-400">Total gastado</div>
              <div className="font-mono text-xl sm:text-2xl font-bold text-[#1B6B4A] dark:text-[#4CD49A] tabular-nums">
                {formatCurrency(analytics.totalSpent, currency)}
              </div>
              <div className="text-[11px] text-stone-500 dark:text-zinc-400 tabular-nums">
                Estimado: {formatCurrency(analytics.totalEstimated, currency)}
              </div>
            </div>

            <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-4 space-y-1">
              <div className="text-xs text-stone-500 dark:text-zinc-400">Variación vs. estimado</div>
              <div
                className={`font-mono text-xl sm:text-2xl font-bold tabular-nums flex items-center gap-1.5 ${
                  analytics.variance <= 0
                    ? 'text-[#1B6B4A] dark:text-[#4CD49A]'
                    : 'text-amber-800 dark:text-amber-400'
                }`}
              >
                {analytics.variance <= 0 ? (
                  <TrendingDown className="w-4 h-4 shrink-0" />
                ) : (
                  <TrendingUp className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {analytics.variance > 0 ? '+' : ''}
                  {formatCurrency(analytics.variance, currency)}
                </span>
              </div>
              <div className="text-[11px] text-stone-500 dark:text-zinc-400">
                {analytics.variance < 0
                  ? 'Ahorro sobre lista de productos'
                  : analytics.variance > 0
                    ? 'Por sobre el estimado'
                    : 'Igual al estimado'}
              </div>
            </div>

            <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-4 space-y-1">
              <div className="text-xs text-stone-500 dark:text-zinc-400">Compras realizadas</div>
              <div className="font-mono text-xl sm:text-2xl font-bold text-stone-900 dark:text-zinc-100 tabular-nums">
                {analytics.tripCount}
              </div>
              <div className="text-[11px] text-stone-500 dark:text-zinc-400 tabular-nums">
                Promedio: {formatCurrency(analytics.avgTicket, currency)}
              </div>
            </div>

            <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-4 space-y-1">
              <div className="text-xs text-stone-500 dark:text-zinc-400">Unidades compradas</div>
              <div className="font-mono text-xl sm:text-2xl font-bold text-stone-900 dark:text-zinc-100 tabular-nums">
                {analytics.totalUnits}
              </div>
              <div className="text-[11px] text-stone-500 dark:text-zinc-400 tabular-nums">
                {analytics.totalLines} líneas · {analytics.replacedCount} reemplazos
              </div>
            </div>
          </div>

          {/* Breakdowns: Categories & Supermarkets */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
            {/* Spend by Category */}
            <section className="lg:col-span-7 bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-4 sm:p-5 space-y-4">
              <div className="flex items-baseline justify-between border-b border-stone-100 dark:border-[#292C33] pb-3">
                <h2 className="font-display text-lg font-bold text-stone-900 dark:text-zinc-100">
                  Gasto por categoría
                </h2>
                <span className="text-xs text-stone-500 dark:text-zinc-400 tabular-nums">
                  {analytics.categories.length} categorías
                </span>
              </div>

              <div className="space-y-3.5">
                {analytics.categories.map((cat) => (
                  <div key={cat.category} className="space-y-1.5">
                    <div className="flex items-baseline justify-between gap-2 text-sm">
                      <div className="min-w-0">
                        <span className="font-semibold text-stone-900 dark:text-zinc-100">{cat.category}</span>
                        <span className="text-xs text-stone-500 dark:text-zinc-400 ml-2 tabular-nums">
                          {cat.units} un. · {cat.sharePct}%
                        </span>
                      </div>
                      <span className="font-mono font-semibold text-stone-900 dark:text-zinc-100 tabular-nums shrink-0">
                        {formatCurrency(cat.spent, currency)}
                      </span>
                    </div>
                    <div className="h-2 w-full rounded-full bg-stone-100 dark:bg-[#2C3038] overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#1B6B4A] dark:bg-[#2EA372]"
                        style={{ width: `${Math.max(4, cat.sharePct)}%` }}
                      />
                    </div>
                  </div>
                ))}
              </div>
            </section>

            {/* Spend by Supermarket + Nutrition Snapshot */}
            <div className="lg:col-span-5 space-y-5">
              <section className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-4 sm:p-5 space-y-3.5">
                <div className="flex items-baseline justify-between border-b border-stone-100 dark:border-[#292C33] pb-3">
                  <h2 className="font-display text-lg font-bold text-stone-900 dark:text-zinc-100">
                    Por supermercado
                  </h2>
                  <Store className="w-4 h-4 text-stone-400 dark:text-zinc-500" />
                </div>

                <div className="divide-y divide-stone-100 dark:divide-[#292C33]">
                  {analytics.supermarkets.map((store) => (
                    <div
                      key={store.name}
                      className="py-2.5 first:pt-0 last:pb-0 flex items-center justify-between gap-3"
                    >
                      <div className="min-w-0">
                        <div className="text-sm font-semibold text-stone-900 dark:text-zinc-100 truncate">
                          {store.name}
                        </div>
                        {(store.group || store.format) && (
                          <div className="text-[11px] text-[#1B6B4A] dark:text-[#4CD49A] font-medium truncate">
                            {[store.group, store.format].filter(Boolean).join(' · ')}
                          </div>
                        )}
                        <div className="text-xs text-stone-500 dark:text-zinc-400 tabular-nums">
                          {store.tripCount} compra{store.tripCount > 1 ? 's' : ''} · {store.lines}{' '}
                          artículos · {store.sharePct}%
                        </div>
                      </div>
                      <span className="font-mono text-sm font-bold text-stone-900 dark:text-zinc-100 tabular-nums shrink-0">
                        {formatCurrency(store.spent, currency)}
                      </span>
                    </div>
                  ))}
                </div>
              </section>

              {analytics.nutritionSummary && (
                <section className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-4 sm:p-5 space-y-3">
                  <div className="border-b border-stone-100 dark:border-[#292C33] pb-2.5">
                    <h2 className="font-display text-base font-bold text-stone-900 dark:text-zinc-100">
                      Perfil nutricional de compras
                    </h2>
                    <p className="text-xs text-stone-500 dark:text-zinc-400 tabular-nums">
                      Promedio por porción declarada en {analytics.nutritionSummary.count} alimentos comprados
                    </p>
                  </div>

                  <div className="grid grid-cols-2 gap-3.5">
                    <div>
                      <div className="text-xs text-stone-500 dark:text-zinc-400">Sin azúcar añadida</div>
                      <div className="font-mono text-lg font-bold text-[#1B6B4A] dark:text-[#4CD49A] tabular-nums">
                        {analytics.nutritionSummary.zeroAddedSugarPct}%
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-stone-500 dark:text-zinc-400">Azúcar añadida prom.</div>
                      <div className="font-mono text-lg font-bold text-stone-900 dark:text-zinc-100 tabular-nums">
                        {analytics.nutritionSummary.avgAddedSugarG} g
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-stone-500 dark:text-zinc-400">Calorías prom.</div>
                      <div className="font-mono text-base font-semibold text-stone-900 dark:text-zinc-100 tabular-nums">
                        {analytics.nutritionSummary.avgCalories} kcal
                      </div>
                    </div>
                    <div>
                      <div className="text-xs text-stone-500 dark:text-zinc-400">Grasas totales prom.</div>
                      <div className="font-mono text-base font-semibold text-stone-900 dark:text-zinc-100 tabular-nums">
                        {analytics.nutritionSummary.avgFatG} g
                      </div>
                    </div>
                  </div>
                </section>
              )}
            </div>
          </div>

          {/* Detailed Receipt History by Planned Date */}
          <section className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] overflow-hidden">
            <div className="px-4 sm:px-5 py-4 border-b border-stone-100 dark:border-[#292C33] flex items-baseline justify-between">
              <h2 className="font-display text-lg font-bold text-stone-900 dark:text-zinc-100">
                Detalle por fecha de compra
              </h2>
              <span className="text-xs text-stone-500 dark:text-zinc-400 tabular-nums">
                {analytics.tripRows.length} registro{analytics.tripRows.length > 1 ? 's' : ''}
              </span>
            </div>

            <div className="divide-y divide-stone-100 dark:divide-[#292C33]">
              {analytics.tripRows.map((row) => {
                const isOpen = expandedTripId === row.trip.id;
                return (
                  <div key={row.trip.id} className="p-4 sm:px-5">
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => setExpandedTripId(isOpen ? null : row.trip.id)}
                        className="flex-1 min-w-0 text-left space-y-1"
                      >
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                          <span className="inline-flex items-center gap-1 font-semibold text-stone-800 dark:text-zinc-200">
                            <Calendar className="w-3.5 h-3.5 text-[#1B6B4A] dark:text-[#4CD49A]" />
                            <span>{formatPlannedDate(row.trip.plannedDate)}</span>
                          </span>
                          <span aria-hidden="true" className="text-stone-300 dark:text-zinc-600">·</span>
                          <span className="text-stone-600 dark:text-zinc-400">{row.trip.supermarket}</span>
                          {row.status !== 'completed' && (
                            <>
                              <span aria-hidden="true" className="text-stone-300 dark:text-zinc-600">·</span>
                              <span className="text-amber-800 dark:text-amber-400 font-medium">En curso</span>
                            </>
                          )}
                        </div>

                        <div className="text-[15px] font-semibold text-stone-900 dark:text-zinc-100">
                          {row.trip.title}
                        </div>

                        <div className="text-xs text-stone-500 dark:text-zinc-400 tabular-nums">
                          {row.items.length} artículos
                          {row.replacedCount > 0 ? ` · ${row.replacedCount} reemplazados` : ''}
                          {row.diff !== 0
                            ? ` · ${row.diff > 0 ? '+' : ''}${formatCurrency(row.diff, currency)} vs. estimado`
                            : ''}
                        </div>
                      </button>

                      <div className="flex items-center gap-2 shrink-0">
                        <div className="text-right">
                          <div className="font-mono text-base font-bold text-stone-900 dark:text-zinc-100 tabular-nums">
                            {formatCurrency(row.spent, currency)}
                          </div>
                          <button
                            type="button"
                            onClick={() => onOpenTrip(row.trip.id)}
                            className="text-xs font-medium text-[#1B6B4A] dark:text-[#4CD49A] hover:underline"
                          >
                            Ver lista
                          </button>
                        </div>

                        <button
                          type="button"
                          onClick={() => setExpandedTripId(isOpen ? null : row.trip.id)}
                          aria-label={isOpen ? 'Ocultar detalle' : 'Expandir detalle'}
                          className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-stone-500 dark:text-zinc-400 hover:bg-stone-100 dark:hover:bg-[#272A30]"
                        >
                          {isOpen ? (
                            <ChevronUp className="w-4 h-4" />
                          ) : (
                            <ChevronDown className="w-4 h-4" />
                          )}
                        </button>
                      </div>
                    </div>

                    {isOpen && (
                      <div className="mt-3.5 pt-3 border-t border-stone-100 dark:border-[#292C33] divide-y divide-stone-100 dark:divide-[#292C33]">
                        {row.items.map((item) => {
                          const isRep = item.status === 'replaced' && item.replacement;
                          const label = isRep ? item.replacement!.name : item.name;
                          const fmt = isRep
                            ? formatSaleUnit(item.replacement!.formatQuantity, item.replacement!.unit)
                            : formatSaleUnit(item.formatQuantity, item.unit);

                          return (
                            <div
                              key={item.id}
                              className="py-2 flex items-start justify-between gap-3 text-xs"
                            >
                              <div className="min-w-0">
                                <div className="font-medium text-stone-800 dark:text-zinc-200 flex items-center gap-1.5">
                                  <span>{label}</span>
                                  {isRep && (
                                    <ArrowLeftRight
                                      className="w-3 h-3 text-amber-700 dark:text-amber-400 shrink-0"
                                      aria-label="Reemplazado"
                                    />
                                  )}
                                </div>
                                <div className="text-stone-500 dark:text-zinc-400 tabular-nums">
                                  {item.quantityToBuy} × {fmt} · {formatCurrency(item.unitPrice, currency)} c/u
                                  {isRep ? ` · Reemplaza a ${item.name}` : ''}
                                </div>
                              </div>
                              <span className="font-mono font-semibold text-stone-900 dark:text-zinc-100 tabular-nums shrink-0">
                                {formatCurrency(item.unitPrice * item.quantityToBuy, currency)}
                              </span>
                            </div>
                          );
                        })}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        </>
      )}
    </div>
  );
}
