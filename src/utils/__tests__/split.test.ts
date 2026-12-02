import { describe, expect, it } from 'vitest';
import {
  formatIDR,
  formatIDRInputDigits,
  parseIDRInput,
} from '../currency';
import { formatExpenseDate } from '../date';
import { calculateExpenseShares, validateCustomShares } from '../split';

describe('Currency & Date Utilities', () => {
  it('formats IDR integers without decimals', () => {
    expect(formatIDR(100000)).toBe('Rp100.000');
    expect(formatIDR(0)).toBe('Rp0');
    expect(formatIDR(-30000)).toBe('-Rp30.000');
  });

  it('parses formatted IDR strings into whole integers', () => {
    expect(parseIDRInput('100.000')).toBe(100000);
    expect(parseIDRInput('Rp 45.501')).toBe(45501);
    expect(parseIDRInput('0')).toBe(0);
    expect(parseIDRInput('')).toBeNull();
    expect(formatIDRInputDigits('100001')).toBe('100.001');
  });

  it('formats YYYY-MM-DD calendar date without timezone shifting', () => {
    expect(formatExpenseDate('2026-01-31')).toBe('31 Jan 2026');
    expect(formatExpenseDate('2026-12-01')).toBe('01 Des 2026');
  });
});

describe('Expense Split Utilities', () => {
  const members: readonly [string, string] = ['user-a', 'user-b'];

  it('calculates equal split 50:50 for even amount', () => {
    const shares = calculateExpenseShares(100000, 'equal', members);
    expect(shares).toEqual([
      { user_id: 'user-a', share_amount: 50000 },
      { user_id: 'user-b', share_amount: 50000 },
    ]);
    expect(shares[0].share_amount + shares[1].share_amount).toBe(100000);
  });

  it('handles odd Rupiah amounts deterministically (floor to first, remainder to second)', () => {
    const shares100001 = calculateExpenseShares(100001, 'equal', members);
    expect(shares100001).toEqual([
      { user_id: 'user-a', share_amount: 50000 },
      { user_id: 'user-b', share_amount: 50001 },
    ]);
    expect(shares100001[0].share_amount + shares100001[1].share_amount).toBe(
      100001,
    );

    const shares1 = calculateExpenseShares(1, 'equal', members);
    expect(shares1).toEqual([
      { user_id: 'user-a', share_amount: 0 },
      { user_id: 'user-b', share_amount: 1 },
    ]);
  });

  it('calculates valid custom split', () => {
    const shares = calculateExpenseShares(
      100000,
      'custom',
      members,
      [70000, 30000],
    );
    expect(shares).toEqual([
      { user_id: 'user-a', share_amount: 70000 },
      { user_id: 'user-b', share_amount: 30000 },
    ]);
  });

  it('rejects custom split when sum does not match total or values are negative', () => {
    expect(validateCustomShares(100000, 70000, 20000)).not.toBeNull();
    expect(validateCustomShares(100000, -1, 100001)).not.toBeNull();
    expect(() =>
      calculateExpenseShares(100000, 'custom', members, [60000, 30000]),
    ).toThrow();
  });
});
