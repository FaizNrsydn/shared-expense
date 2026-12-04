import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { SettlementRow } from '@/types/database';
import type { WorkspaceMemberBalance } from '@/types/domain';
import { calculateNetBalance } from '@/utils/finance';
import {
  SettlementServiceError,
  createSettlement,
  fetchSettlements,
  reverseSettlement,
} from '../settlementService';

const { mockFrom, mockRpc } = vi.hoisted(() => ({
  mockFrom: vi.fn(),
  mockRpc: vi.fn(),
}));

vi.mock('@/lib/supabase', () => ({
  supabase: {
    from: (...args: unknown[]) => mockFrom(...args),
    rpc: (...args: unknown[]) => mockRpc(...args),
  },
}));

const SPACE_ID = '33333333-3333-4333-8333-333333333333';
const OTHER_SPACE_ID = '99999999-9999-4999-8999-999999999999';
const OWNER_ID = '11111111-1111-4111-8111-111111111111';
const MEMBER_ID = '22222222-2222-4222-8222-222222222222';

function makeSettlementRow(
  overrides: Partial<SettlementRow> = {},
): SettlementRow {
  return {
    id: 'settle-1',
    space_id: SPACE_ID,
    from_user_id: MEMBER_ID,
    to_user_id: OWNER_ID,
    amount: 30_000,
    settled_at: '2026-12-02T10:00:00.000Z',
    note: 'Cicilan pertama',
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

function makeBalances(ownerNet = 50_000): [
  WorkspaceMemberBalance,
  WorkspaceMemberBalance,
] {
  return [
    {
      user_id: OWNER_ID,
      display_name: 'Andi',
      role: 'owner',
      total_paid: ownerNet > 0 ? ownerNet * 2 : 0,
      total_shares: Math.abs(ownerNet),
      settlements_sent: 0,
      settlements_received: 0,
      net_balance: ownerNet,
      balance_status: ownerNet > 0 ? 'creditor' : ownerNet < 0 ? 'debtor' : 'settled',
    },
    {
      user_id: MEMBER_ID,
      display_name: 'Budi',
      role: 'member',
      total_paid: ownerNet < 0 ? Math.abs(ownerNet) * 2 : 0,
      total_shares: Math.abs(ownerNet),
      settlements_sent: 0,
      settlements_received: 0,
      net_balance: -ownerNet,
      balance_status: -ownerNet > 0 ? 'creditor' : -ownerNet < 0 ? 'debtor' : 'settled',
    },
  ];
}

function mockSelectChain(result: { data: unknown; error: unknown }) {
  const secondOrder = vi.fn().mockResolvedValue(result);
  const firstOrder = vi.fn().mockReturnValue({ order: secondOrder });
  const eq = vi.fn().mockReturnValue({ order: firstOrder });
  const select = vi.fn().mockReturnValue({ eq });
  mockFrom.mockReturnValue({ select });
  return { select, eq, firstOrder, secondOrder };
}

describe('settlementService — Phase 4 Stage 4C', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  describe('fetchSettlements', () => {
    it('fetches active and reversed settlement history and preserves reversed records without affecting Net Balance', async () => {
      const activeRow = makeSettlementRow({ id: 'settle-active', amount: 20_000 });
      const reversedRow = makeSettlementRow({
        id: 'settle-reversed',
        amount: '30000' as unknown as number,
        status: 'reversed',
        reversed_at: '2026-12-02T11:00:00.000Z',
        reversed_by: OWNER_ID,
        reversal_reason: 'Salah nominal',
      });

      const chain = mockSelectChain({
        data: [activeRow, reversedRow],
        error: null,
      });

      const rows = await fetchSettlements(` ${SPACE_ID} `);

      expect(mockFrom).toHaveBeenCalledWith('settlements');
      expect(chain.eq).toHaveBeenCalledWith('space_id', SPACE_ID);
      expect(rows).toHaveLength(2);
      expect(rows[0].status).toBe('active');
      expect(rows[1].status).toBe('reversed');
      expect(rows[1].amount).toBe(30_000);
      expect(rows[1].reversal_reason).toBe('Salah nominal');

      // Confirm reversed settlement stays in history while financial engine ignores it
      const [ownerBal, memberBal] = calculateNetBalance(
        [
          {
            user_id: OWNER_ID,
            display_name: 'Andi',
            role: 'owner',
            joined_at: '2026-12-01T00:00:00Z',
          },
          {
            user_id: MEMBER_ID,
            display_name: 'Budi',
            role: 'member',
            joined_at: '2026-12-01T01:00:00Z',
          },
        ],
        [
          {
            id: 'exp-1',
            total_amount: 100_000,
            paid_by_user_id: OWNER_ID,
            deleted_at: null,
            shares: [
              { user_id: OWNER_ID, share_amount: 50_000 },
              { user_id: MEMBER_ID, share_amount: 50_000 },
            ],
          },
        ],
        rows,
      );
      expect(ownerBal.net_balance).toBe(30_000);
      expect(memberBal.net_balance).toBe(-30_000);
    });

    it('rejects records belonging to another workspace or exceeding safe BIGINT bounds', async () => {
      mockSelectChain({
        data: [makeSettlementRow({ space_id: OTHER_SPACE_ID })],
        error: null,
      });
      await expect(fetchSettlements(SPACE_ID)).rejects.toMatchObject({
        code: 'INVALID_RESPONSE',
      });

      mockSelectChain({
        data: [
          makeSettlementRow({
            amount: '9007199254740992' as unknown as number,
          }),
        ],
        error: null,
      });
      await expect(fetchSettlements(SPACE_ID)).rejects.toMatchObject({
        code: 'UNSAFE_AMOUNT',
      });

      mockSelectChain({
        data: [makeSettlementRow({ amount: Number.MAX_SAFE_INTEGER + 1 })],
        error: null,
      });
      await expect(fetchSettlements(SPACE_ID)).rejects.toMatchObject({
        code: 'UNSAFE_AMOUNT',
      });
    });

    it('handles network errors and sanitizes database query errors', async () => {
      mockSelectChain({
        data: null,
        error: {
          code: '42P01',
          message: 'relation "public.settlements" does not exist',
        },
      });

      let caught: unknown;
      try {
        await fetchSettlements(SPACE_ID);
      } catch (err) {
        caught = err;
      }

      expect(caught).toBeInstanceOf(SettlementServiceError);
      expect((caught as SettlementServiceError).code).toBe('RPC_ERROR');
      expect((caught as SettlementServiceError).message).not.toContain(
        'public.settlements',
      );

      mockFrom.mockImplementationOnce(() => {
        throw new TypeError('Failed to fetch');
      });
      await expect(fetchSettlements(SPACE_ID)).rejects.toMatchObject({
        code: 'NETWORK_ERROR',
      });
    });
  });

  describe('createSettlement', () => {
    it('records a valid partial settlement and sends exact RPC parameters', async () => {
      const created = makeSettlementRow({ amount: 20_000 });
      mockRpc.mockResolvedValueOnce({ data: created, error: null });

      const result = await createSettlement(
        {
          space_id: SPACE_ID,
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 20_000,
          client_request_id: 'req-1',
          settled_at: '2026-12-02T10:00:00.000Z',
          note: '  Cicilan pertama  ',
        },
        { balances: makeBalances(50_000), memberIds: [OWNER_ID, MEMBER_ID] },
      );

      expect(mockRpc).toHaveBeenCalledWith('create_settlement', {
        p_space_id: SPACE_ID,
        p_from_user_id: MEMBER_ID,
        p_to_user_id: OWNER_ID,
        p_amount: 20_000,
        p_client_request_id: 'req-1',
        p_settled_at: '2026-12-02T10:00:00.000Z',
        p_note: 'Cicilan pertama',
      });
      expect(result.amount).toBe(20_000);
      expect(result.status).toBe('active');
    });

    it('records a valid full settlement equal to remaining debt', async () => {
      const created = makeSettlementRow({
        amount: 50_000,
        client_request_id: 'req-full',
      });
      mockRpc.mockResolvedValueOnce({ data: created, error: null });

      const result = await createSettlement(
        {
          space_id: SPACE_ID,
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 50_000,
          client_request_id: 'req-full',
        },
        { balances: makeBalances(50_000) },
      );

      expect(result.amount).toBe(50_000);
      expect(result.status).toBe('active');
    });

    it('rejects invalid amounts, self-settlement, non-member, unsafe integers, and overpayment before RPC', async () => {
      await expect(
        createSettlement({
          space_id: SPACE_ID,
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 0,
          client_request_id: 'req-0',
        }),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' });

      await expect(
        createSettlement({
          space_id: SPACE_ID,
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: -5000,
          client_request_id: 'req-neg',
        }),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' });

      await expect(
        createSettlement({
          space_id: SPACE_ID,
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 100.5,
          client_request_id: 'req-float',
        }),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' });

      await expect(
        createSettlement({
          space_id: SPACE_ID,
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: Number.MAX_SAFE_INTEGER + 1,
          client_request_id: 'req-unsafe',
        }),
      ).rejects.toMatchObject({ code: 'UNSAFE_AMOUNT' });

      await expect(
        createSettlement({
          space_id: SPACE_ID,
          from_user_id: MEMBER_ID,
          to_user_id: MEMBER_ID,
          amount: 10_000,
          client_request_id: 'req-self',
        }),
      ).rejects.toMatchObject({ code: 'SELF_SETTLEMENT' });

      await expect(
        createSettlement(
          {
            space_id: SPACE_ID,
            from_user_id: 'outsider-id',
            to_user_id: OWNER_ID,
            amount: 10_000,
            client_request_id: 'req-outsider',
          },
          { memberIds: [OWNER_ID, MEMBER_ID] },
        ),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });

      await expect(
        createSettlement(
          {
            space_id: SPACE_ID,
            from_user_id: MEMBER_ID,
            to_user_id: OWNER_ID,
            amount: 50_001,
            client_request_id: 'req-overpay',
          },
          { balances: makeBalances(50_000) },
        ),
      ).rejects.toMatchObject({ code: 'OVERPAYMENT' });

      expect(mockRpc).not.toHaveBeenCalled();
    });

    it('maps RPC overpayment, unauthorized, non-member, generic RPC error, and network errors cleanly', async () => {
      const payload = {
        space_id: SPACE_ID,
        from_user_id: MEMBER_ID,
        to_user_id: OWNER_ID,
        amount: 30_000,
        client_request_id: 'req-rpc',
      };

      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'Settlement amount exceeds current remaining debt' },
      });
      await expect(createSettlement(payload)).rejects.toMatchObject({
        code: 'OVERPAYMENT',
      });

      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'Authentication required' },
      });
      await expect(createSettlement(payload)).rejects.toMatchObject({
        code: 'UNAUTHORIZED',
      });

      mockRpc.mockResolvedValueOnce({
        data: null,
        error: {
          message: 'Access denied: user is not a member of this workspace',
        },
      });
      await expect(createSettlement(payload)).rejects.toMatchObject({
        code: 'FORBIDDEN',
      });

      mockRpc.mockResolvedValueOnce({
        data: null,
        error: {
          code: 'XX000',
          message: 'PL/pgSQL internal crash on public.settlements_pkey',
        },
      });
      let rpcErr: unknown;
      try {
        await createSettlement(payload);
      } catch (err) {
        rpcErr = err;
      }
      expect(rpcErr).toBeInstanceOf(SettlementServiceError);
      expect((rpcErr as SettlementServiceError).code).toBe('RPC_ERROR');
      expect((rpcErr as SettlementServiceError).message).not.toContain(
        'settlements_pkey',
      );

      mockRpc.mockRejectedValueOnce(new TypeError('Failed to fetch'));
      await expect(createSettlement(payload)).rejects.toMatchObject({
        code: 'NETWORK_ERROR',
      });
    });

    it('rejects with REPLAYED_REVERSED_SETTLEMENT when RPC returns a previously reversed settlement for client_request_id', async () => {
      mockRpc.mockResolvedValueOnce({
        data: makeSettlementRow({
          status: 'reversed',
          reversed_at: '2026-12-02T12:00:00.000Z',
          reversed_by: OWNER_ID,
          reversal_reason: 'Dibatalkan sebelumnya',
        }),
        error: null,
      });

      await expect(
        createSettlement({
          space_id: SPACE_ID,
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 30_000,
          client_request_id: 'req-1',
        }),
      ).rejects.toMatchObject({
        code: 'REPLAYED_REVERSED_SETTLEMENT',
      });
    });
  });

  describe('reverseSettlement', () => {
    it('reverses an active settlement and validates reason strictly', async () => {
      await expect(
        reverseSettlement({ settlement_id: 'settle-1', reason: ' \t\n\r ' }),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' });
      expect(mockRpc).not.toHaveBeenCalled();

      const reversedRow = makeSettlementRow({
        status: 'reversed',
        reversed_at: '2026-12-02T12:00:00.000Z',
        reversed_by: OWNER_ID,
        reversal_reason: 'Nominal keliru',
      });
      mockRpc.mockResolvedValueOnce({ data: reversedRow, error: null });

      const result = await reverseSettlement({
        settlement_id: 'settle-1',
        reason: '  Nominal keliru  ',
      });

      expect(mockRpc).toHaveBeenCalledWith('reverse_settlement', {
        p_settlement_id: 'settle-1',
        p_reason: 'Nominal keliru',
      });
      expect(result.status).toBe('reversed');
      expect(result.reversal_reason).toBe('Nominal keliru');
    });

    it('maps double reversal, unauthorized, non-member, and network failures cleanly', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'Settlement has already been reversed' },
      });
      await expect(
        reverseSettlement({ settlement_id: 'settle-1', reason: 'Coba lagi' }),
      ).rejects.toMatchObject({ code: 'ALREADY_REVERSED' });

      mockRpc.mockResolvedValueOnce({
        data: null,
        error: {
          message: 'Access denied: user is not a member of this workspace',
        },
      });
      await expect(
        reverseSettlement({ settlement_id: 'settle-1', reason: 'Test' }),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });

      mockRpc.mockRejectedValueOnce(new TypeError('NetworkError when attempting to fetch resource'));
      await expect(
        reverseSettlement({ settlement_id: 'settle-1', reason: 'Test' }),
      ).rejects.toMatchObject({ code: 'NETWORK_ERROR' });
    });
  });

  describe('Stage 2.5D — extended validation, RPC error mapping & MAX_SAFE_INTEGER guards', () => {
    it('rejects wrong direction, non-member participants, invalid date, long notes, and mismatched server responses', async () => {
      await expect(
        createSettlement(
          {
            space_id: SPACE_ID,
            from_user_id: OWNER_ID,
            to_user_id: MEMBER_ID,
            amount: 10_000,
            client_request_id: 'req-dir-client',
          },
          { balances: makeBalances(50_000) },
        ),
      ).rejects.toMatchObject({ code: 'INVALID_DIRECTION' });

      await expect(
        createSettlement(
          {
            space_id: SPACE_ID,
            from_user_id: MEMBER_ID,
            to_user_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
            amount: 10_000,
            client_request_id: 'req-non-member',
          },
          { memberIds: [OWNER_ID, MEMBER_ID] },
        ),
      ).rejects.toMatchObject({ code: 'FORBIDDEN' });

      await expect(
        createSettlement({
          space_id: SPACE_ID,
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 10_000,
          client_request_id: 'req-bad-date',
          settled_at: 'not-a-valid-date',
        }),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' });

      await expect(
        createSettlement({
          space_id: SPACE_ID,
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 10_000,
          client_request_id: 'req-long-note',
          note: 'a'.repeat(501),
        }),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' });

      mockRpc.mockResolvedValueOnce({
        data: makeSettlementRow({ amount: 99_999, client_request_id: 'req-mismatch' }),
        error: null,
      });
      await expect(
        createSettlement({
          space_id: SPACE_ID,
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 10_000,
          client_request_id: 'req-mismatch',
        }),
      ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });

      expect(mockRpc).toHaveBeenCalledTimes(1);
    });

    it('maps RPC INVALID_DIRECTION, ALREADY_SETTLED, IDEMPOTENCY_CONFLICT, WORKSPACE_NOT_FOUND, and UNSAFE_AMOUNT', async () => {
      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'Sender must currently owe in this workspace' },
      });
      await expect(
        createSettlement({
          space_id: SPACE_ID,
          from_user_id: OWNER_ID,
          to_user_id: MEMBER_ID,
          amount: 10_000,
          client_request_id: 'req-rpc-dir',
        }),
      ).rejects.toMatchObject({ code: 'INVALID_DIRECTION' });

      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'Workspace is already settled with zero debt' },
      });
      await expect(
        createSettlement({
          space_id: SPACE_ID,
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 10_000,
          client_request_id: 'req-rpc-settled',
        }),
      ).rejects.toMatchObject({ code: 'ALREADY_SETTLED' });

      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'Idempotency conflict on client_request_id' },
      });
      await expect(
        createSettlement({
          space_id: SPACE_ID,
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 10_000,
          client_request_id: 'req-rpc-conflict',
        }),
      ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });

      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'Workspace not found' },
      });
      await expect(
        createSettlement({
          space_id: SPACE_ID,
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 10_000,
          client_request_id: 'req-rpc-ws',
        }),
      ).rejects.toMatchObject({ code: 'WORKSPACE_NOT_FOUND' });

      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { code: '22003', message: 'numeric value out of range' },
      });
      await expect(
        createSettlement({
          space_id: SPACE_ID,
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: 10_000,
          client_request_id: 'req-rpc-22003',
        }),
      ).rejects.toMatchObject({ code: 'UNSAFE_AMOUNT' });
    });

    it('accepts Number.MAX_SAFE_INTEGER in createSettlement and fetchSettlements', async () => {
      const maxSafe = Number.MAX_SAFE_INTEGER;
      const maxRow = makeSettlementRow({
        id: 'settle-max',
        amount: maxSafe,
        client_request_id: 'req-max-safe',
      });

      mockRpc.mockResolvedValueOnce({ data: maxRow, error: null });
      const created = await createSettlement(
        {
          space_id: SPACE_ID,
          from_user_id: MEMBER_ID,
          to_user_id: OWNER_ID,
          amount: maxSafe,
          client_request_id: 'req-max-safe',
        },
        { balances: makeBalances(maxSafe) },
      );
      expect(created.amount).toBe(maxSafe);

      mockSelectChain({ data: [maxRow], error: null });
      const list = await fetchSettlements(SPACE_ID);
      expect(list).toHaveLength(1);
      expect(list[0].amount).toBe(maxSafe);
    });

    it('validates reverseSettlement reason bounds and maps NOT_FOUND, UNAUTHORIZED, and inconsistent active response', async () => {
      await expect(
        reverseSettlement({ settlement_id: 'settle-1', reason: '   ' }),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' });

      await expect(
        reverseSettlement({
          settlement_id: 'settle-1',
          reason: 'r'.repeat(501),
        }),
      ).rejects.toMatchObject({ code: 'INVALID_INPUT' });

      expect(mockRpc).not.toHaveBeenCalled();

      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { message: 'Settlement not found' },
      });
      await expect(
        reverseSettlement({ settlement_id: 'settle-missing', reason: 'Koreksi' }),
      ).rejects.toMatchObject({ code: 'SETTLEMENT_NOT_FOUND' });

      mockRpc.mockResolvedValueOnce({
        data: null,
        error: { status: 401, message: 'Authentication required' },
      });
      await expect(
        reverseSettlement({ settlement_id: 'settle-1', reason: 'Koreksi' }),
      ).rejects.toMatchObject({ code: 'UNAUTHORIZED' });

      mockRpc.mockResolvedValueOnce({
        data: makeSettlementRow({ id: 'settle-1', status: 'active' }),
        error: null,
      });
      await expect(
        reverseSettlement({ settlement_id: 'settle-1', reason: 'Koreksi' }),
      ).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    });
  });
});
