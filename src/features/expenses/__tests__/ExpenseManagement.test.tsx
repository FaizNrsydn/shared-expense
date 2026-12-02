import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/features/auth/AuthProvider';
import { ToastProvider } from '@/components/ui/Toast';
import type { CategoryRow } from '@/types/database';
import type { ExpenseWithDetails, WorkspaceContextData } from '@/types/domain';
import { ExpenseForm } from '../ExpenseForm';
import { ExpensesPage } from '../ExpensesPage';
import { ExpenseDetailPage } from '../ExpenseDetailPage';

const mockFetchWorkspaceExpenses = vi.fn();
const mockFetchExpenseById = vi.fn();
const mockFetchActiveSettlementCount = vi.fn();
const mockSoftDeleteExpense = vi.fn();
const mockFetchWorkspaceCategories = vi.fn();

vi.mock('../expenseService', () => ({
  fetchWorkspaceExpenses: (...args: unknown[]) =>
    mockFetchWorkspaceExpenses(...args),
  fetchExpenseById: (...args: unknown[]) => mockFetchExpenseById(...args),
  fetchActiveSettlementCount: (...args: unknown[]) =>
    mockFetchActiveSettlementCount(...args),
  softDeleteExpense: (...args: unknown[]) => mockSoftDeleteExpense(...args),
  createExpense: vi.fn(),
  updateExpense: vi.fn(),
}));

vi.mock('@/features/settings/categoryService', () => ({
  fetchWorkspaceCategories: (...args: unknown[]) =>
    mockFetchWorkspaceCategories(...args),
  manageCategory: vi.fn(),
  updateProfileDisplayName: vi.fn(),
  updateWorkspaceName: vi.fn(),
}));

const userAId = '11111111-1111-4111-8111-111111111111';
const userBId = '22222222-2222-4222-8222-222222222222';
const spaceId = '33333333-3333-4333-8333-333333333333';
const catFoodId = '44444444-4444-4444-8444-444444444444';

const sampleCategories: CategoryRow[] = [
  {
    id: catFoodId,
    space_id: spaceId,
    name: 'Food & Drinks',
    icon: 'utensils',
    is_active: true,
    created_at: '2026-12-01T00:00:00Z',
  },
];

const sampleWorkspace: WorkspaceContextData = {
  space: {
    id: spaceId,
    name: 'Rumah Kita',
    currency: 'IDR',
    created_by: userAId,
    created_at: '2026-12-01T00:00:00Z',
  },
  members: [
    {
      id: 'm1',
      space_id: spaceId,
      user_id: userAId,
      role: 'owner',
      joined_at: '2026-12-01T00:00:00Z',
      display_name: 'Andi',
    },
    {
      id: 'm2',
      space_id: spaceId,
      user_id: userBId,
      role: 'member',
      joined_at: '2026-12-01T01:00:00Z',
      display_name: 'Budi',
    },
  ],
  currentUserMember: {
    id: 'm1',
    space_id: spaceId,
    user_id: userAId,
    role: 'owner',
    joined_at: '2026-12-01T00:00:00Z',
    display_name: 'Andi',
  },
  partnerMember: {
    id: 'm2',
    space_id: spaceId,
    user_id: userBId,
    role: 'member',
    joined_at: '2026-12-01T01:00:00Z',
    display_name: 'Budi',
  },
  isReady: true,
};

