import {
  isNonEmptyString,
  isPlainRecord,
  mapSupabaseServiceError,
  mapThrownServiceError,
  type RpcErrorLike,
  type ServiceDomainErrorRule,
  type ServiceErrorCategory,
} from '@/lib/serviceErrors';
import { supabase } from '@/lib/supabase';
import type { CategoryRow, ExpenseRow, ExpenseShareRow } from '@/types/database';
import type {
  CreateExpenseInput,
  ExpenseWithDetails,
  UpdateExpenseInput,
} from '@/types/domain';
import { parseSafeBigIntAmount } from '@/utils/finance';

export class ExpenseServiceError extends Error {
  readonly code: ServiceErrorCategory;

  constructor(message: string, code: ServiceErrorCategory) {
    super(message);
    this.name = 'ExpenseServiceError';
    this.code = code;
  }
}

const EXPENSE_ERROR_RULES: readonly ServiceDomainErrorRule[] = [
  {
    matches: (text) => text.includes('workspace not found'),
    category: 'NOT_FOUND',
    message: 'Workspace tidak ditemukan.',
  },
  {
    matches: (text) => text.includes('expense not found'),
    category: 'NOT_FOUND',
    message: 'Pengeluaran tidak ditemukan.',
  },
  {
    matches: (text) =>
      text.includes('cannot edit a deleted expense') ||
      text.includes('has already been deleted'),
    category: 'CONFLICT',
    message: 'Pengeluaran sudah dihapus dan tidak dapat diubah.',
  },
  {
    matches: (text) => text.includes('category not found or inactive'),
    category: 'VALIDATION_ERROR',
    message: 'Kategori tidak ditemukan atau sudah tidak aktif di workspace ini.',
  },
  {
    matches: (text) => text.includes('must have exactly 2 active members'),
    category: 'CONFLICT',
    message: 'Workspace harus memiliki tepat 2 anggota aktif.',
  },
  {
    matches: (text) =>
      text.includes('expense description') ||
      text.includes('total amount') ||
      text.includes('expense date') ||
      text.includes('category id') ||
      text.includes('paid by user') ||
      text.includes('payer must be an active member') ||
      text.includes('split mode') ||
      text.includes('custom split') ||
      text.includes('custom share') ||
      text.includes('total shares') ||
      text.includes('workspace id is required') ||
      text.includes('expense id is required'),
    category: 'VALIDATION_ERROR',
    message: 'Data pengeluaran tidak valid. Periksa kembali nominal dan pembagiannya.',
  },
];

function throwMappedExpenseError(error: RpcErrorLike, fallbackMessage: string): never {
  const mapped = mapSupabaseServiceError(error, {
    context: 'expenseService',
    fallbackMessage,
    domainRules: EXPENSE_ERROR_RULES,
  });
  throw new ExpenseServiceError(mapped.message, mapped.category);
}

function throwThrownExpenseError(error: unknown, fallbackMessage: string): never {
  if (error instanceof ExpenseServiceError) {
    throw error;
  }
  const mapped = mapThrownServiceError(error, fallbackMessage);
  throw new ExpenseServiceError(mapped.message, mapped.category);
}

interface RawExpenseJoined extends ExpenseRow {
  category: CategoryRow | CategoryRow[] | null;
  shares: ExpenseShareRow[] | null;
}

function parseSafeExpenseAmount(
  value: unknown,
  fieldName: string,
  mode: 'input' | 'response',
  options?: { requirePositive?: boolean },
): number {
  let parsed: number;
  try {
    parsed = parseSafeBigIntAmount(value, fieldName);
  } catch (err) {
    const message = err instanceof Error ? err.message : '';
    const isUnsafeNumber =
      typeof value === 'number' &&
      Number.isInteger(value) &&
      !Number.isSafeInteger(value);

    if (
      isUnsafeNumber ||
      message.includes('safe integer precision bounds')
    ) {
      throw new ExpenseServiceError(
        'Nominal pengeluaran melampaui batas presisi angka yang aman.',
        'UNSAFE_AMOUNT',
      );
    }

    throw new ExpenseServiceError(
      mode === 'input'
        ? 'Nominal pengeluaran harus berupa bilangan bulat Rupiah yang aman.'
        : 'Format nominal pengeluaran dari server tidak valid.',
      mode === 'input' ? 'VALIDATION_ERROR' : 'INVALID_RESPONSE',
    );
  }

  if (parsed < 0 || (options?.requirePositive && parsed <= 0)) {
    throw new ExpenseServiceError(
      options?.requirePositive
        ? 'Nominal pengeluaran harus lebih besar dari Rp0.'
        : 'Nominal bagian pengeluaran tidak boleh negatif.',
      mode === 'input' ? 'VALIDATION_ERROR' : 'INVALID_RESPONSE',
    );
  }

  return parsed;
}

