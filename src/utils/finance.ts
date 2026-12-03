import type {
  MemberRole,
  SettlementStatus,
  SplitMode,
} from '@/types/database';
import type {
  BalanceDirectionStatus,
  BalanceSummary,
  ExpenseContributionItem,
  WorkspaceMemberBalance,
} from '@/types/domain';

/**
 * JavaScript safe integer bounds (±9,007,199,254,740,991 = ±(2^53 - 1)).
 * PostgreSQL BIGINT supports up to ±9,223,372,036,854,775,807 (±(2^63 - 1)).
 * Any monetary value or accumulated total outside JavaScript's safe integer range
 * is explicitly rejected rather than rounded into an imprecise floating-point number.
 */
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

export interface FinanceMemberInput {
  user_id: string;
  display_name: string;
  role: MemberRole;
  joined_at: string;
}

export interface FinanceShareInput {
  user_id: string;
  share_amount: number | bigint | string;
}

export interface FinanceExpenseInput {
  id: string;
  title?: string;
  total_amount: number | bigint | string;
  expense_date?: string;
  created_at?: string;
  paid_by_user_id: string;
  split_mode?: SplitMode;
  deleted_at: string | null;
  category?: { name: string; icon: string } | null;
  shares: readonly FinanceShareInput[];
}

export interface FinanceSettlementInput {
  id?: string;
  from_user_id: string;
  to_user_id: string;
  amount: number | bigint | string;
  status: SettlementStatus;
}

function compareStringsAsc(a: string, b: string): number {
  if (a < b) return -1;
  if (a > b) return 1;
  return 0;
}

function isExpenseSoftDeleted(expense: FinanceExpenseInput): boolean {
  if (expense.deleted_at === null) {
    return false;
  }

  if (typeof expense.deleted_at === 'string') {
    const trimmed = expense.deleted_at.trim();
    if (trimmed.length > 0 && !Number.isNaN(Date.parse(trimmed))) {
      return true;
    }
  }

  throw new Error(
    `Expense ${expense.id} has invalid deleted_at value (expected null or valid timestamp string)`,
  );
}

/**
 * Safely parses a numeric, bigint, or integer-string monetary value from PostgreSQL BIGINT
 * into a JavaScript safe integer, rejecting decimals, NaN, Infinity, or values exceeding
 * Number.MAX_SAFE_INTEGER / Number.MIN_SAFE_INTEGER. Normalizes -0 to 0.
 */
export function parseSafeBigIntAmount(
  value: unknown,
  fieldName = 'amount',
): number {
  if (typeof value === 'bigint') {
    if (value < MIN_SAFE_BIGINT || value > MAX_SAFE_BIGINT) {
      throw new Error(
        `${fieldName} exceeds JavaScript safe integer precision bounds`,
      );
    }
    const num = Number(value);
    return num === 0 ? 0 : num;
  }

  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value)) {
      throw new Error(`${fieldName} must be a finite safe integer in IDR`);
    }
    return value === 0 ? 0 : value;
  }

  if (typeof value === 'string') {
    const trimmed = value.trim();
    if (!/^-?[0-9]+$/.test(trimmed)) {
      throw new Error(`${fieldName} must be a whole integer string`);
    }
    const parsedBigInt = BigInt(trimmed);
    if (parsedBigInt < MIN_SAFE_BIGINT || parsedBigInt > MAX_SAFE_BIGINT) {
      throw new Error(
        `${fieldName} exceeds JavaScript safe integer precision bounds`,
      );
    }
    const num = Number(parsedBigInt);
    return num === 0 ? 0 : num;
  }

  throw new Error(`${fieldName} must be a valid integer`);
}

/**
 * Adds two safe integers using internal BigInt arithmetic and checks safe integer bounds.
 */
export function safeAdd(
  a: number,
  b: number,
  context = 'addition',
): number {
  const safeA = parseSafeBigIntAmount(a, `${context} operand A`);
  const safeB = parseSafeBigIntAmount(b, `${context} operand B`);
  return parseSafeBigIntAmount(BigInt(safeA) + BigInt(safeB), context);
}

/**
 * Subtracts two safe integers using internal BigInt arithmetic and checks safe integer bounds.
 */
export function safeSubtract(
  a: number,
  b: number,
  context = 'subtraction',
): number {
  const safeA = parseSafeBigIntAmount(a, `${context} operand A`);
  const safeB = parseSafeBigIntAmount(b, `${context} operand B`);
  return parseSafeBigIntAmount(BigInt(safeA) - BigInt(safeB), context);
}

