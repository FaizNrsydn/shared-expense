import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  createExpense,
  fetchActiveSettlementCount,
  fetchExpenseById,
  fetchWorkspaceExpenses,
  softDeleteExpense,
  updateExpense,
} from './expenseService';
import {
  NET_BALANCE_FALLBACK_POLL_INTERVAL_MS,
  getNetBalanceQueryKey,
} from '@/features/split-bill/useNetBalance';
import { useWorkspaceRealtimeStatus } from '@/features/split-bill/WorkspaceRealtimeProvider';
import type { CreateExpenseInput, UpdateExpenseInput } from '@/types/domain';

export function useExpenses(spaceId: string | undefined) {
  const { isRealtimeManaged, isRealtimeConnected } =
    useWorkspaceRealtimeStatus();

  const shouldUseFallbackPolling =
    Boolean(spaceId) && isRealtimeManaged && !isRealtimeConnected;

  return useQuery({
    queryKey: ['expenses', spaceId ?? null],
    queryFn: () => fetchWorkspaceExpenses(spaceId!),
    enabled: Boolean(spaceId),
    refetchInterval: shouldUseFallbackPolling
      ? NET_BALANCE_FALLBACK_POLL_INTERVAL_MS
      : false,
  });
}

export function useExpenseDetail(expenseId: string | undefined) {
  return useQuery({
    queryKey: ['expense', expenseId ?? null],
    queryFn: () => fetchExpenseById(expenseId!),
    enabled: Boolean(expenseId),
  });
}

export function useActiveSettlementCount(spaceId: string | undefined) {
  return useQuery({
    queryKey: ['active-settlement-count', spaceId ?? null],
    queryFn: () => fetchActiveSettlementCount(spaceId!),
    enabled: Boolean(spaceId),
  });
}

export function useCreateExpense() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: CreateExpenseInput) => createExpense(input),
    onSuccess: async (_data, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['expenses', variables.space_id],
        }),
        queryClient.invalidateQueries({
          queryKey: getNetBalanceQueryKey(variables.space_id),
        }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
      ]);
    },
  });
}

export function useUpdateExpense(spaceId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: UpdateExpenseInput) => updateExpense(input),
    onSuccess: async (_data, variables) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['expenses', spaceId] }),
        queryClient.invalidateQueries({
          queryKey: ['expense', variables.expense_id],
        }),
        queryClient.invalidateQueries({
          queryKey: getNetBalanceQueryKey(spaceId),
        }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
      ]);
    },
  });
}

export function useSoftDeleteExpense(spaceId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (expenseId: string) => softDeleteExpense(expenseId),
    onSuccess: async (_data, expenseId) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['expenses', spaceId] }),
        queryClient.removeQueries({ queryKey: ['expense', expenseId] }),
        queryClient.invalidateQueries({
          queryKey: getNetBalanceQueryKey(spaceId),
        }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
      ]);
    },
  });
}
