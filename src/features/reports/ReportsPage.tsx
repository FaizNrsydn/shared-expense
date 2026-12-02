import { useMemo, useState } from 'react';
import { useOutletContext } from 'react-router-dom';
import {
  AlertCircle,
  ArrowDownRight,
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Calendar,
  Download,
  HandCoins,
  PieChart as PieChartIcon,
  ReceiptText,
  RefreshCw,
  TrendingUp,
  Users,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Pie,
  PieChart,
  Rectangle,
  ResponsiveContainer,
  Sector,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { AppShell } from '@/components/layout/AppShell';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { CategoryIcon } from '@/components/ui/CategoryIcon';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';
import type {
  MonthlyReportTrendPeriod,
  WorkspaceContextData,
} from '@/types/domain';
import { formatIDR } from '@/utils/currency';
import {
  formatJakartaDateTime,
  formatJakartaYearMonth,
  getCurrentJakartaYearMonth,
} from '@/utils/date';
import { downloadMonthlyReportCsv } from './csvExport';
import { useMonthlyReports } from './useMonthlyReports';

const MONTH_OPTIONS = [
  { value: 1, label: 'Januari' },
  { value: 2, label: 'Februari' },
  { value: 3, label: 'Maret' },
  { value: 4, label: 'April' },
  { value: 5, label: 'Mei' },
  { value: 6, label: 'Juni' },
  { value: 7, label: 'Juli' },
  { value: 8, label: 'Agustus' },
  { value: 9, label: 'September' },
  { value: 10, label: 'Oktober' },
  { value: 11, label: 'November' },
  { value: 12, label: 'Desember' },
] as const;

const CHART_PALETTE = [
  '#22C58B',
  '#38BDF8',
  '#F4B860',
  '#A78BFA',
  '#F16B75',
  '#60A5FA',
  '#929EAD',
] as const;

interface DonutSectorRenderProps {
  cx?: number;
  cy?: number;
  innerRadius?: number;
  outerRadius?: number;
  startAngle?: number;
  endAngle?: number;
  fill?: string;
}

interface ActiveBarRenderProps {
  x?: number;
  y?: number;
  width?: number;
  height?: number;
  radius?: number | [number, number, number, number];
}

export function ActiveDonutShape(props: DonutSectorRenderProps) {
  const baseOuter =
    typeof props.outerRadius === 'number' ? props.outerRadius : 82;
  const baseInner =
    typeof props.innerRadius === 'number' ? props.innerRadius : 52;

  return (
    <g data-testid="report-active-donut-sector">
      <Sector
        cx={props.cx}
        cy={props.cy}
        innerRadius={baseOuter + 3}
        outerRadius={baseOuter + 7}
        startAngle={props.startAngle}
        endAngle={props.endAngle}
        fill={props.fill}
        fillOpacity={0.28}
      />
      <Sector
        cx={props.cx}
        cy={props.cy}
        innerRadius={Math.max(0, baseInner - 1)}
        outerRadius={baseOuter + 5}
        startAngle={props.startAngle}
        endAngle={props.endAngle}
        fill={props.fill}
        stroke="#F3F6FA"
        strokeWidth={1.5}
        strokeOpacity={0.85}
      />
    </g>
  );
}

function renderActiveBar(
  rawProps: unknown,
  activeFill: string,
  activeStroke: string,
  testId: string,
) {
  const props = (rawProps ?? {}) as ActiveBarRenderProps;
  const height = typeof props.height === 'number' ? props.height : 0;

  if (height <= 0) {
    return <g />;
  }

  return (
    <Rectangle
      data-testid={testId}
      x={props.x}
      y={props.y}
      width={props.width}
      height={height}
      radius={props.radius}
      fill={activeFill}
      stroke={activeStroke}
      strokeWidth={1.5}
      className="transition-colors duration-200 ease-out"
    />
  );
}

export function ActiveMemberBar(rawProps: ActiveBarRenderProps) {
  return renderActiveBar(
    rawProps,
    '#3DD69F',
    '#A7F3D0',
    'report-active-member-bar',
  );
}

export function ActiveTrendBar(rawProps: ActiveBarRenderProps) {
  return renderActiveBar(
    rawProps,
    '#67D0FC',
    '#BAE6FD',
    'report-active-trend-bar',
  );
}

interface ChartTooltipPayloadItem {
  name?: string | number;
  value?: number | string;
  color?: string;
  payload?: {
    categoryName?: string;
    totalAmount?: number;
    transactionCount?: number;
    percentage?: number;
    name?: string;
    totalPaid?: number;
    paidCount?: number;
    totalShare?: number;
    totalExpense?: number;
    fill?: string;
  };
}

export interface ReportChartTooltipProps {
  active?: boolean;
  payload?: readonly ChartTooltipPayloadItem[];
  label?: string | number;
  variant: 'category' | 'member' | 'trend';
}

export function ReportChartTooltip({
  active,
  payload,
  label,
  variant,
}: ReportChartTooltipProps) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }

  const item = payload[0];
  const raw = item?.payload;
  const numericValue = typeof item?.value === 'number' ? item.value : 0;

  if (variant === 'category') {
    const categoryName = raw?.categoryName ?? String(item?.name ?? '');
    const amount = raw?.totalAmount ?? numericValue;
    const accentColor = item?.color ?? raw?.fill ?? '#22C58B';

    return (
      <div
        data-testid="report-tooltip-category"
        className="min-w-[172px] rounded-xl border border-[#263241] bg-[#0B0F14]/95 px-3.5 py-2.5 text-[#F3F6FA] shadow-[0_12px_32px_rgba(0,0,0,0.55)] backdrop-blur-sm"
      >
        <div className="flex items-center gap-2">
          <span
            className="h-2.5 w-2.5 rounded-full shrink-0"
            style={{ backgroundColor: accentColor }}
          />
          <p className="text-xs font-semibold text-[#F3F6FA]">{categoryName}</p>
        </div>
        <p className="mt-1 text-sm font-semibold text-[#F3F6FA] tabular-nums">
          {formatIDR(amount)}
        </p>
        <p className="mt-0.5 text-[11px] text-[#929EAD] tabular-nums">
          {raw?.transactionCount ?? 0} transaksi
          {typeof raw?.percentage === 'number' ? ` • ${raw.percentage}%` : ''}
        </p>
      </div>
    );
  }

  if (variant === 'member') {
    const memberName = raw?.name ?? String(label ?? item?.name ?? '');
    const paidAmount = raw?.totalPaid ?? numericValue;

    return (
      <div
        data-testid="report-tooltip-member"
        className="min-w-[188px] rounded-xl border border-[#263241] bg-[#0B0F14]/95 px-3.5 py-2.5 text-[#F3F6FA] shadow-[0_12px_32px_rgba(0,0,0,0.55)] backdrop-blur-sm"
      >
        <p className="text-xs font-semibold text-[#F3F6FA]">{memberName}</p>
        <div className="mt-1.5 flex items-center justify-between gap-3">
          <span className="inline-flex items-center gap-1.5 text-xs text-[#929EAD]">
            <span className="h-2 w-2 rounded-full bg-[#22C58B]" />
            Total Dibayar
          </span>
          <span className="text-xs font-semibold text-[#22C58B] tabular-nums">
            {formatIDR(paidAmount)}
          </span>
        </div>
        {typeof raw?.paidCount === 'number' ? (
          <p className="mt-1 text-[11px] text-[#929EAD] tabular-nums">
            {raw.paidCount}x transaksi • Share {formatIDR(raw.totalShare ?? 0)}
          </p>
        ) : null}
      </div>
    );
  }

  const periodLabel = String(label ?? item?.name ?? '');
  const expenseAmount = raw?.totalExpense ?? numericValue;

  return (
    <div
      data-testid="report-tooltip-trend"
      className="min-w-[188px] rounded-xl border border-[#263241] bg-[#0B0F14]/95 px-3.5 py-2.5 text-[#F3F6FA] shadow-[0_12px_32px_rgba(0,0,0,0.55)] backdrop-blur-sm"
    >
      <p className="text-xs font-semibold text-[#F3F6FA]">{periodLabel}</p>
      <div className="mt-1.5 flex items-center justify-between gap-3">
        <span className="inline-flex items-center gap-1.5 text-xs text-[#929EAD]">
          <span className="h-2 w-2 rounded-full bg-[#38BDF8]" />
          Total Pengeluaran
        </span>
        <span className="text-xs font-semibold text-[#38BDF8] tabular-nums">
          {formatIDR(expenseAmount)}
        </span>
      </div>
      <p className="mt-1 text-[11px] text-[#929EAD] tabular-nums">
        {raw?.transactionCount ?? 0} transaksi
      </p>
    </div>
  );
}

