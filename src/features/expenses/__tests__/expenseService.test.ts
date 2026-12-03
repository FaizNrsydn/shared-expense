import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ExpenseServiceError,
  createExpense,
  fetchExpenseById,
  fetchWorkspaceExpenses,
  softDeleteExpense,
  updateExpense,
} from '../expenseService';
import { validateCustomShares } from '@/utils/split';

const { mockRpc, mockFrom } = vi.hoisted(() => ({
  mockRpc: vi.fn(),
  mockFrom: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
    from: (...args: unknown[]) => mockFrom(...args),
  },
}));

const SPACE_ID = '33333333-3333-4333-8333-333333333333';
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const CAT_ID = '44444444-4444-4444-8444-444444444444';
const EXP_ID = '55555555-5555-4555-8555-555555555555';
const MAX_SAFE = 9_007_199_254_740_991;
const OVER_SAFE = 9_007_199_254_740_992;

function makeQueryChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  const returnSelf = () => chain;
  chain.select = vi.fn(returnSelf);
  chain.eq = vi.fn(returnSelf);
  chain.is = vi.fn(returnSelf);
  chain.order = vi.fn(returnSelf);
  chain.returns = vi.fn().mockResolvedValue(result);
  chain.maybeSingle = vi.fn().mockResolvedValue(result);
  return chain;
}