function renderWithProviders(ui: React.ReactNode, initialRoute = '/') {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const authValue: AuthContextValue = {
    session: { access_token: 'tok' } as never,
    user: { id: userAId, email: 'andi@example.com' } as never,
    isLoading: false,
    isPasswordRecovery: false,
    clearPasswordRecovery: vi.fn(),
    signOut: vi.fn().mockResolvedValue(undefined),
  };

  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <AuthContext.Provider value={authValue}>
          <MemoryRouter initialEntries={[initialRoute]}>
            <Routes>
              <Route element={<Outlet context={sampleWorkspace} />}>
                <Route path="*" element={ui} />
              </Route>
            </Routes>
          </MemoryRouter>
        </AuthContext.Provider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('Phase 2 Expense Management', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchWorkspaceCategories.mockResolvedValue(sampleCategories);
    mockFetchActiveSettlementCount.mockResolvedValue(0);
  });

  it('submits equal split with odd Rupiah preview paid by User A', async () => {
    const user = userEvent.setup();
    const onSubmitPayload = vi.fn().mockResolvedValue(undefined);

    renderWithProviders(
      <ExpenseForm
        workspace={sampleWorkspace}
        categories={sampleCategories}
        activeSettlementCount={0}
        submitLabel="Simpan Pengeluaran"
        isSubmitting={false}
        serverError={null}
        onCancel={vi.fn()}
        onSubmitPayload={onSubmitPayload}
      />,
    );

    await user.type(
      screen.getByLabelText(/Deskripsi Pengeluaran/i),
      'Makan Malam',
    );
    await user.type(screen.getByLabelText(/Nominal \(IDR\)/i), '100001');

    expect(screen.getByText('Rp50.000')).toBeInTheDocument();
    expect(screen.getByText('Rp50.001')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Simpan Pengeluaran' }));

    await waitFor(() => {
      expect(onSubmitPayload).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Makan Malam',
          total_amount: 100001,
          paid_by_user_id: userAId,
          split_mode: 'equal',
          shares: null,
        }),
      );
    });
  });

  it('rejects mismatched custom split and allows valid custom split paid by User B', async () => {
    const user = userEvent.setup();
    const onSubmitPayload = vi.fn().mockResolvedValue(undefined);

    renderWithProviders(
      <ExpenseForm
        workspace={sampleWorkspace}
        categories={sampleCategories}
        activeSettlementCount={0}
        submitLabel="Simpan Pengeluaran"
        isSubmitting={false}
        serverError={null}
        onCancel={vi.fn()}
        onSubmitPayload={onSubmitPayload}
      />,
    );

    await user.type(screen.getByLabelText(/Deskripsi Pengeluaran/i), 'Belanja');
    await user.type(screen.getByLabelText(/Nominal \(IDR\)/i), '100000');

    await user.click(screen.getByRole('button', { name: /Budi/i }));
    await user.click(screen.getByRole('button', { name: /Custom Split/i }));

    await user.type(screen.getByLabelText(/Bagian Andi/i), '70000');
    await user.type(screen.getByLabelText(/Bagian Budi/i), '20000');

    await user.click(screen.getByRole('button', { name: 'Simpan Pengeluaran' }));

    expect(
      await screen.findByText(
        /Total bagian kedua anggota harus sama persis dengan nominal pengeluaran/i,
      ),
    ).toBeInTheDocument();
    expect(onSubmitPayload).not.toHaveBeenCalled();

    await user.clear(screen.getByLabelText(/Bagian Budi/i));
    await user.type(screen.getByLabelText(/Bagian Budi/i), '30000');
    await user.click(screen.getByRole('button', { name: 'Simpan Pengeluaran' }));

    await waitFor(() => {
      expect(onSubmitPayload).toHaveBeenCalledWith(
        expect.objectContaining({
          title: 'Belanja',
          total_amount: 100000,
          paid_by_user_id: userBId,
          split_mode: 'custom',
          shares: [
            { user_id: userAId, share_amount: 70000 },
            { user_id: userBId, share_amount: 30000 },
          ],
        }),
      );
    });
  });

  it('requires confirmation warning when editing an expense in a workspace with active settlements', async () => {
    const user = userEvent.setup();
    const onSubmitPayload = vi.fn().mockResolvedValue(undefined);

    const existingExpense: ExpenseWithDetails = {
      id: 'exp-1',
      space_id: spaceId,
      title: 'Kopi',
      total_amount: 40000,
      expense_date: '2026-12-01',
      category_id: catFoodId,
      paid_by_user_id: userBId,
      split_mode: 'equal',
      note: null,
      created_by: userBId,
      updated_by: userBId,
      created_at: '2026-12-01T10:00:00Z',
      updated_at: '2026-12-01T10:00:00Z',
      deleted_at: null,
      category: sampleCategories[0],
      shares: [
        { id: 's1', expense_id: 'exp-1', user_id: userAId, share_amount: 20000 },
        { id: 's2', expense_id: 'exp-1', user_id: userBId, share_amount: 20000 },
      ],
    };

    renderWithProviders(
      <ExpenseForm
        workspace={sampleWorkspace}
        categories={sampleCategories}
        initialExpense={existingExpense}
        activeSettlementCount={1}
        submitLabel="Simpan Perubahan"
        isSubmitting={false}
        serverError={null}
        onCancel={vi.fn()}
        onSubmitPayload={onSubmitPayload}
      />,
    );

    expect(
      screen.getByText(/memiliki 1 settlement aktif/i),
    ).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Simpan Perubahan' }));
    expect(onSubmitPayload).not.toHaveBeenCalled();

    const confirmBtn = await screen.findByRole('button', {
      name: /Ya, Simpan Perubahan/i,
    });
    await user.click(confirmBtn);

    await waitFor(() => {
      expect(onSubmitPayload).toHaveBeenCalledTimes(1);
    });
  });

  it('renders empty state and shared expenses list across both payers', async () => {
    mockFetchWorkspaceExpenses.mockResolvedValueOnce([]);
    renderWithProviders(<ExpensesPage />);

    expect(
      await screen.findByText('Belum ada pengeluaran'),
    ).toBeInTheDocument();

    mockFetchWorkspaceExpenses.mockResolvedValueOnce([
      {
        id: 'exp-1',
        space_id: spaceId,
        title: 'Makan Siang',
        total_amount: 100000,
        expense_date: '2026-12-01',
        category_id: catFoodId,
        paid_by_user_id: userAId,
        split_mode: 'equal',
        note: null,
        created_by: userAId,
        updated_by: userAId,
        created_at: '2026-12-01T10:00:00Z',
        updated_at: '2026-12-01T10:00:00Z',
        deleted_at: null,
        category: sampleCategories[0],
        shares: [],
      },
      {
        id: 'exp-2',
        space_id: spaceId,
        title: 'Kopi Sore',
        total_amount: 40000,
        expense_date: '2026-12-01',
        category_id: catFoodId,
        paid_by_user_id: userBId,
        split_mode: 'equal',
        note: null,
        created_by: userBId,
        updated_by: userBId,
        created_at: '2026-12-01T11:00:00Z',
        updated_at: '2026-12-01T11:00:00Z',
        deleted_at: null,
        category: sampleCategories[0],
        shares: [],
      },
    ]);

    renderWithProviders(<ExpensesPage />);

    expect(await screen.findByText('Makan Siang')).toBeInTheDocument();
    expect(screen.getByText('Kopi Sore')).toBeInTheDocument();
    expect(screen.getByText('Rp100.000')).toBeInTheDocument();
    expect(screen.getByText('Rp40.000')).toBeInTheDocument();
  });

  it('confirms soft delete on ExpenseDetailPage with active settlement warning', async () => {
    const user = userEvent.setup();
    const expenseId = '55555555-5555-4555-8555-555555555555';

    mockFetchActiveSettlementCount.mockResolvedValue(1);
    mockFetchExpenseById.mockResolvedValue({
      id: expenseId,
      space_id: spaceId,
      title: 'Makan Malam',
      total_amount: 100000,
      expense_date: '2026-12-01',
      category_id: catFoodId,
      paid_by_user_id: userAId,
      split_mode: 'equal',
      note: 'Resto',
      created_by: userAId,
      updated_by: userAId,
      created_at: '2026-12-01T10:00:00Z',
      updated_at: '2026-12-01T10:00:00Z',
      deleted_at: null,
      category: sampleCategories[0],
      shares: [
        { id: 's1', expense_id: expenseId, user_id: userAId, share_amount: 50000 },
        { id: 's2', expense_id: expenseId, user_id: userBId, share_amount: 50000 },
      ],
    });
    mockSoftDeleteExpense.mockResolvedValue({ id: expenseId });

    render(
      <QueryClientProvider
        client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}
      >
        <ToastProvider>
          <AuthContext.Provider
            value={{
              session: { access_token: 'tok' } as never,
              user: { id: userAId, email: 'andi@example.com' } as never,
              isLoading: false,
              isPasswordRecovery: false,
              clearPasswordRecovery: vi.fn(),
              signOut: vi.fn().mockResolvedValue(undefined),
            }}
          >
            <MemoryRouter initialEntries={[`/expenses/${expenseId}`]}>
              <Routes>
                <Route element={<Outlet context={sampleWorkspace} />}>
                  <Route path="/expenses/:id" element={<ExpenseDetailPage />} />
                  <Route path="/expenses" element={<div>Expenses List</div>} />
                </Route>
              </Routes>
            </MemoryRouter>
          </AuthContext.Provider>
        </ToastProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Makan Malam')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Hapus/i }));

    expect(
      await screen.findByText(/Workspace memiliki 1 settlement aktif/i),
    ).toBeInTheDocument();

    await user.click(
      screen.getByRole('button', { name: /Ya, Hapus Pengeluaran/i }),
    );

    await waitFor(() => {
      expect(mockSoftDeleteExpense).toHaveBeenCalledWith(expenseId);
      expect(screen.getByText('Expenses List')).toBeInTheDocument();
    });
  });
});
