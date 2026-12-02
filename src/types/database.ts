export type MemberRole = 'owner' | 'member';
export type SplitMode = 'equal' | 'custom';
export type SettlementStatus = 'active' | 'reversed';

export interface ProfileRow {
  id: string;
  display_name: string;
  created_at: string;
  updated_at: string;
}

export interface SharedSpaceRow {
  id: string;
  name: string;
  currency: 'IDR';
  created_by: string;
  created_at: string;
}

export interface SpaceMemberRow {
  id: string;
  space_id: string;
  user_id: string;
  role: MemberRole;
  joined_at: string;
}

export interface SpaceInvitationRow {
  id: string;
  space_id: string;
  invited_email: string | null;
  expires_at: string;
  accepted_at: string | null;
  accepted_by: string | null;
  created_by: string;
  created_at: string;
}

export interface CategoryRow {
  id: string;
  space_id: string;
  name: string;
  icon: string;
  is_active: boolean;
  created_at: string;
}

export interface ExpenseRow {
  id: string;
  space_id: string;
  title: string;
  total_amount: number;
  expense_date: string;
  category_id: string;
  paid_by_user_id: string;
  split_mode: SplitMode;
  note: string | null;
  created_by: string;
  updated_by: string;
  created_at: string;
  updated_at: string;
  deleted_at: string | null;
}

export interface ExpenseShareRow {
  id: string;
  expense_id: string;
  user_id: string;
  share_amount: number;
}

export interface SettlementRow {
  id: string;
  space_id: string;
  from_user_id: string;
  to_user_id: string;
  amount: number;
  settled_at: string;
  note: string | null;
  status: SettlementStatus;
  client_request_id: string;
  created_by: string;
  created_at: string;
  reversed_at: string | null;
  reversed_by: string | null;
  reversal_reason: string | null;
}