/**
 * Deterministically orders the 2 workspace members: Owner first (when present),
 * matching PostgreSQL ORDER BY (role = 'owner' DESC, joined_at ASC, user_id ASC).
 * Accepts any valid 2-member composition ('owner' | 'member') with distinct user IDs.
 */
export function orderWorkspaceMembers<T extends FinanceMemberInput>(
  members: readonly T[],
): [T, T] {
  if (members.length !== 2) {
    throw new Error(
      `Workspace must have exactly 2 members (received ${members.length})`,
    );
  }

  const [m1, m2] = members;
  if (!m1.user_id || !m2.user_id || m1.user_id === m2.user_id) {
    throw new Error('Workspace must have 2 distinct member user IDs');
  }

  for (const member of members) {
    if (member.role !== 'owner' && member.role !== 'member') {
      throw new Error(`Invalid workspace member role: ${String(member.role)}`);
    }
  }

  const sorted = [...members].sort((a, b) => {
    const roleA = a.role === 'owner' ? 0 : 1;
    const roleB = b.role === 'owner' ? 0 : 1;
    if (roleA !== roleB) return roleA - roleB;

    const joinedCmp = compareStringsAsc(a.joined_at, b.joined_at);
    if (joinedCmp !== 0) return joinedCmp;

    return compareStringsAsc(a.user_id, b.user_id);
  });

  return [sorted[0], sorted[1]];
}

function getBalanceStatus(netBalance: number): BalanceDirectionStatus {
  if (netBalance > 0) return 'creditor';
  if (netBalance < 0) return 'debtor';
  return 'settled';
}

function validateAndExtractExpenseShares(
  expense: FinanceExpenseInput,
  memberIdSet: ReadonlySet<string>,
): { totalAmount: number; shareByUser: Map<string, number> } {
  const totalAmount = parseSafeBigIntAmount(
    expense.total_amount,
    'expense.total_amount',
  );
  if (totalAmount <= 0) {
    throw new Error('Active expense total_amount must be greater than zero');
  }

  if (!memberIdSet.has(expense.paid_by_user_id)) {
    throw new Error(
      `Expense ${expense.id} payer (${expense.paid_by_user_id}) is not a workspace member`,
    );
  }

  if (expense.shares.length !== 2) {
    throw new Error(
      `Active expense ${expense.id} must have exactly 2 shares (found ${expense.shares.length})`,
    );
  }

  const shareByUser = new Map<string, number>();
  let shareSum = 0;

  for (const share of expense.shares) {
    if (!share.user_id || !memberIdSet.has(share.user_id)) {
      throw new Error(
        `Expense share user (${share.user_id}) is not a workspace member`,
      );
    }
    if (shareByUser.has(share.user_id)) {
      throw new Error(
        `Duplicate expense share for user ${share.user_id} on expense ${expense.id}`,
      );
    }

    const shareAmount = parseSafeBigIntAmount(
      share.share_amount,
      'expense_share.share_amount',
    );
    if (shareAmount < 0) {
      throw new Error('Expense share_amount cannot be negative');
    }

    shareByUser.set(share.user_id, shareAmount);
    shareSum = safeAdd(shareSum, shareAmount, 'expense shares sum');
  }

  if (shareByUser.size !== 2) {
    throw new Error(
      `Expense ${expense.id} shares must cover both workspace members`,
    );
  }

  if (shareSum !== totalAmount) {
    throw new Error(
      `Expense ${expense.id} shares sum (${shareSum}) does not equal total_amount (${totalAmount})`,
    );
  }

  return { totalAmount, shareByUser };
}

/**
 * Calculates cumulative Net Balance for both workspace members from active expenses and settlements.
 * Formula: NetBalance(U) = TotalPaid(U) - TotalShares(U) + SettlementsSent(U) - SettlementsReceived(U)
 * Returns [ownerBalance, memberBalance] and enforces invariant NetBalance(Owner) + NetBalance(Member) === 0.
 */
