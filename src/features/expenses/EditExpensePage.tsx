import { useState } from 'react';
import { Link, useNavigate, useOutletContext, useParams } from 'react-router-dom';
import { AlertCircle } from 'lucide-react';
import type { WorkspaceContextData } from '@/types/domain';
import { useCategories } from '@/features/settings/useCategories';
import {
  useActiveSettlementCount,
  useExpenseDetail,
  useUpdateExpense,
} from './useExpenses';
import { useToast } from '@/components/ui/Toast';
import { AppShell } from '@/components/layout/AppShell';
import { Button } from '@/components/ui/Button';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { ExpenseForm, type SubmittedExpensePayload } from './ExpenseForm';

export function EditExpensePage() {
  const { id = '' } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const workspace = useOutletContext<WorkspaceContextData>();
  const { showToast } = useToast();

  const { data: expense, isLoading: expenseLoading, error } = useExpenseDetail(id);
  const { data: categories, isLoading: categoriesLoading } = useCategories(
    workspace.space.id,
  );
  const { data: activeSettlementCount = 0 } = useActiveSettlementCount(
    workspace.space.id,
  );
  const updateMutation = useUpdateExpense(workspace.space.id);
  const [serverError, setServerError] = useState<string | null>(null);

  const handleUpdate = async (payload: SubmittedExpensePayload) => {
    if (!expense) return;
    setServerError(null);
    try {
      await updateMutation.mutateAsync({
        expense_id: expense.id,
        ...payload,
      });
      showToast('Perubahan pengeluaran berhasil disimpan.', 'success');
      navigate(`/expenses/${expense.id}`, { replace: true });
    } catch (err) {
      setServerError(
        err instanceof Error ? err.message : 'Gagal memperbarui pengeluaran.',
      );
    }
  };

  return (
    <AppShell
      title="Edit Pengeluaran"
      subtitle="Perbarui detail atau pembagian transaksi."
      workspace={workspace}
    >
      <div className="mx-auto max-w-2xl">
        {expenseLoading || categoriesLoading ? (
          <Card className="p-6 space-y-4">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-24 w-full" />
          </Card>
        ) : error ? (
          <Card className="p-6 text-center space-y-3">
            <AlertCircle className="mx-auto h-6 w-6 text-[#F16B75]" />
            <p className="text-sm text-[#F3F6FA]">
              Gagal memuat data pengeluaran.
            </p>
          </Card>
        ) : !expense ? (
          <Card className="p-6 text-center space-y-3">
            <p className="text-sm text-[#F3F6FA]">
              Pengeluaran tidak ditemukan atau sudah dihapus.
            </p>
            <Link to="/expenses" className="inline-block">
              <Button variant="secondary" size="sm">
                Kembali ke Expenses
              </Button>
            </Link>
          </Card>
        ) : (
          <ExpenseForm
            workspace={workspace}
            categories={categories ?? []}
            initialExpense={expense}
            activeSettlementCount={activeSettlementCount}
            submitLabel="Simpan Perubahan"
            isSubmitting={updateMutation.isPending}
            serverError={serverError}
            onCancel={() => navigate(`/expenses/${expense.id}`)}
            onSubmitPayload={handleUpdate}
          />
        )}
      </div>
    </AppShell>
  );
}
