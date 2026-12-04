import { type ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '@/features/auth/AuthProvider';
import { getNetBalanceQueryKey } from '@/features/split-bill/useNetBalance';
import type { SettlementRow } from '@/types/database';
import {
  clearResolvedPendingSettlements,
  getPendingSettlementStorageKey,
  readPendingSettlementRecord,
  writePendingSettlementRecord,
} from '../pendingSettlementStorage';
import {
  SettlementServiceError,
  createSettlement,
  fetchSettlements,
  reverseSettlement,
} from '../settlementService';
import {
  getActiveSettlementCountQueryKey,
  getSettlementsQueryKey,
  useCreateSettlement,
  useReverseSettlement,
  useSettlements,
} from '../useSettlements';

vi.mock('../settlementService', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../settlementService')>();
  return {
    ...actual,
    fetchSettlements: vi.fn(),
    createSettlement: vi.fn(),
    reverseSettlement: vi.fn(),
  };
});

const mockFetchSettlements = vi.mocked(fetchSettlements);
const mockCreateSettlement = vi.mocked(createSettlement);
const mockReverseSettlement = vi.mocked(reverseSettlement);

const SPACE_A = '11111111-1111-4111-8111-111111111111';
const SPACE_B = '22222222-2222-4222-8222-222222222222';
const OWNER_ID = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const MEMBER_ID = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';

function makeSettlementRow(
  overrides: Partial<SettlementRow> = {},
): SettlementRow {
  return {
    id: 'settle-1',
    space_id: SPACE_A,
    from_user_id: MEMBER_ID,
    to_user_id: OWNER_ID,
    amount: 30_000,
    settled_at: '2026-12-02T10:00:00.000Z',
    note: 'Cicilan 1',
    status: 'active',
    client_request_id: 'req-1',
    created_by: MEMBER_ID,
    created_at: '2026-12-02T10:00:05.000Z',
    reversed_at: null,
    reversed_by: null,
    reversal_reason: null,
    ...overrides,
  };
}

function createTestClient() {
  return new QueryClient({
    defaultOptions: {
      queries: { retry: false },
    },
  });
}

function createWrapper(
  client: QueryClient,
  userId: string | null = MEMBER_ID,
) {
  const authValue: AuthContextValue = {
    session: userId ? ({ access_token: 'tok' } as never) : null,
    user: userId ? ({ id: userId, email: `${userId}@example.com` } as never) : null,
    isLoading: false,
    isPasswordRecovery: false,
    clearPasswordRecovery: vi.fn(),
    signOut: vi.fn().mockResolvedValue(undefined),
  };

  return function Wrapper({ children }: { children: ReactNode }) {
    return (
      <QueryClientProvider client={client}>
        <AuthContext.Provider value={authValue}>{children}</AuthContext.Provider>
      </QueryClientProvider>
    );
  };
}

