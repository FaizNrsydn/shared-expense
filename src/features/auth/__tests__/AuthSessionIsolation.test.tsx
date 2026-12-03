import { useContext } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '@/lib/queryClient';
import {
  clearPendingSettlementRecord,
  getPendingSettlementStorageKey,
  readPendingSettlementRecord,
  writePendingSettlementRecord,
} from '@/features/settlements/pendingSettlementStorage';
import {
  SettlementServiceError,
  createSettlement,
  fetchSettlements,
} from '@/features/settlements/settlementService';
import { useCreateSettlement } from '@/features/settlements/useSettlements';
import { WorkspaceRealtimeProvider } from '@/features/split-bill/WorkspaceRealtimeProvider';
import type { SettlementRow } from '@/types/database';
import { AuthContext, AuthProvider } from '../AuthProvider';

type AuthStateChangeCallback = (
  event: string,
  session: { user: { id: string; email?: string } } | null,
) => void;

vi.mock('@/features/settlements/settlementService', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('@/features/settlements/settlementService')>();
  return {
    ...actual,
    fetchSettlements: vi.fn(),
    createSettlement: vi.fn(),
    reverseSettlement: vi.fn(),
  };
});

const mockFetchSettlements = vi.mocked(fetchSettlements);
const mockCreateSettlement = vi.mocked(createSettlement);

const {
  authState,
  mockGetSession,
  mockOnAuthStateChange,
  mockSignOut,
  mockChannel,
  mockRemoveChannel,
  mockUnsubscribe,
} = vi.hoisted(() => {
  const unsubscribe = vi.fn();
  const state: { listener: AuthStateChangeCallback | null } = {
    listener: null,
  };

  const mockChannelObj = {
    on: vi.fn().mockReturnThis(),
    subscribe: vi.fn().mockReturnThis(),
  };

  return {
    authState: state,
    mockGetSession: vi.fn(),
    mockOnAuthStateChange: vi.fn((cb: AuthStateChangeCallback) => {
      state.listener = cb;
      return {
        data: {
          subscription: {
            unsubscribe,
          },
        },
      };
    }),
    mockSignOut: vi.fn(),
    mockChannel: vi.fn<(name: string) => typeof mockChannelObj>(
      () => mockChannelObj,
    ),
    mockRemoveChannel: vi.fn<(ch: unknown) => Promise<string>>().mockResolvedValue(
      'ok',
    ),
    mockUnsubscribe: unsubscribe,
  };
});

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      getSession: () => mockGetSession(),
      onAuthStateChange: (cb: AuthStateChangeCallback) =>
        mockOnAuthStateChange(cb),
      signOut: () => mockSignOut(),
    },
    channel: (name: string) => mockChannel(name),
    removeChannel: (ch: unknown) => mockRemoveChannel(ch),
  },
}));

function SessionProbe() {
  const auth = useContext(AuthContext);
  return (
    <div>
      <span data-testid="current-user-id">{auth?.user?.id ?? 'none'}</span>
      <span data-testid="has-session">{String(Boolean(auth?.session))}</span>
      <button type="button" onClick={() => void auth?.signOut()}>
        Logout
      </button>
    </div>
  );
}

