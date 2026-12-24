import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';
import { GoogleGenAI, MediaResolution, ThinkingLevel, Type } from '@google/genai';
import { BigQueryRepositoryError } from './server/db/BaseBigQueryRepository.ts';
import { MasterProductRepository } from './server/db/MasterProductRepository.ts';
import { ShoppingTripRepository } from './server/db/ShoppingTripRepository.ts';
import { UserRepository } from './server/db/UserRepository.ts';
import { SupermarketSearchService } from './server/services/SupermarketScraper.ts';
import type {
  MasterProduct,
  ProductCategory,
  ShoppingItemStatus,
  ShoppingListItem,
  ShoppingTrip,
  UnitOfMeasure,
} from './src/types.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

dotenv.config({ path: path.resolve(__dirname, '.env.local') });
dotenv.config({ path: path.resolve(__dirname, '.env') });

const scryptAsync = promisify(crypto.scrypt);

const PORT = Number(process.env.PORT) || 3000;
const MODEL_NAME = 'gemini-4-hydrogen';

// --- Server-Side Static Auth, Session & reCAPTCHA Verification ---

const SESSION_SECRET =
  process.env.SESSION_SECRET && process.env.SESSION_SECRET.trim().length >= 16
    ? process.env.SESSION_SECRET.trim()
    : crypto.randomBytes(32).toString('hex');

const SESSION_TTL_MS = 1000 * 60 * 60 * 24 * 7; // 7 days
const CAPTCHA_TTL_MS = 1000 * 60 * 5; // 5 minutes
const RATE_LIMIT_WINDOW_MS = 1000 * 60 * 10; // 10 minutes
const RATE_LIMIT_MAX_ATTEMPTS = 10;
const CAPTCHA_RATE_LIMIT_MAX_ATTEMPTS = 30;
const MAX_ACTIVE_SESSIONS = 1000;
const MAX_PENDING_CAPTCHAS = 2000;
const MAX_RATE_LIMIT_ENTRIES = 5000;

interface ActiveSession {
  email: string;
  expiresAt: number;
}

interface CaptchaChallenge {
  id: string;
  prompt: string;
  expectedAnswer: string;
  expiresAt: number;
}

const revokedTokens = new Map<string, number>();
const pendingCaptchas = new Map<string, CaptchaChallenge>();
const failedLoginAttempts = new Map<string, { count: number; resetAt: number }>();
const captchaRequests = new Map<string, { count: number; resetAt: number }>();

const ENV_PASSWORD_SALT = crypto.randomBytes(16).toString('hex');

setInterval(() => {
  const now = Date.now();
  for (const [token, exp] of revokedTokens.entries()) {
    if (now > exp) revokedTokens.delete(token);
  }
  for (const [id, challenge] of pendingCaptchas.entries()) {
    if (now > challenge.expiresAt) pendingCaptchas.delete(id);
  }
  for (const [key, record] of failedLoginAttempts.entries()) {
    if (now > record.resetAt) failedLoginAttempts.delete(key);
  }
  for (const [key, record] of captchaRequests.entries()) {
    if (now > record.resetAt) captchaRequests.delete(key);
  }
}, 1000 * 60 * 5).unref();

async function hashPasswordScrypt(password: string, salt: string): Promise<string> {
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  return derived.toString('hex');
}

async function verifyPasswordScrypt(
  password: string,
  salt: string,
  expectedHashHex: string
): Promise<boolean> {
  const derived = (await scryptAsync(password, salt, 64)) as Buffer;
  const expected = Buffer.from(expectedHashHex, 'hex');
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

const ALLOWED_EMAILS = new Set(['rverap@gmail.com', 'yoselin.andrea.diaz@gmail.com']);
const AUTHORIZED_HASHES = new Map<string, Promise<string>>();

// 1. Parse combined Secret Manager secret (PWD_SUPER: "email = password" per line)
const pwdSuperRaw = process.env.PWD_SUPER?.trim();
if (pwdSuperRaw) {
  for (const line of pwdSuperRaw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eqIdx = trimmed.indexOf('=');
    if (eqIdx === -1) continue;
    const email = trimmed.slice(0, eqIdx).trim().toLowerCase();
    const pass = trimmed.slice(eqIdx + 1).trim();
    if (ALLOWED_EMAILS.has(email) && pass) {
      AUTHORIZED_HASHES.set(email, hashPasswordScrypt(pass, ENV_PASSWORD_SALT));
    }
  }
}

// 2. Fallback to individual env vars if not loaded via PWD_SUPER
const configuredAccounts: Array<{ email: string; envVar: string }> = [
  { email: 'rverap@gmail.com', envVar: 'AUTH_PASS_RVERAP' },
  { email: 'yoselin.andrea.diaz@gmail.com', envVar: 'AUTH_PASS_YOSELIN' },
];

for (const acc of configuredAccounts) {
  if (AUTHORIZED_HASHES.has(acc.email)) continue;
  const envPass = process.env[acc.envVar]?.trim();
  if (envPass) {
    AUTHORIZED_HASHES.set(acc.email, hashPasswordScrypt(envPass, ENV_PASSWORD_SALT));
  }
}

if (AUTHORIZED_HASHES.size < ALLOWED_EMAILS.size) {
  console.warn('[Auth Config] Faltan credenciales en PWD_SUPER o AUTH_PASS_RVERAP / AUTH_PASS_YOSELIN.');
}

function isGoogleRecaptchaConfigured(): boolean {
  return Boolean(
    process.env.RECAPTCHA_SITE_KEY?.trim() && process.env.RECAPTCHA_SECRET_KEY?.trim()
  );
}

function isValidEmail(email: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && email.length <= 254;
}

function issueSessionToken(email: string): string {
  const nonce = crypto.randomBytes(24).toString('base64url');
  const exp = Date.now() + SESSION_TTL_MS;
  const payload = Buffer.from(JSON.stringify({ email, exp, nonce })).toString('base64url');
  const sig = crypto.createHmac('sha256', SESSION_SECRET).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

function verifySessionToken(token: string): ActiveSession | null {
  const parts = token.split('.');
  if (parts.length !== 2) return null;
  const [payload, sig] = parts;
  const expectedSig = crypto
    .createHmac('sha256', SESSION_SECRET)
    .update(payload)
    .digest('base64url');

  const sigBuf = Buffer.from(sig);
  const expectedBuf = Buffer.from(expectedSig);
  if (sigBuf.length !== expectedBuf.length || !crypto.timingSafeEqual(sigBuf, expectedBuf)) {
    return null;
  }

  if (revokedTokens.has(token)) return null;

  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      email?: unknown;
      exp?: unknown;
    };
    if (
      typeof decoded.email !== 'string' ||
      typeof decoded.exp !== 'number' ||
      !ALLOWED_EMAILS.has(decoded.email.toLowerCase())
    ) {
      return null;
    }
    if (Date.now() > decoded.exp) {
      return null;
    }
    return { email: decoded.email.toLowerCase(), expiresAt: decoded.exp };
  } catch {
    return null;
  }
}

const SESSION_COOKIE_NAME = 'despensa_session';

function extractSessionToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const token = authHeader.slice(7).trim();
    if (token) return token;
  }

  const cookieHeader = req.headers.cookie;
  if (cookieHeader) {
    for (const part of cookieHeader.split(';')) {
      const eqIdx = part.indexOf('=');
      if (eqIdx === -1) continue;
      const name = part.slice(0, eqIdx).trim();
      if (name === SESSION_COOKIE_NAME) {
        const val = decodeURIComponent(part.slice(eqIdx + 1).trim());
        if (val) return val;
      }
    }
  }

  return null;
}

const userRepo = new UserRepository();
const masterRepo = new MasterProductRepository();
const tripRepo = new ShoppingTripRepository();
const catalogSearchService = new SupermarketSearchService();

function handleRepositoryError(err: unknown, res: Response, fallbackMessage: string) {
  console.error('[BigQuery Repository Error]', err);
  if (err instanceof BigQueryRepositoryError) {
    return res.status(500).json({ error: err.message });
  }
  return res.status(500).json({ error: fallbackMessage });
}

function requireAuth(req: Request, res: Response, next: NextFunction) {
  const token = extractSessionToken(req);
  if (!token) {
    return res.status(401).json({ error: 'Sesión requerida. Inicia sesión para continuar.' });
  }
  const session = verifySessionToken(token);
  if (!session) {
    return res.status(401).json({ error: 'Tu sesión expiró o no es válida. Vuelve a iniciar sesión.' });
  }
  res.locals.userEmail = session.email;
  next();
}

function getClientKey(req: Request): string {
  return req.ip || req.socket.remoteAddress || 'local';
}

function checkRateLimit(
  store: Map<string, { count: number; resetAt: number }>,
  clientKey: string,
  maxAttempts: number
): { allowed: boolean; retryMinutes: number } {
  const now = Date.now();
  const record = store.get(clientKey);
  if (!record || now > record.resetAt) {
    return { allowed: true, retryMinutes: 0 };
  }
  if (record.count >= maxAttempts) {
    return {
      allowed: false,
      retryMinutes: Math.max(1, Math.ceil((record.resetAt - now) / 60000)),
    };
  }
  return { allowed: true, retryMinutes: 0 };
}

