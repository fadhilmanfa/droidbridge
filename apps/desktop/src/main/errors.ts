export class DroidBridgeError extends Error {
  readonly code: string;
  readonly status?: number;

  constructor(message: string, code = 'ERROR', status?: number) {
    super(message);
    this.name = 'DroidBridgeError';
    this.code = code;
    this.status = status;
  }
}

export class ApiError extends DroidBridgeError {
  constructor(status: number, code: string, message: string) {
    super(message, code, status);
    this.name = 'ApiError';
  }
}

export function errorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return 'Terjadi kesalahan tidak dikenal';
}

export function errorCode(err: unknown): string | undefined {
  const maybe = err as { code?: unknown } | null;
  return maybe && typeof maybe.code === 'string' ? maybe.code : undefined;
}

export function isAbortError(err: unknown, signal?: AbortSignal): boolean {
  if (signal?.aborted) return true;
  const name = (err as { name?: string } | null)?.name;
  const code = errorCode(err);
  return name === 'AbortError' || code === 'ABORT_ERR' || code === 'ERR_STREAM_PREMATURE_CLOSE' && Boolean(signal?.aborted);
}

const RETRYABLE_NETWORK_CODES = new Set([
  'ECONNRESET',
  'ECONNREFUSED',
  'ECONNABORTED',
  'ETIMEDOUT',
  'EPIPE',
  'EHOSTUNREACH',
  'ENETUNREACH',
  'EAI_AGAIN',
  'ERR_STREAM_PREMATURE_CLOSE',
  'UND_ERR_SOCKET',
  'TIMEOUT',
]);

export function isRetryableError(err: unknown): boolean {
  if (err instanceof ApiError) {
    return err.status === 408 || err.status === 425 || err.status === 429 || (err.status ?? 0) >= 500;
  }
  const code = errorCode(err);
  if (code && RETRYABLE_NETWORK_CODES.has(code)) return true;
  if (err instanceof DroidBridgeError) {
    return err.code === 'TIMEOUT' || err.code === 'NETWORK';
  }
  return false;
}

export function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}
