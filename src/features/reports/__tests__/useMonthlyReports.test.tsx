import { type ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MonthlyReportData } from '@/types/domain';
import { WorkspaceRealtimeProvider } from '@/features/split-bill/WorkspaceRealtimeProvider';
import { fetchMonthlyReport } from '../reportsService';
import { getMonthlyReportQueryKey, useMonthlyReports } from '../useMonthlyReports';

type SubscribeCallback = (status: string) => void;

const { mockChannelFn, mockRemoveChannelFn, subscribeCallbacks } = vi.hoisted(
  () => {
    const callbacks: SubscribeCallback[] = [];
    const removeChannelFn = vi.fn().mockResolvedValue('ok');
    const channelObj = {
      on: vi.fn(),
      subscribe: vi.fn((cb: SubscribeCallback) => {
        callbacks.push(cb);
        return channelObj;
      }),
    };
    channelObj.on.mockReturnValue(channelObj);
    const channelFn = vi.fn((name: string) => {
      void name;
      return channelObj;
    });

    return {
      mockChannelFn: channelFn,
      mockRemoveChannelFn: removeChannelFn,
      subscribeCallbacks: callbacks,
    };
  },
);

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    channel: (name: string) => mockChannelFn(name),
    removeChannel: (channel: unknown) => mockRemoveChannelFn(channel),
  },
}));

vi.mock('../reportsService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../reportsService')>();
  return {
    ...actual,
    fetchMonthlyReport: vi.fn(),
  };
});

const mockFetchMonthlyReport = vi.mocked(fetchMonthlyReport);

const SPACE_A = '11111111-1111-4111-8111-111111111111';
const SPACE_B = '22222222-2222-4222-8222-222222222222';

function makeStubReport(year: number, month: number, totalExpense: number): MonthlyReportData {
  return {
    overview: {
      year,
      month,
      yearMonth: `${year}-${String(month).padStart(2, '0')}`,
      totalExpense,
      transactionCount: totalExpense > 0 ? 1 : 0,
      previousTotalExpense: 0,
      previousTransactionCount: 0,
      amountChange: totalExpense,
      percentageChange: null,
    },
    categories: [],
    members: [],
    trend: [],
    settlementSummary: {
      activeTotal: 0,
      activeCount: 0,
      reversedTotal: 0,
      reversedCount: 0,
      periodEndActiveTotal: 0,
      periodEndActiveCount: 0,
    },
    settlements: [],
  };
}

function createTestClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
}

