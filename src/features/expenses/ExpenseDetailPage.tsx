import { useMemo, useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import {
  AlertCircle,
  AlertTriangle,
  ArrowLeft,
  Pencil,
  Trash2,
} from 'lucide-react';
import type { WorkspaceContextData } from '@/types/domain';
import {
  useActiveSettlementCount,
  useExpenseDetail,
  useSoftDeleteExpense,
} from './useExpenses';
import { formatIDR } from '@/utils/currency';
import { formatExpenseDate, formatJakartaDateTime } from '@/utils/date';
import { AppShell } from '@/components/layout/AppShell';
import { Badge } from '@/components/ui/Badge';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { CategoryIcon } from '@/components/ui/CategoryIcon';
import { Modal } from '@/components/ui/Modal';
import { Skeleton } from '@/components/ui/Skeleton';
import { useToast } from '@/components/ui/Toast';

export function ExpenseDetailPage() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const workspace = useOutletContext<WorkspaceContextData>();
  const { showToast } = useToast();

  const {
    data: expense,
    isLoading,
    error,
    refetch,
  } = useExpenseDetail(id);
  const { data: activeSettlementCount = 0 } = useActiveSettlementCount(
    workspace.space.id,
  );
  const deleteMutation = useSoftDeleteExpense(workspace.space.id);

  const [confirmOpen, setConfirmOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const memberMap = useMemo(
    () => new Map(workspace.members.map((m) => [m.user_id, m])),
    [workspace.members],
  );

  const handleConfirmDelete = async () => {
    if (!expense) return;
    setDeleteError(null);
    try {
      await deleteMutation.mutateAsync(expense.id);
      setConfirmOpen(false);
      showToast('Pengeluaran berhasil dihapus.', 'success');
      navigate('/expenses', { replace: true });
    } catch (err) {
      setDeleteError(
        err instanceof Error ? err.message : 'Gagal menghapus pengeluaran.',
      );
    }
  };

  return (
    <AppShell
      title="Detail Pengeluaran"
      subtitle="Rincian pembayar dan pembagian antar anggota."
      workspace={workspace}
      rightSlot={
        <Link to="/expenses">
          <Button variant="secondary" size="sm">
            <ArrowLeft className="h-4 w-4" />
            <span>Kembali</span>
          </Button>
        </Link>
      }
    >
      <div className="mx-auto max-w-2xl space-y-4">
        {isLoading ? (
          <Card className="p-6 space-y-4">
            <Skeleton className="h-8 w-48" />
            <Skeleton className="h-10 w-36" />
            <Skeleton className="h-24 w-full" />
          </Card>
        ) : error ? (
          <Card className="p-6 text-center space-y-3">
            <div className="mx-auto flex h-10 w-10 items-center justify-center rounded-xl bg-[#F16B75]/15 text-[#F16B75]">
              <AlertCircle className="h-5 w-5" />
            </div>
            <p className="text-sm text-[#F3F6FA]">
              Gagal memuat detail pengeluaran.
            </p>
            <Button variant="secondary" size="sm" onClick={() => void refetch()}>
              Coba Lagi
            </Button>
          </Card>
        ) : !expense ? (
          <Card className="p-6 text-center space-y-3">
            <p className="text-sm text-[#F3F6FA]">
              Pengeluaran tidak ditemukan atau sudah dihapus.
            </p>
            <Link to="/expenses" className="inline-block">
              <Button variant="secondary" size="sm">
                Kembali ke Daftar Pengeluaran
              </Button>
            </Link>
          </Card>
        ) : (
          <>
            <Card className="p-5 sm:p-6 space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-4">
                <div className="flex items-start gap-3 min-w-0">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#111821] border border-[#263241] text-[#22C58B]">
                    <CategoryIcon
                      icon={expense.category?.icon ?? 'tag'}
                      className="h-5 w-5"
                    />
                  </div>
                  <div className="min-w-0">
                    <h2 className="text-lg sm:text-xl font-semibold text-[#F3F6FA]">
                      {expense.title}
                    </h2>
                    <p className="text-xs text-[#929EAD] mt-0.5">
                      {expense.category?.name ?? 'Tanpa Kategori'} •{' '}
                      {formatExpenseDate(expense.expense_date)}
                    </p>
                  </div>
                </div>

                <div className="text-right">
                  <p className="text-2xl sm:text-3xl font-bold text-[#F3F6FA] tabular-nums">
                    {formatIDR(expense.total_amount)}
                  </p>
                  <Badge
                    variant={
                      expense.split_mode === 'equal' ? 'green' : 'neutral'
                    }
                    className="mt-1"
                  >
                    {expense.split_mode === 'equal'
                      ? 'Equal Split (50:50)'
                      : 'Custom Split'}
                  </Badge>
                </div>
              </div>

              <div className="grid gap-3 sm:grid-cols-2 pt-4 border-t border-[#263241]">
                <div className="rounded-xl bg-[#111821] border border-[#263241] p-3.5">
                  <p className="text-xs text-[#929EAD]">Dibayar Oleh</p>
                  <p className="mt-1 text-sm font-semibold text-[#F3F6FA]">
                    {memberMap.get(expense.paid_by_user_id)?.display_name ??
                      'Anggota'}
                    {expense.paid_by_user_id ===
                    workspace.currentUserMember.user_id
                      ? ' (Anda)'
                      : ''}
                  </p>
                </div>

                <div className="rounded-xl bg-[#111821] border border-[#263241] p-3.5">
                  <p className="text-xs text-[#929EAD]">Dicatat Pada</p>
                  <p className="mt-1 text-sm font-medium text-[#F3F6FA]">
                    {formatJakartaDateTime(expense.created_at)}
                  </p>
                </div>
              </div>

              <div className="space-y-2.5">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-[#929EAD]">
                  Rincian Bagian (Expense Shares)
                </h3>
                <div className="space-y-2">
                  {workspace.members.map((member) => {
                    const share = expense.shares.find(
                      (s) => s.user_id === member.user_id,
                    );
                    const isSelf =
                      member.user_id === workspace.currentUserMember.user_id;
                    return (
                      <div
                        key={member.user_id}
                        className="flex items-center justify-between rounded-xl bg-[#111821] border border-[#263241] px-4 py-3"
                      >
                        <div>
                          <p className="text-sm font-medium text-[#F3F6FA]">
                            {member.display_name}
                            {isSelf ? ' (Anda)' : ''}
                          </p>
                          <p className="text-[11px] capitalize text-[#929EAD]">
                            {member.role}
                          </p>
                        </div>
                        <p className="text-sm font-semibold text-[#F3F6FA] tabular-nums">
                          {formatIDR(share?.share_amount ?? 0)}
                        </p>
                      </div>
                    );
                  })}
                </div>
              </div>

              {expense.note && (
                <div className="rounded-xl bg-[#111821] border border-[#263241] p-3.5 space-y-1">
                  <p className="text-xs text-[#929EAD]">Catatan</p>
                  <p className="text-sm text-[#F3F6FA] whitespace-pre-wrap">
                    {expense.note}
                  </p>
                </div>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2.5 pt-2 border-t border-[#263241]">
                <Button
                  variant="danger"
                  onClick={() => {
                    setDeleteError(null);
                    setConfirmOpen(true);
                  }}
                >
                  <Trash2 className="h-4 w-4" />
                  Hapus
                </Button>
                <Link to={`/expenses/${expense.id}/edit`}>
                  <Button variant="secondary">
                    <Pencil className="h-4 w-4" />
                    Edit Pengeluaran
                  </Button>
                </Link>
              </div>
            </Card>

            <Modal
              open={confirmOpen}
              onClose={() => setConfirmOpen(false)}
              title="Hapus Pengeluaran?"
              description="Pengeluaran akan dihapus secara soft delete dan dikecualikan dari perhitungan saldo aktif."
              footer={
                <>
                  <Button
                    variant="secondary"
                    onClick={() => setConfirmOpen(false)}
                    disabled={deleteMutation.isPending}
                  >
                    Batal
                  </Button>
                  <Button
                    variant="danger"
                    onClick={handleConfirmDelete}
                    isLoading={deleteMutation.isPending}
                  >
                    Ya, Hapus Pengeluaran
                  </Button>
                </>
              }
            >
              <div className="space-y-3">
                <p className="text-sm text-[#929EAD]">
                  Anda akan menghapus{' '}
                  <span className="font-medium text-[#F3F6FA]">
                    {expense.title}
                  </span>{' '}
                  senilai{' '}
                  <span className="font-medium text-[#F3F6FA] tabular-nums">
                    {formatIDR(expense.total_amount)}
                  </span>
                  .
                </p>

                {activeSettlementCount > 0 && (
                  <div className="flex items-start gap-2 rounded-xl border border-[#F4B860]/40 bg-[#F4B860]/10 p-3 text-xs text-[#F4B860]">
                    <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
                    <span>
                      Peringatan: Workspace memiliki {activeSettlementCount}{' '}
                      settlement aktif. Menghapus pengeluaran ini dapat mengubah
                      nominal atau arah saldo bersih saat ini.
                    </span>
                  </div>
                )}

                {deleteError && (
                  <p className="text-xs text-[#F16B75]">{deleteError}</p>
                )}
              </div>
            </Modal>
          </>
        )}
      </div>
    </AppShell>
  );
}