function recordAttempt(
  store: Map<string, { count: number; resetAt: number }>,
  clientKey: string
) {
  const now = Date.now();
  const record = store.get(clientKey);
  if (!record || now > record.resetAt) {
    if (store.size >= MAX_RATE_LIMIT_ENTRIES) {
      const oldest = store.keys().next().value;
      if (oldest) store.delete(oldest);
    }
    store.set(clientKey, { count: 1, resetAt: now + RATE_LIMIT_WINDOW_MS });
  } else {
    record.count += 1;
  }
}

function clearFailedAttempts(clientKey: string) {
  failedLoginAttempts.delete(clientKey);
}

function createCaptchaChallenge(): { id: string; prompt: string; options: string[] } {
  // Clean expired challenges and bound map size
  const now = Date.now();
  for (const [key, item] of pendingCaptchas.entries()) {
    if (now > item.expiresAt) pendingCaptchas.delete(key);
  }
  while (pendingCaptchas.size >= MAX_PENDING_CAPTCHAS) {
    const oldest = pendingCaptchas.keys().next().value;
    if (!oldest) break;
    pendingCaptchas.delete(oldest);
  }

  const a = crypto.randomInt(2, 10);
  const b = crypto.randomInt(2, 10);
  const answer = a + b;
  const distractorSet = new Set<number>([answer]);
  while (distractorSet.size < 4) {
    const offset = crypto.randomInt(-3, 5);
    const candidate = answer + offset;
    if (candidate > 0 && candidate !== answer) {
      distractorSet.add(candidate);
    }
  }

  // Fisher-Yates shuffle
  const arr = Array.from(distractorSet);
  for (let i = arr.length - 1; i > 0; i--) {
    const j = crypto.randomInt(0, i + 1);
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  const options = arr.map(String);

  const id = crypto.randomBytes(16).toString('base64url');
  const prompt = `¿Cuánto es ${a} + ${b}?`;
  pendingCaptchas.set(id, {
    id,
    prompt,
    expectedAnswer: String(answer),
    expiresAt: now + CAPTCHA_TTL_MS,
  });

  return { id, prompt, options };
}

async function verifyRecaptchaInput(body: Record<string, unknown>): Promise<boolean> {
  if (isGoogleRecaptchaConfigured()) {
    const token = typeof body.recaptchaToken === 'string' ? body.recaptchaToken.trim() : '';
    if (!token) return false;

    const secret = process.env.RECAPTCHA_SECRET_KEY!.trim();
    const params = new URLSearchParams({ secret, response: token });
    try {
      const resp = await fetch('https://www.google.com/recaptcha/api/siteverify', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: params.toString(),
        signal: AbortSignal.timeout(5000),
      });
      if (!resp.ok) return false;
      const data = (await resp.json()) as { success?: boolean };
      return Boolean(data.success);
    } catch (err) {
      console.error('[reCAPTCHA Verify Error]', err);
      return false;
    }
  }

  // Server-signed built-in challenge verification (single-use)
  const challengeId = typeof body.captchaId === 'string' ? body.captchaId.trim() : '';
  const captchaAnswer = typeof body.captchaAnswer === 'string' ? body.captchaAnswer.trim() : '';
  if (!challengeId || !captchaAnswer) return false;

  const challenge = pendingCaptchas.get(challengeId);
  if (!challenge) return false;
  pendingCaptchas.delete(challengeId); // Single-use token

  if (Date.now() > challenge.expiresAt) return false;

  const givenBuf = Buffer.from(captchaAnswer);
  const expectedBuf = Buffer.from(challenge.expectedAnswer);
  if (givenBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(givenBuf, expectedBuf);
}

// --- Gemini Client & Utilities ---

function getAiClient(): { ai: GoogleGenAI; isVertex: boolean } {
  const project = process.env.GCP_PROJECT_ID?.trim();
  if (project) {
    return {
      ai: new GoogleGenAI({
        vertexai: true,
        project,
        location: process.env.VERTEX_LOCATION?.trim() || 'us-central1',
      }),
      isVertex: true,
    };
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('GEMINI_API_KEY_MISSING');
  }
  return {
    ai: new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    }),
    isVertex: false,
  };
}

function getModelName(isVertex: boolean): string {
  if (isVertex) {
    return process.env.VERTEX_MODEL?.trim() || 'gemini-2.5-flash';
  }
  return MODEL_NAME;
}

function getReceiptModelName(isVertex: boolean): string {
  if (isVertex) {
    return process.env.VERTEX_RECEIPT_MODEL?.trim() || 'gemini-2.5-pro';
  }
  return MODEL_NAME;
}

function handleGeminiError(err: unknown, res: Response, fallbackMessage: string) {
  const rawMessage = err instanceof Error ? err.message : String(err);
  console.error('[Gemini API Error]', rawMessage);

  if (rawMessage === 'GEMINI_API_KEY_MISSING') {
    return res.status(500).json({
      error: 'No se encontró la clave de API ni proyecto Vertex AI configurado en el servidor.',
    });
  }

  if (rawMessage.includes('402') || rawMessage.toLowerCase().includes('prepayment') || rawMessage.toLowerCase().includes('billing')) {
    return res.status(402).json({
      error: 'Facturación o créditos insuficientes en el proyecto de IA. Revisa la cuenta en Google Cloud.',
    });
  }

  if (rawMessage.includes('403') || rawMessage.includes('PERMISSION_DENIED') || rawMessage.includes('API_KEY_INVALID')) {
    return res.status(403).json({
      error: 'La cuenta o clave de IA no tiene permisos suficientes en el proyecto.',
    });
  }

  if (rawMessage.includes('429') || rawMessage.includes('RESOURCE_EXHAUSTED')) {
    return res.status(429).json({
      error: 'Se alcanzó el límite temporal de consultas. Intenta nuevamente en unos segundos.',
    });
  }

  return res.status(500).json({
    error: fallbackMessage,
  });
}

function extractJsonBlock(rawText: string): unknown {
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;

  try {
    return JSON.parse(candidate);
  } catch {
    const startObj = candidate.indexOf('{');
    const endObj = candidate.lastIndexOf('}');
    if (startObj !== -1 && endObj > startObj) {
      return JSON.parse(candidate.slice(startObj, endObj + 1));
    }
    const startArr = candidate.indexOf('[');
    const endArr = candidate.lastIndexOf(']');
    if (startArr !== -1 && endArr > startArr) {
      return JSON.parse(candidate.slice(startArr, endArr + 1));
    }
    throw new Error('INVALID_JSON_RESPONSE');
  }
}

const VALID_CATEGORIES = [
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

const VALID_UNITS = ['un', 'g', 'kg', 'ml', 'L', 'pack', 'doc'];

function normalizeUnit(unit: unknown): string {
  if (typeof unit !== 'string') return 'un';
  const cleaned = unit.trim();
  if (VALID_UNITS.includes(cleaned)) return cleaned;
  const lower = cleaned.toLowerCase();
  if (lower === 'l' || lower === 'lt' || lower === 'litro' || lower === 'litros') return 'L';
  if (lower === 'ml' || lower === 'cc') return 'ml';
  if (lower === 'kg' || lower === 'kilo' || lower === 'kilos') return 'kg';
  if (lower === 'g' || lower === 'gr' || lower === 'gramos') return 'g';
  if (lower.includes('pack') || lower.includes('paq')) return 'pack';
  if (lower.includes('doc')) return 'doc';
  return 'un';
}

function normalizeCategory(category: unknown): string {
  if (typeof category !== 'string') return 'Abarrotes';
  const cleaned = category.trim();
  if (VALID_CATEGORIES.includes(cleaned)) {
    return cleaned;
  }
  const normalized = cleaned
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase();
  if (normalized === 'despensa' || normalized.includes('abarrote')) return 'Abarrotes';
  if (normalized === 'limpieza y hogar' || normalized.includes('aseo') || normalized.includes('limpieza')) {
    return 'Aseo del hogar';
  }
  if (normalized === 'carnes y proteinas' || normalized.includes('carne')) return 'Carnes';
  if (normalized.includes('fiambre') || normalized.includes('cecina') || normalized.includes('embutido')) {
    return 'Fiambrería';
  }
  if (normalized.includes('lacteo')) return 'Lácteos';
  if (normalized.includes('bebida')) return 'Bebidas';
  if (normalized.includes('panaderia') || normalized === 'pan') return 'Panadería';
  if (
    normalized === 'frutas y verduras' ||
    normalized.includes('fruta') ||
    normalized.includes('verdura') ||
    normalized.includes('vegetal')
  ) {
    return 'Frutas y verduras';
  }
  if (normalized === 'congelados' || normalized === 'otros') {
    return 'Otros';
  }
  return 'Abarrotes';
}

function sanitizePromptText(val: unknown, fallback: string, maxLen: number): string {
  if (typeof val !== 'string') return fallback;
  const cleaned = val
    .replace(/[\r\n\t\u0000-\u001F\u007F]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, maxLen);
  return cleaned || fallback;
}

const ZERO_DECIMAL_CURRENCIES = new Set(['CLP', 'ARS', 'COP']);

function isZeroDecimalCurrency(currency: string): boolean {
  return ZERO_DECIMAL_CURRENCIES.has(currency.trim().toUpperCase());
}

function parseMoneyAmount(val: unknown, zeroDecimal: boolean): number | null {
  if (typeof val === 'number') {
    if (!Number.isFinite(val) || val < 0) return null;
    return val;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed || /^-\s*\d/.test(trimmed)) return null;
    const stripped = trimmed.replace(/[^\d.,]/g, '');
    if (!stripped) return null;

    let normalized = stripped;
    const lastComma = stripped.lastIndexOf(',');
    const lastDot = stripped.lastIndexOf('.');
    if (lastComma !== -1 && lastDot !== -1) {
      if (lastComma > lastDot) {
        normalized = stripped.replace(/\./g, '').replace(',', '.');
      } else {
        normalized = stripped.replace(/,/g, '');
      }
    } else if (lastComma !== -1) {
      const decimals = stripped.length - lastComma - 1;
      normalized = decimals === 3 || zeroDecimal ? stripped.replace(/,/g, '') : stripped.replace(',', '.');
    } else if (lastDot !== -1) {
      const dots = (stripped.match(/\./g) || []).length;
      const decimals = stripped.length - lastDot - 1;
      if (dots > 1 || decimals === 3) {
        normalized = stripped.replace(/\./g, '');
      }
    }

    const parsed = parseFloat(normalized);
    if (Number.isFinite(parsed) && parsed >= 0) return parsed;
  }
  return null;
}

