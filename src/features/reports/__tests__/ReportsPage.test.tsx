import {
  Children,
  isValidElement,
  type ComponentType,
  type ReactNode,
} from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Outlet, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/features/auth/AuthProvider';
import { ToastProvider } from '@/components/ui/Toast';
import { WorkspaceRealtimeProvider } from '@/features/split-bill/WorkspaceRealtimeProvider';
import type {
  MonthlyReportData,
  MonthlyReportTrendPeriod,
  WorkspaceContextData,
} from '@/types/domain';
import { downloadMonthlyReportCsv } from '../csvExport';
import { fetchMonthlyReport } from '../reportsService';
import {
  ActiveDonutShape,
  ActiveMemberBar,
  ActiveTrendBar,
  ReportChartTooltip,
  ReportsPage,
} from '../ReportsPage';
import { getMonthlyReportQueryKey } from '../useMonthlyReports';

const { capturedTooltipProps, capturedPieProps, capturedBarProps } = vi.hoisted(
  () => ({
    capturedTooltipProps: [] as Array<Record<string, unknown>>,
    capturedPieProps: [] as Array<Record<string, unknown>>,
    capturedBarProps: [] as Array<Record<string, unknown>>,
  }),
);

// Mock Recharts ResponsiveContainer for deterministic jsdom rendering without 0x0 warnings,
// and observe <Tooltip>, <Pie>, and <Bar> child props without altering Recharts behavior.
vi.mock('recharts', async (importOriginal) => {
  const actual = await importOriginal<typeof import('recharts')>();
  const captureChartChildProps = (children: ReactNode) => {
    Children.forEach(children, (child) => {
      if (!isValidElement(child)) return;
      const props = child.props as Record<string, unknown>;
      if (child.type === actual.Tooltip) {
        capturedTooltipProps.push(props);
      } else if (child.type === actual.Pie) {
        capturedPieProps.push(props);
      } else if (child.type === actual.Bar) {
        capturedBarProps.push(props);
      }
    });
  };

  return {
    ...actual,
    ResponsiveContainer: ({ children }: { children: ReactNode }) => (
      <div style={{ width: 600, height: 240 }}>{children}</div>
    ),
    PieChart: (props: Record<string, unknown>) => {
      captureChartChildProps(props.children as ReactNode);
      const ActualPieChart = actual.PieChart as unknown as ComponentType<
        Record<string, unknown>
      >;
      return <ActualPieChart {...props} />;
    },
    BarChart: (props: Record<string, unknown>) => {
      captureChartChildProps(props.children as ReactNode);
      const ActualBarChart = actual.BarChart as unknown as ComponentType<
        Record<string, unknown>
      >;
      return <ActualBarChart {...props} />;
    },
  };
});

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

const { channelRegistry, mockChannelFn, mockRemoveChannelFn } = vi.hoisted(() => {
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

vi.mock('../reportsService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../reportsService')>();
  return {
    ...actual,
    fetchMonthlyReport: vi.fn(),
  };
});

vi.mock('../csvExport', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../csvExport')>();
  return {
    ...actual,
    downloadMonthlyReportCsv: vi.fn(),
  };
});

const mockFetchMonthlyReport = vi.mocked(fetchMonthlyReport);
const mockDownloadCsv = vi.mocked(downloadMonthlyReportCsv);

const SPACE_A = '11111111-1111-4111-8111-111111111111';
const SPACE_B = '22222222-2222-4222-8222-222222222222';
const USER_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const USER_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function makeWorkspace(spaceId = SPACE_A): WorkspaceContextData {
  const owner = {
    id: 'm1',
    space_id: spaceId,
    user_id: USER_A,
    role: 'owner' as const,
    joined_at: '2025-01-01T00:00:00Z',
    display_name: 'Andi',
  };
  const member = {
    id: 'm2',
    space_id: spaceId,
    user_id: USER_B,
    role: 'member' as const,
    joined_at: '2025-01-01T01:00:00Z',
    display_name: 'Budi',
  };
  return {
    space: {
      id: spaceId,
      name: 'Rumah Kita',
      currency: 'IDR',
      created_by: USER_A,
      created_at: '2025-01-01T00:00:00Z',
    },
    members: [owner, member],
    currentUserMember: owner,
    partnerMember: member,
    isReady: true,
  };
}

