import { useMemo } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  CalendarDays,
  Plus,
  ReceiptText,
  RefreshCw,
  Scale,
} from 'lucide-react';
import { AppShell } from '@/components/layout/AppShell';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { CategoryIcon } from '@/components/ui/CategoryIcon';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';
import { useExpenses } from '@/features/expenses/useExpenses';
import type {
  BalanceSummary,
  ExpenseWithDetails,
  WorkspaceContextData,
} from '@/types/domain';
import { formatIDR } from '@/utils/currency';
import {
  formatExpenseDate,
  formatJakartaYearMonth,
  getCurrentJakartaYearMonth,
} from '@/utils/date';
import { getBalanceSummary, safeAdd } from '@/utils/finance';
import { BalanceHeroCard } from './BalanceHeroCard';
import { useNetBalance } from './useNetBalance';

function compareStringsDesc(a: string, b: string): number {
  if (a > b) return -1;
  if (a < b) return 1;
  return 0;
}

function getShareForUser(
  expense: ExpenseWithDetails,
  userId: string | undefined,
): number {
  if (!userId) return 0;
  const share = expense.shares.find((s) => s.user_id === userId);
  return share ? share.share_amount : 0;
}

export function DashboardPage() {
  const workspace = useOutletContext<WorkspaceContextData>();
  const currentUserId = workspace.currentUserMember.user_id;
  const partnerMember =
    workspace.partnerMember ??
    workspace.members.find((m) => m.user_id !== currentUserId) ??
    null;
  const partnerName = partnerMember?.display_name ?? 'Partner';

  const memberNameMap = useMemo(
    () => new Map(workspace.members.map((m) => [m.user_id, m.display_name])),
    [workspace.members],
  );

  const {
    data: balances,
    isLoading: isBalanceLoading,
    error: balanceError,
    refetch: refetchBalance,
  } = useNetBalance(workspace.space.id);

  const {
    data: rawExpenses,
    isLoading: isExpensesLoading,
    error: expensesError,
    refetch: refetchExpenses,
  } = useExpenses(workspace.space.id);

  const balanceEvaluation = useMemo<{
    summary: BalanceSummary | null;
    error: Error | null;
  }>(() => {
    if (balanceError) {
      return {
        summary: null,
        error:
          balanceError instanceof Error
            ? balanceError
            : new Error('Gagal memuat saldo workspace.'),
      };
    }
    if (!balances) {
      return { summary: null, error: null };
    }
    try {
      return {
        summary: getBalanceSummary(currentUserId, balances),
        error: null,
      };
    } catch (err) {
      return {
        summary: null,
        error:
          err instanceof Error
            ? err
            : new Error('Data saldo workspace tidak valid.'),
      };
    }
  }, [balanceError, balances, currentUserId]);

  const currentYearMonth = getCurrentJakartaYearMonth();
  const currentMonthLabel = formatJakartaYearMonth(currentYearMonth);

  const activeExpenses = useMemo(
    () => (rawExpenses ?? []).filter((expense) => expense.deleted_at === null),
    [rawExpenses],
  );

  const monthlyOverview = useMemo<{
    totalSpend: number;
    currentUserPaid: number;
    partnerPaid: number;
    transactionCount: number;
    error: Error | null;
  }>(() => {
    if (!rawExpenses) {
      return {
        totalSpend: 0,
        currentUserPaid: 0,
        partnerPaid: 0,
        transactionCount: 0,
        error: null,
      };
    }

    try {
      let totalSpend = 0;
      let currentUserPaid = 0;
      let partnerPaid = 0;
      let transactionCount = 0;

      for (const expense of activeExpenses) {
        if (!expense.expense_date.startsWith(currentYearMonth)) {
          continue;
        }
        transactionCount += 1;
        totalSpend = safeAdd(
          totalSpend,
          expense.total_amount,
          'monthly total spend',
        );

        if (expense.paid_by_user_id === currentUserId) {
          currentUserPaid = safeAdd(
            currentUserPaid,
            expense.total_amount,
            'monthly current user paid',
          );
        } else if (
          partnerMember &&
          expense.paid_by_user_id === partnerMember.user_id
        ) {
          partnerPaid = safeAdd(
            partnerPaid,
            expense.total_amount,
            'monthly partner paid',
          );
        }
      }

      return {
        totalSpend,
        currentUserPaid,
        partnerPaid,
        transactionCount,
        error: null,
      };
    } catch (err) {
      return {
        totalSpend: 0,
        currentUserPaid: 0,
        partnerPaid: 0,
        transactionCount: 0,
        error:
          err instanceof Error
            ? err
            : new Error('Gagal menghitung ringkasan bulanan.'),
      };
    }
  }, [
    activeExpenses,
    currentUserId,
    currentYearMonth,
    partnerMember,
    rawExpenses,
  ]);

  const recentTransactions = useMemo(() => {
    return [...activeExpenses]
      .sort((a, b) => {
        const dateCmp = compareStringsDesc(a.expense_date, b.expense_date);
        if (dateCmp !== 0) return dateCmp;

        const createdCmp = compareStringsDesc(a.created_at, b.created_at);
        if (createdCmp !== 0) return createdCmp;

        return compareStringsDesc(a.id, b.id);
      })
      .slice(0, 5);
  }, [activeExpenses]);

  return (
    <AppShell
      title="Dashboard"
      subtitle={`Ringkasan saldo & pengeluaran • ${workspace.space.name}`}
      workspace={workspace}
      rightSlot={
        <Link to="/expenses/new">
          <Button size="sm">
            <Plus className="h-4 w-4" />
            <span>Tambah Pengeluaran</span>
          </Button>
        </Link>
      }
    >
      <div className="space-y-6">
        <BalanceHeroCard
          summary={balanceEvaluation.summary}
          partnerName={partnerName}
          isLoading={isBalanceLoading}
          error={balanceEvaluation.error}
          onRetry={() => void refetchBalance()}
          actionSlot={
            <Link to="/split-bill">
              <Button variant="secondary" size="sm">
                <Scale className="h-3.5 w-3.5" />
                <span>Lihat Split Bill</span>
              </Button>
            </Link>
          }
        />

        {/* Quick Actions */}
        <section
          aria-label="Aksi Cepat"
          className="grid gap-3 sm:grid-cols-3"
        >
          <Link to="/expenses/new" className="block group">
            <Card className="p-4 h-full transition-colors group-hover:bg-[#1B2632] group-hover:border-[#22C58B]/40 flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#22C58B]/15 text-[#22C58B]">
                  <Plus className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#F3F6FA]">
                    Tambah Pengeluaran
                  </p>
                  <p className="text-xs text-[#929EAD] truncate">
                    Catat tagihan equal atau custom
                  </p>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-[#929EAD] shrink-0 group-hover:text-[#F3F6FA]" />
            </Card>
          </Link>

          <Link to="/split-bill" className="block group">
            <Card className="p-4 h-full transition-colors group-hover:bg-[#1B2632] group-hover:border-[#344457] flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1B2632] text-[#F3F6FA] border border-[#263241]">
                  <Scale className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#F3F6FA]">
                    Lihat Split Bill
                  </p>
                  <p className="text-xs text-[#929EAD] truncate">
                    Saldo kedua anggota & timeline
                  </p>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-[#929EAD] shrink-0 group-hover:text-[#F3F6FA]" />
            </Card>
          </Link>

          <Link to="/expenses" className="block group">
            <Card className="p-4 h-full transition-colors group-hover:bg-[#1B2632] group-hover:border-[#344457] flex items-center justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#1B2632] text-[#F3F6FA] border border-[#263241]">
                  <ReceiptText className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-medium text-[#F3F6FA]">
                    Lihat Semua Transaksi
                  </p>
                  <p className="text-xs text-[#929EAD] truncate">
                    Filter, edit & kelola pengeluaran
                  </p>
                </div>
              </div>
              <ArrowRight className="h-4 w-4 text-[#929EAD] shrink-0 group-hover:text-[#F3F6FA]" />
            </Card>
          </Link>
        </section>

        {/* Monthly Overview */}
        <section aria-label="Ringkasan Bulan Berjalan">
          <Card className="p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2.5">
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#111821] border border-[#263241] text-[#22C58B]">
                  <CalendarDays className="h-4 w-4" />
                </div>
                <div>
                  <h2 className="text-base font-semibold text-[#F3F6FA]">
                    Monthly Overview
                  </h2>
                  <p className="text-xs text-[#929EAD]">
                    Pengeluaran aktif bulan {currentMonthLabel} (WIB) • tidak termasuk settlement
                  </p>
                </div>
              </div>
              {!isExpensesLoading && !expensesError && !monthlyOverview.error ? (
                <Badge variant="neutral">
                  {monthlyOverview.transactionCount} Transaksi
                </Badge>
              ) : null}
            </div>

            {isExpensesLoading ? (
              <div
                data-testid="monthly-overview-loading"
                className="grid gap-3 sm:grid-cols-3"
              >
                {[1, 2, 3].map((idx) => (
                  <div
                    key={idx}
                    className="rounded-xl bg-[#111821] border border-[#263241] p-4 space-y-2"
                  >
                    <Skeleton className="h-3.5 w-28" />
                    <Skeleton className="h-7 w-36" />
                  </div>
                ))}
              </div>
            ) : expensesError || monthlyOverview.error ? (
              <div
                data-testid="monthly-overview-error"
                className="rounded-xl bg-[#111821] border border-[#F16B75]/30 p-4 flex flex-wrap items-center justify-between gap-3"
              >
                <div className="flex items-center gap-2.5 text-xs sm:text-sm text-[#929EAD]">
                  <AlertCircle className="h-4 w-4 text-[#F16B75] shrink-0" />
                  <span>
                    {(expensesError instanceof Error
                      ? expensesError.message
                      : null) ??
                      monthlyOverview.error?.message ??
                      'Gagal memuat ringkasan bulan berjalan.'}
                  </span>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void refetchExpenses()}
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  <span>Coba Lagi</span>
                </Button>
              </div>
            ) : (
              <div
                data-testid="monthly-overview-stats"
                className="grid gap-3 sm:grid-cols-3"
              >
                <div className="rounded-xl bg-[#111821] border border-[#263241] p-4 space-y-1">
                  <p className="text-xs text-[#929EAD]">
                    Total Pengeluaran Bulan Ini
                  </p>
                  <p
                    data-testid="monthly-total-spend"
                    className="text-lg sm:text-xl font-semibold text-[#F3F6FA] tabular-nums"
                  >
                    {formatIDR(monthlyOverview.totalSpend)}
                  </p>
                </div>

                <div className="rounded-xl bg-[#111821] border border-[#263241] p-4 space-y-1">
                  <p className="text-xs text-[#929EAD] truncate">
                    Dibayar Anda ({workspace.currentUserMember.display_name})
                  </p>
                  <p
                    data-testid="monthly-current-user-paid"
                    className="text-lg sm:text-xl font-semibold text-[#22C58B] tabular-nums"
                  >
                    {formatIDR(monthlyOverview.currentUserPaid)}
                  </p>
                </div>

                <div className="rounded-xl bg-[#111821] border border-[#263241] p-4 space-y-1">
                  <p className="text-xs text-[#929EAD] truncate">
                    Dibayar {partnerName}
                  </p>
                  <p
                    data-testid="monthly-partner-paid"
                    className="text-lg sm:text-xl font-semibold text-[#F3F6FA] tabular-nums"
                  >
                    {formatIDR(monthlyOverview.partnerPaid)}
                  </p>
                </div>
              </div>
            )}
          </Card>
        </section>

        {/* Recent Transactions */}
        <section aria-label="Transaksi Terbaru" className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#F3F6FA]">
                Recent Transactions
              </h2>
              <p className="text-xs text-[#929EAD]">
                Pengeluaran bersama terbaru di workspace ini
              </p>
            </div>
            {activeExpenses.length > 0 ? (
              <Link
                to="/expenses"
                className="text-xs font-medium text-[#22C58B] hover:underline inline-flex items-center gap-1"
              >
                <span>Lihat Semua</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Link>
            ) : null}
          </div>

          {isExpensesLoading ? (
            <div data-testid="recent-transactions-loading" className="space-y-2.5">
              {[1, 2, 3].map((idx) => (
                <Card key={idx} className="p-4 space-y-2.5">
                  <div className="flex justify-between gap-3">
                    <Skeleton className="h-5 w-44" />
                    <Skeleton className="h-5 w-24" />
                  </div>
                  <Skeleton className="h-4 w-64" />
                </Card>
              ))}
            </div>
          ) : expensesError ? (
            <Card className="p-6 text-center space-y-3">
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-[#F16B75]/15 text-[#F16B75]">
                <AlertCircle className="h-5 w-5" />
              </div>
              <p className="text-sm text-[#F3F6FA]">
                Gagal memuat transaksi terbaru.
              </p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void refetchExpenses()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Coba Lagi</span>
              </Button>
            </Card>
          ) : recentTransactions.length === 0 ? (
            <EmptyState
              icon={<ReceiptText className="h-6 w-6" />}
              title="Belum ada transaksi"
              description="Tambahkan pengeluaran bersama pertama untuk mulai menghitung Net Balance otomatis."
              action={
                <Link to="/expenses/new">
                  <Button>
                    <Plus className="h-4 w-4" />
                    <span>Tambah Pengeluaran Pertama</span>
                  </Button>
                </Link>
              }
            />
          ) : (
            <div data-testid="recent-transactions-list" className="space-y-2.5">
              {recentTransactions.map((expense) => {
                const payerName =
                  memberNameMap.get(expense.paid_by_user_id) ?? 'Anggota';
                const isPaidByMe = expense.paid_by_user_id === currentUserId;
                const currentUserShare = getShareForUser(
                  expense,
                  currentUserId,
                );
                const partnerShare = getShareForUser(
                  expense,
                  partnerMember?.user_id,
                );

                return (
                  <Link
                    key={expense.id}
                    to={`/expenses/${expense.id}`}
                    className="block group"
                  >
                    <Card className="p-4 transition-colors group-hover:bg-[#1B2632] group-hover:border-[#344457]">
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#111821] border border-[#263241] text-[#22C58B]">
                            <CategoryIcon
                              icon={expense.category?.icon ?? 'tag'}
                              className="h-4 w-4"
                            />
                          </div>
                          <div className="min-w-0 space-y-1">
                            <p className="text-sm sm:text-base font-medium text-[#F3F6FA] truncate">
                              {expense.title}
                            </p>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#929EAD]">
                              <span>
                                {formatExpenseDate(expense.expense_date)}
                              </span>
                              <span>•</span>
                              <span>
                                {expense.category?.name ?? 'Tanpa Kategori'}
                              </span>
                              <span>•</span>
                              <span>
                                Pembayar:{' '}
                                <span className="text-[#F3F6FA] font-medium">
                                  {payerName}
                                  {isPaidByMe ? ' (Anda)' : ''}
                                </span>
                              </span>
                            </div>
                          </div>
                        </div>

                        <div className="sm:text-right shrink-0 space-y-1">
                          <p className="text-sm sm:text-base font-semibold text-[#F3F6FA] tabular-nums">
                            {formatIDR(expense.total_amount)}
                          </p>
                          <p className="text-xs text-[#929EAD] tabular-nums">
                            Anda: {formatIDR(currentUserShare)} • {partnerName}:{' '}
                            {formatIDR(partnerShare)}
                          </p>
                        </div>
                      </div>
                    </Card>
                  </Link>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </AppShell>
  );
}