describe('useSettlements hooks — Phase 4 Stage 4C', () => {
  beforeEach(() => {
    vi.resetAllMocks();
    window.sessionStorage.clear();
  });

  it('isolates settlements query keys and prevents leaking old workspace data on switch', async () => {
    expect(getSettlementsQueryKey(SPACE_A)).toEqual(['settlements', SPACE_A]);
    expect(getSettlementsQueryKey(SPACE_B)).toEqual(['settlements', SPACE_B]);
    expect(getActiveSettlementCountQueryKey(SPACE_A)).toEqual([
      'active-settlement-count',
      SPACE_A,
    ]);

    const rowA = makeSettlementRow({ id: 's-a', space_id: SPACE_A, amount: 20_000 });
    const rowB = makeSettlementRow({ id: 's-b', space_id: SPACE_B, amount: 45_000 });

    mockFetchSettlements.mockImplementation(async (spaceId: string) => {
      if (spaceId === SPACE_A) return [rowA];
      return [rowB];
    });

    const client = createTestClient();
    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );
    }

    const { result, rerender } = renderHook(
      ({ spaceId }: { spaceId: string }) => useSettlements(spaceId),
      {
        initialProps: { spaceId: SPACE_A },
        wrapper: Wrapper,
      },
    );

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data?.[0].id).toBe('s-a');

    rerender({ spaceId: SPACE_B });
    expect(result.current.data).toBeUndefined();

    await waitFor(() => {
      expect(result.current.isSuccess).toBe(true);
    });
    expect(result.current.data?.[0].id).toBe('s-b');
  });

  it('retains a stable client_request_id across retries of the same payment action and detects idempotent retries', async () => {
    const client = createTestClient();
    const existingRow = makeSettlementRow({
      id: 'settle-existing',
      amount: 20_000,
    });
    client.setQueryData(getSettlementsQueryKey(SPACE_A), [existingRow]);

    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );
    }

    // Attempt 1 fails with transient network error -> Attempt 2 retries same action
    mockCreateSettlement
      .mockRejectedValueOnce(
        new SettlementServiceError('Network failed', 'NETWORK_ERROR'),
      )
      .mockResolvedValueOnce(
        makeSettlementRow({ id: 'settle-new', amount: 20_000 }),
      )
      // Attempt 3 simulates explicit idempotent retry returning existing cached settlement
      .mockResolvedValueOnce(existingRow)
      // Attempt 4 is a new distinct payment -> must get a fresh client_request_id
      .mockResolvedValueOnce(
        makeSettlementRow({ id: 'settle-distinct', amount: 30_000 }),
      );

    const { result } = renderHook(() => useCreateSettlement(SPACE_A), {
      wrapper: Wrapper,
    });

    const paymentInput = {
      from_user_id: MEMBER_ID,
      to_user_id: OWNER_ID,
      amount: 20_000,
      note: 'Cicilan',
    };

    // Attempt 1 fails
    await act(async () => {
      await expect(
        result.current.mutateAsync(paymentInput),
      ).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    });

    const firstClientReqId =
      mockCreateSettlement.mock.calls[0][0].client_request_id;
    expect(firstClientReqId).toBeTruthy();

    // Retry Attempt 2 -> must reuse identical client_request_id
    await act(async () => {
      await result.current.mutateAsync(paymentInput);
    });

    const secondClientReqId =
      mockCreateSettlement.mock.calls[1][0].client_request_id;
    expect(secondClientReqId).toBe(firstClientReqId);
    expect(result.current.wasIdempotentRetry).toBe(false);

    // Invalidated workspace-scoped queries only
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['settlements', SPACE_A],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['active-settlement-count', SPACE_A],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['net-balance', SPACE_A],
    });
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: ['net-balance', SPACE_B],
    });

    // Attempt 3: replay returning settlement already present in cache -> marked as idempotent retry
    await act(async () => {
      await result.current.mutateAsync({
        ...paymentInput,
        client_request_id: existingRow.client_request_id,
      });
    });
    expect(result.current.wasIdempotentRetry).toBe(true);

    // Attempt 4: brand-new payment gets a fresh client_request_id
    await act(async () => {
      await result.current.mutateAsync({
        from_user_id: MEMBER_ID,
        to_user_id: OWNER_ID,
        amount: 30_000,
      });
    });
    const fourthClientReqId =
      mockCreateSettlement.mock.calls[3][0].client_request_id;
    expect(fourthClientReqId).not.toBe(firstClientReqId);
  });

  it('rejects reversed settlement replay without triggering success and refreshes workspace queries', async () => {
    const client = createTestClient();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

    mockCreateSettlement
      .mockRejectedValueOnce(
        new SettlementServiceError(
          'Settlement sudah dibatalkan',
          'REPLAYED_REVERSED_SETTLEMENT',
        ),
      )
      .mockResolvedValueOnce(makeSettlementRow({ id: 'settle-fresh' }));

    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );
    }

    const { result } = renderHook(() => useCreateSettlement(SPACE_A), {
      wrapper: Wrapper,
    });

    await act(async () => {
      await expect(
        result.current.mutateAsync({
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 25_000,
        }),
      ).rejects.toMatchObject({ code: 'REPLAYED_REVERSED_SETTLEMENT' });
    });

    const staleReqId = mockCreateSettlement.mock.calls[0][0].client_request_id;
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['settlements', SPACE_A],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['net-balance', SPACE_A],
    });

    // Next attempt after REPLAYED_REVERSED_SETTLEMENT gets a fresh client_request_id
    await act(async () => {
      await result.current.mutateAsync({
        from_user_id: MEMBER_ID,
        to_user_id: OWNER_ID,
        amount: 25_000,
      });
    });

    const freshReqId = mockCreateSettlement.mock.calls[1][0].client_request_id;
    expect(freshReqId).not.toBe(staleReqId);
  });

  it('invalidates workspace-scoped settlement and net balance queries on successful reversal', async () => {
    const client = createTestClient();
    const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

    mockReverseSettlement.mockResolvedValueOnce(
      makeSettlementRow({
        status: 'reversed',
        reversed_at: '2026-12-02T12:00:00.000Z',
        reversed_by: OWNER_ID,
        reversal_reason: 'Salah input',
      }),
    );

    function Wrapper({ children }: { children: ReactNode }) {
      return (
        <QueryClientProvider client={client}>{children}</QueryClientProvider>
      );
    }

    const { result } = renderHook(() => useReverseSettlement(SPACE_A), {
      wrapper: Wrapper,
    });

    await act(async () => {
      await result.current.mutateAsync({
        settlement_id: 'settle-1',
        reason: 'Salah input',
      });
    });

    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['settlements', SPACE_A],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['active-settlement-count', SPACE_A],
    });
    expect(invalidateSpy).toHaveBeenCalledWith({
      queryKey: ['net-balance', SPACE_A],
    });
    expect(invalidateSpy).not.toHaveBeenCalledWith({
      queryKey: ['net-balance', SPACE_B],
    });
  });

  it('retains client_request_id across hook remount/refresh after dropped network response and detects retry via server state without React Query cache', async () => {
    const client1 = createTestClient();
    const committedRow = makeSettlementRow({
      id: 'settle-committed-before-drop',
      amount: 25_000,
    });

    // Attempt 1 commits on server but response drops before reaching client
    mockCreateSettlement.mockRejectedValueOnce(
      new SettlementServiceError('Gagal terhubung ke server.', 'NETWORK_ERROR'),
    );
    mockFetchSettlements.mockResolvedValue([]);

    const { result: hook1, unmount } = renderHook(
      () => useCreateSettlement(SPACE_A),
      {
        wrapper: createWrapper(client1, MEMBER_ID),
      },
    );

    const payload = {
      from_user_id: MEMBER_ID,
      to_user_id: OWNER_ID,
      amount: 25_000,
      note: 'Transfer BCA',
    };

    await act(async () => {
      await expect(hook1.current.mutateAsync(payload)).rejects.toMatchObject({
        code: 'NETWORK_ERROR',
      });
    });

    const sentRequestId = mockCreateSettlement.mock.calls[0][0].client_request_id;
    expect(sentRequestId).toBeTruthy();

    const scopedKey = getPendingSettlementStorageKey(MEMBER_ID, SPACE_A);
    const storedRaw = window.sessionStorage.getItem(scopedKey);
    expect(storedRaw).toBeTruthy();
    expect(JSON.parse(storedRaw!)).toMatchObject({
      userId: MEMBER_ID,
      spaceId: SPACE_A,
      clientRequestId: sentRequestId,
      hadUncertainFailure: true,
    });

    // Simulate hook remount / browser reload with a brand-new empty QueryClient cache
    unmount();
    const client2 = createTestClient();
    expect(client2.getQueryData(getSettlementsQueryKey(SPACE_A))).toBeUndefined();

    // Server actually persisted the row during Attempt 1
    mockFetchSettlements.mockResolvedValueOnce([
      {
        ...committedRow,
        client_request_id: sentRequestId,
      },
    ]);

    const { result: hook2 } = renderHook(() => useCreateSettlement(SPACE_A), {
      wrapper: createWrapper(client2, MEMBER_ID),
    });

    let retriedRow: SettlementRow | undefined;
    await act(async () => {
      retriedRow = await hook2.current.mutateAsync(payload);
    });

    // Detected as idempotent retry directly from server without relying on empty cache,
    // and did NOT call createSettlement RPC a second time
    expect(mockFetchSettlements).toHaveBeenCalledWith(SPACE_A);
    expect(mockCreateSettlement).toHaveBeenCalledTimes(1);
    expect(retriedRow?.client_request_id).toBe(sentRequestId);
    expect(hook2.current.wasIdempotentRetry).toBe(true);
    expect(window.sessionStorage.getItem(scopedKey)).toBeNull();
  });

  it('blocks retry after remount if the previously committed settlement was reversed before retry', async () => {
    const client1 = createTestClient();

    mockCreateSettlement.mockRejectedValueOnce(
      new SettlementServiceError('Gagal terhubung ke server.', 'NETWORK_ERROR'),
    );

    const { result: hook1, unmount } = renderHook(
      () => useCreateSettlement(SPACE_A),
      {
        wrapper: createWrapper(client1, MEMBER_ID),
      },
    );

    const payload = {
      from_user_id: MEMBER_ID,
      to_user_id: OWNER_ID,
      amount: 25_000,
    };

    await act(async () => {
      await expect(hook1.current.mutateAsync(payload)).rejects.toMatchObject({
        code: 'NETWORK_ERROR',
      });
    });

    const sentRequestId = mockCreateSettlement.mock.calls[0][0].client_request_id;
    unmount();

    const client2 = createTestClient();
    mockFetchSettlements.mockResolvedValueOnce([
      makeSettlementRow({
        id: 'settle-committed-then-reversed',
        amount: 25_000,
        client_request_id: sentRequestId,
        status: 'reversed',
        reversed_at: '2026-12-02T12:00:00.000Z',
        reversed_by: OWNER_ID,
        reversal_reason: 'Dibatalkan partner',
      }),
    ]);

    const { result: hook2 } = renderHook(() => useCreateSettlement(SPACE_A), {
      wrapper: createWrapper(client2, MEMBER_ID),
    });

    await act(async () => {
      await expect(hook2.current.mutateAsync(payload)).rejects.toMatchObject({
        code: 'REPLAYED_REVERSED_SETTLEMENT',
      });
    });
    expect(mockCreateSettlement).toHaveBeenCalledTimes(1);
  });

  it('scopes pending settlement storage per userId + spaceId, never writes anonymous keys, and preserves uncertain retries across logout/switch', async () => {
    // 1. Unauthenticated call never writes to any anonymous/shared sessionStorage key
    const anonClient = createTestClient();
    mockCreateSettlement.mockRejectedValueOnce(
      new SettlementServiceError('Network failed', 'NETWORK_ERROR'),
    );

    const { result: anonHook } = renderHook(() => useCreateSettlement(SPACE_A), {
      wrapper: createWrapper(anonClient, null),
    });

    await act(async () => {
      await expect(
        anonHook.current.mutateAsync({
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 15_000,
        }),
      ).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    });
    expect(window.sessionStorage.length).toBe(0);

    // 2. User B network failure persists key scoped strictly to MEMBER_ID:SPACE_A
    const userBClient = createTestClient();
    mockCreateSettlement.mockRejectedValueOnce(
      new SettlementServiceError('Network failed', 'NETWORK_ERROR'),
    );

    const { result: userBHook, unmount: unmountB } = renderHook(
      () => useCreateSettlement(SPACE_A),
      {
        wrapper: createWrapper(userBClient, MEMBER_ID),
      },
    );

    const payload = {
      from_user_id: MEMBER_ID,
      to_user_id: OWNER_ID,
      amount: 15_000,
    };

    await act(async () => {
      await expect(userBHook.current.mutateAsync(payload)).rejects.toMatchObject({
        code: 'NETWORK_ERROR',
      });
    });

    const userBReqId = mockCreateSettlement.mock.calls[1][0].client_request_id;
    const userBKey = getPendingSettlementStorageKey(MEMBER_ID, SPACE_A);
    expect(window.sessionStorage.getItem(userBKey)).toBeTruthy();
    unmountB();

    // Seed a resolved/non-uncertain entry + malformed legacy key to verify cleanup
    const ownerResolvedKey = getPendingSettlementStorageKey(OWNER_ID, SPACE_A);
    writePendingSettlementRecord({
      userId: OWNER_ID,
      spaceId: SPACE_A,
      actionSignature: 'resolved-sig',
      clientRequestId: 'resolved-req',
      hadUncertainFailure: false,
    });
    window.sessionStorage.setItem(
      'shared-expense:pending-settlement:anonymous:legacy',
      '{"clientRequestId":"anon-bad"}',
    );

    // Logout cleanup clears non-uncertain & malformed entries while retaining hadUncertainFailure: true
    clearResolvedPendingSettlements();
    expect(window.sessionStorage.getItem(ownerResolvedKey)).toBeNull();
    expect(
      window.sessionStorage.getItem(
        'shared-expense:pending-settlement:anonymous:legacy',
      ),
    ).toBeNull();
    expect(window.sessionStorage.getItem(userBKey)).toBeTruthy();

    // 3. Another user (OWNER_ID) submitting an identical payload in SPACE_A must NOT reuse MEMBER_ID's clientRequestId
    const ownerClient = createTestClient();
    mockCreateSettlement.mockResolvedValueOnce(
      makeSettlementRow({ id: 'owner-new', amount: 15_000 }),
    );
    const { result: ownerHook, unmount: unmountOwner } = renderHook(
      () => useCreateSettlement(SPACE_A),
      {
        wrapper: createWrapper(ownerClient, OWNER_ID),
      },
    );

    await act(async () => {
      await ownerHook.current.mutateAsync(payload);
    });

    const ownerReqId = mockCreateSettlement.mock.calls[2][0].client_request_id;
    expect(ownerReqId).not.toBe(userBReqId);
    unmountOwner();

    // 4. MEMBER_ID logs back in -> still recovers userBReqId cleanly
    const userBClient2 = createTestClient();
    mockFetchSettlements.mockResolvedValueOnce([]);
    mockCreateSettlement.mockResolvedValueOnce(
      makeSettlementRow({
        id: 'member-recovered',
        amount: 15_000,
        client_request_id: userBReqId,
      }),
    );

    const { result: userBHook2 } = renderHook(
      () => useCreateSettlement(SPACE_A),
      {
        wrapper: createWrapper(userBClient2, MEMBER_ID),
      },
    );

    await act(async () => {
      await userBHook2.current.mutateAsync(payload);
    });

    expect(mockCreateSettlement.mock.calls[3][0].client_request_id).toBe(
      userBReqId,
    );
    expect(window.sessionStorage.getItem(userBKey)).toBeNull();
  });

  describe('Stage 2.2-B — Immutable Mutation Callback Identity & Concurrency Safety', () => {
    function createDeferred<T>() {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new Promise<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    }

    function createSwitchableAuthWrapper(client: QueryClient) {
      let activeUserId: string | null = OWNER_ID;

      function Wrapper({ children }: { children: ReactNode }) {
        const authValue: AuthContextValue = {
          session: activeUserId ? ({ access_token: 'tok' } as never) : null,
          user: activeUserId
            ? ({ id: activeUserId, email: `${activeUserId}@example.com` } as never)
            : null,
          isLoading: false,
          isPasswordRecovery: false,
          clearPasswordRecovery: vi.fn(),
          signOut: vi.fn().mockResolvedValue(undefined),
        };

        return (
          <QueryClientProvider client={client}>
            <AuthContext.Provider value={authValue}>
              {children}
            </AuthContext.Provider>
          </QueryClientProvider>
        );
      }

      return {
        wrapper: Wrapper,
        setUserId: (nextUserId: string | null) => {
          activeUserId = nextUserId;
        },
      };
    }

    it('Test 1 — Successful mutation after account switch clears only User A pending record and leaves User B intact', async () => {
      const client = createTestClient();
      const authCtrl = createSwitchableAuthWrapper(client);
      const deferred = createDeferred<SettlementRow>();
      mockCreateSettlement.mockReturnValueOnce(deferred.promise);

      writePendingSettlementRecord({
        userId: MEMBER_ID,
        spaceId: SPACE_A,
        actionSignature: 'member-pending-sig',
        clientRequestId: 'member-pending-req',
        hadUncertainFailure: true,
      });

      const { result, rerender } = renderHook(
        () => useCreateSettlement(SPACE_A),
        { wrapper: authCtrl.wrapper },
      );

      let pendingMutation!: Promise<SettlementRow>;
      act(() => {
        pendingMutation = result.current.mutateAsync({
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 25_000,
        });
      });

      const userAKey = getPendingSettlementStorageKey(OWNER_ID, SPACE_A);
      const userBKey = getPendingSettlementStorageKey(MEMBER_ID, SPACE_A);
      await waitFor(() => {
        expect(window.sessionStorage.getItem(userAKey)).toBeTruthy();
      });

      // Switch session to User B while User A request is still in-flight
      authCtrl.setUserId(MEMBER_ID);
      rerender();

      await act(async () => {
        deferred.resolve(makeSettlementRow({ id: 'settled-after-switch' }));
        await pendingMutation;
      });

      expect(window.sessionStorage.getItem(userAKey)).toBeNull();
      expect(readPendingSettlementRecord(MEMBER_ID, SPACE_A)).toMatchObject({
        userId: MEMBER_ID,
        clientRequestId: 'member-pending-req',
        hadUncertainFailure: true,
      });
      expect(window.sessionStorage.getItem(userBKey)).toBeTruthy();
    });

    it('Test 2 — Uncertain network failure after account switch preserves User A pending record without touching User B', async () => {
      const client = createTestClient();
      const authCtrl = createSwitchableAuthWrapper(client);
      const deferred = createDeferred<SettlementRow>();
      mockCreateSettlement.mockReturnValueOnce(deferred.promise);

      writePendingSettlementRecord({
        userId: MEMBER_ID,
        spaceId: SPACE_A,
        actionSignature: 'member-pending-sig',
        clientRequestId: 'member-pending-req',
        hadUncertainFailure: true,
      });

      const { result, rerender } = renderHook(
        () => useCreateSettlement(SPACE_A),
        { wrapper: authCtrl.wrapper },
      );

      let pendingMutation!: Promise<SettlementRow>;
      act(() => {
        pendingMutation = result.current.mutateAsync({
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 35_000,
        });
      });

      const userAKey = getPendingSettlementStorageKey(OWNER_ID, SPACE_A);
      await waitFor(() => {
        expect(window.sessionStorage.getItem(userAKey)).toBeTruthy();
      });

      authCtrl.setUserId(MEMBER_ID);
      rerender();

      await act(async () => {
        deferred.reject(
          new SettlementServiceError('Network lost', 'NETWORK_ERROR'),
        );
        await expect(pendingMutation).rejects.toMatchObject({
          code: 'NETWORK_ERROR',
        });
      });

      expect(readPendingSettlementRecord(OWNER_ID, SPACE_A)).toMatchObject({
        userId: OWNER_ID,
        spaceId: SPACE_A,
        hadUncertainFailure: true,
      });
      expect(readPendingSettlementRecord(MEMBER_ID, SPACE_A)).toMatchObject({
        userId: MEMBER_ID,
        clientRequestId: 'member-pending-req',
        hadUncertainFailure: true,
      });
    });

    it('Test 3 — Deterministic business validation error after account switch clears only User A record and leaves User B intact', async () => {
      const client = createTestClient();
      const authCtrl = createSwitchableAuthWrapper(client);
      const deferred = createDeferred<SettlementRow>();
      mockCreateSettlement.mockReturnValueOnce(deferred.promise);

      writePendingSettlementRecord({
        userId: MEMBER_ID,
        spaceId: SPACE_A,
        actionSignature: 'member-pending-sig',
        clientRequestId: 'member-pending-req',
        hadUncertainFailure: true,
      });

      const { result, rerender } = renderHook(
        () => useCreateSettlement(SPACE_A),
        { wrapper: authCtrl.wrapper },
      );

      let pendingMutation!: Promise<SettlementRow>;
      act(() => {
        pendingMutation = result.current.mutateAsync({
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 99_000,
        });
      });

      const userAKey = getPendingSettlementStorageKey(OWNER_ID, SPACE_A);
      await waitFor(() => {
        expect(window.sessionStorage.getItem(userAKey)).toBeTruthy();
      });

      authCtrl.setUserId(MEMBER_ID);
      rerender();

      await act(async () => {
        deferred.reject(
          new SettlementServiceError('Overpayment blocked', 'OVERPAYMENT'),
        );
        await expect(pendingMutation).rejects.toMatchObject({
          code: 'OVERPAYMENT',
        });
      });

      expect(window.sessionStorage.getItem(userAKey)).toBeNull();
      expect(readPendingSettlementRecord(MEMBER_ID, SPACE_A)).toMatchObject({
        userId: MEMBER_ID,
        clientRequestId: 'member-pending-req',
        hadUncertainFailure: true,
      });
    });

    it('Test 4 — User A returns after uncertain failure and account switch, reconciling with exact client_request_id without duplicates', async () => {
      const client = createTestClient();
      const authCtrl = createSwitchableAuthWrapper(client);
      const deferred = createDeferred<SettlementRow>();
      mockCreateSettlement.mockReturnValueOnce(deferred.promise);

      const { result, rerender } = renderHook(
        () => useCreateSettlement(SPACE_A),
        { wrapper: authCtrl.wrapper },
      );

      const payload = {
        from_user_id: MEMBER_ID,
        to_user_id: OWNER_ID,
        amount: 55_000,
        note: 'Transfer kembali',
      };

      let pendingMutation!: Promise<SettlementRow>;
      act(() => {
        pendingMutation = result.current.mutateAsync(payload);
      });

      await waitFor(() => {
        expect(mockCreateSettlement).toHaveBeenCalledTimes(1);
      });
      const initialReqId =
        mockCreateSettlement.mock.calls[0][0].client_request_id;

      // Switch to User B, request drops with NETWORK_ERROR
      authCtrl.setUserId(MEMBER_ID);
      rerender();
      await act(async () => {
        deferred.reject(
          new SettlementServiceError('Network lost', 'NETWORK_ERROR'),
        );
        await expect(pendingMutation).rejects.toMatchObject({
          code: 'NETWORK_ERROR',
        });
      });

      // User A logs back in -> server actually committed initialReqId
      authCtrl.setUserId(OWNER_ID);
      rerender();
      mockFetchSettlements.mockResolvedValueOnce([
        makeSettlementRow({
          id: 'settle-committed-a',
          amount: 55_000,
          client_request_id: initialReqId,
        }),
      ]);

      let reconciledRow!: SettlementRow;
      await act(async () => {
        reconciledRow = await result.current.mutateAsync(payload);
      });

      expect(mockFetchSettlements).toHaveBeenCalledWith(SPACE_A);
      expect(mockCreateSettlement).toHaveBeenCalledTimes(1);
      expect(reconciledRow.id).toBe('settle-committed-a');
      expect(reconciledRow.client_request_id).toBe(initialReqId);
      expect(result.current.getWasIdempotentRetry()).toBe(true);
      expect(
        window.sessionStorage.getItem(
          getPendingSettlementStorageKey(OWNER_ID, SPACE_A),
        ),
      ).toBeNull();
    });

    it('Test 5 — Concurrent mutation safety prevents overlapping distinct actions from colliding or deleting each other', async () => {
      const client = createTestClient();
      const d1 = createDeferred<SettlementRow>();
      const d2 = createDeferred<SettlementRow>();

      mockCreateSettlement
        .mockReturnValueOnce(d1.promise)
        .mockReturnValueOnce(d2.promise);

      const { result } = renderHook(() => useCreateSettlement(SPACE_A), {
        wrapper: createWrapper(client, OWNER_ID),
      });

      const payload1 = {
        from_user_id: MEMBER_ID,
        to_user_id: OWNER_ID,
        amount: 10_000,
        note: 'Aksi 1',
      };
      const payload2 = {
        from_user_id: MEMBER_ID,
        to_user_id: OWNER_ID,
        amount: 20_000,
        note: 'Aksi 2',
      };

      let p1!: Promise<SettlementRow>;
      let p2!: Promise<SettlementRow>;
      act(() => {
        p1 = result.current.mutateAsync(payload1);
        p2 = result.current.mutateAsync(payload2);
      });

      await waitFor(() => {
        expect(mockCreateSettlement).toHaveBeenCalledTimes(2);
      });

      const reqId1 = mockCreateSettlement.mock.calls[0][0].client_request_id;
      const reqId2 = mockCreateSettlement.mock.calls[1][0].client_request_id;
      expect(reqId1).not.toBe(reqId2);

      // Action 1 fails deterministically while Action 2 is still in storage -> must NOT delete Action 2's record
      await act(async () => {
        d1.reject(new SettlementServiceError('Bad input', 'INVALID_INPUT'));
        await expect(p1).rejects.toMatchObject({ code: 'INVALID_INPUT' });
      });

      expect(readPendingSettlementRecord(OWNER_ID, SPACE_A)).toMatchObject({
        clientRequestId: reqId2,
        hadUncertainFailure: true,
      });

      // Action 2 then fails with NETWORK_ERROR -> stays persisted with reqId2 for retry
      await act(async () => {
        d2.reject(new SettlementServiceError('Timeout', 'NETWORK_ERROR'));
        await expect(p2).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
      });

      expect(readPendingSettlementRecord(OWNER_ID, SPACE_A)).toMatchObject({
        clientRequestId: reqId2,
        hadUncertainFailure: true,
      });

      // Retrying Action 2 reuses reqId2; retrying Action 1 gets a new reqId (not reqId2)
      mockFetchSettlements.mockResolvedValueOnce([]);
      mockCreateSettlement
        .mockResolvedValueOnce(
          makeSettlementRow({
            id: 'res-2',
            amount: 20_000,
            client_request_id: reqId2,
          }),
        )
        .mockResolvedValueOnce(makeSettlementRow({ id: 'res-1', amount: 10_000 }));

      await act(async () => {
        await result.current.mutateAsync(payload2);
      });
      expect(mockCreateSettlement.mock.calls[2][0].client_request_id).toBe(
        reqId2,
      );

      await act(async () => {
        await result.current.mutateAsync(payload1);
      });
      const reqId1Fresh =
        mockCreateSettlement.mock.calls[3][0].client_request_id;
      expect(reqId1Fresh).not.toBe(reqId2);
    });
  });

  describe('Stage 2.5D — server reconciliation, error recovery & storage isolation', () => {
    it('auto-clears matching pending client_request_id in sessionStorage when useSettlements fetches confirmed server rows without affecting other spaces', async () => {
      writePendingSettlementRecord({
        userId: MEMBER_ID,
        spaceId: SPACE_A,
        actionSignature: 'sig-a',
        clientRequestId: 'req-pending-a',
        hadUncertainFailure: true,
      });
      writePendingSettlementRecord({
        userId: MEMBER_ID,
        spaceId: SPACE_B,
        actionSignature: 'sig-b',
        clientRequestId: 'req-pending-b',
        hadUncertainFailure: true,
      });

      mockFetchSettlements.mockResolvedValueOnce([
        makeSettlementRow({
          id: 's-confirmed-a',
          space_id: SPACE_A,
          client_request_id: 'req-pending-a',
        }),
      ]);

      const client = createTestClient();
      const { result } = renderHook(() => useSettlements(SPACE_A), {
        wrapper: createWrapper(client, MEMBER_ID),
      });

      await waitFor(() => {
        expect(result.current.isSuccess).toBe(true);
      });

      expect(readPendingSettlementRecord(MEMBER_ID, SPACE_A)).toBeNull();
      expect(readPendingSettlementRecord(MEMBER_ID, SPACE_B)?.clientRequestId).toBe(
        'req-pending-b',
      );
    });

    it('falls back safely to createSettlement with the same persisted client_request_id if fetchSettlements throws during reconciliation', async () => {
      mockCreateSettlement.mockRejectedValueOnce(
        new SettlementServiceError('Network lost', 'NETWORK_ERROR'),
      );

      const client = createTestClient();
      const { result } = renderHook(() => useCreateSettlement(SPACE_A), {
        wrapper: createWrapper(client, MEMBER_ID),
      });

      await act(async () => {
        await expect(
          result.current.mutateAsync({
            from_user_id: MEMBER_ID,
            to_user_id: OWNER_ID,
            amount: 25_000,
            note: 'Fallback test',
          }),
        ).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
      });

      const savedId = readPendingSettlementRecord(
        MEMBER_ID,
        SPACE_A,
      )?.clientRequestId;
      expect(savedId).toBeTruthy();

      mockFetchSettlements.mockRejectedValueOnce(
        new SettlementServiceError('Temporary read failure', 'NETWORK_ERROR'),
      );
      mockCreateSettlement.mockResolvedValueOnce(
        makeSettlementRow({
          id: 's-recovered',
          amount: 25_000,
          client_request_id: savedId!,
        }),
      );

      await act(async () => {
        const res = await result.current.mutateAsync({
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 25_000,
          note: 'Fallback test',
        });
        expect(res.id).toBe('s-recovered');
      });

      expect(mockFetchSettlements).toHaveBeenCalledTimes(1);
      expect(mockCreateSettlement).toHaveBeenCalledTimes(2);
      expect(mockCreateSettlement.mock.calls[1][0].client_request_id).toBe(savedId);
      expect(readPendingSettlementRecord(MEMBER_ID, SPACE_A)).toBeNull();
      expect(result.current.wasIdempotentRetry).toBe(false);
    });

    it('detects IDEMPOTENCY_CONFLICT during reconciliation when matching client_request_id has a mismatched server payload and clears stale pending storage', async () => {
      writePendingSettlementRecord({
        userId: MEMBER_ID,
        spaceId: SPACE_A,
        actionSignature: JSON.stringify([
          SPACE_A,
          MEMBER_ID,
          OWNER_ID,
          30_000,
          null,
          null,
        ]),
        clientRequestId: 'explicit-conflict-req',
        hadUncertainFailure: true,
      });

      const client = createTestClient();
      const { result } = renderHook(() => useCreateSettlement(SPACE_A), {
        wrapper: createWrapper(client, MEMBER_ID),
      });

      mockFetchSettlements.mockResolvedValueOnce([
        makeSettlementRow({
          id: 's-conflict',
          space_id: SPACE_A,
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 99_000,
          client_request_id: 'explicit-conflict-req',
        }),
      ]);

      await act(async () => {
        await expect(
          result.current.mutateAsync({
            from_user_id: MEMBER_ID,
            to_user_id: OWNER_ID,
            amount: 30_000,
          }),
        ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
      });

      expect(mockFetchSettlements).toHaveBeenCalledTimes(1);
      expect(mockCreateSettlement).not.toHaveBeenCalled();
      expect(readPendingSettlementRecord(MEMBER_ID, SPACE_A)).toBeNull();
    });

    it('surfaces reverseSettlement failure without falsely clearing queries and invalidates all related queries on reversal success', async () => {
      const client = createTestClient();
      const invalidateSpy = vi.spyOn(client, 'invalidateQueries');

      const { result } = renderHook(() => useReverseSettlement(SPACE_A), {
        wrapper: createWrapper(client, OWNER_ID),
      });

      mockReverseSettlement.mockRejectedValueOnce(
        new SettlementServiceError(
          'Settlement ini sudah pernah dibatalkan sebelumnya.',
          'ALREADY_REVERSED',
        ),
      );

      await act(async () => {
        await expect(
          result.current.mutateAsync({
            settlement_id: 'settle-1',
            reason: 'Duplikat',
          }),
        ).rejects.toMatchObject({ code: 'ALREADY_REVERSED' });
      });

      expect(invalidateSpy).not.toHaveBeenCalled();

      mockReverseSettlement.mockResolvedValueOnce(
        makeSettlementRow({
          id: 'settle-1',
          status: 'reversed',
          reversed_at: '2026-12-03T10:00:00.000Z',
          reversed_by: OWNER_ID,
          reversal_reason: 'Duplikat',
        }),
      );

      await act(async () => {
        await result.current.mutateAsync({
          settlement_id: 'settle-1',
          reason: 'Duplikat',
        });
      });

      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: getSettlementsQueryKey(SPACE_A),
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: getActiveSettlementCountQueryKey(SPACE_A),
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: getNetBalanceQueryKey(SPACE_A),
      });
      expect(invalidateSpy).toHaveBeenCalledWith({
        queryKey: ['reports'],
      });
    });
  });
});
