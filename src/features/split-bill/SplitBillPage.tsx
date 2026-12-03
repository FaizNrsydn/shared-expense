import { useMemo } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import {
  AlertCircle,
  ArrowRight,
  Clock,
  Info,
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
  BalanceDirectionStatus,
  BalanceSummary,
  ExpenseContributionItem,
  WorkspaceContextData,
  WorkspaceMemberBalance,
} from '@/types/domain';
import { formatIDR } from '@/utils/currency';
import { formatExpenseDate } from '@/utils/date';
import {
  calculateExpenseContributions,
  getBalanceSummary,
} from '@/utils/finance';
import { BalanceHeroCard } from './BalanceHeroCard';
import { useNetBalance } from './useNetBalance';

function formatSignedIDR(amount: number): string {
  if (amount > 0) return `+${formatIDR(amount)}`;
  return formatIDR(amount);
}

function getMemberStatusBadge(status: BalanceDirectionStatus): {
  label: string;
  variant: 'green' | 'red' | 'neutral';
} {
  switch (status) {
    case 'creditor':
      return { label: 'Creditor', variant: 'green' };
    case 'debtor':
      return { label: 'Debtor', variant: 'red' };
    default:
      return { label: 'Settled', variant: 'neutral' };
  }
}

export function SplitBillPage() {
  const workspace = useOutletContext<WorkspaceContextData>();
  const currentUserId = workspace.currentUserMember.user_id;
  const partnerMember =
    workspace.partnerMember ??
    workspace.members.find((m) => m.user_id !== currentUserId) ??
    null;
  const partnerName = partnerMember?.display_name ?? 'Partner';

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
    orderedMembers: [WorkspaceMemberBalance, WorkspaceMemberBalance] | null;
    error: Error | null;
  }>(() => {
    if (balanceError) {
      return {
        summary: null,
        orderedMembers: null,
        error:
          balanceError instanceof Error
            ? balanceError
            : new Error('Gagal memuat saldo workspace.'),
      };
    }

    if (!balances) {
      return { summary: null, orderedMembers: null, error: null };
    }

    try {
      const [first, second] = balances;
      if (!first || !second || first.user_id === second.user_id) {
        throw new Error('Identitas anggota pada saldo workspace tidak valid.');
      }

      const orderedMembers: [typeof first, typeof second] =
        first.role === 'member' && second.role === 'owner'
          ? [second, first]
          : [first, second];

      return {
        summary: getBalanceSummary(currentUserId, balances),
        orderedMembers,
        error: null,
      };
    } catch (err) {
      return {
        summary: null,
        orderedMembers: null,
        error:
          err instanceof Error
            ? err
            : new Error('Data saldo workspace tidak valid.'),
      };
    }
  }, [balanceError, balances, currentUserId]);

  const activeExpenses = useMemo(
    () => (rawExpenses ?? []).filter((expense) => expense.deleted_at === null),
    [rawExpenses],
  );

  const timelineResult = useMemo<{
    items: ExpenseContributionItem[];
    totalExpenseNetForCurrentUser: number;
    error: Error | null;
  }>(() => {
    if (expensesError) {
      return {
        items: [],
        totalExpenseNetForCurrentUser: 0,
        error:
          expensesError instanceof Error
            ? expensesError
            : new Error('Gagal memuat riwayat pengeluaran.'),
      };
    }

    if (!rawExpenses) {
      return {
        items: [],
        totalExpenseNetForCurrentUser: 0,
        error: null,
      };
    }

    try {
      const computed = calculateExpenseContributions(
        workspace.members,
        currentUserId,
        activeExpenses,
      );
      return {
        items: computed.items,
        totalExpenseNetForCurrentUser: computed.totalExpenseNetForCurrentUser,
        error: null,
      };
    } catch (err) {
      return {
        items: [],
        totalExpenseNetForCurrentUser: 0,
        error:
          err instanceof Error
            ? err
            : new Error('Gagal menghitung kontribusi pengeluaran.'),
      };
    }
  }, [activeExpenses, currentUserId, expensesError, rawExpenses, workspace.members]);

  const hasActiveSettlements = useMemo(
    () =>
      Boolean(
        balances?.some(
          (row) => row.settlements_sent > 0 || row.settlements_received > 0,
        ),
      ),
    [balances],
  );

  const fallbackMembers =
    workspace.members.length === 2
      ? workspace.members[0].role === 'member' &&
        workspace.members[1].role === 'owner'
        ? [workspace.members[1], workspace.members[0]]
        : [workspace.members[0], workspace.members[1]]
      : workspace.members;

  const ownerName =
    balanceEvaluation.orderedMembers?.[0].display_name ??
    fallbackMembers[0]?.display_name ??
    'Anggota 1';
  const memberName =
    balanceEvaluation.orderedMembers?.[1].display_name ??
    fallbackMembers[1]?.display_name ??
    'Anggota 2';

  return (
    <AppShell
      title="Split Bill"
      subtitle={`Ringkasan kompensasi saldo & kontribusi transaksi • ${workspace.space.name}`}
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
        />

        {/* Member Balance Overview (Owner & Member) */}
        <section aria-label="Ringkasan Saldo Anggota" className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#F3F6FA]">
                Balance Overview
              </h2>
              <p className="text-xs text-[#929EAD]">
                Perhitungan otomatis menggunakan metode Single Cumulative Net Balance
              </p>
            </div>
            <Badge variant="neutral">Zero-Sum Invariant</Badge>
          </div>

          {isBalanceLoading ? (
            <div
              data-testid="member-balance-loading"
              className="grid gap-4 sm:grid-cols-2"
            >
              {[1, 2].map((idx) => (
                <Card key={idx} className="p-5 space-y-4">
                  <div className="flex justify-between">
                    <Skeleton className="h-5 w-32" />
                    <Skeleton className="h-5 w-20 rounded-full" />
                  </div>
                  <Skeleton className="h-7 w-40" />
                  <div className="grid grid-cols-2 gap-3">
                    <Skeleton className="h-12 w-full" />
                    <Skeleton className="h-12 w-full" />
                  </div>
                </Card>
              ))}
            </div>
          ) : balanceEvaluation.error || !balanceEvaluation.orderedMembers ? (
            <Card
              data-testid="member-balance-error"
              className="p-6 text-center space-y-3 border-[#F16B75]/30"
            >
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-[#F16B75]/15 text-[#F16B75]">
                <AlertCircle className="h-5 w-5" />
              </div>
              <p className="text-sm text-[#F3F6FA]">
                Gagal memuat rincian saldo kedua anggota.
              </p>
              <p className="text-xs text-[#929EAD]">
                {balanceEvaluation.error?.message ?? 'Silakan muat ulang.'}
              </p>
              <Button
                variant="secondary"
                size="sm"
                onClick={() => void refetchBalance()}
              >
                <RefreshCw className="h-3.5 w-3.5" />
                <span>Coba Lagi</span>
              </Button>
            </Card>
          ) : (
            <div
              data-testid="member-balance-grid"
              className="grid gap-4 sm:grid-cols-2"
            >
              {balanceEvaluation.orderedMembers.map((member) => {
                const isCurrentUser = member.user_id === currentUserId;
                const statusBadge = getMemberStatusBadge(member.balance_status);
                const netColor =
                  member.net_balance > 0
                    ? 'text-[#22C58B]'
                    : member.net_balance < 0
                      ? 'text-[#F16B75]'
                      : 'text-[#F3F6FA]';

                return (
                  <Card
                    key={member.user_id}
                    data-testid={`member-balance-card-${member.role}`}
                    className="p-5 space-y-4"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 space-y-1">
                        <p className="text-base font-semibold text-[#F3F6FA] truncate">
                          {member.display_name}
                          {isCurrentUser ? ' (Anda)' : ''}
                        </p>
                        <p className="text-xs text-[#929EAD] capitalize">
                          Peran: {member.role}
                        </p>
                      </div>
                      <Badge variant={statusBadge.variant}>
                        {statusBadge.label}
                      </Badge>
                    </div>

                    <div className="rounded-xl bg-[#111821] border border-[#263241] p-3.5 space-y-1">
                      <p className="text-[11px] uppercase tracking-wider text-[#929EAD]">
                        Net Balance
                      </p>
                      <p
                        data-testid={`member-net-balance-${member.role}`}
                        className={[
                          'text-xl sm:text-2xl font-semibold tabular-nums',
                          netColor,
                        ].join(' ')}
                      >
                        {formatSignedIDR(member.net_balance)}
                      </p>
                    </div>

                    <div className="grid grid-cols-2 gap-3">
                      <div className="rounded-xl bg-[#111821] border border-[#263241] p-3 space-y-1">
                        <p className="text-[11px] text-[#929EAD]">Total Paid</p>
                        <p
                          data-testid={`member-total-paid-${member.role}`}
                          className="text-sm font-semibold text-[#F3F6FA] tabular-nums"
                        >
                          {formatIDR(member.total_paid)}
                        </p>
                      </div>
                      <div className="rounded-xl bg-[#111821] border border-[#263241] p-3 space-y-1">
                        <p className="text-[11px] text-[#929EAD]">
                          Total Shares
                        </p>
                        <p
                          data-testid={`member-total-shares-${member.role}`}
                          className="text-sm font-semibold text-[#F3F6FA] tabular-nums"
                        >
                          {formatIDR(member.total_shares)}
                        </p>
                      </div>
                    </div>
                  </Card>
                );
              })}
            </div>
          )}
        </section>

        {/* Expense Contribution Timeline */}
        <section
          aria-label="Timeline Kontribusi Pengeluaran"
          className="space-y-3"
        >
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-base font-semibold text-[#F3F6FA]">
                Expense Contribution Timeline
              </h2>
              <p className="text-xs text-[#929EAD]">
                Urutan kronologis pengeluaran aktif dan dampak kumulatifnya pada saldo Anda
              </p>
            </div>
            {!isExpensesLoading && !timelineResult.error ? (
              <Badge variant="neutral">
                {timelineResult.items.length} Transaksi Aktif
              </Badge>
            ) : null}
          </div>

          {isExpensesLoading ? (
            <div data-testid="timeline-loading" className="space-y-2.5">
              {[1, 2, 3].map((idx) => (
                <Card key={idx} className="p-4 space-y-2.5">
                  <div className="flex justify-between gap-3">
                    <Skeleton className="h-5 w-48" />
                    <Skeleton className="h-5 w-28" />
                  </div>
                  <Skeleton className="h-4 w-72 max-w-full" />
                </Card>
              ))}
            </div>
          ) : timelineResult.error ? (
            <Card
              data-testid="timeline-error"
              className="p-6 text-center space-y-3 border-[#F16B75]/30"
            >
              <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-[#F16B75]/15 text-[#F16B75]">
                <AlertCircle className="h-5 w-5" />
              </div>
              <p className="text-sm text-[#F3F6FA]">
                Gagal memuat timeline kontribusi pengeluaran.
              </p>
              <p className="text-xs text-[#929EAD]">
                {timelineResult.error.message}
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
          ) : timelineResult.items.length === 0 ? (
            <EmptyState
              icon={<ReceiptText className="h-6 w-6" />}
              title="Belum ada kontribusi pengeluaran"
              description="Setiap pengeluaran aktif akan tercatat secara kronologis di sini untuk menjelaskan pembentukan Net Balance."
              action={
                <Link to="/expenses/new">
                  <Button>
                    <Plus className="h-4 w-4" />
                    <span>Catat Pengeluaran</span>
                  </Button>
                </Link>
              }
            />
          ) : (
            <div data-testid="contribution-timeline-list" className="space-y-2.5">
              {timelineResult.items.map((item) => {
                const effectColor =
                  item.effectOnCurrentUser > 0
                    ? 'text-[#22C58B]'
                    : item.effectOnCurrentUser < 0
                      ? 'text-[#F16B75]'
                      : 'text-[#929EAD]';

                const runningColor =
                  item.runningExpenseBalance > 0
                    ? 'text-[#22C58B]'
                    : item.runningExpenseBalance < 0
                      ? 'text-[#F16B75]'
                      : 'text-[#F3F6FA]';

                return (
                  <Link
                    key={item.expenseId}
                    to={`/expenses/${item.expenseId}`}
                    className="block group"
                  >
                    <Card
                      data-testid={`timeline-item-${item.expenseId}`}
                      className="p-4 transition-colors group-hover:bg-[#1B2632] group-hover:border-[#344457]"
                    >
                      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3">
                        <div className="flex items-start gap-3 min-w-0">
                          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#111821] border border-[#263241] text-[#22C58B]">
                            <CategoryIcon
                              icon={item.categoryIcon}
                              className="h-4 w-4"
                            />
                          </div>
                          <div className="min-w-0 space-y-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <p className="text-sm sm:text-base font-medium text-[#F3F6FA] truncate">
                                {item.title}
                              </p>
                              <Badge variant="neutral">
                                {item.splitMode === 'equal' ? '50:50' : 'Custom'}
                              </Badge>
                            </div>
                            <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-[#929EAD]">
                              <span>{formatExpenseDate(item.expenseDate)}</span>
                              <span>•</span>
                              <span>
                                Dibayar:{' '}
                                <span className="text-[#F3F6FA] font-medium">
                                  {item.paidByName}
                                </span>
                              </span>
                              <span>•</span>
                              <span className="tabular-nums">
                                Total: {formatIDR(item.totalAmount)}
                              </span>
                            </div>
                            <p className="text-xs text-[#929EAD] tabular-nums">
                              Porsi {ownerName}: {formatIDR(item.shareOwner)} •
                              Porsi {memberName}: {formatIDR(item.shareMember)}
                            </p>
                          </div>
                        </div>

                        <div className="flex sm:flex-col items-center sm:items-end justify-between gap-2 shrink-0 border-t sm:border-t-0 border-[#263241] pt-2.5 sm:pt-0">
                          <div className="sm:text-right">
                            <p className="text-[11px] text-[#929EAD]">
                              Kontribusi ke Saldo
                            </p>
                            <p
                              data-testid={`timeline-effect-${item.expenseId}`}
                              className={[
                                'text-sm font-semibold tabular-nums',
                                effectColor,
                              ].join(' ')}
                            >
                              {formatSignedIDR(item.effectOnCurrentUser)}
                            </p>
                          </div>

                          <div className="flex items-center gap-2 sm:text-right">
                            <div>
                              <p className="text-[11px] text-[#929EAD]">
                                Running Balance
                              </p>
                              <p
                                data-testid={`timeline-running-${item.expenseId}`}
                                className={[
                                  'text-sm font-semibold tabular-nums',
                                  runningColor,
                                ].join(' ')}
                              >
                                {formatSignedIDR(item.runningExpenseBalance)}
                              </p>
                            </div>
                            <ArrowRight className="h-4 w-4 text-[#929EAD] group-hover:text-[#F3F6FA]" />
                          </div>
                        </div>
                      </div>
                    </Card>
                  </Link>
                );
              })}
            </div>
          )}

          {hasActiveSettlements && balanceEvaluation.summary ? (
            <Card className="p-4 border-[#263241] bg-[#111821] flex items-start gap-3 text-xs text-[#929EAD]">
              <Info className="h-4 w-4 text-[#22C58B] shrink-0 mt-0.5" />
              <div className="space-y-1">
                <p className="text-[#F3F6FA] font-medium">
                  Catatan Rekonsiliasi Settlement Aktif
                </p>
                <p className="tabular-nums">
                  Total kontribusi pengeluaran Anda:{' '}
                  <span className="text-[#F3F6FA] font-medium">
                    {formatSignedIDR(
                      timelineResult.totalExpenseNetForCurrentUser,
                    )}
                  </span>{' '}
                  • Net Balance akhir saat ini (termasuk settlement aktif):{' '}
                  <span className="text-[#F3F6FA] font-medium">
                    {formatSignedIDR(
                      balanceEvaluation.summary.currentUserBalance,
                    )}
                  </span>
                </p>
              </div>
            </Card>
          ) : null}
        </section>

        {/* Settlement Action Card */}
        <section aria-label="Informasi Settlement">
          <Card className="p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-[#263241]">
            <div className="flex items-start gap-3">
              <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#22C58B]/15 text-[#22C58B] border border-[#22C58B]/30">
                <Clock className="h-4 w-4" />
              </div>
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-2">
                  <h3 className="text-sm font-semibold text-[#F3F6FA]">
                    Pelunasan Utang (Settlement Management)
                  </h3>
                  <Badge variant="green">
                    <Scale className="h-3 w-3 mr-1" />
                    Aktif
                  </Badge>
                </div>
                <p className="text-xs text-[#929EAD]">
                  Catat pelunasan sebagian (partial), pelunasan penuh (full settlement), atau lihat riwayat pelunasan pada halaman Settlements.
                </p>
              </div>
            </div>
            <Link to="/settlements" className="shrink-0">
              <Button variant="secondary" size="sm">
                <span>Kelola Settlement</span>
                <ArrowRight className="h-3.5 w-3.5" />
              </Button>
            </Link>
          </Card>
        </section>
      </div>
    </AppShell>
  );
}