function toOptionalNumber(val: unknown): number | null {
  if (typeof val === 'number') {
    return Number.isFinite(val) && val >= 0 ? Math.round(val * 10) / 10 : null;
  }
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed || /^-\s*\d/.test(trimmed)) return null;
    const stripped = trimmed.replace(/[^\d.,]/g, '');
    if (!stripped) return null;

    let normalized = stripped;
    const lastComma = stripped.lastIndexOf(',');
    const lastDot = stripped.lastIndexOf('.');
    if (lastComma !== -1 && lastDot !== -1) {
      if (lastComma > lastDot) {
        normalized = stripped.replace(/\./g, '').replace(',', '.');
      } else {
        normalized = stripped.replace(/,/g, '');
      }
    } else if (lastComma !== -1) {
      const decimals = stripped.length - lastComma - 1;
      normalized = decimals === 3 ? stripped.replace(/,/g, '') : stripped.replace(',', '.');
    } else if (lastDot !== -1) {
      const dots = (stripped.match(/\./g) || []).length;
      const decimals = stripped.length - lastDot - 1;
      if (dots > 1 || (decimals === 3 && stripped.length > 4)) {
        normalized = stripped.replace(/\./g, '');
      }
    }

    const parsed = parseFloat(normalized);
    if (Number.isFinite(parsed) && parsed >= 0) return Math.round(parsed * 10) / 10;
  }
  return null;
}

const NUTRITION_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    servingSize: { type: Type.STRING, description: 'Porción de referencia, ej: 100 g, 200 ml o 1 unidad (30 g).' },
    calories: { type: Type.NUMBER, description: 'Calorías (kcal) por porción de referencia.' },
    totalFatG: { type: Type.NUMBER, description: 'Grasas totales en gramos.' },
    saturatedFatG: { type: Type.NUMBER, description: 'Grasas saturadas en gramos.' },
    sugarsG: { type: Type.NUMBER, description: 'Azúcares totales en gramos.' },
    addedSugarsG: { type: Type.NUMBER, description: 'Azúcares añadidos en gramos (0 si no tiene o no se indica).' },
    proteinG: { type: Type.NUMBER, description: 'Proteínas en gramos.' },
    carbsG: { type: Type.NUMBER, description: 'Carbohidratos totales en gramos.' },
    sodiumMg: { type: Type.NUMBER, description: 'Sodio en miligramos.' },
    notes: { type: Type.STRING, description: 'Resumen nutricional breve en español (máximo 90 caracteres), ej: Buena fuente de proteína, bajo en azúcar añadida.' },
  },
  required: ['servingSize', 'calories', 'totalFatG', 'sugarsG', 'addedSugarsG', 'proteinG', 'sodiumMg'],
};

