import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  fetchWorkspaceCategories,
  manageCategory,
  updateProfileDisplayName,
  updateWorkspaceName,
  type ManageCategoryInput,
} from './categoryService';

export function useCategories(spaceId: string | undefined) {
  return useQuery({
    queryKey: ['categories', spaceId ?? null],
    queryFn: () => fetchWorkspaceCategories(spaceId!),
    enabled: Boolean(spaceId),
  });
}

export function useManageCategory(spaceId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (input: Omit<ManageCategoryInput, 'spaceId'>) =>
      manageCategory({ ...input, spaceId }),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['categories', spaceId] }),
        queryClient.invalidateQueries({ queryKey: ['expenses', spaceId] }),
      ]);
    },
  });
}

export function useUpdateProfileDisplayName() {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: ({
      userId,
      displayName,
    }: {
      userId: string;
      displayName: string;
    }) => updateProfileDisplayName(userId, displayName),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['workspace'] });
    },
  });
}

export function useUpdateWorkspaceName(spaceId: string) {
  const queryClient = useQueryClient();

  return useMutation({
    mutationFn: (name: string) => updateWorkspaceName(spaceId, name),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['workspace'] });
    },
  });
}
