export type ServiceErrorCategory =
  | 'NETWORK_ERROR'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'NOT_FOUND'
  | 'CONFLICT'
  | 'VALIDATION_ERROR'
  | 'UNSAFE_AMOUNT'
  | 'INVALID_RESPONSE'
  | 'DATABASE_ERROR'
  | 'RPC_ERROR';

export interface RpcErrorLike {
  message?: unknown;
  code?: unknown;
  details?: unknown;
  hint?: unknown;
  status?: unknown;
}

export interface ServiceDomainErrorRule {
  matches: (combinedLower: string, sqlState: string) => boolean;
  category: ServiceErrorCategory;
  message: string;
}

export interface MappedServiceError {
  category: ServiceErrorCategory;
  message: string;
}

export function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

export function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

export function isNetworkFailureText(text: string): boolean {
  const lower = text.toLowerCase();
  return (
    lower.includes('failed to fetch') ||
    lower.includes('networkerror') ||
    lower.includes('network request failed') ||
    lower.includes('fetch failed') ||
    lower.includes('load failed') ||
    lower.includes('econnrefused') ||
    lower.includes('enotfound') ||
    lower.includes('etimedout') ||
    lower.includes('network') ||
    lower.includes('timeout')
  );
}

function logSafeDevDiagnostic(
  context: string,
  category: ServiceErrorCategory,
  sqlState: string,
  httpStatus: number | undefined,
): void {
  if (import.meta.env.DEV && import.meta.env.MODE !== 'test') {
    console.warn(`[${context}] Service error mapped`, {
      category,
      sqlState: sqlState || undefined,
      httpStatus,
    });
  }
}

/**
 * Maps Supabase/PostgREST/PostgreSQL errors into safe, user-facing Indonesian domain
 * errors without exposing table names, column names, constraint names, SQLSTATE codes,
 * RPC names, or UUIDs to the UI.
 */
export function mapSupabaseServiceError(
  error: RpcErrorLike,
  options: {
    context: string;
    fallbackMessage: string;
    domainRules?: readonly ServiceDomainErrorRule[];
  },
): MappedServiceError {
  const rawMessage = typeof error.message === 'string' ? error.message : '';
  const rawDetails = typeof error.details === 'string' ? error.details : '';
  const rawCode = typeof error.code === 'string' ? error.code.trim() : '';
  const status = typeof error.status === 'number' ? error.status : undefined;
  const combined = `${rawMessage} ${rawDetails}`.toLowerCase();

  const finish = (
    category: ServiceErrorCategory,
    message: string,
  ): MappedServiceError => {
    logSafeDevDiagnostic(contextName, category, rawCode, status);
    return { category, message };
  };

  const contextName = options.context;

  if (isNetworkFailureText(combined)) {
    return finish(
      'NETWORK_ERROR',
      'Gangguan koneksi ke server. Periksa internet Anda dan coba lagi.',
    );
  }

  if (
    status === 401 ||
    rawCode === 'PGRST301' ||
    combined.includes('authentication required') ||
    combined.includes('not authenticated') ||
    combined.includes('jwt')
  ) {
    return finish(
      'UNAUTHORIZED',
      'Sesi Anda tidak valid atau telah kedaluwarsa. Silakan masuk kembali.',
    );
  }

  if (
    status === 403 ||
    rawCode === '42501' ||
    combined.includes('not a member') ||
    combined.includes('access denied') ||
    combined.includes('permission denied')
  ) {
    return finish(
      'FORBIDDEN',
      'Akses tidak diizinkan untuk melakukan operasi ini.',
    );
  }

  if (
    rawCode === '22003' ||
    combined.includes('exceeds bigint bounds') ||
    combined.includes('bigint out of range') ||
    combined.includes('out of range for type bigint') ||
    combined.includes('numeric value out of range') ||
    combined.includes('safe integer')
  ) {
    return finish(
      'UNSAFE_AMOUNT',
      'Nominal melebihi batas presisi angka yang diizinkan.',
    );
  }

  if (options.domainRules) {
    for (const rule of options.domainRules) {
      if (rule.matches(combined, rawCode)) {
        return finish(rule.category, rule.message);
      }
    }
  }

  if (
    rawCode === '42P01' ||
    rawCode === '42703' ||
    rawCode === '42883' ||
    rawCode === '42601' ||
    rawCode === '42P02' ||
    rawCode === 'PGRST202' ||
    rawCode === 'PGRST204' ||
    combined.includes('relation "') ||
    combined.includes('does not exist')
  ) {
    return finish(
      'DATABASE_ERROR',
      'Terjadi kesalahan layanan database. Silakan coba beberapa saat lagi.',
    );
  }

  if (rawCode === 'PGRST116' || combined.includes('not found')) {
    return finish('NOT_FOUND', 'Data yang diminta tidak ditemukan.');
  }

  if (rawCode === '23505' || combined.includes('already exists')) {
    return finish(
      'CONFLICT',
      'Data sudah ada atau bertabrakan dengan catatan sebelumnya.',
    );
  }

  if (
    rawCode === '22P02' ||
    rawCode === '23502' ||
    rawCode === '23503' ||
    rawCode === '23514' ||
    combined.includes('invalid input syntax')
  ) {
    return finish(
      'VALIDATION_ERROR',
      'Data permintaan tidak valid. Periksa kembali isian Anda.',
    );
  }

  return finish('RPC_ERROR', options.fallbackMessage);
}

export function mapThrownServiceError(
  error: unknown,
  fallbackMessage: string,
): MappedServiceError {
  const rawMessage = error instanceof Error ? error.message : String(error ?? '');
  if (isNetworkFailureText(rawMessage)) {
    return {
      category: 'NETWORK_ERROR',
      message: 'Gangguan koneksi ke server. Periksa internet Anda dan coba lagi.',
    };
  }
  return {
    category: 'RPC_ERROR',
    message: fallbackMessage,
  };
}
