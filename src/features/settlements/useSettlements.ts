import { useCallback, useContext, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AuthContext } from '@/features/auth/AuthProvider';
import {
  NET_BALANCE_FALLBACK_POLL_INTERVAL_MS,
  getNetBalanceQueryKey,
} from '@/features/split-bill/useNetBalance';
import { useWorkspaceRealtimeStatus } from '@/features/split-bill/WorkspaceRealtimeProvider';
import type { SettlementRow } from '@/types/database';
import type {
  CreateSettlementInput,
  ReverseSettlementInput,
} from '@/types/domain';
import {
  clearPendingSettlementRecord,
  normalizeAuthOrSpaceId,
  readPendingSettlementRecord,
  writePendingSettlementRecord,
  type PendingSettlementRecord,
} from './pendingSettlementStorage';
import {
  SettlementServiceError,
  type CreateSettlementValidationOptions,
  createSettlement,
  fetchSettlements,
  reverseSettlement,
} from './settlementService';

export function getSettlementsQueryKey(spaceId: string | undefined | null) {
  return ['settlements', normalizeAuthOrSpaceId(spaceId)] as const;
}

export function getActiveSettlementCountQueryKey(
  spaceId: string | undefined | null,
) {
  return ['active-settlement-count', normalizeAuthOrSpaceId(spaceId)] as const;
}

/**
 * Fetches full settlement history (`active` and `reversed`) scoped to `spaceId`,
 * and reconciles any persisted pending `client_request_id` for `(userId, spaceId)`
 * against server rows.
 */
export function useSettlements(
  spaceId: string | undefined | null,
  userId?: string | null,
) {
  const auth = useContext(AuthContext);
  const normalizedSpaceId = normalizeAuthOrSpaceId(spaceId);
  const normalizedUserId =
    userId !== undefined
      ? normalizeAuthOrSpaceId(userId)
      : normalizeAuthOrSpaceId(auth?.user?.id);

  const { isRealtimeManaged, isRealtimeConnected } =
    useWorkspaceRealtimeStatus();

  const shouldUseFallbackPolling =
    Boolean(normalizedSpaceId) && isRealtimeManaged && !isRealtimeConnected;

  return useQuery<SettlementRow[], Error>({
    queryKey: getSettlementsQueryKey(normalizedSpaceId),
    queryFn: async () => {
      const rows = await fetchSettlements(normalizedSpaceId!);
      if (normalizedUserId) {
        const pending = readPendingSettlementRecord(
          normalizedUserId,
          normalizedSpaceId!,
        );
        if (
          pending &&
          rows.some((row) => row.client_request_id === pending.clientRequestId)
        ) {
          clearPendingSettlementRecord(normalizedUserId, normalizedSpaceId!);
        }
      }
      return rows;
    },
    enabled: Boolean(normalizedSpaceId),
    refetchInterval: shouldUseFallbackPolling
      ? NET_BALANCE_FALLBACK_POLL_INTERVAL_MS
      : false,
  });
}

export type CreateSettlementMutationVariables = Omit<
  CreateSettlementInput,
  'space_id' | 'client_request_id'
> & {
  space_id?: string;
  client_request_id?: string;
};

export interface CreateSettlementHookOptions
  extends CreateSettlementValidationOptions {
  userId?: string | null;
}

function buildPaymentActionSignature(
  targetSpaceId: string,
  input: CreateSettlementMutationVariables,
): string {
  return JSON.stringify([
    targetSpaceId,
    input.from_user_id.trim(),
    input.to_user_id.trim(),
    input.amount,
    input.settled_at?.trim() ?? null,
    input.note?.trim() || null,
  ]);
}

const UNCERTAIN_FAILURE_CODES = new Set(['NETWORK_ERROR', 'RPC_ERROR']);

/**
 * Creates a partial or full settlement with durable client-side `client_request_id`
 * retention scoped per `(userId, spaceId)` across retries, remounts, and refreshes,
 * plus server reconciliation so retry detection never depends solely on React Query cache.
 */