function makeReport(params?: {
  year?: number;
  month?: number;
  trendMonths?: MonthlyReportTrendPeriod;
  totalExpense?: number;
  prevExpense?: number;
  ownerPaid?: number;
  memberPaid?: number;
  includeSettlements?: boolean;
}): MonthlyReportData {
  const year = params?.year ?? 2026;
  const month = params?.month ?? 12;
  const trendMonths = params?.trendMonths ?? 6;
  const totalExpense = params?.totalExpense ?? 180_000;
  const prevExpense = params?.prevExpense ?? 120_000;
  const ownerPaid = params?.ownerPaid ?? 100_000;
  const memberPaid = params?.memberPaid ?? 80_000;
  const ym = `${year}-${String(month).padStart(2, '0')}`;

  const trend = Array.from({ length: trendMonths }, (_, idx) => ({
    yearMonth: `2026-${String((idx % 12) + 1).padStart(2, '0')}`,
    label: `Bulan ${idx + 1}`,
    totalExpense: idx === trendMonths - 1 ? totalExpense : 50_000,
    transactionCount: idx === trendMonths - 1 && totalExpense > 0 ? 2 : 1,
    amountChangeFromPrev: idx === 0 ? null : 0,
    percentageChangeFromPrev: idx === 0 ? null : 0,
  }));

  return {
    overview: {
      year,
      month,
      yearMonth: ym,
      totalExpense,
      transactionCount: totalExpense > 0 ? 2 : 0,
      previousTotalExpense: prevExpense,
      previousTransactionCount: prevExpense > 0 ? 1 : 0,
      amountChange: totalExpense - prevExpense,
      percentageChange:
        prevExpense > 0
          ? Math.round(((totalExpense - prevExpense) / prevExpense) * 1000) / 10
          : null,
    },
    categories:
      totalExpense > 0
        ? [
            {
              categoryId: 'cat-food',
              categoryName: 'Food & Drinks',
              categoryIcon: 'utensils',
              totalAmount: ownerPaid,
              transactionCount: 1,
              percentage: Math.round((ownerPaid / totalExpense) * 1000) / 10,
            },
            {
              categoryId: 'cat-bills',
              categoryName: 'Bills',
              categoryIcon: 'receipt',
              totalAmount: memberPaid,
              transactionCount: 1,
              percentage: Math.round((memberPaid / totalExpense) * 1000) / 10,
            },
          ]
        : [],
    members: [
      {
        userId: USER_A,
        displayName: 'Andi',
        role: 'owner',
        totalPaid: ownerPaid,
        paidCount: ownerPaid > 0 ? 1 : 0,
        totalShare: Math.floor(totalExpense / 2),
        contributionPercentage:
          totalExpense > 0
            ? Math.round((ownerPaid / totalExpense) * 1000) / 10
            : 0,
      },
      {
        userId: USER_B,
        displayName: 'Budi',
        role: 'member',
        totalPaid: memberPaid,
        paidCount: memberPaid > 0 ? 1 : 0,
        totalShare: totalExpense - Math.floor(totalExpense / 2),
        contributionPercentage:
          totalExpense > 0
            ? Math.round((memberPaid / totalExpense) * 1000) / 10
            : 0,
      },
    ],
    trend,
    settlementSummary: params?.includeSettlements
      ? {
          activeTotal: 40_000,
          activeCount: 1,
          reversedTotal: 25_000,
          reversedCount: 1,
          periodEndActiveTotal: 90_000,
          periodEndActiveCount: 2,
        }
      : {
          activeTotal: 0,
          activeCount: 0,
          reversedTotal: 0,
          reversedCount: 0,
          periodEndActiveTotal: 0,
          periodEndActiveCount: 0,
        },
    settlements: params?.includeSettlements
      ? [
          {
            id: 's-active',
            fromUserId: USER_B,
            fromDisplayName: 'Budi',
            toUserId: USER_A,
            toDisplayName: 'Andi',
            amount: 40_000,
            settledAt: '2026-12-01T10:00:00+07:00',
            note: 'Pelunasan sebagian',
            status: 'active',
            reversedAt: null,
            reversedBy: null,
            reversalReason: null,
          },
          {
            id: 's-reversed',
            fromUserId: USER_B,
            fromDisplayName: 'Budi',
            toUserId: USER_A,
            toDisplayName: 'Andi',
            amount: 25_000,
            settledAt: '2026-12-02T12:00:00+07:00',
            note: 'Salah input',
            status: 'reversed',
            reversedAt: '2026-12-02T13:00:00+07:00',
            reversedBy: USER_A,
            reversalReason: 'Salah nominal',
          },
        ]
      : [],
  };
}

