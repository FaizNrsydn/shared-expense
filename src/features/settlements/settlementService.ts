import { supabase } from '@/lib/supabase';
import type { SettlementRow, SettlementStatus } from '@/types/database';
import type {
  CreateSettlementInput,
  ReverseSettlementInput,
  WorkspaceMemberBalance,
} from '@/types/domain';
import { parseSafeBigIntAmount, validateSettlement } from '@/utils/finance';

export type SettlementServiceErrorCode =
  | 'INVALID_INPUT'
  | 'INVALID_SPACE_ID'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'WORKSPACE_NOT_FOUND'
  | 'SETTLEMENT_NOT_FOUND'
  | 'OVERPAYMENT'
  | 'ALREADY_SETTLED'
  | 'INVALID_DIRECTION'
  | 'SELF_SETTLEMENT'
  | 'ALREADY_REVERSED'
  | 'REPLAYED_REVERSED_SETTLEMENT'
  | 'IDEMPOTENCY_CONFLICT'
  | 'UNSAFE_AMOUNT'
  | 'INVALID_RESPONSE'
  | 'NETWORK_ERROR'
  | 'RPC_ERROR';

export class SettlementServiceError extends Error {
  readonly code: SettlementServiceErrorCode;

  constructor(message: string, code: SettlementServiceErrorCode) {
    super(message);
    this.name = 'SettlementServiceError';
    this.code = code;
  }
}

export interface CreateSettlementValidationOptions {
  balances?: readonly WorkspaceMemberBalance[];
  memberIds?: readonly string[];
}

interface RpcErrorLike {
  message?: unknown;
  code?: unknown;
  details?: unknown;
  status?: unknown;
}