function normalizeExpenseRow(rawRow: unknown): ExpenseRow {
  if (!isPlainRecord(rawRow)) {
    throw new ExpenseServiceError(
      'Format respons pengeluaran dari server tidak valid.',
      'INVALID_RESPONSE',
    );
  }
  const typedRow = rawRow as unknown as ExpenseRow;
  return {
    ...typedRow,
    total_amount: parseSafeExpenseAmount(
      typedRow.total_amount,
      'expense.total_amount',
      'response',
      { requirePositive: true },
    ),
  };
}

function validateExpenseMutationAmounts(
  totalAmount: unknown,
  splitMode: 'equal' | 'custom',
  shares: readonly { user_id: string; share_amount: number }[] | null | undefined,
): {
  safeTotal: number;
  safeShares: { user_id: string; share_amount: number }[] | null;
} {
  const safeTotal = parseSafeExpenseAmount(
    totalAmount,
    'expense.total_amount',
    'input',
    { requirePositive: true },
  );

  if (splitMode !== 'custom' || !shares) {
    return { safeTotal, safeShares: null };
  }

  const safeShares = shares.map((share, idx) => ({
    user_id: share.user_id,
    share_amount: parseSafeExpenseAmount(
      share.share_amount,
      `expense.shares[${idx}].share_amount`,
      'input',
    ),
  }));

  return { safeTotal, safeShares };
}

function normalizeExpense(row: RawExpenseJoined): ExpenseWithDetails {
  const category = Array.isArray(row.category)
    ? (row.category[0] ?? null)
    : row.category;

  const shares = (row.shares ?? []).map((share, index) => ({
    ...share,
    share_amount: parseSafeExpenseAmount(
      share.share_amount,
      `expense_shares[${index}].share_amount`,
      'response',
    ),
  }));

  return {
    ...row,
    total_amount: parseSafeExpenseAmount(
      row.total_amount,
      'expense.total_amount',
      'response',
      { requirePositive: true },
    ),
    category,
    shares,
  };
}

export async function fetchWorkspaceExpenses(
  spaceId: string,
): Promise<ExpenseWithDetails[]> {
  if (!isNonEmptyString(spaceId)) {
    throw new ExpenseServiceError('ID workspace tidak valid.', 'VALIDATION_ERROR');
  }

  let data: RawExpenseJoined[] | null;
  let error: RpcErrorLike | null;
  try {
    const res = await supabase
      .from('expenses')
      .select(
        `
          id,
          space_id,
          title,
          total_amount,
          expense_date,
          category_id,
          paid_by_user_id,
          split_mode,
          note,
          created_by,
          updated_by,
          created_at,
          updated_at,
          deleted_at,
          category:categories (
            id,
            space_id,
            name,
            icon,
            is_active,
            created_at
          ),
          shares:expense_shares (
            id,
            expense_id,
            user_id,
            share_amount
          )
        `,
      )
      .eq('space_id', spaceId.trim())
      .is('deleted_at', null)
      .order('expense_date', { ascending: false })
      .order('created_at', { ascending: false })
      .returns<RawExpenseJoined[]>();
    data = res.data;
    error = res.error;
  } catch (err) {
    throwThrownExpenseError(err, 'Gagal memuat daftar pengeluaran.');
  }

  if (error) {
    throwMappedExpenseError(error, 'Gagal memuat daftar pengeluaran.');
  }

  return (data ?? []).map(normalizeExpense);
}

export async function fetchExpenseById(
  expenseId: string,
): Promise<ExpenseWithDetails | null> {
  if (!isNonEmptyString(expenseId)) {
    throw new ExpenseServiceError('ID pengeluaran tidak valid.', 'VALIDATION_ERROR');
  }

  let data: RawExpenseJoined | null;
  let error: RpcErrorLike | null;
  try {
    const res = await supabase
      .from('expenses')
      .select(
        `
          id,
          space_id,
          title,
          total_amount,
          expense_date,
          category_id,
          paid_by_user_id,
          split_mode,
          note,
          created_by,
          updated_by,
          created_at,
          updated_at,
          deleted_at,
          category:categories (
            id,
            space_id,
            name,
            icon,
            is_active,
            created_at
          ),
          shares:expense_shares (
            id,
            expense_id,
            user_id,
            share_amount
          )
        `,
      )
      .eq('id', expenseId.trim())
      .is('deleted_at', null)
      .maybeSingle<RawExpenseJoined>();
    data = res.data;
    error = res.error;
  } catch (err) {
    throwThrownExpenseError(err, 'Gagal memuat detail pengeluaran.');
  }

  if (error) {
    throwMappedExpenseError(error, 'Gagal memuat detail pengeluaran.');
  }

  return data ? normalizeExpense(data) : null;
}

