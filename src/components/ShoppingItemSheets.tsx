import React, { useMemo, useState } from 'react';
import { Check, Minus, Plus, Search, X } from 'lucide-react';
import { PRODUCT_CATEGORIES, UNITS_OF_MEASURE } from '../types';
import type {
  MasterProduct,
  NutritionInfo,
  ProductCategory,
  ReplacementDetails,
  ShoppingListItem,
  UnitOfMeasure,
} from '../types';
import { formatCurrency, formatSaleUnit } from '../utils/formatters';
import { useDialogA11y } from '../hooks/useDialogA11y';

interface ReplaceItemSheetProps {
  item: ShoppingListItem;
  masterProducts: MasterProduct[];
  currency: string;
  onConfirm: (
    replacement: ReplacementDetails,
    newUnitPrice: number,
    replacementNutrition?: NutritionInfo | null,
    replacementCategory?: ProductCategory
  ) => void;
  onClose: () => void;
}

export function ReplaceItemSheet({
  item,
  masterProducts,
  currency,
  onConfirm,
  onClose,
}: ReplaceItemSheetProps) {
  useDialogA11y(onClose);
  const [mode, setMode] = useState<'custom' | 'master'>('custom');
  const [name, setName] = useState(item.replacement?.name ?? '');
  const [formatQuantity, setFormatQuantity] = useState(
    String(item.replacement?.formatQuantity ?? item.formatQuantity)
  );
  const [unit, setUnit] = useState<UnitOfMeasure>(item.replacement?.unit ?? item.unit);
  const [price, setPrice] = useState(String(item.unitPrice));
  const [reason, setReason] = useState(item.replacement?.reason ?? 'Sin stock en góndola');
  const [selectedMasterId, setSelectedMasterId] = useState<string | undefined>(
    item.replacement?.masterProductId
  );
  const [selectedNutrition, setSelectedNutrition] = useState<NutritionInfo | null | undefined>(
    item.replacement?.masterProductId ? item.nutrition : null
  );
  const [selectedCategory, setSelectedCategory] = useState<ProductCategory | undefined>(undefined);
  const [searchTerm, setSearchTerm] = useState('');

  const filteredMaster = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return masterProducts
      .filter((p) => p.id !== item.masterProductId)
      .filter((p) => !q || p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q))
      .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
  }, [masterProducts, item.masterProductId, searchTerm]);

  const handlePickMaster = (product: MasterProduct) => {
    setSelectedMasterId(product.id);
    setSelectedNutrition(product.nutrition);
    setSelectedCategory(product.category);
    setName(product.name);
    setFormatQuantity(String(product.formatQuantity));
    setUnit(product.unit);
    setPrice(String(product.estimatedPrice));
    setMode('custom');
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const qty = parseFloat(formatQuantity.replace(',', '.'));
    const parsedPrice = parseFloat(price.replace(',', '.'));

    onConfirm(
      {
        name: name.trim(),
        formatQuantity: Number.isFinite(qty) && qty > 0 ? qty : 1,
        unit,
        masterProductId: selectedMasterId,
        reason: reason.trim() || undefined,
      },
      Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : item.unitPrice,
      selectedMasterId ? selectedNutrition : null,
      selectedMasterId ? selectedCategory : undefined
    );
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-stone-950/50 dark:bg-black/70 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Reemplazar producto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-lg max-h-[90dvh] bg-white dark:bg-[#1F2125] dark:border dark:border-[#32363E] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden shadow-xl">
        <div className="sm:hidden flex justify-center pt-3 pb-1">
          <div className="w-10 h-1.5 rounded-full bg-stone-300 dark:bg-zinc-600" />
        </div>

        <div className="flex items-center justify-between px-5 py-3.5 border-b border-stone-200 dark:border-[#32363E]">
          <div className="min-w-0 pr-2">
            <h2 className="font-display text-lg font-bold text-stone-900 dark:text-zinc-100">Marcar como reemplazado</h2>
            <p className="text-xs text-stone-500 dark:text-zinc-400 truncate">
              Original: {item.name} ({formatSaleUnit(item.formatQuantity, item.unit)})
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-stone-500 dark:text-zinc-400 hover:bg-stone-100 dark:hover:bg-[#272A30]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 pt-3.5">
          <div className="grid grid-cols-2 gap-1 p-1 bg-stone-100 dark:bg-[#272A30] rounded-xl">
            <button
              type="button"
              onClick={() => setMode('custom')}
              className={`min-h-[40px] px-3 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                mode === 'custom'
                  ? 'bg-white dark:bg-[#1F2125] text-stone-900 dark:text-zinc-100 shadow-sm'
                  : 'text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-zinc-100'
              }`}
            >
              Ingresar sustituto
            </button>
            <button
              type="button"
              onClick={() => setMode('master')}
              className={`min-h-[40px] px-3 text-xs font-semibold rounded-lg transition-colors whitespace-nowrap ${
                mode === 'master'
                  ? 'bg-white dark:bg-[#1F2125] text-stone-900 dark:text-zinc-100 shadow-sm'
                  : 'text-stone-600 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-zinc-100'
              }`}
            >
              Elegir de lista de productos
            </button>
          </div>
        </div>

        {mode === 'master' ? (
          <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3">
            <div className="relative">
              <Search className="w-4 h-4 text-stone-400 dark:text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                placeholder="Buscar en lista de productos..."
                className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
              />
            </div>

            {filteredMaster.length === 0 ? (
              <p className="text-sm text-stone-500 dark:text-zinc-400 py-8 text-center">No hay otros productos coincidentes.</p>
            ) : (
              <div className="divide-y divide-stone-100 dark:divide-[#292C33]">
                {filteredMaster.map((product) => (
                  <button
                    key={product.id}
                    type="button"
                    onClick={() => handlePickMaster(product)}
                    className="w-full py-3 text-left flex items-center justify-between gap-3 hover:bg-stone-50 dark:hover:bg-[#272A30] rounded-lg px-2 transition-colors min-h-[56px]"
                  >
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-stone-900 dark:text-zinc-100 truncate">{product.name}</div>
                      <div className="text-xs text-stone-500 dark:text-zinc-400">
                        {formatSaleUnit(product.formatQuantity, product.unit)} · {product.supermarket}
                      </div>
                    </div>
                    <span className="font-mono text-sm font-semibold text-stone-800 dark:text-zinc-200 tabular-nums shrink-0">
                      {formatCurrency(product.estimatedPrice, currency)}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        ) : (
          <form id="replace-item-form" onSubmit={handleSubmit} className="flex-1 overflow-y-auto px-5 py-4 space-y-4">
            <div>
              <label htmlFor="rep-name" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
                Producto que llevas en reemplazo
              </label>
              <input
                id="rep-name"
                type="text"
                value={name}
                onChange={(e) => {
                  setName(e.target.value);
                  setSelectedMasterId(undefined);
                  setSelectedNutrition(null);
                  setSelectedCategory(undefined);
                }}
                placeholder="Ej: Leche Descremada Soprole"
                required
                className="w-full h-11 px-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
              />
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="rep-qty" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
                  Cantidad del formato
                </label>
                <input
                  id="rep-qty"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0.01"
                  value={formatQuantity}
                  onChange={(e) => setFormatQuantity(e.target.value)}
                  required
                  className="w-full h-11 px-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm font-mono tabular-nums text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
                />
              </div>
              <div>
                <label htmlFor="rep-unit" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
                  Unidad
                </label>
                <select
                  id="rep-unit"
                  value={unit}
                  onChange={(e) => setUnit(e.target.value as UnitOfMeasure)}
                  className="w-full h-11 px-3 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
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
                <label htmlFor="rep-price" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
                  Precio real ({currency})
                </label>
                <input
                  id="rep-price"
                  type="number"
                  inputMode="decimal"
                  step="any"
                  min="0"
                  value={price}
                  onChange={(e) => setPrice(e.target.value)}
                  required
                  className="w-full h-11 px-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm font-mono tabular-nums text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
                />
              </div>
              <div>
                <label htmlFor="rep-reason" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
                  Motivo (opcional)
                </label>
                <input
                  id="rep-reason"
                  type="text"
                  value={reason}
                  onChange={(e) => setReason(e.target.value)}
                  placeholder="Ej: Oferta / Sin stock"
                  className="w-full h-11 px-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
                />
              </div>
            </div>
          </form>
        )}

        <div className="px-5 py-3.5 border-t border-stone-200 dark:border-[#32363E] flex items-center gap-3 pb-safe">
          <button
            type="button"
            onClick={onClose}
            className="h-12 px-5 rounded-xl border border-stone-300 dark:border-[#3A3F49] text-sm font-medium text-stone-700 dark:text-zinc-300 hover:bg-stone-50 dark:hover:bg-[#272A30]"
          >
            Cancelar
          </button>
          {mode === 'custom' && (
            <button
              type="submit"
              form="replace-item-form"
              className="flex-1 h-12 px-5 rounded-xl bg-amber-700 hover:bg-amber-800 dark:bg-amber-600 dark:hover:bg-amber-700 text-white text-sm font-semibold transition-colors"
            >
              Confirmar reemplazo
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

interface EditPriceSheetProps {
  item: ShoppingListItem;
  currency: string;
  onConfirm: (newUnitPrice: number, syncMaster: boolean) => void;
  onClose: () => void;
}

export function EditPriceSheet({ item, currency, onConfirm, onClose }: EditPriceSheetProps) {
  useDialogA11y(onClose);
  const [priceStr, setPriceStr] = useState(String(item.unitPrice));
  const [syncMaster, setSyncMaster] = useState(Boolean(item.masterProductId) && item.status !== 'replaced');

  const parsedPrice = parseFloat(priceStr.replace(',', '.'));
  const validPrice = Number.isFinite(parsedPrice) && parsedPrice >= 0 ? parsedPrice : 0;
  const diff = validPrice - item.estimatedPrice;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onConfirm(validPrice, syncMaster);
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-stone-950/50 dark:bg-black/70 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Editar precio del producto"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-md bg-white dark:bg-[#1F2125] dark:border dark:border-[#32363E] rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-xl">
        <div className="sm:hidden flex justify-center pt-3 pb-1">
          <div className="w-10 h-1.5 rounded-full bg-stone-300 dark:bg-zinc-600" />
        </div>

        <div className="flex items-center justify-between px-5 py-3.5 border-b border-stone-200 dark:border-[#32363E]">
          <div className="min-w-0 pr-2">
            <h2 className="font-display text-lg font-bold text-stone-900 dark:text-zinc-100">Editar precio</h2>
            <p className="text-xs text-stone-500 dark:text-zinc-400 truncate">
              {item.status === 'replaced' && item.replacement ? item.replacement.name : item.name}
            </p>
          </div>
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
            <label htmlFor="edit-price-input" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1.5">
              Precio unitario ({currency})
            </label>
            <input
              id="edit-price-input"
              type="number"
              inputMode="decimal"
              step="any"
              min="0"
              autoFocus
              value={priceStr}
              onChange={(e) => setPriceStr(e.target.value)}
              className="w-full h-13 px-4 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] font-mono text-xl font-semibold tabular-nums text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A] focus:ring-2 focus:ring-[#1B6B4A]/20 dark:focus:ring-[#4CD49A]/20"
            />
            <div className="mt-2 flex items-center justify-between text-xs text-stone-500 dark:text-zinc-400 tabular-nums">
              <span>Estimado base: {formatCurrency(item.estimatedPrice, currency)}</span>
              {diff !== 0 && (
                <span className={diff > 0 ? 'text-amber-800 dark:text-amber-400 font-medium' : 'text-[#1B6B4A] dark:text-[#4CD49A] font-medium'}>
                  {diff > 0 ? '+' : ''}
                  {formatCurrency(diff, currency)}
                </span>
              )}
            </div>
            {item.quantityToBuy > 1 && (
              <div className="mt-1 text-xs text-stone-600 dark:text-zinc-400 tabular-nums">
                Subtotal ({item.quantityToBuy} un.):{' '}
                <strong className="font-mono text-stone-900 dark:text-zinc-100">
                  {formatCurrency(validPrice * item.quantityToBuy, currency)}
                </strong>
              </div>
            )}
          </div>

          {item.masterProductId && item.status !== 'replaced' && (
            <label className="flex items-center gap-2.5 min-h-[44px] cursor-pointer">
              <input
                type="checkbox"
                checked={syncMaster}
                onChange={(e) => setSyncMaster(e.target.checked)}
                className="w-4 h-4 rounded accent-[#1B6B4A] dark:accent-[#22855C]"
              />
              <span className="text-sm text-stone-700 dark:text-zinc-300">Actualizar también en la lista de productos</span>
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
              Guardar precio
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

interface AddFromMasterSheetProps {
  masterProducts: MasterProduct[];
  shoppingList: ShoppingListItem[];
  currency: string;
  onAddProduct: (product: MasterProduct) => void;
  onDecrementMaster: (masterId: string) => void;
  onClose: () => void;
}

export function AddFromMasterSheet({
  masterProducts,
  shoppingList,
  currency,
  onAddProduct,
  onDecrementMaster,
  onClose,
}: AddFromMasterSheetProps) {
  useDialogA11y(onClose);
  const [search, setSearch] = useState('');

  const quantitiesByMasterId = useMemo(() => {
    const map = new Map<string, number>();
    for (const item of shoppingList) {
      if (item.masterProductId && item.status !== 'replaced') {
        map.set(item.masterProductId, (map.get(item.masterProductId) ?? 0) + item.quantityToBuy);
      }
    }
    return map;
  }, [shoppingList]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return masterProducts
      .filter(
        (p) =>
          !q ||
          p.name.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q) ||
          p.supermarket.toLowerCase().includes(q)
      )
      .sort((a, b) => a.name.localeCompare(b.name, 'es', { sensitivity: 'base' }));
  }, [masterProducts, search]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-stone-950/50 dark:bg-black/70 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Confeccionar lista desde la lista de productos"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-lg max-h-[88dvh] bg-white dark:bg-[#1F2125] dark:border dark:border-[#32363E] rounded-t-3xl sm:rounded-3xl flex flex-col overflow-hidden shadow-xl">
        <div className="sm:hidden flex justify-center pt-3 pb-1">
          <div className="w-10 h-1.5 rounded-full bg-stone-300 dark:bg-zinc-600" />
        </div>

        <div className="flex items-center justify-between px-5 py-3.5 border-b border-stone-200 dark:border-[#32363E]">
          <div>
            <h2 className="font-display text-lg font-bold text-stone-900 dark:text-zinc-100">Agregar desde lista de productos</h2>
            <p className="text-xs text-stone-500 dark:text-zinc-400">Toca los artículos para agregarlos a tu compra</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="min-h-[44px] min-w-[44px] -mr-2 flex items-center justify-center rounded-xl text-stone-500 dark:text-zinc-400 hover:bg-stone-100 dark:hover:bg-[#272A30]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-5 py-3 border-b border-stone-100 dark:border-[#292C33]">
          <div className="relative">
            <Search className="w-4 h-4 text-stone-400 dark:text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="search"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Filtrar lista de productos..."
              className="w-full h-11 pl-10 pr-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
            />
          </div>
        </div>

        <div className="flex-1 overflow-y-auto px-5 divide-y divide-stone-100 dark:divide-[#292C33]">
          {filtered.length === 0 ? (
            <p className="py-10 text-center text-sm text-stone-500 dark:text-zinc-400">
              No se encontraron artículos en tu lista de productos.
            </p>
          ) : (
            filtered.map((product) => {
              const currentQty = quantitiesByMasterId.get(product.id) ?? 0;
              return (
                <div key={product.id} className="py-3.5 flex items-center justify-between gap-3">
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-semibold text-stone-900 dark:text-zinc-100 truncate">{product.name}</div>
                    <div className="text-xs text-stone-500 dark:text-zinc-400 flex items-center gap-1.5 flex-wrap">
                      <span>{product.category}</span>
                      <span aria-hidden="true">·</span>
                      <span>{formatSaleUnit(product.formatQuantity, product.unit)}</span>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono text-stone-700 dark:text-zinc-300 tabular-nums">
                        {formatCurrency(product.estimatedPrice, currency)}
                      </span>
                    </div>
                  </div>

                  {currentQty > 0 ? (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => onDecrementMaster(product.id)}
                        aria-label={`Disminuir cantidad de ${product.name}`}
                        className="min-h-[44px] min-w-[40px] flex items-center justify-center rounded-xl border border-stone-200 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-stone-700 dark:text-zinc-200 hover:bg-stone-50 dark:hover:bg-[#32363E]"
                      >
                        <Minus className="w-4 h-4" />
                      </button>
                      <span className="w-7 text-center font-mono text-sm font-semibold tabular-nums text-[#1B6B4A] dark:text-[#4CD49A]">
                        {currentQty}
                      </span>
                      <button
                        type="button"
                        onClick={() => onAddProduct(product)}
                        aria-label={`Aumentar cantidad de ${product.name}`}
                        className="min-h-[44px] min-w-[40px] flex items-center justify-center rounded-xl bg-[#1B6B4A] dark:bg-[#22855C] text-white hover:bg-[#145338] dark:hover:bg-[#1B6B4A]"
                      >
                        <Plus className="w-4 h-4" />
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onAddProduct(product)}
                      className="min-h-[44px] px-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] text-xs font-semibold text-stone-800 dark:text-zinc-200 hover:border-[#1B6B4A] dark:hover:border-[#4CD49A] hover:text-[#1B6B4A] dark:hover:text-[#4CD49A] flex items-center gap-1.5 whitespace-nowrap shrink-0 transition-colors"
                    >
                      <Plus className="w-4 h-4" />
                      <span>Agregar</span>
                    </button>
                  )}
                </div>
              );
            })
          )}
        </div>

        <div className="px-5 py-3.5 border-t border-stone-200 dark:border-[#32363E] pb-safe">
          <button
            type="button"
            onClick={onClose}
            className="w-full h-12 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors"
          >
            <Check className="w-4 h-4" />
            <span>Listo</span>
          </button>
        </div>
      </div>
    </div>
  );
}

interface QuickAddShoppingItemSheetProps {
  defaultSupermarket: string;
  currency: string;
  onConfirm: (data: {
    name: string;
    category: ProductCategory;
    formatQuantity: number;
    unit: UnitOfMeasure;
    quantityToBuy: number;
    estimatedPrice: number;
    supermarket: string;
  }) => void;
  onClose: () => void;
}

export function QuickAddShoppingItemSheet({
  defaultSupermarket,
  currency,
  onConfirm,
  onClose,
}: QuickAddShoppingItemSheetProps) {
  useDialogA11y(onClose);
  const [name, setName] = useState('');
  const [category, setCategory] = useState<ProductCategory>('Abarrotes');
  const [formatQuantity, setFormatQuantity] = useState('1');
  const [unit, setUnit] = useState<UnitOfMeasure>('un');
  const [quantityToBuy, setQuantityToBuy] = useState('1');
  const [estimatedPrice, setEstimatedPrice] = useState('');
  const [supermarket, setSupermarket] = useState(defaultSupermarket);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!name.trim()) return;
    const fmtQty = parseFloat(formatQuantity.replace(',', '.'));
    const buyQty = parseFloat(quantityToBuy.replace(',', '.'));
    const price = parseFloat(estimatedPrice.replace(',', '.'));

    onConfirm({
      name: name.trim(),
      category,
      formatQuantity: Number.isFinite(fmtQty) && fmtQty > 0 ? fmtQty : 1,
      unit,
      quantityToBuy: Number.isFinite(buyQty) && buyQty >= 1 ? Math.round(buyQty) : 1,
      estimatedPrice: Number.isFinite(price) && price >= 0 ? price : 0,
      supermarket: supermarket.trim() || 'Supermercado local',
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-stone-950/50 dark:bg-black/70 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Agregar artículo rápido a la compra"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-md bg-white dark:bg-[#1F2125] dark:border dark:border-[#32363E] rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-xl">
        <div className="sm:hidden flex justify-center pt-3 pb-1">
          <div className="w-10 h-1.5 rounded-full bg-stone-300 dark:bg-zinc-600" />
        </div>

        <div className="flex items-center justify-between px-5 py-3.5 border-b border-stone-200 dark:border-[#32363E]">
          <div>
            <h2 className="font-display text-lg font-bold text-stone-900 dark:text-zinc-100">
              Artículo rápido
            </h2>
            <p className="text-xs text-stone-500 dark:text-zinc-400">
              Agrega un ítem puntual directo a esta compra
            </p>
          </div>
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
            <label htmlFor="quick-item-name" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
              Descripción del artículo
            </label>
            <input
              id="quick-item-name"
              type="text"
              autoFocus
              required
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Ej: Papel aluminio, Limones"
              className="w-full h-11 px-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
            />
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            <div>
              <label htmlFor="quick-item-fmt" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
                Formato
              </label>
              <input
                id="quick-item-fmt"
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
              <label htmlFor="quick-item-unit" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
                Unidad
              </label>
              <select
                id="quick-item-unit"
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
              <label htmlFor="quick-item-qty" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
                Cantidad
              </label>
              <input
                id="quick-item-qty"
                type="number"
                inputMode="numeric"
                min="1"
                step="1"
                value={quantityToBuy}
                onChange={(e) => setQuantityToBuy(e.target.value)}
                className="w-full h-11 px-3 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm font-mono tabular-nums text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
              />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label htmlFor="quick-item-price" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
                Precio ({currency})
              </label>
              <input
                id="quick-item-price"
                type="number"
                inputMode="decimal"
                step="any"
                min="0"
                value={estimatedPrice}
                onChange={(e) => setEstimatedPrice(e.target.value)}
                placeholder="0"
                className="w-full h-11 px-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm font-mono tabular-nums text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
              />
            </div>
            <div>
              <label htmlFor="quick-item-cat" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
                Categoría
              </label>
              <select
                id="quick-item-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value as ProductCategory)}
                className="w-full h-11 px-3 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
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
            <label htmlFor="quick-item-store" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
              Supermercado
            </label>
            <input
              id="quick-item-store"
              type="text"
              value={supermarket}
              onChange={(e) => setSupermarket(e.target.value)}
              className="w-full h-11 px-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
            />
          </div>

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
              Agregar a compra
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
