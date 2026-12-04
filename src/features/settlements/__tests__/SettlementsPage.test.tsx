import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/features/auth/AuthProvider';
import { ToastProvider } from '@/components/ui/Toast';
import { DashboardPage } from '@/features/split-bill/DashboardPage';
import { WorkspaceRealtimeProvider } from '@/features/split-bill/WorkspaceRealtimeProvider';
import type { SettlementRow } from '@/types/database';
import type {
  WorkspaceContextData,
  WorkspaceMemberBalance,
} from '@/types/domain';
import {
  SettlementServiceError,
  createSettlement,
  fetchSettlements,
  reverseSettlement,
} from '../settlementService';
import { SettlementsPage } from '../SettlementsPage';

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

vi.mock('@/features/split-bill/balanceService', () => ({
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

vi.mock('../settlementService', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../settlementService')>();
  return {
    ...actual,
    fetchSettlements: vi.fn(),
    createSettlement: vi.fn(),
    reverseSettlement: vi.fn(),
  };
});

const mockFetchSettlements = vi.mocked(fetchSettlements);
const mockCreateSettlement = vi.mocked(createSettlement);
const mockReverseSettlement = vi.mocked(reverseSettlement);

const SPACE_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_SPACE_ID = '99999999-9999-4999-8999-999999999999';
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

function makeWorkspace(
  currentUser: 'A' | 'B' = 'B',
  spaceId = SPACE_ID,
): WorkspaceContextData {
  const owner = {
    id: 'm1',
    space_id: spaceId,
    user_id: USER_A,
    role: 'owner' as const,
    joined_at: '2026-12-01T00:00:00Z',
    display_name: 'Andi',
  };
  const member = {
    id: 'm2',
    space_id: spaceId,
    user_id: USER_B,
    role: 'member' as const,
    joined_at: '2026-12-01T01:00:00Z',
    display_name: 'Budi',
  };

  return {
    space: {
      id: spaceId,
      name: 'Rumah Kita',
      currency: 'IDR',
      created_by: USER_A,
      created_at: '2026-12-01T00:00:00Z',
    },
    members: [owner, member],
    currentUserMember: currentUser === 'A' ? owner : member,
    partnerMember: currentUser === 'A' ? member : owner,
    isReady: true,
  };
}

function makeBalances(
  ownerNet: number,
  sentByMember = 0,
): [WorkspaceMemberBalance, WorkspaceMemberBalance] {
  return [
    {
      user_id: USER_A,
      display_name: 'Andi',
      role: 'owner',
      total_paid: 100_000,
      total_shares: 50_000,
      settlements_sent: 0,
      settlements_received: sentByMember,
      net_balance: ownerNet,
      balance_status:
        ownerNet > 0 ? 'creditor' : ownerNet < 0 ? 'debtor' : 'settled',
    },
    {
      user_id: USER_B,
      display_name: 'Budi',
      role: 'member',
      total_paid: 0,
      total_shares: 50_000,
      settlements_sent: sentByMember,
      settlements_received: 0,
      net_balance: -ownerNet,
      balance_status:
        -ownerNet > 0 ? 'creditor' : -ownerNet < 0 ? 'debtor' : 'settled',
    },
  ];
}

function makeSettlement(overrides: Partial<SettlementRow> = {}): SettlementRow {
  return {
    id: 'settle-1',
    space_id: SPACE_ID,
    from_user_id: USER_B,
    to_user_id: USER_A,
    amount: 20_000,
    settled_at: '2026-12-02T12:00:00+07:00',
    note: 'Cicilan 1',
    status: 'active',
    client_request_id: 'req-1',
    created_by: USER_B,
    created_at: '2026-12-02T12:00:05+07:00',
    reversed_at: null,
    reversed_by: null,
    reversal_reason: null,
    ...overrides,
  };
}

function renderSettlementsApp(
  initialRoute = '/settlements',
  currentUser: 'A' | 'B' = 'B',
  options?: { withRealtime?: boolean; spaceId?: string },
) {
  const targetSpaceId = options?.spaceId ?? SPACE_ID;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const workspace = makeWorkspace(currentUser, targetSpaceId);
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

  const outlet = options?.withRealtime ? (
    <WorkspaceRealtimeProvider spaceId={targetSpaceId} debounceMs={10}>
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
                <Route element={outlet}>
                  <Route path="/settlements" element={<SettlementsPage />} />
                  <Route path="/dashboard" element={<DashboardPage />} />
                </Route>
              </Routes>
            </MemoryRouter>
          </AuthContext.Provider>
        </ToastProvider>
      </QueryClientProvider>,
    ),
  };
}

function emitSettlementRealtime(
  eventType: 'INSERT' | 'UPDATE',
  payloadRow: Partial<SettlementRow>,
  channelIndex = 0,
) {
  const record = channelRegistry[channelIndex];
  const listener = record.onFilters.find(
    (f) =>
      f.filterConfig.table === 'settlements' &&
      f.filterConfig.event === eventType,
  );
  if (!listener) {
    throw new Error(`Missing settlements ${eventType} listener`);
  }
  listener.handler({
    eventType,
    schema: 'public',
    table: 'settlements',
    new: { space_id: SPACE_ID, ...payloadRow },
    old: eventType === 'UPDATE' ? { space_id: SPACE_ID, ...payloadRow } : {},
  });
}

describe('Phase 4 Stage 4D — Settlements UI, Realtime & Cross-User Integration', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchWorkspaceBalance.mockReset();
    mockFetchSettlements.mockReset();
    mockCreateSettlement.mockReset();
    mockReverseSettlement.mockReset();
    mockFetchWorkspaceExpenses.mockReset();
    window.sessionStorage.clear();
    channelRegistry.length = 0;
    mockFetchWorkspaceExpenses.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('supports partial settlement with debt preview, overpayment validation, and live balance update', async () => {
    const user = userEvent.setup();
    let serverRows: SettlementRow[] = [];
    let serverBalances = makeBalances(50_000, 0);

    mockFetchSettlements.mockImplementation(async () => serverRows);
    mockFetchWorkspaceBalance.mockImplementation(async () => serverBalances);
    mockCreateSettlement.mockImplementation(async (input) => {
      const created = makeSettlement({
        amount: input.amount,
        client_request_id: input.client_request_id,
        note: input.note ?? null,
      });
      serverRows = [created];
      serverBalances = makeBalances(30_000, 20_000);
      return created;
    });

    renderSettlementsApp('/settlements', 'B');

    expect(await screen.findByText('YOU OWE')).toBeInTheDocument();
    expect(screen.getByTestId('settlement-outstanding-debt')).toHaveTextContent(
      'Rp50.000',
    );

    const amountField = screen.getByLabelText(/Nominal Pelunasan/i);
    // Rejects overpayment live
    await user.type(amountField, '60000');
    expect(
      screen.getByText(/tidak boleh melebihi utang berjalan/i),
    ).toBeInTheDocument();

    // Valid partial payment Rp20.000
    await user.clear(amountField);
    await user.type(amountField, '20000');
    expect(screen.getByTestId('settlement-remaining-preview')).toHaveTextContent(
      /Partial Settlement/i,
    );
    expect(screen.getByTestId('settlement-remaining-preview')).toHaveTextContent(
      'Rp30.000',
    );

    await user.type(screen.getByLabelText(/Catatan/i), 'Transfer BCA');
    await user.click(screen.getByRole('button', { name: /Catat Pembayaran/i }));

    expect(
      await screen.findByText('Konfirmasi Pembayaran Settlement'),
    ).toBeInTheDocument();
    await user.click(
      screen.getByRole('button', { name: /Konfirmasi & Simpan/i }),
    );

    await waitFor(() => {
      expect(screen.getByTestId('hero-balance-amount')).toHaveTextContent(
        'Rp30.000',
      );
    });
    expect(screen.getByText('Partially Paid')).toBeInTheDocument();
    expect(screen.getByTestId('settlement-history-list')).toHaveTextContent(
      'Rp20.000',
    );
  });

  it('supports full settlement via shortcut button and reaches ALL SETTLED', async () => {
    const user = userEvent.setup();
    let serverRows: SettlementRow[] = [];
    let serverBalances = makeBalances(50_000, 0);

    mockFetchSettlements.mockImplementation(async () => serverRows);
    mockFetchWorkspaceBalance.mockImplementation(async () => serverBalances);
    mockCreateSettlement.mockImplementation(async (input) => {
      const created = makeSettlement({
        id: 'settle-full',
        amount: input.amount,
        client_request_id: input.client_request_id,
      });
      serverRows = [created];
      serverBalances = makeBalances(0, 50_000);
      return created;
    });

    renderSettlementsApp('/settlements', 'B');

    const fullBtn = await screen.findByRole('button', {
      name: /Lunasi Penuh/i,
    });
    await user.click(fullBtn);

    expect(screen.getByTestId('settlement-remaining-preview')).toHaveTextContent(
      /Full Settlement/i,
    );
    expect(screen.getByTestId('settlement-remaining-preview')).toHaveTextContent(
      'Rp0',
    );

    await user.click(screen.getByRole('button', { name: /Catat Pembayaran/i }));
    await user.click(
      await screen.findByRole('button', { name: /Konfirmasi & Simpan/i }),
    );

    await waitFor(() => {
      expect(screen.getByText('ALL SETTLED')).toBeInTheDocument();
    });
    expect(
      screen.getByTestId('settlement-already-settled'),
    ).toBeInTheDocument();
  });

  it('reverses an active settlement with mandatory non-whitespace reason and restores debt', async () => {
    const user = userEvent.setup();
    const activeRow = makeSettlement({ id: 'settle-rev', amount: 50_000 });
    let serverRows: SettlementRow[] = [activeRow];
    let serverBalances = makeBalances(0, 50_000);

    mockFetchSettlements.mockImplementation(async () => serverRows);
    mockFetchWorkspaceBalance.mockImplementation(async () => serverBalances);
    mockReverseSettlement.mockImplementation(async (input) => {
      const reversed = makeSettlement({
        ...activeRow,
        status: 'reversed',
        reversed_at: '2026-12-02T13:00:00+07:00',
        reversed_by: USER_A,
        reversal_reason: input.reason,
      });
      serverRows = [reversed];
      serverBalances = makeBalances(50_000, 0);
      return reversed;
    });

    renderSettlementsApp('/settlements', 'A');

    await user.click(await screen.findByRole('button', { name: /Batalkan/i }));

    const confirmRevBtn = screen.getByRole('button', {
      name: /Konfirmasi Reversal/i,
    });
    expect(confirmRevBtn).toBeDisabled();

    // Whitespace-only must keep button disabled
    await user.type(screen.getByLabelText(/Alasan Pembatalan/i), '   ');
    expect(confirmRevBtn).toBeDisabled();

    await user.clear(screen.getByLabelText(/Alasan Pembatalan/i));
    await user.type(
      screen.getByLabelText(/Alasan Pembatalan/i),
      'Salah nominal transfer',
    );
    expect(confirmRevBtn).toBeEnabled();

    await user.click(confirmRevBtn);

    await waitFor(() => {
      expect(screen.getByText('YOU ARE OWED')).toBeInTheDocument();
    });
    expect(screen.getByTestId('hero-balance-amount')).toHaveTextContent(
      'Rp50.000',
    );
    expect(screen.getByText('Reversed')).toBeInTheDocument();
    expect(screen.getByText(/Salah nominal transfer/)).toBeInTheDocument();
  });

  it('prevents double submission while create request is in-flight', async () => {
    const user = userEvent.setup();
    let resolveRpc!: (val: SettlementRow) => void;

    mockFetchSettlements.mockResolvedValue([]);
    mockFetchWorkspaceBalance.mockResolvedValue(makeBalances(50_000, 0));
    mockCreateSettlement.mockImplementation(
      () =>
        new Promise<SettlementRow>((resolve) => {
          resolveRpc = resolve;
        }),
    );

    renderSettlementsApp('/settlements', 'B');

    await user.click(
      await screen.findByRole('button', { name: /Lunasi Penuh/i }),
    );
    await user.click(screen.getByRole('button', { name: /Catat Pembayaran/i }));

    const confirmBtn = await screen.findByRole('button', {
      name: /Konfirmasi & Simpan/i,
    });
    await user.click(confirmBtn);
    await user.click(confirmBtn);

    expect(mockCreateSettlement).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveRpc(makeSettlement({ amount: 50_000 }));
    });
  });

  it('handles idempotent retry after dropped response and browser refresh without duplicating payment', async () => {
    const user = userEvent.setup();
    const committedRow = makeSettlement({
      id: 'settle-dropped',
      amount: 20_000,
    });
    let serverRows: SettlementRow[] = [];
    let serverBalances = makeBalances(50_000, 0);

    mockFetchSettlements.mockImplementation(async () => serverRows);
    mockFetchWorkspaceBalance.mockImplementation(async () => serverBalances);
    mockCreateSettlement.mockImplementationOnce(async (input) => {
      // Server actually saved it before network response dropped
      serverRows = [
        { ...committedRow, client_request_id: input.client_request_id },
      ];
      serverBalances = makeBalances(30_000, 20_000);
      throw new SettlementServiceError(
        'Gagal terhubung ke server.',
        'NETWORK_ERROR',
      );
    });

    const view1 = renderSettlementsApp('/settlements', 'B');

    await user.type(
      await screen.findByLabelText(/Nominal Pelunasan/i),
      '20000',
    );
    await user.click(screen.getByRole('button', { name: /Catat Pembayaran/i }));
    await user.click(
      await screen.findByRole('button', { name: /Konfirmasi & Simpan/i }),
    );

    expect(
      await screen.findByText(/Gagal terhubung ke server/i),
    ).toBeInTheDocument();
    const sentReqId = mockCreateSettlement.mock.calls[0][0].client_request_id;

    // Retry while modal is still open (reconciles directly from server, no duplicate RPC insert)
    await user.click(screen.getByRole('button', { name: /Coba Lagi/i }));

    await waitFor(() => {
      expect(
        screen.getByText(/Transaksi settlement sudah tercatat sebelumnya/i),
      ).toBeInTheDocument();
    });
    expect(mockCreateSettlement).toHaveBeenCalledTimes(1);
    expect(serverRows[0].client_request_id).toBe(sentReqId);

    // Simulate browser refresh: new QueryClient & remount renders exact persisted state
    view1.unmount();
    renderSettlementsApp('/settlements', 'B');

    expect(await screen.findByTestId('hero-balance-amount')).toHaveTextContent(
      'Rp30.000',
    );
    expect(screen.getByTestId('settlement-history-list')).toHaveTextContent(
      'Rp20.000',
    );
  });

  it('displays clear warning instead of success when replaying a reversed settlement', async () => {
    const user = userEvent.setup();
    mockFetchSettlements.mockResolvedValue([]);
    mockFetchWorkspaceBalance.mockResolvedValue(makeBalances(50_000, 0));
    mockCreateSettlement.mockRejectedValueOnce(
      new SettlementServiceError(
        'Transaksi settlement untuk permintaan ini sebelumnya telah dibatalkan (reversed).',
        'REPLAYED_REVERSED_SETTLEMENT',
      ),
    );

    renderSettlementsApp('/settlements', 'B');

    await user.type(
      await screen.findByLabelText(/Nominal Pelunasan/i),
      '20000',
    );
    await user.click(screen.getByRole('button', { name: /Catat Pembayaran/i }));
    await user.click(
      await screen.findByRole('button', { name: /Konfirmasi & Simpan/i }),
    );

    expect(
      await screen.findByText(/sebelumnya telah dibatalkan \(reversed\)/i),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Settlement berhasil dicatat.'),
    ).not.toBeInTheDocument();
  });

  it('syncs User A and User B via Realtime INSERT and UPDATE reversal across Settlements and Dashboard', async () => {
    let serverRows: SettlementRow[] = [];
    let serverBalances = makeBalances(50_000, 0);

    mockFetchSettlements.mockImplementation(async () => serverRows);
    mockFetchWorkspaceBalance.mockImplementation(async () => serverBalances);

    const viewA = renderSettlementsApp('/dashboard', 'A', {
      withRealtime: true,
    });
    const viewB = renderSettlementsApp('/settlements', 'B', {
      withRealtime: true,
    });

    expect(
      await within(viewA.container).findByText('YOU ARE OWED'),
    ).toBeInTheDocument();
    expect(await within(viewB.container).findByText('YOU OWE')).toBeInTheDocument();

    act(() => {
      channelRegistry[0].subscribeCallbacks[0]('SUBSCRIBED');
      channelRegistry[1].subscribeCallbacks[0]('SUBSCRIBED');
    });

    // 1. User B creates Rp50.000 settlement -> Realtime INSERT updates both User A Dashboard & User B Settlements
    const created = makeSettlement({ id: 's-sync', amount: 50_000 });
    serverRows = [created];
    serverBalances = makeBalances(0, 50_000);

    act(() => {
      emitSettlementRealtime('INSERT', created, 0);
      emitSettlementRealtime('INSERT', created, 1);
    });

    await waitFor(() => {
      expect(
        within(viewA.container).getByText('ALL SETTLED'),
      ).toBeInTheDocument();
      expect(
        within(viewB.container).getByText('ALL SETTLED'),
      ).toBeInTheDocument();
    });

    // 2. User A reverses settlement -> Realtime UPDATE updates both accounts back to Rp50.000
    const reversed = makeSettlement({
      ...created,
      status: 'reversed',
      reversed_at: '2026-12-02T14:00:00+07:00',
      reversed_by: USER_A,
      reversal_reason: 'Dana belum masuk',
    });
    serverRows = [reversed];
    serverBalances = makeBalances(50_000, 0);

    act(() => {
      emitSettlementRealtime('UPDATE', reversed, 0);
      emitSettlementRealtime('UPDATE', reversed, 1);
    });

    await waitFor(() => {
      expect(
        within(viewA.container).getByText('YOU ARE OWED'),
      ).toBeInTheDocument();
      expect(within(viewB.container).getByText('YOU OWE')).toBeInTheDocument();
    });
    expect(
      within(viewB.container).getByText(/Dana belum masuk/),
    ).toBeInTheDocument();

    // Workspace isolation guard: foreign space event must not alter active workspace
    act(() => {
      emitSettlementRealtime(
        'INSERT',
        { id: 'foreign', space_id: OTHER_SPACE_ID },
        0,
      );
    });
    expect(
      within(viewA.container).getByTestId('hero-balance-amount'),
    ).toHaveTextContent('Rp50.000');
  });

  it('activates fallback polling when CHANNEL_ERROR occurs and refreshes settlements upon reconnect', async () => {
    vi.useFakeTimers();

    const activeRow = makeSettlement({ id: 's-reconnect', amount: 25_000 });
    mockFetchSettlements
      .mockResolvedValueOnce([])
      .mockResolvedValueOnce([activeRow])
      .mockResolvedValueOnce([activeRow]);
    mockFetchWorkspaceBalance
      .mockResolvedValueOnce(makeBalances(50_000, 0))
      .mockResolvedValueOnce(makeBalances(25_000, 25_000))
      .mockResolvedValueOnce(makeBalances(25_000, 25_000));

    renderSettlementsApp('/settlements', 'B', { withRealtime: true });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(screen.getByTestId('hero-balance-amount')).toHaveTextContent(
      'Rp50.000',
    );

    act(() => {
      channelRegistry[0].subscribeCallbacks[0]('SUBSCRIBED');
      channelRegistry[0].subscribeCallbacks[0]('CHANNEL_ERROR');
    });

    // Fallback polling (15s) or reconnect triggers updated data
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(channelRegistry).toHaveLength(2);

    await act(async () => {
      channelRegistry[1].subscribeCallbacks[0]('SUBSCRIBED');
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(screen.getByTestId('hero-balance-amount')).toHaveTextContent(
      'Rp25.000',
    );
    expect(screen.getByTestId('settlement-history-list')).toHaveTextContent(
      'Rp25.000',
    );
  });

  it('renders loading skeletons and empty history state cleanly once initial queries resolve', async () => {
    let resolveBalance!: (val: WorkspaceMemberBalance[]) => void;
    let resolveHistory!: (val: SettlementRow[]) => void;

    mockFetchWorkspaceBalance.mockImplementationOnce(
      () =>
        new Promise<WorkspaceMemberBalance[]>((resolve) => {
          resolveBalance = resolve;
        }),
    );
    mockFetchSettlements.mockImplementationOnce(
      () =>
        new Promise<SettlementRow[]>((resolve) => {
          resolveHistory = resolve;
        }),
    );

    renderSettlementsApp('/settlements', 'B');

    expect(screen.getByTestId('settlement-form-loading')).toBeInTheDocument();
    expect(screen.getByTestId('settlement-history-loading')).toBeInTheDocument();

    await waitFor(() => {
      expect(resolveBalance).toBeTypeOf('function');
      expect(resolveHistory).toBeTypeOf('function');
    });

    await act(async () => {
      resolveBalance(makeBalances(50_000, 0));
      resolveHistory([]);
    });

    await waitFor(() => {
      expect(
        screen.getByText('Belum ada riwayat settlement'),
      ).toBeInTheDocument();
    });
    expect(
      screen.getByTestId('settlement-outstanding-debt'),
    ).toBeInTheDocument();
  });

  it('displays error banners when balance or history queries fail and recovers on retry click', async () => {
    const user = userEvent.setup();

    mockFetchWorkspaceBalance
      .mockRejectedValueOnce(new Error('Saldo server sementara gagal'))
      .mockResolvedValueOnce(makeBalances(40_000, 0));
    mockFetchSettlements
      .mockRejectedValueOnce(new Error('Riwayat server timeout'))
      .mockResolvedValueOnce([]);

    renderSettlementsApp('/settlements', 'B');

    const formErr = await screen.findByTestId('settlement-form-error');
    expect(formErr).toHaveTextContent('Saldo server sementara gagal');
    const historyErr = await screen.findByTestId('settlement-history-error');
    expect(historyErr).toHaveTextContent('Riwayat server timeout');

    await user.click(
      within(formErr).getByRole('button', { name: /Coba Lagi/i }),
    );
    await user.click(
      within(historyErr).getByRole('button', { name: /Coba Lagi/i }),
    );

    await waitFor(() => {
      expect(
        screen.getByTestId('settlement-outstanding-debt'),
      ).toBeInTheDocument();
      expect(
        screen.getByText('Belum ada riwayat settlement'),
      ).toBeInTheDocument();
    });
  });

  it('locks duplicate reversal submission while in-flight and shows reversal RPC error inside modal without closing', async () => {
    const user = userEvent.setup();
    const activeRow = makeSettlement({
      id: 'settle-rev-lock',
      amount: 20_000,
    });

    mockFetchWorkspaceBalance.mockResolvedValue(makeBalances(30_000, 20_000));
    mockFetchSettlements.mockResolvedValue([activeRow]);

    let rejectPending!: (err: Error) => void;
    mockReverseSettlement.mockImplementationOnce(
      () =>
        new Promise<SettlementRow>((_, reject) => {
          rejectPending = reject;
        }),
    );

    renderSettlementsApp('/settlements', 'B');

    await screen.findByTestId('settlement-item-settle-rev-lock');
    await user.click(screen.getByRole('button', { name: /Batalkan/i }));

    const dialog = screen.getByRole('dialog');
    await user.type(
      within(dialog).getByLabelText(/Alasan Pembatalan/i),
      'Salah nominal transfer',
    );

    const confirmBtn = within(dialog).getByRole('button', {
      name: /Konfirmasi Reversal/i,
    });
    await user.click(confirmBtn);
    expect(confirmBtn).toBeDisabled();
    await user.click(confirmBtn);
    expect(mockReverseSettlement).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectPending(
        new SettlementServiceError(
          'Settlement ini sudah pernah dibatalkan sebelumnya.',
          'ALREADY_REVERSED',
        ),
      );
    });

    const alert = await within(screen.getByRole('dialog')).findByRole('alert');
    expect(alert).toHaveTextContent(
      'Settlement ini sudah pernah dibatalkan sebelumnya.',
    );
    expect(screen.getByRole('dialog')).toBeInTheDocument();
  });

  it('isolates settlements and debt balances across workspaces without cross-space data leakage', async () => {
    const spaceBRow = makeSettlement({
      id: 'settle-other-space',
      space_id: OTHER_SPACE_ID,
      amount: 75_000,
      note: 'Transfer workspace B',
    });

    mockFetchWorkspaceBalance.mockImplementation(async (spaceId: string) =>
      spaceId === OTHER_SPACE_ID ? makeBalances(75_000, 0) : makeBalances(0, 0),
    );
    mockFetchSettlements.mockImplementation(async (spaceId: string) =>
      spaceId === OTHER_SPACE_ID ? [spaceBRow] : [],
    );

    const firstRender = renderSettlementsApp('/settlements', 'B', {
      spaceId: SPACE_ID,
    });
    expect(
      await screen.findByTestId('settlement-already-settled'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Belum ada riwayat settlement'),
    ).toBeInTheDocument();
    firstRender.unmount();

    renderSettlementsApp('/settlements', 'B', { spaceId: OTHER_SPACE_ID });
    expect(
      await screen.findByTestId('settlement-item-settle-other-space'),
    ).toBeInTheDocument();
    expect(screen.getByText('Transfer workspace B')).toBeInTheDocument();
    expect(screen.queryByTestId('settlement-already-settled')).toBeNull();
  });

  it('handles Number.MAX_SAFE_INTEGER full settlement shortcut cleanly and rejects unsafe integers above MAX_SAFE_INTEGER in UI', async () => {
    const user = userEvent.setup();
    const maxSafe = Number.MAX_SAFE_INTEGER;

    mockFetchWorkspaceBalance.mockResolvedValue(makeBalances(maxSafe, 0));
    mockFetchSettlements.mockResolvedValue([]);
    mockCreateSettlement.mockImplementation(async (input) =>
      makeSettlement({
        id: 'settle-max-ui',
        amount: input.amount,
        client_request_id: input.client_request_id,
      }),
    );

    renderSettlementsApp('/settlements', 'B');

    const fullBtn = await screen.findByRole('button', {
      name: /Lunasi Penuh/i,
    });

    const amountInput = screen.getByLabelText(/Nominal Pelunasan/i);
    await user.type(amountInput, '9007199254740992');
    expect(amountInput).toHaveValue('');

    await user.click(
      screen.getByRole('button', { name: /Catat Pembayaran/i }),
    );
    expect(
      await screen.findByText(
        'Nominal settlement wajib diisi dengan bilangan bulat Rupiah.',
      ),
    ).toBeInTheDocument();

    await user.click(fullBtn);
    const preview = await screen.findByTestId('settlement-remaining-preview');
    expect(preview).toHaveTextContent('Full Settlement');
    expect(preview).toHaveTextContent('Rp0');

    await user.click(
      screen.getByRole('button', { name: /Catat Pembayaran/i }),
    );
    const dialog = screen.getByRole('dialog');
    await user.click(
      within(dialog).getByRole('button', { name: /Konfirmasi & Simpan/i }),
    );

    await waitFor(() => {
      expect(mockCreateSettlement).toHaveBeenCalledTimes(1);
    });
    expect(mockCreateSettlement.mock.calls[0][0].amount).toBe(maxSafe);
  });
});
