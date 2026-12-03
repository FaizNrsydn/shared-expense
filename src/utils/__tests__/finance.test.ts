import { describe, expect, it } from 'vitest';
import { calculateExpenseShares } from '../split';
import {
  calculateExpenseContributions,
  calculateNetBalance,
  calculateRemainingDebt,
  getBalanceSummary,
  parseSafeBigIntAmount,
  safeAdd,
  safeSubtract,
  validateSettlement,
  type FinanceExpenseInput,
  type FinanceMemberInput,
  type FinanceSettlementInput,
} from '../finance';

const USER_A: FinanceMemberInput = {
  user_id: '11111111-1111-4111-8111-111111111111',
  display_name: 'Andi',
  role: 'owner',
  joined_at: '2026-12-01T00:00:00Z',
};

const USER_B: FinanceMemberInput = {
  user_id: '22222222-2222-4222-8222-222222222222',
  display_name: 'Budi',
  role: 'member',
  joined_at: '2026-12-01T01:00:00Z',
};

const MEMBERS: readonly FinanceMemberInput[] = [USER_A, USER_B];
const ORDERED_IDS: readonly [string, string] = [USER_A.user_id, USER_B.user_id];

function assertZeroSumInvariant(
  balances: ReturnType<typeof calculateNetBalance>,
) {
  expect(balances[0].net_balance + balances[1].net_balance).toBe(0);
}

