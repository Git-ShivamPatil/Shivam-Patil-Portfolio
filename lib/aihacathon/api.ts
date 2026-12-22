/**
 * P29 — the AI Open hackathon project page: the client for the live system.
 *
 * The page talks to the real backend (Blinkut, the flash-sale system built for
 * AccioJob's India AI Open), which runs on its own server and NOT on Vercel:
 * it needs Postgres, Redis, Redpanda and background workers running all the
 * time, which serverless functions cannot be. The browser calls it directly,
 * so none of the page's traffic passes through this site's functions or its
 * free-tier limits. The backend allows this origin with CORS, and this site's
 * CSP names the backend in `connect-src` (lib/security/headers.ts).
 *
 * The API authenticates with bearer tokens that the page itself obtains from
 * the backend's public evaluation hook, never with cookies, so nothing about a
 * visitor is sent anywhere.
 */

/** The backend's origin. Overridable per deployment (a preview, a local stack). */
export const BLINKUT_API = (
  process.env.NEXT_PUBLIC_BLINKUT_API ?? "https://blinkut.shivamsfolio.com"
).replace(/\/+$/, "");

export interface ApiResult<T> {
  /** 0 when the request never got an answer (offline, refused, timed out). */
  status: number;
  body: T | null;
  /** Whole seconds, from the Retry-After header of a 429. */
  retryAfter: number | null;
  correlationId: string | null;
  /** Round trip as the browser saw it. */
  ms: number;
}

export interface CallOptions {
  method?: "GET" | "POST";
  body?: unknown;
  token?: string;
  headers?: Record<string, string>;
  timeoutMs?: number;
  signal?: AbortSignal;
  base?: string;
}

/**
 * One API call that never throws: a network failure is `status: 0`, so callers
 * branch on a number instead of wrapping every call in try/catch, and the
 * "live system unreachable" state is an ordinary value rather than an
 * exception that escapes into React.
 */
export async function callApi<T>(path: string, options: CallOptions = {}): Promise<ApiResult<T>> {
  const {
    method = "GET",
    body,
    token,
    headers = {},
    timeoutMs = 10_000,
    signal,
    base = BLINKUT_API,
  } = options;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const onAbort = () => controller.abort();
  signal?.addEventListener("abort", onAbort, { once: true });
  const started = typeof performance !== "undefined" ? performance.now() : Date.now();
  try {
    const response = await fetch(base + path, {
      method,
      headers: {
        ...(body !== undefined ? { "Content-Type": "application/json" } : {}),
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...headers,
      },
      body: body !== undefined ? JSON.stringify(body) : undefined,
      signal: controller.signal,
      cache: "no-store",
    });
    const text = await response.text();
    let parsed: T | null = null;
    try {
      parsed = text ? (JSON.parse(text) as T) : null;
    } catch {
      parsed = null;
    }
    const retry = Number(response.headers.get("Retry-After"));
    return {
      status: response.status,
      body: parsed,
      retryAfter: Number.isFinite(retry) && retry > 0 ? retry : null,
      correlationId: response.headers.get("X-Correlation-Id"),
      ms: elapsed(started),
    };
  } catch {
    return { status: 0, body: null, retryAfter: null, correlationId: null, ms: elapsed(started) };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", onAbort);
  }
}

function elapsed(started: number): number {
  const now = typeof performance !== "undefined" ? performance.now() : Date.now();
  return Math.round((now - started) * 10) / 10;
}

/** A random key for one checkout, so a retried click replays the same order. */
export function idempotencyKey(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return `k-${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
}

/** A store id that belongs to one visit, so two visitors never share stock. */
export function demoStoreId(now = Date.now(), random = Math.random): string {
  return `demo-${now.toString(36)}-${Math.floor(random() * 1e6).toString(36)}`;
}

// The shapes the page reads. Only the fields it uses are declared.

export interface EvalUser {
  id: string;
  token: string;
}

export interface EvalSetup {
  users: EvalUser[];
  stock_epoch: number;
}

export interface Reservation {
  reservation_id: string;
  expires_at: string;
}

export interface ApiError {
  error: string;
  message: string;
  queue_position?: number;
  order_id?: string;
}

export interface Audit {
  total: number;
  available: number;
  reserved: number;
  sold: number;
  oversold: number;
  consistent: boolean;
}

export interface Order {
  id: string;
  status: "PENDING_PAYMENT" | "CONFIRMED" | "CANCELLED";
  payment_status?: string;
  created_at?: string;
  updated_at?: string;
}

export interface TimelineStepDto {
  at: string;
  service: string;
  step: string;
  detail?: string;
}

export interface TimelineDto {
  order_id: string;
  status: string;
  correlation_id: string;
  partial?: boolean;
  steps: TimelineStepDto[];
}

export interface PublicStats {
  at: string;
  requests_per_second: number;
  error_share: number;
  reserve_p95_ms: number | null;
  checkout_p95_ms: number | null;
  catalog_p95_ms: number | null;
  read_model_lag_p95_ms: number | null;
  outbox_pending: number;
  shed_last_minute: number;
  orders_confirmed_last_hour: number;
  reservations_last_hour: number;
  dead_letters_last_hour: number;
  audit?: {
    stock_rows: number;
    units: number;
    sold: number;
    oversold_units: number;
    mismatched_rows: number;
  };
  next_game_day?: string;
  problems?: string[];
}
