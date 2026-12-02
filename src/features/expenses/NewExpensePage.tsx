import { useState } from 'react';
import { useNavigate, useOutletContext } from 'react-router-dom';
import type { WorkspaceContextData } from '@/types/domain';
import { useCategories } from '@/features/settings/useCategories';
import { useCreateExpense } from './useExpenses';
import { useToast } from '@/components/ui/Toast';
import { AppShell } from '@/components/layout/AppShell';
import { Card } from '@/components/ui/Card';
import { Skeleton } from '@/components/ui/Skeleton';
import { ExpenseForm, type SubmittedExpensePayload } from './ExpenseForm';

export function NewExpensePage() {
  const navigate = useNavigate();
  const workspace = useOutletContext<WorkspaceContextData>();
  const { showToast } = useToast();

  const { data: categories, isLoading: categoriesLoading } = useCategories(
    workspace.space.id,
  );
  const createMutation = useCreateExpense();
  const [serverError, setServerError] = useState<string | null>(null);

  const handleCreate = async (payload: SubmittedExpensePayload) => {
    setServerError(null);
    try {
      await createMutation.mutateAsync({
        space_id: workspace.space.id,
        ...payload,
      });
      showToast('Pengeluaran berhasil dicatat.', 'success');
      navigate('/expenses', { replace: true });
    } catch (err) {
      setServerError(
        err instanceof Error ? err.message : 'Gagal menyimpan pengeluaran.',
      );
    }
  };

  return (
    <AppShell
      title="Tambah Pengeluaran"
      subtitle="Catat pengeluaran baru dan tentukan pembagiannya."
      workspace={workspace}
    >
      <div className="mx-auto max-w-2xl">
        {categoriesLoading ? (
          <Card className="p-6 space-y-4">
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-10 w-full" />
            <Skeleton className="h-24 w-full" />
          </Card>
        ) : (
          <ExpenseForm
            workspace={workspace}
            categories={categories ?? []}
            activeSettlementCount={0}
            submitLabel="Simpan Pengeluaran"
            isSubmitting={createMutation.isPending}
            serverError={serverError}
            onCancel={() => navigate('/expenses')}
            onSubmitPayload={handleCreate}
          />
        )}
      </div>
    </AppShell>
  );
}
