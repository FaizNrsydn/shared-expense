import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/features/auth/AuthProvider';
import { ToastProvider } from '@/components/ui/Toast';
import type {
  ExpenseWithDetails,
  WorkspaceContextData,
  WorkspaceMemberBalance,
} from '@/types/domain';
import { getCurrentJakartaYearMonth } from '@/utils/date';
import { DashboardPage } from '../DashboardPage';
import { SplitBillPage } from '../SplitBillPage';
import { WorkspaceRealtimeProvider } from '../WorkspaceRealtimeProvider';

type SubscribeCallback = (status: string) => void;
type PostgresChangesHandler = (payload: Record<string, unknown>) => void;

interface MockChannelRecord {
  name: string;
  onFilters: Array<{
    event: string;
    filterConfig: {
      event: string;
      schema: string;
      table: string;
      filter?: string;
    };
    handler: PostgresChangesHandler;
  }>;
  subscribeCallbacks: SubscribeCallback[];
  channelObj: {
    on: ReturnType<typeof vi.fn>;
    subscribe: ReturnType<typeof vi.fn>;
  };
}

const {
  mockFetchWorkspaceBalance,
  mockFetchWorkspaceExpenses,
  channelRegistry,
  mockChannelFn,
  mockRemoveChannelFn,
} = vi.hoisted(() => {
  const registry: MockChannelRecord[] = [];
  const removeChannelFn = vi.fn().mockResolvedValue('ok');
  const channelFn = vi.fn((name: string) => {
    const record: MockChannelRecord = {
      name,
      onFilters: [],
      subscribeCallbacks: [],
      channelObj: {
        on: vi.fn(),
        subscribe: vi.fn(),
      },
    };

    record.channelObj.on.mockImplementation(
      (
        event: string,
        filterConfig: {
          event: string;
          schema: string;
          table: string;
          filter?: string;
        },
        handler: PostgresChangesHandler,
      ) => {
        record.onFilters.push({ event, filterConfig, handler });
        return record.channelObj;
      },
    );

    record.channelObj.subscribe.mockImplementation((cb: SubscribeCallback) => {
      record.subscribeCallbacks.push(cb);
      return record.channelObj;
    });

    registry.push(record);
    return record.channelObj;
  });

  return {
    mockFetchWorkspaceBalance: vi.fn(),
    mockFetchWorkspaceExpenses: vi.fn(),
    channelRegistry: registry,
    mockChannelFn: channelFn,
    mockRemoveChannelFn: removeChannelFn,
  };
});

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    channel: (name: string) => mockChannelFn(name),
    removeChannel: (channel: unknown) => mockRemoveChannelFn(channel),
  },
}));

vi.mock('../balanceService', () => ({
  fetchWorkspaceBalance: (...args: unknown[]) =>
    mockFetchWorkspaceBalance(...args),
}));

vi.mock('@/features/expenses/expenseService', () => ({
  fetchWorkspaceExpenses: (...args: unknown[]) =>
    mockFetchWorkspaceExpenses(...args),
  fetchExpenseById: vi.fn(),
  fetchActiveSettlementCount: vi.fn(),
  createExpense: vi.fn(),
  updateExpense: vi.fn(),
  softDeleteExpense: vi.fn(),
}));

const SPACE_ID = '33333333-3333-4333-8333-333333333333';
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';
const CAT_FOOD_ID = '44444444-4444-4444-8444-444444444444';

function getPreviousYearMonth(yearMonth: string): string {
  const [y, m] = yearMonth.split('-').map(Number);
  if (m === 1) return `${y - 1}-12`;
  return `${y}-${String(m - 1).padStart(2, '0')}`;
}

const CURRENT_YM = getCurrentJakartaYearMonth();
const PREVIOUS_YM = getPreviousYearMonth(CURRENT_YM);

function makeWorkspace(currentUser: 'A' | 'B' = 'A'): WorkspaceContextData {
  const ownerMember = {
    id: 'm1',
    space_id: SPACE_ID,
    user_id: USER_A,
    role: 'owner' as const,
    joined_at: '2026-01-01T00:00:00Z',
    display_name: 'Andi',
  };
  const memberB = {
    id: 'm2',
    space_id: SPACE_ID,
    user_id: USER_B,
    role: 'member' as const,
    joined_at: '2026-01-01T01:00:00Z',
    display_name: 'Budi',
  };

  return {
    space: {
      id: SPACE_ID,
      name: 'Rumah Kita',
      currency: 'IDR',
      created_by: USER_A,
      created_at: '2026-01-01T00:00:00Z',
    },
    members: [ownerMember, memberB],
    currentUserMember: currentUser === 'A' ? ownerMember : memberB,
    partnerMember: currentUser === 'A' ? memberB : ownerMember,
    isReady: true,
  };
}

