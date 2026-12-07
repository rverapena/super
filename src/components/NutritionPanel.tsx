import { AlertTriangle, CheckCircle2, Info } from 'lucide-react';
import type { NutritionInfo } from '../types';
import { evaluateNutritionHighlights } from '../utils/formatters';

interface NutritionPanelProps {
  nutrition: NutritionInfo | null;
  compact?: boolean;
}

export function NutritionPanel({ nutrition, compact = false }: NutritionPanelProps) {
  if (!nutrition) {
    return (
      <p className="text-xs text-stone-500 dark:text-zinc-400">
        Sin datos nutricionales registrados (producto no alimentario o pendiente de lectura).
      </p>
    );
  }

  const highlights = evaluateNutritionHighlights(nutrition);

  if (compact) {
    return (
      <div className="space-y-1.5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-stone-600 dark:text-zinc-400 tabular-nums">
          <span className="font-mono font-medium text-stone-800 dark:text-zinc-200">{nutrition.calories} kcal</span>
          <span aria-hidden="true" className="text-stone-300 dark:text-zinc-600">·</span>
          <span>Grasas {nutrition.totalFatG} g</span>
          <span aria-hidden="true" className="text-stone-300 dark:text-zinc-600">·</span>
          <span className={nutrition.addedSugarsG > 5 ? 'font-medium text-amber-800 dark:text-amber-400' : ''}>
            Azúcar añadida {nutrition.addedSugarsG} g
          </span>
          <span aria-hidden="true" className="text-stone-300 dark:text-zinc-600">·</span>
          <span>Prot. {nutrition.proteinG} g</span>
          <span aria-hidden="true" className="text-stone-300 dark:text-zinc-600">·</span>
          <span className="text-stone-500 dark:text-zinc-500">por {nutrition.servingSize}</span>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3">
      <div className="flex items-baseline justify-between border-b border-stone-200 dark:border-[#32363E] pb-2">
        <span className="text-sm font-semibold text-stone-900 dark:text-zinc-100">Lectura nutricional simple</span>
        <span className="text-xs text-stone-500 dark:text-zinc-400">Porción: {nutrition.servingSize}</span>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-3">
        <div>
          <div className="text-xs text-stone-500 dark:text-zinc-400">Calorías</div>
          <div className="font-mono text-base font-semibold text-stone-900 dark:text-zinc-100 tabular-nums">
            {nutrition.calories} <span className="text-xs font-sans font-normal text-stone-500 dark:text-zinc-400">kcal</span>
          </div>
        </div>
        <div>
          <div className="text-xs text-stone-500 dark:text-zinc-400">Grasas totales</div>
          <div className="font-mono text-base font-semibold text-stone-900 dark:text-zinc-100 tabular-nums">
            {nutrition.totalFatG} <span className="text-xs font-sans font-normal text-stone-500 dark:text-zinc-400">g</span>
          </div>
          <div className="text-[11px] text-stone-500 dark:text-zinc-400 tabular-nums">Saturadas: {nutrition.saturatedFatG} g</div>
        </div>
        <div>
          <div className="text-xs text-stone-500 dark:text-zinc-400">Azúcar añadida</div>
          <div
            className={`font-mono text-base font-semibold tabular-nums ${
              nutrition.addedSugarsG > 10
                ? 'text-red-700 dark:text-red-400'
                : nutrition.addedSugarsG > 0
                  ? 'text-amber-800 dark:text-amber-400'
                  : 'text-[#1B6B4A] dark:text-[#4CD49A]'
            }`}
          >
            {nutrition.addedSugarsG} <span className="text-xs font-sans font-normal text-stone-500 dark:text-zinc-400">g</span>
          </div>
          <div className="text-[11px] text-stone-500 dark:text-zinc-400 tabular-nums">Totales: {nutrition.sugarsG} g</div>
        </div>
        <div>
          <div className="text-xs text-stone-500 dark:text-zinc-400">Proteínas</div>
          <div className="font-mono text-base font-semibold text-stone-900 dark:text-zinc-100 tabular-nums">
            {nutrition.proteinG} <span className="text-xs font-sans font-normal text-stone-500 dark:text-zinc-400">g</span>
          </div>
          <div className="text-[11px] text-stone-500 dark:text-zinc-400 tabular-nums">Carbs: {nutrition.carbsG} g · Sodio: {nutrition.sodiumMg} mg</div>
        </div>
      </div>

      {highlights.length > 0 && (
        <div className="pt-2 border-t border-stone-100 dark:border-[#292C33] space-y-1">
          {highlights.map((h) => (
            <div key={h.label} className="flex items-center gap-2 text-xs">
              {h.level === 'high' ? (
                <AlertTriangle className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
              ) : h.level === 'moderate' ? (
                <Info className="w-3.5 h-3.5 text-stone-500 dark:text-zinc-400 shrink-0" aria-hidden="true" />
              ) : (
                <CheckCircle2 className="w-3.5 h-3.5 text-[#1B6B4A] dark:text-[#4CD49A] shrink-0" aria-hidden="true" />
              )}
              <span className={h.level === 'high' ? 'text-amber-900 dark:text-amber-300 font-medium' : 'text-stone-600 dark:text-zinc-400'}>
                {h.label}
              </span>
            </div>
          ))}
        </div>
      )}

      {nutrition.notes && (
        <p className="text-xs text-stone-600 dark:text-zinc-400 leading-relaxed">{nutrition.notes}</p>
      )}
    </div>
  );
}