describe('TypeScript Financial Engine (finance.ts)', () => {
  it('Test 1: Workspace kosong menghasilkan dua anggota dengan saldo nol', () => {
    const balances = calculateNetBalance(MEMBERS, [], []);

    expect(balances).toHaveLength(2);
    expect(balances[0]).toEqual({
      user_id: USER_A.user_id,
      display_name: 'Andi',
      role: 'owner',
      total_paid: 0,
      total_shares: 0,
      settlements_sent: 0,
      settlements_received: 0,
      net_balance: 0,
      balance_status: 'settled',
    });
    expect(balances[1]).toEqual({
      user_id: USER_B.user_id,
      display_name: 'Budi',
      role: 'member',
      total_paid: 0,
      total_shares: 0,
      settlements_sent: 0,
      settlements_received: 0,
      net_balance: 0,
      balance_status: 'settled',
    });
    assertZeroSumInvariant(balances);

    const summaryA = getBalanceSummary(USER_A.user_id, balances);
    expect(summaryA.status).toBe('ALL_SET');
    expect(summaryA.amount).toBe(0);
  });

  it('Test 2: Equal Split Rp100.000 menghasilkan pembagian Rp50.000 per anggota', () => {
    const shares = calculateExpenseShares(100000, 'equal', ORDERED_IDS);
    const expenses: FinanceExpenseInput[] = [
      {
        id: 'exp-1',
        total_amount: 100000,
        paid_by_user_id: USER_A.user_id,
        deleted_at: null,
        shares,
      },
    ];

    const balances = calculateNetBalance(MEMBERS, expenses, []);

    expect(balances[0].total_paid).toBe(100000);
    expect(balances[0].total_shares).toBe(50000);
    expect(balances[0].net_balance).toBe(50000);
    expect(balances[0].balance_status).toBe('creditor');

    expect(balances[1].total_paid).toBe(0);
    expect(balances[1].total_shares).toBe(50000);
    expect(balances[1].net_balance).toBe(-50000);
    expect(balances[1].balance_status).toBe('debtor');

    assertZeroSumInvariant(balances);

    expect(getBalanceSummary(USER_A.user_id, balances)).toMatchObject({
      status: 'YOU_ARE_OWED',
      amount: 50000,
    });
    expect(getBalanceSummary(USER_B.user_id, balances)).toMatchObject({
      status: 'YOU_OWE',
      amount: 50000,
    });
  });

  it('Test 3: Equal Split nominal ganjil Rp100.001 menghasilkan pembagian Rp50.000 (Owner) dan Rp50.001 (Member)', () => {
    const shares = calculateExpenseShares(100001, 'equal', ORDERED_IDS);
    expect(shares).toEqual([
      { user_id: USER_A.user_id, share_amount: 50000 },
      { user_id: USER_B.user_id, share_amount: 50001 },
    ]);

    const expenses: FinanceExpenseInput[] = [
      {
        id: 'exp-odd',
        total_amount: 100001,
        paid_by_user_id: USER_A.user_id,
        deleted_at: null,
        shares,
      },
    ];

    const balances = calculateNetBalance(MEMBERS, expenses, []);
    expect(balances[0].total_shares).toBe(50000);
    expect(balances[1].total_shares).toBe(50001);
    expect(balances[0].total_shares + balances[1].total_shares).toBe(100001);
    expect(balances[0].net_balance).toBe(50001);
    expect(balances[1].net_balance).toBe(-50001);
    assertZeroSumInvariant(balances);
  });

  it('Test 4: Custom Split Rp100.000 dengan bagian Rp70.000 (A) dan Rp30.000 (B)', () => {
    const shares = calculateExpenseShares(100000, 'custom', ORDERED_IDS, [
      70000, 30000,
    ]);
    const expenses: FinanceExpenseInput[] = [
      {
        id: 'exp-custom',
        total_amount: 100000,
        paid_by_user_id: USER_A.user_id,
        split_mode: 'custom',
        deleted_at: null,
        shares,
      },
    ];

    const balances = calculateNetBalance(MEMBERS, expenses, []);
    expect(balances[0].total_shares).toBe(70000);
    expect(balances[1].total_shares).toBe(30000);
    expect(balances[0].net_balance).toBe(30000);
    expect(balances[1].net_balance).toBe(-30000);
    assertZeroSumInvariant(balances);
  });

  it('Test 5: Custom Split dengan total bagian tidak sesuai total expense harus ditolak', () => {
    const invalidExpenses: FinanceExpenseInput[] = [
      {
        id: 'exp-mismatch',
        total_amount: 100000,
        paid_by_user_id: USER_A.user_id,
        split_mode: 'custom',
        deleted_at: null,
        shares: [
          { user_id: USER_A.user_id, share_amount: 70000 },
          { user_id: USER_B.user_id, share_amount: 20000 },
        ],
      },
    ];

    expect(() => calculateNetBalance(MEMBERS, invalidExpenses, [])).toThrow(
      /does not equal total_amount/i,
    );
  });

  it('Test 6: Pengeluaran bergantian antara dua anggota menghasilkan Net Balance yang benar', () => {
    const expenses: FinanceExpenseInput[] = [
      {
        id: 'exp-mon',
        title: 'Makan',
        total_amount: 100000,
        expense_date: '2026-12-01',
        created_at: '2026-12-01T12:00:00Z',
        paid_by_user_id: USER_A.user_id,
        deleted_at: null,
        shares: calculateExpenseShares(100000, 'equal', ORDERED_IDS),
      },
      {
        id: 'exp-tue',
        title: 'Kopi',
        total_amount: 40000,
        expense_date: '2026-12-02',
        created_at: '2026-12-02T09:00:00Z',
        paid_by_user_id: USER_B.user_id,
        deleted_at: null,
        shares: calculateExpenseShares(40000, 'equal', ORDERED_IDS),
      },
    ];

    const balances = calculateNetBalance(MEMBERS, expenses, []);
    expect(balances[0].total_paid).toBe(100000);
    expect(balances[0].total_shares).toBe(70000);
    expect(balances[0].net_balance).toBe(30000);
    expect(balances[0].balance_status).toBe('creditor');

    expect(balances[1].total_paid).toBe(40000);
    expect(balances[1].total_shares).toBe(70000);
    expect(balances[1].net_balance).toBe(-30000);
    expect(balances[1].balance_status).toBe('debtor');

    assertZeroSumInvariant(balances);
  });

  it('Test 7: Pembayar berbeda (Balance Reversal) membalik posisi Creditor dan Debtor dengan benar', () => {
    const expenses: FinanceExpenseInput[] = [
      {
        id: 'exp-1',
        total_amount: 100000,
        paid_by_user_id: USER_A.user_id,
        deleted_at: null,
        shares: calculateExpenseShares(100000, 'equal', ORDERED_IDS),
      },
      {
        id: 'exp-2',
        total_amount: 120000,
        paid_by_user_id: USER_B.user_id,
        deleted_at: null,
        shares: calculateExpenseShares(120000, 'equal', ORDERED_IDS),
      },
    ];

    const balances = calculateNetBalance(MEMBERS, expenses, []);
    expect(balances[0].net_balance).toBe(-10000);
    expect(balances[0].balance_status).toBe('debtor');
    expect(balances[1].net_balance).toBe(10000);
    expect(balances[1].balance_status).toBe('creditor');
    assertZeroSumInvariant(balances);

    expect(getBalanceSummary(USER_A.user_id, balances)).toMatchObject({
      status: 'YOU_OWE',
      amount: 10000,
    });
    expect(getBalanceSummary(USER_B.user_id, balances)).toMatchObject({
      status: 'YOU_ARE_OWED',
      amount: 10000,
    });
  });

  it('Test 8: Partial Settlement mengurangi saldo utang secara proporsional', () => {
    const expenses: FinanceExpenseInput[] = [
      {
        id: 'exp-1',
        total_amount: 200000,
        paid_by_user_id: USER_A.user_id,
        deleted_at: null,
        shares: calculateExpenseShares(200000, 'equal', ORDERED_IDS),
      },
    ];
    const settlements: FinanceSettlementInput[] = [
      {
        id: 'set-1',
        from_user_id: USER_B.user_id,
        to_user_id: USER_A.user_id,
        amount: 30000,
        status: 'active',
      },
    ];

    const balances = calculateNetBalance(MEMBERS, expenses, settlements);
    expect(balances[0].settlements_received).toBe(30000);
    expect(balances[0].net_balance).toBe(70000);
    expect(balances[1].settlements_sent).toBe(30000);
    expect(balances[1].net_balance).toBe(-70000);
    expect(calculateRemainingDebt(balances[1].net_balance)).toBe(70000);
    assertZeroSumInvariant(balances);

    expect(
      validateSettlement(80000, USER_B.user_id, USER_A.user_id, balances),
    ).toMatch(/tidak boleh melebihi utang/i);
    expect(
      validateSettlement(70000, USER_B.user_id, USER_A.user_id, balances),
    ).toBeNull();
  });

  it('Test 9: Full Settlement menghasilkan saldo nol dan status settled', () => {
    const expenses: FinanceExpenseInput[] = [
      {
        id: 'exp-1',
        total_amount: 200000,
        paid_by_user_id: USER_A.user_id,
        deleted_at: null,
        shares: calculateExpenseShares(200000, 'equal', ORDERED_IDS),
      },
    ];
    const settlements: FinanceSettlementInput[] = [
      {
        id: 'set-1',
        from_user_id: USER_B.user_id,
        to_user_id: USER_A.user_id,
        amount: 30000,
        status: 'active',
      },
      {
        id: 'set-2',
        from_user_id: USER_B.user_id,
        to_user_id: USER_A.user_id,
        amount: 70000,
        status: 'active',
      },
    ];

    const balances = calculateNetBalance(MEMBERS, expenses, settlements);
    expect(balances[0].net_balance).toBe(0);
    expect(balances[0].balance_status).toBe('settled');
    expect(balances[1].net_balance).toBe(0);
    expect(balances[1].balance_status).toBe('settled');
    expect(calculateRemainingDebt(balances[1].net_balance)).toBe(0);
    assertZeroSumInvariant(balances);

    expect(getBalanceSummary(USER_A.user_id, balances).status).toBe('ALL_SET');
    expect(
      validateSettlement(1000, USER_B.user_id, USER_A.user_id, balances),
    ).not.toBeNull();
  });

  it('Test 10: Reversed Settlement harus dikecualikan dari perhitungan saldo', () => {
    const expenses: FinanceExpenseInput[] = [
      {
        id: 'exp-1',
        total_amount: 200000,
        paid_by_user_id: USER_A.user_id,
        deleted_at: null,
        shares: calculateExpenseShares(200000, 'equal', ORDERED_IDS),
      },
    ];
    const settlements: FinanceSettlementInput[] = [
      {
        id: 'set-active',
        from_user_id: USER_B.user_id,
        to_user_id: USER_A.user_id,
        amount: 20000,
        status: 'active',
      },
      {
        id: 'set-reversed',
        from_user_id: USER_B.user_id,
        to_user_id: USER_A.user_id,
        amount: 80000,
        status: 'reversed',
      },
    ];

    const balances = calculateNetBalance(MEMBERS, expenses, settlements);
    expect(balances[0].settlements_received).toBe(20000);
    expect(balances[0].net_balance).toBe(80000);
    expect(balances[1].settlements_sent).toBe(20000);
    expect(balances[1].net_balance).toBe(-80000);
    assertZeroSumInvariant(balances);
  });

  it('Test 11: Soft-deleted Expense harus dikecualikan dari perhitungan saldo dan timeline', () => {
    const expenses: FinanceExpenseInput[] = [
      {
        id: 'exp-active',
        title: 'Makan',
        total_amount: 100000,
        expense_date: '2026-12-01',
        created_at: '2026-12-01T10:00:00Z',
        paid_by_user_id: USER_A.user_id,
        deleted_at: null,
        shares: calculateExpenseShares(100000, 'equal', ORDERED_IDS),
      },
      {
        id: 'exp-deleted',
        title: 'Salah Input',
        total_amount: 500000,
        expense_date: '2026-12-01',
        created_at: '2026-12-01T11:00:00Z',
        paid_by_user_id: USER_B.user_id,
        deleted_at: '2026-12-01T12:00:00Z',
        shares: calculateExpenseShares(500000, 'equal', ORDERED_IDS),
      },
    ];

    const balances = calculateNetBalance(MEMBERS, expenses, []);
    expect(balances[0].total_paid).toBe(100000);
    expect(balances[0].net_balance).toBe(50000);
    expect(balances[1].total_paid).toBe(0);
    expect(balances[1].net_balance).toBe(-50000);
    assertZeroSumInvariant(balances);

    const timeline = calculateExpenseContributions(
      MEMBERS,
      USER_A.user_id,
      expenses,
    );
    expect(timeline.items).toHaveLength(1);
    expect(timeline.items[0].expenseId).toBe('exp-active');
    expect(timeline.totalExpenseNetForCurrentUser).toBe(50000);
  });

  it('Test 12: Nominal melebihi batas MAX_SAFE_INTEGER / BIGINT atau kehilangan presisi harus ditolak', () => {
    expect(() =>
      parseSafeBigIntAmount('9007199254740992', 'overflow_string'),
    ).toThrow(/safe integer/i);
    expect(() =>
      parseSafeBigIntAmount(9007199254740992, 'overflow_number'),
    ).toThrow(/safe integer/i);
    expect(() => parseSafeBigIntAmount(100.5, 'decimal')).toThrow(/integer/i);
    expect(() => parseSafeBigIntAmount('100.5', 'decimal_string')).toThrow(
      /integer/i,
    );
    expect(() =>
      safeAdd(Number.MAX_SAFE_INTEGER, 1, 'safeAdd overflow'),
    ).toThrow(/safe integer/i);
    expect(() =>
      safeSubtract(Number.MIN_SAFE_INTEGER, 1, 'safeSubtract overflow'),
    ).toThrow(/safe integer/i);

    const overflowExpenses: FinanceExpenseInput[] = [
      {
        id: 'exp-huge-1',
        total_amount: '9000000000000000000',
        paid_by_user_id: USER_A.user_id,
        deleted_at: null,
        shares: [
          { user_id: USER_A.user_id, share_amount: '4500000000000000000' },
          { user_id: USER_B.user_id, share_amount: '4500000000000000000' },
        ],
      },
    ];
    expect(() => calculateNetBalance(MEMBERS, overflowExpenses, [])).toThrow(
      /safe integer/i,
    );

    const exactMaxExpenses: FinanceExpenseInput[] = [
      {
        id: 'exp-acc-max-1',
        total_amount: 5000000000000000,
        paid_by_user_id: USER_A.user_id,
        deleted_at: null,
        shares: [
          { user_id: USER_A.user_id, share_amount: 2500000000000000 },
          { user_id: USER_B.user_id, share_amount: 2500000000000000 },
        ],
      },
      {
        id: 'exp-acc-max-2',
        total_amount: Number.MAX_SAFE_INTEGER - 1000,
        paid_by_user_id: USER_A.user_id,
        deleted_at: null,
        shares: [
          { user_id: USER_A.user_id, share_amount: 4503599627370000 },
          {
            user_id: USER_B.user_id,
            share_amount: Number.MAX_SAFE_INTEGER - 1000 - 4503599627370000,
          },
        ],
      },
    ];
    expect(() =>
      calculateNetBalance(MEMBERS, exactMaxExpenses, []),
    ).toThrow(/safe integer/i);

    const shareSumOverflow: FinanceExpenseInput[] = [
      {
        id: 'exp-share-sum-overflow',
        total_amount: Number.MAX_SAFE_INTEGER,
        paid_by_user_id: USER_A.user_id,
        deleted_at: null,
        shares: [
          { user_id: USER_A.user_id, share_amount: 5000000000000000 },
          { user_id: USER_B.user_id, share_amount: Number.MAX_SAFE_INTEGER },
        ],
      },
    ];
    expect(() =>
      calculateNetBalance(MEMBERS, shareSumOverflow, []),
    ).toThrow(/safe integer/i);
  });

  it('Enforces workspace/share structural integrity, user_id identity, and Owner-first deterministic order', () => {
    // Reject wrong member count
    expect(() => calculateNetBalance([USER_A], [], [])).toThrow(/exactly 2/i);

    // Reject missing/duplicate share or non-member payer/share
    expect(() =>
      calculateNetBalance(
        MEMBERS,
        [
          {
            id: 'exp-one-share',
            total_amount: 10000,
            paid_by_user_id: USER_A.user_id,
            deleted_at: null,
            shares: [{ user_id: USER_A.user_id, share_amount: 10000 }],
          },
        ],
        [],
      ),
    ).toThrow(/exactly 2 shares/i);

    expect(() =>
      calculateNetBalance(
        MEMBERS,
        [
          {
            id: 'exp-dup-share',
            total_amount: 10000,
            paid_by_user_id: USER_A.user_id,
            deleted_at: null,
            shares: [
              { user_id: USER_A.user_id, share_amount: 5000 },
              { user_id: USER_A.user_id, share_amount: 5000 },
            ],
          },
        ],
        [],
      ),
    ).toThrow(/Duplicate expense share/i);

    expect(() =>
      calculateNetBalance(
        MEMBERS,
        [
          {
            id: 'exp-outsider-payer',
            total_amount: 10000,
            paid_by_user_id: 'outsider-id',
            deleted_at: null,
            shares: calculateExpenseShares(10000, 'equal', ORDERED_IDS),
          },
        ],
        [],
      ),
    ).toThrow(/not a workspace member/i);

    // Deterministic Owner-first ordering even when input order is [Member, Owner]
    // and both members share identical display_name
    const sameNameOwner: FinanceMemberInput = {
      ...USER_A,
      display_name: 'Sama',
    };
    const sameNameMember: FinanceMemberInput = {
      ...USER_B,
      display_name: 'Sama',
    };
    const reversedInputOrder = calculateNetBalance(
      [sameNameMember, sameNameOwner],
      [
        {
          id: 'exp-same-name',
          total_amount: 60000,
          paid_by_user_id: sameNameMember.user_id,
          deleted_at: null,
          shares: calculateExpenseShares(60000, 'equal', ORDERED_IDS),
        },
      ],
      [],
    );

    expect(reversedInputOrder[0].role).toBe('owner');
    expect(reversedInputOrder[0].user_id).toBe(sameNameOwner.user_id);
    expect(reversedInputOrder[0].net_balance).toBe(-30000);
    expect(reversedInputOrder[1].role).toBe('member');
    expect(reversedInputOrder[1].user_id).toBe(sameNameMember.user_id);
    expect(reversedInputOrder[1].net_balance).toBe(30000);
    assertZeroSumInvariant(reversedInputOrder);
  });

  it('Sorts transaction contribution timeline deterministically by expense_date ASC, created_at ASC, id ASC', () => {
    const expenses: FinanceExpenseInput[] = [
      {
        id: 'exp-b',
        title: 'Kedua di tanggal sama',
        total_amount: 40000,
        expense_date: '2026-12-02',
        created_at: '2026-12-02T10:00:00Z',
        paid_by_user_id: USER_B.user_id,
        deleted_at: null,
        shares: calculateExpenseShares(40000, 'equal', ORDERED_IDS),
      },
      {
        id: 'exp-a',
        title: 'Pertama di tanggal awal',
        total_amount: 100000,
        expense_date: '2026-12-01',
        created_at: '2026-12-01T15:00:00Z',
        paid_by_user_id: USER_A.user_id,
        deleted_at: null,
        shares: calculateExpenseShares(100000, 'equal', ORDERED_IDS),
      },
      {
        id: 'exp-c',
        title: 'Ketiga tie-break id',
        total_amount: 20000,
        expense_date: '2026-12-02',
        created_at: '2026-12-02T10:00:00Z',
        paid_by_user_id: USER_A.user_id,
        deleted_at: null,
        shares: calculateExpenseShares(20000, 'equal', ORDERED_IDS),
      },
    ];

    const { items, totalExpenseNetForCurrentUser } =
      calculateExpenseContributions(
        [USER_B, USER_A],
        USER_A.user_id,
        expenses,
      );

    expect(items.map((i) => i.expenseId)).toEqual(['exp-a', 'exp-b', 'exp-c']);
    expect(items[0].runningExpenseBalance).toBe(50000);
    expect(items[1].effectOnCurrentUser).toBe(-20000);
    expect(items[1].runningExpenseBalance).toBe(30000);
    expect(items[2].effectOnCurrentUser).toBe(10000);
    expect(items[2].runningExpenseBalance).toBe(40000);
    expect(totalExpenseNetForCurrentUser).toBe(40000);
  });

  it('Hardening — Expense Edit: recalculates solely from updated state without double counting', () => {
    const initialExpenses: FinanceExpenseInput[] = [
      {
        id: 'exp-edit-1',
        title: 'Makan',
        total_amount: 100000,
        expense_date: '2026-12-01',
        created_at: '2026-12-01T10:00:00Z',
        paid_by_user_id: USER_A.user_id,
        split_mode: 'equal',
        deleted_at: null,
        shares: calculateExpenseShares(100000, 'equal', ORDERED_IDS),
      },
    ];

    const initialBalances = calculateNetBalance(MEMBERS, initialExpenses, []);
    expect(initialBalances[0].net_balance).toBe(50000);
    expect(initialBalances[1].net_balance).toBe(-50000);
    assertZeroSumInvariant(initialBalances);

    // Same expense edited: B pays Rp150.000, custom split A Rp100.000 & B Rp50.000
    const editedExpenses: FinanceExpenseInput[] = [
      {
        id: 'exp-edit-1',
        title: 'Makan (Edited)',
        total_amount: 150000,
        expense_date: '2026-12-01',
        created_at: '2026-12-01T10:00:00Z',
        paid_by_user_id: USER_B.user_id,
        split_mode: 'custom',
        deleted_at: null,
        shares: calculateExpenseShares(150000, 'custom', ORDERED_IDS, [
          100000, 50000,
        ]),
      },
    ];

    const editedBalances = calculateNetBalance(MEMBERS, editedExpenses, []);
    expect(editedBalances[0].total_paid).toBe(0);
    expect(editedBalances[0].total_shares).toBe(100000);
    expect(editedBalances[0].net_balance).toBe(-100000);
    expect(editedBalances[0].balance_status).toBe('debtor');

    expect(editedBalances[1].total_paid).toBe(150000);
    expect(editedBalances[1].total_shares).toBe(50000);
    expect(editedBalances[1].net_balance).toBe(100000);
    expect(editedBalances[1].balance_status).toBe('creditor');
    assertZeroSumInvariant(editedBalances);
  });

  it('Hardening — Settlement Validation: rejects reversed direction, zero/negative, self-transfer, non-member, overpay, and broken invariant', () => {
    const balances = calculateNetBalance(
      MEMBERS,
      [
        {
          id: 'exp-set-val',
          total_amount: 100000,
          paid_by_user_id: USER_A.user_id,
          deleted_at: null,
          shares: calculateExpenseShares(100000, 'equal', ORDERED_IDS),
        },
      ],
      [],
    );
    // B owes A Rp50.000
    expect(
      validateSettlement(30000, USER_B.user_id, USER_A.user_id, balances),
    ).toBeNull();
    expect(
      validateSettlement(50000, USER_B.user_id, USER_A.user_id, balances),
    ).toBeNull();

    // Reversed direction (creditor A paying debtor B) rejected
    expect(
      validateSettlement(20000, USER_A.user_id, USER_B.user_id, balances),
    ).toMatch(/memiliki kewajiban membayar/i);

    // Zero & negative rejected
    expect(
      validateSettlement(0, USER_B.user_id, USER_A.user_id, balances),
    ).toMatch(/lebih besar dari Rp0/i);
    expect(
      validateSettlement(-5000, USER_B.user_id, USER_A.user_id, balances),
    ).toMatch(/lebih besar dari Rp0/i);

    // Same sender & receiver rejected
    expect(
      validateSettlement(10000, USER_B.user_id, USER_B.user_id, balances),
    ).toMatch(/berbeda/i);

    // Non-member rejected
    expect(
      validateSettlement(10000, 'outsider-id', USER_A.user_id, balances),
    ).toMatch(/anggota workspace/i);
    expect(
      validateSettlement(10000, USER_B.user_id, 'outsider-id', balances),
    ).toMatch(/anggota workspace/i);

    // Overpayment rejected
    expect(
      validateSettlement(50001, USER_B.user_id, USER_A.user_id, balances),
    ).toMatch(/melebihi utang/i);

    // Broken zero-sum invariant in external balances rejected
    const brokenBalances = [
      { ...balances[0], net_balance: 50000 },
      { ...balances[1], net_balance: -40000 },
    ];
    expect(
      validateSettlement(10000, USER_B.user_id, USER_A.user_id, brokenBalances),
    ).toMatch(/jumlah saldo harus nol/i);

    // Duplicate settlement ID, non-member, self-transfer, non-positive in calculateNetBalance
    expect(() =>
      calculateNetBalance(MEMBERS, [], [
        {
          id: 'dup-set',
          from_user_id: USER_B.user_id,
          to_user_id: USER_A.user_id,
          amount: 10000,
          status: 'active',
        },
        {
          id: 'dup-set',
          from_user_id: USER_B.user_id,
          to_user_id: USER_A.user_id,
          amount: 10000,
          status: 'active',
        },
      ]),
    ).toThrow(/Duplicate settlement ID/i);

    expect(() =>
      calculateNetBalance(MEMBERS, [], [
        {
          id: 'set-self',
          from_user_id: USER_B.user_id,
          to_user_id: USER_B.user_id,
          amount: 10000,
          status: 'active',
        },
      ]),
    ).toThrow(/distinct/i);

    expect(() =>
      calculateNetBalance(MEMBERS, [], [
        {
          id: 'set-zero',
          from_user_id: USER_B.user_id,
          to_user_id: USER_A.user_id,
          amount: 0,
          status: 'active',
        },
      ]),
    ).toThrow(/greater than zero/i);

    expect(() =>
      calculateNetBalance(MEMBERS, [], [
        {
          id: 'set-outsider',
          from_user_id: 'outsider-id',
          to_user_id: USER_A.user_id,
          amount: 10000,
          status: 'active',
        },
      ]),
    ).toThrow(/active workspace members/i);
  });

  it('Hardening — Expense Validation: negative share, 0/100k custom split, duplicate expense ID, non-member share, deleted_at handling, and -0 normalization', () => {
    // Allow 0 and 100.000 custom split
    const zeroSplitBalances = calculateNetBalance(
      MEMBERS,
      [
        {
          id: 'exp-zero-share',
          total_amount: 100000,
          paid_by_user_id: USER_A.user_id,
          split_mode: 'custom',
          deleted_at: null,
          shares: [
            { user_id: USER_A.user_id, share_amount: 0 },
            { user_id: USER_B.user_id, share_amount: 100000 },
          ],
        },
      ],
      [],
    );
    expect(zeroSplitBalances[0].net_balance).toBe(100000);
    expect(zeroSplitBalances[1].net_balance).toBe(-100000);
    assertZeroSumInvariant(zeroSplitBalances);

    // Reject negative share
    expect(() =>
      calculateNetBalance(
        MEMBERS,
        [
          {
            id: 'exp-neg-share',
            total_amount: 100000,
            paid_by_user_id: USER_A.user_id,
            deleted_at: null,
            shares: [
              { user_id: USER_A.user_id, share_amount: -10000 },
              { user_id: USER_B.user_id, share_amount: 110000 },
            ],
          },
        ],
        [],
      ),
    ).toThrow(/cannot be negative/i);

    // Reject duplicate expense ID (both calculateNetBalance & calculateExpenseContributions)
    const duplicateExpenses: FinanceExpenseInput[] = [
      {
        id: 'exp-dup',
        total_amount: 50000,
        paid_by_user_id: USER_A.user_id,
        deleted_at: null,
        shares: calculateExpenseShares(50000, 'equal', ORDERED_IDS),
      },
      {
        id: 'exp-dup',
        total_amount: 50000,
        paid_by_user_id: USER_A.user_id,
        deleted_at: null,
        shares: calculateExpenseShares(50000, 'equal', ORDERED_IDS),
      },
    ];
    expect(() => calculateNetBalance(MEMBERS, duplicateExpenses, [])).toThrow(
      /Duplicate expense ID/i,
    );
    expect(() =>
      calculateExpenseContributions(MEMBERS, USER_A.user_id, duplicateExpenses),
    ).toThrow(/Duplicate expense ID/i);

    // Reject non-member in shares
    expect(() =>
      calculateNetBalance(
        MEMBERS,
        [
          {
            id: 'exp-nonmember-share',
            total_amount: 50000,
            paid_by_user_id: USER_A.user_id,
            deleted_at: null,
            shares: [
              { user_id: USER_A.user_id, share_amount: 25000 },
              { user_id: 'outsider-id', share_amount: 25000 },
            ],
          },
        ],
        [],
      ),
    ).toThrow(/not a workspace member/i);

    // Reject undefined or invalid deleted_at (must NOT silently skip)
    const undefinedDeletedAtExpense = {
      id: 'exp-undef-del',
      total_amount: 50000,
      paid_by_user_id: USER_A.user_id,
      deleted_at: undefined as unknown as null,
      shares: calculateExpenseShares(50000, 'equal', ORDERED_IDS),
    };
    expect(() =>
      calculateNetBalance(MEMBERS, [undefinedDeletedAtExpense], []),
    ).toThrow(/invalid deleted_at/i);
    expect(() =>
      calculateExpenseContributions(MEMBERS, USER_A.user_id, [
        undefinedDeletedAtExpense,
      ]),
    ).toThrow(/invalid deleted_at/i);

    expect(() =>
      calculateNetBalance(
        MEMBERS,
        [
          {
            id: 'exp-bad-ts',
            total_amount: 50000,
            paid_by_user_id: USER_A.user_id,
            deleted_at: 'not-a-timestamp',
            shares: calculateExpenseShares(50000, 'equal', ORDERED_IDS),
          },
        ],
        [],
      ),
    ).toThrow(/invalid deleted_at/i);

    // Normalize -0 to +0
    expect(Object.is(parseSafeBigIntAmount(-0), 0)).toBe(true);
    expect(Object.is(parseSafeBigIntAmount('-0'), 0)).toBe(true);
    expect(Object.is(parseSafeBigIntAmount(-0n), 0)).toBe(true);
  });

  it('Hardening — Workspace Integrity: accepts owner/member, owner/owner, member/member and rejects duplicate user_id, invalid role, 1 member, or >2 members', () => {
    expect(() =>
      calculateNetBalance([USER_A, USER_A], [], []),
    ).toThrow(/distinct member user IDs/i);

    expect(() =>
      calculateNetBalance(
        [{ ...USER_A, role: 'admin' as unknown as 'owner' }, USER_B],
        [],
        [],
      ),
    ).toThrow(/Invalid workspace member role/i);

    expect(() => calculateNetBalance([USER_A], [], [])).toThrow(
      /exactly 2 members/i,
    );

    expect(() =>
      calculateNetBalance(
        [USER_A, USER_B, { ...USER_B, user_id: '00000000-0000-4000-8000-000000000003' }],
        [],
        [],
      ),
    ).toThrow(/exactly 2 members/i);

    const twoOwners = calculateNetBalance(
      [
        { ...USER_A, role: 'owner', joined_at: '2026-12-01T00:00:00Z' },
        { ...USER_B, role: 'owner', joined_at: '2026-12-02T00:00:00Z' },
      ],
      [
        {
          id: 'exp-two-owners',
          total_amount: 100000,
          paid_by_user_id: USER_A.user_id,
          deleted_at: null,
          shares: calculateExpenseShares(100000, 'equal', ORDERED_IDS),
        },
      ],
      [],
    );
    expect(twoOwners[0].user_id).toBe(USER_A.user_id);
    expect(twoOwners[0].net_balance).toBe(50000);
    expect(twoOwners[1].user_id).toBe(USER_B.user_id);
    expect(twoOwners[1].net_balance).toBe(-50000);
    assertZeroSumInvariant(twoOwners);

    const twoMembers = calculateNetBalance(
      [
        { ...USER_A, role: 'member', joined_at: '2026-12-01T00:00:00Z' },
        { ...USER_B, role: 'member', joined_at: '2026-12-02T00:00:00Z' },
      ],
      [
        {
          id: 'exp-two-members',
          total_amount: 80000,
          paid_by_user_id: USER_B.user_id,
          deleted_at: null,
          shares: calculateExpenseShares(80000, 'equal', ORDERED_IDS),
        },
      ],
      [],
    );
    expect(twoMembers[0].user_id).toBe(USER_A.user_id);
    expect(twoMembers[0].net_balance).toBe(-40000);
    expect(twoMembers[1].user_id).toBe(USER_B.user_id);
    expect(twoMembers[1].net_balance).toBe(40000);
    assertZeroSumInvariant(twoMembers);
  });

  it('Hardening — Accumulation Overflow: rejects overflow on total_paid, total_shares, settlements_sent, settlements_received, and runningExpenseBalance', () => {
    const bigHalf = 5_000_000_000_000_000;

    // 1. Overflow total_paid
    expect(() =>
      calculateNetBalance(
        MEMBERS,
        [
          {
            id: 'ov-paid-1',
            total_amount: bigHalf,
            paid_by_user_id: USER_A.user_id,
            deleted_at: null,
            shares: [
              { user_id: USER_A.user_id, share_amount: 2_500_000_000_000_000 },
              { user_id: USER_B.user_id, share_amount: 2_500_000_000_000_000 },
            ],
          },
          {
            id: 'ov-paid-2',
            total_amount: bigHalf,
            paid_by_user_id: USER_A.user_id,
            deleted_at: null,
            shares: [
              { user_id: USER_A.user_id, share_amount: 2_500_000_000_000_000 },
              { user_id: USER_B.user_id, share_amount: 2_500_000_000_000_000 },
            ],
          },
        ],
        [],
      ),
    ).toThrow(/total_paid exceeds JavaScript safe integer/i);

    // 2. Overflow total_shares (each payer's total_paid remains <= MAX_SAFE_INTEGER)
    expect(() =>
      calculateNetBalance(
        MEMBERS,
        [
          {
            id: 'ov-share-1',
            total_amount: bigHalf,
            paid_by_user_id: USER_A.user_id,
            deleted_at: null,
            shares: [
              { user_id: USER_A.user_id, share_amount: bigHalf },
              { user_id: USER_B.user_id, share_amount: 0 },
            ],
          },
          {
            id: 'ov-share-2',
            total_amount: bigHalf,
            paid_by_user_id: USER_B.user_id,
            deleted_at: null,
            shares: [
              { user_id: USER_A.user_id, share_amount: bigHalf },
              { user_id: USER_B.user_id, share_amount: 0 },
            ],
          },
        ],
        [],
      ),
    ).toThrow(/total_shares exceeds JavaScript safe integer/i);

    // 3. Overflow settlements_sent / settlements_received
    expect(() =>
      calculateNetBalance(
        MEMBERS,
        [],
        [
          {
            id: 'ov-set-1',
            from_user_id: USER_B.user_id,
            to_user_id: USER_A.user_id,
            amount: bigHalf,
            status: 'active',
          },
          {
            id: 'ov-set-2',
            from_user_id: USER_B.user_id,
            to_user_id: USER_A.user_id,
            amount: bigHalf,
            status: 'active',
          },
        ],
      ),
    ).toThrow(/settlements_sent exceeds JavaScript safe integer/i);

    // Verify boundary right at MAX_SAFE_INTEGER passes for settlements_sent & settlements_received
    const maxSafeSettlementBalances = calculateNetBalance(
      MEMBERS,
      [],
      [
        {
          id: 'max-set-ok',
          from_user_id: USER_B.user_id,
          to_user_id: USER_A.user_id,
          amount: Number.MAX_SAFE_INTEGER,
          status: 'active',
        },
      ],
    );
    expect(maxSafeSettlementBalances[0].settlements_received).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    expect(maxSafeSettlementBalances[1].settlements_sent).toBe(
      Number.MAX_SAFE_INTEGER,
    );
    assertZeroSumInvariant(maxSafeSettlementBalances);

    // 4. Overflow runningExpenseBalance in calculateExpenseContributions
    expect(() =>
      calculateExpenseContributions(MEMBERS, USER_A.user_id, [
        {
          id: 'ov-run-1',
          total_amount: bigHalf,
          expense_date: '2026-12-01',
          created_at: '2026-12-01T10:00:00Z',
          paid_by_user_id: USER_A.user_id,
          deleted_at: null,
          shares: [
            { user_id: USER_A.user_id, share_amount: 0 },
            { user_id: USER_B.user_id, share_amount: bigHalf },
          ],
        },
        {
          id: 'ov-run-2',
          total_amount: bigHalf,
          expense_date: '2026-12-02',
          created_at: '2026-12-02T10:00:00Z',
          paid_by_user_id: USER_A.user_id,
          deleted_at: null,
          shares: [
            { user_id: USER_A.user_id, share_amount: 0 },
            { user_id: USER_B.user_id, share_amount: bigHalf },
          ],
        },
      ]),
    ).toThrow(/running expense balance exceeds JavaScript safe integer/i);
  });
});