describe('Phase 6B Tahap 3 — Expense Service Precision Validation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('accepts exact Number.MAX_SAFE_INTEGER (9007199254740991) on reads and writes without precision loss', async () => {
    const rawJoined = {
      id: EXP_ID,
      space_id: SPACE_ID,
      title: 'Batas Aman',
      total_amount: MAX_SAFE,
      expense_date: '2026-12-01',
      category_id: CAT_ID,
      paid_by_user_id: USER_A,
      split_mode: 'custom',
      note: null,
      created_by: USER_A,
      updated_by: USER_A,
      created_at: '2026-12-01T00:00:00Z',
      updated_at: '2026-12-01T00:00:00Z',
      deleted_at: null,
      category: {
        id: CAT_ID,
        space_id: SPACE_ID,
        name: 'Travel',
        icon: 'plane',
        is_active: true,
        created_at: '2026-12-01T00:00:00Z',
      },
      shares: [
        { id: 's1', expense_id: EXP_ID, user_id: USER_A, share_amount: 0 },
        { id: 's2', expense_id: EXP_ID, user_id: USER_B, share_amount: MAX_SAFE },
      ],
    };

    mockFrom.mockReturnValueOnce(makeQueryChain({ data: [rawJoined], error: null }));
    const list = await fetchWorkspaceExpenses(SPACE_ID);
    expect(list[0].total_amount).toBe(MAX_SAFE);
    expect(list[0].shares[1].share_amount).toBe(MAX_SAFE);

    mockFrom.mockReturnValueOnce(makeQueryChain({ data: rawJoined, error: null }));
    const single = await fetchExpenseById(EXP_ID);
    expect(single?.total_amount).toBe(MAX_SAFE);

    mockRpc.mockResolvedValueOnce({ data: rawJoined, error: null });
    const created = await createExpense({
      space_id: SPACE_ID,
      title: 'Batas Aman',
      total_amount: MAX_SAFE,
      expense_date: '2026-12-01',
      category_id: CAT_ID,
      paid_by_user_id: USER_A,
      split_mode: 'custom',
      shares: [
        { user_id: USER_A, share_amount: 0 },
        { user_id: USER_B, share_amount: MAX_SAFE },
      ],
    });
    expect(created.total_amount).toBe(MAX_SAFE);

    expect(validateCustomShares(MAX_SAFE, 0, MAX_SAFE)).toBeNull();
  });

  it('rejects Number.MAX_SAFE_INTEGER + 1 (9007199254740992) on reads and writes with UNSAFE_AMOUNT', async () => {
    // Reject unsafe read in fetchWorkspaceExpenses
    mockFrom.mockReturnValueOnce(
      makeQueryChain({
        data: [
          {
            id: EXP_ID,
            space_id: SPACE_ID,
            title: 'Overflow',
            total_amount: OVER_SAFE,
            expense_date: '2026-12-01',
            category_id: CAT_ID,
            paid_by_user_id: USER_A,
            split_mode: 'equal',
            note: null,
            created_by: USER_A,
            updated_by: USER_A,
            created_at: '2026-12-01T00:00:00Z',
            updated_at: '2026-12-01T00:00:00Z',
            deleted_at: null,
            category: null,
            shares: [],
          },
        ],
        error: null,
      }),
    );

    await expect(fetchWorkspaceExpenses(SPACE_ID)).rejects.toMatchObject({
      code: 'UNSAFE_AMOUNT',
    });

    // Reject unsafe share_amount string from server
    mockFrom.mockReturnValueOnce(
      makeQueryChain({
        data: {
          id: EXP_ID,
          space_id: SPACE_ID,
          title: 'Overflow Share',
          total_amount: 1000,
          expense_date: '2026-12-01',
          category_id: CAT_ID,
          paid_by_user_id: USER_A,
          split_mode: 'custom',
          note: null,
          created_by: USER_A,
          updated_by: USER_A,
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
          deleted_at: null,
          category: null,
          shares: [
            {
              id: 's1',
              expense_id: EXP_ID,
              user_id: USER_A,
              share_amount: '9007199254740992',
            },
          ],
        },
        error: null,
      }),
    );
    await expect(fetchExpenseById(EXP_ID)).rejects.toMatchObject({
      code: 'UNSAFE_AMOUNT',
    });

    // Reject unsafe mutation inputs BEFORE calling RPC
    await expect(
      createExpense({
        space_id: SPACE_ID,
        title: 'Overflow Write',
        total_amount: OVER_SAFE,
        expense_date: '2026-12-01',
        category_id: CAT_ID,
        paid_by_user_id: USER_A,
        split_mode: 'equal',
      }),
    ).rejects.toMatchObject({ code: 'UNSAFE_AMOUNT' });

    await expect(
      updateExpense({
        expense_id: EXP_ID,
        title: 'Overflow Share Write',
        total_amount: 1000,
        expense_date: '2026-12-01',
        category_id: CAT_ID,
        paid_by_user_id: USER_A,
        split_mode: 'custom',
        shares: [
          { user_id: USER_A, share_amount: 0 },
          { user_id: USER_B, share_amount: OVER_SAFE },
        ],
      }),
    ).rejects.toMatchObject({ code: 'UNSAFE_AMOUNT' });

    expect(mockRpc).not.toHaveBeenCalled();

    // Reject unsafe returned row from softDeleteExpense
    mockRpc.mockResolvedValueOnce({
      data: {
        id: EXP_ID,
        space_id: SPACE_ID,
        title: 'Overflow Delete',
        total_amount: '9007199254740992',
      },
      error: null,
    });
    let deleteErr: unknown;
    try {
      await softDeleteExpense(EXP_ID);
    } catch (e) {
      deleteErr = e;
    }
    expect(deleteErr).toBeInstanceOf(ExpenseServiceError);
    expect((deleteErr as ExpenseServiceError).code).toBe('UNSAFE_AMOUNT');
  });

  it('enforces workspace-scoped active expense queries and maps authorization, category, and already-deleted RPC errors safely', async () => {
    const chain = makeQueryChain({ data: [], error: null });
    mockFrom.mockReturnValueOnce(chain);
    await fetchWorkspaceExpenses(SPACE_ID);
    expect(chain.eq).toHaveBeenCalledWith('space_id', SPACE_ID);
    expect(chain.is).toHaveBeenCalledWith('deleted_at', null);

    // Non-member / unauthorized rejection on create, update, softDelete
    for (const action of [
      () =>
        createExpense({
          space_id: SPACE_ID,
          title: 'Intruder',
          total_amount: 50_000,
          expense_date: '2026-12-01',
          category_id: CAT_ID,
          paid_by_user_id: USER_A,
          split_mode: 'equal',
        }),
      () =>
        updateExpense({
          expense_id: EXP_ID,
          title: 'Intruder Edit',
          total_amount: 50_000,
          expense_date: '2026-12-01',
          category_id: CAT_ID,
          paid_by_user_id: USER_A,
          split_mode: 'equal',
        }),
      () => softDeleteExpense(EXP_ID),
    ]) {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: {
          message: 'Access denied: user is not a member of this workspace',
          code: '42501',
        },
      });
      await expect(action()).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    }

    // Foreign or inactive category rejection mapped to VALIDATION_ERROR
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'Category not found or inactive in this workspace' },
    });
    await expect(
      createExpense({
        space_id: SPACE_ID,
        title: 'Foreign Cat',
        total_amount: 25_000,
        expense_date: '2026-12-01',
        category_id: CAT_ID,
        paid_by_user_id: USER_A,
        split_mode: 'equal',
      }),
    ).rejects.toMatchObject({
      code: 'VALIDATION_ERROR',
      message: 'Kategori tidak ditemukan atau sudah tidak aktif di workspace ini.',
    });

    // Double soft-delete mapped to CONFLICT without leaking raw DB message
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'Expense has already been deleted' },
    });
    await expect(softDeleteExpense(EXP_ID)).rejects.toMatchObject({
      code: 'CONFLICT',
      message: 'Pengeluaran sudah dihapus dan tidak dapat diubah.',
    });
  });
});
