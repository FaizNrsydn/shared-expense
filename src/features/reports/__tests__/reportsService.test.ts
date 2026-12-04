import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildMonthlyReportCsv,
  formatCsvTextCell,
} from '../csvExport';
import {
  ReportsServiceError,
  fetchMonthlyReport,
  validateMonthlyReportResponse,
} from '../reportsService';

const { mockRpc } = vi.hoisted(() => ({
  mockRpc: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}));

const SPACE_ID = '33333333-3333-4333-8333-333333333333';
const USER_A = '11111111-1111-4111-8111-111111111111';
const USER_B = '22222222-2222-4222-8222-222222222222';

function makeRawReportPayload(overrides: Record<string, unknown> = {}) {
  return {
    overview: {
      year: 2026,
      month: 1,
      year_month: '2026-01',
      total_expense: 180_000,
      transaction_count: 2,
      previous_total_expense: 120_000,
      previous_transaction_count: 1,
      amount_change: 60_000,
    },
    categories: [
      {
        category_id: 'cat-food',
        category_name: 'Food & Drinks',
        category_icon: 'utensils',
        total_amount: 100_000,
        transaction_count: 1,
      },
      {
        category_id: 'cat-bills',
        category_name: 'Bills',
        category_icon: 'receipt',
        total_amount: 80_000,
        transaction_count: 1,
      },
    ],
    members: [
      {
        user_id: USER_A,
        display_name: 'Andi',
        role: 'owner',
        total_paid: 100_000,
        paid_count: 1,
        total_share: 80_000,
      },
      {
        user_id: USER_B,
        display_name: 'Budi',
        role: 'member',
        total_paid: 80_000,
        paid_count: 1,
        total_share: 100_000,
      },
    ],
    trend: [
      { year_month: '2025-08', total_expense: 0, transaction_count: 0 },
      { year_month: '2025-09', total_expense: 50_000, transaction_count: 1 },
      { year_month: '2025-10', total_expense: 90_000, transaction_count: 1 },
      { year_month: '2025-11', total_expense: 60_000, transaction_count: 1 },
      { year_month: '2025-12', total_expense: 120_000, transaction_count: 1 },
      { year_month: '2026-01', total_expense: 180_000, transaction_count: 2 },
    ],
    settlement_summary: {
      active_total: 40_000,
      active_count: 1,
      reversed_total: 25_000,
      reversed_count: 1,
      period_end_active_total: 40_000,
      period_end_active_count: 1,
    },
    settlements: [
      {
        id: 'settle-active',
        from_user_id: USER_B,
        from_display_name: 'Budi',
        to_user_id: USER_A,
        to_display_name: 'Andi',
        amount: 40_000,
        settled_at: '2026-01-01T00:30:00+07:00',
        note: 'Transfer awal tahun',
        status: 'active',
        reversed_at: null,
        reversed_by: null,
        reversal_reason: null,
      },
      {
        id: 'settle-reversed',
        from_user_id: USER_B,
        from_display_name: 'Budi',
        to_user_id: USER_A,
        to_display_name: 'Andi',
        amount: 25_000,
        settled_at: '2026-01-10T12:00:00+07:00',
        note: 'Salah input',
        status: 'reversed',
        reversed_at: '2026-01-10T13:00:00+07:00',
        reversed_by: USER_A,
        reversal_reason: 'Salah nominal',
      },
    ],
    ...overrides,
  };
}

