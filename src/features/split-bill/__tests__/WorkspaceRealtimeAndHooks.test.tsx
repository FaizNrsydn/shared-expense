import { StrictMode, type ReactNode } from 'react';
import { act, render, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/features/auth/AuthProvider';
import {
  useCreateExpense,
  useExpenses,
  useSoftDeleteExpense,
  useUpdateExpense,
} from '@/features/expenses/useExpenses';
import type { WorkspaceMemberBalance } from '@/types/domain';
import {
  WORKSPACE_REALTIME_TABLES,
  WorkspaceRealtimeProvider,
  useWorkspaceRealtimeStatus,
} from '../WorkspaceRealtimeProvider';
import {
  getNetBalanceQueryKey,
  useNetBalance,
} from '../useNetBalance';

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
  mockCreateExpense,
  mockUpdateExpense,
  mockSoftDeleteExpense,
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
    mockCreateExpense: vi.fn(),
    mockUpdateExpense: vi.fn(),
    mockSoftDeleteExpense: vi.fn(),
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
  createExpense: (...args: unknown[]) => mockCreateExpense(...args),
  updateExpense: (...args: unknown[]) => mockUpdateExpense(...args),
  softDeleteExpense: (...args: unknown[]) => mockSoftDeleteExpense(...args),
}));

const SPACE_A = '11111111-1111-4111-8111-111111111111';
const SPACE_B = '22222222-2222-4222-8222-222222222222';
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function makeBalanceTuple(amount: number): [
  WorkspaceMemberBalance,
  WorkspaceMemberBalance,
] {
  return [
    {
      user_id: USER_A,
      display_name: 'Andi',
      role: 'owner',
      total_paid: amount * 2,
      total_shares: amount,
      settlements_sent: 0,
      settlements_received: 0,
      net_balance: amount,
      balance_status: amount > 0 ? 'creditor' : 'settled',
    },
    {
      user_id: USER_B,
      display_name: 'Budi',
      role: 'member',
      total_paid: 0,
      total_shares: amount,
      settlements_sent: 0,
      settlements_received: 0,
      net_balance: -amount,
      balance_status: amount > 0 ? 'debtor' : 'settled',
    },
  ];
}

function createAuthValue(userId: string | null = USER_A): AuthContextValue {
  return {
    session: userId ? ({ access_token: 'tok' } as never) : null,
    user: userId ? ({ id: userId, email: 'user@example.com' } as never) : null,
    isLoading: false,
    isPasswordRecovery: false,
    clearPasswordRecovery: vi.fn(),
    signOut: vi.fn().mockResolvedValue(undefined),
  };
}

function createTestQueryClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
}

function emitExpenseChange(
  record: MockChannelRecord,
  eventType: 'INSERT' | 'UPDATE',
  spaceId: string,
  expenseId = 'exp-1',
  options?: {
    oldDeletedAt?: string | null;
    newDeletedAt?: string | null;
  },
) {
  const expenseListener = record.onFilters.find(
    (entry) =>
      entry.filterConfig.table === 'expenses' &&
      entry.filterConfig.event === eventType,
  );
  if (!expenseListener) {
    throw new Error(`No expenses ${eventType} listener registered on channel`);
  }
  expenseListener.handler({
    eventType,
    schema: 'public',
    table: 'expenses',
    new: {
      id: expenseId,
      space_id: spaceId,
      deleted_at: options?.newDeletedAt ?? null,
    },
    old:
      eventType === 'INSERT'
        ? {}
        : {
            id: expenseId,
            space_id: spaceId,
            deleted_at: options?.oldDeletedAt ?? null,
          },
  });
}