describe('useMonthlyReports — Stage 2.5E Regression', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mockFetchMonthlyReport.mockReset();
    subscribeCallbacks.length = 0;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('scopes query keys across workspace, year, month, and trend period and stays disabled without spaceId', async () => {
    expect(getMonthlyReportQueryKey(null, 2026, 1, 6)).toEqual([
      'reports',
      null,
      2026,
      1,
      6,
    ]);
    expect(getMonthlyReportQueryKey(SPACE_A, 2026, 1, 6)).not.toEqual(
      getMonthlyReportQueryKey(SPACE_B, 2026, 1, 6),
    );
    expect(getMonthlyReportQueryKey(SPACE_A, 2026, 1, 6)).not.toEqual(
      getMonthlyReportQueryKey(SPACE_A, 2026, 2, 12),
    );

    const client = createTestClient();
    function Wrapper({ children }: { children: ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    }

    const { result, rerender } = renderHook(
      ({ spaceId, month }: { spaceId: string | null; month: number }) =>
        useMonthlyReports(spaceId, 2026, month, 6),
      {
        initialProps: { spaceId: null as string | null, month: 1 },
        wrapper: Wrapper,
      },
    );

    expect(result.current.fetchStatus).toBe('idle');
    expect(mockFetchMonthlyReport).not.toHaveBeenCalled();

    mockFetchMonthlyReport.mockImplementation(async ({ spaceId, month }) =>
      makeStubReport(2026, month, spaceId === SPACE_A ? month * 10_000 : 999_000),
    );

    rerender({ spaceId: SPACE_A, month: 1 });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.overview.totalExpense).toBe(10_000);

    // Switching workspace immediately yields empty/fresh query state without leaking SPACE_A data
    rerender({ spaceId: SPACE_B, month: 1 });
    expect(result.current.data).toBeUndefined();
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.overview.totalExpense).toBe(999_000);

    // Rapid month change fetches the new month cleanly
    rerender({ spaceId: SPACE_A, month: 2 });
    await waitFor(() => expect(result.current.data?.overview.month).toBe(2));
    expect(result.current.data?.overview.totalExpense).toBe(20_000);
  });

  it('activates 15s fallback polling when Realtime is disconnected and stops polling once SUBSCRIBED', async () => {
    vi.useFakeTimers();

    mockFetchMonthlyReport
      .mockResolvedValueOnce(makeStubReport(2026, 1, 100_000))
      .mockResolvedValueOnce(makeStubReport(2026, 1, 150_000));

    const client = createTestClient();
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <QueryClientProvider client={client}>
          <WorkspaceRealtimeProvider spaceId={SPACE_A} userId="user-a">
            {children}
          </WorkspaceRealtimeProvider>
        </QueryClientProvider>
      );
    }

    const { result } = renderHook(() => useMonthlyReports(SPACE_A, 2026, 1, 6), {
      wrapper: Wrapper,
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.data?.overview.totalExpense).toBe(100_000);
    expect(mockFetchMonthlyReport).toHaveBeenCalledTimes(1);

    // While not SUBSCRIBED, advancing 15s triggers fallback poll
    await act(async () => {
      await vi.advanceTimersByTimeAsync(15_000);
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1);
    });
    expect(mockFetchMonthlyReport).toHaveBeenCalledTimes(2);
    expect(result.current.data?.overview.totalExpense).toBe(150_000);

    // Once SUBSCRIBED, fallback polling stops
    act(() => {
      subscribeCallbacks[0]?.('SUBSCRIBED');
    });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(mockFetchMonthlyReport).toHaveBeenCalledTimes(2);
  });

  it('prevents stale overwrite during concurrent period switching and supports invalidation by ["reports"]', async () => {
    let resolveJan!: (value: MonthlyReportData) => void;
    let resolveFeb!: (value: MonthlyReportData) => void;

    mockFetchMonthlyReport
      .mockImplementationOnce(
        () =>
          new Promise<MonthlyReportData>((resolve) => {
            resolveJan = resolve;
          }),
      )
      .mockImplementationOnce(
        () =>
          new Promise<MonthlyReportData>((resolve) => {
            resolveFeb = resolve;
          }),
      )
      .mockResolvedValueOnce(makeStubReport(2026, 2, 333_000));

    const client = createTestClient();
    function Wrapper({ children }: { children: ReactNode }) {
      return <QueryClientProvider client={client}>{children}</QueryClientProvider>;
    }

    const { result, rerender } = renderHook(
      ({ month }: { month: number }) => useMonthlyReports(SPACE_A, 2026, month, 6),
      {
        initialProps: { month: 1 },
        wrapper: Wrapper,
      },
    );

    await waitFor(() => expect(resolveJan).toBeTypeOf('function'));

    // Switch quickly to February before January resolves
    rerender({ month: 2 });
    await waitFor(() => expect(resolveFeb).toBeTypeOf('function'));

    // Resolve February first, then stale January response arrives
    await act(async () => {
      resolveFeb(makeStubReport(2026, 2, 220_000));
    });
    await waitFor(() => expect(result.current.isSuccess).toBe(true));
    expect(result.current.data?.overview.month).toBe(2);
    expect(result.current.data?.overview.totalExpense).toBe(220_000);

    await act(async () => {
      resolveJan(makeStubReport(2026, 1, 110_000));
    });

    // Active February view remains untouched by late January resolution
    expect(result.current.data?.overview.month).toBe(2);
    expect(result.current.data?.overview.totalExpense).toBe(220_000);

    // Invalidating ['reports'] refreshes current active report query
    await act(async () => {
      await client.invalidateQueries({ queryKey: ['reports'] });
    });
    await waitFor(() =>
      expect(result.current.data?.overview.totalExpense).toBe(333_000),
    );
  });
});