function renderReportsPage(options?: {
  withRealtime?: boolean;
  spaceId?: string;
}) {
  const spaceId = options?.spaceId ?? SPACE_A;
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const workspace = makeWorkspace(spaceId);
  const authValue: AuthContextValue = {
    session: { access_token: 'tok' } as never,
    user: { id: USER_A, email: 'andi@example.com' } as never,
    isLoading: false,
    isPasswordRecovery: false,
    clearPasswordRecovery: vi.fn(),
    signOut: vi.fn().mockResolvedValue(undefined),
  };

  const outlet = options?.withRealtime ? (
    <WorkspaceRealtimeProvider spaceId={spaceId} debounceMs={10}>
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
            <MemoryRouter initialEntries={['/reports']}>
              <Routes>
                <Route element={outlet}>
                  <Route path="/reports" element={<ReportsPage />} />
                </Route>
              </Routes>
            </MemoryRouter>
          </AuthContext.Provider>
        </ToastProvider>
      </QueryClientProvider>,
    ),
  };
}

describe('Phase 5 — Monthly Reporting UI, Filters, Realtime & CSV', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    channelRegistry.length = 0;
    capturedTooltipProps.length = 0;
    capturedPieProps.length = 0;
    capturedBarProps.length = 0;
  });

  it('renders loading skeleton and error retry state without displaying Rp0 prematurely', async () => {
    const user = userEvent.setup();
    mockFetchMonthlyReport
      .mockRejectedValueOnce(new Error('Gagal memuat laporan bulanan.'))
      .mockResolvedValueOnce(
        makeReport({ totalExpense: 0, prevExpense: 0, ownerPaid: 0, memberPaid: 0 }),
      );

    renderReportsPage();

    expect(await screen.findByTestId('reports-error')).toBeInTheDocument();
    expect(screen.queryByText('Rp0')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Coba Lagi/i }));

    expect(
      await screen.findByTestId('report-total-expense'),
    ).toHaveTextContent('Rp0');
    expect(
      screen.getByTestId('report-categories-empty'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('report-settlements-empty'),
    ).toBeInTheDocument();
  });

  it('displays overview, multi-category breakdown, member spending (User A & B), and active/reversed settlements separately', async () => {
    mockFetchMonthlyReport.mockResolvedValueOnce(
      makeReport({
        totalExpense: 180_000,
        prevExpense: 120_000,
        ownerPaid: 100_000,
        memberPaid: 80_000,
        includeSettlements: true,
      }),
    );

    renderReportsPage();

    expect(
      await screen.findByTestId('report-total-expense'),
    ).toHaveTextContent('Rp180.000');
    expect(screen.getByTestId('report-transaction-count')).toHaveTextContent('2');
    expect(screen.getByTestId('report-previous-expense')).toHaveTextContent(
      'Rp120.000',
    );
    expect(screen.getByTestId('report-amount-change')).toHaveTextContent(
      '+Rp60.000',
    );
    expect(screen.getByTestId('report-percentage-change')).toHaveTextContent(
      '+50%',
    );

    const categoryList = screen.getByTestId('report-category-list');
    expect(within(categoryList).getByText('Food & Drinks')).toBeInTheDocument();
    expect(within(categoryList).getByText('Bills')).toBeInTheDocument();
    expect(within(categoryList).getByText('Rp100.000')).toBeInTheDocument();
    expect(within(categoryList).getByText('Rp80.000')).toBeInTheDocument();

    const ownerCard = screen.getByTestId('report-member-owner');
    const memberCard = screen.getByTestId('report-member-member');
    expect(within(ownerCard).getByText('Rp100.000')).toBeInTheDocument();
    expect(within(memberCard).getByText('Rp80.000')).toBeInTheDocument();

    // Settlements remain separate from Rp180.000 expense total, with monthly activity distinct from month-end total
    expect(
      screen.getByTestId('report-settlement-activity-section'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('report-settlement-period-end-section'),
    ).toBeInTheDocument();
    expect(
      screen.getByTestId('report-settlement-active-summary'),
    ).toHaveTextContent('Rp40.000');
    expect(
      screen.getByTestId('report-settlement-reversed-summary'),
    ).toHaveTextContent('Rp25.000');
    expect(
      screen.getByTestId('report-settlement-period-end-total'),
    ).toHaveTextContent('Rp90.000');
    expect(
      screen.getByTestId('report-settlement-period-end-count'),
    ).toHaveTextContent('2 transaksi');
    expect(screen.getByText(/Salah nominal/)).toBeInTheDocument();
  });

  it('supports month/year boundary filtering, 6 vs 12 month trend toggle, and CSV export', async () => {
    const user = userEvent.setup();
    mockFetchMonthlyReport.mockImplementation(
      async ({ year, month, trendMonths = 6 }) =>
        makeReport({ year, month, trendMonths }),
    );

    renderReportsPage();

    await screen.findByTestId('report-total-expense');

    // Change month to Januari & year to previous year (year-boundary period)
    await user.selectOptions(
      screen.getByLabelText(/Pilih bulan laporan/i),
      '1',
    );
    await user.selectOptions(
      screen.getByLabelText(/Pilih tahun laporan/i),
      String(new Date().getFullYear() - 1),
    );

    await waitFor(() => {
      expect(mockFetchMonthlyReport).toHaveBeenCalledWith(
        expect.objectContaining({
          spaceId: SPACE_A,
          month: 1,
          trendMonths: 6,
        }),
      );
    });

    // Toggle to 12 Bulan trend
    await user.click(screen.getByRole('button', { name: '12 Bulan' }));

    await waitFor(() => {
      expect(mockFetchMonthlyReport).toHaveBeenCalledWith(
        expect.objectContaining({
          trendMonths: 12,
        }),
      );
    });
    expect(
      within(screen.getByTestId('report-trend-summary')).getAllByText(
        /transaksi/,
      ),
    ).toHaveLength(12);

    // Export CSV
    await user.click(screen.getByRole('button', { name: /Export CSV/i }));
    expect(mockDownloadCsv).toHaveBeenCalledTimes(1);
    expect(
      await screen.findByText('Laporan CSV berhasil diunduh.'),
    ).toBeInTheDocument();
  });

  it('updates automatically via Realtime invalidation on expense and settlement changes and isolates workspaces', async () => {
    mockFetchMonthlyReport
      .mockResolvedValueOnce(
        makeReport({ totalExpense: 100_000, ownerPaid: 100_000, memberPaid: 0 }),
      )
      .mockResolvedValueOnce(
        makeReport({
          totalExpense: 150_000,
          ownerPaid: 100_000,
          memberPaid: 50_000,
        }),
      )
      .mockResolvedValueOnce(
        makeReport({
          totalExpense: 150_000,
          ownerPaid: 100_000,
          memberPaid: 50_000,
          includeSettlements: true,
        }),
      );

    expect(getMonthlyReportQueryKey(SPACE_A, 2026, 1, 6)).not.toEqual(
      getMonthlyReportQueryKey(SPACE_B, 2026, 1, 6),
    );

    const view1 = renderReportsPage({ withRealtime: true, spaceId: SPACE_A });

    expect(
      await screen.findByTestId('report-total-expense'),
    ).toHaveTextContent('Rp100.000');

    const record = channelRegistry[0];
    const expenseInsert = record.onFilters.find(
      (f) =>
        f.filterConfig.table === 'expenses' &&
        f.filterConfig.event === 'INSERT',
    );
    const settlementUpdate = record.onFilters.find(
      (f) =>
        f.filterConfig.table === 'settlements' &&
        f.filterConfig.event === 'UPDATE',
    );

    // Foreign workspace event must be ignored
    act(() => {
      record.subscribeCallbacks[0]('SUBSCRIBED');
      expenseInsert?.handler({
        eventType: 'INSERT',
        table: 'expenses',
        new: { id: 'e-foreign', space_id: SPACE_B },
        old: {},
      });
    });

    // Active workspace expense INSERT triggers report refresh
    act(() => {
      expenseInsert?.handler({
        eventType: 'INSERT',
        table: 'expenses',
        new: { id: 'e-active', space_id: SPACE_A },
        old: {},
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('report-total-expense')).toHaveTextContent(
        'Rp150.000',
      );
    });

    // Active workspace settlement UPDATE (reversal) triggers report refresh
    act(() => {
      settlementUpdate?.handler({
        eventType: 'UPDATE',
        table: 'settlements',
        new: { id: 's-1', space_id: SPACE_A, status: 'reversed' },
        old: { id: 's-1', space_id: SPACE_A, status: 'active' },
      });
    });

    await waitFor(() => {
      expect(
        screen.getByTestId('report-settlement-reversed-summary'),
      ).toHaveTextContent('Rp25.000');
    });

    // Simulate browser refresh: remount loads consistent report
    view1.unmount();
    mockFetchMonthlyReport.mockResolvedValueOnce(
      makeReport({
        totalExpense: 150_000,
        ownerPaid: 100_000,
        memberPaid: 50_000,
        includeSettlements: true,
      }),
    );

    renderReportsPage({ withRealtime: true, spaceId: SPACE_A });
    expect(
      await screen.findByTestId('report-total-expense'),
    ).toHaveTextContent('Rp150.000');
    expect(
      screen.getByTestId('report-settlement-active-summary'),
    ).toHaveTextContent('Rp40.000');
  });

  it('clearly separates January activity/month-end status from February carryover & reversal events in UI and CSV export', async () => {
    const user = userEvent.setup();
    const janReport: MonthlyReportData = {
      ...makeReport({ year: 2026, month: 1, totalExpense: 180_000 }),
      settlementSummary: {
        activeTotal: 225_000,
        activeCount: 2,
        reversedTotal: 0,
        reversedCount: 0,
        periodEndActiveTotal: 225_000,
        periodEndActiveCount: 2,
      },
      settlements: [
        {
          id: 'settle-a',
          fromUserId: USER_B,
          fromDisplayName: 'Budi',
          toUserId: USER_A,
          toDisplayName: 'Andi',
          amount: 150_000,
          settledAt: '2026-01-05T10:00:00+07:00',
          note: 'Settlement A Januari',
          status: 'active',
          reversedAt: null,
          reversedBy: null,
          reversalReason: null,
        },
        {
          id: 'settle-b',
          fromUserId: USER_B,
          fromDisplayName: 'Budi',
          toUserId: USER_A,
          toDisplayName: 'Andi',
          amount: 75_000,
          settledAt: '2026-01-20T11:00:00+07:00',
          note: 'Settlement B Januari',
          status: 'active',
          reversedAt: null,
          reversedBy: null,
          reversalReason: null,
        },
      ],
    };

    const febReport: MonthlyReportData = {
      ...makeReport({
        year: 2026,
        month: 2,
        totalExpense: 0,
        prevExpense: 180_000,
        ownerPaid: 0,
        memberPaid: 0,
      }),
      settlementSummary: {
        activeTotal: 0,
        activeCount: 0,
        reversedTotal: 75_000,
        reversedCount: 1,
        periodEndActiveTotal: 150_000,
        periodEndActiveCount: 1,
      },
      settlements: [
        {
          id: 'settle-b',
          fromUserId: USER_B,
          fromDisplayName: 'Budi',
          toUserId: USER_A,
          toDisplayName: 'Andi',
          amount: 75_000,
          settledAt: '2026-01-20T11:00:00+07:00',
          note: 'Settlement B Januari',
          status: 'reversed',
          reversedAt: '2026-02-05T14:00:00+07:00',
          reversedBy: USER_A,
          reversalReason: 'Dibatalkan di Februari',
        },
      ],
    };

    mockFetchMonthlyReport.mockImplementation(async ({ month }) =>
      month === 1 ? janReport : febReport,
    );

    renderReportsPage();
    await screen.findByTestId('report-total-expense');

    // Select January 2026: Settlement A & B both active at month end
    await user.selectOptions(
      screen.getByLabelText(/Pilih bulan laporan/i),
      '1',
    );

    await waitFor(() => {
      expect(
        screen.getByTestId('report-settlement-active-summary'),
      ).toHaveTextContent('Rp225.000 (2)');
    });
    expect(
      screen.getByTestId('report-settlement-reversed-summary'),
    ).toHaveTextContent('Rp0 (0)');
    expect(
      screen.getByTestId('report-settlement-period-end-total'),
    ).toHaveTextContent('Rp225.000');
    expect(
      screen.getByTestId('report-settlement-period-end-count'),
    ).toHaveTextContent('2 transaksi');
    expect(
      within(screen.getByTestId('report-settlement-item-settle-b')).getByText(
        'Active',
      ),
    ).toBeInTheDocument();

    // Switch to February 2026: active_total is Rp0, reversed is Rp75.000 (Settlement B),
    // while periodEndActiveTotal retains Settlement A (Rp150.000, 1 transaksi)
    await user.selectOptions(
      screen.getByLabelText(/Pilih bulan laporan/i),
      '2',
    );

    await waitFor(() => {
      expect(
        screen.getByTestId('report-settlement-active-summary'),
      ).toHaveTextContent('Rp0 (0)');
    });
    expect(
      screen.getByTestId('report-settlement-reversed-summary'),
    ).toHaveTextContent('Rp75.000 (1)');
    expect(
      screen.getByTestId('report-settlement-period-end-total'),
    ).toHaveTextContent('Rp150.000');
    expect(
      screen.getByTestId('report-settlement-period-end-count'),
    ).toHaveTextContent('1 transaksi');

    const febItemB = screen.getByTestId('report-settlement-item-settle-b');
    expect(within(febItemB).getByText('Reversed')).toBeInTheDocument();
    expect(within(febItemB).getByText(/Dibatalkan di Februari/)).toBeInTheDocument();

    // CSV export receives February report containing both monthly activity and period-end cumulative summary
    await user.click(screen.getByRole('button', { name: /Export CSV/i }));
    expect(mockDownloadCsv).toHaveBeenCalledWith(febReport, 'Rumah Kita');
  });

  it('configures cursor={false} and high-contrast custom dark tooltips across all three Reports charts', async () => {
    mockFetchMonthlyReport.mockResolvedValueOnce(
      makeReport({
        year: 2026,
        month: 12,
        totalExpense: 175_000,
        prevExpense: 0,
        ownerPaid: 70_000,
        memberPaid: 105_000,
      }),
    );

    const { container } = renderReportsPage();
    expect(
      await screen.findByTestId('report-total-expense'),
    ).toHaveTextContent('Rp175.000');

    // Verify all 3 Recharts <Tooltip> instances disable grey cursor backdrop and disallow pointer interference
    expect(capturedTooltipProps.length).toBeGreaterThanOrEqual(3);
    for (const tooltipProps of capturedTooltipProps) {
      expect(tooltipProps.cursor).toBe(false);
      expect(tooltipProps.wrapperStyle).toMatchObject({
        pointerEvents: 'none',
      });
    }

    // Category PieChart tooltip avoids clamping onto the center of donut
    const categoryTooltip = capturedTooltipProps.find(
      (p) =>
        (p.content as { props?: { variant?: string } } | undefined)?.props
          ?.variant === 'category',
    );
    expect(categoryTooltip).toBeDefined();
    expect(categoryTooltip?.allowEscapeViewBox).toEqual({ x: true, y: true });

    // No default Recharts grey cursor rectangle rendered anywhere
    expect(container.querySelector('.recharts-tooltip-cursor')).toBeNull();

    // Verify ReportChartTooltip renders high-contrast dark theme & IDR formatting for all 3 charts
    const { rerender } = render(
      <ReportChartTooltip
        active
        variant="category"
        payload={[
          {
            name: 'Travel',
            value: 105_000,
            color: '#22C58B',
            payload: {
              categoryName: 'Travel',
              totalAmount: 105_000,
              transactionCount: 1,
              percentage: 60,
            },
          },
        ]}
      />,
    );
    const catTip = screen.getByTestId('report-tooltip-category');
    expect(catTip).toHaveClass('bg-[#0B0F14]/95', 'text-[#F3F6FA]');
    expect(catTip).toHaveTextContent('Travel');
    expect(catTip).toHaveTextContent('Rp105.000');
    expect(catTip).toHaveTextContent('1 transaksi • 60%');

    rerender(
      <ReportChartTooltip
        active
        variant="member"
        label="Andi (Anda)"
        payload={[
          {
            name: 'Total Dibayar',
            value: 70_000,
            payload: {
              name: 'Andi (Anda)',
              totalPaid: 70_000,
              paidCount: 2,
              totalShare: 87_500,
            },
          },
        ]}
      />,
    );
    const memTip = screen.getByTestId('report-tooltip-member');
    expect(memTip).toHaveClass('bg-[#0B0F14]/95', 'text-[#F3F6FA]');
    expect(memTip).toHaveTextContent('Andi (Anda)');
    expect(memTip).toHaveTextContent('Total Dibayar');
    expect(memTip).toHaveTextContent('Rp70.000');
    expect(memTip).toHaveTextContent('2x transaksi');
    expect(memTip).toHaveTextContent('Rp87.500');

    rerender(
      <ReportChartTooltip
        active
        variant="trend"
        label="2026-11"
        payload={[
          {
            name: 'Total Pengeluaran',
            value: 0,
            payload: {
              totalExpense: 0,
              transactionCount: 0,
            },
          },
        ]}
      />,
    );
    const trendTip = screen.getByTestId('report-tooltip-trend');
    expect(trendTip).toHaveClass('bg-[#0B0F14]/95', 'text-[#F3F6FA]');
    expect(trendTip).toHaveTextContent('2026-11');
    expect(trendTip).toHaveTextContent('Total Pengeluaran');
    expect(trendTip).toHaveTextContent('Rp0');
    expect(trendTip).toHaveTextContent('0 transaksi');

    // Inactive tooltip renders nothing
    rerender(<ReportChartTooltip active={false} variant="trend" payload={[]} />);
    expect(screen.queryByTestId('report-tooltip-trend')).not.toBeInTheDocument();

    // Verify Donut activeShape & Bar activeBar hover feedback wiring without altering geometry/values
    expect(capturedPieProps[0]?.activeShape).toBe(ActiveDonutShape);
    const memberBar = capturedBarProps.find((b) => b.dataKey === 'totalPaid');
    const trendBar = capturedBarProps.find((b) => b.dataKey === 'totalExpense');
    expect(memberBar?.fill).toBe('#22C58B');
    expect(memberBar?.activeBar).toBe(ActiveMemberBar);
    expect(trendBar?.fill).toBe('#38BDF8');
    expect(trendBar?.activeBar).toBe(ActiveTrendBar);

    // Verify rendered active shapes preserve size/value on bars, highlight colors, and expand donut slice
    const { container: svgContainer } = render(
      <svg>
        <ActiveDonutShape
          cx={100}
          cy={100}
          innerRadius={52}
          outerRadius={82}
          startAngle={0}
          endAngle={90}
          fill="#22C58B"
        />
        <ActiveMemberBar
          x={20}
          y={40}
          width={48}
          height={96}
          radius={[6, 6, 0, 0]}
        />
        <ActiveTrendBar
          x={80}
          y={30}
          width={36}
          height={110}
          radius={[6, 6, 0, 0]}
        />
        <ActiveTrendBar
          x={120}
          y={140}
          width={36}
          height={0}
          radius={[6, 6, 0, 0]}
        />
      </svg>,
    );

    const activeDonutGroup = within(svgContainer).getByTestId(
      'report-active-donut-sector',
    );
    const donutSectors = activeDonutGroup.querySelectorAll('.recharts-sector');
    expect(donutSectors).toHaveLength(2);
    expect(donutSectors[1]).toHaveAttribute('stroke', '#F3F6FA');

    const activeMemberRect = svgContainer.querySelector(
      '[data-testid="report-active-member-bar"]',
    );
    expect(activeMemberRect).toHaveAttribute('fill', '#3DD69F');
    expect(activeMemberRect).toHaveClass('transition-colors');

    const activeTrendRects = svgContainer.querySelectorAll(
      '[data-testid="report-active-trend-bar"]',
    );
    // Zero-height Rp0 month produces no active bar artifact (only the non-zero bar renders)
    expect(activeTrendRects).toHaveLength(1);
    expect(activeTrendRects[0]).toHaveAttribute('fill', '#67D0FC');
  });

  it('disables Export CSV during loading/error, renders empty workspace state & N/A badge, and formats negative MoM change without plus sign', async () => {
    const user = userEvent.setup();
    let resolvePending!: (val: MonthlyReportData) => void;
    mockFetchMonthlyReport.mockImplementationOnce(
      () =>
        new Promise<MonthlyReportData>((resolve) => {
          resolvePending = resolve;
        }),
    );

    renderReportsPage();
    expect(screen.getByTestId('reports-loading')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export CSV/i })).toBeDisabled();

    await waitFor(() => expect(resolvePending).toBeTypeOf('function'));
    await act(async () => {
      resolvePending(
        makeReport({
          year: 2026,
          month: 3,
          totalExpense: 0,
          prevExpense: 0,
          ownerPaid: 0,
          memberPaid: 0,
        }),
      );
    });

    await screen.findByTestId('report-total-expense');
    expect(screen.getByTestId('report-percentage-change')).toHaveTextContent('N/A');
    expect(
      screen.getByText(/Belum ada aktivitas pada/i),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export CSV/i })).toBeEnabled();

    // Error state keeps Export CSV disabled
    mockFetchMonthlyReport
      .mockRejectedValueOnce(new Error('Koneksi terputus'))
      .mockResolvedValueOnce(
        makeReport({
          year: 2026,
          month: 4,
          totalExpense: 40_000,
          prevExpense: 100_000,
          ownerPaid: 40_000,
          memberPaid: 0,
        }),
      );

    await user.selectOptions(
      screen.getByLabelText(/Pilih bulan laporan/i),
      '4',
    );

    expect(await screen.findByTestId('reports-error')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Export CSV/i })).toBeDisabled();

    await user.click(screen.getByRole('button', { name: /Coba Lagi/i }));
    await waitFor(() => {
      expect(screen.getByTestId('report-amount-change')).toHaveTextContent(
        '-Rp60.000',
      );
    });
    expect(screen.getByTestId('report-percentage-change')).toHaveTextContent(
      '-60%',
    );
  });

  it('preserves Number.MAX_SAFE_INTEGER display accuracy and isolates reports when switching between SPACE_A and SPACE_B', async () => {
    const maxSafe = Number.MAX_SAFE_INTEGER;
    mockFetchMonthlyReport.mockImplementation(async ({ spaceId }) => {
      if (spaceId === SPACE_A) {
        return makeReport({
          year: 2026,
          month: 5,
          totalExpense: maxSafe,
          prevExpense: 0,
          ownerPaid: maxSafe,
          memberPaid: 0,
        });
      }
      return makeReport({
        year: 2026,
        month: 5,
        totalExpense: 25_000,
        prevExpense: 0,
        ownerPaid: 10_000,
        memberPaid: 15_000,
      });
    });

    const viewA = renderReportsPage({ spaceId: SPACE_A });
    expect(
      await screen.findByTestId('report-total-expense'),
    ).toHaveTextContent('Rp9.007.199.254.740.991');
    viewA.unmount();

    renderReportsPage({ spaceId: SPACE_B });
    expect(
      await screen.findByTestId('report-total-expense'),
    ).toHaveTextContent('Rp25.000');
    expect(
      screen.queryByText('Rp9.007.199.254.740.991'),
    ).not.toBeInTheDocument();
  });
});
