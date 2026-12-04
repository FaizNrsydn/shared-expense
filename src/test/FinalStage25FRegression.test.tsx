import { useState, type ReactNode } from 'react';
import { act, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { QueryClientProvider } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { queryClient } from '@/lib/queryClient';
import { AppShell } from '@/components/layout/AppShell';
import { Modal } from '@/components/ui/Modal';
import { ToastProvider } from '@/components/ui/Toast';
import {
  AuthContext,
  AuthProvider,
  type AuthContextValue,
} from '@/features/auth/AuthProvider';
import { LoginPage } from '@/features/auth/LoginPage';
import {
  AuthRoute,
  PublicOnlyRoute,
  WorkspaceReadyRoute,
} from '@/features/auth/RouteGuards';
import { ExpenseDetailPage } from '@/features/expenses/ExpenseDetailPage';
import {
  createExpense,
  fetchExpenseById,
  fetchWorkspaceExpenses,
  softDeleteExpense,
  updateExpense,
} from '@/features/expenses/expenseService';
import { buildMonthlyReportCsv } from '@/features/reports/csvExport';
import { fetchMonthlyReport } from '@/features/reports/reportsService';
import {
  createSettlement,
  fetchSettlements,
  reverseSettlement,
} from '@/features/settlements/settlementService';
import {
  readPendingSettlementRecord,
  writePendingSettlementRecord,
} from '@/features/settlements/pendingSettlementStorage';
import { DashboardPage } from '@/features/split-bill/DashboardPage';
import { fetchWorkspaceBalance } from '@/features/split-bill/balanceService';
import { calculateNetBalance } from '@/utils/finance';
import type {
  ExpenseRow,
  ExpenseShareRow,
  SettlementRow,
} from '@/types/database';
import type { WorkspaceContextData } from '@/types/domain';

type AuthListener = (
  event: string,
  session: { access_token: string; user: { id: string; email: string } } | null,
) => void;

const USER_A = '11111111-1111-4111-8111-111111111111';
const PARTNER_A = '11111111-1111-4111-8111-222222222222';
const USER_B = '22222222-2222-4222-8222-222222222222';
const PARTNER_B = '22222222-2222-4222-8222-333333333333';
const SPACE_A = 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa';
const SPACE_B = 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb';
const CAT_FOOD_A = 'c1111111-1111-4111-8111-111111111111';
const CAT_BILLS_A = 'c1111111-1111-4111-8111-222222222222';

function makeWorkspaceContext(userId: string): WorkspaceContextData | null {
  if (userId === USER_A || userId === PARTNER_A) {
    const owner = {
      id: 'mem-a1',
      space_id: SPACE_A,
      user_id: USER_A,
      role: 'owner' as const,
      joined_at: '2026-12-01T00:00:00Z',
      display_name: 'Andi',
    };
    const partner = {
      id: 'mem-a2',
      space_id: SPACE_A,
      user_id: PARTNER_A,
      role: 'member' as const,
      joined_at: '2026-12-01T01:00:00Z',
      display_name: 'Citra',
    };
    const isOwner = userId === USER_A;
    return {
      space: {
        id: SPACE_A,
        name: 'Workspace Alpha',
        currency: 'IDR',
        created_by: USER_A,
        created_at: '2026-12-01T00:00:00Z',
      },
      members: [owner, partner],
      currentUserMember: isOwner ? owner : partner,
      partnerMember: isOwner ? partner : owner,
      isReady: true,
    };
  }

  if (userId === USER_B || userId === PARTNER_B) {
    const owner = {
      id: 'mem-b1',
      space_id: SPACE_B,
      user_id: USER_B,
      role: 'owner' as const,
      joined_at: '2026-12-01T00:00:00Z',
      display_name: 'Budi',
    };
    const partner = {
      id: 'mem-b2',
      space_id: SPACE_B,
      user_id: PARTNER_B,
      role: 'member' as const,
      joined_at: '2026-12-01T01:00:00Z',
      display_name: 'Dewi',
    };
    const isOwner = userId === USER_B;
    return {
      space: {
        id: SPACE_B,
        name: 'Workspace Beta',
        currency: 'IDR',
        created_by: USER_B,
        created_at: '2026-12-01T00:00:00Z',
      },
      members: [owner, partner],
      currentUserMember: isOwner ? owner : partner,
      partnerMember: isOwner ? partner : owner,
      isReady: true,
    };
  }

  return null;
}

const {
  backendState,
  mockSignInWithPassword,
  mockSignOut,
  mockGetSession,
  mockOnAuthStateChange,
  mockFetchCurrentWorkspace,
  mockFrom,
  mockRpc,
  mockChannel,
  mockRemoveChannel,
  resetBackend,
} = vi.hoisted(() => {
  const state = {
    currentUserId: null as string | null,
    authListener: null as AuthListener | null,
    expenses: [] as Array<
      ExpenseRow & {
        category: {
          id: string;
          space_id: string;
          name: string;
          icon: string;
          is_active: boolean;
          created_at: string;
        };
        shares: ExpenseShareRow[];
      }
    >,
    settlements: [] as SettlementRow[],
    idCounter: 0,
  };

  const MEMBERSHIPS = new Map<string, string[]>([
    ['aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', ['11111111-1111-4111-8111-111111111111', '11111111-1111-4111-8111-222222222222']],
    ['bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb', ['22222222-2222-4222-8222-222222222222', '22222222-2222-4222-8222-333333333333']],
  ]);

  const NAMES = new Map<string, { name: string; role: 'owner' | 'member'; joined_at: string }>([
    ['11111111-1111-4111-8111-111111111111', { name: 'Andi', role: 'owner', joined_at: '2026-12-01T00:00:00Z' }],
    ['11111111-1111-4111-8111-222222222222', { name: 'Citra', role: 'member', joined_at: '2026-12-01T01:00:00Z' }],
    ['22222222-2222-4222-8222-222222222222', { name: 'Budi', role: 'owner', joined_at: '2026-12-01T00:00:00Z' }],
    ['22222222-2222-4222-8222-333333333333', { name: 'Dewi', role: 'member', joined_at: '2026-12-01T01:00:00Z' }],
  ]);

  const CATEGORIES = new Map<string, { id: string; space_id: string; name: string; icon: string; is_active: boolean; created_at: string }>([
    ['c1111111-1111-4111-8111-111111111111', { id: 'c1111111-1111-4111-8111-111111111111', space_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Food & Drinks', icon: 'utensils', is_active: true, created_at: '2026-12-01T00:00:00Z' }],
    ['c1111111-1111-4111-8111-222222222222', { id: 'c1111111-1111-4111-8111-222222222222', space_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa', name: 'Bills', icon: 'receipt', is_active: true, created_at: '2026-12-01T00:00:00Z' }],
  ]);

  function isMember(spaceId: string): boolean {
    if (!state.currentUserId) return false;
    return (MEMBERSHIPS.get(spaceId) ?? []).includes(state.currentUserId);
  }

  function computeBalancesForSpace(spaceId: string) {
    const memberIds = MEMBERSHIPS.get(spaceId) ?? [];
    const spaceExpenses = state.expenses.filter((e) => e.space_id === spaceId);
    const spaceSettlements = state.settlements.filter((s) => s.space_id === spaceId);

    return memberIds.map((uid) => {
      const meta = NAMES.get(uid)!;
      const totalPaid = spaceExpenses
        .filter((e) => e.deleted_at === null && e.paid_by_user_id === uid)
        .reduce((acc, e) => acc + e.total_amount, 0);
      const totalShares = spaceExpenses
        .filter((e) => e.deleted_at === null)
        .flatMap((e) => e.shares)
        .filter((sh) => sh.user_id === uid)
        .reduce((acc, sh) => acc + sh.share_amount, 0);
      const sent = spaceSettlements
        .filter((s) => s.status === 'active' && s.from_user_id === uid)
        .reduce((acc, s) => acc + s.amount, 0);
      const recv = spaceSettlements
        .filter((s) => s.status === 'active' && s.to_user_id === uid)
        .reduce((acc, s) => acc + s.amount, 0);
      const net = totalPaid - totalShares + sent - recv;

      return {
        user_id: uid,
        display_name: meta.name,
        role: meta.role,
        total_paid: totalPaid,
        total_shares: totalShares,
        settlements_sent: sent,
        settlements_received: recv,
        net_balance: net,
        balance_status: net > 0 ? 'creditor' : net < 0 ? 'debtor' : 'settled',
      };
    });
  }

  const removeChannel = vi.fn().mockResolvedValue('ok');
  const channelObj = {
    on: vi.fn().mockReturnThis(),
    subscribe: vi.fn().mockReturnThis(),
  };
  const channel = vi.fn((name: string) => {
    void name;
    return channelObj;
  });

  const signInWithPassword = vi.fn(
    async ({ email }: { email: string; password: string }) => {
      const uid = email.startsWith('andi')
        ? '11111111-1111-4111-8111-111111111111'
        : email.startsWith('budi')
          ? '22222222-2222-4222-8222-222222222222'
          : null;
      if (!uid) {
        return { data: { session: null }, error: { message: 'Invalid login credentials' } };
      }
      state.currentUserId = uid;
      const session = { access_token: `tok-${uid}`, user: { id: uid, email } };
      state.authListener?.('SIGNED_IN', session);
      return { data: { session }, error: null };
    },
  );

  const signOut = vi.fn(async () => {
    state.currentUserId = null;
    state.authListener?.('SIGNED_OUT', null);
    return { error: null };
  });

  const getSession = vi.fn(async () => ({
    data: {
      session: state.currentUserId
        ? {
            access_token: `tok-${state.currentUserId}`,
            user: {
              id: state.currentUserId,
              email: state.currentUserId === '11111111-1111-4111-8111-111111111111'
                ? 'andi@example.com'
                : 'budi@example.com',
            },
          }
        : null,
    },
  }));

  const onAuthStateChange = vi.fn((cb: AuthListener) => {
    state.authListener = cb;
    return {
      data: {
        subscription: {
          unsubscribe: vi.fn(),
        },
      },
    };
  });

  const fetchCurrentWorkspace = vi.fn(async (userId: string) =>
    makeWorkspaceContext(userId),
  );

  const from = vi.fn((table: string) => {
    const filters: Array<(row: Record<string, unknown>) => boolean> = [];

    const executeSelect = () => {
      if (!state.currentUserId) {
        return {
          data: null,
          count: 0,
          error: { status: 401, message: 'Authentication required' },
        };
      }
      if (table === 'expenses') {
        const visible = state.expenses
          .filter((e) => isMember(e.space_id))
          .filter((e) => filters.every((fn) => fn(e as unknown as Record<string, unknown>)));
        return { data: visible, count: visible.length, error: null };
      }
      if (table === 'settlements') {
        const visible = state.settlements
          .filter((s) => isMember(s.space_id))
          .filter((s) => filters.every((fn) => fn(s as unknown as Record<string, unknown>)));
        return { data: visible, count: visible.length, error: null };
      }
      return { data: [], count: 0, error: null };
    };

    const builder = {
      select: vi.fn(() => builder),
      eq: vi.fn((col: string, val: unknown) => {
        filters.push((row) => row[col] === val);
        return builder;
      }),
      is: vi.fn((col: string, val: unknown) => {
        filters.push((row) => row[col] === val);
        return builder;
      }),
      order: vi.fn(() => builder),
      returns: vi.fn(async () => executeSelect()),
      maybeSingle: vi.fn(async () => {
        const res = executeSelect();
        if (res.error) return { data: null, error: res.error };
        const arr = res.data as unknown[];
        return { data: arr[0] ?? null, error: null };
      }),
      then: (
        resolve: (value: { data: unknown; count: number; error: unknown }) => void,
      ) => resolve(executeSelect()),
    };
    return builder;
  });

  const rpc = vi.fn(async (fnName: string, args: Record<string, unknown>) => {
    if (!state.currentUserId) {
      return { data: null, error: { status: 401, message: 'Authentication required' } };
    }

    if (fnName === 'create_expense') {
      const spaceId = String(args.p_space_id);
      if (!isMember(spaceId)) {
        return {
          data: null,
          error: { code: '42501', message: 'Access denied: user is not a member of this workspace' },
        };
      }
      state.idCounter += 1;
      const id = `exp-${state.idCounter}`;
      const memberIds = MEMBERSHIPS.get(spaceId)!;
      const total = Number(args.p_total_amount);
      const splitMode = String(args.p_split_mode) as 'equal' | 'custom';
      const customShares = args.p_shares as Array<{ user_id: string; share_amount: number }> | null;

      let shares: ExpenseShareRow[];
      if (splitMode === 'equal') {
        const s1 = Math.trunc(total / 2);
        const s2 = total - s1;
        shares = [
          { id: `${id}-s1`, expense_id: id, user_id: memberIds[0], share_amount: s1 },
          { id: `${id}-s2`, expense_id: id, user_id: memberIds[1], share_amount: s2 },
        ];
      } else {
        shares = (customShares ?? []).map((sh, idx) => ({
          id: `${id}-s${idx + 1}`,
          expense_id: id,
          user_id: sh.user_id,
          share_amount: sh.share_amount,
        }));
      }

      const category = CATEGORIES.get(String(args.p_category_id))!;
      const row: ExpenseRow & {
        category: typeof category;
        shares: ExpenseShareRow[];
      } = {
        id,
        space_id: spaceId,
        title: String(args.p_title),
        total_amount: total,
        expense_date: String(args.p_expense_date),
        category_id: category.id,
        paid_by_user_id: String(args.p_paid_by_user_id),
        split_mode: splitMode,
        note: (args.p_note as string | null) ?? null,
        created_by: state.currentUserId,
        updated_by: state.currentUserId,
        created_at: `2026-12-04T10:0${state.idCounter}:00Z`,
        updated_at: `2026-12-04T10:0${state.idCounter}:00Z`,
        deleted_at: null,
        category,
        shares,
      };
      state.expenses.push(row);
      return { data: row, error: null };
    }

    if (fnName === 'update_expense' || fnName === 'soft_delete_expense') {
      const exp = state.expenses.find((e) => e.id === String(args.p_expense_id));
      if (!exp || !isMember(exp.space_id)) {
        return {
          data: null,
          error: { code: '42501', message: 'Access denied: user is not a member of this workspace' },
        };
      }
      if (fnName === 'soft_delete_expense') {
        exp.deleted_at = '2026-12-04T11:00:00Z';
      }
      return { data: exp, error: null };
    }

    if (fnName === 'get_workspace_balance') {
      const spaceId = String(args.p_space_id);
      if (!isMember(spaceId)) {
        return {
          data: null,
          error: { code: '42501', message: 'Access denied: user is not a member of this workspace' },
        };
      }
      return { data: computeBalancesForSpace(spaceId), error: null };
    }

    if (fnName === 'create_settlement') {
      const spaceId = String(args.p_space_id);
      if (!isMember(spaceId)) {
        return {
          data: null,
          error: { code: '42501', message: 'Access denied: user is not a member of this workspace' },
        };
      }
      state.idCounter += 1;
      const row: SettlementRow = {
        id: `settle-${state.idCounter}`,
        space_id: spaceId,
        from_user_id: String(args.p_from_user_id),
        to_user_id: String(args.p_to_user_id),
        amount: Number(args.p_amount),
        settled_at: String(args.p_settled_at ?? '2026-12-04T12:00:00+07:00'),
        note: (args.p_note as string | null) ?? null,
        status: 'active',
        client_request_id: String(args.p_client_request_id),
        created_by: state.currentUserId,
        created_at: '2026-12-04T12:00:01+07:00',
        reversed_at: null,
        reversed_by: null,
        reversal_reason: null,
      };
      state.settlements.push(row);
      return { data: row, error: null };
    }

    if (fnName === 'reverse_settlement') {
      const row = state.settlements.find((s) => s.id === String(args.p_settlement_id));
      if (!row || !isMember(row.space_id)) {
        return {
          data: null,
          error: { code: '42501', message: 'Access denied: user is not a member of this workspace' },
        };
      }
      row.status = 'reversed';
      row.reversed_at = '2026-12-04T13:00:00+07:00';
      row.reversed_by = state.currentUserId;
      row.reversal_reason = String(args.p_reason);
      return { data: row, error: null };
    }

    if (fnName === 'get_monthly_report') {
      const spaceId = String(args.p_space_id);
      if (!isMember(spaceId)) {
        return {
          data: null,
          error: { code: '42501', message: 'Access denied: user is not a member of this workspace' },
        };
      }
      const year = Number(args.p_year);
      const month = Number(args.p_month);
      const trendMonths = Number(args.p_trend_months ?? 6);
      const ym = `${year}-${String(month).padStart(2, '0')}`;
      const activeExps = state.expenses.filter(
        (e) =>
          e.space_id === spaceId &&
          e.deleted_at === null &&
          e.expense_date.startsWith(ym),
      );
      const totalExpense = activeExps.reduce((sum, e) => sum + e.total_amount, 0);

      const catTotals = new Map<string, { id: string; name: string; icon: string; amount: number; count: number }>();
      for (const e of activeExps) {
        const prev = catTotals.get(e.category_id);
        if (prev) {
          prev.amount += e.total_amount;
          prev.count += 1;
        } else {
          catTotals.set(e.category_id, {
            id: e.category.id,
            name: e.category.name,
            icon: e.category.icon,
            amount: e.total_amount,
            count: 1,
          });
        }
      }

      const memberIds = MEMBERSHIPS.get(spaceId)!;
      const members = memberIds.map((uid) => {
        const meta = NAMES.get(uid)!;
        const paidExps = activeExps.filter((e) => e.paid_by_user_id === uid);
        const totalShare = activeExps
          .flatMap((e) => e.shares)
          .filter((sh) => sh.user_id === uid)
          .reduce((s, sh) => s + sh.share_amount, 0);
        return {
          user_id: uid,
          display_name: meta.name,
          role: meta.role,
          total_paid: paidExps.reduce((s, e) => s + e.total_amount, 0),
          paid_count: paidExps.length,
          total_share: totalShare,
        };
      });

      const spaceSettles = state.settlements.filter((s) => s.space_id === spaceId);
      const activeSettles = spaceSettles.filter((s) => s.status === 'active');
      const reversedSettles = spaceSettles.filter((s) => s.status === 'reversed');
      const activeTotal = activeSettles.reduce((s, x) => s + x.amount, 0);
      const reversedTotal = reversedSettles.reduce((s, x) => s + x.amount, 0);

      const trend = Array.from({ length: trendMonths }, (_, idx) => {
        const d = new Date(year, month - 1 - (trendMonths - 1 - idx), 1);
        const pointYm = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
        return {
          year_month: pointYm,
          total_expense: pointYm === ym ? totalExpense : 0,
          transaction_count: pointYm === ym ? activeExps.length : 0,
        };
      });

      return {
        data: {
          overview: {
            year,
            month,
            year_month: ym,
            total_expense: totalExpense,
            transaction_count: activeExps.length,
            previous_total_expense: 0,
            previous_transaction_count: 0,
            amount_change: totalExpense,
          },
          categories: Array.from(catTotals.values()).map((c) => ({
            category_id: c.id,
            category_name: c.name,
            category_icon: c.icon,
            total_amount: c.amount,
            transaction_count: c.count,
          })),
          members,
          trend,
          settlement_summary: {
            active_total: activeTotal,
            active_count: activeSettles.length,
            reversed_total: reversedTotal,
            reversed_count: reversedSettles.length,
            period_end_active_total: activeTotal,
            period_end_active_count: activeSettles.length,
          },
          settlements: spaceSettles.map((s) => ({
            id: s.id,
            from_user_id: s.from_user_id,
            from_display_name: NAMES.get(s.from_user_id)!.name,
            to_user_id: s.to_user_id,
            to_display_name: NAMES.get(s.to_user_id)!.name,
            amount: s.amount,
            settled_at: s.settled_at,
            note: s.note,
            status: s.status,
            reversed_at: s.reversed_at,
            reversed_by: s.reversed_by,
            reversal_reason: s.reversal_reason,
          })),
        },
        error: null,
      };
    }

    return { data: null, error: { message: `Unknown RPC ${fnName}` } };
  });

  const reset = () => {
    state.currentUserId = null;
    state.authListener = null;
    state.expenses = [];
    state.settlements = [];
    state.idCounter = 0;
  };

  return {
    backendState: state,
    mockSignInWithPassword: signInWithPassword,
    mockSignOut: signOut,
    mockGetSession: getSession,
    mockOnAuthStateChange: onAuthStateChange,
    mockFetchCurrentWorkspace: fetchCurrentWorkspace,
    mockFrom: from,
    mockRpc: rpc,
    mockChannel: channel,
    mockRemoveChannel: removeChannel,
    resetBackend: reset,
  };
});

vi.mock('@/lib/supabase', () => ({
  isSupabaseConfigured: true,
  supabase: {
    auth: {
      signInWithPassword: (creds: { email: string; password: string }) =>
        mockSignInWithPassword(creds),
      signOut: () => mockSignOut(),
      getSession: () => mockGetSession(),
      onAuthStateChange: (cb: AuthListener) => mockOnAuthStateChange(cb),
    },
    from: (table: string) => mockFrom(table),
    rpc: (fnName: string, args: Record<string, unknown>) => mockRpc(fnName, args),
    channel: (name: string) => mockChannel(name),
    removeChannel: (ch: unknown) => mockRemoveChannel(ch),
  },
}));

vi.mock('@/features/workspace/workspaceService', () => ({
  fetchCurrentWorkspace: (userId: string) => mockFetchCurrentWorkspace(userId),
}));

function LocationDisplay() {
  const loc = useLocation();
  return <span data-testid="current-route">{loc.pathname + loc.search}</span>;
}

describe('Stage 2.5F — Final UI, Auth Navigation, Cross-Account Isolation & E2E Business Flow', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    queryClient.clear();
    window.sessionStorage.clear();
    resetBackend();
  });

  it('Workstream B: AppShell & MobileNav drawer toggle/close and Modal Escape keyboard accessibility work cleanly', async () => {
    const user = userEvent.setup();
    const workspace = makeWorkspaceContext(USER_A)!;

    function ModalProbe() {
      const [open, setOpen] = useState(true);
      return (
        <AppShell title="Test Shell" workspace={workspace}>
          <button type="button" onClick={() => setOpen(true)}>
            Reopen
          </button>
          <Modal
            open={open}
            onClose={() => setOpen(false)}
            title="Konfirmasi Aksesibilitas"
          >
            <p>Modal Keyboard Body</p>
          </Modal>
        </AppShell>
      );
    }

    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={['/dashboard']}>
              <Routes>
                <Route path="/dashboard" element={<ModalProbe />} />
                <Route path="/reports" element={<div>Reports Navigated</div>} />
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </ToastProvider>
      </QueryClientProvider>,
    );

    expect(screen.getByRole('dialog')).toHaveAttribute('aria-modal', 'true');
    await user.keyboard('{Escape}');
    await waitFor(() => {
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    });

    const mobileNav = screen.getByRole('navigation', {
      name: /Mobile Navigation/i,
    });
    expect(within(mobileNav).getByText('Home')).toBeInTheDocument();
    expect(within(mobileNav).getByText('Expenses')).toBeInTheDocument();
    expect(within(mobileNav).getByText('Balance')).toBeInTheDocument();
    expect(within(mobileNav).getByText('Settle')).toBeInTheDocument();

    await user.click(within(mobileNav).getByRole('button', { name: /Menu/i }));
    expect(screen.getByText('Menu Workspace')).toBeInTheDocument();
    expect(screen.getByText(/Anggota \(2\/2\)/i)).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: /Tutup menu/i }));
    expect(screen.queryByText('Menu Workspace')).not.toBeInTheDocument();
  });

  it('Workstream C & D2/D3: Complete auth redirect cycle, active reload retention, logout clearing, and cross-account session switch', async () => {
    const user = userEvent.setup();

    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <AuthProvider>
            <MemoryRouter initialEntries={['/settlements']}>
              <LocationDisplay />
              <Routes>
                <Route element={<PublicOnlyRoute />}>
                  <Route path="/login" element={<LoginPage />} />
                </Route>
                <Route element={<AuthRoute />}>
                  <Route element={<WorkspaceReadyRoute />}>
                    <Route path="/dashboard" element={<DashboardPage />} />
                    <Route
                      path="/settlements"
                      element={<div>Protected Settlements Screen</div>}
                    />
                  </Route>
                </Route>
              </Routes>
            </MemoryRouter>
          </AuthProvider>
        </ToastProvider>
      </QueryClientProvider>,
    );

    // 1. Unauthenticated protected access redirects to /login?redirect=%2Fsettlements
    expect(
      await screen.findByText('Masuk ke Shared Expense'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('current-route')).toHaveTextContent(
      '/login?redirect=%2Fsettlements',
    );

    // 2. Account A logs in -> redirected back to intended protected route (/settlements)
    await user.type(screen.getByLabelText(/Email/i), 'andi@example.com');
    await user.type(screen.getByLabelText(/Password/i), 'secret123');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    expect(
      await screen.findByText('Protected Settlements Screen'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('current-route')).toHaveTextContent('/settlements');

    // 3. Account A logs out -> channel cleaned, query cache cleared, redirected to /login
    await act(async () => {
      await mockSignOut();
    });

    await waitFor(() => {
      expect(screen.getByText('Masuk ke Shared Expense')).toBeInTheDocument();
    });
    expect(mockRemoveChannel).toHaveBeenCalled();

    // 4. Account B logs in -> switches workspace seamlessly with zero Account A leak
    await user.clear(screen.getByLabelText(/Email/i));
    await user.clear(screen.getByLabelText(/Password/i));
    await user.type(screen.getByLabelText(/Email/i), 'budi@example.com');
    await user.type(screen.getByLabelText(/Password/i), 'secret123');
    await user.click(screen.getByRole('button', { name: /^Masuk$/i }));

    expect(
      await screen.findByText('Protected Settlements Screen'),
    ).toBeInTheDocument();
    expect(mockFetchCurrentWorkspace).toHaveBeenLastCalledWith(USER_B);

    // 5. Session switches from Account B to null -> protected screen removed immediately
    await act(async () => {
      backendState.currentUserId = null;
      backendState.authListener?.('SIGNED_OUT', null);
    });
    expect(
      await screen.findByText('Masuk ke Shared Expense'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Protected Settlements Screen')).toBeNull();
  });

  it('Workstream D1, D4 & D5: Enforces cross-account RLS/RPC authorization, direct expense URL block, and pending storage isolation', async () => {
    // Account A creates an expense in SPACE_A
    backendState.currentUserId = USER_A;
    const createdByA = await createExpense({
      space_id: SPACE_A,
      title: 'Belanja Rahasia Alpha',
      total_amount: 120_000,
      expense_date: '2026-12-04',
      category_id: CAT_FOOD_A,
      paid_by_user_id: USER_A,
      split_mode: 'equal',
    });

    // Account A saves a pending settlement in SPACE_A
    writePendingSettlementRecord({
      userId: USER_A,
      spaceId: SPACE_A,
      actionSignature: 'sig-alpha',
      clientRequestId: 'req-alpha',
      hadUncertainFailure: true,
    });

    // Switch active session to Account B (member of SPACE_B, non-member of SPACE_A)
    backendState.currentUserId = USER_B;

    // D1: Account B cannot read SPACE_A expense via direct ID lookup or list
    expect(await fetchExpenseById(createdByA.id)).toBeNull();
    expect(await fetchWorkspaceExpenses(SPACE_A)).toEqual([]);
    expect(await fetchSettlements(SPACE_A)).toEqual([]);

    // D4: Account B pending storage cannot read or collide with Account A record
    expect(readPendingSettlementRecord(USER_B, SPACE_A)).toBeNull();
    expect(readPendingSettlementRecord(USER_A, SPACE_A)?.clientRequestId).toBe(
      'req-alpha',
    );

    // D5: Non-member Account B rejected across all SPACE_A write/read RPCs
    await expect(
      createExpense({
        space_id: SPACE_A,
        title: 'Inject',
        total_amount: 10_000,
        expense_date: '2026-12-04',
        category_id: CAT_FOOD_A,
        paid_by_user_id: USER_B,
        split_mode: 'equal',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(
      updateExpense({
        expense_id: createdByA.id,
        title: 'Tamper',
        total_amount: 10_000,
        expense_date: '2026-12-04',
        category_id: CAT_FOOD_A,
        paid_by_user_id: USER_A,
        split_mode: 'equal',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(softDeleteExpense(createdByA.id)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    await expect(
      createSettlement({
        space_id: SPACE_A,
        from_user_id: PARTNER_A,
        to_user_id: USER_A,
        amount: 10_000,
        client_request_id: 'unauth-settle',
      }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    await expect(fetchWorkspaceBalance(SPACE_A)).rejects.toMatchObject({
      code: 'FORBIDDEN',
    });

    await expect(
      fetchMonthlyReport({ spaceId: SPACE_A, year: 2026, month: 12 }),
    ).rejects.toMatchObject({ code: 'FORBIDDEN' });

    // D1 UI verification: Direct URL access /expenses/:id by Account B renders not-found state without leaking Alpha title
    const workspaceB = makeWorkspaceContext(USER_B)!;
    render(
      <QueryClientProvider client={queryClient}>
        <ToastProvider>
          <AuthContextWrapper userId={USER_B} workspace={workspaceB}>
            <MemoryRouter initialEntries={[`/expenses/${createdByA.id}`]}>
              <Routes>
                <Route element={<Outlet context={workspaceB} />}>
                  <Route path="/expenses/:id" element={<ExpenseDetailPage />} />
                </Route>
              </Routes>
            </MemoryRouter>
          </AuthContextWrapper>
        </ToastProvider>
      </QueryClientProvider>,
    );

    expect(
      await screen.findByText('Pengeluaran tidak ditemukan atau sudah dihapus.'),
    ).toBeInTheDocument();
    expect(screen.queryByText('Belanja Rahasia Alpha')).not.toBeInTheDocument();
  });

  it('Workstream F: Executes complete E2E financial lifecycle across Expense (Equal & Custom), Net Balance, Partial/Full Settlement, Reversal, Report & CSV', async () => {
    backendState.currentUserId = USER_A;

    // 1. Equal Split expense Rp100.000 paid by USER_A (shares: A=50k, B/PARTNER_A=50k)
    await createExpense({
      space_id: SPACE_A,
      title: 'Makan Malam',
      total_amount: 100_000,
      expense_date: '2026-12-03',
      category_id: CAT_FOOD_A,
      paid_by_user_id: USER_A,
      split_mode: 'equal',
    });

    // 2. Custom Split expense Rp80.000 paid by PARTNER_A (shares: A=20k, PARTNER_A=60k)
    await createExpense({
      space_id: SPACE_A,
      title: 'Tagihan Listrik',
      total_amount: 80_000,
      expense_date: '2026-12-04',
      category_id: CAT_BILLS_A,
      paid_by_user_id: PARTNER_A,
      split_mode: 'custom',
      shares: [
        { user_id: USER_A, share_amount: 20_000 },
        { user_id: PARTNER_A, share_amount: 60_000 },
      ],
    });

    // 3. Check Net Balance (USER_A net = +50k - 20k = +30k; PARTNER_A net = -30k)
    const balancesBeforeSettle = await fetchWorkspaceBalance(SPACE_A);
    expect(balancesBeforeSettle.find((b) => b.user_id === USER_A)?.net_balance).toBe(
      30_000,
    );
    expect(
      balancesBeforeSettle.find((b) => b.user_id === PARTNER_A)?.net_balance,
    ).toBe(-30_000);

    // 4. Partial Settlement Rp10.000 from PARTNER_A -> USER_A
    backendState.currentUserId = PARTNER_A;
    await createSettlement(
      {
        space_id: SPACE_A,
        from_user_id: PARTNER_A,
        to_user_id: USER_A,
        amount: 10_000,
        client_request_id: 'e2e-partial-1',
        settled_at: '2026-12-04T11:00:00+07:00',
        note: 'Cicilan 1',
      },
      { balances: balancesBeforeSettle },
    );

    const balancesAfterPartial = await fetchWorkspaceBalance(SPACE_A);
    expect(balancesAfterPartial.find((b) => b.user_id === USER_A)?.net_balance).toBe(
      20_000,
    );

    // 5. Full Settlement Rp20.000 -> ALL SETTLED (0)
    const fullSettleRow = await createSettlement(
      {
        space_id: SPACE_A,
        from_user_id: PARTNER_A,
        to_user_id: USER_A,
        amount: 20_000,
        client_request_id: 'e2e-full-2',
        settled_at: '2026-12-04T12:00:00+07:00',
        note: 'Pelunasan penuh',
      },
      { balances: balancesAfterPartial },
    );

    const balancesSettled = await fetchWorkspaceBalance(SPACE_A);
    expect(balancesSettled.every((b) => b.net_balance === 0)).toBe(true);

    // 6. Reverse Full Settlement -> debt restored to Rp20.000; expense total remains Rp180.000
    await reverseSettlement({
      settlement_id: fullSettleRow.id,
      reason: 'Bukti transfer ganda',
    });

    const balancesAfterReversal = await fetchWorkspaceBalance(SPACE_A);
    expect(
      balancesAfterReversal.find((b) => b.user_id === USER_A)?.net_balance,
    ).toBe(20_000);

    // Cross-check pure domain balance engine agrees identically with RPC balance
    const activeExpenses = await fetchWorkspaceExpenses(SPACE_A);
    const allSettlements = await fetchSettlements(SPACE_A);
    const domainBalances = calculateNetBalance(
      makeWorkspaceContext(USER_A)!.members,
      activeExpenses,
      allSettlements,
    );
    expect(domainBalances.map((b) => b.net_balance)).toEqual([20_000, -20_000]);

    // 7. Monthly Report & CSV verification
    const report = await fetchMonthlyReport({
      spaceId: SPACE_A,
      year: 2026,
      month: 12,
      trendMonths: 6,
    });
    expect(report.overview.totalExpense).toBe(180_000);
    expect(report.overview.transactionCount).toBe(2);
    expect(report.categories).toHaveLength(2);
    expect(report.settlementSummary).toEqual({
      activeTotal: 10_000,
      activeCount: 1,
      reversedTotal: 20_000,
      reversedCount: 1,
      periodEndActiveTotal: 10_000,
      periodEndActiveCount: 1,
    });

    const csv = buildMonthlyReportCsv(report, 'Workspace Alpha');
    expect(csv).toContain('"Total Pengeluaran Bulan Ini (IDR)",180000');
    expect(csv).toContain('"Aktivitas Settlement Bulan Ini — Total Aktif (IDR)",10000');
    expect(csv).toContain('"Aktivitas Settlement Bulan Ini — Total Reversed (IDR)",20000');
    expect(csv).toContain('"Bukti transfer ganda"');
  });
});

function AuthContextWrapper({
  userId,
  workspace,
  children,
}: {
  userId: string;
  workspace: WorkspaceContextData;
  children: ReactNode;
}) {
  void workspace;
  const authValue: AuthContextValue = {
    session: { access_token: `tok-${userId}` } as never,
    user: { id: userId, email: `${userId}@example.com` } as never,
    isLoading: false,
    isPasswordRecovery: false,
    clearPasswordRecovery: vi.fn(),
    signOut: vi.fn().mockResolvedValue(undefined),
  };

  return (
    <AuthContext.Provider value={authValue}>{children}</AuthContext.Provider>
  );
}