export async function fetchActiveSettlementCount(
  spaceId: string,
): Promise<number> {
  if (!isNonEmptyString(spaceId)) {
    throw new ExpenseServiceError('ID workspace tidak valid.', 'VALIDATION_ERROR');
  }

  let count: number | null;
  let error: RpcErrorLike | null;
  try {
    const res = await supabase
      .from('settlements')
      .select('id', { count: 'exact', head: true })
      .eq('space_id', spaceId.trim())
      .eq('status', 'active');
    count = res.count;
    error = res.error;
  } catch (err) {
    throwThrownExpenseError(err, 'Gagal memeriksa status settlement aktif.');
  }

  if (error) {
    throwMappedExpenseError(error, 'Gagal memeriksa status settlement aktif.');
  }

  return count ?? 0;
}

export async function createExpense(
  input: CreateExpenseInput,
): Promise<ExpenseRow> {
  const { safeTotal, safeShares } = validateExpenseMutationAmounts(
    input.total_amount,
    input.split_mode,
    input.shares,
  );

  let data: unknown;
  let error: RpcErrorLike | null;
  try {
    const res = await supabase.rpc('create_expense', {
      p_space_id: input.space_id,
      p_title: input.title,
      p_total_amount: safeTotal,
      p_expense_date: input.expense_date,
      p_category_id: input.category_id,
      p_paid_by_user_id: input.paid_by_user_id,
      p_split_mode: input.split_mode,
      p_note: input.note?.trim() ? input.note.trim() : null,
      p_shares: input.split_mode === 'custom' ? safeShares : null,
    });
    data = res.data;
    error = res.error;
  } catch (err) {
    throwThrownExpenseError(err, 'Gagal menyimpan pengeluaran.');
  }

  if (error) {
    throwMappedExpenseError(error, 'Gagal menyimpan pengeluaran.');
  }

  return normalizeExpenseRow(data as ExpenseRow);
}

export async function updateExpense(
  input: UpdateExpenseInput,
): Promise<ExpenseRow> {
  const { safeTotal, safeShares } = validateExpenseMutationAmounts(
    input.total_amount,
    input.split_mode,
    input.shares,
  );

  let data: unknown;
  let error: RpcErrorLike | null;
  try {
    const res = await supabase.rpc('update_expense', {
      p_expense_id: input.expense_id,
      p_title: input.title,
      p_total_amount: safeTotal,
      p_expense_date: input.expense_date,
      p_category_id: input.category_id,
      p_paid_by_user_id: input.paid_by_user_id,
      p_split_mode: input.split_mode,
      p_note: input.note?.trim() ? input.note.trim() : null,
      p_shares: input.split_mode === 'custom' ? safeShares : null,
    });
    data = res.data;
    error = res.error;
  } catch (err) {
    throwThrownExpenseError(err, 'Gagal memperbarui pengeluaran.');
  }

  if (error) {
    throwMappedExpenseError(error, 'Gagal memperbarui pengeluaran.');
  }

  return normalizeExpenseRow(data as ExpenseRow);
}

export async function softDeleteExpense(
  expenseId: string,
): Promise<ExpenseRow> {
  if (!isNonEmptyString(expenseId)) {
    throw new ExpenseServiceError('ID pengeluaran tidak valid.', 'VALIDATION_ERROR');
  }

  let data: unknown;
  let error: RpcErrorLike | null;
  try {
    const res = await supabase.rpc('soft_delete_expense', {
      p_expense_id: expenseId.trim(),
    });
    data = res.data;
    error = res.error;
  } catch (err) {
    throwThrownExpenseError(err, 'Gagal menghapus pengeluaran.');
  }

  if (error) {
    throwMappedExpenseError(error, 'Gagal menghapus pengeluaran.');
  }

  return normalizeExpenseRow(data as ExpenseRow);
}