describe('Phase 3 Stage 3B — WorkspaceRealtimeProvider & useNetBalance', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    channelRegistry.length = 0;
    mockFetchWorkspaceBalance.mockResolvedValue(makeBalanceTuple(50_000));
    mockFetchWorkspaceExpenses.mockResolvedValue([]);
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('subscribes to public.expenses and public.settlements (INSERT & UPDATE) filtered by active space_id', () => {
    expect(WORKSPACE_REALTIME_TABLES.settlements.enabled).toBe(true);

    const client = createTestQueryClient();
    const authValue = createAuthValue(USER_A);

    function StatusProbe() {
      const realtime = useWorkspaceRealtimeStatus();
      return (
        <div>
          <span data-testid="status">{realtime.status}</span>
          <span data-testid="connected">{String(realtime.isRealtimeConnected)}</span>
          <span data-testid="managed">{String(realtime.isRealtimeManaged)}</span>
        </div>
      );
    }

    const { getByTestId } = render(
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={authValue}>
          <WorkspaceRealtimeProvider spaceId={SPACE_A}>
            <StatusProbe />
          </WorkspaceRealtimeProvider>
        </AuthContext.Provider>
      </QueryClientProvider>,
    );

    expect(mockChannelFn).toHaveBeenCalledTimes(1);
    expect(mockChannelFn).toHaveBeenCalledWith(`workspace-realtime:${SPACE_A}`);
    expect(channelRegistry).toHaveLength(1);

    const record = channelRegistry[0];
    expect(record.onFilters).toHaveLength(4);
    expect(record.onFilters.map((f) => f.filterConfig)).toEqual([
      {
        event: 'INSERT',
        schema: 'public',
        table: 'expenses',
        filter: `space_id=eq.${SPACE_A}`,
      },
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'expenses',
        filter: `space_id=eq.${SPACE_A}`,
      },
      {
        event: 'INSERT',
        schema: 'public',
        table: 'settlements',
        filter: `space_id=eq.${SPACE_A}`,
      },
      {
        event: 'UPDATE',
        schema: 'public',
        table: 'settlements',
        filter: `space_id=eq.${SPACE_A}`,
      },
    ]);

    // Must not subscribe to wildcard '*' or DELETE
    expect(
      record.onFilters.some(
        (f) => f.filterConfig.event === '*' || f.filterConfig.event === 'DELETE',
      ),
    ).toBe(false);

    expect(getByTestId('status').textContent).toBe('CONNECTING');
    expect(getByTestId('connected').textContent).toBe('false');
    expect(getByTestId('managed').textContent).toBe('true');

    act(() => {
      record.subscribeCallbacks[0]('SUBSCRIBED');
    });

    expect(getByTestId('status').textContent).toBe('SUBSCRIBED');
    expect(getByTestId('connected').textContent).toBe('true');
  });

  it('does not subscribe when user is unauthenticated', () => {
    const client = createTestQueryClient();
    const authValue = createAuthValue(null);

    function StatusProbe() {
      const realtime = useWorkspaceRealtimeStatus();
      return <span data-testid="managed">{String(realtime.isRealtimeManaged)}</span>;
    }

    const { getByTestId } = render(
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={authValue}>
          <WorkspaceRealtimeProvider spaceId={SPACE_A}>
            <StatusProbe />
          </WorkspaceRealtimeProvider>
        </AuthContext.Provider>
      </QueryClientProvider>,
    );

    expect(mockChannelFn).not.toHaveBeenCalled();
    expect(getByTestId('managed').textContent).toBe('false');
  });

  it('invalidates and refetches balance on expense INSERT, UPDATE, soft-delete UPDATE, and restore UPDATE', async () => {
    vi.useFakeTimers();

    const client = createTestQueryClient();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    const authValue = createAuthValue(USER_A);

    mockFetchWorkspaceBalance
      .mockResolvedValueOnce(makeBalanceTuple(50_000))
      .mockResolvedValueOnce(makeBalanceTuple(75_000))
      .mockResolvedValueOnce(makeBalanceTuple(60_000))
      .mockResolvedValueOnce(makeBalanceTuple(0))
      .mockResolvedValueOnce(makeBalanceTuple(60_000));

    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <QueryClientProvider client={client}>
          <AuthContext.Provider value={authValue}>
            <WorkspaceRealtimeProvider spaceId={SPACE_A} debounceMs={100}>
              {children}
            </WorkspaceRealtimeProvider>
          </AuthContext.Provider>
        </QueryClientProvider>
      );
    }

    const { result } = renderHook(() => useNetBalance(SPACE_A), {
      wrapper: Wrapper,
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.data?.[0].net_balance).toBe(50_000);

    const record = channelRegistry[0];
    act(() => {
      record.subscribeCallbacks[0]('SUBSCRIBED');
    });

    // 1. Expense INSERT
    act(() => {
      emitExpenseChange(record, 'INSERT', SPACE_A, 'exp-insert');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(110);
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['net-balance', SPACE_A],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['expenses', SPACE_A],
    });
    expect(result.current.data?.[0].net_balance).toBe(75_000);

    // 2. Expense UPDATE (edit amount/split)
    act(() => {
      emitExpenseChange(record, 'UPDATE', SPACE_A, 'exp-update');
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(110);
    });
    expect(result.current.data?.[0].net_balance).toBe(60_000);

    // 3. Soft-delete via UPDATE (deleted_at: null -> timestamp)
    invalidateSpy.mockClear();
    act(() => {
      emitExpenseChange(record, 'UPDATE', SPACE_A, 'exp-soft-delete', {
        oldDeletedAt: null,
        newDeletedAt: '2026-12-02T14:30:00.000Z',
      });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(110);
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['net-balance', SPACE_A],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['expenses', SPACE_A],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['expense', 'exp-soft-delete'],
    });
    expect(result.current.data?.[0].net_balance).toBe(0);

    // 4. Restore via UPDATE (deleted_at: timestamp -> null)
    invalidateSpy.mockClear();
    act(() => {
      emitExpenseChange(record, 'UPDATE', SPACE_A, 'exp-soft-delete', {
        oldDeletedAt: '2026-12-02T14:30:00.000Z',
        newDeletedAt: null,
      });
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(110);
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['net-balance', SPACE_A],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['expenses', SPACE_A],
    });
    expect(result.current.data?.[0].net_balance).toBe(60_000);
  });

  it('ignores events from another workspace space_id', async () => {
    vi.useFakeTimers();

    const client = createTestQueryClient();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    const authValue = createAuthValue(USER_A);

    render(
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={authValue}>
          <WorkspaceRealtimeProvider spaceId={SPACE_A} debounceMs={100}>
            <div />
          </WorkspaceRealtimeProvider>
        </AuthContext.Provider>
      </QueryClientProvider>,
    );

    const record = channelRegistry[0];
    act(() => {
      record.subscribeCallbacks[0]('SUBSCRIBED');
      emitExpenseChange(record, 'INSERT', SPACE_B, 'exp-foreign');
      emitExpenseChange(record, 'UPDATE', SPACE_B, 'exp-foreign-soft-del', {
        oldDeletedAt: null,
        newDeletedAt: '2026-12-02T14:30:00.000Z',
      });
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });

    expect(invalidateSpy).not.toHaveBeenCalled();
  });

  it('cleans up old channel when workspace changes and subscribes to new workspace', () => {
    const client = createTestQueryClient();
    const authValue = createAuthValue(USER_A);

    const { rerender } = render(
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={authValue}>
          <WorkspaceRealtimeProvider spaceId={SPACE_A}>
            <div />
          </WorkspaceRealtimeProvider>
        </AuthContext.Provider>
      </QueryClientProvider>,
    );

    expect(channelRegistry).toHaveLength(1);
    const firstChannel = channelRegistry[0].channelObj;

    rerender(
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={authValue}>
          <WorkspaceRealtimeProvider spaceId={SPACE_B}>
            <div />
          </WorkspaceRealtimeProvider>
        </AuthContext.Provider>
      </QueryClientProvider>,
    );

    expect(mockRemoveChannelFn).toHaveBeenCalledWith(firstChannel);
    expect(channelRegistry).toHaveLength(2);
    expect(channelRegistry[1].name).toBe(`workspace-realtime:${SPACE_B}`);
    expect(channelRegistry[1].onFilters[0].filterConfig.filter).toBe(
      `space_id=eq.${SPACE_B}`,
    );
  });

  it('cleans up channel when component unmounts', () => {
    const client = createTestQueryClient();
    const authValue = createAuthValue(USER_A);

    const { unmount } = render(
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={authValue}>
          <WorkspaceRealtimeProvider spaceId={SPACE_A}>
            <div />
          </WorkspaceRealtimeProvider>
        </AuthContext.Provider>
      </QueryClientProvider>,
    );

    const channel = channelRegistry[0].channelObj;
    unmount();

    expect(mockRemoveChannelFn).toHaveBeenCalledTimes(1);
    expect(mockRemoveChannelFn).toHaveBeenCalledWith(channel);
  });

  it('prevents duplicate active subscriptions across re-renders and StrictMode', () => {
    const client = createTestQueryClient();
    const authValue = createAuthValue(USER_A);

    const { rerender } = render(
      <StrictMode>
        <QueryClientProvider client={client}>
          <AuthContext.Provider value={authValue}>
            <WorkspaceRealtimeProvider spaceId={SPACE_A}>
              <span>child-1</span>
            </WorkspaceRealtimeProvider>
          </AuthContext.Provider>
        </QueryClientProvider>
      </StrictMode>,
    );

    const countAfterMount = channelRegistry.length;
    const removedCountAfterMount = mockRemoveChannelFn.mock.calls.length;
    // StrictMode mounts -> cleans up -> remounts, leaving net 1 active channel
    expect(countAfterMount - removedCountAfterMount).toBe(1);

    rerender(
      <StrictMode>
        <QueryClientProvider client={client}>
          <AuthContext.Provider value={authValue}>
            <WorkspaceRealtimeProvider spaceId={SPACE_A}>
              <span>child-2</span>
            </WorkspaceRealtimeProvider>
          </AuthContext.Provider>
        </QueryClientProvider>
      </StrictMode>,
    );

    expect(channelRegistry).toHaveLength(countAfterMount);
  });

  it('handles CHANNEL_ERROR and TIMED_OUT states cleanly and recovers with reconnect refetch', async () => {
    vi.useFakeTimers();

    const client = createTestQueryClient();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    const authValue = createAuthValue(USER_A);

    mockFetchWorkspaceBalance
      .mockResolvedValueOnce(makeBalanceTuple(25_000))
      .mockResolvedValueOnce(makeBalanceTuple(90_000));

    function StatusAndBalanceProbe() {
      const realtime = useWorkspaceRealtimeStatus();
      const balance = useNetBalance(SPACE_A);
      return (
        <div>
          <span data-testid="status">{realtime.status}</span>
          <span data-testid="connected">{String(realtime.isRealtimeConnected)}</span>
          <span data-testid="net">{balance.data?.[0].net_balance ?? 'none'}</span>
        </div>
      );
    }

    const { getByTestId } = render(
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={authValue}>
          <WorkspaceRealtimeProvider spaceId={SPACE_A}>
            <StatusAndBalanceProbe />
          </WorkspaceRealtimeProvider>
        </AuthContext.Provider>
      </QueryClientProvider>,
    );

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(getByTestId('net').textContent).toBe('25000');

    // Initial connect -> should NOT trigger extra refetch
    act(() => {
      channelRegistry[0].subscribeCallbacks[0]('SUBSCRIBED');
    });
    expect(getByTestId('status').textContent).toBe('SUBSCRIBED');
    expect(mockFetchWorkspaceBalance).toHaveBeenCalledTimes(1);

    // CHANNEL_ERROR occurs
    act(() => {
      channelRegistry[0].subscribeCallbacks[0]('CHANNEL_ERROR');
    });
    expect(getByTestId('status').textContent).toBe('CHANNEL_ERROR');
    expect(getByTestId('connected').textContent).toBe('false');

    // Backoff reconnect after 2000ms creates fresh channel and removes old channel
    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(channelRegistry).toHaveLength(2);
    expect(mockRemoveChannelFn).toHaveBeenCalledWith(
      channelRegistry[0].channelObj,
    );

    // Second attempt hits TIMED_OUT
    act(() => {
      channelRegistry[1].subscribeCallbacks[0]('TIMED_OUT');
    });
    expect(getByTestId('status').textContent).toBe('TIMED_OUT');
    expect(getByTestId('connected').textContent).toBe('false');

    // Next exponential backoff reconnect after 4000ms creates channel #3
    await act(async () => {
      await vi.advanceTimersByTimeAsync(4_000);
    });
    expect(channelRegistry).toHaveLength(3);

    // Reconnect succeeds -> automatically invalidates & refetches latest balance!
    await act(async () => {
      channelRegistry[2].subscribeCallbacks[0]('SUBSCRIBED');
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(getByTestId('status').textContent).toBe('SUBSCRIBED');
    expect(getByTestId('connected').textContent).toBe('true');
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['net-balance', SPACE_A],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['expenses', SPACE_A],
    });
    expect(getByTestId('net').textContent).toBe('90000');
  });

  it('coalesces repeated burst events so refetch is triggered only once', async () => {
    vi.useFakeTimers();

    const client = createTestQueryClient();
    const authValue = createAuthValue(USER_A);

    mockFetchWorkspaceBalance
      .mockResolvedValueOnce(makeBalanceTuple(10_000))
      .mockResolvedValueOnce(makeBalanceTuple(80_000));

    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <QueryClientProvider client={client}>
          <AuthContext.Provider value={authValue}>
            <WorkspaceRealtimeProvider spaceId={SPACE_A} debounceMs={100}>
              {children}
            </WorkspaceRealtimeProvider>
          </AuthContext.Provider>
        </QueryClientProvider>
      );
    }

    const { result } = renderHook(() => useNetBalance(SPACE_A), {
      wrapper: Wrapper,
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mockFetchWorkspaceBalance).toHaveBeenCalledTimes(1);

    const record = channelRegistry[0];
    act(() => {
      record.subscribeCallbacks[0]('SUBSCRIBED');
      emitExpenseChange(record, 'INSERT', SPACE_A, 'exp-1');
      emitExpenseChange(record, 'UPDATE', SPACE_A, 'exp-1');
      emitExpenseChange(record, 'INSERT', SPACE_A, 'exp-2');
      emitExpenseChange(record, 'UPDATE', SPACE_A, 'exp-2');
      emitExpenseChange(record, 'UPDATE', SPACE_A, 'exp-3', {
        oldDeletedAt: null,
        newDeletedAt: '2026-12-02T14:30:00.000Z',
      });
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(110);
    });

    expect(mockFetchWorkspaceBalance).toHaveBeenCalledTimes(2);
    expect(result.current.data?.[0].net_balance).toBe(80_000);
  });

  it('isolates query keys and prevents leaking old workspace balance into new workspace', async () => {
    expect(getNetBalanceQueryKey(SPACE_A)).toEqual(['net-balance', SPACE_A]);
    expect(getNetBalanceQueryKey(SPACE_B)).toEqual(['net-balance', SPACE_B]);
    expect(getNetBalanceQueryKey(undefined)).toEqual(['net-balance', null]);

    const client = createTestQueryClient();
    mockFetchWorkspaceBalance.mockImplementation(async (spaceId: string) => {
      if (spaceId === SPACE_A) return makeBalanceTuple(40_000);
      return makeBalanceTuple(120_000);
    });

    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );
    }

    const { result, rerender } = renderHook(
      ({ spaceId }: { spaceId: string }) => useNetBalance(spaceId),
      {
        initialProps: { spaceId: SPACE_A },
        wrapper: Wrapper,
      },
    );

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data?.[0].net_balance).toBe(40_000);

    rerender({ spaceId: SPACE_B });

    // Must not temporarily display SPACE_A's balance under SPACE_B
    expect(result.current.data).toBeUndefined();

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data?.[0].net_balance).toBe(120_000);
  });

  it('supports loading, error state, manual refetch, and scoped invalidation from expense mutations', async () => {
    const client = createTestQueryClient();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

    mockFetchWorkspaceBalance
      .mockRejectedValueOnce(new Error('Gagal memuat saldo workspace.'))
      .mockResolvedValueOnce(makeBalanceTuple(35_000));
    mockCreateExpense.mockResolvedValue({ id: 'e1' });
    mockUpdateExpense.mockResolvedValue({ id: 'e1' });
    mockSoftDeleteExpense.mockResolvedValue({ id: 'e1' });

    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );
    }

    const { result } = renderHook(
      () => ({
        balance: useNetBalance(SPACE_A),
        expenses: useExpenses(SPACE_A),
        createMut: useCreateExpense(),
        updateMut: useUpdateExpense(SPACE_A),
        deleteMut: useSoftDeleteExpense(SPACE_A),
      }),
      { wrapper: Wrapper },
    );

    await waitFor(() => {
      expect(result.current.balance.isError).toBe(true);
    });
    expect(result.current.balance.error?.message).toBe(
      'Gagal memuat saldo workspace.',
    );

    await act(async () => {
      await result.current.balance.refetch();
    });

    await waitFor(() => {
      expect(result.current.balance.isSuccess).toBe(true);
    });
    expect(result.current.balance.data?.[0].net_balance).toBe(35_000);

    await act(async () => {
      await result.current.createMut.mutateAsync({
        space_id: SPACE_A,
        title: 'Kopi',
        total_amount: 50_000,
        expense_date: '2026-12-02',
        category_id: 'cat-1',
        paid_by_user_id: USER_A,
        split_mode: 'equal',
      });
    });

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['net-balance', SPACE_A],
    });
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: ['net-balance', SPACE_B],
    });

    await act(async () => {
      await result.current.updateMut.mutateAsync({
        expense_id: 'e1',
        title: 'Kopi Susu',
        total_amount: 60_000,
        expense_date: '2026-12-02',
        category_id: 'cat-1',
        paid_by_user_id: USER_A,
        split_mode: 'equal',
      });
      await result.current.deleteMut.mutateAsync('e1');
    });

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['net-balance', SPACE_A],
    });
  });

  it('activates gentle 15s fallback polling only while managed and disconnected, then stops when SUBSCRIBED', async () => {
    vi.useFakeTimers();

    const client = createTestQueryClient();
    const authValue = createAuthValue(USER_A);

    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <QueryClientProvider client={client}>
          <AuthContext.Provider value={authValue}>
            <WorkspaceRealtimeProvider spaceId={SPACE_A}>
              {children}
            </WorkspaceRealtimeProvider>
          </AuthContext.Provider>
        </QueryClientProvider>
      );
    }

    renderHook(() => useNetBalance(SPACE_A), { wrapper: Wrapper });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(mockFetchWorkspaceBalance).toHaveBeenCalledTimes(1);

    // Still CONNECTING -> 15s fallback polling fires once
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    expect(mockFetchWorkspaceBalance).toHaveBeenCalledTimes(2);

    // Now SUBSCRIBED -> polling stops completely
    act(() => {
      channelRegistry[0].subscribeCallbacks[0]('SUBSCRIBED');
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(mockFetchWorkspaceBalance).toHaveBeenCalledTimes(2);
  });

  it('invalidates settlements, active-settlement-count, net-balance, and reports on settlements INSERT/UPDATE and ignores foreign space_id', async () => {
    vi.useFakeTimers();

    const client = createTestQueryClient();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');
    const authValue = createAuthValue(USER_A);

    render(
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={authValue}>
          <WorkspaceRealtimeProvider spaceId={SPACE_A} debounceMs={100}>
            <div />
          </WorkspaceRealtimeProvider>
        </AuthContext.Provider>
      </QueryClientProvider>,
    );

    const record = channelRegistry[0];
    const settleInsert = record.onFilters.find(
      (f) =>
        f.filterConfig.table === 'settlements' &&
        f.filterConfig.event === 'INSERT',
    );
    const settleUpdate = record.onFilters.find(
      (f) =>
        f.filterConfig.table === 'settlements' &&
        f.filterConfig.event === 'UPDATE',
    );
    expect(settleInsert).toBeDefined();
    expect(settleUpdate).toBeDefined();

    // Foreign space event must be ignored
    act(() => {
      record.subscribeCallbacks[0]('SUBSCRIBED');
      settleInsert?.handler({
        eventType: 'INSERT',
        schema: 'public',
        table: 'settlements',
        new: { id: 's-foreign', space_id: SPACE_B },
        old: {},
      });
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(150);
    });
    expect(invalidateSpy).not.toHaveBeenCalled();

    // Active space INSERT + UPDATE triggers full workspace invalidation
    act(() => {
      settleInsert?.handler({
        eventType: 'INSERT',
        schema: 'public',
        table: 'settlements',
        new: { id: 's-1', space_id: SPACE_A, status: 'active' },
        old: {},
      });
      settleUpdate?.handler({
        eventType: 'UPDATE',
        schema: 'public',
        table: 'settlements',
        new: { id: 's-1', space_id: SPACE_A, status: 'reversed' },
        old: { id: 's-1', space_id: SPACE_A, status: 'active' },
      });
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(110);
    });

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['settlements', SPACE_A],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['active-settlement-count', SPACE_A],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['net-balance', SPACE_A],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['reports'],
    });
  });
});
