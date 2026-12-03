import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  ExpenseServiceError,
  createExpense,
  fetchWorkspaceExpenses,
  softDeleteExpense,
  updateExpense,
} from '@/features/expenses/expenseService';
import {
  CategoryServiceError,
  manageCategory,
  updateProfileDisplayName,
} from '@/features/settings/categoryService';
import {
  WorkspaceServiceError,
  acceptSpaceInvitation,
  createSharedSpace,
  fetchCurrentWorkspace,
} from '@/features/workspace/workspaceService';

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
const USER_ID = '11111111-1111-4111-8111-111111111111';
const CAT_ID = '44444444-4444-4444-8444-444444444444';
const EXP_ID = '55555555-5555-4555-8555-555555555555';

function makeQueryChain(result: unknown) {
  const chain: Record<string, unknown> = {};
  const returnSelf = () => chain;
  chain.select = vi.fn(returnSelf);
  chain.update = vi.fn(returnSelf);
  chain.eq = vi.fn(returnSelf);
  chain.in = vi.fn(returnSelf);
  chain.is = vi.fn(returnSelf);
  chain.gt = vi.fn(returnSelf);
  chain.order = vi.fn(returnSelf);
  chain.limit = vi.fn(returnSelf);
  chain.returns = vi.fn().mockResolvedValue(result);
  chain.maybeSingle = vi.fn().mockResolvedValue(result);
  chain.single = vi.fn().mockResolvedValue(result);
  return chain;
}

function expectNoRawDbLeak(message: string) {
  expect(message).not.toMatch(/42P01|42501|22003|PGRST301|23505|23514/i);
  expect(message).not.toMatch(
    /public\.|expenses|expense_shares|space_members|space_invitations|categories|profiles|create_expense|manage_category|accept_space_invitation/i,
  );
  expect(message).not.toMatch(
    /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i,
  );
}

describe('Phase 6B Tahap 2 — Shared Database Error Sanitization', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('sanitizes 42P01, 42501, 22003, PGRST301, and Failed to fetch in expenseService', async () => {
    const chain42P01 = makeQueryChain({
      data: null,
      error: {
        code: '42P01',
        message: `relation "public.expenses" does not exist for ${SPACE_ID}`,
        details: 'SQL state 42P01',
      },
    });
    mockFrom.mockReturnValueOnce(chain42P01);

    let err1: unknown;
    try {
      await fetchWorkspaceExpenses(SPACE_ID);
    } catch (e) {
      err1 = e;
    }
    expect(err1).toBeInstanceOf(Error);
    expect(err1).toBeInstanceOf(ExpenseServiceError);
    expect((err1 as ExpenseServiceError).code).toBe('DATABASE_ERROR');
    expectNoRawDbLeak((err1 as ExpenseServiceError).message);

    // 42501 Forbidden
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: '42501',
        message: `permission denied for table public.expenses in create_expense`,
      },
    });
    await expect(
      createExpense({
        space_id: SPACE_ID,
        title: 'Test',
        total_amount: 10000,
        expense_date: '2026-12-01',
        category_id: CAT_ID,
        paid_by_user_id: USER_ID,
        split_mode: 'equal',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // 22003 Overflow
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: '22003',
        message: 'value "99999999999999999999" is out of range for type bigint',
      },
    });
    await expect(
      updateExpense({
        expense_id: EXP_ID,
        title: 'Test',
        total_amount: 10000,
        expense_date: '2026-12-01',
        category_id: CAT_ID,
        paid_by_user_id: USER_ID,
        split_mode: 'equal',
      }),
    ).rejects.toMatchObject({ code: 'UNSAFE_AMOUNT' });

    // PGRST301 Unauthorized
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: 'PGRST301',
        status: 401,
        message: 'JWT expired',
      },
    });
    await expect(softDeleteExpense(EXP_ID)).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });

    // Network failure
    mockRpc.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(softDeleteExpense(EXP_ID)).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
    });
  });

  it('sanitizes PostgreSQL, domain, and network errors in workspaceService', async () => {
    const chain42P01 = makeQueryChain({
      data: null,
      error: {
        code: '42P01',
        message: `relation "public.space_members" does not exist (${USER_ID})`,
      },
    });
    mockFrom.mockReturnValueOnce(chain42P01);

    let caught: unknown;
    try {
      await fetchCurrentWorkspace(USER_ID);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(WorkspaceServiceError);
    expect((caught as WorkspaceServiceError).code).toBe('DATABASE_ERROR');
    expectNoRawDbLeak((caught as WorkspaceServiceError).message);

    // PGRST301 JWT error
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'PGRST301', message: 'JWT signature invalid' },
    });
    await expect(createSharedSpace('Rumah')).rejects.toMatchObject({
      code: 'UNAUTHORIZED',
    });

    // Conflict domain message
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { code: 'P0001', message: 'This invitation link has expired' },
    });
    await expect(acceptSpaceInvitation('tok-1234567890123456')).rejects.toMatchObject({
      code: 'CONFLICT',
    });

    // Forbidden email mismatch
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: 'P0001',
        message: 'This invitation was issued for a different email address',
      },
    });
    await expect(acceptSpaceInvitation('tok-1234567890123456')).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    // Network failure
    mockRpc.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(createSharedSpace('Rumah')).rejects.toMatchObject({
      code: 'NETWORK_ERROR',
    });
  });

  it('sanitizes PostgreSQL, duplicate, and network errors in categoryService', async () => {
    // 23505 conflict / domain duplicate category
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: '23505',
        message:
          'duplicate key value violates unique constraint "idx_categories_space_lower_name"',
      },
    });
    let errConflict: unknown;
    try {
      await manageCategory({ spaceId: SPACE_ID, action: 'create', name: 'Food' });
    } catch (e) {
      errConflict = e;
    }
    expect(errConflict).toBeInstanceOf(CategoryServiceError);
    expect((errConflict as CategoryServiceError).code).toBe('CONFLICT');
    expectNoRawDbLeak((errConflict as CategoryServiceError).message);

    // 42501 RLS/permission denied
    const chain42501 = makeQueryChain({
      data: null,
      error: {
        code: '42501',
        message: 'permission denied for table profiles',
      },
    });
    mockFrom.mockReturnValueOnce(chain42501);
    await expect(
      updateProfileDisplayName(USER_ID, 'Andi'),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // Network error
    mockRpc.mockRejectedValueOnce(new Error('Failed to fetch'));
    await expect(
      manageCategory({ spaceId: SPACE_ID, action: 'delete', categoryId: CAT_ID }),
    ).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });
});