function formatSignedIDR(amount: number): string {
  if (amount > 0) return `+${formatIDR(amount)}`;
  return formatIDR(amount);
}

function formatCompactIDR(value: number): string {
  if (Math.abs(value) >= 1_000_000) {
    return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}jt`;
  }
  if (Math.abs(value) >= 1_000) {
    return `${Math.round(value / 1_000)}rb`;
  }
  return String(value);
}

export function ReportsPage() {
  const workspace = useOutletContext<WorkspaceContextData>();
  const currentUserId = workspace.currentUserMember.user_id;
  const { showToast } = useToast();

  const currentJakartaYearMonth = getCurrentJakartaYearMonth();
  const [defaultYear, defaultMonth] = currentJakartaYearMonth
    .split('-')
    .map(Number);

  const [selectedYear, setSelectedYear] = useState(defaultYear);
  const [selectedMonth, setSelectedMonth] = useState(defaultMonth);
  const [trendMonths, setTrendMonths] =
    useState<MonthlyReportTrendPeriod>(6);

  const yearOptions = useMemo(() => {
    const years: number[] = [];
    for (let y = defaultYear - 3; y <= defaultYear + 1; y += 1) {
      years.push(y);
    }
    return years;
  }, [defaultYear]);

  const {
    data: report,
    isLoading,
    error,
    refetch,
  } = useMonthlyReports(
    workspace.space.id,
    selectedYear,
    selectedMonth,
    trendMonths,
  );

  const selectedPeriodLabel = formatJakartaYearMonth(
    `${selectedYear}-${String(selectedMonth).padStart(2, '0')}`,
  );

  const handleExportCsv = () => {
    if (!report) return;
    downloadMonthlyReportCsv(report, workspace.space.name);
    showToast('Laporan CSV berhasil diunduh.', 'success');
  };

  const memberChartData = useMemo(
    () =>
      (report?.members ?? []).map((m) => ({
        name: m.userId === currentUserId ? `${m.displayName} (Anda)` : m.displayName,
        totalPaid: m.totalPaid,
        totalShare: m.totalShare,
        paidCount: m.paidCount,
      })),
    [currentUserId, report?.members],
  );

  const trendChartData = useMemo(
    () =>
      (report?.trend ?? []).map((item) => ({
        name: item.yearMonth,
        totalExpense: item.totalExpense,
        transactionCount: item.transactionCount,
      })),
    [report?.trend],
  );

  const hasAnyMonthlyActivity = Boolean(
    report &&
      (report.overview.transactionCount > 0 || report.settlements.length > 0),
  );

  return (
    <AppShell
      title="Reports"
      subtitle={`Laporan keuangan bulanan (WIB) • ${workspace.space.name}`}
      workspace={workspace}
      rightSlot={
        <Button
          type="button"
          variant="secondary"
          size="sm"
          disabled={!report || isLoading || Boolean(error)}
          onClick={handleExportCsv}
        >
          <Download className="h-4 w-4" />
          <span>Export CSV</span>
        </Button>
      }
    >
      <div className="space-y-6">
        {/* Filters Bar */}
        <Card className="p-4">
          <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4">
            <div className="grid grid-cols-2 gap-3 sm:flex sm:items-end">
              <div className="space-y-1.5">
                <label
                  htmlFor="report-month-select"
                  className="block text-xs font-medium text-[#929EAD]"
                >
                  Bulan
                </label>
                <select
                  id="report-month-select"
                  aria-label="Pilih bulan laporan"
                  value={selectedMonth}
                  onChange={(e) => setSelectedMonth(Number(e.target.value))}
                  className="w-full sm:w-40 h-10 rounded-xl bg-[#0B0F14] border border-[#263241] px-3 text-sm text-[#F3F6FA] focus:outline-none focus:border-[#22C58B]"
                >
                  {MONTH_OPTIONS.map((opt) => (
                    <option key={opt.value} value={opt.value}>
                      {opt.label}
                    </option>
                  ))}
                </select>
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="report-year-select"
                  className="block text-xs font-medium text-[#929EAD]"
                >
                  Tahun
                </label>
                <select
                  id="report-year-select"
                  aria-label="Pilih tahun laporan"
                  value={selectedYear}
                  onChange={(e) => setSelectedYear(Number(e.target.value))}
                  className="w-full sm:w-28 h-10 rounded-xl bg-[#0B0F14] border border-[#263241] px-3 text-sm text-[#F3F6FA] focus:outline-none focus:border-[#22C58B]"
                >
                  {yearOptions.map((y) => (
                    <option key={y} value={y}>
                      {y}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2">
              <div className="inline-flex rounded-xl bg-[#0B0F14] border border-[#263241] p-1">
                <button
                  type="button"
                  aria-pressed={trendMonths === 6}
                  onClick={() => setTrendMonths(6)}
                  className={[
                    'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                    trendMonths === 6
                      ? 'bg-[#1B2632] text-[#F3F6FA]'
                      : 'text-[#929EAD] hover:text-[#F3F6FA]',
                  ].join(' ')}
                >
                  6 Bulan
                </button>
                <button
                  type="button"
                  aria-pressed={trendMonths === 12}
                  onClick={() => setTrendMonths(12)}
                  className={[
                    'rounded-lg px-3 py-1.5 text-xs font-medium transition-colors cursor-pointer',
                    trendMonths === 12
                      ? 'bg-[#1B2632] text-[#F3F6FA]'
                      : 'text-[#929EAD] hover:text-[#F3F6FA]',
                  ].join(' ')}
                >
                  12 Bulan
                </button>
              </div>
            </div>
          </div>
        </Card>

        {isLoading ? (
          <div data-testid="reports-loading" className="space-y-4">
            <div className="grid gap-3 sm:grid-cols-4">
              {[1, 2, 3, 4].map((idx) => (
                <Card key={idx} className="p-4 space-y-2">
                  <Skeleton className="h-3.5 w-28" />
                  <Skeleton className="h-7 w-36" />
                </Card>
              ))}
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card className="p-5 space-y-3">
                <Skeleton className="h-5 w-44" />
                <Skeleton className="h-52 w-full" />
              </Card>
              <Card className="p-5 space-y-3">
                <Skeleton className="h-5 w-44" />
                <Skeleton className="h-52 w-full" />
              </Card>
            </div>
          </div>
        ) : error || !report ? (
          <Card
            data-testid="reports-error"
            className="p-6 text-center space-y-3 border-[#F16B75]/30"
          >
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-[#F16B75]/15 text-[#F16B75]">
              <AlertCircle className="h-5 w-5" />
            </div>
            <p className="text-sm text-[#F3F6FA]">
              Gagal memuat laporan bulanan.
            </p>
            <p className="text-xs text-[#929EAD]">
              {error?.message ?? 'Silakan coba muat ulang laporan.'}
            </p>
            <Button
              type="button"
              variant="secondary"
              size="sm"
              onClick={() => void refetch()}
            >
              <RefreshCw className="h-3.5 w-3.5" />
              <span>Coba Lagi</span>
            </Button>
          </Card>
        ) : (
          <div className="space-y-6">
            {/* 1. Monthly Expense Overview */}
            <section aria-label="Ringkasan Pengeluaran Bulanan" className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Calendar className="h-4 w-4 text-[#22C58B]" />
                  <h2 className="text-base font-semibold text-[#F3F6FA]">
                    Monthly Expense Overview ({selectedPeriodLabel})
                  </h2>
                </div>
                <Badge variant="neutral">
                  {report.overview.transactionCount} Transaksi Aktif
                </Badge>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                <Card className="p-4 space-y-1">
                  <p className="text-xs text-[#929EAD]">
                    Total Pengeluaran Bulan Ini
                  </p>
                  <p
                    data-testid="report-total-expense"
                    className="text-xl font-semibold text-[#F3F6FA] tabular-nums"
                  >
                    {formatIDR(report.overview.totalExpense)}
                  </p>
                </Card>

                <Card className="p-4 space-y-1">
                  <p className="text-xs text-[#929EAD]">Jumlah Transaksi</p>
                  <p
                    data-testid="report-transaction-count"
                    className="text-xl font-semibold text-[#F3F6FA] tabular-nums"
                  >
                    {report.overview.transactionCount}
                  </p>
                </Card>

                <Card className="p-4 space-y-1">
                  <p className="text-xs text-[#929EAD]">
                    Pengeluaran Bulan Sebelumnya
                  </p>
                  <p
                    data-testid="report-previous-expense"
                    className="text-xl font-semibold text-[#929EAD] tabular-nums"
                  >
                    {formatIDR(report.overview.previousTotalExpense)}
                  </p>
                </Card>

                <Card className="p-4 space-y-1">
                  <p className="text-xs text-[#929EAD]">
                    Perubahan vs Bulan Sebelumnya
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <p
                      data-testid="report-amount-change"
                      className={[
                        'text-lg font-semibold tabular-nums',
                        report.overview.amountChange > 0
                          ? 'text-[#F16B75]'
                          : report.overview.amountChange < 0
                            ? 'text-[#22C58B]'
                            : 'text-[#F3F6FA]',
                      ].join(' ')}
                    >
                      {formatSignedIDR(report.overview.amountChange)}
                    </p>
                    {report.overview.percentageChange !== null ? (
                      <Badge
                        variant={
                          report.overview.amountChange > 0
                            ? 'red'
                            : report.overview.amountChange < 0
                              ? 'green'
                              : 'neutral'
                        }
                      >
                        {report.overview.amountChange > 0 ? (
                          <ArrowUpRight className="h-3 w-3 mr-0.5" />
                        ) : report.overview.amountChange < 0 ? (
                          <ArrowDownRight className="h-3 w-3 mr-0.5" />
                        ) : null}
                        <span data-testid="report-percentage-change">
                          {report.overview.percentageChange > 0 ? '+' : ''}
                          {report.overview.percentageChange}%
                        </span>
                      </Badge>
                    ) : (
                      <Badge variant="neutral">
                        <span data-testid="report-percentage-change">N/A</span>
                      </Badge>
                    )}
                  </div>
                </Card>
              </div>
            </section>

            {!hasAnyMonthlyActivity ? (
              <EmptyState
                icon={<ReceiptText className="h-6 w-6" />}
                title={`Belum ada aktivitas pada ${selectedPeriodLabel}`}
                description="Tidak ada pengeluaran aktif maupun settlement tercatat pada bulan yang dipilih. Ubah filter periode atau lihat tren jangka panjang di bawah."
              />
            ) : null}

            {/* 2. Category Breakdown & Member Spending */}
            <div className="grid gap-6 lg:grid-cols-2">
              {/* Category Breakdown */}
              <Card className="p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <PieChartIcon className="h-4 w-4 text-[#22C58B]" />
                    <h2 className="text-base font-semibold text-[#F3F6FA]">
                      Category Breakdown
                    </h2>
                  </div>
                  <Badge variant="neutral">
                    {report.categories.length} Kategori
                  </Badge>
                </div>

                {report.categories.length === 0 ? (
                  <div
                    data-testid="report-categories-empty"
                    className="rounded-xl bg-[#111821] border border-[#263241] p-6 text-center text-xs text-[#929EAD]"
                  >
                    Belum ada pengeluaran per kategori pada bulan ini.
                  </div>
                ) : (
                  <div className="space-y-4">
                    <div className="h-52 w-full min-w-0 [&_.recharts-sector]:transition-all [&_.recharts-sector]:duration-200 [&_.recharts-sector]:ease-out [&_.recharts-sector]:cursor-pointer">
                      <ResponsiveContainer width="100%" height="100%">
                        <PieChart>
                          <Pie
                            data={report.categories}
                            dataKey="totalAmount"
                            nameKey="categoryName"
                            innerRadius={52}
                            outerRadius={82}
                            paddingAngle={2}
                            activeShape={ActiveDonutShape}
                          >
                            {report.categories.map((cat, idx) => (
                              <Cell
                                key={cat.categoryId}
                                fill={
                                  CHART_PALETTE[idx % CHART_PALETTE.length]
                                }
                              />
                            ))}
                          </Pie>
                          <Tooltip
                            cursor={false}
                            offset={20}
                            allowEscapeViewBox={{ x: true, y: true }}
                            wrapperStyle={{
                              pointerEvents: 'none',
                              zIndex: 20,
                              outline: 'none',
                            }}
                            content={<ReportChartTooltip variant="category" />}
                          />
                        </PieChart>
                      </ResponsiveContainer>
                    </div>

                    <div
                      data-testid="report-category-list"
                      className="space-y-2"
                    >
                      {report.categories.map((cat, idx) => {
                        const swatchColor =
                          CHART_PALETTE[idx % CHART_PALETTE.length];
                        return (
                          <div
                            key={cat.categoryId}
                            className="rounded-xl bg-[#111821] border border-[#263241] px-3.5 py-2.5 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className="h-2.5 w-2.5 rounded-full shrink-0"
                                style={{ backgroundColor: swatchColor }}
                              />
                              <CategoryIcon
                                icon={cat.categoryIcon}
                                className="h-4 w-4 text-[#929EAD] shrink-0"
                              />
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-[#F3F6FA] truncate">
                                  {cat.categoryName}
                                </p>
                                <p className="text-[11px] text-[#929EAD]">
                                  {cat.transactionCount} transaksi
                                </p>
                              </div>
                            </div>
                            <div className="text-right shrink-0">
                              <p className="text-sm font-semibold text-[#F3F6FA] tabular-nums">
                                {formatIDR(cat.totalAmount)}
                              </p>
                              <p className="text-[11px] text-[#929EAD] tabular-nums">
                                {cat.percentage}%
                              </p>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}
              </Card>

              {/* Member Spending */}
              <Card className="p-5 sm:p-6 space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2">
                    <Users className="h-4 w-4 text-[#22C58B]" />
                    <h2 className="text-base font-semibold text-[#F3F6FA]">
                      Member Spending
                    </h2>
                  </div>
                  <Badge variant="neutral">Kontribusi Pembayaran</Badge>
                </div>

                <div className="h-44 w-full min-w-0 [&_.recharts-rectangle]:transition-colors [&_.recharts-rectangle]:duration-200 [&_.recharts-rectangle]:ease-out [&_.recharts-rectangle]:cursor-pointer">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={memberChartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#263241" />
                      <XAxis
                        dataKey="name"
                        tick={{ fill: '#929EAD', fontSize: 12 }}
                        axisLine={{ stroke: '#263241' }}
                      />
                      <YAxis
                        tickFormatter={(val) =>
                          formatCompactIDR(typeof val === 'number' ? val : 0)
                        }
                        tick={{ fill: '#929EAD', fontSize: 11 }}
                        axisLine={{ stroke: '#263241' }}
                      />
                      <Tooltip
                        cursor={false}
                        wrapperStyle={{
                          pointerEvents: 'none',
                          zIndex: 20,
                          outline: 'none',
                        }}
                        content={<ReportChartTooltip variant="member" />}
                      />
                      <Bar
                        dataKey="totalPaid"
                        name="Total Dibayar"
                        fill="#22C58B"
                        radius={[6, 6, 0, 0]}
                        activeBar={ActiveMemberBar}
                      />
                    </BarChart>
                  </ResponsiveContainer>
                </div>

                <div data-testid="report-member-list" className="space-y-2.5">
                  {report.members.map((member) => {
                    const isCurrentUser = member.userId === currentUserId;
                    return (
                      <div
                        key={member.userId}
                        data-testid={`report-member-${member.role}`}
                        className="rounded-xl bg-[#111821] border border-[#263241] p-3.5 space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <p className="text-sm font-semibold text-[#F3F6FA]">
                            {member.displayName}
                            {isCurrentUser ? ' (Anda)' : ''}
                          </p>
                          <Badge variant="neutral">
                            {member.contributionPercentage}% kontribusi
                          </Badge>
                        </div>
                        <div className="grid grid-cols-3 gap-2 text-xs">
                          <div>
                            <p className="text-[#929EAD]">Total Dibayar</p>
                            <p className="font-semibold text-[#22C58B] tabular-nums">
                              {formatIDR(member.totalPaid)}
                            </p>
                          </div>
                          <div>
                            <p className="text-[#929EAD]">Transaksi</p>
                            <p className="font-semibold text-[#F3F6FA] tabular-nums">
                              {member.paidCount}x
                            </p>
                          </div>
                          <div>
                            <p className="text-[#929EAD]">Total Share</p>
                            <p className="font-semibold text-[#F3F6FA] tabular-nums">
                              {formatIDR(member.totalShare)}
                            </p>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </Card>
            </div>

            {/* 3. Monthly Expense Trend (6 or 12 months) */}
            <Card className="p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <TrendingUp className="h-4 w-4 text-[#22C58B]" />
                  <div>
                    <h2 className="text-base font-semibold text-[#F3F6FA]">
                      Monthly Expense Trend ({trendMonths} Bulan)
                    </h2>
                    <p className="text-xs text-[#929EAD]">
                      Perbandingan pengeluaran aktif antarbulan hingga {selectedPeriodLabel}
                    </p>
                  </div>
                </div>
                <Badge variant="neutral">
                  <BarChart3 className="h-3 w-3 mr-1" />
                  {trendMonths} Periode
                </Badge>
              </div>

              <div className="h-64 w-full min-w-0 [&_.recharts-rectangle]:transition-colors [&_.recharts-rectangle]:duration-200 [&_.recharts-rectangle]:ease-out [&_.recharts-rectangle]:cursor-pointer">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={trendChartData}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#263241" />
                    <XAxis
                      dataKey="name"
                      tick={{ fill: '#929EAD', fontSize: 11 }}
                      axisLine={{ stroke: '#263241' }}
                    />
                    <YAxis
                      tickFormatter={(val) =>
                        formatCompactIDR(typeof val === 'number' ? val : 0)
                      }
                      tick={{ fill: '#929EAD', fontSize: 11 }}
                      axisLine={{ stroke: '#263241' }}
                    />
                    <Tooltip
                      cursor={false}
                      wrapperStyle={{
                        pointerEvents: 'none',
                        zIndex: 20,
                        outline: 'none',
                      }}
                      content={<ReportChartTooltip variant="trend" />}
                    />
                    <Bar
                      dataKey="totalExpense"
                      name="Total Pengeluaran"
                      fill="#38BDF8"
                      radius={[6, 6, 0, 0]}
                      activeBar={ActiveTrendBar}
                    />
                  </BarChart>
                </ResponsiveContainer>
              </div>

              <div
                data-testid="report-trend-summary"
                className="grid gap-2 sm:grid-cols-3 lg:grid-cols-6"
              >
                {report.trend.map((point) => (
                  <div
                    key={point.yearMonth}
                    className="rounded-xl bg-[#111821] border border-[#263241] p-3 space-y-0.5"
                  >
                    <p className="text-[11px] text-[#929EAD]">
                      {point.yearMonth}
                    </p>
                    <p className="text-xs sm:text-sm font-semibold text-[#F3F6FA] tabular-nums">
                      {formatIDR(point.totalExpense)}
                    </p>
                    <p className="text-[11px] text-[#929EAD] tabular-nums">
                      {point.transactionCount} transaksi
                    </p>
                  </div>
                ))}
              </div>
            </Card>

            {/* 4. Monthly Settlement History (Strictly Separate from Expenses) */}
            <Card className="p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <HandCoins className="h-4 w-4 text-[#22C58B]" />
                  <div>
                    <h2 className="text-base font-semibold text-[#F3F6FA]">
                      Monthly Settlement History
                    </h2>
                    <p className="text-xs text-[#929EAD]">
                      Aktivitas settlement &amp; reversal berbasis event (WIB) serta posisi aktif akhir bulan • tidak dihitung sebagai pengeluaran
                    </p>
                  </div>
                </div>
              </div>

              {/* A. Settlement Activity This Month vs B. Active Settlement at Month End */}
              <div className="grid gap-4 lg:grid-cols-2">
                <div
                  data-testid="report-settlement-activity-section"
                  className="rounded-xl bg-[#111821] border border-[#263241] p-4 space-y-3"
                >
                  <div>
                    <h3 className="text-sm font-semibold text-[#F3F6FA]">
                      Settlement Activity This Month
                    </h3>
                    <p className="text-xs text-[#929EAD]">
                      Event settlement aktif &amp; reversal yang terjadi selama {selectedPeriodLabel}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="rounded-lg bg-[#0B0F14] border border-[#263241] p-3 space-y-1">
                      <p className="text-[11px] text-[#929EAD]">
                        Active Settlement Bulan Ini
                      </p>
                      <p
                        data-testid="report-settlement-active-summary"
                        className="text-base font-semibold text-[#22C58B] tabular-nums"
                      >
                        {formatIDR(report.settlementSummary.activeTotal)} (
                        {report.settlementSummary.activeCount})
                      </p>
                    </div>

                    <div className="rounded-lg bg-[#0B0F14] border border-[#263241] p-3 space-y-1">
                      <p className="text-[11px] text-[#929EAD]">
                        Reversed Settlement Bulan Ini
                      </p>
                      <p
                        data-testid="report-settlement-reversed-summary"
                        className={[
                          'text-base font-semibold tabular-nums',
                          report.settlementSummary.reversedCount > 0
                            ? 'text-[#F16B75]'
                            : 'text-[#929EAD]',
                        ].join(' ')}
                      >
                        {formatIDR(report.settlementSummary.reversedTotal)} (
                        {report.settlementSummary.reversedCount})
                      </p>
                    </div>
                  </div>
                </div>

                <div
                  data-testid="report-settlement-period-end-section"
                  className="rounded-xl bg-[#111821] border border-[#263241] p-4 space-y-3"
                >
                  <div>
                    <h3 className="text-sm font-semibold text-[#F3F6FA]">
                      Active Settlement at Month End
                    </h3>
                    <p className="text-xs text-[#929EAD]">
                      Akumulasi seluruh settlement yang masih berstatus aktif hingga akhir {selectedPeriodLabel}
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div className="rounded-lg bg-[#0B0F14] border border-[#263241] p-3 space-y-1">
                      <p className="text-[11px] text-[#929EAD]">
                        Total Nominal Aktif Akhir Bulan
                      </p>
                      <p
                        data-testid="report-settlement-period-end-total"
                        className="text-base font-semibold text-[#F3F6FA] tabular-nums"
                      >
                        {formatIDR(
                          report.settlementSummary.periodEndActiveTotal,
                        )}
                      </p>
                    </div>

                    <div className="rounded-lg bg-[#0B0F14] border border-[#263241] p-3 space-y-1">
                      <p className="text-[11px] text-[#929EAD]">
                        Jumlah Settlement Aktif
                      </p>
                      <p
                        data-testid="report-settlement-period-end-count"
                        className="text-base font-semibold text-[#F3F6FA] tabular-nums"
                      >
                        {report.settlementSummary.periodEndActiveCount} transaksi
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              {report.settlements.length === 0 ? (
                <div
                  data-testid="report-settlements-empty"
                  className="rounded-xl bg-[#111821] border border-[#263241] p-6 text-center text-xs text-[#929EAD]"
                >
                  Tidak ada aktivitas settlement atau reversal baru pada {selectedPeriodLabel}.
                </div>
              ) : (
                <div
                  data-testid="report-settlement-list"
                  className="space-y-2.5"
                >
                  {report.settlements.map((s) => {
                    const isReversed = s.status === 'reversed';
                    return (
                      <div
                        key={s.id}
                        data-testid={`report-settlement-item-${s.id}`}
                        className="rounded-xl bg-[#111821] border border-[#263241] p-3.5 space-y-1.5"
                      >
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                          <div className="space-y-0.5 min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5 text-sm font-medium text-[#F3F6FA]">
                              <span>{s.fromDisplayName}</span>
                              <ArrowRight className="h-3.5 w-3.5 text-[#929EAD]" />
                              <span>{s.toDisplayName}</span>
                              <Badge variant={isReversed ? 'red' : 'green'}>
                                {isReversed ? 'Reversed' : 'Active'}
                              </Badge>
                            </div>
                            <p className="text-xs text-[#929EAD]">
                              {formatJakartaDateTime(s.settledAt)}
                              {s.note ? ` • ${s.note}` : ''}
                            </p>
                          </div>

                          <p
                            className={[
                              'text-sm sm:text-base font-semibold tabular-nums shrink-0',
                              isReversed
                                ? 'text-[#929EAD] line-through'
                                : 'text-[#22C58B]',
                            ].join(' ')}
                          >
                            {formatIDR(s.amount)}
                          </p>
                        </div>

                        {isReversed && s.reversalReason ? (
                          <p className="text-xs text-[#F16B75]">
                            Alasan pembatalan: {s.reversalReason}
                            {s.reversedAt
                              ? ` • Dibatalkan ${formatJakartaDateTime(s.reversedAt)}`
                              : ''}
                          </p>
                        ) : null}
                      </div>
                    );
                  })}
                </div>
              )}
            </Card>
          </div>
        )}
      </div>
    </AppShell>
  );
}