describe('Auth Session Isolation — Phase 6B Stage 2', () => {
  const USER_A = '11111111-1111-4111-8111-111111111111';
  const USER_B = '22222222-2222-4222-8222-222222222222';
  const SPACE_ID = '33333333-3333-4333-8333-333333333333';

  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    window.sessionStorage.clear();
    authState.listener = null;
    mockSignOut.mockResolvedValue({ error: null });
    mockGetSession.mockResolvedValue({
      data: {
        session: {
          user: { id: USER_A, email: 'usera@example.com' },
        },
      },
    });
  });

  it('clears queryClient and resolved pending settlement keys on signOut while preserving uncertain failure retries', async () => {
    queryClient.setQueryData(['workspace', 'current'], { id: SPACE_ID });
    queryClient.setQueryData(['expenses', SPACE_ID], [{ id: 'exp-a' }]);

    writePendingSettlementRecord({
      userId: USER_A,
      spaceId: SPACE_ID,
      actionSignature: 'resolved-action',
      clientRequestId: 'req-resolved',
      hadUncertainFailure: false,
    });
    const spaceOther = '44444444-4444-4444-8444-444444444444';
    writePendingSettlementRecord({
      userId: USER_A,
      spaceId: spaceOther,
      actionSignature: 'uncertain-action',
      clientRequestId: 'req-uncertain',
      hadUncertainFailure: true,
    });

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <SessionProbe />
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('current-user-id')).toHaveTextContent(USER_A);
    });

    await act(async () => {
      screen.getByRole('button', { name: 'Logout' }).click();
    });

    expect(mockSignOut).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('current-user-id')).toHaveTextContent('none');
    expect(queryClient.getQueryData(['workspace', 'current'])).toBeUndefined();
    expect(queryClient.getQueryData(['expenses', SPACE_ID])).toBeUndefined();

    // Resolved record removed; uncertain failure record preserved under USER_A scope
    expect(
      window.sessionStorage.getItem(
        getPendingSettlementStorageKey(USER_A, SPACE_ID),
      ),
    ).toBeNull();
    expect(
      window.sessionStorage.getItem(
        getPendingSettlementStorageKey(USER_A, spaceOther),
      ),
    ).toBeTruthy();

    clearPendingSettlementRecord(USER_A, spaceOther);
  });

  it('establishes and retains session on SIGNED_IN from unauthenticated state and unsubscribes on unmount', async () => {
    mockGetSession.mockResolvedValueOnce({
      data: { session: null },
    });

    const { unmount } = render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <SessionProbe />
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('current-user-id')).toHaveTextContent('none');
      expect(screen.getByTestId('has-session')).toHaveTextContent('false');
    });

    await act(async () => {
      authState.listener?.('SIGNED_IN', {
        user: { id: USER_A, email: 'usera@example.com' },
      });
    });

    expect(screen.getByTestId('current-user-id')).toHaveTextContent(USER_A);
    expect(screen.getByTestId('has-session')).toHaveTextContent('true');

    unmount();
    expect(mockUnsubscribe).toHaveBeenCalledTimes(1);
  });

  it('preserves User A uncertain settlement across direct SIGNED_IN switch to User B, blocks User B reuse, and reconciles when User A logs back in', async () => {
    const paymentPayload = {
      from_user_id: USER_A,
      to_user_id: USER_B,
      amount: 45_000,
      note: 'Transfer Stage 2.2-A',
    };

    let latestHook!: ReturnType<typeof useCreateSettlement>;
    function SettlementSessionProbe({ spaceId }: { spaceId: string }) {
      latestHook = useCreateSettlement(spaceId);
      return <SessionProbe />;
    }

    queryClient.setQueryData(['workspace', 'current'], { id: SPACE_ID });
    queryClient.setQueryData(['workspace', USER_A], { space: { id: SPACE_ID } });
    queryClient.setQueryData(['reports', SPACE_ID], { total: 500_000 });

    const resolvedSpaceOther = '55555555-5555-4555-8555-555555555555';
    writePendingSettlementRecord({
      userId: USER_A,
      spaceId: resolvedSpaceOther,
      actionSignature: 'resolved-before-switch',
      clientRequestId: 'req-resolved-before-switch',
      hadUncertainFailure: false,
    });

    mockCreateSettlement.mockRejectedValueOnce(
      new SettlementServiceError('Network failed', 'NETWORK_ERROR'),
    );

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <WorkspaceRealtimeProvider spaceId={SPACE_ID}>
            <SettlementSessionProbe spaceId={SPACE_ID} />
          </WorkspaceRealtimeProvider>
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('current-user-id')).toHaveTextContent(USER_A);
    });
    expect(mockChannel).toHaveBeenCalledTimes(1);

    // User A attempts settlement -> dropped network failure marks hadUncertainFailure: true
    await act(async () => {
      await expect(
        latestHook.mutateAsync(paymentPayload),
      ).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    });

    const userAReqId = mockCreateSettlement.mock.calls[0][0].client_request_id;
    const userAKey = getPendingSettlementStorageKey(USER_A, SPACE_ID);
    const storedBeforeSwitchRaw = window.sessionStorage.getItem(userAKey);
    expect(storedBeforeSwitchRaw).toBeTruthy();
    const storedBeforeSwitch = JSON.parse(storedBeforeSwitchRaw!);
    expect(storedBeforeSwitch).toMatchObject({
      userId: USER_A,
      spaceId: SPACE_ID,
      clientRequestId: userAReqId,
      hadUncertainFailure: true,
    });

    // Token refresh for same user (USER_A -> USER_A) preserves React Query cache and sessionStorage
    await act(async () => {
      authState.listener?.('TOKEN_REFRESHED', {
        user: { id: USER_A, email: 'usera@example.com' },
      });
    });

    expect(queryClient.getQueryData(['workspace', 'current'])).toEqual({
      id: SPACE_ID,
    });
    expect(queryClient.getQueryData(['workspace', USER_A])).toEqual({
      space: { id: SPACE_ID },
    });
    expect(queryClient.getQueryData(['reports', SPACE_ID])).toEqual({
      total: 500_000,
    });
    expect(window.sessionStorage.getItem(userAKey)).toBe(storedBeforeSwitchRaw);
    expect(mockChannel).toHaveBeenCalledTimes(1);

    // Direct SIGNED_IN switch from USER_A to USER_B without SIGNED_OUT clears cache and cleans channel
    await act(async () => {
      authState.listener?.('SIGNED_IN', {
        user: { id: USER_B, email: 'userb@example.com' },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('current-user-id')).toHaveTextContent(USER_B);
    });

    expect(queryClient.getQueryData(['workspace', 'current'])).toBeUndefined();
    expect(queryClient.getQueryData(['workspace', USER_A])).toBeUndefined();
    expect(queryClient.getQueryData(['reports', SPACE_ID])).toBeUndefined();
    expect(mockRemoveChannel).toHaveBeenCalled();

    await waitFor(() => {
      expect(mockChannel).toHaveBeenCalledTimes(2);
    });
    expect(mockUnsubscribe).not.toHaveBeenCalled();

    // Resolved User A record is removed on account switch, while uncertain User A record stays intact
    expect(
      window.sessionStorage.getItem(
        getPendingSettlementStorageKey(USER_A, resolvedSpaceOther),
      ),
    ).toBeNull();
    expect(window.sessionStorage.getItem(userAKey)).toBe(storedBeforeSwitchRaw);
    expect(readPendingSettlementRecord(USER_A, SPACE_ID)).toEqual({
      userId: USER_A,
      spaceId: SPACE_ID,
      actionSignature: storedBeforeSwitch.actionSignature,
      clientRequestId: userAReqId,
      hadUncertainFailure: true,
    });
    expect(readPendingSettlementRecord(USER_B, SPACE_ID)).toBeNull();

    const userBRow: SettlementRow = {
      id: 'settle-user-b',
      space_id: SPACE_ID,
      from_user_id: USER_A,
      to_user_id: USER_B,
      amount: 45_000,
      settled_at: '2026-12-03T09:00:00.000Z',
      note: 'Transfer Stage 2.2-A',
      status: 'active',
      client_request_id: 'fresh-user-b-req',
      created_by: USER_B,
      created_at: '2026-12-03T09:00:01.000Z',
      reversed_at: null,
      reversed_by: null,
      reversal_reason: null,
    };
    mockCreateSettlement.mockResolvedValueOnce(userBRow);

    await act(async () => {
      await latestHook.mutateAsync(paymentPayload);
    });

    const userBReqId = mockCreateSettlement.mock.calls[1][0].client_request_id;
    expect(userBReqId).toBeTruthy();
    expect(userBReqId).not.toBe(userAReqId);
    expect(window.sessionStorage.getItem(userAKey)).toBe(storedBeforeSwitchRaw);

    // User A logs back in -> reconciles original pending settlement via server without creating duplicate
    const serverReconciledRow: SettlementRow = {
      id: 'settle-user-a-reconciled',
      space_id: SPACE_ID,
      from_user_id: USER_A,
      to_user_id: USER_B,
      amount: 45_000,
      settled_at: '2026-12-03T08:59:00.000Z',
      note: 'Transfer Stage 2.2-A',
      status: 'active',
      client_request_id: userAReqId,
      created_by: USER_A,
      created_at: '2026-12-03T08:59:01.000Z',
      reversed_at: null,
      reversed_by: null,
      reversal_reason: null,
    };
    mockFetchSettlements.mockResolvedValueOnce([serverReconciledRow]);

    await act(async () => {
      authState.listener?.('SIGNED_IN', {
        user: { id: USER_A, email: 'usera@example.com' },
      });
    });

    await waitFor(() => {
      expect(screen.getByTestId('current-user-id')).toHaveTextContent(USER_A);
    });

    expect(window.sessionStorage.getItem(userAKey)).toBe(storedBeforeSwitchRaw);

    let recoveredRow: SettlementRow | undefined;
    await act(async () => {
      recoveredRow = await latestHook.mutateAsync(paymentPayload);
    });

    expect(mockFetchSettlements).toHaveBeenCalledWith(SPACE_ID);
    expect(mockCreateSettlement).toHaveBeenCalledTimes(2);
    expect(recoveredRow?.id).toBe('settle-user-a-reconciled');
    expect(recoveredRow?.client_request_id).toBe(userAReqId);
    expect(latestHook.getWasIdempotentRetry()).toBe(true);
    expect(window.sessionStorage.getItem(userAKey)).toBeNull();
  });
});
