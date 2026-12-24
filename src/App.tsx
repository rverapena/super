import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BarChart3,
  BookOpen,
  Camera,
  Download,
  LogOut,
  MapPin,
  Moon,
  Plus,
  RefreshCw,
  Search,
  ShoppingBasket,
  Sun,
  WifiOff,
} from 'lucide-react';
import { DEFAULT_PREFERENCES } from './data/initialData';
import type {
  MasterProduct,
  NutritionInfo,
  ProductCategory,
  ReplacementDetails,
  ScannedProductDraft,
  ShoppingListItem,
  ShoppingTrip,
  StorePreferences,
  UnitOfMeasure,
} from './types';
import {
  createId,
  formatShortDate,
  getTodayIsoDate,
  getTripStatus,
} from './utils/formatters';
import { ShoppingTripsOverview } from './components/ShoppingTripsOverview';
import { ShoppingListView } from './components/ShoppingListView';
import { MasterListView } from './components/MasterListView';
import { DiscoverAndScanView } from './components/DiscoverAndScanView';
import { ReportsView } from './components/ReportsView';
import { ProductFormSheet } from './components/ProductFormSheet';
import { LocationSettingsSheet } from './components/LocationSettingsSheet';
import { LoginScreen } from './components/LoginScreen';
import { ConfirmDialog } from './components/ConfirmDialog';
import { OperationBanner } from './components/OperationBanner';
import type { BannerState } from './components/OperationBanner';
import { usePwa } from './hooks/usePwa';
import {
  checkExistingSession,
  logoutStaticAccount,
  setAuthToken,
  setUnauthorizedHandler,
} from './services/api';
import { despensaApi } from './services/DespensaApiClient';

type AppTab = 'shopping' | 'reports' | 'master' | 'discover';

