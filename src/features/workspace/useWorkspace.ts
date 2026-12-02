import { useQuery } from '@tanstack/react-query';
import { useAuth } from '@/features/auth/useAuth';
import { fetchCurrentWorkspace } from './workspaceService';

export function useWorkspace() {
  const { user } = useAuth();

  return useQuery({
    queryKey: ['workspace', user?.id ?? null],
    queryFn: () => {
      if (!user) return Promise.resolve(null);
      return fetchCurrentWorkspace(user.id);
    },
    enabled: Boolean(user?.id),
  });
}
