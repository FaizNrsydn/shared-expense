-- 0002_rls_policies.sql
-- Shared Expense MVP: Explicit table/column privileges, membership helpers, and RLS policies

-- 1. Enable RLS (standard ENABLE ROW LEVEL SECURITY on all private tables)
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.shared_spaces ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.space_members ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.space_invitations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expense_shares ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.settlements ENABLE ROW LEVEL SECURITY;

-- 2. Revoke privileges explicitly per Shared Expense table (no blanket schema revoke)
REVOKE ALL ON
  public.profiles,
  public.shared_spaces,
  public.space_members,
  public.space_invitations,
  public.categories,
  public.expenses,
  public.expense_shares,
  public.settlements
FROM PUBLIC, anon, authenticated;

-- 3. Grant scoped SELECT and column-level UPDATE privileges to authenticated role
GRANT SELECT ON
  public.profiles,
  public.shared_spaces,
  public.space_members,
  public.categories,
  public.expenses,
  public.expense_shares,
  public.settlements
TO authenticated;

GRANT SELECT (
  id,
  space_id,
  invited_email,
  expires_at,
  accepted_at,
  accepted_by,
  created_by,
  created_at
) ON public.space_invitations TO authenticated;

GRANT UPDATE (display_name) ON public.profiles TO authenticated;

-- 4. Membership helper functions (SECURITY DEFINER, search_path = '', schema-qualified)
CREATE OR REPLACE FUNCTION public.is_space_member(p_space_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
        FROM public.space_members sm
       WHERE sm.space_id = p_space_id
         AND sm.user_id = auth.uid()
    );
$$;

REVOKE ALL ON FUNCTION public.is_space_member(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_space_member(UUID) TO authenticated;

CREATE OR REPLACE FUNCTION public.shares_space_with_user(p_target_user_id UUID)
RETURNS BOOLEAN
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT auth.uid() IS NOT NULL
    AND EXISTS (
      SELECT 1
        FROM public.space_members sm_me
        JOIN public.space_members sm_other
          ON sm_other.space_id = sm_me.space_id
       WHERE sm_me.user_id = auth.uid()
         AND sm_other.user_id = p_target_user_id
    );
$$;

REVOKE ALL ON FUNCTION public.shares_space_with_user(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.shares_space_with_user(UUID) TO authenticated;

-- 5. RLS Policies
-- profiles
CREATE POLICY profiles_select_self_or_partner
  ON public.profiles
  FOR SELECT
  TO authenticated
  USING (
    id = auth.uid()
    OR public.shares_space_with_user(id)
  );

CREATE POLICY profiles_update_self
  ON public.profiles
  FOR UPDATE
  TO authenticated
  USING (id = auth.uid())
  WITH CHECK (id = auth.uid());

-- shared_spaces
CREATE POLICY shared_spaces_select_member
  ON public.shared_spaces
  FOR SELECT
  TO authenticated
  USING (public.is_space_member(id));

-- space_members
CREATE POLICY space_members_select_member
  ON public.space_members
  FOR SELECT
  TO authenticated
  USING (public.is_space_member(space_id));

-- space_invitations
CREATE POLICY space_invitations_select_member
  ON public.space_invitations
  FOR SELECT
  TO authenticated
  USING (public.is_space_member(space_id));

-- categories
CREATE POLICY categories_select_member
  ON public.categories
  FOR SELECT
  TO authenticated
  USING (public.is_space_member(space_id));

-- expenses
CREATE POLICY expenses_select_member
  ON public.expenses
  FOR SELECT
  TO authenticated
  USING (public.is_space_member(space_id));

-- expense_shares (relational check via expenses -> space_id, acyclic)
CREATE POLICY expense_shares_select_member
  ON public.expense_shares
  FOR SELECT
  TO authenticated
  USING (
    EXISTS (
      SELECT 1
        FROM public.expenses e
       WHERE e.id = expense_shares.expense_id
         AND public.is_space_member(e.space_id)
    )
  );

-- settlements
CREATE POLICY settlements_select_member
  ON public.settlements
  FOR SELECT
  TO authenticated
  USING (public.is_space_member(space_id));
