import type {
  NutritionInfo,
  ScannedProductDraft,
  ScannedReceiptResult,
  SearchSource,
  ShoppingListItem,
  StorePreferences,
} from '../types';

// Session token is held strictly in JS memory (never localStorage or sessionStorage)
let inMemoryAuthToken: string | null = null;
let onUnauthorizedHandler: (() => void) | null = null;

export function setAuthToken(token: string | null) {
  inMemoryAuthToken = token;
}

export function setUnauthorizedHandler(handler: (() => void) | null) {
  onUnauthorizedHandler = handler;
}

export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  if (inMemoryAuthToken) {
    headers.set('Authorization', `Bearer ${inMemoryAuthToken}`);
  }
  const res = await fetch(input, { ...init, headers, credentials: 'same-origin' });
  if (res.status === 401) {
    inMemoryAuthToken = null;
    onUnauthorizedHandler?.();
  }
  return res;
}

// --- Auth & reCAPTCHA API ---

export interface AuthStatusResponse {
  needsSetup: boolean;
  recaptchaMode: 'google' | 'builtin';
  recaptchaSiteKey: string | null;
}

export interface CaptchaChallengeResponse {
  id: string;
  prompt: string;
  options: string[];
}

export interface AuthCredentialsPayload {
  email: string;
  password: string;
  recaptchaToken?: string;
  captchaId?: string;
  captchaAnswer?: string;
}

export async function getAuthStatus(): Promise<AuthStatusResponse> {
  const res = await fetch('/api/auth/status');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'No se pudo consultar el estado de acceso.');
  }
  return data as AuthStatusResponse;
}

export async function fetchCaptchaChallenge(): Promise<CaptchaChallengeResponse> {
  const res = await fetch('/api/auth/captcha');
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'No se pudo cargar la verificación reCAPTCHA.');
  }
  return data as CaptchaChallengeResponse;
}

export async function setupStaticAccount(
  payload: AuthCredentialsPayload
): Promise<{ token: string; email: string }> {
  const res = await fetch('/api/auth/setup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'No se pudo configurar el acceso inicial.');
  }
  return data as { token: string; email: string };
}

export async function loginStaticAccount(
  payload: AuthCredentialsPayload
): Promise<{ token: string; email: string }> {
  const res = await fetch('/api/auth/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Correo o contraseña incorrectos.');
  }
  return data as { token: string; email: string };
}

export async function checkExistingSession(): Promise<{
  authenticated: boolean;
  email?: string;
}> {
  try {
    const res = await fetch('/api/auth/me', { credentials: 'same-origin' });
    if (!res.ok) return { authenticated: false };
    const data = (await res.json().catch(() => ({}))) as {
      authenticated?: boolean;
      email?: string;
    };
    if (data.authenticated && typeof data.email === 'string') {
      return { authenticated: true, email: data.email };
    }
    return { authenticated: false };
  } catch {
    return { authenticated: false };
  }
}

export async function logoutStaticAccount(): Promise<void> {
  try {
    await fetch('/api/auth/logout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: inMemoryAuthToken
        ? { Authorization: `Bearer ${inMemoryAuthToken}` }
        : undefined,
    });
  } finally {
    inMemoryAuthToken = null;
  }
}

// --- Protected Grocery & Nutrition API ---

export interface SupermarketSearchResponse {
  products: ScannedProductDraft[];
  sources: SearchSource[];
  warning?: string;
}

export async function searchSupermarketProducts(
  query: string,
  preferences: StorePreferences,
  signal?: AbortSignal
): Promise<SupermarketSearchResponse> {
  const res = await authFetch('/api/supermarket-search', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    signal,
    body: JSON.stringify({
      query,
      location: preferences.location,
      supermarket: preferences.supermarket,
      currency: preferences.currency,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Error al buscar productos en Google.');
  }
  return data as SupermarketSearchResponse;
}

export async function scanProductImage(
  imageBase64: string,
  mimeType: string,
  scanMode: 'auto' | 'product' | 'nutrition',
  preferences: StorePreferences
): Promise<{ product: ScannedProductDraft }> {
  const res = await authFetch('/api/scan-product', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageBase64,
      mimeType,
      scanMode,
      location: preferences.location,
      currency: preferences.currency,
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Error al analizar la imagen del producto.');
  }
  return data as { product: ScannedProductDraft };
}

export async function scanReceiptImage(
  imageBase64: string,
  mimeType: string,
  preferences: StorePreferences,
  existingItems: ShoppingListItem[]
): Promise<ScannedReceiptResult> {
  const res = await authFetch('/api/scan-receipt', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      imageBase64,
      mimeType,
      location: preferences.location,
      currency: preferences.currency,
      existingItems: existingItems.map((i) => ({
        id: i.id,
        name: i.status === 'replaced' && i.replacement ? i.replacement.name : i.name,
        quantityToBuy: i.quantityToBuy,
        unitPrice: i.unitPrice,
      })),
    }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'Error al analizar la boleta.');
  }
  return data as ScannedReceiptResult;
}

export async function lookupProductNutrition(
  name: string,
  formatQuantity: number,
  unit: string
): Promise<{ nutrition: NutritionInfo }> {
  const res = await authFetch('/api/nutrition-lookup', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name, formatQuantity, unit }),
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || 'No se pudo obtener la información nutricional.');
  }
  return data as { nutrition: NutritionInfo };
}
