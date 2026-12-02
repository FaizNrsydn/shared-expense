import { useQuery } from '@tanstack/react-query';
import type { WorkspaceMemberBalance } from '@/types/domain';
import { fetchWorkspaceBalance } from './balanceService';
import { useWorkspaceRealtimeStatus } from './WorkspaceRealtimeProvider';

export const NET_BALANCE_FALLBACK_POLL_INTERVAL_MS = 15_000;

export function getNetBalanceQueryKey(spaceId: string | undefined | null) {
  const normalizedSpaceId =
    typeof spaceId === 'string' && spaceId.trim().length > 0
      ? spaceId.trim()
      : null;
  return ['net-balance', normalizedSpaceId] as const;
}

/**
 * Fetches cumulative Net Balance for the active workspace using `balanceService.ts`.
 * - Query key isolates each workspace (`['net-balance', spaceId]`).
 * - Relies on `WorkspaceRealtimeProvider` invalidation when SUBSCRIBED,
 *   enabling gentle 15s fallback polling only when Realtime is managed and disconnected.
 */
export function useNetBalance(spaceId: string | undefined | null) {
  const normalizedSpaceId =
    typeof spaceId === 'string' && spaceId.trim().length > 0
      ? spaceId.trim()
      : null;

  const { isRealtimeManaged, isRealtimeConnected } =
    useWorkspaceRealtimeStatus();

  const shouldUseFallbackPolling =
    Boolean(normalizedSpaceId) && isRealtimeManaged && !isRealtimeConnected;

  return useQuery<[WorkspaceMemberBalance, WorkspaceMemberBalance], Error>({
    queryKey: getNetBalanceQueryKey(normalizedSpaceId),
    queryFn: () => fetchWorkspaceBalance(normalizedSpaceId!),
    enabled: Boolean(normalizedSpaceId),
    refetchInterval: shouldUseFallbackPolling
      ? NET_BALANCE_FALLBACK_POLL_INTERVAL_MS
      : false,
  });
}
