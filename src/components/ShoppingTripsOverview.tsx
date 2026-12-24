import React, { useMemo, useState } from 'react';
import {
  BarChart3,
  Calendar,
  CalendarPlus,
  CheckCircle2,
  ChevronRight,
  Clock,
  Copy,
  Eye,
  Pencil,
  Receipt,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import type { ShoppingListItem, ShoppingTrip, ShoppingTripStatus, StorePreferences } from '../types';
import { SUPERMARKET_CATALOG, SUPERMARKET_GROUPS, findSupermarketInfo } from '../data/supermarkets';
import { ReceiptSheet } from './ReceiptSheet';
import { useDialogA11y } from '../hooks/useDialogA11y';
import {
  computeTripTotals,
  formatCurrency,
  formatPlannedDate,
  getTodayIsoDate,
  getTripStatus,
} from '../utils/formatters';

interface TripFormSheetProps {
  initialTrip?: ShoppingTrip | null;
  preferences: StorePreferences;
  masterCount: number;
  onSave: (data: {
    title: string;
    plannedDate: string;
    supermarket: string;
    preloadMaster: boolean;
  }) => void;
  onClose: () => void;
}

export function TripFormSheet({
  initialTrip,
  preferences,
  masterCount,
  onSave,
  onClose,
}: TripFormSheetProps) {
  useDialogA11y(onClose);
  const isEditing = Boolean(initialTrip);
  const [plannedDate, setPlannedDate] = useState(
    initialTrip?.plannedDate ?? getTodayIsoDate()
  );
  const [title, setTitle] = useState(initialTrip?.title ?? '');
  const initialStore =
    initialTrip?.supermarket ?? preferences.supermarket.split(',')[0]?.trim() ?? 'Lider';
  const matchedInitial = findSupermarketInfo(initialStore);
  const [selectedStoreOption, setSelectedStoreOption] = useState<string>(
    matchedInitial ? matchedInitial.name : initialStore ? '__other__' : 'Lider'
  );
  const [customSupermarket, setCustomSupermarket] = useState(
    matchedInitial ? '' : initialStore
  );
  const [preloadMaster, setPreloadMaster] = useState(false);

  const selectedCatalogInfo =
    selectedStoreOption !== '__other__' ? findSupermarketInfo(selectedStoreOption) : undefined;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!plannedDate) return;
    const resolvedSupermarket =
      selectedStoreOption === '__other__'
        ? customSupermarket.trim() || 'Supermercado local'
        : selectedStoreOption;
    onSave({
      title: title.trim() || `Compra ${formatPlannedDate(plannedDate)}`,
      plannedDate,
      supermarket: resolvedSupermarket,
      preloadMaster: !isEditing && preloadMaster,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-stone-950/50 dark:bg-black/70 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={isEditing ? 'Editar compra planificada' : 'Crear lista nueva'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-md bg-white dark:bg-[#1F2125] dark:border dark:border-[#32363E] rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-xl">
        <div className="sm:hidden flex justify-center pt-3 pb-1">
          <div className="w-10 h-1.5 rounded-full bg-stone-300 dark:bg-zinc-600" />
        </div>

        <div className="flex items-center justify-between px-5 py-3.5 border-b border-stone-200 dark:border-[#32363E]">
          <h2 className="font-display text-lg font-bold text-stone-900 dark:text-zinc-100">
            {isEditing ? 'Editar fecha y datos' : 'Crear lista nueva'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-stone-500 dark:text-zinc-400 hover:bg-stone-100 dark:hover:bg-[#272A30]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="p-5 space-y-4">
          <div>
            <label htmlFor="trip-date" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
              Fecha planificada
            </label>
            <input
              id="trip-date"
              type="date"
              value={plannedDate}
              onChange={(e) => setPlannedDate(e.target.value)}
              required
              className="w-full h-11 px-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm font-mono text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A] focus:ring-2 focus:ring-[#1B6B4A]/20 dark:focus:ring-[#4CD49A]/20"
            />
          </div>

          <div>
            <label htmlFor="trip-title" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
              Nombre o referencia de la compra
            </label>
            <input
              id="trip-title"
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="Ej: Compra semanal, Reposición despensa"
              className="w-full h-11 px-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A] focus:ring-2 focus:ring-[#1B6B4A]/20 dark:focus:ring-[#4CD49A]/20"
            />
          </div>

          <div>
            <label htmlFor="trip-store" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
              Supermercado
            </label>
            <select
              id="trip-store"
              value={selectedStoreOption}
              onChange={(e) => setSelectedStoreOption(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A] focus:ring-2 focus:ring-[#1B6B4A]/20 dark:focus:ring-[#4CD49A]/20"
            >
              {SUPERMARKET_GROUPS.map((group) => (
                <optgroup key={group} label={group}>
                  {SUPERMARKET_CATALOG.filter((s) => s.group === group).map((s) => (
                    <option key={s.name} value={s.name}>
                      {s.name} ({s.format})
                    </option>
                  ))}
                </optgroup>
              ))}
              <option value="__other__">Otro (escribir manualmente)</option>
            </select>

            {selectedCatalogInfo ? (
              <p className="mt-1.5 text-[11px] text-stone-500 dark:text-zinc-400">
                <span className="font-semibold text-stone-700 dark:text-zinc-300">
                  {selectedCatalogInfo.group}
                </span>{' '}
                · {selectedCatalogInfo.format}
              </p>
            ) : (
              <input
                type="text"
                value={customSupermarket}
                onChange={(e) => setCustomSupermarket(e.target.value)}
                placeholder="Nombre del supermercado o tienda"
                className="mt-2 w-full h-11 px-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A] focus:ring-2 focus:ring-[#1B6B4A]/20 dark:focus:ring-[#4CD49A]/20"
              />
            )}
          </div>

          {!isEditing && masterCount > 0 && (
            <label className="flex items-center gap-2.5 min-h-[44px] cursor-pointer">
              <input
                type="checkbox"
                checked={preloadMaster}
                onChange={(e) => setPreloadMaster(e.target.checked)}
                className="w-4 h-4 rounded accent-[#1B6B4A] dark:accent-[#22855C]"
              />
              <span className="text-sm text-stone-700 dark:text-zinc-300">
                Precargar toda la lista de productos ({masterCount} productos)
              </span>
            </label>
          )}

          <div className="flex items-center gap-3 pt-2 pb-safe">
            <button
              type="button"
              onClick={onClose}
              className="h-12 px-5 rounded-xl border border-stone-300 dark:border-[#3A3F49] text-sm font-medium text-stone-700 dark:text-zinc-300 hover:bg-stone-50 dark:hover:bg-[#272A30]"
            >
              Cancelar
            </button>
            <button
              type="submit"
              className="flex-1 h-12 px-5 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] text-white text-sm font-semibold transition-colors"
            >
              {isEditing ? 'Guardar cambios' : 'Crear y abrir lista'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface ShoppingTripsOverviewProps {
  trips: ShoppingTrip[];
  preferences: StorePreferences;
  masterCount: number;
  onSelectTrip: (tripId: string) => void;
  onCreateTrip: (data: {
    title: string;
    plannedDate: string;
    supermarket: string;
    preloadMaster: boolean;
  }) => void;
  onUpdateTripMeta: (
    tripId: string,
    data: { title: string; plannedDate: string; supermarket: string }
  ) => void;
  onDuplicateTrip: (tripId: string) => void;
  onDeleteTrip: (tripId: string) => void;
  onOpenReports: () => void;
  onSaveReceiptImage: (tripId: string, receiptImage: string | null) => Promise<boolean>;
  onApplyReceiptCorrections: (
    tripId: string,
    updatedItems: ShoppingListItem[],
    newReceiptImage?: string | null
  ) => Promise<boolean>;
}

type OverviewFilter = 'all' | 'upcoming' | 'completed';

export function ShoppingTripsOverview({
  trips,
  preferences,
  masterCount,
  onSelectTrip,
  onCreateTrip,
  onUpdateTripMeta,
  onDuplicateTrip,
  onDeleteTrip,
  onOpenReports,
  onSaveReceiptImage,
  onApplyReceiptCorrections,
}: ShoppingTripsOverviewProps) {
  const [filter, setFilter] = useState<OverviewFilter>('all');
  const [creatingTrip, setCreatingTrip] = useState(false);
  const [editingTrip, setEditingTrip] = useState<ShoppingTrip | null>(null);
  const [receiptTripId, setReceiptTripId] = useState<string | null>(null);

  const receiptTrip = useMemo(
    () => (receiptTripId ? trips.find((t) => t.id === receiptTripId) ?? null : null),
    [trips, receiptTripId]
  );

  const enrichedTrips = useMemo(() => {
    return trips.map((trip) => ({
      trip,
      status: getTripStatus(trip),
      totals: computeTripTotals(trip),
    }));
  }, [trips]);

  const summary = useMemo(() => {
    let plannedOrActiveCount = 0;
    let completedCount = 0;
    let plannedBudgetTotal = 0;
    let completedSpentTotal = 0;

    for (const entry of enrichedTrips) {
      if (entry.status === 'completed') {
        completedCount += 1;
        completedSpentTotal += entry.totals.totalSpent > 0 ? entry.totals.totalSpent : entry.totals.totalPlanned;
      } else {
        plannedOrActiveCount += 1;
        plannedBudgetTotal += entry.totals.totalPlanned;
      }
    }

    return {
      plannedOrActiveCount,
      completedCount,
      plannedBudgetTotal,
      completedSpentTotal,
    };
  }, [enrichedTrips]);

  const visibleTrips = useMemo(() => {
    const filtered = enrichedTrips.filter((entry) => {
      if (filter === 'upcoming') return entry.status !== 'completed';
      if (filter === 'completed') return entry.status === 'completed';
      return true;
    });

    // Upcoming/in-progress first sorted by plannedDate ascending; completed sorted by plannedDate descending
    return filtered.sort((a, b) => {
      const aDone = a.status === 'completed' ? 1 : 0;
      const bDone = b.status === 'completed' ? 1 : 0;
      if (aDone !== bDone) return aDone - bDone;
      if (aDone === 0) {
        return a.trip.plannedDate.localeCompare(b.trip.plannedDate);
      }
      return b.trip.plannedDate.localeCompare(a.trip.plannedDate);
    });
  }, [enrichedTrips, filter]);

  const statusMeta = (status: ShoppingTripStatus) => {
    if (status === 'completed') {
      return {
        label: 'Realizada',
        className: 'text-[#1B6B4A] dark:text-[#4CD49A] font-semibold',
        icon: <CheckCircle2 className="w-3.5 h-3.5 text-[#1B6B4A] dark:text-[#4CD49A] shrink-0" />,
      };
    }
    if (status === 'in_progress') {
      return {
        label: 'En curso',
        className: 'text-amber-800 dark:text-amber-400 font-semibold',
        icon: <ShoppingBag className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" />,
      };
    }
    return {
      label: 'Planificada',
      className: 'text-stone-600 dark:text-zinc-400 font-medium',
      icon: <Clock className="w-3.5 h-3.5 text-stone-500 dark:text-zinc-400 shrink-0" />,
    };
  };

  return (
    <div className="space-y-5">
      {/* Summary Header Card */}
      <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-stone-900 dark:text-zinc-100">
              Resumen de compras
            </h1>
            <p className="text-xs text-stone-500 dark:text-zinc-400 mt-0.5 tabular-nums">
              {summary.plannedOrActiveCount} planificadas · {summary.completedCount} realizadas
            </p>
          </div>

          <button
            type="button"
            onClick={() => setCreatingTrip(true)}
            className="min-h-[44px] px-4 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] text-white text-sm font-semibold flex items-center gap-2 whitespace-nowrap transition-colors active:scale-[0.98]"
          >
            <CalendarPlus className="w-4 h-4" />
            <span>Crear lista nueva</span>
          </button>
        </div>

        {/* High-level Totals */}
        <div className="pt-4 border-t border-stone-100 dark:border-[#292C33] grid grid-cols-2 sm:grid-cols-3 gap-4">
          <div>
            <div className="text-xs text-stone-500 dark:text-zinc-400">Presupuesto planificado</div>
            <div className="font-mono text-xl sm:text-2xl font-bold text-stone-900 dark:text-zinc-100 tabular-nums mt-0.5">
              {formatCurrency(summary.plannedBudgetTotal, preferences.currency)}
            </div>
          </div>
          <div>
            <div className="text-xs text-stone-500 dark:text-zinc-400">Total realizado</div>
            <div className="font-mono text-xl sm:text-2xl font-bold text-[#1B6B4A] dark:text-[#4CD49A] tabular-nums mt-0.5">
              {formatCurrency(summary.completedSpentTotal, preferences.currency)}
            </div>
            <button
              type="button"
              onClick={onOpenReports}
              className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-[#1B6B4A] dark:text-[#4CD49A] hover:underline"
            >
              <BarChart3 className="w-3.5 h-3.5" />
              <span>Ver reporte</span>
            </button>
          </div>
          <div className="col-span-2 sm:col-span-1 flex sm:flex-col justify-between sm:justify-start items-center sm:items-start pt-2 sm:pt-0 border-t sm:border-t-0 border-stone-100 dark:border-[#292C33]">
            <div className="text-xs text-stone-500 dark:text-zinc-400">Compras registradas</div>
            <div className="font-mono text-lg sm:text-2xl font-semibold text-stone-800 dark:text-zinc-200 tabular-nums sm:mt-0.5">
              {trips.length}
            </div>
          </div>
        </div>
      </div>

      {/* Wrapping Filter Capsules (no scroll) */}
      <div
        role="group"
        aria-label="Filtrar compras por estado"
        className="flex flex-wrap items-center gap-2"
      >
        {(
          [
            { id: 'all', label: 'Todas', count: trips.length },
            { id: 'upcoming', label: 'Planificadas', count: summary.plannedOrActiveCount },
            { id: 'completed', label: 'Realizadas', count: summary.completedCount },
          ] as const
        ).map((tab) => {
          const isActive = filter === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              aria-pressed={isActive}
              onClick={() => setFilter(tab.id)}
              className={`min-h-[40px] px-3.5 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-2 border whitespace-nowrap transition-all duration-150 active:scale-[0.97] ${
                isActive
                  ? 'bg-[#1B6B4A] dark:bg-[#22855C] text-white border-[#1B6B4A] dark:border-[#22855C] shadow-sm shadow-[#1B6B4A]/20 dark:shadow-none'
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

      {/* Trips Grid / List */}
      {visibleTrips.length === 0 ? (
        <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-8 text-center space-y-3">
          <p className="text-sm font-semibold text-stone-800 dark:text-zinc-200">
            No hay compras en esta categoría.
          </p>
          <p className="text-xs text-stone-500 dark:text-zinc-400 max-w-sm mx-auto">
            Crea una lista nueva con fecha planificada a partir de tu lista de productos.
          </p>
          <div className="pt-1">
            <button
              type="button"
              onClick={() => setCreatingTrip(true)}
              className="min-h-[44px] px-4 rounded-xl bg-[#1B6B4A] dark:bg-[#22855C] text-white text-xs font-semibold"
            >
              Crear lista nueva
            </button>
          </div>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
          {visibleTrips.map(({ trip, status, totals }) => {
            const meta = statusMeta(status);
            const isCompleted = status === 'completed';

            return (
              <article
                key={trip.id}
                className={`rounded-2xl border transition-colors flex flex-col justify-between ${
                  isCompleted
                    ? 'bg-stone-50/70 dark:bg-[#1B1D21] border-stone-200/80 dark:border-[#2C3038]'
                    : 'bg-white dark:bg-[#1F2125] border-stone-200/90 dark:border-[#32363E] hover:border-[#1B6B4A]/45 dark:hover:border-[#4CD49A]/50'
                }`}
              >
                {/* Clickable main area to open trip detail */}
                <button
                  type="button"
                  onClick={() => onSelectTrip(trip.id)}
                  className="w-full text-left p-4 sm:p-5 space-y-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1B6B4A] dark:focus-visible:ring-[#4CD49A] rounded-t-2xl"
                >
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0 space-y-1">
                      <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        <span className="inline-flex items-center gap-1 font-semibold text-stone-800 dark:text-zinc-200">
                          <Calendar className="w-3.5 h-3.5 text-[#1B6B4A] dark:text-[#4CD49A] shrink-0" />
                          <span>{formatPlannedDate(trip.plannedDate)}</span>
                        </span>
                        <span aria-hidden="true" className="text-stone-300 dark:text-zinc-600">·</span>
                        <span className={`inline-flex items-center gap-1 ${meta.className}`}>
                          {meta.icon}
                          <span>{meta.label}</span>
                        </span>
                      </div>

                      <h2 className="font-display text-lg font-bold text-stone-900 dark:text-zinc-100 leading-snug">
                        {trip.title}
                      </h2>

                      <div className="text-xs text-stone-500 dark:text-zinc-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                        <span>{trip.supermarket}</span>
                        <span aria-hidden="true">·</span>
                        <span className="tabular-nums">
                          {totals.doneCount} de {totals.totalCount} artículos
                        </span>
                        {totals.replacedCount > 0 && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-amber-800 dark:text-amber-400 font-medium tabular-nums">
                              {totals.replacedCount} reemplazado{totals.replacedCount > 1 ? 's' : ''}
                            </span>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="text-right shrink-0">
                      <div className="font-mono text-base font-bold text-stone-900 dark:text-zinc-100 tabular-nums">
                        {formatCurrency(
                          isCompleted && totals.totalSpent > 0 ? totals.totalSpent : totals.totalPlanned,
                          preferences.currency
                        )}
                      </div>
                      <div className="text-[11px] text-stone-500 dark:text-zinc-400">
                        {isCompleted ? 'Gastado' : totals.totalSpent > 0 ? `En carro: ${formatCurrency(totals.totalSpent, preferences.currency)}` : 'Estimado'}
                      </div>
                    </div>
                  </div>

                  {/* Clean progress bar */}
                  <div className="space-y-1">
                    <div className="h-1.5 w-full rounded-full bg-stone-200/80 dark:bg-[#2C3038] overflow-hidden">
                      <div
                        className={`h-full rounded-full transition-all duration-200 ${
                          isCompleted
                            ? 'bg-[#1B6B4A] dark:bg-[#2EA372]'
                            : status === 'in_progress'
                              ? 'bg-amber-600 dark:bg-amber-500'
                              : 'bg-stone-400 dark:bg-zinc-600'
                        }`}
                        style={{ width: `${totals.progressPct}%` }}
                      />
                    </div>
                  </div>
                </button>

                {/* Footer actions */}
                <div className="px-4 sm:px-5 py-2.5 border-t border-stone-100 dark:border-[#292C33] flex items-center justify-between gap-2">
                  <button
                    type="button"
                    onClick={() => onSelectTrip(trip.id)}
                    className="min-h-[40px] pr-2 text-xs font-semibold text-[#1B6B4A] dark:text-[#4CD49A] hover:text-[#145338] dark:hover:text-[#6EE7B7] inline-flex items-center gap-1 whitespace-nowrap"
                  >
                    <span>{isCompleted ? 'Ver detalle' : 'Abrir lista'}</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>

                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onClick={() => setReceiptTripId(trip.id)}
                      aria-label={trip.receiptImage ? `Ver boleta de ${trip.title}` : `Guardar boleta de ${trip.title}`}
                      title={trip.receiptImage ? 'Ver imagen de la boleta y ajustes' : 'Guardar y leer boleta'}
                      className={`min-h-[40px] flex items-center justify-center rounded-xl transition-colors ${
                        trip.receiptImage
                          ? 'px-2.5 gap-1.5 text-xs font-semibold text-[#1B6B4A] dark:text-[#6EE7B7] bg-[#EBF5F0] dark:bg-[#1B6B4A]/25 border border-[#1B6B4A]/25 dark:border-[#4CD49A]/35 hover:bg-[#d8ede2] dark:hover:bg-[#1B6B4A]/40'
                          : 'min-w-[40px] text-stone-500 dark:text-zinc-400 hover:text-[#1B6B4A] dark:hover:text-[#4CD49A] hover:bg-[#EBF5F0] dark:hover:bg-[#1B6B4A]/25'
                      }`}
                    >
                      {trip.receiptImage ? (
                        <>
                          <Eye className="w-3.5 h-3.5" />
                          <span>Ver boleta</span>
                        </>
                      ) : (
                        <Receipt className="w-4 h-4" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() => setEditingTrip(trip)}
                      aria-label={`Editar fecha de ${trip.title}`}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-stone-500 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-zinc-100 hover:bg-stone-100 dark:hover:bg-[#272A30] transition-colors"
                    >
                      <Pencil className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDuplicateTrip(trip.id)}
                      aria-label={`Duplicar ${trip.title} para nueva fecha`}
                      title="Repetir esta compra"
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-stone-500 dark:text-zinc-400 hover:text-[#1B6B4A] dark:hover:text-[#4CD49A] hover:bg-[#EBF5F0] dark:hover:bg-[#1B6B4A]/25 transition-colors"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteTrip(trip.id)}
                      aria-label={`Eliminar ${trip.title}`}
                      className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-stone-400 dark:text-zinc-500 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 transition-colors"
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

      {/* Create Trip Sheet */}
      {creatingTrip && (
        <TripFormSheet
          preferences={preferences}
          masterCount={masterCount}
          onSave={(data) => {
            onCreateTrip(data);
            setCreatingTrip(false);
          }}
          onClose={() => setCreatingTrip(false)}
        />
      )}

      {/* Edit Trip Meta Sheet */}
      {editingTrip && (
        <TripFormSheet
          initialTrip={editingTrip}
          preferences={preferences}
          masterCount={masterCount}
          onSave={(data) => {
            onUpdateTripMeta(editingTrip.id, {
              title: data.title,
              plannedDate: data.plannedDate,
              supermarket: data.supermarket,
            });
            setEditingTrip(null);
          }}
          onClose={() => setEditingTrip(null)}
        />
      )}

      {receiptTrip && (
        <ReceiptSheet
          trip={receiptTrip}
          preferences={preferences}
          onSaveReceiptImage={onSaveReceiptImage}
          onApplyReceiptCorrections={onApplyReceiptCorrections}
          onClose={() => setReceiptTripId(null)}
        />
      )}
    </div>
  );
}
