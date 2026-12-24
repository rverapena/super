import React, { useEffect, useRef, useState } from 'react';
import {
  Camera,
  Check,
  ImagePlus,
  Loader2,
  Receipt,
  Save,
  ScanText,
  Trash2,
  X,
} from 'lucide-react';
import type {
  ProductCategory,
  ScannedReceiptItem,
  ShoppingListItem,
  ShoppingTrip,
  StorePreferences,
  UnitOfMeasure,
} from '../types';
import { scanReceiptImage } from '../services/api';
import { compressReceiptImageFile, createId, formatCurrency } from '../utils/formatters';
import { resolveProductCategory } from '../utils/categories';

interface EditableReceiptLine extends ScannedReceiptItem {
  key: string;
  include: boolean;
  markPurchased: boolean;
}

interface ReceiptSheetProps {
  trip: ShoppingTrip;
  preferences: StorePreferences;
  onSaveReceiptImage: (tripId: string, receiptImage: string | null) => Promise<boolean>;
  onApplyReceiptCorrections: (
    tripId: string,
    updatedItems: ShoppingListItem[],
    newReceiptImage?: string | null
  ) => Promise<boolean>;
  onClose: () => void;
}

export function ReceiptSheet({
  trip,
  preferences,
  onSaveReceiptImage,
  onApplyReceiptCorrections,
  onClose,
}: ReceiptSheetProps) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  const videoRef = useRef<HTMLVideoElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraCaptureInputRef = useRef<HTMLInputElement>(null);
  const pressedOutsideRef = useRef(false);

  const [activeImage, setActiveImage] = useState<string | null>(trip.receiptImage ?? null);
  const [cameraActive, setCameraActive] = useState(false);
  const [savingImage, setSavingImage] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [applying, setApplying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);

  const [receiptStore, setReceiptStore] = useState('');
  const [receiptTotal, setReceiptTotal] = useState<number>(0);
  const [lines, setLines] = useState<EditableReceiptLine[] | null>(null);
  const [removeUnmatched, setRemoveUnmatched] = useState(true);

  const currency = preferences.currency;
  const hasUnsavedImage = activeImage !== (trip.receiptImage ?? null);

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

  const startLiveCamera = async () => {
    setError(null);
    setStatusMessage(null);
    if (!navigator.mediaDevices?.getUserMedia) {
      cameraCaptureInputRef.current?.click();
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: { ideal: 'environment' }, width: { ideal: 1600 }, height: { ideal: 1200 } },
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

  const loadImageBlob = async (blob: Blob) => {
    setError(null);
    setStatusMessage(null);
    try {
      const { base64, mimeType } = await compressReceiptImageFile(blob, 1400, 3200, 0.88);
      const dataUrl = `data:${mimeType};base64,${base64}`;
      setActiveImage(dataUrl);
      setLines(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo procesar la imagen de la boleta.');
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
          void loadImageBlob(blob);
        }
      },
      'image/jpeg',
      0.85
    );
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      void loadImageBlob(file);
    }
    e.target.value = '';
  };

  const handleSaveImageOnly = async () => {
    if (!activeImage || savingImage) return;
    setSavingImage(true);
    setError(null);
    try {
      const ok = await onSaveReceiptImage(trip.id, activeImage);
      if (ok) {
        setStatusMessage('Boleta guardada en la compra.');
      }
    } finally {
      setSavingImage(false);
    }
  };

  const handleDeleteReceipt = async () => {
    if (savingImage) return;
    if (!trip.receiptImage) {
      setActiveImage(null);
      setLines(null);
      return;
    }
    setSavingImage(true);
    setError(null);
    try {
      const ok = await onSaveReceiptImage(trip.id, null);
      if (ok) {
        setActiveImage(null);
        setLines(null);
        setStatusMessage('Boleta eliminada.');
      }
    } finally {
      setSavingImage(false);
    }
  };

  const handleScanReceipt = async () => {
    if (!activeImage || scanning) return;
    setScanning(true);
    setError(null);
    setStatusMessage(null);
    try {
      const base64 = activeImage.includes(',') ? activeImage.split(',')[1] : activeImage;
      const mimeMatch = activeImage.match(/^data:(image\/[^;]+);base64,/);
      const mimeType = mimeMatch?.[1] || 'image/jpeg';

      const result = await scanReceiptImage(base64, mimeType, preferences, trip.items);
      setReceiptStore(result.supermarket || trip.supermarket);
      setReceiptTotal(result.receiptTotal || 0);
      setLines(
        result.items.map((item, idx) => ({
          ...item,
          key: `${idx}-${item.receiptName}`,
          include: true,
          markPurchased: true,
        }))
      );
      if (result.items.length === 0) {
        setError('No se detectaron productos legibles en la boleta. Intenta con una foto más nítida.');
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo leer la boleta.');
    } finally {
      setScanning(false);
    }
  };

  const updateLine = (key: string, patch: Partial<EditableReceiptLine>) => {
    setLines((prev) => {
      if (!prev) return prev;
      const nextMatchedId = typeof patch.matchedItemId === 'string' ? patch.matchedItemId : undefined;
      return prev.map((line) => {
        if (line.key === key) {
          return { ...line, ...patch };
        }
        // Keep 1-to-1 matching: if another line held this matchedItemId, detach it
        if (nextMatchedId && line.matchedItemId === nextMatchedId) {
          return { ...line, matchedItemId: '' };
        }
        return line;
      });
    });
  };

  const handleApplyCorrections = async () => {
    if (!lines || applying) return;
    setApplying(true);
    setError(null);

    try {
      const included = lines.filter((l) => l.include);
      const updatesById = new Map<string, EditableReceiptLine>();
      const newItems: ShoppingListItem[] = [];

      for (const line of included) {
        if (line.matchedItemId && !updatesById.has(line.matchedItemId)) {
          updatesById.set(line.matchedItemId, line);
        } else {
          newItems.push({
            id: createId('s'),
            masterProductId: null,
            name: line.receiptName.trim() || 'Artículo de boleta',
            category: resolveProductCategory(line.category, line.receiptName),
            formatQuantity: Math.max(0.01, Number(line.formatQuantity) || 1),
            unit: (line.unit || 'un') as UnitOfMeasure,
            quantityToBuy: Math.max(1, Math.round(Number(line.quantity) || 1)),
            unitPrice: Math.max(0, Number(line.unitPrice) || 0),
            estimatedPrice: Math.max(0, Number(line.unitPrice) || 0),
            supermarket: receiptStore || trip.supermarket,
            status: line.markPurchased ? 'purchased' : 'pending',
            nutrition: null,
          });
        }
      }

      const updatedExisting = (
        removeUnmatched ? trip.items.filter((item) => updatesById.has(item.id)) : trip.items
      ).map((item) => {
        const match = updatesById.get(item.id);
        if (!match) return item;
        const nextPrice = Math.max(0, Number(match.unitPrice) || 0);
        const nextQty = Math.max(1, Math.round(Number(match.quantity) || item.quantityToBuy));
        return {
          ...item,
          unitPrice: nextPrice,
          quantityToBuy: nextQty,
          status: match.markPurchased ? ('purchased' as const) : item.status,
        };
      });

      const finalItems = [...newItems, ...updatedExisting];
      const ok = await onApplyReceiptCorrections(
        trip.id,
        finalItems,
        hasUnsavedImage ? activeImage : undefined
      );
      if (ok) {
        handleClose();
      }
    } finally {
      setApplying(false);
    }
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
      aria-labelledby="receipt-dialog-title"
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
      className="m-auto w-full max-w-2xl max-h-[92dvh] p-0 bg-white dark:bg-[#1F2125] dark:border dark:border-[#32363E] rounded-t-3xl sm:rounded-3xl shadow-xl overflow-hidden backdrop:bg-stone-950/55 dark:backdrop:bg-black/75 backdrop:backdrop-blur-[2px] open:flex open:flex-col self-end sm:self-center"
    >
      <div className="sm:hidden flex justify-center pt-3 pb-1 shrink-0">
        <div className="w-10 h-1.5 rounded-full bg-stone-300 dark:bg-zinc-600" />
      </div>

      <div className="flex items-center justify-between px-5 py-3.5 border-b border-stone-200 dark:border-[#32363E] shrink-0">
        <div className="min-w-0 pr-2 flex items-center gap-2.5">
          <div className="w-9 h-9 rounded-xl bg-[#EBF5F0] dark:bg-[#1B6B4A]/25 text-[#1B6B4A] dark:text-[#4CD49A] flex items-center justify-center shrink-0">
            <Receipt className="w-4 h-4" />
          </div>
          <div className="min-w-0">
            <h1
              id="receipt-dialog-title"
              className="font-display text-lg font-bold text-stone-900 dark:text-zinc-100 truncate"
            >
              Boleta de la compra
            </h1>
            <p className="text-xs text-stone-500 dark:text-zinc-400 truncate">
              {trip.title} · {trip.supermarket}
            </p>
          </div>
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

        {statusMessage && (
          <div className="p-3 rounded-xl bg-[#EBF5F0] dark:bg-[#1B6B4A]/25 border border-[#1B6B4A]/25 dark:border-[#4CD49A]/35 text-xs font-semibold text-[#1B6B4A] dark:text-[#6EE7B7] flex items-center gap-2">
            <Check className="w-4 h-4 shrink-0" />
            <span>{statusMessage}</span>
          </div>
        )}

        {error && (
          <div className="p-3.5 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-300">
            {error}
          </div>
        )}

        {/* Camera / Image capture or preview */}
        {cameraActive ? (
          <div className="space-y-3">
            <div className="relative rounded-2xl overflow-hidden bg-stone-950 aspect-[3/4] max-h-[55dvh] mx-auto">
              <video
                ref={videoRef}
                playsInline
                muted
                className="w-full h-full object-cover"
              />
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
                <span>Capturar boleta</span>
              </button>
            </div>
          </div>
        ) : activeImage ? (
          <div className="space-y-3">
            <div className="rounded-2xl border border-stone-200 dark:border-[#32363E] bg-stone-50 dark:bg-[#16171A] p-2 flex justify-center">
              <img
                src={activeImage}
                alt={`Boleta de ${trip.title}`}
                className="max-h-64 rounded-xl object-contain"
              />
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {hasUnsavedImage && (
                <button
                  type="button"
                  onClick={() => void handleSaveImageOnly()}
                  disabled={savingImage || scanning || applying}
                  className="min-h-[42px] px-3.5 rounded-xl border border-[#1B6B4A] dark:border-[#4CD49A] text-[#1B6B4A] dark:text-[#4CD49A] hover:bg-[#EBF5F0] dark:hover:bg-[#1B6B4A]/25 text-xs font-semibold inline-flex items-center gap-1.5"
                >
                  {savingImage ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>Guardar boleta</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => void handleScanReceipt()}
                disabled={scanning || savingImage || applying}
                className="flex-1 min-h-[42px] px-4 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] disabled:opacity-60 text-white text-xs sm:text-sm font-semibold inline-flex items-center justify-center gap-2"
              >
                {scanning ? (
                  <>
                    <Loader2 className="w-4 h-4 animate-spin" />
                    <span>Leyendo boleta...</span>
                  </>
                ) : (
                  <>
                    <ScanText className="w-4 h-4" />
                    <span>Leer ítems para corregir precios</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                disabled={scanning || savingImage || applying}
                className="min-h-[42px] px-3 rounded-xl border border-stone-300 dark:border-[#3A3F49] text-xs font-semibold text-stone-700 dark:text-zinc-300 hover:bg-stone-50 dark:hover:bg-[#272A30] inline-flex items-center gap-1.5"
              >
                <ImagePlus className="w-3.5 h-3.5" />
                <span>Cambiar</span>
              </button>

              <button
                type="button"
                onClick={() => void handleDeleteReceipt()}
                disabled={scanning || savingImage || applying}
                aria-label="Eliminar boleta"
                className="min-h-[42px] min-w-[42px] flex items-center justify-center rounded-xl border border-stone-200 dark:border-[#32363E] text-stone-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
              >
                <Trash2 className="w-4 h-4" />
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-3 py-2">
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                autoFocus
                onClick={startLiveCamera}
                className="h-12 px-4 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] text-white text-sm font-semibold flex items-center justify-center gap-2"
              >
                <Camera className="w-4 h-4" />
                <span>Tomar foto de boleta</span>
              </button>

              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="h-12 px-4 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] hover:bg-stone-50 dark:hover:bg-[#32363E] text-stone-800 dark:text-zinc-200 text-sm font-semibold flex items-center justify-center gap-2"
              >
                <ImagePlus className="w-4 h-4" />
                <span>Subir boleta desde galería</span>
              </button>
            </div>
            <p className="text-xs text-stone-500 dark:text-zinc-400 text-center">
              Guarda la foto de tu boleta en la compra y lee sus líneas para ajustar precios reales y marcar productos comprados.
            </p>
          </div>
        )}

        {/* Scanned Receipt Items Reconciliation */}
        {lines && lines.length > 0 && (
          <div className="pt-3 border-t border-stone-200 dark:border-[#32363E] space-y-3">
            {(() => {
              const includedLines = lines.filter((l) => l.include);
              const itemsSum = Math.round(
                includedLines.reduce((acc, l) => acc + l.quantity * l.unitPrice, 0)
              );
              const diff = receiptTotal > 0 ? itemsSum - receiptTotal : 0;
              return (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <h2 className="text-sm font-bold text-stone-900 dark:text-zinc-100">
                      Ítems detectados ({includedLines.length}/{lines.length})
                    </h2>
                    <p className="text-xs text-stone-500 dark:text-zinc-400">
                      {receiptStore || trip.supermarket}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-xs font-mono tabular-nums">
                    {receiptTotal > 0 && (
                      <span className="px-2 py-1 rounded-lg bg-stone-100 dark:bg-[#272A30] text-stone-700 dark:text-zinc-300 font-semibold">
                        Boleta: {formatCurrency(receiptTotal, currency)}
                      </span>
                    )}
                    <span
                      className={`px-2 py-1 rounded-lg font-semibold ${
                        receiptTotal > 0 && Math.abs(diff) > 10
                          ? 'bg-amber-50 dark:bg-amber-950/40 text-amber-800 dark:text-amber-300'
                          : 'bg-[#EBF5F0] dark:bg-[#1B6B4A]/25 text-[#1B6B4A] dark:text-[#6EE7B7]'
                      }`}
                    >
                      Suma ítems: {formatCurrency(itemsSum, currency)}
                      {receiptTotal > 0 && Math.abs(diff) > 10
                        ? ` (${diff > 0 ? '+' : '-'}${formatCurrency(Math.abs(diff), currency)})`
                        : receiptTotal > 0
                          ? ' · Cuadra'
                          : ''}
                    </span>
                  </div>
                </div>
              );
            })()}

            <div className="space-y-2 max-h-[38dvh] overflow-y-auto pr-1">
              {lines.map((line) => {
                const matchedItem = line.matchedItemId
                  ? trip.items.find((i) => i.id === line.matchedItemId)
                  : undefined;

                return (
                  <div
                    key={line.key}
                    className={`rounded-xl border p-3 space-y-2 transition-colors ${
                      line.include
                        ? 'border-stone-200 dark:border-[#32363E] bg-stone-50/70 dark:bg-[#272A30]/70'
                        : 'border-stone-200/60 dark:border-[#292C33] opacity-55'
                    }`}
                  >
                    <div className="flex items-start gap-2.5">
                      <input
                        type="checkbox"
                        checked={line.include}
                        onChange={(e) => updateLine(line.key, { include: e.target.checked })}
                        aria-label={`Incluir ${line.receiptName}`}
                        className="mt-1 w-4 h-4 rounded accent-[#1B6B4A] shrink-0"
                      />
                      <div className="flex-1 min-w-0 space-y-1.5">
                        <input
                          type="text"
                          value={line.receiptName}
                          onChange={(e) => updateLine(line.key, { receiptName: e.target.value })}
                          className="w-full h-9 px-2.5 rounded-lg border border-stone-200 dark:border-[#3A3F49] bg-white dark:bg-[#1F2125] text-xs font-semibold text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A]"
                        />

                        {line.rawText && (
                          <p
                            className="text-[11px] font-mono text-stone-500 dark:text-zinc-400 truncate"
                            title={line.rawText}
                          >
                            Boleta: {line.rawText}
                          </p>
                        )}

                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                          <select
                            value={line.matchedItemId}
                            onChange={(e) => updateLine(line.key, { matchedItemId: e.target.value })}
                            aria-label="Asociar con artículo de la lista"
                            className="sm:col-span-6 h-9 px-2 rounded-lg border border-stone-200 dark:border-[#3A3F49] bg-white dark:bg-[#1F2125] text-xs text-stone-800 dark:text-zinc-200"
                          >
                            <option value="">+ Agregar como nuevo artículo</option>
                            {trip.items.map((item) => (
                              <option key={item.id} value={item.id}>
                                Actualizar: {item.status === 'replaced' && item.replacement ? item.replacement.name : item.name}
                              </option>
                            ))}
                          </select>

                          <div className="sm:col-span-2 flex items-center gap-1">
                            <span className="text-[11px] text-stone-500 dark:text-zinc-400">Cant.</span>
                            <input
                              type="number"
                              min="1"
                              step="1"
                              value={line.quantity}
                              onChange={(e) =>
                                updateLine(line.key, { quantity: Math.max(1, Number(e.target.value) || 1) })
                              }
                              className="w-full h-9 px-2 rounded-lg border border-stone-200 dark:border-[#3A3F49] bg-white dark:bg-[#1F2125] text-xs font-mono tabular-nums text-stone-900 dark:text-zinc-100"
                            />
                          </div>

                          <div className="sm:col-span-4 flex items-center gap-1">
                            <span className="text-[11px] text-stone-500 dark:text-zinc-400">{currency}</span>
                            <input
                              type="number"
                              min="0"
                              step="any"
                              value={line.unitPrice}
                              onChange={(e) =>
                                updateLine(line.key, { unitPrice: Math.max(0, Number(e.target.value) || 0) })
                              }
                              className="w-full h-9 px-2 rounded-lg border border-stone-200 dark:border-[#3A3F49] bg-white dark:bg-[#1F2125] text-xs font-mono tabular-nums text-stone-900 dark:text-zinc-100"
                            />
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                          <div className="flex flex-wrap items-center gap-2">
                            <label className="inline-flex items-center gap-1.5 text-stone-600 dark:text-zinc-300 cursor-pointer">
                              <input
                                type="checkbox"
                                checked={line.markPurchased}
                                onChange={(e) => updateLine(line.key, { markPurchased: e.target.checked })}
                                className="w-3.5 h-3.5 rounded accent-[#1B6B4A]"
                              />
                              <span>Marcar como comprado</span>
                            </label>
                            {(line.discount ?? 0) > 0 && (
                              <span className="px-1.5 py-0.5 rounded bg-[#EBF5F0] dark:bg-[#1B6B4A]/25 text-[#1B6B4A] dark:text-[#6EE7B7] font-mono font-semibold">
                                Descuento -{formatCurrency(line.discount ?? 0, currency)}
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2 font-mono tabular-nums">
                            {line.quantity > 1 && (
                              <span className="text-stone-600 dark:text-zinc-300 font-semibold">
                                Subtotal: {formatCurrency(line.quantity * line.unitPrice, currency)}
                              </span>
                            )}
                            {matchedItem && (
                              <span className="text-stone-500 dark:text-zinc-400">
                                Lista: {formatCurrency(matchedItem.unitPrice, currency)} → Boleta:{' '}
                                <span className="font-semibold text-[#1B6B4A] dark:text-[#4CD49A]">
                                  {formatCurrency(line.unitPrice, currency)}
                                </span>
                              </span>
                            )}
                          </div>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {(() => {
              const matchedIds = new Set(
                lines.filter((l) => l.include && l.matchedItemId).map((l) => l.matchedItemId)
              );
              const unmatchedItems = trip.items.filter((item) => !matchedIds.has(item.id));
              if (unmatchedItems.length === 0) return null;

              return (
                <div className="rounded-xl border border-amber-200 dark:border-amber-800/60 bg-amber-50/70 dark:bg-amber-950/30 p-3 space-y-1.5">
                  <label className="flex items-start gap-2 text-xs font-semibold text-amber-900 dark:text-amber-300 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={removeUnmatched}
                      onChange={(e) => setRemoveUnmatched(e.target.checked)}
                      className="mt-0.5 w-4 h-4 rounded accent-amber-700 shrink-0"
                    />
                    <span>
                      Eliminar artículos que no aparecen en la boleta ({unmatchedItems.length})
                    </span>
                  </label>
                  <p className="text-[11px] text-amber-800/90 dark:text-amber-300/80 pl-6 line-clamp-2">
                    {unmatchedItems
                      .map((i) => (i.status === 'replaced' && i.replacement ? i.replacement.name : i.name))
                      .join(', ')}
                  </p>
                </div>
              );
            })()}

            <div className="flex items-center gap-2.5 pt-2 pb-safe">
              <button
                type="button"
                onClick={handleClose}
                disabled={applying}
                className="h-11 px-4 rounded-xl border border-stone-300 dark:border-[#3A3F49] text-xs font-semibold text-stone-700 dark:text-zinc-300 hover:bg-stone-50 dark:hover:bg-[#272A30]"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={() => void handleApplyCorrections()}
                disabled={applying || lines.filter((l) => l.include).length === 0}
                className="flex-1 h-11 px-4 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] disabled:opacity-60 text-white text-sm font-semibold inline-flex items-center justify-center gap-2"
              >
                {applying ? <Loader2 className="w-4 h-4 animate-spin" /> : <Check className="w-4 h-4" />}
                <span>Aplicar correcciones a la compra</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </dialog>
  );
}