const THEME_STORAGE_KEY = 'despensa_theme_v1';

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      return localStorage.getItem(THEME_STORAGE_KEY) === 'dark' ? 'dark' : 'light';
    } catch {
      return 'light';
    }
  });
  const [authSession, setAuthSession] = useState<{ email: string } | null>(null);
  const [authChecking, setAuthChecking] = useState(true);
  const [activeTab, setActiveTab] = useState<AppTab>('shopping');
  const [selectedTripId, setSelectedTripId] = useState<string | null>(null);
  const [discoverMode, setDiscoverMode] = useState<'search' | 'scan'>('search');
  const { isOnline, canInstall, updateAvailable, promptInstall, applyUpdate } = usePwa();

  useEffect(() => {
    const root = document.documentElement;
    if (theme === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // Cache visual opcional para evitar parpadeo inicial
    }
    const themeMeta = document.querySelector<HTMLMetaElement>('meta[name="theme-color"]');
    if (themeMeta) {
      themeMeta.content = theme === 'dark' ? '#16171A' : '#F7F7F5';
    }
  }, [theme]);

  const toggleTheme = async () => {
    const nextTheme = theme === 'dark' ? 'light' : 'dark';
    setTheme(nextTheme);
    if (!authSession) return;
    try {
      await despensaApi.savePreferences({ theme: nextTheme });
    } catch (err) {
      showErrorBanner(err instanceof Error ? err.message : 'No se pudo guardar el tema en BigQuery.');
    }
  };

  const resetClientSessionState = () => {
    setAuthSession(null);
    setMasterProducts([]);
    setShoppingTrips([]);
    setDirtyTripIds(new Set());
    dirtyTripIdsRef.current = new Set();
    setSavingTripId(null);
    setPreferences(DEFAULT_PREFERENCES);
    setSelectedTripId(null);
    setBanner(null);
  };

  useEffect(() => {
    let active = true;
    checkExistingSession()
      .then((res) => {
        if (active && res.authenticated && res.email) {
          setAuthSession({ email: res.email });
        }
      })
      .finally(() => {
        if (active) setAuthChecking(false);
      });
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    setUnauthorizedHandler(() => {
      resetClientSessionState();
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const handleAuthenticated = (token: string, email: string) => {
    setAuthToken(token);
    setAuthSession({ email });
  };

  const handleLogout = async () => {
    await logoutStaticAccount();
    resetClientSessionState();
  };

  const [masterProducts, setMasterProducts] = useState<MasterProduct[]>([]);
  const [shoppingTrips, setShoppingTrips] = useState<ShoppingTrip[]>([]);
  const [dirtyTripIds, setDirtyTripIds] = useState<Set<string>>(() => new Set());
  const dirtyTripIdsRef = useRef<Set<string>>(new Set());
  const shoppingTripsRef = useRef<ShoppingTrip[]>([]);
  shoppingTripsRef.current = shoppingTrips;
  const [savingTripId, setSavingTripId] = useState<string | null>(null);
  const [preferences, setPreferences] = useState<StorePreferences>(DEFAULT_PREFERENCES);
  const [dataLoading, setDataLoading] = useState(false);

  const markTripDirty = (tripId: string) => {
    if (!dirtyTripIdsRef.current.has(tripId)) {
      const next = new Set(dirtyTripIdsRef.current);
      next.add(tripId);
      dirtyTripIdsRef.current = next;
    }
    setDirtyTripIds((prev) => {
      if (prev.has(tripId)) return prev;
      const next = new Set(prev);
      next.add(tripId);
      return next;
    });
  };

  const clearTripDirty = (tripId: string) => {
    if (dirtyTripIdsRef.current.has(tripId)) {
      const next = new Set(dirtyTripIdsRef.current);
      next.delete(tripId);
      dirtyTripIdsRef.current = next;
    }
    setDirtyTripIds((prev) => {
      if (!prev.has(tripId)) return prev;
      const next = new Set(prev);
      next.delete(tripId);
      return next;
    });
  };

  useEffect(() => {
    if (dirtyTripIds.size === 0) return;
    const handleBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', handleBeforeUnload);
    return () => window.removeEventListener('beforeunload', handleBeforeUnload);
  }, [dirtyTripIds.size]);

  // Modal / sheet states
  const [formOpen, setFormOpen] = useState(false);
  const [editingMaster, setEditingMaster] = useState<MasterProduct | null>(null);
  const [draftForForm, setDraftForForm] = useState<ScannedProductDraft | null>(null);
  const [locationSheetOpen, setLocationSheetOpen] = useState(false);
  const [banner, setBanner] = useState<BannerState | null>(null);
  const lastLocalWriteRef = useRef<number>(0);
  const syncInFlightRef = useRef<boolean>(false);
  const pendingWritesCountRef = useRef<number>(0);
  const [confirmState, setConfirmState] = useState<{
    title: string;
    description: string;
    confirmLabel: string;
    tone?: 'danger' | 'primary';
    onConfirm: () => void | Promise<void>;
  } | null>(null);

  const showSuccessBanner = (message: string) => {
    lastLocalWriteRef.current = Date.now();
    setBanner({ id: Date.now() + Math.random(), type: 'success', message });
  };

  const showErrorBanner = (message: string) => {
    setBanner({ id: Date.now() + Math.random(), type: 'error', message });
  };

  useEffect(() => {
    if (!authSession) return;
    let cancelled = false;

    const loadFromBigQuery = async () => {
      setDataLoading(true);
      try {
        const data = await despensaApi.fetchBootstrap();
        if (cancelled) return;
        setPreferences({
          location: data.preferences.location,
          supermarket: data.preferences.supermarket,
          currency: data.preferences.currency,
        });
        if (data.preferences.theme === 'dark' || data.preferences.theme === 'light') {
          setTheme(data.preferences.theme);
        }
        setMasterProducts(data.masterProducts);
        setShoppingTrips((prev) => {
          const dirtyIds = dirtyTripIdsRef.current;
          if (dirtyIds.size === 0) return data.trips;
          const localById = new Map(prev.map((t) => [t.id, t]));
          return data.trips.map((remoteTrip) =>
            dirtyIds.has(remoteTrip.id) ? (localById.get(remoteTrip.id) ?? remoteTrip) : remoteTrip
          );
        });
      } catch (err) {
        if (cancelled) return;
        showErrorBanner(
          err instanceof Error
            ? err.message
            : 'No se pudieron cargar los datos desde BigQuery.'
        );
      } finally {
        if (!cancelled) setDataLoading(false);
      }
    };

    loadFromBigQuery();

    const silentSync = async () => {
      if (cancelled || syncInFlightRef.current || pendingWritesCountRef.current > 0) return;
      if (document.visibilityState !== 'visible') return;
      if (Date.now() - lastLocalWriteRef.current < 2500) return;

      const syncStartedAt = Date.now();
      syncInFlightRef.current = true;
      try {
        const data = await despensaApi.fetchBootstrap();
        if (cancelled) return;
        if (lastLocalWriteRef.current > syncStartedAt || pendingWritesCountRef.current > 0) return;
        setMasterProducts(data.masterProducts);
        setShoppingTrips((prev) => {
          const dirtyIds = dirtyTripIdsRef.current;
          if (dirtyIds.size === 0) return data.trips;
          const localById = new Map(prev.map((t) => [t.id, t]));
          return data.trips.map((remoteTrip) =>
            dirtyIds.has(remoteTrip.id) ? (localById.get(remoteTrip.id) ?? remoteTrip) : remoteTrip
          );
        });
      } catch {
        // Silencioso en polling de fondo para no interrumpir la compra
      } finally {
        syncInFlightRef.current = false;
      }
    };

    const intervalId = window.setInterval(silentSync, 5000);
    const onFocusOrVisible = () => {
      if (document.visibilityState === 'visible') {
        silentSync();
      }
    };
    window.addEventListener('focus', onFocusOrVisible);
    document.addEventListener('visibilitychange', onFocusOrVisible);

    return () => {
      cancelled = true;
      window.clearInterval(intervalId);
      window.removeEventListener('focus', onFocusOrVisible);
      document.removeEventListener('visibilitychange', onFocusOrVisible);
    };
  }, [authSession]);

  const selectedTrip = useMemo(
    () => shoppingTrips.find((t) => t.id === selectedTripId) ?? null,
    [shoppingTrips, selectedTripId]
  );

  // Target trip when adding products from Master or Search/Scan: selected trip if open, else earliest upcoming/in-progress trip
  const targetTripForQuickAdd = useMemo(() => {
    if (selectedTrip && getTripStatus(selectedTrip) !== 'completed') {
      return selectedTrip;
    }
    const upcoming = shoppingTrips
      .filter((t) => getTripStatus(t) !== 'completed')
      .sort((a, b) => a.plannedDate.localeCompare(b.plannedDate));
    return upcoming[0] ?? null;
  }, [selectedTrip, shoppingTrips]);

  const updateTrip = (tripId: string, updater: (trip: ShoppingTrip) => ShoppingTrip) => {
    lastLocalWriteRef.current = Date.now();
    setShoppingTrips((prev) => prev.map((t) => (t.id === tripId ? updater(t) : t)));
  };

  const makeShoppingItemFromMaster = (product: MasterProduct): ShoppingListItem => ({
    id: createId('s'),
    masterProductId: product.id,
    name: product.name,
    category: product.category,
    formatQuantity: product.formatQuantity,
    unit: product.unit,
    quantityToBuy: 1,
    unitPrice: product.estimatedPrice,
    estimatedPrice: product.estimatedPrice,
    supermarket: product.supermarket,
    status: 'pending',
    nutrition: product.nutrition,
  });

  // --- Trip Management Handlers ---
  const handleCreateTrip = async (data: {
    title: string;
    plannedDate: string;
    supermarket: string;
    preloadMaster: boolean;
  }) => {
    const newTrip: ShoppingTrip = {
      id: createId('trip'),
      title: data.title,
      plannedDate: data.plannedDate,
      supermarket: data.supermarket,
      createdAt: new Date().toISOString(),
      items: data.preloadMaster ? masterProducts.map(makeShoppingItemFromMaster) : [],
    };
    try {
      const res = await despensaApi.createTrip(newTrip);
      setShoppingTrips((prev) => [res.trip, ...prev]);
      setSelectedTripId(res.trip.id);
      setActiveTab('shopping');
      showSuccessBanner(res.message || `Compra planificada para ${formatShortDate(data.plannedDate)}`);
    } catch (err) {
      showErrorBanner(err instanceof Error ? err.message : 'No se pudo crear la compra.');
    }
  };

  const handleUpdateTripMeta = async (
    tripId: string,
    data: { title: string; plannedDate: string; supermarket: string }
  ) => {
    try {
      const res = await despensaApi.updateTripMeta(tripId, data);
      updateTrip(tripId, (t) => ({
        ...t,
        title: data.title,
        plannedDate: data.plannedDate,
        supermarket: data.supermarket,
      }));
      showSuccessBanner(res.message || 'Fecha y datos de la compra actualizados');
    } catch (err) {
      showErrorBanner(err instanceof Error ? err.message : 'No se pudo actualizar la compra.');
    }
  };

  const handleToggleTripCompleted = async (tripId: string) => {
    const target = shoppingTrips.find((t) => t.id === tripId);
    if (!target) return;
    const isCurrentlyCompleted = getTripStatus(target) === 'completed';
    const nextCompletedAt = isCurrentlyCompleted ? null : new Date().toISOString();

    try {
      await despensaApi.updateTripMeta(tripId, { completedAt: nextCompletedAt });
      updateTrip(tripId, (t) => ({
        ...t,
        completedAt: nextCompletedAt ?? undefined,
      }));
      showSuccessBanner(
        isCurrentlyCompleted ? 'Compra reabierta para edición' : 'Compra marcada como realizada'
      );
    } catch (err) {
      showErrorBanner(err instanceof Error ? err.message : 'No se pudo cambiar el estado de la compra.');
    }
  };

  const handleDuplicateTrip = async (tripId: string) => {
    const source = shoppingTrips.find((t) => t.id === tripId);
    if (!source) return;
    const today = getTodayIsoDate();
    const duplicated: ShoppingTrip = {
      id: createId('trip'),
      title: `${source.title} (copia)`,
      plannedDate: today,
      supermarket: source.supermarket,
      createdAt: new Date().toISOString(),
      items: source.items.map((item) => ({
        ...item,
        id: createId('s'),
        status: 'pending',
        replacement: undefined,
      })),
    };
    try {
      const res = await despensaApi.createTrip(duplicated);
      setShoppingTrips((prev) => [res.trip, ...prev]);
      showSuccessBanner(`Compra duplicada para ${formatShortDate(today)}`);
    } catch (err) {
      showErrorBanner(err instanceof Error ? err.message : 'No se pudo duplicar la compra.');
    }
  };

  const handleSaveTripReceipt = async (
    tripId: string,
    receiptImage: string | null
  ): Promise<boolean> => {
    try {
      const res = await despensaApi.saveTripReceipt(tripId, receiptImage);
      updateTrip(tripId, (t) => ({
        ...t,
        receiptImage: receiptImage ?? undefined,
      }));
      showSuccessBanner(res.message);
      return true;
    } catch (err) {
      showErrorBanner(err instanceof Error ? err.message : 'No se pudo guardar la boleta.');
      return false;
    }
  };

  const handleApplyReceiptCorrections = async (
    tripId: string,
    updatedItems: ShoppingListItem[],
    newReceiptImage?: string | null
  ): Promise<boolean> => {
    try {
      await despensaApi.replaceTripItems(tripId, updatedItems);
      if (newReceiptImage !== undefined) {
        await despensaApi.saveTripReceipt(tripId, newReceiptImage);
      }
      updateTrip(tripId, (t) => ({
        ...t,
        items: updatedItems,
        receiptImage: newReceiptImage !== undefined ? (newReceiptImage ?? undefined) : t.receiptImage,
      }));
      clearTripDirty(tripId);
      showSuccessBanner('Precios y compras actualizados desde la boleta.');
      return true;
    } catch (err) {
      showErrorBanner(err instanceof Error ? err.message : 'No se pudieron aplicar las correcciones.');
      return false;
    }
  };

  const handleDeleteTrip = (tripId: string) => {
    const target = shoppingTrips.find((t) => t.id === tripId);
    if (!target) return;
    setConfirmState({
      title: 'Eliminar compra',
      description: `¿Eliminar "${target.title}" del historial y resumen? Esta acción no se puede deshacer.`,
      confirmLabel: 'Eliminar compra',
      tone: 'danger',
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await despensaApi.deleteTrip(tripId);
          setShoppingTrips((prev) => prev.filter((t) => t.id !== tripId));
          if (selectedTripId === tripId) {
            setSelectedTripId(null);
          }
          showSuccessBanner(res.message || 'Compra eliminada del resumen');
        } catch (err) {
          showErrorBanner(err instanceof Error ? err.message : 'No se pudo eliminar la compra.');
        }
      },
    });
  };

  // --- Shopping Item Handlers (scoped to a specific tripId) ---
  const addMasterProductToTrip = async (product: MasterProduct, explicitTripId?: string) => {
    const chosenTrip =
      (explicitTripId ? shoppingTrips.find((t) => t.id === explicitTripId) : null) ??
      targetTripForQuickAdd;

    if (!chosenTrip) {
      const today = getTodayIsoDate();
      const createdTrip: ShoppingTrip = {
        id: createId('trip'),
        title: 'Compra planificada',
        plannedDate: today,
        supermarket: preferences.supermarket.split(',')[0]?.trim() || 'Supermercado local',
        createdAt: new Date().toISOString(),
        items: [makeShoppingItemFromMaster(product)],
      };
      try {
        const res = await despensaApi.createTrip(createdTrip);
        setShoppingTrips((prev) => [res.trip, ...prev]);
        showSuccessBanner(`Creada compra (${formatShortDate(today)}) con ${product.name}`);
      } catch (err) {
        showErrorBanner(err instanceof Error ? err.message : 'No se pudo crear la compra.');
      }
      return;
    }

    if (explicitTripId) {
      updateTrip(chosenTrip.id, (trip) => {
        const existingItem = trip.items.find(
          (item) => item.masterProductId === product.id && item.status !== 'replaced'
        );
        const nextItem: ShoppingListItem = existingItem
          ? { ...existingItem, quantityToBuy: existingItem.quantityToBuy + 1 }
          : makeShoppingItemFromMaster(product);
        return {
          ...trip,
          completedAt: undefined,
          items: existingItem
            ? trip.items.map((item) => (item.id === existingItem.id ? nextItem : item))
            : [nextItem, ...trip.items],
        };
      });
      markTripDirty(chosenTrip.id);
      return;
    }

    const existing = chosenTrip.items.find(
      (item) => item.masterProductId === product.id && item.status !== 'replaced'
    );
    const nextItem: ShoppingListItem = existing
      ? { ...existing, quantityToBuy: existing.quantityToBuy + 1 }
      : makeShoppingItemFromMaster(product);

    try {
      await despensaApi.upsertTripItem(chosenTrip.id, nextItem, 0);
      if (chosenTrip.completedAt) {
        await despensaApi.updateTripMeta(chosenTrip.id, { completedAt: null });
      }
      updateTrip(chosenTrip.id, (trip) => ({
        ...trip,
        completedAt: undefined,
        items: existing
          ? trip.items.map((item) => (item.id === existing.id ? nextItem : item))
          : [nextItem, ...trip.items],
      }));
      showSuccessBanner(
        `Agregado a ${chosenTrip.title} (${formatShortDate(chosenTrip.plannedDate)})`
      );
    } catch (err) {
      showErrorBanner(err instanceof Error ? err.message : 'No se pudo agregar el producto a la compra.');
    }
  };

  const decrementMasterInTrip = (tripId: string, masterId: string) => {
    const hasItem = shoppingTripsRef.current
      .find((t) => t.id === tripId)
      ?.items.some((item) => item.masterProductId === masterId && item.status !== 'replaced');
    if (!hasItem) return;

    updateTrip(tripId, (t) => {
      const target = t.items.find(
        (item) => item.masterProductId === masterId && item.status !== 'replaced'
      );
      if (!target) return t;
      if (target.quantityToBuy <= 1) {
        return {
          ...t,
          items: t.items.filter((item) => item.id !== target.id),
        };
      }
      const updatedItem = { ...target, quantityToBuy: target.quantityToBuy - 1 };
      return {
        ...t,
        items: t.items.map((item) => (item.id === target.id ? updatedItem : item)),
      };
    });
    markTripDirty(tripId);
  };

  const handleTogglePurchased = async (tripId: string, itemId: string) => {
    const trip = shoppingTripsRef.current.find((t) => t.id === tripId);
    const target = trip?.items.find((i) => i.id === itemId);
    if (!target || target.status === 'replaced') return;

    const previousStatus = target.status;
    const previousCompletedAt = trip?.completedAt;
    const unchecking = previousStatus === 'purchased';
    const nextItem: ShoppingListItem = {
      ...target,
      status: unchecking ? 'pending' : 'purchased',
    };

    // Optimistic UI: show the checkmark immediately before persisting to BigQuery
    updateTrip(tripId, (t) => ({
      ...t,
      completedAt: unchecking ? undefined : t.completedAt,
      items: t.items.map((item) => (item.id === itemId ? nextItem : item)),
    }));

    pendingWritesCountRef.current += 1;
    try {
      await despensaApi.upsertTripItem(tripId, nextItem);
      if (unchecking && previousCompletedAt) {
        await despensaApi.updateTripMeta(tripId, { completedAt: null });
      }
      showSuccessBanner(
        unchecking ? `${target.name} marcado como pendiente` : `${target.name} marcado como comprado`
      );
    } catch (err) {
      // Roll back optimistic state if BigQuery persistence fails
      updateTrip(tripId, (t) => ({
        ...t,
        completedAt: previousCompletedAt,
        items: t.items.map((item) =>
          item.id === itemId ? { ...item, status: previousStatus } : item
        ),
      }));
      showErrorBanner(err instanceof Error ? err.message : 'No se pudo actualizar el estado del artículo.');
    } finally {
      pendingWritesCountRef.current = Math.max(0, pendingWritesCountRef.current - 1);
      lastLocalWriteRef.current = Date.now();
    }
  };

  const handleReplaceItem = async (
    tripId: string,
    itemId: string,
    replacement: ReplacementDetails,
    newUnitPrice: number,
    replacementNutrition?: NutritionInfo | null,
    replacementCategory?: ProductCategory
  ) => {
    const trip = shoppingTrips.find((t) => t.id === tripId);
    const target = trip?.items.find((i) => i.id === itemId);
    if (!target) return;

    const nextItem: ShoppingListItem = {
      ...target,
      status: 'replaced',
      replacement,
      unitPrice: newUnitPrice,
      nutrition: replacementNutrition !== undefined ? replacementNutrition : null,
      category: replacementCategory ?? target.category,
    };

    try {
      await despensaApi.upsertTripItem(tripId, nextItem);
      updateTrip(tripId, (t) => ({
        ...t,
        items: t.items.map((item) => (item.id === itemId ? nextItem : item)),
      }));
      showSuccessBanner(`Reemplazado por ${replacement.name}`);
    } catch (err) {
      showErrorBanner(err instanceof Error ? err.message : 'No se pudo registrar el reemplazo.');
    }
  };

  const handleClearReplacement = async (tripId: string, itemId: string) => {
    const trip = shoppingTrips.find((t) => t.id === tripId);
    const target = trip?.items.find((i) => i.id === itemId);
    if (!target) return;

    const originalMaster = target.masterProductId
      ? masterProducts.find((m) => m.id === target.masterProductId)
      : undefined;

    const nextItem: ShoppingListItem = {
      ...target,
      status: 'pending',
      replacement: undefined,
      unitPrice: target.estimatedPrice,
      nutrition: originalMaster ? originalMaster.nutrition : target.nutrition,
      category: originalMaster ? originalMaster.category : target.category,
    };

    try {
      await despensaApi.upsertTripItem(tripId, nextItem);
      if (trip?.completedAt) {
        await despensaApi.updateTripMeta(tripId, { completedAt: null });
      }
      updateTrip(tripId, (t) => ({
        ...t,
        completedAt: undefined,
        items: t.items.map((item) => (item.id === itemId ? nextItem : item)),
      }));
      showSuccessBanner('Artículo restaurado al original');
    } catch (err) {
      showErrorBanner(err instanceof Error ? err.message : 'No se pudo restaurar el artículo.');
    }
  };

  const handleUpdatePrice = async (
    tripId: string,
    itemId: string,
    newUnitPrice: number,
    syncMaster: boolean
  ) => {
    const trip = shoppingTrips.find((t) => t.id === tripId);
    const targetItem = trip?.items.find((item) => item.id === itemId);
    if (!targetItem) return;

    const nextItem: ShoppingListItem = { ...targetItem, unitPrice: newUnitPrice };

    try {
      await despensaApi.upsertTripItem(tripId, nextItem);
      if (syncMaster && targetItem.masterProductId) {
        await despensaApi.updateMasterProductPrice(targetItem.masterProductId, newUnitPrice);
      }

      updateTrip(tripId, (t) => ({
        ...t,
        items: t.items.map((item) => (item.id === itemId ? nextItem : item)),
      }));

      if (syncMaster && targetItem.masterProductId) {
        setMasterProducts((prev) =>
          prev.map((p) =>
            p.id === targetItem.masterProductId
              ? { ...p, estimatedPrice: newUnitPrice, updatedAt: new Date().toISOString() }
              : p
          )
        );
        showSuccessBanner('Precio actualizado en la compra y lista de productos');
      } else {
        showSuccessBanner('Precio actualizado en la compra');
      }
    } catch (err) {
      showErrorBanner(err instanceof Error ? err.message : 'No se pudo actualizar el precio.');
    }
  };

  const handleUpdateQuantity = (tripId: string, itemId: string, delta: number) => {
    const hasItem = shoppingTripsRef.current
      .find((t) => t.id === tripId)
      ?.items.some((i) => i.id === itemId);
    if (!hasItem) return;

    updateTrip(tripId, (t) => {
      const target = t.items.find((i) => i.id === itemId);
      if (!target) return t;
      const nextQty = Math.max(0, target.quantityToBuy + delta);
      if (nextQty === 0) {
        return {
          ...t,
          items: t.items.filter((item) => item.id !== itemId),
        };
      }
      const nextItem = { ...target, quantityToBuy: nextQty };
      return {
        ...t,
        items: t.items.map((item) => (item.id === itemId ? nextItem : item)),
      };
    });
    markTripDirty(tripId);
  };

  const handleSaveTripChanges = async (tripId: string) => {
    const currentTrip = shoppingTripsRef.current.find((t) => t.id === tripId);
    if (!currentTrip) return;

    setSavingTripId(tripId);
    try {
      const res = await despensaApi.replaceTripItems(tripId, currentTrip.items);
      if (currentTrip.completedAt) {
        await despensaApi.updateTripMeta(tripId, { completedAt: null });
        updateTrip(tripId, (t) => ({ ...t, completedAt: undefined }));
      }
      clearTripDirty(tripId);
      showSuccessBanner(res.message || 'Cambios guardados en BigQuery');
    } catch (err) {
      showErrorBanner(
        err instanceof Error ? err.message : 'No se pudieron grabar los cambios en BigQuery.'
      );
    } finally {
      setSavingTripId((prev) => (prev === tripId ? null : prev));
    }
  };

  const handleRemoveShoppingItem = async (tripId: string, itemId: string) => {
    try {
      const res = await despensaApi.deleteTripItem(tripId, itemId);
      updateTrip(tripId, (trip) => ({
        ...trip,
        items: trip.items.filter((item) => item.id !== itemId),
      }));
      showSuccessBanner(res.message || 'Artículo eliminado de la compra');
    } catch (err) {
      showErrorBanner(err instanceof Error ? err.message : 'No se pudo eliminar el artículo.');
    }
  };

  const handleRefreshFromBigQuery = async () => {
    setDataLoading(true);
    try {
      const data = await despensaApi.fetchBootstrap();
      setPreferences({
        location: data.preferences.location,
        supermarket: data.preferences.supermarket,
        currency: data.preferences.currency,
      });
      if (data.preferences.theme === 'dark' || data.preferences.theme === 'light') {
        setTheme(data.preferences.theme);
      }
      setMasterProducts(data.masterProducts);
      setShoppingTrips(data.trips);
      showSuccessBanner('Datos sincronizados desde BigQuery');
    } catch (err) {
      showErrorBanner(err instanceof Error ? err.message : 'No se pudo sincronizar con BigQuery.');
    } finally {
      setDataLoading(false);
    }
  };

  const handleAddCustomShoppingItem = async (
    tripId: string,
    data: {
      name: string;
      category: ProductCategory;
      formatQuantity: number;
      unit: UnitOfMeasure;
      quantityToBuy: number;
      estimatedPrice: number;
      supermarket: string;
      nutrition?: NutritionInfo | null;
      imagePreview?: string;
      alsoSaveToMaster?: boolean;
    }
  ): Promise<boolean> => {
    const trip = shoppingTrips.find((t) => t.id === tripId);
    if (!trip) return false;

    try {
      let masterProductId: string | null = null;
      if (data.alsoSaveToMaster) {
        const masterPayload: MasterProduct = {
          id: createId('m'),
          name: data.name,
          category: data.category,
          formatQuantity: data.formatQuantity,
          unit: data.unit,
          estimatedPrice: data.estimatedPrice,
          supermarket: data.supermarket,
          nutrition: data.nutrition ?? null,
          imagePreview: data.imagePreview,
          updatedAt: new Date().toISOString(),
        };
        const res = await despensaApi.createMasterProduct(masterPayload);
        masterProductId = res.product.id;
        setMasterProducts((prev) => [res.product, ...prev]);
      }

      const newItem: ShoppingListItem = {
        id: createId('s'),
        masterProductId,
        name: data.name,
        category: data.category,
        formatQuantity: data.formatQuantity,
        unit: data.unit,
        quantityToBuy: data.quantityToBuy,
        unitPrice: data.estimatedPrice,
        estimatedPrice: data.estimatedPrice,
        supermarket: data.supermarket,
        status: 'pending',
        nutrition: data.nutrition ?? null,
      };

      await despensaApi.upsertTripItem(tripId, newItem, 0);
      if (trip.completedAt) {
        await despensaApi.updateTripMeta(tripId, { completedAt: null });
      }
      updateTrip(tripId, (t) => ({
        ...t,
        completedAt: undefined,
        items: [newItem, ...t.items],
      }));
      showSuccessBanner(`"${newItem.name}" agregado a la compra`);
      return true;
    } catch (err) {
      showErrorBanner(err instanceof Error ? err.message : 'No se pudo agregar el artículo a la compra.');
      return false;
    }
  };

  const handleResetCompleted = (tripId: string) => {
    const trip = shoppingTrips.find((t) => t.id === tripId);
    if (!trip) return;
    setConfirmState({
      title: 'Desmarcar artículos',
      description: '¿Volver todos los artículos de esta compra a pendientes? Se quitarán las marcas de comprado y reemplazos.',
      confirmLabel: 'Desmarcar todo',
      tone: 'primary',
      onConfirm: async () => {
        setConfirmState(null);
        const nextItems: ShoppingListItem[] = trip.items.map((item) => ({
          ...item,
          status: 'pending',
          replacement: undefined,
        }));
        try {
          await despensaApi.replaceTripItems(tripId, nextItems);
          if (trip.completedAt) {
            await despensaApi.updateTripMeta(tripId, { completedAt: null });
          }
          updateTrip(tripId, (t) => ({
            ...t,
            completedAt: undefined,
            items: nextItems,
          }));
          clearTripDirty(tripId);
          showSuccessBanner('Todos los artículos marcados como pendientes');
        } catch (err) {
          showErrorBanner(err instanceof Error ? err.message : 'No se pudieron desmarcar los artículos.');
        }
      },
    });
  };

  const handleClearCompleted = (tripId: string) => {
    const trip = shoppingTrips.find((t) => t.id === tripId);
    if (!trip) return;
    setConfirmState({
      title: 'Limpiar artículos listos',
      description: '¿Quitar de esta lista todos los artículos ya comprados o reemplazados?',
      confirmLabel: 'Limpiar listos',
      tone: 'danger',
      onConfirm: async () => {
        setConfirmState(null);
        const nextItems = trip.items.filter((item) => item.status === 'pending');
        try {
          await despensaApi.replaceTripItems(tripId, nextItems);
          if (trip.completedAt) {
            await despensaApi.updateTripMeta(tripId, { completedAt: null });
          }
          updateTrip(tripId, (t) => ({
            ...t,
            completedAt: undefined,
            items: nextItems,
          }));
          clearTripDirty(tripId);
          showSuccessBanner('Artículos resueltos eliminados de esta compra');
        } catch (err) {
          showErrorBanner(err instanceof Error ? err.message : 'No se pudieron limpiar los artículos.');
        }
      },
    });
  };

  const handleLoadAllMaster = async (tripId: string) => {
    const nextItems = masterProducts.map(makeShoppingItemFromMaster);
    try {
      await despensaApi.replaceTripItems(tripId, nextItems);
      await despensaApi.updateTripMeta(tripId, { completedAt: null });
      updateTrip(tripId, (trip) => ({
        ...trip,
        completedAt: undefined,
        items: nextItems,
      }));
      clearTripDirty(tripId);
      showSuccessBanner(`${masterProducts.length} artículos cargados desde tu lista de productos`);
    } catch (err) {
      showErrorBanner(err instanceof Error ? err.message : 'No se pudieron cargar los productos en la compra.');
    }
  };

  // --- Master List Handlers ---
  const handleSaveMasterForm = async (
    productData: Omit<MasterProduct, 'id' | 'updatedAt'>,
    alsoAddToShopping: boolean
  ) => {
    try {
      if (editingMaster) {
        const res = await despensaApi.updateMasterProduct(editingMaster.id, productData);
        const updated = res.product;
        setMasterProducts((prev) =>
          prev.map((p) => (p.id === editingMaster.id ? updated : p))
        );
        // Sync pending items in planned/in-progress trips
        const pendingSyncCalls: Promise<unknown>[] = [];
        const nextTrips = shoppingTrips.map((trip) => {
          if (getTripStatus(trip) === 'completed') return trip;
          return {
            ...trip,
            items: trip.items.map((item) => {
              if (item.masterProductId === editingMaster.id && item.status === 'pending') {
                const syncedItem: ShoppingListItem = {
                  ...item,
                  name: updated.name,
                  category: updated.category,
                  formatQuantity: updated.formatQuantity,
                  unit: updated.unit,
                  estimatedPrice: updated.estimatedPrice,
                  unitPrice: updated.estimatedPrice,
                  supermarket: updated.supermarket,
                  nutrition: updated.nutrition,
                };
                pendingSyncCalls.push(despensaApi.upsertTripItem(trip.id, syncedItem));
                return syncedItem;
              }
              return item;
            }),
          };
        });
        if (pendingSyncCalls.length > 0) {
          await Promise.all(pendingSyncCalls);
        }
        setShoppingTrips(nextTrips);
        showSuccessBanner(res.message || 'Actualizado en la lista de productos');
      } else {
        const createdPayload: MasterProduct = {
          id: createId('m'),
          ...productData,
          updatedAt: new Date().toISOString(),
        };
        const res = await despensaApi.createMasterProduct(createdPayload);
        const created = res.product;
        setMasterProducts((prev) => [created, ...prev]);
        if (alsoAddToShopping) {
          await addMasterProductToTrip(created);
        } else {
          showSuccessBanner(res.message || `Guardado en lista de productos: ${created.name}`);
        }
      }

      setFormOpen(false);
      setEditingMaster(null);
      setDraftForForm(null);
    } catch (err) {
      showErrorBanner(err instanceof Error ? err.message : 'No se pudo guardar el producto.');
    }
  };

  const handleSaveDraftDirectly = async (
    draft: ScannedProductDraft,
    alsoAddToShopping: boolean
  ) => {
    const createdPayload: MasterProduct = {
      id: createId('m'),
      name: draft.name,
      category: draft.category,
      formatQuantity: draft.formatQuantity,
      unit: draft.unit,
      estimatedPrice: draft.estimatedPrice,
      supermarket:
        draft.supermarket ||
        preferences.supermarket.split(',')[0]?.trim() ||
        'Supermercado local',
      nutrition: draft.nutrition,
      imagePreview: draft.imagePreview,
      updatedAt: new Date().toISOString(),
    };
    try {
      const res = await despensaApi.createMasterProduct(createdPayload);
      const created = res.product;
      setMasterProducts((prev) => [created, ...prev]);
      if (alsoAddToShopping) {
        await addMasterProductToTrip(created);
      } else {
        showSuccessBanner(res.message || `Guardado en lista de productos: ${created.name}`);
      }
    } catch (err) {
      showErrorBanner(err instanceof Error ? err.message : 'No se pudo guardar el producto.');
    }
  };

  const handleDeleteMasterProduct = (id: string) => {
    const target = masterProducts.find((p) => p.id === id);
    if (!target) return;
    setConfirmState({
      title: 'Eliminar producto',
      description: `¿Eliminar "${target.name}" de tu lista de productos? Las compras ya registradas conservarán su historial.`,
      confirmLabel: 'Eliminar',
      tone: 'danger',
      onConfirm: async () => {
        setConfirmState(null);
        try {
          const res = await despensaApi.deleteMasterProduct(id);
          setMasterProducts((prev) => prev.filter((p) => p.id !== id));
          showSuccessBanner(res.message || 'Eliminado de la lista de productos');
        } catch (err) {
          showErrorBanner(err instanceof Error ? err.message : 'No se pudo eliminar el producto.');
        }
      },
    });
  };

  const plannedTripsCount = useMemo(
    () => shoppingTrips.filter((t) => getTripStatus(t) !== 'completed').length,
    [shoppingTrips]
  );

  if (authChecking) {
    return (
      <div className="min-h-dvh bg-[#F7F7F5] dark:bg-[#16171A] text-stone-900 dark:text-zinc-100 flex items-center justify-center p-6">
        <div className="text-center space-y-3">
          <img
            src="/icons/logo.jpg"
            alt="Despensa"
            className="h-12 w-auto rounded-xl object-contain mx-auto"
          />
          <p className="text-xs text-stone-500 dark:text-zinc-400">Verificando sesión...</p>
        </div>
      </div>
    );
  }

  if (!authSession) {
    return (
      <LoginScreen
        onAuthenticated={handleAuthenticated}
        theme={theme}
        onToggleTheme={toggleTheme}
      />
    );
  }

  return (
    <div className="min-h-dvh bg-[#F7F7F5] dark:bg-[#16171A] text-stone-900 dark:text-zinc-100 flex flex-col transition-colors duration-150">
      {/* Top Bar: Mobile compact header (52px) + Desktop 3-zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-[#1F2125]/95 backdrop-blur-md border-b border-stone-200/80 dark:border-[#32363E]">
        <div className="max-w-6xl mx-auto px-4 sm:px-6 h-13 lg:h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <button
            type="button"
            onClick={() => {
              setActiveTab('shopping');
              setSelectedTripId(null);
            }}
            className="inline-flex items-center gap-2 font-display text-xl font-bold tracking-tight text-stone-900 dark:text-zinc-100 whitespace-nowrap shrink-0"
          >
            <img
              src="/icons/logo.jpg"
              alt="Despensa"
              className="h-8 w-auto rounded-lg object-contain shrink-0"
            />
            <span>Despensa</span>
          </button>

          {/* Zone 2: Desktop clean single-line navigation links */}
          <nav className="hidden lg:flex items-center gap-7 text-sm font-medium">
            <button
              type="button"
              onClick={() => {
                setActiveTab('shopping');
                setSelectedTripId(null);
              }}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === 'shopping'
                  ? 'border-[#1B6B4A] dark:border-[#4CD49A] text-stone-900 dark:text-zinc-100 font-semibold'
                  : 'border-transparent text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-zinc-100'
              }`}
            >
              Compras
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('reports')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === 'reports'
                  ? 'border-[#1B6B4A] dark:border-[#4CD49A] text-stone-900 dark:text-zinc-100 font-semibold'
                  : 'border-transparent text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-zinc-100'
              }`}
            >
              Reportes
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('master')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === 'master'
                  ? 'border-[#1B6B4A] dark:border-[#4CD49A] text-stone-900 dark:text-zinc-100 font-semibold'
                  : 'border-transparent text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-zinc-100'
              }`}
            >
              Lista de productos
            </button>
            <button
              type="button"
              onClick={() => {
                setDiscoverMode('search');
                setActiveTab('discover');
              }}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === 'discover'
                  ? 'border-[#1B6B4A] dark:border-[#4CD49A] text-stone-900 dark:text-zinc-100 font-semibold'
                  : 'border-transparent text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-zinc-100'
              }`}
            >
              Buscar nuevos productos
            </button>
          </nav>

          {/* Zone 3: Install + Sync + Theme + Location + Primary CTA (desktop) */}
          <div className="flex items-center gap-1.5 sm:gap-2.5 shrink-0">
            {canInstall && (
              <button
                type="button"
                onClick={promptInstall}
                aria-label="Instalar Despensa como aplicación"
                className="min-h-[40px] px-2.5 rounded-xl border border-[#1B6B4A]/35 dark:border-[#4CD49A]/40 bg-[#EBF5F0] dark:bg-[#1B6B4A]/25 text-[#1B6B4A] dark:text-[#6EE7B7] text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
              >
                <Download className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Instalar</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleRefreshFromBigQuery}
              disabled={dataLoading}
              aria-label="Sincronizar con BigQuery"
              title="Sincronizar con BigQuery"
              className="min-h-[44px] min-w-[44px] lg:min-h-[40px] lg:min-w-[40px] flex items-center justify-center rounded-xl text-stone-600 dark:text-zinc-300 hover:text-stone-900 dark:hover:text-zinc-100 hover:bg-stone-100 dark:hover:bg-[#272A30] disabled:opacity-50 transition-colors"
            >
              <RefreshCw className={`w-4 h-4 ${dataLoading ? 'animate-spin' : ''}`} />
            </button>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro grafito'}
              title={theme === 'dark' ? 'Modo claro' : 'Modo oscuro grafito'}
              className="min-h-[44px] min-w-[44px] lg:min-h-[40px] lg:min-w-[40px] flex items-center justify-center rounded-xl text-stone-600 dark:text-zinc-300 hover:text-stone-900 dark:hover:text-zinc-100 hover:bg-stone-100 dark:hover:bg-[#272A30] transition-colors"
            >
              {theme === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>

            <button
              type="button"
              onClick={() => setLocationSheetOpen(true)}
              aria-label="Configurar ubicación, supermercados y moneda"
              className="min-h-[44px] lg:min-h-[40px] px-2.5 text-xs font-medium text-stone-600 dark:text-zinc-300 hover:text-stone-900 dark:hover:text-zinc-100 hover:bg-stone-100 dark:hover:bg-[#272A30] rounded-xl inline-flex items-center gap-1 whitespace-nowrap transition-colors"
            >
              <MapPin className="w-3.5 h-3.5 text-[#1B6B4A] dark:text-[#4CD49A]" />
              <span>{preferences.currency}</span>
            </button>

            <button
              type="button"
              onClick={() => {
                setEditingMaster(null);
                setDraftForForm(null);
                setFormOpen(true);
              }}
              className="hidden lg:inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] text-white text-xs font-semibold whitespace-nowrap shrink-0 transition-colors"
            >
              <Plus className="w-4 h-4" />
              <span>Nuevo producto</span>
            </button>
          </div>
        </div>
      </header>

      {/* Central Operation Result Banner */}
      {banner && <OperationBanner banner={banner} onDismiss={() => setBanner(null)} />}

      {/* Main Content Area */}
      <main className="flex-1 w-full max-w-6xl mx-auto px-4 sm:px-6 pt-4 pb-6 lg:py-7">
        {!isOnline && (
          <div
            role="status"
            className="mb-4 rounded-xl border border-amber-300 dark:border-amber-800/70 bg-amber-50 dark:bg-amber-950/40 px-4 py-2.5 text-xs font-medium text-amber-900 dark:text-amber-200 flex items-center gap-2"
          >
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>Sin conexión a internet. Las operaciones en BigQuery requieren conexión.</span>
          </div>
        )}
        {updateAvailable && (
          <div className="mb-4 rounded-xl border border-[#1B6B4A]/30 dark:border-[#4CD49A]/35 bg-[#EBF5F0] dark:bg-[#1B6B4A]/20 px-4 py-2.5 text-xs text-[#145338] dark:text-[#A7F3D0] flex items-center justify-between gap-3">
            <span className="font-medium">Hay una nueva versión de Despensa disponible.</span>
            <button
              type="button"
              onClick={applyUpdate}
              className="px-3 py-1.5 rounded-lg bg-[#1B6B4A] dark:bg-[#22855C] text-white font-semibold whitespace-nowrap"
            >
              Actualizar ahora
            </button>
          </div>
        )}
        {dataLoading && (
          <div className="mb-4 rounded-xl border border-stone-200 dark:border-[#32363E] bg-white dark:bg-[#1F2125] px-4 py-2.5 text-xs text-stone-600 dark:text-zinc-300">
            Sincronizando datos con BigQuery...
          </div>
        )}
        {activeTab === 'shopping' &&
          (selectedTrip ? (
            <ShoppingListView
              trip={selectedTrip}
              masterProducts={masterProducts}
              preferences={preferences}
              onBackToOverview={() => setSelectedTripId(null)}
              onUpdateTripMeta={(data) => handleUpdateTripMeta(selectedTrip.id, data)}
              onToggleTripCompleted={() => handleToggleTripCompleted(selectedTrip.id)}
              onTogglePurchased={(itemId) => handleTogglePurchased(selectedTrip.id, itemId)}
              onReplaceItem={(itemId, replacement, price, replacementNutrition, replacementCategory) =>
                handleReplaceItem(
                  selectedTrip.id,
                  itemId,
                  replacement,
                  price,
                  replacementNutrition,
                  replacementCategory
                )
              }
              onClearReplacement={(itemId) => handleClearReplacement(selectedTrip.id, itemId)}
              onUpdatePrice={(itemId, price, sync) =>
                handleUpdatePrice(selectedTrip.id, itemId, price, sync)
              }
              onUpdateQuantity={(itemId, delta) =>
                handleUpdateQuantity(selectedTrip.id, itemId, delta)
              }
              onRemoveItem={(itemId) => handleRemoveShoppingItem(selectedTrip.id, itemId)}
              onAddFromMaster={(product) => addMasterProductToTrip(product, selectedTrip.id)}
              onAddCustomItem={(data) => handleAddCustomShoppingItem(selectedTrip.id, data)}
              onAddScannedItem={(data) => handleAddCustomShoppingItem(selectedTrip.id, data)}
              onDecrementMasterInList={(masterId) =>
                decrementMasterInTrip(selectedTrip.id, masterId)
              }
              onResetCompleted={() => handleResetCompleted(selectedTrip.id)}
              onClearCompleted={() => handleClearCompleted(selectedTrip.id)}
              onLoadAllMaster={() => handleLoadAllMaster(selectedTrip.id)}
              hasUnsavedChanges={dirtyTripIds.has(selectedTrip.id)}
              isSavingChanges={savingTripId === selectedTrip.id}
              onSaveChanges={() => handleSaveTripChanges(selectedTrip.id)}
              onSaveReceiptImage={handleSaveTripReceipt}
              onApplyReceiptCorrections={handleApplyReceiptCorrections}
            />
          ) : (
            <ShoppingTripsOverview
              trips={shoppingTrips}
              preferences={preferences}
              masterCount={masterProducts.length}
              onSelectTrip={(id) => setSelectedTripId(id)}
              onCreateTrip={handleCreateTrip}
              onUpdateTripMeta={handleUpdateTripMeta}
              onDuplicateTrip={handleDuplicateTrip}
              onDeleteTrip={handleDeleteTrip}
              onOpenReports={() => setActiveTab('reports')}
              onSaveReceiptImage={handleSaveTripReceipt}
              onApplyReceiptCorrections={handleApplyReceiptCorrections}
            />
          ))}

        {activeTab === 'reports' && (
          <ReportsView
            trips={shoppingTrips}
            currency={preferences.currency}
            onOpenTrip={(tripId) => {
              setSelectedTripId(tripId);
              setActiveTab('shopping');
            }}
          />
        )}

        {activeTab === 'master' && (
          <MasterListView
            masterProducts={masterProducts}
            shoppingList={targetTripForQuickAdd?.items ?? []}
            currency={preferences.currency}
            onAddNewManual={() => {
              setEditingMaster(null);
              setDraftForForm(null);
              setFormOpen(true);
            }}
            onEditProduct={(product) => {
              setEditingMaster(product);
              setDraftForForm(null);
              setFormOpen(true);
            }}
            onDeleteProduct={handleDeleteMasterProduct}
            onAddToShoppingList={(product) => addMasterProductToTrip(product)}
            onGoToDiscover={(mode) => {
              setDiscoverMode(mode);
              setActiveTab('discover');
            }}
          />
        )}

        {activeTab === 'discover' && (
          <DiscoverAndScanView
            initialMode={discoverMode}
            preferences={preferences}
            onOpenLocationSettings={() => setLocationSheetOpen(true)}
            onSaveDirectly={handleSaveDraftDirectly}
            onReviewInForm={(draft) => {
              setEditingMaster(null);
              setDraftForForm(draft);
              setFormOpen(true);
            }}
          />
        )}
      </main>

      {/* Quiet Account & Sign-Out Footer (non-sticky) */}
      <footer className="w-full max-w-6xl mx-auto px-4 sm:px-6 pb-24 lg:pb-8 pt-2">
        <div className="border-t border-stone-200/80 dark:border-[#32363E] pt-4 flex flex-wrap items-center justify-between gap-2 text-xs text-stone-500 dark:text-zinc-400">
          <span className="truncate">Sesión activa: {authSession.email}</span>
          <button
            type="button"
            onClick={handleLogout}
            className="min-h-[40px] px-3 rounded-xl text-stone-600 dark:text-zinc-300 hover:text-stone-900 dark:hover:text-zinc-100 hover:bg-stone-200/60 dark:hover:bg-[#272A30] inline-flex items-center gap-1.5 font-medium transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Cerrar sesión</span>
          </button>
        </div>
      </footer>

      {/* Mobile Fixed Bottom Tab Bar */}
      <nav
        aria-label="Navegación principal"
        className="lg:hidden fixed bottom-0 left-0 right-0 z-40 bg-white/95 dark:bg-[#1F2125]/95 backdrop-blur-md border-t border-stone-200 dark:border-[#32363E] pb-safe"
      >
        <div className="grid grid-cols-4 h-[60px]">
          <button
            type="button"
            onClick={() => {
              setActiveTab('shopping');
              setSelectedTripId(null);
            }}
            className={`flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'shopping'
                ? 'text-[#1B6B4A] dark:text-[#4CD49A]'
                : 'text-stone-500 dark:text-zinc-400'
            }`}
          >
            <div className="relative">
              <ShoppingBasket className="w-[22px] h-[22px]" />
              {plannedTripsCount > 0 && (
                <span className="absolute -top-1 -right-3 font-mono text-[10px] font-bold text-[#1B6B4A] dark:text-[#4CD49A] tabular-nums">
                  {plannedTripsCount}
                </span>
              )}
            </div>
            <span className="text-[11px] font-semibold tracking-tight whitespace-nowrap">
              Compras
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('reports')}
            className={`flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'reports'
                ? 'text-[#1B6B4A] dark:text-[#4CD49A]'
                : 'text-stone-500 dark:text-zinc-400'
            }`}
          >
            <BarChart3 className="w-[22px] h-[22px]" />
            <span className="text-[11px] font-semibold tracking-tight whitespace-nowrap">
              Reportes
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('master')}
            className={`flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'master'
                ? 'text-[#1B6B4A] dark:text-[#4CD49A]'
                : 'text-stone-500 dark:text-zinc-400'
            }`}
          >
            <BookOpen className="w-[22px] h-[22px]" />
            <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap truncate max-w-full px-1">
              Lista de productos
            </span>
          </button>

          <button
            type="button"
            onClick={() => {
              setDiscoverMode('search');
              setActiveTab('discover');
            }}
            className={`flex flex-col items-center justify-center gap-0.5 transition-colors ${
              activeTab === 'discover'
                ? 'text-[#1B6B4A] dark:text-[#4CD49A]'
                : 'text-stone-500 dark:text-zinc-400'
            }`}
          >
            <Search className="w-[22px] h-[22px]" />
            <span className="text-[10px] font-semibold tracking-tight whitespace-nowrap truncate max-w-full px-1">
              Buscar nuevos productos
            </span>
          </button>
        </div>
      </nav>

      {/* Confirmation Dialog */}
      {confirmState && (
        <ConfirmDialog
          title={confirmState.title}
          description={confirmState.description}
          confirmLabel={confirmState.confirmLabel}
          tone={confirmState.tone}
          onConfirm={confirmState.onConfirm}
          onCancel={() => setConfirmState(null)}
        />
      )}

      {/* Create / Edit Master Product Sheet */}
      {formOpen && (
        <ProductFormSheet
          initialData={editingMaster ?? draftForForm}
          preferences={preferences}
          isEditing={Boolean(editingMaster)}
          onSave={handleSaveMasterForm}
          onClose={() => {
            setFormOpen(false);
            setEditingMaster(null);
            setDraftForForm(null);
          }}
        />
      )}

      {/* Location & Supermarket Preferences Sheet */}
      {locationSheetOpen && (
        <LocationSettingsSheet
          preferences={preferences}
          onSave={async (prefs) => {
            try {
              const res = await despensaApi.savePreferences({ ...prefs, theme });
              setPreferences({
                location: res.preferences.location,
                supermarket: res.preferences.supermarket,
                currency: res.preferences.currency,
              });
              setLocationSheetOpen(false);
              showSuccessBanner(res.message || `Zona actualizada: ${prefs.location}`);
            } catch (err) {
              showErrorBanner(err instanceof Error ? err.message : 'No se pudo guardar la zona.');
            }
          }}
          onClose={() => setLocationSheetOpen(false)}
        />
      )}
    </div>
  );
}
