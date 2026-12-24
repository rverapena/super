import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ExternalLink,
  ImagePlus,
  Loader2,
  MapPin,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShoppingCart,
  X,
} from 'lucide-react';
import type { ScannedProductDraft, SearchSource, StorePreferences } from '../types';
import { scanProductImage, searchSupermarketProducts } from '../services/api';
import { compressImageFile, formatCurrency, formatSaleUnit } from '../utils/formatters';
import { NutritionPanel } from './NutritionPanel';

interface DiscoverAndScanViewProps {
  initialMode: 'search' | 'scan';
  preferences: StorePreferences;
  onOpenLocationSettings: () => void;
  onSaveDirectly: (draft: ScannedProductDraft, alsoAddToShopping: boolean) => void;
  onReviewInForm: (draft: ScannedProductDraft) => void;
}

const QUICK_QUERIES = [
  'Leche descremada 1L',
  'Avena integral',
  'Atún en agua',
  'Yogurt griego sin azúcar',
  'Pasta integral 500g',
];

function toImageSearchKey(productName: string): string {
  const cleaned = productName
    .replace(/\b\d+(?:[.,]\d+)?\s*(?:kg|g|gr|ml|l|lt|cc|un|pack|doc)\b/gi, ' ')
    .replace(/\b(pote|granel|sin\s+az[uú]car|sin\s+endulzar|no\s+endulzado|sabor|natural|trozo|envase|botella|lata|desechable|retornable|aprox|drenado|neto|pouch)\b/gi, ' ')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return cleaned.split(' ').slice(0, 3).join(' ');
}

async function fetchProductImageAsync(
  searchKey: string,
  signal: AbortSignal
): Promise<string | undefined> {
  if (!searchKey) return undefined;
  try {
    const resp = await fetch(
      `https://world.openfoodfacts.org/cgi/search.pl?search_terms=${encodeURIComponent(searchKey)}&search_simple=1&action=process&json=1&page_size=5&fields=image_front_small_url,image_url`,
      { signal }
    );
    if (!resp.ok) return undefined;
    const data = (await resp.json()) as {
      products?: Array<{ image_front_small_url?: string; image_url?: string }>;
    };
    const match = data.products?.find((p) => p.image_front_small_url || p.image_url);
    const url = match?.image_front_small_url || match?.image_url;
    return url && /^https?:\/\//i.test(url) ? url : undefined;
  } catch {
    return undefined;
  }
}

