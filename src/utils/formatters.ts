import { CURRENCY_PRESETS } from '../types';
import type { NutritionInfo, ShoppingTrip, ShoppingTripStatus } from '../types';

const CURRENCY_LOCALES: Record<string, string> = {
  CLP: 'es-CL',
  MXN: 'es-MX',
  USD: 'en-US',
  ARS: 'es-AR',
  COP: 'es-CO',
  PEN: 'es-PE',
  EUR: 'es-ES',
};

export function formatCurrency(amount: number, currencyCode: string): string {
  const preset = CURRENCY_PRESETS.find((c) => c.code === currencyCode) ?? CURRENCY_PRESETS[0];
  const locale = CURRENCY_LOCALES[preset.code] ?? 'es-CL';
  const safeAmount = Number.isFinite(amount) ? amount : 0;
  const formatted = new Intl.NumberFormat(locale, {
    minimumFractionDigits: preset.decimals,
    maximumFractionDigits: preset.decimals,
  }).format(safeAmount);
  return `${preset.symbol}${formatted}`;
}

export function formatSaleUnit(quantity: number, unit: string): string {
  const cleanQty = Number.isInteger(quantity) ? String(quantity) : String(Math.round(quantity * 100) / 100);
  return `${cleanQty} ${unit}`;
}

export function createId(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function getTodayIsoDate(): string {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const d = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatPlannedDate(isoDate: string): string {
  if (!isoDate) return 'Sin fecha';
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return isoDate;
  const date = new Date(parts[0], parts[1] - 1, parts[2]);
  const formatted = new Intl.DateTimeFormat('es-CL', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(date);
  return formatted.charAt(0).toUpperCase() + formatted.slice(1);
}

export function formatShortDate(isoDate: string): string {
  if (!isoDate) return '';
  const parts = isoDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return isoDate;
  const date = new Date(parts[0], parts[1] - 1, parts[2]);
  return new Intl.DateTimeFormat('es-CL', {
    day: 'numeric',
    month: 'short',
  }).format(date);
}

export function getTripStatus(trip: ShoppingTrip): ShoppingTripStatus {
  if (trip.completedAt) return 'completed';
  if (trip.items.length === 0) return 'planned';
  const doneCount = trip.items.filter(
    (i) => i.status === 'purchased' || i.status === 'replaced'
  ).length;
  if (doneCount === trip.items.length) return 'completed';
  if (doneCount > 0) return 'in_progress';
  return 'planned';
}

export function computeTripTotals(trip: ShoppingTrip) {
  let totalPlanned = 0;
  let totalSpent = 0;
  let pendingCount = 0;
  let purchasedCount = 0;
  let replacedCount = 0;

  for (const item of trip.items) {
    const lineTotal = item.unitPrice * item.quantityToBuy;
    totalPlanned += lineTotal;
    if (item.status === 'purchased') {
      purchasedCount += 1;
      totalSpent += lineTotal;
    } else if (item.status === 'replaced') {
      replacedCount += 1;
      totalSpent += lineTotal;
    } else {
      pendingCount += 1;
    }
  }

  const doneCount = purchasedCount + replacedCount;
  const totalCount = trip.items.length;
  const progressPct = totalCount > 0 ? Math.round((doneCount / totalCount) * 100) : 0;

  return {
    totalPlanned,
    totalSpent,
    pendingCount,
    purchasedCount,
    replacedCount,
    doneCount,
    totalCount,
    progressPct,
  };
}

export interface NutritionSignal {
  label: string;
  level: 'low' | 'moderate' | 'high';
}

export function evaluateNutritionHighlights(nutrition: NutritionInfo): NutritionSignal[] {
  const highlights: NutritionSignal[] = [];

  if (nutrition.addedSugarsG > 10) {
    highlights.push({ label: `Azúcar añadida alta (${nutrition.addedSugarsG} g)`, level: 'high' });
  } else if (nutrition.addedSugarsG > 0) {
    highlights.push({ label: `Azúcar añadida moderada (${nutrition.addedSugarsG} g)`, level: 'moderate' });
  } else {
    highlights.push({ label: 'Sin azúcar añadida', level: 'low' });
  }

  if (nutrition.saturatedFatG >= 5) {
    highlights.push({ label: `Grasas saturadas altas (${nutrition.saturatedFatG} g)`, level: 'high' });
  }

  if (nutrition.sodiumMg >= 400) {
    highlights.push({ label: `Sodio alto (${nutrition.sodiumMg} mg)`, level: 'high' });
  }

  if (nutrition.proteinG >= 8) {
    highlights.push({ label: `Buen aporte proteico (${nutrition.proteinG} g)`, level: 'low' });
  }

  return highlights;
}

export async function compressImageFile(
  file: Blob,
  maxDimension = 1280,
  quality = 0.82
): Promise<{ base64: string; mimeType: string; thumbnailDataUrl: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer el archivo de imagen.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('El archivo seleccionado no es una imagen válida.'));
      img.onload = () => {
        // Full-res compressed for vision API
        const scale = Math.min(1, maxDimension / Math.max(img.width, img.height));
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('No se pudo procesar la imagen en este dispositivo.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const fullDataUrl = canvas.toDataURL('image/jpeg', quality);

        // Compact thumbnail for localStorage master list preview
        const thumbScale = Math.min(1, 240 / Math.max(img.width, img.height));
        const thumbCanvas = document.createElement('canvas');
        thumbCanvas.width = Math.max(1, Math.round(img.width * thumbScale));
        thumbCanvas.height = Math.max(1, Math.round(img.height * thumbScale));
        const thumbCtx = thumbCanvas.getContext('2d');
        thumbCtx?.drawImage(img, 0, 0, thumbCanvas.width, thumbCanvas.height);
        const thumbnailDataUrl = thumbCanvas.toDataURL('image/jpeg', 0.7);

        resolve({
          base64: fullDataUrl.split(',')[1] ?? '',
          mimeType: 'image/jpeg',
          thumbnailDataUrl,
        });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}

/**
 * Compresses a receipt/boleta photo while preserving enough horizontal resolution
 * for tall, narrow supermarket tickets so thermal print columns stay legible.
 */
export async function compressReceiptImageFile(
  file: Blob,
  maxWidth = 1400,
  maxHeight = 3200,
  quality = 0.88
): Promise<{ base64: string; mimeType: string }> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('No se pudo leer el archivo de imagen.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('El archivo seleccionado no es una imagen válida.'));
      img.onload = () => {
        const scale = Math.min(1, maxWidth / img.width, maxHeight / img.height);
        const width = Math.max(1, Math.round(img.width * scale));
        const height = Math.max(1, Math.round(img.height * scale));
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('No se pudo procesar la imagen en este dispositivo.'));
          return;
        }
        ctx.drawImage(img, 0, 0, width, height);
        const fullDataUrl = canvas.toDataURL('image/jpeg', quality);
        resolve({
          base64: fullDataUrl.split(',')[1] ?? '',
          mimeType: 'image/jpeg',
        });
      };
      img.src = String(reader.result);
    };
    reader.readAsDataURL(file);
  });
}