export function useCreateSettlement(
  spaceId: string | undefined | null,
  validationOptions?: CreateSettlementHookOptions,
) {
  const auth = useContext(AuthContext);
  const queryClient = useQueryClient();
  const defaultSpaceId = normalizeAuthOrSpaceId(spaceId);
  const authenticatedUserId =
    validationOptions?.userId !== undefined
      ? normalizeAuthOrSpaceId(validationOptions.userId)
      : normalizeAuthOrSpaceId(auth?.user?.id);

  const pendingRequestRef = useRef<PendingSettlementRecord | null>(null);
  const serverRetryMatchedRef = useRef(false);
  const wasIdempotentRetryRef = useRef(false);
  const [wasIdempotentRetry, setWasIdempotentRetry] = useState(false);

  const getWasIdempotentRetry = useCallback(
    () => wasIdempotentRetryRef.current,
    [],
  );

  const resetIdempotencyState = useCallback(() => {
    pendingRequestRef.current = null;
    serverRetryMatchedRef.current = false;
    wasIdempotentRetryRef.current = false;
    if (authenticatedUserId && defaultSpaceId) {
      clearPendingSettlementRecord(authenticatedUserId, defaultSpaceId);
    }
    setWasIdempotentRetry(false);
  }, [authenticatedUserId, defaultSpaceId]);

  const mutation = useMutation<
    SettlementRow,
    Error,
    CreateSettlementMutationVariables
  >({
    onMutate: () => {
      serverRetryMatchedRef.current = false;
      wasIdempotentRetryRef.current = false;
      setWasIdempotentRetry(false);
    },
    mutationFn: async (variables) => {
      const targetSpaceId =
        normalizeAuthOrSpaceId(variables.space_id) ?? defaultSpaceId ?? '';
      const effectiveUserId = authenticatedUserId;
      const actionSignature = buildPaymentActionSignature(
        targetSpaceId,
        variables,
      );

      let clientRequestId =
        typeof variables.client_request_id === 'string' &&
        variables.client_request_id.trim().length > 0
          ? variables.client_request_id.trim()
          : null;

      let shouldReconcileServer = Boolean(clientRequestId);

      if (!clientRequestId) {
        const storedFromRef =
          pendingRequestRef.current &&
          pendingRequestRef.current.userId === (effectiveUserId ?? '') &&
          pendingRequestRef.current.spaceId === targetSpaceId &&
          pendingRequestRef.current.actionSignature === actionSignature
            ? pendingRequestRef.current
            : null;

        const storedFromStorage =
          effectiveUserId && targetSpaceId
            ? readPendingSettlementRecord(effectiveUserId, targetSpaceId)
            : null;

        const storedRecord =
          storedFromRef ??
          (storedFromStorage?.actionSignature === actionSignature
            ? storedFromStorage
            : null);

        if (storedRecord && storedRecord.actionSignature === actionSignature) {
          clientRequestId = storedRecord.clientRequestId;
          shouldReconcileServer = storedRecord.hadUncertainFailure;
          pendingRequestRef.current = storedRecord;
        } else {
          clientRequestId = crypto.randomUUID();
          const newRecord: PendingSettlementRecord = {
            userId: effectiveUserId ?? '',
            spaceId: targetSpaceId,
            actionSignature,
            clientRequestId,
            // Mark in-flight mutations as uncertain before dispatching RPC so
            // browser refresh or logout mid-request triggers server reconciliation on retry.
            hadUncertainFailure: true,
          };
          pendingRequestRef.current = newRecord;
          if (effectiveUserId && targetSpaceId) {
            writePendingSettlementRecord(newRecord);
          }
        }
      }

      // Authoritative server check when retrying after an uncertain/dropped response
      // or when replaying an explicit client_request_id (never relies solely on cache).
      if (shouldReconcileServer && targetSpaceId) {
        let serverRows: SettlementRow[] | null = null;
        try {
          const fetched = await fetchSettlements(targetSpaceId);
          if (Array.isArray(fetched)) {
            serverRows = fetched;
          }
        } catch {
          serverRows = null;
        }

        if (serverRows) {
          const existingOnServer = serverRows.find(
            (row) => row.client_request_id === clientRequestId,
          );
          if (existingOnServer) {
            const payloadMatches =
              existingOnServer.from_user_id === variables.from_user_id.trim() &&
              existingOnServer.to_user_id === variables.to_user_id.trim() &&
              existingOnServer.amount === variables.amount;

            if (!payloadMatches) {
              throw new SettlementServiceError(
                'Permintaan settlement bertabrakan dengan transaksi sebelumnya.',
                'IDEMPOTENCY_CONFLICT',
              );
            }

            if (existingOnServer.status === 'reversed') {
              throw new SettlementServiceError(
                'Transaksi settlement untuk permintaan ini sebelumnya telah dibatalkan (reversed) dan tidak dicatat sebagai pembayaran baru.',
                'REPLAYED_REVERSED_SETTLEMENT',
              );
            }

            serverRetryMatchedRef.current = true;
            return existingOnServer;
          }
        }
      }

      // Ensure active in-flight attempt is persisted with hadUncertainFailure: true
      // before calling RPC so mid-flight refresh/logout retains retry recovery token.
      if (effectiveUserId && targetSpaceId && clientRequestId) {
        const inFlightRecord: PendingSettlementRecord = {
          userId: effectiveUserId,
          spaceId: targetSpaceId,
          actionSignature,
          clientRequestId,
          hadUncertainFailure: true,
        };
        pendingRequestRef.current = inFlightRecord;
        writePendingSettlementRecord(inFlightRecord);
      }

      return createSettlement(
        {
          space_id: targetSpaceId,
          from_user_id: variables.from_user_id,
          to_user_id: variables.to_user_id,
          amount: variables.amount,
          client_request_id: clientRequestId,
          settled_at: variables.settled_at ?? null,
          note: variables.note ?? null,
        },
        validationOptions,
      );
    },
    onSuccess: async (settlement, variables) => {
      const targetSpaceId =
        normalizeAuthOrSpaceId(variables.space_id) ??
        defaultSpaceId ??
        settlement.space_id;

      const existingRows = queryClient.getQueryData<SettlementRow[]>(
        getSettlementsQueryKey(targetSpaceId),
      );
      const isRetry =
        serverRetryMatchedRef.current ||
        Boolean(existingRows?.some((row) => row.id === settlement.id));

      wasIdempotentRetryRef.current = isRetry;
      setWasIdempotentRetry(isRetry);
      pendingRequestRef.current = null;
      if (authenticatedUserId && targetSpaceId) {
        clearPendingSettlementRecord(authenticatedUserId, targetSpaceId);
      }

      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: getSettlementsQueryKey(targetSpaceId),
        }),
        queryClient.invalidateQueries({
          queryKey: getActiveSettlementCountQueryKey(targetSpaceId),
        }),
        queryClient.invalidateQueries({
          queryKey: getNetBalanceQueryKey(targetSpaceId),
        }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
      ]);
    },
    onError: async (error, variables) => {
      const targetSpaceId =
        normalizeAuthOrSpaceId(variables.space_id) ?? defaultSpaceId;

      const isUncertainFailure =
        error instanceof SettlementServiceError
          ? UNCERTAIN_FAILURE_CODES.has(error.code)
          : true;

      if (isUncertainFailure) {
        if (pendingRequestRef.current) {
          const updated: PendingSettlementRecord = {
            ...pendingRequestRef.current,
            hadUncertainFailure: true,
          };
          pendingRequestRef.current = updated;
          if (authenticatedUserId && targetSpaceId) {
            writePendingSettlementRecord(updated);
          }
        }
        return;
      }

      // Deterministic / terminal error (including REPLAYED_REVERSED_SETTLEMENT,
      // IDEMPOTENCY_CONFLICT, OVERPAYMENT, etc.): clear pending idempotency record.
      pendingRequestRef.current = null;
      if (authenticatedUserId && targetSpaceId) {
        clearPendingSettlementRecord(authenticatedUserId, targetSpaceId);
      }

      if (
        error instanceof SettlementServiceError &&
        error.code === 'REPLAYED_REVERSED_SETTLEMENT' &&
        targetSpaceId
      ) {
        await Promise.all([
          queryClient.invalidateQueries({
            queryKey: getSettlementsQueryKey(targetSpaceId),
          }),
          queryClient.invalidateQueries({
            queryKey: getActiveSettlementCountQueryKey(targetSpaceId),
          }),
          queryClient.invalidateQueries({
            queryKey: getNetBalanceQueryKey(targetSpaceId),
          }),
          queryClient.invalidateQueries({ queryKey: ['reports'] }),
        ]);
      }
    },
  });

  return {
    ...mutation,
    wasIdempotentRetry,
    getWasIdempotentRetry,
    resetIdempotencyState,
  };
}

/**
 * Reverses an active settlement and invalidates workspace-scoped
 * settlement and net balance queries.
 */
export function useReverseSettlement(spaceId: string | undefined | null) {
  const queryClient = useQueryClient();
  const normalizedSpaceId = normalizeAuthOrSpaceId(spaceId);

  return useMutation<SettlementRow, Error, ReverseSettlementInput>({
    mutationFn: (input) => reverseSettlement(input),
    onSuccess: async (reversedRow) => {
      const targetSpaceId = normalizedSpaceId ?? reversedRow.space_id;
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: getSettlementsQueryKey(targetSpaceId),
        }),
        queryClient.invalidateQueries({
          queryKey: getActiveSettlementCountQueryKey(targetSpaceId),
        }),
        queryClient.invalidateQueries({
          queryKey: getNetBalanceQueryKey(targetSpaceId),
        }),
        queryClient.invalidateQueries({ queryKey: ['reports'] }),
      ]);
    },
  });
}
