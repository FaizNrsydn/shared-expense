import { useMemo, useState } from 'react';
import { Link, useOutletContext } from 'react-router-dom';
import { Plus, ReceiptText, Search, AlertCircle } from 'lucide-react';
import type { WorkspaceContextData } from '@/types/domain';
import { useExpenses } from './useExpenses';
import { useCategories } from '@/features/settings/useCategories';
import { formatIDR } from '@/utils/currency';
import { formatExpenseDate } from '@/utils/date';
import { AppShell } from '@/components/layout/AppShell';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { CategoryIcon } from '@/components/ui/CategoryIcon';
import { EmptyState } from '@/components/ui/EmptyState';
import { Skeleton } from '@/components/ui/Skeleton';

export function ExpensesPage() {
  const workspace = useOutletContext<WorkspaceContextData>();
  const {
    data: expenses,
    isLoading,
    error,
    refetch,
  } = useExpenses(workspace.space.id);
  const { data: categories } = useCategories(workspace.space.id);

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState('all');
  const [selectedPayerId, setSelectedPayerId] = useState('all');

  const memberNameMap = useMemo(
    () =>
      new Map(workspace.members.map((m) => [m.user_id, m.display_name])),
    [workspace.members],
  );

  const filteredExpenses = useMemo(() => {
    const items = expenses ?? [];
    const needle = searchQuery.trim().toLowerCase();

    return items.filter((item) => {
      if (
        selectedCategoryId !== 'all' &&
        item.category_id !== selectedCategoryId
      ) {
        return false;
      }
      if (
        selectedPayerId !== 'all' &&
        item.paid_by_user_id !== selectedPayerId
      ) {
        return false;
      }
      if (needle) {
        const hay = `${item.title} ${item.note ?? ''}`.toLowerCase();
        if (!hay.includes(needle)) return false;
      }
      return true;
    });
  }, [expenses, searchQuery, selectedCategoryId, selectedPayerId]);

  const hasFilters =
    searchQuery.trim() !== '' ||
    selectedCategoryId !== 'all' ||
    selectedPayerId !== 'all';

  return (
    <AppShell
      title="Expenses"
      subtitle="Riwayat seluruh pengeluaran bersama dalam workspace."
      workspace={workspace}
      rightSlot={
        <Link to="/expenses/new">
          <Button size="sm">
            <Plus className="h-4 w-4" />
            <span>Tambah</span>
          </Button>
        </Link>
      }
    >
      <div className="space-y-4">
        <Card className="p-3.5 sm:p-4">
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="relative">
              <Search className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[#929EAD]" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Cari deskripsi atau catatan..."
                className="w-full h-10 rounded-xl bg-[#0B0F14] border border-[#263241] pl-9 pr-3 text-sm text-[#F3F6FA] placeholder:text-[#929EAD]/60 focus:outline-none focus:border-[#22C58B]"
              />
            </div>

            <select
              aria-label="Filter kategori"
              value={selectedCategoryId}
              onChange={(e) => setSelectedCategoryId(e.target.value)}
              className="w-full h-10 rounded-xl bg-[#0B0F14] border border-[#263241] px-3 text-sm text-[#F3F6FA] focus:outline-none focus:border-[#22C58B]"
            >
              <option value="all">Semua Kategori</option>
              {(categories ?? []).map((cat) => (
                <option key={cat.id} value={cat.id}>
                  {cat.name}
                  {!cat.is_active ? ' (Nonaktif)' : ''}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter pembayar"
              value={selectedPayerId}
              onChange={(e) => setSelectedPayerId(e.target.value)}
              className="w-full h-10 rounded-xl bg-[#0B0F14] border border-[#263241] px-3 text-sm text-[#F3F6FA] focus:outline-none focus:border-[#22C58B]"
            >
              <option value="all">Semua Pembayar</option>
              {workspace.members.map((member) => (
                <option key={member.user_id} value={member.user_id}>
                  Dibayar: {member.display_name}
                </option>
              ))}
            </select>
          </div>
        </Card>

        {isLoading ? (
          <div className="space-y-3">
            {[1, 2, 3].map((idx) => (
              <Card key={idx} className="p-4 space-y-2.5">
                <div className="flex justify-between">
                  <Skeleton className="h-5 w-44" />
                  <Skeleton className="h-5 w-24" />
                </div>
                <Skeleton className="h-4 w-56" />
              </Card>
            ))}
          </div>
        ) : error ? (
          <Card className="p-6 text-center space-y-3">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-[#F16B75]/15 text-[#F16B75]">
              <AlertCircle className="h-5 w-5" />
            </div>
            <p className="text-sm text-[#F3F6FA]">
              Gagal memuat daftar pengeluaran.
            </p>
            <p className="text-xs text-[#929EAD]">
              {error instanceof Error ? error.message : 'Terjadi kesalahan.'}
            </p>
            <Button variant="secondary" size="sm" onClick={() => void refetch()}>
              Coba Lagi
            </Button>
          </Card>
        ) : (expenses ?? []).length === 0 ? (
          <EmptyState
            icon={<ReceiptText className="h-6 w-6" />}
            title="Belum ada pengeluaran"
            description="Catat pengeluaran bersama pertama Anda untuk mulai melacak pembagian biaya dengan partner."
            action={
              <Link to="/expenses/new">
                <Button>
                  <Plus className="h-4 w-4" />
                  Catat Pengeluaran Pertama
                </Button>
              </Link>
            }
          />
        ) : filteredExpenses.length === 0 ? (
          <EmptyState
            icon={<Search className="h-6 w-6" />}
            title="Tidak ada pengeluaran yang cocok"
            description="Coba ubah kata kunci pencarian atau filter yang dipilih."
            action={
              hasFilters ? (
                <Button
                  variant="secondary"
                  onClick={() => {
                    setSearchQuery('');
                    setSelectedCategoryId('all');
                    setSelectedPayerId('all');
                  }}
                >
                  Reset Filter
                </Button>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-2.5">
            {filteredExpenses.map((expense) => {
              const payerName =
                memberNameMap.get(expense.paid_by_user_id) ?? 'Anggota';
              const isPaidByMe =
                expense.paid_by_user_id ===
                workspace.currentUserMember.user_id;

              return (
                <Link
                  key={expense.id}
                  to={`/expenses/${expense.id}`}
                  className="block group"
                >
                  <Card className="p-4 transition-colors group-hover:bg-[#1B2632] group-hover:border-[#344457]">
                    <div className="flex items-start justify-between gap-3">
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
                            <span>{formatExpenseDate(expense.expense_date)}</span>
                            <span>•</span>
                            <span>
                              {expense.category?.name ?? 'Tanpa Kategori'}
                            </span>
                            <span>•</span>
                            <span>
                              Dibayar oleh{' '}
                              <span className="text-[#F3F6FA] font-medium">
                                {payerName}
                                {isPaidByMe ? ' (Anda)' : ''}
                              </span>
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0 space-y-1">
                        <p className="text-sm sm:text-base font-semibold text-[#F3F6FA] tabular-nums">
                          {formatIDR(expense.total_amount)}
                        </p>
                        <Badge
                          variant={
                            expense.split_mode === 'equal' ? 'green' : 'neutral'
                          }
                        >
                          {expense.split_mode === 'equal' ? '50:50' : 'Custom'}
                        </Badge>
                      </div>
                    </div>
                  </Card>
                </Link>
              );
            })}
          </div>
        )}
      </div>
    </AppShell>
  );
}
