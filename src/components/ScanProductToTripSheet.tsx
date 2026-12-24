import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ImagePlus,
  Loader2,
  Minus,
  Plus,
  RefreshCw,
  X,
} from 'lucide-react';
import { PRODUCT_CATEGORIES, UNITS_OF_MEASURE } from '../types';
import type {
  NutritionInfo,
  ProductCategory,
  ScannedProductDraft,
  StorePreferences,
  UnitOfMeasure,
} from '../types';
import { scanProductImage } from '../services/api';
import { compressImageFile } from '../utils/formatters';
import { NutritionPanel } from './NutritionPanel';

export interface ScannedItemToTripPayload {
  name: string;
  category: ProductCategory;
  formatQuantity: number;
  unit: UnitOfMeasure;
  quantityToBuy: number;
  estimatedPrice: number;
  supermarket: string;
  nutrition: NutritionInfo | null;
  imagePreview?: string;
  alsoSaveToMaster: boolean;
}

interface ScanProductToTripSheetProps {
  tripTitle: string;
  defaultSupermarket: string;
  preferences: StorePreferences;
  onAddItem: (data: ScannedItemToTripPayload) => Promise<boolean> | boolean | void;
  onClose: () => void;
}

export function ScanProductToTripSheet({
  tripTitle,
  defaultSupermarket,
  preferences,
  onAddItem,
  onClose,
}: ScanProductToTripSheetProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraCaptureInputRef = useRef<HTMLInputElement>(null);
  const pressedOutsideRef = useRef(false);

  const [scanFocus, setScanFocus] = useState<'auto' | 'nutrition'>('auto');
  const [cameraActive, setCameraActive] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [scanError, setScanError] = useState<string | null>(null);
  const [addedFeedback, setAddedFeedback] = useState<string | null>(null);

  const [scannedDraft, setScannedDraft] = useState<ScannedProductDraft | null>(null);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<ProductCategory>('Abarrotes');
  const [formatQuantity, setFormatQuantity] = useState('1');
  const [unit, setUnit] = useState<UnitOfMeasure>('un');
  const [quantityToBuy, setQuantityToBuy] = useState(1);
  const [estimatedPrice, setEstimatedPrice] = useState('0');
  const [supermarket, setSupermarket] = useState(defaultSupermarket);
  const [alsoSaveToMaster, setAlsoSaveToMaster] = useState(false);

  const stopCamera = () => {
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    setCameraActive(false);
  };

  const handleClose = () => {
    stopCamera();
    onClose();
  };

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) {
      dialog.showModal();
    }
    return () => {
      if (streamRef.current) {
        streamRef.current.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
      }
    };
  }, []);

  const populateFormFromDraft = (draft: ScannedProductDraft) => {
    setScannedDraft(draft);
    setName(draft.name);
    setCategory(draft.category);
    setFormatQuantity(String(draft.formatQuantity || 1));
    setUnit(draft.unit);
    setQuantityToBuy(1);
    setEstimatedPrice(String(draft.estimatedPrice ?? 0));
    setSupermarket(draft.supermarket || defaultSupermarket);
    setAddedFeedback(null);
  };

  const startLiveCamera = async () => {
    setScanError(null);
    setAddedFeedback(null);
    if (!navigator.mediaDevices?.getUserMedia) {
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
      cameraCaptureInputRef.current?.click();
    }
  };

  const processImageBlob = async (blob: Blob) => {
    setScanning(true);
    setScanError(null);
    setAddedFeedback(null);
    try {
      const { base64, mimeType, thumbnailDataUrl } = await compressImageFile(blob);
      const { product } = await scanProductImage(base64, mimeType, scanFocus, preferences);
      populateFormFromDraft({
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

  const buildPayload = (): ScannedItemToTripPayload | null => {
    if (!name.trim()) return null;
    const fmtQty = parseFloat(formatQuantity.replace(',', '.'));
    const price = parseFloat(estimatedPrice.replace(',', '.'));

    return {
      name: name.trim(),
      category,
      formatQuantity: Number.isFinite(fmtQty) && fmtQty > 0 ? fmtQty : 1,
      unit,
      quantityToBuy: Math.max(1, quantityToBuy),
      estimatedPrice: Number.isFinite(price) && price >= 0 ? price : 0,
      supermarket: supermarket.trim() || defaultSupermarket || 'Supermercado local',
      nutrition: scannedDraft?.nutrition ?? null,
      imagePreview: scannedDraft?.imagePreview,
      alsoSaveToMaster,
    };
  };

  const submitScannedItem = async (continueScanning: boolean) => {
    const payload = buildPayload();
    if (!payload || submitting) return;

    setSubmitting(true);
    try {
      const result = await onAddItem(payload);
      if (result === false) return;
      if (continueScanning) {
        setAddedFeedback(`"${payload.name}" agregado a ${tripTitle}`);
        setScannedDraft(null);
        setName('');
        setQuantityToBuy(1);
        setEstimatedPrice('0');
      } else {
        handleClose();
      }
    } finally {
      setSubmitting(false);
    }
  };

  const handleFormSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    void submitScannedItem(false);
  };

  const isOutsideDialog = (e: React.PointerEvent<HTMLDialogElement>) => {
    const dialog = dialogRef.current;
    if (!dialog) return false;
    const rect = dialog.getBoundingClientRect();
    return (
      e.clientX < rect.left ||
      e.clientX > rect.right ||
      e.clientY < rect.top ||
      e.clientY > rect.bottom
    );
  };

  return (
    <dialog
      ref={dialogRef}
      closedby="any"
      aria-labelledby="scan-trip-dialog-title"
      onCancel={(e) => {
        e.preventDefault();
        handleClose();
      }}
      onPointerDown={(e) => {
        pressedOutsideRef.current = isOutsideDialog(e);
      }}
      onPointerUp={(e) => {
        if (pressedOutsideRef.current && isOutsideDialog(e)) {
          handleClose();
        }
        pressedOutsideRef.current = false;
      }}
      className="m-auto w-full max-w-lg max-h-[92dvh] p-0 bg-white dark:bg-[#1F2125] dark:border dark:border-[#32363E] rounded-t-3xl sm:rounded-3xl shadow-xl overflow-hidden backdrop:bg-stone-950/55 dark:backdrop:bg-black/75 backdrop:backdrop-blur-[2px] open:flex open:flex-col self-end sm:self-center"
    >
      <div className="sm:hidden flex justify-center pt-3 pb-1 shrink-0">
        <div className="w-10 h-1.5 rounded-full bg-stone-300 dark:bg-zinc-600" />
      </div>

      <div className="flex items-center justify-between px-5 py-3.5 border-b border-stone-200 dark:border-[#32363E] shrink-0">
        <div className="min-w-0 pr-2">
          <h1
            id="scan-trip-dialog-title"
            className="font-display text-lg font-bold text-stone-900 dark:text-zinc-100"
          >
            Leer producto con cámara
          </h1>
          <p className="text-xs text-stone-500 dark:text-zinc-400 truncate">
            Agregar directo a <span className="font-semibold">{tripTitle}</span>
          </p>
        </div>
        <button
          type="button"
          onClick={handleClose}
          aria-label="Cerrar"
          className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-stone-500 dark:text-zinc-400 hover:bg-stone-100 dark:hover:bg-[#272A30]"
        >
          <X className="w-5 h-5" />
        </button>
      </div>

      <div className="overflow-y-auto p-5 space-y-4">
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

        {addedFeedback && (
          <div className="p-3 rounded-xl bg-[#EBF5F0] dark:bg-[#1B6B4A]/25 border border-[#1B6B4A]/25 dark:border-[#4CD49A]/35 text-xs font-semibold text-[#1B6B4A] dark:text-[#6EE7B7] flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{addedFeedback}</span>
          </div>
        )}

        {scanError && (
          <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-300">
            {scanError}
          </div>
        )}

        {scanning ? (
          <div className="py-10 px-4 text-center space-y-2.5">
            <Loader2 className="w-8 h-8 text-[#1B6B4A] dark:text-[#4CD49A] animate-spin mx-auto" />
            <p className="text-sm font-semibold text-stone-900 dark:text-zinc-100">
              Leyendo producto e información nutricional...
            </p>
            <p className="text-xs text-stone-500 dark:text-zinc-400">
              Extrayendo nombre, formato de venta, precio visible y nutrientes clave.
            </p>
          </div>
        ) : scannedDraft ? (
          <form onSubmit={handleFormSubmit} className="space-y-4">
            <div className="flex items-start gap-3">
              {scannedDraft.imagePreview && (
                <img
                  src={scannedDraft.imagePreview}
                  alt={scannedDraft.name}
                  className="w-16 h-16 rounded-xl object-cover border border-stone-200 dark:border-[#32363E] shrink-0 bg-white"
                />
              )}
              <div className="flex-1 min-w-0">
                <label
                  htmlFor="scan-trip-name"
                  className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1"
                >
                  Producto detectado
                </label>
                <input
                  id="scan-trip-name"
                  type="text"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm font-medium text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
                />
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
              <div>
                <label
                  htmlFor="scan-trip-price"
                  className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1"
                >
                  Precio ({preferences.currency})
                </label>
                <input
                  id="scan-trip-price"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  value={estimatedPrice}
                  onChange={(e) => setEstimatedPrice(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm font-mono tabular-nums text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
                />
              </div>

              <div>
                <span className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
                  Cantidad
                </span>
                <div className="flex items-center h-11 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setQuantityToBuy((q) => Math.max(1, q - 1))}
                    aria-label="Disminuir cantidad"
                    className="w-10 h-full flex items-center justify-center text-stone-600 dark:text-zinc-300 hover:bg-stone-100 dark:hover:bg-[#32363E]"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="flex-1 text-center font-mono text-sm font-semibold tabular-nums text-stone-900 dark:text-zinc-100">
                    {quantityToBuy}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuantityToBuy((q) => q + 1)}
                    aria-label="Aumentar cantidad"
                    className="w-10 h-full flex items-center justify-center text-stone-600 dark:text-zinc-300 hover:bg-stone-100 dark:hover:bg-[#32363E]"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>
              </div>

              <div className="col-span-2 sm:col-span-1">
                <label
                  htmlFor="scan-trip-cat"
                  className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1"
                >
                  Categoría
                </label>
                <select
                  id="scan-trip-cat"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ProductCategory)}
                  className="w-full h-11 px-2.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
                >
                  {PRODUCT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-3 gap-2.5">
              <div>
                <label
                  htmlFor="scan-trip-fmt"
                  className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1"
                >
                  Formato
                </label>
                <input
                  id="scan-trip-fmt"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0.01"
                  value={formatQuantity}
                  onChange={(e) => setFormatQuantity(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm font-mono tabular-nums text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
                />
              </div>
              <div>
                <label
                  htmlFor="scan-trip-unit"
                  className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1"
                >
                  Unidad
                </label>
                <select
                  id="scan-trip-unit"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value as UnitOfMeasure)}
                  className="w-full h-11 px-2.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
                >
                  {UNITS_OF_MEASURE.map((u) => (
                    <option key={u.value} value={u.value}>
                      {u.value}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label
                  htmlFor="scan-trip-store"
                  className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1"
                >
                  Supermercado
                </label>
                <input
                  id="scan-trip-store"
                  type="text"
                  value={supermarket}
                  onChange={(e) => setSupermarket(e.target.value)}
                  className="w-full h-11 px-3 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
                />
              </div>
            </div>

            {scannedDraft.nutrition && (
              <div className="pt-2 border-t border-stone-100 dark:border-[#292C33]">
                <NutritionPanel nutrition={scannedDraft.nutrition} compact />
              </div>
            )}

            <label className="flex items-center gap-2.5 text-xs text-stone-700 dark:text-zinc-300 cursor-pointer select-none pt-1">
              <input
                type="checkbox"
                checked={alsoSaveToMaster}
                onChange={(e) => setAlsoSaveToMaster(e.target.checked)}
                className="w-4 h-4 rounded accent-[#1B6B4A]"
              />
              <span>Guardar también en mi catálogo de productos</span>
            </label>

            <div className="flex flex-wrap items-center gap-2 pt-2 pb-safe">
              <button
                type="button"
                onClick={() => {
                  setScannedDraft(null);
                  setScanError(null);
                }}
                disabled={submitting}
                className="min-h-[44px] px-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] text-xs font-semibold text-stone-700 dark:text-zinc-300 hover:bg-stone-50 dark:hover:bg-[#272A30] inline-flex items-center gap-1.5"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Repetir</span>
              </button>

              <button
                type="button"
                onClick={() => void submitScannedItem(true)}
                disabled={submitting || !name.trim()}
                className="min-h-[44px] px-3.5 rounded-xl border border-[#1B6B4A] dark:border-[#4CD49A] text-[#1B6B4A] dark:text-[#4CD49A] hover:bg-[#EBF5F0] dark:hover:bg-[#1B6B4A]/25 disabled:opacity-60 text-xs font-semibold inline-flex items-center gap-1.5"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Agregar y seguir</span>
              </button>

              <button
                type="submit"
                disabled={submitting || !name.trim()}
                className="flex-1 min-h-[44px] px-4 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-1.5 transition-colors"
              >
                {submitting ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : (
                  <Check className="w-4 h-4" />
                )}
                <span>Agregar a lista</span>
              </button>
            </div>
          </form>
        ) : (
          <div className="space-y-4">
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

            {cameraActive ? (
              <div className="space-y-3">
                <div className="relative rounded-2xl overflow-hidden bg-stone-950 aspect-[4/3]">
                  <video
                    ref={videoRef}
                    playsInline
                    muted
                    className="w-full h-full object-cover"
                  />
                  <div className="pointer-events-none absolute inset-4 border border-white/50 rounded-xl" />
                </div>

                <div className="flex items-center gap-2.5 pb-safe">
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
              <div className="grid grid-cols-1 gap-2.5 pb-safe">
                <button
                  type="button"
                  autoFocus
                  onClick={startLiveCamera}
                  className="h-13 px-4 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] text-white text-sm font-semibold flex items-center justify-center gap-2.5 transition-colors active:scale-[0.99]"
                >
                  <Camera className="w-5 h-5" />
                  <span>Usar cámara del dispositivo</span>
                </button>

                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="h-12 px-4 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] hover:bg-stone-50 dark:hover:bg-[#32363E] text-stone-800 dark:text-zinc-200 text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
                >
                  <ImagePlus className="w-4 h-4" />
                  <span>Subir foto desde galería</span>
                </button>

                <p className="text-[11px] text-stone-500 dark:text-zinc-400 text-center pt-1">
                  Fotografía el empaque o la etiqueta de precio para leer nombre, formato, precio y nutrientes.
                </p>
              </div>
            )}
          </div>
        )}
      </div>
    </dialog>
  );
}
