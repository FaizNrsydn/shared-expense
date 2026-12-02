import { supabase } from '@/lib/supabase';
import type { MemberRole, SettlementStatus } from '@/types/database';
import type {
  MonthlyCategoryBreakdownItem,
  MonthlyMemberSpendingItem,
  MonthlyReportData,
  MonthlyReportTrendPeriod,
  MonthlySettlementHistoryItem,
  MonthlyTrendItem,
} from '@/types/domain';
import { formatJakartaYearMonth } from '@/utils/date';
import {
  parseSafeBigIntAmount,
  safeAdd,
  safeSubtract,
} from '@/utils/finance';

export type ReportsServiceErrorCode =
  | 'INVALID_SPACE_ID'
  | 'INVALID_PERIOD'
  | 'UNAUTHORIZED'
  | 'FORBIDDEN'
  | 'WORKSPACE_NOT_FOUND'
  | 'UNSAFE_AMOUNT'
  | 'INVALID_RESPONSE'
  | 'NETWORK_ERROR'
  | 'RPC_ERROR';

export class ReportsServiceError extends Error {
  readonly code: ReportsServiceErrorCode;

  constructor(message: string, code: ReportsServiceErrorCode) {
    super(message);
    this.name = 'ReportsServiceError';
    this.code = code;
  }
}

export interface FetchMonthlyReportParams {
  spaceId: string;
  year: number;
  month: number;
  trendMonths?: MonthlyReportTrendPeriod;
}

interface RpcErrorLike {
  message?: unknown;
  code?: unknown;
  details?: unknown;
  status?: unknown;
}

const VALID_ROLES = new Set<MemberRole>(['owner', 'member']);
const VALID_STATUSES = new Set<SettlementStatus>(['active', 'reversed']);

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

