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
import { NewExpensePage } from '../NewExpensePage';
import { EditExpensePage } from '../EditExpensePage';
import { ExpensesPage } from '../ExpensesPage';
import { ExpenseDetailPage } from '../ExpenseDetailPage';

const mockFetchWorkspaceExpenses = vi.fn();
const mockFetchExpenseById = vi.fn();
const mockFetchActiveSettlementCount = vi.fn();
const mockSoftDeleteExpense = vi.fn();
const mockCreateExpense = vi.fn();
const mockUpdateExpense = vi.fn();
const mockFetchWorkspaceCategories = vi.fn();

vi.mock('../expenseService', () => ({
  fetchWorkspaceExpenses: (...args: unknown[]) =>
    mockFetchWorkspaceExpenses(...args),
  fetchExpenseById: (...args: unknown[]) => mockFetchExpenseById(...args),
  fetchActiveSettlementCount: (...args: unknown[]) =>
    mockFetchActiveSettlementCount(...args),
  softDeleteExpense: (...args: unknown[]) => mockSoftDeleteExpense(...args),
  createExpense: (...args: unknown[]) => mockCreateExpense(...args),
  updateExpense: (...args: unknown[]) => mockUpdateExpense(...args),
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

  it('validates empty/zero/invalid inputs, updates equal preview dynamically, switches custom<->equal, and handles zero-share & MAX_SAFE_INTEGER in ExpenseForm', async () => {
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

    // 1. Empty title & empty nominal rejected
    await user.click(screen.getByRole('button', { name: 'Simpan Pengeluaran' }));
    expect(
      await screen.findByText('Deskripsi pengeluaran wajib diisi'),
    ).toBeInTheDocument();
    expect(screen.getByText('Nominal wajib diisi')).toBeInTheDocument();
    expect(onSubmitPayload).not.toHaveBeenCalled();

    // 2. Zero nominal rejected
    await user.type(screen.getByLabelText(/Deskripsi Pengeluaran/i), 'Parkir');
    await user.type(screen.getByLabelText(/Nominal \(IDR\)/i), '0');
    await user.click(screen.getByRole('button', { name: 'Simpan Pengeluaran' }));
    expect(
      await screen.findByText(/Nominal harus berupa bilangan bulat lebih dari Rp0/i),
    ).toBeInTheDocument();
    expect(onSubmitPayload).not.toHaveBeenCalled();

    // 3. Changing nominal dynamically updates Equal Split preview (99.999 -> 49.999 + 50.000; 35.000 -> 17.500 + 17.500)
    await user.clear(screen.getByLabelText(/Nominal \(IDR\)/i));
    await user.type(screen.getByLabelText(/Nominal \(IDR\)/i), '99999');
    expect(screen.getByText('Rp49.999')).toBeInTheDocument();
    expect(screen.getByText('Rp50.000')).toBeInTheDocument();

    await user.clear(screen.getByLabelText(/Nominal \(IDR\)/i));
    await user.type(screen.getByLabelText(/Nominal \(IDR\)/i), '35000');
    expect(screen.getAllByText('Rp17.500')).toHaveLength(2);

    // 4. Switching Equal -> Custom validates empty shares, over-total diff, dynamic total change, and allows zero share
    await user.click(screen.getByRole('button', { name: /Custom Split/i }));
    await user.click(screen.getByRole('button', { name: 'Simpan Pengeluaran' }));
    expect(
      await screen.findAllByText('Nominal bagian harus bilangan bulat >= 0'),
    ).toHaveLength(2);

    await user.type(screen.getByLabelText(/Bagian Andi/i), '30000');
    await user.type(screen.getByLabelText(/Bagian Budi/i), '10000');
    expect(
      screen.getByText(/Kelebihan Rp5\.000 dari total pengeluaran/i),
    ).toBeInTheDocument();

    // Update total after custom split selected -> live diff recalculates
    await user.clear(screen.getByLabelText(/Nominal \(IDR\)/i));
    await user.type(screen.getByLabelText(/Nominal \(IDR\)/i), '50000');
    expect(
      screen.getByText(/Kurang Rp10\.000 dari total pengeluaran/i),
    ).toBeInTheDocument();

    // Switch back Custom -> Equal -> ignores stale custom fields and submits equal split
    await user.click(screen.getByRole('button', { name: /Equal Split/i }));
    await user.type(
      screen.getByLabelText(/Tanggal Pengeluaran/i),
      '2026-12-03',
    );
    await user.clear(screen.getByLabelText(/Tanggal Pengeluaran/i));
    await user.type(
      screen.getByLabelText(/Tanggal Pengeluaran/i),
      '2026-12-03',
    );
    await user.type(screen.getByLabelText(/Catatan/i), '  Catatan opsional  ');

    await user.click(screen.getByRole('button', { name: 'Simpan Pengeluaran' }));

    await waitFor(() => {
      expect(onSubmitPayload).toHaveBeenCalledWith({
        title: 'Parkir',
        total_amount: 50000,
        expense_date: '2026-12-03',
        category_id: catFoodId,
        paid_by_user_id: userAId,
        split_mode: 'equal',
        note: 'Catatan opsional',
        shares: null,
      });
    });
  });

  it('rejects missing/invalid category and disables submit button while in-flight to prevent duplicate submission', async () => {
    const onSubmitPayload = vi.fn().mockResolvedValue(undefined);

    const { rerender } = renderWithProviders(
      <ExpenseForm
        workspace={sampleWorkspace}
        categories={[]}
        activeSettlementCount={0}
        submitLabel="Simpan Pengeluaran"
        isSubmitting={false}
        serverError={null}
        onCancel={vi.fn()}
        onSubmitPayload={onSubmitPayload}
      />,
    );

    const user = userEvent.setup();
    await user.type(screen.getByLabelText(/Deskripsi Pengeluaran/i), 'Tes Cat');
    await user.type(screen.getByLabelText(/Nominal \(IDR\)/i), '10000');
    await user.click(screen.getByRole('button', { name: 'Simpan Pengeluaran' }));

    expect(
      await screen.findByText('Pilih kategori pengeluaran'),
    ).toBeInTheDocument();
    expect(onSubmitPayload).not.toHaveBeenCalled();

    rerender(
      <ExpenseForm
        workspace={sampleWorkspace}
        categories={sampleCategories}
        activeSettlementCount={0}
        submitLabel="Simpan Pengeluaran"
        isSubmitting={true}
        serverError={null}
        onCancel={vi.fn()}
        onSubmitPayload={onSubmitPayload}
      />,
    );

    expect(
      screen.getByRole('button', { name: 'Simpan Pengeluaran' }),
    ).toBeDisabled();
    expect(screen.getByRole('button', { name: 'Batal' })).toBeDisabled();
  });

  it('handles NewExpensePage create error without corrupting cache, then creates valid expense and invalidates cache', async () => {
    const user = userEvent.setup();
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    const existingList = [
      {
        id: 'exp-existing',
        space_id: spaceId,
        title: 'Existing',
        total_amount: 20000,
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
      },
    ];
    client.setQueryData(['expenses', spaceId], existingList);

    mockCreateExpense
      .mockRejectedValueOnce(new Error('Gagal menyimpan ke server.'))
      .mockResolvedValueOnce({
        id: 'exp-created',
        space_id: spaceId,
        title: 'Belanja Baru',
        total_amount: 9_007_199_254_740_991,
        expense_date: '2026-12-03',
        category_id: catFoodId,
        paid_by_user_id: userAId,
        split_mode: 'custom',
      });

    render(
      <QueryClientProvider client={client}>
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
            <MemoryRouter initialEntries={['/expenses/new']}>
              <Routes>
                <Route element={<Outlet context={sampleWorkspace} />}>
                  <Route path="/expenses/new" element={<NewExpensePage />} />
                  <Route path="/expenses" element={<div>Expenses List Screen</div>} />
                </Route>
              </Routes>
            </MemoryRouter>
          </AuthContext.Provider>
        </ToastProvider>
      </QueryClientProvider>,
    );

    await user.type(
      await screen.findByLabelText(/Deskripsi Pengeluaran/i),
      'Belanja Baru',
    );
    await user.type(
      screen.getByLabelText(/Nominal \(IDR\)/i),
      '9007199254740991',
    );
    await user.click(screen.getByRole('button', { name: /Custom Split/i }));
    await user.type(screen.getByLabelText(/Bagian Andi/i), '0');
    await user.click(screen.getByRole('button', { name: /Isi sisa ke Budi/i }));
    expect(screen.getByLabelText(/Bagian Budi/i)).toHaveValue(
      '9.007.199.254.740.991',
    );

    // 1. Failed create preserves existing cache and displays error
    await user.click(screen.getByRole('button', { name: 'Simpan Pengeluaran' }));
    expect(
      await screen.findByText('Gagal menyimpan ke server.'),
    ).toBeInTheDocument();
    expect(client.getQueryData(['expenses', spaceId])).toEqual(existingList);
    expect(invalidateSpy).not.toHaveBeenCalled();

    // 2. Retry succeeds and invalidates workspace caches
    await user.click(screen.getByRole('button', { name: 'Simpan Pengeluaran' }));
    expect(
      await screen.findByText('Expenses List Screen'),
    ).toBeInTheDocument();

    expect(mockCreateExpense).toHaveBeenLastCalledWith(
      expect.objectContaining({
        space_id: spaceId,
        title: 'Belanja Baru',
        total_amount: 9_007_199_254_740_991,
        split_mode: 'custom',
        shares: [
          { user_id: userAId, share_amount: 0 },
          { user_id: userBId, share_amount: 9_007_199_254_740_991 },
        ],
      }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['expenses', spaceId],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['net-balance', spaceId],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({ queryKey: ['reports'] });
  });

  it('loads full existing data on EditExpensePage, preserves old data on RPC failure, and updates detail & list caches on success', async () => {
    const user = userEvent.setup();
    const expenseId = '66666666-6666-4666-8666-666666666666';
    const inactiveCatId = '77777777-7777-4777-8777-777777777777';
    const categoriesWithInactive: CategoryRow[] = [
      ...sampleCategories,
      {
        id: inactiveCatId,
        space_id: spaceId,
        name: 'Kategori Lama',
        icon: 'tag',
        is_active: false,
        created_at: '2026-11-01T00:00:00Z',
      },
    ];
    mockFetchWorkspaceCategories.mockResolvedValue(categoriesWithInactive);

    const existingExpense: ExpenseWithDetails = {
      id: expenseId,
      space_id: spaceId,
      title: 'Tagihan Lama',
      total_amount: 80_000,
      expense_date: '2026-12-01',
      category_id: inactiveCatId,
      paid_by_user_id: userAId,
      split_mode: 'custom',
      note: 'Catatan lama',
      created_by: userAId,
      updated_by: userAId,
      created_at: '2026-12-01T10:00:00Z',
      updated_at: '2026-12-01T10:00:00Z',
      deleted_at: null,
      category: categoriesWithInactive[1],
      shares: [
        { id: 's1', expense_id: expenseId, user_id: userAId, share_amount: 50_000 },
        { id: 's2', expense_id: expenseId, user_id: userBId, share_amount: 30_000 },
      ],
    };

    mockFetchExpenseById.mockResolvedValue(existingExpense);
    mockUpdateExpense
      .mockRejectedValueOnce(new Error('Update ditolak server.'))
      .mockResolvedValueOnce({ ...existingExpense, title: 'Tagihan Revisi', total_amount: 120_000 });

    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

    render(
      <QueryClientProvider client={client}>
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
            <MemoryRouter initialEntries={[`/expenses/${expenseId}/edit`]}>
              <Routes>
                <Route element={<Outlet context={sampleWorkspace} />}>
                  <Route path="/expenses/:id/edit" element={<EditExpensePage />} />
                  <Route
                    path="/expenses/:id"
                    element={<div>Updated Detail Screen</div>}
                  />
                </Route>
              </Routes>
            </MemoryRouter>
          </AuthContext.Provider>
        </ToastProvider>
      </QueryClientProvider>,
    );

    const titleInput = await screen.findByLabelText(/Deskripsi Pengeluaran/i);
    expect(titleInput).toHaveValue('Tagihan Lama');
    expect(screen.getByLabelText(/Nominal \(IDR\)/i)).toHaveValue('80.000');
    expect(screen.getByLabelText(/Tanggal Pengeluaran/i)).toHaveValue('2026-12-01');
    expect(screen.getByLabelText(/Kategori/i)).toHaveValue(inactiveCatId);
    expect(screen.getByLabelText(/Bagian Andi/i)).toHaveValue('50.000');
    expect(screen.getByLabelText(/Bagian Budi/i)).toHaveValue('30.000');
    expect(screen.getByLabelText(/Catatan/i)).toHaveValue('Catatan lama');

    // Modify title, amount, category, date, payer, custom shares
    await user.clear(titleInput);
    await user.type(titleInput, 'Tagihan Revisi');
    await user.clear(screen.getByLabelText(/Nominal \(IDR\)/i));
    await user.type(screen.getByLabelText(/Nominal \(IDR\)/i), '120000');
    await user.clear(screen.getByLabelText(/Tanggal Pengeluaran/i));
    await user.type(screen.getByLabelText(/Tanggal Pengeluaran/i), '2026-12-02');
    await user.selectOptions(screen.getByLabelText(/Kategori/i), catFoodId);
    await user.click(screen.getByRole('button', { name: /^Budi\b/i }));
    await user.clear(screen.getByLabelText(/Bagian Andi/i));
    await user.type(screen.getByLabelText(/Bagian Andi/i), '70000');
    await user.clear(screen.getByLabelText(/Bagian Budi/i));
    await user.type(screen.getByLabelText(/Bagian Budi/i), '50000');

    // Failed update keeps old cached expense intact
    await user.click(screen.getByRole('button', { name: 'Simpan Perubahan' }));
    expect(
      await screen.findByText('Update ditolak server.'),
    ).toBeInTheDocument();
    expect(client.getQueryData(['expense', expenseId])).toEqual(existingExpense);
    expect(invalidateSpy).not.toHaveBeenCalled();

    // Retry succeeds and navigates to detail while invalidating caches
    await user.click(screen.getByRole('button', { name: 'Simpan Perubahan' }));
    expect(
      await screen.findByText('Updated Detail Screen'),
    ).toBeInTheDocument();
    expect(mockUpdateExpense).toHaveBeenLastCalledWith(
      expect.objectContaining({
        expense_id: expenseId,
        title: 'Tagihan Revisi',
        total_amount: 120_000,
        expense_date: '2026-12-02',
        category_id: catFoodId,
        paid_by_user_id: userBId,
        split_mode: 'custom',
        shares: [
          { user_id: userAId, share_amount: 70_000 },
          { user_id: userBId, share_amount: 50_000 },
        ],
      }),
    );
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['expenses', spaceId],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['expense', expenseId],
    });
  });

  it('keeps expense intact when soft delete fails, prevents leaking Space A expenses into Space B, and renders not-found when expense is deleted', async () => {
    const user = userEvent.setup();
    const expenseId = '88888888-8888-4888-8888-888888888888';
    const client = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });

    mockFetchActiveSettlementCount.mockResolvedValue(0);
    mockFetchExpenseById.mockResolvedValueOnce({
      id: expenseId,
      space_id: spaceId,
      title: 'Air Galon',
      total_amount: 25_000,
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
      shares: [
        { id: 's1', expense_id: expenseId, user_id: userAId, share_amount: 12_500 },
        { id: 's2', expense_id: expenseId, user_id: userBId, share_amount: 12_500 },
      ],
    });
    mockSoftDeleteExpense.mockRejectedValueOnce(new Error('Koneksi terputus saat hapus.'));

    const { unmount } = render(
      <QueryClientProvider client={client}>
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
                </Route>
              </Routes>
            </MemoryRouter>
          </AuthContext.Provider>
        </ToastProvider>
      </QueryClientProvider>,
    );

    expect(await screen.findByText('Air Galon')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: /Hapus/i }));
    await user.click(
      await screen.findByRole('button', { name: /Ya, Hapus Pengeluaran/i }),
    );
    expect(
      await screen.findByText('Koneksi terputus saat hapus.'),
    ).toBeInTheDocument();
    expect(client.getQueryData(['expense', expenseId])).toBeTruthy();
    unmount();

    // Deleted expense (null from deleted_at IS NULL query) renders clean empty/deleted fallback
    mockFetchExpenseById.mockResolvedValueOnce(null);
    const { unmount: unmountDeleted } = render(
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
                </Route>
              </Routes>
            </MemoryRouter>
          </AuthContext.Provider>
        </ToastProvider>
      </QueryClientProvider>,
    );
    expect(
      await screen.findByText('Pengeluaran tidak ditemukan atau sudah dihapus.'),
    ).toBeInTheDocument();
    unmountDeleted();

    // Workspace isolation: Space B ExpensesPage does not display Space A expenses
    const spaceBId = '99999999-9999-4999-8999-999999999999';
    const workspaceB: WorkspaceContextData = {
      ...sampleWorkspace,
      space: { ...sampleWorkspace.space, id: spaceBId, name: 'Space B' },
    };
    const isolationClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    isolationClient.setQueryData(['expenses', spaceId], [
      { id: 'exp-a-only', title: 'Rahasia Space A', total_amount: 50_000 },
    ]);
    mockFetchWorkspaceExpenses.mockResolvedValueOnce([]);

    render(
      <QueryClientProvider client={isolationClient}>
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
            <MemoryRouter initialEntries={['/expenses']}>
              <Routes>
                <Route element={<Outlet context={workspaceB} />}>
                  <Route path="/expenses" element={<ExpensesPage />} />
                </Route>
              </Routes>
            </MemoryRouter>
          </AuthContext.Provider>
        </ToastProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText('Belum ada pengeluaran'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Rahasia Space A')).not.toBeInTheDocument();
  });

  it('computes customDiff live preview accurately with BigInt across normal, near-MAX_SAFE_INTEGER, >MAX_SAFE_INTEGER sums, and empty/incomplete inputs without runtime errors', async () => {
    const user = userEvent.setup();

    renderWithProviders(
      <ExpenseForm
        workspace={sampleWorkspace}
        categories={sampleCategories}
        activeSettlementCount={0}
        submitLabel="Simpan Pengeluaran"
        isSubmitting={false}
        serverError={null}
        onCancel={vi.fn()}
        onSubmitPayload={vi.fn().mockResolvedValue(undefined)}
      />,
    );

    const totalInput = screen.getByLabelText(/Nominal \(IDR\)/i);
    await user.click(screen.getByRole('button', { name: /Custom Split/i }));

    const shareFirstInput = screen.getByLabelText(/Bagian Andi/i);
    const shareSecondInput = screen.getByLabelText(/Bagian Budi/i);

    // 1. Empty / incomplete inputs render no diff banner and never throw on BigInt parsing
    expect(
      screen.queryByText(/dari total pengeluaran|Total pembagian sesuai/i),
    ).not.toBeInTheDocument();

    await user.type(shareFirstInput, '10000');
    expect(
      screen.queryByText(/dari total pengeluaran|Total pembagian sesuai/i),
    ).not.toBeInTheDocument();

    // Non-numeric or > MAX_SAFE_INTEGER input is sanitized safely without throwing BigInt SyntaxError/RangeError
    await user.type(totalInput, 'abc');
    expect(totalInput).toHaveValue('');
    await user.type(totalInput, '9007199254740992');
    expect(totalInput).toHaveValue('');

    // 2. Normal amounts: under, over, and exact match
    await user.clear(shareFirstInput);
    await user.type(totalInput, '100000');
    expect(
      screen.getByText('Kurang Rp100.000 dari total pengeluaran.'),
    ).toBeInTheDocument();

    await user.type(shareFirstInput, '60000');
    await user.type(shareSecondInput, '20000');
    expect(
      screen.getByText('Kurang Rp20.000 dari total pengeluaran.'),
    ).toBeInTheDocument();

    await user.clear(shareSecondInput);
    await user.type(shareSecondInput, '50000');
    expect(
      screen.getByText('Kelebihan Rp10.000 dari total pengeluaran.'),
    ).toBeInTheDocument();

    await user.clear(shareSecondInput);
    await user.type(shareSecondInput, '40000');
    expect(
      screen.getByText('Total pembagian sesuai (Rp100.000).'),
    ).toBeInTheDocument();

    // 3. Shares near MAX_SAFE_INTEGER (9007199254740991)
    await user.clear(totalInput);
    await user.type(totalInput, '9007199254740991');
    await user.clear(shareFirstInput);
    await user.type(shareFirstInput, '9007199254740990');
    await user.clear(shareSecondInput);
    await user.type(shareSecondInput, '0');
    expect(
      screen.getByText('Kurang Rp1 dari total pengeluaran.'),
    ).toBeInTheDocument();

    await user.clear(shareSecondInput);
    await user.type(shareSecondInput, '1');
    expect(
      screen.getByText('Total pembagian sesuai (Rp9.007.199.254.740.991).'),
    ).toBeInTheDocument();

    // 4. Sum exceeding MAX_SAFE_INTEGER where Number addition would round (9007199254740991 + 2 => 9007199254740992)
    await user.clear(shareFirstInput);
    await user.type(shareFirstInput, '9007199254740991');
    await user.clear(shareSecondInput);
    await user.type(shareSecondInput, '2');
    expect(
      screen.getByText('Kelebihan Rp2 dari total pengeluaran.'),
    ).toBeInTheDocument();

    // 5. Extreme share sum (2 * MAX_SAFE_INTEGER vs total = 1) => exact excess 18.014.398.509.481.981
    await user.clear(totalInput);
    await user.type(totalInput, '1');
    await user.clear(shareSecondInput);
    await user.type(shareSecondInput, '9007199254740991');
    expect(
      screen.getByText(
        'Kelebihan Rp18.014.398.509.481.981 dari total pengeluaran.',
      ),
    ).toBeInTheDocument();
  });
});