export function calculateNetBalance(
  members: readonly FinanceMemberInput[],
  expenses: readonly FinanceExpenseInput[],
  settlements: readonly FinanceSettlementInput[],
): [WorkspaceMemberBalance, WorkspaceMemberBalance] {
  const [owner, member] = orderWorkspaceMembers(members);
  const memberIds = [owner.user_id, member.user_id] as const;
  const memberIdSet = new Set<string>(memberIds);

  const acc = new Map<
    string,
    {
      totalPaid: bigint;
      totalShares: bigint;
      settlementsSent: bigint;
      settlementsReceived: bigint;
    }
  >();

  for (const id of memberIds) {
    acc.set(id, {
      totalPaid: 0n,
      totalShares: 0n,
      settlementsSent: 0n,
      settlementsReceived: 0n,
    });
  }

  const seenExpenseIds = new Set<string>();
  for (const expense of expenses) {
    if (!expense.id || typeof expense.id !== 'string') {
      throw new Error('Expense must have a valid id');
    }
    if (seenExpenseIds.has(expense.id)) {
      throw new Error(`Duplicate expense ID detected: ${expense.id}`);
    }
    seenExpenseIds.add(expense.id);

    if (isExpenseSoftDeleted(expense)) {
      continue;
    }

    const { totalAmount, shareByUser } = validateAndExtractExpenseShares(
      expense,
      memberIdSet,
    );

    const payerAcc = acc.get(expense.paid_by_user_id)!;
    payerAcc.totalPaid += BigInt(totalAmount);
    parseSafeBigIntAmount(payerAcc.totalPaid, 'total_paid');

    for (const [uid, shareAmount] of shareByUser.entries()) {
      const userAcc = acc.get(uid)!;
      userAcc.totalShares += BigInt(shareAmount);
      parseSafeBigIntAmount(userAcc.totalShares, 'total_shares');
    }
  }

  const seenSettlementIds = new Set<string>();
  for (const settlement of settlements) {
    if (settlement.id !== undefined) {
      if (!settlement.id || typeof settlement.id !== 'string') {
        throw new Error('Settlement id must be a non-empty string');
      }
      if (seenSettlementIds.has(settlement.id)) {
        throw new Error(`Duplicate settlement ID detected: ${settlement.id}`);
      }
      seenSettlementIds.add(settlement.id);
    }

    if (settlement.status !== 'active') {
      continue;
    }

    if (
      !memberIdSet.has(settlement.from_user_id) ||
      !memberIdSet.has(settlement.to_user_id)
    ) {
      throw new Error('Settlement parties must be active workspace members');
    }
    if (settlement.from_user_id === settlement.to_user_id) {
      throw new Error('Settlement sender and receiver must be distinct');
    }

    const amount = parseSafeBigIntAmount(settlement.amount, 'settlement.amount');
    if (amount <= 0) {
      throw new Error('Active settlement amount must be greater than zero');
    }

    const senderAcc = acc.get(settlement.from_user_id)!;
    senderAcc.settlementsSent += BigInt(amount);
    parseSafeBigIntAmount(senderAcc.settlementsSent, 'settlements_sent');

    const receiverAcc = acc.get(settlement.to_user_id)!;
    receiverAcc.settlementsReceived += BigInt(amount);
    parseSafeBigIntAmount(
      receiverAcc.settlementsReceived,
      'settlements_received',
    );
  }

  const buildMemberBalance = (
    m: FinanceMemberInput,
  ): WorkspaceMemberBalance => {
    const raw = acc.get(m.user_id)!;
    const totalPaid = parseSafeBigIntAmount(raw.totalPaid, 'total_paid');
    const totalShares = parseSafeBigIntAmount(raw.totalShares, 'total_shares');
    const settlementsSent = parseSafeBigIntAmount(
      raw.settlementsSent,
      'settlements_sent',
    );
    const settlementsReceived = parseSafeBigIntAmount(
      raw.settlementsReceived,
      'settlements_received',
    );

    const netBalanceBigInt =
      raw.totalPaid -
      raw.totalShares +
      raw.settlementsSent -
      raw.settlementsReceived;
    const netBalance = parseSafeBigIntAmount(netBalanceBigInt, 'net_balance');

    return {
      user_id: m.user_id,
      display_name: m.display_name,
      role: m.role,
      total_paid: totalPaid,
      total_shares: totalShares,
      settlements_sent: settlementsSent,
      settlements_received: settlementsReceived,
      net_balance: netBalance,
      balance_status: getBalanceStatus(netBalance),
    };
  };

  const ownerBalance = buildMemberBalance(owner);
  const memberBalance = buildMemberBalance(member);

  const invariantSum = safeAdd(
    ownerBalance.net_balance,
    memberBalance.net_balance,
    'net balance invariant',
  );

  if (invariantSum !== 0) {
    throw new Error(
      `Net Balance invariant violated: Owner (${ownerBalance.net_balance}) + Member (${memberBalance.net_balance}) = ${invariantSum}`,
    );
  }

  return [ownerBalance, memberBalance];
}