async function startServer() {
  const app = express();
  app.disable('x-powered-by');
  if (process.env.TRUST_PROXY === 'true') {
    app.set('trust proxy', 1);
  }

  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  const defaultJson = express.json({ limit: '100kb' });
  const scanJson = express.json({ limit: '15mb' });
  app.use((req: Request, res: Response, next: NextFunction) => {
    if (
      req.path === '/api/scan-product' ||
      req.path === '/api/scan-receipt' ||
      /^\/api\/trips\/[^/]+\/receipt$/.test(req.path)
    ) {
      return scanJson(req, res, next);
    }
    return defaultJson(req, res, next);
  });

  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({ status: 'ok' });
  });

  // --- Auth & reCAPTCHA Endpoints ---

  app.get('/api/auth/status', (_req: Request, res: Response) => {
    try {
      const recaptchaMode = isGoogleRecaptchaConfigured() ? 'google' : 'builtin';
      return res.json({
        needsSetup: false,
        recaptchaMode,
        recaptchaSiteKey: isGoogleRecaptchaConfigured()
          ? process.env.RECAPTCHA_SITE_KEY!.trim()
          : null,
      });
    } catch (err) {
      return handleRepositoryError(err, res, 'No se pudo consultar el estado de acceso.');
    }
  });

  app.get('/api/auth/captcha', (req: Request, res: Response) => {
    const clientKey = getClientKey(req);
    const rate = checkRateLimit(captchaRequests, clientKey, CAPTCHA_RATE_LIMIT_MAX_ATTEMPTS);
    if (!rate.allowed) {
      return res.status(429).json({
        error: `Demasiadas solicitudes de verificación. Espera ${rate.retryMinutes} min.`,
      });
    }
    recordAttempt(captchaRequests, clientKey);
    const challenge = createCaptchaChallenge();
    res.json(challenge);
  });

  app.get('/api/auth/me', (req: Request, res: Response) => {
    const token = extractSessionToken(req);
    if (!token) {
      return res.status(401).json({ authenticated: false });
    }
    const session = verifySessionToken(token);
    if (!session) {
      return res.status(401).json({ authenticated: false });
    }
    return res.json({ authenticated: true, email: session.email });
  });

  app.post('/api/auth/setup', (_req: Request, res: Response) => {
    return res.status(403).json({
      error: 'El registro está cerrado. Solo las cuentas autorizadas pueden ingresar.',
    });
  });

  app.post('/api/auth/login', async (req: Request, res: Response) => {
    try {
      const clientKey = getClientKey(req);
      const rate = checkRateLimit(failedLoginAttempts, clientKey, RATE_LIMIT_MAX_ATTEMPTS);
      if (!rate.allowed) {
        return res.status(429).json({
          error: `Demasiados intentos fallidos. Espera ${rate.retryMinutes} min para volver a intentar.`,
        });
      }

      const body = (req.body ?? {}) as Record<string, unknown>;
      const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
      const password = typeof body.password === 'string' ? body.password : '';

      if (!isValidEmail(email) || !password) {
        return res.status(400).json({ error: 'Ingresa tu correo y contraseña.' });
      }

      const captchaOk = await verifyRecaptchaInput(body);
      if (!captchaOk) {
        recordAttempt(failedLoginAttempts, clientKey);
        return res.status(400).json({
          error: 'Verificación reCAPTCHA inválida o expirada. Intenta nuevamente.',
        });
      }

      const expectedHashPromise = AUTHORIZED_HASHES.get(email);
      let valid = false;

      if (expectedHashPromise) {
        const expectedHash = await expectedHashPromise;
        valid = await verifyPasswordScrypt(password, ENV_PASSWORD_SALT, expectedHash);
        if (valid) {
          await userRepo.ensureEnvUserExists(email, ENV_PASSWORD_SALT, expectedHash);
        }
      }

      if (!valid) {
        recordAttempt(failedLoginAttempts, clientKey);
        return res.status(401).json({
          error: 'Correo o contraseña incorrectos.',
        });
      }

      clearFailedAttempts(clientKey);
      const token = issueSessionToken(email);
      res.cookie(SESSION_COOKIE_NAME, token, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        maxAge: SESSION_TTL_MS,
        path: '/',
      });
      return res.json({ token, email });
    } catch (err) {
      console.error('[Auth Login Error]', err);
      return handleRepositoryError(err, res, 'Error al verificar credenciales.');
    }
  });

  app.post('/api/auth/logout', (req: Request, res: Response) => {
    try {
      const token = extractSessionToken(req);
      if (token) {
        const session = verifySessionToken(token);
        if (session) {
          if (revokedTokens.size >= MAX_ACTIVE_SESSIONS) {
            const oldest = revokedTokens.keys().next().value;
            if (oldest) revokedTokens.delete(oldest);
          }
          revokedTokens.set(token, session.expiresAt);
        }
      }
      res.clearCookie(SESSION_COOKIE_NAME, {
        httpOnly: true,
        sameSite: 'lax',
        secure: process.env.NODE_ENV === 'production',
        path: '/',
      });
      return res.json({ ok: true });
    } catch (err) {
      return handleRepositoryError(err, res, 'No se pudo cerrar la sesión.');
    }
  });

  // --- Protected BigQuery CRUD Endpoints ---

  app.get('/api/bootstrap', requireAuth, async (_req: Request, res: Response) => {
    try {
      const userEmail = String(res.locals.userEmail);
      const [preferences, masterProducts, trips] = await Promise.all([
        userRepo.getPreferences(userEmail),
        masterRepo.listByUser(userEmail),
        tripRepo.listByUser(userEmail),
      ]);
      return res.json({ preferences, masterProducts, trips });
    } catch (err) {
      return handleRepositoryError(err, res, 'No se pudieron cargar los datos desde BigQuery.');
    }
  });

  app.put('/api/preferences', requireAuth, async (req: Request, res: Response) => {
    try {
      const userEmail = String(res.locals.userEmail);
      const body = (req.body ?? {}) as Record<string, unknown>;
      const updated = await userRepo.upsertPreferences(userEmail, {
        location: typeof body.location === 'string' ? body.location : undefined,
        supermarket: typeof body.supermarket === 'string' ? body.supermarket : undefined,
        currency: typeof body.currency === 'string' ? body.currency : undefined,
        theme: body.theme === 'dark' ? 'dark' : body.theme === 'light' ? 'light' : undefined,
      });
      return res.json({ preferences: updated, message: 'Preferencias guardadas en BigQuery.' });
    } catch (err) {
      return handleRepositoryError(err, res, 'No se pudieron guardar las preferencias.');
    }
  });

  // Master Products CRUD
  app.get('/api/master-products', requireAuth, async (_req: Request, res: Response) => {
    try {
      const userEmail = String(res.locals.userEmail);
      const products = await masterRepo.listByUser(userEmail);
      return res.json({ products });
    } catch (err) {
      return handleRepositoryError(err, res, 'No se pudo obtener la lista de productos.');
    }
  });

  app.post('/api/master-products', requireAuth, async (req: Request, res: Response) => {
    try {
      const userEmail = String(res.locals.userEmail);
      const body = (req.body ?? {}) as Partial<MasterProduct>;
      if (!body.id || !body.name || !body.name.trim()) {
        return res.status(400).json({ error: 'Datos del producto incompletos.' });
      }
      const product: MasterProduct = {
        id: String(body.id),
        name: body.name.trim(),
        category: normalizeCategory(body.category) as ProductCategory,
        formatQuantity: Math.max(0.01, Number(body.formatQuantity) || 1),
        unit: normalizeUnit(body.unit) as UnitOfMeasure,
        estimatedPrice: Math.max(0, Number(body.estimatedPrice) || 0),
        supermarket: typeof body.supermarket === 'string' && body.supermarket.trim() ? body.supermarket.trim() : 'Supermercado local',
        nutrition: body.nutrition ?? null,
        imagePreview: typeof body.imagePreview === 'string' ? body.imagePreview : undefined,
        updatedAt: new Date().toISOString(),
      };
      const created = await masterRepo.create(userEmail, product);
      return res.status(201).json({ product: created, message: `Producto "${created.name}" guardado en BigQuery.` });
    } catch (err) {
      return handleRepositoryError(err, res, 'No se pudo guardar el producto en BigQuery.');
    }
  });

  app.put('/api/master-products/:id', requireAuth, async (req: Request, res: Response) => {
    try {
      const userEmail = String(res.locals.userEmail);
      const { id } = req.params;
      const body = (req.body ?? {}) as Partial<MasterProduct>;
      if (!body.name || !body.name.trim()) {
        return res.status(400).json({ error: 'La descripción del producto es obligatoria.' });
      }
      const updated = await masterRepo.update(userEmail, id, {
        name: body.name.trim(),
        category: normalizeCategory(body.category) as ProductCategory,
        formatQuantity: Math.max(0.01, Number(body.formatQuantity) || 1),
        unit: normalizeUnit(body.unit) as UnitOfMeasure,
        estimatedPrice: Math.max(0, Number(body.estimatedPrice) || 0),
        supermarket: typeof body.supermarket === 'string' && body.supermarket.trim() ? body.supermarket.trim() : 'Supermercado local',
        nutrition: body.nutrition ?? null,
        imagePreview: typeof body.imagePreview === 'string' ? body.imagePreview : undefined,
      });
      if (!updated) {
        return res.status(404).json({ error: 'Producto no encontrado.' });
      }
      return res.json({ product: updated, message: `Producto "${updated.name}" actualizado en BigQuery.` });
    } catch (err) {
      return handleRepositoryError(err, res, 'No se pudo actualizar el producto en BigQuery.');
    }
  });

  app.patch('/api/master-products/:id/price', requireAuth, async (req: Request, res: Response) => {
    try {
      const userEmail = String(res.locals.userEmail);
      const { id } = req.params;
      const estimatedPrice = Math.max(0, Number(req.body?.estimatedPrice) || 0);
      await masterRepo.updatePrice(userEmail, id, estimatedPrice);
      return res.json({ ok: true, message: 'Precio maestro actualizado en BigQuery.' });
    } catch (err) {
      return handleRepositoryError(err, res, 'No se pudo actualizar el precio maestro.');
    }
  });

  app.delete('/api/master-products/:id', requireAuth, async (req: Request, res: Response) => {
    try {
      const userEmail = String(res.locals.userEmail);
      const { id } = req.params;
      const deleted = await masterRepo.delete(userEmail, id);
      if (!deleted) {
        return res.status(404).json({ error: 'Producto no encontrado.' });
      }
      return res.json({ ok: true, message: 'Producto eliminado de BigQuery.' });
    } catch (err) {
      return handleRepositoryError(err, res, 'No se pudo eliminar el producto en BigQuery.');
    }
  });

  // Shopping Trips & Items CRUD
  app.get('/api/trips', requireAuth, async (_req: Request, res: Response) => {
    try {
      const userEmail = String(res.locals.userEmail);
      const trips = await tripRepo.listByUser(userEmail);
      return res.json({ trips });
    } catch (err) {
      return handleRepositoryError(err, res, 'No se pudieron obtener las compras.');
    }
  });

  app.post('/api/trips', requireAuth, async (req: Request, res: Response) => {
    try {
      const userEmail = String(res.locals.userEmail);
      const body = (req.body ?? {}) as Partial<ShoppingTrip>;
      if (!body.id || !body.title || !body.plannedDate) {
        return res.status(400).json({ error: 'Datos de la compra incompletos.' });
      }
      const trip: ShoppingTrip = {
        id: String(body.id),
        title: body.title.trim(),
        plannedDate: String(body.plannedDate).slice(0, 10),
        supermarket: typeof body.supermarket === 'string' && body.supermarket.trim() ? body.supermarket.trim() : 'Supermercado local',
        createdAt: body.createdAt || new Date().toISOString(),
        completedAt: body.completedAt,
        items: Array.isArray(body.items) ? body.items : [],
      };
      const created = await tripRepo.createTrip(userEmail, trip);
      return res.status(201).json({ trip: created, message: `Compra "${created.title}" guardada en BigQuery.` });
    } catch (err) {
      return handleRepositoryError(err, res, 'No se pudo crear la compra en BigQuery.');
    }
  });

  app.put('/api/trips/:id', requireAuth, async (req: Request, res: Response) => {
    try {
      const userEmail = String(res.locals.userEmail);
      const { id } = req.params;
      const body = (req.body ?? {}) as {
        title?: string;
        plannedDate?: string;
        supermarket?: string;
        completedAt?: string | null;
      };
      const updated = await tripRepo.updateTripMeta(userEmail, id, {
        title: typeof body.title === 'string' ? body.title.trim() : undefined,
        plannedDate: typeof body.plannedDate === 'string' ? body.plannedDate.slice(0, 10) : undefined,
        supermarket: typeof body.supermarket === 'string' ? body.supermarket.trim() : undefined,
        completedAt: body.completedAt === null ? null : typeof body.completedAt === 'string' ? body.completedAt : undefined,
      });
      if (!updated) {
        return res.status(404).json({ error: 'Compra no encontrada.' });
      }
      return res.json({ ok: true, message: 'Compra actualizada en BigQuery.' });
    } catch (err) {
      return handleRepositoryError(err, res, 'No se pudo actualizar la compra en BigQuery.');
    }
  });

  app.put('/api/trips/:id/receipt', requireAuth, async (req: Request, res: Response) => {
    try {
      const userEmail = String(res.locals.userEmail);
      const { id } = req.params;
      const body = (req.body ?? {}) as { receiptImage?: string | null };
      const receiptImage =
        typeof body.receiptImage === 'string' && body.receiptImage.trim()
          ? body.receiptImage.trim()
          : null;
      const updated = await tripRepo.updateTripReceipt(userEmail, id, receiptImage);
      if (!updated) {
        return res.status(404).json({ error: 'Compra no encontrada.' });
      }
      return res.json({
        ok: true,
        message: receiptImage
          ? 'Boleta guardada en BigQuery.'
          : 'Boleta eliminada de BigQuery.',
      });
    } catch (err) {
      return handleRepositoryError(err, res, 'No se pudo guardar la boleta en BigQuery.');
    }
  });

  app.delete('/api/trips/:id', requireAuth, async (req: Request, res: Response) => {
    try {
      const userEmail = String(res.locals.userEmail);
      const { id } = req.params;
      const deleted = await tripRepo.deleteTrip(userEmail, id);
      if (!deleted) {
        return res.status(404).json({ error: 'Compra no encontrada.' });
      }
      return res.json({ ok: true, message: 'Compra eliminada de BigQuery.' });
    } catch (err) {
      return handleRepositoryError(err, res, 'No se pudo eliminar la compra en BigQuery.');
    }
  });

  app.put('/api/trips/:tripId/items/:itemId', requireAuth, async (req: Request, res: Response) => {
    try {
      const userEmail = String(res.locals.userEmail);
      const { tripId, itemId } = req.params;
      const body = (req.body ?? {}) as { item?: Partial<ShoppingListItem>; sortOrder?: number };
      const raw = body.item;
      if (!raw || !raw.name) {
        return res.status(400).json({ error: 'Datos del artículo incompletos.' });
      }
      const item: ShoppingListItem = {
        id: itemId,
        masterProductId: raw.masterProductId ?? null,
        name: raw.name.trim(),
        category: normalizeCategory(raw.category) as ProductCategory,
        formatQuantity: Math.max(0.01, Number(raw.formatQuantity) || 1),
        unit: normalizeUnit(raw.unit) as UnitOfMeasure,
        quantityToBuy: Math.max(1, Number(raw.quantityToBuy) || 1),
        unitPrice: Math.max(0, Number(raw.unitPrice) || 0),
        estimatedPrice: Math.max(0, Number(raw.estimatedPrice) || 0),
        supermarket: typeof raw.supermarket === 'string' && raw.supermarket.trim() ? raw.supermarket.trim() : 'Supermercado local',
        status: (raw.status === 'purchased' || raw.status === 'replaced' ? raw.status : 'pending') as ShoppingItemStatus,
        replacement: raw.replacement,
        nutrition: raw.nutrition ?? null,
      };
      await tripRepo.upsertItem(userEmail, tripId, item, Number(body.sortOrder) || 0);
      return res.json({ ok: true, message: 'Artículo actualizado en BigQuery.' });
    } catch (err) {
      return handleRepositoryError(err, res, 'No se pudo guardar el artículo en BigQuery.');
    }
  });

  app.delete('/api/trips/:tripId/items/:itemId', requireAuth, async (req: Request, res: Response) => {
    try {
      const userEmail = String(res.locals.userEmail);
      const { tripId, itemId } = req.params;
      await tripRepo.deleteItem(userEmail, tripId, itemId);
      return res.json({ ok: true, message: 'Artículo eliminado de BigQuery.' });
    } catch (err) {
      return handleRepositoryError(err, res, 'No se pudo eliminar el artículo en BigQuery.');
    }
  });

  app.put('/api/trips/:tripId/items', requireAuth, async (req: Request, res: Response) => {
    try {
      const userEmail = String(res.locals.userEmail);
      const { tripId } = req.params;
      const items = Array.isArray(req.body?.items) ? (req.body.items as ShoppingListItem[]) : [];
      await tripRepo.replaceAllTripItems(userEmail, tripId, items);
      return res.json({ ok: true, message: 'Lista de compra sincronizada en BigQuery.' });
    } catch (err) {
      return handleRepositoryError(err, res, 'No se pudo sincronizar la lista de compra en BigQuery.');
    }
  });

  // --- Protected Gemini Endpoints ---

  // 1. Generic Google Search product & price lookup (via Gemini Google Search grounding)
  app.post('/api/supermarket-search', requireAuth, async (req: Request, res: Response) => {
    try {
      const { query, location = 'Chile', currency = 'CLP' } = req.body ?? {};
      const safeQuery = sanitizePromptText(query, '', 120);
      if (!safeQuery) {
        return res.status(400).json({ error: 'Ingresa un producto para buscar en Google.' });
      }
      const safeLocation = sanitizePromptText(location, 'Chile', 100);
      const safeCurrency = sanitizePromptText(currency, 'CLP', 10);
      const googleShoppingLink = {
        title: `Ver "${safeQuery}" en Google Shopping`,
        uri: `https://www.google.com/search?udm=28&q=${encodeURIComponent(safeQuery)}`,
      };

      // Fast path (~0.6 - 0.9s): parallel streaming JSON-LD catalog lookup with 100% real photos & prices
      const catalogResult = await catalogSearchService.searchFastCatalog(safeQuery, 8);
      if (catalogResult.products.length > 0) {
        return res.json({
          products: catalogResult.products,
          sources: [googleShoppingLink, ...catalogResult.sources],
        });
      }

      // Fallback path (~2 - 3s): Gemini Google Search grounding with thinking disabled
      const zeroDecimal = isZeroDecimalCurrency(safeCurrency);
      const { ai, isVertex } = getAiClient();
      const response = await ai.models.generateContent({
        model: getModelName(isVertex),
        contents: `Busca en Google "${safeQuery}" para comprar en ${safeLocation} (precios en ${safeCurrency}).
Devuelve las primeras 6 coincidencias reales de productos en venta (como en Google Shopping).
IMPORTANTE: Incluye ÚNICAMENTE productos donde encuentres un precio numérico real mayor a 0 en ${safeCurrency} (no inventes precios ni devuelvas ítems sin precio).${zeroDecimal ? ` En ${safeCurrency} los precios son ENTEROS sin decimales y el punto (.) es separador de miles (ej: "$2.490" -> 2490, nunca 2.49).` : ''}
Responde ÚNICAMENTE con un bloque JSON válido con esta estructura exacta (sin texto adicional):
{
  "products": [
    {
      "name": "Nombre completo del producto con marca y formato",
      "category": "Una de: Frutas y verduras, Carnes, Lácteos, Aseo del hogar, Bebidas, Panadería, Fiambrería, Abarrotes, Otros",
      "formatQuantity": 1,
      "unit": "Una de: un, g, kg, ml, L, pack, doc",
      "estimatedPrice": 2000,
      "supermarket": "Nombre de la tienda o supermercado (ej: Lider, Jumbo, Unimarc, Santa Isabel, Mercado Libre, Tottus)",
      "productUrl": "URL directa del producto si aparece en los resultados, o vacío"
    }
  ]
}`,
        config: {
          tools: [{ googleSearch: {} }],
          thinkingConfig: isVertex ? { thinkingBudget: 0 } : { thinkingLevel: ThinkingLevel.LOW },
        },
      });

      const parsed = extractJsonBlock(response.text ?? '{}') as Record<string, unknown>;
      const rawProducts = Array.isArray(parsed.products) ? parsed.products : [];
      const mappedProducts = rawProducts
        .map((raw): Record<string, unknown> => (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}))
        .filter((raw) => typeof raw.name === 'string' && raw.name.trim())
        .map((raw) => ({
          name: String(raw.name).trim(),
          category: normalizeCategory(raw.category),
          formatQuantity: Math.max(0.01, toOptionalNumber(raw.formatQuantity) ?? 1),
          unit: normalizeUnit(raw.unit),
          estimatedPrice: Math.max(
            0,
            zeroDecimal
              ? Math.round(parseMoneyAmount(raw.estimatedPrice, true) ?? 0)
              : Math.round((parseMoneyAmount(raw.estimatedPrice, false) ?? 0) * 100) / 100
          ),
          supermarket:
            typeof raw.supermarket === 'string' && raw.supermarket.trim()
              ? raw.supermarket.trim()
              : 'Google Shopping',
          productUrl:
            typeof raw.productUrl === 'string' && /^https?:\/\//i.test(raw.productUrl.trim())
              ? raw.productUrl.trim()
              : undefined,
          nutrition: null,
        }));

      const pricedProducts = mappedProducts.filter((p) => p.estimatedPrice > 0);
      const baseProducts = (pricedProducts.length > 0 ? pricedProducts : mappedProducts).slice(0, 6);

      const chunks = response.candidates?.[0]?.groundingMetadata?.groundingChunks ?? [];
      const seenUris = new Set<string>();
      const sources: Array<{ title: string; uri: string }> = [];
      for (const chunk of chunks) {
        const uri = chunk.web?.uri;
        const title = chunk.web?.title;
        if (uri && /^https?:\/\//i.test(uri) && !seenUris.has(uri)) {
          seenUris.add(uri);
          sources.push({
            title: title?.trim() || uri,
            uri,
          });
        }
      }

      const products = baseProducts.map((prod) => {
        const storeLower = prod.supermarket.toLowerCase();
        const matchingSource = sources.find(
          (s) =>
            s.title.toLowerCase().includes(storeLower) ||
            s.uri.toLowerCase().includes(storeLower.replace(/\s+/g, ''))
        );
        return {
          ...prod,
          productUrl: prod.productUrl || matchingSource?.uri,
        };
      });

      sources.unshift({
        title: `Ver "${safeQuery}" en Google Shopping`,
        uri: `https://www.google.com/search?udm=28&q=${encodeURIComponent(safeQuery)}`,
      });

      return res.json({ products, sources });
    } catch (err) {
      return handleGeminiError(err, res, 'No se pudo completar la búsqueda en Google.');
    }
  });

  // 2. Multimodal image / camera scanner for product packaging, shelf price tag, or nutrition label
  app.post('/api/scan-product', requireAuth, async (req: Request, res: Response) => {
    try {
      const {
        imageBase64,
        mimeType = 'image/jpeg',
        scanMode = 'auto',
        location = 'Chile',
        currency = 'CLP',
      } = req.body ?? {};

      if (!imageBase64 || typeof imageBase64 !== 'string') {
        return res.status(400).json({ error: 'No se recibió ninguna imagen para analizar.' });
      }

      const cleanBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
      const safeMime = typeof mimeType === 'string' && mimeType.startsWith('image/') ? mimeType : 'image/jpeg';
      const safeLocation = sanitizePromptText(location, 'Chile', 100);
      const safeCurrency = sanitizePromptText(currency, 'CLP', 10);
      const zeroDecimal = isZeroDecimalCurrency(safeCurrency);

      const { ai, isVertex } = getAiClient();

      const modeInstruction =
        scanMode === 'nutrition'
          ? 'El usuario fotografió principalmente la tabla de información nutricional. Prioriza leer con exactitud calorías, grasas totales, grasas saturadas, azúcares totales, azúcares añadidos, proteínas, carbohidratos, sodio y tamaño de porción.'
          : 'El usuario fotografió el empaque del producto, una etiqueta de góndola o su tabla nutricional. Identifica la descripción del producto (con marca), cantidad del formato de venta, unidad de medida, precio si aparece en la foto (o estima un precio aproximado en la moneda indicada si no aparece) y extrae o estima su lectura nutricional simple.';

      const response = await ai.models.generateContent({
        model: getModelName(isVertex),
        contents: [
          {
            role: 'user',
            parts: [
              {
                inlineData: {
                  mimeType: safeMime,
                  data: cleanBase64,
                },
              },
              {
                text: `${modeInstruction}
Ubicación de referencia: ${safeLocation}. Moneda: ${safeCurrency}.
Responde en español siguiendo estrictamente el esquema JSON.
- Para "category" usa únicamente: Frutas y verduras, Carnes, Lácteos, Aseo del hogar, Bebidas, Panadería, Fiambrería, Abarrotes, Otros.
- Para "unit" usa únicamente: un, g, kg, ml, L, pack, doc.
- Si es un producto no comestible (ej. detergente), marca isFood: false y deja los valores nutricionales en 0.
- Si la imagen muestra una etiqueta de precio, usa exactamente ese valor en "estimatedPrice" y marca "priceDetectedInImage": true. Si no se ve precio, estima un precio de referencia realista en ${safeCurrency} y marca "priceDetectedInImage": false.${zeroDecimal ? `\n- En ${safeCurrency} los precios son ENTEROS sin decimales y el punto (.) es separador de miles (ej: "$2.490" -> 2490, NUNCA 2.49 ni 2).` : ''}`,
              },
            ],
          },
        ],
        config: {
          responseMimeType: 'application/json',
          ...(isVertex ? {} : { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }),
          responseSchema: {
            type: Type.OBJECT,
            properties: {
              name: { type: Type.STRING, description: 'Nombre completo del producto con marca.' },
              category: { type: Type.STRING, description: 'Categoría del producto.' },
              formatQuantity: { type: Type.NUMBER, description: 'Cantidad numérica del formato de venta (ej: 1, 500, 6).' },
              unit: { type: Type.STRING, description: 'Unidad de medida: un, g, kg, ml, L, pack, doc.' },
              estimatedPrice: {
                type: zeroDecimal ? Type.INTEGER : Type.NUMBER,
                description: zeroDecimal
                  ? `Precio entero en ${safeCurrency} sin separadores de miles (ej: 2490 para $2.490).`
                  : 'Precio detectado o estimado en la moneda local.',
              },
              priceDetectedInImage: { type: Type.BOOLEAN, description: 'True si el precio estaba visible en la imagen.' },
              supermarket: { type: Type.STRING, description: 'Supermercado si se distingue en la etiqueta, o vacío.' },
              isFood: { type: Type.BOOLEAN, description: 'True si es un producto comestible o bebida.' },
              nutritionDetectedInImage: { type: Type.BOOLEAN, description: 'True si se leyó directamente de la tabla nutricional en la foto.' },
              nutrition: NUTRITION_SCHEMA,
            },
            required: ['name', 'category', 'formatQuantity', 'unit', 'estimatedPrice', 'isFood', 'nutrition'],
          },
        },
      });

      const parsed = extractJsonBlock(response.text ?? '{}') as Record<string, unknown>;
      const rawNut = parsed.nutrition as Record<string, unknown> | undefined;
      const isFood = parsed.isFood !== false;

      const product = {
        name: typeof parsed.name === 'string' && parsed.name.trim() ? parsed.name.trim() : 'Producto escaneado',
        category: normalizeCategory(parsed.category),
        formatQuantity: Math.max(0.1, toOptionalNumber(parsed.formatQuantity) ?? 1),
        unit: normalizeUnit(parsed.unit),
        estimatedPrice: Math.max(
          0,
          zeroDecimal
            ? Math.round(parseMoneyAmount(parsed.estimatedPrice, true) ?? 0)
            : Math.round((parseMoneyAmount(parsed.estimatedPrice, false) ?? 0) * 100) / 100
        ),
        priceDetectedInImage: Boolean(parsed.priceDetectedInImage),
        supermarket: typeof parsed.supermarket === 'string' ? parsed.supermarket.trim() : '',
        nutritionDetectedInImage: Boolean(parsed.nutritionDetectedInImage),
        nutrition: isFood && rawNut
          ? {
              servingSize: typeof rawNut.servingSize === 'string' && rawNut.servingSize.trim() ? rawNut.servingSize.trim() : '100 g',
              calories: toOptionalNumber(rawNut.calories) ?? 0,
              totalFatG: toOptionalNumber(rawNut.totalFatG) ?? 0,
              saturatedFatG: toOptionalNumber(rawNut.saturatedFatG) ?? 0,
              sugarsG: toOptionalNumber(rawNut.sugarsG) ?? 0,
              addedSugarsG: toOptionalNumber(rawNut.addedSugarsG) ?? 0,
              proteinG: toOptionalNumber(rawNut.proteinG) ?? 0,
              carbsG: toOptionalNumber(rawNut.carbsG) ?? 0,
              sodiumMg: toOptionalNumber(rawNut.sodiumMg) ?? 0,
              notes: typeof rawNut.notes === 'string' ? rawNut.notes.trim() : '',
            }
          : null,
      };

      return res.json({ product });
    } catch (err) {
      return handleGeminiError(err, res, 'No se pudo leer la imagen. Asegúrate de que el empaque o la tabla nutricional se vean nítidos.');
    }
  });

  // 2b. Multimodal receipt / boleta scanner to reconcile prices and purchased items
  // Two-step pipeline:
  //   Step 1: Pure OCR on the receipt image (no shopping list prices/names to avoid anchoring bias).
  //   Step 2: Text-only 1-to-1 product matching against existingItems (names only, no prices).
  app.post('/api/scan-receipt', requireAuth, async (req: Request, res: Response) => {
    try {
      const {
        imageBase64,
        mimeType = 'image/jpeg',
        location = 'Chile',
        currency = 'CLP',
        existingItems = [],
      } = req.body ?? {};

      if (!imageBase64 || typeof imageBase64 !== 'string') {
        return res.status(400).json({ error: 'No se recibió ninguna imagen de boleta para analizar.' });
      }

      const cleanBase64 = imageBase64.includes(',') ? imageBase64.split(',')[1] : imageBase64;
      const safeMime = typeof mimeType === 'string' && mimeType.startsWith('image/') ? mimeType : 'image/jpeg';
      const safeLocation = sanitizePromptText(location, 'Chile', 100);
      const safeCurrency = sanitizePromptText(currency, 'CLP', 10);
      const zeroDecimal = isZeroDecimalCurrency(safeCurrency);
      const moneySchemaType = zeroDecimal ? Type.INTEGER : Type.NUMBER;

      const safeExisting = Array.isArray(existingItems)
        ? existingItems
            .slice(0, 120)
            .filter((item): item is { id: string; name: string } =>
              Boolean(item && typeof item.id === 'string' && typeof item.name === 'string')
            )
            .map((item) => ({
              id: item.id,
              name: sanitizePromptText(item.name, '', 120),
            }))
            .filter((item) => item.name.length > 0)
        : [];
      const validIds = new Set(safeExisting.map((item) => item.id));

      const currencyRule = zeroDecimal
        ? `0. FORMATO DE MONEDA (${safeCurrency} - MUY IMPORTANTE): En ${safeLocation} los precios NO tienen decimales. El punto (.) y la coma (,) en los precios de la boleta son SEPARADORES DE MILES, NUNCA punto decimal (solo los pesos en kg llevan decimales, ej: "1.384 KG" o "0,821 kg"). Convierte TODOS los montos monetarios (receiptTotal, unitPrice, totalPrice, discount) a números ENTEROS exactos sin separadores de miles. Ejemplos: "$84.000" -> 84000; "$10.643" -> 10643; "$6.000" -> 6000; "$2.490" -> 2490; "$590" -> 590.`
        : `0. FORMATO DE MONEDA (${safeCurrency}): Devuelve TODOS los montos monetarios (receiptTotal, unitPrice, totalPrice, discount) como números JSON puros sin separador de miles (ej: 12500.50, nunca 12.500,50).`;

      const { ai, isVertex } = getAiClient();

      const ocrPrompt = `Eres un experto en OCR contable de boletas y tickets de supermercado.
Ubicación de referencia: ${safeLocation}. Moneda: ${safeCurrency}.
Lee la boleta ESTRICTAMENTE de arriba hacia abajo, línea por línea, respetando con máxima precisión la alineación horizontal entre cada descripción (columna izquierda) y su monto (columna derecha), incluso si la foto está levemente inclinada o en perspectiva.
NUNCA mezcles el nombre de una fila con el precio de otra fila.

Extrae cada producto comprado (ignora encabezados, RUT, fecha, subtotales, IVA, propinas, vueltos, acumulación de puntos o líneas de medio de pago).

FORMATO HABITUAL DE BOLETAS DE SUPERMERCADO (MUY IMPORTANTE):
- Ítem con múltiples unidades (bloque de 2 líneas):
  Línea 1: "CODIGO: 7809611720474"
  Línea 2: "2X3.000      FILETITO POL        $  6.000"
  -> rawText: "2X3.000 FILETITO POL $ 6.000", receiptName: "FILETITO POL", quantity: 2, unitPrice: 3000, totalPrice: 6000.
  Otro ejemplo: "4X5.690  TR PAVO MAR  $ 22.760" -> quantity: 4, unitPrice: 5690, totalPrice: 22760.
- Ítem pesable (bloque de 2 líneas, el peso suele aparecer DEBAJO del producto y precio):
  Línea 1: "2091670000009 COSTILLAR          $ 10.643"
  Línea 2: "x 1.384 KG"
  -> rawText: "COSTILLAR $ 10.643 | x 1.384 KG", receiptName: "COSTILLAR", quantity: 1, formatQuantity: 1.384, unit: "kg", unitPrice: 10643, totalPrice: 10643.
  NO redondees el peso como quantity; para pesables en kg/g usa siempre quantity: 1.
- Ítem de 1 unidad (1 línea):
  "0400007226968 ATUN MEDALL.       $  8.190"
  -> rawText: "ATUN MEDALL. $ 8.190", receiptName: "ATUN MEDALL.", quantity: 1, unitPrice: 8190, totalPrice: 8190.
- Descuentos: Si debajo de un producto aparece una línea de descuento/ahorro (ej: "-$700" o "DESC -500"), réstalo al totalPrice de ese producto, registra el monto positivo en "discount" (ej: 700), y calcula unitPrice = totalPrice / quantity.

REGLAS CRÍTICAS:
${currencyRule}
1. Primero llena "rawText" transcribiendo literalmente el texto del producto y su precio en esa misma fila de la boleta (y la línea de peso/descuento si aplica). Esto asegura que el nombre y el precio correspondan a la misma fila.
2. En "receiptName" pon el nombre del producto tal como aparece en la boleta (puedes limpiar códigos de barra, pero NO inventes ni cambies el producto).
3. Verifica aritméticamente cada fila: quantity * unitPrice debe coincidir con totalPrice (neto tras descuento).
4. Verifica que la suma de todos los "totalPrice" coincida con "receiptTotal" (si el total final es visible en la foto).
5. Para "category" usa únicamente: Frutas y verduras, Carnes, Lácteos, Aseo del hogar, Bebidas, Panadería, Fiambrería, Abarrotes, Otros.
6. Para "unit" usa únicamente: un, g, kg, ml, L, pack, doc.`;

      const ocrRequestContents = [
        {
          role: 'user',
          parts: [
            {
              inlineData: {
                mimeType: safeMime,
                data: cleanBase64,
              },
            },
            { text: ocrPrompt },
          ],
        },
      ];

      const ocrResponseSchema = {
        type: Type.OBJECT,
        properties: {
          supermarket: { type: Type.STRING, description: 'Nombre del supermercado detectado en la boleta.' },
          receiptTotal: {
            type: moneySchemaType,
            description: zeroDecimal
              ? `Total final pagado en la boleta como entero en ${safeCurrency} sin separadores de miles (ej: 84000 para $84.000).`
              : 'Total final pagado en la boleta.',
          },
          items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                rawText: {
                  type: Type.STRING,
                  description: 'Transcripción literal de la línea/bloque de esta fila en la boleta (incluyendo NxPrecio, nombre, $ precio y peso/descuento si existe).',
                },
                receiptName: { type: Type.STRING, description: 'Nombre del producto leído en la boleta sin código de barras.' },
                quantity: { type: Type.NUMBER, description: 'Cantidad entera de unidades/paquetes (para pesables en kg/g usar siempre 1).' },
                unitPrice: {
                  type: moneySchemaType,
                  description: zeroDecimal
                    ? `Precio unitario neto pagado como entero en ${safeCurrency} sin separadores de miles (ej: 3000 para $3.000).`
                    : 'Precio unitario neto pagado (totalPrice / quantity).',
                },
                totalPrice: {
                  type: moneySchemaType,
                  description: zeroDecimal
                    ? `Total línea neto final pagado como entero en ${safeCurrency} sin separadores de miles (ej: 6000 para $6.000).`
                    : 'Total línea neto final pagado (después de descuentos).',
                },
                discount: {
                  type: moneySchemaType,
                  description: zeroDecimal
                    ? `Monto positivo del descuento aplicado en esta línea como entero en ${safeCurrency} (0 si no hay).`
                    : 'Monto positivo del descuento aplicado en esta línea (0 si no hay).',
                },
                category: { type: Type.STRING, description: 'Categoría del producto.' },
                formatQuantity: { type: Type.NUMBER, description: 'Cantidad de formato o peso exacto si es pesable (ej. 1, 1.384, 500).' },
                unit: { type: Type.STRING, description: 'Unidad de medida: un, g, kg, ml, L, pack, doc.' },
              },
              required: ['rawText', 'receiptName', 'quantity', 'unitPrice', 'totalPrice', 'category', 'formatQuantity', 'unit'],
            },
          },
        },
        required: ['supermarket', 'receiptTotal', 'items'],
      };

      const receiptModel = getReceiptModelName(isVertex);
      let ocrResponse;
      try {
        ocrResponse = await ai.models.generateContent({
          model: receiptModel,
          contents: ocrRequestContents,
          config: {
            temperature: 0,
            mediaResolution: MediaResolution.MEDIA_RESOLUTION_HIGH,
            responseMimeType: 'application/json',
            thinkingConfig: isVertex ? { thinkingBudget: 2048 } : { thinkingLevel: ThinkingLevel.MEDIUM },
            responseSchema: ocrResponseSchema,
          },
        });
      } catch (primaryErr) {
        const fallbackModel = getModelName(isVertex);
        if (receiptModel !== fallbackModel) {
          console.warn(`[Receipt OCR] Primary model ${receiptModel} failed, falling back to ${fallbackModel}:`, primaryErr);
          ocrResponse = await ai.models.generateContent({
            model: fallbackModel,
            contents: ocrRequestContents,
            config: {
              temperature: 0,
              mediaResolution: MediaResolution.MEDIA_RESOLUTION_HIGH,
              responseMimeType: 'application/json',
              thinkingConfig: isVertex ? { thinkingBudget: 2048 } : { thinkingLevel: ThinkingLevel.MEDIUM },
              responseSchema: ocrResponseSchema,
            },
          });
        } else {
          throw primaryErr;
        }
      }

      const parsed = extractJsonBlock(ocrResponse.text ?? '{}') as Record<string, unknown>;
      const rawItems = Array.isArray(parsed.items) ? parsed.items : [];
      let receiptTotal = Math.max(0, parseMoneyAmount(parsed.receiptTotal, zeroDecimal) ?? 0);
      let items = rawItems
        .map((raw): Record<string, unknown> => (raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {}))
        .filter((raw) => typeof raw.receiptName === 'string' && raw.receiptName.trim())
        .map((raw) => {
          const rawText = typeof raw.rawText === 'string' ? raw.rawText.trim() : '';
          const unit = normalizeUnit(raw.unit);
          const isWeighted = unit === 'kg' || unit === 'g';
          let quantity = isWeighted ? 1 : Math.max(1, Math.round(toOptionalNumber(raw.quantity) ?? 1));
          const discount = Math.max(0, parseMoneyAmount(raw.discount, zeroDecimal) ?? 0);
          const totalPrice = Math.max(0, parseMoneyAmount(raw.totalPrice, zeroDecimal) ?? 0);
          const rawUnitPrice = parseMoneyAmount(raw.unitPrice, zeroDecimal);

          // Cross-check multi-unit prefix like "2X3.000" or "4X5.690" inside rawText
          if (!isWeighted && rawText && totalPrice > 0) {
            const multiMatch = rawText.match(/(?:^|\s)(\d{1,3})\s*[xX×]\s*\$?\s*([\d.,]+)/);
            if (multiMatch) {
              const prefixQty = parseInt(multiMatch[1], 10);
              const prefixUnit = parseMoneyAmount(multiMatch[2], zeroDecimal);
              if (
                Number.isFinite(prefixQty) &&
                prefixQty > 1 &&
                prefixUnit !== null &&
                prefixUnit > 0 &&
                Math.abs(prefixQty * prefixUnit - (totalPrice + discount)) <= Math.max(5, totalPrice * 0.01)
              ) {
                quantity = prefixQty;
              }
            }
          }

          const unitPrice =
            totalPrice > 0
              ? zeroDecimal
                ? Math.round(totalPrice / quantity)
                : Math.round((totalPrice / quantity) * 100) / 100
              : rawUnitPrice !== null && rawUnitPrice >= 0
                ? rawUnitPrice
                : 0;

          return {
            rawText: rawText || undefined,
            receiptName: String(raw.receiptName).trim(),
            matchedItemId: '',
            quantity,
            unitPrice,
            totalPrice: totalPrice > 0 ? totalPrice : unitPrice * quantity,
            discount,
            category: normalizeCategory(raw.category),
            formatQuantity: Math.max(0.01, toOptionalNumber(raw.formatQuantity) ?? 1),
            unit,
          };
        });

      // Safety net for zero-decimal currencies (CLP, ARS, COP) in case the model still
      // misreads "." thousands separators as decimal points (e.g. "$84.000" -> 84, "$2.490" -> 2.49).
      if (zeroDecimal && items.length > 0) {
        const nonZeroTotals = items.map((i) => i.totalPrice).filter((p) => p > 0);
        const maxMoney = Math.max(receiptTotal, ...nonZeroTotals, 0);
        const hasFractionalMoney =
          (receiptTotal > 0 && !Number.isInteger(receiptTotal)) ||
          items.some(
            (i) =>
              (i.totalPrice > 0 && !Number.isInteger(i.totalPrice)) ||
              (i.discount > 0 && !Number.isInteger(i.discount))
          );

        const avgItemTotal =
          nonZeroTotals.length > 0
            ? nonZeroTotals.reduce((acc, v) => acc + v, 0) / nonZeroTotals.length
            : 0;

        const looksDividedByThousand =
          (hasFractionalMoney && maxMoney < 1000) ||
          (items.length >= 2 &&
            receiptTotal > 0 &&
            receiptTotal < 500 &&
            nonZeroTotals.length >= 2 &&
            avgItemTotal < 100 &&
            Math.max(...nonZeroTotals) < 200);

        if (looksDividedByThousand) {
          receiptTotal = Math.round(receiptTotal * 1000);
          items = items.map((i) => {
            const scaledTotal = Math.round(i.totalPrice * 1000);
            const scaledDiscount = Math.round(i.discount * 1000);
            const scaledUnit =
              scaledTotal > 0 ? Math.round(scaledTotal / i.quantity) : Math.round(i.unitPrice * 1000);
            return {
              ...i,
              totalPrice: scaledTotal,
              unitPrice: scaledUnit,
              discount: scaledDiscount,
            };
          });
        } else {
          receiptTotal = Math.round(receiptTotal);
        }
      }

      // Step 2: Bias-free 1-to-1 matching by product name only (never send prices)
      if (safeExisting.length > 0 && items.length > 0) {
        try {
          const matchPrompt = `Empareja cada ítem leído de una boleta de supermercado con el artículo correspondiente de la lista de compras del usuario.
REGLAS ESTRICTAS:
1. Empareja ÚNICAMENTE por coincidencia semántica del nombre del producto (considerando abreviaciones típicas de boletas chilenas, ej: "FILETITO POL" = "Filetito de pollo", "TOALLA PAP" = "Toalla de papel", "TR PAVO MAR" = "Trutro de pavo", "LECHUGA ESPA" = "Lechuga española").
2. Si un ítem de la boleta NO corresponde claramente a ningún artículo de la lista, deja "matchedItemId" vacío "".
3. Emparejamiento 1 a 1: NO asignes el mismo "matchedItemId" a dos ítems distintos de la boleta.

Lista de compras del usuario:
${safeExisting.map((e) => `- id="${e.id}" | ${e.name}`).join('\n')}

Ítems leídos de la boleta:
${items.map((it, idx) => `- index=${idx} | ${it.receiptName}`).join('\n')}`;

          const matchResponse = await ai.models.generateContent({
            model: getModelName(isVertex),
            contents: matchPrompt,
            config: {
              temperature: 0,
              responseMimeType: 'application/json',
              thinkingConfig: isVertex ? { thinkingBudget: 0 } : { thinkingLevel: ThinkingLevel.LOW },
              responseSchema: {
                type: Type.OBJECT,
                properties: {
                  matches: {
                    type: Type.ARRAY,
                    items: {
                      type: Type.OBJECT,
                      properties: {
                        index: { type: Type.INTEGER, description: 'Índice del ítem de la boleta.' },
                        matchedItemId: { type: Type.STRING, description: 'ID exacto de la lista o "".' },
                      },
                      required: ['index', 'matchedItemId'],
                    },
                  },
                },
                required: ['matches'],
              },
            },
          });

          const parsedMatches = extractJsonBlock(matchResponse.text ?? '{}') as {
            matches?: Array<{ index?: unknown; matchedItemId?: unknown }>;
          };
          const usedIds = new Set<string>();
          for (const entry of Array.isArray(parsedMatches.matches) ? parsedMatches.matches : []) {
            const idx = typeof entry.index === 'number' ? Math.round(entry.index) : -1;
            const candidateId = typeof entry.matchedItemId === 'string' ? entry.matchedItemId.trim() : '';
            if (idx >= 0 && idx < items.length && candidateId && validIds.has(candidateId) && !usedIds.has(candidateId)) {
              items[idx].matchedItemId = candidateId;
              usedIds.add(candidateId);
            }
          }
        } catch (matchErr) {
          console.warn('[Receipt Match] Name matching step failed, returning unmatched items:', matchErr);
        }
      }

      return res.json({
        supermarket: typeof parsed.supermarket === 'string' ? parsed.supermarket.trim() : '',
        receiptTotal,
        items,
      });
    } catch (err) {
      return handleGeminiError(err, res, 'No se pudo leer la boleta. Asegúrate de que el texto y los precios sean legibles.');
    }
  });

  // 3. Quick nutrition lookup for any product description
  app.post('/api/nutrition-lookup', requireAuth, async (req: Request, res: Response) => {
    try {
      const { name, formatQuantity, unit } = req.body ?? {};
      const safeName = sanitizePromptText(name, '', 150);
      if (!safeName) {
        return res.status(400).json({ error: 'Indica el nombre del producto para consultar su lectura nutricional.' });
      }
      const safeQty = Math.max(0.1, toOptionalNumber(formatQuantity) ?? 1);
      const safeUnit = normalizeUnit(unit);

      const { ai, isVertex } = getAiClient();
      const response = await ai.models.generateContent({
        model: getModelName(isVertex),
        contents: `Entrega la lectura nutricional simple estándar en español para el siguiente alimento o bebida: "${safeName}" (formato de venta: ${safeQty} ${safeUnit}).
Usa valores típicos por porción estándar (ej: 100 g o 200 ml). Si hay azúcares añadidos habituales en este producto, indícalo; si es un alimento natural sin azúcar añadida, coloca 0.`,
        config: {
          responseMimeType: 'application/json',
          ...(isVertex ? {} : { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }),
          responseSchema: NUTRITION_SCHEMA,
        },
      });

      const rawNut = extractJsonBlock(response.text ?? '{}') as Record<string, unknown>;
      const nutrition = {
        servingSize: typeof rawNut.servingSize === 'string' && rawNut.servingSize.trim() ? rawNut.servingSize.trim() : '100 g',
        calories: toOptionalNumber(rawNut.calories) ?? 0,
        totalFatG: toOptionalNumber(rawNut.totalFatG) ?? 0,
        saturatedFatG: toOptionalNumber(rawNut.saturatedFatG) ?? 0,
        sugarsG: toOptionalNumber(rawNut.sugarsG) ?? 0,
        addedSugarsG: toOptionalNumber(rawNut.addedSugarsG) ?? 0,
        proteinG: toOptionalNumber(rawNut.proteinG) ?? 0,
        carbsG: toOptionalNumber(rawNut.carbsG) ?? 0,
        sodiumMg: toOptionalNumber(rawNut.sodiumMg) ?? 0,
        notes: typeof rawNut.notes === 'string' ? rawNut.notes.trim() : '',
      };

      return res.json({ nutrition });
    } catch (err) {
      return handleGeminiError(err, res, 'No se pudo obtener la información nutricional de este producto.');
    }
  });

  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(
      express.static(distPath, {
        setHeaders: (res, filePath) => {
          if (filePath.endsWith('sw.js')) {
            res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
            res.setHeader('Service-Worker-Allowed', '/');
          } else if (filePath.endsWith('.webmanifest')) {
            res.setHeader('Content-Type', 'application/manifest+json; charset=utf-8');
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );
    app.get('*', (_req: Request, res: Response) => {
      const indexFile = path.join(distPath, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build not found');
      }
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Despensa server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer();