function makeExpense(params: {
  id: string;
  title: string;
  totalAmount: number;
  expenseDate: string;
  createdAt: string;
  paidByUserId: string;
  shareOwner: number;
  shareMember: number;
  splitMode?: 'equal' | 'custom';
  deletedAt?: string | null;
}): ExpenseWithDetails {
  return {
    id: params.id,
    space_id: SPACE_ID,
    title: params.title,
    total_amount: params.totalAmount,
    expense_date: params.expenseDate,
    category_id: CAT_FOOD_ID,
    paid_by_user_id: params.paidByUserId,
    split_mode: params.splitMode ?? 'equal',
    note: null,
    created_by: params.paidByUserId,
    updated_by: params.paidByUserId,
    created_at: params.createdAt,
    updated_at: params.createdAt,
    deleted_at: params.deletedAt ?? null,
    category: {
      id: CAT_FOOD_ID,
      space_id: SPACE_ID,
      name: 'Food & Drinks',
      icon: 'utensils',
      is_active: true,
      created_at: '2026-01-01T00:00:00Z',
    },
    shares: [
      {
        id: `s-${params.id}-a`,
        expense_id: params.id,
        user_id: USER_A,
        share_amount: params.shareOwner,
      },
      {
        id: `s-${params.id}-b`,
        expense_id: params.id,
        user_id: USER_B,
        share_amount: params.shareMember,
      },
    ],
  };
}

function makeBalances(
  ownerPaid: number,
  ownerShares: number,
  memberPaid: number,
  memberShares: number,
): [WorkspaceMemberBalance, WorkspaceMemberBalance] {
  const ownerNet = ownerPaid - ownerShares;
  const memberNet = memberPaid - memberShares;

  return [
    {
      user_id: USER_A,
      display_name: 'Andi',
      role: 'owner',
      total_paid: ownerPaid,
      total_shares: ownerShares,
      settlements_sent: 0,
      settlements_received: 0,
      net_balance: ownerNet,
      balance_status:
        ownerNet > 0 ? 'creditor' : ownerNet < 0 ? 'debtor' : 'settled',
    },
    {
      user_id: USER_B,
      display_name: 'Budi',
      role: 'member',
      total_paid: memberPaid,
      total_shares: memberShares,
      settlements_sent: 0,
      settlements_received: 0,
      net_balance: memberNet,
      balance_status:
        memberNet > 0 ? 'creditor' : memberNet < 0 ? 'debtor' : 'settled',
    },
  ];
}

function renderWorkspaceRoute(
  initialRoute: string,
  currentUser: 'A' | 'B' = 'A',
  options?: { withRealtime?: boolean },
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const workspace = makeWorkspace(currentUser);
  const authValue: AuthContextValue = {
    session: { access_token: 'tok' } as never,
    user: {
      id: workspace.currentUserMember.user_id,
      email: currentUser === 'A' ? 'andi@example.com' : 'budi@example.com',
    } as never,
    isLoading: false,
    isPasswordRecovery: false,
    clearPasswordRecovery: vi.fn(),
    signOut: vi.fn().mockResolvedValue(undefined),
  };

  const outletElement = options?.withRealtime ? (
    <WorkspaceRealtimeProvider spaceId={SPACE_ID} debounceMs={10}>
      <Outlet context={workspace} />
    </WorkspaceRealtimeProvider>
  ) : (
    <Outlet context={workspace} />
  );

  return {
    client,
    ...render(
      <QueryClientProvider client={client}>
        <ToastProvider>
          <AuthContext.Provider value={authValue}>
            <MemoryRouter initialEntries={[initialRoute]}>
              <Routes>
                <Route element={outletElement}>
                  <Route path="/dashboard" element={<DashboardPage />} />
                  <Route path="/split-bill" element={<SplitBillPage />} />
                  <Route path="/expenses" element={<div>Expenses List</div>} />
                  <Route path="/expenses/new" element={<div>New Expense</div>} />
                  <Route
                    path="/expenses/:id"
                    element={<div>Expense Detail Screen</div>}
                  />
                </Route>
              </Routes>
            </MemoryRouter>
          </AuthContext.Provider>
        </ToastProvider>
      </QueryClientProvider>,
    ),
  };
}

function emitRealtimeUpdate(
  eventType: 'INSERT' | 'UPDATE',
  expenseId: string,
  channelIndex = 0,
) {
  const record = channelRegistry[channelIndex];
  const listener = record.onFilters.find(
    (f) => f.filterConfig.event === eventType,
  );
  if (!listener) {
    throw new Error(`Missing ${eventType} listener on channel ${channelIndex}`);
  }
  listener.handler({
    eventType,
    schema: 'public',
    table: 'expenses',
    new: { id: expenseId, space_id: SPACE_ID },
    old: eventType === 'UPDATE' ? { id: expenseId, space_id: SPACE_ID } : {},
  });
}

