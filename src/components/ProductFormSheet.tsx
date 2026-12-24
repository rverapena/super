import React, { useRef, useState } from 'react';
import { Camera, Loader2, RefreshCw, X } from 'lucide-react';
import {
  PRODUCT_CATEGORIES,
  UNITS_OF_MEASURE,
} from '../types';
import type {
  MasterProduct,
  NutritionInfo,
  ProductCategory,
  ScannedProductDraft,
  StorePreferences,
  UnitOfMeasure,
} from '../types';
import { lookupProductNutrition, scanProductImage } from '../services/api';
import { compressImageFile } from '../utils/formatters';
import { resolveProductCategory } from '../utils/categories';
import { useDialogA11y } from '../hooks/useDialogA11y';

interface ProductFormSheetProps {
  initialData?: MasterProduct | ScannedProductDraft | null;
  preferences: StorePreferences;
  isEditing?: boolean;
  onSave: (product: Omit<MasterProduct, 'id' | 'updatedAt'>, alsoAddToShopping: boolean) => void;
  onClose: () => void;
}

const EMPTY_NUTRITION: NutritionInfo = {
  servingSize: '100 g',
  calories: 0,
  totalFatG: 0,
  saturatedFatG: 0,
  sugarsG: 0,
  addedSugarsG: 0,
  proteinG: 0,
  carbsG: 0,
  sodiumMg: 0,
  notes: '',
};

type NumericNutritionKey =
  | 'calories'
  | 'totalFatG'
  | 'saturatedFatG'
  | 'sugarsG'
  | 'addedSugarsG'
  | 'proteinG'
  | 'carbsG'
  | 'sodiumMg';

function toNutritionDraft(nut: NutritionInfo): Record<NumericNutritionKey, string> {
  return {
    calories: String(nut.calories),
    totalFatG: String(nut.totalFatG),
    saturatedFatG: String(nut.saturatedFatG),
    sugarsG: String(nut.sugarsG),
    addedSugarsG: String(nut.addedSugarsG),
    proteinG: String(nut.proteinG),
    carbsG: String(nut.carbsG),
    sodiumMg: String(nut.sodiumMg),
  };
}

function parseNonNeg(raw: string): number {
  const parsed = parseFloat(raw.replace(',', '.'));
  return Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
}