const VALID_SETTLEMENT_STATUSES = new Set<SettlementStatus>([
  'active',
  'reversed',
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function isNetworkFailureText(text: string): boolean {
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

function mapSupabaseError(error: RpcErrorLike): SettlementServiceError {
  const rawMessage = typeof error.message === 'string' ? error.message : '';
  const rawDetails = typeof error.details === 'string' ? error.details : '';
  const rawCode = typeof error.code === 'string' ? error.code : '';
  const status = typeof error.status === 'number' ? error.status : undefined;
  const combined = `${rawMessage} ${rawDetails}`.toLowerCase();

  if (isNetworkFailureText(combined)) {
    return new SettlementServiceError(
      'Gagal terhubung ke server. Periksa koneksi internet Anda dan coba lagi.',
      'NETWORK_ERROR',
    );
  }

  if (
    status === 401 ||
    rawCode === 'PGRST301' ||
    combined.includes('authentication required') ||
    combined.includes('not authenticated') ||
    combined.includes('jwt')
  ) {
    return new SettlementServiceError(
      'Sesi Anda telah berakhir. Silakan masuk kembali untuk mengakses settlement.',
      'UNAUTHORIZED',
    );
  }

  if (
    status === 403 ||
    rawCode === '42501' ||
    combined.includes('not a member') ||
    combined.includes('access denied') ||
    combined.includes('permission denied')
  ) {
    return new SettlementServiceError(
      'Anda bukan anggota workspace ini atau tidak memiliki izin akses.',
      'FORBIDDEN',
    );
  }

  if (combined.includes('workspace not found')) {
    return new SettlementServiceError(
      'Workspace tidak ditemukan.',
      'WORKSPACE_NOT_FOUND',
    );
  }

  if (combined.includes('settlement not found')) {
    return new SettlementServiceError(
      'Data settlement tidak ditemukan.',
      'SETTLEMENT_NOT_FOUND',
    );
  }

  if (combined.includes('exceeds current remaining debt')) {
    return new SettlementServiceError(
      'Nominal settlement tidak boleh melebihi sisa utang berjalan.',
      'OVERPAYMENT',
    );
  }

  if (combined.includes('already settled')) {
    return new SettlementServiceError(
      'Saldo workspace sudah impas dan tidak memiliki utang berjalan.',
      'ALREADY_SETTLED',
    );
  }

  if (
    combined.includes('sender must currently owe') ||
    combined.includes('receiver must currently be owed')
  ) {
    return new SettlementServiceError(
      'Arah pembayaran settlement tidak sesuai dengan posisi saldo saat ini.',
      'INVALID_DIRECTION',
    );
  }

  if (combined.includes('must be distinct')) {
    return new SettlementServiceError(
      'Pengirim dan penerima settlement harus anggota yang berbeda.',
      'SELF_SETTLEMENT',
    );
  }

  if (combined.includes('already been reversed')) {
    return new SettlementServiceError(
      'Settlement ini sudah pernah dibatalkan sebelumnya.',
      'ALREADY_REVERSED',
    );
  }

  if (combined.includes('idempotency conflict')) {
    return new SettlementServiceError(
      'Permintaan settlement bertabrakan dengan transaksi sebelumnya.',
      'IDEMPOTENCY_CONFLICT',
    );
  }

  if (
    rawCode === '22003' ||
    combined.includes('exceeds bigint bounds') ||
    combined.includes('bigint out of range') ||
    combined.includes('numeric value out of range')
  ) {
    return new SettlementServiceError(
      'Nominal settlement melampaui batas presisi angka yang aman.',
      'UNSAFE_AMOUNT',
    );
  }

  if (
    combined.includes('reversal reason') ||
    combined.includes('settlement note') ||
    combined.includes('greater than zero') ||
    combined.includes('workspace id is required') ||
    combined.includes('client request id is required') ||
    combined.includes('invalid input syntax for type uuid')
  ) {
    return new SettlementServiceError(
      'Data permintaan settlement tidak valid.',
      'INVALID_INPUT',
    );
  }

  return new SettlementServiceError(
    'Gagal memproses data settlement. Silakan coba beberapa saat lagi.',
    'RPC_ERROR',
  );
}

function mapThrownError(error: unknown): SettlementServiceError {
  if (error instanceof SettlementServiceError) {
    return error;
  }

  const rawMessage = error instanceof Error ? error.message : String(error ?? '');
  if (isNetworkFailureText(rawMessage)) {
    return new SettlementServiceError(
      'Gagal terhubung ke server. Periksa koneksi internet Anda dan coba lagi.',
      'NETWORK_ERROR',
    );
  }

  return new SettlementServiceError(
    'Gagal memproses data settlement. Silakan coba beberapa saat lagi.',
    'RPC_ERROR',
  );
}

function parseSafeSettlementAmount(
  value: unknown,
  mode: 'input' | 'response',
): number {
  try {
    return parseSafeBigIntAmount(value, 'settlement.amount');
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    const isUnsafeIntegerNumber =
      typeof value === 'number' &&
      Number.isInteger(value) &&
      !Number.isSafeInteger(value);

    if (
      isUnsafeIntegerNumber ||
      message.includes('safe integer precision bounds')
    ) {
      throw new SettlementServiceError(
        'Nominal settlement melampaui batas presisi angka yang aman.',
        'UNSAFE_AMOUNT',
      );
    }

    throw new SettlementServiceError(
      mode === 'input'
        ? 'Nominal settlement harus berupa bilangan bulat Rupiah yang aman.'
        : 'Format nominal pada respons settlement tidak valid.',
      mode === 'input' ? 'INVALID_INPUT' : 'INVALID_RESPONSE',
    );
  }
}

function parseSettlementRow(
  rawRow: unknown,
  expectedSpaceId?: string,
): SettlementRow {
  if (!isPlainRecord(rawRow)) {
    throw new SettlementServiceError(
      'Format data settlement tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  if (
    !isNonEmptyString(rawRow.id) ||
    !isNonEmptyString(rawRow.space_id) ||
    !isNonEmptyString(rawRow.from_user_id) ||
    !isNonEmptyString(rawRow.to_user_id) ||
    !isNonEmptyString(rawRow.settled_at) ||
    !isNonEmptyString(rawRow.client_request_id) ||
    !isNonEmptyString(rawRow.created_by) ||
    !isNonEmptyString(rawRow.created_at)
  ) {
    throw new SettlementServiceError(
      'Data wajib pada record settlement tidak lengkap atau tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  const rowSpaceId = rawRow.space_id.trim();
  if (expectedSpaceId && rowSpaceId !== expectedSpaceId) {
    throw new SettlementServiceError(
      'Data settlement tidak sesuai dengan workspace aktif.',
      'INVALID_RESPONSE',
    );
  }

  const fromUserId = rawRow.from_user_id.trim();
  const toUserId = rawRow.to_user_id.trim();
  if (fromUserId === toUserId) {
    throw new SettlementServiceError(
      'Data settlement memiliki pengirim dan penerima yang sama.',
      'INVALID_RESPONSE',
    );
  }

  const amount = parseSafeSettlementAmount(rawRow.amount, 'response');
  if (amount <= 0) {
    throw new SettlementServiceError(
      'Nominal pada record settlement harus lebih besar dari nol.',
      'INVALID_RESPONSE',
    );
  }

  if (
    typeof rawRow.status !== 'string' ||
    !VALID_SETTLEMENT_STATUSES.has(rawRow.status as SettlementStatus)
  ) {
    throw new SettlementServiceError(
      'Status record settlement tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  const status = rawRow.status as SettlementStatus;

  let note: string | null = null;
  if (rawRow.note !== null && rawRow.note !== undefined) {
    if (typeof rawRow.note !== 'string') {
      throw new SettlementServiceError(
        'Format catatan settlement tidak valid.',
        'INVALID_RESPONSE',
      );
    }
    const trimmedNote = rawRow.note.trim();
    note = trimmedNote.length > 0 ? trimmedNote : null;
  }

  let reversedAt: string | null = null;
  let reversedBy: string | null = null;
  let reversalReason: string | null = null;

  if (status === 'active') {
    if (
      rawRow.reversed_at !== null ||
      rawRow.reversed_by !== null ||
      rawRow.reversal_reason !== null
    ) {
      throw new SettlementServiceError(
        'Record settlement aktif tidak boleh memiliki data pembatalan.',
        'INVALID_RESPONSE',
      );
    }
  } else {
    if (
      !isNonEmptyString(rawRow.reversed_at) ||
      !isNonEmptyString(rawRow.reversed_by) ||
      !isNonEmptyString(rawRow.reversal_reason)
    ) {
      throw new SettlementServiceError(
        'Record settlement yang dibatalkan wajib memiliki informasi reversal lengkap.',
        'INVALID_RESPONSE',
      );
    }
    reversedAt = rawRow.reversed_at.trim();
    reversedBy = rawRow.reversed_by.trim();
    reversalReason = rawRow.reversal_reason.trim();
  }

  return {
    id: rawRow.id.trim(),
    space_id: rowSpaceId,
    from_user_id: fromUserId,
    to_user_id: toUserId,
    amount,
    settled_at: rawRow.settled_at.trim(),
    note,
    status,
    client_request_id: rawRow.client_request_id.trim(),
    created_by: rawRow.created_by.trim(),
    created_at: rawRow.created_at.trim(),
    reversed_at: reversedAt,
    reversed_by: reversedBy,
    reversal_reason: reversalReason,
  };
}

/**
 * Fetches full settlement history (`active` and `reversed`) for a workspace,
 * validating BIGINT precision and row integrity on every record.
 */
export async function fetchSettlements(
  spaceId: string,
): Promise<SettlementRow[]> {
  if (!isNonEmptyString(spaceId)) {
    throw new SettlementServiceError(
      'ID workspace tidak valid.',
      'INVALID_SPACE_ID',
    );
  }

  const normalizedSpaceId = spaceId.trim();

  let response: { data: unknown; error: RpcErrorLike | null } | undefined;
  try {
    response = (await supabase
      .from('settlements')
      .select(
        'id, space_id, from_user_id, to_user_id, amount, settled_at, note, status, client_request_id, created_by, created_at, reversed_at, reversed_by, reversal_reason',
      )
      .eq('space_id', normalizedSpaceId)
      .order('settled_at', { ascending: false })
      .order('created_at', { ascending: false })) as unknown as
      | { data: unknown; error: RpcErrorLike | null }
      | undefined;
  } catch (err) {
    throw mapThrownError(err);
  }

  if (!response || typeof response !== 'object') {
    throw new SettlementServiceError(
      'Format respons riwayat settlement tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  if (response.error) {
    throw mapSupabaseError(response.error);
  }

  if (!Array.isArray(response.data)) {
    throw new SettlementServiceError(
      'Format daftar settlement tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  return response.data.map((row) =>
    parseSettlementRow(row, normalizedSpaceId),
  );
}

/**
 * Creates a partial or full settlement atomically via `public.create_settlement`.
 * Rejects reversed idempotency replays (`REPLAYED_REVERSED_SETTLEMENT`) so callers
 * never report an already-reversed settlement as a newly recorded active payment.
 */
export async function createSettlement(
  input: CreateSettlementInput,
  options?: CreateSettlementValidationOptions,
): Promise<SettlementRow> {
  if (!isPlainRecord(input)) {
    throw new SettlementServiceError(
      'Data settlement tidak valid.',
      'INVALID_INPUT',
    );
  }

  if (!isNonEmptyString(input.space_id)) {
    throw new SettlementServiceError(
      'ID workspace tidak valid.',
      'INVALID_SPACE_ID',
    );
  }

  if (!isNonEmptyString(input.from_user_id) || !isNonEmptyString(input.to_user_id)) {
    throw new SettlementServiceError(
      'Identitas pengirim dan penerima settlement wajib diisi.',
      'INVALID_INPUT',
    );
  }

  const spaceId = input.space_id.trim();
  const fromUserId = input.from_user_id.trim();
  const toUserId = input.to_user_id.trim();

  if (fromUserId === toUserId) {
    throw new SettlementServiceError(
      'Pengirim dan penerima settlement harus anggota yang berbeda.',
      'SELF_SETTLEMENT',
    );
  }

  if (options?.memberIds) {
    const memberSet = new Set(options.memberIds.map((id) => id.trim()));
    if (!memberSet.has(fromUserId) || !memberSet.has(toUserId)) {
      throw new SettlementServiceError(
        'Pengirim dan penerima harus merupakan anggota aktif workspace.',
        'FORBIDDEN',
      );
    }
  }

  const parsedAmount = parseSafeSettlementAmount(input.amount, 'input');
  if (parsedAmount <= 0) {
    throw new SettlementServiceError(
      'Nominal settlement harus lebih besar dari Rp0.',
      'INVALID_INPUT',
    );
  }

  if (!isNonEmptyString(input.client_request_id)) {
    throw new SettlementServiceError(
      'Client request ID wajib tersedia untuk keamanan idempotensi.',
      'INVALID_INPUT',
    );
  }

  const clientRequestId = input.client_request_id.trim();

  let settledAt: string | null = null;
  if (input.settled_at !== null && input.settled_at !== undefined) {
    if (
      !isNonEmptyString(input.settled_at) ||
      Number.isNaN(Date.parse(input.settled_at.trim()))
    ) {
      throw new SettlementServiceError(
        'Tanggal waktu settlement tidak valid.',
        'INVALID_INPUT',
      );
    }
    settledAt = input.settled_at.trim();
  }

  let cleanNote: string | null = null;
  if (input.note !== null && input.note !== undefined) {
    if (typeof input.note !== 'string') {
      throw new SettlementServiceError(
        'Format catatan settlement tidak valid.',
        'INVALID_INPUT',
      );
    }
    const trimmed = input.note.trim();
    if (trimmed.length > 500) {
      throw new SettlementServiceError(
        'Catatan settlement maksimal 500 karakter.',
        'INVALID_INPUT',
      );
    }
    cleanNote = trimmed.length > 0 ? trimmed : null;
  }

  if (options?.balances) {
    const validationError = validateSettlement(
      parsedAmount,
      fromUserId,
      toUserId,
      options.balances,
    );
    if (validationError) {
      const code: SettlementServiceErrorCode = validationError.includes(
        'melebihi utang berjalan',
      )
        ? 'OVERPAYMENT'
        : validationError.includes('kewajiban membayar') ||
            validationError.includes('berhak menerima')
          ? 'INVALID_DIRECTION'
          : 'INVALID_INPUT';
      throw new SettlementServiceError(validationError, code);
    }
  }

  let response: { data: unknown; error: RpcErrorLike | null } | undefined;
  try {
    response = (await supabase.rpc('create_settlement', {
      p_space_id: spaceId,
      p_from_user_id: fromUserId,
      p_to_user_id: toUserId,
      p_amount: parsedAmount,
      p_client_request_id: clientRequestId,
      p_settled_at: settledAt,
      p_note: cleanNote,
    })) as { data: unknown; error: RpcErrorLike | null } | undefined;
  } catch (err) {
    throw mapThrownError(err);
  }

  if (!response || typeof response !== 'object') {
    throw new SettlementServiceError(
      'Format respons settlement tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  if (response.error) {
    throw mapSupabaseError(response.error);
  }

  const row = parseSettlementRow(response.data, spaceId);

  if (
    row.from_user_id !== fromUserId ||
    row.to_user_id !== toUserId ||
    row.amount !== parsedAmount ||
    row.client_request_id !== clientRequestId
  ) {
    throw new SettlementServiceError(
      'Respons settlement dari server tidak sesuai dengan permintaan.',
      'INVALID_RESPONSE',
    );
  }

  if (row.status === 'reversed') {
    throw new SettlementServiceError(
      'Transaksi settlement untuk permintaan ini sebelumnya telah dibatalkan (reversed) dan tidak dicatat sebagai pembayaran baru.',
      'REPLAYED_REVERSED_SETTLEMENT',
    );
  }

  return row;
}

/**
 * Reverses an active settlement atomically via `public.reverse_settlement`
 * while preserving the original audit record.
 */
export async function reverseSettlement(
  input: ReverseSettlementInput,
): Promise<SettlementRow> {
  if (!isPlainRecord(input)) {
    throw new SettlementServiceError(
      'Data pembatalan settlement tidak valid.',
      'INVALID_INPUT',
    );
  }

  if (!isNonEmptyString(input.settlement_id)) {
    throw new SettlementServiceError(
      'ID settlement tidak valid.',
      'INVALID_INPUT',
    );
  }

  if (typeof input.reason !== 'string') {
    throw new SettlementServiceError(
      'Alasan pembatalan settlement wajib diisi.',
      'INVALID_INPUT',
    );
  }

  const settlementId = input.settlement_id.trim();
  const cleanReason = input.reason.trim();

  if (cleanReason.length === 0 || cleanReason.length > 500) {
    throw new SettlementServiceError(
      'Alasan pembatalan settlement wajib diisi (1–500 karakter).',
      'INVALID_INPUT',
    );
  }

  let response: { data: unknown; error: RpcErrorLike | null } | undefined;
  try {
    response = (await supabase.rpc('reverse_settlement', {
      p_settlement_id: settlementId,
      p_reason: cleanReason,
    })) as { data: unknown; error: RpcErrorLike | null } | undefined;
  } catch (err) {
    throw mapThrownError(err);
  }

  if (!response || typeof response !== 'object') {
    throw new SettlementServiceError(
      'Format respons pembatalan settlement tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  if (response.error) {
    throw mapSupabaseError(response.error);
  }

  const row = parseSettlementRow(response.data);

  if (row.id !== settlementId || row.status !== 'reversed') {
    throw new SettlementServiceError(
      'Respons pembatalan settlement tidak sesuai kontrak.',
      'INVALID_RESPONSE',
    );
  }

  return row;
}
