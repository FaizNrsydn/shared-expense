import { supabase } from '@/lib/supabase';
import type { CategoryRow, ExpenseRow, ExpenseShareRow } from '@/types/database';
import type {
  CreateExpenseInput,
  ExpenseWithDetails,
  UpdateExpenseInput,
} from '@/types/domain';

interface RawExpenseJoined extends ExpenseRow {
  category: CategoryRow | CategoryRow[] | null;
  shares: ExpenseShareRow[] | null;
}

function normalizeExpense(row: RawExpenseJoined): ExpenseWithDetails {
  const category = Array.isArray(row.category)
    ? (row.category[0] ?? null)
    : row.category;

  const shares = (row.shares ?? []).map((share) => ({
    ...share,
    share_amount: Number(share.share_amount),
  }));

  return {
    ...row,
    total_amount: Number(row.total_amount),
    category,
    shares,
  };
}

export async function fetchWorkspaceExpenses(
  spaceId: string,
): Promise<ExpenseWithDetails[]> {
  const { data, error } = await supabase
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
    .eq('space_id', spaceId)
    .is('deleted_at', null)
    .order('expense_date', { ascending: false })
    .order('created_at', { ascending: false })
    .returns<RawExpenseJoined[]>();

  if (error) {
    throw new Error(error.message);
  }

  return (data ?? []).map(normalizeExpense);
}

export async function fetchExpenseById(
  expenseId: string,
): Promise<ExpenseWithDetails | null> {
  const { data, error } = await supabase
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
    .eq('id', expenseId)
    .is('deleted_at', null)
    .maybeSingle<RawExpenseJoined>();

  if (error) {
    throw new Error(error.message);
  }

  return data ? normalizeExpense(data) : null;
}

export async function fetchActiveSettlementCount(
  spaceId: string,
): Promise<number> {
  const { count, error } = await supabase
    .from('settlements')
    .select('id', { count: 'exact', head: true })
    .eq('space_id', spaceId)
    .eq('status', 'active');

  if (error) {
    throw new Error(error.message);
  }

  return count ?? 0;
}

export async function createExpense(
  input: CreateExpenseInput,
): Promise<ExpenseRow> {
  const { data, error } = await supabase.rpc('create_expense', {
    p_space_id: input.space_id,
    p_title: input.title,
    p_total_amount: input.total_amount,
    p_expense_date: input.expense_date,
    p_category_id: input.category_id,
    p_paid_by_user_id: input.paid_by_user_id,
    p_split_mode: input.split_mode,
    p_note: input.note?.trim() ? input.note.trim() : null,
    p_shares: input.split_mode === 'custom' ? (input.shares ?? null) : null,
  });

  if (error) {
    throw new Error(error.message);
  }

  return data as ExpenseRow;
}

export async function updateExpense(
  input: UpdateExpenseInput,
): Promise<ExpenseRow> {
  const { data, error } = await supabase.rpc('update_expense', {
    p_expense_id: input.expense_id,
    p_title: input.title,
    p_total_amount: input.total_amount,
    p_expense_date: input.expense_date,
    p_category_id: input.category_id,
    p_paid_by_user_id: input.paid_by_user_id,
    p_split_mode: input.split_mode,
    p_note: input.note?.trim() ? input.note.trim() : null,
    p_shares: input.split_mode === 'custom' ? (input.shares ?? null) : null,
  });

  if (error) {
    throw new Error(error.message);
  }

  return data as ExpenseRow;
}

export async function softDeleteExpense(
  expenseId: string,
): Promise<ExpenseRow> {
  const { data, error } = await supabase.rpc('soft_delete_expense', {
    p_expense_id: expenseId,
  });

  if (error) {
    throw new Error(error.message);
  }

  return data as ExpenseRow;
}
