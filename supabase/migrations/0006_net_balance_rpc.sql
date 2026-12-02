-- 0006_net_balance_rpc.sql
-- Shared Expense MVP (Phase 3): Read-only Net Balance Calculation RPC & Realtime publication for expenses

CREATE OR REPLACE FUNCTION public.get_workspace_balance(p_space_id UUID)
RETURNS TABLE (
  user_id UUID,
  display_name VARCHAR(100),
  role VARCHAR(16),
  total_paid BIGINT,
  total_shares BIGINT,
  settlements_sent BIGINT,
  settlements_received BIGINT,
  net_balance BIGINT,
  balance_status TEXT
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_caller_id UUID := auth.uid();
  v_min_bigint CONSTANT NUMERIC := -9223372036854775808::NUMERIC;
  v_max_bigint CONSTANT NUMERIC :=  9223372036854775807::NUMERIC;
  v_rec RECORD;
  v_net_num NUMERIC;
  v_member_count INTEGER := 0;
  v_sum_net_num NUMERIC := 0;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_space_id IS NULL THEN
    RAISE EXCEPTION 'Workspace ID is required';
  END IF;

  IF NOT public.is_space_member(p_space_id) THEN
    RAISE EXCEPTION 'Access denied: user is not a member of this workspace';
  END IF;

  FOR v_rec IN
    WITH members AS (
      SELECT sm.user_id,
             p.display_name,
             sm.role,
             sm.joined_at
        FROM public.space_members sm
        JOIN public.profiles p ON p.id = sm.user_id
       WHERE sm.space_id = p_space_id
    ),
    paid_agg AS (
      SELECT e.paid_by_user_id AS user_id,
             COALESCE(SUM(e.total_amount), 0)::NUMERIC AS total_paid_num
        FROM public.expenses e
       WHERE e.space_id = p_space_id
         AND e.deleted_at IS NULL
       GROUP BY e.paid_by_user_id
    ),
    share_agg AS (
      SELECT es.user_id,
             COALESCE(SUM(es.share_amount), 0)::NUMERIC AS total_shares_num
        FROM public.expense_shares es
        JOIN public.expenses e ON e.id = es.expense_id
       WHERE e.space_id = p_space_id
         AND e.deleted_at IS NULL
       GROUP BY es.user_id
    ),
    sent_agg AS (
      SELECT s.from_user_id AS user_id,
             COALESCE(SUM(s.amount), 0)::NUMERIC AS settlements_sent_num
        FROM public.settlements s
       WHERE s.space_id = p_space_id
         AND s.status = 'active'
       GROUP BY s.from_user_id
    ),
    recv_agg AS (
      SELECT s.to_user_id AS user_id,
             COALESCE(SUM(s.amount), 0)::NUMERIC AS settlements_received_num
        FROM public.settlements s
       WHERE s.space_id = p_space_id
         AND s.status = 'active'
       GROUP BY s.to_user_id
    )
    SELECT m.user_id,
           m.display_name,
           m.role,
           COALESCE(pa.total_paid_num, 0::NUMERIC) AS total_paid_num,
           COALESCE(sa.total_shares_num, 0::NUMERIC) AS total_shares_num,
           COALESCE(snt.settlements_sent_num, 0::NUMERIC) AS settlements_sent_num,
           COALESCE(rcv.settlements_received_num, 0::NUMERIC) AS settlements_received_num
      FROM members m
      LEFT JOIN paid_agg pa ON pa.user_id = m.user_id
      LEFT JOIN share_agg sa ON sa.user_id = m.user_id
      LEFT JOIN sent_agg snt ON snt.user_id = m.user_id
      LEFT JOIN recv_agg rcv ON rcv.user_id = m.user_id
     ORDER BY
       CASE WHEN m.role = 'owner' THEN 0 ELSE 1 END ASC,
       m.joined_at ASC,
       m.user_id ASC
  LOOP
    v_member_count := v_member_count + 1;

    -- Perform Net Balance arithmetic in NUMERIC before validating BIGINT range
    v_net_num := v_rec.total_paid_num
               - v_rec.total_shares_num
               + v_rec.settlements_sent_num
               - v_rec.settlements_received_num;

    IF v_rec.total_paid_num < v_min_bigint OR v_rec.total_paid_num > v_max_bigint
       OR v_rec.total_shares_num < v_min_bigint OR v_rec.total_shares_num > v_max_bigint
       OR v_rec.settlements_sent_num < v_min_bigint OR v_rec.settlements_sent_num > v_max_bigint
       OR v_rec.settlements_received_num < v_min_bigint OR v_rec.settlements_received_num > v_max_bigint
       OR v_net_num < v_min_bigint OR v_net_num > v_max_bigint THEN
      RAISE EXCEPTION 'Workspace balance calculation exceeds BIGINT bounds';
    END IF;

    v_sum_net_num := v_sum_net_num + v_net_num;

    user_id := v_rec.user_id;
    display_name := v_rec.display_name;
    role := v_rec.role;
    total_paid := v_rec.total_paid_num::BIGINT;
    total_shares := v_rec.total_shares_num::BIGINT;
    settlements_sent := v_rec.settlements_sent_num::BIGINT;
    settlements_received := v_rec.settlements_received_num::BIGINT;
    net_balance := v_net_num::BIGINT;
    balance_status := CASE
      WHEN v_net_num > 0 THEN 'creditor'
      WHEN v_net_num < 0 THEN 'debtor'
      ELSE 'settled'
    END;

    RETURN NEXT;
  END LOOP;

  IF v_member_count <> 2 THEN
    RAISE EXCEPTION 'Workspace must have exactly 2 active members to calculate Net Balance (found %)', v_member_count;
  END IF;

  IF v_sum_net_num <> 0::NUMERIC THEN
    RAISE EXCEPTION 'Net Balance invariant violated: sum of member balances is % (expected 0)', v_sum_net_num;
  END IF;

  RETURN;
END;
$$;

REVOKE ALL ON FUNCTION public.get_workspace_balance(UUID) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_workspace_balance(UUID) TO authenticated;

-- Idempotently enable Supabase Realtime publication for public.expenses only (Phase 3 scope)
DO $$
BEGIN
  IF EXISTS (
    SELECT 1
      FROM pg_publication
     WHERE pubname = 'supabase_realtime'
  ) AND NOT EXISTS (
    SELECT 1
      FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime'
       AND schemaname = 'public'
       AND tablename = 'expenses'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.expenses;
  END IF;
END $$;
