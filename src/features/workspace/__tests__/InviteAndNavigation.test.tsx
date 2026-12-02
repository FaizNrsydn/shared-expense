import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getSafeRedirectPath } from '@/utils/navigation';
import { AuthContext, type AuthContextValue } from '@/features/auth/AuthProvider';
import { ToastProvider } from '@/components/ui/Toast';
import { AcceptInvitePage } from '../AcceptInvitePage';

const mockPreviewSpaceInvitation = vi.fn();
const mockAcceptSpaceInvitation = vi.fn();

vi.mock('../workspaceService', () => ({
  previewSpaceInvitation: (...args: unknown[]) =>
    mockPreviewSpaceInvitation(...args),
  acceptSpaceInvitation: (...args: unknown[]) =>
    mockAcceptSpaceInvitation(...args),
}));

function renderInvitePage(
  token: string,
  authOverrides: Partial<AuthContextValue> = {},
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
          <MemoryRouter initialEntries={[`/invite/${token}`]}>
            <Routes>
              <Route path="/invite/:token" element={<AcceptInvitePage />} />
              <Route path="/dashboard" element={<div>Dashboard Page</div>} />
            </Routes>
          </MemoryRouter>
        </AuthContext.Provider>
      </ToastProvider>
    </QueryClientProvider>,
  );
}

describe('getSafeRedirectPath', () => {
  it('allows relative internal paths', () => {
    expect(getSafeRedirectPath('/invite/abc123')).toBe('/invite/abc123');
  });

  it('rejects protocol-relative and external URLs', () => {
    expect(getSafeRedirectPath('//evil.com')).toBe('/dashboard');
    expect(getSafeRedirectPath('https://evil.com')).toBe('/dashboard');
    expect(getSafeRedirectPath(null)).toBe('/dashboard');
  });
});

describe('AcceptInvitePage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows register and login actions for unauthenticated user on valid invite', async () => {
    mockPreviewSpaceInvitation.mockResolvedValue({
      status: 'valid',
      space_name: 'Rumah Kita',
      owner_display_name: 'Andi',
      expires_at: '2026-12-08T00:00:00Z',
      requires_email_match: false,
    });

    renderInvitePage('token-valid-1234567890');

    expect(
      await screen.findByText('Undangan Shared Workspace'),
    ).toBeInTheDocument();
    expect(screen.getByText('Daftar Akun Baru & Gabung')).toBeInTheDocument();
    expect(screen.getByText('Sudah Punya Akun? Masuk')).toBeInTheDocument();
  });

  it('accepts invitation and redirects authenticated user to dashboard', async () => {
    const user = userEvent.setup();
    mockPreviewSpaceInvitation.mockResolvedValue({
      status: 'valid',
      space_name: 'Rumah Kita',
      owner_display_name: 'Andi',
      expires_at: '2026-12-08T00:00:00Z',
      requires_email_match: false,
    });
    mockAcceptSpaceInvitation.mockResolvedValue({
      space_id: 'space-1',
      space_name: 'Rumah Kita',
    });

    renderInvitePage('token-valid-1234567890', {
      user: { id: 'user-b', email: 'budi@example.com' } as never,
      session: { access_token: 'tok' } as never,
    });

    const acceptBtn = await screen.findByRole('button', {
      name: /Terima Undangan & Gabung/i,
    });
    await user.click(acceptBtn);

    await waitFor(() => {
      expect(mockAcceptSpaceInvitation).toHaveBeenCalledWith(
        'token-valid-1234567890',
      );
      expect(screen.getByText('Dashboard Page')).toBeInTheDocument();
    });
  });

  it('shows expired state for expired invitation', async () => {
    mockPreviewSpaceInvitation.mockResolvedValue({
      status: 'expired',
      space_name: 'Rumah Kita',
      owner_display_name: 'Andi',
      expires_at: '2026-12-01T00:00:00Z',
      requires_email_match: false,
    });

    renderInvitePage('token-expired-123456');
    expect(
      await screen.findByText('Undangan Kedaluwarsa'),
    ).toBeInTheDocument();
  });

  it('shows used state for already-used invitation', async () => {
    mockPreviewSpaceInvitation.mockResolvedValue({
      status: 'used',
      space_name: 'Rumah Kita',
      owner_display_name: 'Andi',
      expires_at: '2026-12-08T00:00:00Z',
      requires_email_match: false,
    });

    renderInvitePage('token-used-123456789');
    expect(
      await screen.findByText('Undangan Sudah Digunakan'),
    ).toBeInTheDocument();
  });
});