/**
 * Returns the non-negative remaining debt magnitude from a signed Net Balance.
 */
export function calculateRemainingDebt(netBalance: number): number {
  const safeBalance = parseSafeBigIntAmount(netBalance, 'net_balance');
  if (safeBalance < 0) {
    return parseSafeBigIntAmount(-BigInt(safeBalance), 'remaining_debt');
  }
  return safeBalance;
}

/**
 * Builds the user-facing Dashboard / Split Bill balance summary using user_id lookup.
 */
export function getBalanceSummary(
  currentUserId: string,
  balances: readonly WorkspaceMemberBalance[],
): BalanceSummary {
  if (balances.length !== 2) {
    throw new Error('Exactly two member balances are required');
  }

  if (
    !balances[0].user_id ||
    !balances[1].user_id ||
    balances[0].user_id === balances[1].user_id
  ) {
    throw new Error('Member balances must belong to two distinct user IDs');
  }

  const currentUserRow = balances.find((b) => b.user_id === currentUserId);
  const partnerRow = balances.find((b) => b.user_id !== currentUserId);

  if (!currentUserRow || !partnerRow) {
    throw new Error('Current user does not belong to the workspace balances');
  }

  const invariantSum = safeAdd(
    currentUserRow.net_balance,
    partnerRow.net_balance,
    'balance summary invariant',
  );
  if (invariantSum !== 0) {
    throw new Error('Net Balance invariant violated in summary');
  }

  const currentBalance = currentUserRow.net_balance;
  const partnerBalance = partnerRow.net_balance;
  const amount = calculateRemainingDebt(currentBalance);
  const partnerName = partnerRow.display_name;

  if (currentBalance > 0) {
    return {
      status: 'YOU_ARE_OWED',
      amount,
      currentUserBalance: currentBalance,
      partnerBalance,
      headline: 'YOU ARE OWED',
      description: `${partnerName} needs to pay you.`,
    };
  }

  if (currentBalance < 0) {
    return {
      status: 'YOU_OWE',
      amount,
      currentUserBalance: currentBalance,
      partnerBalance,
      headline: 'YOU OWE',
      description: `You need to pay ${partnerName}.`,
    };
  }

  return {
    status: 'ALL_SET',
    amount: 0,
    currentUserBalance: 0,
    partnerBalance: 0,
    headline: 'ALL SET',
    description: `You and ${partnerName} are financially balanced.`,
  };
}

/**
 * Pure validation helper for settlement amounts & direction against live balances.
 * Enforces 2 distinct workspace members, zero-sum Net Balance invariant,
 * safe positive integer amount, debtor->creditor direction, and remaining debt cap.
 * Returns null if valid, or a clear validation error message.
 */
export function validateSettlement(
  amount: unknown,
  fromUserId: string,
  toUserId: string,
  balances: readonly WorkspaceMemberBalance[],
): string | null {
  if (balances.length !== 2) {
    return 'Workspace harus memiliki tepat 2 anggota.';
  }

  const [b1, b2] = balances;
  if (!b1.user_id || !b2.user_id || b1.user_id === b2.user_id) {
    return 'Data saldo anggota workspace tidak valid atau duplikat.';
  }

  let invariantSum: number;
  try {
    invariantSum = safeAdd(
      b1.net_balance,
      b2.net_balance,
      'validateSettlement invariant',
    );
  } catch {
    return 'Data saldo workspace tidak valid atau melampaui batas presisi.';
  }

  if (invariantSum !== 0) {
    return 'Invariant saldo workspace tidak valid (jumlah saldo harus nol).';
  }

  let parsedAmount: number;
  try {
    parsedAmount = parseSafeBigIntAmount(amount, 'settlement amount');
  } catch {
    return 'Nominal settlement harus berupa bilangan bulat Rupiah yang aman.';
  }

  if (parsedAmount <= 0) {
    return 'Nominal settlement harus lebih besar dari Rp0.';
  }

  if (!fromUserId || !toUserId || fromUserId === toUserId) {
    return 'Pengirim dan penerima settlement harus anggota yang berbeda.';
  }

  const sender = balances.find((b) => b.user_id === fromUserId);
  const receiver = balances.find((b) => b.user_id === toUserId);

  if (!sender || !receiver) {
    return 'Pengirim dan penerima harus merupakan anggota workspace.';
  }

  if (sender.net_balance >= 0) {
    return 'Pembayar settlement harus merupakan pihak yang sedang memiliki kewajiban membayar.';
  }

  if (receiver.net_balance <= 0) {
    return 'Penerima settlement harus merupakan pihak yang berhak menerima.';
  }

  const outstandingDebt = calculateRemainingDebt(sender.net_balance);
  if (parsedAmount > outstandingDebt) {
    return 'Nominal settlement tidak boleh melebihi utang berjalan.';
  }

  return null;
}

