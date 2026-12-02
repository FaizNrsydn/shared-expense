import { useQuery } from '@tanstack/react-query';
import { NET_BALANCE_FALLBACK_POLL_INTERVAL_MS } from '@/features/split-bill/useNetBalance';
import { useWorkspaceRealtimeStatus } from '@/features/split-bill/WorkspaceRealtimeProvider';
import type {
  MonthlyReportData,
  MonthlyReportTrendPeriod,
} from '@/types/domain';
import { fetchMonthlyReport } from './reportsService';

export function getMonthlyReportQueryKey(
  spaceId: string | undefined | null,
  year: number,
  month: number,
  trendMonths: MonthlyReportTrendPeriod,
) {
  const normalizedSpaceId =
    typeof spaceId === 'string' && spaceId.trim().length > 0
      ? spaceId.trim()
      : null;
  return ['reports', normalizedSpaceId, year, month, trendMonths] as const;
}

/**
 * Fetches monthly financial report data for the selected year, month, and trend period.
 * Automatically updates when WorkspaceRealtimeProvider invalidates `['reports']` on
 * expenses/settlements mutations, without creating extra Realtime subscriptions.
 */
export function useMonthlyReports(
  spaceId: string | undefined | null,
  year: number,
  month: number,
  trendMonths: MonthlyReportTrendPeriod = 6,
) {
  const normalizedSpaceId =
    typeof spaceId === 'string' && spaceId.trim().length > 0
      ? spaceId.trim()
      : null;

  const { isRealtimeManaged, isRealtimeConnected } =
    useWorkspaceRealtimeStatus();

  const shouldUseFallbackPolling =
    Boolean(normalizedSpaceId) && isRealtimeManaged && !isRealtimeConnected;

  return useQuery<MonthlyReportData, Error>({
    queryKey: getMonthlyReportQueryKey(
      normalizedSpaceId,
      year,
      month,
      trendMonths,
    ),
    queryFn: () =>
      fetchMonthlyReport({
        spaceId: normalizedSpaceId!,
        year,
        month,
        trendMonths,
      }),
    enabled: Boolean(normalizedSpaceId),
    refetchInterval: shouldUseFallbackPolling
      ? NET_BALANCE_FALLBACK_POLL_INTERVAL_MS
      : false,
  });
}