describe('Phase 3 Stage 3C — Dashboard & Split Bill UI', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    channelRegistry.length = 0;
  });

  describe('DashboardPage', () => {
    it('renders loading skeletons without showing Rp0 while requests are pending', () => {
      mockFetchWorkspaceBalance.mockReturnValue(new Promise(() => undefined));
      mockFetchWorkspaceExpenses.mockReturnValue(new Promise(() => undefined));

      renderWorkspaceRoute('/dashboard', 'A');

      expect(screen.getByTestId('balance-hero-loading')).toBeInTheDocument();
      expect(screen.getByTestId('monthly-overview-loading')).toBeInTheDocument();
      expect(
        screen.getByTestId('recent-transactions-loading'),
      ).toBeInTheDocument();
      expect(screen.queryByText('Rp0')).not.toBeInTheDocument();
    });

    it('renders error states with retry without showing Rp0 when queries fail', async () => {
      const user = userEvent.setup();

      mockFetchWorkspaceBalance
        .mockRejectedValueOnce(new Error('Gagal memuat saldo workspace.'))
        .mockResolvedValueOnce(makeBalances(0, 0, 0, 0));

      mockFetchWorkspaceExpenses
        .mockRejectedValueOnce(new Error('Gagal memuat daftar pengeluaran.'))
        .mockResolvedValueOnce([]);

      renderWorkspaceRoute('/dashboard', 'A');

      expect(
        await screen.findByTestId('balance-hero-error'),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Gagal memuat saldo workspace.'),
      ).toBeInTheDocument();
      expect(
        screen.getByTestId('monthly-overview-error'),
      ).toBeInTheDocument();
      expect(screen.queryByText('Rp0')).not.toBeInTheDocument();

      const retryButtons = screen.getAllByRole('button', {
        name: /Coba Lagi/i,
      });
      await user.click(retryButtons[0]);

      expect(await screen.findByText('ALL SETTLED')).toBeInTheDocument();
    });

    it('renders empty state cleanly with ALL SETTLED when workspace has no expenses', async () => {
      mockFetchWorkspaceBalance.mockResolvedValueOnce(
        makeBalances(0, 0, 0, 0),
      );
      mockFetchWorkspaceExpenses.mockResolvedValueOnce([]);

      renderWorkspaceRoute('/dashboard', 'A');

      expect(await screen.findByText('ALL SETTLED')).toBeInTheDocument();
      expect(screen.getByTestId('hero-balance-amount')).toHaveTextContent(
        'Rp0',
      );
      expect(screen.getByText('Belum ada transaksi')).toBeInTheDocument();
      expect(
        screen.getByRole('link', { name: /Tambah Pengeluaran Pertama/i }),
      ).toHaveAttribute('href', '/expenses/new');
    });

    it('displays YOU ARE OWED for User A and YOU OWE for User B from identical workspace data', async () => {
      const balances = makeBalances(100_000, 50_000, 0, 50_000);
      mockFetchWorkspaceBalance.mockResolvedValue(balances);
      mockFetchWorkspaceExpenses.mockResolvedValue([]);

      const viewA = renderWorkspaceRoute('/dashboard', 'A');
      expect(await screen.findByText('YOU ARE OWED')).toBeInTheDocument();
      expect(screen.getByTestId('hero-balance-amount')).toHaveTextContent(
        'Rp50.000',
      );
      expect(
        screen.getByText('Budi perlu membayar Rp50.000 kepada Anda.'),
      ).toBeInTheDocument();
      viewA.unmount();

      renderWorkspaceRoute('/dashboard', 'B');
      expect(await screen.findByText('YOU OWE')).toBeInTheDocument();
      expect(screen.getByTestId('hero-balance-amount')).toHaveTextContent(
        'Rp50.000',
      );
      expect(
        screen.getByText('Anda perlu membayar Rp50.000 kepada Andi.'),
      ).toBeInTheDocument();
    });

    it('calculates Monthly Overview for current month only, renders Recent Transactions, and excludes soft-deleted expenses', async () => {
      mockFetchWorkspaceBalance.mockResolvedValueOnce(
        makeBalances(200_000, 120_000, 40_000, 120_000),
      );

      mockFetchWorkspaceExpenses.mockResolvedValueOnce([
        makeExpense({
          id: 'exp-curr-a',
          title: 'Belanja Mingguan',
          totalAmount: 100_000,
          expenseDate: `${CURRENT_YM}-05`,
          createdAt: `${CURRENT_YM}-05T10:00:00Z`,
          paidByUserId: USER_A,
          shareOwner: 50_000,
          shareMember: 50_000,
        }),
        makeExpense({
          id: 'exp-curr-b',
          title: 'Kopi Sore',
          totalAmount: 40_000,
          expenseDate: `${CURRENT_YM}-06`,
          createdAt: `${CURRENT_YM}-06T12:00:00Z`,
          paidByUserId: USER_B,
          shareOwner: 20_000,
          shareMember: 20_000,
        }),
        makeExpense({
          id: 'exp-prev-month',
          title: 'Listrik Bulan Lalu',
          totalAmount: 100_000,
          expenseDate: `${PREVIOUS_YM}-15`,
          createdAt: `${PREVIOUS_YM}-15T08:00:00Z`,
          paidByUserId: USER_A,
          shareOwner: 50_000,
          shareMember: 50_000,
        }),
        makeExpense({
          id: 'exp-soft-deleted',
          title: 'Transaksi Dihapus',
          totalAmount: 500_000,
          expenseDate: `${CURRENT_YM}-07`,
          createdAt: `${CURRENT_YM}-07T09:00:00Z`,
          paidByUserId: USER_B,
          shareOwner: 250_000,
          shareMember: 250_000,
          deletedAt: `${CURRENT_YM}-07T10:00:00Z`,
        }),
      ]);

      renderWorkspaceRoute('/dashboard', 'A');

      // Monthly Overview strictly counts active current-month expenses (100k + 40k = 140k)
      expect(await screen.findByTestId('monthly-total-spend')).toHaveTextContent(
        'Rp140.000',
      );
      expect(screen.getByTestId('monthly-current-user-paid')).toHaveTextContent(
        'Rp100.000',
      );
      expect(screen.getByTestId('monthly-partner-paid')).toHaveTextContent(
        'Rp40.000',
      );

      // Recent Transactions renders active expenses with shares and excludes soft-deleted
      const list = screen.getByTestId('recent-transactions-list');
      expect(within(list).getByText('Belanja Mingguan')).toBeInTheDocument();
      expect(within(list).getByText('Kopi Sore')).toBeInTheDocument();
      expect(within(list).getByText('Listrik Bulan Lalu')).toBeInTheDocument();
      expect(
        within(list).queryByText('Transaksi Dihapus'),
      ).not.toBeInTheDocument();
      expect(
        within(list).getAllByText(/Anda: Rp50\.000 • Budi: Rp50\.000/),
      ).toHaveLength(2);
      expect(
        within(list).getByText(/Anda: Rp20\.000 • Budi: Rp20\.000/),
      ).toBeInTheDocument();

      // Quick actions navigation links exist
      expect(
        screen.getAllByRole('link', { name: /Tambah Pengeluaran/i })[0],
      ).toHaveAttribute('href', '/expenses/new');
      expect(
        screen.getAllByRole('link', { name: /Lihat Split Bill/i })[0],
      ).toHaveAttribute('href', '/split-bill');
      expect(
        screen.getByRole('link', { name: /Lihat Semua Transaksi/i }),
      ).toHaveAttribute('href', '/expenses');
    });
  });

  describe('SplitBillPage', () => {
    it('renders both members, Total Paid, Total Shares, Net Balance, chronological timeline, running balance, and excludes soft-deleted expenses', async () => {
      const user = userEvent.setup();

      // Scenario: Exp 1 (A pays 100k -> A +50k), Exp 2 (B pays 40k -> A +30k), Exp 3 (B pays 80k -> A -10k)
      mockFetchWorkspaceBalance.mockResolvedValueOnce(
        makeBalances(100_000, 110_000, 120_000, 110_000),
      );
      // Intentionally return descending order to verify chronological ascending sort in timeline
      mockFetchWorkspaceExpenses.mockResolvedValueOnce([
        makeExpense({
          id: 'exp-3',
          title: 'Beli Galon & Gas',
          totalAmount: 80_000,
          expenseDate: `${CURRENT_YM}-03`,
          createdAt: `${CURRENT_YM}-03T12:00:00Z`,
          paidByUserId: USER_B,
          shareOwner: 40_000,
          shareMember: 40_000,
        }),
        makeExpense({
          id: 'exp-deleted',
          title: 'Pengeluaran Dihapus',
          totalAmount: 300_000,
          expenseDate: `${CURRENT_YM}-02`,
          createdAt: `${CURRENT_YM}-02T15:00:00Z`,
          paidByUserId: USER_A,
          shareOwner: 150_000,
          shareMember: 150_000,
          deletedAt: `${CURRENT_YM}-02T16:00:00Z`,
        }),
        makeExpense({
          id: 'exp-2',
          title: 'Parkir & Tol',
          totalAmount: 40_000,
          expenseDate: `${CURRENT_YM}-02`,
          createdAt: `${CURRENT_YM}-02T09:00:00Z`,
          paidByUserId: USER_B,
          shareOwner: 20_000,
          shareMember: 20_000,
        }),
        makeExpense({
          id: 'exp-1',
          title: 'Makan Malam',
          totalAmount: 100_000,
          expenseDate: `${CURRENT_YM}-01`,
          createdAt: `${CURRENT_YM}-01T19:00:00Z`,
          paidByUserId: USER_A,
          shareOwner: 50_000,
          shareMember: 50_000,
        }),
      ]);

      renderWorkspaceRoute('/split-bill', 'A');

      // Member cards
      expect(
        await screen.findByTestId('member-balance-card-owner'),
      ).toBeInTheDocument();
      expect(screen.getByTestId('member-balance-card-member')).toBeInTheDocument();

      expect(screen.getByTestId('member-total-paid-owner')).toHaveTextContent(
        'Rp100.000',
      );
      expect(screen.getByTestId('member-total-shares-owner')).toHaveTextContent(
        'Rp110.000',
      );
      expect(screen.getByTestId('member-net-balance-owner')).toHaveTextContent(
        '-Rp10.000',
      );

      expect(screen.getByTestId('member-total-paid-member')).toHaveTextContent(
        'Rp120.000',
      );
      expect(
        screen.getByTestId('member-total-shares-member'),
      ).toHaveTextContent('Rp110.000');
      expect(screen.getByTestId('member-net-balance-member')).toHaveTextContent(
        '+Rp10.000',
      );

      // Timeline chronological order (exp-1 -> exp-2 -> exp-3)
      const timelineList = screen.getByTestId('contribution-timeline-list');
      const items = within(timelineList).getAllByTestId(/^timeline-item-/);
      expect(items.map((el) => el.getAttribute('data-testid'))).toEqual([
        'timeline-item-exp-1',
        'timeline-item-exp-2',
        'timeline-item-exp-3',
      ]);

      expect(
        screen.queryByTestId('timeline-item-exp-deleted'),
      ).not.toBeInTheDocument();

      // Effects & running balance from User A's perspective
      expect(screen.getByTestId('timeline-effect-exp-1')).toHaveTextContent(
        '+Rp50.000',
      );
      expect(screen.getByTestId('timeline-running-exp-1')).toHaveTextContent(
        '+Rp50.000',
      );

      expect(screen.getByTestId('timeline-effect-exp-2')).toHaveTextContent(
        '-Rp20.000',
      );
      expect(screen.getByTestId('timeline-running-exp-2')).toHaveTextContent(
        '+Rp30.000',
      );

      expect(screen.getByTestId('timeline-effect-exp-3')).toHaveTextContent(
        '-Rp40.000',
      );
      expect(screen.getByTestId('timeline-running-exp-3')).toHaveTextContent(
        '-Rp10.000',
      );

      // Settlement placeholder is informational only
      expect(
        screen.getByText(/Pelunasan Utang \(Settlement Management\)/i),
      ).toBeInTheDocument();

      // Navigating to expense detail page
      await user.click(screen.getByTestId('timeline-item-exp-1'));
      expect(
        await screen.findByText('Expense Detail Screen'),
      ).toBeInTheDocument();
    });

    it('updates SplitBillPage automatically via WorkspaceRealtimeProvider without extra subscriptions', async () => {
      mockFetchWorkspaceBalance
        .mockResolvedValueOnce(makeBalances(100_000, 50_000, 0, 50_000))
        .mockResolvedValueOnce(makeBalances(100_000, 110_000, 120_000, 110_000));

      mockFetchWorkspaceExpenses
        .mockResolvedValueOnce([
          makeExpense({
            id: 'exp-1',
            title: 'Makan Malam',
            totalAmount: 100_000,
            expenseDate: `${CURRENT_YM}-01`,
            createdAt: `${CURRENT_YM}-01T19:00:00Z`,
            paidByUserId: USER_A,
            shareOwner: 50_000,
            shareMember: 50_000,
          }),
        ])
        .mockResolvedValueOnce([
          makeExpense({
            id: 'exp-1',
            title: 'Makan Malam',
            totalAmount: 100_000,
            expenseDate: `${CURRENT_YM}-01`,
            createdAt: `${CURRENT_YM}-01T19:00:00Z`,
            paidByUserId: USER_A,
            shareOwner: 50_000,
            shareMember: 50_000,
          }),
          makeExpense({
            id: 'exp-2',
            title: 'Belanja Bulanan',
            totalAmount: 120_000,
            expenseDate: `${CURRENT_YM}-02`,
            createdAt: `${CURRENT_YM}-02T10:00:00Z`,
            paidByUserId: USER_B,
            shareOwner: 60_000,
            shareMember: 60_000,
          }),
        ]);

      renderWorkspaceRoute('/split-bill', 'A', { withRealtime: true });

      expect(await screen.findByText('YOU ARE OWED')).toBeInTheDocument();
      expect(mockChannelFn).toHaveBeenCalledTimes(1);

      act(() => {
        channelRegistry[0].subscribeCallbacks[0]('SUBSCRIBED');
        emitRealtimeUpdate('INSERT', 'exp-2', 0);
      });

      await waitFor(() => {
        expect(screen.getByText('YOU OWE')).toBeInTheDocument();
      });
      expect(screen.getByTestId('hero-balance-amount')).toHaveTextContent(
        'Rp10.000',
      );
      expect(
        screen.getByTestId('timeline-item-exp-2'),
      ).toBeInTheDocument();
      expect(mockChannelFn).toHaveBeenCalledTimes(1);
    });
  });

  describe('Cross-User Synchronization Integration (User A & User B)', () => {
    it('syncs balance and monthly overview across User A and User B through INSERT, alternating reversal, edit UPDATE, and soft-delete UPDATE', async () => {
      // Shared simulated backend state
      let serverExpenses: ExpenseWithDetails[] = [];
      let serverBalances: [WorkspaceMemberBalance, WorkspaceMemberBalance] =
        makeBalances(0, 0, 0, 0);

      mockFetchWorkspaceExpenses.mockImplementation(async () => serverExpenses);
      mockFetchWorkspaceBalance.mockImplementation(async () => serverBalances);

      const viewA = renderWorkspaceRoute('/dashboard', 'A', {
        withRealtime: true,
      });
      const viewB = renderWorkspaceRoute('/dashboard', 'B', {
        withRealtime: true,
      });

      // Initially settled
      expect(await within(viewA.container).findByText('ALL SETTLED')).toBeInTheDocument();
      expect(await within(viewB.container).findByText('ALL SETTLED')).toBeInTheDocument();

      act(() => {
        channelRegistry[0].subscribeCallbacks[0]('SUBSCRIBED');
        channelRegistry[1].subscribeCallbacks[0]('SUBSCRIBED');
      });

      // 1 & 2. User A creates expense Rp100.000 -> User B sees YOU OWE Rp50.000
      const exp1 = makeExpense({
        id: 'exp-1',
        title: 'Makan Berdua',
        totalAmount: 100_000,
        expenseDate: `${CURRENT_YM}-05`,
        createdAt: `${CURRENT_YM}-05T10:00:00Z`,
        paidByUserId: USER_A,
        shareOwner: 50_000,
        shareMember: 50_000,
      });
      serverExpenses = [exp1];
      serverBalances = makeBalances(100_000, 50_000, 0, 50_000);

      act(() => {
        emitRealtimeUpdate('INSERT', 'exp-1', 0);
        emitRealtimeUpdate('INSERT', 'exp-1', 1);
      });

      await waitFor(() => {
        expect(
          within(viewA.container).getByText('YOU ARE OWED'),
        ).toBeInTheDocument();
        expect(within(viewB.container).getByText('YOU OWE')).toBeInTheDocument();
      });
      expect(
        within(viewB.container).getByTestId('hero-balance-amount'),
      ).toHaveTextContent('Rp50.000');

      // 3 & 4. User B creates expense Rp120.000 -> reversal: User A now YOU OWE Rp10.000
      const exp2 = makeExpense({
        id: 'exp-2',
        title: 'Groceries',
        totalAmount: 120_000,
        expenseDate: `${CURRENT_YM}-06`,
        createdAt: `${CURRENT_YM}-06T12:00:00Z`,
        paidByUserId: USER_B,
        shareOwner: 60_000,
        shareMember: 60_000,
      });
      serverExpenses = [exp1, exp2];
      serverBalances = makeBalances(100_000, 110_000, 120_000, 110_000);

      act(() => {
        emitRealtimeUpdate('INSERT', 'exp-2', 0);
        emitRealtimeUpdate('INSERT', 'exp-2', 1);
      });

      await waitFor(() => {
        expect(within(viewA.container).getByText('YOU OWE')).toBeInTheDocument();
        expect(
          within(viewB.container).getByText('YOU ARE OWED'),
        ).toBeInTheDocument();
      });
      expect(
        within(viewA.container).getByTestId('hero-balance-amount'),
      ).toHaveTextContent('Rp10.000');

      // 5a. Edit exp-2 to Rp160.000 -> both dashboards update to Rp30.000
      const editedExp2 = makeExpense({
        id: 'exp-2',
        title: 'Groceries',
        totalAmount: 160_000,
        expenseDate: `${CURRENT_YM}-06`,
        createdAt: `${CURRENT_YM}-06T12:00:00Z`,
        paidByUserId: USER_B,
        shareOwner: 80_000,
        shareMember: 80_000,
      });
      serverExpenses = [exp1, editedExp2];
      serverBalances = makeBalances(100_000, 130_000, 160_000, 130_000);

      act(() => {
        emitRealtimeUpdate('UPDATE', 'exp-2', 0);
        emitRealtimeUpdate('UPDATE', 'exp-2', 1);
      });

      await waitFor(() => {
        expect(
          within(viewA.container).getByTestId('hero-balance-amount'),
        ).toHaveTextContent('Rp30.000');
        expect(
          within(viewB.container).getByTestId('hero-balance-amount'),
        ).toHaveTextContent('Rp30.000');
      });

      // 5b. Soft-delete exp-2 -> both dashboards revert to exp-1 only (A owed Rp50.000)
      serverExpenses = [
        exp1,
        {
          ...editedExp2,
          deleted_at: `${CURRENT_YM}-06T13:00:00Z`,
        },
      ];
      serverBalances = makeBalances(100_000, 50_000, 0, 50_000);

      act(() => {
        emitRealtimeUpdate('UPDATE', 'exp-2', 0);
        emitRealtimeUpdate('UPDATE', 'exp-2', 1);
      });

      await waitFor(() => {
        expect(
          within(viewA.container).getByText('YOU ARE OWED'),
        ).toBeInTheDocument();
        expect(within(viewB.container).getByText('YOU OWE')).toBeInTheDocument();
      });
      expect(
        within(viewA.container).getByTestId('monthly-total-spend'),
      ).toHaveTextContent('Rp100.000');
      expect(
        within(viewB.container).getByTestId('monthly-total-spend'),
      ).toHaveTextContent('Rp100.000');
    });
  });

  describe('Stage 2.5C Regression — Settlements Reconciliation, Odd Split, Error Recovery & Workspace Isolation', () => {
    it('renders odd equal split, zero-share custom split, active settlement reconciliation note, and updates via settlements Realtime INSERT/UPDATE', async () => {
      mockFetchWorkspaceBalance
        .mockResolvedValueOnce([
          {
            user_id: USER_A,
            display_name: 'Andi',
            role: 'owner',
            total_paid: 149_999,
            total_shares: 49_999,
            settlements_sent: 0,
            settlements_received: 30_000,
            net_balance: 70_000,
            balance_status: 'creditor',
          },
          {
            user_id: USER_B,
            display_name: 'Budi',
            role: 'member',
            total_paid: 0,
            total_shares: 100_000,
            settlements_sent: 30_000,
            settlements_received: 0,
            net_balance: -70_000,
            balance_status: 'debtor',
          },
        ])
        .mockResolvedValueOnce([
          {
            user_id: USER_A,
            display_name: 'Andi',
            role: 'owner',
            total_paid: 149_999,
            total_shares: 49_999,
            settlements_sent: 0,
            settlements_received: 100_000,
            net_balance: 0,
            balance_status: 'settled',
          },
          {
            user_id: USER_B,
            display_name: 'Budi',
            role: 'member',
            total_paid: 0,
            total_shares: 100_000,
            settlements_sent: 100_000,
            settlements_received: 0,
            net_balance: 0,
            balance_status: 'settled',
          },
        ]);

      const splitExpenses: ExpenseWithDetails[] = [
        makeExpense({
          id: 'exp-odd',
          title: 'Belanja Ganjil',
          totalAmount: 99_999,
          expenseDate: `${CURRENT_YM}-01`,
          createdAt: `${CURRENT_YM}-01T10:00:00Z`,
          paidByUserId: USER_A,
          shareOwner: 49_999,
          shareMember: 50_000,
          splitMode: 'equal',
        }),
        makeExpense({
          id: 'exp-zero-share',
          title: 'Titip Budi Penuh',
          totalAmount: 50_000,
          expenseDate: `${CURRENT_YM}-02`,
          createdAt: `${CURRENT_YM}-02T10:00:00Z`,
          paidByUserId: USER_A,
          shareOwner: 0,
          shareMember: 50_000,
          splitMode: 'custom',
        }),
      ];
      mockFetchWorkspaceExpenses.mockResolvedValue(splitExpenses);

      renderWorkspaceRoute('/split-bill', 'A', { withRealtime: true });

      expect(await screen.findByText('YOU ARE OWED')).toBeInTheDocument();
      expect(screen.getByTestId('hero-balance-amount')).toHaveTextContent(
        'Rp70.000',
      );
      expect(
        screen.getByText(/Porsi Andi: Rp49\.999 • Porsi Budi: Rp50\.000/),
      ).toBeInTheDocument();
      expect(
        screen.getByText(/Porsi Andi: Rp0 • Porsi Budi: Rp50\.000/),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Catatan Rekonsiliasi Settlement Aktif'),
      ).toBeInTheDocument();

      // Emit settlements INSERT Realtime event reaching full settlement
      const settleInsert = channelRegistry[0].onFilters.find(
        (f) =>
          f.filterConfig.table === 'settlements' &&
          f.filterConfig.event === 'INSERT',
      );
      expect(settleInsert).toBeDefined();

      act(() => {
        channelRegistry[0].subscribeCallbacks[0]('SUBSCRIBED');
        settleInsert?.handler({
          eventType: 'INSERT',
          schema: 'public',
          table: 'settlements',
          new: { id: 'settle-full', space_id: SPACE_ID, status: 'active' },
          old: {},
        });
      });

      await waitFor(() => {
        expect(screen.getByText('ALL SETTLED')).toBeInTheDocument();
      });
      expect(screen.getByTestId('hero-balance-amount')).toHaveTextContent(
        'Rp0',
      );
    });

    it('renders SplitBillPage empty and error retry states without leaking stale Rp0 and isolates Space A from Space B', async () => {
      const user = userEvent.setup();

      mockFetchWorkspaceBalance
        .mockRejectedValueOnce(new Error('Saldo gagal dimuat.'))
        .mockResolvedValueOnce(makeBalances(0, 0, 0, 0));
      mockFetchWorkspaceExpenses
        .mockRejectedValueOnce(new Error('Timeline gagal dimuat.'))
        .mockResolvedValueOnce([]);

      const firstView = renderWorkspaceRoute('/split-bill', 'A');

      expect(
        await screen.findByTestId('member-balance-error'),
      ).toBeInTheDocument();
      expect(screen.getByTestId('timeline-error')).toBeInTheDocument();
      expect(screen.getAllByText('Saldo gagal dimuat.')).toHaveLength(2);
      expect(screen.getByText('Timeline gagal dimuat.')).toBeInTheDocument();

      await user.click(
        within(screen.getByTestId('balance-hero-error')).getByRole('button', {
          name: /Coba Lagi/i,
        }),
      );
      await user.click(
        within(screen.getByTestId('timeline-error')).getByRole('button', {
          name: /Coba Lagi/i,
        }),
      );

      expect(
        await screen.findByText('Belum ada kontribusi pengeluaran'),
      ).toBeInTheDocument();
      expect(screen.getByText('ALL SETTLED')).toBeInTheDocument();
      firstView.unmount();

      // Workspace B isolation: pre-seeded Space A data never leaks into Space B SplitBillPage
      const spaceBId = '99999999-9999-4999-8999-999999999999';
      const workspaceB: WorkspaceContextData = {
        ...makeWorkspace('A'),
        space: {
          ...makeWorkspace('A').space,
          id: spaceBId,
          name: 'Workspace B',
        },
      };

      const isolatedClient = new QueryClient({
        defaultOptions: { queries: { retry: false } },
      });
      isolatedClient.setQueryData(
        ['net-balance', SPACE_ID],
        makeBalances(500_000, 250_000, 0, 250_000),
      );
      isolatedClient.setQueryData(['expenses', SPACE_ID], [
        makeExpense({
          id: 'exp-space-a-only',
          title: 'Transaksi Rahasia Space A',
          totalAmount: 500_000,
          expenseDate: `${CURRENT_YM}-04`,
          createdAt: `${CURRENT_YM}-04T10:00:00Z`,
          paidByUserId: USER_A,
          shareOwner: 250_000,
          shareMember: 250_000,
        }),
      ]);

      mockFetchWorkspaceBalance.mockResolvedValueOnce(makeBalances(0, 0, 0, 0));
      mockFetchWorkspaceExpenses.mockResolvedValueOnce([]);

      render(
        <QueryClientProvider client={isolatedClient}>
          <ToastProvider>
            <AuthContext.Provider
              value={{
                session: { access_token: 'tok' } as never,
                user: { id: USER_A, email: 'andi@example.com' } as never,
                isLoading: false,
                isPasswordRecovery: false,
                clearPasswordRecovery: vi.fn(),
                signOut: vi.fn().mockResolvedValue(undefined),
              }}
            >
              <MemoryRouter initialEntries={['/split-bill']}>
                <Routes>
                  <Route element={<Outlet context={workspaceB} />}>
                    <Route path="/split-bill" element={<SplitBillPage />} />
                  </Route>
                </Routes>
              </MemoryRouter>
            </AuthContext.Provider>
          </ToastProvider>
        </QueryClientProvider>,
      );

      expect(await screen.findByText('ALL SETTLED')).toBeInTheDocument();
      expect(screen.getByTestId('hero-balance-amount')).toHaveTextContent(
        'Rp0',
      );
      expect(
        screen.queryByText('Transaksi Rahasia Space A'),
      ).not.toBeInTheDocument();
      expect(mockFetchWorkspaceBalance).toHaveBeenLastCalledWith(spaceBId);
      expect(mockFetchWorkspaceExpenses).toHaveBeenLastCalledWith(spaceBId);
    });
  });
});
