import React, { useState } from 'react';
import { X } from 'lucide-react';
import { CURRENCY_PRESETS } from '../types';
import type { StorePreferences } from '../types';
import { useDialogA11y } from '../hooks/useDialogA11y';

interface LocationSettingsSheetProps {
  preferences: StorePreferences;
  onSave: (prefs: StorePreferences) => void;
  onClose: () => void;
}

const REGION_PRESETS: Array<{ label: string; prefs: StorePreferences }> = [
  {
    label: 'Chile (CLP)',
    prefs: { location: 'Santiago, Chile', supermarket: 'Lider, Jumbo, Unimarc', currency: 'CLP' },
  },
  {
    label: 'México (MXN)',
    prefs: { location: 'Ciudad de México, México', supermarket: 'Walmart, Soriana, Chedraui', currency: 'MXN' },
  },
  {
    label: 'España (EUR)',
    prefs: { location: 'Madrid, España', supermarket: 'Mercadona, Carrefour, Dia', currency: 'EUR' },
  },
  {
    label: 'Argentina (ARS)',
    prefs: { location: 'Buenos Aires, Argentina', supermarket: 'Coto, Carrefour, Disco', currency: 'ARS' },
  },
  {
    label: 'Colombia (COP)',
    prefs: { location: 'Bogotá, Colombia', supermarket: 'Éxito, Jumbo, D1', currency: 'COP' },
  },
  {
    label: 'Perú (PEN)',
    prefs: { location: 'Lima, Perú', supermarket: 'Plaza Vea, Wong, Metro', currency: 'PEN' },
  },
];

export function LocationSettingsSheet({ preferences, onSave, onClose }: LocationSettingsSheetProps) {
  useDialogA11y(onClose);
  const [location, setLocation] = useState(preferences.location);
  const [supermarket, setSupermarket] = useState(preferences.supermarket);
  const [currency, setCurrency] = useState(preferences.currency);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onSave({
      location: location.trim() || 'Chile',
      supermarket: supermarket.trim(),
      currency,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-stone-950/50 dark:bg-black/70 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-label="Configurar ubicación y supermercados locales"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full sm:max-w-md bg-white dark:bg-[#1F2125] dark:border dark:border-[#32363E] rounded-t-3xl sm:rounded-3xl overflow-hidden shadow-xl">
        <div className="sm:hidden flex justify-center pt-3 pb-1">
          <div className="w-10 h-1.5 rounded-full bg-stone-300 dark:bg-zinc-600" />
        </div>

        <div className="flex items-center justify-between px-5 py-3.5 border-b border-stone-200 dark:border-[#32363E]">
          <h2 className="font-display text-lg font-bold text-stone-900 dark:text-zinc-100">Zona y supermercados</h2>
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
            <div className="text-xs font-medium text-stone-600 dark:text-zinc-400 mb-2">Ajuste rápido por país</div>
            <div className="flex flex-wrap gap-1.5">
              {REGION_PRESETS.map((preset) => (
                <button
                  key={preset.label}
                  type="button"
                  onClick={() => {
                    setLocation(preset.prefs.location);
                    setSupermarket(preset.prefs.supermarket);
                    setCurrency(preset.prefs.currency);
                  }}
                  className={`min-h-[36px] px-2.5 rounded-lg text-xs font-medium border transition-colors ${
                    currency === preset.prefs.currency && location === preset.prefs.location
                      ? 'border-[#1B6B4A] dark:border-[#4CD49A] bg-[#EBF5F0] dark:bg-[#1B6B4A]/25 text-[#1B6B4A] dark:text-[#6EE7B7]'
                      : 'border-stone-200 dark:border-[#3A3F49] text-stone-700 dark:text-zinc-300 hover:bg-stone-50 dark:hover:bg-[#272A30]'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          <div>
            <label htmlFor="pref-loc" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
              Ciudad y país
            </label>
            <input
              id="pref-loc"
              type="text"
              value={location}
              onChange={(e) => setLocation(e.target.value)}
              placeholder="Ej: Santiago, Chile"
              className="w-full h-11 px-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
            />
          </div>

          <div>
            <label htmlFor="pref-stores" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
              Supermercados locales preferidos
            </label>
            <input
              id="pref-stores"
              type="text"
              value={supermarket}
              onChange={(e) => setSupermarket(e.target.value)}
              placeholder="Ej: Lider, Jumbo, Unimarc"
              className="w-full h-11 px-3.5 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
            />
          </div>

          <div>
            <label htmlFor="pref-currency" className="block text-xs font-medium text-stone-700 dark:text-zinc-300 mb-1">
              Moneda
            </label>
            <select
              id="pref-currency"
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
              className="w-full h-11 px-3 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A]"
            >
              {CURRENCY_PRESETS.map((c) => (
                <option key={c.code} value={c.code}>
                  {c.label}
                </option>
              ))}
            </select>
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
              Guardar zona
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}