/**
 * Computes deterministic chronological expense contribution timeline
 * sorted by expense_date ASC, created_at ASC, id ASC (ASCII/code-unit order matching PostgreSQL).
 * Note: Running balance reflects cumulative active expenses only, distinct from final Net Balance
 * when active settlements exist.
 */
export function calculateExpenseContributions(
  members: readonly FinanceMemberInput[],
  currentUserId: string,
  expenses: readonly FinanceExpenseInput[],
): { items: ExpenseContributionItem[]; totalExpenseNetForCurrentUser: number } {
  const [owner, member] = orderWorkspaceMembers(members);
  const memberIds = [owner.user_id, member.user_id] as const;
  const memberIdSet = new Set<string>(memberIds);

  if (!memberIdSet.has(currentUserId)) {
    throw new Error('Current user is not an active member of this workspace');
  }

  const nameMap = new Map<string, string>([
    [owner.user_id, owner.display_name],
    [member.user_id, member.display_name],
  ]);

  const seenExpenseIds = new Set<string>();
  const activeExpenses: FinanceExpenseInput[] = [];

  for (const expense of expenses) {
    if (!expense.id || typeof expense.id !== 'string') {
      throw new Error('Expense must have a valid id');
    }
    if (seenExpenseIds.has(expense.id)) {
      throw new Error(`Duplicate expense ID detected: ${expense.id}`);
    }
    seenExpenseIds.add(expense.id);

    if (!isExpenseSoftDeleted(expense)) {
      activeExpenses.push(expense);
    }
  }

  activeExpenses.sort((a, b) => {
    const dateCmp = compareStringsAsc(a.expense_date ?? '', b.expense_date ?? '');
    if (dateCmp !== 0) return dateCmp;

    const createdCmp = compareStringsAsc(a.created_at ?? '', b.created_at ?? '');
    if (createdCmp !== 0) return createdCmp;

    return compareStringsAsc(a.id, b.id);
  });

  let runningBalance = 0;
  const items: ExpenseContributionItem[] = [];

  for (const expense of activeExpenses) {
    const { totalAmount, shareByUser } = validateAndExtractExpenseShares(
      expense,
      memberIdSet,
    );

    const shareOwner = shareByUser.get(owner.user_id)!;
    const shareMember = shareByUser.get(member.user_id)!;
    const currentUserShare = shareByUser.get(currentUserId)!;
    const paidByCurrentUser = expense.paid_by_user_id === currentUserId;

    const effectOnCurrentUser = safeSubtract(
      paidByCurrentUser ? totalAmount : 0,
      currentUserShare,
      'expense contribution effect',
    );

    runningBalance = safeAdd(
      runningBalance,
      effectOnCurrentUser,
      'running expense balance',
    );

    items.push({
      expenseId: expense.id,
      title: expense.title ?? '',
      expenseDate: expense.expense_date ?? '',
      createdAt: expense.created_at ?? '',
      totalAmount,
      splitMode: expense.split_mode ?? 'equal',
      categoryName: expense.category?.name ?? 'Tanpa Kategori',
      categoryIcon: expense.category?.icon ?? 'tag',
      paidByUserId: expense.paid_by_user_id,
      paidByName: nameMap.get(expense.paid_by_user_id) ?? 'Anggota',
      shareOwner,
      shareMember,
      effectOnCurrentUser,
      runningExpenseBalance: runningBalance,
    });
  }

  return {
    items,
    totalExpenseNetForCurrentUser: runningBalance,
  };
}