function mapRpcError(error: RpcErrorLike): ReportsServiceError {
  const rawMessage = typeof error.message === 'string' ? error.message : '';
  const rawDetails = typeof error.details === 'string' ? error.details : '';
  const rawCode = typeof error.code === 'string' ? error.code : '';
  const status = typeof error.status === 'number' ? error.status : undefined;
  const combined = `${rawMessage} ${rawDetails}`.toLowerCase();

  if (isNetworkFailureText(combined)) {
    return new ReportsServiceError(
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
    return new ReportsServiceError(
      'Sesi Anda telah berakhir. Silakan masuk kembali untuk melihat laporan.',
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
    return new ReportsServiceError(
      'Anda bukan anggota workspace ini atau tidak memiliki izin akses.',
      'FORBIDDEN',
    );
  }

  if (combined.includes('found 0') || combined.includes('workspace not found')) {
    return new ReportsServiceError(
      'Workspace tidak ditemukan.',
      'WORKSPACE_NOT_FOUND',
    );
  }

  if (
    rawCode === '22003' ||
    combined.includes('exceeds bigint bounds') ||
    combined.includes('bigint out of range') ||
    combined.includes('numeric value out of range')
  ) {
    return new ReportsServiceError(
      'Nominal laporan melampaui batas presisi angka yang aman.',
      'UNSAFE_AMOUNT',
    );
  }

  if (
    combined.includes('report year') ||
    combined.includes('report month') ||
    combined.includes('trend period') ||
    combined.includes('workspace id is required')
  ) {
    return new ReportsServiceError(
      'Parameter periode laporan tidak valid.',
      'INVALID_PERIOD',
    );
  }

  return new ReportsServiceError(
    'Gagal memuat laporan bulanan. Silakan coba beberapa saat lagi.',
    'RPC_ERROR',
  );
}

function mapThrownError(error: unknown): ReportsServiceError {
  if (error instanceof ReportsServiceError) {
    return error;
  }
  const rawMessage = error instanceof Error ? error.message : String(error ?? '');
  if (isNetworkFailureText(rawMessage)) {
    return new ReportsServiceError(
      'Gagal terhubung ke server. Periksa koneksi internet Anda dan coba lagi.',
      'NETWORK_ERROR',
    );
  }
  return new ReportsServiceError(
    'Gagal memuat laporan bulanan. Silakan coba beberapa saat lagi.',
    'RPC_ERROR',
  );
}

function parseReportAmount(
  value: unknown,
  fieldName: string,
  options?: { allowNegative?: boolean; requirePositive?: boolean },
): number {
  let parsed: number;
  try {
    parsed = parseSafeBigIntAmount(value, fieldName);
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
      throw new ReportsServiceError(
        'Nominal laporan melampaui batas presisi angka yang aman.',
        'UNSAFE_AMOUNT',
      );
    }

    throw new ReportsServiceError(
      'Format nominal pada data laporan tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  if (!options?.allowNegative && parsed < 0) {
    throw new ReportsServiceError(
      'Komponen laporan bernilai negatif tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  if (options?.requirePositive && parsed <= 0) {
    throw new ReportsServiceError(
      'Nominal settlement pada laporan harus lebih besar dari nol.',
      'INVALID_RESPONSE',
    );
  }

  return parsed;
}

function parseNonNegativeCount(value: unknown): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new ReportsServiceError(
      'Format jumlah transaksi laporan tidak valid.',
      'INVALID_RESPONSE',
    );
  }
  return value;
}

function calculatePercentage(part: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((part / total) * 1000) / 10;
}

function calculatePercentageChange(
  change: number,
  previousTotal: number,
): number | null {
  if (previousTotal <= 0) return null;
  return Math.round((change / previousTotal) * 1000) / 10;
}

/**
 * Validates and transforms raw JSONB output from `public.get_monthly_report`
 * into strongly-typed domain structures with safe integer and invariant checks.
 */
export function validateMonthlyReportResponse(
  rawData: unknown,
  expectedYear: number,
  expectedMonth: number,
  expectedTrendMonths: MonthlyReportTrendPeriod,
): MonthlyReportData {
  if (!isPlainRecord(rawData)) {
    throw new ReportsServiceError(
      'Format respons laporan bulanan tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  if (!isPlainRecord(rawData.overview)) {
    throw new ReportsServiceError(
      'Ringkasan laporan bulanan tidak tersedia.',
      'INVALID_RESPONSE',
    );
  }

  const rawOverview = rawData.overview;
  const year = parseNonNegativeCount(rawOverview.year);
  const month = parseNonNegativeCount(rawOverview.month);
  if (
    year !== expectedYear ||
    month !== expectedMonth ||
    !isNonEmptyString(rawOverview.year_month)
  ) {
    throw new ReportsServiceError(
      'Periode laporan yang diterima tidak sesuai permintaan.',
      'INVALID_RESPONSE',
    );
  }

  const totalExpense = parseReportAmount(
    rawOverview.total_expense,
    'overview.total_expense',
  );
  const transactionCount = parseNonNegativeCount(rawOverview.transaction_count);
  const previousTotalExpense = parseReportAmount(
    rawOverview.previous_total_expense,
    'overview.previous_total_expense',
  );
  const previousTransactionCount = parseNonNegativeCount(
    rawOverview.previous_transaction_count,
  );
  const amountChange = parseReportAmount(
    rawOverview.amount_change,
    'overview.amount_change',
    { allowNegative: true },
  );

  let expectedChange: number;
  try {
    expectedChange = safeSubtract(
      totalExpense,
      previousTotalExpense,
      'monthly overview change',
    );
  } catch {
    throw new ReportsServiceError(
      'Nominal laporan melampaui batas presisi angka yang aman.',
      'UNSAFE_AMOUNT',
    );
  }

  if (expectedChange !== amountChange) {
    throw new ReportsServiceError(
      'Perhitungan selisih pengeluaran bulanan tidak konsisten.',
      'INVALID_RESPONSE',
    );
  }

  // Categories
  if (!Array.isArray(rawData.categories)) {
    throw new ReportsServiceError(
      'Format rincian kategori laporan tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  let categorySum = 0;
  const categories: MonthlyCategoryBreakdownItem[] = rawData.categories.map(
    (rawCat) => {
      if (
        !isPlainRecord(rawCat) ||
        !isNonEmptyString(rawCat.category_id) ||
        !isNonEmptyString(rawCat.category_name) ||
        !isNonEmptyString(rawCat.category_icon)
      ) {
        throw new ReportsServiceError(
          'Format item kategori laporan tidak valid.',
          'INVALID_RESPONSE',
        );
      }

      const catAmount = parseReportAmount(
        rawCat.total_amount,
        'category.total_amount',
      );
      const catCount = parseNonNegativeCount(rawCat.transaction_count);
      try {
        categorySum = safeAdd(categorySum, catAmount, 'category sum');
      } catch {
        throw new ReportsServiceError(
          'Nominal laporan melampaui batas presisi angka yang aman.',
          'UNSAFE_AMOUNT',
        );
      }

      return {
        categoryId: rawCat.category_id.trim(),
        categoryName: rawCat.category_name.trim(),
        categoryIcon: rawCat.category_icon.trim(),
        totalAmount: catAmount,
        transactionCount: catCount,
        percentage: calculatePercentage(catAmount, totalExpense),
      };
    },
  );

  if (categorySum !== totalExpense) {
    throw new ReportsServiceError(
      'Total pengeluaran kategori tidak konsisten dengan total laporan.',
      'INVALID_RESPONSE',
    );
  }

  // Members (exact 2 members, owner + member, sum(totalPaid) === totalExpense)
  if (!Array.isArray(rawData.members) || rawData.members.length !== 2) {
    throw new ReportsServiceError(
      'Laporan pengeluaran anggota harus memuat tepat 2 anggota.',
      'INVALID_RESPONSE',
    );
  }

  const parsedMembers: MonthlyMemberSpendingItem[] = rawData.members.map(
    (rawMember) => {
      if (
        !isPlainRecord(rawMember) ||
        !isNonEmptyString(rawMember.user_id) ||
        !isNonEmptyString(rawMember.display_name) ||
        typeof rawMember.role !== 'string' ||
        !VALID_ROLES.has(rawMember.role as MemberRole)
      ) {
        throw new ReportsServiceError(
          'Format data pengeluaran anggota tidak valid.',
          'INVALID_RESPONSE',
        );
      }

      const totalPaid = parseReportAmount(
        rawMember.total_paid,
        'member.total_paid',
      );
      const paidCount = parseNonNegativeCount(rawMember.paid_count);
      const totalShare = parseReportAmount(
        rawMember.total_share,
        'member.total_share',
      );

      return {
        userId: rawMember.user_id.trim(),
        displayName: rawMember.display_name.trim(),
        role: rawMember.role as MemberRole,
        totalPaid,
        paidCount,
        totalShare,
        contributionPercentage: calculatePercentage(totalPaid, totalExpense),
      };
    },
  );

  if (parsedMembers[0].userId === parsedMembers[1].userId) {
    throw new ReportsServiceError(
      'Terdeteksi duplikasi anggota pada data laporan.',
      'INVALID_RESPONSE',
    );
  }

  const ownerMember = parsedMembers.find((m) => m.role === 'owner');
  const partnerMember = parsedMembers.find((m) => m.role === 'member');
  if (!ownerMember || !partnerMember) {
    throw new ReportsServiceError(
      'Data anggota laporan harus memuat satu owner dan satu member.',
      'INVALID_RESPONSE',
    );
  }

  let memberPaidSum: number;
  try {
    memberPaidSum = safeAdd(
      ownerMember.totalPaid,
      partnerMember.totalPaid,
      'member paid sum',
    );
  } catch {
    throw new ReportsServiceError(
      'Nominal laporan melampaui batas presisi angka yang aman.',
      'UNSAFE_AMOUNT',
    );
  }

  if (memberPaidSum !== totalExpense) {
    throw new ReportsServiceError(
      'Total kontribusi anggota tidak sama dengan total pengeluaran aktif.',
      'INVALID_RESPONSE',
    );
  }

  const members: MonthlyMemberSpendingItem[] = [ownerMember, partnerMember];

  // Trend
  if (
    !Array.isArray(rawData.trend) ||
    rawData.trend.length !== expectedTrendMonths
  ) {
    throw new ReportsServiceError(
      'Format data tren bulanan laporan tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  const rawTrend: unknown[] = rawData.trend;
  const trend: MonthlyTrendItem[] = rawTrend.map((rawPoint, index) => {
    if (!isPlainRecord(rawPoint) || !isNonEmptyString(rawPoint.year_month)) {
      throw new ReportsServiceError(
        'Format titik tren bulanan tidak valid.',
        'INVALID_RESPONSE',
      );
    }

    const ym = rawPoint.year_month.trim();
    const pointTotal = parseReportAmount(
      rawPoint.total_expense,
      'trend.total_expense',
    );
    const pointCount = parseNonNegativeCount(rawPoint.transaction_count);

    let amountChangeFromPrev: number | null = null;
    let percentageChangeFromPrev: number | null = null;

    if (index > 0) {
      const prevRaw = rawTrend[index - 1] as Record<string, unknown>;
      const prevPointTotal = parseReportAmount(
        prevRaw.total_expense,
        'trend.prev_total_expense',
      );
      amountChangeFromPrev = safeSubtract(
        pointTotal,
        prevPointTotal,
        'trend change',
      );
      percentageChangeFromPrev = calculatePercentageChange(
        amountChangeFromPrev,
        prevPointTotal,
      );
    }

    return {
      yearMonth: ym,
      label: formatJakartaYearMonth(ym),
      totalExpense: pointTotal,
      transactionCount: pointCount,
      amountChangeFromPrev,
      percentageChangeFromPrev,
    };
  });

  // Settlement summary & history
  if (
    !isPlainRecord(rawData.settlement_summary) ||
    !Array.isArray(rawData.settlements)
  ) {
    throw new ReportsServiceError(
      'Format data settlement laporan tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  const activeTotal = parseReportAmount(
    rawData.settlement_summary.active_total,
    'settlement_summary.active_total',
  );
  const activeCount = parseNonNegativeCount(
    rawData.settlement_summary.active_count,
  );
  const reversedTotal = parseReportAmount(
    rawData.settlement_summary.reversed_total,
    'settlement_summary.reversed_total',
  );
  const reversedCount = parseNonNegativeCount(
    rawData.settlement_summary.reversed_count,
  );
  const periodEndActiveTotal = parseReportAmount(
    rawData.settlement_summary.period_end_active_total,
    'settlement_summary.period_end_active_total',
  );
  const periodEndActiveCount = parseNonNegativeCount(
    rawData.settlement_summary.period_end_active_count,
  );

  if (
    (periodEndActiveCount === 0 && periodEndActiveTotal !== 0) ||
    (periodEndActiveCount > 0 && periodEndActiveTotal <= 0) ||
    periodEndActiveCount < activeCount ||
    periodEndActiveTotal < activeTotal
  ) {
    throw new ReportsServiceError(
      'Ringkasan settlement aktif akhir periode pada laporan tidak konsisten.',
      'INVALID_RESPONSE',
    );
  }

  let computedActiveTotal = 0;
  let computedActiveCount = 0;
  let computedReversedTotal = 0;
  let computedReversedCount = 0;

  const settlements: MonthlySettlementHistoryItem[] = rawData.settlements.map(
    (rawSettlement) => {
      if (
        !isPlainRecord(rawSettlement) ||
        !isNonEmptyString(rawSettlement.id) ||
        !isNonEmptyString(rawSettlement.from_user_id) ||
        !isNonEmptyString(rawSettlement.from_display_name) ||
        !isNonEmptyString(rawSettlement.to_user_id) ||
        !isNonEmptyString(rawSettlement.to_display_name) ||
        !isNonEmptyString(rawSettlement.settled_at) ||
        typeof rawSettlement.status !== 'string' ||
        !VALID_STATUSES.has(rawSettlement.status as SettlementStatus)
      ) {
        throw new ReportsServiceError(
          'Format item settlement laporan tidak valid.',
          'INVALID_RESPONSE',
        );
      }

      const fromUserId = rawSettlement.from_user_id.trim();
      const toUserId = rawSettlement.to_user_id.trim();
      if (fromUserId === toUserId) {
        throw new ReportsServiceError(
          'Data settlement laporan memiliki pengirim dan penerima sama.',
          'INVALID_RESPONSE',
        );
      }

      const amount = parseReportAmount(
        rawSettlement.amount,
        'settlement.amount',
        { requirePositive: true },
      );
      const status = rawSettlement.status as SettlementStatus;

      if (status === 'active') {
        try {
          computedActiveTotal = safeAdd(
            computedActiveTotal,
            amount,
            'monthly active settlement total',
          );
        } catch {
          throw new ReportsServiceError(
            'Nominal laporan melampaui batas presisi angka yang aman.',
            'UNSAFE_AMOUNT',
          );
        }
        computedActiveCount += 1;
      } else {
        if (
          !isNonEmptyString(rawSettlement.reversed_at) ||
          !isNonEmptyString(rawSettlement.reversed_by) ||
          !isNonEmptyString(rawSettlement.reversal_reason)
        ) {
          throw new ReportsServiceError(
            'Item settlement reversed pada laporan wajib memiliki alasan pembatalan.',
            'INVALID_RESPONSE',
          );
        }
        try {
          computedReversedTotal = safeAdd(
            computedReversedTotal,
            amount,
            'monthly reversed settlement total',
          );
        } catch {
          throw new ReportsServiceError(
            'Nominal laporan melampaui batas presisi angka yang aman.',
            'UNSAFE_AMOUNT',
          );
        }
        computedReversedCount += 1;
      }

      const note =
        typeof rawSettlement.note === 'string' &&
        rawSettlement.note.trim().length > 0
          ? rawSettlement.note.trim()
          : null;

      return {
        id: rawSettlement.id.trim(),
        fromUserId,
        fromDisplayName: rawSettlement.from_display_name.trim(),
        toUserId,
        toDisplayName: rawSettlement.to_display_name.trim(),
        amount,
        settledAt: rawSettlement.settled_at.trim(),
        note,
        status,
        reversedAt: isNonEmptyString(rawSettlement.reversed_at)
          ? rawSettlement.reversed_at.trim()
          : null,
        reversedBy: isNonEmptyString(rawSettlement.reversed_by)
          ? rawSettlement.reversed_by.trim()
          : null,
        reversalReason: isNonEmptyString(rawSettlement.reversal_reason)
          ? rawSettlement.reversal_reason.trim()
          : null,
      };
    },
  );

  if (
    computedActiveTotal !== activeTotal ||
    computedActiveCount !== activeCount ||
    computedReversedTotal !== reversedTotal ||
    computedReversedCount !== reversedCount
  ) {
    throw new ReportsServiceError(
      'Ringkasan settlement laporan tidak konsisten dengan daftar riwayat.',
      'INVALID_RESPONSE',
    );
  }

  return {
    overview: {
      year,
      month,
      yearMonth: rawOverview.year_month.trim(),
      totalExpense,
      transactionCount,
      previousTotalExpense,
      previousTransactionCount,
      amountChange,
      percentageChange: calculatePercentageChange(
        amountChange,
        previousTotalExpense,
      ),
    },
    categories,
    members,
    trend,
    settlementSummary: {
      activeTotal,
      activeCount,
      reversedTotal,
      reversedCount,
      periodEndActiveTotal,
      periodEndActiveCount,
    },
    settlements,
  };
}

/**
 * Fetches and validates the monthly financial report for a workspace and period
 * via read-only RPC `public.get_monthly_report`.
 */
export async function fetchMonthlyReport({
  spaceId,
  year,
  month,
  trendMonths = 6,
}: FetchMonthlyReportParams): Promise<MonthlyReportData> {
  if (!isNonEmptyString(spaceId)) {
    throw new ReportsServiceError(
      'ID workspace tidak valid.',
      'INVALID_SPACE_ID',
    );
  }

  if (
    !Number.isSafeInteger(year) ||
    year < 2000 ||
    year > 2100 ||
    !Number.isSafeInteger(month) ||
    month < 1 ||
    month > 12 ||
    (trendMonths !== 6 && trendMonths !== 12)
  ) {
    throw new ReportsServiceError(
      'Parameter periode laporan tidak valid.',
      'INVALID_PERIOD',
    );
  }

  const normalizedSpaceId = spaceId.trim();

  let response: { data: unknown; error: RpcErrorLike | null } | undefined;
  try {
    response = (await supabase.rpc('get_monthly_report', {
      p_space_id: normalizedSpaceId,
      p_year: year,
      p_month: month,
      p_trend_months: trendMonths,
    })) as { data: unknown; error: RpcErrorLike | null } | undefined;
  } catch (err) {
    throw mapThrownError(err);
  }

  if (!response || typeof response !== 'object') {
    throw new ReportsServiceError(
      'Format respons laporan bulanan tidak valid.',
      'INVALID_RESPONSE',
    );
  }

  if (response.error) {
    throw mapRpcError(response.error);
  }

  return validateMonthlyReportResponse(
    response.data,
    year,
    month,
    trendMonths,
  );
}
