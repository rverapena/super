import crypto from 'crypto';
import dotenv from 'dotenv';
import express from 'express';
import type { NextFunction, Request, Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { promisify } from 'util';
import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import { BigQueryRepositoryError } from './server/db/BaseBigQueryRepository.ts';
import { MasterProductRepository } from './server/db/MasterProductRepository.ts';
import { ShoppingTripRepository } from './server/db/ShoppingTripRepository.ts';
import { UserRepository } from './server/db/UserRepository.ts';
import {
  SupermarketSearchService,
  type SupermarketSite,
} from './server/services/SupermarketScraper.ts';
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
const supermarketService = new SupermarketSearchService();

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
  'Lácteos',
  'Despensa',
  'Frutas y Verduras',
  'Carnes y Proteínas',
  'Panadería',
  'Bebidas',
  'Congelados',
  'Limpieza y Hogar',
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
  if (typeof category === 'string' && VALID_CATEGORIES.includes(category.trim())) {
    return category.trim();
  }
  return 'Despensa';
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
    if (req.path === '/api/scan-product') {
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

  // 1. Direct local supermarket product search (lider.cl, jumbo.cl, santaisabel.cl)
  app.post('/api/supermarket-search', requireAuth, async (req: Request, res: Response) => {
    try {
      const { query, site = 'all' } = req.body ?? {};
      const safeQuery = sanitizePromptText(query, '', 120);
      if (!safeQuery) {
        return res.status(400).json({ error: 'Ingresa un producto para buscar en supermercados.' });
      }
      const validSite: SupermarketSite =
        site === 'lider' || site === 'jumbo' || site === 'santaisabel' ? site : 'all';

      const result = await supermarketService.search(safeQuery, validSite);
      return res.json(result);
    } catch (err) {
      console.error('[Supermarket Search Error]', err);
      return res.status(500).json({
        error: 'No se pudo completar la búsqueda en los sitios de supermercados.',
      });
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
- Para "category" usa únicamente: Lácteos, Despensa, Frutas y Verduras, Carnes y Proteínas, Panadería, Bebidas, Congelados, Limpieza y Hogar, Otros.
- Para "unit" usa únicamente: un, g, kg, ml, L, pack, doc.
- Si es un producto no comestible (ej. detergente), marca isFood: false y deja los valores nutricionales en 0.
- Si la imagen muestra una etiqueta de precio, usa exactamente ese valor en "estimatedPrice" y marca "priceDetectedInImage": true. Si no se ve precio, estima un precio de referencia realista en ${safeCurrency} y marca "priceDetectedInImage": false.`,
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
              estimatedPrice: { type: Type.NUMBER, description: 'Precio detectado o estimado en la moneda local.' },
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
        estimatedPrice: Math.max(0, toOptionalNumber(parsed.estimatedPrice) ?? 0),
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
