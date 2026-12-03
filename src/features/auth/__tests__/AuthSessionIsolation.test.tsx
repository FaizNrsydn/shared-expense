import { useContext } from 'react';
import { act, render, screen, waitFor } from '@testing-library/react';
import { QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '@/lib/queryClient';
import {
  clearPendingSettlementRecord,
  getPendingSettlementStorageKey,
  writePendingSettlementRecord,
} from '@/features/settlements/pendingSettlementStorage';
import { WorkspaceRealtimeProvider } from '@/features/split-bill/WorkspaceRealtimeProvider';
import { AuthContext, AuthProvider } from '../AuthProvider';

type AuthStateChangeCallback = (
  event: string,
  session: { user: { id: string; email?: string } } | null,
) => void;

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

  it('clears queryClient cache and rotates Realtime subscription when SIGNED_IN switches directly from User A to User B without SIGNED_OUT', async () => {
    queryClient.setQueryData(['workspace', 'current'], { id: SPACE_ID });
    queryClient.setQueryData(['reports', SPACE_ID], { total: 500_000 });

    render(
      <QueryClientProvider client={queryClient}>
        <AuthProvider>
          <WorkspaceRealtimeProvider spaceId={SPACE_ID}>
            <SessionProbe />
          </WorkspaceRealtimeProvider>
        </AuthProvider>
      </QueryClientProvider>,
    );

    await waitFor(() => {
      expect(screen.getByTestId('current-user-id')).toHaveTextContent(USER_A);
    });
    expect(mockChannel).toHaveBeenCalledTimes(1);

    // Token refresh for same user (USER_A -> USER_A) preserves React Query cache
    await act(async () => {
      authState.listener?.('TOKEN_REFRESHED', {
        user: { id: USER_A, email: 'usera@example.com' },
      });
    });

    expect(queryClient.getQueryData(['workspace', 'current'])).toEqual({
      id: SPACE_ID,
    });
    expect(queryClient.getQueryData(['reports', SPACE_ID])).toEqual({
      total: 500_000,
    });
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
    expect(queryClient.getQueryData(['reports', SPACE_ID])).toBeUndefined();
    expect(mockRemoveChannel).toHaveBeenCalled();

    await waitFor(() => {
      expect(mockChannel).toHaveBeenCalledTimes(2);
    });
    expect(mockUnsubscribe).not.toHaveBeenCalled();
  });
});
