import type {
  CategoryRow,
  ExpenseRow,
  ExpenseShareRow,
  MemberRole,
  SettlementStatus,
  SharedSpaceRow,
  SplitMode,
} from './database';

export interface WorkspaceMember {
  id: string;
  space_id: string;
  user_id: string;
  role: MemberRole;
  joined_at: string;
  display_name: string;
}

export interface WorkspaceContextData {
  space: SharedSpaceRow;
  members: WorkspaceMember[];
  currentUserMember: WorkspaceMember;
  partnerMember: WorkspaceMember | null;
  isReady: boolean;
}

export type InvitationPreviewStatus =
  | 'valid'
  | 'expired'
  | 'used'
  | 'workspace_full'
  | 'invalid';

export interface InvitationPreview {
  status: InvitationPreviewStatus;
  space_name: string | null;
  owner_display_name: string | null;
  expires_at: string | null;
  requires_email_match: boolean;
}

export interface CreatedInvitation {
  invitation_id: string;
  raw_token: string;
  expires_at: string;
  invited_email: string | null;
}

export interface ExpenseWithDetails extends ExpenseRow {
  category: CategoryRow | null;
  shares: ExpenseShareRow[];
}

export interface ExpenseSharePayload {
  user_id: string;
  share_amount: number;
}

export interface CreateExpenseInput {
  space_id: string;
  title: string;
  total_amount: number;
  expense_date: string;
  category_id: string;
  paid_by_user_id: string;
  split_mode: SplitMode;
  note?: string | null;
  shares?: ExpenseSharePayload[] | null;
}

export interface UpdateExpenseInput {
  expense_id: string;
  title: string;
  total_amount: number;
  expense_date: string;
  category_id: string;
  paid_by_user_id: string;
  split_mode: SplitMode;
  note?: string | null;
  shares?: ExpenseSharePayload[] | null;
}

export type BalanceDirectionStatus = 'creditor' | 'debtor' | 'settled';
export type BalanceSummaryStatus = 'YOU_OWE' | 'YOU_ARE_OWED' | 'ALL_SET';
export type RealtimeConnectionStatus =
  | 'IDLE'
  | 'CONNECTING'
  | 'SUBSCRIBED'
  | 'CHANNEL_ERROR'
  | 'TIMED_OUT'
  | 'CLOSED';

export interface WorkspaceMemberBalance {
  user_id: string;
  display_name: string;
  role: MemberRole;
  total_paid: number;
  total_shares: number;
  settlements_sent: number;
  settlements_received: number;
  net_balance: number;
  balance_status: BalanceDirectionStatus;
}

export interface BalanceSummary {
  status: BalanceSummaryStatus;
  amount: number;
  currentUserBalance: number;
  partnerBalance: number;
  headline: string;
  description: string;
}

export interface ExpenseContributionItem {
  expenseId: string;
  title: string;
  expenseDate: string;
  createdAt: string;
  totalAmount: number;
  splitMode: SplitMode;
  categoryName: string;
  categoryIcon: string;
  paidByUserId: string;
  paidByName: string;
  shareOwner: number;
  shareMember: number;
  effectOnCurrentUser: number;
  runningExpenseBalance: number;
}

export interface CreateSettlementInput {
  space_id: string;
  from_user_id: string;
  to_user_id: string;
  amount: number;
  client_request_id: string;
  settled_at?: string | null;
  note?: string | null;
}

export interface ReverseSettlementInput {
  settlement_id: string;
  reason: string;
}

export type MonthlyReportTrendPeriod = 6 | 12;

export interface MonthlyExpenseOverview {
  year: number;
  month: number;
  yearMonth: string;
  totalExpense: number;
  transactionCount: number;
  previousTotalExpense: number;
  previousTransactionCount: number;
  amountChange: number;
  percentageChange: number | null;
}

export interface MonthlyCategoryBreakdownItem {
  categoryId: string;
  categoryName: string;
  categoryIcon: string;
  totalAmount: number;
  transactionCount: number;
  percentage: number;
}

export interface MonthlyMemberSpendingItem {
  userId: string;
  displayName: string;
  role: MemberRole;
  totalPaid: number;
  paidCount: number;
  totalShare: number;
  contributionPercentage: number;
}

export interface MonthlyTrendItem {
  yearMonth: string;
  label: string;
  totalExpense: number;
  transactionCount: number;
  amountChangeFromPrev: number | null;
  percentageChangeFromPrev: number | null;
}

export interface MonthlySettlementSummary {
  activeTotal: number;
  activeCount: number;
  reversedTotal: number;
  reversedCount: number;
  periodEndActiveTotal: number;
  periodEndActiveCount: number;
}

export interface MonthlySettlementHistoryItem {
  id: string;
  fromUserId: string;
  fromDisplayName: string;
  toUserId: string;
  toDisplayName: string;
  amount: number;
  settledAt: string;
  note: string | null;
  status: SettlementStatus;
  reversedAt: string | null;
  reversedBy: string | null;
  reversalReason: string | null;
}

export interface MonthlyReportData {
  overview: MonthlyExpenseOverview;
  categories: MonthlyCategoryBreakdownItem[];
  members: MonthlyMemberSpendingItem[];
  trend: MonthlyTrendItem[];
  settlementSummary: MonthlySettlementSummary;
  settlements: MonthlySettlementHistoryItem[];
}
