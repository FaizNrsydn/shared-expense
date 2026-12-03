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
  clearPendingSettlementRecordIfMatch,
  normalizeAuthOrSpaceId,
  readPendingSettlementRecord,
  writePendingSettlementRecord,
  writePendingSettlementUncertainIfCompatible,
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

interface SettlementMutationContext {
  userId: string | null;
  spaceId: string;
  actionSignature: string;
  clientRequestId: string;
  memoryKey: string;
}

function buildMemoryPendingKey(
  userId: string | null,
  spaceId: string,
  actionSignature: string,
): string {
  return JSON.stringify([userId ?? null, spaceId, actionSignature]);
}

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

  const latestAuthenticatedUserIdRef = useRef<string | null>(
    authenticatedUserId,
  );
  latestAuthenticatedUserIdRef.current = authenticatedUserId;

  const inMemoryPendingMapRef = useRef<Map<string, PendingSettlementRecord>>(
    new Map(),
  );
  const wasIdempotentRetryRef = useRef(false);
  const [wasIdempotentRetry, setWasIdempotentRetry] = useState(false);

  const getWasIdempotentRetry = useCallback(
    () => wasIdempotentRetryRef.current,
    [],
  );

  const resetIdempotencyState = useCallback(() => {
    const activeUserId = latestAuthenticatedUserIdRef.current;
    const prefix = JSON.stringify([activeUserId ?? null, defaultSpaceId ?? '']).slice(
      0,
      -1,
    );
    for (const key of inMemoryPendingMapRef.current.keys()) {
      if (key.startsWith(`${prefix},`)) {
        inMemoryPendingMapRef.current.delete(key);
      }
    }

    wasIdempotentRetryRef.current = false;
    if (activeUserId && defaultSpaceId) {
      clearPendingSettlementRecord(activeUserId, defaultSpaceId);
    }
    setWasIdempotentRetry(false);
  }, [defaultSpaceId]);

  const handleAttemptSuccess = useCallback(
    (
      attempt: SettlementMutationContext,
      settlement: SettlementRow,
      matchedServerRetry: boolean,
    ) => {
      const currentInMemory = inMemoryPendingMapRef.current.get(
        attempt.memoryKey,
      );
      if (
        currentInMemory &&
        currentInMemory.clientRequestId === attempt.clientRequestId
      ) {
        inMemoryPendingMapRef.current.delete(attempt.memoryKey);
      }

      if (attempt.userId && attempt.spaceId) {
        clearPendingSettlementRecordIfMatch(
          attempt.userId,
          attempt.spaceId,
          attempt.actionSignature,
          attempt.clientRequestId,
        );
      }

      const existingRows = queryClient.getQueryData<SettlementRow[]>(
        getSettlementsQueryKey(attempt.spaceId || settlement.space_id),
      );
      const isRetry =
        matchedServerRetry ||
        Boolean(existingRows?.some((row) => row.id === settlement.id));

      // Only update hook-level UI retry indicator if the active authenticated user
      // still matches the initiating user of this mutation attempt.
      if (attempt.userId === latestAuthenticatedUserIdRef.current) {
        wasIdempotentRetryRef.current = isRetry;
        setWasIdempotentRetry(isRetry);
      }
    },
    [queryClient],
  );

  const handleAttemptError = useCallback(
    (attempt: SettlementMutationContext, error: unknown) => {
      const isUncertainFailure =
        error instanceof SettlementServiceError
          ? UNCERTAIN_FAILURE_CODES.has(error.code)
          : true;

      if (isUncertainFailure) {
        const uncertainRecord: PendingSettlementRecord = {
          userId: attempt.userId ?? '',
          spaceId: attempt.spaceId,
          actionSignature: attempt.actionSignature,
          clientRequestId: attempt.clientRequestId,
          hadUncertainFailure: true,
        };
        inMemoryPendingMapRef.current.set(attempt.memoryKey, uncertainRecord);
        if (attempt.userId && attempt.spaceId) {
          writePendingSettlementUncertainIfCompatible(uncertainRecord);
        }
        return;
      }

      // Deterministic / terminal error (including REPLAYED_REVERSED_SETTLEMENT,
      // IDEMPOTENCY_CONFLICT, OVERPAYMENT, etc.): clear only this attempt's matching record.
      const currentInMemory = inMemoryPendingMapRef.current.get(
        attempt.memoryKey,
      );
      if (
        currentInMemory &&
        currentInMemory.clientRequestId === attempt.clientRequestId
      ) {
        inMemoryPendingMapRef.current.delete(attempt.memoryKey);
      }

      if (attempt.userId && attempt.spaceId) {
        clearPendingSettlementRecordIfMatch(
          attempt.userId,
          attempt.spaceId,
          attempt.actionSignature,
          attempt.clientRequestId,
        );
      }
    },
    [],
  );

  const mutation = useMutation<
    SettlementRow,
    Error,
    CreateSettlementMutationVariables
  >({
    onMutate: () => {
      wasIdempotentRetryRef.current = false;
      setWasIdempotentRetry(false);
    },
    mutationFn: async (variables) => {
      const initiatingUserId = authenticatedUserId;
      const targetSpaceId =
        normalizeAuthOrSpaceId(variables.space_id) ?? defaultSpaceId ?? '';
      const actionSignature = buildPaymentActionSignature(
        targetSpaceId,
        variables,
      );
      const memoryKey = buildMemoryPendingKey(
        initiatingUserId,
        targetSpaceId,
        actionSignature,
      );

      let clientRequestId =
        typeof variables.client_request_id === 'string' &&
        variables.client_request_id.trim().length > 0
          ? variables.client_request_id.trim()
          : null;

      let shouldReconcileServer = Boolean(clientRequestId);

      if (!clientRequestId) {
        const storedFromMemory = inMemoryPendingMapRef.current.get(memoryKey);
        const storedFromStorage =
          initiatingUserId && targetSpaceId
            ? readPendingSettlementRecord(initiatingUserId, targetSpaceId)
            : null;

        const storedRecord =
          storedFromMemory ??
          (storedFromStorage?.actionSignature === actionSignature
            ? storedFromStorage
            : null);

        if (storedRecord && storedRecord.actionSignature === actionSignature) {
          clientRequestId = storedRecord.clientRequestId;
          shouldReconcileServer = storedRecord.hadUncertainFailure;
        } else {
          clientRequestId = crypto.randomUUID();
        }
      }

      const attemptContext: SettlementMutationContext = {
        userId: initiatingUserId,
        spaceId: targetSpaceId,
        actionSignature,
        clientRequestId,
        memoryKey,
      };

      // Mark in-flight attempt with immutable initiating userId before awaiting RPC
      // so refresh/logout or account switch preserves retry recovery safely.
      const inFlightRecord: PendingSettlementRecord = {
        userId: initiatingUserId ?? '',
        spaceId: targetSpaceId,
        actionSignature,
        clientRequestId,
        hadUncertainFailure: true,
      };
      inMemoryPendingMapRef.current.set(memoryKey, inFlightRecord);
      if (initiatingUserId && targetSpaceId) {
        writePendingSettlementRecord(inFlightRecord);
      }

      try {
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

              handleAttemptSuccess(attemptContext, existingOnServer, true);
              return existingOnServer;
            }
          }
        }

        const created = await createSettlement(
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

        handleAttemptSuccess(attemptContext, created, false);
        return created;
      } catch (err) {
        handleAttemptError(attemptContext, err);
        throw err;
      }
    },
    onSuccess: async (settlement, variables) => {
      const targetSpaceId =
        normalizeAuthOrSpaceId(variables.space_id) ??
        defaultSpaceId ??
        settlement.space_id;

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