export function ProductFormSheet({
  initialData,
  preferences,
  isEditing = false,
  onSave,
  onClose,
}: ProductFormSheetProps) {
  useDialogA11y(onClose);
  const [name, setName] = useState(initialData?.name ?? '');
  const [category, setCategory] = useState<ProductCategory>(
    initialData?.category
      ? resolveProductCategory(initialData.category, initialData.name)
      : 'Abarrotes'
  );
  const [formatQuantity, setFormatQuantity] = useState(String(initialData?.formatQuantity ?? 1));
  const [unit, setUnit] = useState<UnitOfMeasure>(initialData?.unit ?? 'un');
  const [estimatedPrice, setEstimatedPrice] = useState(
    initialData?.estimatedPrice !== undefined ? String(initialData.estimatedPrice) : ''
  );
  const [supermarket, setSupermarket] = useState(
    initialData?.supermarket ?? preferences.supermarket.split(',')[0]?.trim() ?? ''
  );
  const [imagePreview, setImagePreview] = useState<string | undefined>(initialData?.imagePreview);
  const [includeNutrition, setIncludeNutrition] = useState<boolean>(
    initialData ? initialData.nutrition !== null : true
  );
  const [nutrition, setNutrition] = useState<NutritionInfo>(
    initialData?.nutrition ?? { ...EMPTY_NUTRITION }
  );
  const [nutritionDraft, setNutritionDraft] = useState<Record<NumericNutritionKey, string>>(() =>
    toNutritionDraft(initialData?.nutrition ?? EMPTY_NUTRITION)
  );
  const [alsoAddToShopping, setAlsoAddToShopping] = useState(!isEditing);

  const [loadingNutrition, setLoadingNutrition] = useState(false);
  const [scanningLabel, setScanningLabel] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const labelInputRef = useRef<HTMLInputElement>(null);

  const handleNutritionField = (field: keyof NutritionInfo, raw: string) => {
    if (field === 'servingSize' || field === 'notes') {
      setNutrition((prev) => ({ ...prev, [field]: raw }));
      return;
    }
    setNutritionDraft((prev) => ({ ...prev, [field]: raw }));
  };

  const applyNutritionResult = (result: NutritionInfo) => {
    setIncludeNutrition(true);
    setNutrition(result);
    setNutritionDraft(toNutritionDraft(result));
  };

  const handleFetchNutrition = async () => {
    if (!name.trim()) {
      setError('Escribe primero la descripción del producto.');
      return;
    }
    setError(null);
    setLoadingNutrition(true);
    try {
      const { nutrition: result } = await lookupProductNutrition(
        name.trim(),
        Number(formatQuantity) || 1,
        unit
      );
      applyNutritionResult(result);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo consultar la nutrición.');
    } finally {
      setLoadingNutrition(false);
    }
  };

  const handleScanNutritionPhoto = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setError(null);
    setScanningLabel(true);
    try {
      const { base64, mimeType } = await compressImageFile(file);
      const { product } = await scanProductImage(base64, mimeType, 'nutrition', preferences);
      if (product.nutrition) {
        applyNutritionResult(product.nutrition);
      }
      if (!name.trim() && product.name) {
        setName(product.name);
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo leer la tabla nutricional.');
    } finally {
      setScanningLabel(false);
      if (labelInputRef.current) labelInputRef.current.value = '';
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) {
      setError('La descripción del producto es obligatoria.');
      return;
    }
    const qty = parseFloat(formatQuantity.replace(',', '.'));
    const price = parseFloat(estimatedPrice.replace(',', '.'));

    const finalNutrition: NutritionInfo | null = includeNutrition
      ? {
          servingSize: nutrition.servingSize.trim() || '100 g',
          calories: parseNonNeg(nutritionDraft.calories),
          totalFatG: parseNonNeg(nutritionDraft.totalFatG),
          saturatedFatG: parseNonNeg(nutritionDraft.saturatedFatG),
          sugarsG: parseNonNeg(nutritionDraft.sugarsG),
          addedSugarsG: parseNonNeg(nutritionDraft.addedSugarsG),
          proteinG: parseNonNeg(nutritionDraft.proteinG),
          carbsG: parseNonNeg(nutritionDraft.carbsG),
          sodiumMg: parseNonNeg(nutritionDraft.sodiumMg),
          notes: nutrition.notes?.trim() ?? '',
        }
      : null;

    onSave(
      {
        name: name.trim(),
        category,
        formatQuantity: Number.isFinite(qty) && qty > 0 ? qty : 1,
        unit,
        estimatedPrice: Number.isFinite(price) && price >= 0 ? price : 0,
        supermarket: supermarket.trim() || 'Supermercado local',
        nutrition: finalNutrition,
        imagePreview,
      },
      alsoAddToShopping
    );
  };

  const inputBase =
    'w-full h-11 px-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A] focus:ring-2 focus:ring-[#1B6B4A]/20 dark:focus:ring-[#4CD49A]/20';
  const nutInputBase =
    'w-full h-10 px-3 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-stone-950/50 dark:bg-black/70 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label={isEditing ? 'Editar producto' : 'Nuevo producto'}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-xl max-h-[92dvh] bg-white dark:bg-[#1F2125] dark:border dark:border-[#32363E] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden shadow-xl">
        {/* Mobile grab handle */}
        <div className="sm:hidden flex justify-center pt-3 pb-1">
          <div className="w-10 h-1.5 rounded-full bg-stone-300 dark:bg-zinc-600" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3.5 border-b border-stone-200 dark:border-[#32363E]">
          <h2 className="font-display text-lg font-bold text-stone-900 dark:text-zinc-100">
            {isEditing ? 'Editar en lista de productos' : 'Guardar en lista de productos'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar formulario"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-stone-500 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-zinc-100 hover:bg-stone-100 dark:hover:bg-[#272A30] transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Scrollable body */}
        <form id="master-product-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          {error && (
            <div className="p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 text-xs text-red-800 dark:text-red-300">
              {error}
            </div>
          )}

          {imagePreview && (
            <div className="flex items-center gap-3 pb-3 border-b border-stone-100 dark:border-[#292C33]">
              <img
                src={imagePreview}
                alt={name || 'Foto del producto'}
                referrerPolicy="no-referrer"
                className="w-16 h-16 rounded-xl object-cover border border-stone-200 dark:border-[#32363E] shrink-0"
              />
              <div className="flex-1 min-w-0">
                <p className="text-xs font-medium text-stone-800 dark:text-zinc-200">Foto adjunta del producto</p>
                <button
                  type="button"
                  onClick={() => setImagePreview(undefined)}
                  className="mt-1 text-xs text-stone-500 dark:text-zinc-400 underline hover:text-stone-800 dark:hover:text-zinc-200"
                >
                  Quitar foto
                </button>
              </div>
            </div>
          )}

          {/* Core product data */}
          <div className="space-y-3.5">
            <div>
              <label htmlFor="prod-name" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
                Descripción del producto
              </label>
              <input
                id="prod-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Ej: Leche Semidescremada Colún"
                required
                className={inputBase}
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="prod-qty" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
                  Cantidad del formato
                </label>
                <input
                  id="prod-qty"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0.01"
                  value={formatQuantity}
                  onChange={(e) => setFormatQuantity(e.target.value)}
                  placeholder="Ej: 1, 500, 12"
                  required
                  className={`${inputBase} font-mono tabular-nums`}
                />
              </div>
              <div>
                <label htmlFor="prod-unit" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
                  Unidad de medida
                </label>
                <select
                  id="prod-unit"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value as UnitOfMeasure)}
                  className="w-full h-11 px-3 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A] focus:ring-2 focus:ring-[#1B6B4A]/20 dark:focus:ring-[#4CD49A]/20"
                >
                  {UNITS_OF_MEASURE.map((u) => (
                    <option key={u.value} value={u.value}>
                      {u.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="prod-price" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
                  Precio estimado ({preferences.currency})
                </label>
                <input
                  id="prod-price"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  value={estimatedPrice}
                  onChange={(e) => setEstimatedPrice(e.target.value)}
                  placeholder="0"
                  required
                  className={`${inputBase} font-mono tabular-nums`}
                />
              </div>
              <div>
                <label htmlFor="prod-category" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
                  Categoría
                </label>
                <select
                  id="prod-category"
                  value={category}
                  onChange={(e) => setCategory(e.target.value as ProductCategory)}
                  className="w-full h-11 px-3 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A] focus:ring-2 focus:ring-[#1B6B4A]/20 dark:focus:ring-[#4CD49A]/20"
                >
                  {PRODUCT_CATEGORIES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label htmlFor="prod-store" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
                Supermercado de referencia
              </label>
              <input
                id="prod-store"
                type="text"
                value={supermarket}
                onChange={(e) => setSupermarket(e.target.value)}
                placeholder="Ej: Lider, Jumbo, Mercadona, Walmart"
                className={inputBase}
              />
            </div>
          </div>

          {/* Simple Nutrition Section */}
          <div className="pt-4 border-t border-stone-200 dark:border-[#32363E] space-y-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-2.5 min-h-[44px] cursor-pointer">
                <input
                  type="checkbox"
                  checked={includeNutrition}
                  onChange={(e) => setIncludeNutrition(e.target.checked)}
                  className="w-4 h-4 rounded accent-[#1B6B4A] dark:accent-[#22855C]"
                />
                <span className="text-sm font-semibold text-stone-900 dark:text-zinc-100">
                  Información nutricional simple
                </span>
              </label>

              {includeNutrition && (
                <div className="flex items-center gap-2">
                  <input
                    ref={labelInputRef}
                    type="file"
                    accept="image/*"
                    capture="environment"
                    onChange={handleScanNutritionPhoto}
                    className="hidden"
                  />
                  <button
                    type="button"
                    onClick={() => labelInputRef.current?.click()}
                    disabled={scanningLabel}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg border border-stone-300 dark:border-[#3A3F49] text-xs font-medium text-stone-700 dark:text-zinc-300 hover:bg-stone-50 dark:hover:bg-[#272A30] flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                  >
                    {scanningLabel ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Camera className="w-3.5 h-3.5" />}
                    <span>Leer etiqueta</span>
                  </button>
                  <button
                    type="button"
                    onClick={handleFetchNutrition}
                    disabled={loadingNutrition}
                    className="min-h-[40px] px-3 py-1.5 rounded-lg border border-stone-300 dark:border-[#3A3F49] text-xs font-medium text-stone-700 dark:text-zinc-300 hover:bg-stone-50 dark:hover:bg-[#272A30] flex items-center gap-1.5 whitespace-nowrap disabled:opacity-60"
                  >
                    {loadingNutrition ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <RefreshCw className="w-3.5 h-3.5" />}
                    <span>Completar datos</span>
                  </button>
                </div>
              )}
            </div>

            {includeNutrition && (
              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="nut-serving" className="block text-xs text-stone-600 dark:text-zinc-400 mb-1">Porción de referencia</label>
                    <input
                      id="nut-serving"
                      type="text"
                      value={nutrition.servingSize}
                      onChange={(e) => handleNutritionField('servingSize', e.target.value)}
                      placeholder="100 g / 200 ml"
                      className={nutInputBase}
                    />
                  </div>
                  <div>
                    <label htmlFor="nut-calories" className="block text-xs text-stone-600 dark:text-zinc-400 mb-1">Calorías (kcal)</label>
                    <input
                      id="nut-calories"
                      type="number"
                      inputMode="decimal"
                      step="any"
                      min="0"
                      value={nutritionDraft.calories}
                      onChange={(e) => handleNutritionField('calories', e.target.value)}
                      className={`${nutInputBase} font-mono tabular-nums`}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
                  <div>
                    <label htmlFor="nut-fat" className="block text-xs text-stone-600 dark:text-zinc-400 mb-1">Grasas totales (g)</label>
                    <input
                      id="nut-fat"
                      type="number"
                      inputMode="decimal"
                      step="any"
                      min="0"
                      value={nutritionDraft.totalFatG}
                      onChange={(e) => handleNutritionField('totalFatG', e.target.value)}
                      className={`${nutInputBase} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label htmlFor="nut-sat-fat" className="block text-xs text-stone-600 dark:text-zinc-400 mb-1">Grasas sat. (g)</label>
                    <input
                      id="nut-sat-fat"
                      type="number"
                      inputMode="decimal"
                      step="any"
                      min="0"
                      value={nutritionDraft.saturatedFatG}
                      onChange={(e) => handleNutritionField('saturatedFatG', e.target.value)}
                      className={`${nutInputBase} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label htmlFor="nut-carbs" className="block text-xs text-stone-600 dark:text-zinc-400 mb-1">Carbohidratos (g)</label>
                    <input
                      id="nut-carbs"
                      type="number"
                      inputMode="decimal"
                      step="any"
                      min="0"
                      value={nutritionDraft.carbsG}
                      onChange={(e) => handleNutritionField('carbsG', e.target.value)}
                      className={`${nutInputBase} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label htmlFor="nut-added-sugars" className="block text-xs text-stone-600 dark:text-zinc-400 mb-1">Azúcar añadida (g)</label>
                    <input
                      id="nut-added-sugars"
                      type="number"
                      inputMode="decimal"
                      step="any"
                      min="0"
                      value={nutritionDraft.addedSugarsG}
                      onChange={(e) => handleNutritionField('addedSugarsG', e.target.value)}
                      className={`${nutInputBase} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label htmlFor="nut-sugars" className="block text-xs text-stone-600 dark:text-zinc-400 mb-1">Azúcares tot. (g)</label>
                    <input
                      id="nut-sugars"
                      type="number"
                      inputMode="decimal"
                      step="any"
                      min="0"
                      value={nutritionDraft.sugarsG}
                      onChange={(e) => handleNutritionField('sugarsG', e.target.value)}
                      className={`${nutInputBase} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label htmlFor="nut-protein" className="block text-xs text-stone-600 dark:text-zinc-400 mb-1">Proteínas (g)</label>
                    <input
                      id="nut-protein"
                      type="number"
                      inputMode="decimal"
                      step="any"
                      min="0"
                      value={nutritionDraft.proteinG}
                      onChange={(e) => handleNutritionField('proteinG', e.target.value)}
                      className={`${nutInputBase} font-mono tabular-nums`}
                    />
                  </div>
                  <div>
                    <label htmlFor="nut-sodium" className="block text-xs text-stone-600 dark:text-zinc-400 mb-1">Sodio (mg)</label>
                    <input
                      id="nut-sodium"
                      type="number"
                      inputMode="decimal"
                      step="any"
                      min="0"
                      value={nutritionDraft.sodiumMg}
                      onChange={(e) => handleNutritionField('sodiumMg', e.target.value)}
                      className={`${nutInputBase} font-mono tabular-nums`}
                    />
                  </div>
                </div>

                <div>
                  <label htmlFor="nut-notes" className="block text-xs text-stone-600 dark:text-zinc-400 mb-1">Nota nutricional breve</label>
                  <input
                    id="nut-notes"
                    type="text"
                    value={nutrition.notes ?? ''}
                    onChange={(e) => handleNutritionField('notes', e.target.value)}
                    placeholder="Ej: Sin azúcar añadida, buena fuente de fibra"
                    className={nutInputBase}
                  />
                </div>
              </div>
            )}
          </div>

          {!isEditing && (
            <label className="flex items-center gap-2.5 pt-2 min-h-[44px] cursor-pointer">
              <input
                type="checkbox"
                checked={alsoAddToShopping}
                onChange={(e) => setAlsoAddToShopping(e.target.checked)}
                className="w-4 h-4 rounded accent-[#1B6B4A] dark:accent-[#22855C]"
              />
              <span className="text-sm text-stone-700 dark:text-zinc-300">Agregar también a mi lista de compras actual</span>
            </label>
          )}
        </form>

        {/* Footer actions pinned at bottom */}
        <div className="px-5 py-3.5 border-t border-stone-200 dark:border-[#32363E] bg-white dark:bg-[#1F2125] flex items-center gap-3 pb-safe">
          <button
            type="button"
            onClick={onClose}
            className="h-12 px-5 rounded-xl border border-stone-300 dark:border-[#3A3F49] text-sm font-medium text-stone-700 dark:text-zinc-300 hover:bg-stone-50 dark:hover:bg-[#272A30] transition-colors"
          >
            Cancelar
          </button>
          <button
            type="submit"
            form="master-product-form"
            className="flex-1 h-12 px-5 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] text-white text-sm font-semibold transition-colors active:scale-[0.99]"
          >
            {isEditing ? 'Guardar cambios' : 'Guardar producto'}
          </button>
        </div>
      </div>
    </div>
  );
}
