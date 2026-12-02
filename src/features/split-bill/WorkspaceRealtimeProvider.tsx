import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { useQueryClient } from '@tanstack/react-query';
import type {
  RealtimeChannel,
  RealtimePostgresChangesPayload,
} from '@supabase/supabase-js';
import { isSupabaseConfigured, supabase } from '@/lib/supabase';
import { AuthContext } from '@/features/auth/AuthProvider';
import type { RealtimeConnectionStatus } from '@/types/domain';

const DEFAULT_DEBOUNCE_MS = 100;
const BASE_RECONNECT_DELAY_MS = 2_000;
const MAX_RECONNECT_DELAY_MS = 30_000;

/**
 * Phase 4 subscribes to both `public.expenses` (0006) and `public.settlements` (0007)
 * using filtered INSERT and UPDATE listeners aligned with REPLICA IDENTITY DEFAULT.
 */
export const WORKSPACE_REALTIME_TABLES = {
  expenses: {
    table: 'expenses',
    enabled: true,
  },
  settlements: {
    table: 'settlements',
    enabled: true,
  },
} as const;

export type WorkspaceRealtimeTableName = keyof typeof WORKSPACE_REALTIME_TABLES;

export interface WorkspaceRealtimeContextValue {
  spaceId: string | null;
  status: RealtimeConnectionStatus;
  isRealtimeConnected: boolean;
  isRealtimeManaged: boolean;
  reconnectAttempt: number;
}

const DEFAULT_CONTEXT_VALUE: WorkspaceRealtimeContextValue = {
  spaceId: null,
  status: 'IDLE',
  isRealtimeConnected: false,
  isRealtimeManaged: false,
  reconnectAttempt: 0,
};

// eslint-disable-next-line react-refresh/only-export-components
export const WorkspaceRealtimeContext =
  createContext<WorkspaceRealtimeContextValue>(DEFAULT_CONTEXT_VALUE);

// eslint-disable-next-line react-refresh/only-export-components
export function useWorkspaceRealtimeStatus(): WorkspaceRealtimeContextValue {
  return useContext(WorkspaceRealtimeContext);
}

interface PendingInvalidations {
  expenses: boolean;
  settlements: boolean;
  netBalance: boolean;
  includeAllExpenseDetails: boolean;
  expenseIds: Set<string>;
}

function createEmptyPending(): PendingInvalidations {
  return {
    expenses: false,
    settlements: false,
    netBalance: false,
    includeAllExpenseDetails: false,
    expenseIds: new Set<string>(),
  };
}

function mapSupabaseSubscribeStatus(rawStatus: string): RealtimeConnectionStatus {
  switch (rawStatus) {
    case 'SUBSCRIBED':
      return 'SUBSCRIBED';
    case 'CHANNEL_ERROR':
      return 'CHANNEL_ERROR';
    case 'TIMED_OUT':
      return 'TIMED_OUT';
    case 'CLOSED':
      return 'CLOSED';
    default:
      return 'CONNECTING';
  }
}

export interface WorkspaceRealtimeProviderProps {
  spaceId: string | null | undefined;
  userId?: string | null;
  debounceMs?: number;
  children: ReactNode;
}