describe('reportsService & csvExport — Phase 5', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('fetches and validates complete monthly report with percentage, trend changes, and settlements', async () => {
    mockRpc.mockResolvedValueOnce({
      data: makeRawReportPayload(),
      error: null,
    });

    const report = await fetchMonthlyReport({
      spaceId: ` ${SPACE_ID} `,
      year: 2026,
      month: 1,
      trendMonths: 6,
    });

    expect(mockRpc).toHaveBeenCalledWith('get_monthly_report', {
      p_space_id: SPACE_ID,
      p_year: 2026,
      p_month: 1,
      p_trend_months: 6,
    });
    expect(report.overview.totalExpense).toBe(180_000);
    expect(report.overview.amountChange).toBe(60_000);
    expect(report.overview.percentageChange).toBe(50);
    expect(report.categories[0].percentage).toBe(55.6);
    expect(report.categories[1].percentage).toBe(44.4);
    expect(report.members[0].contributionPercentage).toBe(55.6);
    expect(report.members[1].contributionPercentage).toBe(44.4);
    expect(report.trend[5].amountChangeFromPrev).toBe(60_000);
    expect(report.settlementSummary.activeTotal).toBe(40_000);
    expect(report.settlementSummary.reversedTotal).toBe(25_000);
    expect(report.settlementSummary.periodEndActiveTotal).toBe(40_000);
    expect(report.settlementSummary.periodEndActiveCount).toBe(1);
  });

  it('rejects invalid period parameters, unsafe BIGINT values, invalid period_end metrics, and invariant mismatches', async () => {
    await expect(
      fetchMonthlyReport({ spaceId: '', year: 2026, month: 1 }),
    ).rejects.toMatchObject({ code: 'INVALID_SPACE_ID' });

    await expect(
      fetchMonthlyReport({ spaceId: SPACE_ID, year: 2026, month: 13 }),
    ).rejects.toMatchObject({ code: 'INVALID_PERIOD' });

    expect(mockRpc).not.toHaveBeenCalled();

    // Unsafe integer beyond Number.MAX_SAFE_INTEGER in overview
    expect(() =>
      validateMonthlyReportResponse(
        makeRawReportPayload({
          overview: {
            year: 2026,
            month: 1,
            year_month: '2026-01',
            total_expense: '9007199254740992',
            transaction_count: 1,
            previous_total_expense: 0,
            previous_transaction_count: 0,
            amount_change: '9007199254740992',
          },
        }),
        2026,
        1,
        6,
      ),
    ).toThrow(expect.objectContaining({ code: 'UNSAFE_AMOUNT' }));

    // Unsafe integer beyond Number.MAX_SAFE_INTEGER in period_end_active_total
    expect(() =>
      validateMonthlyReportResponse(
        makeRawReportPayload({
          settlement_summary: {
            active_total: 40_000,
            active_count: 1,
            reversed_total: 25_000,
            reversed_count: 1,
            period_end_active_total: '9007199254740992',
            period_end_active_count: 1,
          },
        }),
        2026,
        1,
        6,
      ),
    ).toThrow(expect.objectContaining({ code: 'UNSAFE_AMOUNT' }));

    // Negative period_end_active_count rejected
    expect(() =>
      validateMonthlyReportResponse(
        makeRawReportPayload({
          settlement_summary: {
            active_total: 40_000,
            active_count: 1,
            reversed_total: 25_000,
            reversed_count: 1,
            period_end_active_total: 40_000,
            period_end_active_count: -1,
          },
        }),
        2026,
        1,
        6,
      ),
    ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));

    // Negative period_end_active_total rejected
    expect(() =>
      validateMonthlyReportResponse(
        makeRawReportPayload({
          settlement_summary: {
            active_total: 40_000,
            active_count: 1,
            reversed_total: 25_000,
            reversed_count: 1,
            period_end_active_total: -100,
            period_end_active_count: 1,
          },
        }),
        2026,
        1,
        6,
      ),
    ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));

    // Cumulative period_end_active_total cannot be less than active_total of the month
    expect(() =>
      validateMonthlyReportResponse(
        makeRawReportPayload({
          settlement_summary: {
            active_total: 40_000,
            active_count: 1,
            reversed_total: 25_000,
            reversed_count: 1,
            period_end_active_total: 10_000,
            period_end_active_count: 1,
          },
        }),
        2026,
        1,
        6,
      ),
    ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));

    // Member spending sum != overview total_expense
    expect(() =>
      validateMonthlyReportResponse(
        makeRawReportPayload({
          members: [
            {
              user_id: USER_A,
              display_name: 'Andi',
              role: 'owner',
              total_paid: 50_000,
              paid_count: 1,
              total_share: 80_000,
            },
            {
              user_id: USER_B,
              display_name: 'Budi',
              role: 'member',
              total_paid: 80_000,
              paid_count: 1,
              total_share: 100_000,
            },
          ],
        }),
        2026,
        1,
        6,
      ),
    ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));
  });

  it('sanitizes RPC database errors and handles network errors safely', async () => {
    mockRpc.mockResolvedValueOnce({
      data: null,
      error: {
        code: '42P01',
        message: 'relation "public.expenses" failed inside get_monthly_report',
      },
    });

    let caught: unknown;
    try {
      await fetchMonthlyReport({ spaceId: SPACE_ID, year: 2026, month: 1 });
    } catch (err) {
      caught = err;
    }

    expect(caught).toBeInstanceOf(ReportsServiceError);
    expect((caught as ReportsServiceError).code).toBe('RPC_ERROR');
    expect((caught as ReportsServiceError).message).not.toContain(
      'public.expenses',
    );

    mockRpc.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await expect(
      fetchMonthlyReport({ spaceId: SPACE_ID, year: 2026, month: 1 }),
    ).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
  });

  it('neutralizes CSV formula injection triggers while keeping numeric amounts, dates, and category names readable', () => {
    expect(formatCsvTextCell('=SUM(A1:A2)')).toBe('"\'=SUM(A1:A2)"');
    expect(formatCsvTextCell('+cmd|" /C calc"!A0')).toBe(
      '"\'+cmd|"" /C calc""!A0"',
    );
    expect(formatCsvTextCell('-2+3')).toBe('"\'-2+3"');
    expect(formatCsvTextCell('@SUM(1+1)')).toBe('"\'@SUM(1+1)"');
    expect(formatCsvTextCell('\t=1+1')).toBe('"\'\t=1+1"');
    expect(formatCsvTextCell('   =HYPERLINK("http://evil")')).toBe(
      '"\'   =HYPERLINK(""http://evil"")"',
    );
    expect(formatCsvTextCell('Food & Drinks')).toBe('"Food & Drinks"');

    const report = validateMonthlyReportResponse(
      makeRawReportPayload({
        categories: [
          {
            category_id: 'cat-1',
            category_name: '=CMD|calc',
            category_icon: 'utensils',
            total_amount: 100_000,
            transaction_count: 1,
          },
          {
            category_id: 'cat-2',
            category_name: 'Bills',
            category_icon: 'receipt',
            total_amount: 80_000,
            transaction_count: 1,
          },
        ],
      }),
      2026,
      1,
      6,
    );

    const csv = buildMonthlyReportCsv(report, '=WorkspaceInject');
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain('"\'=WorkspaceInject"');
    expect(csv).toContain('"\'=CMD|calc",1,100000,55.6');
    expect(csv).toContain('"Bills",1,80000,44.4');
    expect(csv).toContain('"2026-01",2,180000,60000');
    expect(csv).toContain('"Aktivitas Settlement Bulan Ini — Total Aktif (IDR)",40000,"Jumlah Aktif Bulan Ini",1');
    expect(csv).toContain('"Aktivitas Settlement Bulan Ini — Total Reversed (IDR)",25000,"Jumlah Reversed Bulan Ini",1');
    expect(csv).toContain('"Settlement Aktif Akhir Periode (IDR)",40000,"Jumlah Settlement Aktif Akhir Periode",1');
    expect(csv).toContain('"Budi","Andi",40000,"active"');
    expect(csv).toContain('"Salah nominal"');
  });

  it('aligns January active & February reversal/carryover settlement scenarios in service validation and CSV export', () => {
    // Settlement A (150_000, created Jan, stays active in Feb)
    // Settlement B (75_000, created Jan, reversed Feb)
    const janReport = validateMonthlyReportResponse(
      makeRawReportPayload({
        overview: {
          year: 2026,
          month: 1,
          year_month: '2026-01',
          total_expense: 180_000,
          transaction_count: 2,
          previous_total_expense: 120_000,
          previous_transaction_count: 1,
          amount_change: 60_000,
        },
        settlement_summary: {
          active_total: 225_000,
          active_count: 2,
          reversed_total: 0,
          reversed_count: 0,
          period_end_active_total: 225_000,
          period_end_active_count: 2,
        },
        settlements: [
          {
            id: 'settle-a',
            from_user_id: USER_B,
            from_display_name: 'Budi',
            to_user_id: USER_A,
            to_display_name: 'Andi',
            amount: 150_000,
            settled_at: '2026-01-05T10:00:00+07:00',
            note: 'Settlement A Januari',
            status: 'active',
            reversed_at: null,
            reversed_by: null,
            reversal_reason: null,
          },
          {
            id: 'settle-b',
            from_user_id: USER_B,
            from_display_name: 'Budi',
            to_user_id: USER_A,
            to_display_name: 'Andi',
            amount: 75_000,
            settled_at: '2026-01-20T11:00:00+07:00',
            note: 'Settlement B Januari',
            status: 'active',
            reversed_at: null,
            reversed_by: null,
            reversal_reason: null,
          },
        ],
      }),
      2026,
      1,
      6,
    );

    expect(janReport.settlementSummary).toEqual({
      activeTotal: 225_000,
      activeCount: 2,
      reversedTotal: 0,
      reversedCount: 0,
      periodEndActiveTotal: 225_000,
      periodEndActiveCount: 2,
    });
    expect(janReport.settlements.every((s) => s.status === 'active')).toBe(true);

    // February: no new active settlement (active_total = 0), Settlement B reversed (75_000),
    // and Settlement A remains active in period_end_active_total (150_000, count 1).
    const febReport = validateMonthlyReportResponse(
      makeRawReportPayload({
        overview: {
          year: 2026,
          month: 2,
          year_month: '2026-02',
          total_expense: 0,
          transaction_count: 0,
          previous_total_expense: 180_000,
          previous_transaction_count: 2,
          amount_change: -180_000,
        },
        categories: [],
        members: [
          {
            user_id: USER_A,
            display_name: 'Andi',
            role: 'owner',
            total_paid: 0,
            paid_count: 0,
            total_share: 0,
          },
          {
            user_id: USER_B,
            display_name: 'Budi',
            role: 'member',
            total_paid: 0,
            paid_count: 0,
            total_share: 0,
          },
        ],
        trend: [
          { year_month: '2025-09', total_expense: 50_000, transaction_count: 1 },
          { year_month: '2025-10', total_expense: 90_000, transaction_count: 1 },
          { year_month: '2025-11', total_expense: 60_000, transaction_count: 1 },
          { year_month: '2025-12', total_expense: 120_000, transaction_count: 1 },
          { year_month: '2026-01', total_expense: 180_000, transaction_count: 2 },
          { year_month: '2026-02', total_expense: 0, transaction_count: 0 },
        ],
        settlement_summary: {
          active_total: 0,
          active_count: 0,
          reversed_total: 75_000,
          reversed_count: 1,
          period_end_active_total: 150_000,
          period_end_active_count: 1,
        },
        settlements: [
          {
            id: 'settle-b',
            from_user_id: USER_B,
            from_display_name: 'Budi',
            to_user_id: USER_A,
            to_display_name: 'Andi',
            amount: 75_000,
            settled_at: '2026-01-20T11:00:00+07:00',
            note: 'Settlement B Januari',
            status: 'reversed',
            reversed_at: '2026-02-05T14:00:00+07:00',
            reversed_by: USER_A,
            reversal_reason: '=Reversal Februari',
          },
        ],
      }),
      2026,
      2,
      6,
    );

    expect(febReport.settlementSummary).toEqual({
      activeTotal: 0,
      activeCount: 0,
      reversedTotal: 75_000,
      reversedCount: 1,
      periodEndActiveTotal: 150_000,
      periodEndActiveCount: 1,
    });

    const febCsv = buildMonthlyReportCsv(febReport, 'Rumah Kita');
    expect(febCsv).toContain(
      '"Aktivitas Settlement Bulan Ini — Total Aktif (IDR)",0,"Jumlah Aktif Bulan Ini",0',
    );
    expect(febCsv).toContain(
      '"Aktivitas Settlement Bulan Ini — Total Reversed (IDR)",75000,"Jumlah Reversed Bulan Ini",1',
    );
    expect(febCsv).toContain(
      '"Settlement Aktif Akhir Periode (IDR)",150000,"Jumlah Settlement Aktif Akhir Periode",1',
    );
    expect(febCsv).toContain('"Budi","Andi",75000,"reversed"');
    expect(febCsv).toContain('"\'=Reversal Februari"');
  });

  it('accepts owner+owner and member+member while rejecting duplicate user_id, invalid role, 1 member, or >2 members', () => {
    const ownerOwner = validateMonthlyReportResponse(
      makeRawReportPayload({
        members: [
          {
            user_id: USER_A,
            display_name: 'Andi',
            role: 'owner',
            total_paid: 100_000,
            paid_count: 1,
            total_share: 80_000,
          },
          {
            user_id: USER_B,
            display_name: 'Budi',
            role: 'owner',
            total_paid: 80_000,
            paid_count: 1,
            total_share: 100_000,
          },
        ],
      }),
      2026,
      1,
      6,
    );
    expect(ownerOwner.members.map((m) => m.role)).toEqual(['owner', 'owner']);

    const memberMember = validateMonthlyReportResponse(
      makeRawReportPayload({
        members: [
          {
            user_id: USER_A,
            display_name: 'Andi',
            role: 'member',
            total_paid: 100_000,
            paid_count: 1,
            total_share: 80_000,
          },
          {
            user_id: USER_B,
            display_name: 'Budi',
            role: 'member',
            total_paid: 80_000,
            paid_count: 1,
            total_share: 100_000,
          },
        ],
      }),
      2026,
      1,
      6,
    );
    expect(memberMember.members.map((m) => m.role)).toEqual([
      'member',
      'member',
    ]);

    expect(() =>
      validateMonthlyReportResponse(
        makeRawReportPayload({
          members: [
            {
              user_id: USER_A,
              display_name: 'Andi',
              role: 'owner',
              total_paid: 180_000,
              paid_count: 2,
              total_share: 180_000,
            },
          ],
        }),
        2026,
        1,
        6,
      ),
    ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));

    expect(() =>
      validateMonthlyReportResponse(
        makeRawReportPayload({
          members: [
            {
              user_id: USER_A,
              display_name: 'Andi',
              role: 'owner',
              total_paid: 100_000,
              paid_count: 1,
              total_share: 80_000,
            },
            {
              user_id: USER_A,
              display_name: 'Andi Duplikat',
              role: 'member',
              total_paid: 80_000,
              paid_count: 1,
              total_share: 100_000,
            },
          ],
        }),
        2026,
        1,
        6,
      ),
    ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));

    expect(() =>
      validateMonthlyReportResponse(
        makeRawReportPayload({
          members: [
            {
              user_id: USER_A,
              display_name: 'Andi',
              role: 'admin',
              total_paid: 100_000,
              paid_count: 1,
              total_share: 80_000,
            },
            {
              user_id: USER_B,
              display_name: 'Budi',
              role: 'member',
              total_paid: 80_000,
              paid_count: 1,
              total_share: 100_000,
            },
          ],
        }),
        2026,
        1,
        6,
      ),
    ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));

    expect(() =>
      validateMonthlyReportResponse(
        makeRawReportPayload({
          members: [
            {
              user_id: USER_A,
              display_name: 'Andi',
              role: 'owner',
              total_paid: 100_000,
              paid_count: 1,
              total_share: 80_000,
            },
            {
              user_id: USER_B,
              display_name: 'Budi',
              role: 'member',
              total_paid: 80_000,
              paid_count: 1,
              total_share: 100_000,
            },
            {
              user_id: '44444444-4444-4444-8444-444444444444',
              display_name: 'Cici',
              role: 'member',
              total_paid: 0,
              paid_count: 0,
              total_share: 0,
            },
          ],
        }),
        2026,
        1,
        6,
      ),
    ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));
  });

  it('preserves exact safe-integer amounts up to 9007199254740991 in report & CSV and rejects 9007199254740992', () => {
    const safeReport = validateMonthlyReportResponse(
      makeRawReportPayload({
        overview: {
          year: 2026,
          month: 1,
          year_month: '2026-01',
          total_expense: Number.MAX_SAFE_INTEGER,
          transaction_count: 1,
          previous_total_expense: 0,
          previous_transaction_count: 0,
          amount_change: Number.MAX_SAFE_INTEGER,
        },
        categories: [
          {
            category_id: 'cat-food',
            category_name: 'Food & Drinks',
            category_icon: 'utensils',
            total_amount: Number.MAX_SAFE_INTEGER,
            transaction_count: 1,
          },
        ],
        members: [
          {
            user_id: USER_A,
            display_name: 'Andi',
            role: 'owner',
            total_paid: Number.MAX_SAFE_INTEGER,
            paid_count: 1,
            total_share: 4_503_599_627_370_496,
          },
          {
            user_id: USER_B,
            display_name: 'Budi',
            role: 'member',
            total_paid: 0,
            paid_count: 0,
            total_share: 4_503_599_627_370_495,
          },
        ],
        trend: [
          { year_month: '2025-08', total_expense: 0, transaction_count: 0 },
          { year_month: '2025-09', total_expense: 0, transaction_count: 0 },
          { year_month: '2025-10', total_expense: 0, transaction_count: 0 },
          { year_month: '2025-11', total_expense: 0, transaction_count: 0 },
          { year_month: '2025-12', total_expense: 0, transaction_count: 0 },
          {
            year_month: '2026-01',
            total_expense: Number.MAX_SAFE_INTEGER,
            transaction_count: 1,
          },
        ],
      }),
      2026,
      1,
      6,
    );

    const csv = buildMonthlyReportCsv(safeReport, 'Rumah Kita');
    expect(csv).toContain('9007199254740991');

    expect(() =>
      validateMonthlyReportResponse(
        makeRawReportPayload({
          overview: {
            year: 2026,
            month: 1,
            year_month: '2026-01',
            total_expense: '9007199254740992',
            transaction_count: 1,
            previous_total_expense: 0,
            previous_transaction_count: 0,
            amount_change: '9007199254740992',
          },
        }),
        2026,
        1,
        6,
      ),
    ).toThrow(expect.objectContaining({ code: 'UNSAFE_AMOUNT' }));
  });

  it('handles empty workspace zero-state cleanly and produces complete CSV with N/A and empty section markers', () => {
    const emptyReport = validateMonthlyReportResponse(
      makeRawReportPayload({
        overview: {
          year: 2026,
          month: 3,
          year_month: '2026-03',
          total_expense: 0,
          transaction_count: 0,
          previous_total_expense: 0,
          previous_transaction_count: 0,
          amount_change: 0,
        },
        categories: [],
        members: [
          {
            user_id: USER_A,
            display_name: 'Andi',
            role: 'owner',
            total_paid: 0,
            paid_count: 0,
            total_share: 0,
          },
          {
            user_id: USER_B,
            display_name: 'Budi',
            role: 'member',
            total_paid: 0,
            paid_count: 0,
            total_share: 0,
          },
        ],
        trend: [
          { year_month: '2025-10', total_expense: 0, transaction_count: 0 },
          { year_month: '2025-11', total_expense: 0, transaction_count: 0 },
          { year_month: '2025-12', total_expense: 0, transaction_count: 0 },
          { year_month: '2026-01', total_expense: 0, transaction_count: 0 },
          { year_month: '2026-02', total_expense: 0, transaction_count: 0 },
          { year_month: '2026-03', total_expense: 0, transaction_count: 0 },
        ],
        settlement_summary: {
          active_total: 0,
          active_count: 0,
          reversed_total: 0,
          reversed_count: 0,
          period_end_active_total: 0,
          period_end_active_count: 0,
        },
        settlements: [],
      }),
      2026,
      3,
      6,
    );

    expect(emptyReport.overview.percentageChange).toBeNull();
    expect(emptyReport.categories).toEqual([]);
    expect(emptyReport.members.map((m) => m.contributionPercentage)).toEqual([0, 0]);
    expect(emptyReport.settlements).toEqual([]);

    const csv = buildMonthlyReportCsv(emptyReport, 'Workspace Kosong');
    expect(csv).toContain('"Perubahan Persentase (%)","N/A"');
    expect(csv).toContain('"Tidak ada pengeluaran"');
    expect(csv).toContain('"Tidak ada aktivitas settlement pada bulan ini"');
  });

  it('handles leap-year February, negative MoM change, 12-month trends, and Asia/Jakarta midnight boundary timestamps in CSV', () => {
    const trend12 = Array.from({ length: 12 }, (_, idx) => {
      const date = new Date(2023, 2 + idx, 1); // 2023-03 .. 2024-02
      const ym = `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
      return {
        year_month: ym,
        total_expense: ym === '2024-01' ? 200_000 : ym === '2024-02' ? 50_000 : 0,
        transaction_count: ym === '2024-01' || ym === '2024-02' ? 1 : 0,
      };
    });

    const leapReport = validateMonthlyReportResponse(
      makeRawReportPayload({
        overview: {
          year: 2024,
          month: 2,
          year_month: '2024-02',
          total_expense: 50_000,
          transaction_count: 1,
          previous_total_expense: 200_000,
          previous_transaction_count: 1,
          amount_change: -150_000,
        },
        categories: [
          {
            category_id: 'cat-food',
            category_name: 'Food & Drinks',
            category_icon: 'utensils',
            total_amount: 50_000,
            transaction_count: 1,
          },
        ],
        members: [
          {
            user_id: USER_A,
            display_name: 'Andi',
            role: 'owner',
            total_paid: 50_000,
            paid_count: 1,
            total_share: 25_000,
          },
          {
            user_id: USER_B,
            display_name: 'Budi',
            role: 'member',
            total_paid: 0,
            paid_count: 0,
            total_share: 25_000,
          },
        ],
        trend: trend12,
        settlement_summary: {
          active_total: 25_000,
          active_count: 1,
          reversed_total: 0,
          reversed_count: 0,
          period_end_active_total: 25_000,
          period_end_active_count: 1,
        },
        settlements: [
          {
            id: 'settle-leap-wib',
            from_user_id: USER_B,
            from_display_name: 'Budi',
            to_user_id: USER_A,
            to_display_name: 'Andi',
            amount: 25_000,
            settled_at: '2024-02-29T16:30:00Z', // 29 Feb 2024 23:30 WIB (still Feb)
            note: 'Pelunasan akhir kabisat WIB',
            status: 'active',
            reversed_at: null,
            reversed_by: null,
            reversal_reason: null,
          },
        ],
      }),
      2024,
      2,
      12,
    );

    expect(leapReport.overview.amountChange).toBe(-150_000);
    expect(leapReport.overview.percentageChange).toBe(-75);
    expect(leapReport.trend).toHaveLength(12);
    expect(leapReport.trend[11].yearMonth).toBe('2024-02');
    expect(leapReport.trend[11].amountChangeFromPrev).toBe(-150_000);
    expect(leapReport.trend[11].percentageChangeFromPrev).toBe(-75);

    const csv = buildMonthlyReportCsv(leapReport, 'Rumah Kita');
    expect(csv).toContain('"2024-02"');
    expect(csv).toContain('"29 Feb 2024, 23:30 WIB"');
    expect(csv).toContain('"Perubahan Nominal vs Bulan Sebelumnya (IDR)",-150000');
  });

  it('rejects additional period bounds, RPC auth/permission/overflow errors, and structural payload tampering', async () => {
    await expect(
      fetchMonthlyReport({ spaceId: SPACE_ID, year: 1999, month: 1 }),
    ).rejects.toMatchObject({ code: 'INVALID_PERIOD' });
    await expect(
      fetchMonthlyReport({ spaceId: SPACE_ID, year: 2101, month: 1 }),
    ).rejects.toMatchObject({ code: 'INVALID_PERIOD' });
    await expect(
      fetchMonthlyReport({
        spaceId: SPACE_ID,
        year: 2026,
        month: 1,
        trendMonths: 3 as never,
      }),
    ).rejects.toMatchObject({ code: 'INVALID_PERIOD' });

    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { status: 401, code: 'PGRST301', message: 'JWT expired' },
    });
    await expect(
      fetchMonthlyReport({ spaceId: SPACE_ID, year: 2026, month: 1 }),
    ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });

    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { status: 403, code: '42501', message: 'Access denied' },
    });
    await expect(
      fetchMonthlyReport({ spaceId: SPACE_ID, year: 2026, month: 1 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { message: 'Workspace must have exactly 2 active members (found 0)' },
    });
    await expect(
      fetchMonthlyReport({ spaceId: SPACE_ID, year: 2026, month: 1 }),
    ).rejects.toMatchObject({ code: 'WORKSPACE_NOT_FOUND' });

    mockRpc.mockResolvedValueOnce({
      data: null,
      error: { code: '22003', message: 'Monthly report calculation exceeds BIGINT bounds' },
    });
    await expect(
      fetchMonthlyReport({ spaceId: SPACE_ID, year: 2026, month: 1 }),
    ).rejects.toMatchObject({ code: 'UNSAFE_AMOUNT' });

    // Category sum != overview total_expense
    expect(() =>
      validateMonthlyReportResponse(
        makeRawReportPayload({
          categories: [
            {
              category_id: 'cat-food',
              category_name: 'Food & Drinks',
              category_icon: 'utensils',
              total_amount: 50_000,
              transaction_count: 1,
            },
          ],
        }),
        2026,
        1,
        6,
      ),
    ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));

    // Category sum overflowing Number.MAX_SAFE_INTEGER across two categories
    expect(() =>
      validateMonthlyReportResponse(
        makeRawReportPayload({
          categories: [
            {
              category_id: 'cat-1',
              category_name: 'Cat 1',
              category_icon: 'tag',
              total_amount: 5_000_000_000_000_000,
              transaction_count: 1,
            },
            {
              category_id: 'cat-2',
              category_name: 'Cat 2',
              category_icon: 'tag',
              total_amount: 5_000_000_000_000_000,
              transaction_count: 1,
            },
          ],
        }),
        2026,
        1,
        6,
      ),
    ).toThrow(expect.objectContaining({ code: 'UNSAFE_AMOUNT' }));

    // Tampered settlement summary mismatching rows
    expect(() =>
      validateMonthlyReportResponse(
        makeRawReportPayload({
          settlement_summary: {
            active_total: 99_999,
            active_count: 1,
            reversed_total: 25_000,
            reversed_count: 1,
            period_end_active_total: 99_999,
            period_end_active_count: 1,
          },
        }),
        2026,
        1,
        6,
      ),
    ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));

    // Reversed settlement missing reversal_reason
    expect(() =>
      validateMonthlyReportResponse(
        makeRawReportPayload({
          settlements: [
            {
              id: 'settle-active',
              from_user_id: USER_B,
              from_display_name: 'Budi',
              to_user_id: USER_A,
              to_display_name: 'Andi',
              amount: 40_000,
              settled_at: '2026-01-01T00:30:00+07:00',
              note: null,
              status: 'active',
              reversed_at: null,
              reversed_by: null,
              reversal_reason: null,
            },
            {
              id: 'settle-bad-rev',
              from_user_id: USER_B,
              from_display_name: 'Budi',
              to_user_id: USER_A,
              to_display_name: 'Andi',
              amount: 25_000,
              settled_at: '2026-01-10T12:00:00+07:00',
              note: null,
              status: 'reversed',
              reversed_at: '2026-01-10T13:00:00+07:00',
              reversed_by: USER_A,
              reversal_reason: '   ',
            },
          ],
        }),
        2026,
        1,
        6,
      ),
    ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));
  });
});
