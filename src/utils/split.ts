import type { SplitMode } from '@/types/database';

export interface ExpenseShareInput {
  user_id: string;
  share_amount: number;
}

/**
 * Validates custom split amounts against total expense amount.
 * Returns null if valid, or a user-facing Indonesian validation message.
 */
export function validateCustomShares(
  totalAmount: number,
  shareFirst: number,
  shareSecond: number,
): string | null {
  if (!Number.isSafeInteger(totalAmount) || totalAmount <= 0) {
    return 'Total pengeluaran harus berupa bilangan bulat lebih dari Rp0.';
  }
  if (!Number.isSafeInteger(shareFirst) || shareFirst < 0) {
    return 'Bagian anggota pertama tidak boleh negatif dan harus bilangan bulat.';
  }
  if (!Number.isSafeInteger(shareSecond) || shareSecond < 0) {
    return 'Bagian anggota kedua tidak boleh negatif dan harus bilangan bulat.';
  }
  if (BigInt(shareFirst) + BigInt(shareSecond) !== BigInt(totalAmount)) {
    return 'Total bagian kedua anggota harus sama persis dengan nominal pengeluaran.';
  }
  return null;
}

/**
 * Calculates deterministic expense shares for exactly two ordered workspace members.
 * For odd Rupiah equal splits, the first member (joined_at ASC, user_id ASC)
 * receives floor(total / 2) and the second member receives the remainder.
 */
export function calculateExpenseShares(
  totalAmount: number,
  splitMode: SplitMode,
  orderedMemberIds: readonly [string, string],
  customAmounts?: readonly [number, number],
): [ExpenseShareInput, ExpenseShareInput] {
  if (!Number.isSafeInteger(totalAmount) || totalAmount <= 0) {
    throw new Error('Total amount must be a positive integer');
  }

  const [firstMemberId, secondMemberId] = orderedMemberIds;
  if (!firstMemberId || !secondMemberId || firstMemberId === secondMemberId) {
    throw new Error('Exactly two distinct workspace members are required');
  }

  if (splitMode === 'equal') {
    const firstShare = Math.floor(totalAmount / 2);
    const secondShare = totalAmount - firstShare;
    return [
      { user_id: firstMemberId, share_amount: firstShare },
      { user_id: secondMemberId, share_amount: secondShare },
    ];
  }

  if (!customAmounts) {
    throw new Error('Custom split amounts are required');
  }

  const [firstCustom, secondCustom] = customAmounts;
  const error = validateCustomShares(totalAmount, firstCustom, secondCustom);
  if (error) {
    throw new Error(error);
  }

  return [
    { user_id: firstMemberId, share_amount: firstCustom },
    { user_id: secondMemberId, share_amount: secondCustom },
  ];
}