export function WorkspaceRealtimeProvider({
  spaceId,
  userId,
  debounceMs = DEFAULT_DEBOUNCE_MS,
  children,
}: WorkspaceRealtimeProviderProps) {
  const queryClient = useQueryClient();
  const auth = useContext(AuthContext);

  const normalizedSpaceId =
    typeof spaceId === 'string' && spaceId.trim().length > 0
      ? spaceId.trim()
      : null;

  const authenticatedUserId =
    userId !== undefined ? userId : (auth?.user?.id ?? null);

  const isEligible = Boolean(
    normalizedSpaceId &&
      authenticatedUserId &&
      isSupabaseConfigured !== false &&
      typeof supabase?.channel === 'function',
  );

  const [status, setStatus] = useState<RealtimeConnectionStatus>('IDLE');
  const [reconnectAttempt, setReconnectAttempt] = useState(0);
  const [reconnectCycle, setReconnectCycle] = useState(0);

  const subscriptionGenRef = useRef(0);
  const activeChannelRef = useRef<RealtimeChannel | null>(null);
  const activeContextKeyRef = useRef<string | null>(null);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingRef = useRef<PendingInvalidations>(createEmptyPending());
  const hasReachedSubscribedRef = useRef(false);
  const needsReconnectSyncRef = useRef(false);
  const reconnectAttemptRef = useRef(0);

  const clearTimers = useCallback(() => {
    if (debounceTimerRef.current !== null) {
      clearTimeout(debounceTimerRef.current);
      debounceTimerRef.current = null;
    }
    if (reconnectTimerRef.current !== null) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
  }, []);

  const flushInvalidations = useCallback(
    (targetSpaceId: string, generation: number) => {
      debounceTimerRef.current = null;
      if (generation !== subscriptionGenRef.current) {
        return;
      }

      const pending = pendingRef.current;
      pendingRef.current = createEmptyPending();

      const tasks: Promise<void>[] = [];

      if (pending.netBalance) {
        tasks.push(
          queryClient.invalidateQueries({
            queryKey: ['net-balance', targetSpaceId],
          }),
        );
      }

      if (pending.expenses) {
        tasks.push(
          queryClient.invalidateQueries({
            queryKey: ['expenses', targetSpaceId],
          }),
        );

        if (pending.includeAllExpenseDetails) {
          tasks.push(
            queryClient.invalidateQueries({
              queryKey: ['expense'],
            }),
          );
        } else {
          for (const expenseId of pending.expenseIds) {
            tasks.push(
              queryClient.invalidateQueries({
                queryKey: ['expense', expenseId],
              }),
            );
          }
        }
      }

      if (pending.settlements) {
        tasks.push(
          queryClient.invalidateQueries({
            queryKey: ['settlements', targetSpaceId],
          }),
        );
        tasks.push(
          queryClient.invalidateQueries({
            queryKey: ['active-settlement-count', targetSpaceId],
          }),
        );
      }

      if (pending.expenses || pending.settlements) {
        tasks.push(
          queryClient.invalidateQueries({
            queryKey: ['reports'],
          }),
        );
      }

      if (tasks.length > 0) {
        void Promise.all(tasks);
      }
    },
    [queryClient],
  );

  const invalidateWorkspaceNow = useCallback(
    (targetSpaceId: string, generation: number) => {
      if (debounceTimerRef.current !== null) {
        clearTimeout(debounceTimerRef.current);
        debounceTimerRef.current = null;
      }
      pendingRef.current = createEmptyPending();

      if (generation !== subscriptionGenRef.current) {
        return;
      }

      void Promise.all([
        queryClient.invalidateQueries({
          queryKey: ['expenses', targetSpaceId],
        }),
        queryClient.invalidateQueries({
          queryKey: ['net-balance', targetSpaceId],
        }),
        queryClient.invalidateQueries({
          queryKey: ['expense'],
        }),
        queryClient.invalidateQueries({
          queryKey: ['settlements', targetSpaceId],
        }),
        queryClient.invalidateQueries({
          queryKey: ['active-settlement-count', targetSpaceId],
        }),
        queryClient.invalidateQueries({
          queryKey: ['reports'],
        }),
      ]);
    },
    [queryClient],
  );

  const queueTableInvalidation = useCallback(
    (
      table: WorkspaceRealtimeTableName,
      targetSpaceId: string,
      generation: number,
      payload: RealtimePostgresChangesPayload<Record<string, unknown>>,
    ) => {
      if (generation !== subscriptionGenRef.current) {
        return;
      }

      const newRow =
        payload.new && typeof payload.new === 'object'
          ? (payload.new as Record<string, unknown>)
          : null;
      const oldRow =
        payload.old && typeof payload.old === 'object'
          ? (payload.old as Record<string, unknown>)
          : null;

      const payloadSpaceId = newRow?.space_id ?? oldRow?.space_id;
      if (
        typeof payloadSpaceId === 'string' &&
        payloadSpaceId !== targetSpaceId
      ) {
        return;
      }

      const pending = pendingRef.current;
      pending.netBalance = true;

      if (table === 'expenses') {
        pending.expenses = true;
        const recordId = newRow?.id ?? oldRow?.id;
        if (typeof recordId === 'string' && recordId.length > 0) {
          pending.expenseIds.add(recordId);
        } else {
          pending.includeAllExpenseDetails = true;
        }
      } else if (table === 'settlements') {
        pending.settlements = true;
      }

      if (debounceTimerRef.current === null) {
        debounceTimerRef.current = setTimeout(() => {
          flushInvalidations(targetSpaceId, generation);
        }, debounceMs);
      }
    },
    [debounceMs, flushInvalidations],
  );

  useEffect(() => {
    const contextKey =
      isEligible && normalizedSpaceId && authenticatedUserId
        ? `${authenticatedUserId}:${normalizedSpaceId}`
        : null;

    if (activeContextKeyRef.current !== contextKey) {
      activeContextKeyRef.current = contextKey;
      hasReachedSubscribedRef.current = false;
      needsReconnectSyncRef.current = false;
      reconnectAttemptRef.current = 0;
      setReconnectAttempt(0);
    }

    if (!contextKey || !normalizedSpaceId) {
      setStatus('IDLE');
      return;
    }

    const generation = ++subscriptionGenRef.current;
    pendingRef.current = createEmptyPending();
    clearTimers();

    if (activeChannelRef.current) {
      const staleChannel = activeChannelRef.current;
      activeChannelRef.current = null;
      void Promise.resolve(supabase.removeChannel(staleChannel)).catch(
        () => undefined,
      );
    }

    setStatus('CONNECTING');

    const channel = supabase.channel(`workspace-realtime:${normalizedSpaceId}`);
    activeChannelRef.current = channel;

    // REPLICA IDENTITY DEFAULT on public.expenses does not expose space_id on hard DELETE.
    // Shared Expense performs soft-delete and restore via UPDATE (deleted_at), so subscribing
    // strictly to filtered INSERT and UPDATE captures all active/deleted/restored transitions.
    if (WORKSPACE_REALTIME_TABLES.expenses.enabled) {
      const expenseEvents = ['INSERT', 'UPDATE'] as const;
      for (const event of expenseEvents) {
        channel.on(
          'postgres_changes',
          {
            event,
            schema: 'public',
            table: WORKSPACE_REALTIME_TABLES.expenses.table,
            filter: `space_id=eq.${normalizedSpaceId}`,
          },
          (payload) => {
            queueTableInvalidation(
              'expenses',
              normalizedSpaceId,
              generation,
              payload as RealtimePostgresChangesPayload<Record<string, unknown>>,
            );
          },
        );
      }
    }

    // REPLICA IDENTITY DEFAULT on public.settlements: settlements are never hard-deleted;
    // creation (INSERT) and reversal (UPDATE status/reversed_*) always preserve space_id.
    if (WORKSPACE_REALTIME_TABLES.settlements.enabled) {
      const settlementEvents = ['INSERT', 'UPDATE'] as const;
      for (const event of settlementEvents) {
        channel.on(
          'postgres_changes',
          {
            event,
            schema: 'public',
            table: WORKSPACE_REALTIME_TABLES.settlements.table,
            filter: `space_id=eq.${normalizedSpaceId}`,
          },
          (payload) => {
            queueTableInvalidation(
              'settlements',
              normalizedSpaceId,
              generation,
              payload as RealtimePostgresChangesPayload<Record<string, unknown>>,
            );
          },
        );
      }
    }

    channel.subscribe((rawStatus) => {
      if (generation !== subscriptionGenRef.current) {
        return;
      }

      const mappedStatus = mapSupabaseSubscribeStatus(rawStatus);
      setStatus(mappedStatus);

      if (mappedStatus === 'SUBSCRIBED') {
        if (reconnectTimerRef.current !== null) {
          clearTimeout(reconnectTimerRef.current);
          reconnectTimerRef.current = null;
        }
        reconnectAttemptRef.current = 0;
        setReconnectAttempt(0);

        const shouldResyncAfterOutage = needsReconnectSyncRef.current;
        needsReconnectSyncRef.current = false;
        hasReachedSubscribedRef.current = true;

        if (shouldResyncAfterOutage) {
          invalidateWorkspaceNow(normalizedSpaceId, generation);
        }
        return;
      }

      if (
        mappedStatus === 'CHANNEL_ERROR' ||
        mappedStatus === 'TIMED_OUT' ||
        mappedStatus === 'CLOSED'
      ) {
        needsReconnectSyncRef.current = true;

        const shouldScheduleRetry =
          mappedStatus === 'CHANNEL_ERROR' ||
          mappedStatus === 'TIMED_OUT' ||
          hasReachedSubscribedRef.current;

        if (shouldScheduleRetry && reconnectTimerRef.current === null) {
          const delayMs = Math.min(
            BASE_RECONNECT_DELAY_MS * 2 ** reconnectAttemptRef.current,
            MAX_RECONNECT_DELAY_MS,
          );
          reconnectAttemptRef.current += 1;
          setReconnectAttempt(reconnectAttemptRef.current);

          reconnectTimerRef.current = setTimeout(() => {
            reconnectTimerRef.current = null;
            if (generation !== subscriptionGenRef.current) {
              return;
            }
            setReconnectCycle((cycle) => cycle + 1);
          }, delayMs);
        }
      }
    });

    return () => {
      subscriptionGenRef.current += 1;
      clearTimers();
      pendingRef.current = createEmptyPending();

      if (activeChannelRef.current === channel) {
        activeChannelRef.current = null;
      }
      void Promise.resolve(supabase.removeChannel(channel)).catch(
        () => undefined,
      );
    };
  }, [
    authenticatedUserId,
    clearTimers,
    invalidateWorkspaceNow,
    isEligible,
    normalizedSpaceId,
    queueTableInvalidation,
    reconnectCycle,
  ]);

  const value = useMemo<WorkspaceRealtimeContextValue>(
    () => ({
      spaceId: isEligible ? normalizedSpaceId : null,
      status: isEligible ? status : 'IDLE',
      isRealtimeConnected: isEligible && status === 'SUBSCRIBED',
      isRealtimeManaged: isEligible,
      reconnectAttempt: isEligible ? reconnectAttempt : 0,
    }),
    [isEligible, normalizedSpaceId, reconnectAttempt, status],
  );

  return (
    <WorkspaceRealtimeContext.Provider value={value}>
      {children}
    </WorkspaceRealtimeContext.Provider>
  );
}
