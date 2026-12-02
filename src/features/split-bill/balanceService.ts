import { supabase } from '@/lib/supabase';
import type { MemberRole } from '@/types/database';
import type {
  BalanceDirectionStatus,
  WorkspaceMemberBalance,
} from '@/types/domain';
import { parseSafeBigIntAmount, safeAdd } from '@/utils/finance';

export type BalanceServiceErrorCode =
  | 'INVALID_SPACE_ID'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'WORKSPACE_NOT_FOUND'
  | 'EMPTY_RESPONSE'
  | 'INVALID_RESPONSE'
  | 'DUPLICATE_USER'
  | 'INVARIANT_VIOLATION'
  | 'UNSAFE_AMOUNT'
  | 'NETWORK_ERROR'
  | 'RPC_ERROR';

export class BalanceServiceError extends Error {
  readonly code: BalanceServiceErrorCode;

  constructor(message: string, code: BalanceServiceErrorCode) {
    super(message);
    this.name = 'BalanceServiceError';
    this.code = code;
  }
}

interface RpcErrorLike {
  message?: unknown;
  code?: unknown;
  details?: unknown;
  status?: unknown;
}

const VALID_ROLES = new Set<MemberRole>(['owner', 'member']);
const VALID_BALANCE_STATUSES = new Set<BalanceDirectionStatus>([
  'creditor',
  'debtor',
  'settled',
]);

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function getExpectedBalanceStatus(netBalance: number): BalanceDirectionStatus {
  if (netBalance > 0) return 'creditor';
  if (netBalance < 0) return 'debtor';
  return 'settled';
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

function mapRpcError(error: RpcErrorLike): BalanceServiceError {
  const rawMessage = typeof error.message === 'string' ? error.message : '';
  const rawDetails = typeof error.details === 'string' ? error.details : '';
  const rawCode = typeof error.code === 'string' ? error.code : '';
  const status = typeof error.status === 'number' ? error.status : undefined;
  const combined = `${rawMessage} ${rawDetails}`.toLowerCase();

  if (isNetworkFailureText(combined)) {
    return new BalanceServiceError(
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
    return new BalanceServiceError(
      'Sesi Anda telah berakhir. Silakan masuk kembali untuk melihat saldo workspace.',
      'UNAUTHORIZED',
    );
  }

  if (
    combined.includes('workspace id is required') ||
    combined.includes('invalid input syntax for type uuid')
  ) {
    return new BalanceServiceError(
      'ID workspace tidak valid.',
      'INVALID_SPACE_ID',
    );
  }

  if (
    combined.includes('found 0') ||
    combined.includes('workspace not found') ||
    combined.includes('space not found') ||
    combined.includes('workspace tidak ditemukan')
  ) {
    return new BalanceServiceError(
      'Workspace tidak ditemukan.',
      'WORKSPACE_NOT_FOUND',
    );
  }

  if (
    status === 403 ||
    rawCode === '42501' ||
    combined.includes('not a member') ||
    combined.includes('access denied') ||
    combined.includes('permission denied')
  ) {
    return new BalanceServiceError(
      'Anda bukan anggota workspace ini atau tidak memiliki izin akses.',
      'FORBIDDEN',
    );
  }

  if (combined.includes('must have exactly 2 active members')) {
    return new BalanceServiceError(
      'Workspace harus memiliki tepat 2 anggota aktif untuk menghitung saldo.',
      'INVALID_RESPONSE',
    );
  }

  if (
    rawCode === '22003' ||
    combined.includes('exceeds bigint bounds') ||
    combined.includes('bigint out of range') ||
    combined.includes('numeric value out of range')
  ) {
    return new BalanceServiceError(
      'Nominal saldo workspace melampaui batas perhitungan yang aman.',
      'UNSAFE_AMOUNT',
    );
  }

  if (combined.includes('invariant violated')) {
    return new BalanceServiceError(
      'Saldo bersih kedua anggota workspace tidak konsisten.',
      'INVARIANT_VIOLATION',
    );
  }

  return new BalanceServiceError(
    'Gagal memuat saldo workspace. Silakan coba beberapa saat lagi.',
    'RPC_ERROR',
  );
}

function mapThrownError(error: unknown): BalanceServiceError {
  if (error instanceof BalanceServiceError) {
    return error;
  }

  const rawMessage = error instanceof Error ? error.message : String(error ?? '');
  if (isNetworkFailureText(rawMessage)) {
    return new BalanceServiceError(
      'Gagal terhubung ke server. Periksa koneksi internet Anda dan coba lagi.',
      'NETWORK_ERROR',
    );
  }

  return new BalanceServiceError(
    'Gagal memuat saldo workspace. Silakan coba beberapa saat lagi.',
    'RPC_ERROR',
  );
}

function parseMonetaryField(value: unknown, fieldName: string): number {
  try {
    return parseSafeBigIntAmount(value, fieldName);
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
      throw new BalanceServiceError(
        'Nominal saldo melampaui batas presisi angka yang aman.',
        'UNSAFE_AMOUNT',
      );
    }

    throw new BalanceServiceError(
      'Format nominal pada data saldo workspace tidak valid.',
      'INVALID_RESPONSE',
    );
  }
}

function parseBalanceRow(rawRow: unknown): WorkspaceMemberBalance {
  if (!isPlainRecord(rawRow)) {
    throw new BalanceServiceError(
      'Format baris saldo anggota workspace tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  if (typeof rawRow.user_id !== 'string' || rawRow.user_id.trim().length === 0) {
    throw new BalanceServiceError(
      'Identitas pengguna pada data saldo workspace tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  if (
    typeof rawRow.display_name !== 'string' ||
    rawRow.display_name.trim().length === 0
  ) {
    throw new BalanceServiceError(
      'Nama anggota pada data saldo workspace tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  if (
    typeof rawRow.role !== 'string' ||
    !VALID_ROLES.has(rawRow.role as MemberRole)
  ) {
    throw new BalanceServiceError(
      'Peran anggota pada data saldo workspace tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  const totalPaid = parseMonetaryField(rawRow.total_paid, 'total_paid');
  const totalShares = parseMonetaryField(rawRow.total_shares, 'total_shares');
  const settlementsSent = parseMonetaryField(
    rawRow.settlements_sent,
    'settlements_sent',
  );
  const settlementsReceived = parseMonetaryField(
    rawRow.settlements_received,
    'settlements_received',
  );
  const netBalance = parseMonetaryField(rawRow.net_balance, 'net_balance');

  if (
    totalPaid < 0 ||
    totalShares < 0 ||
    settlementsSent < 0 ||
    settlementsReceived < 0
  ) {
    throw new BalanceServiceError(
      'Komponen saldo transaksi tidak boleh bernilai negatif.',
      'INVALID_RESPONSE',
    );
  }

  // Cross-verify the PostgreSQL RPC formula using BigInt before trusting net_balance.
  const expectedNetBalance =
    BigInt(totalPaid) -
    BigInt(totalShares) +
    BigInt(settlementsSent) -
    BigInt(settlementsReceived);

  if (expectedNetBalance !== BigInt(netBalance)) {
    throw new BalanceServiceError(
      'Perhitungan saldo bersih anggota tidak konsisten.',
      'INVALID_RESPONSE',
    );
  }

  if (
    typeof rawRow.balance_status !== 'string' ||
    !VALID_BALANCE_STATUSES.has(rawRow.balance_status as BalanceDirectionStatus)
  ) {
    throw new BalanceServiceError(
      'Status saldo anggota tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  const expectedStatus = getExpectedBalanceStatus(netBalance);
  if (rawRow.balance_status !== expectedStatus) {
    throw new BalanceServiceError(
      'Status saldo anggota tidak konsisten dengan nilai saldo bersih.',
      'INVALID_RESPONSE',
    );
  }

  return {
    user_id: rawRow.user_id.trim(),
    display_name: rawRow.display_name.trim(),
    role: rawRow.role as MemberRole,
    total_paid: totalPaid,
    total_shares: totalShares,
    settlements_sent: settlementsSent,
    settlements_received: settlementsReceived,
    net_balance: netBalance,
    balance_status: rawRow.balance_status as BalanceDirectionStatus,
  };
}

/**
 * Validates and transforms raw RPC output from `public.get_workspace_balance`
 * into deterministically ordered `[ownerBalance, memberBalance]`.
 */
export function validateWorkspaceBalanceResponse(
  data: unknown,
): [WorkspaceMemberBalance, WorkspaceMemberBalance] {
  if (data === null || data === undefined) {
    throw new BalanceServiceError(
      'Data saldo workspace kosong atau belum tersedia.',
      'EMPTY_RESPONSE',
    );
  }

  if (!Array.isArray(data)) {
    throw new BalanceServiceError(
      'Format respons saldo workspace tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  if (data.length === 0) {
    throw new BalanceServiceError(
      'Data saldo workspace kosong atau belum tersedia.',
      'EMPTY_RESPONSE',
    );
  }

  if (data.length !== 2) {
    throw new BalanceServiceError(
      'Workspace harus memiliki tepat 2 anggota untuk menghitung saldo.',
      'INVALID_RESPONSE',
    );
  }

  const first = parseBalanceRow(data[0]);
  const second = parseBalanceRow(data[1]);

  if (first.user_id === second.user_id) {
    throw new BalanceServiceError(
      'Terdeteksi duplikasi identitas anggota pada data saldo workspace.',
      'DUPLICATE_USER',
    );
  }

  const rows = [first, second];
  const ownerRow = rows.find((row) => row.role === 'owner');
  const memberRow = rows.find((row) => row.role === 'member');

  if (!ownerRow || !memberRow || ownerRow.user_id === memberRow.user_id) {
    throw new BalanceServiceError(
      'Data saldo workspace harus memuat tepat satu owner dan satu member.',
      'INVALID_RESPONSE',
    );
  }

  let invariantSum: number;
  try {
    invariantSum = safeAdd(
      ownerRow.net_balance,
      memberRow.net_balance,
      'workspace net balance invariant',
    );
  } catch {
    throw new BalanceServiceError(
      'Nominal saldo melampaui batas presisi angka yang aman.',
      'UNSAFE_AMOUNT',
    );
  }

  if (invariantSum !== 0) {
    throw new BalanceServiceError(
      'Saldo bersih kedua anggota workspace tidak berjumlah nol.',
      'INVARIANT_VIOLATION',
    );
  }

  return [ownerRow, memberRow];
}

/**
 * Fetches and validates the cumulative Net Balance for both active members
 * of a workspace via `public.get_workspace_balance(p_space_id)`.
 */
export async function fetchWorkspaceBalance(
  spaceId: string,
): Promise<[WorkspaceMemberBalance, WorkspaceMemberBalance]> {
  if (typeof spaceId !== 'string' || spaceId.trim().length === 0) {
    throw new BalanceServiceError(
      'ID workspace tidak valid.',
      'INVALID_SPACE_ID',
    );
  }

  const normalizedSpaceId = spaceId.trim();

  let response: { data: unknown; error: RpcErrorLike | null } | undefined;
  try {
    response = (await supabase.rpc('get_workspace_balance', {
      p_space_id: normalizedSpaceId,
    })) as { data: unknown; error: RpcErrorLike | null } | undefined;
  } catch (err) {
    throw mapThrownError(err);
  }

  if (!response || typeof response !== 'object') {
    throw new BalanceServiceError(
      'Format respons saldo workspace tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  if (response.error) {
    throw mapRpcError(response.error);
  }

  return validateWorkspaceBalanceResponse(response.data);
}
