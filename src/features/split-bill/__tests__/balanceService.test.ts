import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  BalanceServiceError,
  fetchWorkspaceBalance,
  validateWorkspaceBalanceResponse,
} from '../balanceService';

const { mockRpc } = vi.hoisted(() => ({
  mockRpc: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}));

const SPACE_ID = '33333333-3333-4333-8333-333333333333';
const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';

function makeValidRows() {
  return [
    {
      user_id: OWNER_ID,
      display_name: 'Andi',
      role: 'owner',
      total_paid: 100_000,
      total_shares: 50_000,
      settlements_sent: 0,
      settlements_received: 0,
      net_balance: 50_000,
      balance_status: 'creditor',
    },
    {
      user_id: MEMBER_ID,
      display_name: 'Budi',
      role: 'member',
      total_paid: 0,
      total_shares: 50_000,
      settlements_sent: 0,
      settlements_received: 0,
      net_balance: -50_000,
      balance_status: 'debtor',
    },
  ];
}

describe('balanceService — Phase 3 Stage 3A', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('RPC berhasil & transformasi domain', () => {
    it('calls get_workspace_balance with p_space_id and returns ordered [owner, member] domain balances', async () => {
      mockRpc.mockResolvedValueOnce({
        data: makeValidRows(),
        error: null,
      });

      const result = await fetchWorkspaceBalance(` ${SPACE_ID} `);

      expect(mockRpc).toHaveBeenCalledTimes(1);
      expect(mockRpc).toHaveBeenCalledWith('get_workspace_balance', {
        p_space_id: SPACE_ID,
      });
      expect(result).toEqual([
        {
          user_id: OWNER_ID,
          display_name: 'Andi',
          role: 'owner',
          total_paid: 100_000,
          total_shares: 50_000,
          settlements_sent: 0,
          settlements_received: 0,
          net_balance: 50_000,
          balance_status: 'creditor',
        },
        {
          user_id: MEMBER_ID,
          display_name: 'Budi',
          role: 'member',
          total_paid: 0,
          total_shares: 50_000,
          settlements_sent: 0,
          settlements_received: 0,
          net_balance: -50_000,
          balance_status: 'debtor',
        },
      ]);
    });

    it('maps owner first and member second deterministically even if RPC rows arrive reversed', async () => {
      const [ownerRow, memberRow] = makeValidRows();
      mockRpc.mockResolvedValueOnce({
        data: [memberRow, ownerRow],
        error: null,
      });

      const [first, second] = await fetchWorkspaceBalance(SPACE_ID);

      expect(first.role).toBe('owner');
      expect(first.user_id).toBe(OWNER_ID);
      expect(second.role).toBe('member');
      expect(second.user_id).toBe(MEMBER_ID);
    });

    it('accepts safe integer BIGINT strings and MAX_SAFE_INTEGER boundary values', async () => {
      const maxSafe = String(Number.MAX_SAFE_INTEGER);
      mockRpc.mockResolvedValueOnce({
        data: [
          {
            user_id: OWNER_ID,
            display_name: 'Andi',
            role: 'owner',
            total_paid: maxSafe,
            total_shares: '0',
            settlements_sent: '0',
            settlements_received: '0',
            net_balance: maxSafe,
            balance_status: 'creditor',
          },
          {
            user_id: MEMBER_ID,
            display_name: 'Budi',
            role: 'member',
            total_paid: '0',
            total_shares: maxSafe,
            settlements_sent: '0',
            settlements_received: '0',
            net_balance: `-${maxSafe}`,
            balance_status: 'debtor',
          },
        ],
        error: null,
      });

      const [owner, member] = await fetchWorkspaceBalance(SPACE_ID);
      expect(owner.net_balance).toBe(Number.MAX_SAFE_INTEGER);
      expect(member.net_balance).toBe(-Number.MAX_SAFE_INTEGER);
    });

    it('accepts settled workspace with zero balances and normalizes -0 to 0', async () => {
      mockRpc.mockResolvedValueOnce({
        data: [
          {
            user_id: OWNER_ID,
            display_name: 'Andi',
            role: 'owner',
            total_paid: 50_000,
            total_shares: 50_000,
            settlements_sent: 0,
            settlements_received: 0,
            net_balance: -0,
            balance_status: 'settled',
          },
          {
            user_id: MEMBER_ID,
            display_name: 'Budi',
            role: 'member',
            total_paid: 0,
            total_shares: 0,
            settlements_sent: 0,
            settlements_received: 0,
            net_balance: 0,
            balance_status: 'settled',
          },
        ],
        error: null,
      });

      const [owner, member] = await fetchWorkspaceBalance(SPACE_ID);
      expect(Object.is(owner.net_balance, 0)).toBe(true);
      expect(member.balance_status).toBe('settled');
    });
  });

  describe('RPC gagal & error mapping aman untuk UI', () => {
    it('rejects empty spaceId before calling supabase.rpc', async () => {
      await expect(fetchWorkspaceBalance('   ')).rejects.toMatchObject({
        name: 'BalanceServiceError',
        code: 'INVALID_SPACE_ID',
      });
      expect(mockRpc).not.toHaveBeenCalled();
    });

    it('sanitizes generic database RPC errors without leaking internal schema details', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: '42P01',
          message:
            'relation "public.expense_shares" does not exist in function get_workspace_balance',
          details: 'SQL state 42P01 at character 42',
        },
      });

      let caught: unknown;
      try {
        await fetchWorkspaceBalance(SPACE_ID);
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(BalanceServiceError);
      expect((caught as BalanceServiceError).code).toBe('RPC_ERROR');
      expect((caught as BalanceServiceError).message).not.toContain('expense_shares');
      expect((caught as BalanceServiceError).message).not.toContain('42P01');
      expect((caught as BalanceServiceError).message).not.toContain('get_workspace_balance');
    });

    it('maps unauthorized errors cleanly', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { code: 'P0001', message: 'Authentication required' },
      });

      await expect(fetchWorkspaceBalance(SPACE_ID)).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });
    });

    it('maps non-member access denied errors cleanly', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: 'P0001',
          message: 'Access denied: user is not a member of this workspace',
        },
      });

      await expect(fetchWorkspaceBalance(SPACE_ID)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });
    });

    it('maps missing workspace (found 0) errors cleanly', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: 'P0001',
          message:
            'Workspace must have exactly 2 active members to calculate Net Balance (found 0)',
        },
      });

      await expect(fetchWorkspaceBalance(SPACE_ID)).rejects.toMatchObject({
        code: 'WORKSPACE_NOT_FOUND',
      });
    });

    it('maps network exceptions cleanly without leaking raw transport details', async () => {
      mockRpc.mockRejectedValueOnce(new TypeError('Failed to fetch'));

      await expect(fetchWorkspaceBalance(SPACE_ID)).rejects.toMatchObject({
        code: 'NETWORK_ERROR',
      });
    });
  });

  describe('Response kosong & malformed', () => {
    it('rejects null, undefined, and empty array responses', async () => {
      mockRpc.mockResolvedValueOnce({ data: [], error: null });
      await expect(fetchWorkspaceBalance(SPACE_ID)).rejects.toMatchObject({
        code: 'EMPTY_RESPONSE',
      });

      mockRpc.mockResolvedValueOnce({ data: null, error: null });
      await expect(fetchWorkspaceBalance(SPACE_ID)).rejects.toMatchObject({
        code: 'EMPTY_RESPONSE',
      });

      expect(() => validateWorkspaceBalanceResponse(undefined)).toThrowError(
        BalanceServiceError,
      );
    });

    it('rejects non-array and wrong-length responses', () => {
      expect(() => validateWorkspaceBalanceResponse({ invalid: true })).toThrow(
        expect.objectContaining({ code: 'INVALID_RESPONSE' }),
      );

      const [ownerRow] = makeValidRows();
      expect(() => validateWorkspaceBalanceResponse([ownerRow])).toThrow(
        expect.objectContaining({ code: 'INVALID_RESPONSE' }),
      );

      const rows = makeValidRows();
      expect(() =>
        validateWorkspaceBalanceResponse([...rows, { ...rows[1], user_id: 'third' }]),
      ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));
    });

    it('rejects missing, null, decimal, NaN, or negative monetary amounts instead of coercing to zero', () => {
      const rows = makeValidRows();

      expect(() =>
        validateWorkspaceBalanceResponse([
          { ...rows[0], total_paid: null },
          rows[1],
        ]),
      ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));

      expect(() =>
        validateWorkspaceBalanceResponse([
          { ...rows[0], total_shares: 50_000.5 },
          rows[1],
        ]),
      ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));

      expect(() =>
        validateWorkspaceBalanceResponse([
          { ...rows[0], net_balance: Number.NaN },
          rows[1],
        ]),
      ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));

      expect(() =>
        validateWorkspaceBalanceResponse([
          { ...rows[0], total_paid: -100, net_balance: -50_100, balance_status: 'debtor' },
          rows[1],
        ]),
      ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));
    });

    it('rejects row where net_balance disagrees with RPC component formula', () => {
      const rows = makeValidRows();
      expect(() =>
        validateWorkspaceBalanceResponse([
          { ...rows[0], net_balance: 99_999 },
          { ...rows[1], net_balance: -99_999 },
        ]),
      ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));
    });
  });

  describe('Duplicate user & Validasi Owner / Member', () => {
    it('rejects duplicate user_id across both rows', async () => {
      const [ownerRow, memberRow] = makeValidRows();
      mockRpc.mockResolvedValueOnce({
        data: [
          ownerRow,
          {
            ...memberRow,
            user_id: OWNER_ID,
          },
        ],
        error: null,
      });

      await expect(fetchWorkspaceBalance(SPACE_ID)).rejects.toMatchObject({
        code: 'DUPLICATE_USER',
      });
    });

    it('accepts two owners or two members with distinct user IDs while rejecting unknown role or bad member count', () => {
      const [ownerRow, memberRow] = makeValidRows();

      const twoOwners = validateWorkspaceBalanceResponse([
        ownerRow,
        { ...memberRow, role: 'owner' },
      ]);
      expect(twoOwners.map((row) => row.role)).toEqual(['owner', 'owner']);

      const twoMembers = validateWorkspaceBalanceResponse([
        { ...ownerRow, role: 'member' },
        memberRow,
      ]);
      expect(twoMembers.map((row) => row.role)).toEqual(['member', 'member']);

      expect(() =>
        validateWorkspaceBalanceResponse([
          { ...ownerRow, role: 'admin' },
          memberRow,
        ]),
      ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));

      expect(() => validateWorkspaceBalanceResponse([ownerRow])).toThrow(
        expect.objectContaining({ code: 'INVALID_RESPONSE' }),
      );

      expect(() =>
        validateWorkspaceBalanceResponse([
          ownerRow,
          memberRow,
          { ...memberRow, user_id: '00000000-0000-4000-8000-000000000099' },
        ]),
      ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));
    });
  });

  describe('Invalid balance status, Non-zero-sum & Unsafe integer', () => {
    it('rejects invalid or sign-mismatched balance_status', () => {
      const [ownerRow, memberRow] = makeValidRows();

      expect(() =>
        validateWorkspaceBalanceResponse([
          { ...ownerRow, balance_status: 'unknown' },
          memberRow,
        ]),
      ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));

      expect(() =>
        validateWorkspaceBalanceResponse([
          { ...ownerRow, balance_status: 'debtor' },
          memberRow,
        ]),
      ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));

      expect(() =>
        validateWorkspaceBalanceResponse([
          ownerRow,
          { ...memberRow, balance_status: 'settled' },
        ]),
      ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));
    });

    it('rejects non-zero-sum workspace net balances', async () => {
      const [ownerRow, memberRow] = makeValidRows();
      mockRpc.mockResolvedValueOnce({
        data: [
          ownerRow, // +50_000
          {
            ...memberRow,
            total_shares: 40_000,
            net_balance: -40_000,
          },
        ],
        error: null,
      });

      await expect(fetchWorkspaceBalance(SPACE_ID)).rejects.toMatchObject({
        code: 'INVARIANT_VIOLATION',
      });
    });

    it('rejects unsafe integers exceeding Number.MAX_SAFE_INTEGER (both number and BIGINT string)', async () => {
      const unsafePositive = '9007199254740992';
      const unsafeNegative = '-9007199254740992';

      mockRpc.mockResolvedValueOnce({
        data: [
          {
            user_id: OWNER_ID,
            display_name: 'Andi',
            role: 'owner',
            total_paid: unsafePositive,
            total_shares: 0,
            settlements_sent: 0,
            settlements_received: 0,
            net_balance: unsafePositive,
            balance_status: 'creditor',
          },
          {
            user_id: MEMBER_ID,
            display_name: 'Budi',
            role: 'member',
            total_paid: 0,
            total_shares: unsafePositive,
            settlements_sent: 0,
            settlements_received: 0,
            net_balance: unsafeNegative,
            balance_status: 'debtor',
          },
        ],
        error: null,
      });

      await expect(fetchWorkspaceBalance(SPACE_ID)).rejects.toMatchObject({
        code: 'UNSAFE_AMOUNT',
      });

      expect(() =>
        validateWorkspaceBalanceResponse([
          {
            user_id: OWNER_ID,
            display_name: 'Andi',
            role: 'owner',
            total_paid: Number.MAX_SAFE_INTEGER + 1,
            total_shares: 0,
            settlements_sent: 0,
            settlements_received: 0,
            net_balance: Number.MAX_SAFE_INTEGER + 1,
            balance_status: 'creditor',
          },
          {
            user_id: MEMBER_ID,
            display_name: 'Budi',
            role: 'member',
            total_paid: 0,
            total_shares: Number.MAX_SAFE_INTEGER + 1,
            settlements_sent: 0,
            settlements_received: 0,
            net_balance: -(Number.MAX_SAFE_INTEGER + 1),
            balance_status: 'debtor',
          },
        ]),
      ).toThrow(expect.objectContaining({ code: 'UNSAFE_AMOUNT' }));
    });

    it('maps server exceeds BIGINT bounds and invariant violated RPC errors safely and validates settlement components', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: 'P0001',
          message:
            'Workspace balance calculation exceeds BIGINT bounds (safe integer limit 9007199254740991)',
        },
      });
      await expect(fetchWorkspaceBalance(SPACE_ID)).rejects.toMatchObject({
        code: 'UNSAFE_AMOUNT',
      });

      mockRpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: 'P0001',
          message: 'Workspace Net Balance invariant violated',
        },
      });
      await expect(fetchWorkspaceBalance(SPACE_ID)).rejects.toMatchObject({
        code: 'INVARIANT_VIOLATION',
      });

      // Active settlements included in net_balance formula: paid - share + sent - received
      const settledWithPayments = validateWorkspaceBalanceResponse([
        {
          user_id: OWNER_ID,
          display_name: 'Andi',
          role: 'owner',
          total_paid: 100_000,
          total_shares: 50_000,
          settlements_sent: 0,
          settlements_received: 50_000,
          net_balance: 0,
          balance_status: 'settled',
        },
        {
          user_id: MEMBER_ID,
          display_name: 'Budi',
          role: 'member',
          total_paid: 0,
          total_shares: 50_000,
          settlements_sent: 50_000,
          settlements_received: 0,
          net_balance: 0,
          balance_status: 'settled',
        },
      ]);
      expect(settledWithPayments[0].net_balance).toBe(0);
      expect(settledWithPayments[1].net_balance).toBe(0);

      // Negative settlements_sent must be rejected
      expect(() =>
        validateWorkspaceBalanceResponse([
          {
            user_id: OWNER_ID,
            display_name: 'Andi',
            role: 'owner',
            total_paid: 100_000,
            total_shares: 50_000,
            settlements_sent: 0,
            settlements_received: 50_000,
            net_balance: 0,
            balance_status: 'settled',
          },
          {
            user_id: MEMBER_ID,
            display_name: 'Budi',
            role: 'member',
            total_paid: 0,
            total_shares: 50_000,
            settlements_sent: -1,
            settlements_received: 0,
            net_balance: -50_001,
            balance_status: 'debtor',
          },
        ]),
      ).toThrow(expect.objectContaining({ code: 'INVALID_RESPONSE' }));
    });
  });
});
