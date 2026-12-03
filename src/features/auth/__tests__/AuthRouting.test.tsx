import { render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { AuthContext, type AuthContextValue } from '../AuthProvider';
import {
  AuthRoute,
  InvitePartnerRoute,
  OnboardingRoute,
  WorkspaceReadyRoute,
} from '../RouteGuards';
import { ToastProvider } from '@/components/ui/Toast';
import { Phase1DashboardPlaceholder } from '@/features/workspace/Phase1DashboardPlaceholder';
import type { WorkspaceContextData } from '@/types/domain';

const mockFetchCurrentWorkspace = vi.fn();

vi.mock('@/features/workspace/workspaceService', () => ({
  fetchCurrentWorkspace: (...args: unknown[]) =>
    mockFetchCurrentWorkspace(...args),
}));

function LoginProbe() {
  const location = useLocation();
  return (
    <div>
      <span>Login Screen</span>
      <span data-testid="login-search">{location.search}</span>
    </div>
  );
}

function renderWithState(
  initialPath: string,
  authOverrides: Partial<AuthContextValue>,
) {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });

  const authValue: AuthContextValue = {
    session: null,
    user: null,
    isLoading: false,
    isPasswordRecovery: false,
    clearPasswordRecovery: vi.fn(),
    signOut: vi.fn().mockResolvedValue(undefined),
    ...authOverrides,
  };

  return render(
    <QueryClientProvider client={client}>
      <ToastProvider>
        <AuthContext.Provider value={authValue}>
          <MemoryRouter initialEntries={[initialPath]}>
            <Routes>
              <Route path="/login" element={<LoginProbe />} />
              <Route element={<AuthRoute />}>
                <Route element={<OnboardingRoute />}>
                  <Route path="/onboarding" element={<div>Onboarding Screen</div>} />
                </Route>
                <Route element={<InvitePartnerRoute />}>
                  <Route
                    path="/invite-partner"
                    element={<div>Invite Partner Screen</div>}
                  />
                </Route>
                <Route element={<WorkspaceReadyRoute />}>
                  <Route
                    path="/dashboard"
                    element={
                      <Phase1DashboardPlaceholder
                        pageTitle="Dashboard"
                        phaseHint="Phase 1 test"
                      />
                    }
                  />
                </Route>
              </Route>
            </Routes>
          </MemoryRouter>
        </AuthContext.Provider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('Phase 1 RouteGuards & Workspace Routing', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('redirects unauthenticated users to login screen', async () => {
    renderWithState('/dashboard', { user: null, session: null });
    expect(await screen.findByText('Login Screen')).toBeInTheDocument();
    expect(screen.getByTestId('login-search')).toHaveTextContent(
      '?redirect=%2Fdashboard',
    );
  });

  it('redirects authenticated user without workspace to onboarding', async () => {
    mockFetchCurrentWorkspace.mockResolvedValue(null);

    renderWithState('/dashboard', {
      user: { id: 'user-a', email: 'a@example.com' } as never,
      session: { access_token: 'tok' } as never,
    });

    expect(await screen.findByText('Onboarding Screen')).toBeInTheDocument();
  });

  it('redirects authenticated user with 1-member workspace to invite-partner', async () => {
    const oneMemberWorkspace: WorkspaceContextData = {
      space: {
        id: 'space-1',
        name: 'Rumah Kita',
        currency: 'IDR',
        created_by: 'user-a',
        created_at: '2026-12-01T00:00:00Z',
      },
      members: [
        {
          id: 'm-1',
          space_id: 'space-1',
          user_id: 'user-a',
          role: 'owner',
          joined_at: '2026-12-01T00:00:00Z',
          display_name: 'Andi',
        },
      ],
      currentUserMember: {
        id: 'm-1',
        space_id: 'space-1',
        user_id: 'user-a',
        role: 'owner',
        joined_at: '2026-12-01T00:00:00Z',
        display_name: 'Andi',
      },
      partnerMember: null,
      isReady: false,
    };

    mockFetchCurrentWorkspace.mockResolvedValue(oneMemberWorkspace);

    renderWithState('/dashboard', {
      user: { id: 'user-a', email: 'a@example.com' } as never,
      session: { access_token: 'tok' } as never,
    });

    expect(
      await screen.findByText('Invite Partner Screen'),
    ).toBeInTheDocument();
  });

  it('renders dashboard shell when workspace has 2 active members', async () => {
    const readyWorkspace: WorkspaceContextData = {
      space: {
        id: 'space-1',
        name: 'Rumah Kita',
        currency: 'IDR',
        created_by: 'user-a',
        created_at: '2026-12-01T00:00:00Z',
      },
      members: [
        {
          id: 'm-1',
          space_id: 'space-1',
          user_id: 'user-a',
          role: 'owner',
          joined_at: '2026-12-01T00:00:00Z',
          display_name: 'Andi',
        },
        {
          id: 'm-2',
          space_id: 'space-1',
          user_id: 'user-b',
          role: 'member',
          joined_at: '2026-12-01T01:00:00Z',
          display_name: 'Budi',
        },
      ],
      currentUserMember: {
        id: 'm-1',
        space_id: 'space-1',
        user_id: 'user-a',
        role: 'owner',
        joined_at: '2026-12-01T00:00:00Z',
        display_name: 'Andi',
      },
      partnerMember: {
        id: 'm-2',
        space_id: 'space-1',
        user_id: 'user-b',
        role: 'member',
        joined_at: '2026-12-01T01:00:00Z',
        display_name: 'Budi',
      },
      isReady: true,
    };

    mockFetchCurrentWorkspace.mockResolvedValue(readyWorkspace);

    renderWithState('/dashboard', {
      user: { id: 'user-a', email: 'a@example.com' } as never,
      session: { access_token: 'tok' } as never,
    });

    await waitFor(() => {
      expect(
        screen.getByText('Workspace Siap Digunakan (2/2 Anggota)'),
      ).toBeInTheDocument();
    });
    expect(screen.getAllByText(/Budi/).length).toBeGreaterThan(0);
  });

  it('blocks dashboard access and renders WorkspaceErrorScreen when workspace lookup fails (e.g. non-member access denied)', async () => {
    mockFetchCurrentWorkspace.mockRejectedValue(
      new Error('Anda tidak memiliki akses ke workspace ini.'),
    );

    renderWithState('/dashboard', {
      user: { id: 'user-outsider', email: 'outsider@example.com' } as never,
      session: { access_token: 'tok' } as never,
    });

    expect(
      await screen.findByText('Gagal Memuat Workspace'),
    ).toBeInTheDocument();
    expect(
      screen.getByText('Anda tidak memiliki akses ke workspace ini.'),
    ).toBeInTheDocument();
    expect(
      screen.queryByText('Workspace Siap Digunakan (2/2 Anggota)'),
    ).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Coba Lagi' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Logout' })).toBeInTheDocument();
  });
});