export function DiscoverAndScanView({
  initialMode,
  preferences,
  onOpenLocationSettings,
  onSaveDirectly,
  onReviewInForm,
}: DiscoverAndScanViewProps) {
  const [mode, setMode] = useState<'search' | 'scan'>(initialMode);

  // Sync if user navigated from MasterListView quick button
  useEffect(() => {
    setMode(initialMode);
  }, [initialMode]);

  // --- Supermarket Search State ---
  const [query, setQuery] = useState('');
  const [searching, setSearching] = useState(false);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchWarning, setSearchWarning] = useState<string | null>(null);
  const [results, setResults] = useState<ScannedProductDraft[]>([]);
  const [sources, setSources] = useState<SearchSource[]>([]);
  const [savedIndices, setSavedIndices] = useState<Set<number>>(new Set());

  // --- Camera / Image Scan State ---
  const [scanFocus, setScanFocus] = useState<'auto' | 'nutrition'>('auto');
  const [scanning, setScanning] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [scannedDraft, setScannedDraft] = useState<ScannedProductDraft | null>(null);
  const [scannedSaved, setScannedSaved] = useState(false);
  const [cameraActive, setCameraActive] = useState(false);

  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraCaptureInputRef = useRef<HTMLInputElement>(null);
  const searchAbortRef = useRef<AbortController | null>(null);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  useEffect(() => {
    return () => {
      searchAbortRef.current?.abort();
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
      }
    };
  }, []);

  useEffect(() => {
    if (mode !== 'scan') {
      stopCamera();
    }
  }, [mode]);

  const runSearch = async (term: string) => {
    const clean = term.trim();
    if (!clean) return;
    searchAbortRef.current?.abort();
    const controller = new AbortController();
    searchAbortRef.current = controller;

    setQuery(clean);
    setSearching(true);
    setSearchError(null);
    setSearchWarning(null);
    setSavedIndices(new Set());
    try {
      const data = await searchSupermarketProducts(clean, preferences, controller.signal);
      if (controller.signal.aborted) return;
      setResults(data.products);
      setSources(data.sources);
      setSearchWarning(data.warning ?? null);
      if (data.products.length === 0 && !data.warning) {
        setSearchError('No se encontraron coincidencias. Prueba con otro término.');
      } else {
        const missingPhotos = data.products.filter((p) => !p.imagePreview);
        if (missingPhotos.length > 0) {
          // Load fallback product thumbnails asynchronously only for items without catalog photos
          void (async () => {
            const uniqueKeys = Array.from(
              new Set(missingPhotos.map((p) => toImageSearchKey(p.name)).filter(Boolean))
            );
            const fallbackKey = toImageSearchKey(clean);
            const imgMap = new Map<string, string | undefined>();
            await Promise.all(
              uniqueKeys.map(async (k) => {
                let img = await fetchProductImageAsync(k, controller.signal);
                if (!img && fallbackKey && fallbackKey !== k) {
                  img = await fetchProductImageAsync(fallbackKey, controller.signal);
                }
                imgMap.set(k, img);
              })
            );
            if (controller.signal.aborted) return;
            setResults((prev) =>
              prev.map((item) => {
                if (item.imagePreview) return item;
                const k = toImageSearchKey(item.name);
                const img = imgMap.get(k);
                return img ? { ...item, imagePreview: img } : item;
              })
            );
          })();
        }
      }
    } catch (err) {
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setResults([]);
      setSources([]);
      setSearchWarning(null);
      setSearchError(err instanceof Error ? err.message : 'Error al buscar en Google.');
    } finally {
      if (searchAbortRef.current === controller) {
        setSearching(false);
      }
    }
  };

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    runSearch(query);
  };

  const startLiveCamera = async () => {
    setScanError(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      // Fallback to native mobile camera file input
      cameraCaptureInputRef.current?.click();
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1280 }, height: { ideal: 960 } },
        audio: false,
      });
      streamRef.current = stream;
      setCameraActive(true);
      requestAnimationFrame(() => {
        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          videoRef.current.play().catch(() => {});
        }
      });
    } catch {
      // If browser/iframe denies live stream, open native file/camera input cleanly
      cameraCaptureInputRef.current?.click();
    }
  };

  const processImageBlob = async (blob: Blob) => {
    setScanning(true);
    setScanError(null);
    setScannedSaved(false);
    try {
      const { base64, mimeType, thumbnailDataUrl } = await compressImageFile(blob);
      const { product } = await scanProductImage(base64, mimeType, scanFocus, preferences);
      setScannedDraft({
        ...product,
        imagePreview: thumbnailDataUrl,
      });
    } catch (err) {
      setScanError(err instanceof Error ? err.message : 'No se pudo analizar la imagen.');
    } finally {
      setScanning(false);
    }
  };

  const captureFromVideo = () => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) return;

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(video, 0, 0, canvas.width, canvas.height);
    stopCamera();

    canvas.toBlob(
      (blob) => {
        if (blob) {
          processImageBlob(blob);
        }
      },
      'image/jpeg',
      0.85
    );
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      processImageBlob(file);
    }
    e.target.value = '';
  };

  return (
    <div className="space-y-5">
      {/* Header & Mode Switch */}
      <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-4 sm:p-5 space-y-4">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-stone-900 dark:text-zinc-100">
              Buscar nuevos productos
            </h1>
            <p className="text-xs text-stone-500 dark:text-zinc-400 mt-0.5">
              Busca precios en Google o escanea un empaque y su tabla nutricional
            </p>
          </div>

          <button
            type="button"
            onClick={onOpenLocationSettings}
            className="min-h-[40px] px-3 rounded-xl border border-stone-200 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-xs font-medium text-stone-700 dark:text-zinc-300 hover:bg-stone-50 dark:hover:bg-[#32363E] flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <MapPin className="w-3.5 h-3.5 text-[#1B6B4A] dark:text-[#4CD49A]" />
            <span>
              {preferences.location} · {preferences.currency}
            </span>
          </button>
        </div>

        {/* Mode Segmented Control */}
        <div className="grid grid-cols-2 gap-1 p-1 bg-stone-100 dark:bg-[#272A30] rounded-xl">
          <button
            type="button"
            onClick={() => setMode('search')}
            className={`min-h-[44px] px-3 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
              mode === 'search'
                ? 'bg-white dark:bg-[#1F2125] text-stone-900 dark:text-zinc-100 shadow-sm'
                : 'text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-zinc-100'
            }`}
          >
            <Search className="w-4 h-4 text-[#1B6B4A] dark:text-[#4CD49A]" />
            <span>Búsqueda en Google</span>
          </button>

          <button
            type="button"
            onClick={() => setMode('scan')}
            className={`min-h-[44px] px-3 rounded-lg text-sm font-semibold flex items-center justify-center gap-2 transition-colors whitespace-nowrap ${
              mode === 'scan'
                ? 'bg-white dark:bg-[#1F2125] text-stone-900 dark:text-zinc-100 shadow-sm'
                : 'text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-zinc-100'
            }`}
          >
            <Camera className="w-4 h-4" />
            <span>Cámara y foto</span>
          </button>
        </div>
      </div>

      {/* MODE 1: SUPERMARKET SEARCH */}
      {mode === 'search' && (
        <div className="space-y-4">
          <form
            onSubmit={handleSearchSubmit}
            className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-4 sm:p-5 space-y-3.5"
          >
            <div className="flex flex-col sm:flex-row gap-2.5">
              <div className="relative flex-1">
                <Search className="w-4 h-4 text-stone-400 dark:text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder="Ej: Aceite de oliva 500 ml, Yogurt sin azúcar..."
                  className="w-full h-12 pl-10 pr-4 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A] focus:ring-2 focus:ring-[#1B6B4A]/20 dark:focus:ring-[#4CD49A]/20"
                />
              </div>
              <button
                type="submit"
                disabled={searching || !query.trim()}
                className="h-12 px-6 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 whitespace-nowrap transition-colors"
              >
                {searching ? <Loader2 className="w-4 h-4 animate-spin" /> : <Search className="w-4 h-4" />}
                <span>{searching ? 'Buscando...' : 'Buscar'}</span>
              </button>
            </div>

            <div className="flex items-center justify-between flex-wrap gap-2 text-xs text-stone-500 dark:text-zinc-400">
              <span>
                Búsqueda genérica en Google · Primeras coincidencias en{' '}
                <strong className="font-medium text-stone-700 dark:text-zinc-300">
                  {preferences.location} ({preferences.currency})
                </strong>
              </span>
              <button
                type="button"
                onClick={onOpenLocationSettings}
                className="text-[#1B6B4A] dark:text-[#4CD49A] font-medium hover:underline"
              >
                Zona y moneda
              </button>
            </div>

            {/* Quick query capsules (no scroll) */}
            <div className="flex flex-wrap items-center gap-2 pt-1">
              {QUICK_QUERIES.map((q) => (
                <button
                  key={q}
                  type="button"
                  onClick={() => runSearch(q)}
                  className="min-h-[38px] px-3.5 py-1.5 rounded-full bg-white dark:bg-[#272A30] border border-stone-200 dark:border-[#3A3F49] hover:border-[#1B6B4A]/45 dark:hover:border-[#4CD49A]/50 hover:bg-[#EBF5F0]/60 dark:hover:bg-[#32363E] text-xs font-medium text-stone-700 dark:text-zinc-300 hover:text-stone-900 dark:hover:text-zinc-100 whitespace-nowrap transition-all duration-150 active:scale-[0.97]"
                >
                  {q}
                </button>
              ))}
            </div>
          </form>

          {searchWarning && (
            <div className="p-4 rounded-2xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/60 text-sm text-amber-900 dark:text-amber-200 space-y-2">
              <p>{searchWarning}</p>
              {results.length === 0 && sources.length > 0 && (
                <div className="flex flex-wrap gap-3">
                  {sources
                    .filter((src) => /^https?:\/\//i.test(src.uri))
                    .map((src, idx) => (
                      <a
                        key={`${src.uri}-${idx}`}
                        href={src.uri}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-xs font-semibold text-[#1B6B4A] dark:text-[#4CD49A] hover:underline inline-flex items-center gap-1"
                      >
                        <span>{src.title}</span>
                        <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                      </a>
                    ))}
                </div>
              )}
            </div>
          )}

          {searchError && (
            <div className="p-4 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-sm text-red-800 dark:text-red-300">
              {searchError}
            </div>
          )}

          {searching && (
            <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-8 text-center space-y-2">
              <Loader2 className="w-6 h-6 text-[#1B6B4A] dark:text-[#4CD49A] animate-spin mx-auto" />
              <p className="text-sm font-medium text-stone-800 dark:text-zinc-200">
                Consultando primeras coincidencias en Google...
              </p>
              <p className="text-xs text-stone-500 dark:text-zinc-400">
                Obteniendo precios, tiendas y formatos disponibles en {preferences.location}
              </p>
            </div>
          )}

          {!searching && results.length > 0 && (
            <div className="space-y-4">
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                {results.map((item, idx) => {
                  const isSaved = savedIndices.has(idx);
                  return (
                    <article
                      key={`${item.name}-${idx}`}
                      className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-4 flex flex-col justify-between gap-3"
                    >
                      <div className="space-y-2.5">
                        <div className="flex items-start gap-3">
                          {item.imagePreview && (
                            <img
                              src={item.imagePreview}
                              alt={item.name}
                              referrerPolicy="no-referrer"
                              onError={(e) => {
                                e.currentTarget.style.display = 'none';
                              }}
                              className="w-16 h-16 rounded-xl object-contain border border-stone-200 dark:border-[#32363E] shrink-0 bg-white p-1"
                            />
                          )}
                          <div className="flex-1 min-w-0">
                            <div className="flex items-start justify-between gap-2">
                              <h3 className="text-[15px] font-semibold text-stone-900 dark:text-zinc-100 leading-snug">
                                {item.name}
                              </h3>
                              <span className="font-mono text-[15px] font-bold text-[#1B6B4A] dark:text-[#4CD49A] tabular-nums shrink-0">
                                {formatCurrency(item.estimatedPrice, preferences.currency)}
                              </span>
                            </div>

                            <div className="mt-1 text-xs text-stone-500 dark:text-zinc-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                              <span className="font-medium text-stone-700 dark:text-zinc-300">
                                {formatSaleUnit(item.formatQuantity, item.unit)}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>{item.supermarket}</span>
                              <span aria-hidden="true">·</span>
                              <span>{item.category}</span>
                              {item.productUrl && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <a
                                    href={item.productUrl}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="inline-flex items-center gap-0.5 text-[#1B6B4A] dark:text-[#4CD49A] hover:underline font-medium"
                                  >
                                    <span>Ver</span>
                                    <ExternalLink className="w-3 h-3" />
                                  </a>
                                </>
                              )}
                            </div>
                          </div>
                        </div>

                        {item.nutrition && (
                          <div className="pt-2 border-t border-stone-100 dark:border-[#292C33]">
                            <NutritionPanel nutrition={item.nutrition} compact />
                          </div>
                        )}
                      </div>

                      <div className="pt-2 border-t border-stone-100 dark:border-[#292C33] flex flex-wrap items-center gap-2">
                        {isSaved ? (
                          <span className="min-h-[40px] px-3 rounded-xl bg-[#EBF5F0] dark:bg-[#1B6B4A]/25 text-[#1B6B4A] dark:text-[#6EE7B7] text-xs font-semibold flex items-center gap-1.5">
                            <Check className="w-4 h-4" />
                            <span>Guardado en lista</span>
                          </span>
                        ) : (
                          <>
                            <button
                              type="button"
                              onClick={() => {
                                onSaveDirectly(item, false);
                                setSavedIndices((prev) => new Set(prev).add(idx));
                              }}
                              className="min-h-[42px] px-3.5 rounded-xl bg-stone-900 dark:bg-[#2E3239] hover:bg-[#1B6B4A] dark:hover:bg-[#22855C] text-white text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
                            >
                              <Plus className="w-4 h-4" />
                              <span>A productos</span>
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                onSaveDirectly(item, true);
                                setSavedIndices((prev) => new Set(prev).add(idx));
                              }}
                              className="min-h-[42px] px-3 rounded-xl border border-[#1B6B4A]/40 dark:border-[#4CD49A]/45 text-[#1B6B4A] dark:text-[#4CD49A] hover:bg-[#EBF5F0] dark:hover:bg-[#1B6B4A]/25 text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap transition-colors"
                            >
                              <ShoppingCart className="w-3.5 h-3.5" />
                              <span>Productos + Compras</span>
                            </button>
                          </>
                        )}

                        <button
                          type="button"
                          onClick={() => onReviewInForm(item)}
                          aria-label={`Editar ${item.name} antes de guardar`}
                          className="min-h-[42px] px-2.5 rounded-xl text-xs font-medium text-stone-600 dark:text-zinc-400 hover:bg-stone-100 dark:hover:bg-[#272A30] flex items-center gap-1 ml-auto whitespace-nowrap"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                          <span>Ajustar</span>
                        </button>
                      </div>
                    </article>
                  );
                })}
              </div>

              {sources.length > 0 && (
                <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-4 space-y-2">
                  <div className="text-xs font-semibold text-stone-700 dark:text-zinc-300">Fuentes consultadas</div>
                  <div className="flex flex-wrap gap-x-4 gap-y-1.5">
                    {sources
                      .filter((src) => /^https?:\/\//i.test(src.uri))
                      .map((src, idx) => (
                        <a
                          key={`${src.uri}-${idx}`}
                          href={src.uri}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="text-xs text-[#1B6B4A] dark:text-[#4CD49A] hover:underline inline-flex items-center gap-1 max-w-full truncate"
                        >
                          <span className="truncate">{src.title}</span>
                          <ExternalLink className="w-3 h-3 shrink-0" />
                        </a>
                      ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* MODE 2: CAMERA / IMAGE SCANNER */}
      {mode === 'scan' && (
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Capture panel */}
          <div className="lg:col-span-5 bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-4 sm:p-5 space-y-4">
            <div className="space-y-1">
              <h2 className="font-display text-lg font-bold text-stone-900 dark:text-zinc-100">Lectura por imagen</h2>
              <p className="text-xs text-stone-500 dark:text-zinc-400">
                Fotografía el empaque, la etiqueta de precio o la tabla nutricional del producto.
              </p>
            </div>

            {/* Focus mode toggle */}
            <div className="grid grid-cols-2 gap-1 p-1 bg-stone-100 dark:bg-[#272A30] rounded-xl">
              <button
                type="button"
                onClick={() => setScanFocus('auto')}
                className={`min-h-[40px] px-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  scanFocus === 'auto'
                    ? 'bg-white dark:bg-[#1F2125] text-stone-900 dark:text-zinc-100 shadow-sm'
                    : 'text-stone-600 dark:text-zinc-400'
                }`}
              >
                Empaque / Precio
              </button>
              <button
                type="button"
                onClick={() => setScanFocus('nutrition')}
                className={`min-h-[40px] px-2.5 rounded-lg text-xs font-semibold transition-colors whitespace-nowrap ${
                  scanFocus === 'nutrition'
                    ? 'bg-white dark:bg-[#1F2125] text-stone-900 dark:text-zinc-100 shadow-sm'
                    : 'text-stone-600 dark:text-zinc-400'
                }`}
              >
                Tabla nutricional
              </button>
            </div>

            {/* Hidden inputs for gallery and direct mobile camera fallback */}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/*"
              onChange={handleFileChange}
              className="hidden"
            />
            <input
              ref={cameraCaptureInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              onChange={handleFileChange}
              className="hidden"
            />

            {cameraActive ? (
              <div className="space-y-3">
                <div className="relative rounded-2xl overflow-hidden bg-stone-950 aspect-[4/3]">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className="w-full h-full object-cover"
                  />
                  {/* Framing guide */}
                  <div className="pointer-events-none absolute inset-4 border border-white/50 rounded-xl" />
                </div>

                <div className="flex items-center gap-2.5">
                  <button
                    type="button"
                    onClick={stopCamera}
                    className="h-12 px-4 rounded-xl border border-stone-300 dark:border-[#3A3F49] text-sm font-medium text-stone-700 dark:text-zinc-300 hover:bg-stone-50 dark:hover:bg-[#272A30] flex items-center gap-1.5"
                  >
                    <X className="w-4 h-4" />
                    <span>Cancelar</span>
                  </button>
                  <button
                    type="button"
                    onClick={captureFromVideo}
                    className="flex-1 h-12 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] text-white text-sm font-semibold flex items-center justify-center gap-2"
                  >
                    <Camera className="w-4 h-4" />
                    <span>Tomar foto y leer</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 gap-2.5">
                <button
                  type="button"
                  onClick={startLiveCamera}
                  disabled={scanning}
                  className="h-13 px-4 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2.5 transition-colors active:scale-[0.99]"
                >
                  <Camera className="w-5 h-5" />
                  <span>Usar cámara del dispositivo</span>
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  disabled={scanning}
                  className="h-12 px-4 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] hover:bg-stone-50 dark:hover:bg-[#32363E] disabled:opacity-60 text-stone-800 dark:text-zinc-200 text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <ImagePlus className="w-4 h-4" />
                  <span>Subir foto desde galería</span>
                </button>
              </div>
            )}

            {scanError && (
              <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-300">
                {scanError}
              </div>
            )}
          </div>

          {/* Result preview panel */}
          <div className="lg:col-span-7">
            {scanning ? (
              <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-10 text-center space-y-2.5">
                <Loader2 className="w-7 h-7 text-[#1B6B4A] dark:text-[#4CD49A] animate-spin mx-auto" />
                <p className="text-sm font-semibold text-stone-900 dark:text-zinc-100">
                  Leyendo producto e información nutricional...
                </p>
                <p className="text-xs text-stone-500 dark:text-zinc-400">
                  Extrayendo descripción, formato de venta, precio y calorías / grasas / azúcar añadida
                </p>
              </div>
            ) : scannedDraft ? (
              <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-5 space-y-4">
                <div className="flex items-start gap-4">
                  {scannedDraft.imagePreview && (
                    <img
                      src={scannedDraft.imagePreview}
                      alt={scannedDraft.name}
                      referrerPolicy="no-referrer"
                      className="w-20 h-20 rounded-xl object-cover border border-stone-200 dark:border-[#32363E] shrink-0"
                    />
                  )}
                  <div className="flex-1 min-w-0">
                    <div className="flex items-start justify-between gap-2">
                      <h3 className="font-display text-lg font-bold text-stone-900 dark:text-zinc-100 leading-snug">
                        {scannedDraft.name}
                      </h3>
                      <span className="font-mono text-lg font-bold text-[#1B6B4A] dark:text-[#4CD49A] tabular-nums shrink-0">
                        {formatCurrency(scannedDraft.estimatedPrice, preferences.currency)}
                      </span>
                    </div>

                    <div className="mt-1 text-xs text-stone-500 dark:text-zinc-400 flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
                      <span className="font-medium text-stone-800 dark:text-zinc-200">
                        {formatSaleUnit(scannedDraft.formatQuantity, scannedDraft.unit)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{scannedDraft.category}</span>
                      {scannedDraft.supermarket && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span>{scannedDraft.supermarket}</span>
                        </>
                      )}
                      <span aria-hidden="true">·</span>
                      <span>
                        {scannedDraft.priceDetectedInImage ? 'Precio leído en imagen' : 'Precio estimado'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="pt-3 border-t border-stone-100 dark:border-[#292C33]">
                  <NutritionPanel nutrition={scannedDraft.nutrition} />
                </div>

                <div className="pt-3 border-t border-stone-100 dark:border-[#292C33] flex flex-wrap items-center gap-2.5">
                  {scannedSaved ? (
                    <span className="min-h-[44px] px-4 rounded-xl bg-[#EBF5F0] dark:bg-[#1B6B4A]/25 text-[#1B6B4A] dark:text-[#6EE7B7] text-sm font-semibold flex items-center gap-2">
                      <Check className="w-4 h-4" />
                      <span>Guardado en lista de productos</span>
                    </span>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => {
                          onSaveDirectly(scannedDraft, false);
                          setScannedSaved(true);
                        }}
                        className="min-h-[44px] px-4 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] text-white text-sm font-semibold flex items-center gap-2 whitespace-nowrap transition-colors"
                      >
                        <Plus className="w-4 h-4" />
                        <span>Guardar en productos</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          onSaveDirectly(scannedDraft, true);
                          setScannedSaved(true);
                        }}
                        className="min-h-[44px] px-4 rounded-xl border border-[#1B6B4A] dark:border-[#4CD49A] text-[#1B6B4A] dark:text-[#4CD49A] hover:bg-[#EBF5F0] dark:hover:bg-[#1B6B4A]/25 text-sm font-semibold flex items-center gap-2 whitespace-nowrap transition-colors"
                      >
                        <ShoppingCart className="w-4 h-4" />
                        <span>Guardar y comprar</span>
                      </button>
                    </>
                  )}

                  <button
                    type="button"
                    onClick={() => onReviewInForm(scannedDraft)}
                    className="min-h-[44px] px-3.5 rounded-xl border border-stone-200 dark:border-[#3A3F49] text-stone-700 dark:text-zinc-300 hover:bg-stone-50 dark:hover:bg-[#272A30] text-xs font-semibold flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Pencil className="w-3.5 h-3.5" />
                    <span>Editar campos</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setScannedDraft(null);
                      setScannedSaved(false);
                    }}
                    className="min-h-[44px] px-3 rounded-xl text-xs font-medium text-stone-500 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-zinc-100 flex items-center gap-1 ml-auto whitespace-nowrap"
                  >
                    <RefreshCw className="w-3.5 h-3.5" />
                    <span>Escanear otro</span>
                  </button>
                </div>
              </div>
            ) : (
              <div className="bg-white dark:bg-[#1F2125] rounded-2xl border border-stone-200/80 dark:border-[#32363E] p-8 text-center space-y-2">
                <p className="text-sm font-semibold text-stone-800 dark:text-zinc-200">
                  Listo para capturar tu producto
                </p>
                <p className="text-xs text-stone-500 dark:text-zinc-400 max-w-md mx-auto leading-relaxed">
                  Al tomar o subir una fotografía, identificaremos automáticamente la descripción, el
                  formato de venta, el precio visible y los valores nutricionales clave (calorías,
                  grasas, azúcares añadidos y sodio) para guardarlos en tu lista de productos.
                </p>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
