import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  Eye,
  EyeOff,
  Loader2,
  Lock,
  Mail,
  Moon,
  RefreshCw,
  ShieldCheck,
  Sun,
} from 'lucide-react';
import {
  fetchCaptchaChallenge,
  getAuthStatus,
  loginStaticAccount,
  setupStaticAccount,
} from '../services/api';
import type { AuthStatusResponse, CaptchaChallengeResponse } from '../services/api';

declare global {
  interface Window {
    grecaptcha?: {
      ready: (cb: () => void) => void;
      render: (
        container: HTMLElement,
        params: {
          sitekey: string;
          theme?: 'light' | 'dark';
          callback: (token: string) => void;
          'expired-callback'?: () => void;
        }
      ) => number;
      reset: (widgetId?: number) => void;
    };
  }
}

interface LoginScreenProps {
  theme: 'light' | 'dark';
  onToggleTheme: () => void;
  onAuthenticated: (token: string, email: string) => void;
}

export function LoginScreen({ theme, onToggleTheme, onAuthenticated }: LoginScreenProps) {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [statusLoading, setStatusLoading] = useState(true);
  const [statusError, setStatusError] = useState<string | null>(null);

  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);

  // Built-in server-signed reCAPTCHA state
  const [captchaStage, setCaptchaStage] = useState<'idle' | 'loading' | 'challenge' | 'verified'>('idle');
  const [challenge, setChallenge] = useState<CaptchaChallengeResponse | null>(null);
  const [selectedAnswer, setSelectedAnswer] = useState<string>('');

  // Google reCAPTCHA v2 state
  const [googleRecaptchaToken, setGoogleRecaptchaToken] = useState<string>('');
  const googleWidgetRef = useRef<HTMLDivElement>(null);
  const googleWidgetIdRef = useRef<number | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const loadStatus = useCallback(async () => {
    setStatusLoading(true);
    setStatusError(null);
    try {
      const status = await getAuthStatus();
      setAuthStatus(status);
    } catch (err) {
      setStatusError(err instanceof Error ? err.message : 'No se pudo conectar con el servidor.');
    } finally {
      setStatusLoading(false);
    }
  }, []);

  useEffect(() => {
    loadStatus();
  }, [loadStatus]);

  // Render real Google reCAPTCHA v2 if configured in server env
  useEffect(() => {
    if (authStatus?.recaptchaMode !== 'google' || !authStatus.recaptchaSiteKey) return;
    const siteKey = authStatus.recaptchaSiteKey;
    const container = googleWidgetRef.current;

    const mountWidget = () => {
      if (!googleWidgetRef.current || !window.grecaptcha || googleWidgetIdRef.current !== null) {
        return;
      }
      window.grecaptcha.ready(() => {
        if (!googleWidgetRef.current || !window.grecaptcha || googleWidgetIdRef.current !== null) {
          return;
        }
        googleWidgetIdRef.current = window.grecaptcha.render(googleWidgetRef.current, {
          sitekey: siteKey,
          theme,
          callback: (token: string) => {
            setGoogleRecaptchaToken(token);
            setError(null);
          },
          'expired-callback': () => {
            setGoogleRecaptchaToken('');
          },
        });
      });
    };

    let cleanupScriptListener: (() => void) | undefined;

    if (window.grecaptcha) {
      mountWidget();
    } else {
      const existingScript = document.querySelector<HTMLScriptElement>(
        'script[src^="https://www.google.com/recaptcha/api.js"]'
      );
      if (existingScript) {
        existingScript.addEventListener('load', mountWidget);
        cleanupScriptListener = () => existingScript.removeEventListener('load', mountWidget);
      } else {
        const script = document.createElement('script');
        script.src = 'https://www.google.com/recaptcha/api.js?render=explicit&hl=es';
        script.async = true;
        script.defer = true;
        script.onload = mountWidget;
        document.head.appendChild(script);
      }
    }

    return () => {
      cleanupScriptListener?.();
      googleWidgetIdRef.current = null;
      setGoogleRecaptchaToken('');
      if (container) {
        container.innerHTML = '';
      }
    };
  }, [authStatus, theme]);

  const requestBuiltinCaptcha = async () => {
    setCaptchaStage('loading');
    setSelectedAnswer('');
    setError(null);
    try {
      const nextChallenge = await fetchCaptchaChallenge();
      setChallenge(nextChallenge);
      setCaptchaStage('challenge');
    } catch (err) {
      setCaptchaStage('idle');
      setError(err instanceof Error ? err.message : 'Error al iniciar reCAPTCHA.');
    }
  };

  const resetCaptcha = () => {
    if (authStatus?.recaptchaMode === 'google') {
      setGoogleRecaptchaToken('');
      if (window.grecaptcha && googleWidgetIdRef.current !== null) {
        window.grecaptcha.reset(googleWidgetIdRef.current);
      }
    } else {
      setCaptchaStage('idle');
      setChallenge(null);
      setSelectedAnswer('');
    }
  };

  const isSetup = Boolean(authStatus?.needsSetup);

  const isCaptchaReady =
    authStatus?.recaptchaMode === 'google'
      ? Boolean(googleRecaptchaToken)
      : captchaStage === 'verified' && Boolean(challenge?.id) && Boolean(selectedAnswer);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const trimmedEmail = email.trim().toLowerCase();
    if (!trimmedEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(trimmedEmail)) {
      setError('Ingresa un correo electrónico válido.');
      return;
    }
    if (!password) {
      setError('Ingresa tu contraseña.');
      return;
    }
    if (isSetup) {
      if (password.length < 8 || password.length > 128) {
        setError('La contraseña debe tener entre 8 y 128 caracteres.');
        return;
      }
      if (password !== confirmPassword) {
        setError('Las contraseñas no coinciden.');
        return;
      }
    }
    if (!isCaptchaReady) {
      setError('Completa la verificación reCAPTCHA antes de continuar.');
      return;
    }

    setSubmitting(true);
    try {
      const payload = {
        email: trimmedEmail,
        password,
        ...(authStatus?.recaptchaMode === 'google'
          ? { recaptchaToken: googleRecaptchaToken }
          : { captchaId: challenge?.id, captchaAnswer: selectedAnswer }),
      };

      const result = isSetup
        ? await setupStaticAccount(payload)
        : await loginStaticAccount(payload);

      onAuthenticated(result.token, result.email);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo iniciar sesión.');
      resetCaptcha();
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-dvh bg-[#F7F7F5] dark:bg-[#16171A] text-stone-900 dark:text-zinc-100 grid grid-cols-1 lg:grid-cols-12 transition-colors">
      {/* Left Brand / Editorial Panel (Desktop) */}
      <aside className="hidden lg:flex lg:col-span-5 bg-[#145338] dark:bg-[#1C2421] dark:border-r dark:border-[#32363E] text-white p-12 flex-col justify-between relative overflow-hidden">
        {/* Subtle geometric market grid texture */}
        <svg
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 w-full h-full opacity-[0.07]"
        >
          <defs>
            <pattern id="despensa-grid" width="44" height="44" patternUnits="userSpaceOnUse">
              <path d="M 44 0 L 0 0 0 44" fill="none" stroke="white" strokeWidth="1" />
            </pattern>
          </defs>
          <rect width="100%" height="100%" fill="url(#despensa-grid)" />
        </svg>

        <div className="relative z-10 flex items-center gap-3">
          <img
            src="/icons/logo.jpg"
            alt="Despensa"
            className="h-11 w-auto rounded-xl object-contain bg-white"
          />
          <div className="font-display text-2xl font-bold tracking-tight">Despensa</div>
        </div>

        <div className="relative z-10 space-y-8 max-w-md">
          <h1
            className="font-display text-4xl font-bold leading-[1.12] tracking-tight"
            style={{ textWrap: 'balance' }}
          >
            Organiza las compras del hogar con precisión y control real.
          </h1>

          <div className="divide-y divide-white/15 border-t border-b border-white/15">
            <div className="py-4">
              <div className="text-sm font-semibold text-white">Lista de productos con lectura nutricional</div>
              <p className="text-xs text-white/75 mt-1 leading-relaxed">
                Busca precios en supermercados locales o escanea empaques y tablas nutricionales con tu cámara.
              </p>
            </div>
            <div className="py-4">
              <div className="text-sm font-semibold text-white">Compras planificadas por fecha</div>
              <p className="text-xs text-white/75 mt-1 leading-relaxed">
                Marca artículos comprados, registra reemplazos en góndola y ajusta el precio real al instante.
              </p>
            </div>
            <div className="py-4">
              <div className="text-sm font-semibold text-white">Reporte de gasto y ahorro</div>
              <p className="text-xs text-white/75 mt-1 leading-relaxed">
                Analiza tus compras realizadas por categoría, supermercado y variación frente al presupuesto.
              </p>
            </div>
          </div>
        </div>

        <div className="relative z-10 flex items-center gap-2 text-xs text-white/75">
          <ShieldCheck className="w-4 h-4 shrink-0" />
          <span>Acceso privado protegido con verificación reCAPTCHA</span>
        </div>
      </aside>

      {/* Right Authentication Area (Full mobile viewport + Desktop right column) */}
      <main className="relative lg:col-span-7 flex flex-col justify-center items-center px-4 py-12 sm:px-8">
        {/* Theme switcher button */}
        <button
          type="button"
          onClick={onToggleTheme}
          aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro grafito'}
          className="absolute top-4 right-4 sm:top-6 sm:right-6 min-h-[44px] px-3.5 rounded-xl bg-white dark:bg-[#1F2125] border border-stone-200/90 dark:border-[#32363E] text-stone-600 dark:text-zinc-300 hover:text-stone-900 dark:hover:text-zinc-100 hover:bg-stone-50 dark:hover:bg-[#272A30] inline-flex items-center gap-2 text-xs font-semibold transition-colors"
        >
          {theme === 'dark' ? (
            <>
              <Sun className="w-4 h-4 text-amber-400" />
              <span>Modo claro</span>
            </>
          ) : (
            <>
              <Moon className="w-4 h-4" />
              <span>Grafito</span>
            </>
          )}
        </button>

        <div className="w-full max-w-[430px] space-y-6">
          {/* Mobile Brand Header */}
          <div className="lg:hidden text-center space-y-1.5">
            <img
              src="/icons/logo.jpg"
              alt="Despensa"
              className="h-14 w-auto rounded-2xl object-contain mx-auto bg-white"
            />
            <div className="font-display text-2xl font-bold tracking-tight text-stone-900 dark:text-zinc-100">
              Despensa
            </div>
            <p className="text-xs text-stone-500 dark:text-zinc-400">
              Compras del hogar, lista de productos y control nutricional
            </p>
          </div>

          {/* Auth Card */}
          <div className="bg-white dark:bg-[#1F2125] rounded-3xl border border-stone-200/90 dark:border-[#32363E] p-6 sm:p-8 shadow-sm shadow-stone-900/[0.03] dark:shadow-none space-y-6 transition-colors">
            {statusLoading ? (
              <div className="py-12 text-center space-y-2.5">
                <Loader2 className="w-6 h-6 text-[#1B6B4A] dark:text-[#4CD49A] animate-spin mx-auto" />
                <p className="text-xs text-stone-500 dark:text-zinc-400">Preparando acceso seguro...</p>
              </div>
            ) : statusError ? (
              <div className="py-6 text-center space-y-4">
                <p className="text-sm text-red-700 dark:text-red-400">{statusError}</p>
                <button
                  type="button"
                  onClick={loadStatus}
                  className="min-h-[44px] px-4 rounded-xl bg-[#1B6B4A] dark:bg-[#22855C] text-white text-xs font-semibold"
                >
                  Reintentar
                </button>
              </div>
            ) : (
              <>
                <div className="space-y-1.5">
                  <h2 className="font-display text-2xl font-bold tracking-tight text-stone-900 dark:text-zinc-100">
                    {isSetup ? 'Configurar acceso inicial' : 'Iniciar sesión'}
                  </h2>
                  <p className="text-sm text-stone-500 dark:text-zinc-400 leading-relaxed">
                    {isSetup
                      ? 'Crea tu correo y contraseña fija (mínimo 8 caracteres) para proteger tu cuenta.'
                      : 'Ingresa tu correo y contraseña para acceder a tus compras y lista de productos.'}
                  </p>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="p-3.5 rounded-2xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900/60 flex items-start gap-2.5 text-xs text-red-800 dark:text-red-300"
                  >
                    <AlertCircle className="w-4 h-4 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}

                <form onSubmit={handleSubmit} className="space-y-4" noValidate>
                  {/* Email */}
                  <div>
                    <label
                      htmlFor="login-email"
                      className="block text-xs font-semibold text-stone-700 dark:text-zinc-300 mb-1.5"
                    >
                      Correo electrónico
                    </label>
                    <div className="relative">
                      <Mail className="w-4 h-4 text-stone-400 dark:text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="login-email"
                        type="email"
                        inputMode="email"
                        autoComplete="email"
                        required
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="nombre@correo.com"
                        className="w-full h-12 pl-10 pr-4 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A] focus:ring-2 focus:ring-[#1B6B4A]/20 dark:focus:ring-[#4CD49A]/20 transition-colors"
                      />
                    </div>
                  </div>

                  {/* Password */}
                  <div>
                    <label
                      htmlFor="login-password"
                      className="block text-xs font-semibold text-stone-700 dark:text-zinc-300 mb-1.5"
                    >
                      Contraseña
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-stone-400 dark:text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="login-password"
                        type={showPassword ? 'text' : 'password'}
                        autoComplete={isSetup ? 'new-password' : 'current-password'}
                        required
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder={isSetup ? 'Mínimo 8 caracteres' : 'Ingresa tu contraseña'}
                        className="w-full h-12 pl-10 pr-12 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A] focus:ring-2 focus:ring-[#1B6B4A]/20 dark:focus:ring-[#4CD49A]/20 transition-colors"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((prev) => !prev)}
                        aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
                        className="min-h-[44px] min-w-[44px] absolute right-0.5 top-1/2 -translate-y-1/2 flex items-center justify-center rounded-xl text-stone-500 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-zinc-100 transition-colors"
                      >
                        {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>

                  {isSetup && (
                    <div>
                      <label
                        htmlFor="login-password-confirm"
                        className="block text-xs font-semibold text-stone-700 dark:text-zinc-300 mb-1.5"
                      >
                        Confirmar contraseña
                      </label>
                      <div className="relative">
                        <Lock className="w-4 h-4 text-stone-400 dark:text-zinc-500 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="login-password-confirm"
                          type={showPassword ? 'text' : 'password'}
                          autoComplete="new-password"
                          required
                          value={confirmPassword}
                          onChange={(e) => setConfirmPassword(e.target.value)}
                          placeholder="Repite tu contraseña"
                          className="w-full h-12 pl-10 pr-4 rounded-xl border border-stone-300 dark:border-[#3A3F49] bg-white dark:bg-[#272A30] text-sm text-stone-900 dark:text-zinc-100 placeholder:text-stone-400 dark:placeholder:text-zinc-500 focus:outline-none focus:border-[#1B6B4A] dark:focus:border-[#4CD49A] focus:ring-2 focus:ring-[#1B6B4A]/20 dark:focus:ring-[#4CD49A]/20 transition-colors"
                        />
                      </div>
                    </div>
                  )}

                  {/* reCAPTCHA Section */}
                  <div className="pt-1">
                    {authStatus?.recaptchaMode === 'google' ? (
                      <div className="rounded-2xl border border-stone-200 dark:border-[#32363E] bg-stone-50/70 dark:bg-[#272A30] p-3 flex justify-center">
                        <div ref={googleWidgetRef} />
                      </div>
                    ) : (
                      <div className="rounded-2xl border border-stone-200 dark:border-[#32363E] bg-stone-50/70 dark:bg-[#272A30] p-3.5 space-y-3">
                        <div className="flex items-center justify-between gap-3">
                          <button
                            type="button"
                            onClick={() => {
                              if (captchaStage === 'idle') {
                                requestBuiltinCaptcha();
                              } else if (captchaStage === 'verified') {
                                resetCaptcha();
                              }
                            }}
                            disabled={captchaStage === 'loading'}
                            aria-pressed={captchaStage === 'verified'}
                            className="min-h-[44px] flex items-center gap-3 text-left flex-1 rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#1B6B4A] dark:focus-visible:ring-[#4CD49A]"
                          >
                            <span
                              className={`w-6 h-6 rounded-md border-2 flex items-center justify-center shrink-0 transition-colors ${
                                captchaStage === 'verified'
                                  ? 'bg-[#1B6B4A] dark:bg-[#22855C] border-[#1B6B4A] dark:border-[#22855C] text-white'
                                  : captchaStage === 'challenge'
                                    ? 'border-[#1B6B4A] dark:border-[#4CD49A] bg-white dark:bg-[#1F2125]'
                                    : 'border-stone-300 dark:border-[#4B515E] bg-white dark:bg-[#1F2125]'
                              }`}
                            >
                              {captchaStage === 'loading' ? (
                                <Loader2 className="w-3.5 h-3.5 text-[#1B6B4A] dark:text-[#4CD49A] animate-spin" />
                              ) : captchaStage === 'verified' ? (
                                <Check className="w-4 h-4 stroke-[2.75]" />
                              ) : null}
                            </span>

                            <span className="text-sm font-medium text-stone-800 dark:text-zinc-200">
                              {captchaStage === 'verified'
                                ? `Respuesta seleccionada (${selectedAnswer})`
                                : 'No soy un robot'}
                            </span>
                          </button>

                          <div className="flex items-center gap-1.5 shrink-0 text-right">
                            <div className="leading-tight">
                              <div className="text-[11px] font-semibold text-stone-700 dark:text-zinc-300">reCAPTCHA</div>
                              <div className="text-[10px] text-stone-400 dark:text-zinc-500">Protección</div>
                            </div>
                            <ShieldCheck
                              className={`w-5 h-5 ${
                                captchaStage === 'verified'
                                  ? 'text-[#1B6B4A] dark:text-[#4CD49A]'
                                  : 'text-stone-400 dark:text-zinc-500'
                              }`}
                            />
                          </div>
                        </div>

                        {/* Interactive single-use server challenge */}
                        {captchaStage === 'challenge' && challenge && (
                          <div className="pt-3 border-t border-stone-200/80 dark:border-[#32363E] space-y-2.5">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-xs font-semibold text-stone-800 dark:text-zinc-200">
                                Confirma el resultado: {challenge.prompt}
                              </span>
                              <button
                                type="button"
                                onClick={requestBuiltinCaptcha}
                                aria-label="Generar nuevo desafío"
                                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-stone-500 dark:text-zinc-400 hover:text-stone-900 dark:hover:text-zinc-100 hover:bg-stone-200/60 dark:hover:bg-[#32363E] transition-colors"
                              >
                                <RefreshCw className="w-3.5 h-3.5" />
                              </button>
                            </div>

                            <div className="grid grid-cols-4 gap-2">
                              {challenge.options.map((opt) => (
                                <button
                                  key={opt}
                                  type="button"
                                  onClick={() => {
                                    setSelectedAnswer(opt);
                                    setCaptchaStage('verified');
                                    setError(null);
                                  }}
                                  className="min-h-[42px] rounded-xl border border-stone-200 dark:border-[#3A3F49] bg-white dark:bg-[#1F2125] hover:border-[#1B6B4A] dark:hover:border-[#4CD49A] hover:bg-[#EBF5F0] dark:hover:bg-[#1B6B4A]/25 font-mono text-sm font-semibold text-stone-900 dark:text-zinc-100 tabular-nums transition-colors active:scale-[0.97]"
                                >
                                  {opt}
                                </button>
                              ))}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full h-12 rounded-xl bg-[#1B6B4A] hover:bg-[#145338] dark:bg-[#22855C] dark:hover:bg-[#1B6B4A] disabled:opacity-60 text-white text-sm font-semibold flex items-center justify-center gap-2 transition-colors active:scale-[0.99] mt-2"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>Verificando...</span>
                      </>
                    ) : (
                      <span>{isSetup ? 'Crear acceso e ingresar' : 'Ingresar a Despensa'}</span>
                    )}
                  </button>

                  {authStatus?.needsSetup && (
                    <p className="text-[11px] text-stone-500 dark:text-zinc-400 text-center leading-relaxed pt-1">
                      Primer ingreso: el correo y contraseña que uses quedarán guardados como tu acceso fijo.
                    </p>
                  )}
                </form>
              </>
            )}
          </div>

          <p className="text-center text-xs text-stone-500 dark:text-zinc-400">
            Sesión protegida en servidor · Verificación humana activa
          </p>
        </div>
      </main>
    </div>
  );
}
