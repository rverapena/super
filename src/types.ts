export type ProductCategory =
  | 'Frutas y verduras'
  | 'Carnes'
  | 'Lácteos'
  | 'Aseo del hogar'
  | 'Bebidas'
  | 'Panadería'
  | 'Fiambrería'
  | 'Abarrotes'
  | 'Otros';

export type UnitOfMeasure = 'un' | 'g' | 'kg' | 'ml' | 'L' | 'pack' | 'doc';

export interface NutritionInfo {
  servingSize: string;
  calories: number;
  totalFatG: number;
  saturatedFatG: number;
  sugarsG: number;
  addedSugarsG: number;
  proteinG: number;
  carbsG: number;
  sodiumMg: number;
  notes?: string;
}

export interface MasterProduct {
  id: string;
  name: string;
  category: ProductCategory;
  formatQuantity: number;
  unit: UnitOfMeasure;
  estimatedPrice: number;
  supermarket: string;
  nutrition: NutritionInfo | null;
  imagePreview?: string;
  updatedAt: string;
}

export type ShoppingItemStatus = 'pending' | 'purchased' | 'replaced';

export interface ReplacementDetails {
  name: string;
  formatQuantity: number;
  unit: UnitOfMeasure;
  masterProductId?: string;
  reason?: string;
}

export interface ShoppingListItem {
  id: string;
  masterProductId: string | null;
  name: string;
  category: ProductCategory;
  formatQuantity: number;
  unit: UnitOfMeasure;
  quantityToBuy: number;
  unitPrice: number;
  estimatedPrice: number;
  supermarket: string;
  status: ShoppingItemStatus;
  replacement?: ReplacementDetails;
  nutrition: NutritionInfo | null;
}

export type ShoppingTripStatus = 'planned' | 'in_progress' | 'completed';

export interface ShoppingTrip {
  id: string;
  title: string;
  plannedDate: string; // YYYY-MM-DD
  supermarket: string;
  items: ShoppingListItem[];
  createdAt: string;
  completedAt?: string;
  receiptImage?: string;
}

export interface ScannedReceiptItem {
  rawText?: string;
  receiptName: string;
  matchedItemId: string;
  quantity: number;
  unitPrice: number;
  totalPrice: number;
  discount?: number;
  category: ProductCategory;
  formatQuantity: number;
  unit: UnitOfMeasure;
}

export interface ScannedReceiptResult {
  supermarket: string;
  receiptTotal: number;
  items: ScannedReceiptItem[];
}

export interface StorePreferences {
  location: string;
  supermarket: string;
  currency: string;
}

export interface SearchSource {
  title: string;
  uri: string;
}

export interface ScannedProductDraft {
  name: string;
  category: ProductCategory;
  formatQuantity: number;
  unit: UnitOfMeasure;
  estimatedPrice: number;
  supermarket: string;
  nutrition: NutritionInfo | null;
  priceDetectedInImage?: boolean;
  nutritionDetectedInImage?: boolean;
  imagePreview?: string;
  productUrl?: string;
}

export const PRODUCT_CATEGORIES: ProductCategory[] = [
  'Frutas y verduras',
  'Carnes',
  'Lácteos',
  'Aseo del hogar',
  'Bebidas',
  'Panadería',
  'Fiambrería',
  'Abarrotes',
  'Otros',
];

export const UNITS_OF_MEASURE: { value: UnitOfMeasure; label: string }[] = [
  { value: 'un', label: 'un (unidad)' },
  { value: 'g', label: 'g (gramos)' },
  { value: 'kg', label: 'kg (kilogramos)' },
  { value: 'ml', label: 'ml (mililitros)' },
  { value: 'L', label: 'L (litros)' },
  { value: 'pack', label: 'pack' },
  { value: 'doc', label: 'doc (docena)' },
];

export const CURRENCY_PRESETS: { code: string; label: string; symbol: string; decimals: number }[] = [
  { code: 'CLP', label: 'Peso chileno (CLP)', symbol: '$', decimals: 0 },
  { code: 'MXN', label: 'Peso mexicano (MXN)', symbol: '$', decimals: 2 },
  { code: 'USD', label: 'Dólar (USD)', symbol: 'US$', decimals: 2 },
  { code: 'ARS', label: 'Peso argentino (ARS)', symbol: '$', decimals: 0 },
  { code: 'COP', label: 'Peso colombiano (COP)', symbol: '$', decimals: 0 },
  { code: 'PEN', label: 'Sol peruano (PEN)', symbol: 'S/', decimals: 2 },
  { code: 'EUR', label: 'Euro (EUR)', symbol: '€', decimals: 2 },
];
