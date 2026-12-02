import { type ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SettlementRow } from '@/types/database';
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
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client1}>{children}</QueryClientProvider>
        ),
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
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client2}>{children}</QueryClientProvider>
      ),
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
  });

  it('blocks retry after remount if the previously committed settlement was reversed before retry', async () => {
    const client1 = createTestClient();

    mockCreateSettlement.mockRejectedValueOnce(
      new SettlementServiceError('Gagal terhubung ke server.', 'NETWORK_ERROR'),
    );

    const { result: hook1, unmount } = renderHook(
      () => useCreateSettlement(SPACE_A),
      {
        wrapper: ({ children }: { children: ReactNode }) => (
          <QueryClientProvider client={client1}>{children}</QueryClientProvider>
        ),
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
      wrapper: ({ children }: { children: ReactNode }) => (
        <QueryClientProvider client={client2}>{children}</QueryClientProvider>
      ),
    });

    await act(async () => {
      await expect(hook2.current.mutateAsync(payload)).rejects.toMatchObject({
        code: 'REPLAYED_REVERSED_SETTLEMENT',
      });
    });
    expect(mockCreateSettlement).toHaveBeenCalledTimes(1);
  });
});
