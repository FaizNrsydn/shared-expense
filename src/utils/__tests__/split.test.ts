import { describe, expect, it } from 'vitest';
import {
  formatIDR,
  formatIDRInputDigits,
  parseIDRInput,
} from '../currency';
import { formatExpenseDate } from '../date';
import { calculateExpenseShares, validateCustomShares } from '../split';

describe('Currency & Date Utilities', () => {
  it('formats IDR integers without decimals including MAX_SAFE_INTEGER and bigint beyond MAX_SAFE_INTEGER', () => {
    expect(formatIDR(100000)).toBe('Rp100.000');
    expect(formatIDR(0)).toBe('Rp0');
    expect(formatIDR(-30000)).toBe('-Rp30.000');
    expect(formatIDR(9_007_199_254_740_991)).toBe('Rp9.007.199.254.740.991');
    expect(formatIDR(18_014_398_509_481_981n)).toBe(
      'Rp18.014.398.509.481.981',
    );
    expect(formatIDR(-18_014_398_509_481_981n)).toBe(
      '-Rp18.014.398.509.481.981',
    );
    expect(formatIDR(0n)).toBe('Rp0');
  });

  it('parses formatted IDR strings into whole safe integers and rejects unsafe overflow', () => {
    expect(parseIDRInput('100.000')).toBe(100000);
    expect(parseIDRInput('Rp 45.501')).toBe(45501);
    expect(parseIDRInput('0')).toBe(0);
    expect(parseIDRInput('')).toBeNull();
    expect(parseIDRInput('9.007.199.254.740.991')).toBe(9_007_199_254_740_991);
    expect(parseIDRInput('9007199254740992')).toBeNull();
    expect(formatIDRInputDigits('100001')).toBe('100.001');
    expect(formatIDRInputDigits('9007199254740991')).toBe('9.007.199.254.740.991');
  });

  it('formats YYYY-MM-DD calendar date without timezone shifting', () => {
    expect(formatExpenseDate('2026-01-31')).toBe('31 Jan 2026');
    expect(formatExpenseDate('2026-12-01')).toBe('01 Des 2026');
  });
});

describe('Expense Split Utilities', () => {
  const members: readonly [string, string] = ['user-a', 'user-b'];

  it('calculates equal split 50:50 for even amounts (100.000 and 35.000)', () => {
    const shares = calculateExpenseShares(100000, 'equal', members);
    expect(shares).toEqual([
      { user_id: 'user-a', share_amount: 50000 },
      { user_id: 'user-b', share_amount: 50000 },
    ]);
    expect(shares[0].share_amount + shares[1].share_amount).toBe(100000);

    const shares35k = calculateExpenseShares(35000, 'equal', members);
    expect(shares35k).toEqual([
      { user_id: 'user-a', share_amount: 17500 },
      { user_id: 'user-b', share_amount: 17500 },
    ]);
    expect(shares35k[0].share_amount + shares35k[1].share_amount).toBe(35000);
  });

  it('handles odd Rupiah amounts deterministically including 99.999 and MAX_SAFE_INTEGER', () => {
    const shares99999 = calculateExpenseShares(99999, 'equal', members);
    expect(shares99999).toEqual([
      { user_id: 'user-a', share_amount: 49999 },
      { user_id: 'user-b', share_amount: 50000 },
    ]);
    expect(shares99999[0].share_amount + shares99999[1].share_amount).toBe(99999);

    const shares100001 = calculateExpenseShares(100001, 'equal', members);
    expect(shares100001).toEqual([
      { user_id: 'user-a', share_amount: 50000 },
      { user_id: 'user-b', share_amount: 50001 },
    ]);
    expect(shares100001[0].share_amount + shares100001[1].share_amount).toBe(
      100001,
    );

    const sharesMax = calculateExpenseShares(9_007_199_254_740_991, 'equal', members);
    expect(sharesMax).toEqual([
      { user_id: 'user-a', share_amount: 4_503_599_627_370_495 },
      { user_id: 'user-b', share_amount: 4_503_599_627_370_496 },
    ]);
    expect(sharesMax[0].share_amount + sharesMax[1].share_amount).toBe(
      9_007_199_254_740_991,
    );

    const shares1 = calculateExpenseShares(1, 'equal', members);
    expect(shares1).toEqual([
      { user_id: 'user-a', share_amount: 0 },
      { user_id: 'user-b', share_amount: 1 },
    ]);
  });

  it('calculates valid custom split including zero-share edge case', () => {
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

    const zeroFirst = calculateExpenseShares(
      100000,
      'custom',
      members,
      [0, 100000],
    );
    expect(zeroFirst).toEqual([
      { user_id: 'user-a', share_amount: 0 },
      { user_id: 'user-b', share_amount: 100000 },
    ]);
  });

  it('rejects custom split when sum is under/over total, values are negative, or amounts are unsafe', () => {
    expect(validateCustomShares(100000, 70000, 20000)).not.toBeNull();
    expect(validateCustomShares(100000, 70000, 40000)).not.toBeNull();
    expect(validateCustomShares(100000, -1, 100001)).not.toBeNull();
    expect(validateCustomShares(9_007_199_254_740_992, 0, 9_007_199_254_740_992)).not.toBeNull();
    expect(validateCustomShares(9_007_199_254_740_991, 9_007_199_254_740_991, 1)).not.toBeNull();
    expect(() =>
      calculateExpenseShares(100000, 'custom', members, [60000, 30000]),
    ).toThrow();
    expect(() =>
      calculateExpenseShares(100000, 'custom', members, [60000, 50000]),
    ).toThrow();
  });
});
