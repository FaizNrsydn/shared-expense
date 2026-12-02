-- 0007_settlement_rpcs.sql
-- Shared Expense MVP (Phase 4): Transactional Settlement Creation & Reversal RPCs + Realtime publication

-- 1. Create Settlement (partial or full) atomically with parent-first workspace lock & idempotency
CREATE OR REPLACE FUNCTION public.create_settlement(
  p_space_id UUID,
  p_from_user_id UUID,
  p_to_user_id UUID,
  p_amount BIGINT,
  p_client_request_id UUID,
  p_settled_at TIMESTAMPTZ DEFAULT NULL,
  p_note TEXT DEFAULT NULL
)
RETURNS public.settlements
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_clean_note TEXT := NULLIF(regexp_replace(COALESCE(p_note, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g'), '');
  v_settled_at TIMESTAMPTZ := COALESCE(p_settled_at, now());
  v_min_bigint CONSTANT NUMERIC := -9223372036854775808::NUMERIC;
  v_max_bigint CONSTANT NUMERIC :=  9223372036854775807::NUMERIC;
  v_member_count INTEGER := 0;
  v_sum_net_num NUMERIC := 0;
  v_from_net NUMERIC := 0;
  v_to_net NUMERIC := 0;
  v_from_sent_num NUMERIC := 0;
  v_to_recv_num NUMERIC := 0;
  v_found_from BOOLEAN := false;
  v_found_to BOOLEAN := false;
  v_rec RECORD;
  v_net_num NUMERIC;
  v_existing public.settlements%ROWTYPE;
  v_created public.settlements%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_space_id IS NULL THEN
    RAISE EXCEPTION 'Workspace ID is required';
  END IF;

  IF p_from_user_id IS NULL OR p_to_user_id IS NULL THEN
    RAISE EXCEPTION 'Settlement sender and receiver are required';
  END IF;

  IF p_from_user_id = p_to_user_id THEN
    RAISE EXCEPTION 'Settlement sender and receiver must be distinct';
  END IF;

  IF p_amount IS NULL OR p_amount <= 0 THEN
    RAISE EXCEPTION 'Settlement amount must be greater than zero';
  END IF;

  IF p_client_request_id IS NULL THEN
    RAISE EXCEPTION 'Client request ID is required for settlement idempotency';
  END IF;

  IF v_clean_note IS NOT NULL AND length(v_clean_note) > 500 THEN
    RAISE EXCEPTION 'Settlement note must not exceed 500 characters';
  END IF;

  -- Parent-first workspace lock BEFORE membership check, idempotency check, and balance reads
  PERFORM 1
     FROM public.shared_spaces ss
    WHERE ss.id = p_space_id
    FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workspace not found';
  END IF;

  IF NOT public.is_space_member(p_space_id) THEN
    RAISE EXCEPTION 'Access denied: user is not a member of this workspace';
  END IF;

  -- Strict idempotency check under workspace lock
  SELECT *
    INTO v_existing
    FROM public.settlements s
   WHERE s.space_id = p_space_id
     AND s.client_request_id = p_client_request_id
   FOR UPDATE;

  IF FOUND THEN
    IF v_existing.from_user_id IS DISTINCT FROM p_from_user_id
       OR v_existing.to_user_id IS DISTINCT FROM p_to_user_id
       OR v_existing.amount IS DISTINCT FROM p_amount
       OR v_existing.note IS DISTINCT FROM v_clean_note
       OR (p_settled_at IS NOT NULL AND v_existing.settled_at IS DISTINCT FROM p_settled_at) THEN
      RAISE EXCEPTION 'Idempotency conflict: client_request_id was already used with a different settlement payload';
    END IF;

    RETURN v_existing;
  END IF;

  -- Calculate live Net Balance in NUMERIC inside the locked transaction
  FOR v_rec IN
    WITH members AS (
      SELECT sm.user_id
        FROM public.space_members sm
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
           COALESCE(pa.total_paid_num, 0::NUMERIC) AS total_paid_num,
           COALESCE(sa.total_shares_num, 0::NUMERIC) AS total_shares_num,
           COALESCE(snt.settlements_sent_num, 0::NUMERIC) AS settlements_sent_num,
           COALESCE(rcv.settlements_received_num, 0::NUMERIC) AS settlements_received_num
      FROM members m
      LEFT JOIN paid_agg pa ON pa.user_id = m.user_id
      LEFT JOIN share_agg sa ON sa.user_id = m.user_id
      LEFT JOIN sent_agg snt ON snt.user_id = m.user_id
      LEFT JOIN recv_agg rcv ON rcv.user_id = m.user_id
  LOOP
    v_member_count := v_member_count + 1;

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

    IF v_rec.user_id = p_from_user_id THEN
      v_found_from := true;
      v_from_net := v_net_num;
      v_from_sent_num := v_rec.settlements_sent_num;
    ELSIF v_rec.user_id = p_to_user_id THEN
      v_found_to := true;
      v_to_net := v_net_num;
      v_to_recv_num := v_rec.settlements_received_num;
    END IF;
  END LOOP;

  IF v_member_count <> 2 THEN
    RAISE EXCEPTION 'Workspace must have exactly 2 active members before recording a settlement';
  END IF;

  IF NOT (v_found_from AND v_found_to) THEN
    RAISE EXCEPTION 'Settlement sender and receiver must both be active members of this workspace';
  END IF;

  IF v_sum_net_num <> 0::NUMERIC THEN
    RAISE EXCEPTION 'Net Balance invariant violated: sum of member balances is % (expected 0)', v_sum_net_num;
  END IF;

  IF v_from_net = 0::NUMERIC AND v_to_net = 0::NUMERIC THEN
    RAISE EXCEPTION 'Workspace balance is already settled';
  END IF;

  IF v_from_net >= 0::NUMERIC THEN
    RAISE EXCEPTION 'Settlement sender must currently owe a balance';
  END IF;

  IF v_to_net <= 0::NUMERIC THEN
    RAISE EXCEPTION 'Settlement receiver must currently be owed a balance';
  END IF;

  IF p_amount::NUMERIC > (-v_from_net) THEN
    RAISE EXCEPTION 'Settlement amount exceeds current remaining debt';
  END IF;

  IF (v_from_sent_num + p_amount::NUMERIC) > v_max_bigint
     OR (v_to_recv_num + p_amount::NUMERIC) > v_max_bigint THEN
    RAISE EXCEPTION 'Settlement aggregation exceeds BIGINT bounds';
  END IF;

  INSERT INTO public.settlements (
    space_id,
    from_user_id,
    to_user_id,
    amount,
    settled_at,
    note,
    status,
    client_request_id,
    created_by
  )
  VALUES (
    p_space_id,
    p_from_user_id,
    p_to_user_id,
    p_amount,
    v_settled_at,
    v_clean_note,
    'active',
    p_client_request_id,
    v_user_id
  )
  RETURNING * INTO v_created;

  RETURN v_created;
END;
$$;

REVOKE ALL ON FUNCTION public.create_settlement(UUID, UUID, UUID, BIGINT, UUID, TIMESTAMPTZ, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.create_settlement(UUID, UUID, UUID, BIGINT, UUID, TIMESTAMPTZ, TEXT) TO authenticated;

-- 2. Reverse Settlement (immutable audit trail; concurrent & double-reversal safe)
CREATE OR REPLACE FUNCTION public.reverse_settlement(
  p_settlement_id UUID,
  p_reason TEXT
)
RETURNS public.settlements
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_user_id UUID := auth.uid();
  v_clean_reason TEXT := regexp_replace(COALESCE(p_reason, ''), '^[[:space:]]+|[[:space:]]+$', '', 'g');
  v_space_id UUID;
  v_existing public.settlements%ROWTYPE;
  v_reversed public.settlements%ROWTYPE;
BEGIN
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;

  IF p_settlement_id IS NULL THEN
    RAISE EXCEPTION 'Settlement ID is required';
  END IF;

  IF length(v_clean_reason) = 0 OR length(v_clean_reason) > 500 THEN
    RAISE EXCEPTION 'Reversal reason must be between 1 and 500 characters';
  END IF;

  SELECT s.space_id
    INTO v_space_id
    FROM public.settlements s
   WHERE s.id = p_settlement_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Settlement not found';
  END IF;

  -- Parent-first workspace lock BEFORE membership check and row lock
  PERFORM 1
     FROM public.shared_spaces ss
    WHERE ss.id = v_space_id
    FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Workspace not found';
  END IF;

  IF NOT public.is_space_member(v_space_id) THEN
    RAISE EXCEPTION 'Access denied: user is not a member of this workspace';
  END IF;

  -- Lock target settlement row to serialize concurrent reversals
  SELECT *
    INTO v_existing
    FROM public.settlements s
   WHERE s.id = p_settlement_id
     AND s.space_id = v_space_id
   FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Settlement not found';
  END IF;

  IF v_existing.status <> 'active' THEN
    RAISE EXCEPTION 'Settlement has already been reversed';
  END IF;

  UPDATE public.settlements
     SET status = 'reversed',
         reversed_at = now(),
         reversed_by = v_user_id,
         reversal_reason = v_clean_reason
   WHERE id = p_settlement_id
     AND space_id = v_space_id
     AND status = 'active'
  RETURNING * INTO v_reversed;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'Settlement has already been reversed';
  END IF;

  RETURN v_reversed;
END;
$$;

REVOKE ALL ON FUNCTION public.reverse_settlement(UUID, TEXT) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.reverse_settlement(UUID, TEXT) TO authenticated;

-- 3. Idempotently add public.settlements to supabase_realtime publication
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_publication
     WHERE pubname = 'supabase_realtime'
  ) THEN
    RAISE EXCEPTION 'Required Supabase Realtime publication "supabase_realtime" does not exist';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_publication_tables
     WHERE pubname = 'supabase_realtime'
       AND schemaname = 'public'
       AND tablename = 'settlements'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.settlements;
  END IF;
END $$;
